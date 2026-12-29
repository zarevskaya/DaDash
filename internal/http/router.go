package httpapi

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"net/url"
	"strings"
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

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Server regroupe les dépendances HTTP de l'API et du frontend embarqué.
type Server struct {
	cfg      *config.Config
	store    *db.Store
	cipher   *crypto.Cipher
	auth     *auth.Manager
	cache    *cache.Memory
	icons    *icons.Proxy
	backups  *backup.Manager
	health   *healthcheck.Monitor
	registry *widgets.Registry
	webFS    fs.FS
}

// NewServer construit le routeur complet de l'application.
func NewServer(
	cfg *config.Config,
	store *db.Store,
	cipher *crypto.Cipher,
	authMgr *auth.Manager,
	memCache *cache.Memory,
	iconProxy *icons.Proxy,
	backupMgr *backup.Manager,
	healthMon *healthcheck.Monitor,
	registry *widgets.Registry,
	webFS fs.FS,
) http.Handler {
	s := &Server{
		cfg:      cfg,
		store:    store,
		cipher:   cipher,
		auth:     authMgr,
		cache:    memCache,
		icons:    iconProxy,
		backups:  backupMgr,
		health:   healthMon,
		registry: registry,
		webFS:    webFS,
	}

	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(trustedRealIP(cfg.TrustedProxies))
	r.Use(middleware.Recoverer)
	r.Use(securityHeaders)
	r.Use(csrfOriginCheck(cfg.TrustedProxies))

	// Endpoints publics
	r.Get("/api/health", s.handleHealth)
	r.Head("/api/health", s.handleHealth)
	r.Get("/api/auth/status", s.handleAuthStatus)
	r.Post("/api/auth/login", s.handleAuthLogin)
	r.Post("/api/auth/logout", s.handleAuthLogout)

	// Endpoints protégés (actifs uniquement si auth_enabled = true)
	r.Group(func(pr chi.Router) {
		pr.Use(s.auth.Middleware)

		pr.Get("/api/settings", s.handleGetSettings)
		pr.Put("/api/settings", s.handleUpdateSettings)
		pr.Get("/api/infobar/data", s.handleInfobarData)
		pr.Get("/api/config/export", s.handleExportConfig)
		pr.Post("/api/config/import", s.handleImportConfig)
		pr.Get("/api/system/backup", s.handleBackupDB)
		pr.Get("/api/system/backups", s.handleListBackups)
		pr.Post("/api/system/backups", s.handleCreateBackup)
		pr.Get("/api/system/backups/{name}", s.handleDownloadBackup)
		pr.Post("/api/system/backups/{name}/restore", s.handleRestoreBackup)

		pr.Get("/api/tabs", s.handleListTabs)
		pr.Post("/api/tabs", s.handleCreateTab)
		pr.Put("/api/tabs/reorder", s.handleReorderTabs)
		pr.Put("/api/tabs/{id}", s.handleUpdateTab)
		pr.Delete("/api/tabs/{id}", s.handleDeleteTab)

		pr.Get("/api/presets", s.handleListPresets)
		pr.Get("/api/widgets/catalog", s.handleWidgetCatalog)
		pr.Get("/api/widgets", s.handleListWidgets)
		pr.Post("/api/widgets", s.handleCreateWidget)
		pr.Put("/api/widgets/reorder", s.handleReorderWidgets)
		pr.Put("/api/widgets/layout", s.handleSaveLayout)
		pr.Put("/api/widgets/{id}", s.handleUpdateWidget)
		pr.Post("/api/widgets/{id}/duplicate", s.handleDuplicateWidget)
		pr.Delete("/api/widgets/{id}", s.handleDeleteWidget)
		pr.Get("/api/widgets/{id}/data", s.handleWidgetData)
		pr.Post("/api/widgets/{id}/action", s.handleWidgetAction)
		pr.Post("/api/actions/execute", s.handleExecuteAction)
		pr.Post("/api/docker/containers/{id}/{action}", s.handleDockerAction)
		pr.Get("/api/docker/containers/{id}/logs", s.handleDockerLogs)

		pr.Get("/api/integrations", s.handleListIntegrations)
		pr.Post("/api/integrations", s.handleCreateIntegration)
		pr.Post("/api/integrations/test", s.handleTestIntegration)
		pr.Post("/api/integrations/test-all", s.handleTestAllIntegrations)
		pr.Put("/api/integrations/{id}", s.handleUpdateIntegration)
		pr.Delete("/api/integrations/{id}", s.handleDeleteIntegration)

		pr.Post("/api/bookmark-categories", s.handleCreateCategory)
		pr.Put("/api/bookmark-categories/reorder", s.handleReorderCategories)
		pr.Put("/api/bookmark-categories/{id}", s.handleUpdateCategory)
		pr.Delete("/api/bookmark-categories/{id}", s.handleDeleteCategory)

		pr.Get("/api/bookmarks/all", s.handleListAllBookmarks)
		pr.Post("/api/bookmarks", s.handleCreateBookmark)
		pr.Put("/api/bookmarks/reorder", s.handleReorderBookmarks)
		pr.Put("/api/bookmarks/{id}", s.handleUpdateBookmark)
		pr.Delete("/api/bookmarks/{id}", s.handleDeleteBookmark)
		pr.Get("/api/services/health", s.handleServicesHealth)
		pr.Get("/api/services/health/history", s.handleServicesHealthHistory)
		pr.Post("/api/services/health/refresh", s.handleServicesHealthRefresh)
		pr.Post("/api/alerts/test", s.handleTestAlert)

		pr.Post("/api/wol", s.handleWakeOnLAN)

		pr.Get("/api/icons", s.handleListIcons)
		pr.Get("/api/icons/{name}", s.handleGetIcon)
		pr.Post("/api/icons/upload", s.handleUploadIcon)
		pr.Delete("/api/icons/{name}", s.handleDeleteIcon)
	})

	// Frontend statique embarqué
	fileServer := http.FileServer(http.FS(s.webFS))
	spaHandler := func(w http.ResponseWriter, req *http.Request) {
		if strings.HasPrefix(req.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "endpoint introuvable")
			return
		}
		path := strings.TrimPrefix(req.URL.Path, "/")
		if path == "" {
			path = "index.html"
		}
		if _, err := fs.Stat(s.webFS, path); err != nil {
			req.URL.Path = "/"
		}
		fileServer.ServeHTTP(w, req)
	}
	r.Get("/*", spaHandler)
	r.Head("/*", spaHandler)

	return r
}

func trustedRealIP(trusted []string) func(http.Handler) http.Handler {
	realIP := middleware.RealIP
	return func(next http.Handler) http.Handler {
		wrapped := realIP(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if config.IsTrustedProxy(r.RemoteAddr, trusted) {
				wrapped.ServeHTTP(w, r)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func csrfOriginCheck(trusted []string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.Method {
			case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
				if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
					u, err := url.Parse(origin)
					if err != nil || u.Host == "" {
						writeError(w, http.StatusForbidden, "origine invalide")
						return
					}
					expectedHost := r.Host
					if config.IsTrustedProxy(r.RemoteAddr, trusted) {
						if fh := strings.TrimSpace(r.Header.Get("X-Forwarded-Host")); fh != "" {
							expectedHost = strings.TrimSpace(strings.Split(fh, ",")[0])
						}
					}
					if !strings.EqualFold(u.Host, expectedHost) {
						writeError(w, http.StatusForbidden, "requête cross-origin refusée (CSRF)")
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{
		"error": msg,
		"time":  time.Now().UTC().Format(time.RFC3339),
	})
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	return dec.Decode(dst)
}
