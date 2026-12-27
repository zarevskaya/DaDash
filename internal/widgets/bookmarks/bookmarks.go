package bookmarks

import (
	"context"
	"database/sql"

	"dashdash/internal/db"
	"dashdash/internal/widgets"
)

type BookmarkItem struct {
	ID           string `json:"id"`
	WidgetID     string `json:"widget_id"`
	CategoryID   string `json:"category_id"`
	Name         string `json:"name"`
	URL          string `json:"url"`
	IconOverride string `json:"icon_override"`
	PingEnabled  bool   `json:"ping_enabled"`
	Position     int    `json:"position"`
}

type Category struct {
	ID       string         `json:"id"`
	WidgetID string         `json:"widget_id"`
	Name     string         `json:"name"`
	Position int            `json:"position"`
	Items    []BookmarkItem `json:"items"`
}

type Provider struct {
	store *db.Store
}

func New(store *db.Store) *Provider {
	return &Provider{store: store}
}

func (p *Provider) Type() string { return "bookmarks" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "bookmarks",
		Name:               "Applications & Favoris",
		Description:        "Raccourcis groupés par catégories avec icônes auto-récupérées et ping optionnel.",
		Icon:               "layout-grid",
		DefaultColSpan:     12,
		DefaultCacheTTLSec: 0, // Lu directement depuis SQLite
		Fields: []widgets.ConfigField{
			{Key: "columns", Label: "Colonnes par catégorie", Type: "select", Options: []string{"2", "3", "4", "5", "6", "auto"}, Default: "3"},
			{Key: "display_mode", Label: "Affichage des applications", Type: "select", Options: []string{"icon_name_url", "icon_name", "icon_url", "icon_only"}, Default: "icon_name_url"},
			{Key: "card_layout", Label: "Disposition icône / texte", Type: "select", Options: []string{"auto", "stacked", "horizontal"}, Default: "auto"},
			{Key: "frameless", Label: "Style sans cadre", Type: "boolean", Default: true},
			{Key: "show_ping", Label: "Afficher la pastille de statut (ping)", Type: "boolean", Default: true},
			{Key: "show_category_title", Label: "Afficher le titre des catégories", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"columns":             "3",
		"display_mode":        "icon_name_url",
		"card_layout":         "auto",
		"frameless":           true,
		"show_ping":           true,
		"show_category_title": true,
	}
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	catRows, err := p.store.DB.QueryContext(ctx,
		`SELECT id, widget_id, name, position FROM bookmark_categories WHERE widget_id = ? ORDER BY position ASC, name ASC`,
		req.WidgetID,
	)
	if err != nil {
		return nil, err
	}
	defer catRows.Close()

	var categories []Category
	catIndex := make(map[string]int)
	for catRows.Next() {
		var c Category
		if err := catRows.Scan(&c.ID, &c.WidgetID, &c.Name, &c.Position); err != nil {
			return nil, err
		}
		c.Items = []BookmarkItem{}
		catIndex[c.ID] = len(categories)
		categories = append(categories, c)
	}
	if err := catRows.Err(); err != nil {
		return nil, err
	}

	bmRows, err := p.store.DB.QueryContext(ctx, `
		SELECT b.id, COALESCE(NULLIF(b.widget_id, ''), c.widget_id, ''), b.category_id, b.name, b.url, b.icon_override, b.ping_enabled, b.position
		FROM bookmarks b
		LEFT JOIN bookmark_categories c ON c.id = b.category_id
		WHERE b.widget_id = ? OR c.widget_id = ?
		ORDER BY b.position ASC, b.name ASC
	`, req.WidgetID, req.WidgetID)
	if err != nil {
		return nil, err
	}
	defer bmRows.Close()

	freeItems := []BookmarkItem{}
	for bmRows.Next() {
		var item BookmarkItem
		var catID sql.NullString
		var pingInt int
		if err := bmRows.Scan(&item.ID, &item.WidgetID, &catID, &item.Name, &item.URL, &item.IconOverride, &pingInt, &item.Position); err != nil {
			return nil, err
		}
		item.PingEnabled = pingInt == 1
		if catID.Valid && catID.String != "" {
			item.CategoryID = catID.String
			if idx, ok := catIndex[item.CategoryID]; ok {
				categories[idx].Items = append(categories[idx].Items, item)
				continue
			}
		}
		item.CategoryID = ""
		freeItems = append(freeItems, item)
	}

	if categories == nil {
		categories = []Category{}
	}
	return map[string]any{"categories": categories, "free_items": freeItems}, bmRows.Err()
}
