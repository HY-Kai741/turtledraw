// Package store provides SQLite persistence for the gallery and daily-problem
// attempts. It uses modernc.org/sqlite (pure Go, no CGO).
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
}

// DailyAttempt is one submission to the daily problem.
type DailyAttempt struct {
	Day          string
	ClientID     string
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

const schema = `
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
CREATE INDEX IF NOT EXISTS idx_gallery_created ON gallery(created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_daily_day_client ON daily_attempts(day, client_id);
`

// Store wraps the SQLite database.
type Store struct {
	db *sql.DB
}

// Open creates DATA_DIR (if needed), opens the database and ensures the schema.
func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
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
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("创建数据表失败: %w", err)
	}
	return &Store{db: db}, nil
}

// Close closes the database.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// SaveGallery inserts a gallery item and prunes the table to the most recent
// 200 rows.
func (s *Store) SaveGallery(item GalleryItem) error {
	strokes, err := json.Marshal(item.Strokes)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(
		`INSERT INTO gallery(id, word, category, drawer_name, commands, strokes, command_count, created_at)
		 VALUES(?,?,?,?,?,?,?,?)`,
		item.ID, item.Word, item.Category, item.DrawerName, item.Commands,
		string(strokes), item.CommandCount, item.CreatedAt,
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
		`SELECT id, word, category, drawer_name, commands, strokes, command_count, created_at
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

// GetGallery returns a single item or (nil, nil) if it does not exist.
func (s *Store) GetGallery(id string) (*GalleryItem, error) {
	row := s.db.QueryRow(
		`SELECT id, word, category, drawer_name, commands, strokes, command_count, created_at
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
		&strokes, &it.CommandCount, &it.CreatedAt); err != nil {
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

// AddDailyAttempt records one submission.
func (s *Store) AddDailyAttempt(a DailyAttempt) error {
	passed := 0
	if a.Passed {
		passed = 1
	}
	_, err := s.db.Exec(
		`INSERT INTO daily_attempts(day, client_id, commands, passed, stars, similarity, coverage, precision, command_count, created_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?)`,
		a.Day, a.ClientID, a.Commands, passed, a.Stars, a.Similarity, a.Coverage, a.Precision, a.CommandCount, a.CreatedAt)
	return err
}

// DailyStats aggregates attempts/passes/bestCommands for a day.
func (s *Store) DailyStats(day string) (TodayStats, error) {
	st := TodayStats{}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM daily_attempts WHERE day=?`, day).Scan(&st.Attempts); err != nil {
		return st, err
	}
	if err := s.db.QueryRow(
		`SELECT COUNT(DISTINCT client_id) FROM daily_attempts WHERE day=? AND passed=1`, day).Scan(&st.Passes); err != nil {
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

// ClientDaily reports whether the client has passed today and their best
// passing command count.
func (s *Store) ClientDaily(day, clientID string) (passed bool, best *int, err error) {
	if clientID == "" {
		return false, nil, nil
	}
	var cnt int
	if err := s.db.QueryRow(
		`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&cnt); err != nil {
		return false, nil, err
	}
	passed = cnt > 0
	var b sql.NullInt64
	if err := s.db.QueryRow(
		`SELECT MIN(command_count) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&b); err != nil {
		return false, nil, err
	}
	if b.Valid {
		v := int(b.Int64)
		best = &v
	}
	return passed, best, nil
}

// HasPassed reports whether the client has a passing record for the day.
func (s *Store) HasPassed(day, clientID string) (bool, error) {
	if clientID == "" {
		return false, nil
	}
	var cnt int
	err := s.db.QueryRow(
		`SELECT COUNT(*) FROM daily_attempts WHERE day=? AND client_id=? AND passed=1`, day, clientID).Scan(&cnt)
	return cnt > 0, err
}
