package auth

import (
	"log/slog"
	"strings"
	"sync"
	"time"

	"turtledraw/internal/store"
)

// Config configures the Service.
type Config struct {
	Store               *store.Store
	Argon2              Argon2Params
	Limiter             *Limiter
	Cipher              *SecretCipher
	Mailer              Mailer // nil when SMTP is disabled
	PublicBaseURL       string
	RegistrationEnabled bool
	SessionTTL          time.Duration
	Now                 func() time.Time
	Logger              *slog.Logger
}

// Service implements the account flows described in docs/auth-design.md. It is
// the single place that combines the store with the crypto/validation helpers.
type Service struct {
	// mailWG tracks in-flight asynchronous mail sends so tests can wait for
	// them (see WaitMails). It is otherwise invisible to callers.
	mailWG    sync.WaitGroup
	cfg       Config
	dummyHash string
}

// NewService builds a Service and pre-computes the timing-equalising dummy hash.
func NewService(cfg Config) *Service {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Argon2 == (Argon2Params{}) {
		cfg.Argon2 = DefaultArgon2Params
	}
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 30 * 24 * time.Hour
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	s := &Service{cfg: cfg}
	if h, err := HashPassword("dummy-password-for-timing", cfg.Argon2); err == nil {
		s.dummyHash = h
	}
	return s
}

func (s *Service) now() time.Time { return s.cfg.Now() }
func (s *Service) nowMs() int64   { return s.cfg.Now().UnixMilli() }

// RegistrationEnabled reports whether /api/auth/register is open.
func (s *Service) RegistrationEnabled() bool { return s.cfg.RegistrationEnabled }

// SMTPEnabled reports whether password-reset email delivery is configured.
func (s *Service) SMTPEnabled() bool { return s.cfg.Mailer != nil }

// SessionTTL is the session lifetime.
func (s *Service) SessionTTL() time.Duration { return s.cfg.SessionTTL }

// WaitMails blocks until all asynchronous password-reset mails dispatched so far
// have finished sending. Intended for tests; harmless in production.
func (s *Service) WaitMails() { s.mailWG.Wait() }

// AllowIP applies a fixed-window per-IP rate limit for otherwise unauthenticated
// endpoints (daily submit, room create/join). Returns (allowed,
// retryAfterSeconds).
func (s *Service) AllowIP(key string, limit int, period time.Duration) (bool, int) {
	ok, retry := s.cfg.Limiter.Allow(key, limit, period)
	if ok {
		return true, 0
	}
	secs := int(retry / time.Second)
	if retry%time.Second != 0 {
		secs++
	}
	if secs < 1 {
		secs = 1
	}
	return false, secs
}

// --- error helpers ---

func isUniqueViolation(err error, column string) bool {
	return err != nil && strings.Contains(err.Error(), column)
}

func rateErr(d time.Duration) *APIError {
	secs := int(d / time.Second)
	if d%time.Second != 0 {
		secs++
	}
	return newRateErr(secs)
}

func accountLockedErr(d time.Duration) *APIError {
	e := *ErrAccountLocked
	secs := int(d / time.Second)
	if d%time.Second != 0 {
		secs++
	}
	if secs < 1 {
		secs = 1
	}
	e.RetryAfter = secs
	return &e
}

func weakErr(err error) *APIError {
	if pe, ok := err.(*PasswordError); ok {
		return ErrWeakPassword.WithMessage(pe.Message)
	}
	return ErrWeakPassword
}

func (s *Service) audit(userID, event, ip, ua, meta string) {
	_ = s.cfg.Store.AddAudit(store.AuditEvent{
		UserID:    userID,
		Event:     event,
		IP:        ip,
		UserAgent: truncate(ua, 255),
		Meta:      meta,
		CreatedAt: s.nowMs(),
	})
}

// --- sessions ---

func (s *Service) issueSession(userID, ip, ua string) (string, *store.Session, error) {
	token, hash, err := NewToken()
	if err != nil {
		return "", nil, err
	}
	now := s.nowMs()
	sess := store.Session{
		ID:         NewPublicID(12),
		UserID:     userID,
		TokenHash:  hash,
		CreatedAt:  now,
		LastSeenAt: now,
		ExpiresAt:  now + s.cfg.SessionTTL.Milliseconds(),
		IP:         ip,
		UserAgent:  truncate(ua, 255),
	}
	if err := s.cfg.Store.CreateSession(sess); err != nil {
		return "", nil, err
	}
	return token, &sess, nil
}

// Authenticate resolves a session token to its user and session, enforcing the
// revoked/expired checks and throttled last_seen updates.
func (s *Service) Authenticate(token string) (*store.User, *store.Session, error) {
	if strings.TrimSpace(token) == "" {
		return nil, nil, ErrUnauthorized
	}
	sess, err := s.cfg.Store.GetSessionByTokenHash(HashToken(token))
	if err != nil {
		return nil, nil, err
	}
	if sess == nil || sess.RevokedAt != nil {
		return nil, nil, ErrUnauthorized
	}
	now := s.nowMs()
	if now >= sess.ExpiresAt {
		return nil, nil, ErrUnauthorized
	}
	user, err := s.cfg.Store.GetUserByID(sess.UserID)
	if err != nil {
		return nil, nil, err
	}
	if user == nil {
		return nil, nil, ErrUnauthorized
	}
	// Throttle last_seen_at to at most once per 60s.
	if now-sess.LastSeenAt >= 60_000 {
		_ = s.cfg.Store.TouchSession(sess.ID, now)
		sess.LastSeenAt = now
	}
	return user, sess, nil
}

// CurrentUser returns the authenticated user, or nil when the token is absent
// or invalid. Used by guest-friendly endpoints.
func (s *Service) CurrentUser(token string) *store.User {
	if strings.TrimSpace(token) == "" {
		return nil
	}
	u, _, err := s.Authenticate(token)
	if err != nil {
		return nil
	}
	return u
}

// --- registration & login ---

// Register creates an account and issues a session. Returns the user and token.
func (s *Service) Register(username, email, password, ip, ua string) (*store.User, string, error) {
	if !s.cfg.RegistrationEnabled {
		return nil, "", ErrRegistrationDisabled
	}
	if ok, retry := s.cfg.Limiter.Allow("register:"+ip, RegisterPerIPLimit, RegisterPerIPWindow); !ok {
		return nil, "", rateErr(retry)
	}
	name, err := NormalizeUsername(username)
	if err != nil {
		return nil, "", err
	}
	em, err := NormalizeEmail(email)
	if err != nil {
		return nil, "", err
	}
	if err := ValidatePassword(password, name); err != nil {
		return nil, "", weakErr(err)
	}
	lower := UsernameLower(name)
	if u, err := s.cfg.Store.GetUserByUsernameLower(lower); err != nil {
		return nil, "", err
	} else if u != nil {
		return nil, "", ErrUsernameTaken
	}
	emLower := EmailLower(em)
	if u, err := s.cfg.Store.GetUserByEmailLower(emLower); err != nil {
		return nil, "", err
	} else if u != nil {
		return nil, "", ErrEmailTaken
	}
	hash, err := HashPassword(password, s.cfg.Argon2)
	if err != nil {
		return nil, "", err
	}
	now := s.nowMs()
	user := store.User{
		ID:            "u_" + NewRandomHex(12),
		Username:      name,
		UsernameLower: lower,
		Email:         em,
		EmailLower:    emLower,
		PasswordHash:  hash,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	if err := s.cfg.Store.CreateUser(user); err != nil {
		if isUniqueViolation(err, "users.username_lower") {
			return nil, "", ErrUsernameTaken
		}
		if isUniqueViolation(err, "users.email_lower") {
			return nil, "", ErrEmailTaken
		}
		return nil, "", err
	}
	token, _, err := s.issueSession(user.ID, ip, ua)
	if err != nil {
		return nil, "", err
	}
	s.audit(user.ID, "register", ip, ua, "")
	return &user, token, nil
}

// LoginResult is either a completed login (User+Token) or a pending 2FA challenge.
type LoginResult struct {
	User              *store.User
	Token             string
	TwoFactorRequired bool
	ChallengeToken    string
}

// Login verifies credentials and either issues a session or a 2FA challenge.
func (s *Service) Login(identifier, password, ip, ua string) (*LoginResult, error) {
	if ok, retry := s.cfg.Limiter.Allow("login_ip:"+ip, LoginPerIPLimit, LoginPerIPWindow); !ok {
		return nil, rateErr(retry)
	}
	ident := strings.ToLower(strings.TrimSpace(identifier))
	if ident == "" || password == "" {
		return nil, ErrInvalidCredentials
	}
	lockKey := "login_id:" + ident
	if locked, retry := s.cfg.Limiter.IsLocked(lockKey); locked {
		return nil, accountLockedErr(retry)
	}
	user, err := s.cfg.Store.GetUserByUsernameOrEmail(ident)
	if err != nil {
		return nil, err
	}
	if user == nil {
		// Constant-work dummy verification to avoid timing-based enumeration.
		dummyVerify(password, s.dummyHash)
		locked := s.cfg.Limiter.RecordFailure(lockKey, IdentifierThreshold, IdentifierLockWindow)
		s.audit("", "login_failed", ip, ua, "unknown")
		if locked {
			return nil, accountLockedErr(IdentifierLockWindow)
		}
		return nil, ErrInvalidCredentials
	}
	ok, verr := VerifyPassword(password, user.PasswordHash)
	if verr != nil {
		ok = false
	}
	if !ok {
		locked := s.cfg.Limiter.RecordFailure(lockKey, IdentifierThreshold, IdentifierLockWindow)
		s.audit(user.ID, "login_failed", ip, ua, "bad_password")
		if locked {
			return nil, accountLockedErr(IdentifierLockWindow)
		}
		return nil, ErrInvalidCredentials
	}
	s.cfg.Limiter.Clear(lockKey)
	// Opportunistically upgrade weak/old hashes on successful login.
	if NeedsRehash(user.PasswordHash, s.cfg.Argon2) {
		if h, herr := HashPassword(password, s.cfg.Argon2); herr == nil {
			if uerr := s.cfg.Store.UpdateUserPassword(user.ID, h, s.nowMs()); uerr == nil {
				user.PasswordHash = h
			}
		}
	}
	if user.TOTPEnabled {
		chToken, cerr := s.issueChallenge(user.ID)
		if cerr != nil {
			return nil, cerr
		}
		return &LoginResult{TwoFactorRequired: true, ChallengeToken: chToken}, nil
	}
	token, _, err := s.issueSession(user.ID, ip, ua)
	if err != nil {
		return nil, err
	}
	s.audit(user.ID, "login", ip, ua, "")
	return &LoginResult{User: user, Token: token}, nil
}

func (s *Service) issueChallenge(userID string) (string, error) {
	token, hash, err := NewToken()
	if err != nil {
		return "", err
	}
	now := s.nowMs()
	if err := s.cfg.Store.CreateChallenge(store.LoginChallenge{
		ID:        NewPublicID(12),
		UserID:    userID,
		TokenHash: hash,
		CreatedAt: now,
		ExpiresAt: now + 5*60*1000,
	}); err != nil {
		return "", err
	}
	return token, nil
}

const maxChallengeAttempts = 5

// Login2FA completes a pending 2FA challenge with a TOTP or recovery code.
func (s *Service) Login2FA(challengeToken, code, ip, ua string) (*store.User, string, error) {
	c, err := s.cfg.Store.GetChallengeByTokenHash(HashToken(challengeToken))
	if err != nil {
		return nil, "", err
	}
	if c == nil || c.ConsumedAt != nil {
		return nil, "", ErrChallengeExpired
	}
	if s.nowMs() >= c.ExpiresAt {
		return nil, "", ErrChallengeExpired
	}
	if c.Attempts >= maxChallengeAttempts {
		return nil, "", ErrChallengeExpired
	}
	user, err := s.cfg.Store.GetUserByID(c.UserID)
	if err != nil {
		return nil, "", err
	}
	if user == nil {
		return nil, "", ErrChallengeExpired
	}
	verified := s.verifySecondFactor(user, code, ip, ua)
	if !verified {
		_, _ = s.cfg.Store.IncrementChallengeAttempts(c.ID)
		return nil, "", ErrInvalid2FACode
	}
	_ = s.cfg.Store.ConsumeChallenge(c.ID, s.nowMs())
	token, _, err := s.issueSession(user.ID, ip, ua)
	if err != nil {
		return nil, "", err
	}
	s.audit(user.ID, "login", ip, ua, "2fa")
	return user, token, nil
}

// verifySecondFactor checks a code as either a 6-digit TOTP or a recovery code.
// A successful recovery code is marked used and audited.
func (s *Service) verifySecondFactor(user *store.User, code, ip, ua string) bool {
	code = strings.TrimSpace(code)
	if code == "" {
		return false
	}
	if len(code) == 6 && isAllDigits(code) {
		if secret, err := s.decryptSecret(user.TOTPSecretEnc); err == nil {
			if ValidateTOTP(secret, code, s.now()) {
				return true
			}
		}
	}
	// Try as a recovery code (case-insensitive, hyphens optional). Consume it
	// atomically and require exactly one affected row so a concurrent request
	// cannot spend the same code twice (S1).
	rc, err := s.cfg.Store.FindUnusedRecoveryCode(user.ID, HashRecoveryCode(code))
	if err == nil && rc != nil {
		if n, uerr := s.cfg.Store.MarkRecoveryCodeUsed(rc.ID, s.nowMs()); uerr == nil && n == 1 {
			s.audit(user.ID, "recovery_code_used", ip, ua, "")
			return true
		}
	}
	return false
}

func (s *Service) decryptSecret(enc string) ([]byte, error) {
	if enc == "" {
		return nil, ErrTOTPSecretInvalid
	}
	return s.cfg.Cipher.Decrypt(enc)
}

func isAllDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return len(s) > 0
}

// Logout deletes the current session. Safe to call with an invalid token.
func (s *Service) Logout(token string) {
	if strings.TrimSpace(token) == "" {
		return
	}
	sess, err := s.cfg.Store.GetSessionByTokenHash(HashToken(token))
	if err != nil || sess == nil {
		return
	}
	_ = s.cfg.Store.DeleteSession(sess.ID)
	s.audit(sess.UserID, "logout", "", "", "")
}

// --- account ---

// AccountStats is the aggregate block returned by /api/auth/me.
type AccountStats struct {
	GamesPlayed    int `json:"gamesPlayed"`
	GamesWon       int `json:"gamesWon"`
	TotalScore     int `json:"totalScore"`
	DailyPassed    int `json:"dailyPassed"`
	BestDailyStars int `json:"bestDailyStars"`
}

// Me returns the current user, their account stats and up to 6 recent works.
func (s *Service) Me(token string) (*store.User, AccountStats, []store.GalleryItem, error) {
	user, _, err := s.Authenticate(token)
	if err != nil {
		return nil, AccountStats{}, nil, err
	}
	var stats AccountStats
	if gs, gerr := s.cfg.Store.GameStats(user.ID); gerr == nil {
		stats.GamesPlayed = gs.GamesPlayed
		stats.GamesWon = gs.GamesWon
		stats.TotalScore = gs.TotalScore
	}
	if passed, stars, derr := s.cfg.Store.UserDailyStats(user.ID); derr == nil {
		stats.DailyPassed = passed
		stats.BestDailyStars = stars
	}
	works, werr := s.cfg.Store.ListGalleryByUser(user.ID, 6)
	if werr != nil {
		return nil, AccountStats{}, nil, werr
	}
	return user, stats, works, nil
}

// SessionView is the public shape of a session row.
type SessionView struct {
	ID         string
	CreatedAt  int64
	LastSeenAt int64
	IP         string
	UserAgent  string
	Current    bool
}

// ListSessions returns the caller's active sessions.
func (s *Service) ListSessions(token string) ([]SessionView, error) {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return nil, err
	}
	sessions, err := s.cfg.Store.ListSessionsByUser(user.ID)
	if err != nil {
		return nil, err
	}
	out := make([]SessionView, 0, len(sessions))
	for _, sess := range sessions {
		out = append(out, SessionView{
			ID:         sess.ID,
			CreatedAt:  sess.CreatedAt,
			LastSeenAt: sess.LastSeenAt,
			IP:         sess.IP,
			UserAgent:  sess.UserAgent,
			Current:    sess.ID == cur.ID,
		})
	}
	return out, nil
}

// RevokeSession revokes one of the caller's sessions by id. Returns whether the
// revoked session was the current one.
func (s *Service) RevokeSession(token, id, ip, ua string) (bool, error) {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return false, err
	}
	target, err := s.cfg.Store.GetSessionByID(id)
	if err != nil {
		return false, err
	}
	if target == nil || target.UserID != user.ID {
		return false, ErrNotFound
	}
	if err := s.cfg.Store.RevokeSession(target.ID, s.nowMs()); err != nil {
		return false, err
	}
	s.audit(user.ID, "session_revoked", ip, ua, "")
	return target.ID == cur.ID, nil
}

// RevokeOtherSessions revokes all of the caller's sessions except the current.
func (s *Service) RevokeOtherSessions(token, ip, ua string) (int64, error) {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return 0, err
	}
	n, err := s.cfg.Store.RevokeSessionsByUser(user.ID, cur.ID, s.nowMs())
	if err != nil {
		return 0, err
	}
	s.audit(user.ID, "sessions_revoked_others", ip, ua, "")
	return n, nil
}

// ChangePassword verifies the current password, sets a new one and revokes all
// other sessions while keeping the current one.
func (s *Service) ChangePassword(token, currentPassword, newPassword, ip, ua string) error {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return err
	}
	lockKey := "sensitive:" + user.ID
	if locked, retry := s.cfg.Limiter.IsLocked(lockKey); locked {
		return rateErr(retry)
	}
	ok, _ := VerifyPassword(currentPassword, user.PasswordHash)
	if !ok {
		if s.cfg.Limiter.RecordFailure(lockKey, SensitiveThreshold, SensitiveLockWindow) {
			return rateErr(SensitiveLockWindow)
		}
		return ErrInvalidCurrentPassword
	}
	s.cfg.Limiter.Clear(lockKey)
	if err := ValidatePassword(newPassword, user.Username); err != nil {
		return weakErr(err)
	}
	hash, err := HashPassword(newPassword, s.cfg.Argon2)
	if err != nil {
		return err
	}
	if err := s.cfg.Store.UpdateUserPassword(user.ID, hash, s.nowMs()); err != nil {
		return err
	}
	if _, err := s.cfg.Store.RevokeSessionsByUser(user.ID, cur.ID, s.nowMs()); err != nil {
		return err
	}
	s.audit(user.ID, "password_change", ip, ua, "")
	return nil
}

// AuditList returns the caller's recent audit events.
func (s *Service) AuditList(token string, limit int) ([]store.AuditEvent, error) {
	user, _, err := s.Authenticate(token)
	if err != nil {
		return nil, err
	}
	return s.cfg.Store.ListAudit(user.ID, limit)
}

// --- 2FA management ---

// Setup2FA generates a pending TOTP secret and provisioning URI.
func (s *Service) Setup2FA(token string) (secret, uri string, expiresAt int64, err error) {
	user, _, aerr := s.Authenticate(token)
	if aerr != nil {
		return "", "", 0, aerr
	}
	if user.TOTPEnabled {
		return "", "", 0, ErrAlreadyEnabled
	}
	raw, gerr := GenerateSecret()
	if gerr != nil {
		return "", "", 0, gerr
	}
	enc, eerr := s.cfg.Cipher.Encrypt(raw)
	if eerr != nil {
		return "", "", 0, eerr
	}
	exp := s.nowMs() + 10*60*1000
	if derr := s.cfg.Store.SaveTOTPPending(store.TOTPPending{UserID: user.ID, SecretEnc: enc, ExpiresAt: exp}); derr != nil {
		return "", "", 0, derr
	}
	return Base32Secret(raw), TOTPURI("TurtleDraw", user.Username, raw), exp, nil
}

// Enable2FA confirms the pending secret and returns 10 one-time recovery codes.
func (s *Service) Enable2FA(token, code, ip, ua string) ([]string, error) {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return nil, err
	}
	pending, err := s.cfg.Store.GetTOTPPending(user.ID)
	if err != nil {
		return nil, err
	}
	if pending == nil || s.nowMs() >= pending.ExpiresAt {
		return nil, ErrNoPending2FA
	}
	secret, derr := s.cfg.Cipher.Decrypt(pending.SecretEnc)
	if derr != nil {
		return nil, derr
	}
	if !ValidateTOTP(secret, strings.TrimSpace(code), s.now()) {
		return nil, ErrInvalid2FACodeBad
	}
	if err := s.cfg.Store.SetTOTP(user.ID, true, pending.SecretEnc, s.nowMs()); err != nil {
		return nil, err
	}
	_ = s.cfg.Store.DeleteTOTPPending(user.ID)
	plain, _, hashes, gerr := GenerateRecoveryCodes(RecoveryCodeCount)
	if gerr != nil {
		return nil, gerr
	}
	if err := s.cfg.Store.ReplaceRecoveryCodes(user.ID, hashes); err != nil {
		return nil, err
	}
	if _, err := s.cfg.Store.RevokeSessionsByUser(user.ID, cur.ID, s.nowMs()); err != nil {
		return nil, err
	}
	s.audit(user.ID, "two_factor_enabled", ip, ua, "")
	return plain, nil
}

// Disable2FA turns off 2FA after verifying the password plus a valid TOTP or
// recovery code.
func (s *Service) Disable2FA(token, password, code, ip, ua string) error {
	user, cur, err := s.Authenticate(token)
	if err != nil {
		return err
	}
	if !user.TOTPEnabled {
		return ErrTwoFactorNotEnabled
	}
	lockKey := "sensitive:" + user.ID
	if locked, retry := s.cfg.Limiter.IsLocked(lockKey); locked {
		return rateErr(retry)
	}
	if ok, _ := VerifyPassword(password, user.PasswordHash); !ok {
		if s.cfg.Limiter.RecordFailure(lockKey, SensitiveThreshold, SensitiveLockWindow) {
			return rateErr(SensitiveLockWindow)
		}
		return ErrInvalidCurrentPassword
	}
	if !s.verifySecondFactor(user, code, ip, ua) {
		if s.cfg.Limiter.RecordFailure(lockKey, SensitiveThreshold, SensitiveLockWindow) {
			return rateErr(SensitiveLockWindow)
		}
		return ErrInvalid2FACodeBad
	}
	s.cfg.Limiter.Clear(lockKey)
	if err := s.cfg.Store.SetTOTP(user.ID, false, "", s.nowMs()); err != nil {
		return err
	}
	_ = s.cfg.Store.DeleteTOTPPending(user.ID)
	_ = s.cfg.Store.DeleteRecoveryCodes(user.ID)
	if _, err := s.cfg.Store.RevokeSessionsByUser(user.ID, cur.ID, s.nowMs()); err != nil {
		return err
	}
	s.audit(user.ID, "two_factor_disabled", ip, ua, "")
	return nil
}

// DeleteAccount verifies credentials then irreversibly deletes the account,
// anonymising owned gallery/daily rows and removing game results.
func (s *Service) DeleteAccount(token, password, code, ip, ua string) error {
	user, _, err := s.Authenticate(token)
	if err != nil {
		return err
	}
	lockKey := "sensitive:" + user.ID
	if locked, retry := s.cfg.Limiter.IsLocked(lockKey); locked {
		return rateErr(retry)
	}
	if ok, _ := VerifyPassword(password, user.PasswordHash); !ok {
		if s.cfg.Limiter.RecordFailure(lockKey, SensitiveThreshold, SensitiveLockWindow) {
			return rateErr(SensitiveLockWindow)
		}
		return ErrInvalidCurrentPassword
	}
	if user.TOTPEnabled && !s.verifySecondFactor(user, code, ip, ua) {
		if s.cfg.Limiter.RecordFailure(lockKey, SensitiveThreshold, SensitiveLockWindow) {
			return rateErr(SensitiveLockWindow)
		}
		return ErrInvalid2FACodeBad
	}
	s.cfg.Limiter.Clear(lockKey)
	// Audit before deletion; auth_audit rows are retained through deletion.
	s.audit(user.ID, "account_deleted", ip, ua, "")
	if err := s.cfg.Store.DeleteUser(user.ID); err != nil {
		return err
	}
	return nil
}

// --- password reset ---

// Forgot initiates a password reset. It never reveals whether the account
// exists and always succeeds from the caller's perspective.
func (s *Service) Forgot(email, ip, ua string) {
	ok, _ := s.cfg.Limiter.Allow("forgot:"+ip, ForgotPerIPLimit, ForgotPerIPWindow)
	if !ok {
		return // over limit: silently discard but still 202
	}
	em, err := NormalizeEmail(email)
	if err != nil {
		return
	}
	user, uerr := s.cfg.Store.GetUserByEmailLower(EmailLower(em))
	if uerr != nil || user == nil {
		return
	}
	if s.cfg.Mailer == nil {
		return // SMTP disabled: nothing to send (admin uses CLI)
	}
	token, hash, terr := NewToken()
	if terr != nil {
		return
	}
	now := s.nowMs()
	if err := s.cfg.Store.DeletePasswordResetsByUser(user.ID); err != nil {
		s.cfg.Logger.Error("forgot: clear resets", "err", err)
		return
	}
	if err := s.cfg.Store.CreatePasswordReset(store.PasswordReset{
		UserID:    user.ID,
		TokenHash: hash,
		CreatedAt: now,
		ExpiresAt: now + 30*60*1000,
	}); err != nil {
		s.cfg.Logger.Error("forgot: create reset", "err", err)
		return
	}
	s.audit(user.ID, "password_reset_request", ip, ua, "")
	msg := ResetMessage(s.cfg.PublicBaseURL, token)
	msg.To = user.Email
	// Send asynchronously so the HTTP response time does not depend on whether
	// the address is registered (avoids timing-based enumeration, S3). Failures
	// are logged without the token.
	s.mailWG.Add(1)
	go func(m Message) {
		defer s.mailWG.Done()
		if err := s.cfg.Mailer.Send(m); err != nil {
			s.cfg.Logger.Error("forgot: send mail failed", "err", err)
		}
	}(msg)
}

// Reset consumes a reset token and sets a new password, revoking all sessions.
func (s *Service) Reset(token, newPassword, ip, ua string) error {
	if ok, retry := s.cfg.Limiter.Allow("reset:"+ip, ResetPerIPLimit, ResetPerIPWindow); !ok {
		return rateErr(retry)
	}
	if strings.TrimSpace(token) == "" {
		return ErrResetTokenInvalid
	}
	r, err := s.cfg.Store.GetPasswordResetByTokenHash(HashToken(token))
	if err != nil {
		return err
	}
	if r == nil || r.UsedAt != nil || s.nowMs() >= r.ExpiresAt {
		return ErrResetTokenInvalid
	}
	user, err := s.cfg.Store.GetUserByID(r.UserID)
	if err != nil {
		return err
	}
	if user == nil {
		return ErrResetTokenInvalid
	}
	if err := ValidatePassword(newPassword, user.Username); err != nil {
		return weakErr(err)
	}
	// Atomically consume the token BEFORE changing the password (S2). If a
	// concurrent request already used it, rows==0 and we abort without touching
	// the account, so exactly one reset can ever succeed per token.
	if n, cerr := s.cfg.Store.MarkPasswordResetUsed(r.ID, s.nowMs()); cerr != nil || n != 1 {
		return ErrResetTokenInvalid
	}
	hash, err := HashPassword(newPassword, s.cfg.Argon2)
	if err != nil {
		return err
	}
	if err := s.cfg.Store.UpdateUserPassword(user.ID, hash, s.nowMs()); err != nil {
		return err
	}
	if _, err := s.cfg.Store.RevokeSessionsByUser(user.ID, "", s.nowMs()); err != nil {
		return err
	}
	_ = s.cfg.Store.DeletePasswordResetsByUser(user.ID)
	s.audit(user.ID, "password_reset", ip, ua, "")
	return nil
}

// truncate shortens s to at most n bytes for storage (user agents).
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return strings.ToValidUTF8(s[:n], "")
}

// CLIResetPassword sets a new password for admin/CLI use: validate policy,
// update the hash, revoke all sessions and audit. Returns ErrNotFound if the
// username does not exist.
func (s *Service) CLIResetPassword(username, newPassword string) error {
	lower := UsernameLower(strings.TrimSpace(username))
	user, err := s.cfg.Store.GetUserByUsernameLower(lower)
	if err != nil {
		return err
	}
	if user == nil {
		return ErrNotFound
	}
	if err := ValidatePassword(newPassword, user.Username); err != nil {
		return weakErr(err)
	}
	hash, err := HashPassword(newPassword, s.cfg.Argon2)
	if err != nil {
		return err
	}
	if err := s.cfg.Store.UpdateUserPassword(user.ID, hash, s.nowMs()); err != nil {
		return err
	}
	if _, err := s.cfg.Store.RevokeSessionsByUser(user.ID, "", s.nowMs()); err != nil {
		return err
	}
	s.audit(user.ID, "password_reset", "", "", "cli")
	return nil
}
