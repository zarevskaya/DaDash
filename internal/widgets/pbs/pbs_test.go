package pbs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchPBS(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "PBSAPIToken=root@pam!t:secret" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api2/json/status/datastore-usage":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{
					{"store": "backups", "used": 500 * 1024 * 1024 * 1024, "total": 1000 * 1024 * 1024 * 1024},
				},
			})
		case "/api2/json/nodes/localhost/tasks":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{
					{"worker_type": "backup", "worker_id": "vm/100", "status": "OK", "starttime": 1700000000},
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
			Type:       "proxmox-backup-server",
			BaseURL:    srv.URL,
			AuthType:   "header",
			AuthHeader: "Authorization",
			AuthPrefix: "PBSAPIToken=",
			Secret:     "root@pam!t:secret",
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	m := res.(map[string]any)
	if m["datastores_count"].(int) != 1 || m["failed_tasks"].(int) != 0 {
		t.Errorf("unexpected PBS data: %+v", m)
	}
}
