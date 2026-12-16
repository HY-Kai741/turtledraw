package store

import (
	"fmt"
	"testing"

	"turtledraw/internal/turtle"
)

func TestGallerySaveListGet(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	for i := 1; i <= 3; i++ {
		item := GalleryItem{
			ID:           fmt.Sprintf("g%d", i),
			Word:         "猫",
			Category:     "动物",
			DrawerName:   "阿龟",
			Commands:     "落笔\n前进 10",
			Strokes:      []turtle.Stroke{{Color: "#1a202c", Width: 4, Points: [][2]float64{{0, 0}, {1, 1}}}},
			CommandCount: i,
			CreatedAt:    int64(i),
		}
		if err := st.SaveGallery(item); err != nil {
			t.Fatalf("SaveGallery: %v", err)
		}
	}
	items, total, err := st.ListGallery(2, 0)
	if err != nil {
		t.Fatalf("ListGallery: %v", err)
	}
	if total != 3 || len(items) != 2 {
		t.Fatalf("total=%d len=%d", total, len(items))
	}
	if items[0].ID != "g3" || items[1].ID != "g2" {
		t.Fatalf("order = %s,%s", items[0].ID, items[1].ID)
	}
	if len(items[0].Strokes) != 1 || items[0].Strokes[0].Points[1] != [2]float64{1, 1} {
		t.Fatalf("strokes not round-tripped: %+v", items[0].Strokes)
	}
	got, err := st.GetGallery("g2")
	if err != nil || got == nil || got.CommandCount != 2 {
		t.Fatalf("GetGallery = %+v err=%v", got, err)
	}
	missing, err := st.GetGallery("nope")
	if err != nil || missing != nil {
		t.Fatalf("missing item = %+v err=%v", missing, err)
	}
}

func TestGalleryPruneTo200(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	for i := 0; i < 205; i++ {
		if err := st.SaveGallery(GalleryItem{
			ID:        fmt.Sprintf("g%03d", i),
			Word:      "鱼",
			CreatedAt: int64(i),
		}); err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
	}
	_, total, err := st.ListGallery(1, 0)
	if err != nil {
		t.Fatalf("ListGallery: %v", err)
	}
	if total != 200 {
		t.Fatalf("total after prune = %d, want 200", total)
	}
	// Oldest items (0..4) should be gone; item 5 should still exist.
	if it, _ := st.GetGallery("g000"); it != nil {
		t.Fatalf("oldest item not pruned")
	}
	if it, _ := st.GetGallery("g004"); it != nil {
		t.Fatalf("item g004 should be pruned")
	}
	if it, _ := st.GetGallery("g005"); it == nil {
		t.Fatalf("item g005 should remain")
	}
}

func TestDailyStatsAndClient(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	day := "2026-01-02"
	attempts := []DailyAttempt{
		{Day: day, ClientID: "a", Passed: true, CommandCount: 20, CreatedAt: 1},
		{Day: day, ClientID: "a", Passed: true, CommandCount: 15, CreatedAt: 2},
		{Day: day, ClientID: "b", Passed: false, CommandCount: 99, CreatedAt: 3},
		{Day: day, ClientID: "c", Passed: true, CommandCount: 30, CreatedAt: 4},
		{Day: "2026-01-03", ClientID: "a", Passed: true, CommandCount: 5, CreatedAt: 5},
	}
	for _, a := range attempts {
		if err := st.AddDailyAttempt(a); err != nil {
			t.Fatalf("AddDailyAttempt: %v", err)
		}
	}
	stats, err := st.DailyStats(day)
	if err != nil {
		t.Fatalf("DailyStats: %v", err)
	}
	if stats.Attempts != 4 || stats.Passes != 2 {
		t.Fatalf("stats attempts=%d passes=%d", stats.Attempts, stats.Passes)
	}
	if stats.BestCommands == nil || *stats.BestCommands != 15 {
		t.Fatalf("bestCommands = %v, want 15", stats.BestCommands)
	}
	passed, best, err := st.ClientDaily(day, "a", "")
	if err != nil || !passed || best == nil || *best != 15 {
		t.Fatalf("ClientDaily a = %v %v err=%v", passed, best, err)
	}
	passed, best, _ = st.ClientDaily(day, "b", "")
	if passed || best != nil {
		t.Fatalf("client b should have no pass: %v %v", passed, best)
	}
	if ok, _ := st.HasPassed(day, "b", ""); ok {
		t.Fatalf("b should not have passed")
	}
	if ok, _ := st.HasPassed(day, "c", ""); !ok {
		t.Fatalf("c should have passed")
	}
	// Empty day has zero stats and nil best.
	empty, _ := st.DailyStats("2099-01-01")
	if empty.Attempts != 0 || empty.BestCommands != nil {
		t.Fatalf("empty stats = %+v", empty)
	}
}

// TestMarkRecoveryCodeUsedSingleUse ensures a recovery code can be consumed
// only once; the second conditional update affects 0 rows (review S1).
func TestMarkRecoveryCodeUsedSingleUse(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	if err := st.ReplaceRecoveryCodes("u1", []string{"hash-a"}); err != nil {
		t.Fatalf("ReplaceRecoveryCodes: %v", err)
	}
	rc, err := st.FindUnusedRecoveryCode("u1", "hash-a")
	if err != nil || rc == nil {
		t.Fatalf("FindUnusedRecoveryCode = %+v err=%v", rc, err)
	}
	n1, err := st.MarkRecoveryCodeUsed(rc.ID, 100)
	if err != nil || n1 != 1 {
		t.Fatalf("first Mark = %d err=%v, want 1", n1, err)
	}
	n2, err := st.MarkRecoveryCodeUsed(rc.ID, 200)
	if err != nil || n2 != 0 {
		t.Fatalf("second Mark = %d err=%v, want 0", n2, err)
	}
	if again, _ := st.FindUnusedRecoveryCode("u1", "hash-a"); again != nil {
		t.Fatalf("used code should no longer be returned")
	}
}

// TestMarkPasswordResetUsedSingleUse mirrors S2 for reset tokens.
func TestMarkPasswordResetUsedSingleUse(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	if err := st.CreatePasswordReset(PasswordReset{
		UserID: "u1", TokenHash: "th", CreatedAt: 1, ExpiresAt: 1 << 62,
	}); err != nil {
		t.Fatalf("CreatePasswordReset: %v", err)
	}
	r, err := st.GetPasswordResetByTokenHash("th")
	if err != nil || r == nil {
		t.Fatalf("GetPasswordResetByTokenHash = %+v err=%v", r, err)
	}
	n1, err := st.MarkPasswordResetUsed(r.ID, 100)
	if err != nil || n1 != 1 {
		t.Fatalf("first Mark = %d err=%v, want 1", n1, err)
	}
	n2, err := st.MarkPasswordResetUsed(r.ID, 200)
	if err != nil || n2 != 0 {
		t.Fatalf("second Mark = %d err=%v, want 0", n2, err)
	}
}

// TestDailyAttemptPruneFailed verifies failed attempts are bounded while
// passing attempts are retained (review S4).
func TestDailyAttemptPruneFailed(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()
	for i := 0; i < 5; i++ {
		if err := st.AddDailyAttempt(DailyAttempt{Day: "d", ClientID: "c", Passed: false, CreatedAt: int64(i)}); err != nil {
			t.Fatalf("add failed: %v", err)
		}
	}
	if err := st.AddDailyAttempt(DailyAttempt{Day: "d", ClientID: "c", Passed: true, CommandCount: 1, CreatedAt: 99}); err != nil {
		t.Fatalf("add passed: %v", err)
	}
	if err := st.pruneDailyAttempts(3); err != nil {
		t.Fatalf("prune: %v", err)
	}
	var failed, passed int
	if err := st.db.QueryRow(`SELECT COUNT(*) FROM daily_attempts WHERE passed=0`).Scan(&failed); err != nil {
		t.Fatalf("count failed: %v", err)
	}
	if err := st.db.QueryRow(`SELECT COUNT(*) FROM daily_attempts WHERE passed=1`).Scan(&passed); err != nil {
		t.Fatalf("count passed: %v", err)
	}
	if failed != 3 {
		t.Fatalf("failed attempts after prune = %d, want 3", failed)
	}
	if passed != 1 {
		t.Fatalf("passed attempts must be preserved, got %d", passed)
	}
}
