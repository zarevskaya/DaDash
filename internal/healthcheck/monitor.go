package healthcheck

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"dashdash/internal/db"
)

// ServiceStatus represents the latest healthcheck result for a monitored bookmark.
type ServiceStatus struct {
	ID        string `json:"id"`
	Name      string `json:"name,omitempty"`
	URL       string `json:"url,omitempty"`
	Status    string `json:"status"`     // "up" | "down"
	LatencyMs int64  `json:"latency_ms"` // real HTTP response time in ms
	HTTPCode  int    `json:"http_code"`  // e.g. 200, 302, 0 on network error
	LastCheck string `json:"last_check"` // RFC3339 UTC timestamp
	Error     string `json:"error,omitempty"`
}

// HistoryPoint represents one historical check stored in SQLite.
type HistoryPoint struct {
	Status    string `json:"status"`
	LatencyMs int64  `json:"latency_ms"`
	HTTPCode  int    `json:"http_code"`
	CheckedAt string `json:"checked_at"`
}

type target struct {
	id   string
	name string
	url  string
}

type dnsCacheEntry struct {
	ip        string
	expiresAt time.Time
}

// Monitor runs asynchronous periodic HTTP/HTTPS healthchecks in the background,
// keeps the latest snapshot in memory (sync.RWMutex), stores uptime history in SQLite,
// and dispatches alerts on status transitions (up -> down / down -> up).
type Monitor struct {
	store          *db.Store
	decryptFn      func(string) (string, error)
	interval       time.Duration
	timeout        time.Duration
	workers        int
	insecureTLS    bool
	client         *http.Client
	alertClient    *http.Client
	mu             sync.RWMutex
	statuses       map[string]ServiceStatus
	failStreak     map[string]int
	alertedDown    map[string]bool
	dnsMu          sync.RWMutex
	dnsCache       map[string]dnsCacheEntry
	dnsSem         chan struct{}
	scanning       atomic.Bool
	triggerRefresh chan struct{}
	lastPrune      time.Time
}

// NewMonitor initializes a Monitor and ensures the health_history table exists.
func NewMonitor(store *db.Store) *Monitor {
	intervalSec := 30
	if raw := strings.TrimSpace(os.Getenv("HEALTHCHECK_INTERVAL_SEC")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 10 && v <= 3600 {
			intervalSec = v
		}
	}
	insecure := true
	if raw := strings.TrimSpace(os.Getenv("HEALTHCHECK_INSECURE_TLS")); raw != "" {
		if strings.EqualFold(raw, "false") || raw == "0" {
			insecure = false
		}
	}

	m := &Monitor{
		store:          store,
		interval:       time.Duration(intervalSec) * time.Second,
		timeout:        4 * time.Second,
		workers:        8,
		insecureTLS:    insecure,
		statuses:       make(map[string]ServiceStatus),
		failStreak:     make(map[string]int),
		alertedDown:    make(map[string]bool),
		dnsCache:       make(map[string]dnsCacheEntry),
		dnsSem:         make(chan struct{}, 2),
		triggerRefresh: make(chan struct{}, 1),
		alertClient:    &http.Client{Timeout: 6 * time.Second},
	}
	m.rebuildClient(insecure)
	m.ensureSchema()
	return m
}

// SetDecryptFunc configures optional AES-256-GCM decryption for stored alert secrets.
func (m *Monitor) SetDecryptFunc(fn func(string) (string, error)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.decryptFn = fn
}

func (m *Monitor) ensureSchema() {
	if m.store == nil || m.store.DB == nil {
		return
	}
	_, err := m.store.DB.Exec(`
		CREATE TABLE IF NOT EXISTS health_history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			bookmark_id TEXT NOT NULL,
			status TEXT NOT NULL,
			latency_ms INTEGER NOT NULL DEFAULT 0,
			http_code INTEGER NOT NULL DEFAULT 0,
			checked_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE INDEX IF NOT EXISTS idx_health_history_bm_time ON health_history(bookmark_id, checked_at DESC);
	`)
	if err != nil {
		slog.Warn("health_history schema creation failed", "error", err)
	}
}

func (m *Monitor) resolveIPv4(ctx context.Context, host string) (string, error) {
	if net.ParseIP(host) != nil {
		return host, nil
	}
	m.dnsMu.RLock()
	e, ok := m.dnsCache[host]
	m.dnsMu.RUnlock()
	if ok && time.Now().Before(e.expiresAt) {
		return e.ip, nil
	}

	select {
	case m.dnsSem <- struct{}{}:
		defer func() { <-m.dnsSem }()
	case <-ctx.Done():
		return "", ctx.Err()
	}

	m.dnsMu.RLock()
	e, ok = m.dnsCache[host]
	m.dnsMu.RUnlock()
	if ok && time.Now().Before(e.expiresAt) {
		return e.ip, nil
	}

	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		lctx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
		ips, err := net.DefaultResolver.LookupIP(lctx, "ip4", host)
		cancel()
		if err == nil && len(ips) > 0 {
			ip := ips[0].String()
			m.dnsMu.Lock()
			m.dnsCache[host] = dnsCacheEntry{ip: ip, expiresAt: time.Now().Add(5 * time.Minute)}
			m.dnsMu.Unlock()
			return ip, nil
		}
		lastErr = err
	}
	return "", lastErr
}

func (m *Monitor) rebuildClient(insecure bool) {
	m.insecureTLS = insecure
	baseDialer := &net.Dialer{
		Timeout:   3 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	m.client = &http.Client{
		Timeout: m.timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("trop de redirections")
			}
			return nil
		},
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				host, port, err := net.SplitHostPort(addr)
				if err == nil {
					if ip, rerr := m.resolveIPv4(ctx, host); rerr == nil && ip != "" {
						return baseDialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip, port))
					}
				}
				return baseDialer.DialContext(ctx, network, addr)
			},
			ForceAttemptHTTP2:   false,
			MaxIdleConns:        64,
			MaxIdleConnsPerHost: 4,
			IdleConnTimeout:     60 * time.Second,
			TLSHandshakeTimeout: 3 * time.Second,
			TLSClientConfig:     &tls.Config{InsecureSkipVerify: insecure}, //nolint:gosec
		},
	}
}

// Start launches the background healthcheck scheduler.
func (m *Monitor) Start(ctx context.Context) {
	go func() {
		m.runScan(ctx)
		for {
			wait := m.currentInterval()
			timer := time.NewTimer(wait)
			select {
			case <-timer.C:
				m.runScan(ctx)
			case <-m.triggerRefresh:
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
				m.runScan(ctx)
			case <-ctx.Done():
				timer.Stop()
				return
			}
		}
	}()
}

// RefreshNow schedules an immediate background scan.
func (m *Monitor) RefreshNow() bool {
	if m.scanning.Load() {
		return false
	}
	select {
	case m.triggerRefresh <- struct{}{}:
		return true
	default:
		return false
	}
}

// Snapshot returns an instant, non-blocking copy of the latest known statuses.
func (m *Monitor) Snapshot() map[string]ServiceStatus {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make(map[string]ServiceStatus, len(m.statuses))
	for k, v := range m.statuses {
		out[k] = v
	}
	return out
}

// History returns the last `limit` history points per bookmark (oldest -> newest) within `hours`.
func (m *Monitor) History(hours, limit int) map[string][]HistoryPoint {
	out := make(map[string][]HistoryPoint)
	if m.store == nil || m.store.DB == nil {
		return out
	}
	if hours <= 0 {
		hours = 24
	}
	if limit <= 0 || limit > 120 {
		limit = 36
	}
	cutoff := time.Now().UTC().Add(-time.Duration(hours) * time.Hour).Format("2006-01-02 15:04:05")
	rows, err := m.store.DB.Query(`
		SELECT bookmark_id, status, latency_ms, http_code, checked_at
		FROM (
			SELECT bookmark_id, status, latency_ms, http_code, checked_at,
			       ROW_NUMBER() OVER (PARTITION BY bookmark_id ORDER BY checked_at DESC) AS rn
			FROM health_history
			WHERE checked_at >= ?
		)
		WHERE rn <= ?
		ORDER BY bookmark_id ASC, checked_at ASC
	`, cutoff, limit)
	if err != nil {
		return out
	}
	defer rows.Close()

	raw := make(map[string][]HistoryPoint)
	for rows.Next() {
		var id string
		var pt HistoryPoint
		if err := rows.Scan(&id, &pt.Status, &pt.LatencyMs, &pt.HTTPCode, &pt.CheckedAt); err == nil {
			raw[id] = append(raw[id], pt)
		}
	}
	// Downsample / keep the latest `limit` points so spark-bars stay crisp.
	for id, pts := range raw {
		if len(pts) <= limit {
			out[id] = pts
			continue
		}
		step := float64(len(pts)) / float64(limit)
		sampled := make([]HistoryPoint, 0, limit)
		for i := 0; i < limit; i++ {
			idx := int(float64(i) * step)
			if idx >= len(pts) {
				idx = len(pts) - 1
			}
			sampled = append(sampled, pts[idx])
		}
		out[id] = sampled
	}
	return out
}

// Delete removes a deleted bookmark from the in-memory snapshot and history.
func (m *Monitor) Delete(id string) {
	m.mu.Lock()
	delete(m.statuses, id)
	m.mu.Unlock()
	if m.store != nil && m.store.DB != nil {
		_, _ = m.store.DB.Exec(`DELETE FROM health_history WHERE bookmark_id = ?`, id)
	}
}

// IsScanning reports whether a background scan is currently running.
func (m *Monitor) IsScanning() bool {
	return m.scanning.Load()
}

func (m *Monitor) currentInterval() time.Duration {
	if m.store != nil {
		if raw, err := m.store.GetSetting("healthcheck_interval_sec"); err == nil && raw != "" {
			if v, err := strconv.Atoi(raw); err == nil && v >= 10 && v <= 3600 {
				return time.Duration(v) * time.Second
			}
		}
	}
	return m.interval
}

func (m *Monitor) currentInsecureTLS() bool {
	if m.store != nil {
		if raw, err := m.store.GetSetting("healthcheck_insecure_tls"); err == nil && raw != "" {
			return raw == "true"
		}
	}
	return m.insecureTLS
}

func (m *Monitor) runScan(parentCtx context.Context) {
	if !m.scanning.CompareAndSwap(false, true) {
		return
	}
	defer m.scanning.Store(false)

	wantInsecure := m.currentInsecureTLS()
	m.mu.RLock()
	needRebuild := wantInsecure != m.insecureTLS
	m.mu.RUnlock()
	if needRebuild {
		m.mu.Lock()
		m.rebuildClient(wantInsecure)
		m.mu.Unlock()
	}

	rows, err := m.store.DB.QueryContext(parentCtx, `SELECT id, name, url FROM bookmarks WHERE ping_enabled = 1 ORDER BY name ASC LIMIT 1000`)
	if err != nil {
		slog.Warn("healthcheck query bookmarks failed", "error", err)
		return
	}
	var targets []target
	activeIDs := make(map[string]struct{})
	for rows.Next() {
		var t target
		if err := rows.Scan(&t.id, &t.name, &t.url); err == nil {
			targets = append(targets, t)
			activeIDs[t.id] = struct{}{}
		}
	}
	if err := rows.Err(); err != nil {
		slog.Warn("healthcheck rows iteration error", "error", err)
	}
	rows.Close()
	if len(targets) >= 1000 {
		slog.Warn("healthcheck target limit reached (1000); extra bookmarks are skipped")
	}

	m.mu.Lock()
	for id := range m.statuses {
		if _, keep := activeIDs[id]; !keep {
			delete(m.statuses, id)
			delete(m.failStreak, id)
			delete(m.alertedDown, id)
		}
	}
	m.mu.Unlock()

	if len(targets) == 0 {
		return
	}

	sem := make(chan struct{}, m.workers)
	var wg sync.WaitGroup
	for _, tgt := range targets {
		wg.Add(1)
		go func(t target) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-parentCtx.Done():
				return
			}
			st := m.checkOne(parentCtx, t)
			threshold := m.currentAlertThreshold()

			m.mu.Lock()
			_, hadPrev := m.statuses[t.id]
			m.statuses[t.id] = st
			shouldAlert := false
			if st.Status == "down" {
				if hadPrev {
					m.failStreak[t.id]++
					if m.failStreak[t.id] >= threshold && !m.alertedDown[t.id] {
						m.alertedDown[t.id] = true
						shouldAlert = true
					}
				}
			} else {
				m.failStreak[t.id] = 0
				if m.alertedDown[t.id] {
					m.alertedDown[t.id] = false
					shouldAlert = true
				}
			}
			m.mu.Unlock()

			m.recordHistory(st)

			// Trigger alert only after N consecutive failures (anti-flapping) or on recovery.
			if shouldAlert {
				go m.dispatchTransitionAlert(st)
			}
		}(tgt)
	}
	wg.Wait()

	// Prune records older than 7 days once per hour.
	if time.Since(m.lastPrune) > time.Hour {
		m.lastPrune = time.Now()
		cutoff := time.Now().UTC().Add(-7 * 24 * time.Hour).Format("2006-01-02 15:04:05")
		_, _ = m.store.DB.Exec(`DELETE FROM health_history WHERE checked_at < ?`, cutoff)
	}
}

func (m *Monitor) recordHistory(st ServiceStatus) {
	if m.store == nil || m.store.DB == nil {
		return
	}
	_, _ = m.store.DB.Exec(
		`INSERT INTO health_history (bookmark_id, status, latency_ms, http_code, checked_at) VALUES (?, ?, ?, ?, ?)`,
		st.ID, st.Status, st.LatencyMs, st.HTTPCode, time.Now().UTC().Format("2006-01-02 15:04:05"),
	)
}

func (m *Monitor) checkOne(parentCtx context.Context, t target) ServiceStatus {
	nowStr := time.Now().UTC().Format(time.RFC3339)
	st := ServiceStatus{
		ID:        t.id,
		Name:      t.name,
		URL:       t.url,
		Status:    "down",
		LastCheck: nowStr,
	}

	parsed, err := url.Parse(strings.TrimSpace(t.url))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		st.Error = "URL invalide"
		return st
	}

	m.mu.RLock()
	client := m.client
	m.mu.RUnlock()

	doReq := func(method string) (*http.Response, int64, error) {
		ctx, cancel := context.WithTimeout(parentCtx, m.timeout)
		defer cancel()
		req, reqErr := http.NewRequestWithContext(ctx, method, parsed.String(), nil)
		if reqErr != nil {
			return nil, 0, reqErr
		}
		req.Header.Set("User-Agent", "Dadash-Healthcheck/2.1")
		req.Close = true
		start := time.Now()
		resp, doErr := client.Do(req)
		elapsed := time.Since(start).Milliseconds()
		return resp, elapsed, doErr
	}

	resp, elapsed, err := doReq(http.MethodHead)
	if err == nil && resp != nil && (resp.StatusCode == http.StatusMethodNotAllowed || resp.StatusCode == http.StatusNotImplemented || resp.StatusCode == http.StatusBadRequest) {
		_ = resp.Body.Close()
		resp, elapsed, err = doReq(http.MethodGet)
	}

	if err != nil || resp == nil {
		st.Error = formatNetError(err)
		slog.Warn("healthcheck failed", "name", t.name, "url", t.url, "error", st.Error)
		return st
	}
	_ = resp.Body.Close()

	st.HTTPCode = resp.StatusCode
	st.LatencyMs = elapsed
	if (resp.StatusCode >= 200 && resp.StatusCode < 400) || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		st.Status = "up"
		st.Error = ""
		return st
	}

	st.Status = "down"
	st.Error = "HTTP " + strconv.Itoa(resp.StatusCode)
	slog.Warn("healthcheck http error", "name", t.name, "url", t.url, "code", resp.StatusCode, "latency_ms", elapsed)
	return st
}

// formatNetError converts verbose Go HTTP/net errors into short, clean French labels.
func formatNetError(err error) string {
	if err == nil {
		return "Réponse vide"
	}
	raw := err.Error()
	switch {
	case strings.Contains(raw, "deadline exceeded") || strings.Contains(raw, "i/o timeout") || strings.Contains(raw, "Timeout"):
		return "Délai dépassé"
	case strings.Contains(raw, "connection refused"):
		return "Connexion refusée"
	case strings.Contains(raw, "no such host"):
		return "DNS introuvable"
	case strings.Contains(raw, "no route to host"):
		return "Aucune route vers l'hôte"
	case strings.Contains(raw, "network is unreachable"):
		return "Réseau inaccessible"
	case strings.Contains(raw, "x509:") || strings.Contains(raw, "certificate"):
		return "Erreur certificat TLS"
	case strings.Contains(raw, "EOF"):
		return "Connexion interrompue"
	case strings.Contains(raw, "trop de redirections"):
		return "Trop de redirections"
	default:
		// Strip Go's verbose `Head "https://...": ` prefix if present.
		if idx := strings.LastIndex(raw, ": "); idx >= 0 && idx+2 < len(raw) {
			return raw[idx+2:]
		}
		return raw
	}
}

func (m *Monitor) currentAlertThreshold() int {
	if m.store != nil {
		if raw, err := m.store.GetSetting("alerts_threshold"); err == nil && raw != "" {
			if v, convErr := strconv.Atoi(strings.TrimSpace(raw)); convErr == nil && v >= 1 && v <= 10 {
				return v
			}
		}
	}
	return 2
}

// SendTestAlert dispatches a test message using the currently configured alert provider.
func (m *Monitor) SendTestAlert() error {
	title := "Dadash — Test d'alerte"
	body := "Les notifications automatiques fonctionnent correctement."
	return m.sendAlert(title, body, "up")
}

func (m *Monitor) dispatchTransitionAlert(st ServiceStatus) {
	if m.store == nil {
		return
	}
	enabled, _ := m.store.GetSetting("alerts_enabled")
	if enabled != "true" {
		return
	}
	var title, body string
	if st.Status == "down" {
		title = fmt.Sprintf("🔴 %s est hors ligne", st.Name)
		body = fmt.Sprintf("URL : %s\nErreur : %s", st.URL, st.Error)
	} else {
		title = fmt.Sprintf("🟢 %s est de nouveau en ligne", st.Name)
		body = fmt.Sprintf("URL : %s\nHTTP %d · %d ms", st.URL, st.HTTPCode, st.LatencyMs)
	}
	if err := m.sendAlert(title, body, st.Status); err != nil {
		slog.Warn("alert dispatch failed", "service", st.Name, "error", err)
	}
}

func (m *Monitor) sendAlert(title, body, status string) error {
	provider, _ := m.store.GetSetting("alerts_provider")
	targetURL, _ := m.store.GetSetting("alerts_webhook_url")
	token, _ := m.store.GetSetting("alerts_token")
	m.mu.RLock()
	dec := m.decryptFn
	m.mu.RUnlock()
	if dec != nil {
		if targetURL != "" {
			if plain, decErr := dec(targetURL); decErr == nil {
				targetURL = plain
			}
		}
		if token != "" {
			if plain, decErr := dec(token); decErr == nil {
				token = plain
			}
		}
	}
	chatID, _ := m.store.GetSetting("alerts_chat_id")
	targetURL = strings.TrimSpace(targetURL)
	if targetURL == "" && provider != "telegram" {
		return errors.New("URL d'alerte non configurée")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()

	var req *http.Request
	var err error
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "ntfy":
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, targetURL, strings.NewReader(body))
		if err == nil {
			req.Header.Set("Title", title)
			if status == "down" {
				req.Header.Set("Priority", "high")
			}
			if token != "" {
				req.Header.Set("Authorization", "Bearer "+token)
			}
		}
	case "discord":
		color := 0x22c55e
		if status == "down" {
			color = 0xef4444
		}
		payload, _ := json.Marshal(map[string]any{
			"embeds": []map[string]any{{
				"title":       title,
				"description": body,
				"color":       color,
			}},
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
	case "gotify":
		endpoint := strings.TrimRight(targetURL, "/") + "/message"
		if token != "" {
			endpoint += "?token=" + url.QueryEscape(token)
		}
		prio := 4
		if status == "down" {
			prio = 8
		}
		payload, _ := json.Marshal(map[string]any{
			"title":    title,
			"message":  body,
			"priority": prio,
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
	case "telegram":
		if token == "" || chatID == "" {
			return errors.New("token bot et chat_id requis pour Telegram")
		}
		endpoint := fmt.Sprintf("https://api.telegram.org/bot%s/sendMessage", token)
		payload, _ := json.Marshal(map[string]any{
			"chat_id": chatID,
			"text":    title + "\n" + body,
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
	case "webhook":
		payload, _ := json.Marshal(map[string]any{
			"title":     title,
			"message":   body,
			"status":    status,
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
			if token != "" {
				req.Header.Set("Authorization", "Bearer "+token)
			}
		}
	default:
		return errors.New("fournisseur d'alerte inconnu")
	}

	if err != nil {
		return err
	}
	resp, err := m.alertClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return nil
}
