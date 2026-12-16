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
	"sync"
	"testing"
	"time"

	"turtledraw/internal/auth"
	"turtledraw/internal/content"
	"turtledraw/internal/game"
	"turtledraw/internal/httpapi"
	"turtledraw/internal/store"
)

const testPW = "Tr0ub4dor&3xyz"

// --- tiny HTTP client with a manual cookie jar ---

type apiClient struct {
	t      *testing.T
	base   string
	cookie string
}

func newClient(t *testing.T, ts *httptest.Server) *apiClient {
	return &apiClient{t: t, base: ts.URL}
}

func (c *apiClient) do(method, path string, body any, csrf bool, origin string) (int, map[string]any, http.Header) {
	c.t.Helper()
	var rdr io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.base+path, rdr)
	if err != nil {
		c.t.Fatalf("new request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if csrf {
		req.Header.Set("X-Requested-With", "turtledraw")
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if c.cookie != "" {
		req.Header.Set("Cookie", "td_session="+c.cookie)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	for _, ck := range resp.Cookies() {
		if ck.Name == auth.SessionCookieName {
			if ck.Value == "" || ck.MaxAge < 0 {
				c.cookie = ""
			} else {
				c.cookie = ck.Value
			}
		}
	}
	data, _ := io.ReadAll(resp.Body)
	var m map[string]any
	if len(data) > 0 {
		_ = json.Unmarshal(data, &m)
	}
	return resp.StatusCode, m, resp.Header
}

func (c *apiClient) get(path string) (int, map[string]any, http.Header) {
	return c.do("GET", path, nil, false, "")
}
func (c *apiClient) post(path string, body any, csrf bool) (int, map[string]any, http.Header) {
	return c.do("POST", path, body, csrf, "")
}
func (c *apiClient) del(path string, csrf bool) (int, map[string]any, http.Header) {
	return c.do("DELETE", path, nil, csrf, "")
}

func errCode(m map[string]any) string {
	if e, ok := m["error"].(map[string]any); ok {
		s, _ := e["code"].(string)
		return s
	}
	return ""
}

func userIDOf(t *testing.T, c *apiClient) string {
	t.Helper()
	code, m, _ := c.get("/api/auth/me")
	if code != 200 {
		t.Fatalf("me status = %d %v", code, m)
	}
	u, _ := m["user"].(map[string]any)
	id, _ := u["id"].(string)
	return id
}

func (c *apiClient) register(username, email, password string) {
	c.t.Helper()
	code, m, _ := c.post("/api/auth/register", map[string]any{
		"username": username, "email": email, "password": password,
	}, true)
	if code != 201 {
		c.t.Fatalf("register %s = %d %v", username, code, m)
	}
	if c.cookie == "" {
		c.t.Fatalf("register did not set a cookie")
	}
}

// --- tests ---

func TestAuthConfigAndSecurity(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)

	code, m, h := c.get("/api/auth/config")
	if code != 200 {
		t.Fatalf("config status = %d", code)
	}
	if m["registrationEnabled"] != true || m["smtpEnabled"] != false {
		t.Fatalf("config = %v", m)
	}
	if int(m["passwordMinLength"].(float64)) != 10 {
		t.Fatalf("passwordMinLength = %v", m["passwordMinLength"])
	}
	// Cache-Control: no-store on auth endpoints.
	if h.Get("Cache-Control") != "no-store" {
		t.Fatalf("config Cache-Control = %q", h.Get("Cache-Control"))
	}

	// Health endpoint carries security headers too.
	code, m, h = c.get("/api/health")
	if code != 200 || m["ok"] != true {
		t.Fatalf("health = %d %v", code, m)
	}
	if h.Get("X-Content-Type-Options") != "nosniff" ||
		h.Get("X-Frame-Options") != "DENY" ||
		h.Get("Referrer-Policy") != "same-origin" {
		t.Fatalf("missing security headers: %v", h)
	}
	if !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'self'") {
		t.Fatalf("missing CSP: %q", h.Get("Content-Security-Policy"))
	}
}

func TestAuthRegisterMeLogoutLogin(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	body := map[string]any{"username": "alice", "email": "alice@example.com", "password": testPW}

	// Missing CSRF header -> 403.
	if code, m, _ := c.post("/api/auth/register", body, false); code != 403 || errCode(m) != "CSRF_FAILED" {
		t.Fatalf("no-csrf register = %d %v", code, m)
	}
	// Origin mismatch -> 403.
	if code, m, _ := c.do("POST", "/api/auth/register", body, true, "http://evil.example"); code != 403 || errCode(m) != "CSRF_FAILED" {
		t.Fatalf("bad-origin register = %d %v", code, m)
	}
	// Origin matching PUBLIC_BASE_URL is allowed.
	code, m, h := c.do("POST", "/api/auth/register", body, true, "http://example.com")
	if code != 201 {
		t.Fatalf("register status = %d %v", code, m)
	}
	u, _ := m["user"].(map[string]any)
	if u["username"] != "alice" || u["email"] != "alice@example.com" || u["twoFactorEnabled"] != false {
		t.Fatalf("user = %v", u)
	}
	if h.Get("Cache-Control") != "no-store" {
		t.Fatalf("register Cache-Control = %q", h.Get("Cache-Control"))
	}

	// me
	code, m, _ = c.get("/api/auth/me")
	if code != 200 {
		t.Fatalf("me = %d %v", code, m)
	}
	if _, ok := m["stats"].(map[string]any); !ok {
		t.Fatalf("me missing stats: %v", m)
	}
	if _, ok := m["recentWorks"].([]any); !ok {
		t.Fatalf("me recentWorks must be an array: %v", m)
	}

	// Weak password register -> 400 WEAK_PASSWORD.
	wc := newClient(t, ts)
	if code, m, _ := wc.post("/api/auth/register", map[string]any{"username": "weakling", "email": "w@example.com", "password": "short"}, true); code != 400 || errCode(m) != "WEAK_PASSWORD" {
		t.Fatalf("weak register = %d %v", code, m)
	}
	// Duplicate username / email.
	dc := newClient(t, ts)
	if code, m, _ := dc.post("/api/auth/register", map[string]any{"username": "alice", "email": "other@example.com", "password": testPW}, true); code != 409 || errCode(m) != "USERNAME_TAKEN" {
		t.Fatalf("dup username = %d %v", code, m)
	}
	dc2 := newClient(t, ts)
	if code, m, _ := dc2.post("/api/auth/register", map[string]any{"username": "alice2", "email": "alice@example.com", "password": testPW}, true); code != 409 || errCode(m) != "EMAIL_TAKEN" {
		t.Fatalf("dup email = %d %v", code, m)
	}

	// logout clears cookie and invalidates the session.
	if code, _, _ := c.post("/api/auth/logout", nil, true); code != 204 {
		t.Fatalf("logout status = %d", code)
	}
	if c.cookie != "" {
		t.Fatalf("cookie not cleared after logout")
	}
	if code, me, _ := c.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "after logout", code, me["user"])
	}

	// Login by username.
	lc := newClient(t, ts)
	if code, m, _ := lc.post("/api/auth/login", map[string]any{"identifier": "alice", "password": testPW}, true); code != 200 {
		t.Fatalf("login username = %d %v", code, m)
	}
	// Login by email (case-insensitive identifier).
	lc2 := newClient(t, ts)
	if code, m, _ := lc2.post("/api/auth/login", map[string]any{"identifier": "ALICE@Example.com", "password": testPW}, true); code != 200 {
		t.Fatalf("login email = %d %v", code, m)
	}
	// Wrong password and nonexistent user share one indistinguishable 401.
	wc2 := newClient(t, ts)
	_, mWrong, _ := wc2.post("/api/auth/login", map[string]any{"identifier": "alice", "password": "wrong-Pass-123"}, true)
	wc3 := newClient(t, ts)
	_, mNone, _ := wc3.post("/api/auth/login", map[string]any{"identifier": "nobody", "password": "wrong-Pass-123"}, true)
	if errCode(mWrong) != "INVALID_CREDENTIALS" || errCode(mNone) != "INVALID_CREDENTIALS" {
		t.Fatalf("credentials error codes: %s / %s", errCode(mWrong), errCode(mNone))
	}
	msgW, _ := mWrong["error"].(map[string]any)["message"].(string)
	msgN, _ := mNone["error"].(map[string]any)["message"].(string)
	if msgW != msgN {
		t.Fatalf("enumeration: messages differ %q vs %q", msgW, msgN)
	}
}

func TestAuthLoginLockout(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	c.register("locky", "locky@example.com", testPW)

	for i := 0; i < auth.IdentifierThreshold-1; i++ {
		if code, m, _ := c.post("/api/auth/login", map[string]any{"identifier": "locky", "password": "wrongPass-9"}, true); code != 401 || errCode(m) != "INVALID_CREDENTIALS" {
			t.Fatalf("attempt %d = %d %v", i+1, code, m)
		}
	}
	code, m, h := c.post("/api/auth/login", map[string]any{"identifier": "locky", "password": "wrongPass-9"}, true)
	if code != 429 || errCode(m) != "ACCOUNT_LOCKED" {
		t.Fatalf("lockout = %d %v", code, m)
	}
	if h.Get("Retry-After") == "" {
		t.Fatalf("ACCOUNT_LOCKED missing Retry-After")
	}
}

func TestAuth2FAFlow(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	c.register("twouser", "two@example.com", testPW)

	// setup
	code, m, _ := c.post("/api/account/2fa/setup", nil, true)
	if code != 200 {
		t.Fatalf("2fa setup = %d %v", code, m)
	}
	secretStr, _ := m["secret"].(string)
	if secretStr == "" || m["otpauthUri"] == "" {
		t.Fatalf("setup response = %v", m)
	}
	secret, err := auth.DecodeBase32(secretStr)
	if err != nil {
		t.Fatalf("decode secret: %v", err)
	}
	// enable with a current TOTP
	code, m, _ = c.post("/api/account/2fa/enable", map[string]any{"code": auth.GenerateTOTP(secret, time.Now())}, true)
	if code != 200 {
		t.Fatalf("2fa enable = %d %v", code, m)
	}
	rawCodes, _ := m["recoveryCodes"].([]any)
	if len(rawCodes) != 10 {
		t.Fatalf("recoveryCodes = %v", m["recoveryCodes"])
	}
	recovery := make([]string, len(rawCodes))
	for i, rc := range rawCodes {
		recovery[i] = rc.(string)
	}

	// logout then login -> challenge
	if code, _, _ := c.post("/api/auth/logout", nil, true); code != 204 {
		t.Fatalf("logout = %d", code)
	}
	lc := newClient(t, ts)
	code, m, _ = lc.post("/api/auth/login", map[string]any{"identifier": "twouser", "password": testPW}, true)
	if code != 200 || m["twoFactorRequired"] != true {
		t.Fatalf("login should require 2fa: %d %v", code, m)
	}
	challenge, _ := m["challengeToken"].(string)
	if challenge == "" {
		t.Fatalf("missing challengeToken")
	}
	// wrong code -> INVALID_2FA_CODE
	if code, m, _ := lc.post("/api/auth/login/2fa", map[string]any{"challengeToken": challenge, "code": "abc"}, true); code != 401 || errCode(m) != "INVALID_2FA_CODE" {
		t.Fatalf("wrong 2fa = %d %v", code, m)
	}
	// correct TOTP
	code, m, _ = lc.post("/api/auth/login/2fa", map[string]any{"challengeToken": challenge, "code": auth.GenerateTOTP(secret, time.Now())}, true)
	if code != 200 {
		t.Fatalf("2fa login = %d %v", code, m)
	}
	if lc.cookie == "" {
		t.Fatalf("2fa login did not set cookie")
	}

	// recovery-code login
	if code, _, _ := lc.post("/api/auth/logout", nil, true); code != 204 {
		t.Fatalf("logout2 = %d", code)
	}
	rc := newClient(t, ts)
	_, m, _ = rc.post("/api/auth/login", map[string]any{"identifier": "twouser", "password": testPW}, true)
	challenge2, _ := m["challengeToken"].(string)
	if code, m, _ := rc.post("/api/auth/login/2fa", map[string]any{"challengeToken": challenge2, "code": recovery[0]}, true); code != 200 {
		t.Fatalf("recovery login = %d %v", code, m)
	}

	// reusing the same recovery code must fail (fresh challenge).
	if code, _, _ := rc.post("/api/auth/logout", nil, true); code != 204 {
		t.Fatalf("logout3 = %d", code)
	}
	rc2 := newClient(t, ts)
	_, m, _ = rc2.post("/api/auth/login", map[string]any{"identifier": "twouser", "password": testPW}, true)
	challenge3, _ := m["challengeToken"].(string)
	if code, m, _ := rc2.post("/api/auth/login/2fa", map[string]any{"challengeToken": challenge3, "code": recovery[0]}, true); code != 401 || errCode(m) != "INVALID_2FA_CODE" {
		t.Fatalf("reused recovery = %d %v", code, m)
	}
}

func TestAuthChangePasswordRevokesOtherSessions(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	a := newClient(t, ts)
	a.register("changepw", "changepw@example.com", testPW)
	b := newClient(t, ts)
	if code, _, _ := b.post("/api/auth/login", map[string]any{"identifier": "changepw", "password": testPW}, true); code != 200 {
		t.Fatalf("login b failed")
	}
	if code, _, _ := b.get("/api/auth/me"); code != 200 {
		t.Fatalf("me b before change = %d", code)
	}
	if code, m, _ := a.post("/api/account/password", map[string]any{"currentPassword": testPW, "newPassword": "Another-Good-Pass-9"}, true); code != 200 {
		t.Fatalf("change password = %d %v", code, m)
	}
	if code, me, _ := b.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "b session revoked", code, me["user"])
	}
	if code, _, _ := a.get("/api/auth/me"); code != 200 {
		t.Fatalf("a current session should stay valid, got %d", code)
	}
	// Old password fails, new works.
	nc := newClient(t, ts)
	if code, _, _ := nc.post("/api/auth/login", map[string]any{"identifier": "changepw", "password": testPW}, true); code != 401 {
		t.Fatalf("old password should fail, got %d", code)
	}
	if code, _, _ := nc.post("/api/auth/login", map[string]any{"identifier": "changepw", "password": "Another-Good-Pass-9"}, true); code != 200 {
		t.Fatalf("new password should work, got %d", code)
	}
}

func TestAuthSessionsListAndRevoke(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	a := newClient(t, ts)
	a.register("sessuser", "sess@example.com", testPW)
	b := newClient(t, ts)
	if code, _, _ := b.post("/api/auth/login", map[string]any{"identifier": "sessuser", "password": testPW}, true); code != 200 {
		t.Fatalf("login b failed")
	}

	code, m, _ := a.get("/api/account/sessions")
	if code != 200 {
		t.Fatalf("list sessions = %d", code)
	}
	sessions, _ := m["sessions"].([]any)
	if len(sessions) != 2 {
		t.Fatalf("sessions = %v, want 2", m["sessions"])
	}
	var currentID string
	for _, s := range sessions {
		sm := s.(map[string]any)
		if sm["current"] == true {
			currentID = sm["id"].(string)
		}
	}

	// revoke-others
	code, m, _ = a.post("/api/account/sessions/revoke-others", nil, true)
	if code != 200 {
		t.Fatalf("revoke-others = %d %v", code, m)
	}
	if int(m["revoked"].(float64)) < 1 {
		t.Fatalf("revoked = %v", m["revoked"])
	}
	if code, me, _ := b.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "b revoked via others", code, me["user"])
	}
	// revoke current session -> clears cookie and 401 afterwards.
	if code, _, _ := a.del("/api/account/sessions/"+currentID, true); code != 204 {
		t.Fatalf("revoke current = %d", code)
	}
	if a.cookie != "" {
		t.Fatalf("cookie not cleared when revoking current session")
	}
	if code, me, _ := a.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "after revoke current", code, me["user"])
	}
}

// fakeMailer captures outgoing mail for reset-flow tests.
type fakeMailer struct {
	mu   sync.Mutex
	msgs []auth.Message
}

func (f *fakeMailer) Send(m auth.Message) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.msgs = append(f.msgs, m)
	return nil
}

func (f *fakeMailer) last() (auth.Message, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.msgs) == 0 {
		return auth.Message{}, false
	}
	return f.msgs[len(f.msgs)-1], true
}

func newMailerServer(t *testing.T) (*httptest.Server, *store.Store, *fakeMailer, *auth.Service) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
	mgr := game.New(game.Options{Tick: 20 * time.Millisecond, RoundDuration: 10 * time.Second, RoundEndDelay: 10 * time.Second, DisconnectGrace: 5 * time.Second}, st, logger)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go mgr.Start(ctx)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	cipher, _ := auth.NewSecretCipher(key)
	mailer := &fakeMailer{}
	svc := auth.NewService(auth.Config{
		Store:               st,
		Argon2:              auth.TestArgon2Params,
		Limiter:             auth.NewLimiter(nil),
		Cipher:              cipher,
		Mailer:              mailer,
		PublicBaseURL:       "http://example.com",
		RegistrationEnabled: true,
		SessionTTL:          time.Hour,
		Logger:              logger,
	})
	srv := httpapi.New(mgr, st, filepath.Join(t.TempDir(), "nope"), logger, svc, httpapi.Config{
		CookieSecure: "false", PublicBaseURL: "http://example.com", SessionTTL: time.Hour,
	})
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); st.Close() })
	return ts, st, mailer, svc
}

func TestAuthPasswordResetFlow(t *testing.T) {
	ts, _, mailer, svc := newMailerServer(t)
	c := newClient(t, ts)
	c.register("resetuser", "reset@example.com", testPW)
	// A second live session that must be revoked by the reset.
	other := newClient(t, ts)
	if code, _, _ := other.post("/api/auth/login", map[string]any{"identifier": "resetuser", "password": testPW}, true); code != 200 {
		t.Fatalf("login other failed")
	}

	// forgot always 202.
	if code, m, _ := c.post("/api/auth/forgot", map[string]any{"email": "reset@example.com"}, true); code != 202 || m["ok"] != true {
		t.Fatalf("forgot = %d %v", code, m)
	}
	// Mail delivery is asynchronous (see Service.Forgot); wait for it.
	svc.WaitMails()
	msg, ok := mailer.last()
	if !ok {
		t.Fatalf("no email sent")
	}
	tok := extractResetToken(msg.Body)
	if tok == "" {
		t.Fatalf("no token in email body: %q", msg.Body)
	}

	// reset
	rc := newClient(t, ts)
	if code, m, _ := rc.post("/api/auth/reset", map[string]any{"token": tok, "newPassword": "Reset-New-Pass-7"}, true); code != 200 {
		t.Fatalf("reset = %d %v", code, m)
	}
	// All prior sessions revoked.
	if code, me, _ := c.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "after reset", code, me["user"])
	}
	// Old password fails, new works.
	nc := newClient(t, ts)
	if code, _, _ := nc.post("/api/auth/login", map[string]any{"identifier": "resetuser", "password": testPW}, true); code != 401 {
		t.Fatalf("old password after reset should fail, got %d", code)
	}
	if code, _, _ := nc.post("/api/auth/login", map[string]any{"identifier": "resetuser", "password": "Reset-New-Pass-7"}, true); code != 200 {
		t.Fatalf("new password after reset should work, got %d", code)
	}
	// Reusing the token fails.
	rc2 := newClient(t, ts)
	if code, m, _ := rc2.post("/api/auth/reset", map[string]any{"token": tok, "newPassword": "Reset-New-Pass-7"}, true); code != 400 || errCode(m) != "RESET_TOKEN_INVALID" {
		t.Fatalf("reused reset token = %d %v", code, m)
	}
}

func extractResetToken(body string) string {
	i := strings.Index(body, "token=")
	if i < 0 {
		return ""
	}
	rest := body[i+len("token="):]
	for j, r := range rest {
		if r == ' ' || r == '\n' || r == '\r' || r == '&' {
			return rest[:j]
		}
	}
	return rest
}

func TestAuthDeleteAccountAnonymizes(t *testing.T) {
	ts, _, st, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	c.register("deluser", "del@example.com", testPW)
	uid := userIDOf(t, c)

	// Seed owned rows. DrawerName mimics the default (username) so we can prove
	// deletion anonymises the public signature too (review M1).
	if err := st.SaveGallery(store.GalleryItem{ID: "gdel", Word: "猫", Category: "动物", DrawerName: "deluser", UserID: uid, CreatedAt: 1}); err != nil {
		t.Fatalf("seed gallery: %v", err)
	}
	if err := st.AddDailyAttempt(store.DailyAttempt{Day: "2026-01-02", UserID: uid, Passed: true, Stars: 3, CommandCount: 10, CreatedAt: 1}); err != nil {
		t.Fatalf("seed daily: %v", err)
	}
	if err := st.SaveGameResults([]store.GameResult{{UserID: uid, RoomCode: "ROOMX", Score: 120, Rank: 1, PlayerCount: 2, CreatedAt: 1}}); err != nil {
		t.Fatalf("seed results: %v", err)
	}

	if code, m, _ := c.post("/api/account/delete", map[string]any{"password": testPW}, true); code != 204 {
		t.Fatalf("delete account = %d %v", code, m)
	}
	if c.cookie != "" {
		t.Fatalf("cookie not cleared after delete")
	}
	if code, me, _ := c.get("/api/auth/me"); code != 200 || me["user"] != nil {
		t.Fatalf("me %s should be guest: code=%d user=%v", "after delete", code, me["user"])
	}
	// Gallery row preserved but ownership cleared.
	g, err := st.GetGallery("gdel")
	if err != nil || g == nil {
		t.Fatalf("gallery row should be retained: %v", err)
	}
	if g.UserID != "" {
		t.Fatalf("gallery user_id not cleared: %q", g.UserID)
	}
	if g.DrawerName != "" {
		t.Fatalf("gallery drawer_name not anonymised: %q", g.DrawerName)
	}
	// Daily attempts preserved (attempt count intact), ownership cleared.
	stats, err := st.DailyStats("2026-01-02")
	if err != nil || stats.Attempts < 1 {
		t.Fatalf("daily attempts not preserved: %+v err=%v", stats, err)
	}
	// Game results removed.
	gs, err := st.GameStats(uid)
	if err != nil || gs.GamesPlayed != 0 {
		t.Fatalf("game results not cleared: %+v err=%v", gs, err)
	}
}

func TestAuthDailyIdentityByUser(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	c.register("dailyuser", "daily@example.com", testPW)

	day := "2026-03-05"
	problem, _, err := content.ProblemForDate(day)
	if err != nil {
		t.Fatalf("problem: %v", err)
	}
	// Submit the reference solution while logged in, on device 1.
	code, m, _ := c.post("/api/daily/submit", map[string]any{"date": day, "clientId": "device-1", "commands": problem.Commands}, false)
	if code != 200 || m["pass"] != true {
		t.Fatalf("submit = %d %v", code, m)
	}
	// A different client id on a different "device" but the same cookie must see
	// the pass and the unlocked solution.
	code, m, _ = c.get("/api/daily?date=" + day + "&clientId=device-2")
	if code != 200 {
		t.Fatalf("daily get = %d", code)
	}
	today, _ := m["today"].(map[string]any)
	if today["youPassed"] != true || m["solution"] == nil {
		t.Fatalf("logged-in user should see pass across clientId: %v", m)
	}
	// Solution endpoint also unlocked for the logged-in identity.
	if code, _, _ := c.get("/api/daily/solution?date=" + day + "&clientId=device-2"); code != 200 {
		t.Fatalf("solution with user identity = %d, want 200", code)
	}
	// A guest with the same clientId sees nothing.
	g := newClient(t, ts)
	_, gm, _ := g.get("/api/daily?date=" + day + "&clientId=device-2")
	gt, _ := gm["today"].(map[string]any)
	if gt["youPassed"] == true || gm["solution"] != nil {
		t.Fatalf("guest must not inherit the user's pass: %v", gm)
	}
}

func TestAuthRoomsGameResultsAndNoLeak(t *testing.T) {
	ts, _, st, _ := newServerWithAuth(t)
	a := newClient(t, ts)
	a.register("gameuser", "gamea@example.com", testPW)
	b := newClient(t, ts)
	b.register("gameuser2", "gameb@example.com", testPW)
	uidA := userIDOf(t, a)
	uidB := userIDOf(t, b)

	// Create + join via HTTP so the players are bound to accounts.
	code, host, _ := a.post("/api/rooms", map[string]any{"nickname": "A"}, false)
	if code != 201 {
		t.Fatalf("create room = %d %v", code, host)
	}
	roomCode := host["code"].(string)
	hostID := host["playerId"].(string)
	hostTok := host["token"].(string)
	_, join, _ := b.post("/api/rooms/"+roomCode+"/join", map[string]any{"nickname": "B"}, false)
	if join["playerId"] == nil {
		t.Fatalf("join failed: %v", join)
	}
	guestID := join["playerId"].(string)
	guestTok := join["token"].(string)

	hw := dialWS(t, ts, roomCode, hostID, hostTok)
	bw := dialWS(t, ts, roomCode, guestID, guestTok)
	hw.readUntil(3*time.Second, phaseIs("lobby"))
	bw.readUntil(3*time.Second, phaseIs("lobby"))

	hw.send(map[string]any{"type": "start_game"})
	hw.readUntil(3*time.Second, phaseIs("drawing"))
	bw.readUntil(3*time.Second, phaseIs("drawing"))

	// Skip both rounds to reach game_over quickly.
	hw.send(map[string]any{"type": "skip_round"})
	hw.readUntil(3*time.Second, phaseIs("round_end"))
	hw.send(map[string]any{"type": "next_round"})
	hw.readUntil(3*time.Second, phaseIs("drawing"))
	hw.send(map[string]any{"type": "skip_round"})
	hw.readUntil(3*time.Second, phaseIs("round_end"))
	hw.send(map[string]any{"type": "next_round"})
	over := hw.readUntil(3*time.Second, phaseIs("game_over"))

	// The broadcast state must never contain a userId or the account ids.
	raw, _ := json.Marshal(over)
	if strings.Contains(string(raw), "userId") || strings.Contains(string(raw), uidA) || strings.Contains(string(raw), uidB) {
		t.Fatalf("WS state leaked account identity: %s", raw)
	}
	for _, pl := range stateOf(over)["players"].([]any) {
		if _, bad := pl.(map[string]any)["userId"]; bad {
			t.Fatalf("PlayerView leaked userId: %v", pl)
		}
	}

	// Both accounts got a recorded result; a skipped game ties on score so rank
	// follows join order (A before B).
	gsA, err := st.GameStats(uidA)
	if err != nil || gsA.GamesPlayed != 1 {
		t.Fatalf("A game results = %+v err=%v", gsA, err)
	}
	if gsA.GamesWon != 1 {
		t.Fatalf("A should win the tied game (join order): %+v", gsA)
	}
	gsB, err := st.GameStats(uidB)
	if err != nil || gsB.GamesPlayed != 1 {
		t.Fatalf("B game results = %+v err=%v", gsB, err)
	}
}

// TestDailySubmitRateLimited verifies the anonymous daily-submit endpoint is
// throttled per IP (review S4): 30/min accepted, the next is 429.
func TestDailySubmitRateLimited(t *testing.T) {
	ts, _, _, _ := newServerWithAuth(t)
	c := newClient(t, ts)
	body := map[string]any{"date": "2026-04-01", "clientId": "rl", "commands": "落笔\n前进 10"}
	for i := 0; i < 30; i++ {
		if code, m, _ := c.post("/api/daily/submit", body, false); code != 200 {
			t.Fatalf("submit %d = %d %v, want 200", i+1, code, m)
		}
	}
	code, m, h := c.post("/api/daily/submit", body, false)
	if code != 429 || errCode(m) != "RATE_LIMITED" {
		t.Fatalf("31st submit = %d %v, want 429 RATE_LIMITED", code, m)
	}
	if h.Get("Retry-After") == "" {
		t.Fatalf("429 response should carry Retry-After")
	}
}
