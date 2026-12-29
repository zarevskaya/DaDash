package uptime

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestCustomTargetsFetchData(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	p := New(nil, nil)
	out, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: map[string]any{
			"source":  "custom",
			"targets": "LocalTest | " + srv.URL,
		},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	if out == nil {
		t.Fatal("expected non-nil uptime result")
	}
}
