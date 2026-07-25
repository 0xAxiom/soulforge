ALTER TABLE sessions ADD COLUMN parent_session_id TEXT;
ALTER TABLE sessions ADD COLUMN root_session_id TEXT;
ALTER TABLE sessions ADD COLUMN lineage_depth INTEGER;

UPDATE sessions
SET root_session_id = session_id,
    lineage_depth = 0
WHERE root_session_id IS NULL;

CREATE INDEX IF NOT EXISTS sessions_parent_session_id
  ON sessions(parent_session_id)
  WHERE parent_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS sessions_root_session_id
  ON sessions(root_session_id);
