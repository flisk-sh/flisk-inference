-- Speech-to-text calls per UTC day and account (src/stt.ts). Its own budget: nothing here counts toward the chat limits or neurons.
CREATE TABLE IF NOT EXISTS stt_days (day TEXT NOT NULL, user_id TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, user_id));
