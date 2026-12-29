package clock

import (
	"context"
	"testing"

	"dashdash/internal/widgets"
)

func TestResolveTimezoneAndFetchData(t *testing.T) {
	if got := ResolveTimezone("", "japon", "Europe/Paris"); got != "Asia/Tokyo" {
		t.Fatalf("ResolveTimezone(japon) = %q, want Asia/Tokyo", got)
	}
	if got := ResolveTimezone("Invalid/Zone", "", "Europe/Paris"); got != "Europe/Paris" {
		t.Fatalf("ResolveTimezone(invalid) = %q, want Europe/Paris", got)
	}

	p := New()
	out, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config:    map[string]any{"tz": "UTC", "format": "24h"},
		DefaultTZ: "Europe/Paris",
	})
	if err != nil {
		t.Fatalf("FetchData error: %v", err)
	}
	m, ok := out.(map[string]any)
	if !ok || m["tz"] != "UTC" {
		t.Fatalf("unexpected output: %#v", out)
	}
}
