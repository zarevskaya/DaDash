package notes

import (
	"context"

	"dashdash/internal/widgets"
)

// Provider fournit un widget Notes / Pense-bête persisté dans la config du widget.
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "notes" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "notes",
		Name:               "Notes & Pense-bête",
		Description:        "Bloc-notes Markdown léger (IP internes, commandes homelab, checklists) modifiable en direct.",
		Icon:               "file-text",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 0,
		Fields: []widgets.ConfigField{
			{Key: "content", Label: "Contenu (Markdown léger)", Type: "textarea", Placeholder: "- [ ] Vérifier les backups\n- `192.168.1.10` : Proxmox"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"content": "### Homelab Notes\n- [ ] Vérifier les sauvegardes\n- Astuce : cliquez sur **Éditer** dans la carte pour modifier directement.",
	}
}

func (p *Provider) FetchData(_ context.Context, req widgets.FetchRequest) (any, error) {
	content, _ := req.Config["content"].(string)
	return map[string]any{
		"content": content,
	}, nil
}
