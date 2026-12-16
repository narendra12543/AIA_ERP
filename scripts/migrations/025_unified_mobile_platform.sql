-- ==============================================================================
-- AVEN360 ENTERPRISE UNIFIED PLATFORM — MOBILE, APP CENTER & DEVICE LIFECYCLE
-- Migration 025: Additive, idempotent, transactional, backward-compatible.
-- Compatible with Neon PostgreSQL 18.x & PostgreSQL 19.
-- Preserves all existing financial, quotation, document, and auth records.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ------------------------------------------------------------------------------
-- 1. Extend trusted_devices & sessions for multi-platform, multi-device governance
-- ------------------------------------------------------------------------------
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS platform VARCHAR(30) NOT NULL DEFAULT 'web';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS device_model VARCHAR(140) DEFAULT '';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS device_manufacturer VARCHAR(120) DEFAULT '';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS os_version VARCHAR(80) DEFAULT '';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS app_version VARCHAR(40) DEFAULT '';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS build_number INT;
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS install_id VARCHAR(160);
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS attestation_type VARCHAR(60) DEFAULT 'browser_cookie';
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS deactivated_by VARCHAR(150);
ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS risk_flags JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_trusted_devices_platform_status
  ON trusted_devices(user_id, platform, approval_status);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_install_id
  ON trusted_devices(user_id, install_id)
  WHERE install_id IS NOT NULL;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client_platform VARCHAR(30) NOT NULL DEFAULT 'web';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS app_version VARCHAR(40);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_token_hash VARCHAR(128);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_expires_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS previous_refresh_hash VARCHAR(128);

CREATE INDEX IF NOT EXISTS idx_sessions_refresh_hash
  ON sessions(refresh_token_hash)
  WHERE refresh_token_hash IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. Centralized Private Mobile Application Releases
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mobile_app_releases (
  id VARCHAR(100) PRIMARY KEY,
  platform VARCHAR(20) NOT NULL, -- 'android' | 'ios' | 'ios_pwa'
  version_name VARCHAR(40) NOT NULL,
  build_number INT NOT NULL,
  min_supported_version VARCHAR(40) NOT NULL DEFAULT '1.0.0',
  min_supported_build INT NOT NULL DEFAULT 1,
  status VARCHAR(30) NOT NULL DEFAULT 'active', -- 'active' | 'withdrawn' | 'deprecated'
  release_notes TEXT NOT NULL DEFAULT '',
  checksum_sha256 VARCHAR(128) NOT NULL DEFAULT '',
  signing_cert_sha256 VARCHAR(128) NOT NULL DEFAULT '',
  signing_subject VARCHAR(240) NOT NULL DEFAULT '',
  storage_provider VARCHAR(40) NOT NULL DEFAULT 'local_private', -- 'github_private' | 'cloudinary_authenticated' | 'local_private'
  artifact_ref TEXT NOT NULL DEFAULT '',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  is_latest BOOLEAN NOT NULL DEFAULT true,
  created_by VARCHAR(150) NOT NULL DEFAULT 'system',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_mobile_releases_platform_latest
  ON mobile_app_releases(platform, status, is_latest, build_number DESC);

-- ------------------------------------------------------------------------------
-- 3. Layer A: Per-User Administrator-Controlled Download Authorizations
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mobile_download_authorizations (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform VARCHAR(20) NOT NULL DEFAULT 'android', -- 'android' | 'ios' | 'all'
  status VARCHAR(30) NOT NULL DEFAULT 'Pending Request', -- 'Pending Request' | 'Approved' | 'Revoked' | 'Expired'
  request_note TEXT DEFAULT '',
  requested_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  authorized_by VARCHAR(150),
  authorized_at TIMESTAMP WITH TIME ZONE,
  expires_at TIMESTAMP WITH TIME ZONE,
  revoked_by VARCHAR(150),
  revoked_at TIMESTAMP WITH TIME ZONE,
  revocation_reason TEXT DEFAULT '',
  download_count INT NOT NULL DEFAULT 0,
  last_downloaded_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_mobile_dl_auth_status
  ON mobile_download_authorizations(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mobile_download_events (
  id VARCHAR(100) PRIMARY KEY,
  authorization_id VARCHAR(100) REFERENCES mobile_download_authorizations(id) ON DELETE SET NULL,
  release_id VARCHAR(100) REFERENCES mobile_app_releases(id) ON DELETE SET NULL,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform VARCHAR(20) NOT NULL,
  version_name VARCHAR(40) NOT NULL DEFAULT '',
  ip_approx VARCHAR(80),
  user_agent TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_mobile_dl_events_user
  ON mobile_download_events(user_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 4. Device-Bound Push Notification Registrations & Mobile Security Policy
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mobile_push_tokens (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id VARCHAR(100) NOT NULL REFERENCES trusted_devices(id) ON DELETE CASCADE,
  platform VARCHAR(30) NOT NULL, -- 'android_fcm' | 'ios_apns' | 'web_push'
  token_hash VARCHAR(128) NOT NULL,
  token_enc TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_registered_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (device_id, platform, token_hash)
);

CREATE INDEX IF NOT EXISTS idx_mobile_push_user_active
  ON mobile_push_tokens(user_id, is_active);

CREATE TABLE IF NOT EXISTS mobile_security_policies (
  id VARCHAR(40) PRIMARY KEY DEFAULT 'default',
  max_devices_per_user INT DEFAULT 5,
  min_android_build INT NOT NULL DEFAULT 1,
  min_ios_build INT NOT NULL DEFAULT 1,
  require_biometric_lock_native BOOLEAN NOT NULL DEFAULT true,
  block_rooted_devices BOOLEAN NOT NULL DEFAULT true,
  allow_ios_pwa BOOLEAN NOT NULL DEFAULT true,
  updated_by VARCHAR(150) NOT NULL DEFAULT 'system',
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO mobile_security_policies (
  id, max_devices_per_user, min_android_build, min_ios_build,
  require_biometric_lock_native, block_rooted_devices, allow_ios_pwa, updated_by
) VALUES (
  'default', 5, 1, 1, true, true, true, 'migration_025'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES (
  '025_unified_mobile_platform',
  'Multi-device native attestation, private App Center releases & download authorizations, push tokens, and mobile security policy'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
