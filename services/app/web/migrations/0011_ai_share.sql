-- How many Workers AI neurons this service used, for all its models and routes together (src/ai-share.ts). One row a day, a week kept.
CREATE TABLE IF NOT EXISTS ai_share (day TEXT PRIMARY KEY, neurons REAL NOT NULL);
