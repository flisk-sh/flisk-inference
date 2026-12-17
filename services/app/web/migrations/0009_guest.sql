-- The guest AI (POST /v1/guest/messages, src/guest.ts): one row per visitor and day, and one per day for everybody (who = '*').
-- `who` is a keyed hash that changes every day, never an address. Counted before each model call; pruned after a week.
CREATE TABLE IF NOT EXISTS guest_days (who TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, neurons REAL NOT NULL DEFAULT 0, PRIMARY KEY (who, day));
CREATE INDEX IF NOT EXISTS guest_days_day ON guest_days (day);
