-- 《模了个型 · MODEL A MODEL》 Cloudflare D1 Schema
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

CREATE TABLE IF NOT EXISTS daily_speedruns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_key TEXT NOT NULL,
  nickname TEXT NOT NULL,
  faction_id TEXT NOT NULL,
  time_sec INTEGER NOT NULL,
  props_used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_speedruns_date_time
  ON daily_speedruns (date_key, time_sec ASC, props_used ASC);
