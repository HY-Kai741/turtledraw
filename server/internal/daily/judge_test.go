package daily

import (
	"math"
	"testing"

	"turtledraw/internal/turtle"
)

func line(x1, y1, x2, y2 float64) []turtle.Stroke {
	return []turtle.Stroke{{
		Color:  "#1a202c",
		Width:  4,
		Points: [][2]float64{{x1, y1}, {x2, y2}},
	}}
}

func TestJudgeIdentityPasses(t *testing.T) {
	target := line(0, 0, 100, 0)
	res := Judge(target, target, 5, 10, 100)
	if !res.Pass {
		t.Fatalf("identity should pass: %+v", res)
	}
	if res.Stars != 3 {
		t.Fatalf("stars = %d, want 3", res.Stars)
	}
	if res.Coverage != 1 || res.Precision != 1 || res.Similarity != 100 {
		t.Fatalf("identity metrics = %+v", res)
	}
}

func TestJudgeOffsetWithinTolerance(t *testing.T) {
	target := line(0, 0, 100, 0)
	player := line(0, 20, 100, 20) // 20 < tau=22
	res := Judge(target, player, 5, 10, 100)
	if !res.Pass {
		t.Fatalf("offset 20 should pass: %+v", res)
	}
}

func TestJudgeOffsetBeyondTolerance(t *testing.T) {
	target := line(0, 0, 100, 0)
	player := line(0, 30, 100, 30) // 30 > tau
	res := Judge(target, player, 5, 10, 100)
	if res.Pass {
		t.Fatalf("offset 30 should fail: %+v", res)
	}
	if res.Coverage != 0 || res.Precision != 0 || res.Similarity != 0 || res.Stars != 0 {
		t.Fatalf("metrics should be zero: %+v", res)
	}
}

func TestJudgeEmptyPlayerFails(t *testing.T) {
	target := line(0, 0, 100, 0)
	res := Judge(target, nil, 0, 10, 100)
	if res.Pass || res.Similarity != 0 || res.Stars != 0 {
		t.Fatalf("empty player must fail: %+v", res)
	}
}

func TestJudgeStars(t *testing.T) {
	target := line(0, 0, 100, 0)
	cases := []struct {
		cc   int
		want int
	}{
		{10, 3},
		{15, 3}, // == par
		{16, 2}, // <= ceil(22.5)=23
		{22, 2},
		{24, 1},
	}
	for _, c := range cases {
		res := Judge(target, target, c.cc, 15, 100)
		if !res.Pass {
			t.Fatalf("cc=%d should pass", c.cc)
		}
		if res.Stars != c.want {
			t.Fatalf("cc=%d stars=%d want %d", c.cc, res.Stars, c.want)
		}
	}
}

func TestJudgePartialCoverageFails(t *testing.T) {
	target := line(0, 0, 100, 0)
	player := line(0, 0, 50, 0)
	res := Judge(target, player, 5, 10, 100)
	if res.Pass {
		t.Fatalf("half line should fail: %+v", res)
	}
	if res.Coverage >= CoverageThreshold {
		t.Fatalf("coverage = %.3f, expected < %.2f", res.Coverage, CoverageThreshold)
	}
	if math.Abs(res.Precision-1) > 1e-9 {
		t.Fatalf("precision = %.3f, expected 1", res.Precision)
	}
}

func TestSampleIncludesEndpointsAndStride(t *testing.T) {
	pts := turtle.SampleStrokes(line(0, 0, 18, 0), 6)
	// 18 units at stride 6 -> 4 points (0,6,12,18).
	if len(pts) != 4 {
		t.Fatalf("sample count = %d, want 4: %v", len(pts), pts)
	}
	if pts[0] != [2]float64{0, 0} || pts[3] != [2]float64{18, 0} {
		t.Fatalf("endpoints missing: %v", pts)
	}
}
