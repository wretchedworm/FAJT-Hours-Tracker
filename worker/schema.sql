-- FAJT Hours Tracking — Cloudflare D1 Schema (Phase 2: Multi-user Auth + Sync)
--
-- Apply locally:  npx wrangler d1 execute fajt-hours-db --local --file=worker/schema.sql
-- Apply remotely: npx wrangler d1 execute fajt-hours-db --remote --file=worker/schema.sql

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  google_sub      TEXT NOT NULL UNIQUE,
  email           TEXT NOT NULL,
  display_name    TEXT NOT NULL DEFAULT '',
  name_updated_at INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash    TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  expires_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS work_entries (
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_date      TEXT NOT NULL,
  entry_id        TEXT NOT NULL,
  clock_in        INTEGER NOT NULL,
  clock_out       INTEGER,
  target_minutes  INTEGER,
  target_out      INTEGER,
  elapsed_minutes INTEGER,
  lunch_minutes   INTEGER,
  net_minutes     INTEGER,
  is_test         INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT,
  confirmed_at    TEXT,
  updated_at      TEXT,
  client_stamp    INTEGER NOT NULL DEFAULT 0,
  deleted_at      INTEGER,
  PRIMARY KEY (user_id, entry_date)
);

CREATE TABLE IF NOT EXISTS cycle_configs (
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_key           TEXT NOT NULL,
  non_working_days    TEXT,
  settings_created_at TEXT,
  settings_stamp      INTEGER NOT NULL DEFAULT 0,
  settings_deleted_at INTEGER,
  opening_balance     INTEGER,
  balance_stamp       INTEGER NOT NULL DEFAULT 0,
  balance_deleted_at  INTEGER,
  PRIMARY KEY (user_id, cycle_key)
);
