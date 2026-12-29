package audiobookshelf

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
		if r.Header.Get("Authorization") != "Bearer secret-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/libraries":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"libraries": []map[string]any{
					{"id": "lib-books", "name": "Livres Audio", "mediaType": "book"},
					{"id": "lib-pods", "name": "Podcasts", "mediaType": "podcast"},
				},
			})
		case "/api/libraries/lib-books/stats":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalItems":    42,
				"totalDuration": 360000,
				"totalSize":     1024 * 1024 * 500,
			})
		case "/api/libraries/lib-pods/stats":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalItems":    7,
				"totalDuration": 72000,
				"totalSize":     1024 * 1024 * 100,
			})
		case "/api/libraries/lib-books/items":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"results": []map[string]any{
					{
						"id":        "item-1",
						"addedAt":   1700000002000,
						"mediaType": "book",
						"media": map[string]any{
							"duration": 36000,
							"metadata": map[string]any{
								"title":      "Dune",
								"authorName": "Frank Herbert",
							},
						},
					},
				},
			})
		case "/api/libraries/lib-pods/items":
			_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}})
		case "/api/me/items-in-progress":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"libraryItems": []map[string]any{
					{
						"id":        "item-1",
						"mediaType": "book",
						"media": map[string]any{
							"duration": 36000,
							"metadata": map[string]any{
								"title":      "Dune",
								"authorName": "Frank Herbert",
							},
						},
						"userMediaProgress": map[string]any{
							"progress":    0.5,
							"currentTime": 18000,
							"duration":    36000,
						},
					},
				},
			})
		case "/api/me/listening-stats":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"today":     1800,
				"totalTime": 86400,
			})
		case "/api/sessions/open":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"sessions": []map[string]any{
					{
						"id":            "sess-1",
						"libraryItemId": "item-1",
						"displayTitle":  "Dune",
						"displayAuthor": "Frank Herbert",
						"currentTime":   9000,
						"duration":      36000,
						"user":          map[string]any{"username": "zarev"},
						"deviceInfo":    map[string]any{"deviceName": "Pixel"},
					},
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
			Type:     "audiobookshelf",
			BaseURL:  srv.URL,
			AuthType: "bearer",
			Secret:   "secret-token",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m, ok := res.(map[string]any)
	if !ok {
		t.Fatalf("expected map result, got %T", res)
	}
	if m["books_count"].(int64) != 42 {
		t.Errorf("expected 42 books, got %v", m["books_count"])
	}
	if m["podcasts_count"].(int64) != 7 {
		t.Errorf("expected 7 podcasts, got %v", m["podcasts_count"])
	}
	if m["playing_count"].(int) != 1 {
		t.Errorf("expected 1 active session, got %v", m["playing_count"])
	}
	inProg := m["in_progress"].([]progressItem)
	if len(inProg) != 1 || inProg[0].ProgressPct != 50 {
		t.Errorf("unexpected in_progress: %+v", inProg)
	}
}
