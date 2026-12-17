-- 《模了个型 · MODEL A MODEL》 Global Synced Leaderboard Schema (Cloudflare D1 / SQLite)
-- Architecture aligned with xiangnningm.pages.dev & swordfront
-- Run with: npx wrangler d1 execute model-a-model-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS players (
  client_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL DEFAULT '',
  faction_id TEXT NOT NULL DEFAULT 'gemini',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS run_sessions (
  run_id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  date_key TEXT NOT NULL,
  is_daily INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS scores_all (
  client_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL DEFAULT '',
  claimed INTEGER NOT NULL DEFAULT 0,
  faction_id TEXT NOT NULL DEFAULT 'gemini',
  score INTEGER NOT NULL,
  won INTEGER NOT NULL DEFAULT 0,
  cleared_tiles INTEGER NOT NULL DEFAULT 0,
  left_tiles INTEGER NOT NULL DEFAULT 168,
  time_sec INTEGER NOT NULL DEFAULT 0,
  props_used INTEGER NOT NULL DEFAULT 0,
  revive_used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scores_all_rank
  ON scores_all (claimed, score DESC, updated_at ASC);

CREATE TABLE IF NOT EXISTS scores_daily (
  date_key TEXT NOT NULL,
  client_id TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  claimed INTEGER NOT NULL DEFAULT 0,
  faction_id TEXT NOT NULL DEFAULT 'gemini',
  score INTEGER NOT NULL,
  won INTEGER NOT NULL DEFAULT 0,
  cleared_tiles INTEGER NOT NULL DEFAULT 0,
  left_tiles INTEGER NOT NULL DEFAULT 168,
  time_sec INTEGER NOT NULL DEFAULT 0,
  props_used INTEGER NOT NULL DEFAULT 0,
  revive_used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (date_key, client_id)
);

CREATE INDEX IF NOT EXISTS idx_scores_daily_rank
  ON scores_daily (date_key, claimed, score DESC, updated_at ASC);

CREATE TABLE IF NOT EXISTS daily_stats (
  date_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  clears INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS faction_daily (
  date_key TEXT NOT NULL,
  faction_id TEXT NOT NULL,
  clears INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date_key, faction_id)
);
