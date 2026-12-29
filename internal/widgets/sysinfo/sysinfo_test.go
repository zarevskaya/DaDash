package sysinfo

import (
	"context"
	"testing"

	"dashdash/internal/widgets"
)

func TestFetchData(t *testing.T) {
	p := New(t.TempDir())
	out, err := p.FetchData(context.Background(), widgets.FetchRequest{Config: map[string]any{}})
	if err != nil {
		t.Fatalf("FetchData error: %v", err)
	}
	if out == nil {
		t.Fatal("expected non-nil sysinfo result")
	}
}
