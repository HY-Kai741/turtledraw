package auth

import (
	"bytes"
	"testing"
)

func testKey(b byte) []byte {
	k := make([]byte, 32)
	for i := range k {
		k[i] = b
	}
	return k
}

func TestCipherRoundTrip(t *testing.T) {
	c, err := NewSecretCipher(testKey(1))
	if err != nil {
		t.Fatalf("NewSecretCipher: %v", err)
	}
	plain := []byte("my-totp-secret-20bytes")
	enc, err := c.Encrypt(plain)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if len(enc) < 3 || enc[:3] != "v1:" {
		t.Fatalf("missing v1 prefix: %q", enc)
	}
	dec, err := c.Decrypt(enc)
	if err != nil || !bytes.Equal(dec, plain) {
		t.Fatalf("Decrypt = %q, %v", dec, err)
	}
}

func TestCipherWrongKey(t *testing.T) {
	c1, _ := NewSecretCipher(testKey(1))
	c2, _ := NewSecretCipher(testKey(2))
	enc, err := c1.Encrypt([]byte("secret"))
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := c2.Decrypt(enc); err == nil {
		t.Fatalf("decrypt with wrong key should fail")
	}
}

func TestCipherBadInput(t *testing.T) {
	c, _ := NewSecretCipher(testKey(1))
	if _, err := c.Decrypt("plaintext-no-prefix"); err == nil {
		t.Fatalf("missing prefix should fail")
	}
	if _, err := c.Decrypt("v1:not-base64!!!"); err == nil {
		t.Fatalf("bad base64 should fail")
	}
	if _, err := NewSecretCipher([]byte("short")); err == nil {
		t.Fatalf("short key should fail")
	}
}

func TestLoadOrCreateAppKey(t *testing.T) {
	dir := t.TempDir()
	k1, err := LoadOrCreateAppKey("", dir)
	if err != nil {
		t.Fatalf("generate: %v", err)
	}
	if len(k1) != 32 {
		t.Fatalf("key length = %d", len(k1))
	}
	// Second call reads the same file.
	k2, err := LoadOrCreateAppKey("", dir)
	if err != nil || !bytes.Equal(k1, k2) {
		t.Fatalf("reload mismatch: %v", err)
	}
}
