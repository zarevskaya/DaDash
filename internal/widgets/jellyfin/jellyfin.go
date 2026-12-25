package jellyfin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "jellyfin" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "jellyfin",
		Name:                "Jellyfin (Temps réel)",
		Description:         "Films, séries, épisodes et qui regarde en temps réel (titre, appareil, progression, DirectPlay/Transcode).",
		Icon:                "play",
		RequiresIntegration: true,
		IntegrationType:     "jellyfin",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  15,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (Films, Séries, Épisodes)", Type: "boolean", Default: true},
			{Key: "show_streams", Label: "Afficher les lectures en cours (temps réel)", Type: "boolean", Default: true},
			{Key: "show_idle_sessions", Label: "Afficher aussi les clients connectés sans lecture", Type: "boolean", Default: false},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":           true,
		"show_streams":         true,
		"show_idle_sessions":   false,
		"refresh_interval_sec": 30,
	}
}

type countsResp struct {
	MovieCount   int64 `json:"MovieCount"`
	SeriesCount  int64 `json:"SeriesCount"`
	EpisodeCount int64 `json:"EpisodeCount"`
}

type sessionResp struct {
	UserName       string `json:"UserName"`
	Client         string `json:"Client"`
	DeviceName     string `json:"DeviceName"`
	NowPlayingItem *struct {
		Name              string `json:"Name"`
		SeriesName        string `json:"SeriesName"`
		Type              string `json:"Type"`
		ParentIndexNumber int    `json:"ParentIndexNumber"`
		IndexNumber       int    `json:"IndexNumber"`
		RunTimeTicks      int64  `json:"RunTimeTicks"`
	} `json:"NowPlayingItem"`
	PlayState *struct {
		PositionTicks int64  `json:"PositionTicks"`
		IsPaused      bool   `json:"IsPaused"`
		PlayMethod    string `json:"PlayMethod"`
	} `json:"PlayState"`
}

type activeStream struct {
	User        string `json:"user"`
	Device      string `json:"device"`
	Title       string `json:"title"`
	Subtitle    string `json:"subtitle"`
	Paused      bool   `json:"paused"`
	PlayMethod  string `json:"play_method"`
	ProgressPct int    `json:"progress_pct"`
	Playing     bool   `json:"playing"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Jellyfin associée")
	}

	rawCounts, err := customapi.FetchJSON(ctx, req.Integration, "/Items/Counts")
	if err != nil {
		return nil, fmt.Errorf("Jellyfin /Items/Counts: %w", err)
	}
	var counts countsResp
	if b, err := json.Marshal(rawCounts); err == nil {
		_ = json.Unmarshal(b, &counts)
	}

	rawSessions, err := customapi.FetchJSON(ctx, req.Integration, "/Sessions")
	if err != nil {
		return nil, fmt.Errorf("Jellyfin /Sessions: %w", err)
	}
	var sessions []sessionResp
	if b, err := json.Marshal(rawSessions); err == nil {
		_ = json.Unmarshal(b, &sessions)
	}

	showIdle, _ := req.Config["show_idle_sessions"].(bool)
	streams := make([]activeStream, 0)
	playingCount := 0

	for _, s := range sessions {
		if s.NowPlayingItem != nil {
			playingCount++
			item := s.NowPlayingItem
			title := item.Name
			sub := ""
			if item.SeriesName != "" {
				title = item.SeriesName
				if item.ParentIndexNumber > 0 || item.IndexNumber > 0 {
					sub = fmt.Sprintf("S%02dE%02d · %s", item.ParentIndexNumber, item.IndexNumber, item.Name)
				} else {
					sub = item.Name
				}
			}

			pct := 0
			paused := false
			method := ""
			if s.PlayState != nil {
				paused = s.PlayState.IsPaused
				method = s.PlayState.PlayMethod
				if item.RunTimeTicks > 0 && s.PlayState.PositionTicks > 0 {
					pct = int((s.PlayState.PositionTicks * 100) / item.RunTimeTicks)
					if pct > 100 {
						pct = 100
					}
				}
			}

			device := strings.TrimSpace(s.DeviceName)
			if device == "" {
				device = s.Client
			}

			streams = append(streams, activeStream{
				User:        s.UserName,
				Device:      device,
				Title:       title,
				Subtitle:    sub,
				Paused:      paused,
				PlayMethod:  method,
				ProgressPct: pct,
				Playing:     true,
			})
		} else if showIdle && s.UserName != "" {
			device := strings.TrimSpace(s.DeviceName)
			if device == "" {
				device = s.Client
			}
			streams = append(streams, activeStream{
				User:    s.UserName,
				Device:  device,
				Title:   "En attente",
				Playing: false,
			})
		}
	}

	return map[string]any{
		"status":         "online",
		"movies":         counts.MovieCount,
		"series":         counts.SeriesCount,
		"episodes":       counts.EpisodeCount,
		"playing_count":  playingCount,
		"sessions_count": len(sessions),
		"streams":        streams,
		"base_url":       strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}
