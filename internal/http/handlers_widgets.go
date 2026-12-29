package httpapi

import (
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/crypto"
	"dashdash/internal/widgets"
	"dashdash/internal/widgets/dns"
	"dashdash/internal/widgets/docker"
	"dashdash/internal/widgets/downloads"

	"github.com/go-chi/chi/v5"
)

type WidgetDTO struct {
	ID            string         `json:"id"`
	TabID         string         `json:"tab_id"`
	Type          string         `json:"type"`
	Title         string         `json:"title"`
	IntegrationID *string        `json:"integration_id"`
	Config        map[string]any `json:"config"`
	Position      int            `json:"position"`
	ColSpan       int            `json:"col_span"`
	RowSpan       int            `json:"row_span"`
	GridX         int            `json:"grid_x"`
	GridY         int            `json:"grid_y"`
	Enabled       bool           `json:"enabled"`
}

func (s *Server) handleWidgetCatalog(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.registry.Catalog())
}

func (s *Server) handleListWidgets(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.DB.Query(`
		SELECT id, tab_id, type, title, integration_id, config_json, position, col_span, row_span, grid_x, grid_y, enabled
		FROM widgets ORDER BY position ASC, created_at ASC
	`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture widgets")
		return
	}
	defer rows.Close()

	list := make([]WidgetDTO, 0)
	for rows.Next() {
		var dto WidgetDTO
		var intID sql.NullString
		var cfgRaw string
		var enabledInt int
		if err := rows.Scan(&dto.ID, &dto.TabID, &dto.Type, &dto.Title, &intID, &cfgRaw, &dto.Position, &dto.ColSpan, &dto.RowSpan, &dto.GridX, &dto.GridY, &enabledInt); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur scan widget")
			return
		}
		if dto.TabID == "" {
			dto.TabID = "tab-default"
		}
		if intID.Valid {
			v := intID.String
			dto.IntegrationID = &v
		}
		dto.Config = map[string]any{}
		_ = json.Unmarshal([]byte(cfgRaw), &dto.Config)
		dto.Enabled = enabledInt == 1
		list = append(list, dto)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateWidget(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TabID         string         `json:"tab_id"`
		Type          string         `json:"type"`
		Title         string         `json:"title"`
		IntegrationID *string        `json:"integration_id"`
		Config        map[string]any `json:"config"`
		ColSpan       int            `json:"col_span"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	provider, ok := s.registry.Get(body.Type)
	if !ok {
		writeError(w, http.StatusBadRequest, "type de widget inconnu")
		return
	}

	tabID := strings.TrimSpace(body.TabID)
	if tabID == "" {
		_ = s.store.DB.QueryRow(`SELECT id FROM tabs ORDER BY position ASC LIMIT 1`).Scan(&tabID)
		if tabID == "" {
			tabID = "tab-default"
		}
	}

	meta := provider.Metadata()
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = meta.Name
	}
	colSpan := body.ColSpan
	if colSpan < 1 || colSpan > 12 {
		colSpan = meta.DefaultColSpan
	}
	cfg := provider.DefaultConfig()
	for k, v := range body.Config {
		cfg[k] = v
	}
	cfgBytes, _ := json.Marshal(cfg)

	var maxPos int
	_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM widgets`).Scan(&maxPos)

	id := crypto.NewID()
	var intID any = nil
	if body.IntegrationID != nil && strings.TrimSpace(*body.IntegrationID) != "" {
		intID = strings.TrimSpace(*body.IntegrationID)
	}

	defaultRowSpan := 3
	switch body.Type {
	case "clock":
		defaultRowSpan = 2
	case "rss", "jellyfin", "proxmox":
		defaultRowSpan = 4
	case "bookmarks", "komga", "audiobookshelf", "radarr", "sonarr", "seerr", "downloads", "dns", "pbs":
		defaultRowSpan = 5
	}

	_, err := s.store.DB.Exec(`
		INSERT INTO widgets (id, tab_id, type, title, integration_id, config_json, position, col_span, row_span, enabled)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
	`, id, tabID, body.Type, title, intID, string(cfgBytes), maxPos+1, colSpan, defaultRowSpan)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur création widget")
		return
	}

	// Si c'est un widget bookmarks, créer une catégorie par défaut
	if body.Type == "bookmarks" {
		_, _ = s.store.DB.Exec(`INSERT INTO bookmark_categories (id, widget_id, name, position) VALUES (?, ?, 'Général', 0)`, crypto.NewID(), id)
	}

	writeJSON(w, http.StatusCreated, WidgetDTO{
		ID:            id,
		TabID:         tabID,
		Type:          body.Type,
		Title:         title,
		IntegrationID: body.IntegrationID,
		Config:        cfg,
		Position:      maxPos + 1,
		ColSpan:       colSpan,
		RowSpan:       defaultRowSpan,
		Enabled:       true,
	})
}

func (s *Server) handleUpdateWidget(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var body struct {
		TabID         string         `json:"tab_id"`
		Title         string         `json:"title"`
		IntegrationID *string        `json:"integration_id"`
		Config        map[string]any `json:"config"`
		ColSpan       int            `json:"col_span"`
		RowSpan       int            `json:"row_span"`
		Enabled       *bool          `json:"enabled"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}

	if body.ColSpan < 1 || body.ColSpan > 12 {
		body.ColSpan = 4
	}
	rowSpan := body.RowSpan
	if rowSpan < 1 {
		_ = s.store.DB.QueryRow(`SELECT row_span FROM widgets WHERE id = ?`, id).Scan(&rowSpan)
		if rowSpan < 1 {
			rowSpan = 1
		}
	}
	if rowSpan > 16 {
		rowSpan = 16
	}
	enabledInt := 1
	if body.Enabled != nil && !*body.Enabled {
		enabledInt = 0
	}
	cfgBytes, _ := json.Marshal(body.Config)
	var intID any = nil
	if body.IntegrationID != nil && strings.TrimSpace(*body.IntegrationID) != "" {
		intID = strings.TrimSpace(*body.IntegrationID)
	}

	tabID := strings.TrimSpace(body.TabID)
	if tabID == "" {
		_ = s.store.DB.QueryRow(`SELECT tab_id FROM widgets WHERE id = ?`, id).Scan(&tabID)
		if tabID == "" {
			tabID = "tab-default"
		}
	}

	res, err := s.store.DB.Exec(`
		UPDATE widgets
		SET tab_id = ?, title = ?, integration_id = ?, config_json = ?, col_span = ?, row_span = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?
	`, tabID, strings.TrimSpace(body.Title), intID, string(cfgBytes), body.ColSpan, rowSpan, enabledInt, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur mise à jour widget")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, http.StatusNotFound, "widget introuvable")
		return
	}

	s.cache.Delete("widget:" + id)
	writeJSON(w, http.StatusOK, map[string]any{"updated": true})
}

func (s *Server) handleDeleteWidget(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	res, err := s.store.DB.Exec(`DELETE FROM widgets WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur suppression widget")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, http.StatusNotFound, "widget introuvable")
		return
	}
	s.cache.Delete("widget:" + id)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// handleDuplicateWidget clone un widget existant (et ses catégories/favoris si bookmarks).
func (s *Server) handleDuplicateWidget(w http.ResponseWriter, r *http.Request) {
	srcID := chi.URLParam(r, "id")
	var tabID, wType, title, cfgRaw string
	var intID sql.NullString
	var colSpan, rowSpan, enabledInt int
	err := s.store.DB.QueryRow(`
		SELECT tab_id, type, title, integration_id, config_json, col_span, row_span, enabled
		FROM widgets WHERE id = ?
	`, srcID).Scan(&tabID, &wType, &title, &intID, &cfgRaw, &colSpan, &rowSpan, &enabledInt)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "widget introuvable")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture widget")
		return
	}

	var maxPos int
	_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM widgets`).Scan(&maxPos)
	newID := crypto.NewID()
	newTitle := strings.TrimSpace(title) + " (copie)"
	var validInt any = nil
	if intID.Valid {
		validInt = intID.String
	}
	_, err = s.store.DB.Exec(`
		INSERT INTO widgets (id, tab_id, type, title, integration_id, config_json, position, col_span, row_span, grid_x, grid_y, enabled)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
	`, newID, tabID, wType, newTitle, validInt, cfgRaw, maxPos+1, colSpan, rowSpan, enabledInt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur duplication widget")
		return
	}

	if wType == "bookmarks" {
		catRows, err := s.store.DB.Query(`SELECT id, name, position FROM bookmark_categories WHERE widget_id = ? ORDER BY position ASC`, srcID)
		if err == nil {
			type catPair struct {
				oldID, newID, name string
				pos                int
			}
			var cats []catPair
			for catRows.Next() {
				var cp catPair
				if err := catRows.Scan(&cp.oldID, &cp.name, &cp.pos); err == nil {
					cp.newID = crypto.NewID()
					cats = append(cats, cp)
				}
			}
			catRows.Close()
			for _, cp := range cats {
				_, _ = s.store.DB.Exec(`INSERT INTO bookmark_categories (id, widget_id, name, position) VALUES (?, ?, ?, ?)`, cp.newID, newID, cp.name, cp.pos)
				bmRows, err := s.store.DB.Query(`SELECT name, url, icon_override, ping_enabled, position FROM bookmarks WHERE category_id = ? ORDER BY position ASC`, cp.oldID)
				if err == nil {
					for bmRows.Next() {
						var bn, bu, bi string
						var bp, bpos int
						if err := bmRows.Scan(&bn, &bu, &bi, &bp, &bpos); err == nil {
							_, _ = s.store.DB.Exec(`INSERT INTO bookmarks (id, widget_id, category_id, name, url, icon_override, ping_enabled, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
								crypto.NewID(), newID, cp.newID, bn, bu, bi, bp, bpos)
						}
					}
					bmRows.Close()
				}
			}
			freeRows, err := s.store.DB.Query(`SELECT name, url, icon_override, ping_enabled, position FROM bookmarks WHERE widget_id = ? AND category_id IS NULL ORDER BY position ASC`, srcID)
			if err == nil {
				for freeRows.Next() {
					var bn, bu, bi string
					var bp, bpos int
					if err := freeRows.Scan(&bn, &bu, &bi, &bp, &bpos); err == nil {
						_, _ = s.store.DB.Exec(`INSERT INTO bookmarks (id, widget_id, category_id, name, url, icon_override, ping_enabled, position) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
							crypto.NewID(), newID, bn, bu, bi, bp, bpos)
					}
				}
				freeRows.Close()
			}
		}
	}

	writeJSON(w, http.StatusCreated, map[string]any{"id": newID, "title": newTitle})
}

var actionHTTPClient = &http.Client{
	Timeout: 8 * time.Second,
	Transport: &http.Transport{
		MaxIdleConns:        32,
		MaxIdleConnsPerHost: 8,
		IdleConnTimeout:     60 * time.Second,
		TLSClientConfig:     &tls.Config{InsecureSkipVerify: envInsecureTLS()}, //nolint:gosec
	},
}

func envInsecureTLS() bool {
	raw := strings.TrimSpace(os.Getenv("HEALTHCHECK_INSECURE_TLS"))
	return raw == "" || strings.EqualFold(raw, "true") || raw == "1"
}

// handleExecuteAction déclenche une action HTTP webhook côté serveur (évite CORS et garde le payload privé).
func (s *Server) handleExecuteAction(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL     string `json:"url"`
		Method  string `json:"method"`
		Payload string `json:"payload"`
		Header  string `json:"header"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	targetURL := strings.TrimSpace(body.URL)
	if !isValidHTTPURL(targetURL) {
		writeError(w, http.StatusBadRequest, "URL HTTP(S) invalide")
		return
	}
	method := strings.ToUpper(strings.TrimSpace(body.Method))
	switch method {
	case "GET", "POST", "PUT", "DELETE":
	default:
		method = "POST"
	}

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	var reqBody *strings.Reader
	if body.Payload != "" && method != "GET" {
		reqBody = strings.NewReader(body.Payload)
	}
	var hreq *http.Request
	var err error
	if reqBody != nil {
		hreq, err = http.NewRequestWithContext(ctx, method, targetURL, reqBody)
	} else {
		hreq, err = http.NewRequestWithContext(ctx, method, targetURL, nil)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if reqBody != nil {
		hreq.Header.Set("Content-Type", "application/json")
	}
	if hdr := strings.TrimSpace(body.Header); hdr != "" {
		if k, v, ok := strings.Cut(hdr, ":"); ok {
			hreq.Header.Set(strings.TrimSpace(k), strings.TrimSpace(v))
		}
	}

	resp, err := actionHTTPClient.Do(hreq)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	defer resp.Body.Close()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          resp.StatusCode >= 200 && resp.StatusCode < 300,
		"status_code": resp.StatusCode,
	})
}

// handleDockerLogs retourne les 100 dernières lignes de logs d'un conteneur Docker (lecture seule).
func (s *Server) handleDockerLogs(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	tail := 100
	if raw := r.URL.Query().Get("tail"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 10 && v <= 500 {
			tail = v
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	logs, err := docker.FetchLogs(ctx, id, tail)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "logs": logs})
}

// handleDockerAction exécute start, stop ou restart sur un conteneur Docker local.
func (s *Server) handleDockerAction(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	action := chi.URLParam(r, "action")
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if err := docker.PerformAction(ctx, id, action); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.cache.DeletePrefix("widget:")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id, "action": action})
}

func (s *Server) handleReorderWidgets(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Order []string `json:"order"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()

	for idx, id := range body.Order {
		if _, err := tx.Exec(`UPDATE widgets SET position = ? WHERE id = ?`, idx, id); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur réorganisation")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reordered": true})
}


func (s *Server) handleSaveLayout(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			ID      string `json:"id"`
			GridX   int    `json:"grid_x"`
			GridY   int    `json:"grid_y"`
			ColSpan int    `json:"col_span"`
			RowSpan int    `json:"row_span"`
		} `json:"items"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()

	for idx, it := range body.Items {
		if it.ColSpan < 1 {
			it.ColSpan = 1
		}
		if it.ColSpan > 12 {
			it.ColSpan = 12
		}
		if it.RowSpan < 1 {
			it.RowSpan = 1
		}
		if it.RowSpan > 16 {
			it.RowSpan = 16
		}
		if it.GridX < 1 {
			it.GridX = 1
		}
		if it.GridX+it.ColSpan-1 > 12 {
			it.GridX = 13 - it.ColSpan
		}
		if it.GridY < 1 {
			it.GridY = 1
		}
		if _, err := tx.Exec(`UPDATE widgets SET grid_x = ?, grid_y = ?, col_span = ?, row_span = ?, position = ? WHERE id = ?`,
			it.GridX, it.GridY, it.ColSpan, it.RowSpan, idx, it.ID); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur sauvegarde layout")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit layout")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"saved": true})
}

func (s *Server) handleWidgetData(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	forceRefresh := r.URL.Query().Get("refresh") == "true"

	var widgetType, cfgRaw string
	var intID sql.NullString
	err := s.store.DB.QueryRow(`SELECT type, integration_id, config_json FROM widgets WHERE id = ?`, id).Scan(&widgetType, &intID, &cfgRaw)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "widget introuvable")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture widget")
		return
	}

	provider, ok := s.registry.Get(widgetType)
	if !ok {
		writeError(w, http.StatusBadRequest, "provider inconnu")
		return
	}

	cfgMap := map[string]any{}
	_ = json.Unmarshal([]byte(cfgRaw), &cfgMap)

	var integration *widgets.IntegrationConfig
	ttl := time.Duration(provider.Metadata().DefaultCacheTTLSec) * time.Second
	if intID.Valid && intID.String != "" {
		ic, loadErr := s.loadDecryptedIntegration(intID.String)
		if loadErr != nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"status": "degraded",
				"error":  "intégration introuvable ou illisible",
			})
			return
		}
		integration = ic
		if ic.CacheTTL > 0 {
			if ttl > 0 && ttl <= 30*time.Second && ic.CacheTTL > ttl {
				// Préserve le TTL court des widgets temps réel (ex: sessions Jellyfin)
			} else {
				ttl = ic.CacheTTL
			}
		}
	}

	fetchFn := func() (any, error) {
		ctx, cancel := context.WithTimeout(r.Context(), s.cfg.RequestTimeout)
		defer cancel()
		return provider.FetchData(ctx, widgets.FetchRequest{
			WidgetID:    id,
			Config:      cfgMap,
			Integration: integration,
			DefaultTZ:   s.cfg.TZ,
		})
	}

	// Si TTL == 0 (ex: bookmarks SQLite), lecture directe sans cache mémoire
	if ttl <= 0 {
		data, fetchErr := fetchFn()
		if fetchErr != nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"status": "degraded",
				"error":  fetchErr.Error(),
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status":    "ok",
			"data":      data,
			"cached_at": time.Now().UTC().Format(time.RFC3339),
		})
		return
	}

	cacheKey := "widget:" + id
	res, fetchErr := s.cache.GetOrFetch(cacheKey, ttl, forceRefresh, fetchFn)
	if fetchErr != nil {
		// Etat dégradé propre : si une ancienne valeur existe, on la renvoie avec l'erreur
		staleVal, staleAt, hasStale := s.cache.GetStale(cacheKey)
		payload := map[string]any{
			"status": "degraded",
			"error":  fetchErr.Error(),
		}
		if hasStale {
			payload["data"] = staleVal
			payload["cached_at"] = staleAt.UTC().Format(time.RFC3339)
			payload["stale"] = true
		}
		writeJSON(w, http.StatusOK, payload)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"data":      res.Value,
		"cached":    res.FromHit,
		"cached_at": res.CachedAt.UTC().Format(time.RFC3339),
	})
}

// --- Bookmarks & Categories CRUD ---

func (s *Server) handleCreateCategory(w http.ResponseWriter, r *http.Request) {
	var body struct {
		WidgetID string `json:"widget_id"`
		Name     string `json:"name"`
	}
	if err := decodeJSON(r, &body); err != nil || body.WidgetID == "" || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "widget_id et nom requis")
		return
	}
	var maxPos int
	_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM bookmark_categories WHERE widget_id = ?`, body.WidgetID).Scan(&maxPos)
	id := crypto.NewID()
	_, err := s.store.DB.Exec(`INSERT INTO bookmark_categories (id, widget_id, name, position) VALUES (?, ?, ?, ?)`,
		id, body.WidgetID, strings.TrimSpace(body.Name), maxPos+1)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur création catégorie")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": strings.TrimSpace(body.Name)})
}

func (s *Server) handleUpdateCategory(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var body struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "nom requis")
		return
	}
	_, err := s.store.DB.Exec(`UPDATE bookmark_categories SET name = ? WHERE id = ?`, strings.TrimSpace(body.Name), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur mise à jour catégorie")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"updated": true})
}

func (s *Server) handleDeleteCategory(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if r.URL.Query().Get("delete_items") == "true" {
		_, _ = s.store.DB.Exec(`DELETE FROM bookmarks WHERE category_id = ?`, id)
	}
	// Par défaut : ON DELETE SET NULL conserve toutes les apps sur le canvas en accès libre
	_, err := s.store.DB.Exec(`DELETE FROM bookmark_categories WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur suppression catégorie")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (s *Server) handleReorderCategories(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Order []string `json:"order"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()
	for idx, id := range body.Order {
		_, _ = tx.Exec(`UPDATE bookmark_categories SET position = ? WHERE id = ?`, idx, id)
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reordered": true})
}


func (s *Server) handleCreateBookmark(w http.ResponseWriter, r *http.Request) {
	var body struct {
		WidgetID     string `json:"widget_id"`
		CategoryID   string `json:"category_id"`
		Name         string `json:"name"`
		URL          string `json:"url"`
		IconOverride string `json:"icon_override"`
		PingEnabled  bool   `json:"ping_enabled"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Name) == "" || (!isValidHTTPURL(body.URL) && !strings.HasPrefix(body.URL, "spacer://")) {
		writeError(w, http.StatusBadRequest, "nom et URL HTTP(S) valides requis")
		return
	}
	widgetID := strings.TrimSpace(body.WidgetID)
	catID := strings.TrimSpace(body.CategoryID)
	if widgetID == "" && catID != "" {
		_ = s.store.DB.QueryRow(`SELECT widget_id FROM bookmark_categories WHERE id = ?`, catID).Scan(&widgetID)
	}
	if widgetID == "" {
		writeError(w, http.StatusBadRequest, "widget_id ou category_id requis")
		return
	}
	var maxPos int
	var catVal any
	if catID != "" {
		catVal = catID
		_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM bookmarks WHERE category_id = ?`, catID).Scan(&maxPos)
	} else {
		catVal = nil
		_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM bookmarks WHERE widget_id = ? AND category_id IS NULL`, widgetID).Scan(&maxPos)
	}
	id := crypto.NewID()
	pingInt := 0
	if body.PingEnabled {
		pingInt = 1
	}
	_, err := s.store.DB.Exec(`
		INSERT INTO bookmarks (id, widget_id, category_id, name, url, icon_override, ping_enabled, position)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, id, widgetID, catVal, strings.TrimSpace(body.Name), strings.TrimSpace(body.URL), strings.TrimSpace(body.IconOverride), pingInt, maxPos+1)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur création favori")
		return
	}
	if body.PingEnabled && s.health != nil {
		s.health.RefreshNow()
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) handleUpdateBookmark(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var body struct {
		WidgetID     string `json:"widget_id"`
		CategoryID   string `json:"category_id"`
		Name         string `json:"name"`
		URL          string `json:"url"`
		IconOverride string `json:"icon_override"`
		PingEnabled  bool   `json:"ping_enabled"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Name) == "" || (!isValidHTTPURL(body.URL) && !strings.HasPrefix(body.URL, "spacer://")) {
		writeError(w, http.StatusBadRequest, "nom et URL HTTP(S) valides requis")
		return
	}
	catID := strings.TrimSpace(body.CategoryID)
	widgetID := strings.TrimSpace(body.WidgetID)
	var catVal any
	if catID != "" {
		catVal = catID
		if widgetID == "" {
			_ = s.store.DB.QueryRow(`SELECT widget_id FROM bookmark_categories WHERE id = ?`, catID).Scan(&widgetID)
		}
	} else {
		catVal = nil
	}
	pingInt := 0
	if body.PingEnabled {
		pingInt = 1
	}
	var err error
	if widgetID != "" {
		_, err = s.store.DB.Exec(`
			UPDATE bookmarks SET widget_id = ?, category_id = ?, name = ?, url = ?, icon_override = ?, ping_enabled = ?
			WHERE id = ?
		`, widgetID, catVal, strings.TrimSpace(body.Name), strings.TrimSpace(body.URL), strings.TrimSpace(body.IconOverride), pingInt, id)
	} else {
		_, err = s.store.DB.Exec(`
			UPDATE bookmarks SET category_id = ?, name = ?, url = ?, icon_override = ?, ping_enabled = ?
			WHERE id = ?
		`, catVal, strings.TrimSpace(body.Name), strings.TrimSpace(body.URL), strings.TrimSpace(body.IconOverride), pingInt, id)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur mise à jour favori")
		return
	}
	s.cache.Delete("ping:" + id)
	if s.health != nil {
		s.health.RefreshNow()
	}
	writeJSON(w, http.StatusOK, map[string]any{"updated": true})
}

func (s *Server) handleDeleteBookmark(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	_, err := s.store.DB.Exec(`DELETE FROM bookmarks WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur suppression favori")
		return
	}
	s.cache.Delete("ping:" + id)
	if s.health != nil {
		s.health.Delete(id)
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// handleServicesHealth retourne instantanément le dernier état en mémoire de tous les services surveillés.
func (s *Server) handleServicesHealth(w http.ResponseWriter, _ *http.Request) {
	if s.health == nil {
		writeJSON(w, http.StatusOK, map[string]any{"scanning": false, "services": map[string]any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"scanning": s.health.IsScanning(),
		"services": s.health.Snapshot(),
	})
}

// handleServicesHealthRefresh déclenche une vérification immédiate en arrière-plan (non bloquante).
func (s *Server) handleServicesHealthRefresh(w http.ResponseWriter, _ *http.Request) {
	started := false
	if s.health != nil {
		started = s.health.RefreshNow()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"started":  started,
		"scanning": s.health != nil && s.health.IsScanning(),
		"services": s.health.Snapshot(),
	})
}

// handleServicesHealthHistory retourne l'historique des checks SQLite (défaut 24h, max 7j).
func (s *Server) handleServicesHealthHistory(w http.ResponseWriter, r *http.Request) {
	if s.health == nil {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	hours := 24
	if raw := r.URL.Query().Get("hours"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && (v == 24 || v == 168) {
			hours = v
		}
	}
	writeJSON(w, http.StatusOK, s.health.History(hours, 36))
}

// handleTestAlert envoie une notification de test avec la configuration actuelle.
func (s *Server) handleTestAlert(w http.ResponseWriter, _ *http.Request) {
	if s.health == nil {
		writeError(w, http.StatusInternalServerError, "moniteur indisponible")
		return
	}
	if err := s.health.SendTestAlert(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sent": true})
}

// handleListAllBookmarks retourne tous les favoris de tous les onglets (pour la recherche globale Ctrl+K).
func (s *Server) handleListAllBookmarks(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.DB.Query(`
		SELECT b.id, b.name, b.url, b.icon_override, COALESCE(c.name, 'Libre'), w.tab_id, COALESCE(t.name, 'Accueil')
		FROM bookmarks b
		LEFT JOIN bookmark_categories c ON c.id = b.category_id
		INNER JOIN widgets w ON w.id = COALESCE(NULLIF(b.widget_id, ''), c.widget_id)
		LEFT JOIN tabs t ON t.id = w.tab_id
		ORDER BY COALESCE(c.position, 9999) ASC, b.position ASC
	`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture favoris")
		return
	}
	defer rows.Close()

	type globalBM struct {
		ID           string `json:"id"`
		Name         string `json:"name"`
		URL          string `json:"url"`
		IconOverride string `json:"icon_override"`
		CategoryName string `json:"category_name"`
		TabID        string `json:"tab_id"`
		TabName      string `json:"tab_name"`
	}
	out := make([]globalBM, 0)
	for rows.Next() {
		var item globalBM
		if err := rows.Scan(&item.ID, &item.Name, &item.URL, &item.IconOverride, &item.CategoryName, &item.TabID, &item.TabName); err == nil {
			out = append(out, item)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// handleReorderBookmarks réordonne les favoris dans une catégorie (ou en accès libre si category_id est vide).
func (s *Server) handleReorderBookmarks(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CategoryID string   `json:"category_id"`
		Order      []string `json:"order"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	var catVal any
	if cid := strings.TrimSpace(body.CategoryID); cid != "" {
		catVal = cid
	}
	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()

	for idx, bmID := range body.Order {
		if _, err := tx.Exec(`UPDATE bookmarks SET category_id = ?, position = ? WHERE id = ?`, catVal, idx, bmID); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur réorganisation favoris")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reordered": true})
}

// handleWidgetAction exécute une action rapide côté serveur (ex. pause/reprise qBittorrent/SABnzbd ou AdGuard/Pi-hole).
func (s *Server) handleWidgetAction(w http.ResponseWriter, r *http.Request) {
	widgetID := chi.URLParam(r, "id")
	var body struct {
		Action string `json:"action"`
		Target string `json:"target"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Action) == "" {
		writeError(w, http.StatusBadRequest, "action requise")
		return
	}

	var wType string
	var intID sql.NullString
	if err := s.store.DB.QueryRow(`SELECT type, integration_id FROM widgets WHERE id = ?`, widgetID).Scan(&wType, &intID); err != nil {
		writeError(w, http.StatusNotFound, "widget introuvable")
		return
	}
	if !intID.Valid || strings.TrimSpace(intID.String) == "" {
		writeError(w, http.StatusBadRequest, "aucune intégration associée")
		return
	}
	ic, err := s.loadDecryptedIntegration(intID.String)
	if err != nil {
		writeError(w, http.StatusBadRequest, "intégration introuvable")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()

	switch wType {
	case "downloads":
		err = downloads.ExecuteAction(ctx, ic, body.Action, body.Target)
	case "dns":
		err = dns.ExecuteAction(ctx, ic, body.Action)
	default:
		writeError(w, http.StatusBadRequest, "actions non supportées pour ce widget")
		return
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	s.cache.Delete("widget:" + widgetID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
