-- POST /v1/choices: calls per UTC day, counted apart from the chat totals and neurons (day_totals), so each budget stands alone.
CREATE TABLE IF NOT EXISTS choice_days (day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0);
