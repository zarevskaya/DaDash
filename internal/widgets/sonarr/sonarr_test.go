package sonarr

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchData(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Api-Key") != "sonarr-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v3/series":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"id": 1, "title": "Severance", "titleSlug": "severance", "monitored": true,
					"statistics": map[string]any{"episodeFileCount": 18, "episodeCount": 20, "sizeOnDisk": 5000},
				},
			})
		case "/api/v3/queue":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalRecords": 1,
				"records": []map[string]any{
					{
						"title":    "Severance.S02E09",
						"status":   "downloading",
						"size":     1000,
						"sizeleft": 500,
						"timeleft": "00:02:00",
						"series":   map[string]any{"title": "Severance", "titleSlug": "severance"},
						"episode":  map[string]any{"seasonNumber": 2, "episodeNumber": 9, "title": "Finale"},
					},
				},
			})
		case "/api/v3/calendar":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"title": "Next Ep", "seasonNumber": 2, "episodeNumber": 10, "airDate": "2026-12-31", "hasFile": false,
					"series": map[string]any{"title": "Severance", "titleSlug": "severance"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	p := New()
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: p.DefaultConfig(),
		Integration: &widgets.IntegrationConfig{
			Type:       "sonarr",
			BaseURL:    srv.URL,
			AuthType:   "header",
			AuthHeader: "X-Api-Key",
			Secret:     "sonarr-key",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["series_count"].(int) != 1 || m["episodes_count"].(int64) != 18 || m["missing_count"].(int64) != 2 {
		t.Errorf("unexpected stats: %+v", m)
	}
	q := m["queue"].([]queueOut)
	if len(q) != 1 || q[0].EpisodeCode != "S02E09" || q[0].ProgressPct != 50 {
		t.Errorf("unexpected queue: %+v", q)
	}
}
