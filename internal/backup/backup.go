package backup

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/db"
)

// Info describes an existing backup archive on disk.
type Info struct {
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	CreatedAt string `json:"created_at"`
}

// Manager handles manual and scheduled SQLite backups with retention rotation.
type Manager struct {
	store     *db.Store
	dbPath    string
	backupDir string
}

func NewManager(store *db.Store, dbPath, dataDir string) *Manager {
	dir := filepath.Join(dataDir, "backups")
	_ = os.MkdirAll(dir, 0o750)
	return &Manager{
		store:     store,
		dbPath:    dbPath,
		backupDir: dir,
	}
}

// StartScheduler runs a background loop checking every hour if a scheduled backup is due.
func (m *Manager) StartScheduler(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		// Check once shortly after boot
		select {
		case <-time.After(30 * time.Second):
			m.runIfDue()
		case <-ctx.Done():
			return
		}
		for {
			select {
			case <-ticker.C:
				m.runIfDue()
			case <-ctx.Done():
				return
			}
		}
	}()
}

func (m *Manager) runIfDue() {
	enabled, _ := m.store.GetSetting("backup_enabled")
	if enabled != "true" {
		return
	}
	intervalHours := 24
	if raw, _ := m.store.GetSetting("backup_interval_hours"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 1 && v <= 720 {
			intervalHours = v
		}
	}
	retentionDays := 14
	if raw, _ := m.store.GetSetting("backup_retention_days"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 1 && v <= 365 {
			retentionDays = v
		}
	}

	existing, _ := m.List()
	if len(existing) > 0 {
		if t, err := time.Parse(time.RFC3339, existing[0].CreatedAt); err == nil {
			if time.Since(t) < time.Duration(intervalHours)*time.Hour {
				return
			}
		}
	}

	if info, err := m.Create(); err != nil {
		slog.Warn("scheduled backup failed", "error", err)
	} else {
		slog.Info("scheduled backup created", "file", info.Name, "size", info.Size)
	}
	m.Prune(retentionDays)
}

// Create writes a consistent, WAL-safe timestamped snapshot of the SQLite database using VACUUM INTO.
func (m *Manager) Create() (Info, error) {
	return m.createWithPrefix("dashdash-")
}

func (m *Manager) createWithPrefix(prefix string) (Info, error) {
	if err := os.MkdirAll(m.backupDir, 0o750); err != nil {
		return Info{}, err
	}
	now := time.Now().UTC()
	name := prefix + now.Format("20060102-150405") + ".db"
	full := filepath.Join(m.backupDir, name)
	if _, err := os.Stat(full); err == nil {
		name = prefix + now.Format("20060102-150405.000000000") + ".db"
		full = filepath.Join(m.backupDir, name)
	}
	tmp := full + ".tmp"
	_ = os.Remove(tmp)

	if m.store != nil && m.store.DB != nil {
		if _, err := m.store.DB.Exec(`VACUUM INTO ?`, tmp); err != nil {
			_ = os.Remove(tmp)
			return Info{}, fmt.Errorf("vacuum into backup: %w", err)
		}
	} else {
		data, err := os.ReadFile(m.dbPath)
		if err != nil {
			return Info{}, fmt.Errorf("read db: %w", err)
		}
		if err := os.WriteFile(tmp, data, 0o640); err != nil {
			return Info{}, err
		}
	}
	if err := os.Chmod(tmp, 0o640); err != nil {
		_ = os.Remove(tmp)
		return Info{}, err
	}
	if err := os.Rename(tmp, full); err != nil {
		_ = os.Remove(tmp)
		return Info{}, err
	}
	fi, err := os.Stat(full)
	if err != nil {
		return Info{}, err
	}
	return Info{
		Name:      name,
		Size:      fi.Size(),
		CreatedAt: now.Format(time.RFC3339),
	}, nil
}

// List returns backups sorted newest first.
func (m *Manager) List() ([]Info, error) {
	entries, err := os.ReadDir(m.backupDir)
	if err != nil {
		return []Info{}, nil
	}
	out := make([]Info, 0)
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".db") {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, Info{
			Name:      e.Name(),
			Size:      fi.Size(),
			CreatedAt: fi.ModTime().UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt > out[j].CreatedAt
	})
	return out, nil
}

// Prune removes backup files older than retentionDays.
func (m *Manager) Prune(retentionDays int) {
	if retentionDays < 1 {
		return
	}
	cutoff := time.Now().Add(-time.Duration(retentionDays) * 24 * time.Hour)
	entries, err := os.ReadDir(m.backupDir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".db") {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		if fi.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(m.backupDir, e.Name()))
		}
	}
}

// ResolvePath safely resolves a backup filename inside backupDir.
func (m *Manager) ResolvePath(name string) (string, bool) {
	clean := filepath.Base(name)
	if clean == "." || clean == ".." || !strings.HasSuffix(clean, ".db") {
		return "", false
	}
	full := filepath.Join(m.backupDir, clean)
	cleanDir := filepath.Clean(m.backupDir) + string(os.PathSeparator)
	if !strings.HasPrefix(filepath.Clean(full), cleanDir) {
		return "", false
	}
	return full, true
}

// Verify checks that a SQLite backup file exists and passes PRAGMA integrity_check.
func Verify(path string) error {
	fi, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("sauvegarde introuvable: %w", err)
	}
	if fi.IsDir() || fi.Size() == 0 {
		return fmt.Errorf("fichier de sauvegarde invalide ou vide")
	}
	dsn := fmt.Sprintf("file:%s?mode=ro", path)
	checkDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return fmt.Errorf("ouverture sauvegarde impossible: %w", err)
	}
	defer func() { _ = checkDB.Close() }()
	var result string
	if err := checkDB.QueryRow(`PRAGMA integrity_check`).Scan(&result); err != nil {
		return fmt.Errorf("vérification intégrité impossible: %w", err)
	}
	if strings.ToLower(strings.TrimSpace(result)) != "ok" {
		return fmt.Errorf("intégrité SQLite invalide: %s", result)
	}
	return nil
}

// Restore validates a backup archive, takes a pre-restore safety snapshot, and replaces the live DB file.
// The server should be restarted after Restore so open connections reopen cleanly.
func (m *Manager) Restore(name string) (Info, error) {
	src, ok := m.ResolvePath(name)
	if !ok {
		return Info{}, fmt.Errorf("nom de sauvegarde invalide")
	}
	if err := Verify(src); err != nil {
		return Info{}, err
	}
	data, err := os.ReadFile(src)
	if err != nil {
		return Info{}, fmt.Errorf("lecture sauvegarde: %w", err)
	}
	safety, err := m.createWithPrefix("dashdash-pre-restore-")
	if err != nil {
		return Info{}, fmt.Errorf("sauvegarde de sécurité avant restauration impossible: %w", err)
	}
	if m.store != nil && m.store.DB != nil {
		_, _ = m.store.DB.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	}
	tmp := m.dbPath + ".restore.tmp"
	if err := os.WriteFile(tmp, data, 0o640); err != nil {
		return Info{}, err
	}
	if err := os.Rename(tmp, m.dbPath); err != nil {
		_ = os.Remove(tmp)
		return Info{}, err
	}
	_ = os.Remove(m.dbPath + "-wal")
	_ = os.Remove(m.dbPath + "-shm")
	return safety, nil
}
