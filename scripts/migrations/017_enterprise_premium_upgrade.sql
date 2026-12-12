-- ==============================================================================
-- AVEN360 ERP — FINAL ENTERPRISE PREMIUM ENHANCEMENT
-- Migration 017: Additive, backward-compatible, transactional, idempotent.
-- Compatible with PostgreSQL 18.x (Neon PostgreSQL 18.7) & PostgreSQL 19.
-- Adds:
--   1. aConnect conversation per-user UX state (favourites, hidden, unread mark,
--      mention counters, server-backed drafts, layout prefs) & org-managed groups
--   2. aConnect message forwarding & abuse reporting metadata
--   3. Adaptive communication & bounded meeting session lifecycle columns
--   4. Enterprise DLP classification & expiring revocable share links table
-- Preserves all existing ERP records, passkeys, MFA, and company profiles.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------------------------------
-- 1. aConnect Conversations, Per-User Preferences & Messages Extensions
-- ------------------------------------------------------------------------------
ALTER TABLE connect_conversations ADD COLUMN IF NOT EXISTS is_org_managed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE connect_conversations ADD COLUMN IF NOT EXISTS group_category VARCHAR(40) NOT NULL DEFAULT 'custom';

UPDATE connect_conversations
SET group_category = CASE
  WHEN conv_type = 'announcement' THEN 'announcement'
  WHEN conv_type = 'dm' THEN 'dm'
  WHEN conv_type = 'channel' THEN 'channel'
  WHEN department_id IS NOT NULL THEN 'department'
  ELSE 'custom'
END
WHERE group_category = 'custom';

ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS is_favorite BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS marked_unread BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS mention_unread_count INT NOT NULL DEFAULT 0;
ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS draft_text TEXT NOT NULL DEFAULT '';
ALTER TABLE connect_participants ADD COLUMN IF NOT EXISTS last_delivered_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE connect_messages ADD COLUMN IF NOT EXISTS forwarded_from_id VARCHAR(100);
ALTER TABLE connect_messages ADD COLUMN IF NOT EXISTS forwarded_preview JSONB;
ALTER TABLE connect_messages ADD COLUMN IF NOT EXISTS reported_count INT NOT NULL DEFAULT 0;
ALTER TABLE connect_messages ADD COLUMN IF NOT EXISTS reported_by JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS connect_panel_width INT NOT NULL DEFAULT 300;
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS connect_details_open BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS quiet_categories JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ------------------------------------------------------------------------------
-- 2. Adaptive Communication & Meeting Sessions (Preserving Core ERP Timers)
-- ------------------------------------------------------------------------------
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS core_expires_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS comm_expires_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_comm_activity_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS meeting_expires_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS active_meeting_id VARCHAR(100);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS session_scope VARCHAR(40) NOT NULL DEFAULT 'full';

UPDATE sessions
SET core_expires_at = expires_at
WHERE core_expires_at IS NULL;

-- ------------------------------------------------------------------------------
-- 3. Enterprise DLP Secure Share Links & Access Governance
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enterprise_share_links (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  token_hash VARCHAR(128) UNIQUE NOT NULL,
  resource_type VARCHAR(50) NOT NULL,
  resource_id VARCHAR(140) NOT NULL,
  resource_ref VARCHAR(160) DEFAULT '',
  title VARCHAR(240) NOT NULL,
  classification VARCHAR(30) NOT NULL DEFAULT 'Confidential',
  recipient_email VARCHAR(255) DEFAULT '',
  recipient_name VARCHAR(200) DEFAULT '',
  require_auth BOOLEAN NOT NULL DEFAULT false,
  requires_approval BOOLEAN NOT NULL DEFAULT false,
  approval_status VARCHAR(30) NOT NULL DEFAULT 'Approved',
  approved_by VARCHAR(100),
  approved_at TIMESTAMP WITH TIME ZONE,
  max_downloads INT,
  download_count INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  revoked_at TIMESTAMP WITH TIME ZONE,
  revoked_by VARCHAR(100),
  last_accessed_at TIMESTAMP WITH TIME ZONE,
  notes TEXT DEFAULT '',
  created_by VARCHAR(100) NOT NULL,
  created_by_name VARCHAR(200) DEFAULT '',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_enterprise_share_links_ws
  ON enterprise_share_links(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enterprise_share_links_resource
  ON enterprise_share_links(resource_type, resource_id, revoked_at);

INSERT INTO schema_migrations (version, description)
VALUES (
  '017_enterprise_premium_upgrade',
  'aConnect Teams UX preferences & org groups, message forwarding/reporting, adaptive communication/meeting sessions, and enterprise DLP share links'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
