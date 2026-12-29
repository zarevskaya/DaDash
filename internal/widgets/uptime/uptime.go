package uptime

import (
	"context"
	"crypto/tls"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"dashdash/internal/db"
	"dashdash/internal/healthcheck"
	"dashdash/internal/widgets"
)

// Provider vérifie en parallèle l'état en ligne / latence de plusieurs services HTTP(S).
type Provider struct {
	store  *db.Store
	mon    *healthcheck.Monitor
	client *http.Client
}

func New(store *db.Store, mon *healthcheck.Monitor) *Provider {
	return &Provider{
		store: store,
		mon:   mon,
		client: &http.Client{
			Timeout: 4 * time.Second,
			Transport: &http.Transport{
				DialContext: (&net.Dialer{
					Timeout:   3 * time.Second,
					KeepAlive: 30 * time.Second,
				}).DialContext,
				ForceAttemptHTTP2:   false,
				MaxIdleConns:        32,
				MaxIdleConnsPerHost: 8,
				IdleConnTimeout:     60 * time.Second,
				TLSHandshakeTimeout: 3 * time.Second,
				TLSClientConfig:     &tls.Config{InsecureSkipVerify: envInsecureTLS()}, //nolint:gosec
			},
		},
	}
}

func envInsecureTLS() bool {
	raw := strings.TrimSpace(os.Getenv("HEALTHCHECK_INSECURE_TLS"))
	return raw == "" || strings.EqualFold(raw, "true") || raw == "1"
}

func (p *Provider) Type() string { return "uptime" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "uptime",
		Name:               "Statut des services (Uptime)",
		Description:        "Tableau récapitulatif en ligne/hors ligne et latence des favoris surveillés ou d'une liste d'URLs.",
		Icon:               "activity",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 30,
		Fields: []widgets.ConfigField{
			{Key: "source", Label: "Source des services", Type: "select", Options: []string{"bookmarks", "custom"}, Default: "bookmarks"},
			{Key: "targets", Label: "Liste personnalisée (Nom | URL, une par ligne)", Type: "textarea", Placeholder: "Jellyfin | http://192.168.1.10:8096\nProxmox | https://192.168.1.20:8006"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"source":               "bookmarks",
		"targets":              "",
		"refresh_interval_sec": 60,
	}
}

type target struct {
	Name string
	URL  string
}

type Result struct {
	ID         string `json:"id,omitempty"`
	Name       string `json:"name"`
	URL        string `json:"url"`
	Online     bool   `json:"online"`
	StatusCode int    `json:"status_code,omitempty"`
	LatencyMs  int64  `json:"latency_ms"`
	Error      string `json:"error,omitempty"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	source, _ := req.Config["source"].(string)
	var targets []target

	if source != "custom" && p.mon != nil {
		snap := p.mon.Snapshot()
		results := make([]Result, 0, len(snap))
		onlineCount := 0
		for _, s := range snap {
			online := s.Status == "up"
			if online {
				onlineCount++
			}
			results = append(results, Result{
				ID:         s.ID,
				Name:       s.Name,
				URL:        s.URL,
				Online:     online,
				StatusCode: s.HTTPCode,
				LatencyMs:  s.LatencyMs,
				Error:      s.Error,
			})
		}
		return map[string]any{
			"total":    len(results),
			"online":   onlineCount,
			"offline":  len(results) - onlineCount,
			"services": results,
		}, nil
	}

	if source == "custom" {
		raw, _ := req.Config["targets"].(string)
		for _, line := range strings.Split(raw, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			parts := strings.SplitN(line, "|", 2)
			if len(parts) == 2 {
				name := strings.TrimSpace(parts[0])
				u := strings.TrimSpace(parts[1])
				if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
					targets = append(targets, target{Name: name, URL: u})
				}
			} else if strings.HasPrefix(line, "http://") || strings.HasPrefix(line, "https://") {
				targets = append(targets, target{Name: line, URL: line})
			}
		}
	} else {
		rows, err := p.store.DB.Query(`SELECT name, url FROM bookmarks WHERE ping_enabled = 1 ORDER BY name ASC LIMIT 30`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var t target
				if err := rows.Scan(&t.Name, &t.URL); err == nil {
					targets = append(targets, t)
				}
			}
		}
	}

	if len(targets) > 30 {
		targets = targets[:30]
	}

	results := make([]Result, len(targets))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)

	for i, tgt := range targets {
		wg.Add(1)
		go func(idx int, t target) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			r := Result{Name: t.Name, URL: t.URL}
			start := time.Now()
			doReq := func(method string) (*http.Response, error) {
				cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				hreq, err := http.NewRequestWithContext(cctx, method, t.URL, nil)
				if err != nil {
					return nil, err
				}
				return p.client.Do(hreq)
			}

			resp, err := doReq(http.MethodHead)
			if err == nil && resp != nil && (resp.StatusCode == http.StatusMethodNotAllowed || resp.StatusCode == http.StatusNotImplemented) {
				_ = resp.Body.Close()
				resp, err = doReq(http.MethodGet)
			} else if err != nil {
				resp, err = doReq(http.MethodGet)
			}
			if err == nil && resp != nil {
				_ = resp.Body.Close()
				r.StatusCode = resp.StatusCode
				r.Online = resp.StatusCode < 500
				r.LatencyMs = time.Since(start).Milliseconds()
				if !r.Online {
					slog.Warn("uptime ping server error", "name", t.Name, "url", t.URL, "status", resp.StatusCode, "elapsed_ms", r.LatencyMs)
				}
			} else if err != nil {
				r.Error = err.Error()
				slog.Warn("uptime ping failed", "name", t.Name, "url", t.URL, "error", r.Error, "elapsed_ms", time.Since(start).Milliseconds())
			}
			results[idx] = r
		}(i, tgt)
	}
	wg.Wait()

	onlineCount := 0
	for _, r := range results {
		if r.Online {
			onlineCount++
		}
	}

	return map[string]any{
		"total":    len(results),
		"online":   onlineCount,
		"offline":  len(results) - onlineCount,
		"services": results,
	}, nil
}
