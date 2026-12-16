package turtle

import (
	"strconv"
	"strings"
	"unicode"
)

type tokKind int

const (
	tkWord tokKind = iota
	tkNumber
	tkColor
	tkLBrace
	tkRBrace
	tkSep // ';' statement separator
	tkNewline
	tkEOF
)

type token struct {
	kind tokKind
	text string
	num  float64
	line int
	col  int
}

type lexer struct {
	src  []rune
	pos  int
	line int
	col  int
}

func newLexer(s string) *lexer {
	return &lexer{src: []rune(s), line: 1, col: 1}
}

func (l *lexer) advance() rune {
	r := l.src[l.pos]
	l.pos++
	if r == '\n' {
		l.line++
		l.col = 1
	} else {
		l.col++
	}
	return r
}

func isDigit(r rune) bool { return r >= '0' && r <= '9' }

func isHex(r rune) bool {
	return (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')
}

// tokens converts the source into a flat token stream. Newlines and ';' are
// preserved as separators so the parser can determine statement boundaries.
func (l *lexer) tokens() ([]token, *Error) {
	var toks []token
	for {
		if l.pos >= len(l.src) {
			toks = append(toks, token{kind: tkEOF, line: l.line, col: l.col})
			return toks, nil
		}
		r := l.src[l.pos]
		switch {
		case r == ' ' || r == '\t' || r == '\r':
			l.advance()
		case r == '\n':
			line, col := l.line, l.col
			l.advance()
			toks = append(toks, token{kind: tkNewline, line: line, col: col})
		case r == ';':
			line, col := l.line, l.col
			l.advance()
			toks = append(toks, token{kind: tkSep, line: line, col: col})
		case r == '{':
			line, col := l.line, l.col
			l.advance()
			toks = append(toks, token{kind: tkLBrace, line: line, col: col})
		case r == '}':
			line, col := l.line, l.col
			l.advance()
			toks = append(toks, token{kind: tkRBrace, line: line, col: col})
		case r == '#':
			line, col := l.line, l.col
			// A '#' immediately followed by exactly 3 or 6 hex digits is a
			// colour literal; otherwise it starts a comment to end of line.
			j := l.pos + 1
			cnt := 0
			for j < len(l.src) && isHex(l.src[j]) {
				j++
				cnt++
			}
			if cnt == 6 || cnt == 3 {
				l.advance() // '#'
				var b strings.Builder
				for k := 0; k < cnt; k++ {
					b.WriteRune(l.advance())
				}
				toks = append(toks, token{kind: tkColor, text: strings.ToLower(b.String()), line: line, col: col})
			} else {
				for l.pos < len(l.src) && l.src[l.pos] != '\n' {
					l.advance()
				}
			}
		case r == '-' || isDigit(r) || r == '.':
			if r == '-' {
				if l.pos+1 >= len(l.src) || !(isDigit(l.src[l.pos+1]) || l.src[l.pos+1] == '.') {
					return nil, errf(CodeParseError, l.line, l.col, "无法识别的字符「-」")
				}
			} else if r == '.' {
				if l.pos+1 >= len(l.src) || !isDigit(l.src[l.pos+1]) {
					return nil, errf(CodeParseError, l.line, l.col, "无法识别的字符「.」")
				}
			}
			start := l.pos
			line, col := l.line, l.col
			if r == '-' {
				l.advance()
			}
			for l.pos < len(l.src) && isDigit(l.src[l.pos]) {
				l.advance()
			}
			if l.pos < len(l.src) && l.src[l.pos] == '.' {
				l.advance()
				for l.pos < len(l.src) && isDigit(l.src[l.pos]) {
					l.advance()
				}
			}
			txt := string(l.src[start:l.pos])
			num, err := strconv.ParseFloat(txt, 64)
			if err != nil {
				return nil, errf(CodeParseError, line, col, "数字格式不正确「%s」", txt)
			}
			toks = append(toks, token{kind: tkNumber, text: txt, num: num, line: line, col: col})
		case unicode.IsLetter(r):
			line, col := l.line, l.col
			start := l.pos
			for l.pos < len(l.src) && unicode.IsLetter(l.src[l.pos]) {
				l.advance()
			}
			toks = append(toks, token{kind: tkWord, text: string(l.src[start:l.pos]), line: line, col: col})
		default:
			return nil, errf(CodeParseError, l.line, l.col, "无法识别的字符「%c」", r)
		}
	}
}
