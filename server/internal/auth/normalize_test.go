package auth

import "testing"

func TestNormalizeUsername(t *testing.T) {
	valid := []string{"alice", "小乌龟", "user_01", "a-b-c", "龟龟龟"}
	for _, s := range valid {
		got, err := NormalizeUsername("  " + s + "  ")
		if err != nil || got != s {
			t.Fatalf("NormalizeUsername(%q) = %q, %v", s, got, err)
		}
	}
	invalid := []string{"", "ab", "a b c", "with space", "bad!", "tab\there", "abcdefghijklmnopqrstu"}
	for _, s := range invalid {
		if _, err := NormalizeUsername(s); err == nil {
			t.Fatalf("NormalizeUsername(%q) should fail", s)
		}
	}
}

func TestUsernameLower(t *testing.T) {
	if got := UsernameLower("Alice"); got != "alice" {
		t.Fatalf("UsernameLower = %q", got)
	}
}

func TestNormalizeEmail(t *testing.T) {
	got, err := NormalizeEmail("  Alice@Example.COM ")
	if err != nil || got != "alice@example.com" {
		t.Fatalf("NormalizeEmail = %q, %v", got, err)
	}
	invalid := []string{"", "not-an-email", "Name <a@b.com>", "two words@x.com"}
	for _, s := range invalid {
		if _, err := NormalizeEmail(s); err == nil {
			t.Fatalf("NormalizeEmail(%q) should fail", s)
		}
	}
}
