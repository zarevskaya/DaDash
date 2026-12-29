package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"dashdash/internal/config"
	"dashdash/internal/db"
	"golang.org/x/crypto/bcrypt"
)

const (
	cookieName  = "dashdash_session"
	sessionTTL  = 7 * 24 * time.Hour
	maxAttempts = 10
	lockWindow  = 5 * time.Minute
)

// Manager gère l'authentification optionnelle par mot de passe et les cookies de session HMAC.
type Manager struct {
	store          *db.Store
	hmacKey        []byte
	trustedProxies []string
	mu             sync.Mutex
	failedIPs      map[string][]time.Time
}

// NewManager initialise le gestionnaire d'authentification.
func NewManager(store *db.Store, masterKey []byte) *Manager {
	sum := sha256.Sum256(append([]byte("dashdash-session-v1:"), masterKey...))
	return &Manager{
		store:     store,
		hmacKey:   sum[:],
		failedIPs: make(map[string][]time.Time),
	}
}

// SetTrustedProxies configure les IP/CIDR autorisés à transmettre des en-têtes Forward Auth.
func (m *Manager) SetTrustedProxies(proxies []string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.trustedProxies = append([]string(nil), proxies...)
}

func (m *Manager) isTrustedRemote(r *http.Request) bool {
	m.mu.Lock()
	proxies := m.trustedProxies
	m.mu.Unlock()
	return config.IsTrustedProxy(r.RemoteAddr, proxies)
}

func (m *Manager) sessionEpoch() string {
	if m.store == nil {
		return ""
	}
	v, err := m.store.GetSetting("auth_session_epoch")
	if err != nil {
		return ""
	}
	return v
}

func (m *Manager) rotateSessionEpoch() {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	_ = m.store.SetSetting("auth_session_epoch", hex.EncodeToString(b))
}

// IsEnabled indique si l'authentification est activée dans les paramètres.
func (m *Manager) IsEnabled() bool {
	enabled, err := m.store.GetSetting("auth_enabled")
	if err != nil || enabled != "true" {
		return false
	}
	hash, err := m.store.GetSetting("auth_password_hash")
	return err == nil && hash != ""
}

// SetPassword active ou met à jour le mot de passe administrateur.
func (m *Manager) SetPassword(password string) error {
	if len(password) < 8 {
		return errors.New("le mot de passe doit contenir au moins 8 caractères")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	if err := m.store.SetSetting("auth_password_hash", string(hash)); err != nil {
		return err
	}
	m.rotateSessionEpoch()
	return m.store.SetSetting("auth_enabled", "true")
}

// Disable désactive l'authentification.
func (m *Manager) Disable() error {
	return m.store.SetSetting("auth_enabled", "false")
}

// VerifyPassword vérifie un mot de passe avec limitation anti brute-force par IP.
func (m *Manager) VerifyPassword(ip, password string) error {
	if m.isRateLimited(ip) {
		return errors.New("trop de tentatives, réessayez dans quelques minutes")
	}

	hash, err := m.store.GetSetting("auth_password_hash")
	if err != nil || hash == "" {
		return errors.New("authentification non configurée")
	}
	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)); err != nil {
		m.recordFailure(ip)
		return errors.New("mot de passe incorrect")
	}
	m.clearFailures(ip)
	return nil
}

// IssueSession écrit un cookie de session signé HttpOnly.
func (m *Manager) IssueSession(w http.ResponseWriter, r *http.Request) {
	exp := time.Now().Add(sessionTTL).Unix()
	payload := fmt.Sprintf("admin|%d|%s", exp, m.sessionEpoch())
	sig := m.sign(payload)
	token := base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + sig

	isHTTPS := r.TLS != nil || (m.isTrustedRemote(r) && strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"))
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   isHTTPS,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(sessionTTL.Seconds()),
	})
}

// ClearSession supprime le cookie de session.
func (m *Manager) ClearSession(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

// IsAuthenticated vérifie si la requête dispose d'une session valide (ou si l'auth est désactivée).
func (m *Manager) IsAuthenticated(r *http.Request) bool {
	if !m.IsEnabled() {
		return true
	}
	c, err := r.Cookie(cookieName)
	if err != nil || c.Value == "" {
		return false
	}
	parts := strings.Split(c.Value, ".")
	if len(parts) != 2 {
		return false
	}
	rawPayload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return false
	}
	payload := string(rawPayload)
	expectedSig := m.sign(payload)
	if !hmac.Equal([]byte(parts[1]), []byte(expectedSig)) {
		return false
	}
	fields := strings.Split(payload, "|")
	if len(fields) != 2 && len(fields) != 3 {
		return false
	}
	exp, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil {
		return false
	}
	if time.Now().Unix() >= exp {
		return false
	}
	currentEpoch := m.sessionEpoch()
	if currentEpoch != "" {
		if len(fields) != 3 || !hmac.Equal([]byte(fields[2]), []byte(currentEpoch)) {
			return false
		}
	}
	return true
}

// UserIdentity représente l'utilisateur courant et son rôle ("admin" ou "viewer").
type UserIdentity struct {
	Username string
	Role     string // "admin" | "viewer"
	Source   string // "password" | "forward_auth" | "open"
}

// ResolveIdentity détermine l'identité et le rôle à partir du cookie de session ou des headers Forward Auth (Authentik/Authelia/Pocket ID).
func (m *Manager) ResolveIdentity(r *http.Request) (UserIdentity, bool) {
	// 1. Vérifier d'abord Forward Auth / SSO si activé ET la requête provient d'un proxy de confiance
	if faEnabled, _ := m.store.GetSetting("forward_auth_enabled"); faEnabled == "true" && m.isTrustedRemote(r) {
		userHeader, _ := m.store.GetSetting("forward_auth_user_header")
		if strings.TrimSpace(userHeader) == "" {
			userHeader = "Remote-User"
		}
		if username := strings.TrimSpace(r.Header.Get(userHeader)); username != "" {
			role := "viewer"
			adminUsersRaw, _ := m.store.GetSetting("forward_auth_admin_users")
			groupsHeader, _ := m.store.GetSetting("forward_auth_groups_header")
			if strings.TrimSpace(groupsHeader) == "" {
				groupsHeader = "Remote-Groups"
			}
			adminGroupsRaw, _ := m.store.GetSetting("forward_auth_admin_groups")
			userGroups := make(map[string]struct{})
			for _, grp := range strings.Split(r.Header.Get(groupsHeader), ",") {
				gg := strings.ToLower(strings.TrimSpace(grp))
				if gg != "" {
					userGroups[gg] = struct{}{}
				}
			}

			if strings.TrimSpace(adminUsersRaw) == "" && strings.TrimSpace(adminGroupsRaw) == "" {
				// Aucune restriction de liste configurée -> admin par défaut pour ne pas verrouiller l'instance
				role = "admin"
			} else {
				for _, u := range strings.Split(adminUsersRaw, ",") {
					if strings.EqualFold(strings.TrimSpace(u), username) && strings.TrimSpace(u) != "" {
						role = "admin"
						break
					}
				}
				if role != "admin" {
					for _, g := range strings.Split(adminGroupsRaw, ",") {
						gg := strings.ToLower(strings.TrimSpace(g))
						if _, ok := userGroups[gg]; gg != "" && ok {
							role = "admin"
							break
						}
					}
				}
			}
			return UserIdentity{Username: username, Role: role, Source: "forward_auth"}, true
		}
	}

	// 2. Authentification par mot de passe désactivée -> accès ouvert (admin ou viewer si readonly_mode global)
	if !m.IsEnabled() {
		role := "admin"
		if ro, _ := m.store.GetSetting("readonly_mode"); ro == "true" {
			role = "viewer"
		}
		return UserIdentity{Username: "local", Role: role, Source: "open"}, true
	}

	// 3. Session par cookie signé
	if m.IsAuthenticated(r) {
		return UserIdentity{Username: "admin", Role: "admin", Source: "password"}, true
	}
	return UserIdentity{}, false
}

// Middleware protège les endpoints API lorsque l'authentification est activée (password ou Forward Auth).
func (m *Manager) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := m.ResolveIdentity(r)
		if !ok {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"authentication required"}`))
			return
		}
		// Enforcement serveur du rôle viewer : interdit toute modification sauf logout
		if id.Role == "viewer" && isMutatingMethod(r.Method) {
			path := r.URL.Path
			if path != "/api/auth/logout" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":"mode lecture seule (rôle viewer)"}`))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func (m *Manager) sign(payload string) string {
	mac := hmac.New(sha256.New, m.hmacKey)
	_, _ = mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (m *Manager) isRateLimited(ip string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	cutoff := time.Now().Add(-lockWindow)
	var valid []time.Time
	for _, t := range m.failedIPs[ip] {
		if t.After(cutoff) {
			valid = append(valid, t)
		}
	}
	m.failedIPs[ip] = valid
	return len(valid) >= maxAttempts
}

func (m *Manager) recordFailure(ip string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	if len(m.failedIPs) > 100 {
		cutoff := now.Add(-lockWindow)
		for k, times := range m.failedIPs {
			var valid []time.Time
			for _, t := range times {
				if t.After(cutoff) {
					valid = append(valid, t)
				}
			}
			if len(valid) == 0 {
				delete(m.failedIPs, k)
			} else {
				m.failedIPs[k] = valid
			}
		}
	}
	m.failedIPs[ip] = append(m.failedIPs[ip], now)
}

func (m *Manager) clearFailures(ip string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.failedIPs, ip)
}
