package actions

import (
	"context"

	"dashdash/internal/widgets"
)

// Provider implémente un widget de boutons d'action HTTP / Webhooks (exécutés côté serveur).
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "actions" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "actions",
		Name:               "Actions rapides (Webhooks)",
		Description:        "Boutons déclenchant des requêtes HTTP (GET/POST/PUT) côté serveur (n8n, Home Assistant, scripts...).",
		Icon:               "zap",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 0,
		Fields:             []widgets.ConfigField{},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"buttons": []map[string]any{},
	}
}

func (p *Provider) FetchData(_ context.Context, req widgets.FetchRequest) (any, error) {
	buttons := req.Config["buttons"]
	if buttons == nil {
		buttons = []any{}
	}
	return map[string]any{
		"buttons": buttons,
	}, nil
}
