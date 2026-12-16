package turtle

import "math"

// SampleStrokes flattens strokes into an ordered list of sample points. Each
// segment is subdivided into steps of roughly `step` logical units and the
// segment endpoints are always included. Consecutive duplicate points are
// removed. This is the sampling used by daily-problem judging.
func SampleStrokes(strokes []Stroke, step float64) [][2]float64 {
	if step <= 0 {
		step = 6
	}
	var pts [][2]float64
	add := func(p [2]float64) {
		if len(pts) == 0 || pts[len(pts)-1] != p {
			pts = append(pts, p)
		}
	}
	for _, s := range strokes {
		if len(s.Points) == 0 {
			continue
		}
		if len(s.Points) == 1 {
			add(s.Points[0])
			continue
		}
		add(s.Points[0])
		for i := 1; i < len(s.Points); i++ {
			a := s.Points[i-1]
			b := s.Points[i]
			dx := b[0] - a[0]
			dy := b[1] - a[1]
			d := math.Hypot(dx, dy)
			if d == 0 {
				continue
			}
			n := int(math.Ceil(d / step))
			if n < 1 {
				n = 1
			}
			for k := 1; k <= n; k++ {
				t := float64(k) / float64(n)
				add([2]float64{a[0] + dx*t, a[1] + dy*t})
			}
		}
	}
	return pts
}
