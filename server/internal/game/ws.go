package game

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"turtledraw/internal/turtle"
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 1024,
	CheckOrigin:     func(r *http.Request) bool { return true },
}

// client is one physical WebSocket connection. All writes go through a single
// writer goroutine so the underlying conn is never written concurrently.
type client struct {
	conn *websocket.Conn
	mu   sync.Mutex
	out  chan []byte
	done bool
}

func newClient(conn *websocket.Conn) *client {
	return &client{conn: conn, out: make(chan []byte, 64)}
}

func (c *client) enqueueJSON(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.done {
		return
	}
	select {
	case c.out <- b:
	default: // drop if the client is not keeping up
	}
}

// close abruptly tears the connection down (buffered messages may be dropped).
func (c *client) close() {
	c.mu.Lock()
	if c.done {
		c.mu.Unlock()
		return
	}
	c.done = true
	close(c.out)
	c.mu.Unlock()
	c.conn.Close()
}

// sendJSONThenClose enqueues a final message and closes the send channel so the
// writer flushes it before closing the socket.
func (c *client) sendJSONThenClose(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		c.close()
		return
	}
	c.mu.Lock()
	if c.done {
		c.mu.Unlock()
		return
	}
	c.done = true
	select {
	case c.out <- b:
	default:
	}
	close(c.out)
	c.mu.Unlock()
}

func (c *client) writePump() {
	for b := range c.out {
		_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := c.conn.WriteMessage(websocket.TextMessage, b); err != nil {
			c.conn.Close()
			return
		}
	}
	c.conn.Close()
}

func (c *client) error(code, message string, line, col int) {
	c.enqueueJSON(errorMsg{Type: "error", Code: code, Message: message, Line: line, Column: col})
}

func closeWithCode(conn *websocket.Conn, code int) {
	msg := websocket.FormatCloseMessage(code, "")
	_ = conn.WriteControl(websocket.CloseMessage, msg, time.Now().Add(time.Second))
	conn.Close()
}

// ServeWS upgrades and runs a room WebSocket connection.
func (m *Manager) ServeWS(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("room")
	pid := r.URL.Query().Get("player")
	token := r.URL.Query().Get("token")

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	conn.SetReadLimit(64 * 1024)

	m.mu.Lock()
	rm := m.rooms[code]
	if rm == nil {
		m.mu.Unlock()
		closeWithCode(conn, 4404)
		return
	}
	p := rm.playerByIDLocked(pid)
	if p == nil || p.token != token {
		m.mu.Unlock()
		closeWithCode(conn, 4401)
		return
	}
	c := newClient(conn)
	old := p.sock
	p.sock = c
	p.connected = true
	if p.createTimer != nil {
		p.createTimer.Stop()
		p.createTimer = nil
	}
	if p.graceTimer != nil {
		p.graceTimer.Stop()
		p.graceTimer = nil
	}
	m.broadcastLocked(rm) // buffers initial personalised state for c and updates others
	m.mu.Unlock()

	if old != nil {
		old.close()
	}
	go c.writePump()

	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err,
				websocket.CloseNormalClosure, websocket.CloseGoingAway,
				websocket.CloseAbnormalClosure, websocket.CloseNoStatusReceived) {
				m.log.Warn("ws read error", "room", code, "playerId", pid, "err", err)
			}
			break
		}
		m.handleClientMessage(code, pid, c, data)
	}
	m.onDisconnect(code, pid, c)
}

// broadcastLocked enqueues a personalised state snapshot to every connected
// player. The caller must hold m.mu.
func (m *Manager) broadcastLocked(rm *room) {
	st := m.nowMs()
	for _, p := range rm.players {
		if p.sock == nil {
			continue
		}
		p.sock.enqueueJSON(stateMsg{Type: "state", State: rm.snapshotLocked(p.id), ServerTime: st})
	}
}

func (m *Manager) onDisconnect(code, pid string, c *client) {
	m.mu.Lock()
	rm := m.rooms[code]
	if rm == nil {
		m.mu.Unlock()
		return
	}
	p := rm.playerByIDLocked(pid)
	if p == nil || p.sock != c {
		// Already removed, or superseded by a newer connection.
		m.mu.Unlock()
		return
	}
	p.connected = false
	p.sock = nil
	grace := m.opts.DisconnectGrace
	if grace > 0 {
		p.graceTimer = time.AfterFunc(grace, func() { m.expirePlayer(code, pid) })
	} else {
		rm.removePlayerLocked(pid)
	}
	m.broadcastLocked(rm)
	m.mu.Unlock()
}

func (m *Manager) expirePlayer(code, pid string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		return
	}
	p := rm.playerByIDLocked(pid)
	if p == nil || p.connected || p.sock != nil {
		return // reconnected or already gone
	}
	m.log.Info("player expired", "code", code, "playerId", pid)
	rm.removePlayerLocked(pid)
}

func (m *Manager) handleClientMessage(code, pid string, c *client, data []byte) {
	var msg inMsg
	if err := json.Unmarshal(data, &msg); err != nil {
		c.error("BAD_MESSAGE", "消息格式不正确", 0, 0)
		return
	}
	if msg.Type == "ping" {
		c.enqueueJSON(pongMsg{Type: "pong", T: msg.T})
		return
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		return
	}
	p := rm.playerByIDLocked(pid)
	if p == nil || p.sock != c {
		return
	}

	switch msg.Type {
	case "set_settings":
		m.handleSetSettings(rm, p, msg)
	case "start_game":
		m.handleStartGame(rm, p)
	case "run_program":
		m.handleRunProgram(rm, p, msg)
	case "clear_canvas":
		m.handleClearCanvas(rm, p)
	case "guess":
		m.handleGuess(rm, p, msg)
	case "reroll_word":
		m.handleReroll(rm, p)
	case "skip_round":
		m.handleSkip(rm, p)
	case "next_round":
		m.handleNextRound(rm, p)
	case "play_again":
		m.handlePlayAgain(rm, p)
	case "kick_player":
		m.handleKick(rm, p, msg)
	case "leave_room":
		rm.removePlayerLocked(p.id)
	default:
		p.sock.error("UNKNOWN_MESSAGE", "未知的消息类型", 0, 0)
	}
}

func (m *Manager) handleSetSettings(rm *room, p *player, msg inMsg) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以修改设置", 0, 0)
		return
	}
	if rm.phase != PhaseLobby {
		p.sock.error("INVALID_STATE", "只能在大厅修改设置", 0, 0)
		return
	}
	if mStr, ok := rm.applySettingsLocked(msg.Settings); !ok {
		p.sock.error("INVALID_SETTINGS", mStr, 0, 0)
		return
	}
	m.broadcastLocked(rm)
}

func (m *Manager) handleStartGame(rm *room, p *player) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以开始游戏", 0, 0)
		return
	}
	if rm.phase != PhaseLobby {
		p.sock.error("INVALID_STATE", "游戏已经开始", 0, 0)
		return
	}
	if rm.connectedCountLocked() < minPlayers {
		p.sock.error("NOT_ENOUGH_PLAYERS", "至少需要 2 名在线玩家", 0, 0)
		return
	}
	ids := make([]string, 0, len(rm.players))
	for _, pl := range rm.players {
		ids = append(ids, pl.id)
		pl.score = 0
		pl.hasGuessed = false
	}
	m.rng.Shuffle(len(ids), func(i, j int) { ids[i], ids[j] = ids[j], ids[i] })
	rm.drawOrder = ids
	rm.totalRounds = len(ids)
	rm.roundNumber = 0
	rm.round = nil
	rm.lastRound = nil
	rm.usedWords = map[string]bool{}
	rm.resultsSaved = false
	rm.beginRoundLocked(0)
	m.log.Info("game started", "code", rm.code, "players", len(ids))
	m.broadcastLocked(rm)
}

func (m *Manager) handleRunProgram(rm *room, p *player, msg inMsg) {
	if rm.phase != PhaseDrawing || rm.round == nil || rm.round.drawerID != p.id {
		p.sock.error("FORBIDDEN", "只有当前程序员可以运行程序", 0, 0)
		return
	}
	if !rateLimit(&p.runTimes, m.nowMs()) {
		p.sock.error("RATE_LIMITED", "操作太频繁，请稍后再试", 0, 0)
		return
	}
	allow := rm.settings.AllowMacros
	res, terr := turtle.Eval(msg.Source, turtle.Options{MaxCommands: rm.settings.MaxCommands, AllowMacros: &allow})
	if terr != nil {
		p.sock.error(terr.Code, terr.Message, terr.Line, terr.Column)
		return
	}
	r := rm.round
	r.canvas.strokes = res.Strokes
	r.canvas.commandCount = res.CommandCount
	r.canvas.warnings = res.Warnings
	r.canvas.source = msg.Source
	r.canvas.runID = rm.nextRunLocked()
	r.canvas.updatedAt = m.nowMs()
	m.broadcastLocked(rm)
}

func (m *Manager) handleClearCanvas(rm *room, p *player) {
	if rm.phase != PhaseDrawing || rm.round == nil || rm.round.drawerID != p.id {
		p.sock.error("FORBIDDEN", "只有当前程序员可以清空画布", 0, 0)
		return
	}
	rm.round.canvas = canvas{strokes: []turtle.Stroke{}, warnings: []string{}, runID: rm.nextRunLocked(), updatedAt: m.nowMs()}
	m.broadcastLocked(rm)
}

func (rm *room) allGuessersDoneLocked() bool {
	guessers := 0
	for _, pl := range rm.players {
		if pl.id == rm.round.drawerID || !pl.connected {
			continue
		}
		guessers++
		if !pl.hasGuessed {
			return false
		}
	}
	return guessers > 0
}

func (m *Manager) handleGuess(rm *room, p *player, msg inMsg) {
	if rm.phase != PhaseDrawing || rm.round == nil {
		p.sock.error("INVALID_STATE", "现在不能猜词", 0, 0)
		return
	}
	if rm.round.drawerID == p.id {
		p.sock.error("FORBIDDEN", "程序员不能猜词", 0, 0)
		return
	}
	if p.hasGuessed {
		p.sock.error("ALREADY_GUESSED", "你已经猜中了", 0, 0)
		return
	}
	trimmed := strings.TrimSpace(msg.Text)
	if trimmed == "" || len([]rune(trimmed)) > 32 {
		p.sock.error("INVALID_GUESS", "猜词无效", 0, 0)
		return
	}
	if !rateLimit(&p.guessTimes, m.nowMs()) {
		p.sock.error("RATE_LIMITED", "猜词太快了，请慢一点", 0, 0)
		return
	}
	norm := normalizeGuess(trimmed)
	r := rm.round
	if matchesWord(norm, r.word) {
		p.hasGuessed = true
		r.correctCount++
		r.correctOrder = append(r.correctOrder, p.id)
		p.sock.enqueueJSON(guessResultMsg{Type: "guess_result", Correct: true, Text: msg.Text})
		if rm.allGuessersDoneLocked() {
			rm.endRoundLocked("all_guessed", false)
		} else {
			m.broadcastLocked(rm)
		}
		return
	}
	r.guesses = append(r.guesses, guess{
		id:       "g_" + m.randHex(4),
		playerID: p.id,
		nickname: p.nickname,
		text:     trimmed,
		at:       m.nowMs(),
	})
	if len(r.guesses) > 30 {
		r.guesses = r.guesses[len(r.guesses)-30:]
	}
	m.broadcastLocked(rm)
	p.sock.enqueueJSON(guessResultMsg{Type: "guess_result", Correct: false, Text: msg.Text})
}

func (m *Manager) handleReroll(rm *room, p *player) {
	if rm.phase != PhaseDrawing || rm.round == nil || rm.round.drawerID != p.id {
		p.sock.error("FORBIDDEN", "只有当前程序员可以换词", 0, 0)
		return
	}
	r := rm.round
	if r.mulligansLeft <= 0 {
		p.sock.error("NO_MULLIGANS", "没有换词次数了", 0, 0)
		return
	}
	newWord := rm.chooseDifferentWordLocked(r.word.Text)
	r.word = newWord
	r.mulligansLeft--
	rm.usedWords[newWord.Text] = true
	r.canvas = canvas{strokes: []turtle.Stroke{}, warnings: []string{}, runID: rm.nextRunLocked(), updatedAt: m.nowMs()}
	r.guesses = nil
	r.correctCount = 0
	r.correctOrder = nil
	for _, pl := range rm.players {
		pl.hasGuessed = false
	}
	r.hint = rm.computeHintLocked(r, m.nowMs())
	m.broadcastLocked(rm)
}

func (m *Manager) handleSkip(rm *room, p *player) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以跳过回合", 0, 0)
		return
	}
	if rm.phase != PhaseDrawing {
		p.sock.error("INVALID_STATE", "现在不能跳过回合", 0, 0)
		return
	}
	rm.endRoundLocked("skipped", false)
}

func (m *Manager) handleNextRound(rm *room, p *player) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以进入下一轮", 0, 0)
		return
	}
	if rm.phase != PhaseRoundEnd {
		p.sock.error("INVALID_STATE", "现在不能进入下一轮", 0, 0)
		return
	}
	rm.advanceLocked()
}

func (m *Manager) handlePlayAgain(rm *room, p *player) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以再来一局", 0, 0)
		return
	}
	if rm.phase != PhaseGameOver {
		p.sock.error("INVALID_STATE", "现在不能重新开始", 0, 0)
		return
	}
	kept := make([]*player, 0, len(rm.players))
	for _, pl := range rm.players {
		if pl.connected {
			kept = append(kept, pl)
		}
	}
	rm.players = kept
	for _, pl := range rm.players {
		pl.score = 0
		pl.hasGuessed = false
	}
	rm.phase = PhaseLobby
	rm.round = nil
	rm.lastRound = nil
	rm.drawOrder = nil
	rm.roundNumber = 0
	rm.roundEndsAt = 0
	rm.usedWords = map[string]bool{}
	rm.resultsSaved = false
	rm.totalRounds = len(rm.players)
	if len(rm.players) == 0 {
		delete(m.rooms, rm.code)
		return
	}
	if rm.playerByIDLocked(rm.hostID) == nil {
		rm.transferHostLocked()
	}
	m.broadcastLocked(rm)
}

func (m *Manager) handleKick(rm *room, p *player, msg inMsg) {
	if p.id != rm.hostID {
		p.sock.error("FORBIDDEN", "只有房主可以踢人", 0, 0)
		return
	}
	if rm.phase != PhaseLobby {
		p.sock.error("INVALID_STATE", "只能在大厅踢人", 0, 0)
		return
	}
	if msg.PlayerID == "" || msg.PlayerID == p.id {
		p.sock.error("INVALID_TARGET", "不能踢出该玩家", 0, 0)
		return
	}
	target := rm.playerByIDLocked(msg.PlayerID)
	if target == nil {
		p.sock.error("PLAYER_NOT_FOUND", "玩家不存在", 0, 0)
		return
	}
	if target.sock != nil {
		target.sock.sendJSONThenClose(kickedMsg{Type: "kicked", Reason: "你被房主移出房间"})
	}
	rm.removePlayerLocked(target.id)
	m.log.Info("player kicked", "code", rm.code, "playerId", target.id)
}
