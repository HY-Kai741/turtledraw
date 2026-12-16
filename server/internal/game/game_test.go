package game

import (
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"turtledraw/internal/content"
	"turtledraw/internal/store"
)

// --- test helpers ---

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
}
func (f *fakeClock) Now() time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.t
}
func (f *fakeClock) Advance(d time.Duration) {
	f.mu.Lock()
	f.t = f.t.Add(d)
	f.mu.Unlock()
}

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
}

func newMgr(clk *fakeClock, opts Options) *Manager {
	opts.Now = clk.Now
	if opts.RoundDuration == 0 {
		opts.RoundDuration = 10 * time.Second
	}
	return New(opts, nil, testLogger())
}

func setupRoom(t *testing.T, m *Manager, n int) (string, []*CreateResult) {
	t.Helper()
	res, err := m.CreateRoom("玩家1")
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	results := []*CreateResult{res}
	for i := 2; i <= n; i++ {
		r, err := m.JoinRoom(res.Code, "玩家"+string(rune('0'+i)))
		if err != nil {
			t.Fatalf("JoinRoom %d: %v", i, err)
		}
		results = append(results, r)
	}
	return res.Code, results
}

func roomRef(t *testing.T, m *Manager, code string) *room {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		t.Fatalf("room %s missing", code)
	}
	return rm
}

func playerRef(t *testing.T, m *Manager, code, pid string) *player {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		t.Fatalf("room missing")
	}
	p := rm.playerByIDLocked(pid)
	if p == nil {
		t.Fatalf("player %s missing", pid)
	}
	return p
}

func withRoom(t *testing.T, m *Manager, code string, fn func(rm *room)) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		t.Fatalf("room missing")
	}
	fn(rm)
}

func attachFake(t *testing.T, m *Manager, code, pid string) (*room, *player, *client) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	p := rm.playerByIDLocked(pid)
	if p == nil {
		t.Fatalf("player missing")
	}
	c := &client{out: make(chan []byte, 512)}
	p.sock = c
	return rm, p, c
}

func drainAll(c *client) []map[string]any {
	var out []map[string]any
	for {
		select {
		case b, ok := <-c.out:
			if !ok {
				return out
			}
			var mm map[string]any
			if err := json.Unmarshal(b, &mm); err == nil {
				out = append(out, mm)
			}
		default:
			return out
		}
	}
}

func findMsg(msgs []map[string]any, typ string) map[string]any {
	for _, m := range msgs {
		if m["type"] == typ {
			return m
		}
	}
	return nil
}

func startGame(t *testing.T, m *Manager, code, hostID string) {
	t.Helper()
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, hostID)
	m.handleStartGame(rm, host)
}

func snapshotFor(t *testing.T, m *Manager, code, viewer string) RoomState {
	t.Helper()
	var snap RoomState
	withRoom(t, m, code, func(rm *room) { snap = rm.snapshotLocked(viewer) })
	return snap
}

func roundWord(t *testing.T, m *Manager, code string) string {
	t.Helper()
	var w string
	withRoom(t, m, code, func(rm *room) {
		if rm.round != nil {
			w = rm.round.word.Text
		}
	})
	return w
}

func drawerID(t *testing.T, m *Manager, code string) string {
	t.Helper()
	var id string
	withRoom(t, m, code, func(rm *room) {
		if rm.round != nil {
			id = rm.round.drawerID
		}
	})
	return id
}

// --- tests ---

func TestCreateJoinAndNickname(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, results := setupRoom(t, m, 1)
	if len(code) != 5 {
		t.Fatalf("code length = %d", len(code))
	}
	if results[0].State.Settings.CustomWords == nil {
		t.Fatalf("default customWords should be a non-nil empty slice")
	}
	// Duplicate nickname gets a suffix.
	r2, err := m.JoinRoom(code, "玩家1")
	if err != nil {
		t.Fatalf("join dup: %v", err)
	}
	if r2.State.Players[len(r2.State.Players)-1].Nickname != "玩家12" {
		t.Fatalf("dup nickname = %q, want 玩家12", r2.State.Players[len(r2.State.Players)-1].Nickname)
	}
	// Empty nickname rejected.
	if _, err := m.JoinRoom(code, "   "); err != ErrInvalidNickname {
		t.Fatalf("empty nickname err = %v", err)
	}
	info, ok := m.RoomInfo(code)
	if !ok || info.PlayerCount != 2 || !info.Joinable {
		t.Fatalf("info = %+v ok=%v", info, ok)
	}
	// Unknown room join.
	if _, err := m.JoinRoom("ZZZZZ", "x"); err != ErrRoomNotFound {
		t.Fatalf("unknown room err = %v", err)
	}
	_ = results
}

func TestRoomFull(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, _ := setupRoom(t, m, 8)
	if _, err := m.JoinRoom(code, "extra"); err != ErrRoomFull {
		t.Fatalf("want ErrRoomFull, got %v", err)
	}
}

func TestJoinInProgressRejected(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	if _, err := m.JoinRoom(code, "late"); err != ErrRoomInProgress {
		t.Fatalf("want ErrRoomInProgress, got %v", err)
	}
}

func TestStartAndRoundOrder(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 3)
	startGame(t, m, code, res[0].PlayerID)

	var phase Phase
	var roundNum, total, drawLen int
	withRoom(t, m, code, func(rm *room) {
		phase = rm.phase
		roundNum = rm.roundNumber
		total = rm.totalRounds
		drawLen = len(rm.drawOrder)
	})
	if phase != PhaseDrawing || roundNum != 1 || total != 3 || drawLen != 3 {
		t.Fatalf("phase=%s round=%d total=%d drawLen=%d", phase, roundNum, total, drawLen)
	}
	// First round word difficulty <= 2.
	withRoom(t, m, code, func(rm *room) {
		if rm.round.word.Difficulty > 2 {
			t.Fatalf("round 1 word difficulty = %d, want <=2", rm.round.word.Difficulty)
		}
	})
}

func TestStartRequiresTwoPlayers(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 1)
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, res[0].PlayerID)
	_, _, c := attachFake(t, m, code, res[0].PlayerID)
	m.handleStartGame(rm, host)
	msgs := drainAll(c)
	e := findMsg(msgs, "error")
	if e == nil || e["code"] != "NOT_ENOUGH_PLAYERS" {
		t.Fatalf("expected NOT_ENOUGH_PLAYERS, got %v", msgs)
	}
}

func TestWordSelectionExcludesUsed(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, _ := setupRoom(t, m, 2)
	pool := content.Words("classic")
	withRoom(t, m, code, func(rm *room) {
		for i, w := range pool {
			if i != 5 {
				rm.usedWords[w.Text] = true
			}
		}
		got := rm.chooseWordLocked(2)
		if got.Text != pool[5].Text {
			t.Fatalf("chooseWord = %q, want the only unused %q", got.Text, pool[5].Text)
		}
	})
}

func TestCustomWordsPool(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, _ := setupRoom(t, m, 2)
	withRoom(t, m, code, func(rm *room) {
		rm.settings.CustomWords = []string{"狗", "猫"}
		got := rm.chooseWordLocked(1)
		if got.Text != "狗" && got.Text != "猫" {
			t.Fatalf("custom word pool returned %q", got.Text)
		}
	})
}

func TestScoringAllGuessed(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 3)
	startGame(t, m, code, res[0].PlayerID)

	did := drawerID(t, m, code)
	var guessers []string
	for _, r := range res {
		if r.PlayerID != did {
			guessers = append(guessers, r.PlayerID)
		}
	}
	word := roundWord(t, m, code)
	rm := roomRef(t, m, code)

	// Drawer runs a program so the canvas is non-empty.
	drawerP := playerRef(t, m, code, did)
	m.handleRunProgram(rm, drawerP, inMsg{Source: "落笔\n前进 100\n右转 90\n前进 100"})

	for _, g := range guessers {
		_, gp, _ := attachFake(t, m, code, g)
		m.handleGuess(rm, gp, inMsg{Text: word})
	}

	var last *LastRoundView
	var phase Phase
	var scores map[string]int
	withRoom(t, m, code, func(r *room) {
		last = r.lastRound
		phase = r.phase
		scores = map[string]int{}
		for _, p := range r.players {
			scores[p.id] = p.score
		}
	})
	if phase != PhaseRoundEnd || last == nil || last.Reason != "all_guessed" {
		t.Fatalf("phase=%s last=%+v", phase, last)
	}
	if len(last.Deltas) != 3 {
		t.Fatalf("deltas should include all players, got %d", len(last.Deltas))
	}
	deltaOf := func(id string) int {
		for _, d := range last.Deltas {
			if d.PlayerID == id {
				return d.Delta
			}
		}
		return -1
	}
	// rank 0: 100 + 10s remaining; rank 1: 80 + 10; drawer: 25 + 15*2.
	if got := deltaOf(guessers[0]); got != 110 {
		t.Fatalf("guesser0 delta = %d, want 110", got)
	}
	if got := deltaOf(guessers[1]); got != 90 {
		t.Fatalf("guesser1 delta = %d, want 90", got)
	}
	if got := deltaOf(did); got != 55 {
		t.Fatalf("drawer delta = %d, want 55", got)
	}
	if scores[guessers[0]] != 110 || scores[did] != 55 {
		t.Fatalf("scores not applied: %v", scores)
	}
}

func TestTimeoutAndAdvanceToGameOver(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)

	// Advance beyond the round and tick.
	clk.Advance(11 * time.Second)
	m.TickOnce()

	var phase Phase
	var last *LastRoundView
	withRoom(t, m, code, func(rm *room) { phase = rm.phase; last = rm.lastRound })
	if phase != PhaseRoundEnd || last == nil || last.Reason != "timeout" {
		t.Fatalf("phase=%s last=%+v", phase, last)
	}
	for _, d := range last.Deltas {
		if d.Delta != 0 {
			t.Fatalf("timeout with no guesses should have zero deltas: %v", last.Deltas)
		}
	}

	// Auto-advance after round_end delay.
	clk.Advance(7 * time.Second)
	m.TickOnce()
	withRoom(t, m, code, func(rm *room) { phase = rm.phase })
	if phase != PhaseDrawing {
		t.Fatalf("after advance phase = %s, want drawing", phase)
	}
	// Second (last) round times out -> game_over.
	clk.Advance(11 * time.Second)
	m.TickOnce()
	withRoom(t, m, code, func(rm *room) { phase = rm.phase })
	if phase != PhaseRoundEnd {
		t.Fatalf("second round end phase = %s", phase)
	}
	clk.Advance(7 * time.Second)
	m.TickOnce()
	withRoom(t, m, code, func(rm *room) { phase = rm.phase })
	if phase != PhaseGameOver {
		t.Fatalf("final phase = %s, want game_over", phase)
	}
}

func TestSkipRound(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, res[0].PlayerID)
	m.handleSkip(rm, host)
	var phase Phase
	var last *LastRoundView
	withRoom(t, m, code, func(r *room) { phase = r.phase; last = r.lastRound })
	if phase != PhaseRoundEnd || last.Reason != "skipped" {
		t.Fatalf("phase=%s reason=%v", phase, last.Reason)
	}
	for _, d := range last.Deltas {
		if d.Delta != 0 {
			t.Fatalf("skipped round must score 0: %v", last.Deltas)
		}
	}
}

func TestRerollKeepsTimerAndClears(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	rm := roomRef(t, m, code)
	did := drawerID(t, m, code)
	drawer := playerRef(t, m, code, did)

	// Draw something first.
	m.handleRunProgram(rm, drawer, inMsg{Source: "落笔\n前进 100"})

	var word1 string
	var ends1 int64
	withRoom(t, m, code, func(r *room) { word1 = r.round.word.Text; ends1 = r.round.endsAt })

	m.handleReroll(rm, drawer)

	withRoom(t, m, code, func(r *room) {
		if r.round.word.Text == word1 {
			t.Errorf("reroll did not change word")
		}
		if r.round.endsAt != ends1 {
			t.Errorf("reroll reset the timer: %d != %d", r.round.endsAt, ends1)
		}
		if r.round.mulligansLeft != 0 {
			t.Errorf("mulligansLeft = %d, want 0", r.round.mulligansLeft)
		}
		if len(r.round.canvas.strokes) != 0 {
			t.Errorf("reroll should clear canvas, got %d strokes", len(r.round.canvas.strokes))
		}
	})
	// No mulligans left -> error.
	_, _, c := attachFake(t, m, code, did)
	m.handleReroll(rm, drawer)
	if e := findMsg(drainAll(c), "error"); e == nil || e["code"] != "NO_MULLIGANS" {
		t.Fatalf("expected NO_MULLIGANS")
	}
}

func TestHintThresholdsAndWordHidden(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	did := drawerID(t, m, code)
	var guesserID string
	for _, r := range res {
		if r.PlayerID != did {
			guesserID = r.PlayerID
		}
	}
	word := roundWord(t, m, code)

	// Initially no hint and no word for the guesser.
	snap := snapshotFor(t, m, code, guesserID)
	if snap.Round.Word != nil {
		t.Fatalf("guesser must not see word during drawing")
	}
	if snap.Round.Hint != nil {
		t.Fatalf("hint should be null before 40%%")
	}
	// Drawer sees the word.
	dsnap := snapshotFor(t, m, code, did)
	if dsnap.Round.Word == nil || *dsnap.Round.Word != word {
		t.Fatalf("drawer should see word")
	}

	// 45% -> category hint.
	clk.Advance(4500 * time.Millisecond)
	m.TickOnce()
	snap = snapshotFor(t, m, code, guesserID)
	if snap.Round.Hint == nil || !strings.Contains(*snap.Round.Hint, "提示") {
		t.Fatalf("expected 40%% hint, got %v", snap.Round.Hint)
	}
	if strings.Contains(*snap.Round.Hint, word) && len([]rune(word)) > 1 {
		t.Fatalf("40%% hint leaked the whole word: %q", *snap.Round.Hint)
	}

	// 75% -> masked first char. For single-character words we must NOT reveal
	// the char; the 40% category/length hint is kept instead.
	clk.Advance(3000 * time.Millisecond)
	m.TickOnce()
	snap = snapshotFor(t, m, code, guesserID)
	if snap.Round.Hint == nil {
		t.Fatalf("expected 70%% hint")
	}
	if len([]rune(word)) > 1 {
		if want := maskWord(word); *snap.Round.Hint != want {
			t.Fatalf("70%% hint = %q, want %q", *snap.Round.Hint, want)
		}
		if !strings.Contains(*snap.Round.Hint, "_") {
			t.Fatalf("70%% hint should contain underscore: %q", *snap.Round.Hint)
		}
	} else if strings.Contains(*snap.Round.Hint, word) {
		t.Fatalf("single-char word leaked at 70%% hint: %q", *snap.Round.Hint)
	}
}

// TestSingleCharHintNeverLeaksWord proves a 1-rune word (山/鱼/猫 … or a custom
// 1-char word) is never echoed by the 70% hint. It forces the word directly so
// the test is deterministic regardless of random word selection.
func TestSingleCharHintNeverLeaksWord(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	did := drawerID(t, m, code)
	var guesserID string
	for _, r := range res {
		if r.PlayerID != did {
			guesserID = r.PlayerID
		}
	}
	// Force a single-character word.
	withRoom(t, m, code, func(rm *room) {
		rm.round.word = content.Word{Text: "山", Category: "自然", Difficulty: 1}
	})

	// Push past 70% and tick so the hint is recomputed.
	clk.Advance(8000 * time.Millisecond) // RoundDuration is 10s in tests.
	m.TickOnce()

	snap := snapshotFor(t, m, code, guesserID)
	if snap.Round.Hint == nil {
		t.Fatalf("expected a hint at 70%% for single-char word")
	}
	if strings.Contains(*snap.Round.Hint, "山") {
		t.Fatalf("single-char word leaked via hint: %q", *snap.Round.Hint)
	}
	if !strings.Contains(*snap.Round.Hint, "1 个字") {
		t.Fatalf("expected category/length hint for single-char word, got %q", *snap.Round.Hint)
	}
	// maskWord itself must not return the raw single char.
	if got := maskWord("山"); got == "山" || got != "" {
		t.Fatalf("maskWord(single char) must be empty, got %q", got)
	}
}

func TestGuessRateLimit(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	rm := roomRef(t, m, code)
	did := drawerID(t, m, code)
	var gid string
	for _, r := range res {
		if r.PlayerID != did {
			gid = r.PlayerID
		}
	}
	_, gp, c := attachFake(t, m, code, gid)
	m.handleGuess(rm, gp, inMsg{Text: "错误一"})
	m.handleGuess(rm, gp, inMsg{Text: "错误二"})
	m.handleGuess(rm, gp, inMsg{Text: "错误三"}) // rate limited

	msgs := drainAll(c)
	if e := findMsg(msgs, "error"); e == nil || e["code"] != "RATE_LIMITED" {
		t.Fatalf("expected RATE_LIMITED, msgs=%v", msgs)
	}
	withRoom(t, m, code, func(r *room) {
		if len(r.round.guesses) != 2 {
			t.Fatalf("guesses stored = %d, want 2 (third blocked)", len(r.round.guesses))
		}
	})
}

func TestRunProgramSuccessAndError(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	rm := roomRef(t, m, code)
	did := drawerID(t, m, code)
	drawer := playerRef(t, m, code, did)
	_, _, c := attachFake(t, m, code, did)

	// Success: canvas updated, runId incremented.
	m.handleRunProgram(rm, drawer, inMsg{Source: "落笔\n前进 100"})
	var run1, strokes int
	withRoom(t, m, code, func(r *room) { run1 = r.round.canvas.runID; strokes = len(r.round.canvas.strokes) })
	if strokes != 1 || run1 == 0 {
		t.Fatalf("post-run strokes=%d runId=%d", strokes, run1)
	}
	// Error: canvas unchanged, private error, runId unchanged.
	before := run1
	m.handleRunProgram(rm, drawer, inMsg{Source: "起飞 100"})
	var after int
	withRoom(t, m, code, func(r *room) { after = r.round.canvas.runID })
	if after != before {
		t.Fatalf("failed run changed runId %d -> %d", before, after)
	}
	if e := findMsg(drainAll(c), "error"); e == nil || e["code"] != "UNKNOWN_COMMAND" {
		t.Fatalf("expected UNKNOWN_COMMAND error")
	}
}

func TestLeaveHostTransferAndGameOver(t *testing.T) {
	t.Run("host transfer in lobby", func(t *testing.T) {
		clk := newFakeClock()
		m := newMgr(clk, Options{})
		code, res := setupRoom(t, m, 3)
		newHost := res[1].PlayerID
		withRoom(t, m, code, func(rm *room) { rm.removePlayerLocked(res[0].PlayerID) })
		var host string
		withRoom(t, m, code, func(rm *room) { host = rm.hostID })
		if host != newHost {
			t.Fatalf("host = %s, want %s", host, newHost)
		}
	})
	t.Run("drawer leaving mid-round skips", func(t *testing.T) {
		clk := newFakeClock()
		m := newMgr(clk, Options{})
		code, res := setupRoom(t, m, 3)
		startGame(t, m, code, res[0].PlayerID)
		did := drawerID(t, m, code)
		withRoom(t, m, code, func(rm *room) { rm.removePlayerLocked(did) })
		var phase Phase
		var last *LastRoundView
		withRoom(t, m, code, func(rm *room) { phase = rm.phase; last = rm.lastRound })
		if phase != PhaseRoundEnd || last == nil || last.Reason != "skipped" {
			t.Fatalf("phase=%s last=%+v", phase, last)
		}
	})
	t.Run("dropping below 2 ends game", func(t *testing.T) {
		clk := newFakeClock()
		m := newMgr(clk, Options{})
		code, res := setupRoom(t, m, 2)
		startGame(t, m, code, res[0].PlayerID)
		did := drawerID(t, m, code)
		var other string
		for _, r := range res {
			if r.PlayerID != did {
				other = r.PlayerID
			}
		}
		withRoom(t, m, code, func(rm *room) { rm.removePlayerLocked(other) })
		var phase Phase
		withRoom(t, m, code, func(rm *room) { phase = rm.phase })
		if phase != PhaseGameOver {
			t.Fatalf("phase = %s, want game_over", phase)
		}
	})
}

func TestPlayAgain(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	// Force game over by skipping the single? total 2 rounds; skip both.
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, res[0].PlayerID)
	m.handleSkip(rm, host)
	m.handleNextRound(rm, host)
	m.handleSkip(rm, host)
	m.handleNextRound(rm, host)

	var phase Phase
	withRoom(t, m, code, func(r *room) { phase = r.phase })
	if phase != PhaseGameOver {
		t.Fatalf("phase = %s want game_over", phase)
	}
	rm = roomRef(t, m, code)
	m.handlePlayAgain(rm, host)
	var p2 Phase
	var roundNum, total int
	withRoom(t, m, code, func(r *room) {
		p2 = r.phase
		roundNum = r.roundNumber
		total = r.totalRounds
		for _, pl := range r.players {
			if pl.score != 0 {
				t.Fatalf("score not reset: %d", pl.score)
			}
		}
	})
	if p2 != PhaseLobby || roundNum != 0 || total != 2 {
		t.Fatalf("after play_again phase=%s round=%d total=%d", p2, roundNum, total)
	}
}

func TestApplySettingsValidation(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, res[0].PlayerID)
	_, _, c := attachFake(t, m, code, res[0].PlayerID)

	m.handleSetSettings(rm, host, inMsg{Settings: json.RawMessage(`{"roundSeconds":20}`)})
	if e := findMsg(drainAll(c), "error"); e == nil || e["code"] != "INVALID_SETTINGS" {
		t.Fatalf("expected INVALID_SETTINGS for 20s")
	}
	m.handleSetSettings(rm, host, inMsg{Settings: json.RawMessage(`{"roundSeconds":60,"mulligans":2,"wordPack":"easy"}`)})
	withRoom(t, m, code, func(r *room) {
		if r.settings.RoundSeconds != 60 || r.settings.Mulligans != 2 || r.settings.WordPack != "easy" {
			t.Fatalf("settings not applied: %+v", r.settings)
		}
	})
	// Non-host cannot change settings.
	_, nonHost, c2 := attachFake(t, m, code, res[1].PlayerID)
	m.handleSetSettings(rm, nonHost, inMsg{Settings: json.RawMessage(`{"roundSeconds":70}`)})
	if e := findMsg(drainAll(c2), "error"); e == nil || e["code"] != "FORBIDDEN" {
		t.Fatalf("expected FORBIDDEN for non-host")
	}
	// Invalid wordpack.
	m.handleSetSettings(rm, host, inMsg{Settings: json.RawMessage(`{"wordPack":"bogus"}`)})
}

func TestKickInLobby(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 3)
	rm := roomRef(t, m, code)
	host := playerRef(t, m, code, res[0].PlayerID)
	_, _, targetClient := attachFake(t, m, code, res[2].PlayerID)
	m.handleKick(rm, host, inMsg{PlayerID: res[2].PlayerID})
	var count int
	withRoom(t, m, code, func(r *room) { count = len(r.players) })
	if count != 2 {
		t.Fatalf("playerCount after kick = %d, want 2", count)
	}
	if k := findMsg(drainAll(targetClient), "kicked"); k == nil {
		t.Fatalf("kicked player did not receive kicked message")
	}
}

func TestDisconnectGraceReconnect(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{DisconnectGrace: 30 * time.Millisecond})
	code, res := setupRoom(t, m, 2)
	pid := res[1].PlayerID

	_, p, c1 := attachFake(t, m, code, pid)
	m.onDisconnect(code, pid, c1)
	withRoom(t, m, code, func(rm *room) {
		if rm.playerByIDLocked(pid).connected {
			t.Fatalf("player should be disconnected")
		}
	})
	// Reconnect before the grace timer fires.
	m.mu.Lock()
	p.connected = true
	p.sock = &client{out: make(chan []byte, 16)}
	if p.graceTimer != nil {
		p.graceTimer.Stop()
	}
	m.mu.Unlock()
	time.Sleep(60 * time.Millisecond)
	info, _ := m.RoomInfo(code)
	if info.PlayerCount != 2 {
		t.Fatalf("player removed despite reconnect: count=%d", info.PlayerCount)
	}
	// Now disconnect and let the grace expire.
	m.mu.Lock()
	c2 := &client{out: make(chan []byte, 16)}
	p.sock = c2
	p.connected = true
	m.mu.Unlock()
	m.onDisconnect(code, pid, c2)
	time.Sleep(80 * time.Millisecond)
	info, _ = m.RoomInfo(code)
	if info.PlayerCount != 1 {
		t.Fatalf("player not removed after grace: count=%d", info.PlayerCount)
	}
}

func TestConcurrentGuesses(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 4)
	startGame(t, m, code, res[0].PlayerID)
	rm := roomRef(t, m, code)

	var wg sync.WaitGroup
	for _, r := range res[1:] {
		_, p, _ := attachFake(t, m, code, r.PlayerID)
		wg.Add(1)
		go func(pp *player) {
			defer wg.Done()
			for i := 0; i < 5; i++ {
				m.handleGuess(rm, pp, inMsg{Text: "错误"})
			}
		}(p)
	}
	wg.Wait()
	// No panic / race; guesses capped at 30.
	withRoom(t, m, code, func(r *room) {
		if len(r.round.guesses) > 30 {
			t.Fatalf("guesses not capped: %d", len(r.round.guesses))
		}
	})
}

// TestGhostRoomReclaimedWhenNeverConnectsWS verifies that a room created over
// REST but never opened via WebSocket is reclaimed after CreateGrace, so
// programmatic room spam cannot pin memory forever (review S3).
func TestGhostRoomReclaimedWhenNeverConnectsWS(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{CreateGrace: 25 * time.Millisecond})
	res, err := m.CreateRoom("幽灵")
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	if _, ok := m.RoomInfo(res.Code); !ok {
		t.Fatalf("room should exist immediately after creation")
	}
	time.Sleep(120 * time.Millisecond)
	if _, ok := m.RoomInfo(res.Code); ok {
		t.Fatalf("ghost room should be reclaimed after the create grace")
	}
}

// TestGhostGraceDoesNotReclaimConnectedPlayer verifies the timer does not evict
// a player that actually connected a WebSocket.
func TestGhostGraceDoesNotReclaimConnectedPlayer(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{CreateGrace: 25 * time.Millisecond})
	res, err := m.CreateRoom("在线")
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	attachFake(t, m, res.Code, res.PlayerID) // simulates an open WS (sets sock)
	time.Sleep(120 * time.Millisecond)
	if _, ok := m.RoomInfo(res.Code); !ok {
		t.Fatalf("a connected room must not be reclaimed")
	}
}

// TestSingleCharHintBroadcastNeverLeaks is an integration-level check of the WS
// broadcast path: at 80% the guesser's client must receive a state message whose
// round.hint reveals the category/length but never the single-character answer.
func TestSingleCharHintBroadcastNeverLeaks(t *testing.T) {
	clk := newFakeClock()
	m := newMgr(clk, Options{})
	code, res := setupRoom(t, m, 2)
	startGame(t, m, code, res[0].PlayerID)
	did := drawerID(t, m, code)
	var guesserID string
	for _, r := range res {
		if r.PlayerID != did {
			guesserID = r.PlayerID
		}
	}
	// Attach a fake connection for the guesser and force a single-char word.
	_, _, gc := attachFake(t, m, code, guesserID)
	withRoom(t, m, code, func(rm *room) {
		rm.round.word = content.Word{Text: "猫", Category: "动物", Difficulty: 1}
		rm.round.hint = ""
	})
	drainAll(gc)                         // discard anything queued so far
	clk.Advance(8000 * time.Millisecond) // 80% of the 10s test round
	m.TickOnce()

	msgs := drainAll(gc)
	foundHint := false
	for _, msg := range msgs {
		if msg["type"] != "state" {
			continue
		}
		st, _ := msg["state"].(map[string]any)
		rnd, _ := st["round"].(map[string]any)
		if rnd == nil {
			continue
		}
		if h, ok := rnd["hint"]; ok && h != nil {
			hs, _ := h.(string)
			foundHint = true
			if strings.Contains(hs, "猫") {
				t.Fatalf("broadcast hint leaked single-char answer: %q", hs)
			}
			if !strings.Contains(hs, "1 个字") {
				t.Fatalf("expected category/length hint, got %q", hs)
			}
		}
	}
	if !foundHint {
		t.Fatalf("expected a hint-bearing state broadcast at 80%%")
	}
}

// capRecorder captures results written at game over.
type capRecorder struct{ results []store.GameResult }

func (c *capRecorder) SaveGallery(store.GalleryItem) error { return nil }
func (c *capRecorder) SaveGameResults(r []store.GameResult) error {
	c.results = append(c.results, r...)
	return nil
}

// TestSameUserMultipleSeatsWritesOneResult verifies that a single account
// occupying two seats yields exactly one game_result (its best rank), so
// GamesPlayed/Wins cannot be inflated (review S5).
func TestSameUserMultipleSeatsWritesOneResult(t *testing.T) {
	rec := &capRecorder{}
	m := New(Options{RoundDuration: 10 * time.Second}, rec, testLogger())
	same := "user-1"
	third := "user-2"
	res, err := m.CreateRoom("主", same)
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	if _, err := m.JoinRoom(res.Code, "副", same); err != nil { // same account, second seat
		t.Fatalf("JoinRoom same user: %v", err)
	}
	if _, err := m.JoinRoom(res.Code, "敌", third); err != nil {
		t.Fatalf("JoinRoom third: %v", err)
	}
	withRoom(t, m, res.Code, func(rm *room) {
		// Distinct scores so rank order is deterministic.
		rm.players[0].score = 100 // host (same)
		rm.players[1].score = 50  // second seat (same)
		rm.players[2].score = 20  // third
		rm.totalRounds = len(rm.players)
		rm.writeResultsLocked()
	})
	if len(rec.results) != 2 {
		t.Fatalf("expected 2 results (one per account), got %d: %+v", len(rec.results), rec.results)
	}
	var sameCount int
	for _, r := range rec.results {
		if r.UserID == same {
			sameCount++
			if r.Rank != 1 || r.Score != 100 {
				t.Fatalf("same-user result should be best seat (rank1 score100), got %+v", r)
			}
		}
	}
	if sameCount != 1 {
		t.Fatalf("account with two seats should have exactly 1 result, got %d", sameCount)
	}
}
