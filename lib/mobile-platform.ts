import fs from "fs";
import path from "path";
import crypto from "crypto";
import { NextRequest } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { query, isProduction } from "./db";
import { encryptSecret, decryptSecret } from "./crypto";
import { getValidatedCloudinaryCredentials } from "./credentials";
import { createSupabaseSignedDownloadUrl } from "./supabase-storage";
import {
  createSecurityAlert,
  hashToken,
  logAudit,
  revokeDeviceSessions,
  type SessionData,
} from "./auth";

export type ClientPlatform = "web" | "android" | "ios" | "ios_pwa" | "tablet";

export interface MobileClientMeta {
  platform: ClientPlatform;
  deviceModel: string;
  deviceManufacturer: string;
  osVersion: string;
  appVersion: string;
  buildNumber: number | null;
  installId: string | null;
  attestationType: string;
  riskFlags: {
    rootDetected?: boolean;
    debugBuild?: boolean;
    emulator?: boolean;
  };
}

export interface MobileSecurityPolicy {
  max_devices_per_user: number | null;
  min_android_build: number;
  min_ios_build: number;
  require_biometric_lock_native: boolean;
  block_rooted_devices: boolean;
  allow_ios_pwa: boolean;
  updated_by?: string;
  updated_at?: string;
}

const DEFAULT_MOBILE_POLICY: MobileSecurityPolicy = {
  max_devices_per_user: 5,
  min_android_build: 1,
  min_ios_build: 1,
  require_biometric_lock_native: true,
  block_rooted_devices: true,
  allow_ios_pwa: true,
};

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureMobilePlatformSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS platform VARCHAR(30) NOT NULL DEFAULT 'web'`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS device_model VARCHAR(140) DEFAULT ''`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS device_manufacturer VARCHAR(120) DEFAULT ''`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS os_version VARCHAR(80) DEFAULT ''`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS app_version VARCHAR(40) DEFAULT ''`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS build_number INT`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS install_id VARCHAR(160)`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS attestation_type VARCHAR(60) DEFAULT 'browser_cookie'`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS suspended_reason TEXT`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMP WITH TIME ZONE`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS deactivated_by VARCHAR(150)`).catch(() => {});
      await query(`ALTER TABLE trusted_devices ADD COLUMN IF NOT EXISTS risk_flags JSONB NOT NULL DEFAULT '{}'::jsonb`).catch(() => {});

      await query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client_platform VARCHAR(30) NOT NULL DEFAULT 'web'`).catch(() => {});
      await query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS app_version VARCHAR(40)`).catch(() => {});
      await query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_token_hash VARCHAR(128)`).catch(() => {});
      await query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_expires_at TIMESTAMP WITH TIME ZONE`).catch(() => {});
      await query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS previous_refresh_hash VARCHAR(128)`).catch(() => {});

      await query(`
        CREATE TABLE IF NOT EXISTS mobile_app_releases (
          id VARCHAR(100) PRIMARY KEY,
          platform VARCHAR(20) NOT NULL,
          version_name VARCHAR(40) NOT NULL,
          build_number INT NOT NULL,
          min_supported_version VARCHAR(40) NOT NULL DEFAULT '1.0.0',
          min_supported_build INT NOT NULL DEFAULT 1,
          status VARCHAR(30) NOT NULL DEFAULT 'active',
          release_notes TEXT NOT NULL DEFAULT '',
          checksum_sha256 VARCHAR(128) NOT NULL DEFAULT '',
          signing_cert_sha256 VARCHAR(128) NOT NULL DEFAULT '',
          signing_subject VARCHAR(240) NOT NULL DEFAULT '',
          storage_provider VARCHAR(40) NOT NULL DEFAULT 'local_private',
          artifact_ref TEXT NOT NULL DEFAULT '',
          file_size_bytes BIGINT NOT NULL DEFAULT 0,
          is_latest BOOLEAN NOT NULL DEFAULT true,
          created_by VARCHAR(150) NOT NULL DEFAULT 'system',
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `).catch(() => {});

      await query(`
        CREATE TABLE IF NOT EXISTS mobile_download_authorizations (
          id VARCHAR(100) PRIMARY KEY,
          user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          platform VARCHAR(20) NOT NULL DEFAULT 'android',
          status VARCHAR(30) NOT NULL DEFAULT 'Pending Request',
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
        )
      `).catch(() => {});

      await query(`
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
        )
      `).catch(() => {});

      await query(`
        CREATE TABLE IF NOT EXISTS mobile_push_tokens (
          id VARCHAR(100) PRIMARY KEY,
          user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          device_id VARCHAR(100) NOT NULL REFERENCES trusted_devices(id) ON DELETE CASCADE,
          platform VARCHAR(30) NOT NULL,
          token_hash VARCHAR(128) NOT NULL,
          token_enc TEXT NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT true,
          last_registered_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          revoked_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (device_id, platform, token_hash)
        )
      `).catch(() => {});

      await query(`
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
        )
      `).catch(() => {});

      await query(
        `INSERT INTO mobile_security_policies (
           id, max_devices_per_user, min_android_build, min_ios_build,
           require_biometric_lock_native, block_rooted_devices, allow_ios_pwa, updated_by
         ) VALUES ('default', 5, 1, 1, true, true, true, 'runtime_ensure')
         ON CONFLICT (id) DO NOTHING`
      ).catch(() => {});
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

export function extractMobileClientMeta(req: NextRequest, bodyMeta?: Record<string, any> | null): MobileClientMeta {
  const ua = req.headers.get("user-agent") || "";
  const rawPlat = String(bodyMeta?.platform || req.headers.get("x-aven-client-platform") || "").trim().toLowerCase();
  let platform: ClientPlatform = "web";
  if (rawPlat === "android" || rawPlat === "ios" || rawPlat === "ios_pwa" || rawPlat === "tablet") {
    platform = rawPlat;
  } else if (ua.includes("AVEN360-Android")) {
    platform = "android";
  } else if (ua.includes("AVEN360-iOS")) {
    platform = "ios";
  }

  let riskFlags: MobileClientMeta["riskFlags"] = {};
  const rawRisk = bodyMeta?.riskFlags || req.headers.get("x-aven-risk-flags");
  if (rawRisk && typeof rawRisk === "object") {
    riskFlags = {
      rootDetected: Boolean(rawRisk.rootDetected),
      debugBuild: Boolean(rawRisk.debugBuild),
      emulator: Boolean(rawRisk.emulator),
    };
  } else if (typeof rawRisk === "string" && rawRisk.trim().startsWith("{")) {
    try {
      const p = JSON.parse(rawRisk);
      riskFlags = {
        rootDetected: Boolean(p.rootDetected),
        debugBuild: Boolean(p.debugBuild),
        emulator: Boolean(p.emulator),
      };
    } catch {}
  }

  const buildRaw = Number(bodyMeta?.buildNumber ?? req.headers.get("x-aven-build-number") ?? "");
  const buildNumber = Number.isFinite(buildRaw) && buildRaw > 0 ? Math.floor(buildRaw) : null;
  const installIdRaw = String(bodyMeta?.installId || req.headers.get("x-aven-install-id") || "").trim();

  return {
    platform,
    deviceModel: String(bodyMeta?.deviceModel || req.headers.get("x-aven-device-model") || "").trim().slice(0, 140),
    deviceManufacturer: String(bodyMeta?.deviceManufacturer || req.headers.get("x-aven-device-manufacturer") || "").trim().slice(0, 120),
    osVersion: String(bodyMeta?.osVersion || req.headers.get("x-aven-os-version") || "").trim().slice(0, 80),
    appVersion: String(bodyMeta?.appVersion || req.headers.get("x-aven-app-version") || "").trim().slice(0, 40),
    buildNumber,
    installId: installIdRaw ? installIdRaw.slice(0, 150) : null,
    attestationType: String(
      bodyMeta?.attestationType ||
        (platform === "android"
          ? "android_keystore_ecdsa"
          : platform === "ios"
          ? "ios_keychain_ecdsa"
          : platform === "ios_pwa"
          ? "pwa_webcrypto"
          : "browser_cookie")
    ).slice(0, 60),
    riskFlags,
  };
}

export async function getMobileSecurityPolicy(): Promise<MobileSecurityPolicy> {
  await ensureMobilePlatformSchema();
  try {
    const res = await query(`SELECT * FROM mobile_security_policies WHERE id = 'default' LIMIT 1`);
    const row = res?.rows?.[0];
    if (row) {
      return {
        max_devices_per_user: row.max_devices_per_user === null ? null : Number(row.max_devices_per_user),
        min_android_build: Math.max(1, Number(row.min_android_build || 1)),
        min_ios_build: Math.max(1, Number(row.min_ios_build || 1)),
        require_biometric_lock_native: Boolean(row.require_biometric_lock_native),
        block_rooted_devices: Boolean(row.block_rooted_devices),
        allow_ios_pwa: row.allow_ios_pwa !== false,
        updated_by: row.updated_by,
        updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
      };
    }
  } catch {}
  return { ...DEFAULT_MOBILE_POLICY };
}

export async function validateClientPolicyBeforeAuth(meta: MobileClientMeta): Promise<{
  allowed: boolean;
  status?: number;
  code?: string;
  error?: string;
  policy: MobileSecurityPolicy;
}> {
  const policy = await getMobileSecurityPolicy();
  if (meta.platform === "android" || meta.platform === "ios") {
    const minBuild = meta.platform === "android" ? policy.min_android_build : policy.min_ios_build;
    if (meta.buildNumber !== null && meta.buildNumber < minBuild) {
      return {
        allowed: false,
        status: 426,
        code: "APP_UPDATE_REQUIRED",
        error: `This ${meta.platform === "android" ? "Android" : "iOS"} build (#${meta.buildNumber}) is below minimum required version (#${minBuild}). Open aSettings -> Mobile Applications on Web to install the latest release.`,
        policy,
      };
    }
    if (policy.block_rooted_devices && meta.riskFlags.rootDetected) {
      return {
        allowed: false,
        status: 403,
        code: "DEVICE_INTEGRITY_RISK",
        error: "Device failed root/jailbreak integrity check and is blocked by company mobile security policy.",
        policy,
      };
    }
  }
  return { allowed: true, policy };
}

export async function issueMobileRefreshToken(params: {
  sessionId: string;
  deviceId?: string | null;
}): Promise<{ refreshToken: string; refreshExpiresAt: string } | null> {
  if (!params.sessionId || !params.deviceId) return null;
  await ensureMobilePlatformSchema();
  const refreshToken = `avrf_${crypto.randomBytes(32).toString("hex")}`;
  const refreshHash = hashToken(refreshToken);
  const refreshExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  await query(
    `UPDATE sessions SET refresh_token_hash = $1, refresh_expires_at = $2 WHERE id = $3`,
    [refreshHash, refreshExpiresAt, params.sessionId]
  );
  return { refreshToken, refreshExpiresAt };
}

export async function rotateMobileRefreshToken(params: {
  rawRefreshToken: string;
  userAgent: string;
  ipApprox: string;
  expectedPlatform?: ClientPlatform;
}): Promise<
  | {
      ok: true;
      sessionToken: string;
      refreshToken: string;
      sessionExpiresAt: string;
      refreshExpiresAt: string;
      userId: string;
      deviceId: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  await ensureMobilePlatformSchema();
  const tokenHash = hashToken(params.rawRefreshToken);

  // Replay detection: check if a previously rotated refresh token is being replayed!
  const replayRes = await query(
    `SELECT id, user_id, device_id FROM sessions WHERE previous_refresh_hash = $1 LIMIT 1`,
    [tokenHash]
  ).catch(() => null);
  if (replayRes && replayRes.rows.length > 0) {
    const victim = replayRes.rows[0];
    if (victim.device_id) {
      await revokeDeviceSessions(victim.device_id);
      await revokeDevicePushTokens(victim.device_id);
    }
    await createSecurityAlert({
      severity: "critical",
      category: "refresh_replay",
      title: "Mobile Refresh Token Replay Blocked",
      message: `Stale mobile refresh token replay detected for device ${victim.device_id || "unknown"}; all device sessions were revoked.`,
      targetRef: victim.user_id,
    });
    return {
      ok: false,
      status: 401,
      code: "REFRESH_REPLAY_DETECTED",
      error: "Security anomaly detected (refresh token replay). Device sessions have been revoked.",
    };
  }

  const res = await query(
    `SELECT s.id, s.user_id, s.role, s.device_id, s.refresh_expires_at,
            u.status, u.approval_status, u.offboarded_at, u.email,
            td.approval_status AS device_approval_status, td.expires_at AS device_expires_at,
            td.platform AS device_platform
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN trusted_devices td ON td.id = s.device_id
     WHERE s.refresh_token_hash = $1
     LIMIT 1`,
    [tokenHash]
  ).catch(() => null);

  const row = res?.rows?.[0];
  if (!row) {
    return { ok: false, status: 401, code: "INVALID_REFRESH_TOKEN", error: "Invalid refresh token." };
  }
  if (
    (row.device_platform !== "android" && row.device_platform !== "ios") ||
    (params.expectedPlatform && row.device_platform !== params.expectedPlatform)
  ) {
    return {
      ok: false,
      status: 403,
      code: "BROWSER_SESSION_NOT_ELIGIBLE",
      error: "Refresh token rotation is restricted to the enrolled native Android/iOS device.",
    };
  }
  if (!row.refresh_expires_at || new Date(row.refresh_expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 401, code: "REFRESH_EXPIRED", error: "Mobile refresh token expired. Please sign in again." };
  }
  if (row.status !== "active" || row.offboarded_at || (row.approval_status && row.approval_status !== "Approved")) {
    await revokeDeviceSessions(row.device_id);
    return { ok: false, status: 403, code: "ACCOUNT_INACTIVE", error: "Account is inactive or suspended." };
  }
  if (
    row.device_approval_status !== "Approved" ||
    (row.device_expires_at && new Date(row.device_expires_at).getTime() <= Date.now())
  ) {
    await revokeDeviceSessions(row.device_id);
    await revokeDevicePushTokens(row.device_id);
    return {
      ok: false,
      status: 403,
      code: "DEVICE_NOT_APPROVED",
      error: `Device status (${row.device_approval_status}) is no longer authorized.`,
    };
  }

  const durationMins = String(row.role || "").toLowerCase() === "admin" ? 20 : 15;
  const nextSessionToken = crypto.randomBytes(32).toString("hex");
  const nextSessionHash = hashToken(nextSessionToken);
  const nextSessionExpiresAt = new Date(Date.now() + durationMins * 60 * 1000).toISOString();
  const nextRefreshToken = `avrf_${crypto.randomBytes(32).toString("hex")}`;
  const nextRefreshHash = hashToken(nextRefreshToken);
  const nextRefreshExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  await query(
    `UPDATE sessions
     SET token = $1,
         token_hash = $2,
         expires_at = $3,
         refresh_token_hash = $4,
         previous_refresh_hash = $5,
         refresh_expires_at = $6,
         ip_approx = $7,
         user_agent = $8,
         last_activity_at = CURRENT_TIMESTAMP
     WHERE id = $9`,
    [
      nextSessionToken,
      nextSessionHash,
      nextSessionExpiresAt,
      nextRefreshHash,
      tokenHash,
      nextRefreshExpiresAt,
      params.ipApprox,
      params.userAgent.slice(0, 240),
      row.id,
    ]
  );

  await query(
    `UPDATE trusted_devices SET last_activity_at = CURRENT_TIMESTAMP, ip_approx = $1 WHERE id = $2`,
    [params.ipApprox, row.device_id]
  ).catch(() => {});

  return {
    ok: true,
    sessionToken: nextSessionToken,
    refreshToken: nextRefreshToken,
    sessionExpiresAt: nextSessionExpiresAt,
    refreshExpiresAt: nextRefreshExpiresAt,
    userId: row.user_id,
    deviceId: row.device_id,
  };
}

export async function revokeDevicePushTokens(deviceId: string): Promise<void> {
  if (!deviceId) return;
  try {
    await query(
      `UPDATE mobile_push_tokens
       SET is_active = false, revoked_at = CURRENT_TIMESTAMP
       WHERE device_id = $1 AND is_active = true`,
      [deviceId]
    );
  } catch {}
}

export async function revokeUserPushTokens(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await query(
      `UPDATE mobile_push_tokens
       SET is_active = false, revoked_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND is_active = true`,
      [userId]
    );
  } catch {}
}

export function getPrivateReleaseStorageDir(): string {
  return path.resolve(process.cwd(), "storage", "mobile-releases");
}

function validateReleaseBinaryAndHash(platform: "android" | "ios", b: Buffer): string {
  if (!b || b.length === 0) {
    throw new Error("Empty artifact buffer.");
  }
  if (platform === "android") {
    // APK files are ZIP archives starting with PK\x03\x04
    if (!(b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)) {
      throw new Error("Invalid APK binary signature (expected ZIP/APK header).");
    }
  }
  return crypto.createHash("sha256").update(b).digest("hex");
}

export async function storeLocalPrivateReleaseArtifact(params: {
  releaseId: string;
  platform: "android" | "ios";
  versionName: string;
  buffer: Buffer;
}): Promise<{ artifactRef: string; checksumSha256: string; fileSizeBytes: number }> {
  const b = params.buffer;
  const checksumSha256 = validateReleaseBinaryAndHash(params.platform, b);
  const safeVer = params.versionName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const ext = params.platform === "android" ? "apk" : "ipa";
  const fileName = `aven360_${safeVer}_${params.releaseId.replace(/[^a-zA-Z0-9_-]/g, "")}.${ext}`;
  const dir = getPrivateReleaseStorageDir();
  fs.mkdirSync(dir, { recursive: true });
  const target = path.resolve(dir, fileName);
  if (!target.startsWith(dir)) {
    throw new Error("Invalid private artifact path.");
  }
  fs.writeFileSync(target, b);
  return {
    artifactRef: fileName,
    checksumSha256,
    fileSizeBytes: b.length,
  };
}

export function signCloudinaryAuthenticatedReleaseUpload(params: {
  releaseId: string;
  platform: "android" | "ios";
}):
  | {
      ok: true;
      cloudName: string;
      apiKey: string;
      timestamp: number;
      signature: string;
      publicId: string;
      type: "authenticated";
      resourceType: "raw";
      uploadUrl: string;
    }
  | { ok: false; error: string } {
  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) {
    return { ok: false, error: "Cloudinary credentials are not configured on this server." };
  }
  const safeId = params.releaseId.replace(/[^a-zA-Z0-9_-]/g, "");
  const ext = params.platform === "android" ? "apk" : "ipa";
  const publicId = `aven360_private_releases/${safeId}.${ext}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = cloudinary.utils.api_sign_request(
    {
      overwrite: "true",
      public_id: publicId,
      timestamp,
      type: "authenticated",
    },
    cfg.apiSecret
  );
  return {
    ok: true,
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    signature,
    publicId,
    type: "authenticated",
    resourceType: "raw",
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/raw/upload`,
  };
}

export async function storeCloudinaryAuthenticatedReleaseArtifact(params: {
  releaseId: string;
  platform: "android" | "ios";
  buffer: Buffer;
}): Promise<{ artifactRef: string; checksumSha256: string; fileSizeBytes: number }> {
  const b = params.buffer;
  const checksumSha256 = validateReleaseBinaryAndHash(params.platform, b);
  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) {
    throw new Error("Cloudinary credentials are not configured on this server.");
  }
  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
    secure: true,
  });

  const safeId = params.releaseId.replace(/[^a-zA-Z0-9_-]/g, "");
  const ext = params.platform === "android" ? "apk" : "ipa";
  const publicId = `aven360_private_releases/${safeId}.${ext}`;

  await new Promise<void>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: "raw",
        type: "authenticated",
        public_id: publicId,
        overwrite: true,
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
    stream.end(b);
  });

  return {
    artifactRef: publicId,
    checksumSha256,
    fileSizeBytes: b.length,
  };
}

export async function resolvePrivateReleaseDelivery(params: {
  user: SessionData;
  releaseId: string;
  ipApprox: string;
  userAgent: string;
}): Promise<
  | {
      ok: true;
      mode: "stream" | "redirect";
      buffer?: Buffer;
      redirectUrl?: string;
      fileName: string;
      contentType: string;
      checksumSha256: string;
      releaseId: string;
      versionName: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  await ensureMobilePlatformSchema();
  const relRes = await query(
    `SELECT * FROM mobile_app_releases WHERE id = $1 LIMIT 1`,
    [params.releaseId]
  ).catch(() => null);
  const rel = relRes?.rows?.[0];
  if (!rel) {
    return { ok: false, status: 404, code: "RELEASE_NOT_FOUND", error: "Application release not found." };
  }
  if (rel.status !== "active") {
    return {
      ok: false,
      status: 403,
      code: "RELEASE_WITHDRAWN",
      error: "This application release has been withdrawn or deprecated by Administrator.",
    };
  }
  if (rel.platform === "ios_pwa") {
    return {
      ok: false,
      status: 400,
      code: "PWA_USE_INSTALL_GUIDE",
      error: "iOS PWA is installed directly via Safari Add to Home Screen, not downloaded as a binary.",
    };
  }

  // Layer A Check: Must have explicit Approved non-expired authorization matching platform or 'all'
  const authRes = await query(
    `SELECT * FROM mobile_download_authorizations
     WHERE user_id = $1
       AND platform IN ($2, 'all')
     ORDER BY CASE WHEN platform = $2 THEN 0 ELSE 1 END, updated_at DESC
     LIMIT 1`,
    [params.user.userId, rel.platform]
  ).catch(() => null);

  const dlAuth = authRes?.rows?.[0];
  if (!dlAuth || dlAuth.status !== "Approved") {
    await logAudit(
      params.user.userId,
      "MOBILE_DOWNLOAD_DENIED",
      { releaseId: rel.id, platform: rel.platform, reason: dlAuth?.status || "no_authorization" },
      { actorName: params.user.name, module: "security", outcome: "BLOCKED" }
    );
    return {
      ok: false,
      status: 403,
      code: dlAuth?.status === "Revoked" ? "DOWNLOAD_REVOKED" : "DOWNLOAD_NOT_AUTHORIZED",
      error:
        dlAuth?.status === "Revoked"
          ? "Your mobile application download authorization has been revoked by Administrator."
          : "Administrator download authorization is required before downloading the AVEN360 mobile installer.",
    };
  }
  if (dlAuth.expires_at && new Date(dlAuth.expires_at).getTime() <= Date.now()) {
    await query(
      `UPDATE mobile_download_authorizations SET status = 'Expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [dlAuth.id]
    ).catch(() => {});
    return {
      ok: false,
      status: 403,
      code: "DOWNLOAD_AUTH_EXPIRED",
      error: "Your download authorization expired. Request fresh approval in aSettings -> Mobile Applications.",
    };
  }

  const fileName = `aven360-${rel.platform}-${String(rel.version_name).replace(/[^a-zA-Z0-9._-]/g, "_")}.${
    rel.platform === "android" ? "apk" : "ipa"
  }`;
  const contentType =
    rel.platform === "android" ? "application/vnd.android.package-archive" : "application/octet-stream";

  const provider = String(rel.storage_provider || "local_private");
  if (provider === "github_private") {
    const ghToken = (process.env.GITHUB_RELEASE_TOKEN || "").trim();
    if (!ghToken || !rel.artifact_ref) {
      return {
        ok: false,
        status: 503,
        code: "PRIVATE_ARTIFACT_STORAGE_UNCONFIGURED",
        error: "Private GitHub Release token or asset reference is not configured on this server.",
      };
    }
    const resp = await fetch(String(rel.artifact_ref), {
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/octet-stream",
        "User-Agent": "AVEN360-Private-Release-Proxy",
      },
      redirect: "manual",
    });
    const signedLoc = resp.headers.get("location");
    if (!signedLoc || (resp.status !== 302 && resp.status !== 301)) {
      return {
        ok: false,
        status: 502,
        code: "PRIVATE_ARTIFACT_UNAVAILABLE",
        error: `Private release storage failed to issue signed URL (HTTP ${resp.status}).`,
      };
    }
    await recordAuthorizedDownloadEvent({ dlAuthId: dlAuth.id, rel, user: params.user, ipApprox: params.ipApprox, userAgent: params.userAgent });
    return {
      ok: true,
      mode: "redirect",
      redirectUrl: signedLoc,
      fileName,
      contentType,
      checksumSha256: String(rel.checksum_sha256 || ""),
      releaseId: rel.id,
      versionName: rel.version_name,
    };
  }

  if (provider === "supabase_private") {
    if (!rel.artifact_ref) {
      return {
        ok: false,
        status: 404,
        code: "SUPABASE_OBJECT_MISSING",
        error: "Release object reference is missing.",
      };
    }
    const signed = await createSupabaseSignedDownloadUrl({
      objectPath: String(rel.artifact_ref),
      downloadFileName: fileName,
      expiresInSeconds: 60,
    });
    if (!signed.ok) {
      const fail = signed as { status?: number; error?: string };
      return {
        ok: false,
        status: fail.status || 503,
        code: "SUPABASE_PRIVATE_UNAVAILABLE",
        error: fail.error || "Private Supabase release storage unavailable.",
      };
    }
    await recordAuthorizedDownloadEvent({ dlAuthId: dlAuth.id, rel, user: params.user, ipApprox: params.ipApprox, userAgent: params.userAgent });
    return {
      ok: true,
      mode: "redirect",
      redirectUrl: signed.signedUrl,
      fileName,
      contentType,
      checksumSha256: String(rel.checksum_sha256 || ""),
      releaseId: rel.id,
      versionName: rel.version_name,
    };
  }

  if (provider === "cloudinary_authenticated") {
    const cfg = getValidatedCloudinaryCredentials();
    if (!cfg.configured || !rel.artifact_ref) {
      return {
        ok: false,
        status: 503,
        code: "CLOUDINARY_PRIVATE_UNCONFIGURED",
        error: "Private Cloudinary release configuration unavailable.",
      };
    }
    cloudinary.config({
      cloud_name: cfg.cloudName,
      api_key: cfg.apiKey,
      api_secret: cfg.apiSecret,
      secure: true,
    });
    const ext = rel.platform === "android" ? "apk" : "ipa";
    const refStr = String(rel.artifact_ref);
    const dlFormat = refStr.toLowerCase().endsWith(`.${ext}`) ? "" : ext;
    const signedUrl = cloudinary.utils.private_download_url(refStr, dlFormat, {
      resource_type: "raw",
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 60,
      attachment: true,
    });
    await recordAuthorizedDownloadEvent({ dlAuthId: dlAuth.id, rel, user: params.user, ipApprox: params.ipApprox, userAgent: params.userAgent });
    return {
      ok: true,
      mode: "redirect",
      redirectUrl: signedUrl,
      fileName,
      contentType,
      checksumSha256: String(rel.checksum_sha256 || ""),
      releaseId: rel.id,
      versionName: rel.version_name,
    };
  }

  // Default: local_private stored securely outside public/
  const dir = getPrivateReleaseStorageDir();
  const fullPath = path.resolve(dir, path.basename(String(rel.artifact_ref || "")));
  if (!rel.artifact_ref || !fullPath.startsWith(dir) || !fs.existsSync(fullPath)) {
    return {
      ok: false,
      status: 404,
      code: isProduction ? "VERCEL_LOCAL_ARTIFACT_MISSING" : "ARTIFACT_FILE_MISSING",
      error: isProduction
        ? "Binary artifact is not stored on Vercel ephemeral filesystem. Attach a private GitHub Release asset or Cloudinary authenticated raw asset."
        : "Private installer file not found on disk. Build Android release APK first.",
    };
  }

  const buffer = fs.readFileSync(fullPath);
  const actualSha = crypto.createHash("sha256").update(buffer).digest("hex");
  if (rel.checksum_sha256 && actualSha.toLowerCase() !== String(rel.checksum_sha256).toLowerCase()) {
    return {
      ok: false,
      status: 500,
      code: "CHECKSUM_MISMATCH",
      error: "Installer checksum verification failed; download aborted for integrity safety.",
    };
  }

  await recordAuthorizedDownloadEvent({ dlAuthId: dlAuth.id, rel, user: params.user, ipApprox: params.ipApprox, userAgent: params.userAgent });
  return {
    ok: true,
    mode: "stream",
    buffer,
    fileName,
    contentType,
    checksumSha256: actualSha,
    releaseId: rel.id,
    versionName: rel.version_name,
  };
}

async function recordAuthorizedDownloadEvent(params: {
  dlAuthId: string;
  rel: any;
  user: SessionData;
  ipApprox: string;
  userAgent: string;
}) {
  const evtId = `mdle_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  await Promise.all([
    query(
      `UPDATE mobile_download_authorizations
       SET download_count = download_count + 1,
           last_downloaded_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [params.dlAuthId]
    ).catch(() => {}),
    query(
      `INSERT INTO mobile_download_events
       (id, authorization_id, release_id, user_id, platform, version_name, ip_approx, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        evtId,
        params.dlAuthId,
        params.rel.id,
        params.user.userId,
        params.rel.platform,
        params.rel.version_name,
        params.ipApprox,
        params.userAgent.slice(0, 240),
      ]
    ).catch(() => {}),
    logAudit(
      params.user.userId,
      "MOBILE_APP_DOWNLOADED",
      { releaseId: params.rel.id, platform: params.rel.platform, version: params.rel.version_name },
      { actorName: params.user.name, module: "security", recordRef: params.rel.id, outcome: "SUCCESS" }
    ),
  ]);
}
