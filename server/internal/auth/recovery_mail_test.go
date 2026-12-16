package auth

import (
	"regexp"
	"strings"
	"testing"
)

func TestGenerateRecoveryCodes(t *testing.T) {
	plain, norm, hashes, err := GenerateRecoveryCodes(10)
	if err != nil {
		t.Fatalf("generate: %v", err)
	}
	if len(plain) != 10 || len(norm) != 10 || len(hashes) != 10 {
		t.Fatalf("expected 10 of each, got %d/%d/%d", len(plain), len(norm), len(hashes))
	}
	re := regexp.MustCompile(`^[A-Z2-9]{4}-[A-Z2-9]{4}$`)
	seen := map[string]bool{}
	for i, p := range plain {
		if !re.MatchString(p) {
			t.Fatalf("code %q does not match XXXX-XXXX", p)
		}
		if norm[i] != NormalizeRecoveryCode(p) {
			t.Fatalf("normalized mismatch for %q", p)
		}
		if hashes[i] != HashToken(norm[i]) {
			t.Fatalf("hash mismatch for %q", p)
		}
		if seen[norm[i]] {
			t.Fatalf("duplicate recovery code %q", p)
		}
		seen[norm[i]] = true
	}
}

func TestNormalizeRecoveryCode(t *testing.T) {
	if got := NormalizeRecoveryCode(" abcd-ef23 "); got != "ABCDEF23" {
		t.Fatalf("NormalizeRecoveryCode = %q", got)
	}
	if got := NormalizeRecoveryCode("ABCDEF23"); got != "ABCDEF23" {
		t.Fatalf("without hyphen = %q", got)
	}
}

func TestResetMessage(t *testing.T) {
	msg := ResetMessage("https://turtle.example.com", "abc123-TOKEN")
	if !strings.Contains(msg.Subject, "密码") {
		t.Fatalf("subject missing: %q", msg.Subject)
	}
	if !strings.Contains(msg.Body, "https://turtle.example.com/reset-password?token=abc123-TOKEN") {
		t.Fatalf("body missing link: %q", msg.Body)
	}
	// Reset tokens live 30 minutes (docs/auth-design.md §6); the email wording
	// must match so users are not told a shorter/looser window.
	if !strings.Contains(msg.Body, "30 分钟内有效") {
		t.Fatalf("body should state 30-minute validity: %q", msg.Body)
	}
	if strings.Contains(msg.Body, "15 分钟") {
		t.Fatalf("body still mentions 15 minutes: %q", msg.Body)
	}
}
