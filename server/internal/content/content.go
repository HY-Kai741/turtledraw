// Package content embeds the built-in word packs and the daily-problem bank.
// Every daily reference solution is validated against the turtle interpreter
// at startup so a broken data file fails fast instead of at request time.
package content

import (
	"embed"
	"encoding/json"
	"fmt"
	"time"

	"turtledraw/internal/daily"
	"turtledraw/internal/turtle"
)

//go:embed words_classic.json words_easy.json words_geek.json daily.json
var fs embed.FS

// Word is a single guessable word.
type Word struct {
	Text       string   `json:"text"`
	Category   string   `json:"category"`
	Difficulty int      `json:"difficulty"`
	Aliases    []string `json:"aliases"`
}

// PackInfo describes a built-in word pack (used by /api/meta).
type PackInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Count       int    `json:"count"`
}

// Problem is a fully materialised daily problem: the reference solution has
// been executed so its par and target strokes are ready to serve.
type Problem struct {
	Title       string        `json:"title"`
	Hint        string        `json:"hint"`
	Allowed     []string      `json:"allowed"`
	MaxCommands int           `json:"maxCommands"`
	Commands    string        `json:"commands"`
	Par         int           `json:"par"`
	Target      turtle.Result `json:"target"`
}

type rawProblem struct {
	Title       string   `json:"title"`
	Hint        string   `json:"hint"`
	Allowed     []string `json:"allowed"`
	MaxCommands int      `json:"maxCommands"`
	Commands    string   `json:"commands"`
}

var packDefs = []struct {
	id, name, desc, file string
}{
	{"classic", "经典混合", "简单到困难都有", "words_classic.json"},
	{"easy", "轻松上手", "一看就会画", "words_easy.json"},
	{"geek", "程序员梗", "懂的都懂", "words_geek.json"},
}

var (
	wordsByPack = map[string][]Word{}
	packOrder   []PackInfo
	problems    []Problem
	utc8        = time.FixedZone("UTC+8", 8*3600)
	epochStart  = time.Date(2026, 1, 1, 0, 0, 0, 0, utc8)
)

func init() {
	if err := load(); err != nil {
		panic("content: " + err.Error())
	}
}

func load() error {
	for _, def := range packDefs {
		raw, err := fs.ReadFile(def.file)
		if err != nil {
			return fmt.Errorf("读取词库 %s 失败: %w", def.file, err)
		}
		var words []Word
		if err := json.Unmarshal(raw, &words); err != nil {
			return fmt.Errorf("解析词库 %s 失败: %w", def.file, err)
		}
		seen := map[string]bool{}
		for i, w := range words {
			n := len([]rune(w.Text))
			if n < 1 || n > 12 {
				return fmt.Errorf("%s 第 %d 个词「%s」长度必须在 1-12 个字符之间", def.file, i+1, w.Text)
			}
			if w.Difficulty < 1 || w.Difficulty > 3 {
				return fmt.Errorf("%s 词「%s」difficulty 必须在 1-3", def.file, w.Text)
			}
			if seen[w.Text] {
				return fmt.Errorf("%s 词「%s」重复", def.file, w.Text)
			}
			seen[w.Text] = true
		}
		wordsByPack[def.id] = words
		packOrder = append(packOrder, PackInfo{ID: def.id, Name: def.name, Description: def.desc, Count: len(words)})
	}

	raw, err := fs.ReadFile("daily.json")
	if err != nil {
		return fmt.Errorf("读取每日题库失败: %w", err)
	}
	var raws []rawProblem
	if err := json.Unmarshal(raw, &raws); err != nil {
		return fmt.Errorf("解析每日题库失败: %w", err)
	}
	if len(raws) == 0 {
		return fmt.Errorf("每日题库为空")
	}
	for _, rp := range raws {
		opt := turtle.Options{MaxCommands: rp.MaxCommands, Allowed: rp.Allowed}
		res, terr := turtle.Eval(rp.Commands, opt)
		if terr != nil {
			return fmt.Errorf("每日题「%s」参考解无效: %s", rp.Title, terr.Error())
		}
		par := res.CommandCount
		jr := daily.Judge(res.Strokes, res.Strokes, res.CommandCount, par, rp.MaxCommands)
		if !jr.Pass || jr.Coverage != 1 || jr.Precision != 1 {
			return fmt.Errorf("每日题「%s」参考解自检未通过 (cov=%v prec=%v)", rp.Title, jr.Coverage, jr.Precision)
		}
		if par > rp.MaxCommands {
			return fmt.Errorf("每日题「%s」参考指令数 %d 超过 maxCommands %d", rp.Title, par, rp.MaxCommands)
		}
		problems = append(problems, Problem{
			Title:       rp.Title,
			Hint:        rp.Hint,
			Allowed:     rp.Allowed,
			MaxCommands: rp.MaxCommands,
			Commands:    rp.Commands,
			Par:         par,
			Target:      *res,
		})
	}
	return nil
}

// Packs returns metadata for all built-in packs in a stable order.
func Packs() []PackInfo {
	out := make([]PackInfo, len(packOrder))
	copy(out, packOrder)
	return out
}

// HasPack reports whether packID is a built-in pack.
func HasPack(packID string) bool {
	_, ok := wordsByPack[packID]
	return ok
}

// Words returns a copy of the words in the given pack (nil if unknown).
func Words(packID string) []Word {
	ws, ok := wordsByPack[packID]
	if !ok {
		return nil
	}
	out := make([]Word, len(ws))
	copy(out, ws)
	return out
}

// ProblemCount returns the number of daily problems in the bank.
func ProblemCount() int { return len(problems) }

// ProblemAt returns the problem at index (mod n). It panics only if the bank is
// empty, which load() already forbids.
func ProblemAt(index int) Problem {
	n := len(problems)
	return problems[((index%n)+n)%n]
}

// DayIndex maps a date (interpreted in UTC+8) to a problem index.
func DayIndex(date time.Time) int {
	d := date.In(utc8)
	day := time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, utc8)
	days := int(day.Sub(epochStart).Hours() / 24)
	n := len(problems)
	return ((days % n) + n) % n
}

// ProblemForDate resolves a YYYY-MM-DD date (UTC+8) to a problem and its index.
// An empty date means "today" in UTC+8.
func ProblemForDate(dateStr string) (Problem, int, error) {
	if dateStr == "" {
		dateStr = Today()
	}
	t, err := time.ParseInLocation("2006-01-02", dateStr, utc8)
	if err != nil {
		return Problem{}, 0, fmt.Errorf("日期格式应为 YYYY-MM-DD")
	}
	idx := DayIndex(t)
	return ProblemAt(idx), idx, nil
}

// Today returns today's date string in UTC+8.
func Today() string {
	return time.Now().In(utc8).Format("2006-01-02")
}
