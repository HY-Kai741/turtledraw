package auth

import (
	"testing"
	"time"
)

// RFC 6238 Appendix B test vectors for HMAC-SHA1. The standard lists 8-digit
// codes; we take the last 6 digits for our 6-digit TOTP.
func TestTOTPRFCVectors(t *testing.T) {
	secret := []byte("12345678901234567890")
	cases := []struct {
		unix int64
		want string
	}{
		{59, "287082"},
		{1111111109, "081804"},
		{1111111111, "050471"},
		{1234567890, "005924"},
		{2000000000, "279037"},
		{20000000000, "353130"},
	}
	for _, c := range cases {
		got := GenerateTOTP(secret, time.Unix(c.unix, 0))
		if got != c.want {
			t.Fatalf("TOTP @%d = %s, want %s", c.unix, got, c.want)
		}
	}
}

func TestTOTPWindow(t *testing.T) {
	secret := []byte("12345678901234567890")
	base := time.Unix(1234567890, 0)
	code := GenerateTOTP(secret, base)

	// Within ±1 step should validate.
	if !ValidateTOTP(secret, code, base) {
		t.Fatalf("current code rejected")
	}
	if !ValidateTOTP(secret, code, base.Add(30*time.Second)) {
		t.Fatalf("code at +1 step rejected")
	}
	if !ValidateTOTP(secret, code, base.Add(-30*time.Second)) {
		t.Fatalf("code at -1 step rejected")
	}
	// Beyond the window must fail.
	if ValidateTOTP(secret, code, base.Add(90*time.Second)) {
		t.Fatalf("code at +3 steps accepted")
	}
	if ValidateTOTP(secret, code, base.Add(-90*time.Second)) {
		t.Fatalf("code at -3 steps accepted")
	}
	// Non-digit / wrong-length input.
	if ValidateTOTP(secret, "abcdef", base) {
		t.Fatalf("non-digit code accepted")
	}
	if ValidateTOTP(secret, "12345", base) {
		t.Fatalf("short code accepted")
	}
}

func TestSecretAndURI(t *testing.T) {
	secret, err := GenerateSecret()
	if err != nil {
		t.Fatalf("GenerateSecret: %v", err)
	}
	if len(secret) != 20 {
		t.Fatalf("secret length = %d, want 20", len(secret))
	}
	enc := Base32Secret(secret)
	dec, err := DecodeBase32(enc)
	if err != nil || string(dec) != string(secret) {
		t.Fatalf("base32 round trip failed: %v", err)
	}
	uri := TOTPURI("TurtleDraw", "alice", secret)
	for _, want := range []string{"otpauth://totp/TurtleDraw:alice?", "secret=" + enc, "issuer=TurtleDraw", "algorithm=SHA1", "digits=6", "period=30"} {
		if !contains(uri, want) {
			t.Fatalf("URI %q missing %q", uri, want)
		}
	}
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (func() bool {
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				return true
			}
		}
		return false
	})()
}
