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
