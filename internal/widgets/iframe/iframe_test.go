package iframe

import (
	"context"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchData(t *testing.T) {
	p := New()
	if p.Type() != "iframe" {
		t.Fatalf("Type() = %q", p.Type())
	}
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: map[string]any{"url": "https://example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if res == nil {
		t.Fatal("expected non-nil result")
	}
}
