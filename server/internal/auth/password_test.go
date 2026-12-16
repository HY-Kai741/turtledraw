package auth

import (
	"strings"
	"testing"
)

func TestArgon2HashVerifyRoundTrip(t *testing.T) {
	enc, err := HashPassword("correct horse battery", TestArgon2Params)
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if !strings.HasPrefix(enc, "$argon2id$v=19$m=8192,t=1,p=1$") {
		t.Fatalf("unexpected encoding: %s", enc)
	}
	ok, err := VerifyPassword("correct horse battery", enc)
	if err != nil || !ok {
		t.Fatalf("verify correct = %v err=%v", ok, err)
	}
	ok, err = VerifyPassword("wrong password", enc)
	if err != nil {
		t.Fatalf("verify wrong err: %v", err)
	}
	if ok {
		t.Fatalf("wrong password verified")
	}
}

func TestVerifyMalformedHash(t *testing.T) {
	if _, err := VerifyPassword("x", "not-a-hash"); err == nil {
		t.Fatalf("expected error for malformed hash")
	}
	if _, err := VerifyPassword("x", "$argon2id$v=18$m=1,t=1,p=1$aaaa$bbbb"); err == nil {
		t.Fatalf("expected error for unsupported version")
	}
}

func TestNeedsRehash(t *testing.T) {
	weak, err := HashPassword("password-xyz", Argon2Params{Memory: 8 * 1024, Time: 1, Threads: 1, SaltLen: 16, KeyLen: 32})
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if !NeedsRehash(weak, DefaultArgon2Params) {
		t.Fatalf("weak hash should need rehash for default params")
	}
	strong, err := HashPassword("password-xyz", DefaultArgon2Params)
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if NeedsRehash(strong, DefaultArgon2Params) {
		t.Fatalf("strong hash should not need rehash")
	}
	if !NeedsRehash("garbage", DefaultArgon2Params) {
		t.Fatalf("malformed hash should need rehash")
	}
}

func TestValidatePasswordTable(t *testing.T) {
	cases := []struct {
		name    string
		pw      string
		user    string
		wantErr string // "" = valid
	}{
		{"valid", "Tr0ub4dor&3xyz", "alice", ""},
		{"valid no username", "a-very-long-passphrase-2026", "", ""},
		{"too short", "short", "", "too_short"},
		{"too long", strings.Repeat("a", 129), "", "too_long"},
		{"single char", strings.Repeat("a", 10), "", "single_char"},
		{"contains username", "alice-is-my-pass", "alice", "contains_username"},
		{"contains username mixed case", "XX-ALICE-XX-pass", "Alice", "contains_username"},
		{"common password", "password123", "bob", "common"},
		{"common qwerty", "qwertyuiop", "bob", "common"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := ValidatePassword(c.pw, c.user)
			if c.wantErr == "" {
				if err != nil {
					t.Fatalf("expected valid, got %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("expected %s, got nil", c.wantErr)
			}
			pe, ok := err.(*PasswordError)
			if !ok || pe.Reason != c.wantErr {
				t.Fatalf("reason = %v, want %s", err, c.wantErr)
			}
		})
	}
}

func TestWeakPasswordTableSize(t *testing.T) {
	if len(commonWeakPasswords) < 200 {
		t.Fatalf("weak password table has %d entries, want >=200", len(commonWeakPasswords))
	}
}
