package ical

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchDataMissingOrValidICS(t *testing.T) {
	p := New()
	emptyOut, err := p.FetchData(context.Background(), widgets.FetchRequest{Config: map[string]any{}})
	if err != nil {
		t.Fatalf("unexpected error when URL is missing: %v", err)
	}
	if emptyOut == nil {
		t.Fatal("expected non-nil result when URL is missing")
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:Test Event\r\nDTSTART:20990101T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"))
	}))
	defer srv.Close()

	out, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: map[string]any{"url": srv.URL, "days_ahead": float64(36500)},
	})
	if err != nil {
		t.Fatalf("FetchData failed: %v", err)
	}
	if out == nil {
		t.Fatal("expected non-nil ical result")
	}
}
