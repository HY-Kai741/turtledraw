// Package store provides SQLite persistence for accounts, sessions, the gallery
// and daily-problem attempts. It uses modernc.org/sqlite (pure Go, no CGO).
package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"

	"turtledraw/internal/turtle"
)

// GalleryItem is a saved drawing from a finished round.
type GalleryItem struct {
	ID           string          `json:"id"`
	Word         string          `json:"word"`
	Category     string          `json:"category"`
	DrawerName   string          `json:"drawerName"`
	Commands     string          `json:"commands"`
	Strokes      []turtle.Stroke `json:"strokes"`
	CommandCount int             `json:"commandCount"`
	CreatedAt    int64           `json:"createdAt"`
	// UserID is internal ownership metadata; never serialised to public APIs.
	UserID string `json:"-"`
}

// DailyAttempt is one submission to the daily problem.
type DailyAttempt struct {
	Day          string
	ClientID     string
	UserID       string
	Commands     string
	Passed       bool
	Stars        int
	Similarity   float64
	Coverage     float64
	Precision    float64
	CommandCount int
	CreatedAt    int64
}

// TodayStats aggregates a day's daily-problem activity.
type TodayStats struct {
	Attempts     int  `json:"attempts"`
	Passes       int  `json:"passes"`
	BestCommands *int `json:"bestCommands"`
}

// User is an account row.
type User struct {
	ID            string
	Username      string
	UsernameLower string
	Email         string
	EmailLower    string
	PasswordHash  string
	TOTPEnabled   bool
	TOTPSecretEnc string
	CreatedAt     int64
	UpdatedAt     int64
}

// Session is a server-side login session. Only TokenHash is stored, never the
// plaintext token.
type Session struct {
	ID         string
	UserID     string
	TokenHash  string
	CreatedAt  int64
	LastSeenAt int64
	ExpiresAt  int64
	IP         string
	UserAgent  string
	RevokedAt  *int64
}

// LoginChallenge is a pending 2FA login challenge.
type LoginChallenge struct {
	ID         string
	UserID     string
	TokenHash  string
	CreatedAt  int64
	ExpiresAt  int64
	Attempts   int
	ConsumedAt *int64
}

// TOTPPending is a pending TOTP secret awaiting confirmation.
type TOTPPending struct {
	UserID    string
	SecretEnc string
	ExpiresAt int64
}

// RecoveryCode is a stored (hashed) two-factor recovery code.
type RecoveryCode struct {
	ID       int64
	UserID   string
	CodeHash string
	UsedAt   *int64
}

// PasswordReset is a stored password-reset token (hash only).
type PasswordReset struct {
	ID        int64
	UserID    string
	TokenHash string
	CreatedAt int64
	ExpiresAt int64
	UsedAt    *int64
}

// AuditEvent is one auth audit log row.
type AuditEvent struct {
	ID        int64
	UserID    string
	Event     string
	IP        string
	UserAgent string
	Meta      string
	CreatedAt int64
}

// GameResult is one finished-game record per user.
type GameResult struct {
	UserID      string
	RoomCode    string
	Score       int
	Rank        int
	PlayerCount int
	CreatedAt   int64
}

// GameStats aggregates a user's game history.
type GameStats struct {
	GamesPlayed int
	GamesWon    int
	TotalScore  int
}

const baseSchema = `
CREATE TABLE IF NOT EXISTS gallery (
    id            TEXT PRIMARY KEY,
    word          TEXT,
    category      TEXT,
    drawer_name   TEXT,
    commands      TEXT,
    strokes       TEXT,
    command_count INTEGER,
    created_at    INTEGER
);

CREATE TABLE IF NOT EXISTS daily_attempts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    day           TEXT,
    client_id     TEXT,
    commands      TEXT,
    passed        INTEGER,
    stars         INTEGER,
    similarity    REAL,
    coverage      REAL,
    precision     REAL,
    command_count INTEGER,
    created_at    INTEGER
);

CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    username        TEXT NOT NULL,
    username_lower  TEXT NOT NULL UNIQUE,
    email           TEXT NOT NULL,
    email_lower     TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    totp_enabled    INTEGER NOT NULL DEFAULT 0,
    totp_secret_enc TEXT NOT NULL DEFAULT '',
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    ip           TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT '',
    revoked_at   INTEGER
);

CREATE TABLE IF NOT EXISTS login_challenges (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    attempts    INTEGER NOT NULL DEFAULT 0,
    consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS totp_pending (
    user_id    TEXT PRIMARY KEY,
    secret_enc TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recovery_codes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    used_at   INTEGER
);

CREATE TABLE IF NOT EXISTS password_resets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
);

CREATE TABLE IF NOT EXISTS auth_audit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL DEFAULT '',
    event      TEXT NOT NULL,
    ip         TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    meta       TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_results (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL,
    room_code    TEXT NOT NULL,
    score        INTEGER NOT NULL,
    rank         INTEGER NOT NULL,
    player_count INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
);
`

// indexSchema is executed after column migrations so indexes that reference the
// added user_id columns are safe to create on legacy databases.
const indexSchema = `
CREATE INDEX IF NOT EXISTS idx_gallery_created ON gallery(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_day_client ON daily_attempts(day, client_id);
CREATE INDEX IF NOT EXISTS idx_daily_day_user ON daily_attempts(day, user_id);
CREATE INDEX IF NOT EXISTS idx_gallery_user ON gallery(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_challenges_user ON login_challenges(user_id);
CREATE INDEX IF NOT EXISTS idx_recovery_user ON recovery_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_user_time ON auth_audit(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_user ON game_results(user_id);
`

// Store wraps the SQLite database.
type Store struct {
	db *sql.DB
}

// Open creates DATA_DIR (if needed), opens the database, ensures the schema and
// runs additive migrations for legacy databases.
func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("创建数据目录失败: %w", err)
	}
	dsn := filepath.Join(dataDir, "turtledraw.db")
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("打开数据库失败: %w", err)
	}
	// A single connection avoids SQLite write-lock contention and is plenty for
	// this application's load.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec("PRAGMA journal_mode=WAL;"); err != nil {
		db.Close()
		return nil, fmt.Errorf("设置 WAL 失败: %w", err)
	}
	if _, err := db.Exec("PRAGMA foreign_keys=ON;"); err != nil {
		db.Close()
		return nil, fmt.Errorf("启用外键失败: %w", err)
	}
	if _, err := db.Exec(baseSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("创建数据表失败: %w", err)
	}
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, fmt.Errorf("迁移数据表失败: %w", err)
	}
	if _, err := db.Exec(indexSchema); err != nil {
		db.Close()
		return nil, fmt.Errorf("创建索引失败: %w", err)
	}
	// Best-effort permission hardening (S6). No-op on Windows. The DB holds
	// password hashes, emails and audit records, so on multi-user hosts it
	// should not be world-readable.
	_ = os.Chmod(dataDir, 0o700)
	for _, name := range []string{"turtledraw.db", "turtledraw.db-wal", "turtledraw.db-shm"} {
		_ = os.Chmod(filepath.Join(dataDir, name), 0o600)
	}
	return s, nil
}

// migrate adds columns introduced after the initial schema. It is idempotent.
func (s *Store) migrate() error {
	if err := s.ensureColumn("daily_attempts", "user_id", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := s.ensureColumn("gallery", "user_id", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	return nil
}

func (s *Store) ensureColumn(table, column, ddl string) error {
	rows, err := s.db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if name == column {
			found = true
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if found {
		return nil
	}
	_, err = s.db.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, column, ddl))
	return err
}

// Close closes the database.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// ---------------------------------------------------------------------------
// Gallery
// ---------------------------------------------------------------------------

// SaveGallery inserts a gallery item and prunes the table to the most recent
// 200 rows.
func (s *Store) SaveGallery(item GalleryItem) error {
	strokes, err := json.Marshal(item.Strokes)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(
		`INSERT INTO gallery(id, word, category, drawer_name, commands, strokes, command_count, created_at, user_id)
		 VALUES(?,?,?,?,?,?,?,?,?)`,
		item.ID, item.Word, item.Category, item.DrawerName, item.Commands,
		string(strokes), item.CommandCount, item.CreatedAt, item.UserID,
	); err != nil {
		return err
	}
	// Keep only the newest 200 rows.
	if _, err := s.db.Exec(
		`DELETE FROM gallery WHERE id IN (
		   SELECT id FROM gallery ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET 200
		 )`); err != nil {
		return err
	}
	return nil
}

// ListGallery returns a page of gallery items (newest first) and the total count.
func (s *Store) ListGallery(limit, offset int) ([]GalleryItem, int, error) {
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM gallery`).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(
		`SELECT id, word, category, drawer_name, commands, strokes, command_count, created_at, user_id
		 FROM gallery ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []GalleryItem{}
	for rows.Next() {
		it, err := scanGallery(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, it)
	}
	return items, total, rows.Err()
}

// ListGalleryByUser returns a user's gallery items, newest first.
func (s *Store) ListGalleryByUser(userID string, limit int) ([]GalleryItem, error) {
	rows, err := s.db.Query(
		`SELECT id, word, category, drawer_name, commands, strokes, command_count, created_at, user_id
		 FROM gallery WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []GalleryItem{}
	for rows.Next() {
		it, err := scanGallery(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

// GetGallery returns a single item or (nil, nil) if it does not exist.
func (s *Store) GetGallery(id string) (*GalleryItem, error) {
	row := s.db.QueryRow(
		`SELECT id, word, category, drawer_name, commands, strokes, command_count, created_at, user_id
		 FROM gallery WHERE id = ?`, id)
	it, err := scanGallery(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &it, nil
}

type scanner interface {
	Scan(dest ...any) error
}

func scanGallery(sc scanner) (GalleryItem, error) {
	var it GalleryItem
	var strokes string
	if err := sc.Scan(&it.ID, &it.Word, &it.Category, &it.DrawerName, &it.Commands,
		&strokes, &it.CommandCount, &it.CreatedAt, &it.UserID); err != nil {
		return it, err
	}
	if strokes != "" {
		if err := json.Unmarshal([]byte(strokes), &it.Strokes); err != nil {
			return it, err
		}
	}
	if it.Strokes == nil {
		it.Strokes = []turtle.Stroke{}
	}
	return it, nil
}

// ---------------------------------------------------------------------------
// Daily attempts
// ---------------------------------------------------------------------------

// dailyAttemptFailedCap bounds how many *failed* attempts are retained. Passing
// attempts are always kept (they back "已通过"/daily stats), but failed ones are
// easy to spam anonymously, so old failed rows are trimmed to prevent unbounded
// growth (S4).
const dailyAttemptFailedCap = 5000

// AddDailyAttempt records one submission.
func (s *Store) AddDailyAttempt(a DailyAttempt) error {
	passed := 0
	if a.Passed {
		passed = 1
	}
	if _, err := s.db.Exec(
		`INSERT INTO daily_attempts(day, client_id, user_id, commands, passed, stars, similarity, coverage, precision, command_count, created_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		a.Day, a.ClientID, a.UserID, a.Commands, passed, a.Stars, a.Similarity, a.Coverage, a.Precision, a.CommandCount, a.CreatedAt); err != nil {
		return err
	}
	// Best-effort retention: keep the newest `cap` failed attempts.
	_ = s.pruneDailyAttempts(dailyAttemptFailedCap)
	return nil
}

// pruneDailyAttempts deletes all but the newest `cap` failed attempts, leaving
// passing attempts untouched.
func (s *Store) pruneDailyAttempts(cap int) error {
	if cap < 0 {
		return nil
	}
	_, err := s.db.Exec(
		`DELETE FROM daily_attempts
		 WHERE passed=0
		   AND id NOT IN (SELECT id FROM daily_attempts WHERE passed=0 ORDER BY id DESC LIMIT ?)`, cap)
	return err
}

// DailyStats aggregates attempts/passes/bestCommands for a day. Passes counts
// distinct identities: logged-in users keyed by user_id, guests by client_id.
func (s *Store) DailyStats(day string) (TodayStats, error) {
	st := TodayStats{}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM daily_attempts WHERE day=?`, day).Scan(&st.Attempts); err != nil {
		return st, err
	}
	if err := s.db.QueryRow(
		`SELECT COUNT(DISTINCT CASE WHEN user_id != '' THEN 'u:'||user_id ELSE 'c:'||client_id END)
		 FROM daily_attempts WHERE day=? AND passed=1`, day).Scan(&st.Passes); err != nil {
		return st, err
	}
	var best sql.NullInt64
	if err := s.db.QueryRow(
		`SELECT MIN(command_count) FROM daily_attempts WHERE day=? AND passed=1`, day).Scan(&best); err != nil {
		return st, err
	}
	if best.Valid {
		v := int(best.Int64)
		st.BestCommands = &v
	}
	return st, nil
}

// ClientDaily reports whether the identity has passed the day and their best
// passing command count. When userID is set it is used instead of clientID.
func (s *Store) ClientDaily(day, clientID, userID string) (passed bool, best *int, err error) {
	var cnt int
	if userID != "" {
		if err := s.db.QueryRow(
			`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND user_id=? AND passed=1`, day, userID).Scan(&cnt); err != nil {
			return false, nil, err
		}
	} else {
		if clientID == "" {
			return false, nil, nil
		}
		if err := s.db.QueryRow(
			`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&cnt); err != nil {
			return false, nil, err
		}
	}
	passed = cnt > 0
	var b sql.NullInt64
	if userID != "" {
		if err := s.db.QueryRow(
			`SELECT MIN(command_count) FROM daily_attempts WHERE day=? AND user_id=? AND passed=1`, day, userID).Scan(&b); err != nil {
			return false, nil, err
		}
	} else {
		if err := s.db.QueryRow(
			`SELECT MIN(command_count) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&b); err != nil {
			return false, nil, err
		}
	}
	if b.Valid {
		v := int(b.Int64)
		best = &v
	}
	return passed, best, nil
}

// HasPassed reports whether the identity has a passing record for the day.
func (s *Store) HasPassed(day, clientID, userID string) (bool, error) {
	var cnt int
	var err error
	if userID != "" {
		err = s.db.QueryRow(
			`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND user_id=? AND passed=1`, day, userID).Scan(&cnt)
	} else {
		if clientID == "" {
			return false, nil
		}
		err = s.db.QueryRow(
			`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&cnt)
	}
	return cnt > 0, err
}

// UserDailyStats returns the number of distinct days the user passed and their
// best star rating across all passing attempts.
func (s *Store) UserDailyStats(userID string) (passedDays, bestStars int, err error) {
	if userID == "" {
		return 0, 0, nil
	}
	if err := s.db.QueryRow(
		`SELECT COUNT(DISTINCT day) FROM daily_attempts WHERE user_id=? AND passed=1`, userID).Scan(&passedDays); err != nil {
		return 0, 0, err
	}
	var best sql.NullInt64
	if err := s.db.QueryRow(
		`SELECT MAX(stars) FROM daily_attempts WHERE user_id=? AND passed=1`, userID).Scan(&best); err != nil {
		return 0, 0, err
	}
	if best.Valid {
		bestStars = int(best.Int64)
	}
	return passedDays, bestStars, nil
}

// ---------------------------------------------------------------------------
// Game results
// ---------------------------------------------------------------------------

// SaveGameResults records one result per finished game. Rows for users that no
// longer exist (e.g. account deleted mid-game) are skipped.
func (s *Store) SaveGameResults(results []GameResult) error {
	if len(results) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare(
		`INSERT INTO game_results(user_id, room_code, score, rank, player_count, created_at)
		 SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, r := range results {
		if r.UserID == "" {
			continue
		}
		if _, err := stmt.Exec(r.UserID, r.RoomCode, r.Score, r.Rank, r.PlayerCount, r.CreatedAt, r.UserID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// GameStats aggregates a user's game history.
func (s *Store) GameStats(userID string) (GameStats, error) {
	var gs GameStats
	if userID == "" {
		return gs, nil
	}
	if err := s.db.QueryRow(
		`SELECT COUNT(*), COALESCE(SUM(score),0) FROM game_results WHERE user_id=?`, userID).
		Scan(&gs.GamesPlayed, &gs.TotalScore); err != nil {
		return gs, err
	}
	if err := s.db.QueryRow(
		`SELECT COUNT(*) FROM game_results WHERE user_id=? AND rank=1`, userID).Scan(&gs.GamesWon); err != nil {
		return gs, err
	}
	return gs, nil
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

// CreateUser inserts a new account. A UNIQUE violation on username_lower or
// email_lower is returned as-is; callers pre-check for friendly errors.
func (s *Store) CreateUser(u User) error {
	totpEnabled := 0
	if u.TOTPEnabled {
		totpEnabled = 1
	}
	_, err := s.db.Exec(
		`INSERT INTO users(id, username, username_lower, email, email_lower, password_hash,
		   totp_enabled, totp_secret_enc, created_at, updated_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?)`,
		u.ID, u.Username, u.UsernameLower, u.Email, u.EmailLower, u.PasswordHash,
		totpEnabled, u.TOTPSecretEnc, u.CreatedAt, u.UpdatedAt)
	return err
}

func scanUser(sc scanner) (*User, error) {
	var u User
	var totp int
	if err := sc.Scan(&u.ID, &u.Username, &u.UsernameLower, &u.Email, &u.EmailLower,
		&u.PasswordHash, &totp, &u.TOTPSecretEnc, &u.CreatedAt, &u.UpdatedAt); err != nil {
		return nil, err
	}
	u.TOTPEnabled = totp != 0
	return &u, nil
}

const userColumns = `id, username, username_lower, email, email_lower, password_hash, totp_enabled, totp_secret_enc, created_at, updated_at`

// GetUserByID fetches a user or (nil, nil) if absent.
func (s *Store) GetUserByID(id string) (*User, error) {
	row := s.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE id=?`, id)
	u, err := scanUser(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return u, err
}

// GetUserByUsernameLower fetches a user by lowercased username.
func (s *Store) GetUserByUsernameLower(lower string) (*User, error) {
	row := s.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE username_lower=?`, lower)
	u, err := scanUser(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return u, err
}

// GetUserByEmailLower fetches a user by lowercased email.
func (s *Store) GetUserByEmailLower(lower string) (*User, error) {
	row := s.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE email_lower=?`, lower)
	u, err := scanUser(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return u, err
}

// GetUserByUsernameOrEmail resolves an identifier (username or email, any case).
func (s *Store) GetUserByUsernameOrEmail(identifierLower string) (*User, error) {
	u, err := s.GetUserByUsernameLower(identifierLower)
	if err != nil {
		return nil, err
	}
	if u != nil {
		return u, nil
	}
	return s.GetUserByEmailLower(identifierLower)
}

// UpdateUserPassword updates the password hash and updated_at.
func (s *Store) UpdateUserPassword(id, hash string, updatedAt int64) error {
	_, err := s.db.Exec(`UPDATE users SET password_hash=?, updated_at=? WHERE id=?`, hash, updatedAt, id)
	return err
}

// SetTOTP persists the 2FA enabled flag and encrypted secret.
func (s *Store) SetTOTP(userID string, enabled bool, secretEnc string, updatedAt int64) error {
	e := 0
	if enabled {
		e = 1
	}
	_, err := s.db.Exec(`UPDATE users SET totp_enabled=?, totp_secret_enc=?, updated_at=? WHERE id=?`,
		e, secretEnc, updatedAt, userID)
	return err
}

// DeleteUser performs the account-deletion transaction: cascade-delete owned
// auth rows and game results, and anonymise daily_attempts/gallery ownership.
// auth_audit rows are intentionally retained as an audit trail.
func (s *Store) DeleteUser(userID string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM sessions WHERE user_id=?`,
		`DELETE FROM login_challenges WHERE user_id=?`,
		`DELETE FROM totp_pending WHERE user_id=?`,
		`DELETE FROM recovery_codes WHERE user_id=?`,
		`DELETE FROM password_resets WHERE user_id=?`,
		`DELETE FROM game_results WHERE user_id=?`,
	} {
		if _, err := tx.Exec(q, userID); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`UPDATE daily_attempts SET user_id='' WHERE user_id=?`, userID); err != nil {
		return err
	}
	// Anonymise gallery ownership *and* the public signature (drawer_name),
	// which the frontend defaults to the username. Clearing user_id alone would
	// leave the deleted user's name visible on the public gallery, breaking the
	// "作品以匿名形式保留" promise (docs/auth-design.md §7).
	if _, err := tx.Exec(`UPDATE gallery SET user_id='', drawer_name='' WHERE user_id=?`, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM users WHERE id=?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

// CreateSession inserts a session row.
func (s *Store) CreateSession(sess Session) error {
	_, err := s.db.Exec(
		`INSERT INTO sessions(id, user_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent, revoked_at)
		 VALUES(?,?,?,?,?,?,?,?,?)`,
		sess.ID, sess.UserID, sess.TokenHash, sess.CreatedAt, sess.LastSeenAt, sess.ExpiresAt,
		sess.IP, sess.UserAgent, nullInt64(sess.RevokedAt))
	return err
}

func scanSession(sc scanner) (*Session, error) {
	var sess Session
	var revoked sql.NullInt64
	if err := sc.Scan(&sess.ID, &sess.UserID, &sess.TokenHash, &sess.CreatedAt, &sess.LastSeenAt,
		&sess.ExpiresAt, &sess.IP, &sess.UserAgent, &revoked); err != nil {
		return nil, err
	}
	if revoked.Valid {
		v := revoked.Int64
		sess.RevokedAt = &v
	}
	return &sess, nil
}

const sessionColumns = `id, user_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent, revoked_at`

// GetSessionByTokenHash fetches a session by its token hash.
func (s *Store) GetSessionByTokenHash(hash string) (*Session, error) {
	row := s.db.QueryRow(`SELECT `+sessionColumns+` FROM sessions WHERE token_hash=?`, hash)
	sess, err := scanSession(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return sess, err
}

// GetSessionByID fetches a session by public id.
func (s *Store) GetSessionByID(id string) (*Session, error) {
	row := s.db.QueryRow(`SELECT `+sessionColumns+` FROM sessions WHERE id=?`, id)
	sess, err := scanSession(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return sess, err
}

// ListSessionsByUser returns active (non-revoked) sessions, newest first.
func (s *Store) ListSessionsByUser(userID string) ([]Session, error) {
	rows, err := s.db.Query(`SELECT `+sessionColumns+` FROM sessions
		WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		sess, err := scanSession(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *sess)
	}
	return out, rows.Err()
}

// TouchSession updates last_seen_at.
func (s *Store) TouchSession(id string, lastSeen int64) error {
	_, err := s.db.Exec(`UPDATE sessions SET last_seen_at=? WHERE id=?`, lastSeen, id)
	return err
}

// RevokeSession marks one session revoked.
func (s *Store) RevokeSession(id string, at int64) error {
	_, err := s.db.Exec(`UPDATE sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL`, at, id)
	return err
}

// DeleteSession removes a session row (logout).
func (s *Store) DeleteSession(id string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE id=?`, id)
	return err
}

// RevokeSessionsByUser revokes all active sessions for a user except exceptID
// (when non-empty). Returns the number of sessions revoked.
func (s *Store) RevokeSessionsByUser(userID, exceptID string, at int64) (int64, error) {
	var res sql.Result
	var err error
	if exceptID != "" {
		res, err = s.db.Exec(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND id<>?`, at, userID, exceptID)
	} else {
		res, err = s.db.Exec(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL`, at, userID)
	}
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// ---------------------------------------------------------------------------
// Login challenges
// ---------------------------------------------------------------------------

// CreateChallenge inserts a 2FA login challenge.
func (s *Store) CreateChallenge(c LoginChallenge) error {
	_, err := s.db.Exec(
		`INSERT INTO login_challenges(id, user_id, token_hash, created_at, expires_at, attempts, consumed_at)
		 VALUES(?,?,?,?,?,?,?)`,
		c.ID, c.UserID, c.TokenHash, c.CreatedAt, c.ExpiresAt, c.Attempts, nullInt64(c.ConsumedAt))
	return err
}

// GetChallengeByTokenHash fetches a challenge by token hash.
func (s *Store) GetChallengeByTokenHash(hash string) (*LoginChallenge, error) {
	row := s.db.QueryRow(
		`SELECT id, user_id, token_hash, created_at, expires_at, attempts, consumed_at
		 FROM login_challenges WHERE token_hash=?`, hash)
	var c LoginChallenge
	var consumed sql.NullInt64
	err := row.Scan(&c.ID, &c.UserID, &c.TokenHash, &c.CreatedAt, &c.ExpiresAt, &c.Attempts, &consumed)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if consumed.Valid {
		v := consumed.Int64
		c.ConsumedAt = &v
	}
	return &c, nil
}

// IncrementChallengeAttempts bumps the attempt counter and returns the new count.
func (s *Store) IncrementChallengeAttempts(id string) (int, error) {
	if _, err := s.db.Exec(`UPDATE login_challenges SET attempts=attempts+1 WHERE id=?`, id); err != nil {
		return 0, err
	}
	var n int
	err := s.db.QueryRow(`SELECT attempts FROM login_challenges WHERE id=?`, id).Scan(&n)
	return n, err
}

// ConsumeChallenge marks a challenge consumed.
func (s *Store) ConsumeChallenge(id string, at int64) error {
	_, err := s.db.Exec(`UPDATE login_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL`, at, id)
	return err
}

// DeleteChallengesByUser removes a user's challenges.
func (s *Store) DeleteChallengesByUser(userID string) error {
	_, err := s.db.Exec(`DELETE FROM login_challenges WHERE user_id=?`, userID)
	return err
}

// ---------------------------------------------------------------------------
// TOTP pending
// ---------------------------------------------------------------------------

// SaveTOTPPending upserts a pending TOTP secret.
func (s *Store) SaveTOTPPending(p TOTPPending) error {
	_, err := s.db.Exec(
		`INSERT INTO totp_pending(user_id, secret_enc, expires_at) VALUES(?,?,?)
		 ON CONFLICT(user_id) DO UPDATE SET secret_enc=excluded.secret_enc, expires_at=excluded.expires_at`,
		p.UserID, p.SecretEnc, p.ExpiresAt)
	return err
}

// GetTOTPPending fetches a pending secret or nil.
func (s *Store) GetTOTPPending(userID string) (*TOTPPending, error) {
	row := s.db.QueryRow(`SELECT user_id, secret_enc, expires_at FROM totp_pending WHERE user_id=?`, userID)
	var p TOTPPending
	err := row.Scan(&p.UserID, &p.SecretEnc, &p.ExpiresAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}

// DeleteTOTPPending removes a pending secret.
func (s *Store) DeleteTOTPPending(userID string) error {
	_, err := s.db.Exec(`DELETE FROM totp_pending WHERE user_id=?`, userID)
	return err
}

// ---------------------------------------------------------------------------
// Recovery codes
// ---------------------------------------------------------------------------

// ReplaceRecoveryCodes clears existing codes and inserts fresh hashes.
func (s *Store) ReplaceRecoveryCodes(userID string, hashes []string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM recovery_codes WHERE user_id=?`, userID); err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO recovery_codes(user_id, code_hash) VALUES(?,?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, h := range hashes {
		if _, err := stmt.Exec(userID, h); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// GetRecoveryCodes returns a user's recovery codes.
func (s *Store) GetRecoveryCodes(userID string) ([]RecoveryCode, error) {
	rows, err := s.db.Query(`SELECT id, user_id, code_hash, used_at FROM recovery_codes WHERE user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RecoveryCode{}
	for rows.Next() {
		var c RecoveryCode
		var used sql.NullInt64
		if err := rows.Scan(&c.ID, &c.UserID, &c.CodeHash, &used); err != nil {
			return nil, err
		}
		if used.Valid {
			v := used.Int64
			c.UsedAt = &v
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// FindUnusedRecoveryCode returns the unused recovery code matching hash, or nil.
func (s *Store) FindUnusedRecoveryCode(userID, hash string) (*RecoveryCode, error) {
	row := s.db.QueryRow(
		`SELECT id, user_id, code_hash, used_at FROM recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL`,
		userID, hash)
	var c RecoveryCode
	var used sql.NullInt64
	err := row.Scan(&c.ID, &c.UserID, &c.CodeHash, &used)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if used.Valid {
		v := used.Int64
		c.UsedAt = &v
	}
	return &c, nil
}

// MarkRecoveryCodeUsed marks a recovery code used. It returns the number of
// rows affected so callers can detect a lost race: a concurrent request that
// already consumed the code yields 0 and must NOT be treated as success.
func (s *Store) MarkRecoveryCodeUsed(id, at int64) (int64, error) {
	res, err := s.db.Exec(`UPDATE recovery_codes SET used_at=? WHERE id=? AND used_at IS NULL`, at, id)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// DeleteRecoveryCodes removes all recovery codes for a user.
func (s *Store) DeleteRecoveryCodes(userID string) error {
	_, err := s.db.Exec(`DELETE FROM recovery_codes WHERE user_id=?`, userID)
	return err
}

// ---------------------------------------------------------------------------
// Password resets
// ---------------------------------------------------------------------------

// CreatePasswordReset inserts a reset token (hash only).
func (s *Store) CreatePasswordReset(r PasswordReset) error {
	_, err := s.db.Exec(
		`INSERT INTO password_resets(user_id, token_hash, created_at, expires_at, used_at) VALUES(?,?,?,?,?)`,
		r.UserID, r.TokenHash, r.CreatedAt, r.ExpiresAt, nullInt64(r.UsedAt))
	return err
}

// GetPasswordResetByTokenHash fetches a reset by hash.
func (s *Store) GetPasswordResetByTokenHash(hash string) (*PasswordReset, error) {
	row := s.db.QueryRow(
		`SELECT id, user_id, token_hash, created_at, expires_at, used_at FROM password_resets WHERE token_hash=?`, hash)
	var r PasswordReset
	var used sql.NullInt64
	err := row.Scan(&r.ID, &r.UserID, &r.TokenHash, &r.CreatedAt, &r.ExpiresAt, &used)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if used.Valid {
		v := used.Int64
		r.UsedAt = &v
	}
	return &r, nil
}

// MarkPasswordResetUsed atomically marks a still-unused reset token used and
// returns the number of rows affected. Callers must require exactly 1 so two
// concurrent resets holding the same token cannot both succeed (S2).
func (s *Store) MarkPasswordResetUsed(id, at int64) (int64, error) {
	res, err := s.db.Exec(`UPDATE password_resets SET used_at=? WHERE id=? AND used_at IS NULL`, at, id)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// DeletePasswordResetsByUser removes a user's reset tokens.
func (s *Store) DeletePasswordResetsByUser(userID string) error {
	_, err := s.db.Exec(`DELETE FROM password_resets WHERE user_id=?`, userID)
	return err
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

// AddAudit appends an auth audit event.
func (s *Store) AddAudit(e AuditEvent) error {
	_, err := s.db.Exec(
		`INSERT INTO auth_audit(user_id, event, ip, user_agent, meta, created_at) VALUES(?,?,?,?,?,?)`,
		e.UserID, e.Event, e.IP, e.UserAgent, e.Meta, e.CreatedAt)
	return err
}

// ListAudit returns a user's audit events, newest first.
func (s *Store) ListAudit(userID string, limit int) ([]AuditEvent, error) {
	rows, err := s.db.Query(
		`SELECT id, user_id, event, ip, user_agent, meta, created_at FROM auth_audit
		 WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT ?`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEvent{}
	for rows.Next() {
		var e AuditEvent
		if err := rows.Scan(&e.ID, &e.UserID, &e.Event, &e.IP, &e.UserAgent, &e.Meta, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func nullInt64(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}
