package auth

import (
	"io"
	"log/slog"
	"testing"
	"time"

	"turtledraw/internal/store"
)

func newTestService(t *testing.T) (*Service, *store.Store, *fakeClock) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	clk := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	cipher, err := NewSecretCipher(key)
	if err != nil {
		t.Fatalf("cipher: %v", err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
	svc := NewService(Config{
		Store:               st,
		Argon2:              TestArgon2Params,
		Limiter:             NewLimiter(clk.Now),
		Cipher:              cipher,
		PublicBaseURL:       "http://example.com",
		RegistrationEnabled: true,
		SessionTTL:          time.Hour,
		Now:                 clk.Now,
		Logger:              logger,
	})
	return svc, st, clk
}

func TestServiceRegisterLogin(t *testing.T) {
	svc, _, _ := newTestService(t)
	const pw = "Tr0ub4dor&3xyz"
	user, token, err := svc.Register("alice", "Alice@Example.com", pw, "1.1.1.1", "ua")
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if user.Username != "alice" || user.Email != "alice@example.com" {
		t.Fatalf("normalization: %+v", user)
	}
	if _, _, err := svc.Authenticate(token); err != nil {
		t.Fatalf("authenticate after register: %v", err)
	}
	// Login by username (different case).
	res, err := svc.Login("ALICE", pw, "2.2.2.2", "ua")
	if err != nil || res.Token == "" {
		t.Fatalf("login by username: %v", err)
	}
	// Login by email.
	res, err = svc.Login("alice@example.com", pw, "3.3.3.3", "ua")
	if err != nil || res.Token == "" {
		t.Fatalf("login by email: %v", err)
	}
	// Duplicate username / email.
	if _, _, err := svc.Register("alice", "other@example.com", pw, "4.4.4.4", "ua"); err != ErrUsernameTaken {
		t.Fatalf("dup username err = %v", err)
	}
	if _, _, err := svc.Register("alice2", "alice@example.com", pw, "5.5.5.5", "ua"); err != ErrEmailTaken {
		t.Fatalf("dup email err = %v", err)
	}
}

func TestServiceDummyVerifyNoPanic(t *testing.T) {
	svc, _, _ := newTestService(t)
	res, err := svc.Login("nobody-here", "somePassword123", "1.1.1.1", "ua")
	if err == nil || res != nil {
		t.Fatalf("expected invalid credentials, got %+v %v", res, err)
	}
	if err != ErrInvalidCredentials {
		t.Fatalf("err = %v, want invalid credentials", err)
	}
}

func TestServiceSessionExpiryAndRevoke(t *testing.T) {
	svc, st, clk := newTestService(t)
	const pw = "Tr0ub4dor&3xyz"
	_, token, err := svc.Register("bob", "bob@example.com", pw, "1.1.1.1", "ua")
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if _, _, err := svc.Authenticate(token); err != nil {
		t.Fatalf("auth: %v", err)
	}
	// last_seen should be throttled: touching after 61s updates it.
	before, _ := st.GetSessionByTokenHash(HashToken(token))
	clk.Advance(61 * time.Second)
	if _, _, err := svc.Authenticate(token); err != nil {
		t.Fatalf("auth after 61s: %v", err)
	}
	after, _ := st.GetSessionByTokenHash(HashToken(token))
	if after.LastSeenAt <= before.LastSeenAt {
		t.Fatalf("last_seen not updated: %d -> %d", before.LastSeenAt, after.LastSeenAt)
	}
	// Expire the session.
	clk.Advance(2 * time.Hour)
	if _, _, err := svc.Authenticate(token); err != ErrUnauthorized {
		t.Fatalf("expired session err = %v, want unauthorized", err)
	}
	// Fresh login then revoke all.
	res, err := svc.Login("bob", pw, "1.1.1.1", "ua")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if _, err := st.RevokeSessionsByUser(res.User.ID, "", clk.Now().UnixMilli()); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	if _, _, err := svc.Authenticate(res.Token); err != ErrUnauthorized {
		t.Fatalf("revoked session err = %v, want unauthorized", err)
	}
}

func TestServiceLoginLockout(t *testing.T) {
	svc, _, clk := newTestService(t)
	const pw = "Tr0ub4dor&3xyz"
	if _, _, err := svc.Register("carol", "carol@example.com", pw, "1.1.1.1", "ua"); err != nil {
		t.Fatalf("register: %v", err)
	}
	for i := 0; i < IdentifierThreshold-1; i++ {
		if _, err := svc.Login("carol", "wrongPassword1", "9.9.9.9", "ua"); err != ErrInvalidCredentials {
			t.Fatalf("attempt %d err = %v, want invalid credentials", i+1, err)
		}
	}
	// The threshold-th failure returns ACCOUNT_LOCKED.
	if _, err := svc.Login("carol", "wrongPassword1", "9.9.9.9", "ua"); err == nil || AsAPIError(err).Code != "ACCOUNT_LOCKED" {
		t.Fatalf("expected ACCOUNT_LOCKED, got %v", err)
	}
	// Correct password while locked still returns ACCOUNT_LOCKED.
	if _, err := svc.Login("carol", pw, "9.9.9.9", "ua"); err == nil || AsAPIError(err).Code != "ACCOUNT_LOCKED" {
		t.Fatalf("expected ACCOUNT_LOCKED while locked, got %v", err)
	}
	// After the lock window, login succeeds.
	clk.Advance(IdentifierLockWindow + time.Second)
	if res, err := svc.Login("carol", pw, "9.9.9.9", "ua"); err != nil || res.Token == "" {
		t.Fatalf("login after lock expiry: %v", err)
	}
}

func TestServiceChangePasswordRevokesOthers(t *testing.T) {
	svc, _, _ := newTestService(t)
	const pw = "Tr0ub4dor&3xyz"
	const newPw = "Another-Good-Pass-9"
	_, tokenA, err := svc.Register("dave", "dave@example.com", pw, "1.1.1.1", "ua")
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	res, err := svc.Login("dave", pw, "2.2.2.2", "ua")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	tokenB := res.Token
	if err := svc.ChangePassword(tokenA, pw, newPw, "1.1.1.1", "ua"); err != nil {
		t.Fatalf("change password: %v", err)
	}
	// tokenB (other session) revoked; tokenA (current) retained.
	if _, _, err := svc.Authenticate(tokenB); err != ErrUnauthorized {
		t.Fatalf("other session should be revoked, got %v", err)
	}
	if _, _, err := svc.Authenticate(tokenA); err != nil {
		t.Fatalf("current session should stay valid: %v", err)
	}
	// Old password no longer works; new password does.
	if _, err := svc.Login("dave", pw, "3.3.3.3", "ua"); err != ErrInvalidCredentials {
		t.Fatalf("old password login err = %v", err)
	}
	if res, err := svc.Login("dave", newPw, "4.4.4.4", "ua"); err != nil || res.Token == "" {
		t.Fatalf("new password login: %v", err)
	}
}

// blockingMailer blocks inside Send until released, so we can prove Forgot does
// not wait for SMTP delivery (review S3: async send avoids timing enumeration).
type blockingMailer struct {
	started chan struct{}
	release chan struct{}
}

func (b *blockingMailer) Send(Message) error {
	close(b.started)
	<-b.release
	return nil
}

func TestForgotMailIsAsync(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	defer st.Close()
	clk := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	ciph, err := NewSecretCipher(key)
	if err != nil {
		t.Fatalf("cipher: %v", err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
	bm := &blockingMailer{started: make(chan struct{}), release: make(chan struct{})}
	svc := NewService(Config{
		Store: st, Argon2: TestArgon2Params, Limiter: NewLimiter(clk.Now), Cipher: ciph,
		Mailer: bm, PublicBaseURL: "http://example.com", RegistrationEnabled: true,
		SessionTTL: time.Hour, Now: clk.Now, Logger: logger,
	})
	if _, _, err := svc.Register("mailer", "mailer@example.com", "Tr0ub4dor&3xyz", "1.1.1.1", "ua"); err != nil {
		t.Fatalf("register: %v", err)
	}

	done := make(chan struct{})
	go func() {
		svc.Forgot("mailer@example.com", "1.1.1.1", "ua")
		close(done)
	}()
	select {
	case <-done:
		// Good: Forgot returned while Send was still blocked.
	case <-time.After(2 * time.Second):
		t.Fatalf("Forgot blocked on SMTP send; mail must be asynchronous")
	}
	select {
	case <-bm.started:
	case <-time.After(2 * time.Second):
		t.Fatalf("mail send never started")
	}
	close(bm.release)
	svc.WaitMails()
}
