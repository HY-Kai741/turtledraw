package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	totpDigits = 6
	totpPeriod = 30 // seconds
	totpWindow = 1  // ±1 step
)

var b32NoPad = base32.StdEncoding.WithPadding(base32.NoPadding)

// GenerateSecret returns a 20-byte random TOTP secret.
func GenerateSecret() ([]byte, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return b, nil
}

// Base32Secret encodes a secret as uppercase base32 without padding.
func Base32Secret(secret []byte) string {
	return b32NoPad.EncodeToString(secret)
}

// DecodeBase32 decodes a base32 secret (case-insensitive, padding optional).
func DecodeBase32(s string) ([]byte, error) {
	s = strings.ToUpper(strings.TrimSpace(s))
	s = strings.TrimRight(s, "=")
	return b32NoPad.DecodeString(s)
}

// GenerateTOTP computes the RFC 6238 6-digit TOTP for the given time using
// HMAC-SHA1 and a 30-second period.
func GenerateTOTP(secret []byte, t time.Time) string {
	counter := uint64(t.Unix() / totpPeriod)
	return hotp(secret, counter)
}

func hotp(secret []byte, counter uint64) string {
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], counter)
	mac := hmac.New(sha1.New, secret)
	mac.Write(buf[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	code := (uint32(sum[offset])&0x7f)<<24 |
		uint32(sum[offset+1])<<16 |
		uint32(sum[offset+2])<<8 |
		uint32(sum[offset+3])
	mod := code % 1_000_000
	return fmt.Sprintf("%06d", mod)
}

// ValidateTOTP reports whether code is valid for secret at time t within a ±1
// step window (a small allowance for clock drift).
func ValidateTOTP(secret []byte, code string, t time.Time) bool {
	code = strings.TrimSpace(code)
	if len(code) != totpDigits {
		return false
	}
	for i := range code {
		if code[i] < '0' || code[i] > '9' {
			return false
		}
	}
	now := t.Unix() / totpPeriod
	for d := int64(-totpWindow); d <= totpWindow; d++ {
		c := time.Unix((now+d)*totpPeriod, 0)
		if hmac.Equal([]byte(GenerateTOTP(secret, c)), []byte(code)) {
			return true
		}
	}
	return false
}

// TOTPURI builds the otpauth:// provisioning URI.
func TOTPURI(issuer, account string, secret []byte) string {
	label := url.PathEscape(issuer + ":" + account)
	// PathEscape escapes ':' — restore it for readability while keeping the
	// space/other characters encoded.
	label = strings.ReplaceAll(label, "%3A", ":")
	v := url.Values{}
	v.Set("secret", Base32Secret(secret))
	v.Set("issuer", issuer)
	v.Set("algorithm", "SHA1")
	v.Set("digits", "6")
	v.Set("period", "30")
	return "otpauth://totp/" + label + "?" + v.Encode()
}

// ErrTOTPSecretInvalid indicates a malformed secret.
var ErrTOTPSecretInvalid = errors.New("无效的 TOTP 密钥")
