package audiobookshelf

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"sort"
	"strings"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "audiobookshelf" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "audiobookshelf",
		Name:                "Audiobookshelf",
		Description:         "Livres audio, podcasts, lectures en cours, écoutes temps réel, statistiques d'écoute et derniers ajouts.",
		Icon:                "headphones",
		RequiresIntegration: true,
		IntegrationType:     "audiobookshelf",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  60,
		Fields: []widgets.ConfigField{
			{Key: "library_filter", Label: "Filtrer par bibliothèque (optionnel)", Type: "text", Placeholder: "Toutes (ou nom exact / partiel)"},
			{Key: "show_stats", Label: "Afficher les compteurs (Livres, Podcasts, Durée)", Type: "boolean", Default: true},
			{Key: "show_listening_stats", Label: "Afficher le temps d'écoute (aujourd'hui / total)", Type: "boolean", Default: true},
			{Key: "show_sessions", Label: "Afficher les écoutes en cours (temps réel)", Type: "boolean", Default: true},
			{Key: "show_in_progress", Label: "Afficher les lectures en cours (progression)", Type: "boolean", Default: true},
			{Key: "show_recent", Label: "Afficher les derniers ajouts", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre d'éléments par liste", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"library_filter":       "",
		"show_stats":           true,
		"show_listening_stats": true,
		"show_sessions":        true,
		"show_in_progress":     true,
		"show_recent":          true,
		"recent_limit":         "5",
	}
}

type librariesResp struct {
	Libraries []struct {
		ID        string `json:"id"`
		Name      string `json:"name"`
		MediaType string `json:"mediaType"` // "book" ou "podcast"
	} `json:"libraries"`
}

type libraryStatsResp struct {
	TotalItems    int64   `json:"totalItems"`
	TotalSize     int64   `json:"totalSize"`
	TotalDuration float64 `json:"totalDuration"`
	TotalAuthors  int64   `json:"totalAuthors"`
}

type inProgressResp struct {
	LibraryItems []struct {
		ID        string `json:"id"`
		MediaType string `json:"mediaType"`
		Media     struct {
			Duration float64 `json:"duration"`
			Metadata struct {
				Title      string `json:"title"`
				AuthorName string `json:"authorName"`
				Author     string `json:"author"`
			} `json:"metadata"`
		} `json:"media"`
		RecentEpisode *struct {
			Title    string  `json:"title"`
			Duration float64 `json:"duration"`
		} `json:"recentEpisode"`
		UserMediaProgress *struct {
			Progress    float64 `json:"progress"`
			CurrentTime float64 `json:"currentTime"`
			Duration    float64 `json:"duration"`
			IsFinished  bool    `json:"isFinished"`
			LastUpdate  int64   `json:"lastUpdate"`
		} `json:"userMediaProgress"`
		Progress           float64 `json:"progress"`
		ProgressLastUpdate int64   `json:"progressLastUpdate"`
	} `json:"libraryItems"`
}

type listeningStatsResp struct {
	TotalTime float64            `json:"totalTime"`
	Today     float64            `json:"today"`
	Days      map[string]float64 `json:"days"`
}

type openSessionsResp struct {
	Sessions []struct {
		ID            string  `json:"id"`
		LibraryItemID string  `json:"libraryItemId"`
		DisplayTitle  string  `json:"displayTitle"`
		DisplayAuthor string  `json:"displayAuthor"`
		MediaType     string  `json:"mediaType"`
		CurrentTime   float64 `json:"currentTime"`
		Duration      float64 `json:"duration"`
		User          *struct {
			Username string `json:"username"`
		} `json:"user"`
		DeviceInfo *struct {
			ClientName string `json:"clientName"`
			DeviceName string `json:"deviceName"`
			OSName     string `json:"osName"`
		} `json:"deviceInfo"`
	} `json:"sessions"`
}

type libraryItemsResp struct {
	Results []struct {
		ID        string `json:"id"`
		AddedAt   int64  `json:"addedAt"`
		MediaType string `json:"mediaType"`
		Media     struct {
			Duration float64 `json:"duration"`
			Metadata struct {
				Title      string `json:"title"`
				AuthorName string `json:"authorName"`
				Author     string `json:"author"`
			} `json:"metadata"`
		} `json:"media"`
	} `json:"results"`
}

type progressItem struct {
	ID           string  `json:"id"`
	Title        string  `json:"title"`
	Author       string  `json:"author"`
	MediaType    string  `json:"media_type"`
	ProgressPct  int     `json:"progress_pct"`
	RemainingSec float64 `json:"remaining_sec"`
	DurationSec  float64 `json:"duration_sec"`
}

type activeSession struct {
	ID          string `json:"id"`
	ItemID      string `json:"item_id"`
	User        string `json:"user"`
	Device      string `json:"device"`
	Title       string `json:"title"`
	Author      string `json:"author"`
	ProgressPct int    `json:"progress_pct"`
}

type recentItem struct {
	ID          string  `json:"id"`
	Title       string  `json:"title"`
	Author      string  `json:"author"`
	MediaType   string  `json:"media_type"`
	DurationSec float64 `json:"duration_sec"`
	AddedAt     int64   `json:"added_at"`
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
		return nil, errors.New("aucune intégration Audiobookshelf associée")
	}

	ic := *req.Integration
	if ic.AuthType == "" || ic.AuthType == "none" {
		if ic.Secret != "" {
			ic.AuthType = "bearer"
		}
	}

	rawLibs, err := customapi.FetchJSON(ctx, &ic, "/api/libraries")
	if err != nil {
		return nil, fmt.Errorf("Audiobookshelf /api/libraries: %w", err)
	}
	var libs librariesResp
	if err := decodeViaJSON(rawLibs, &libs); err != nil {
		return nil, fmt.Errorf("décodage bibliothèques Audiobookshelf: %w", err)
	}

	filterStr := strings.ToLower(strings.TrimSpace(fmt.Sprint(req.Config["library_filter"])))
	if filterStr == "<nil>" {
		filterStr = ""
	}

	var matchedLibs []struct {
		ID        string
		Name      string
		MediaType string
	}
	for _, l := range libs.Libraries {
		if filterStr != "" && !strings.Contains(strings.ToLower(l.Name), filterStr) {
			continue
		}
		matchedLibs = append(matchedLibs, struct {
			ID        string
			Name      string
			MediaType string
		}{ID: l.ID, Name: l.Name, MediaType: l.MediaType})
	}
	// Si le filtre ne correspond à rien, on garde quand même la liste vide proprement
	var booksCount, podcastsCount, totalSize int64
	var totalDuration float64
	recent := make([]recentItem, 0, 12)

	for _, l := range matchedLibs {
		if rawStats, err := customapi.FetchJSON(ctx, &ic, "/api/libraries/"+url.PathEscape(l.ID)+"/stats"); err == nil {
			var st libraryStatsResp
			if decodeViaJSON(rawStats, &st) == nil {
				if strings.EqualFold(l.MediaType, "podcast") {
					podcastsCount += st.TotalItems
				} else {
					booksCount += st.TotalItems
				}
				totalSize += st.TotalSize
				totalDuration += st.TotalDuration
			}
		}

		if rawItems, err := customapi.FetchJSON(ctx, &ic, "/api/libraries/"+url.PathEscape(l.ID)+"/items?sort=addedAt&desc=1&limit=8"); err == nil {
			var items libraryItemsResp
			if decodeViaJSON(rawItems, &items) == nil {
				for _, it := range items.Results {
					author := strings.TrimSpace(it.Media.Metadata.AuthorName)
					if author == "" {
						author = strings.TrimSpace(it.Media.Metadata.Author)
					}
					recent = append(recent, recentItem{
						ID:          it.ID,
						Title:       it.Media.Metadata.Title,
						Author:      author,
						MediaType:   it.MediaType,
						DurationSec: it.Media.Duration,
						AddedAt:     it.AddedAt,
					})
				}
			}
		}
	}

	sort.Slice(recent, func(i, j int) bool {
		return recent[i].AddedAt > recent[j].AddedAt
	})
	if len(recent) > 8 {
		recent = recent[:8]
	}

	// Lectures en cours (/api/me/items-in-progress)
	inProgress := make([]progressItem, 0, 8)
	if rawProg, err := customapi.FetchJSON(ctx, &ic, "/api/me/items-in-progress"); err == nil {
		var prog inProgressResp
		if decodeViaJSON(rawProg, &prog) == nil {
			for _, it := range prog.LibraryItems {
				title := it.Media.Metadata.Title
				if it.RecentEpisode != nil && strings.TrimSpace(it.RecentEpisode.Title) != "" {
					title = title + " · " + it.RecentEpisode.Title
				}
				author := strings.TrimSpace(it.Media.Metadata.AuthorName)
				if author == "" {
					author = strings.TrimSpace(it.Media.Metadata.Author)
				}
				dur := it.Media.Duration
				if it.RecentEpisode != nil && it.RecentEpisode.Duration > 0 {
					dur = it.RecentEpisode.Duration
				}
				progressRatio := it.Progress
				curTime := 0.0
				if it.UserMediaProgress != nil {
					if it.UserMediaProgress.Progress > 0 {
						progressRatio = it.UserMediaProgress.Progress
					}
					curTime = it.UserMediaProgress.CurrentTime
					if it.UserMediaProgress.Duration > 0 {
						dur = it.UserMediaProgress.Duration
					}
				}
				if progressRatio == 0 && dur > 0 && curTime > 0 {
					progressRatio = curTime / dur
				}
				pct := int(math.Round(progressRatio * 100))
				if pct < 0 {
					pct = 0
				}
				if pct > 100 {
					pct = 100
				}
				rem := 0.0
				if dur > 0 {
					if curTime > 0 {
						rem = math.Max(0, dur-curTime)
					} else {
						rem = math.Max(0, dur*(1-progressRatio))
					}
				}
				inProgress = append(inProgress, progressItem{
					ID:           it.ID,
					Title:        title,
					Author:       author,
					MediaType:    it.MediaType,
					ProgressPct:  pct,
					RemainingSec: rem,
					DurationSec:  dur,
				})
			}
		}
	}

	// Statistiques d'écoute (/api/me/listening-stats)
	var listeningTotalSec, listeningTodaySec float64
	if rawListen, err := customapi.FetchJSON(ctx, &ic, "/api/me/listening-stats"); err == nil {
		var ls listeningStatsResp
		if decodeViaJSON(rawListen, &ls) == nil {
			listeningTotalSec = ls.TotalTime
			listeningTodaySec = ls.Today
		}
	}

	// Écoutes actives en temps réel (/api/sessions/open — optionnel, nécessite droits admin)
	sessions := make([]activeSession, 0)
	if rawSess, err := customapi.FetchJSON(ctx, &ic, "/api/sessions/open"); err == nil {
		var osResp openSessionsResp
		if decodeViaJSON(rawSess, &osResp) == nil {
			for _, s := range osResp.Sessions {
				user := ""
				if s.User != nil {
					user = s.User.Username
				}
				device := ""
				if s.DeviceInfo != nil {
					if strings.TrimSpace(s.DeviceInfo.DeviceName) != "" {
						device = s.DeviceInfo.DeviceName
					} else if strings.TrimSpace(s.DeviceInfo.ClientName) != "" {
						device = s.DeviceInfo.ClientName
					} else {
						device = s.DeviceInfo.OSName
					}
				}
				pct := 0
				if s.Duration > 0 && s.CurrentTime > 0 {
					pct = int(math.Round((s.CurrentTime / s.Duration) * 100))
					if pct > 100 {
						pct = 100
					}
				}
				sessions = append(sessions, activeSession{
					ID:          s.ID,
					ItemID:      s.LibraryItemID,
					User:        user,
					Device:      device,
					Title:       s.DisplayTitle,
					Author:      s.DisplayAuthor,
					ProgressPct: pct,
				})
			}
		}
	}

	return map[string]any{
		"status":              "online",
		"libraries_count":     len(matchedLibs),
		"books_count":         booksCount,
		"podcasts_count":      podcastsCount,
		"total_duration_sec":  totalDuration,
		"total_size_bytes":    totalSize,
		"listening_today_sec": listeningTodaySec,
		"listening_total_sec": listeningTotalSec,
		"active_sessions":     sessions,
		"playing_count":       len(sessions),
		"in_progress":         inProgress,
		"recent":              recent,
		"base_url":            strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}
