package clock

import (
	"context"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

var timezoneOptions = []string{
	"Europe/Paris",
	"Europe/London",
	"Europe/Brussels",
	"Europe/Zurich",
	"Europe/Berlin",
	"Europe/Madrid",
	"America/Montreal",
	"America/New_York",
	"America/Chicago",
	"America/Los_Angeles",
	"America/Sao_Paulo",
	"Asia/Dubai",
	"Asia/Tokyo",
	"Asia/Seoul",
	"Asia/Shanghai",
	"Asia/Singapore",
	"Australia/Sydney",
	"Pacific/Auckland",
	"UTC",
}

var countryAliases = map[string]string{
	"france":      "Europe/Paris",
	"paris":       "Europe/Paris",
	"belgique":    "Europe/Brussels",
	"suisse":      "Europe/Zurich",
	"allemagne":   "Europe/Berlin",
	"espagne":     "Europe/Madrid",
	"uk":          "Europe/London",
	"londres":     "Europe/London",
	"angleterre":  "Europe/London",
	"canada":      "America/Montreal",
	"quebec":      "America/Montreal",
	"montreal":    "America/Montreal",
	"usa":         "America/New_York",
	"new york":    "America/New_York",
	"los angeles": "America/Los_Angeles",
	"bresil":      "America/Sao_Paulo",
	"dubai":       "Asia/Dubai",
	"japon":       "Asia/Tokyo",
	"japan":       "Asia/Tokyo",
	"tokyo":       "Asia/Tokyo",
	"coree":       "Asia/Seoul",
	"seoul":       "Asia/Seoul",
	"chine":       "Asia/Shanghai",
	"singapour":   "Asia/Singapore",
	"australie":   "Australia/Sydney",
	"sydney":      "Australia/Sydney",
}

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "clock" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "clock",
		Name:               "Horloge & Date",
		Description:        "Affiche l'heure réelle et la date pour n'importe quel fuseau horaire.",
		Icon:               "clock",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 5,
		Fields: []widgets.ConfigField{
			{Key: "tz", Label: "Fuseau horaire", Type: "select", Options: timezoneOptions, Default: "Europe/Paris"},
			{Key: "custom_tz", Label: "Ou pays / fuseau IANA personnalisé (optionnel)", Type: "text", Placeholder: "ex: Japon, America/Denver"},
			{Key: "format", Label: "Format de l'heure", Type: "select", Options: []string{"24h", "12h"}, Default: "24h"},
			{Key: "show_time", Label: "Afficher l'heure", Type: "boolean", Default: true},
			{Key: "show_seconds", Label: "Afficher les secondes", Type: "boolean", Default: true},
			{Key: "show_date", Label: "Afficher la date", Type: "boolean", Default: true},
			{Key: "date_format", Label: "Format de date", Type: "select", Options: []string{"long", "short"}, Default: "long"},
			{Key: "show_tz", Label: "Afficher le badge fuseau horaire", Type: "boolean", Default: true},
			{Key: "layout", Label: "Disposition heure / date", Type: "select", Options: []string{"stacked", "auto", "horizontal"}, Default: "stacked"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"tz":           "Europe/Paris",
		"custom_tz":    "",
		"format":       "24h",
		"show_time":    true,
		"show_seconds": true,
		"show_date":    true,
		"date_format":  "long",
		"show_tz":      true,
		"layout":       "stacked",
	}
}

// ResolveTimezone résout un fuseau IANA ou un nom de pays/ville courant.
func ResolveTimezone(customTZ, selectedTZ, defaultTZ string) string {
	candidates := []string{customTZ, selectedTZ, defaultTZ, "Europe/Paris"}
	for _, raw := range candidates {
		c := strings.TrimSpace(raw)
		if c == "" {
			continue
		}
		if mapped, ok := countryAliases[strings.ToLower(c)]; ok {
			return mapped
		}
		if _, err := time.LoadLocation(c); err == nil {
			return c
		}
	}
	return "UTC"
}

func (p *Provider) FetchData(_ context.Context, req widgets.FetchRequest) (any, error) {
	customTZ, _ := req.Config["custom_tz"].(string)
	selectedTZ, _ := req.Config["tz"].(string)
	tzName := ResolveTimezone(customTZ, selectedTZ, req.DefaultTZ)

	loc, err := time.LoadLocation(tzName)
	if err != nil {
		loc = time.UTC
		tzName = "UTC"
	}
	now := time.Now().In(loc)
	_, offset := now.Zone()

	return map[string]any{
		"tz":             tzName,
		"unix_ms":        now.UnixMilli(),
		"iso":            now.Format(time.RFC3339),
		"offset_seconds": offset,
	}, nil
}
