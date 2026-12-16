package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"time"
)

// SessionCookieName is the cookie carrying the opaque session token.
const SessionCookieName = "td_session"

// NewToken generates a 32-byte cryptographically random token, base64url
// (no padding), and returns both the plaintext token and its SHA-256 hex hash.
func NewToken() (token, hash string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", "", err
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token), nil
}

// HashToken returns the hex-encoded SHA-256 of token. Only this value is stored
// server-side for sessions, challenges, resets and recovery codes.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// NewPublicID returns a hex id of nBytes random bytes (e.g. 12 for session IDs).
func NewPublicID(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		// crypto/rand failure is unrecoverable; fall back to a time-seeded value
		// so we never panic in a request handler.
		return hex.EncodeToString([]byte(time.Now().Format(time.RFC3339Nano)))[:nBytes*2]
	}
	return hex.EncodeToString(b)
}

// NewRandomHex returns nBytes of random data hex-encoded (2n chars).
func NewRandomHex(nBytes int) string { return NewPublicID(nBytes) }

// SessionCookie builds the td_session cookie with the exact attributes from
// docs/auth-design.md §3. maxAgeSeconds is the session TTL in seconds.
func SessionCookie(token string, maxAgeSeconds int, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   maxAgeSeconds,
		Secure:   secure,
	}
}

// ClearSessionCookie builds an expired td_session cookie for logout/deletion.
func ClearSessionCookie(secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
		Expires:  time.Unix(1, 0),
		Secure:   secure,
	}
}
