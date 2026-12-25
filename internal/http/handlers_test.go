package httpapi

import (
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
