package turtle

import (
	"math"
	"strings"
	"testing"
)

func mustEval(t *testing.T, src string, opt Options) *Result {
	t.Helper()
	res, err := Eval(src, opt)
	if err != nil {
		t.Fatalf("Eval(%q) unexpected error: %v", src, err)
	}
	return res
}

func mustErr(t *testing.T, src string, opt Options, code string) *Error {
	t.Helper()
	_, err := Eval(src, opt)
	if err == nil {
		t.Fatalf("Eval(%q) expected error %s, got nil", src, code)
	}
	if err.Code != code {
		t.Fatalf("Eval(%q) error code = %q, want %q (%s)", src, err.Code, code, err.Message)
	}
	if err.Message == "" || err.Line < 1 {
		t.Fatalf("error missing message/line: %+v", err)
	}
	return err
}

func approx(a, b float64) bool { return math.Abs(a-b) < 0.02 }

func TestBasicMovementAndOutput(t *testing.T) {
	res := mustEval(t, "落笔\n前进 100", Options{})
	if res.CommandCount != 2 || res.StepCount != 2 {
		t.Fatalf("counts = %d/%d, want 2/2", res.CommandCount, res.StepCount)
	}
	if len(res.Strokes) != 1 {
		t.Fatalf("want 1 stroke, got %d", len(res.Strokes))
	}
	st := res.Strokes[0]
	if st.Color != "#1a202c" || st.Width != 4 {
		t.Fatalf("default style wrong: %+v", st)
	}
	if len(st.Points) != 2 || !approx(st.Points[0][0], 500) || !approx(st.Points[0][1], 500) ||
		!approx(st.Points[1][0], 500) || !approx(st.Points[1][1], 400) {
		t.Fatalf("points = %v", st.Points)
	}
	if len(res.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", res.Warnings)
	}
}

func TestEnglishAliasesAndTurns(t *testing.T) {
	// fd then turn right 90 then fd: heading right (east).
	res := mustEval(t, "pendown\nfd 50\nrt 90\nfd 50", Options{})
	if res.CommandCount != 4 {
		t.Fatalf("commandCount = %d, want 4", res.CommandCount)
	}
	st := res.Strokes[0]
	last := st.Points[len(st.Points)-1]
	if !approx(last[0], 550) || !approx(last[1], 450) {
		t.Fatalf("last point = %v, want (550,450)", last)
	}
}

func TestCommentsAndSemicolonsAndHex(t *testing.T) {
	src := "颜色 #6366f1\n落笔\n前进 10 ; 右转 90\n# 这是注释\n前进 5"
	res := mustEval(t, src, Options{})
	if res.CommandCount != 5 {
		t.Fatalf("commandCount = %d, want 5", res.CommandCount)
	}
	if len(res.Strokes) != 1 {
		t.Fatalf("want 1 stroke got %d", len(res.Strokes))
	}
	if res.Strokes[0].Color != "#6366f1" {
		t.Fatalf("color = %q", res.Strokes[0].Color)
	}
	if len(res.Strokes[0].Points) != 3 {
		t.Fatalf("want 3 points got %d", len(res.Strokes[0].Points))
	}
}

func TestNamedColors(t *testing.T) {
	cases := map[string]string{
		"颜色 红\n落笔\n前进 5":             "#dc2626",
		"color green\npendown\nfd 5": "#10b981",
		"颜色 粉\n落笔\n前进 5":             "#ec4899",
	}
	for src, want := range cases {
		res := mustEval(t, src, Options{})
		if len(res.Strokes) != 1 || res.Strokes[0].Color != want {
			t.Fatalf("%q color = %v, want %s", src, res.Strokes, want)
		}
	}
}

func TestHexShortExpansion(t *testing.T) {
	res := mustEval(t, "颜色 #0f0\n落笔\n前进 5", Options{})
	if res.Strokes[0].Color != "#00ff00" {
		t.Fatalf("color = %q", res.Strokes[0].Color)
	}
}

func TestPenUpDoesNotDraw(t *testing.T) {
	res := mustEval(t, "前进 100\n落笔\n前进 20", Options{})
	if len(res.Strokes) != 1 {
		t.Fatalf("want 1 stroke got %d", len(res.Strokes))
	}
	st := res.Strokes[0]
	if !approx(st.Points[0][1], 400) { // first pen-down happens after moving up 100
		t.Fatalf("stroke should start at y=400, got %v", st.Points[0])
	}
}

func TestColorChangeSplitsStroke(t *testing.T) {
	res := mustEval(t, "落笔\n前进 10\n颜色 红\n前进 10", Options{})
	if len(res.Strokes) != 2 {
		t.Fatalf("want 2 strokes got %d", len(res.Strokes))
	}
	if res.Strokes[1].Color != "#dc2626" {
		t.Fatalf("second stroke color = %q", res.Strokes[1].Color)
	}
}

func TestCircleMacro(t *testing.T) {
	res := mustEval(t, "画圆 50", Options{})
	if res.CommandCount != 1 || res.StepCount != 1 {
		t.Fatalf("counts = %d/%d", res.CommandCount, res.StepCount)
	}
	if len(res.Strokes) != 1 {
		t.Fatalf("want 1 stroke got %d", len(res.Strokes))
	}
	pts := res.Strokes[0].Points
	if len(pts) != 49 {
		t.Fatalf("circle points = %d, want 49", len(pts))
	}
	for _, p := range pts {
		d := math.Hypot(p[0]-500, p[1]-500)
		if !approx(d, 50) {
			t.Fatalf("point %v radius %.3f != 50", p, d)
		}
	}
}

func TestRectMacro(t *testing.T) {
	res := mustEval(t, "画矩形 30 40", Options{})
	pts := res.Strokes[0].Points
	if len(pts) != 5 {
		t.Fatalf("rect points = %d, want 5", len(pts))
	}
	if !approx(pts[0][0], 500) || !approx(pts[0][1], 500) || !approx(pts[4][0], 500) || !approx(pts[4][1], 500) {
		t.Fatalf("rect not closed: %v", pts)
	}
	// Width 30 to the right, height 40 up.
	if !approx(pts[1][1], 460) || !approx(pts[2][0], 530) {
		t.Fatalf("rect corners wrong: %v", pts)
	}
}

func TestPolygonMacro(t *testing.T) {
	res := mustEval(t, "画多边形 3 100", Options{})
	pts := res.Strokes[0].Points
	if len(pts) != 4 {
		t.Fatalf("triangle points = %d, want 4", len(pts))
	}
	if !approx(pts[0][0], pts[3][0]) || !approx(pts[0][1], pts[3][1]) {
		t.Fatalf("polygon not closed: %v", pts)
	}
}

func TestStarMacro(t *testing.T) {
	res := mustEval(t, "画星形 100", Options{})
	pts := res.Strokes[0].Points
	if len(pts) != 11 {
		t.Fatalf("star points = %d, want 11", len(pts))
	}
	if !approx(pts[0][0], 500) || !approx(pts[0][1], 400) {
		t.Fatalf("star top point = %v, want (500,400)", pts[0])
	}
	if !approx(pts[0][0], pts[10][0]) || !approx(pts[0][1], pts[10][1]) {
		t.Fatalf("star not closed")
	}
}

func TestMacroIndependentOfPen(t *testing.T) {
	// Pen is up by default; macro still draws.
	res := mustEval(t, "画星形 50\n抬笔\n画矩形 10 10", Options{})
	if len(res.Strokes) != 2 {
		t.Fatalf("want 2 macro strokes got %d", len(res.Strokes))
	}
}

func TestNestedRepeatCounts(t *testing.T) {
	src := "重复 2 {\n  重复 3 {\n    前进 10\n    右转 90\n  }\n}"
	res := mustEval(t, src, Options{})
	if res.CommandCount != 4 {
		t.Fatalf("commandCount = %d, want 4", res.CommandCount)
	}
	if res.StepCount != 15 {
		t.Fatalf("stepCount = %d, want 15", res.StepCount)
	}
}

func TestStepLimit(t *testing.T) {
	src := "重复 30 {\n 重复 30 {\n 重复 30 {\n 前进 1\n }\n }\n}"
	mustErr(t, src, Options{}, CodeStepLimit)
}

func TestRepeatDepthLimit(t *testing.T) {
	src := "重复 2 {\n 重复 2 {\n 重复 2 {\n 重复 2 {\n 前进 1\n }\n }\n }\n}"
	mustErr(t, src, Options{}, CodeInvalidArgument)
}

func TestTooManyCommands(t *testing.T) {
	many := strings.Repeat("抬笔\n", 81)
	mustErr(t, many, Options{}, CodeTooManyCommands)
	// With a lower budget.
	eleven := strings.Repeat("抬笔\n", 11)
	mustErr(t, eleven, Options{MaxCommands: 10}, CodeTooManyCommands)
}

func TestEmptyProgram(t *testing.T) {
	mustErr(t, "", Options{}, CodeEmptyProgram)
	mustErr(t, "  \n # only a comment\n", Options{}, CodeEmptyProgram)
}

func TestUnknownCommand(t *testing.T) {
	mustErr(t, "起飞", Options{}, CodeUnknownCommand)
	mustErr(t, "fly 100", Options{}, CodeUnknownCommand)
}

func TestParseErrors(t *testing.T) {
	cases := []string{
		"前进",        // missing number
		"重复 2 前进 5", // missing brace
		"抬笔 }",      // stray brace
		"抬笔 & ",     // bad char
		"颜色",        // missing color
	}
	for _, src := range cases {
		mustErr(t, src, Options{}, CodeParseError)
	}
}

func TestInvalidArguments(t *testing.T) {
	cases := []string{
		"前进 6000",
		"左转 4000",
		"粗细 0",
		"粗细 25",
		"重复 0 {\n前进 1\n}",
		"重复 31 {\n前进 1\n}",
		"画多边形 2 10",
		"画多边形 13 10",
		"画矩形 0 10",
		"画圆 6000",
	}
	for _, src := range cases {
		mustErr(t, src, Options{}, CodeInvalidArgument)
	}
}

func TestNegativeNumbersAndBack(t *testing.T) {
	// back 50 == forward -50: ends below start.
	res := mustEval(t, "落笔\n后退 50", Options{})
	last := res.Strokes[0].Points[len(res.Strokes[0].Points)-1]
	if !approx(last[1], 550) {
		t.Fatalf("back moved to %v, want y=550", last)
	}
}

func TestUnsupportedCommand(t *testing.T) {
	mustErr(t, "抬笔", Options{Allowed: []string{"pendown", "forward"}}, CodeUnsupportedCommand)
	mustErr(t, "画圆 10", Options{AllowMacros: boolPtr(false)}, CodeUnsupportedCommand)
}

func TestOutOfBoundsWarning(t *testing.T) {
	res := mustEval(t, "落笔\n前进 5000", Options{})
	if len(res.Warnings) != 1 || res.Warnings[0] != "乌龟跑出了画布范围" {
		t.Fatalf("warnings = %v", res.Warnings)
	}
}

func TestWidthChange(t *testing.T) {
	res := mustEval(t, "落笔\n粗细 9\n前进 10", Options{})
	if res.Strokes[0].Width != 9 {
		t.Fatalf("width = %v, want 9", res.Strokes[0].Width)
	}
}

func TestLongSourceRejected(t *testing.T) {
	src := strings.Repeat("抬笔\n", 7000) // > 20000 runes
	mustErr(t, src, Options{}, CodeParseError)
}

func boolPtr(b bool) *bool { return &b }
