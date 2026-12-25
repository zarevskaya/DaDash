package widgets

import (
	"context"
	"sort"
	"time"
)

// ConfigField décrit un champ de configuration généré dynamiquement dans l'UI.
type ConfigField struct {
	Key         string   `json:"key"`
	Label       string   `json:"label"`
	Type        string   `json:"type"` // "text", "number", "boolean", "select"
	Placeholder string   `json:"placeholder,omitempty"`
	Options     []string `json:"options,omitempty"`
	Default     any      `json:"default,omitempty"`
}

// WidgetMeta décrit un type de widget disponible dans le catalogue.
type WidgetMeta struct {
	Type                string        `json:"type"`
	Name                string        `json:"name"`
	Description         string        `json:"description"`
	Icon                string        `json:"icon"`
	RequiresIntegration bool          `json:"requires_integration"`
	IntegrationType     string        `json:"integration_type,omitempty"`
	DefaultColSpan      int           `json:"default_col_span"`
	DefaultCacheTTLSec  int           `json:"default_cache_ttl_sec"`
	PreviewOnly         bool          `json:"preview_only,omitempty"` // true pour les modules V2
	Fields              []ConfigField `json:"fields"`
}

// IntegrationConfig contient les paramètres de connexion déchiffrés en mémoire uniquement.
type IntegrationConfig struct {
	ID            string
	Type          string
	Name          string
	BaseURL       string
	Secret        string // Jamais sérialisé ni retourné au client
	AuthType      string // none, header, bearer, basic, query
	AuthHeader    string // Nom du header ou query param
	AuthPrefix    string // Préfixe optionnel (ex: "PVEAPIToken=")
	CacheTTL      time.Duration
	SkipTLSVerify bool
}

// FetchRequest est transmis à chaque WidgetProvider lors du rafraîchissement des données.
type FetchRequest struct {
	WidgetID    string
	Config      map[string]any
	Integration *IntegrationConfig
	DefaultTZ   string
}

// WidgetProvider est l'interface modulaire que tout widget backend doit implémenter.
type WidgetProvider interface {
	Type() string
	Metadata() WidgetMeta
	DefaultConfig() map[string]any
	FetchData(ctx context.Context, req FetchRequest) (any, error)
}

// Registry centralise tous les providers enregistrés.
type Registry struct {
	providers map[string]WidgetProvider
}

// NewRegistry crée un nouveau registre vide.
func NewRegistry() *Registry {
	return &Registry{
		providers: make(map[string]WidgetProvider),
	}
}

// Register enregistre un provider de widget.
func (r *Registry) Register(p WidgetProvider) {
	r.providers[p.Type()] = p
}

// Get retourne un provider par son type.
func (r *Registry) Get(widgetType string) (WidgetProvider, bool) {
	p, ok := r.providers[widgetType]
	return p, ok
}

// Catalog retourne les métadonnées triées de tous les widgets disponibles.
func (r *Registry) Catalog() []WidgetMeta {
	out := make([]WidgetMeta, 0, len(r.providers))
	for _, p := range r.providers {
		out = append(out, p.Metadata())
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Name < out[j].Name
	})
	return out
}
