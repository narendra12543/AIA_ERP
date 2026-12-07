-- ==============================================================================
-- AVEN360 V2.1 — PASSKEY AUTHENTICATION, RECOVERY & WORKSPACE DRAFT SNAPSHOTS
-- Migration 013: Additive, backward-compatible, transactional, idempotent.
-- Preserves all existing business data, sessions, rate limits, and MFA records.
-- ==============================================================================

BEGIN;

-- 1. Additive Passkey Activation & Metadata Columns on users
ALTER TABLE users ADD COLUMN IF NOT EXISTS passkey_first_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS passkey_enrolled_at TIMESTAMP WITH TIME ZONE;

-- 2. Additive Session Authentication Method & Step-Up Tracking on sessions
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS auth_method VARCHAR(40) NOT NULL DEFAULT 'password';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS passkey_credential_id VARCHAR(512);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS step_up_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS step_up_purpose VARCHAR(80);

-- 3. Extend auth_challenges for Single-Use 120s WebAuthn & Recovery Challenges
ALTER TABLE auth_challenges ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS challenge_b64url VARCHAR(128);
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS rp_id VARCHAR(255);
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS expected_origin VARCHAR(255);
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS context_hash VARCHAR(128);
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_auth_challenges_purpose_exp
  ON auth_challenges(purpose, consumed, expires_at);

-- 4. Additive Window Tracking on login_attempts for WebAuthn 15m / 24h Policies
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS window_started_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS failures_24h INT NOT NULL DEFAULT 0;
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS day_started_at BIGINT NOT NULL DEFAULT 0;

-- 5. FIDO2 / WebAuthn Registered Credentials Table
CREATE TABLE IF NOT EXISTS user_passkeys (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_type VARCHAR(32) NOT NULL DEFAULT 'multiDevice',
  backed_up BOOLEAN NOT NULL DEFAULT false,
  aaguid VARCHAR(64),
  label VARCHAR(150) NOT NULL DEFAULT 'Passkey',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_backup BOOLEAN NOT NULL DEFAULT false,
  device_bound BOOLEAN NOT NULL DEFAULT false,
  verified_at TIMESTAMP WITH TIME ZONE,
  last_used_at TIMESTAMP WITH TIME ZONE,
  revoked_at TIMESTAMP WITH TIME ZONE,
  revoked_by VARCHAR(255),
  revoke_reason TEXT,
  created_by VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_active
  ON user_passkeys(user_id, revoked_at);

-- 6. Controlled Account Recovery Requests (Admin-Assisted / Post-Verification)
CREATE TABLE IF NOT EXISTS auth_recovery_requests (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_email VARCHAR(255) NOT NULL,
  method VARCHAR(60) NOT NULL DEFAULT 'admin_assisted',
  reason TEXT,
  status VARCHAR(40) NOT NULL DEFAULT 'Pending Approval',
  approval_token_hash VARCHAR(128),
  approved_by VARCHAR(255),
  approved_at TIMESTAMP WITH TIME ZONE,
  rejected_by VARCHAR(255),
  rejected_at TIMESTAMP WITH TIME ZONE,
  ip_approx VARCHAR(80),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_auth_recovery_user_status
  ON auth_recovery_requests(user_id, status, expires_at);

-- 7. Automatic Workspace Recovery Snapshots (7-Day Retention, Separate from Final Records)
CREATE TABLE IF NOT EXISTS workspace_recovery_snapshots (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module VARCHAR(60) NOT NULL,
  record_key VARCHAR(150) NOT NULL DEFAULT 'default',
  base_version INT NOT NULL DEFAULT 1,
  snapshot_version INT NOT NULL DEFAULT 1,
  payload JSONB NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '7 days'),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, module, record_key)
);

CREATE INDEX IF NOT EXISTS idx_workspace_recovery_user_exp
  ON workspace_recovery_snapshots(user_id, expires_at DESC);

COMMIT;
