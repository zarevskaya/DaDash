package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"dashdash/internal/crypto"
	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"

	"github.com/go-chi/chi/v5"
)

// IntegrationDTO est la représentation publique d'une intégration (JAMAIS de secret en clair).
type IntegrationDTO struct {
	ID               string `json:"id"`
	Type             string `json:"type"`
	Name             string `json:"name"`
	BaseURL          string `json:"base_url"`
	AuthType         string `json:"auth_type"`
	AuthHeader       string `json:"auth_header"`
	AuthPrefix       string `json:"auth_prefix"`
	SecretConfigured bool   `json:"secret_configured"`
	CacheTTLSec      int    `json:"cache_ttl_sec"`
	SkipTLSVerify    bool   `json:"skip_tls_verify"`
}

func (s *Server) handleListPresets(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, customapi.Presets())
}

func (s *Server) handleListIntegrations(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.DB.Query(`
		SELECT id, type, name, base_url, auth_type, auth_header, auth_prefix, encrypted_secret, cache_ttl_sec, skip_tls_verify
		FROM integrations ORDER BY name ASC
	`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture intégrations")
		return
	}
	defer rows.Close()

	list := make([]IntegrationDTO, 0)
	for rows.Next() {
		var dto IntegrationDTO
		var encSecret string
		var skipTLS int
		if err := rows.Scan(&dto.ID, &dto.Type, &dto.Name, &dto.BaseURL, &dto.AuthType, &dto.AuthHeader, &dto.AuthPrefix, &encSecret, &dto.CacheTTLSec, &skipTLS); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur scan intégration")
			return
		}
		dto.SecretConfigured = encSecret != ""
		dto.SkipTLSVerify = skipTLS == 1
		list = append(list, dto)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateIntegration(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Type          string `json:"type"`
		Name          string `json:"name"`
		BaseURL       string `json:"base_url"`
		AuthType      string `json:"auth_type"`
		AuthHeader    string `json:"auth_header"`
		AuthPrefix    string `json:"auth_prefix"`
		Secret        string `json:"secret"`
		CacheTTLSec   int    `json:"cache_ttl_sec"`
		SkipTLSVerify bool   `json:"skip_tls_verify"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	body.Type = strings.ToLower(strings.TrimSpace(body.Type))
	body.Name = strings.TrimSpace(body.Name)
	body.BaseURL = strings.TrimRight(strings.TrimSpace(body.BaseURL), "/")
	body.AuthType = normalizeAuthType(body.AuthType)
	body.AuthHeader = strings.TrimSpace(body.AuthHeader)

	if body.Type == "" || body.Name == "" || !isValidHTTPURL(body.BaseURL) {
		writeError(w, http.StatusBadRequest, "type, nom et URL HTTP(S) valides requis")
		return
	}
	if body.CacheTTLSec < 5 {
		body.CacheTTLSec = 300
	}

	// Anti-doublon : même type + même URL normalisée (et même nom si type == "custom")
	var dupCount int
	if body.Type == "custom" {
		_ = s.store.DB.QueryRow(`
			SELECT COUNT(*) FROM integrations
			WHERE LOWER(type) = ? AND LOWER(RTRIM(base_url, '/')) = LOWER(?) AND LOWER(name) = LOWER(?)
		`, body.Type, body.BaseURL, body.Name).Scan(&dupCount)
	} else {
		_ = s.store.DB.QueryRow(`
			SELECT COUNT(*) FROM integrations
			WHERE LOWER(type) = ? AND LOWER(RTRIM(base_url, '/')) = LOWER(?)
		`, body.Type, body.BaseURL).Scan(&dupCount)
	}
	if dupCount > 0 {
		writeError(w, http.StatusConflict, "une intégration identique existe déjà pour ce service et cette URL")
		return
	}

	encSecret, err := s.cipher.Encrypt(strings.TrimSpace(body.Secret))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur chiffrement secret")
		return
	}

	id := crypto.NewID()
	skipInt := 0
	if body.SkipTLSVerify {
		skipInt = 1
	}

	_, err = s.store.DB.Exec(`
		INSERT INTO integrations (id, type, name, base_url, auth_type, auth_header, auth_prefix, encrypted_secret, cache_ttl_sec, skip_tls_verify)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, id, body.Type, body.Name, body.BaseURL, body.AuthType, body.AuthHeader, body.AuthPrefix, encSecret, body.CacheTTLSec, skipInt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur création intégration")
		return
	}

	writeJSON(w, http.StatusCreated, IntegrationDTO{
		ID:               id,
		Type:             body.Type,
		Name:             body.Name,
		BaseURL:          body.BaseURL,
		AuthType:         body.AuthType,
		AuthHeader:       body.AuthHeader,
		AuthPrefix:       body.AuthPrefix,
		SecretConfigured: encSecret != "",
		CacheTTLSec:      body.CacheTTLSec,
		SkipTLSVerify:    body.SkipTLSVerify,
	})
}

func (s *Server) handleUpdateIntegration(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var body struct {
		Name          string  `json:"name"`
		BaseURL       string  `json:"base_url"`
		AuthType      string  `json:"auth_type"`
		AuthHeader    string  `json:"auth_header"`
		AuthPrefix    string  `json:"auth_prefix"`
		Secret        *string `json:"secret"` // nil ou vide = conserver le secret existant
		CacheTTLSec   int     `json:"cache_ttl_sec"`
		SkipTLSVerify bool    `json:"skip_tls_verify"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	body.BaseURL = strings.TrimSpace(body.BaseURL)
	body.AuthType = normalizeAuthType(body.AuthType)
	body.AuthHeader = strings.TrimSpace(body.AuthHeader)
	if body.Name == "" || !isValidHTTPURL(body.BaseURL) {
		writeError(w, http.StatusBadRequest, "nom et URL HTTP(S) valides requis")
		return
	}
	if body.CacheTTLSec < 5 {
		body.CacheTTLSec = 300
	}
	skipInt := 0
	if body.SkipTLSVerify {
		skipInt = 1
	}

	var currentEnc, intType string
	err := s.store.DB.QueryRow(`SELECT type, encrypted_secret FROM integrations WHERE id = ?`, id).Scan(&intType, &currentEnc)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "intégration introuvable")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur base de données")
		return
	}

	newEnc := currentEnc
	if body.Secret != nil && strings.TrimSpace(*body.Secret) != "" {
		newEnc, err = s.cipher.Encrypt(strings.TrimSpace(*body.Secret))
		if err != nil {
			writeError(w, http.StatusInternalServerError, "erreur chiffrement secret")
			return
		}
	}

	_, err = s.store.DB.Exec(`
		UPDATE integrations
		SET name = ?, base_url = ?, auth_type = ?, auth_header = ?, auth_prefix = ?, encrypted_secret = ?, cache_ttl_sec = ?, skip_tls_verify = ?, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?
	`, body.Name, body.BaseURL, body.AuthType, body.AuthHeader, body.AuthPrefix, newEnc, body.CacheTTLSec, skipInt, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur mise à jour intégration")
		return
	}

	s.cache.DeletePrefix("widget:")

	writeJSON(w, http.StatusOK, IntegrationDTO{
		ID:               id,
		Type:             intType,
		Name:             body.Name,
		BaseURL:          body.BaseURL,
		AuthType:         body.AuthType,
		AuthHeader:       body.AuthHeader,
		AuthPrefix:       body.AuthPrefix,
		SecretConfigured: newEnc != "",
		CacheTTLSec:      body.CacheTTLSec,
		SkipTLSVerify:    body.SkipTLSVerify,
	})
}

func (s *Server) handleDeleteIntegration(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	res, err := s.store.DB.Exec(`DELETE FROM integrations WHERE id = ?`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur suppression intégration")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, http.StatusNotFound, "intégration introuvable")
		return
	}
	s.cache.DeletePrefix("widget:")
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// handleTestIntegration teste une connexion API en direct côté serveur sans exposer le secret.
func (s *Server) handleTestIntegration(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IntegrationID string `json:"integration_id"`
		BaseURL       string `json:"base_url"`
		AuthType      string `json:"auth_type"`
		AuthHeader    string `json:"auth_header"`
		AuthPrefix    string `json:"auth_prefix"`
		Secret        string `json:"secret"`
		SkipTLSVerify bool   `json:"skip_tls_verify"`
		TestPath      string `json:"test_path"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}

	var ic *widgets.IntegrationConfig
	if body.IntegrationID != "" {
		loaded, err := s.loadDecryptedIntegration(body.IntegrationID)
		if err != nil {
			writeError(w, http.StatusNotFound, "intégration introuvable")
			return
		}
		ic = loaded
		// Surcharges éventuelles depuis le formulaire en cours d'édition
		if strings.TrimSpace(body.BaseURL) != "" {
			ic.BaseURL = strings.TrimSpace(body.BaseURL)
		}
		if strings.TrimSpace(body.Secret) != "" {
			ic.Secret = strings.TrimSpace(body.Secret)
		}
		if body.AuthType != "" {
			ic.AuthType = normalizeAuthType(body.AuthType)
		}
		if body.AuthHeader != "" {
			ic.AuthHeader = strings.TrimSpace(body.AuthHeader)
		}
		ic.AuthPrefix = body.AuthPrefix
		ic.SkipTLSVerify = body.SkipTLSVerify
	} else {
		if !isValidHTTPURL(strings.TrimSpace(body.BaseURL)) {
			writeError(w, http.StatusBadRequest, "URL HTTP(S) valide requise")
			return
		}
		ic = &widgets.IntegrationConfig{
			BaseURL:       strings.TrimSpace(body.BaseURL),
			AuthType:      normalizeAuthType(body.AuthType),
			AuthHeader:    strings.TrimSpace(body.AuthHeader),
			AuthPrefix:    body.AuthPrefix,
			Secret:        strings.TrimSpace(body.Secret),
			SkipTLSVerify: body.SkipTLSVerify,
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), s.cfg.RequestTimeout)
	defer cancel()

	start := time.Now()
	data, err := customapi.FetchJSON(ctx, ic, strings.TrimSpace(body.TestPath))
	latencyMs := time.Since(start).Milliseconds()
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         false,
			"latency_ms": latencyMs,
			"error":      err.Error(),
		})
		return
	}

	previewBytes, _ := json.MarshalIndent(data, "", "  ")
	preview := string(previewBytes)
	if len(preview) > 1200 {
		preview = preview[:1200] + "\n... (tronqué)"
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"latency_ms": latencyMs,
		"preview":    preview,
	})
}

// handleTestAllIntegrations teste en parallèle toutes les intégrations enregistrées.
func (s *Server) handleTestAllIntegrations(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.DB.Query(`SELECT id, type, name, base_url FROM integrations ORDER BY name ASC`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture intégrations")
		return
	}
	type intRef struct {
		id, typ, name, baseURL string
	}
	var refs []intRef
	for rows.Next() {
		var ref intRef
		if err := rows.Scan(&ref.id, &ref.typ, &ref.name, &ref.baseURL); err == nil {
			refs = append(refs, ref)
		}
	}
	rows.Close()

	presets := customapi.Presets()
	presetPath := func(t string) string {
		for _, p := range presets {
			if p.ID == t && len(p.Endpoints) > 0 {
				return p.Endpoints[0].Path
			}
		}
		return "/"
	}

	type testResult struct {
		ID        string `json:"id"`
		Name      string `json:"name"`
		Type      string `json:"type"`
		OK        bool   `json:"ok"`
		LatencyMs int64  `json:"latency_ms"`
		Error     string `json:"error,omitempty"`
	}
	type intJob struct {
		idx int
		ref intRef
		ic  *widgets.IntegrationConfig
		ep  customapi.EndpointSpec
	}
	results := make([]testResult, len(refs))
	jobs := make([]intJob, 0, len(refs))
	for i, ref := range refs {
		results[i] = testResult{ID: ref.id, Name: ref.name, Type: ref.typ}
		ic, loadErr := s.loadDecryptedIntegration(ref.id)
		if loadErr != nil {
			results[i].Error = "secret illisible"
			continue
		}
		var ep customapi.EndpointSpec
		ep.Path = presetPath(ref.typ)
		for _, p := range presets {
			if p.ID == ref.typ && len(p.Endpoints) > 0 {
				ep = p.Endpoints[0]
				break
			}
		}
		jobs = append(jobs, intJob{idx: i, ref: ref, ic: ic, ep: ep})
	}

	const maxWorkers = 8
	sem := make(chan struct{}, maxWorkers)
	var wg sync.WaitGroup
	for _, job := range jobs {
		wg.Add(1)
		go func(j intJob) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-r.Context().Done():
				results[j.idx].Error = r.Context().Err().Error()
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), s.cfg.RequestTimeout)
			start := time.Now()
			_, fetchErr := customapi.FetchJSONWithSpec(ctx, j.ic, j.ep)
			results[j.idx].LatencyMs = time.Since(start).Milliseconds()
			cancel()
			if fetchErr != nil {
				results[j.idx].Error = fetchErr.Error()
			} else {
				results[j.idx].OK = true
			}
		}(job)
	}
	wg.Wait()
	writeJSON(w, http.StatusOK, results)
}

// loadDecryptedIntegration charge et déchiffre une intégration uniquement côté serveur.
func (s *Server) loadDecryptedIntegration(id string) (*widgets.IntegrationConfig, error) {
	var ic widgets.IntegrationConfig
	var encSecret string
	var ttlSec, skipTLS int
	err := s.store.DB.QueryRow(`
		SELECT id, type, name, base_url, auth_type, auth_header, auth_prefix, encrypted_secret, cache_ttl_sec, skip_tls_verify
		FROM integrations WHERE id = ?
	`, id).Scan(&ic.ID, &ic.Type, &ic.Name, &ic.BaseURL, &ic.AuthType, &ic.AuthHeader, &ic.AuthPrefix, &encSecret, &ttlSec, &skipTLS)
	if err != nil {
		return nil, err
	}
	if encSecret != "" {
		plain, decErr := s.cipher.Decrypt(encSecret)
		if decErr != nil {
			return nil, decErr
		}
		ic.Secret = plain
	}
	ic.CacheTTL = time.Duration(ttlSec) * time.Second
	ic.SkipTLSVerify = skipTLS == 1
	return &ic, nil
}

func normalizeAuthType(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "none", "header", "bearer", "basic", "query":
		return strings.ToLower(strings.TrimSpace(v))
	default:
		return "header"
	}
}

func isValidHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}
