package auth

import (
	"sync"
	"time"
)

// Limiter is an in-memory, single-instance rate limiter and failure-count
// lockout store with an injectable clock. It supports both fixed-window action
// rate limits (per IP) and consecutive-failure lockouts (per identifier/user).
//
// All operations take the same mutex; contention is negligible for this app.
type Limiter struct {
	mu       sync.Mutex
	now      func() time.Time
	windows  map[string]*windowEntry
	failures map[string]*failureEntry
	lastGC   time.Time
}

type windowEntry struct {
	count int
	start time.Time
}

type failureEntry struct {
	fails       int
	lockedUntil time.Time
	lastUpdate  time.Time
}

// NewLimiter constructs a Limiter. now defaults to time.Now.
func NewLimiter(now func() time.Time) *Limiter {
	if now == nil {
		now = time.Now
	}
	return &Limiter{
		now:      now,
		windows:  map[string]*windowEntry{},
		failures: map[string]*failureEntry{},
		lastGC:   now(),
	}
}

// Allow applies a fixed-window rate limit of limit actions per period for key.
// It returns (allowed, retryAfter). On denial retryAfter is the remaining time
// in the current window.
func (l *Limiter) Allow(key string, limit int, period time.Duration) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.gcLocked(now)

	w := l.windows[key]
	if w == nil || now.Sub(w.start) >= period || now.Before(w.start) {
		l.windows[key] = &windowEntry{count: 1, start: now}
		return true, 0
	}
	if w.count >= limit {
		return false, w.start.Add(period).Sub(now)
	}
	w.count++
	return true, 0
}

// RecordFailure registers one consecutive failure for key. When the running
// count reaches threshold the key becomes locked for lockDur and the counter is
// reset. Returns true if the key is now locked.
func (l *Limiter) RecordFailure(key string, threshold int, lockDur time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.gcLocked(now)

	e := l.failures[key]
	if e == nil {
		e = &failureEntry{}
		l.failures[key] = e
	}
	if now.Before(e.lockedUntil) {
		e.lastUpdate = now
		return true
	}
	e.fails++
	e.lastUpdate = now
	if e.fails >= threshold {
		e.lockedUntil = now.Add(lockDur)
		e.fails = 0
		return true
	}
	return false
}

// IsLocked reports whether key is currently locked and, if so, the remaining
// lock duration.
func (l *Limiter) IsLocked(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	e := l.failures[key]
	if e == nil {
		return false, 0
	}
	if now.Before(e.lockedUntil) {
		return true, e.lockedUntil.Sub(now)
	}
	return false, 0
}

// Clear resets the failure counter and any lock for key (call on success).
func (l *Limiter) Clear(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.failures, key)
}

// gcLocked lazily drops expired windows and stale failure entries. It runs at
// most once per minute to keep the hot path cheap. The caller holds l.mu.
func (l *Limiter) gcLocked(now time.Time) {
	if now.Sub(l.lastGC) < time.Minute && now.After(l.lastGC) {
		return
	}
	l.lastGC = now
	for k, w := range l.windows {
		// Keep it simple: evict windows idle for over an hour. They are
		// harmless to recreate on demand.
		if now.Sub(w.start) > time.Hour {
			delete(l.windows, k)
		}
	}
	for k, e := range l.failures {
		if now.Sub(e.lastUpdate) > time.Hour && now.After(e.lockedUntil) {
			delete(l.failures, k)
		}
	}
}

// Spec rate-limit profiles (docs/auth-design.md §4).
const (
	RegisterPerIPLimit   = 5
	RegisterPerIPWindow  = time.Hour
	LoginPerIPLimit      = 20
	LoginPerIPWindow     = 5 * time.Minute
	IdentifierThreshold  = 8
	IdentifierLockWindow = 15 * time.Minute
	ForgotPerIPLimit     = 5
	ForgotPerIPWindow    = 15 * time.Minute
	ResetPerIPLimit      = 10
	ResetPerIPWindow     = 15 * time.Minute
	SensitiveThreshold   = 5
	SensitiveLockWindow  = 15 * time.Minute

	// Unauthenticated but resource-creating endpoints (S4). Room create/join is
	// 60/min per IP: generous enough for a single-IP self-host / CI burst that
	// legitimately opens several rooms, while still bounding sustained abuse to
	// about one operation per second.
	DailySubmitPerIPLimit  = 30
	DailySubmitPerIPWindow = time.Minute
	RoomPerIPLimit         = 60
	RoomPerIPWindow        = time.Minute
)
