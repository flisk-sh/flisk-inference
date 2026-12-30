-- The AI accounts a person brings, several for each person (docs/adr/0011). `sealed` is what the provider gave at the sign-in, or a pasted key
-- (AES-GCM, with a secret of its own: AI_ACCOUNTS_KEY), so the table alone shows nothing. `waiting` is a sign-in that is not finished, in a row of
-- its own, so a new try never replaces an account that works. `rev` changes with every write: a refresh token works once, so only the request
-- that saw the last version renews it. provider_keys keeps which provider and model the person chose.
CREATE TABLE IF NOT EXISTS ai_accounts (user_id TEXT NOT NULL, provider TEXT NOT NULL, waiting INTEGER NOT NULL DEFAULT 0, sealed TEXT NOT NULL, rev TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (user_id, provider, waiting));
