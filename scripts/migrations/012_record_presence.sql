-- 012_record_presence.sql
-- Additive, backward-compatible Phase 5 migration:
-- Lightweight advisory multi-user record editing presence registry.
-- Never holds PostgreSQL row locks or transactions during human editing sessions.

BEGIN;

CREATE TABLE IF NOT EXISTS record_presence (
  record_type VARCHAR(40) NOT NULL,
  record_id VARCHAR(120) NOT NULL,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tab_id VARCHAR(80) NOT NULL,
  user_name VARCHAR(255) NOT NULL,
  mode VARCHAR(16) NOT NULL DEFAULT 'view' CHECK (mode IN ('view', 'edit')),
  last_heartbeat_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  PRIMARY KEY (record_type, record_id, user_id, tab_id)
);

CREATE INDEX IF NOT EXISTS idx_presence_lookup
  ON record_presence(record_type, record_id, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_presence_expires
  ON record_presence(expires_at);

INSERT INTO schema_migrations (version, description)
VALUES ('012_record_presence', 'Lightweight advisory multi-user record editing presence registry')
ON CONFLICT (version) DO NOTHING;

COMMIT;
