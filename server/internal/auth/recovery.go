package auth

import (
	"crypto/rand"
	"strings"
)

// recoveryAlphabet excludes visually ambiguous characters (0/O, 1/I).
const recoveryAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

const (
	RecoveryCodeCount = 10
	recoveryCodeLen   = 8
)

// GenerateRecoveryCodes returns n plaintext codes (formatted XXXX-XXXX), their
// normalized forms and their SHA-256 hashes. The plaintext is shown to the user
// exactly once; only the hashes should be persisted.
func GenerateRecoveryCodes(n int) (plain, normalized, hashes []string, err error) {
	plain = make([]string, 0, n)
	normalized = make([]string, 0, n)
	hashes = make([]string, 0, n)
	for i := 0; i < n; i++ {
		raw, gerr := randomRecoveryChars(recoveryCodeLen)
		if gerr != nil {
			return nil, nil, nil, gerr
		}
		formatted := raw[:4] + "-" + raw[4:]
		norm := NormalizeRecoveryCode(formatted)
		plain = append(plain, formatted)
		normalized = append(normalized, norm)
		hashes = append(hashes, HashToken(norm))
	}
	return plain, normalized, hashes, nil
}

func randomRecoveryChars(n int) (string, error) {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, n)
	for i := 0; i < n; i++ {
		out[i] = recoveryAlphabet[int(buf[i])%len(recoveryAlphabet)]
	}
	return string(out), nil
}

// NormalizeRecoveryCode strips hyphens, trims and uppercases a user-entered
// recovery code so it can be compared against stored hashes.
func NormalizeRecoveryCode(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	code = strings.ReplaceAll(code, "-", "")
	code = strings.ReplaceAll(code, " ", "")
	return code
}

// HashRecoveryCode returns the stored hash for a user-entered recovery code.
func HashRecoveryCode(code string) string {
	return HashToken(NormalizeRecoveryCode(code))
}
