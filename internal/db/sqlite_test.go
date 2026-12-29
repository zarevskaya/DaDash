package db

import (
	"path/filepath"
	"testing"
)

func TestOpenMigrateIdempotentAndSettings(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "dash.db")

	store, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	var migCount int
	if err := store.DB.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&migCount); err != nil {
		t.Fatalf("schema_migrations query failed: %v", err)
	}
	if migCount < 2 {
		t.Fatalf("expected >= 2 migrations recorded, got %d", migCount)
	}

	if err := store.SetSetting("alerts_token", "secret-tok"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetSetting("alerts_webhook_url", "https://example.com/hook"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetSetting("title", "MyDash"); err != nil {
		t.Fatal(err)
	}
	all, err := store.GetAllSettings()
	if err != nil {
		t.Fatal(err)
	}
	if all["title"] != "MyDash" {
		t.Fatalf("title = %q, want MyDash", all["title"])
	}
	if _, ok := all["alerts_token"]; ok {
		t.Fatal("alerts_token must be excluded from GetAllSettings")
	}
	if _, ok := all["alerts_webhook_url"]; ok {
		t.Fatal("alerts_webhook_url must be excluded from GetAllSettings")
	}
	_ = store.Close()

	// Re-open to verify idempotency.
	store2, err := Open(dbPath)
	if err != nil {
		t.Fatalf("re-Open failed: %v", err)
	}
	defer func() { _ = store2.Close() }()
	got, err := store2.GetSetting("title")
	if err != nil || got != "MyDash" {
		t.Fatalf("title after reopen = %q (err=%v), want MyDash", got, err)
	}
}
