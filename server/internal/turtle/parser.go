package turtle

import (
	"math"
	"strings"
)

// Options controls parsing/evaluation limits. The zero value means "no
// restriction beyond the language hard limits" (maxCommands=80, all macros
// allowed, every command permitted).
type Options struct {
	// MaxCommands is the per-call command budget (e.g. room setting or daily
	// problem limit). Zero means only the hard language ceiling of 80 applies.
	MaxCommands int
	// Allowed is the set of canonical command names permitted (daily problems).
	// nil means unrestricted. An empty non-nil slice forbids every command.
	Allowed []string
	// AllowMacros toggles the circle/rect/polygon/star macros. nil means true.
	AllowMacros *bool
}

// Canonical command names (English normal form, per turtle-language.md §6).
const (
	cmdPenDown = "pendown"
	cmdPenUp   = "penup"
	cmdForward = "forward"
	cmdBack    = "back"
	cmdLeft    = "left"
	cmdRight   = "right"
	cmdColor   = "color"
	cmdWidth   = "width"
	cmdRepeat  = "repeat"
	cmdCircle  = "circle"
	cmdRect    = "rect"
	cmdPolygon = "polygon"
	cmdStar    = "star"
)

var aliasToCanon = map[string]string{
	"落笔": cmdPenDown, "pendown": cmdPenDown, "down": cmdPenDown,
	"抬笔": cmdPenUp, "penup": cmdPenUp, "up": cmdPenUp,
	"前进": cmdForward, "forward": cmdForward, "fd": cmdForward,
	"后退": cmdBack, "back": cmdBack, "backward": cmdBack, "bk": cmdBack,
	"左转": cmdLeft, "left": cmdLeft, "lt": cmdLeft,
	"右转": cmdRight, "right": cmdRight, "rt": cmdRight,
	"颜色": cmdColor, "color": cmdColor, "colour": cmdColor,
	"粗细": cmdWidth, "width": cmdWidth, "penwidth": cmdWidth,
	"重复": cmdRepeat, "repeat": cmdRepeat,
	"画圆": cmdCircle, "circle": cmdCircle,
	"画矩形": cmdRect, "rect": cmdRect,
	"画多边形": cmdPolygon, "polygon": cmdPolygon,
	"画星形": cmdStar, "star": cmdStar,
}

var namedColors = map[string]string{
	"ink": "#1a202c", "墨": "#1a202c",
	"indigo": "#6366f1", "靛": "#6366f1",
	"pink": "#ec4899", "粉": "#ec4899",
	"green": "#10b981", "绿": "#10b981",
	"amber": "#d97706", "黄": "#d97706",
	"violet": "#8b5cf6", "紫": "#8b5cf6",
	"red": "#dc2626", "红": "#dc2626",
	"gray": "#64748b", "grey": "#64748b", "灰": "#64748b",
	"white": "#ffffff", "白": "#ffffff",
}

func isMacro(name string) bool {
	switch name {
	case cmdCircle, cmdRect, cmdPolygon, cmdStar:
		return true
	}
	return false
}

type pos struct{ line, col int }

type stmt struct {
	name  string
	nums  []float64
	color string // resolved hex (color command)
	body  []stmt
	count int // repeat count
	pos   pos
}

// Program is a parsed, validated turtle program.
type Program struct {
	stmts        []stmt
	commandCount int
}

// Result is the interpreter output (§4).
type Result struct {
	Strokes      []Stroke `json:"strokes"`
	CommandCount int      `json:"commandCount"`
	StepCount    int      `json:"stepCount"`
	Warnings     []string `json:"warnings"`
}

type parser struct {
	toks         []token
	i            int
	commandCount int
	depth        int
	allowed      map[string]bool
	macros       bool
}

func (p *parser) cur() token {
	if p.i >= len(p.toks) {
		return p.toks[len(p.toks)-1]
	}
	return p.toks[p.i]
}

// skipSeparators skips newline/semicolon tokens but never skips past EOF.
func (p *parser) skipSeparators() {
	for {
		t := p.cur()
		if t.kind == tkNewline || t.kind == tkSep {
			if p.i < len(p.toks)-1 {
				p.i++
			}
			continue
		}
		return
	}
}

func (p *parser) parseList(stopAtBrace bool) ([]stmt, *Error) {
	var list []stmt
	for {
		p.skipSeparators()
		t := p.cur()
		if t.kind == tkEOF {
			if stopAtBrace {
				return nil, errf(CodeParseError, t.line, t.col, "重复块缺少「}」")
			}
			return list, nil
		}
		if t.kind == tkRBrace {
			if stopAtBrace {
				return list, nil
			}
			return nil, errf(CodeParseError, t.line, t.col, "多余的「}」")
		}
		s, e := p.parseStmt()
		if e != nil {
			return nil, e
		}
		list = append(list, s)
		// A statement must be followed by a separator, '}' or EOF.
		switch p.cur().kind {
		case tkNewline, tkSep:
			// consumed at top of loop
		case tkRBrace, tkEOF:
			// handled at top of loop
		default:
			t := p.cur()
			return nil, errf(CodeParseError, t.line, t.col, "这里需要换行或分号")
		}
	}
}

func (p *parser) parseStmt() (stmt, *Error) {
	t := p.cur()
	if t.kind != tkWord {
		return stmt{}, errf(CodeParseError, t.line, t.col, "这里需要一个指令")
	}
	canon, ok := aliasToCanon[strings.ToLower(t.text)]
	if !ok {
		return stmt{}, errf(CodeUnknownCommand, t.line, t.col, "未知指令「%s」", t.text)
	}
	if p.allowed != nil && !p.allowed[canon] {
		return stmt{}, errf(CodeUnsupportedCommand, t.line, t.col, "这一题不允许使用「%s」", t.text)
	}
	if isMacro(canon) && !p.macros {
		return stmt{}, errf(CodeUnsupportedCommand, t.line, t.col, "当前不允许使用宏指令「%s」", t.text)
	}
	p.i++

	s := stmt{name: canon, pos: pos{t.line, t.col}}
	switch canon {
	case cmdPenDown, cmdPenUp:
		// no arguments
	case cmdForward, cmdBack:
		v, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if math.Abs(v) > 5000 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "距离的绝对值不能超过 5000")
		}
		s.nums = []float64{v}
	case cmdLeft, cmdRight:
		v, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if v < -3600 || v > 3600 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "角度必须在 -3600 到 3600 之间")
		}
		s.nums = []float64{v}
	case cmdWidth:
		v, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if v < 1 || v > 24 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "线宽必须在 1 到 24 之间")
		}
		s.nums = []float64{v}
	case cmdCircle, cmdStar:
		v, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if math.Abs(v) > 5000 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "半径的绝对值不能超过 5000")
		}
		s.nums = []float64{v}
	case cmdColor:
		c, e := p.expectColor()
		if e != nil {
			return s, e
		}
		s.color = c
	case cmdRect:
		w, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		h, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if w < 1 || w > 5000 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "矩形的宽必须在 1 到 5000 之间")
		}
		if h < 1 || h > 5000 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "矩形的高必须在 1 到 5000 之间")
		}
		s.nums = []float64{w, h}
	case cmdPolygon:
		n, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if !isInteger(n) || n < 3 || n > 12 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "多边形的边数必须是 3 到 12 之间的整数")
		}
		l, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if math.Abs(l) > 5000 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "边长不能超过 5000")
		}
		s.nums = []float64{n, l}
	case cmdRepeat:
		n, e := p.expectNumber()
		if e != nil {
			return s, e
		}
		if !isInteger(n) || n < 1 || n > 30 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "重复次数必须是 1 到 30 之间的整数")
		}
		s.count = int(n)
		for p.cur().kind == tkNewline {
			p.i++
		}
		if p.cur().kind != tkLBrace {
			t := p.cur()
			return s, errf(CodeParseError, t.line, t.col, "重复 后面需要「{」")
		}
		p.i++
		p.depth++
		if p.depth > 3 {
			return s, errf(CodeInvalidArgument, t.line, t.col, "重复嵌套层级不能超过 3 层")
		}
		body, e := p.parseList(true)
		if e != nil {
			return s, e
		}
		if p.cur().kind != tkRBrace {
			t := p.cur()
			return s, errf(CodeParseError, t.line, t.col, "重复块缺少「}」")
		}
		p.i++
		p.depth--
		s.body = body
	default:
		return s, errf(CodeUnknownCommand, t.line, t.col, "未知指令「%s」", t.text)
	}
	p.commandCount++
	return s, nil
}

func (p *parser) expectNumber() (float64, *Error) {
	t := p.cur()
	if t.kind != tkNumber {
		return 0, errf(CodeParseError, t.line, t.col, "这里需要一个数字")
	}
	p.i++
	return t.num, nil
}

func (p *parser) expectColor() (string, *Error) {
	t := p.cur()
	switch t.kind {
	case tkColor:
		p.i++
		return normalizeHex(t.text), nil
	case tkWord:
		if c, ok := namedColors[strings.ToLower(t.text)]; ok {
			p.i++
			return c, nil
		}
		return "", errf(CodeInvalidArgument, t.line, t.col, "未知的颜色「%s」", t.text)
	default:
		return "", errf(CodeParseError, t.line, t.col, "颜色 后面需要颜色值")
	}
}

func normalizeHex(h string) string {
	if len(h) == 3 {
		return "#" + string(h[0]) + string(h[0]) + string(h[1]) + string(h[1]) + string(h[2]) + string(h[2])
	}
	return "#" + h
}

func isInteger(v float64) bool { return math.Abs(v-math.Round(v)) < 1e-9 }

// Parse lexes and parses src, enforcing the language hard limits plus the
// caller-provided Options (command budget, allowed list, macro toggle).
func Parse(src string, opt Options) (*Program, *Error) {
	if len([]rune(src)) > 20000 {
		return nil, errf(CodeParseError, 1, 1, "源码长度超过 20000 字符")
	}
	lx := newLexer(src)
	toks, e := lx.tokens()
	if e != nil {
		return nil, e
	}
	p := &parser{toks: toks, macros: true}
	if opt.AllowMacros != nil {
		p.macros = *opt.AllowMacros
	}
	if opt.Allowed != nil {
		p.allowed = make(map[string]bool, len(opt.Allowed))
		for _, a := range opt.Allowed {
			p.allowed[a] = true
		}
	}
	list, e := p.parseList(false)
	if e != nil {
		return nil, e
	}
	if len(list) == 0 {
		return nil, errf(CodeEmptyProgram, 1, 1, "程序是空的，先写点什么吧")
	}
	limit := 80
	if opt.MaxCommands > 0 && opt.MaxCommands < limit {
		limit = opt.MaxCommands
	}
	if p.commandCount > limit {
		return nil, errf(CodeTooManyCommands, 1, 1, "指令数量超过上限（%d 条）", limit)
	}
	return &Program{stmts: list, commandCount: p.commandCount}, nil
}
