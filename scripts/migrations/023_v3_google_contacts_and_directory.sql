-- AVEN360 V3 Migration 023: Google Contacts Live Sync & Unified Contacts Directory
-- Safe additive migration compatible with PostgreSQL 14 - 18.7 - 19+

CREATE TABLE IF NOT EXISTS google_contacts_connections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  user_id TEXT NOT NULL UNIQUE,
  user_email TEXT NOT NULL,
  google_email TEXT DEFAULT '',
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  token_expires_at TIMESTAMPTZ,
  scope TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/contacts.readonly',
  sync_token TEXT DEFAULT '',
  sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
  auto_sync_enabled BOOLEAN NOT NULL DEFAULT true,
  allow_shared_business BOOLEAN NOT NULL DEFAULT false,
  allow_write_back BOOLEAN NOT NULL DEFAULT false,
  last_sync_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ,
  contact_count INTEGER NOT NULL DEFAULT 0,
  last_sync_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'disconnected',
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_gcontacts_conn_user ON google_contacts_connections(user_id);
CREATE INDEX IF NOT EXISTS idx_gcontacts_conn_due ON google_contacts_connections(auto_sync_enabled, status, next_sync_at);

CREATE TABLE IF NOT EXISTS unified_contacts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  owner_user_id TEXT NOT NULL,
  connection_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  google_resource_name TEXT,
  google_etag TEXT DEFAULT '',
  display_name TEXT NOT NULL,
  organization TEXT DEFAULT '',
  job_title TEXT DEFAULT '',
  emails JSONB NOT NULL DEFAULT '[]'::jsonb,
  phones JSONB NOT NULL DEFAULT '[]'::jsonb,
  primary_phone_e164 TEXT DEFAULT '',
  primary_email TEXT DEFAULT '',
  is_private BOOLEAN NOT NULL DEFAULT true,
  is_favourite BOOLEAN NOT NULL DEFAULT false,
  last_used_at TIMESTAMPTZ,
  is_deleted_remote BOOLEAN NOT NULL DEFAULT false,
  marketing_opt_in BOOLEAN NOT NULL DEFAULT false,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unified_contacts_owner_google_res
  ON unified_contacts(owner_user_id, google_resource_name)
  WHERE google_resource_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_unified_contacts_owner ON unified_contacts(owner_user_id, is_deleted_remote);
CREATE INDEX IF NOT EXISTS idx_unified_contacts_shared ON unified_contacts(is_private, is_deleted_remote);
CREATE INDEX IF NOT EXISTS idx_unified_contacts_phone ON unified_contacts(primary_phone_e164);
CREATE INDEX IF NOT EXISTS idx_unified_contacts_email ON unified_contacts(LOWER(primary_email));

INSERT INTO schema_migrations (version, description)
VALUES (
  '023_v3_google_contacts_and_directory',
  'V3 Google Contacts Live Sync & Unified Contacts Directory'
)
ON CONFLICT (version) DO NOTHING;
