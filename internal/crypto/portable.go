package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
)

const kdfRounds = 12000

// deriveKey derives a 32-byte AES-256 key from a passphrase and salt using iterated SHA-256.
func deriveKey(passphrase string, salt []byte) []byte {
	sum := sha256.Sum256(append(salt, []byte(passphrase)...))
	for i := 0; i < kdfRounds; i++ {
		buf := make([]byte, len(sum)+len(salt))
		copy(buf, sum[:])
		copy(buf[len(sum):], salt)
		sum = sha256.Sum256(buf)
	}
	return sum[:]
}

// EncryptWithPassphrase encrypts plaintext using AES-256-GCM and a portable passphrase-derived key.
// Output format: base64(salt[16] || nonce[12] || ciphertext).
func EncryptWithPassphrase(plaintext, passphrase string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	if len(passphrase) < 6 {
		return "", errors.New("la phrase de passe doit contenir au moins 6 caractères")
	}
	salt := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return "", err
	}
	key := deriveKey(passphrase, salt)
	block, err := aes.NewCipher(key)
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
	ct := gcm.Seal(nil, nonce, []byte(plaintext), nil)
	out := make([]byte, 0, len(salt)+len(nonce)+len(ct))
	out = append(out, salt...)
	out = append(out, nonce...)
	out = append(out, ct...)
	return base64.StdEncoding.EncodeToString(out), nil
}

// DecryptWithPassphrase decrypts a payload produced by EncryptWithPassphrase.
func DecryptWithPassphrase(encoded, passphrase string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	if passphrase == "" {
		return "", errors.New("phrase de passe requise pour déchiffrer les intégrations")
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", errors.New("données chiffrées invalides")
	}
	if len(raw) < 16+12 {
		return "", errors.New("données chiffrées tronquées")
	}
	salt := raw[:16]
	key := deriveKey(passphrase, salt)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	ns := gcm.NonceSize()
	if len(raw) < 16+ns {
		return "", errors.New("nonce invalide")
	}
	nonce := raw[16 : 16+ns]
	ct := raw[16+ns:]
	pt, err := gcm.Open(nil, nonce, ct, nil)
	if err != nil {
		return "", errors.New("phrase de passe incorrecte ou archive corrompue")
	}
	return string(pt), nil
}
