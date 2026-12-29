package dns

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "dns" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "dns",
		Name:                "DNS & Bloqueur (AdGuard / Pi-hole)",
		Description:         "Requêtes DNS du jour, publicités bloquées, % bloqué, état de protection et pause rapide.",
		Icon:                "shield",
		RequiresIntegration: true,
		IntegrationType:     "dns",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  30,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Requêtes, Bloquées, %)", Type: "boolean", Default: true},
			{Key: "show_controls", Label: "Afficher le bouton pause / protection", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":           true,
		"show_controls":        true,
		"refresh_interval_sec": 60,
	}
}

func newClient(skipTLS bool) *http.Client {
	return &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: skipTLS}, //nolint:gosec
		},
	}
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration AdGuard Home / Pi-hole associée")
	}
	base := strings.TrimRight(strings.TrimSpace(req.Integration.BaseURL), "/")
	svc := strings.ToLower(strings.TrimSpace(req.Integration.Type))
	if svc == "pi-hole" || svc == "pihole" {
		return fetchPiHole(ctx, base, req.Integration)
	}
	return fetchAdGuard(ctx, base, req.Integration)
}

func setAdGuardAuth(r *http.Request, secret string) {
	if secret != "" {
		r.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(secret)))
	}
}

func fetchAdGuard(ctx context.Context, base string, ic *widgets.IntegrationConfig) (any, error) {
	client := newClient(ic.SkipTLSVerify)

	var stats struct {
		NumDNSQueries       int64   `json:"num_dns_queries"`
		NumBlockedFiltering int64   `json:"num_blocked_filtering"`
		AvgProcessingTime   float64 `json:"avg_processing_time"`
	}
	r1, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/control/stats", nil)
	if err != nil {
		return nil, err
	}
	setAdGuardAuth(r1, ic.Secret)
	resp1, err := client.Do(r1)
	if err != nil {
		return nil, fmt.Errorf("AdGuard Home inaccessible: %w", err)
	}
	defer resp1.Body.Close()
	if resp1.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("AdGuard Home HTTP %d", resp1.StatusCode)
	}
	if err := json.NewDecoder(resp1.Body).Decode(&stats); err != nil {
		return nil, err
	}

	protectionEnabled := true
	r2, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/control/status", nil)
	setAdGuardAuth(r2, ic.Secret)
	if resp2, err := client.Do(r2); err == nil {
		defer resp2.Body.Close()
		var st struct {
			ProtectionEnabled bool `json:"protection_enabled"`
		}
		if resp2.StatusCode == http.StatusOK && json.NewDecoder(resp2.Body).Decode(&st) == nil {
			protectionEnabled = st.ProtectionEnabled
		}
	}

	pct := 0.0
	if stats.NumDNSQueries > 0 {
		pct = (float64(stats.NumBlockedFiltering) * 100) / float64(stats.NumDNSQueries)
	}

	return map[string]any{
		"status":             "online",
		"service_type":       "adguard-home",
		"queries":            stats.NumDNSQueries,
		"blocked":            stats.NumBlockedFiltering,
		"blocked_pct":        pct,
		"avg_latency_ms":     stats.AvgProcessingTime * 1000,
		"protection_enabled": protectionEnabled,
		"base_url":           base,
	}, nil
}

func fetchPiHole(ctx context.Context, base string, ic *widgets.IntegrationConfig) (any, error) {
	client := newClient(ic.SkipTLSVerify)
	u := base + "/admin/api.php?summaryRaw"
	if ic.Secret != "" {
		u += "&auth=" + url.QueryEscape(ic.Secret)
	}
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(r)
	if err != nil {
		return nil, fmt.Errorf("Pi-hole inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Pi-hole HTTP %d", resp.StatusCode)
	}

	var stats struct {
		DNSQueriesToday    int64   `json:"dns_queries_today"`
		AdsBlockedToday    int64   `json:"ads_blocked_today"`
		AdsPercentageToday float64 `json:"ads_percentage_today"`
		Status             string  `json:"status"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&stats); err != nil {
		return nil, err
	}

	return map[string]any{
		"status":             "online",
		"service_type":       "pi-hole",
		"queries":            stats.DNSQueriesToday,
		"blocked":            stats.AdsBlockedToday,
		"blocked_pct":        stats.AdsPercentageToday,
		"protection_enabled": strings.EqualFold(stats.Status, "enabled"),
		"base_url":           base,
	}, nil
}

// ExecuteAction active, désactive ou met en pause (5 min) la protection DNS.
func ExecuteAction(ctx context.Context, ic *widgets.IntegrationConfig, action string) error {
	if ic == nil || ic.BaseURL == "" {
		return errors.New("intégration DNS non configurée")
	}
	base := strings.TrimRight(strings.TrimSpace(ic.BaseURL), "/")
	client := newClient(ic.SkipTLSVerify)
	svc := strings.ToLower(strings.TrimSpace(ic.Type))

	if svc == "pi-hole" || svc == "pihole" {
		param := ""
		switch action {
		case "pause_5m":
			param = "disable=300"
		case "disable":
			param = "disable"
		case "enable":
			param = "enable"
		default:
			return errors.New("action non supportée")
		}
		u := base + "/admin/api.php?" + param
		if ic.Secret != "" {
			u += "&auth=" + url.QueryEscape(ic.Secret)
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
			return fmt.Errorf("Pi-hole HTTP %d", resp.StatusCode)
		}
		return nil
	}

	// AdGuard Home
	bodyMap := map[string]any{}
	switch action {
	case "pause_5m":
		bodyMap["enabled"] = false
		bodyMap["duration"] = 300000
	case "disable":
		bodyMap["enabled"] = false
	case "enable":
		bodyMap["enabled"] = true
	default:
		return errors.New("action non supportée")
	}
	payload, _ := json.Marshal(bodyMap)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/control/protection", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	setAdGuardAuth(req, ic.Secret)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("AdGuard Home HTTP %d", resp.StatusCode)
	}
	return nil
}
