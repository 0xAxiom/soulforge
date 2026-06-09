CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  transcript_json TEXT NOT NULL,
  state_json TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  expires_at TEXT,
  turn_count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_saved_at
  ON sessions(saved_at);

CREATE INDEX IF NOT EXISTS sessions_expires_at
  ON sessions(expires_at)
  WHERE expires_at IS NOT NULL;
