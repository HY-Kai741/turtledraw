package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// Argon2Params configures the Argon2id key derivation. Tests inject cheap
// params; production uses docs/auth-design.md §2 defaults.
type Argon2Params struct {
	Memory  uint32 // KiB
	Time    uint32
	Threads uint8
	SaltLen uint32
	KeyLen  uint32
}

// DefaultArgon2Params is the OWASP-minimum set from the spec.
var DefaultArgon2Params = Argon2Params{Memory: 19456, Time: 2, Threads: 1, SaltLen: 16, KeyLen: 32}

// TestArgon2Params is a deliberately cheap parameter set for unit/integration
// tests so the suite stays fast. Never use in production.
var TestArgon2Params = Argon2Params{Memory: 8 * 1024, Time: 1, Threads: 1, SaltLen: 16, KeyLen: 32}

const (
	passwordMinRunes = 10
	passwordMaxRunes = 128
)

// PasswordError describes why a password was rejected.
type PasswordError struct {
	Reason  string // short machine code: too_short/too_long/single_char/contains_username/common
	Message string // Chinese explanation
}

func (e *PasswordError) Error() string { return e.Message }

// HashPassword derives an Argon2id hash and returns the PHC-encoded string:
// $argon2id$v=19$m=...,t=...,p=...$<b64salt>$<b64hash>
func HashPassword(password string, p Argon2Params) (string, error) {
	if p.SaltLen == 0 {
		p.SaltLen = 16
	}
	if p.KeyLen == 0 {
		p.KeyLen = 32
	}
	salt := make([]byte, p.SaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("生成随机盐失败: %w", err)
	}
	key := argon2.IDKey([]byte(password), salt, p.Time, p.Memory, p.Threads, p.KeyLen)
	b64 := base64.RawStdEncoding
	enc := fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, p.Memory, p.Time, p.Threads,
		b64.EncodeToString(salt), b64.EncodeToString(key))
	return enc, nil
}

// VerifyPassword reports whether password matches the PHC-encoded hash in a
// constant-time comparison.
func VerifyPassword(password, encoded string) (bool, error) {
	p, salt, want, err := decodeHash(encoded)
	if err != nil {
		return false, err
	}
	got := argon2.IDKey([]byte(password), salt, p.Time, p.Memory, p.Threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1, nil
}

// NeedsRehash reports whether encoded was produced with weaker params than p.
func NeedsRehash(encoded string, p Argon2Params) bool {
	cur, _, _, err := decodeHash(encoded)
	if err != nil {
		return true
	}
	if cur.Memory < p.Memory || cur.Time < p.Time || cur.Threads < p.Threads || len(encoded) == 0 {
		return true
	}
	return false
}

func decodeHash(encoded string) (Argon2Params, []byte, []byte, error) {
	var p Argon2Params
	parts := strings.Split(encoded, "$")
	// parts: ["", "argon2id", "v=19", "m=...,t=...,p=...", salt, hash]
	if len(parts) != 6 || parts[1] != "argon2id" {
		return p, nil, nil, errors.New("无效的密码哈希格式")
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return p, nil, nil, errors.New("不支持的 argon2 版本")
	}
	var mem, t uint32
	var th uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &mem, &t, &th); err != nil {
		return p, nil, nil, errors.New("无效的 argon2 参数")
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[4])
	if err != nil {
		return p, nil, nil, errors.New("无效的盐编码")
	}
	hash, err := b64.DecodeString(parts[5])
	if err != nil {
		return p, nil, nil, errors.New("无效的哈希编码")
	}
	p = Argon2Params{Memory: mem, Time: t, Threads: th, SaltLen: uint32(len(salt)), KeyLen: uint32(len(hash))}
	return p, salt, hash, nil
}

// ValidatePassword enforces docs/auth-design.md §2 policy. username is used to
// reject passwords containing the username (case-insensitive); pass "" to skip.
func ValidatePassword(password, username string) error {
	n := utf8.RuneCountInString(password)
	if n < passwordMinRunes {
		return &PasswordError{Reason: "too_short", Message: fmt.Sprintf("密码至少需要 %d 个字符", passwordMinRunes)}
	}
	if n > passwordMaxRunes {
		return &PasswordError{Reason: "too_long", Message: fmt.Sprintf("密码不能超过 %d 个字符", passwordMaxRunes)}
	}
	// Reject passwords that are a single repeated character.
	rs := []rune(password)
	same := true
	for i := 1; i < len(rs); i++ {
		if rs[i] != rs[0] {
			same = false
			break
		}
	}
	if same {
		return &PasswordError{Reason: "single_char", Message: "密码不能是同一个字符的重复"}
	}
	// Reject passwords containing the username (case-insensitive).
	if u := strings.TrimSpace(username); u != "" {
		if strings.Contains(strings.ToLower(password), strings.ToLower(u)) {
			return &PasswordError{Reason: "contains_username", Message: "密码不能包含用户名"}
		}
	}
	// Common weak-password table.
	if isCommonWeakPassword(password) {
		return &PasswordError{Reason: "common", Message: "该密码过于常见，请换一个更安全的密码"}
	}
	return nil
}

// PasswordMinLength is exposed to the frontend via /api/auth/config.
const PasswordMinLength = passwordMinRunes

// dummyVerify performs a fixed argon2 verification used to equalise timing when
// the account identifier does not exist (anti user-enumeration).
func dummyVerify(password, dummyHash string) {
	_, _ = VerifyPassword(password, dummyHash)
}
