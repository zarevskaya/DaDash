package downloads

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchSABnzbd(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("apikey") != "sab-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"queue": map[string]any{
				"paused":    false,
				"kbpersec":  "2048.5",
				"noofslots": 1,
				"sizeleft":  "1.2 GB",
				"slots": []map[string]any{
					{"nzo_id": "n1", "filename": "Ubuntu.iso", "percentage": "64", "timeleft": "0:03:10", "status": "Downloading"},
				},
			},
		})
	}))
	defer srv.Close()

	p := New()
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: p.DefaultConfig(),
		Integration: &widgets.IntegrationConfig{
			Type:    "sabnzbd",
			BaseURL: srv.URL,
			Secret:  "sab-key",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["active_count"].(int) != 1 {
		t.Errorf("expected 1 active slot, got %v", m["active_count"])
	}
	items := m["items"].([]transferItem)
	if len(items) != 1 || items[0].ProgressPct != 64 {
		t.Errorf("unexpected items: %+v", items)
	}
}
