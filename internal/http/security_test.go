package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAlertsTokenMaskedAndExportPreservesGridCoords(t *testing.T) {
	h := newTestHandler(t)

	// Store an alert token and webhook URL via PUT /api/settings.
	putBody := []byte(`{"alerts_token":"super-secret-token-xyz","alerts_webhook_url":"https://discord.com/api/webhooks/123/secret","alerts_provider":"discord"}`)
	putReq := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(putBody))
	putReq.Header.Set("Content-Type", "application/json")
	putRec := httptest.NewRecorder()
	h.ServeHTTP(putRec, putReq)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/settings status = %d (body=%s)", putRec.Code, putRec.Body.String())
	}

	var settings map[string]string
	if err := json.Unmarshal(putRec.Body.Bytes(), &settings); err != nil {
		t.Fatal(err)
	}
	if _, leaked := settings["alerts_token"]; leaked {
		t.Fatal("alerts_token must never be returned by GET/PUT /api/settings")
	}
	if _, leaked := settings["alerts_webhook_url"]; leaked {
		t.Fatal("alerts_webhook_url must never be returned by GET/PUT /api/settings")
	}
	if settings["alerts_token_configured"] != "true" {
		t.Fatalf("alerts_token_configured = %q, want %q", settings["alerts_token_configured"], "true")
	}
	if settings["alerts_webhook_url_configured"] != "true" {
		t.Fatalf("alerts_webhook_url_configured = %q, want %q", settings["alerts_webhook_url_configured"], "true")
	}

	// Verify export does not leak alert secrets and preserves grid_x / grid_y.
	expReq := httptest.NewRequest(http.MethodGet, "/api/config/export", nil)
	expRec := httptest.NewRecorder()
	h.ServeHTTP(expRec, expReq)
	if expRec.Code != http.StatusOK {
		t.Fatalf("GET /api/config/export status = %d", expRec.Code)
	}
	if bytes.Contains(expRec.Body.Bytes(), []byte("super-secret-token-xyz")) {
		t.Fatal("export must not leak plaintext alerts_token")
	}
	if bytes.Contains(expRec.Body.Bytes(), []byte("discord.com/api/webhooks/123/secret")) {
		t.Fatal("export must not leak plaintext alerts_webhook_url")
	}
	var payload exportPayload
	if err := json.Unmarshal(expRec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Widgets) == 0 {
		t.Fatal("expected seeded widgets in export")
	}
	payload.Widgets[0].GridX = 5
	payload.Widgets[0].GridY = 3

	impBytes, _ := json.Marshal(payload)
	impReq := httptest.NewRequest(http.MethodPost, "/api/config/import", bytes.NewReader(impBytes))
	impReq.Header.Set("Content-Type", "application/json")
	impRec := httptest.NewRecorder()
	h.ServeHTTP(impRec, impReq)
	if impRec.Code != http.StatusOK {
		t.Fatalf("POST /api/config/import status = %d (body=%s)", impRec.Code, impRec.Body.String())
	}

	listReq := httptest.NewRequest(http.MethodGet, "/api/widgets", nil)
	listRec := httptest.NewRecorder()
	h.ServeHTTP(listRec, listReq)
	var widgetsList []WidgetDTO
	if err := json.Unmarshal(listRec.Body.Bytes(), &widgetsList); err != nil {
		t.Fatal(err)
	}
	if widgetsList[0].GridX != 5 || widgetsList[0].GridY != 3 {
		t.Fatalf("got grid (%d,%d), want (5,3)", widgetsList[0].GridX, widgetsList[0].GridY)
	}
}

func TestCreateWidgetReturnsActualRowSpanAndReorderFreeBookmarks(t *testing.T) {
	h := newTestHandler(t)

	// Create a widget of a registered type (customapi uses defaultRowSpan=3).
	body := []byte(`{"type":"customapi","title":"Test API","col_span":4}`)
	req := httptest.NewRequest(http.MethodPost, "/api/widgets", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/widgets status = %d (body=%s)", rec.Code, rec.Body.String())
	}
	var dto WidgetDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &dto); err != nil {
		t.Fatal(err)
	}
	if dto.RowSpan != 3 {
		t.Fatalf("RowSpan = %d, want 3", dto.RowSpan)
	}

	// Reorder with empty category_id (free bookmarks) must succeed.
	reorderBody := []byte(`{"category_id":"","order":[]}`)
	rReq := httptest.NewRequest(http.MethodPut, "/api/bookmarks/reorder", bytes.NewReader(reorderBody))
	rReq.Header.Set("Content-Type", "application/json")
	rRec := httptest.NewRecorder()
	h.ServeHTTP(rRec, rReq)
	if rRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/bookmarks/reorder status = %d (body=%s)", rRec.Code, rRec.Body.String())
	}
}

func TestTestAllIntegrationsRunsInParallel(t *testing.T) {
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(180 * time.Millisecond)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer slowSrv.Close()

	h := newTestHandler(t)
	for _, name := range []string{"A", "B", "C", "D"} {
		body, _ := json.Marshal(map[string]any{
			"type":      "custom",
			"name":      name,
			"base_url":  slowSrv.URL,
			"auth_type": "none",
		})
		req := httptest.NewRequest(http.MethodPost, "/api/integrations", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create integration %s failed: %d (%s)", name, rec.Code, rec.Body.String())
		}
	}

	start := time.Now()
	req := httptest.NewRequest(http.MethodPost, "/api/integrations/test-all", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	elapsed := time.Since(start)

	if rec.Code != http.StatusOK {
		t.Fatalf("test-all status = %d (%s)", rec.Code, rec.Body.String())
	}
	var results []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &results); err != nil {
		t.Fatal(err)
	}
	if len(results) != 4 {
		t.Fatalf("got %d results, want 4", len(results))
	}
	// Sequential would take >= 720ms; parallel should finish well under 550ms.
	if elapsed >= 550*time.Millisecond {
		t.Fatalf("test-all took %v, expected parallel execution (<550ms)", elapsed)
	}
}

func TestCSRFOriginCheckAndInvalidSettingsEnum(t *testing.T) {
	h := newTestHandler(t)

	// Cross-origin mutating request must be blocked with 403.
	req := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader([]byte(`{"theme":"dark"}`)))
	req.Host = "dash.local:8080"
	req.Header.Set("Origin", "https://evil.example")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin PUT status = %d, want 403", rec.Code)
	}

	// Same-origin mutating request with invalid enum must return 400.
	bad := httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader([]byte(`{"theme":"neon-rainbow"}`)))
	bad.Host = "dash.local:8080"
	bad.Header.Set("Origin", "http://dash.local:8080")
	bad.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	h.ServeHTTP(badRec, bad)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid enum PUT status = %d, want 400", badRec.Code)
	}
}
