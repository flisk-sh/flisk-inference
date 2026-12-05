-- Vision (POST /v1/chat/completions with an image, src/vision.ts): its own counters, so a picture never uses the chat limits and chat never uses these.
-- One row per key and day, and one per day for every key together. Counted before each model call; pruned after a week.
CREATE TABLE IF NOT EXISTS vision_days (key_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (key_id, day));
CREATE TABLE IF NOT EXISTS vision_totals (day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0);
