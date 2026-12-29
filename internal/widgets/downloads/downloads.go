package downloads

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "downloads" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "downloads",
		Name:                "Téléchargements (qBittorrent / SABnzbd)",
		Description:         "Vitesse DL/UL en direct, téléchargements actifs avec progression et pause/reprise rapide.",
		Icon:                "download",
		RequiresIntegration: true,
		IntegrationType:     "downloads",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  15,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les vitesses & compteurs", Type: "boolean", Default: true},
			{Key: "show_items", Label: "Afficher les téléchargements actifs", Type: "boolean", Default: true},
			{Key: "show_controls", Label: "Afficher les boutons pause / reprise", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre d'éléments affichés", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":           true,
		"show_items":           true,
		"show_controls":        true,
		"recent_limit":         "5",
		"refresh_interval_sec": 30,
	}
}

type transferItem struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	ProgressPct int     `json:"progress_pct"`
	SpeedBytes  int64   `json:"speed_bytes"`
	ETA         string  `json:"eta"`
	State       string  `json:"state"`
	Paused      bool    `json:"paused"`
	Ratio       float64 `json:"ratio,omitempty"`
}

func newClient(skipTLS bool) *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{
		Timeout: 6 * time.Second,
		Jar:     jar,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: skipTLS}, //nolint:gosec
		},
	}
}

func loginQBit(ctx context.Context, client *http.Client, base, secret string) error {
	u, p, ok := strings.Cut(secret, ":")
	if !ok || u == "" {
		return nil
	}
	form := url.Values{"username": {u}, "password": {p}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v2/auth/login", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Referer", base)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("auth qBittorrent HTTP %d", resp.StatusCode)
	}
	return nil
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration qBittorrent / SABnzbd associée")
	}
	base := strings.TrimRight(strings.TrimSpace(req.Integration.BaseURL), "/")
	svc := strings.ToLower(strings.TrimSpace(req.Integration.Type))
	if svc == "sabnzbd" {
		return fetchSABnzbd(ctx, base, req.Integration)
	}
	return fetchQBit(ctx, base, req.Integration)
}

func fetchQBit(ctx context.Context, base string, ic *widgets.IntegrationConfig) (any, error) {
	client := newClient(ic.SkipTLSVerify)
	if err := loginQBit(ctx, client, base, ic.Secret); err != nil {
		return nil, err
	}

	var info struct {
		DLInfoSpeed int64  `json:"dl_info_speed"`
		UPInfoSpeed int64  `json:"up_info_speed"`
		ConnStatus  string `json:"connection_status"`
	}
	r1, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/v2/transfer/info", nil)
	if err != nil {
		return nil, err
	}
	resp1, err := client.Do(r1)
	if err != nil {
		return nil, fmt.Errorf("qBittorrent inaccessible: %w", err)
	}
	defer resp1.Body.Close()
	if resp1.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("qBittorrent HTTP %d", resp1.StatusCode)
	}
	if err := json.NewDecoder(resp1.Body).Decode(&info); err != nil {
		return nil, err
	}

	var torrents []struct {
		Hash     string  `json:"hash"`
		Name     string  `json:"name"`
		Progress float64 `json:"progress"`
		DLSpeed  int64   `json:"dlspeed"`
		ETA      int64   `json:"eta"`
		State    string  `json:"state"`
		Ratio    float64 `json:"ratio"`
	}
	r2, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/v2/torrents/info?sort=added_on&reverse=true", nil)
	if resp2, err := client.Do(r2); err == nil {
		defer resp2.Body.Close()
		if resp2.StatusCode == http.StatusOK {
			_ = json.NewDecoder(resp2.Body).Decode(&torrents)
		}
	}

	activeCount := 0
	pausedCount := 0
	items := make([]transferItem, 0, 8)
	for _, t := range torrents {
		st := strings.ToLower(t.State)
		isPaused := strings.Contains(st, "paused") || strings.Contains(st, "stopped")
		if isPaused {
			pausedCount++
		}
		isDownloading := st == "downloading" || st == "forceddl" || st == "metadl" || st == "stalleddl" || st == "queueddl"
		if isDownloading || t.DLSpeed > 0 {
			activeCount++
		}
		if len(items) < 8 && (isDownloading || isPaused || t.Progress < 1) {
			pct := int(math.Round(t.Progress * 100))
			if pct > 100 {
				pct = 100
			}
			items = append(items, transferItem{
				ID:          t.Hash,
				Name:        t.Name,
				ProgressPct: pct,
				SpeedBytes:  t.DLSpeed,
				ETA:         formatETA(t.ETA),
				State:       t.State,
				Paused:      isPaused,
				Ratio:       t.Ratio,
			})
		}
	}

	allPaused := len(torrents) > 0 && pausedCount == len(torrents)
	return map[string]any{
		"status":         "online",
		"service_type":   "qbittorrent",
		"dl_speed_bytes": info.DLInfoSpeed,
		"ul_speed_bytes": info.UPInfoSpeed,
		"active_count":   activeCount,
		"total_count":    len(torrents),
		"paused":         allPaused,
		"items":          items,
		"base_url":       base,
	}, nil
}

func fetchSABnzbd(ctx context.Context, base string, ic *widgets.IntegrationConfig) (any, error) {
	client := newClient(ic.SkipTLSVerify)
	u := base + "/api?mode=queue&output=json"
	if ic.Secret != "" {
		u += "&apikey=" + url.QueryEscape(ic.Secret)
	}
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(r)
	if err != nil {
		return nil, fmt.Errorf("SABnzbd inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("SABnzbd HTTP %d", resp.StatusCode)
	}

	var payload struct {
		Queue struct {
			Paused    bool   `json:"paused"`
			KBPerSec  string `json:"kbpersec"`
			NoOfSlots int    `json:"noofslots"`
			SizeLeft  string `json:"sizeleft"`
			Slots     []struct {
				NzoID      string `json:"nzo_id"`
				Filename   string `json:"filename"`
				Percentage string `json:"percentage"`
				TimeLeft   string `json:"timeleft"`
				Status     string `json:"status"`
			} `json:"slots"`
		} `json:"queue"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	kbps, _ := strconv.ParseFloat(payload.Queue.KBPerSec, 64)
	dlBytes := int64(kbps * 1024)
	items := make([]transferItem, 0, len(payload.Queue.Slots))
	for i, s := range payload.Queue.Slots {
		if i >= 8 {
			break
		}
		pct, _ := strconv.Atoi(strings.TrimSpace(s.Percentage))
		items = append(items, transferItem{
			ID:          s.NzoID,
			Name:        s.Filename,
			ProgressPct: pct,
			ETA:         s.TimeLeft,
			State:       s.Status,
			Paused:      strings.EqualFold(s.Status, "Paused"),
		})
	}

	return map[string]any{
		"status":         "online",
		"service_type":   "sabnzbd",
		"dl_speed_bytes": dlBytes,
		"ul_speed_bytes": int64(0),
		"active_count":   payload.Queue.NoOfSlots,
		"total_count":    payload.Queue.NoOfSlots,
		"size_left":      payload.Queue.SizeLeft,
		"paused":         payload.Queue.Paused,
		"items":          items,
		"base_url":       base,
	}, nil
}

// ExecuteAction permet de mettre en pause ou reprendre les téléchargements côté serveur.
func ExecuteAction(ctx context.Context, ic *widgets.IntegrationConfig, action, targetID string) error {
	if ic == nil || ic.BaseURL == "" {
		return errors.New("intégration non configurée")
	}
	base := strings.TrimRight(strings.TrimSpace(ic.BaseURL), "/")
	client := newClient(ic.SkipTLSVerify)
	svc := strings.ToLower(strings.TrimSpace(ic.Type))

	if svc == "sabnzbd" {
		mode := ""
		switch action {
		case "pause_all":
			mode = "pause"
		case "resume_all":
			mode = "resume"
		default:
			return errors.New("action non supportée")
		}
		u := base + "/api?mode=" + mode + "&output=json"
		if ic.Secret != "" {
			u += "&apikey=" + url.QueryEscape(ic.Secret)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 400 {
			return fmt.Errorf("SABnzbd HTTP %d", resp.StatusCode)
		}
		return nil
	}

	// qBittorrent (supporte v4 /pause /resume et v5 /stop /start)
	if err := loginQBit(ctx, client, base, ic.Secret); err != nil {
		return err
	}
	hashes := "all"
	if strings.TrimSpace(targetID) != "" {
		hashes = strings.TrimSpace(targetID)
	}
	var endpoints []string
	switch action {
	case "pause_all", "pause_item":
		endpoints = []string{"/api/v2/torrents/stop", "/api/v2/torrents/pause"}
	case "resume_all", "resume_item":
		endpoints = []string{"/api/v2/torrents/start", "/api/v2/torrents/resume"}
	default:
		return errors.New("action non supportée")
	}
	var lastErr error
	for _, ep := range endpoints {
		form := url.Values{"hashes": {hashes}}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+ep, strings.NewReader(form.Encode()))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Referer", base)
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		_ = resp.Body.Close()
		if resp.StatusCode < 400 {
			return nil
		}
		lastErr = fmt.Errorf("qBittorrent HTTP %d", resp.StatusCode)
	}
	return lastErr
}

func formatETA(sec int64) string {
	if sec <= 0 || sec >= 8640000 {
		return ""
	}
	if sec < 60 {
		return fmt.Sprintf("%ds", sec)
	}
	mins := sec / 60
	if mins < 60 {
		return fmt.Sprintf("%dm", mins)
	}
	hrs := mins / 60
	return fmt.Sprintf("%dh%02d", hrs, mins%60)
}
