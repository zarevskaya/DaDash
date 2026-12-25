CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    encrypted_secret TEXT NOT NULL DEFAULT '',
    cache_ttl_sec INTEGER NOT NULL DEFAULT 300,
    skip_tls_verify INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS widgets (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    integration_id TEXT NULL REFERENCES integrations(id) ON DELETE SET NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    position INTEGER NOT NULL DEFAULT 0,
    col_span INTEGER NOT NULL DEFAULT 4,
    row_span INTEGER NOT NULL DEFAULT 1,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bookmark_categories (
    id TEXT PRIMARY KEY,
    widget_id TEXT NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES bookmark_categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    icon_override TEXT NOT NULL DEFAULT '',
    ping_enabled INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_widgets_position ON widgets(position);
CREATE INDEX IF NOT EXISTS idx_categories_widget ON bookmark_categories(widget_id, position);
CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category_id, position);

INSERT OR IGNORE INTO settings (key, value) VALUES
    ('title', 'Dadash'),
    ('subtitle', 'Homelab Control Center'),
    ('theme', 'dark'),
    ('auth_enabled', 'false'),
    ('auth_password_hash', ''),
    ('grid_columns', '12'),
    ('search_engine', 'duckduckgo'),
    ('search_custom_url', ''),
    ('search_prefixes', '[{"prefix":"w","name":"Wikipédia","url":"https://fr.wikipedia.org/w/index.php?search={query}"},{"prefix":"gh","name":"GitHub","url":"https://github.com/search?q={query}"},{"prefix":"yt","name":"YouTube","url":"https://www.youtube.com/results?search_query={query}"}]');
