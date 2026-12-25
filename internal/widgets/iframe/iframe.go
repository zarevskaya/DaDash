package iframe

import (
	"context"
	"strings"

	"dashdash/internal/widgets"
)

// Provider implémente le widget de page web embarquée (iframe).
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "iframe" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "iframe",
		Name:               "Page embarquée (iframe)",
		Description:        "Affiche une page web, un graphique Grafana ou un flux local directement dans une tuile.",
		Icon:               "globe",
		DefaultColSpan:     6,
		DefaultCacheTTLSec: 0,
		Fields: []widgets.ConfigField{
			{Key: "url", Label: "URL HTTP(S) à embarquer", Type: "text", Placeholder: "http://grafana.local:3000/d-solo/..."},
			{Key: "allow_fullscreen", Label: "Autoriser le plein écran", Type: "boolean", Default: true},
			{Key: "sandbox", Label: "Mode sandbox sécurisé (recommandé)", Type: "boolean", Default: false},
			{Key: "refresh_interval_sec", Label: "Recharger l'iframe (secondes, 0 = désactivé)", Type: "number", Default: 0},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"url":                  "",
		"allow_fullscreen":     true,
		"sandbox":              false,
		"refresh_interval_sec": 0,
	}
}

func (p *Provider) FetchData(_ context.Context, req widgets.FetchRequest) (any, error) {
	rawURL, _ := req.Config["url"].(string)
	rawURL = strings.TrimSpace(rawURL)
	allowFS, _ := req.Config["allow_fullscreen"].(bool)
	if _, ok := req.Config["allow_fullscreen"]; !ok {
		allowFS = true
	}
	sandbox, _ := req.Config["sandbox"].(bool)

	return map[string]any{
		"url":              rawURL,
		"allow_fullscreen": allowFS,
		"sandbox":          sandbox,
	}, nil
}
