package backup

import (
	"path/filepath"
	"testing"

	"dashdash/internal/db"
)

func TestCreateWALSafeBackup(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "live.db")
	store, err := db.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()

	if err := store.SetSetting("backup_probe", "preserved-value"); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager(store, dbPath, dir)
	info, err := mgr.Create()
	if err != nil {
		t.Fatalf("Create() failed: %v", err)
	}
	if info.Size == 0 {
		t.Fatal("expected non-empty backup file")
	}

	full, ok := mgr.ResolvePath(info.Name)
	if !ok {
		t.Fatalf("ResolvePath failed for %q", info.Name)
	}

	restored, err := db.Open(full)
	if err != nil {
		t.Fatalf("opening backup DB failed: %v", err)
	}
	defer func() { _ = restored.Close() }()

	got, err := restored.GetSetting("backup_probe")
	if err != nil || got != "preserved-value" {
		t.Fatalf("backup_probe = %q (err=%v), want %q", got, err, "preserved-value")
	}
}
