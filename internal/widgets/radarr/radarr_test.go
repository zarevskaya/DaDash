package radarr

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
		if r.Header.Get("X-Api-Key") != "radarr-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v3/movie":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"id": 1, "title": "Dune", "year": 2021, "monitored": true, "hasFile": true, "sizeOnDisk": 1000, "added": "2026-12-01T00:00:00Z", "titleSlug": "dune-2021"},
				{"id": 2, "title": "Arrival", "year": 2016, "monitored": true, "hasFile": false, "sizeOnDisk": 0, "added": "2026-12-10T00:00:00Z", "titleSlug": "arrival-2016"},
			})
		case "/api/v3/queue":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalRecords": 1,
				"records": []map[string]any{
					{
						"title":    "Arrival.1080p",
						"status":   "downloading",
						"size":     1000,
						"sizeleft": 250,
						"timeleft": "00:05:00",
						"movie":    map[string]any{"title": "Arrival", "year": 2016, "titleSlug": "arrival-2016"},
					},
				},
			})
		case "/api/v3/calendar":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"id": 3, "title": "Dune 3", "year": 2026, "digitalRelease": "2027-01-10T00:00:00Z", "titleSlug": "dune-3"},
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
			Type:       "radarr",
			BaseURL:    srv.URL,
			AuthType:   "header",
			AuthHeader: "X-Api-Key",
			Secret:     "radarr-key",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["movies_count"].(int) != 2 {
		t.Errorf("expected 2 movies, got %v", m["movies_count"])
	}
	if m["missing_count"].(int64) != 1 {
		t.Errorf("expected 1 missing, got %v", m["missing_count"])
	}
	if m["queue_count"].(int) != 1 {
		t.Errorf("expected 1 in queue, got %v", m["queue_count"])
	}
	q := m["queue"].([]queueOut)
	if len(q) != 1 || q[0].ProgressPct != 75 {
		t.Errorf("unexpected queue: %+v", q)
	}
}
