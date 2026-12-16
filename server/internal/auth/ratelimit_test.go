package auth

import (
	"testing"
	"time"
)

type fakeClock struct {
	t time.Time
}

func (f *fakeClock) Now() time.Time          { return f.t }
func (f *fakeClock) Advance(d time.Duration) { f.t = f.t.Add(d) }

func TestLimiterFixedWindow(t *testing.T) {
	clk := &fakeClock{t: time.Unix(1_000_000, 0)}
	l := NewLimiter(clk.Now)
	// 3 allowed per minute.
	for i := 0; i < 3; i++ {
		ok, _ := l.Allow("k", 3, time.Minute)
		if !ok {
			t.Fatalf("request %d should be allowed", i)
		}
	}
	ok, retry := l.Allow("k", 3, time.Minute)
	if ok {
		t.Fatalf("4th request should be denied")
	}
	if retry <= 0 {
		t.Fatalf("retryAfter should be positive, got %v", retry)
	}
	// After the window resets, allowed again.
	clk.Advance(time.Minute + time.Second)
	if ok, _ := l.Allow("k", 3, time.Minute); !ok {
		t.Fatalf("request after window should be allowed")
	}
	// A different key is independent.
	if ok, _ := l.Allow("other", 3, time.Minute); !ok {
		t.Fatalf("different key should be allowed")
	}
}

func TestLockoutThresholdAndExpiry(t *testing.T) {
	clk := &fakeClock{t: time.Unix(2_000_000, 0)}
	l := NewLimiter(clk.Now)
	key := "login_id:alice"
	for i := 0; i < IdentifierThreshold-1; i++ {
		if locked := l.RecordFailure(key, IdentifierThreshold, IdentifierLockWindow); locked {
			t.Fatalf("locked prematurely at failure %d", i+1)
		}
	}
	// The threshold-th failure locks.
	if locked := l.RecordFailure(key, IdentifierThreshold, IdentifierLockWindow); !locked {
		t.Fatalf("expected lock at threshold")
	}
	if locked, retry := l.IsLocked(key); !locked || retry <= 0 {
		t.Fatalf("should be locked, retry=%v", retry)
	}
	// A success clears the lock.
	l.Clear(key)
	if locked, _ := l.IsLocked(key); locked {
		t.Fatalf("Clear should unlock")
	}
	// Re-lock and verify expiry after the window.
	for i := 0; i < IdentifierThreshold; i++ {
		l.RecordFailure(key, IdentifierThreshold, IdentifierLockWindow)
	}
	if locked, _ := l.IsLocked(key); !locked {
		t.Fatalf("should be locked again")
	}
	clk.Advance(IdentifierLockWindow + time.Second)
	if locked, _ := l.IsLocked(key); locked {
		t.Fatalf("lock should expire after the window")
	}
}

func TestLockoutSensitiveProfile(t *testing.T) {
	clk := &fakeClock{t: time.Unix(3_000_000, 0)}
	l := NewLimiter(clk.Now)
	key := "sensitive:u1"
	for i := 0; i < SensitiveThreshold-1; i++ {
		l.RecordFailure(key, SensitiveThreshold, SensitiveLockWindow)
	}
	if locked, _ := l.IsLocked(key); locked {
		t.Fatalf("should not be locked before threshold")
	}
	l.RecordFailure(key, SensitiveThreshold, SensitiveLockWindow)
	if locked, _ := l.IsLocked(key); !locked {
		t.Fatalf("should be locked at threshold")
	}
}
