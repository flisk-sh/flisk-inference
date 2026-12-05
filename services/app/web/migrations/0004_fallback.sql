-- The fallback chat model's own counters (src/fallback.ts): one row per key and UTC day. Kept apart from keys, key_days and
-- day_totals, so the fallback and Wolf never use up each other's daily allowance.
CREATE TABLE IF NOT EXISTS fallback_days (key_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, neurons REAL NOT NULL DEFAULT 0, PRIMARY KEY (key_id, day));
