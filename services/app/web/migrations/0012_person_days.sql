-- Free chat requests of one account per UTC day, over all its keys (docs/adr/0006). A week is kept.
CREATE TABLE IF NOT EXISTS person_days (day TEXT NOT NULL, user_id TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, user_id));
