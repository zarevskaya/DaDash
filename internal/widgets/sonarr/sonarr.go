package sonarr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "sonarr" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "sonarr",
		Name:                "Sonarr",
		Description:         "Catalogue de séries, épisodes, téléchargements en cours et calendrier des prochains épisodes.",
		Icon:                "tv",
		RequiresIntegration: true,
		IntegrationType:     "sonarr",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  60,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Séries, Épisodes, File)", Type: "boolean", Default: true},
			{Key: "show_queue", Label: "Afficher les téléchargements en cours", Type: "boolean", Default: true},
			{Key: "show_upcoming", Label: "Afficher les prochains épisodes (14 jours)", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre d'éléments par liste", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":    true,
		"show_queue":    true,
		"show_upcoming": true,
		"recent_limit":  "5",
	}
}

type seriesItem struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	TitleSlug  string `json:"titleSlug"`
	Monitored  bool   `json:"monitored"`
	Statistics *struct {
		EpisodeFileCount int64 `json:"episodeFileCount"`
		EpisodeCount     int64 `json:"episodeCount"`
		SizeOnDisk       int64 `json:"sizeOnDisk"`
	} `json:"statistics"`
}

type queueResp struct {
	TotalRecords int `json:"totalRecords"`
	Records      []struct {
		Title    string  `json:"title"`
		Status   string  `json:"status"`
		Size     float64 `json:"size"`
		SizeLeft float64 `json:"sizeleft"`
		TimeLeft string  `json:"timeleft"`
		Series   *struct {
			Title     string `json:"title"`
			TitleSlug string `json:"titleSlug"`
		} `json:"series"`
		Episode *struct {
			SeasonNumber  int    `json:"seasonNumber"`
			EpisodeNumber int    `json:"episodeNumber"`
			Title         string `json:"title"`
		} `json:"episode"`
		Quality *struct {
			Quality *struct {
				Name string `json:"name"`
			} `json:"quality"`
		} `json:"quality"`
	} `json:"records"`
}

type calendarItem struct {
	Title         string `json:"title"`
	SeasonNumber  int    `json:"seasonNumber"`
	EpisodeNumber int    `json:"episodeNumber"`
	AirDateUTC    string `json:"airDateUtc"`
	AirDate       string `json:"airDate"`
	HasFile       bool   `json:"hasFile"`
	Series        *struct {
		Title     string `json:"title"`
		TitleSlug string `json:"titleSlug"`
	} `json:"series"`
}

type queueOut struct {
	SeriesTitle string `json:"series_title"`
	EpisodeCode string `json:"episode_code"`
	Title       string `json:"title"`
	Quality     string `json:"quality"`
	ProgressPct int    `json:"progress_pct"`
	TimeLeft    string `json:"time_left"`
	Slug        string `json:"slug"`
}

type upcomingOut struct {
	SeriesTitle string `json:"series_title"`
	EpisodeCode string `json:"episode_code"`
	Title       string `json:"title"`
	AirDate     string `json:"air_date"`
	HasFile     bool   `json:"has_file"`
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
		return nil, errors.New("aucune intégration Sonarr associée")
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

	rawSeries, err := customapi.FetchJSON(ctx, &ic, "/api/v3/series")
	if err != nil {
		return nil, fmt.Errorf("Sonarr /api/v3/series: %w", err)
	}
	var series []seriesItem
	if err := decodeViaJSON(rawSeries, &series); err != nil {
		return nil, fmt.Errorf("décodage séries Sonarr: %w", err)
	}

	var episodesCount, missingCount, totalSize int64
	for _, s := range series {
		if s.Statistics != nil {
			episodesCount += s.Statistics.EpisodeFileCount
			if s.Statistics.EpisodeCount > s.Statistics.EpisodeFileCount {
				missingCount += s.Statistics.EpisodeCount - s.Statistics.EpisodeFileCount
			}
			totalSize += s.Statistics.SizeOnDisk
		}
	}

	// File de téléchargement active
	queueItems := make([]queueOut, 0)
	queueTotal := 0
	if rawQ, err := customapi.FetchJSON(ctx, &ic, "/api/v3/queue?page=1&pageSize=8&includeSeries=true&includeEpisode=true"); err == nil {
		var q queueResp
		if decodeViaJSON(rawQ, &q) == nil {
			queueTotal = q.TotalRecords
			for _, rec := range q.Records {
				sTitle := rec.Title
				slug := ""
				if rec.Series != nil && rec.Series.Title != "" {
					sTitle = rec.Series.Title
					slug = rec.Series.TitleSlug
				}
				epCode := ""
				epTitle := ""
				if rec.Episode != nil {
					epCode = fmt.Sprintf("S%02dE%02d", rec.Episode.SeasonNumber, rec.Episode.EpisodeNumber)
					epTitle = rec.Episode.Title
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
					SeriesTitle: sTitle,
					EpisodeCode: epCode,
					Title:       epTitle,
					Quality:     qual,
					ProgressPct: pct,
					TimeLeft:    rec.TimeLeft,
					Slug:        slug,
				})
			}
		}
	}

	// Prochains épisodes (14 jours)
	upcoming := make([]upcomingOut, 0, 8)
	now := time.Now().UTC()
	calPath := fmt.Sprintf("/api/v3/calendar?start=%s&end=%s&includeSeries=true", now.Format("2006-01-02"), now.AddDate(0, 0, 14).Format("2006-01-02"))
	if rawCal, err := customapi.FetchJSON(ctx, &ic, calPath); err == nil {
		var cal []calendarItem
		if decodeViaJSON(rawCal, &cal) == nil {
			for i := 0; i < len(cal) && i < 8; i++ {
				ep := cal[i]
				sTitle := ""
				slug := ""
				if ep.Series != nil {
					sTitle = ep.Series.Title
					slug = ep.Series.TitleSlug
				}
				air := ep.AirDate
				if air == "" && len(ep.AirDateUTC) >= 10 {
					air = ep.AirDateUTC[:10]
				}
				upcoming = append(upcoming, upcomingOut{
					SeriesTitle: sTitle,
					EpisodeCode: fmt.Sprintf("S%02dE%02d", ep.SeasonNumber, ep.EpisodeNumber),
					Title:       ep.Title,
					AirDate:     air,
					HasFile:     ep.HasFile,
					Slug:        slug,
				})
			}
		}
	}

	return map[string]any{
		"status":           "online",
		"series_count":     len(series),
		"episodes_count":   episodesCount,
		"missing_count":    missingCount,
		"queue_count":      queueTotal,
		"total_size_bytes": totalSize,
		"queue":            queueItems,
		"upcoming":         upcoming,
		"base_url":         strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}
