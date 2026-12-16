package game

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"

	"turtledraw/internal/content"
	"turtledraw/internal/store"
	"turtledraw/internal/turtle"
)

type player struct {
	id         string
	nickname   string
	token      string
	score      int
	connected  bool
	sock       *client
	joinedAt   int64
	hasGuessed bool
	// userID links the player to a logged-in account (empty for guests). It is
	// never included in any public snapshot.
	userID    string
	joinOrder int

	graceTimer  *time.Timer
	createTimer *time.Timer
	guessTimes  []int64 // ms timestamps for rate limiting
	runTimes    []int64
}

type guess struct {
	id, playerID, nickname, text string
	at                           int64
}

type canvas struct {
	strokes      []turtle.Stroke
	commandCount int
	runID        int
	updatedAt    int64
	warnings     []string
	source       string
}

type round struct {
	number        int
	drawerID      string
	word          content.Word
	startedAt     int64
	endsAt        int64
	mulligansLeft int
	guesses       []guess
	correctCount  int
	correctOrder  []string
	hint          string
	canvas        canvas
	saved         bool
}

type room struct {
	mgr         *Manager
	code        string
	phase       Phase
	hostID      string
	settings    Settings
	players     []*player
	drawOrder   []string
	roundNumber int
	totalRounds int
	round       *round
	lastRound   *LastRoundView
	roundEndsAt int64
	usedWords   map[string]bool
	runSeq      int
	createdAt   int64
	// resultsSaved guards one game_results write per game.
	resultsSaved bool
}

// --- lookups ---

func (rm *room) playerByIDLocked(id string) *player {
	for _, p := range rm.players {
		if p.id == id {
			return p
		}
	}
	return nil
}

func (rm *room) playerIndexLocked(id string) int {
	for i, p := range rm.players {
		if p.id == id {
			return i
		}
	}
	return -1
}

func (rm *room) connectedCountLocked() int {
	n := 0
	for _, p := range rm.players {
		if p.connected {
			n++
		}
	}
	return n
}

func (rm *room) nicknameLocked(id string) string {
	if p := rm.playerByIDLocked(id); p != nil {
		return p.nickname
	}
	return ""
}

func (rm *room) uniqueNicknameLocked(base string) string {
	exists := func(name string) bool {
		for _, p := range rm.players {
			if p.nickname == name {
				return true
			}
		}
		return false
	}
	if !exists(base) {
		return base
	}
	for n := 2; ; n++ {
		cand := fmt.Sprintf("%s%d", base, n)
		if !exists(cand) {
			return cand
		}
	}
}

func (rm *room) nextRunLocked() int {
	rm.runSeq++
	return rm.runSeq
}

func (rm *room) durationMsLocked() int64 {
	if rm.mgr.opts.RoundDuration > 0 {
		return rm.mgr.opts.RoundDuration.Milliseconds()
	}
	return int64(rm.settings.RoundSeconds) * 1000
}

func (rm *room) createResultLocked(pid string) *CreateResult {
	p := rm.playerByIDLocked(pid)
	tok := ""
	if p != nil {
		tok = p.token
	}
	return &CreateResult{
		Code:       rm.code,
		PlayerID:   pid,
		Token:      tok,
		State:      rm.snapshotLocked(pid),
		ServerTime: rm.mgr.nowMs(),
	}
}

// --- snapshot ---

func canvasView(c canvas) CanvasView {
	strokes := c.strokes
	if strokes == nil {
		strokes = []turtle.Stroke{}
	}
	warnings := c.warnings
	if warnings == nil {
		warnings = []string{}
	}
	return CanvasView{
		Strokes:      strokes,
		CommandCount: c.commandCount,
		RunID:        c.runID,
		UpdatedAt:    c.updatedAt,
		Warnings:     warnings,
	}
}

func (rm *room) snapshotLocked(viewerID string) RoomState {
	st := RoomState{
		Code:        rm.code,
		Phase:       rm.phase,
		HostID:      rm.hostID,
		Settings:    rm.settings.clone(),
		RoundNumber: rm.roundNumber,
		TotalRounds: rm.totalRounds,
	}
	st.Players = make([]PlayerView, 0, len(rm.players))
	var drawerID string
	if rm.round != nil {
		drawerID = rm.round.drawerID
	}
	for _, p := range rm.players {
		st.Players = append(st.Players, PlayerView{
			ID:         p.id,
			Nickname:   p.nickname,
			Score:      p.score,
			Connected:  p.connected,
			IsHost:     p.id == rm.hostID,
			IsDrawer:   rm.round != nil && p.id == drawerID && rm.phase != PhaseLobby,
			HasGuessed: p.hasGuessed,
		})
	}
	if rm.lastRound != nil {
		lr := *rm.lastRound
		lr.CorrectGuesserIDs = append([]string{}, rm.lastRound.CorrectGuesserIDs...)
		lr.Deltas = append([]Delta{}, rm.lastRound.Deltas...)
		st.LastRound = &lr
	}
	if rm.phase == PhaseRoundEnd {
		v := rm.roundEndsAt
		st.RoundEndsAt = &v
	}
	if rm.round != nil {
		r := rm.round
		rv := &RoundView{
			Number:         r.number,
			TotalRounds:    rm.totalRounds,
			DrawerID:       r.drawerID,
			DrawerNickname: rm.nicknameLocked(r.drawerID),
			StartedAt:      r.startedAt,
			WordLength:     len([]rune(r.word.Text)),
			WordCategory:   r.word.Category,
			WordDifficulty: r.word.Difficulty,
			MulligansLeft:  r.mulligansLeft,
			CorrectCount:   r.correctCount,
			Canvas:         canvasView(r.canvas),
			Guesses:        make([]GuessView, 0, len(r.guesses)),
		}
		if rm.phase == PhaseDrawing {
			rv.EndsAt = r.endsAt
		}
		// Word visibility: only the drawer during drawing; everyone after.
		switch rm.phase {
		case PhaseDrawing:
			if viewerID == r.drawerID {
				w := r.word.Text
				rv.Word = &w
			}
		case PhaseRoundEnd, PhaseGameOver:
			w := r.word.Text
			rv.Word = &w
		}
		if rm.phase == PhaseDrawing && r.hint != "" {
			h := r.hint
			rv.Hint = &h
		}
		for _, g := range r.guesses {
			rv.Guesses = append(rv.Guesses, GuessView{ID: g.id, PlayerID: g.playerID, Nickname: g.nickname, Text: g.text, At: g.at})
		}
		st.Round = rv
	}
	return st
}

// --- word selection ---

func (rm *room) wordPoolLocked() []content.Word {
	if len(rm.settings.CustomWords) > 0 {
		ws := make([]content.Word, 0, len(rm.settings.CustomWords))
		for _, t := range rm.settings.CustomWords {
			ws = append(ws, content.Word{Text: t, Category: "自定义", Difficulty: 2})
		}
		return ws
	}
	return content.Words(rm.settings.WordPack)
}

func (rm *room) chooseWordLocked(roundNum int) content.Word {
	pool := rm.wordPoolLocked()
	unused := make([]content.Word, 0, len(pool))
	for _, w := range pool {
		if !rm.usedWords[w.Text] {
			unused = append(unused, w)
		}
	}
	cand := unused
	if roundNum == 1 {
		easy := make([]content.Word, 0, len(unused))
		for _, w := range unused {
			if w.Difficulty <= 2 {
				easy = append(easy, w)
			}
		}
		if len(easy) > 0 {
			cand = easy
		}
	}
	if len(cand) == 0 {
		cand = pool
	}
	if len(cand) == 0 {
		return content.Word{Text: "猫", Category: "动物", Difficulty: 1}
	}
	return cand[rm.mgr.rng.Intn(len(cand))]
}

func (rm *room) chooseDifferentWordLocked(cur string) content.Word {
	pool := rm.wordPoolLocked()
	cand := make([]content.Word, 0, len(pool))
	for _, w := range pool {
		if w.Text != cur && !rm.usedWords[w.Text] {
			cand = append(cand, w)
		}
	}
	if len(cand) == 0 {
		for _, w := range pool {
			if w.Text != cur {
				cand = append(cand, w)
			}
		}
	}
	if len(cand) == 0 {
		return content.Word{Text: cur, Category: "自定义", Difficulty: 2}
	}
	return cand[rm.mgr.rng.Intn(len(cand))]
}

// --- round lifecycle ---

func (rm *room) beginRoundLocked(idx int) {
	drawerID := rm.drawOrder[idx]
	word := rm.chooseWordLocked(idx + 1)
	now := rm.mgr.nowMs()
	rm.round = &round{
		number:        idx + 1,
		drawerID:      drawerID,
		word:          word,
		startedAt:     now,
		endsAt:        now + rm.durationMsLocked(),
		mulligansLeft: rm.settings.Mulligans,
		canvas:        canvas{runID: rm.nextRunLocked(), updatedAt: now, strokes: []turtle.Stroke{}, warnings: []string{}},
	}
	for _, p := range rm.players {
		p.hasGuessed = false
	}
	rm.phase = PhaseDrawing
	rm.roundNumber = rm.round.number
	rm.roundEndsAt = 0
	rm.usedWords[word.Text] = true
	rm.mgr.log.Info("round started", "code", rm.code, "round", rm.round.number, "drawerId", drawerID)
}

func (rm *room) endRoundLocked(reason string, thenGameOver bool) {
	r := rm.round
	if r == nil {
		return
	}
	now := rm.mgr.nowMs()
	last := &LastRoundView{
		RoundNumber:       r.number,
		Word:              r.word.Text,
		Reason:            reason,
		DrawerID:          r.drawerID,
		CorrectGuesserIDs: append([]string{}, r.correctOrder...),
		Deltas:            make([]Delta, 0, len(rm.players)),
	}
	if reason == "skipped" {
		for _, p := range rm.players {
			last.Deltas = append(last.Deltas, Delta{PlayerID: p.id, Delta: 0})
		}
	} else {
		remainingSec := (r.endsAt - now) / 1000
		if remainingSec < 0 {
			remainingSec = 0
		}
		deltaByID := map[string]int{}
		for rank, pid := range r.correctOrder {
			base := 100 - 20*rank
			if base < 30 {
				base = 30
			}
			deltaByID[pid] += base + int(remainingSec)
		}
		if r.correctCount > 0 {
			deltaByID[r.drawerID] += 25 + 15*r.correctCount
		}
		for _, p := range rm.players {
			d := deltaByID[p.id]
			last.Deltas = append(last.Deltas, Delta{PlayerID: p.id, Delta: d})
			p.score += d
		}
	}
	rm.lastRound = last
	rm.roundNumber = r.number
	rm.maybeSaveGalleryLocked(r, reason)
	r.endsAt = 0

	if thenGameOver {
		rm.phase = PhaseGameOver
		rm.roundEndsAt = 0
		rm.writeResultsLocked()
		rm.mgr.log.Info("game over", "code", rm.code)
		rm.mgr.broadcastLocked(rm)
		return
	}
	rm.phase = PhaseRoundEnd
	rm.roundEndsAt = now + rm.mgr.opts.RoundEndDelay.Milliseconds()
	rm.mgr.log.Info("round ended", "code", rm.code, "round", r.number, "reason", reason)
	rm.mgr.broadcastLocked(rm)
}

func (rm *room) advanceLocked() {
	next := rm.roundNumber // 0-based index of the next round
	for next < rm.totalRounds {
		id := rm.drawOrder[next]
		if rm.playerByIDLocked(id) != nil {
			rm.beginRoundLocked(next)
			rm.mgr.broadcastLocked(rm)
			return
		}
		next++
	}
	rm.gameOverLocked()
}

func (rm *room) gameOverLocked() {
	rm.phase = PhaseGameOver
	rm.roundEndsAt = 0
	if rm.round != nil {
		rm.round.endsAt = 0
	}
	rm.writeResultsLocked()
	rm.mgr.log.Info("game over", "code", rm.code)
	rm.mgr.broadcastLocked(rm)
}

// writeResultsLocked records one game_results row per account-bound player.
// Ranking is score-descending with join order as the tie-breaker; playerCount is
// the number of players when the game started (totalRounds). Guarded so each
// game writes results exactly once.
func (rm *room) writeResultsLocked() {
	if rm.resultsSaved {
		return
	}
	rm.resultsSaved = true
	if rm.mgr.gallery == nil {
		return
	}
	ordered := append([]*player(nil), rm.players...)
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].score != ordered[j].score {
			return ordered[i].score > ordered[j].score
		}
		return ordered[i].joinOrder < ordered[j].joinOrder
	})
	playerCount := rm.totalRounds
	if playerCount <= 0 {
		playerCount = len(rm.players)
	}
	now := rm.mgr.nowMs()
	results := make([]store.GameResult, 0, len(ordered))
	// One result per account per game (docs/auth-design.md §8). If the same
	// userID occupies more than one seat, keep only their best rank (ordered is
	// score-descending, so the first seat we see is the best) to prevent
	// inflating GamesPlayed / GamesWon by joining twice (S5).
	seenUser := make(map[string]bool)
	for i, p := range ordered {
		if p.userID == "" || seenUser[p.userID] {
			continue
		}
		seenUser[p.userID] = true
		results = append(results, store.GameResult{
			UserID:      p.userID,
			RoomCode:    rm.code,
			Score:       p.score,
			Rank:        i + 1,
			PlayerCount: playerCount,
			CreatedAt:   now,
		})
	}
	if len(results) == 0 {
		return
	}
	if err := rm.mgr.gallery.SaveGameResults(results); err != nil {
		rm.mgr.log.Error("save game results failed", "code", rm.code, "err", err)
	}
}

// forceGameOverLocked ends the game because too few players remain online.
func (rm *room) forceGameOverLocked() {
	if rm.round != nil && rm.phase == PhaseDrawing {
		rm.endRoundLocked("skipped", true)
		return
	}
	rm.gameOverLocked()
}

func (rm *room) maybeSaveGalleryLocked(r *round, reason string) {
	if reason == "skipped" || r.saved || len(r.canvas.strokes) == 0 {
		return
	}
	if rm.mgr.gallery == nil {
		return
	}
	drawerName := rm.nicknameLocked(r.drawerID)
	drawerUID := ""
	if dp := rm.playerByIDLocked(r.drawerID); dp != nil {
		drawerUID = dp.userID
	}
	item := store.GalleryItem{
		ID:           "g_" + rm.mgr.randHex(8),
		Word:         r.word.Text,
		Category:     r.word.Category,
		DrawerName:   drawerName,
		Commands:     r.canvas.source,
		Strokes:      r.canvas.strokes,
		CommandCount: r.canvas.commandCount,
		CreatedAt:    rm.mgr.nowMs(),
		UserID:       drawerUID,
	}
	if err := rm.mgr.gallery.SaveGallery(item); err != nil {
		rm.mgr.log.Error("save gallery failed", "code", rm.code, "err", err)
		return
	}
	r.saved = true
}

// tickLocked advances the round clock / hints for one room.
func (rm *room) tickLocked(now int64) {
	switch rm.phase {
	case PhaseDrawing:
		r := rm.round
		if r == nil {
			return
		}
		newHint := rm.computeHintLocked(r, now)
		changed := newHint != r.hint
		if changed {
			r.hint = newHint
		}
		if now >= r.endsAt {
			rm.endRoundLocked("timeout", false)
			return
		}
		if changed {
			rm.mgr.broadcastLocked(rm)
		}
	case PhaseRoundEnd:
		if rm.roundEndsAt > 0 && now >= rm.roundEndsAt {
			rm.advanceLocked()
		}
	}
}

func (rm *room) computeHintLocked(r *round, now int64) string {
	total := float64(r.endsAt - r.startedAt)
	if total <= 0 {
		return ""
	}
	ratio := float64(now-r.startedAt) / total
	// At 70% reveal the first char — but only for multi-character words. A
	// single-character word cannot be masked (first char + no remaining blanks
	// == the whole answer), so fall through to the 40% category/length hint
	// instead of leaking it. See docs/reviews/review-1.md M1.
	if ratio >= 0.7 && len([]rune(r.word.Text)) > 1 {
		return maskWord(r.word.Text)
	}
	if ratio >= 0.4 {
		return fmt.Sprintf("提示：%d 个字 · %s", len([]rune(r.word.Text)), r.word.Category)
	}
	return ""
}

func maskWord(w string) string {
	rs := []rune(w)
	// A single-character (or empty) word must never be echoed back verbatim.
	// Callers use the category/length hint in that case.
	if len(rs) <= 1 {
		return ""
	}
	var b strings.Builder
	b.WriteRune(rs[0])
	for i := 1; i < len(rs); i++ {
		b.WriteString(" _")
	}
	return b.String()
}

// --- player removal ---

func (rm *room) transferHostLocked() {
	for _, p := range rm.players {
		if p.connected {
			rm.hostID = p.id
			return
		}
	}
	if len(rm.players) > 0 {
		rm.hostID = rm.players[0].id
	}
}

func (rm *room) removePlayerLocked(pid string) {
	idx := rm.playerIndexLocked(pid)
	if idx < 0 {
		return
	}
	p := rm.players[idx]
	wasDrawer := rm.phase == PhaseDrawing && rm.round != nil && rm.round.drawerID == pid
	isHost := rm.hostID == pid

	rm.players = append(rm.players[:idx], rm.players[idx+1:]...)
	if p.graceTimer != nil {
		p.graceTimer.Stop()
	}
	if p.sock != nil {
		p.sock.close()
		p.sock = nil
	}
	if len(rm.players) == 0 {
		delete(rm.mgr.rooms, rm.code)
		rm.mgr.log.Info("room destroyed", "code", rm.code)
		return
	}
	if isHost {
		rm.transferHostLocked()
	}
	if rm.phase == PhaseLobby {
		rm.totalRounds = len(rm.players)
		rm.mgr.broadcastLocked(rm)
		return
	}
	if wasDrawer && rm.phase == PhaseDrawing {
		rm.endRoundLocked("skipped", false)
		if rm.connectedCountLocked() < minPlayers {
			rm.forceGameOverLocked()
		}
		return
	}
	if rm.connectedCountLocked() < minPlayers {
		rm.forceGameOverLocked()
		return
	}
	rm.mgr.broadcastLocked(rm)
}

// --- settings ---

type partialSettings struct {
	RoundSeconds *int      `json:"roundSeconds"`
	MaxCommands  *int      `json:"maxCommands"`
	AllowMacros  *bool     `json:"allowMacros"`
	WordPack     *string   `json:"wordPack"`
	Mulligans    *int      `json:"mulligans"`
	CustomWords  *[]string `json:"customWords"`
}

// applySettingsLocked merges and validates a partial settings payload. It
// returns an error message ("" on success).
func (rm *room) applySettingsLocked(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 {
		return "设置不能为空", false
	}
	var ps partialSettings
	dec := json.NewDecoder(bytes.NewReader(raw))
	if err := dec.Decode(&ps); err != nil {
		return "设置格式不正确", false
	}
	s := rm.settings.clone()
	if ps.RoundSeconds != nil {
		if v := *ps.RoundSeconds; v < 30 || v > 180 {
			return "每回合秒数必须在 30 到 180 之间", false
		}
		s.RoundSeconds = *ps.RoundSeconds
	}
	if ps.MaxCommands != nil {
		if v := *ps.MaxCommands; v < 10 || v > 80 {
			return "指令上限必须在 10 到 80 之间", false
		}
		s.MaxCommands = *ps.MaxCommands
	}
	if ps.AllowMacros != nil {
		s.AllowMacros = *ps.AllowMacros
	}
	if ps.WordPack != nil {
		if !content.HasPack(*ps.WordPack) {
			return "未知的词库", false
		}
		s.WordPack = *ps.WordPack
	}
	if ps.Mulligans != nil {
		if v := *ps.Mulligans; v < 0 || v > 2 {
			return "换词次数必须在 0 到 2 之间", false
		}
		s.Mulligans = *ps.Mulligans
	}
	if ps.CustomWords != nil {
		list := *ps.CustomWords
		if len(list) > 50 {
			return "自定义词最多 50 个", false
		}
		seen := map[string]bool{}
		out := make([]string, 0, len(list))
		for _, w := range list {
			n := len([]rune(w))
			if n < 1 || n > 12 {
				return "自定义词长度必须在 1 到 12 个字符之间", false
			}
			if seen[w] {
				continue
			}
			seen[w] = true
			out = append(out, w)
		}
		s.CustomWords = out
	}
	rm.settings = s
	return "", true
}

// normalizeGuess lower-cases, trims and strips whitespace/punctuation so that
// guesses match words and aliases robustly.
func normalizeGuess(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// matchesWord reports whether a normalized guess equals the word or an alias.
func matchesWord(norm string, w content.Word) bool {
	if norm == "" {
		return false
	}
	if normalizeGuess(w.Text) == norm {
		return true
	}
	for _, a := range w.Aliases {
		if normalizeGuess(a) == norm {
			return true
		}
	}
	return false
}

// rateLimit returns true if the action should be allowed, recording the time.
// Allows at most 2 actions in any rolling 1 second window.
func rateLimit(times *[]int64, now int64) bool {
	cutoff := now - 1000
	kept := (*times)[:0]
	for _, t := range *times {
		if t > cutoff {
			kept = append(kept, t)
		}
	}
	if len(kept) >= 2 {
		*times = kept
		return false
	}
	*times = append(kept, now)
	return true
}
