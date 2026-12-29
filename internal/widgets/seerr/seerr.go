package seerr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "seerr" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "seerr",
		Name:                "Seerr (Jellyseerr / Overseerr)",
		Description:         "Demandes de films et séries en attente, approuvées et disponibles depuis Jellyseerr ou Overseerr.",
		Icon:                "sparkles",
		RequiresIntegration: true,
		IntegrationType:     "seerr",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  60,
		Fields: []widgets.ConfigField{
			{Key: "show_stats", Label: "Afficher les compteurs (En attente, Approuvées, Disponibles)", Type: "boolean", Default: true},
			{Key: "show_requests", Label: "Afficher les dernières demandes", Type: "boolean", Default: true},
			{Key: "filter_status", Label: "Filtrer les demandes", Type: "select", Options: []string{"all", "pending", "approved", "available"}, Default: "all"},
			{Key: "recent_limit", Label: "Nombre de demandes affichées", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stats":    true,
		"show_requests": true,
		"filter_status": "all",
		"recent_limit":  "5",
	}
}

type countResp struct {
	Pending    int64 `json:"pending"`
	Approved   int64 `json:"approved"`
	Processing int64 `json:"processing"`
	Available  int64 `json:"available"`
	Total      int64 `json:"total"`
}

type requestsResp struct {
	Results []struct {
		ID        int64  `json:"id"`
		Status    int    `json:"status"` // 1=pending, 2=approved, 3=declined
		Type      string `json:"type"`   // "movie" | "tv"
		CreatedAt string `json:"createdAt"`
		Media     *struct {
			TMDBID    int64  `json:"tmdbId"`
			Status    int    `json:"status"` // 5=available, 4=partially, 3=processing
			MediaType string `json:"mediaType"`
		} `json:"media"`
		RequestedBy *struct {
			DisplayName string `json:"displayName"`
			Username    string `json:"username"`
			Email       string `json:"email"`
		} `json:"requestedBy"`
	} `json:"results"`
}

type mediaDetailResp struct {
	Title        string `json:"title"`
	Name         string `json:"name"`
	OriginalName string `json:"originalName"`
}

type requestOut struct {
	ID          int64  `json:"id"`
	Title       string `json:"title"`
	MediaType   string `json:"media_type"`
	TMDBID      int64  `json:"tmdb_id"`
	StatusLabel string `json:"status_label"`
	StatusCode  string `json:"status_code"` // pending | approved | available | declined
	RequestedBy string `json:"requested_by"`
	CreatedAt   string `json:"created_at"`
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
		return nil, errors.New("aucune intégration Jellyseerr / Overseerr associée")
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

	rawCounts, err := customapi.FetchJSON(ctx, &ic, "/api/v1/request/count")
	if err != nil {
		return nil, fmt.Errorf("Seerr /api/v1/request/count: %w", err)
	}
	var counts countResp
	if err := decodeViaJSON(rawCounts, &counts); err != nil {
		return nil, fmt.Errorf("décodage compteurs Seerr: %w", err)
	}

	filter := strings.ToLower(strings.TrimSpace(fmt.Sprint(req.Config["filter_status"])))
	switch filter {
	case "pending", "approved", "available":
	default:
		filter = "all"
	}

	requests := make([]requestOut, 0, 8)
	if rawReqs, err := customapi.FetchJSON(ctx, &ic, "/api/v1/request?take=8&skip=0&sort=added&filter="+filter); err == nil {
		var rr requestsResp
		if decodeViaJSON(rawReqs, &rr) == nil {
			for _, item := range rr.Results {
				mType := item.Type
				var tmdbID int64
				mediaStatus := 0
				if item.Media != nil {
					tmdbID = item.Media.TMDBID
					mediaStatus = item.Media.Status
					if mType == "" {
						mType = item.Media.MediaType
					}
				}
				stCode, stLabel := "pending", "En attente"
				if mediaStatus == 5 {
					stCode, stLabel = "available", "Disponible"
				} else if mediaStatus == 4 {
					stCode, stLabel = "available", "Partiel"
				} else if item.Status == 3 {
					stCode, stLabel = "declined", "Refusée"
				} else if item.Status == 2 {
					stCode, stLabel = "approved", "Approuvée"
				}
				user := ""
				if item.RequestedBy != nil {
					if item.RequestedBy.DisplayName != "" {
						user = item.RequestedBy.DisplayName
					} else if item.RequestedBy.Username != "" {
						user = item.RequestedBy.Username
					} else {
						user = item.RequestedBy.Email
					}
				}
				created := item.CreatedAt
				if len(created) >= 10 {
					created = created[:10]
				}
				title := fmt.Sprintf("TMDB #%d", tmdbID)
				requests = append(requests, requestOut{
					ID:          item.ID,
					Title:       title,
					MediaType:   mType,
					TMDBID:      tmdbID,
					StatusLabel: stLabel,
					StatusCode:  stCode,
					RequestedBy: user,
					CreatedAt:   created,
				})
			}
		}
	}

	// Résoudre les vrais titres en parallèle (max 8 requêtes légères)
	var wg sync.WaitGroup
	for i := range requests {
		if requests[i].TMDBID <= 0 {
			continue
		}
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ep := "/api/v1/movie/"
			if requests[idx].MediaType == "tv" {
				ep = "/api/v1/tv/"
			}
			raw, err := customapi.FetchJSON(ctx, &ic, fmt.Sprintf("%s%d", ep, requests[idx].TMDBID))
			if err != nil {
				return
			}
			var md mediaDetailResp
			if decodeViaJSON(raw, &md) == nil {
				if md.Title != "" {
					requests[idx].Title = md.Title
				} else if md.Name != "" {
					requests[idx].Title = md.Name
				} else if md.OriginalName != "" {
					requests[idx].Title = md.OriginalName
				}
			}
		}(i)
	}
	wg.Wait()

	serviceType := strings.ToLower(strings.TrimSpace(req.Integration.Type))
	if serviceType != "overseerr" && serviceType != "jellyseerr" {
		serviceType = "jellyseerr"
	}

	return map[string]any{
		"status":       "online",
		"service_type": serviceType,
		"pending":      counts.Pending,
		"approved":     counts.Approved,
		"processing":   counts.Processing,
		"available":    counts.Available,
		"total":        counts.Total,
		"requests":     requests,
		"base_url":     strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}
