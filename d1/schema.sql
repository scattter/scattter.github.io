CREATE TABLE IF NOT EXISTS moments (
  id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 2000 AND length(trim(content)) > 0),
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);

CREATE INDEX IF NOT EXISTS moments_created_at_id_idx ON moments (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS moments_public_created_at_id_idx ON moments (is_public, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  github_id TEXT NOT NULL,
  login TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY NOT NULL,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_states_expires_at_idx ON oauth_states (expires_at);

CREATE TABLE IF NOT EXISTS page_views (
  id TEXT PRIMARY KEY NOT NULL,
  visitor_id TEXT NOT NULL,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 2048 AND substr(path, 1, 1) = '/'),
  ip TEXT NOT NULL CHECK (length(ip) BETWEEN 3 AND 45),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')),
  visit_date TEXT GENERATED ALWAYS AS (date(created_at, '+8 hours')) STORED
);
CREATE INDEX IF NOT EXISTS page_views_visit_date_idx ON page_views (visit_date DESC);

CREATE VIEW IF NOT EXISTS analytics_daily AS
SELECT visit_date, count(*) AS pv, count(DISTINCT visitor_id) AS uv, count(DISTINCT ip) AS ip_count
FROM page_views
GROUP BY visit_date;
