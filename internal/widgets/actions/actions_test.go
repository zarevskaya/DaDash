package actions

import (
	"context"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchData(t *testing.T) {
	p := New()
	if p.Type() != "actions" {
		t.Fatalf("Type() = %q", p.Type())
	}
	res, err := p.FetchData(context.Background(), widgets.FetchRequest{Config: map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	m := res.(map[string]any)
	if m["buttons"] == nil {
		t.Fatal("expected non-nil buttons slice")
	}
}
