package turtle

import "math"

// Stroke is a single polyline pen trail. Coordinates are logical pixels on a
// 1000x1000 canvas with the origin at the top-left and the y-axis pointing down.
type Stroke struct {
	Color  string       `json:"color"`
	Width  float64      `json:"width"`
	Points [][2]float64 `json:"points"`
}

const (
	defaultColor = "#1a202c"
	defaultWidth = 4.0
	startX       = 500.0
	startY       = 500.0
	maxSteps     = 4000
)

type evaluator struct {
	x, y    float64
	heading float64 // degrees; 0 = up, clockwise positive
	penDown bool
	color   string
	width   float64

	cur         [][2]float64
	strokes     []Stroke
	steps       int
	outOfBounds bool
}

func round2(v float64) float64 {
	r := math.Round(v*100) / 100
	if r == 0 {
		return 0 // normalise -0
	}
	return r
}

func roundPoints(pts [][2]float64) [][2]float64 {
	out := make([][2]float64, len(pts))
	for i, p := range pts {
		out[i] = [2]float64{round2(p[0]), round2(p[1])}
	}
	return out
}

// Eval parses and executes src in one call.
func Eval(src string, opt Options) (*Result, *Error) {
	p, e := Parse(src, opt)
	if e != nil {
		return nil, e
	}
	return p.Run()
}

// Run executes an already-parsed program.
func (p *Program) Run() (*Result, *Error) {
	ev := &evaluator{x: startX, y: startY, color: defaultColor, width: defaultWidth}
	if e := ev.execList(p.stmts); e != nil {
		return nil, e
	}
	ev.flush()

	strokes := ev.strokes
	if strokes == nil {
		strokes = []Stroke{}
	}
	warnings := []string{}
	if ev.outOfBounds {
		warnings = append(warnings, "乌龟跑出了画布范围")
	}
	return &Result{
		Strokes:      strokes,
		CommandCount: p.commandCount,
		StepCount:    ev.steps,
		Warnings:     warnings,
	}, nil
}

func (ev *evaluator) execList(list []stmt) *Error {
	for _, s := range list {
		ev.steps++
		if ev.steps > maxSteps {
			return errf(CodeStepLimit, s.pos.line, s.pos.col, "执行步数超过上限（%d）", maxSteps)
		}
		if e := ev.execStmt(s); e != nil {
			return e
		}
	}
	return nil
}

func (ev *evaluator) execStmt(s stmt) *Error {
	switch s.name {
	case cmdPenDown:
		ev.penDown = true
	case cmdPenUp:
		ev.flush()
		ev.penDown = false
	case cmdForward:
		ev.move(s.nums[0])
	case cmdBack:
		ev.move(-s.nums[0])
	case cmdLeft:
		ev.heading -= s.nums[0]
	case cmdRight:
		ev.heading += s.nums[0]
	case cmdWidth:
		ev.flush()
		ev.width = s.nums[0]
	case cmdColor:
		ev.flush()
		ev.color = s.color
	case cmdCircle:
		ev.macroCircle(s.nums[0])
	case cmdRect:
		ev.macroRect(s.nums[0], s.nums[1])
	case cmdPolygon:
		ev.macroPolygon(int(math.Round(s.nums[0])), s.nums[1])
	case cmdStar:
		ev.macroStar(s.nums[0])
	case cmdRepeat:
		for k := 0; k < s.count; k++ {
			if e := ev.execList(s.body); e != nil {
				return e
			}
		}
	}
	return nil
}

func (ev *evaluator) bounds(x, y float64) {
	if x < -200 || x > 1200 || y < -200 || y > 1200 {
		ev.outOfBounds = true
	}
}

func (ev *evaluator) move(dist float64) {
	rad := ev.heading * math.Pi / 180
	nx := ev.x + math.Sin(rad)*dist
	ny := ev.y - math.Cos(rad)*dist
	if ev.penDown {
		if len(ev.cur) == 0 {
			ev.cur = append(ev.cur, [2]float64{ev.x, ev.y})
		}
		ev.cur = append(ev.cur, [2]float64{nx, ny})
	}
	ev.x, ev.y = nx, ny
	ev.bounds(nx, ny)
}

// flush finalises the current pen trail (dropping single-point trails) and
// empties the buffer. Called on pen-up, colour/width changes and before macros.
func (ev *evaluator) flush() {
	if len(ev.cur) >= 2 {
		ev.strokes = append(ev.strokes, Stroke{
			Color:  ev.color,
			Width:  round2(ev.width),
			Points: roundPoints(ev.cur),
		})
	}
	ev.cur = nil
}

// addMacro ends the current pen trail and appends a macro stroke, regardless of
// pen state. Colour and width come from the current settings.
func (ev *evaluator) addMacro(points [][2]float64) {
	ev.flush()
	for _, p := range points {
		ev.bounds(p[0], p[1])
	}
	ev.strokes = append(ev.strokes, Stroke{
		Color:  ev.color,
		Width:  round2(ev.width),
		Points: roundPoints(points),
	})
}

func (ev *evaluator) macroCircle(r float64) {
	cx, cy := ev.x, ev.y
	pts := make([][2]float64, 0, 49)
	for i := 0; i <= 48; i++ {
		a := 2 * math.Pi * float64(i) / 48
		pts = append(pts, [2]float64{cx + r*math.Cos(a), cy + r*math.Sin(a)})
	}
	ev.addMacro(pts)
}

func (ev *evaluator) macroRect(w, h float64) {
	rad := ev.heading * math.Pi / 180
	fx, fy := math.Sin(rad), -math.Cos(rad)
	rx, ry := math.Cos(rad), math.Sin(rad)
	p0 := [2]float64{ev.x, ev.y}
	p1 := [2]float64{p0[0] + h*fx, p0[1] + h*fy}
	p2 := [2]float64{p1[0] + w*rx, p1[1] + w*ry}
	p3 := [2]float64{p0[0] + w*rx, p0[1] + w*ry}
	ev.addMacro([][2]float64{p0, p1, p2, p3, p0})
}

func (ev *evaluator) macroPolygon(n int, side float64) {
	rad := ev.heading * math.Pi / 180
	x, y := ev.x, ev.y
	heading := rad
	pts := make([][2]float64, 0, n+1)
	pts = append(pts, [2]float64{x, y})
	for i := 0; i < n; i++ {
		x += math.Sin(heading) * side
		y += -math.Cos(heading) * side
		pts = append(pts, [2]float64{x, y})
		heading += 2 * math.Pi / float64(n)
	}
	pts[n] = pts[0] // close exactly to avoid float drift
	ev.addMacro(pts)
}

func (ev *evaluator) macroStar(r float64) {
	cx, cy := ev.x, ev.y
	inner := r * 0.381966
	pts := make([][2]float64, 0, 11)
	for k := 0; k < 10; k++ {
		rad := r
		if k%2 == 1 {
			rad = inner
		}
		ang := -math.Pi/2 + float64(k)*math.Pi/5
		pts = append(pts, [2]float64{cx + rad*math.Cos(ang), cy + rad*math.Sin(ang)})
	}
	pts = append(pts, pts[0])
	ev.addMacro(pts)
}
