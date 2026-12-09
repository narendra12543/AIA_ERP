-- ==============================================================================
-- AVEN360 — ENTERPRISE COLLABORATION, REPORTING, CAMPAIGNS & ROLE ARCHITECTURE
-- Migration 016: Additive, backward-compatible, transactional, idempotent.
-- Compatible with PostgreSQL 18.x (Neon PostgreSQL 18.7).
-- Preserves all existing ERP records, financial data, quotations, invoices,
-- company profiles, users, Passkeys, MFA secrets, and trusted devices.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------------------------------
-- 1. Roles Extensions (Dynamic Workspace Display Label + Template Traceability)
-- ------------------------------------------------------------------------------
ALTER TABLE roles ADD COLUMN IF NOT EXISTS workspace_label VARCHAR(40);
ALTER TABLE roles ADD COLUMN IF NOT EXISTS template_code VARCHAR(60);

UPDATE roles SET workspace_label = CASE LOWER(slug)
  WHEN 'admin' THEN 'aAdmin'
  WHEN 'sales' THEN 'aSales'
  WHEN 'accounts' THEN 'aAccounts'
  WHEN 'purchase' THEN 'aPurchase'
  WHEN 'store' THEN 'aStore'
  ELSE 'aStaff'
END
WHERE workspace_label IS NULL
  AND LOWER(slug) IN ('admin', 'sales', 'accounts', 'purchase', 'store', 'staff');

-- Grant base internal collaboration permissions to the 5 canonical non-admin roles
-- idempotently while keeping any custom grants intact.
UPDATE roles
SET permissions = COALESCE((
  SELECT jsonb_agg(DISTINCT elem ORDER BY elem)
  FROM jsonb_array_elements_text(
    COALESCE(roles.permissions, '[]'::jsonb) ||
    '["connect.view","connect.message","calendar.view","calendar.create","reports.submit"]'::jsonb
  ) AS t(elem)
), roles.permissions)
WHERE id IN ('role_sales', 'role_accounts', 'role_purchase', 'role_store', 'role_staff');

-- ------------------------------------------------------------------------------
-- 2. Future-Ready Multi-Workspace Scoping (Single Default Operational Workspace)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workspaces (
  id VARCHAR(80) PRIMARY KEY,
  slug VARCHAR(80) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id VARCHAR(80) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_status VARCHAR(30) NOT NULL DEFAULT 'active',
  joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user
  ON workspace_members(user_id, member_status);

INSERT INTO workspaces (id, slug, name, is_default, is_active)
VALUES ('ws_aven_default', 'aven', 'AVEN Industrial Automation', true, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO workspace_members (workspace_id, user_id, member_status)
SELECT 'ws_aven_default', id, CASE WHEN status = 'active' THEN 'active' ELSE 'inactive' END
FROM users
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 3. Central Notification Centre Extensions & Preferences
-- ------------------------------------------------------------------------------
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(80) DEFAULT 'ws_aven_default';
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS category VARCHAR(60) DEFAULT 'system';
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS link_view VARCHAR(60);
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS link_ref VARCHAR(160);
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS is_security_critical BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_notifications_workspace_user
  ON erp_notifications(workspace_id, target_user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS user_notification_preferences (
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  dnd_enabled BOOLEAN NOT NULL DEFAULT false,
  dnd_until TIMESTAMP WITH TIME ZONE,
  muted_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  browser_push_enabled BOOLEAN NOT NULL DEFAULT false,
  email_digest_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, workspace_id)
);

-- ------------------------------------------------------------------------------
-- 4. aMail Campaigns (Contacts, Segments, Campaigns, Recipients, Suppressions)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaign_contacts (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) DEFAULT '',
  company VARCHAR(255) DEFAULT '',
  phone VARCHAR(60) DEFAULT '',
  category VARCHAR(120) DEFAULT '',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  source VARCHAR(60) NOT NULL DEFAULT 'manual',
  consent_status VARCHAR(40) NOT NULL DEFAULT 'opted_in',
  consent_source VARCHAR(160) DEFAULT '',
  consent_at TIMESTAMP WITH TIME ZONE,
  unsubscribed_at TIMESTAMP WITH TIME ZONE,
  suppression_reason VARCHAR(160),
  bounce_count INT NOT NULL DEFAULT 0,
  created_by VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_contacts_ws_email
  ON campaign_contacts(workspace_id, LOWER(email));
CREATE INDEX IF NOT EXISTS idx_campaign_contacts_ws_status
  ON campaign_contacts(workspace_id, consent_status, created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_segments (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  name VARCHAR(160) NOT NULL,
  description TEXT DEFAULT '',
  filter_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  contact_count_cached INT NOT NULL DEFAULT 0,
  created_by VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mail_campaigns (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  name VARCHAR(200) NOT NULL,
  subject VARCHAR(300) NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  template_id VARCHAR(100),
  sender_account_id VARCHAR(100),
  sender_email VARCHAR(255) DEFAULT '',
  sender_name VARCHAR(200) DEFAULT '',
  segment_id VARCHAR(100) REFERENCES campaign_segments(id) ON DELETE SET NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'Draft',
  provider_key VARCHAR(40) NOT NULL DEFAULT 'unconfigured',
  approval_status VARCHAR(40) NOT NULL DEFAULT 'Draft',
  approved_by VARCHAR(100),
  approved_by_name VARCHAR(200),
  approved_at TIMESTAMP WITH TIME ZONE,
  rejection_reason TEXT,
  scheduled_at TIMESTAMP WITH TIME ZONE,
  started_at TIMESTAMP WITH TIME ZONE,
  completed_at TIMESTAMP WITH TIME ZONE,
  total_recipients INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  skipped_suppressed_count INT NOT NULL DEFAULT 0,
  unsubscribed_count INT NOT NULL DEFAULT 0,
  last_error TEXT,
  idempotency_key VARCHAR(120) UNIQUE,
  created_by VARCHAR(100),
  created_by_name VARCHAR(200),
  updated_by VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_mail_campaigns_ws_status
  ON mail_campaigns(workspace_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mail_campaign_recipients (
  id VARCHAR(120) PRIMARY KEY,
  campaign_id VARCHAR(100) NOT NULL REFERENCES mail_campaigns(id) ON DELETE CASCADE,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  contact_id VARCHAR(100) REFERENCES campaign_contacts(id) ON DELETE SET NULL,
  email VARCHAR(255) NOT NULL,
  contact_name VARCHAR(255) DEFAULT '',
  company_name VARCHAR(255) DEFAULT '',
  status VARCHAR(40) NOT NULL DEFAULT 'pending',
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  provider_message_id VARCHAR(255),
  attempt_count INT NOT NULL DEFAULT 0,
  last_error TEXT,
  uncertain_state BOOLEAN NOT NULL DEFAULT false,
  sent_at TIMESTAMP WITH TIME ZONE,
  bounced_at TIMESTAMP WITH TIME ZONE,
  unsubscribed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_campaign_recipients_campaign_status
  ON mail_campaign_recipients(campaign_id, status);

CREATE TABLE IF NOT EXISTS campaign_unsubscribes (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  token_hash VARCHAR(128) UNIQUE,
  email VARCHAR(255) NOT NULL,
  campaign_id VARCHAR(100),
  reason VARCHAR(200) DEFAULT 'unsubscribe',
  unsubscribed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaign_unsubscribes_ws_email
  ON campaign_unsubscribes(workspace_id, LOWER(email));

-- ------------------------------------------------------------------------------
-- 5. aConnect Internal Communication & Private Files
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connect_conversations (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  conv_type VARCHAR(30) NOT NULL DEFAULT 'dm',
  slug VARCHAR(120),
  name VARCHAR(200) DEFAULT '',
  description TEXT DEFAULT '',
  department_id VARCHAR(80) REFERENCES departments(id) ON DELETE SET NULL,
  is_private BOOLEAN NOT NULL DEFAULT true,
  retention_days INT NOT NULL DEFAULT 365,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_by VARCHAR(100) REFERENCES users(id) ON DELETE SET NULL,
  last_message_at TIMESTAMP WITH TIME ZONE,
  last_message_preview VARCHAR(240),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_connect_conv_ws_lastmsg
  ON connect_conversations(workspace_id, is_archived, last_message_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS connect_participants (
  conversation_id VARCHAR(100) NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  participant_role VARCHAR(30) NOT NULL DEFAULT 'member',
  muted_until TIMESTAMP WITH TIME ZONE,
  last_read_message_id VARCHAR(100),
  last_read_at TIMESTAMP WITH TIME ZONE,
  unread_count INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_connect_participants_user
  ON connect_participants(user_id, is_active, unread_count);

CREATE TABLE IF NOT EXISTS connect_files (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  owner_user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_module VARCHAR(40) NOT NULL DEFAULT 'connect',
  source_record_id VARCHAR(120),
  original_name VARCHAR(255) NOT NULL,
  safe_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(140) NOT NULL,
  file_ext VARCHAR(20) NOT NULL,
  size_bytes BIGINT NOT NULL,
  sha256_hash VARCHAR(128) NOT NULL,
  storage_provider VARCHAR(40) NOT NULL,
  storage_key VARCHAR(400) NOT NULL,
  storage_url TEXT,
  is_private BOOLEAN NOT NULL DEFAULT true,
  malware_scan_status VARCHAR(40) NOT NULL DEFAULT 'not_scanned',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_connect_files_ws_sha
  ON connect_files(workspace_id, sha256_hash);
CREATE INDEX IF NOT EXISTS idx_connect_files_owner
  ON connect_files(owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS connect_messages (
  id VARCHAR(100) PRIMARY KEY,
  conversation_id VARCHAR(100) NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  sender_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_msg_id VARCHAR(120) NOT NULL,
  parent_message_id VARCHAR(100),
  body_text TEXT NOT NULL DEFAULT '',
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  erp_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  reactions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  pinned_by VARCHAR(100),
  pinned_at TIMESTAMP WITH TIME ZONE,
  edited_at TIMESTAMP WITH TIME ZONE,
  deleted_at TIMESTAMP WITH TIME ZONE,
  deleted_by VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (conversation_id, client_msg_id)
);

CREATE INDEX IF NOT EXISTS idx_connect_messages_conv_cursor
  ON connect_messages(conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_connect_messages_ws_sync
  ON connect_messages(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS connect_saved_messages (
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id VARCHAR(100) NOT NULL REFERENCES connect_messages(id) ON DELETE CASCADE,
  saved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, message_id)
);

CREATE TABLE IF NOT EXISTS connect_user_presence (
  user_id VARCHAR(100) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  presence_status VARCHAR(30) NOT NULL DEFAULT 'online',
  custom_status VARCHAR(140) DEFAULT '',
  dnd_enabled BOOLEAN NOT NULL DEFAULT false,
  last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Seed single default general announcement channel if empty
INSERT INTO connect_conversations (id, workspace_id, conv_type, slug, name, description, is_private)
VALUES ('conv_company_announcements', 'ws_aven_default', 'announcement', 'announcements', 'Company Announcements', 'Official organization updates and notices', false)
ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 6. aCalendar & Meetings (Google Organizer Compatible)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calendar_meetings (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  title VARCHAR(255) NOT NULL,
  description TEXT DEFAULT '',
  agenda TEXT DEFAULT '',
  meeting_type VARCHAR(30) NOT NULL DEFAULT 'online',
  location VARCHAR(255) DEFAULT '',
  start_at TIMESTAMP WITH TIME ZONE NOT NULL,
  end_at TIMESTAMP WITH TIME ZONE NOT NULL,
  timezone VARCHAR(80) NOT NULL DEFAULT 'Asia/Kolkata',
  recurrence_rule VARCHAR(120) DEFAULT '',
  recurrence_until TIMESTAMP WITH TIME ZONE,
  status VARCHAR(30) NOT NULL DEFAULT 'scheduled',
  meet_link TEXT DEFAULT '',
  manual_meet_link TEXT DEFAULT '',
  google_event_id VARCHAR(255),
  google_conference_id VARCHAR(255),
  google_sync_status VARCHAR(40) NOT NULL DEFAULT 'local_only',
  google_sync_error TEXT,
  reminder_minutes JSONB NOT NULL DEFAULT '[15]'::jsonb,
  external_invites JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes_text TEXT DEFAULT '',
  decisions_text TEXT DEFAULT '',
  follow_up_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  organizer_user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  department_id VARCHAR(80) REFERENCES departments(id) ON DELETE SET NULL,
  conversation_id VARCHAR(100) REFERENCES connect_conversations(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(120) UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_calendar_meetings_ws_time
  ON calendar_meetings(workspace_id, start_at, end_at);

CREATE TABLE IF NOT EXISTS calendar_participants (
  meeting_id VARCHAR(100) NOT NULL REFERENCES calendar_meetings(id) ON DELETE CASCADE,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rsvp_status VARCHAR(30) NOT NULL DEFAULT 'pending',
  response_note VARCHAR(255) DEFAULT '',
  reminded_at TIMESTAMP WITH TIME ZONE,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (meeting_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_calendar_participants_user
  ON calendar_participants(user_id, rsvp_status);

-- ------------------------------------------------------------------------------
-- 7. Management Reports & Report Requests Workflow
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS management_reports (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  module VARCHAR(60) NOT NULL,
  report_type VARCHAR(80) NOT NULL,
  title VARCHAR(240) NOT NULL,
  report_ref VARCHAR(80) NOT NULL,
  fy_code VARCHAR(20) NOT NULL,
  period_start VARCHAR(40),
  period_end VARCHAR(40),
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidentiality_level VARCHAR(40) NOT NULL DEFAULT 'Internal',
  row_count INT NOT NULL DEFAULT 0,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  snapshot_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  file_id VARCHAR(100) REFERENCES connect_files(id) ON DELETE SET NULL,
  generated_by VARCHAR(100) NOT NULL,
  generated_by_name VARCHAR(200) NOT NULL DEFAULT '',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_management_reports_ws_created
  ON management_reports(workspace_id, module, created_at DESC);

CREATE TABLE IF NOT EXISTS report_requests (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  title VARCHAR(240) NOT NULL,
  module VARCHAR(60) NOT NULL,
  report_type VARCHAR(80) NOT NULL,
  period_label VARCHAR(120) DEFAULT '',
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  instructions TEXT DEFAULT '',
  due_date DATE,
  priority VARCHAR(20) NOT NULL DEFAULT 'Normal',
  status VARCHAR(30) NOT NULL DEFAULT 'Assigned',
  requester_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignee_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submitted_report_id VARCHAR(100) REFERENCES management_reports(id) ON DELETE SET NULL,
  review_notes TEXT DEFAULT '',
  reviewed_by VARCHAR(100),
  submitted_at TIMESTAMP WITH TIME ZONE,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  completed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_report_requests_ws_assignee
  ON report_requests(workspace_id, assignee_id, status, created_at DESC);

-- ------------------------------------------------------------------------------
-- 8. Shared PostgreSQL Background Job Infrastructure
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS background_jobs (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  job_type VARCHAR(80) NOT NULL,
  idempotency_key VARCHAR(160) UNIQUE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  run_after TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  leased_until TIMESTAMP WITH TIME ZONE,
  lease_owner VARCHAR(120),
  last_error TEXT,
  result_json JSONB,
  created_by VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_claim
  ON background_jobs(status, run_after, leased_until);

-- ------------------------------------------------------------------------------
-- 9. Cryptographic Non-Extractable Device Credentials (Eligible Non-Admin TOTP Auth)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_device_credentials (
  id VARCHAR(120) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trusted_device_id VARCHAR(100) NOT NULL REFERENCES trusted_devices(id) ON DELETE CASCADE,
  credential_label VARCHAR(120) NOT NULL DEFAULT 'Approved Browser Key',
  public_key_spki TEXT NOT NULL,
  key_fingerprint VARCHAR(128) NOT NULL,
  last_used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMP WITH TIME ZONE,
  revoked_by VARCHAR(150),
  UNIQUE (trusted_device_id, key_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_user_device_creds_user
  ON user_device_credentials(user_id, trusted_device_id, revoked_at);

INSERT INTO schema_migrations (version, description)
VALUES (
  '016_enterprise_collaboration_reporting_and_roles',
  'Dynamic role workspace labels, multi-workspace readiness, Central Notification Centre, aMail Campaigns, aConnect messaging & private files, aCalendar/Google Meet, management reporting/sharing/requests, and background jobs'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
