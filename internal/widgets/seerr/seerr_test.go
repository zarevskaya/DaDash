package seerr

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
		if r.Header.Get("X-Api-Key") != "seerr-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/request/count":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"pending": 2, "approved": 3, "available": 10, "total": 15,
			})
		case "/api/v1/request":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"results": []map[string]any{
					{
						"id": 101, "status": 1, "type": "movie", "createdAt": "2026-12-28T10:00:00Z",
						"media":       map[string]any{"tmdbId": 438631, "status": 2, "mediaType": "movie"},
						"requestedBy": map[string]any{"displayName": "zarev"},
					},
				},
			})
		case "/api/v1/movie/438631":
			_ = json.NewEncoder(w).Encode(map[string]any{"title": "Dune"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	p := New()
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: p.DefaultConfig(),
		Integration: &widgets.IntegrationConfig{
			Type:       "jellyseerr",
			BaseURL:    srv.URL,
			AuthType:   "header",
			AuthHeader: "X-Api-Key",
			Secret:     "seerr-key",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["pending"].(int64) != 2 || m["approved"].(int64) != 3 || m["available"].(int64) != 10 {
		t.Errorf("unexpected counts: %+v", m)
	}
	reqs := m["requests"].([]requestOut)
	if len(reqs) != 1 || reqs[0].Title != "Dune" || reqs[0].StatusCode != "pending" {
		t.Errorf("unexpected requests: %+v", reqs)
	}
}
