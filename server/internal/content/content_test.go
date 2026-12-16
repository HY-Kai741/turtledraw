package content

import (
	"testing"
	"time"

	"turtledraw/internal/daily"
	"turtledraw/internal/turtle"
)

func TestPacksMetadata(t *testing.T) {
	packs := Packs()
	if len(packs) != 3 {
		t.Fatalf("want 3 packs, got %d", len(packs))
	}
	min := map[string]int{"classic": 60, "easy": 30, "geek": 30}
	seen := map[string]bool{}
	for _, p := range packs {
		if seen[p.ID] {
			t.Fatalf("duplicate pack id %q", p.ID)
		}
		seen[p.ID] = true
		if p.Count < min[p.ID] {
			t.Errorf("pack %q count=%d, want >= %d", p.ID, p.Count, min[p.ID])
		}
		if p.Name == "" || p.Description == "" {
			t.Errorf("pack %q missing name/description", p.ID)
		}
	}
}

func TestWordsValid(t *testing.T) {
	for _, id := range []string{"classic", "easy", "geek"} {
		words := Words(id)
		if len(words) == 0 {
			t.Fatalf("pack %q empty", id)
		}
		seen := map[string]bool{}
		for _, w := range words {
			n := len([]rune(w.Text))
			if n < 1 || n > 12 {
				t.Errorf("pack %q word %q length %d out of range", id, w.Text, n)
			}
			if w.Difficulty < 1 || w.Difficulty > 3 {
				t.Errorf("pack %q word %q difficulty %d out of range", id, w.Text, w.Difficulty)
			}
			if w.Category == "" {
				t.Errorf("pack %q word %q missing category", id, w.Text)
			}
			if seen[w.Text] {
				t.Errorf("pack %q duplicate word %q", id, w.Text)
			}
			seen[w.Text] = true
		}
	}
}

func TestUnknownPack(t *testing.T) {
	if HasPack("nope") {
		t.Fatal("HasPack should be false for unknown pack")
	}
	if Words("nope") != nil {
		t.Fatal("Words should be nil for unknown pack")
	}
}

func TestDailyProblemsSelfCheck(t *testing.T) {
	if ProblemCount() < 12 {
		t.Fatalf("want >= 12 daily problems, got %d", ProblemCount())
	}
	for i := 0; i < ProblemCount(); i++ {
		p := ProblemAt(i)
		if p.Title == "" || p.Hint == "" {
			t.Errorf("problem %d missing title/hint", i)
		}
		if len(p.Allowed) == 0 {
			t.Errorf("problem %q missing allowed list", p.Title)
		}
		if p.Par <= 0 {
			t.Errorf("problem %q par=%d must be > 0", p.Title, p.Par)
		}
		if p.Par > p.MaxCommands {
			t.Errorf("problem %q par=%d > maxCommands=%d", p.Title, p.Par, p.MaxCommands)
		}
		// Re-run the reference and confirm it still parses/executes and
		// self-judges as a perfect pass.
		res, err := turtle.Eval(p.Commands, turtle.Options{MaxCommands: p.MaxCommands, Allowed: p.Allowed})
		if err != nil {
			t.Errorf("problem %q reference invalid: %v", p.Title, err)
			continue
		}
		if res.CommandCount != p.Par {
			t.Errorf("problem %q par mismatch: stored %d, recomputed %d", p.Title, p.Par, res.CommandCount)
		}
		if len(res.Strokes) == 0 {
			t.Errorf("problem %q reference produced no strokes", p.Title)
		}
		jr := daily.Judge(res.Strokes, res.Strokes, res.CommandCount, p.Par, p.MaxCommands)
		if !jr.Pass || jr.Coverage != 1 || jr.Precision != 1 {
			t.Errorf("problem %q self judge: pass=%v cov=%v prec=%v", p.Title, jr.Pass, jr.Coverage, jr.Precision)
		}
		// Sanity: every point inside the canvas.
		for _, s := range res.Strokes {
			for _, pt := range s.Points {
				if pt[0] < 0 || pt[0] > 1000 || pt[1] < 0 || pt[1] > 1000 {
					t.Errorf("problem %q point %v outside 1000x1000", p.Title, pt)
					break
				}
			}
		}
	}
}

func TestDayIndexMapping(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, loc)
	if got := DayIndex(start); got != 0 {
		t.Fatalf("2026-01-01 index = %d, want 0", got)
	}
	n := ProblemCount()
	for d := 0; d < 40; d++ {
		date := start.AddDate(0, 0, d)
		want := d % n
		if got := DayIndex(date); got != want {
			t.Fatalf("day %d index=%d want %d", d, got, want)
		}
	}
	// A date before the epoch must still be in range (modular).
	early := start.AddDate(0, 0, -5)
	if got := DayIndex(early); got < 0 || got >= n {
		t.Fatalf("pre-epoch index out of range: %d", got)
	}
}

func TestProblemForDate(t *testing.T) {
	p, idx, err := ProblemForDate("2026-01-01")
	if err != nil {
		t.Fatalf("ProblemForDate: %v", err)
	}
	if idx != 0 || p.Title == "" {
		t.Fatalf("unexpected problem/index: %q %d", p.Title, idx)
	}
	if _, _, err := ProblemForDate("nope"); err == nil {
		t.Fatal("expected error for invalid date")
	}
}
