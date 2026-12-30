package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"dashdash/internal/auth"
	"dashdash/internal/backup"
	"dashdash/internal/cache"
	"dashdash/internal/config"
	"dashdash/internal/crypto"
	"dashdash/internal/db"
	"dashdash/internal/healthcheck"
	"dashdash/internal/icons"
	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

func newTestHandler(t *testing.T) http.Handler {
	t.Helper()
	dir := t.TempDir()
	cfg := &config.Config{
		Port:           "0",
		DataDir:        dir,
		DBPath:         filepath.Join(dir, "test.db"),
		IconsDir:       filepath.Join(dir, "icons"),
		TZ:             "Europe/Paris",
		RequestTimeout: 3 * time.Second,
	}
	cipher, err := crypto.New("", dir)
	if err != nil {
		t.Fatal(err)
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })

	iconProxy, err := icons.NewProxy(cfg.IconsDir)
	if err != nil {
		t.Fatal(err)
	}
	memCache := cache.New()
	authMgr := auth.NewManager(store, cipher.KeyBytes())
	backupMgr := backup.NewManager(store, cfg.DBPath, dir)
	healthMon := healthcheck.NewMonitor(store)
	reg := widgets.NewRegistry()
	reg.Register(customapi.New())
	webFS := fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<html><body>ok</body></html>")},
	}
	return NewServer(cfg, store, cipher, authMgr, memCache, iconProxy, backupMgr, healthMon, reg, webFS)
}

func TestCoreEndpoints(t *testing.T) {
	h := newTestHandler(t)

	cases := []struct {
		method string
		path   string
		want   int
	}{
		{http.MethodGet, "/api/health", http.StatusOK},
		{http.MethodGet, "/api/auth/status", http.StatusOK},
		{http.MethodGet, "/api/services/health", http.StatusOK},
		{http.MethodGet, "/api/services/health/history?hours=24", http.StatusOK},
		{http.MethodGet, "/api/widgets/catalog", http.StatusOK},
		{http.MethodGet, "/api/presets", http.StatusOK},
	}

	for _, tc := range cases {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("got status %d, want %d (body=%s)", rec.Code, tc.want, rec.Body.String())
			}
			var js any
			if err := json.Unmarshal(rec.Body.Bytes(), &js); err != nil {
				t.Fatalf("invalid JSON response: %v (body=%s)", err, rec.Body.String())
			}
		})
	}
}

func TestPresetsNonEmpty(t *testing.T) {
	h := newTestHandler(t)
	req := httptest.NewRequest(http.MethodGet, "/api/presets", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	var list []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) < 40 {
		t.Fatalf("expected >= 40 presets, got %d", len(list))
	}
}

func TestHealthVersionAndThemeAutoSetting(t *testing.T) {
	h := newTestHandler(t)

	// /api/health exposes Version
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("health status = %d", rec.Code)
	}
	var health map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &health); err != nil {
		t.Fatal(err)
	}
	if health["version"] != Version {
		t.Fatalf("health version = %v, want %q", health["version"], Version)
	}

	// PUT /api/settings accepts theme="auto" and anti_coil_whine=true
	payload := []byte(`{"theme":"auto","anti_coil_whine":true}`)
	putReq := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(payload))
	putReq.Header.Set("Content-Type", "application/json")
	putRec := httptest.NewRecorder()
	h.ServeHTTP(putRec, putReq)
	if putRec.Code != http.StatusOK {
		t.Fatalf("update settings status = %d (body=%s)", putRec.Code, putRec.Body.String())
	}
	var updated map[string]string
	if err := json.Unmarshal(putRec.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	if updated["theme"] != "auto" {
		t.Fatalf("updated theme = %q, want %q", updated["theme"], "auto")
	}
	if updated["anti_coil_whine"] != "true" {
		t.Fatalf("updated anti_coil_whine = %q, want %q", updated["anti_coil_whine"], "true")
	}
}

func TestThemePresetsAndAccentAutoSetting(t *testing.T) {
	h := newTestHandler(t)

	// New presets and accent_color="auto" / new accents are accepted
	for _, tc := range []struct {
		preset string
		accent string
	}{
		{"espresso", "auto"},
		{"gruvbox", "coral"},
		{"forest", "blue"},
		{"catppuccin", "indigo"},
	} {
		payload := []byte(`{"theme_preset":"` + tc.preset + `","accent_color":"` + tc.accent + `"}`)
		req := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("preset=%s accent=%s: status=%d body=%s", tc.preset, tc.accent, rec.Code, rec.Body.String())
		}
		var updated map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &updated); err != nil {
			t.Fatal(err)
		}
		if updated["theme_preset"] != tc.preset || updated["accent_color"] != tc.accent {
			t.Fatalf("got preset=%q accent=%q, want %q / %q", updated["theme_preset"], updated["accent_color"], tc.preset, tc.accent)
		}
	}

	// Invalid accent_color returns 400
	badReq := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader([]byte(`{"accent_color":"invalid-color"}`)))
	badReq.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	h.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid accent status = %d, want 400", badRec.Code)
	}
}
