-- ==============================================================================
-- AVEN360 — SECURE EMPLOYEE ONBOARDING & MANDATORY FIRST-LOGIN SECURITY SETUP
-- Migration 015: Additive, backward-compatible, transactional, idempotent.
-- Compatible with PostgreSQL 18.x (Neon PostgreSQL 18.7).
-- Preserves all existing users, Passkeys, MFA secrets, recovery codes,
-- trusted devices, RBAC permissions, multi-company profiles, and documents.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 1. Additive Onboarding Lifecycle Columns on users
-- Default onboarding_required = false ensures existing production users (e.g. Admin)
-- remain 100% exempt and unaffected. Only newly invited/onboarded users opt in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_required BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_status VARCHAR(50) NOT NULL DEFAULT 'Legacy_Exempt';
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_started_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_password_set_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_recovery_acked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_device_pending BOOLEAN NOT NULL DEFAULT false;

-- 2. Additive Restricted Onboarding Flag on sessions
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS onboarding_required BOOLEAN NOT NULL DEFAULT false;

-- 3. Cryptographic Single-Use Employee Invitations Table (Token Hash Only)
CREATE TABLE IF NOT EXISTS user_invitations (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  status VARCHAR(40) NOT NULL DEFAULT 'pending',
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  consumed_at TIMESTAMP WITH TIME ZONE,
  revoked_at TIMESTAMP WITH TIME ZONE,
  revoked_by VARCHAR(255),
  revoke_reason TEXT,
  sender_mailbox_id VARCHAR(100),
  sender_email VARCHAR(255),
  delivery_status VARCHAR(40) NOT NULL DEFAULT 'pending',
  delivery_attempts INT NOT NULL DEFAULT 0,
  last_sent_at TIMESTAMP WITH TIME ZONE,
  last_delivery_error TEXT,
  provider_message_id VARCHAR(255),
  created_by VARCHAR(255),
  created_by_name VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_invitations_user_status
  ON user_invitations(user_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_invitations_email
  ON user_invitations(LOWER(email));

CREATE INDEX IF NOT EXISTS idx_users_onboarding_status
  ON users(onboarding_required, onboarding_status);

INSERT INTO schema_migrations (version, description)
VALUES (
  '015_secure_employee_onboarding',
  'Secure employee onboarding lifecycle, SHA-256 single-use invitation tokens, Zoho delivery tracking, and mandatory first-login security setup enforcement'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
