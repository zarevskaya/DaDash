package db

import (
	"database/sql"
	"embed"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// Store encapsule l'accès SQLite.
type Store struct {
	DB *sql.DB
}

// Open ouvre la base SQLite, applique les pragmas et exécute les migrations embarquées.
func Open(dbPath string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o750); err != nil {
		return nil, fmt.Errorf("create db directory: %w", err)
	}

	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)", dbPath)
	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// SQLite en mode WAL supporte une seule écriture à la fois : limiter les connexions évite SQLITE_BUSY.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)

	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	store := &Store{DB: sqlDB}
	if err := store.migrate(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}

	if err := store.seedDefaultDashboard(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("seed default dashboard: %w", err)
	}

	return store, nil
}

func (s *Store) migrate() error {
	sqlBytes, err := migrationsFS.ReadFile("migrations/001_init.sql")
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(string(sqlBytes)); err != nil {
		return err
	}

	if _, err := s.DB.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
		version INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`); err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}
	_, _ = s.DB.Exec(`INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (1, '001_init.sql')`)

	// Migrations douces idempotentes (colonnes d'auth universelle + multi-onglets)
	alterStmts := []string{
		`ALTER TABLE integrations ADD COLUMN auth_type TEXT NOT NULL DEFAULT 'header'`,
		`ALTER TABLE integrations ADD COLUMN auth_header TEXT NOT NULL DEFAULT 'X-API-Key'`,
		`ALTER TABLE integrations ADD COLUMN auth_prefix TEXT NOT NULL DEFAULT ''`,
		`CREATE TABLE IF NOT EXISTS tabs (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			icon TEXT NOT NULL DEFAULT 'layout-grid',
			position INTEGER NOT NULL DEFAULT 0
		)`,
		`ALTER TABLE widgets ADD COLUMN tab_id TEXT NOT NULL DEFAULT 'tab-default'`,
		`ALTER TABLE widgets ADD COLUMN grid_x INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE widgets ADD COLUMN grid_y INTEGER NOT NULL DEFAULT 0`,
		`INSERT OR IGNORE INTO tabs (id, name, icon, position) VALUES ('tab-default', 'Accueil', 'layout-grid', 0)`,
		`INSERT OR IGNORE INTO settings (key, value) VALUES ('tabs_enabled', 'false'), ('accent_color', 'auto'), ('infobar_enabled', 'false'), ('infobar_config', '{"show_clock":true,"show_date":true,"clock_tz":"Europe/Paris","show_weather":true,"weather_city":"Paris","weather_unit":"celsius","show_sysinfo":false,"pinned_widgets":[]}')`,
	}
	for _, stmt := range alterStmts {
		if _, err := s.DB.Exec(stmt); err != nil {
			if !strings.Contains(strings.ToLower(err.Error()), "duplicate column name") {
				slog.Warn("migration statement warning", "stmt", stmt, "error", err)
			}
		}
	}
	_, _ = s.DB.Exec(`INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (2, '002_soft_alters')`)

	// Migration unique vers la grille fine 80px : convertit les anciens row_span=1 en hauteurs confortables
	var migrated string
	_ = s.DB.QueryRow(`SELECT value FROM settings WHERE key = 'grid_fine_v1'`).Scan(&migrated)
	if migrated != "true" {
		_, _ = s.DB.Exec(`UPDATE widgets SET row_span = CASE
			WHEN type = 'clock' THEN 2
			WHEN type IN ('bookmarks', 'komga', 'jellyfin', 'proxmox') THEN 4
			ELSE 3
		END WHERE row_span <= 1`)
		_, _ = s.DB.Exec(`UPDATE widgets SET grid_x = 0, grid_y = 0`)
		_, _ = s.DB.Exec(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('grid_fine_v1', 'true', CURRENT_TIMESTAMP)`)
	}

	// Migration unique perf GPU : remet glass_blur à 0 si encore sur l'ancienne valeur par défaut 18
	var perfMigrated string
	_ = s.DB.QueryRow(`SELECT value FROM settings WHERE key = 'perf_blur_v1'`).Scan(&perfMigrated)
	if perfMigrated != "true" {
		_, _ = s.DB.Exec(`UPDATE settings SET value = '0' WHERE key = 'glass_blur' AND value = '18'`)
		_, _ = s.DB.Exec(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('perf_blur_v1', 'true', CURRENT_TIMESTAMP)`)
	}

	// Migration unique : bookmarks indépendants (widget_id direct + category_id nullable ON DELETE SET NULL)
	var bmIndep string
	_ = s.DB.QueryRow(`SELECT value FROM settings WHERE key = 'bookmarks_independent_v1'`).Scan(&bmIndep)
	if bmIndep != "true" {
		if err := s.migrateIndependentBookmarks(); err != nil {
			return fmt.Errorf("migrate independent bookmarks: %w", err)
		}
	}

	// Migration unique : l'ancien défaut 'indigo' servait à hériter de l'accent du thème -> bascule vers 'auto'
	var accentAutoMigrated string
	_ = s.DB.QueryRow(`SELECT value FROM settings WHERE key = 'accent_auto_v1'`).Scan(&accentAutoMigrated)
	if accentAutoMigrated != "true" {
		_, _ = s.DB.Exec(`UPDATE settings SET value = 'auto' WHERE key = 'accent_color' AND value = 'indigo'`)
		_, _ = s.DB.Exec(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('accent_auto_v1', 'true', CURRENT_TIMESTAMP)`)
	}

	return nil
}

func (s *Store) migrateIndependentBookmarks() error {
	_, _ = s.DB.Exec(`PRAGMA foreign_keys = OFF`)
	defer func() { _, _ = s.DB.Exec(`PRAGMA foreign_keys = ON`) }()

	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS bookmarks_new (
			id TEXT PRIMARY KEY,
			widget_id TEXT NOT NULL DEFAULT '' REFERENCES widgets(id) ON DELETE CASCADE,
			category_id TEXT REFERENCES bookmark_categories(id) ON DELETE SET NULL,
			name TEXT NOT NULL,
			url TEXT NOT NULL,
			icon_override TEXT NOT NULL DEFAULT '',
			ping_enabled INTEGER NOT NULL DEFAULT 0,
			position INTEGER NOT NULL DEFAULT 0
		)`,
		`INSERT INTO bookmarks_new (id, widget_id, category_id, name, url, icon_override, ping_enabled, position)
		 SELECT b.id,
		        COALESCE(c.widget_id, ''),
		        CASE WHEN c.name = '__free__' THEN NULL ELSE b.category_id END,
		        b.name, b.url, b.icon_override, b.ping_enabled, b.position
		 FROM bookmarks b
		 LEFT JOIN bookmark_categories c ON c.id = b.category_id`,
		`DROP TABLE bookmarks`,
		`ALTER TABLE bookmarks_new RENAME TO bookmarks`,
		`CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category_id, position)`,
		`CREATE INDEX IF NOT EXISTS idx_bookmarks_widget ON bookmarks(widget_id, position)`,
		`DELETE FROM bookmark_categories WHERE name = '__free__'`,
		`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('bookmarks_independent_v1', 'true', CURRENT_TIMESTAMP)`,
	}
	for _, q := range stmts {
		if _, err := tx.Exec(q); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// seedDefaultDashboard crée une disposition initiale soignée si aucun widget n'existe encore.
func (s *Store) seedDefaultDashboard() error {
	var count int
	if err := s.DB.QueryRow(`SELECT COUNT(*) FROM widgets`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// 1. Horloge
	_, err = tx.Exec(`
		INSERT INTO widgets (id, type, title, config_json, position, col_span, row_span, enabled)
		VALUES ('w-clock-default', 'clock', 'Horloge', '{"tz":"Europe/Paris","show_seconds":true,"format":"24h"}', 0, 4, 1, 1)
	`)
	if err != nil {
		return err
	}

	// 2. Météo locale
	_, err = tx.Exec(`
		INSERT INTO widgets (id, type, title, config_json, position, col_span, row_span, enabled)
		VALUES ('w-weather-default', 'weather', 'Météo', '{"city":"Paris","latitude":48.8566,"longitude":2.3522,"unit":"celsius"}', 1, 4, 1, 1)
	`)
	if err != nil {
		return err
	}

	// 3. Favoris / Applications Homelab
	_, err = tx.Exec(`
		INSERT INTO widgets (id, type, title, config_json, position, col_span, row_span, enabled)
		VALUES ('w-bookmarks-default', 'bookmarks', 'Applications', '{"columns":3}', 2, 12, 1, 1)
	`)
	if err != nil {
		return err
	}

	_, err = tx.Exec(`
		INSERT INTO bookmark_categories (id, widget_id, name, position) VALUES
		('cat-infra', 'w-bookmarks-default', 'Infrastructure', 0),
		('cat-media', 'w-bookmarks-default', 'Médias & Services', 1)
	`)
	if err != nil {
		return err
	}

	_, err = tx.Exec(`
		INSERT INTO bookmarks (id, widget_id, category_id, name, url, icon_override, ping_enabled, position) VALUES
		('bm-proxmox', 'w-bookmarks-default', 'cat-infra', 'Proxmox VE', 'https://proxmox.local:8006', '', 0, 0),
		('bm-portainer', 'w-bookmarks-default', 'cat-infra', 'Portainer', 'https://portainer.local:9443', '', 0, 1),
		('bm-adguard', 'w-bookmarks-default', 'cat-infra', 'AdGuard Home', 'http://adguard.local', '', 0, 2),
		('bm-immich', 'w-bookmarks-default', 'cat-media', 'Immich', 'http://immich.local:2283', '', 0, 0),
		('bm-komga', 'w-bookmarks-default', 'cat-media', 'Komga', 'http://komga.local:25600', '', 0, 1),
		('bm-jellyfin', 'w-bookmarks-default', 'cat-media', 'Jellyfin', 'http://jellyfin.local:8096', '', 0, 2)
	`)
	if err != nil {
		return err
	}

	return tx.Commit()
}

// GetSetting lit une clé dans la table settings.
func (s *Store) GetSetting(key string) (string, error) {
	var val string
	err := s.DB.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&val)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return val, err
}

// SetSetting écrit ou met à jour une clé dans settings.
func (s *Store) SetSetting(key, value string) error {
	_, err := s.DB.Exec(`
		INSERT INTO settings (key, value, updated_at)
		VALUES (?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
	`, key, value)
	return err
}

// GetAllSettings retourne toutes les clés publiques (hors secrets d'authentification et alertes).
func (s *Store) GetAllSettings() (map[string]string, error) {
	rows, err := s.DB.Query(`SELECT key, value FROM settings WHERE key NOT IN ('auth_password_hash', 'auth_session_epoch', 'alerts_token', 'alerts_webhook_url')`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// Close ferme la base de données proprement.
func (s *Store) Close() error {
	return s.DB.Close()
}
