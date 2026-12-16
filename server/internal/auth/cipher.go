package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// SecretCipher encrypts TOTP secrets at rest with AES-256-GCM. Stored values are
// "v1:" + base64(nonce|ciphertext), with AAD "totp".
type SecretCipher struct {
	aead cipher.AEAD
}

const cipherPrefix = "v1:"

var cipherAAD = []byte("totp")

// NewSecretCipher builds a cipher from a 32-byte key.
func NewSecretCipher(key []byte) (*SecretCipher, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("APP_KEY 必须是 32 字节（当前 %d）", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &SecretCipher{aead: aead}, nil
}

// Encrypt returns the "v1:"-prefixed base64 ciphertext.
func (c *SecretCipher) Encrypt(plaintext []byte) (string, error) {
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ct := c.aead.Seal(nil, nonce, plaintext, cipherAAD)
	out := make([]byte, 0, len(nonce)+len(ct))
	out = append(out, nonce...)
	out = append(out, ct...)
	return cipherPrefix + base64.StdEncoding.EncodeToString(out), nil
}

// Decrypt reverses Encrypt.
func (c *SecretCipher) Decrypt(encoded string) ([]byte, error) {
	if !strings.HasPrefix(encoded, cipherPrefix) {
		return nil, errors.New("不支持的密文格式")
	}
	raw, err := base64.StdEncoding.DecodeString(encoded[len(cipherPrefix):])
	if err != nil {
		return nil, err
	}
	ns := c.aead.NonceSize()
	if len(raw) < ns {
		return nil, errors.New("密文长度不足")
	}
	nonce, ct := raw[:ns], raw[ns:]
	pt, err := c.aead.Open(nil, nonce, ct, cipherAAD)
	if err != nil {
		return nil, errors.New("解密失败")
	}
	return pt, nil
}

// LoadOrCreateAppKey resolves the AES key from env or DATA_DIR/app.key.
//   - appKeyEnv non-empty: base64-decoded, must be 32 bytes.
//   - otherwise: read DATA_DIR/app.key; if missing, generate 32 random bytes and
//     write the file with 0600 permissions.
func LoadOrCreateAppKey(appKeyEnv, dataDir string) ([]byte, error) {
	if strings.TrimSpace(appKeyEnv) != "" {
		key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(appKeyEnv))
		if err != nil {
			return nil, fmt.Errorf("APP_KEY 不是合法的 base64: %w", err)
		}
		if len(key) != 32 {
			return nil, fmt.Errorf("APP_KEY 解码后必须是 32 字节（当前 %d）", len(key))
		}
		return key, nil
	}
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("创建数据目录失败: %w", err)
	}
	path := filepath.Join(dataDir, "app.key")
	if b, err := os.ReadFile(path); err == nil {
		if len(b) != 32 {
			return nil, fmt.Errorf("%s 内容必须是 32 字节", path)
		}
		return b, nil
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("读取 %s 失败: %w", path, err)
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, key, 0o600); err != nil {
		return nil, fmt.Errorf("写入 %s 失败: %w", path, err)
	}
	// Best-effort tighten permissions on platforms that honor it.
	_ = os.Chmod(path, 0o600)
	return key, nil
}
