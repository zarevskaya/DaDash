package radarr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "radarr" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "radarr",
		Name:                "Radarr",
		Description:         "Catalogue de films, manquants, téléchargements en cours, sorties à venir et derniers ajouts.",
		Icon:                "film",
		RequiresIntegration: true,
		IntegrationType:     "radarr",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  60,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Films, Manquants, File)", Type: "boolean", Default: true},
			{Key: "show_queue", Label: "Afficher les téléchargements en cours", Type: "boolean", Default: true},
			{Key: "show_upcoming", Label: "Afficher les sorties à venir (30 jours)", Type: "boolean", Default: true},
			{Key: "show_recent", Label: "Afficher les derniers films ajoutés", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre d'éléments par liste", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":    true,
		"show_queue":    true,
		"show_upcoming": true,
		"show_recent":   true,
		"recent_limit":  "5",
	}
}

type movieItem struct {
	ID              int64  `json:"id"`
	Title           string `json:"title"`
	Year            int    `json:"year"`
	Monitored       bool   `json:"monitored"`
	HasFile         bool   `json:"hasFile"`
	SizeOnDisk      int64  `json:"sizeOnDisk"`
	Added           string `json:"added"`
	TitleSlug       string `json:"titleSlug"`
	DigitalRelease  string `json:"digitalRelease"`
	PhysicalRelease string `json:"physicalRelease"`
	InCinemas       string `json:"inCinemas"`
}

type queueResp struct {
	TotalRecords int `json:"totalRecords"`
	Records      []struct {
		Title                 string  `json:"title"`
		Status                string  `json:"status"`
		TrackedDownloadStatus string  `json:"trackedDownloadStatus"`
		Size                  float64 `json:"size"`
		SizeLeft              float64 `json:"sizeleft"`
		TimeLeft              string  `json:"timeleft"`
		Movie                 *struct {
			Title     string `json:"title"`
			Year      int    `json:"year"`
			TitleSlug string `json:"titleSlug"`
		} `json:"movie"`
		Quality *struct {
			Quality *struct {
				Name string `json:"name"`
			} `json:"quality"`
		} `json:"quality"`
	} `json:"records"`
}

type queueOut struct {
	Title       string `json:"title"`
	Year        int    `json:"year"`
	Quality     string `json:"quality"`
	Status      string `json:"status"`
	ProgressPct int    `json:"progress_pct"`
	TimeLeft    string `json:"time_left"`
	Slug        string `json:"slug"`
}

type movieOut struct {
	Title       string `json:"title"`
	Year        int    `json:"year"`
	HasFile     bool   `json:"has_file"`
	ReleaseDate string `json:"release_date,omitempty"`
	Slug        string `json:"slug"`
}

func decodeViaJSON(raw any, dst any) error {
	b, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Radarr associée")
	}

	ic := *req.Integration
	if ic.AuthType == "" || ic.AuthType == "none" {
		if ic.Secret != "" {
			ic.AuthType = "header"
			if ic.AuthHeader == "" {
				ic.AuthHeader = "X-Api-Key"
			}
		}
	}

	rawMovies, err := customapi.FetchJSON(ctx, &ic, "/api/v3/movie")
	if err != nil {
		return nil, fmt.Errorf("Radarr /api/v3/movie: %w", err)
	}
	var movies []movieItem
	if err := decodeViaJSON(rawMovies, &movies); err != nil {
		return nil, fmt.Errorf("décodage films Radarr: %w", err)
	}

	var missingCount, downloadedCount, totalSize int64
	for _, m := range movies {
		if m.HasFile {
			downloadedCount++
		} else if m.Monitored {
			missingCount++
		}
		totalSize += m.SizeOnDisk
	}

	// Derniers films ajoutés (triés par date d'ajout décroissante)
	sorted := make([]movieItem, len(movies))
	copy(sorted, movies)
	sort.Slice(sorted, func(i, j int) bool {
		return sorted[i].Added > sorted[j].Added
	})
	recent := make([]movieOut, 0, 8)
	for i := 0; i < len(sorted) && i < 8; i++ {
		m := sorted[i]
		recent = append(recent, movieOut{
			Title:   m.Title,
			Year:    m.Year,
			HasFile: m.HasFile,
			Slug:    m.TitleSlug,
		})
	}

	// File de téléchargement active
	queueItems := make([]queueOut, 0)
	queueTotal := 0
	if rawQ, err := customapi.FetchJSON(ctx, &ic, "/api/v3/queue?page=1&pageSize=8&includeMovie=true"); err == nil {
		var q queueResp
		if decodeViaJSON(rawQ, &q) == nil {
			queueTotal = q.TotalRecords
			for _, rec := range q.Records {
				title := rec.Title
				year := 0
				slug := ""
				if rec.Movie != nil && rec.Movie.Title != "" {
					title = rec.Movie.Title
					year = rec.Movie.Year
					slug = rec.Movie.TitleSlug
				}
				qual := ""
				if rec.Quality != nil && rec.Quality.Quality != nil {
					qual = rec.Quality.Quality.Name
				}
				pct := 0
				if rec.Size > 0 {
					pct = int(math.Round(((rec.Size - rec.SizeLeft) / rec.Size) * 100))
					if pct < 0 {
						pct = 0
					}
					if pct > 100 {
						pct = 100
					}
				}
				queueItems = append(queueItems, queueOut{
					Title:       title,
					Year:        year,
					Quality:     qual,
					Status:      rec.Status,
					ProgressPct: pct,
					TimeLeft:    rec.TimeLeft,
					Slug:        slug,
				})
			}
		}
	}

	// Sorties à venir (30 jours)
	upcoming := make([]movieOut, 0, 8)
	now := time.Now().UTC()
	calPath := fmt.Sprintf("/api/v3/calendar?start=%s&end=%s", now.Format("2006-01-02"), now.AddDate(0, 0, 30).Format("2006-01-02"))
	if rawCal, err := customapi.FetchJSON(ctx, &ic, calPath); err == nil {
		var cal []movieItem
		if decodeViaJSON(rawCal, &cal) == nil {
			for i := 0; i < len(cal) && i < 8; i++ {
				m := cal[i]
				rel := m.DigitalRelease
				if rel == "" {
					rel = m.PhysicalRelease
				}
				if rel == "" {
					rel = m.InCinemas
				}
				if len(rel) >= 10 {
					rel = rel[:10]
				}
				upcoming = append(upcoming, movieOut{
					Title:       m.Title,
					Year:        m.Year,
					HasFile:     m.HasFile,
					ReleaseDate: rel,
					Slug:        m.TitleSlug,
				})
			}
		}
	}

	return map[string]any{
		"status":           "online",
		"movies_count":     len(movies),
		"downloaded_count": downloadedCount,
		"missing_count":    missingCount,
		"queue_count":      queueTotal,
		"total_size_bytes": totalSize,
		"queue":            queueItems,
		"upcoming":         upcoming,
		"recent":           recent,
		"base_url":         strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}
