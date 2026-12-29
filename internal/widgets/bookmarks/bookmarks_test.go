package bookmarks

import (
	"context"
	"path/filepath"
	"testing"

	"dashdash/internal/db"
	"dashdash/internal/widgets"
)

func TestFetchSeededBookmarks(t *testing.T) {
	store, err := db.Open(filepath.Join(t.TempDir(), "bm.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()

	p := New(store)
	out, err := p.FetchData(context.Background(), widgets.FetchRequest{
		WidgetID: "w-bookmarks-default",
		Config:   map[string]any{},
	})
	if err != nil {
		t.Fatal(err)
	}
	if out == nil {
		t.Fatal("expected non-nil bookmarks payload")
	}
}
