package backup

import (
	"os"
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

	if err := Verify(full); err != nil {
		t.Fatalf("Verify failed: %v", err)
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

func TestRestoreAndRejectCorruptBackup(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "live.db")
	store, err := db.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetSetting("state", "v1"); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(store, dbPath, dir)
	snap, err := mgr.Create()
	if err != nil {
		t.Fatal(err)
	}

	// Corrupt file must be rejected by Restore.
	badPath := filepath.Join(dir, "backups", "bad.db")
	if err := os.WriteFile(badPath, []byte("not a sqlite db"), 0o640); err != nil {
		t.Fatal(err)
	}
	if _, err := mgr.Restore("bad.db"); err == nil {
		t.Fatal("expected error restoring corrupt backup")
	}
	if _, err := mgr.Restore("../live.db"); err == nil {
		t.Fatal("expected error on path traversal")
	}

	// Valid restore creates a safety backup and replaces live DB.
	if err := store.SetSetting("state", "v2"); err != nil {
		t.Fatal(err)
	}
	safety, err := mgr.Restore(snap.Name)
	if err != nil {
		t.Fatalf("Restore failed: %v", err)
	}
	if safety.Name == "" {
		t.Fatal("expected safety backup name")
	}
	_ = store.Close()

	reopened, err := db.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reopened.Close() }()
	got, err := reopened.GetSetting("state")
	if err != nil || got != "v1" {
		t.Fatalf("state after restore = %q (err=%v), want v1", got, err)
	}
}
