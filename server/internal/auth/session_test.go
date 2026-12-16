package auth

import "testing"

func TestNewTokenAndHash(t *testing.T) {
	token, hash, err := NewToken()
	if err != nil {
		t.Fatalf("NewToken: %v", err)
	}
	if token == "" || hash == "" {
		t.Fatalf("empty token/hash")
	}
	if HashToken(token) != hash {
		t.Fatalf("hash mismatch")
	}
	token2, _, _ := NewToken()
	if token2 == token {
		t.Fatalf("tokens should be unique")
	}
}

func TestSessionCookieAttributes(t *testing.T) {
	c := SessionCookie("tok", 2592000, true)
	if c.Name != "td_session" || c.Value != "tok" {
		t.Fatalf("name/value: %+v", c)
	}
	if c.Path != "/" || !c.HttpOnly || c.MaxAge != 2592000 {
		t.Fatalf("attrs: %+v", c)
	}
	if c.SameSite != 2 { // http.SameSiteLaxMode == 2
		t.Fatalf("SameSite = %v, want Lax", c.SameSite)
	}
	if !c.Secure {
		t.Fatalf("secure flag should be set")
	}
	c2 := SessionCookie("tok", 100, false)
	if c2.Secure {
		t.Fatalf("secure should be off when secure=false")
	}
	clr := ClearSessionCookie(false)
	if clr.MaxAge >= 0 {
		t.Fatalf("clear cookie should have negative MaxAge, got %d", clr.MaxAge)
	}
}
