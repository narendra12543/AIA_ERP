import crypto from "crypto";
import { NextRequest } from "next/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { query } from "./db";
import { createSecurityAlert, hashToken, logAudit } from "./auth";
import { normalizeRole, resolveEffectivePermissions, type PermissionKey } from "./permissions";

export const ENABLE_PASSKEY_AUTH =
  (process.env.ENABLE_PASSKEY_AUTH || "true").toLowerCase() !== "false";

export const WEBAUTHN_CHALLENGE_TTL_MS = 120 * 1000; // 120 seconds strict max TTL
export const WEBAUTHN_MAX_PENDING_CHALLENGES = 5;
export const WEBAUTHN_FAILURE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const WEBAUTHN_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cooldown on 5 failures
export const WEBAUTHN_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
export const WEBAUTHN_DAILY_THRESHOLD = 10; // 10 failures in 24h -> stronger throttle & security event
export const WEBAUTHN_DAILY_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes stronger cooldown
export const WEBAUTHN_MAX_FAILURES_PER_15M = 5;
export const WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M = 30;
export const WEBAUTHN_STEPUP_MAX_AGE_SECONDS = 300; // 5 minutes

const PRIVILEGED_PERMISSION_KEYS: PermissionKey[] = [
  "users.manage",
  "security.manage",
  "permissions.manage",
  "banking.manage",
  "company.manage",
  "database.import",
  "mail.manage_accounts",
];

export function isPrivilegedAccount(params: {
  role?: string | null;
  roleSlug?: string | null;
  permissions?: unknown;
  rolePermissions?: unknown;
}): boolean {
  const canonical = normalizeRole(params.role);
  if (canonical === "Admin") return true;
  const effective = resolveEffectivePermissions({
    role: canonical,
    roleSlug: params.roleSlug || undefined,
    permissions: Array.isArray(params.permissions) ? params.permissions : undefined,
    rolePermissions: Array.isArray(params.rolePermissions) ? params.rolePermissions : undefined,
  });
  return PRIVILEGED_PERMISSION_KEYS.some((p) => effective.has(p));
}

export function getWebAuthnConfig(req?: NextRequest): {
  rpID: string;
  rpName: string;
  expectedOrigin: string;
  isLocalDev: boolean;
} {
  const hostHeader = (req?.headers.get("host") || "").trim().toLowerCase();
  const hostNoPort = hostHeader.split(":")[0];
  const isVercelProd =
    process.env.VERCEL_ENV === "production" || process.env.VERCEL === "1";
  const isLocalHost =
    !isVercelProd && (hostNoPort === "localhost" || hostNoPort === "127.0.0.1");

  const rpName = (process.env.WEBAUTHN_RP_NAME || "AVEN360 Secure Access").trim();

  if (isLocalHost) {
    const proto = req?.headers.get("x-forwarded-proto") || "http";
    const rpID = (process.env.WEBAUTHN_RP_ID || hostNoPort || "localhost").trim();
    const expectedOrigin = (
      process.env.WEBAUTHN_EXPECTED_ORIGIN || `${proto}://${hostHeader}`
    )
      .trim()
      .replace(/\/$/, "");
    return { rpID, rpName, expectedOrigin, isLocalDev: true };
  }

  const rpID = (process.env.WEBAUTHN_RP_ID || "aven360.avenautomation.in").trim();
  const expectedOrigin = (
    process.env.WEBAUTHN_EXPECTED_ORIGIN || "https://aven360.avenautomation.in"
  )
    .trim()
    .replace(/\/$/, "");

  if (!rpID || !expectedOrigin.startsWith("https://")) {
    throw new Error(
      "WEBAUTHN_CONFIG_INVALID: Production WebAuthn requires HTTPS expectedOrigin and valid RP ID."
    );
  }

  return { rpID, rpName, expectedOrigin, isLocalDev: false };
}

export function computeWebAuthnContextHash(params: {
  bindingToken: string;
  rpID: string;
  expectedOrigin: string;
  userAgent?: string | null;
}): string {
  const ua = String(params.userAgent || "").slice(0, 160);
  return hashToken(
    `wa_ctx_v1|${params.bindingToken}|${params.rpID}|${params.expectedOrigin}|${ua}`
  );
}

export function generate256BitChallenge(): { raw: Uint8Array<ArrayBuffer>; b64url: string } {
  const raw = new Uint8Array(new ArrayBuffer(32));
  crypto.getRandomValues(raw);
  return {
    raw,
    b64url: Buffer.from(raw).toString("base64url"),
  };
}

export async function checkWebAuthnRateLimitsBatch(
  checks: Array<{ key: string; maxAttempts: number; windowMs?: number }>
): Promise<{ allowed: boolean; blockedKey?: string; waitSeconds?: number }> {
  const keys = Array.from(new Set(checks.map((c) => c.key).filter(Boolean)));
  if (keys.length === 0) return { allowed: true };
  const now = Date.now();
  try {
    const res = await query(
      `SELECT key, attempts, locked_until, window_started_at, failures_24h, day_started_at
       FROM login_attempts
       WHERE key = ANY($1::text[])`,
      [keys]
    );
    if (!res || res.rows.length === 0) return { allowed: true };
    const byKey = new Map<string, any>(res.rows.map((r: any) => [String(r.key), r]));
    let maxWait = 0;
    let blockedKey: string | undefined;
    for (const c of checks) {
      const row = byKey.get(c.key);
      if (!row) continue;
      const lockedUntil = Number(row.locked_until || 0);
      if (lockedUntil > now) {
        const wait = Math.ceil((lockedUntil - now) / 1000);
        if (wait > maxWait) {
          maxWait = wait;
          blockedKey = c.key;
        }
      }
    }
    if (maxWait > 0) {
      return { allowed: false, blockedKey, waitSeconds: maxWait };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}

export async function checkWebAuthnRateLimit(params: {
  key: string;
  maxAttempts: number;
  windowMs?: number;
}): Promise<{ allowed: boolean; waitSeconds?: number; failures24h?: number }> {
  const now = Date.now();
  const windowMs = params.windowMs ?? WEBAUTHN_FAILURE_WINDOW_MS;
  try {
    const res = await query(
      `SELECT attempts, locked_until, window_started_at, failures_24h, day_started_at
       FROM login_attempts
       WHERE key = $1`,
      [params.key]
    );
    if (!res || res.rows.length === 0) return { allowed: true, failures24h: 0 };
    const row = res.rows[0];
    const lockedUntil = Number(row.locked_until || 0);
    if (lockedUntil > now) {
      return {
        allowed: false,
        waitSeconds: Math.ceil((lockedUntil - now) / 1000),
        failures24h: Number(row.failures_24h || 0),
      };
    }
    const winStart = Number(row.window_started_at || 0);
    const dayStart = Number(row.day_started_at || 0);
    const activeAttempts = winStart > 0 && now - winStart <= windowMs ? Number(row.attempts || 0) : 0;
    const active24h = dayStart > 0 && now - dayStart <= WEBAUTHN_DAILY_WINDOW_MS ? Number(row.failures_24h || 0) : 0;
    if (activeAttempts >= params.maxAttempts) {
      // Window elapsed cleanly without active lock
      return { allowed: true, failures24h: active24h };
    }
    return { allowed: true, failures24h: active24h };
  } catch {
    return { allowed: true, failures24h: 0 };
  }
}

export async function recordWebAuthnVerifiedFailure(params: {
  key: string;
  maxAttempts: number;
  actorEmail?: string | null;
  ip?: string | null;
  isIpBucket?: boolean;
}): Promise<{ lockedSeconds?: number; dailyTriggered?: boolean }> {
  const now = Date.now();
  const winCutoff = now - WEBAUTHN_FAILURE_WINDOW_MS;
  const dayCutoff = now - WEBAUTHN_DAILY_WINDOW_MS;
  try {
    const res = await query(
      `INSERT INTO login_attempts (key, attempts, locked_until, window_started_at, failures_24h, day_started_at, updated_at)
       VALUES ($1, 1, 0, $2, 1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET
         attempts = CASE
           WHEN COALESCE(login_attempts.window_started_at, 0) < $3 THEN 1
           ELSE login_attempts.attempts + 1
         END,
         window_started_at = CASE
           WHEN COALESCE(login_attempts.window_started_at, 0) < $3 THEN $2
           ELSE login_attempts.window_started_at
         END,
         failures_24h = CASE
           WHEN COALESCE(login_attempts.day_started_at, 0) < $4 THEN 1
           ELSE COALESCE(login_attempts.failures_24h, 0) + 1
         END,
         day_started_at = CASE
           WHEN COALESCE(login_attempts.day_started_at, 0) < $4 THEN $2
           ELSE login_attempts.day_started_at
         END,
         locked_until = CASE
           WHEN (CASE WHEN COALESCE(login_attempts.day_started_at, 0) < $4 THEN 1 ELSE COALESCE(login_attempts.failures_24h, 0) + 1 END) >= $6
             THEN GREATEST(login_attempts.locked_until, $2 + $7)
           WHEN (CASE WHEN COALESCE(login_attempts.window_started_at, 0) < $3 THEN 1 ELSE login_attempts.attempts + 1 END) >= $5
             THEN GREATEST(login_attempts.locked_until, $2 + $8)
           ELSE login_attempts.locked_until
         END,
         updated_at = NOW()
       RETURNING attempts, failures_24h, locked_until`,
      [
        params.key,
        now,
        winCutoff,
        dayCutoff,
        params.maxAttempts,
        params.isIpBucket ? params.maxAttempts * 2 : WEBAUTHN_DAILY_THRESHOLD,
        WEBAUTHN_DAILY_COOLDOWN_MS,
        WEBAUTHN_COOLDOWN_MS,
      ]
    );

    const row = res?.rows[0];
    const failures24h = Number(row?.failures_24h || 0);
    const lockedUntil = Number(row?.locked_until || 0);
    const dailyTriggered = !params.isIpBucket && failures24h >= WEBAUTHN_DAILY_THRESHOLD;

    if (dailyTriggered) {
      void createSecurityAlert({
        severity: "critical",
        category: "webauthn_throttled",
        title: "Repeated Passkey Verification Failures (24h Escalation)",
        message: `${failures24h} verified Passkey failures in 24h for ${params.actorEmail || params.key} (IP ${params.ip || "unknown"}). Stronger cooldown applied.`,
        actorEmail: params.actorEmail || null,
        targetRef: params.key,
      });
      await logAudit(
        null,
        "WEBAUTHN_DAILY_THROTTLE_TRIGGERED",
        { key: params.key, failures24h, ip: params.ip || "unknown" },
        { module: "security", outcome: "BLOCKED" }
      );
    }

    return {
      lockedSeconds: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : undefined,
      dailyTriggered,
    };
  } catch {
    return {};
  }
}

export async function resetWebAuthnShortWindow(key: string): Promise<void> {
  try {
    await query(
      `UPDATE login_attempts
       SET attempts = 0, locked_until = 0, window_started_at = 0, updated_at = NOW()
       WHERE key = $1`,
      [key]
    );
  } catch {}
}

export async function issueWebAuthnChallenge(params: {
  userId: string | null;
  purpose: "webauthn_auth" | "webauthn_reg_primary" | "webauthn_reg_backup" | "webauthn_stepup";
  challengeB64url: string;
  rpID: string;
  expectedOrigin: string;
  contextHash: string;
  ip: string;
  metadata?: Record<string, unknown>;
}): Promise<{ id: string; challengeToken: string } | { rateLimited: true; error: string }> {
  const id = "wchal_" + crypto.randomBytes(12).toString("hex");
  const challengeToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString();
  const scopeFilter = params.userId ? "user_id = $12" : "ip_approx = $12";

  const cteRes = await query(
    `WITH pruned AS (
       DELETE FROM auth_challenges
       WHERE purpose LIKE 'webauthn%' AND expires_at < NOW() - INTERVAL '5 minutes'
     ),
     cnt AS (
       SELECT COUNT(*)::int AS pending_cnt
       FROM auth_challenges
       WHERE purpose LIKE 'webauthn%' AND consumed = false AND expires_at > NOW() AND ${scopeFilter}
     ),
     ins AS (
       INSERT INTO auth_challenges (id, user_id, purpose, challenge_token_hash, challenge_b64url, rp_id, expected_origin, context_hash, ip_approx, metadata, expires_at)
       SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::jsonb, $11::timestamptz
       FROM cnt
       WHERE cnt.pending_cnt < $13::int
       RETURNING id
     )
     SELECT (SELECT pending_cnt FROM cnt) AS pending_cnt, (SELECT id FROM ins) AS inserted_id`,
    [
      id,
      params.userId,
      params.purpose,
      hashToken(challengeToken),
      params.challengeB64url,
      params.rpID,
      params.expectedOrigin,
      params.contextHash,
      params.ip,
      JSON.stringify(params.metadata || {}),
      expiresAt,
      params.userId || params.ip,
      WEBAUTHN_MAX_PENDING_CHALLENGES,
    ]
  );

  const insertedId = cteRes?.rows[0]?.inserted_id;
  if (!insertedId) {
    return {
      rateLimited: true,
      error: "Too many active security prompts. Please wait a moment and try again.",
    };
  }

  return { id, challengeToken };
}

export async function consumeWebAuthnChallengeAtomically(params: {
  challengeToken: string;
  purpose: "webauthn_auth" | "webauthn_reg_primary" | "webauthn_reg_backup" | "webauthn_stepup";
  contextHash: string;
  expectedUserId?: string;
}): Promise<{
  ok: true;
  challenge: {
    id: string;
    user_id: string | null;
    challenge_b64url: string;
    rp_id: string;
    expected_origin: string;
    metadata: Record<string, any>;
  };
} | { ok: false; reason: string; replay?: boolean }> {
  const tokenHash = hashToken(String(params.challengeToken || ""));
  if (!params.challengeToken) return { ok: false, reason: "Missing security challenge." };

  const res = await query(
    `UPDATE auth_challenges
     SET consumed = true
     WHERE challenge_token_hash = $1
       AND purpose = $2
       AND consumed = false
       AND expires_at > NOW()
       AND context_hash = $3
       ${params.expectedUserId ? "AND user_id = $4" : ""}
     RETURNING id, user_id, challenge_b64url, rp_id, expected_origin, metadata`,
    params.expectedUserId
      ? [tokenHash, params.purpose, params.contextHash, params.expectedUserId]
      : [tokenHash, params.purpose, params.contextHash]
  );

  if (res && res.rows.length > 0) {
    return { ok: true, challenge: res.rows[0] };
  }

  // Distinguish replay vs expiry/context mismatch for security audit visibility
  const inspect = await query(
    `SELECT id, user_id, consumed, expires_at FROM auth_challenges WHERE challenge_token_hash = $1 LIMIT 1`,
    [tokenHash]
  ).catch(() => null);
  const existing = inspect?.rows[0];
  if (existing?.consumed) {
    await logAudit(
      existing.user_id || null,
      "WEBAUTHN_CHALLENGE_REPLAY_BLOCKED",
      { purpose: params.purpose, challengeId: existing.id },
      { module: "security", outcome: "BLOCKED" }
    );
    return { ok: false, reason: "Security challenge has already been used. Please try again.", replay: true };
  }
  return { ok: false, reason: "Security challenge expired or invalid. Please try again." };
}

export interface StoredPasskeyRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: AuthenticatorTransport[];
  device_type: string;
  backed_up: boolean;
  aaguid: string | null;
  label: string;
  is_primary: boolean;
  is_backup: boolean;
  device_bound: boolean;
  verified_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export async function getActivePasskeysForUser(userId: string): Promise<StoredPasskeyRow[]> {
  const res = await query(
    `SELECT id, user_id, credential_id, public_key, counter, transports, device_type, backed_up,
            aaguid, label, is_primary, is_backup, device_bound, verified_at, last_used_at, revoked_at, created_at
     FROM user_passkeys
     WHERE user_id = $1 AND revoked_at IS NULL
     ORDER BY is_primary DESC, created_at ASC`,
    [userId]
  ).catch(() => null);
  return (res?.rows || []).map((r: any) => ({
    ...r,
    counter: Number(r.counter || 0),
    transports: Array.isArray(r.transports) ? r.transports : [],
  }));
}

export async function revokeAllUserPasskeys(
  userId: string,
  revokedBy: string,
  reason: string
): Promise<void> {
  await query(
    `UPDATE user_passkeys
     SET revoked_at = NOW(), revoked_by = $1, revoke_reason = $2
     WHERE user_id = $3 AND revoked_at IS NULL`,
    [revokedBy, reason, userId]
  ).catch(() => {});
  await query(
    `UPDATE users SET passkey_first_enabled = false WHERE id = $1`,
    [userId]
  ).catch(() => {});
}

export {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
};
