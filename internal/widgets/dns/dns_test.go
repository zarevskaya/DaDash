package dns

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchAdGuard(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/control/stats":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"num_dns_queries":       1000,
				"num_blocked_filtering": 250,
				"avg_processing_time":   0.012,
			})
		case "/control/status":
			_ = json.NewEncoder(w).Encode(map[string]any{"protection_enabled": true})
		case "/control/protection":
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	p := New()
	ic := &widgets.IntegrationConfig{Type: "adguard-home", BaseURL: srv.URL}
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{Config: p.DefaultConfig(), Integration: ic})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["queries"].(int64) != 1000 || m["blocked"].(int64) != 250 {
		t.Errorf("unexpected stats: %+v", m)
	}
	if err := ExecuteAction(context.Background(), ic, "pause_5m"); err != nil {
		t.Fatalf("ExecuteAction pause_5m failed: %v", err)
	}
}
