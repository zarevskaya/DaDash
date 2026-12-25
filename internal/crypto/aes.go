package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
)

// Cipher encapsule le chiffrement AES-256-GCM pour les secrets stockés en base.
type Cipher struct {
	key []byte
}

// New initialise le chiffreur depuis DASHBOARD_MASTER_KEY ou un fichier local persistant.
func New(envKey, dataDir string) (*Cipher, error) {
	var rawKey []byte
	var err error

	if envKey != "" {
		rawKey, err = decodeOrDeriveKey(envKey)
		if err != nil {
			return nil, fmt.Errorf("invalid DASHBOARD_MASTER_KEY: %w", err)
		}
	} else {
		keyPath := filepath.Join(dataDir, ".master.key")
		data, readErr := os.ReadFile(keyPath)
		if readErr == nil {
			rawKey, err = decodeOrDeriveKey(strings.TrimSpace(string(data)))
			if err != nil {
				return nil, fmt.Errorf("invalid persisted master key: %w", err)
			}
		} else if errors.Is(readErr, os.ErrNotExist) {
			if mkErr := os.MkdirAll(dataDir, 0o750); mkErr != nil {
				return nil, fmt.Errorf("create data dir: %w", mkErr)
			}
			rawKey = make([]byte, 32)
			if _, randErr := io.ReadFull(rand.Reader, rawKey); randErr != nil {
				return nil, fmt.Errorf("generate master key: %w", randErr)
			}
			encoded := hex.EncodeToString(rawKey)
			if writeErr := os.WriteFile(keyPath, []byte(encoded+"\n"), 0o600); writeErr != nil {
				return nil, fmt.Errorf("persist master key: %w", writeErr)
			}
			slog.Warn("DASHBOARD_MASTER_KEY not set; generated and persisted a random key", "path", keyPath)
		} else {
			return nil, fmt.Errorf("read master key: %w", readErr)
		}
	}

	return &Cipher{key: rawKey}, nil
}

func decodeOrDeriveKey(input string) ([]byte, error) {
	if len(input) == 64 {
		if b, err := hex.DecodeString(input); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	if b, err := base64.StdEncoding.DecodeString(input); err == nil && len(b) == 32 {
		return b, nil
	}
	if b, err := base64.RawStdEncoding.DecodeString(input); err == nil && len(b) == 32 {
		return b, nil
	}
	if len(input) < 16 {
		return nil, errors.New("master key must be at least 16 characters (or 32-byte hex/base64)")
	}
	sum := sha256.Sum256([]byte(input))
	return sum[:], nil
}

// KeyBytes retourne une copie de la clé brute (utilisée pour dériver la clé HMAC de session).
func (c *Cipher) KeyBytes() []byte {
	out := make([]byte, len(c.key))
	copy(out, c.key)
	return out
}

// Encrypt chiffre une chaîne en clair en AES-256-GCM et retourne une représentation base64.
func (c *Cipher) Encrypt(plaintext string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

// Decrypt déchiffre une chaîne encodée par Encrypt.
func (c *Cipher) Decrypt(encoded string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", fmt.Errorf("decode ciphertext: %w", err)
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := gcm.NonceSize()
	if len(raw) < nonceSize {
		return "", errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:nonceSize], raw[nonceSize:]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt secret: %w", err)
	}
	return string(plaintext), nil
}

// NewID génère un identifiant aléatoire UUID v4 sans dépendance externe.
func NewID() string {
	b := make([]byte, 16)
	_, _ = io.ReadFull(rand.Reader, b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
