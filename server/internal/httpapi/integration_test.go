package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"turtledraw/internal/auth"
	"turtledraw/internal/content"
	"turtledraw/internal/game"
	"turtledraw/internal/httpapi"
	"turtledraw/internal/store"
)

// testAuthService builds an auth service with cheap params for fast tests.
func testAuthService(t *testing.T, st *store.Store, logger *slog.Logger) *auth.Service {
	t.Helper()
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	cipher, err := auth.NewSecretCipher(key)
	if err != nil {
		t.Fatalf("cipher: %v", err)
	}
	return auth.NewService(auth.Config{
		Store:               st,
		Argon2:              auth.TestArgon2Params,
		Limiter:             auth.NewLimiter(nil),
		Cipher:              cipher,
		PublicBaseURL:       "http://example.com",
		RegistrationEnabled: true,
		SessionTTL:          time.Hour,
		Logger:              logger,
	})
}

func newServer(t *testing.T) (*httptest.Server, *game.Manager, *store.Store) {
	t.Helper()
	ts, mgr, st, _ := newServerWithAuth(t)
	return ts, mgr, st
}

func newServerWithAuth(t *testing.T) (*httptest.Server, *game.Manager, *store.Store, *auth.Service) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
	mgr := game.New(game.Options{
		RoundDuration:   10 * time.Second,
		RoundEndDelay:   10 * time.Second,
		DisconnectGrace: 5 * time.Second,
		Tick:            20 * time.Millisecond,
	}, st, logger)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go mgr.Start(ctx)

	svc := testAuthService(t, st, logger)
	webDir := filepath.Join(t.TempDir(), "nope")
	srv := httpapi.New(mgr, st, webDir, logger, svc, httpapi.Config{
		CookieSecure:  "false",
		PublicBaseURL: "http://example.com",
		SessionTTL:    time.Hour,
	})
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); st.Close() })
	return ts, mgr, st, svc
}

func postJSON(t *testing.T, url string, body any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	resp, err := http.Post(url, "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatalf("POST %s: %v", url, err)
	}
	defer resp.Body.Close()
	return resp.StatusCode, decodeBody(t, resp.Body)
}

func getJSON(t *testing.T, url string) (int, map[string]any) {
	t.Helper()
	resp, err := http.Get(url)
	if err != nil {
		t.Fatalf("GET %s: %v", url, err)
	}
	defer resp.Body.Close()
	return resp.StatusCode, decodeBody(t, resp.Body)
}

func decodeBody(t *testing.T, r io.Reader) map[string]any {
	t.Helper()
	var m map[string]any
	data, _ := io.ReadAll(r)
	if len(data) > 0 {
		if err := json.Unmarshal(data, &m); err != nil {
			t.Fatalf("decode %q: %v", string(data), err)
		}
	}
	return m
}

func TestHealthAndMeta(t *testing.T) {
	ts, _, _ := newServer(t)
	code, body := getJSON(t, ts.URL+"/api/health")
	if code != 200 || body["ok"] != true {
		t.Fatalf("health = %d %v", code, body)
	}
	code, meta := getJSON(t, ts.URL+"/api/meta")
	if code != 200 || meta["version"] != "1.0.0" {
		t.Fatalf("meta = %d %v", code, meta)
	}
	packs, _ := meta["wordPacks"].([]any)
	if len(packs) != 3 {
		t.Fatalf("wordPacks = %v", meta["wordPacks"])
	}
}

func TestCreateJoinInfo(t *testing.T) {
	ts, _, _ := newServer(t)
	code, host := postJSON(t, ts.URL+"/api/rooms", map[string]any{"nickname": "房主"})
	if code != 201 || host["code"] == "" || host["token"] == "" {
		t.Fatalf("create = %d %v", code, host)
	}
	roomCode := host["code"].(string)
	if s, _ := host["state"].(map[string]any); s["phase"] != "lobby" {
		t.Fatalf("state phase = %v", s["phase"])
	}
	code, _ = postJSON(t, ts.URL+"/api/rooms/"+roomCode+"/join", map[string]any{"nickname": "小龟"})
	if code != 201 {
		t.Fatalf("join status = %d", code)
	}
	code, info := getJSON(t, ts.URL+"/api/rooms/"+roomCode)
	if code != 200 || info["playerCount"].(float64) != 2 || info["joinable"] != true {
		t.Fatalf("info = %d %v", code, info)
	}
	if code, _ := getJSON(t, ts.URL+"/api/rooms/ZZZZZ"); code != 404 {
		t.Fatalf("missing room status = %d", code)
	}
	// Empty nickname -> 400.
	if code, _ := postJSON(t, ts.URL+"/api/rooms", map[string]any{"nickname": "  "}); code != 400 {
		t.Fatalf("empty nickname status = %d", code)
	}
}

func TestDailyFlow(t *testing.T) {
	ts, _, _ := newServer(t)
	day := "2026-03-05"
	problem, _, _ := content.ProblemForDate(day)

	code, body := getJSON(t, ts.URL+"/api/daily?date="+day+"&clientId=c1")
	if code != 200 {
		t.Fatalf("daily get status = %d", code)
	}
	if body["title"] != problem.Title || int(body["par"].(float64)) != problem.Par {
		t.Fatalf("daily get = %v", body)
	}
	if body["solution"] != nil {
		t.Fatalf("solution must be null before passing")
	}

	// Locked solution before passing.
	if code, _ := getJSON(t, ts.URL+"/api/daily/solution?date="+day+"&clientId=c1"); code != 403 {
		t.Fatalf("solution before pass status = %d, want 403", code)
	}

	// Invalid program -> ok:false with error code.
	code, bad := postJSON(t, ts.URL+"/api/daily/submit", map[string]any{"date": day, "clientId": "c1", "commands": "起飞 100"})
	if code != 200 || bad["ok"] != false {
		t.Fatalf("bad submit = %d %v", code, bad)
	}
	if e, _ := bad["error"].(map[string]any); e["code"] != "UNKNOWN_COMMAND" {
		t.Fatalf("bad submit error = %v", bad["error"])
	}

	// Reference solution passes with 3 stars.
	code, ok := postJSON(t, ts.URL+"/api/daily/submit", map[string]any{"date": day, "clientId": "c1", "commands": problem.Commands})
	if code != 200 || ok["ok"] != true || ok["pass"] != true {
		t.Fatalf("reference submit = %d %v", code, ok)
	}
	if int(ok["stars"].(float64)) != 3 {
		t.Fatalf("reference stars = %v", ok["stars"])
	}
	if ok["solution"] == nil {
		t.Fatalf("solution should be returned after passing")
	}

	// Now the daily GET reports youPassed and exposes the solution.
	_, body = getJSON(t, ts.URL+"/api/daily?date="+day+"&clientId=c1")
	today := body["today"].(map[string]any)
	if today["youPassed"] != true || body["solution"] == nil {
		t.Fatalf("after pass daily = %v", body)
	}
	// A different client still cannot see a solution.
	if code, _ := getJSON(t, ts.URL+"/api/daily/solution?date="+day+"&clientId=other"); code != 403 {
		t.Fatalf("other client solution status = %d, want 403", code)
	}
	// Passing client can fetch the solution.
	code, sol := getJSON(t, ts.URL+"/api/daily/solution?date="+day+"&clientId=c1")
	if code != 200 || sol["commands"] == "" {
		t.Fatalf("solution fetch = %d %v", code, sol)
	}
	// Invalid date.
	if code, _ := getJSON(t, ts.URL+"/api/daily?date=nope"); code != 400 {
		t.Fatalf("invalid date status = %d", code)
	}
}

// --- WebSocket helpers ---

type wsClient struct {
	t    *testing.T
	conn *websocket.Conn
}

func dialWS(t *testing.T, ts *httptest.Server, code, pid, token string) *wsClient {
	t.Helper()
	u := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws?room=" + code + "&player=" + pid + "&token=" + token
	conn, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("dial ws: %v", err)
	}
	c := &wsClient{t: t, conn: conn}
	t.Cleanup(func() { conn.Close() })
	return c
}

func (w *wsClient) send(v any) {
	w.t.Helper()
	if err := w.conn.WriteJSON(v); err != nil {
		w.t.Fatalf("ws write: %v", err)
	}
}

func (w *wsClient) readMsg(timeout time.Duration) (map[string]any, error) {
	_ = w.conn.SetReadDeadline(time.Now().Add(timeout))
	_, data, err := w.conn.ReadMessage()
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}
	return m, nil
}

func (w *wsClient) readUntil(timeout time.Duration, pred func(map[string]any) bool) map[string]any {
	w.t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		if time.Now().After(deadline) {
			w.t.Fatalf("timeout waiting for ws message")
		}
		m, err := w.readMsg(time.Until(deadline))
		if err != nil {
			w.t.Fatalf("ws read: %v", err)
		}
		if pred(m) {
			return m
		}
	}
}

func stateOf(m map[string]any) map[string]any {
	s, _ := m["state"].(map[string]any)
	return s
}
func roundOf(m map[string]any) map[string]any {
	r, _ := stateOf(m)["round"].(map[string]any)
	return r
}

func isState(m map[string]any) bool { return m["type"] == "state" }
func phaseIs(phase string) func(map[string]any) bool {
	return func(m map[string]any) bool { return isState(m) && stateOf(m)["phase"] == phase }
}

func findPlayer(state map[string]any, pred func(p map[string]any) bool) map[string]any {
	players, _ := state["players"].([]any)
	for _, pl := range players {
		if p, ok := pl.(map[string]any); ok && pred(p) {
			return p
		}
	}
	return nil
}

func expectCloseCode(t *testing.T, ts *httptest.Server, code, pid, token string, want int) {
	t.Helper()
	u := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws?room=" + code + "&player=" + pid + "&token=" + token
	conn, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, err = conn.ReadMessage()
	if err == nil {
		t.Fatalf("expected close, got message")
	}
	if ce, ok := err.(*websocket.CloseError); ok {
		if ce.Code != want {
			t.Fatalf("close code = %d, want %d", ce.Code, want)
		}
	}
}

func TestWebSocketRejections(t *testing.T) {
	ts, _, _ := newServer(t)
	_, host := postJSON(t, ts.URL+"/api/rooms", map[string]any{"nickname": "房主"})
	roomCode := host["code"].(string)
	pid := host["playerId"].(string)
	token := host["token"].(string)

	expectCloseCode(t, ts, roomCode, pid, "wrong-token", 4401)
	expectCloseCode(t, ts, "ZZZZZ", pid, token, 4404)
}

func TestWebSocketFullGame(t *testing.T) {
	ts, _, st := newServer(t)

	_, hostRes := postJSON(t, ts.URL+"/api/rooms", map[string]any{"nickname": "房主"})
	roomCode := hostRes["code"].(string)
	_, g1Res := postJSON(t, ts.URL+"/api/rooms/"+roomCode+"/join", map[string]any{"nickname": "玩家2"})
	_, g2Res := postJSON(t, ts.URL+"/api/rooms/"+roomCode+"/join", map[string]any{"nickname": "玩家3"})

	hostID := hostRes["playerId"].(string)
	g1ID := g1Res["playerId"].(string)
	g2ID := g2Res["playerId"].(string)

	hw := dialWS(t, ts, roomCode, hostID, hostRes["token"].(string))
	g1w := dialWS(t, ts, roomCode, g1ID, g1Res["token"].(string))
	g2w := dialWS(t, ts, roomCode, g2ID, g2Res["token"].(string))

	// Consume initial lobby state on each connection.
	for _, w := range []*wsClient{hw, g1w, g2w} {
		w.readUntil(3*time.Second, phaseIs("lobby"))
	}

	// Host starts the game.
	hw.send(map[string]any{"type": "start_game"})
	clients := map[string]*wsClient{hostID: hw, g1ID: g1w, g2ID: g2w}
	states := map[string]map[string]any{}
	for id, w := range clients {
		states[id] = w.readUntil(3*time.Second, phaseIs("drawing"))
	}

	// Find drawer + word (only the drawer's snapshot has the word).
	var drawerID string
	for id, s := range states {
		if roundOf(s)["word"] != nil {
			drawerID = id
		}
	}
	if drawerID == "" {
		for id, s := range states {
			t.Logf("id=%s phase=%v round=%v", id, stateOf(s)["phase"], roundOf(s))
		}
		t.Fatalf("no drawer state with a word found")
	}
	// The drawer must be the one flagged isDrawer.
	if findPlayer(stateOf(states[drawerID]), func(p map[string]any) bool { return p["id"] == drawerID })["isDrawer"] != true {
		t.Fatalf("word-bearing player is not flagged isDrawer")
	}
	word, _ := roundOf(states[drawerID])["word"].(string)
	if word == "" {
		t.Fatalf("drawer did not receive a word")
	}
	// Non-drawers must NOT see the word during drawing.
	for id, s := range states {
		if id == drawerID {
			continue
		}
		if roundOf(s)["word"] != nil {
			t.Fatalf("non-drawer %s received word during drawing", id)
		}
	}
	if roundOf(states[drawerID])["word"] == nil {
		t.Fatalf("drawer word missing")
	}

	// Drawer runs a program.
	clients[drawerID].send(map[string]any{"type": "run_program", "source": "落笔\n前进 100\n右转 90\n前进 100"})
	for _, w := range clients {
		w.readUntil(3*time.Second, func(m map[string]any) bool {
			r := roundOf(m)
			if r == nil {
				return false
			}
			cv, _ := r["canvas"].(map[string]any)
			return cv != nil && cv["commandCount"].(float64) > 0
		})
	}

	// Pick two guessers.
	var guessers []string
	for id := range clients {
		if id != drawerID {
			guessers = append(guessers, id)
		}
	}

	// Wrong guess.
	clients[guessers[0]].send(map[string]any{"type": "guess", "text": "肯定不对的词"})
	gr := clients[guessers[0]].readUntil(3*time.Second, func(m map[string]any) bool { return m["type"] == "guess_result" })
	if gr["correct"] != false {
		t.Fatalf("wrong guess result = %v", gr)
	}

	// First correct guess.
	clients[guessers[0]].send(map[string]any{"type": "guess", "text": word})
	gr = clients[guessers[0]].readUntil(3*time.Second, func(m map[string]any) bool {
		return m["type"] == "guess_result" && m["correct"] == true
	})
	// Second correct guess ends the round.
	clients[guessers[1]].send(map[string]any{"type": "guess", "text": word})

	endState := hw.readUntil(3*time.Second, phaseIs("round_end"))
	lastRound, _ := endState["state"].(map[string]any)["lastRound"].(map[string]any)
	if lastRound["reason"] != "all_guessed" {
		t.Fatalf("lastRound reason = %v", lastRound["reason"])
	}
	// Word is public at round_end for everyone.
	if roundOf(endState)["word"] == nil {
		t.Fatalf("word should be public at round_end")
	}
	if r := roundOf(endState); r["endsAt"].(float64) != 0 {
		t.Fatalf("round_end endsAt should be 0")
	}

	// Gallery should have been written for the non-skipped round.
	_, gallery := getJSON(t, ts.URL+"/api/gallery")
	if int(gallery["total"].(float64)) < 1 {
		t.Fatalf("gallery total = %v, want >=1", gallery["total"])
	}
	_ = st

	// Advance to round 2.
	hw.send(map[string]any{"type": "next_round"})
	r2 := hw.readUntil(3*time.Second, phaseIs("drawing"))
	if int(roundOf(r2)["number"].(float64)) != 2 {
		t.Fatalf("round number = %v, want 2", roundOf(r2)["number"])
	}

	// Skip round 2, advance, skip round 3, advance -> game_over.
	hw.send(map[string]any{"type": "skip_round"})
	hw.readUntil(3*time.Second, phaseIs("round_end"))
	hw.send(map[string]any{"type": "next_round"})
	hw.readUntil(3*time.Second, phaseIs("drawing"))
	hw.send(map[string]any{"type": "skip_round"})
	hw.readUntil(3*time.Second, phaseIs("round_end"))
	hw.send(map[string]any{"type": "next_round"})
	over := hw.readUntil(3*time.Second, phaseIs("game_over"))
	if roundOf(over)["word"] == nil {
		t.Fatalf("game_over round word should be public")
	}

	// Play again returns to lobby with scores reset.
	hw.send(map[string]any{"type": "play_again"})
	lob := hw.readUntil(3*time.Second, phaseIs("lobby"))
	if int(stateOf(lob)["roundNumber"].(float64)) != 0 {
		t.Fatalf("roundNumber after play_again = %v", stateOf(lob)["roundNumber"])
	}
	for _, pl := range stateOf(lob)["players"].([]any) {
		p := pl.(map[string]any)
		if p["score"].(float64) != 0 {
			t.Fatalf("score not reset: %v", p["score"])
		}
	}
}
