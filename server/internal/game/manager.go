package game

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"math/big"
	mrand "math/rand"
	"strings"
	"sync"
	"time"
	"unicode"

	"turtledraw/internal/store"
)

const (
	minPlayers = 2
	maxPlayers = 8
	codeChars  = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	codeLength = 5
)

// Sentinel errors surfaced to the REST layer.
var (
	ErrRoomNotFound    = errors.New("房间不存在")
	ErrRoomFull        = errors.New("房间已满")
	ErrRoomInProgress  = errors.New("游戏正在进行中")
	ErrInvalidNickname = errors.New("昵称无效")
)

// GalleryRecorder persists finished drawings. *store.Store implements it.
type GalleryRecorder interface {
	SaveGallery(item store.GalleryItem) error
}

// ResultsRecorder persists per-user game results. *store.Store implements it.
type ResultsRecorder interface {
	SaveGameResults(results []store.GameResult) error
}

// Recorder combines the persistence hooks the manager needs. *store.Store
// satisfies it.
type Recorder interface {
	GalleryRecorder
	ResultsRecorder
}

// Options configures the manager. Zero fields fall back to protocol defaults;
// the duration overrides exist purely so tests can run fast.
type Options struct {
	Tick            time.Duration // default 250ms
	RoundEndDelay   time.Duration // default 6s
	DisconnectGrace time.Duration // default 60s
	// CreateGrace bounds how long a REST-created player may stay without ever
	// opening a WebSocket before the "ghost" is reclaimed (default 60s). This
	// keeps rooms created programmatically from pinning memory forever.
	CreateGrace time.Duration
	// RoundDuration, when > 0, overrides the per-room roundSeconds for every
	// round. Used only by tests to avoid 30s+ rounds.
	RoundDuration time.Duration
	// Now is an injectable clock; nil means time.Now. Used by tests.
	Now func() time.Time
}

func (o Options) withDefaults() Options {
	if o.Tick <= 0 {
		o.Tick = 250 * time.Millisecond
	}
	if o.RoundEndDelay <= 0 {
		o.RoundEndDelay = 6 * time.Second
	}
	if o.DisconnectGrace <= 0 {
		o.DisconnectGrace = 60 * time.Second
	}
	if o.CreateGrace <= 0 {
		o.CreateGrace = 60 * time.Second
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return o
}

// Manager owns all rooms and the shared game clock.
type Manager struct {
	mu      sync.Mutex
	rooms   map[string]*room
	opts    Options
	gallery Recorder
	log     *slog.Logger
	rng     *mrand.Rand
	joinSeq int
}

// New creates a Manager.
func New(opts Options, gallery Recorder, logger *slog.Logger) *Manager {
	if logger == nil {
		logger = slog.Default()
	}
	return &Manager{
		rooms:   map[string]*room{},
		opts:    opts.withDefaults(),
		gallery: gallery,
		log:     logger,
		rng:     mrand.New(mrand.NewSource(time.Now().UnixNano())),
	}
}

// Start runs the tick loop until ctx is cancelled.
func (m *Manager) Start(ctx context.Context) {
	ticker := time.NewTicker(m.opts.Tick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.TickOnce()
		}
	}
}

func (m *Manager) now() time.Time { return m.opts.Now() }
func (m *Manager) nowMs() int64   { return m.now().UnixMilli() }

// CreateRoom creates a room with the creator as host. An optional userID binds
// the player to a logged-in account (used for game-result attribution).
func (m *Manager) CreateRoom(nickname string, userID ...string) (*CreateResult, error) {
	nick, err := sanitizeNickname(nickname)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	code := m.newCodeLocked()
	p := &player{
		id:        m.newIDLocked(),
		nickname:  nick,
		token:     m.randHex(16),
		connected: true,
		joinedAt:  m.nowMs(),
		userID:    firstOrEmpty(userID),
		joinOrder: m.nextJoinOrderLocked(),
	}
	rm := &room{
		mgr:       m,
		code:      code,
		phase:     PhaseLobby,
		hostID:    p.id,
		settings:  defaultSettings(),
		players:   []*player{p},
		usedWords: map[string]bool{},
		createdAt: m.nowMs(),
	}
	rm.totalRounds = len(rm.players)
	m.rooms[code] = rm
	m.armCreateTimerLocked(rm, p)
	m.log.Info("room created", "code", code, "playerId", p.id)
	return rm.createResultLocked(p.id), nil
}

// JoinRoom joins an existing lobby room. An optional userID binds the player to
// a logged-in account.
func (m *Manager) JoinRoom(code, nickname string, userID ...string) (*CreateResult, error) {
	nick, err := sanitizeNickname(nickname)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	rm := m.rooms[code]
	if rm == nil {
		return nil, ErrRoomNotFound
	}
	if rm.phase != PhaseLobby {
		return nil, ErrRoomInProgress
	}
	if len(rm.players) >= maxPlayers {
		return nil, ErrRoomFull
	}
	nick = rm.uniqueNicknameLocked(nick)
	p := &player{
		id:        m.newIDLocked(),
		nickname:  nick,
		token:     m.randHex(16),
		connected: true,
		joinedAt:  m.nowMs(),
		userID:    firstOrEmpty(userID),
		joinOrder: m.nextJoinOrderLocked(),
	}
	rm.players = append(rm.players, p)
	rm.totalRounds = len(rm.players)
	m.armCreateTimerLocked(rm, p)
	m.log.Info("player joined", "code", code, "playerId", p.id)
	return rm.createResultLocked(p.id), nil
}

// RoomInfo returns public room metadata.
func (m *Manager) RoomInfo(code string) (Info, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		return Info{}, false
	}
	return Info{
		Code:        rm.code,
		Phase:       rm.phase,
		PlayerCount: len(rm.players),
		Joinable:    rm.phase == PhaseLobby && len(rm.players) < maxPlayers,
	}, true
}

// TickOnce advances every room by one tick: hint progression, timeouts and
// round_end auto-advance. It is exported so tests can drive the clock
// deterministically.
func (m *Manager) TickOnce() {
	m.mu.Lock()
	defer m.mu.Unlock()
	rooms := make([]*room, 0, len(m.rooms))
	for _, rm := range m.rooms {
		rooms = append(rooms, rm)
	}
	now := m.nowMs()
	for _, rm := range rooms {
		rm.tickLocked(now)
	}
}

func (m *Manager) newCodeLocked() string {
	for {
		var b strings.Builder
		for i := 0; i < codeLength; i++ {
			b.WriteByte(codeChars[m.rng.Intn(len(codeChars))])
		}
		code := b.String()
		if _, exists := m.rooms[code]; !exists {
			return code
		}
	}
}

func (m *Manager) newIDLocked() string { return "p_" + m.randHex(6) }

// nextJoinOrderLocked returns a monotonically increasing join sequence number
// used as the stable tie-breaker for final rankings.
func (m *Manager) nextJoinOrderLocked() int {
	m.joinSeq++
	return m.joinSeq
}

// firstOrEmpty returns the first element of s, or "" if empty. It lets callers
// pass an optional userID variadically.
func firstOrEmpty(s []string) string {
	if len(s) > 0 {
		return s[0]
	}
	return ""
}

func (m *Manager) randHex(n int) string {
	b := make([]byte, n)
	for i := range b {
		v, err := rand.Int(rand.Reader, big.NewInt(256))
		if err != nil {
			b[i] = byte(m.rng.Intn(256))
			continue
		}
		b[i] = byte(v.Int64())
	}
	return hex.EncodeToString(b)
}

// armCreateTimerLocked schedules reclamation of a freshly-created player that
// never opens a WebSocket. The caller must hold m.mu.
func (m *Manager) armCreateTimerLocked(rm *room, p *player) {
	grace := m.opts.CreateGrace
	if grace <= 0 {
		return
	}
	code, pid := rm.code, p.id
	p.createTimer = time.AfterFunc(grace, func() { m.expireUnconnected(code, pid) })
}

// expireUnconnected reclaims a player who was created over REST but never
// connected a WebSocket. A real connection sets p.sock, which cancels this.
func (m *Manager) expireUnconnected(code, pid string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rm := m.rooms[code]
	if rm == nil {
		return
	}
	p := rm.playerByIDLocked(pid)
	if p == nil || p.sock != nil {
		return // already gone, or connected in the meantime
	}
	m.log.Info("ghost player reclaimed (no ws)", "code", code, "playerId", pid)
	rm.removePlayerLocked(pid)
}

// sanitizeNickname strips control characters, trims, and enforces 1-16 runes.
func sanitizeNickname(s string) (string, error) {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	t := strings.TrimSpace(b.String())
	if t == "" {
		return "", ErrInvalidNickname
	}
	r := []rune(t)
	if len(r) > 16 {
		r = r[:16]
	}
	return string(r), nil
}
