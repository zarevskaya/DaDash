package notes

import (
	"context"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchData(t *testing.T) {
	p := New()
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{
		Config: map[string]any{"content": "hello homelab"},
	})
	if err != nil {
		t.Fatalf("FetchData error: %v", err)
	}
	m, ok := res.(map[string]any)
	if !ok || m["content"] != "hello homelab" {
		t.Fatalf("unexpected output: %#v", res)
	}
}
