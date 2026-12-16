package auth

import (
	"net/mail"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	usernameMinRunes = 3
	usernameMaxRunes = 20
	emailMaxLen      = 254
)

// NormalizeUsername validates a display username and returns it with leading/
// trailing whitespace trimmed. Rules (docs/auth-design.md §2): 3–20 runes, only
// Unicode letters, digits, '_' and '-', no whitespace or control characters.
func NormalizeUsername(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if utf8.RuneCountInString(name) == 0 {
		return "", ErrInvalidInput.WithMessage("请输入用户名")
	}
	n := 0
	for _, r := range name {
		if unicode.IsControl(r) || unicode.IsSpace(r) {
			return "", ErrInvalidInput.WithMessage("用户名不能包含空白或控制字符")
		}
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-') {
			return "", ErrInvalidInput.WithMessage("用户名只能包含字母、数字、下划线和连字符")
		}
		n++
	}
	if n < usernameMinRunes || n > usernameMaxRunes {
		return "", ErrInvalidInput.WithMessage("用户名长度需要在 3 到 20 个字符之间")
	}
	return name, nil
}

// UsernameLower returns the Unicode-lowercased key used for uniqueness.
func UsernameLower(username string) string {
	return strings.ToLower(username)
}

// NormalizeEmail validates an email address and returns the canonical form used
// for storage/lookup: parsed address, trimmed, lowercased, ≤254 chars.
func NormalizeEmail(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", ErrInvalidInput.WithMessage("请输入邮箱")
	}
	addr, err := mail.ParseAddress(s)
	if err != nil {
		return "", ErrInvalidInput.WithMessage("邮箱格式不正确")
	}
	// Require the bare address (no display name) to equal the input, ignoring
	// surrounding whitespace. This keeps the stored value predictable.
	if !strings.EqualFold(addr.Address, s) {
		return "", ErrInvalidInput.WithMessage("邮箱格式不正确")
	}
	email := strings.ToLower(addr.Address)
	if len(email) > emailMaxLen {
		return "", ErrInvalidInput.WithMessage("邮箱过长")
	}
	return email, nil
}

// EmailLower is the uniqueness key for emails (already lowercase).
func EmailLower(email string) string { return strings.ToLower(email) }
