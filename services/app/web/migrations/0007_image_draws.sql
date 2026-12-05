-- Image draws (POST /v1/images/generate) per UTC day: one row for everybody ("all") and one per login ("login:<login>").
-- A draw takes its slot before the model is called, so a row only ever goes up (or back down by one when a draw is refused).
CREATE TABLE IF NOT EXISTS image_draws (day TEXT NOT NULL, scope TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, scope));
