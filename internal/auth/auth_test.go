package auth

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"dashdash/internal/db"
)

func newTestAuthManager(t *testing.T) (*Manager, *db.Store) {
	t.Helper()
	store, err := db.Open(filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return NewManager(store, []byte("0123456789abcdef0123456789abcdef")), store
}

func TestPasswordSessionRevokedOnChange(t *testing.T) {
	mgr, _ := newTestAuthManager(t)
	if err := mgr.SetPassword("initial-pass-123"); err != nil {
		t.Fatal(err)
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = "192.0.2.10:12345"
	mgr.IssueSession(rec, req)

	cookies := rec.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatal("expected session cookie")
	}

	authedReq := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	authedReq.AddCookie(cookies[0])
	if !mgr.IsAuthenticated(authedReq) {
		t.Fatal("expected cookie to be valid before password rotation")
	}

	if err := mgr.SetPassword("rotated-pass-456"); err != nil {
		t.Fatal(err)
	}
	if mgr.IsAuthenticated(authedReq) {
		t.Fatal("expected old cookie to be revoked after password change")
	}
}

func TestForwardAuthRequiresTrustedProxyAndExactGroup(t *testing.T) {
	mgr, store := newTestAuthManager(t)
	_ = store.SetSetting("forward_auth_enabled", "true")
	_ = store.SetSetting("forward_auth_admin_groups", "admins")
	if err := mgr.SetPassword("strong-pass-123"); err != nil {
		t.Fatal(err)
	}
	mgr.SetTrustedProxies([]string{"10.0.0.1", "172.16.0.0/12"})

	// Untrusted source spoofing Remote-User must be rejected.
	spoof := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	spoof.RemoteAddr = "203.0.113.5:9999"
	spoof.Header.Set("Remote-User", "attacker")
	spoof.Header.Set("Remote-Groups", "admins")
	if _, ok := mgr.ResolveIdentity(spoof); ok {
		t.Fatal("untrusted IP must not be allowed to spoof Forward Auth")
	}

	// Trusted proxy with substring-only group ("not-admins") must get viewer, not admin.
	viewerReq := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	viewerReq.RemoteAddr = "172.18.0.5:4321"
	viewerReq.Header.Set("Remote-User", "alice")
	viewerReq.Header.Set("Remote-Groups", "users, not-admins")
	id, ok := mgr.ResolveIdentity(viewerReq)
	if !ok || id.Role != "viewer" {
		t.Fatalf("expected viewer for non-matching group, got ok=%v role=%q", ok, id.Role)
	}

	// Trusted proxy with exact group match gets admin.
	adminReq := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	adminReq.RemoteAddr = "10.0.0.1:4321"
	adminReq.Header.Set("Remote-User", "bob")
	adminReq.Header.Set("Remote-Groups", "users, admins")
	id, ok = mgr.ResolveIdentity(adminReq)
	if !ok || id.Role != "admin" {
		t.Fatalf("expected admin for exact group match, got ok=%v role=%q", ok, id.Role)
	}
}

func TestReadonlyModeBlocksSettingsMutation(t *testing.T) {
	mgr, store := newTestAuthManager(t)
	_ = store.SetSetting("readonly_mode", "true")

	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := mgr.Middleware(next)

	req := httptest.NewRequest(http.MethodPut, "/api/settings", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 in readonly_mode for PUT /api/settings, got %d", rec.Code)
	}
}
