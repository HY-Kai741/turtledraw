// Package daily implements the pure-function daily-problem path judgment
// defined in docs/protocol.md §2 (每日一题).
package daily

import (
	"math"

	"turtledraw/internal/turtle"
)

const (
	// SampleStep is the polyline resampling stride in logical units.
	SampleStep = 6.0
	// Tau is the nearest-point tolerance in logical units.
	Tau = 22.0
	// CoverageThreshold / PrecisionThreshold gate a pass.
	CoverageThreshold  = 0.90
	PrecisionThreshold = 0.85
)

// Result is the outcome of judging a player's strokes against the target.
type Result struct {
	Pass       bool    `json:"pass"`
	Stars      int     `json:"stars"`
	Similarity float64 `json:"similarity"`
	Coverage   float64 `json:"coverage"`
	Precision  float64 `json:"precision"`
}

// Judge compares player strokes with the target strokes.
//
// coverage  = fraction of target sample points within Tau of any player point
// precision = fraction of player sample points within Tau of any target point
// similarity = round(100 * (0.6*coverage + 0.4*precision), 1)
//
// A pass requires coverage >= 0.90, precision >= 0.85 and commandCount <=
// maxCommands. Empty player strokes never pass.
func Judge(target, player []turtle.Stroke, commandCount, par, maxCommands int) Result {
	res := Result{}
	tp := turtle.SampleStrokes(target, SampleStep)
	pp := turtle.SampleStrokes(player, SampleStep)
	if len(tp) == 0 || len(pp) == 0 {
		return res
	}
	cov := coverage(tp, pp)
	prec := coverage(pp, tp)
	res.Coverage = round4(cov)
	res.Precision = round4(prec)
	res.Similarity = round1(100 * (0.6*cov + 0.4*prec))
	res.Pass = cov >= CoverageThreshold && prec >= PrecisionThreshold && commandCount <= maxCommands
	if res.Pass {
		switch {
		case commandCount <= par:
			res.Stars = 3
		case commandCount <= int(math.Ceil(float64(par)*1.5)):
			res.Stars = 2
		default:
			res.Stars = 1
		}
	}
	return res
}

// coverage returns the fraction of `from` points that have a point in `to`
// within Tau.
func coverage(from, to [][2]float64) float64 {
	tau2 := Tau * Tau
	hit := 0
	for _, p := range from {
		ok := false
		for _, q := range to {
			dx := p[0] - q[0]
			dy := p[1] - q[1]
			if dx*dx+dy*dy <= tau2 {
				ok = true
				break
			}
		}
		if ok {
			hit++
		}
	}
	return float64(hit) / float64(len(from))
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }
func round4(v float64) float64 { return math.Round(v*10000) / 10000 }
