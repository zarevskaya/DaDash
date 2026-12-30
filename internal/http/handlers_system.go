package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/crypto"
	"dashdash/internal/widgets"
	"dashdash/internal/widgets/clock"
	"dashdash/internal/widgets/wol"

	"github.com/go-chi/chi/v5"
)

// Version est la version applicative exposée par /api/health (injectable via -ldflags).
var Version = "2.5.4"

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"app":     "dashdash",
		"version": Version,
	})
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	enabled := s.auth.IsEnabled()
	id, ok := s.auth.ResolveIdentity(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_enabled":  enabled,
		"authenticated": ok,
		"username":      id.Username,
		"role":          id.Role,
		"auth_source":   id.Source,
	})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "requête invalide")
		return
	}
	ip := clientIP(r)
	if err := s.auth.VerifyPassword(ip, body.Password); err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	s.auth.IssueSession(w, r)
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, _ *http.Request) {
	s.auth.ClearSession(w)
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
}

func (s *Server) handleGetSettings(w http.ResponseWriter, _ *http.Request) {
	settings, err := s.store.GetAllSettings()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture paramètres")
		return
	}
	settings["default_tz"] = s.cfg.TZ
	alertsURL, _ := s.store.GetSetting("alerts_webhook_url")
	if strings.TrimSpace(alertsURL) != "" {
		settings["alerts_webhook_url_configured"] = "true"
	} else {
		settings["alerts_webhook_url_configured"] = "false"
	}
	alertsTok, _ := s.store.GetSetting("alerts_token")
	if strings.TrimSpace(alertsTok) != "" {
		settings["alerts_token_configured"] = "true"
	} else {
		settings["alerts_token_configured"] = "false"
	}
	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handleUpdateSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title           *string `json:"title"`
		Subtitle        *string `json:"subtitle"`
		Theme           *string `json:"theme"`
		AccentColor     *string `json:"accent_color"`
		TabsEnabled     *bool   `json:"tabs_enabled"`
		BgMode          *string `json:"bg_mode"`
		BgImageURL      *string `json:"bg_image_url"`
		BgBlur          *int    `json:"bg_blur"`
		BgDim           *int    `json:"bg_dim"`
		BgEffect        *string `json:"bg_effect"`
		BgAnimSpeed     *int    `json:"bg_anim_speed"`
		CardHoverEffect *string `json:"card_hover_effect"`
		GlassBlur       *int    `json:"glass_blur"`
		AntiCoilWhine   *bool   `json:"anti_coil_whine"`
		InfobarEnabled  *bool   `json:"infobar_enabled"`
		InfobarConfig   *string `json:"infobar_config"`
		AuthEnabled     *bool   `json:"auth_enabled"`
		NewPassword     *string `json:"new_password"`
		SearchEngine    *string `json:"search_engine"`
		SearchCustomURL *string `json:"search_custom_url"`
		SearchPrefixes  *string `json:"search_prefixes"`
		CustomCSS       *string `json:"custom_css"`
		CardRadius      *int    `json:"card_radius"`
		CardOpacity     *int    `json:"card_opacity"`
		IconBgOpacity   *int    `json:"icon_bg_opacity"`
		AppTileOpacity  *int    `json:"app_tile_opacity"`
		GridGap         *int    `json:"grid_gap"`
		IconGap         *int    `json:"icon_gap"`
		ThemePreset           *string `json:"theme_preset"`
		ReadonlyMode          *bool   `json:"readonly_mode"`
		ForwardAuthEnabled    *bool   `json:"forward_auth_enabled"`
		ForwardAuthUserHeader *string `json:"forward_auth_user_header"`
		ForwardAuthGroupsHdr  *string `json:"forward_auth_groups_header"`
		ForwardAuthAdminUsers *string `json:"forward_auth_admin_users"`
		ForwardAuthAdminGrps  *string `json:"forward_auth_admin_groups"`
		BackupEnabled         *bool   `json:"backup_enabled"`
		BackupIntervalHours   *int    `json:"backup_interval_hours"`
		BackupRetentionDays   *int    `json:"backup_retention_days"`
		AlertsEnabled         *bool   `json:"alerts_enabled"`
		AlertsProvider        *string `json:"alerts_provider"`
		AlertsWebhookURL      *string `json:"alerts_webhook_url"`
		AlertsToken           *string `json:"alerts_token"`
		AlertsChatID          *string `json:"alerts_chat_id"`
		AlertsThreshold       *int    `json:"alerts_threshold"`
		LayoutMode            *string `json:"layout_mode"`
		BentoSizes            *string `json:"bento_sizes"`
		CanvasLayout          *string `json:"canvas_layout"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}

	if body.Title != nil {
		t := strings.TrimSpace(*body.Title)
		if t == "" {
			t = "DaDash"
		}
		_ = s.store.SetSetting("title", t)
	}
	if body.Subtitle != nil {
		_ = s.store.SetSetting("subtitle", strings.TrimSpace(*body.Subtitle))
	}
	if body.Theme != nil {
		switch *body.Theme {
		case "dark", "light", "auto":
			_ = s.store.SetSetting("theme", *body.Theme)
		default:
			writeError(w, http.StatusBadRequest, "theme invalide")
			return
		}
	}
	if body.AccentColor != nil {
		switch *body.AccentColor {
		case "auto", "indigo", "blue", "cyan", "emerald", "amber", "coral", "rose", "violet":
			_ = s.store.SetSetting("accent_color", *body.AccentColor)
		default:
			writeError(w, http.StatusBadRequest, "accent_color invalide")
			return
		}
	}
	if body.TabsEnabled != nil {
		if *body.TabsEnabled {
			_ = s.store.SetSetting("tabs_enabled", "true")
		} else {
			_ = s.store.SetSetting("tabs_enabled", "false")
		}
	}
	if body.BgMode != nil {
		switch *body.BgMode {
		case "orbs", "aurora", "mesh", "stars", "grid", "particles", "nebula", "waves", "matrix", "radar", "sunset", "solid", "image":
			_ = s.store.SetSetting("bg_mode", *body.BgMode)
		}
	}
	if body.BgEffect != nil {
		switch *body.BgEffect {
		case "none", "vignette", "grain", "scanlines", "dots", "glow_frame", "top_spotlight", "crt":
			_ = s.store.SetSetting("bg_effect", *body.BgEffect)
		}
	}
	if body.BgAnimSpeed != nil && *body.BgAnimSpeed >= 20 && *body.BgAnimSpeed <= 200 {
		_ = s.store.SetSetting("bg_anim_speed", strconv.Itoa(*body.BgAnimSpeed))
	}
	if body.CardHoverEffect != nil {
		switch *body.CardHoverEffect {
		case "lift", "glow", "border", "orbit", "none":
			_ = s.store.SetSetting("card_hover_effect", *body.CardHoverEffect)
		}
	}
	if body.BgImageURL != nil {
		raw := strings.TrimSpace(*body.BgImageURL)
		if raw == "" || isValidHTTPURL(raw) || strings.HasPrefix(raw, "/") {
			_ = s.store.SetSetting("bg_image_url", raw)
		}
	}
	if body.BgBlur != nil && *body.BgBlur >= 0 && *body.BgBlur <= 30 {
		_ = s.store.SetSetting("bg_blur", strconv.Itoa(*body.BgBlur))
	}
	if body.BgDim != nil && *body.BgDim >= 0 && *body.BgDim <= 90 {
		_ = s.store.SetSetting("bg_dim", strconv.Itoa(*body.BgDim))
	}
	if body.GlassBlur != nil && *body.GlassBlur >= 0 && *body.GlassBlur <= 32 {
		_ = s.store.SetSetting("glass_blur", strconv.Itoa(*body.GlassBlur))
	}
	if body.AntiCoilWhine != nil {
		if *body.AntiCoilWhine {
			_ = s.store.SetSetting("anti_coil_whine", "true")
		} else {
			_ = s.store.SetSetting("anti_coil_whine", "false")
		}
	}
	if body.InfobarEnabled != nil {
		if *body.InfobarEnabled {
			_ = s.store.SetSetting("infobar_enabled", "true")
		} else {
			_ = s.store.SetSetting("infobar_enabled", "false")
		}
	}
	if body.InfobarConfig != nil {
		_ = s.store.SetSetting("infobar_config", strings.TrimSpace(*body.InfobarConfig))
		s.cache.DeletePrefix("infobar:")
	}
	if body.SearchEngine != nil {
		switch *body.SearchEngine {
		case "duckduckgo", "google", "startpage", "searxng", "custom":
			_ = s.store.SetSetting("search_engine", *body.SearchEngine)
		}
	}
	if body.SearchCustomURL != nil {
		raw := strings.TrimSpace(*body.SearchCustomURL)
		if raw == "" || isValidHTTPURL(strings.ReplaceAll(raw, "{query}", "test")) {
			_ = s.store.SetSetting("search_custom_url", raw)
		}
	}
	if body.SearchPrefixes != nil {
		_ = s.store.SetSetting("search_prefixes", strings.TrimSpace(*body.SearchPrefixes))
	}
	if body.CustomCSS != nil {
		_ = s.store.SetSetting("custom_css", *body.CustomCSS)
	}
	if body.CardRadius != nil && *body.CardRadius >= 0 && *body.CardRadius <= 36 {
		_ = s.store.SetSetting("card_radius", strconv.Itoa(*body.CardRadius))
	}
	if body.CardOpacity != nil && *body.CardOpacity >= 0 && *body.CardOpacity <= 100 {
		_ = s.store.SetSetting("card_opacity", strconv.Itoa(*body.CardOpacity))
	}
	if body.IconBgOpacity != nil && *body.IconBgOpacity >= 0 && *body.IconBgOpacity <= 100 {
		_ = s.store.SetSetting("icon_bg_opacity", strconv.Itoa(*body.IconBgOpacity))
	}
	if body.AppTileOpacity != nil && *body.AppTileOpacity >= 0 && *body.AppTileOpacity <= 100 {
		_ = s.store.SetSetting("app_tile_opacity", strconv.Itoa(*body.AppTileOpacity))
	}
	if body.GridGap != nil && *body.GridGap >= 0 && *body.GridGap <= 24 {
		_ = s.store.SetSetting("grid_gap", strconv.Itoa(*body.GridGap))
	}
	if body.IconGap != nil && *body.IconGap >= 0 && *body.IconGap <= 24 {
		_ = s.store.SetSetting("icon_gap", strconv.Itoa(*body.IconGap))
	}
	if body.ThemePreset != nil {
		switch *body.ThemePreset {
		case "default", "oled", "catppuccin", "espresso", "gruvbox", "nord", "tokyo", "dracula", "rose-pine", "forest":
			_ = s.store.SetSetting("theme_preset", *body.ThemePreset)
		}
	}
	if body.ReadonlyMode != nil {
		if *body.ReadonlyMode {
			_ = s.store.SetSetting("readonly_mode", "true")
		} else {
			_ = s.store.SetSetting("readonly_mode", "false")
		}
	}
	if body.ForwardAuthEnabled != nil {
		if *body.ForwardAuthEnabled {
			_ = s.store.SetSetting("forward_auth_enabled", "true")
		} else {
			_ = s.store.SetSetting("forward_auth_enabled", "false")
		}
	}
	if body.ForwardAuthUserHeader != nil {
		_ = s.store.SetSetting("forward_auth_user_header", strings.TrimSpace(*body.ForwardAuthUserHeader))
	}
	if body.ForwardAuthGroupsHdr != nil {
		_ = s.store.SetSetting("forward_auth_groups_header", strings.TrimSpace(*body.ForwardAuthGroupsHdr))
	}
	if body.ForwardAuthAdminUsers != nil {
		_ = s.store.SetSetting("forward_auth_admin_users", strings.TrimSpace(*body.ForwardAuthAdminUsers))
	}
	if body.ForwardAuthAdminGrps != nil {
		_ = s.store.SetSetting("forward_auth_admin_groups", strings.TrimSpace(*body.ForwardAuthAdminGrps))
	}
	if body.BackupEnabled != nil {
		if *body.BackupEnabled {
			_ = s.store.SetSetting("backup_enabled", "true")
		} else {
			_ = s.store.SetSetting("backup_enabled", "false")
		}
	}
	if body.BackupIntervalHours != nil && *body.BackupIntervalHours >= 1 && *body.BackupIntervalHours <= 720 {
		_ = s.store.SetSetting("backup_interval_hours", strconv.Itoa(*body.BackupIntervalHours))
	}
	if body.BackupRetentionDays != nil && *body.BackupRetentionDays >= 1 && *body.BackupRetentionDays <= 365 {
		_ = s.store.SetSetting("backup_retention_days", strconv.Itoa(*body.BackupRetentionDays))
	}
	if body.AlertsEnabled != nil {
		if *body.AlertsEnabled {
			_ = s.store.SetSetting("alerts_enabled", "true")
		} else {
			_ = s.store.SetSetting("alerts_enabled", "false")
		}
	}
	if body.AlertsProvider != nil {
		p := strings.ToLower(strings.TrimSpace(*body.AlertsProvider))
		switch p {
		case "ntfy", "discord", "gotify", "telegram", "webhook":
			_ = s.store.SetSetting("alerts_provider", p)
		default:
			writeError(w, http.StatusBadRequest, "alerts_provider invalide")
			return
		}
	}
	if body.AlertsWebhookURL != nil {
		rawURL := strings.TrimSpace(*body.AlertsWebhookURL)
		if rawURL != "" {
			encURL, err := s.cipher.Encrypt(rawURL)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "erreur chiffrement URL d'alerte")
				return
			}
			_ = s.store.SetSetting("alerts_webhook_url", encURL)
		}
	}
	if body.AlertsToken != nil {
		rawTok := strings.TrimSpace(*body.AlertsToken)
		if rawTok != "" {
			encTok, err := s.cipher.Encrypt(rawTok)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "erreur chiffrement token d'alerte")
				return
			}
			_ = s.store.SetSetting("alerts_token", encTok)
		}
	}
	if body.AlertsChatID != nil {
		_ = s.store.SetSetting("alerts_chat_id", strings.TrimSpace(*body.AlertsChatID))
	}
	if body.AlertsThreshold != nil && *body.AlertsThreshold >= 1 && *body.AlertsThreshold <= 10 {
		_ = s.store.SetSetting("alerts_threshold", strconv.Itoa(*body.AlertsThreshold))
	}
	if body.LayoutMode != nil {
		switch *body.LayoutMode {
		case "canvas", "bento":
			_ = s.store.SetSetting("layout_mode", *body.LayoutMode)
		default:
			writeError(w, http.StatusBadRequest, "layout_mode invalide")
			return
		}
	}
	if body.BentoSizes != nil {
		_ = s.store.SetSetting("bento_sizes", strings.TrimSpace(*body.BentoSizes))
	}
	if body.CanvasLayout != nil {
		_ = s.store.SetSetting("canvas_layout", strings.TrimSpace(*body.CanvasLayout))
	}

	if body.NewPassword != nil && strings.TrimSpace(*body.NewPassword) != "" {
		if err := s.auth.SetPassword(*body.NewPassword); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		s.auth.IssueSession(w, r)
	} else if body.AuthEnabled != nil {
		if !*body.AuthEnabled {
			_ = s.auth.Disable()
		} else {
			hash, _ := s.store.GetSetting("auth_password_hash")
			if hash == "" {
				writeError(w, http.StatusBadRequest, "définissez un mot de passe pour activer l'authentification")
				return
			}
			_ = s.store.SetSetting("auth_enabled", "true")
			s.auth.IssueSession(w, r)
		}
	}

	s.handleGetSettings(w, r)
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type exportPayload struct {
	Version               int                 `json:"version"`
	Settings              map[string]string   `json:"settings"`
	Tabs                  []TabDTO            `json:"tabs"`
	Widgets               []exportWidget      `json:"widgets"`
	Categories            []exportCategory    `json:"categories"`
	Bookmarks             []exportBookmark    `json:"bookmarks"`
	Integrations          []exportIntegration `json:"integrations,omitempty"`
	IntegrationsEncrypted bool                `json:"integrations_encrypted,omitempty"`
	Passphrase            string              `json:"passphrase,omitempty"`
}

type exportIntegration struct {
	ID              string `json:"id"`
	Type            string `json:"type"`
	Name            string `json:"name"`
	BaseURL         string `json:"base_url"`
	AuthType        string `json:"auth_type"`
	AuthHeader      string `json:"auth_header"`
	AuthPrefix      string `json:"auth_prefix"`
	EncryptedSecret string `json:"encrypted_secret,omitempty"`
	PortableSecret  string `json:"portable_secret,omitempty"`
	CacheTTLSec     int    `json:"cache_ttl_sec"`
	SkipTLSVerify   bool   `json:"skip_tls_verify"`
}

type exportWidget struct {
	ID            string         `json:"id"`
	TabID         string         `json:"tab_id"`
	Type          string         `json:"type"`
	Title         string         `json:"title"`
	IntegrationID *string        `json:"integration_id,omitempty"`
	Config        map[string]any `json:"config"`
	Position      int            `json:"position"`
	ColSpan       int            `json:"col_span"`
	RowSpan       int            `json:"row_span"`
	GridX         int            `json:"grid_x"`
	GridY         int            `json:"grid_y"`
	Enabled       bool           `json:"enabled"`
}

type exportCategory struct {
	ID       string `json:"id"`
	WidgetID string `json:"widget_id"`
	Name     string `json:"name"`
	Position int    `json:"position"`
}

type exportBookmark struct {
	ID           string `json:"id"`
	WidgetID     string `json:"widget_id,omitempty"`
	CategoryID   string `json:"category_id"`
	Name         string `json:"name"`
	URL          string `json:"url"`
	IconOverride string `json:"icon_override"`
	PingEnabled  bool   `json:"ping_enabled"`
	Position     int    `json:"position"`
}

// handleExportConfig exporte la configuration (avec intégrations chiffrées si ?include_integrations=true).
func (s *Server) handleExportConfig(w http.ResponseWriter, r *http.Request) {
	settings, err := s.store.GetAllSettings()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur export settings")
		return
	}
	delete(settings, "auth_enabled")
	includeInts := r.URL.Query().Get("include_integrations") == "true"

	out := exportPayload{
		Version:    3,
		Settings:   settings,
		Tabs:       []TabDTO{},
		Widgets:    []exportWidget{},
		Categories: []exportCategory{},
		Bookmarks:  []exportBookmark{},
	}

	if includeInts {
		passphrase := strings.TrimSpace(r.Header.Get("X-Export-Passphrase"))
		if passphrase != "" {
			out.IntegrationsEncrypted = true
		}
		iRows, err := s.store.DB.Query(`SELECT id, type, name, base_url, auth_type, auth_header, auth_prefix, encrypted_secret, cache_ttl_sec, skip_tls_verify FROM integrations ORDER BY name ASC`)
		if err == nil {
			defer iRows.Close()
			for iRows.Next() {
				var ei exportIntegration
				var skip int
				if err := iRows.Scan(&ei.ID, &ei.Type, &ei.Name, &ei.BaseURL, &ei.AuthType, &ei.AuthHeader, &ei.AuthPrefix, &ei.EncryptedSecret, &ei.CacheTTLSec, &skip); err == nil {
					ei.SkipTLSVerify = skip == 1
					if passphrase != "" && ei.EncryptedSecret != "" {
						plain, decErr := s.cipher.Decrypt(ei.EncryptedSecret)
						if decErr == nil {
							if encPort, encErr := crypto.EncryptWithPassphrase(plain, passphrase); encErr == nil {
								ei.PortableSecret = encPort
								ei.EncryptedSecret = ""
							}
						}
					}
					out.Integrations = append(out.Integrations, ei)
				}
			}
		}
	}

	tRows, err := s.store.DB.Query(`SELECT id, name, icon, position FROM tabs ORDER BY position ASC`)
	if err == nil {
		defer tRows.Close()
		for tRows.Next() {
			var td TabDTO
			if err := tRows.Scan(&td.ID, &td.Name, &td.Icon, &td.Position); err == nil {
				out.Tabs = append(out.Tabs, td)
			}
		}
	}

	wRows, err := s.store.DB.Query(`SELECT id, tab_id, type, title, integration_id, config_json, position, col_span, row_span, grid_x, grid_y, enabled FROM widgets ORDER BY position ASC`)
	if err == nil {
		defer wRows.Close()
		for wRows.Next() {
			var ew exportWidget
			var intID sql.NullString
			var cfgRaw string
			var en int
			if err := wRows.Scan(&ew.ID, &ew.TabID, &ew.Type, &ew.Title, &intID, &cfgRaw, &ew.Position, &ew.ColSpan, &ew.RowSpan, &ew.GridX, &ew.GridY, &en); err == nil {
				if intID.Valid {
					v := intID.String
					ew.IntegrationID = &v
				}
				ew.Config = map[string]any{}
				_ = json.Unmarshal([]byte(cfgRaw), &ew.Config)
				ew.Enabled = en == 1
				out.Widgets = append(out.Widgets, ew)
			}
		}
	}

	cRows, err := s.store.DB.Query(`SELECT id, widget_id, name, position FROM bookmark_categories ORDER BY position ASC`)
	if err == nil {
		defer cRows.Close()
		for cRows.Next() {
			var ec exportCategory
			if err := cRows.Scan(&ec.ID, &ec.WidgetID, &ec.Name, &ec.Position); err == nil {
				out.Categories = append(out.Categories, ec)
			}
		}
	}

	bRows, err := s.store.DB.Query(`SELECT id, COALESCE(widget_id, ''), COALESCE(category_id, ''), name, url, icon_override, ping_enabled, position FROM bookmarks ORDER BY position ASC`)
	if err == nil {
		defer bRows.Close()
		for bRows.Next() {
			var eb exportBookmark
			var p int
			if err := bRows.Scan(&eb.ID, &eb.WidgetID, &eb.CategoryID, &eb.Name, &eb.URL, &eb.IconOverride, &p, &eb.Position); err == nil {
				eb.PingEnabled = p == 1
				out.Bookmarks = append(out.Bookmarks, eb)
			}
		}
	}

	w.Header().Set("Content-Disposition", `attachment; filename="dashdash-config.json"`)
	writeJSON(w, http.StatusOK, out)
}

// handleBackupDB permet de télécharger une sauvegarde cohérente SQLite (VACUUM INTO, compatible WAL).
func (s *Server) handleBackupDB(w http.ResponseWriter, r *http.Request) {
	tmpFile, err := os.CreateTemp("", "dashdash-backup-*.db")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "impossible de créer le fichier temporaire")
		return
	}
	tmpPath := tmpFile.Name()
	_ = tmpFile.Close()
	_ = os.Remove(tmpPath)
	defer func() { _ = os.Remove(tmpPath) }()

	if _, err := s.store.DB.Exec(`VACUUM INTO ?`, tmpPath); err != nil {
		writeError(w, http.StatusInternalServerError, "impossible de sauvegarder la base SQLite")
		return
	}
	filename := "dashdash-backup-" + time.Now().Format("20060102-150405") + ".db"
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	http.ServeFile(w, r, tmpPath)
}

func (s *Server) handleListBackups(w http.ResponseWriter, _ *http.Request) {
	items, err := s.backups.List()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture sauvegardes")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateBackup(w http.ResponseWriter, _ *http.Request) {
	info, err := s.backups.Create()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	retentionDays := 14
	if raw, _ := s.store.GetSetting("backup_retention_days"); raw != "" {
		if v, convErr := strconv.Atoi(raw); convErr == nil && v >= 1 {
			retentionDays = v
		}
	}
	s.backups.Prune(retentionDays)
	writeJSON(w, http.StatusCreated, info)
}

func (s *Server) handleDownloadBackup(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	full, ok := s.backups.ResolvePath(name)
	if !ok {
		writeError(w, http.StatusBadRequest, "nom de sauvegarde invalide")
		return
	}
	data, err := os.ReadFile(full)
	if err != nil {
		writeError(w, http.StatusNotFound, "sauvegarde introuvable")
		return
	}
	safeName := filepath.Base(full)
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+safeName+`"`)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleRestoreBackup(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	safety, err := s.backups.Restore(name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.cache.DeletePrefix("widget:")
	writeJSON(w, http.StatusOK, map[string]any{
		"restored":      true,
		"source":        filepath.Base(name),
		"safety_backup": safety.Name,
		"restart_hint":  "Redémarrez le conteneur DaDash pour recharger proprement la base restaurée.",
	})
}

// handleImportConfig restaure les widgets, favoris et préférences depuis un JSON exporté.
func (s *Server) handleImportConfig(w http.ResponseWriter, r *http.Request) {
	var in exportPayload
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "fichier JSON invalide")
		return
	}

	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()

	allowedSettings := map[string]bool{
		"title": true, "subtitle": true, "theme": true, "accent_color": true, "tabs_enabled": true,
		"bg_mode": true, "bg_image_url": true, "bg_blur": true, "bg_dim": true, "glass_blur": true,
		"infobar_enabled": true, "infobar_config": true,
		"search_engine": true, "search_custom_url": true, "search_prefixes": true,
		"custom_css": true, "card_radius": true, "card_opacity": true, "icon_bg_opacity": true, "app_tile_opacity": true, "grid_gap": true, "icon_gap": true, "theme_preset": true, "readonly_mode": true,
		"bg_effect": true, "bg_anim_speed": true, "card_hover_effect": true,
		"layout_mode": true, "bento_sizes": true, "canvas_layout": true,
	}
	for k, v := range in.Settings {
		if allowedSettings[k] {
			_, _ = tx.Exec(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, k, v)
		}
	}

	// Restaure les intégrations chiffrées (portable_secret déchiffré par phrase de passe ou encrypted_secret local)
	importPass := strings.TrimSpace(in.Passphrase)
	if importPass == "" {
		importPass = strings.TrimSpace(r.Header.Get("X-Export-Passphrase"))
	}
	for _, ei := range in.Integrations {
		skip := 0
		if ei.SkipTLSVerify {
			skip = 1
		}
		encSecret := ei.EncryptedSecret
		if ei.PortableSecret != "" {
			plain, decErr := crypto.DecryptWithPassphrase(ei.PortableSecret, importPass)
			if decErr != nil {
				writeError(w, http.StatusBadRequest, decErr.Error())
				return
			}
			reEnc, encErr := s.cipher.Encrypt(plain)
			if encErr != nil {
				writeError(w, http.StatusInternalServerError, "erreur rechiffrement secret")
				return
			}
			encSecret = reEnc
		}
		_, _ = tx.Exec(`
			INSERT INTO integrations (id, type, name, base_url, auth_type, auth_header, auth_prefix, encrypted_secret, cache_ttl_sec, skip_tls_verify)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET name = excluded.name, base_url = excluded.base_url, auth_type = excluded.auth_type,
			auth_header = excluded.auth_header, auth_prefix = excluded.auth_prefix, encrypted_secret = excluded.encrypted_secret,
			cache_ttl_sec = excluded.cache_ttl_sec, skip_tls_verify = excluded.skip_tls_verify
		`, ei.ID, ei.Type, ei.Name, ei.BaseURL, ei.AuthType, ei.AuthHeader, ei.AuthPrefix, encSecret, ei.CacheTTLSec, skip)
	}

	if len(in.Tabs) > 0 {
		if _, err := tx.Exec(`DELETE FROM tabs`); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur reset tabs")
			return
		}
		for _, td := range in.Tabs {
			if td.Icon == "" {
				td.Icon = "layout-grid"
			}
			if _, err := tx.Exec(`INSERT INTO tabs (id, name, icon, position) VALUES (?, ?, ?, ?)`, td.ID, td.Name, td.Icon, td.Position); err != nil {
				writeError(w, http.StatusInternalServerError, "erreur import tab")
				return
			}
		}
	}

	if _, err := tx.Exec(`DELETE FROM bookmarks`); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur reset bookmarks")
		return
	}
	if _, err := tx.Exec(`DELETE FROM bookmark_categories`); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur reset categories")
		return
	}
	if _, err := tx.Exec(`DELETE FROM widgets`); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur reset widgets")
		return
	}

	for _, ew := range in.Widgets {
		cfgBytes, _ := json.Marshal(ew.Config)
		en := 0
		if ew.Enabled {
			en = 1
		}
		// Ne conserve integration_id que si l'intégration existe dans cette base
		var validIntID any = nil
		if ew.IntegrationID != nil && *ew.IntegrationID != "" {
			var exists int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM integrations WHERE id = ?`, *ew.IntegrationID).Scan(&exists); err == nil && exists > 0 {
				validIntID = *ew.IntegrationID
			}
		}
		tabID := ew.TabID
		if tabID == "" {
			tabID = "tab-default"
		}
		_, err := tx.Exec(`
			INSERT INTO widgets (id, tab_id, type, title, integration_id, config_json, position, col_span, row_span, grid_x, grid_y, enabled)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, ew.ID, tabID, ew.Type, ew.Title, validIntID, string(cfgBytes), ew.Position, ew.ColSpan, ew.RowSpan, ew.GridX, ew.GridY, en)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "erreur import widget")
			return
		}
	}

	catWidgetMap := make(map[string]string, len(in.Categories))
	for _, ec := range in.Categories {
		catWidgetMap[ec.ID] = ec.WidgetID
		_, err := tx.Exec(`INSERT INTO bookmark_categories (id, widget_id, name, position) VALUES (?, ?, ?, ?)`,
			ec.ID, ec.WidgetID, ec.Name, ec.Position)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "erreur import catégorie")
			return
		}
	}

	for _, eb := range in.Bookmarks {
		p := 0
		if eb.PingEnabled {
			p = 1
		}
		wID := eb.WidgetID
		if wID == "" {
			wID = catWidgetMap[eb.CategoryID]
		}
		var catVal any
		if eb.CategoryID != "" {
			catVal = eb.CategoryID
		}
		_, err := tx.Exec(`INSERT INTO bookmarks (id, widget_id, category_id, name, url, icon_override, ping_enabled, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			eb.ID, wID, catVal, eb.Name, eb.URL, eb.IconOverride, p, eb.Position)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "erreur import favori")
			return
		}
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit import")
		return
	}

	s.cache.DeletePrefix("widget:")
	writeJSON(w, http.StatusOK, map[string]any{"imported": true})
}

func (s *Server) handleWakeOnLAN(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MAC       string `json:"mac"`
		Broadcast string `json:"broadcast"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	if err := wol.SendMagicPacket(body.MAC, body.Broadcast); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sent": true})
}

// handleInfobarData retourne les données condensées (météo, fuseau, sysinfo) pour la barre supérieure.
func (s *Server) handleInfobarData(w http.ResponseWriter, r *http.Request) {
	rawCfg, _ := s.store.GetSetting("infobar_config")
	var cfg struct {
		ShowClock    bool   `json:"show_clock"`
		ShowDate     bool   `json:"show_date"`
		ClockTZ      string `json:"clock_tz"`
		ShowWeather  bool   `json:"show_weather"`
		WeatherCity  string `json:"weather_city"`
		WeatherUnit  string `json:"weather_unit"`
		ShowSysinfo  bool   `json:"show_sysinfo"`
	}
	_ = json.Unmarshal([]byte(rawCfg), &cfg)

	out := map[string]any{
		"tz": clock.ResolveTimezone(cfg.ClockTZ, cfg.ClockTZ, s.cfg.TZ),
	}

	if cfg.ShowWeather {
		city := strings.TrimSpace(cfg.WeatherCity)
		if city == "" {
			city = "Paris"
		}
		unit := cfg.WeatherUnit
		if unit != "fahrenheit" {
			unit = "celsius"
		}
		if provider, ok := s.registry.Get("weather"); ok {
			key := "infobar:weather:" + strings.ToLower(city) + ":" + unit
			res, err := s.cache.GetOrFetch(key, 15*time.Minute, false, func() (any, error) {
				ctx, cancel := context.WithTimeout(r.Context(), s.cfg.RequestTimeout)
				defer cancel()
				return provider.FetchData(ctx, widgets.FetchRequest{
					Config: map[string]any{"city": city, "unit": unit},
				})
			})
			if err == nil && res != nil {
				out["weather"] = res.Value
			}
		}
	}

	if cfg.ShowSysinfo {
		if provider, ok := s.registry.Get("sysinfo"); ok {
			res, err := s.cache.GetOrFetch("infobar:sysinfo", 10*time.Second, false, func() (any, error) {
				ctx, cancel := context.WithTimeout(r.Context(), s.cfg.RequestTimeout)
				defer cancel()
				return provider.FetchData(ctx, widgets.FetchRequest{Config: map[string]any{}})
			})
			if err == nil && res != nil {
				out["sysinfo"] = res.Value
			}
		}
	}

	writeJSON(w, http.StatusOK, out)
}
