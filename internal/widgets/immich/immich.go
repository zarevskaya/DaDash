package immich

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "immich" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "immich",
		Name:                "Immich",
		Description:         "Statistiques photos, vidéos et espace de stockage depuis votre instance Immich.",
		Icon:                "image",
		RequiresIntegration: true,
		IntegrationType:     "immich",
		DefaultColSpan:      4,
		DefaultCacheTTLSec:  300,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Photos, Vidéos, Bibliothèque)", Type: "boolean", Default: true},
			{Key: "show_storage", Label: "Afficher la barre de stockage disque", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":   true,
		"show_storage": true,
	}
}

type statsResp struct {
	Photos int64 `json:"photos"`
	Videos int64 `json:"videos"`
	Usage  int64 `json:"usage"`
}

type storageResp struct {
	DiskSize           string  `json:"diskSize"`
	DiskUse            string  `json:"diskUse"`
	DiskAvailable      string  `json:"diskAvailable"`
	DiskUsagePercentage float64 `json:"diskUsagePercentage"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Immich associée")
	}
	baseURL := strings.TrimRight(req.Integration.BaseURL, "/")
	client := buildClient(req.Integration.SkipTLSVerify)

	// 1. Ping rapide
	pingReq, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/api/server/ping", nil)
	if err != nil {
		return nil, err
	}
	if req.Integration.Secret != "" {
		pingReq.Header.Set("x-api-key", req.Integration.Secret)
	}
	pingResp, err := client.Do(pingReq)
	if err != nil {
		return nil, fmt.Errorf("Immich inaccessible: %w", err)
	}
	_ = pingResp.Body.Close()
	if pingResp.StatusCode >= 400 {
		return nil, fmt.Errorf("Immich ping HTTP %d", pingResp.StatusCode)
	}

	// 2. Statistiques (photos, vidéos, usage)
	var stats statsResp
	if err := doJSON(ctx, client, baseURL+"/api/server/statistics", req.Integration.Secret, &stats); err != nil {
		return nil, fmt.Errorf("erreur stats Immich: %w", err)
	}

	// 3. Stockage disque (optionnel selon version/permissions clé API)
	var storage storageResp
	_ = doJSON(ctx, client, baseURL+"/api/server/storage", req.Integration.Secret, &storage)

	return map[string]any{
		"status":          "online",
		"photos":          stats.Photos,
		"videos":          stats.Videos,
		"usage_bytes":     stats.Usage,
		"usage_human":     formatBytes(stats.Usage),
		"disk_size":       storage.DiskSize,
		"disk_use":        storage.DiskUse,
		"disk_available":  storage.DiskAvailable,
		"disk_percentage": storage.DiskUsagePercentage,
		"base_url":        baseURL,
	}, nil
}

func doJSON(ctx context.Context, client *http.Client, endpoint, apiKey string, dst any) error {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	r.Header.Set("Accept", "application/json")
	if apiKey != "" {
		r.Header.Set("x-api-key", apiKey)
	}
	resp, err := client.Do(r)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(dst)
}

func buildClient(skipTLS bool) *http.Client {
	tr := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: skipTLS}, //nolint:gosec
	}
	return &http.Client{Timeout: 5 * time.Second, Transport: tr}
}

func formatBytes(b int64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d o", b)
	}
	div, exp := int64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	suffixes := []string{"Ko", "Mo", "Go", "To", "Po"}
	if exp >= len(suffixes) {
		exp = len(suffixes) - 1
	}
	return fmt.Sprintf("%.1f %s", float64(b)/float64(div), suffixes[exp])
}
