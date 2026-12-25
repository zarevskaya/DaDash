package komga

import (
	"context"
	"crypto/tls"
	"encoding/base64"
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

func (p *Provider) Type() string { return "komga" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "komga",
		Name:                "Komga",
		Description:         "Séries, livres, lectures en cours et derniers ajouts depuis votre serveur Komga.",
		Icon:                "book-open",
		RequiresIntegration: true,
		IntegrationType:     "komga",
		DefaultColSpan:      4,
		DefaultCacheTTLSec:  300,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Séries, Livres, Bibliothèques)", Type: "boolean", Default: true},
			{Key: "show_ondeck", Label: "Afficher les lectures en cours (On Deck)", Type: "boolean", Default: true},
			{Key: "show_latest", Label: "Afficher les derniers livres ajoutés", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre d'éléments par liste", Type: "select", Options: []string{"3", "5", "8"}, Default: "4"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":   true,
		"show_ondeck":  true,
		"show_latest":  true,
		"recent_limit": "4",
	}
}

type pageResp struct {
	TotalElements int64 `json:"totalElements"`
}

type onDeckResp struct {
	Content []struct {
		ID           string `json:"id"`
		SeriesTitle  string `json:"seriesTitle"`
		Name         string `json:"name"`
		Number       string `json:"number"`
		Media        struct {
			PagesCount int `json:"pagesCount"`
		} `json:"media"`
		ReadProgress *struct {
			Page      int  `json:"page"`
			Completed bool `json:"completed"`
		} `json:"readProgress"`
	} `json:"content"`
}

type recentItem struct {
	ID          string `json:"id"`
	SeriesTitle string `json:"series_title"`
	BookName    string `json:"book_name"`
	Page        int    `json:"page"`
	PagesCount  int    `json:"pages_count"`
	ProgressPct int    `json:"progress_pct"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Komga associée")
	}
	baseURL := strings.TrimRight(req.Integration.BaseURL, "/")
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: req.Integration.SkipTLSVerify}, //nolint:gosec
		},
	}

	var seriesPage pageResp
	if err := doJSON(ctx, client, baseURL+"/api/v1/series?size=1", req.Integration.Secret, &seriesPage); err != nil {
		return nil, fmt.Errorf("Komga inaccessible: %w", err)
	}

	var booksPage pageResp
	if err := doJSON(ctx, client, baseURL+"/api/v1/books?size=1", req.Integration.Secret, &booksPage); err != nil {
		return nil, fmt.Errorf("erreur livres Komga: %w", err)
	}

	var libs []any
	_ = doJSON(ctx, client, baseURL+"/api/v1/libraries", req.Integration.Secret, &libs)

	var onDeck onDeckResp
	_ = doJSON(ctx, client, baseURL+"/api/v1/books/ondeck?size=8", req.Integration.Secret, &onDeck)

	var latestResp onDeckResp
	_ = doJSON(ctx, client, baseURL+"/api/v1/books/latest?size=8", req.Integration.Secret, &latestResp)

	mapBooks := func(src onDeckResp) []recentItem {
		out := make([]recentItem, 0, len(src.Content))
		for _, b := range src.Content {
			page := 0
			if b.ReadProgress != nil {
				page = b.ReadProgress.Page
			}
			pct := 0
			if b.Media.PagesCount > 0 {
				pct = (page * 100) / b.Media.PagesCount
			}
			out = append(out, recentItem{
				ID:          b.ID,
				SeriesTitle: b.SeriesTitle,
				BookName:    b.Name,
				Page:        page,
				PagesCount:  b.Media.PagesCount,
				ProgressPct: pct,
			})
		}
		return out
	}

	return map[string]any{
		"status":       "online",
		"series_count": seriesPage.TotalElements,
		"books_count":  booksPage.TotalElements,
		"libraries":    len(libs),
		"recent":       mapBooks(onDeck),
		"latest":       mapBooks(latestResp),
		"base_url":     baseURL,
	}, nil
}

func doJSON(ctx context.Context, client *http.Client, endpoint, secret string, dst any) error {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	r.Header.Set("Accept", "application/json")
	if secret != "" {
		// Supporte X-API-Key (recommandé) ou user:password en Basic Auth
		if strings.Contains(secret, ":") {
			r.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(secret)))
		} else {
			r.Header.Set("X-API-Key", secret)
		}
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
