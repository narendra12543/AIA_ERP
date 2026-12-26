import crypto from "crypto";
import { NextRequest } from "next/server";
import { query, initDb, isProduction, isDbConfigured, getDbPool } from "./db";
import { User } from "./types";
import { isTrustedAppOrigin } from "./app-origin";
import {
  AdaptiveSessionSnapshot,
  ensureAdaptiveSessionInitialized,
  evaluateAdaptiveWindowForSession,
} from "./adaptive-session";
import {
  CanonicalRole,
  ConfidentialFieldPolicy,
  PermissionKey,
  RecordScopeMap,
  hasPermission,
  isCanonicalAdminSubject,
  normalizeRole,
  resolveEffectivePermissions,
} from "./permissions";
import { getActiveDelegationContextForUser } from "./delegation";

export const DEFAULT_PASSWORD_EXPIRY_DAYS = Math.max(
  1,
  Number(process.env.PASSWORD_EXPIRY_DAYS || 15) || 15
);
export const ENABLE_PASSWORD_EXPIRY = process.env.ENABLE_PASSWORD_EXPIRY !== "false";
export const ENABLE_RBAC_ENFORCEMENT = process.env.ENABLE_RBAC_ENFORCEMENT !== "false";
export const ENABLE_MANDATORY_MFA =
  (process.env.ENABLE_MANDATORY_MFA || "false").toLowerCase() === "true";
export const ENABLE_DEVICE_APPROVAL =
  (process.env.ENABLE_DEVICE_APPROVAL || "true").toLowerCase() !== "false";
export const PASSWORD_HISTORY_LIMIT = 5;

export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function extractTrustedIp(req: NextRequest): string {
  return (
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

const CAPACITOR_ORIGIN_ALLOWLIST = new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

function resolveTrustedRequestHost(req: NextRequest): string {
  const directHost = (req.headers.get("host") || "").split(",")[0].trim();
  const isTrustedProxy = Boolean(req.headers.get("x-vercel-id")) || process.env.TRUST_PROXY_HEADERS === "true";
  const forwardedHost = (req.headers.get("x-forwarded-host") || "").split(",")[0].trim();
  if (isTrustedProxy && forwardedHost) {
    const fwdScheme = process.env.VERCEL ? "https" : req.nextUrl.protocol.replace(":", "") || "https";
    if (
      forwardedHost.toLowerCase() === directHost.toLowerCase() ||
      isTrustedAppOrigin(`${fwdScheme}://${forwardedHost}`)
    ) {
      return forwardedHost;
    }
  }
  return directHost;
}

function extractRequestDeviceCredentials(req: NextRequest, userId?: string): string[] {
  const creds: string[] = [];
  const hdrTok = (req.headers.get("x-aven-device-token") || "").trim();
  if (hdrTok) creds.push(hdrTok);
  if (userId) {
    const scHash = crypto.createHash("sha256").update(String(userId)).digest("hex").slice(0, 12);
    const sc = req.cookies.get(`aven_device_${scHash}`)?.value?.trim();
    if (sc) creds.push(sc);
  }
  const legacy = req.cookies.get("aven_device")?.value?.trim();
  if (legacy) creds.push(legacy);
  if (!userId) {
    for (const c of req.cookies.getAll()) {
      if (c.name.startsWith("aven_device_") && c.value.trim()) creds.push(c.value.trim());
    }
  }
  return Array.from(new Set(creds));
}

function isCapacitorCrossOriginRequest(req: NextRequest): boolean {
  const origin = (req.headers.get("origin") || "").trim();
  if (!origin || !CAPACITOR_ORIGIN_ALLOWLIST.has(origin.toLowerCase())) return false;
  const host = resolveTrustedRequestHost(req);
  try {
    return new URL(origin).host.toLowerCase() !== host.toLowerCase();
  } catch {
    return true;
  }
}

export function checkOriginCsrf(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;

  const host = resolveTrustedRequestHost(req);
  if (!host) return false;

  const origin = req.headers.get("origin");
  if (origin) {
    if (isCapacitorCrossOriginRequest(req)) {
      // Never trust spoofable User-Agent/device-ID headers alone; require actual session + cryptographic device credential
      // which authenticateRequest subsequently verifies against trusted_devices in PostgreSQL.
      const hasAuthCred = Boolean(
        req.headers.get("x-tab-session")?.trim() ||
          req.cookies.get("aven_session")?.value ||
          req.headers.get("authorization")?.startsWith("Bearer ")
      );
      return hasAuthCred && extractRequestDeviceCredentials(req).length > 0;
    }
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== host.toLowerCase()) return false;
      if (process.env.VERCEL_ENV === "production" && !isTrustedAppOrigin(parsed.origin)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      const parsedRef = new URL(referer);
      if (parsedRef.host.toLowerCase() !== host.toLowerCase()) return false;
      if (process.env.VERCEL_ENV === "production" && !isTrustedAppOrigin(parsedRef.origin)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  return true;
}

export async function createSecurityAlert(params: {
  severity?: "info" | "warning" | "critical";
  category: string;
  title: string;
  message: string;
  actorEmail?: string | null;
  targetRef?: string | null;
}) {
  try {
    const id = "alt_" + Date.now() + "_" + crypto.randomBytes(3).toString("hex");
    await query(
      `INSERT INTO security_alerts (id, severity, category, title, message, actor_email, target_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        params.severity || "warning",
        params.category,
        params.title.slice(0, 190),
        params.message.slice(0, 500),
        params.actorEmail || null,
        params.targetRef || null,
      ]
    );
  } catch {
    // non-fatal
  }
}

const COMMON_WEAK_PASSWORDS = new Set([
  "123456789012",
  "password1234",
  "password12345",
  "password123456",
  "qwerty123456",
  "admin1234567",
  "letmein12345",
  "welcome12345",
  "avenautomation",
  "spareconn1234",
]);

export const ROLLING_INACTIVITY_MINUTES = 20;
export const ROLLING_MAX_SESSION_HOURS = 12;
export const ROLLING_RENEW_THROTTLE_SECONDS = 45;

export function usesRollingInactivitySession(role?: string | null): boolean {
  const canon = normalizeRole(role);
  return canon === "Admin" || canon === "Sales";
}

export function getSessionCookieExpiry(session: {
  role?: string | null;
  mustChangePassword?: boolean;
  onboardingRequired?: boolean;
  expiresAt: Date;
}): Date {
  if (usesRollingInactivitySession(session.role) && !session.mustChangePassword && !session.onboardingRequired) {
    return new Date(Date.now() + ROLLING_MAX_SESSION_HOURS * 60 * 60 * 1000);
  }
  return session.expiresAt;
}

export type SessionAuthMethod = "password" | "password_mfa" | "passkey" | "device_totp" | "recovery";
export type SessionPolicy = "inactivity_20m" | "fixed" | "restricted";

export interface SessionData {
  id: string;
  userId: string;
  email: string;
  name: string;
  role: CanonicalRole;
  roleId?: string | null;
  roleSlug?: string | null;
  workspaceLabel?: string | null;
  departmentId?: string | null;
  permissions: PermissionKey[];
  recordScopes?: RecordScopeMap;
  confidentialFields?: ConfidentialFieldPolicy;
  permissionVersion?: number;
  mustChangePassword: boolean;
  onboardingRequired: boolean;
  onboardingStatus?: string;
  passwordExpiresAt?: string | null;
  authMethod?: SessionAuthMethod;
  passkeyCredentialId?: string | null;
  passkeyExpiryExempt?: boolean;
  deviceId?: string | null;
  stepUpVerifiedAt?: string | null;
  stepUpPurpose?: string | null;
  sessionPolicy?: SessionPolicy;
  activeDelegations?: Array<{
    id: string;
    delegatorUserId: string;
    delegatorName: string;
    approvalKinds: string[];
    departmentId: string | null;
    maxMonetaryLimit: number | null;
    expiresAt: string;
  }>;
  tempAccessGrants?: Array<{
    id: string;
    requestType: string;
    permissions: string[];
    expiresAt: string;
  }>;
  expiresAt: Date;
  token: string;
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string; score: number } {
  const pw = String(password || "");
  if (pw.length < 12) {
    return { valid: false, error: "Password must be at least 12 characters long (passphrases supported).", score: 1 };
  }
  if (pw.length > 128) {
    return { valid: false, error: "Password must not exceed 128 characters.", score: 1 };
  }
  const lower = pw.toLowerCase().trim();
  if (COMMON_WEAK_PASSWORDS.has(lower) || /^(.)\1+$/.test(lower)) {
    return { valid: false, error: "This password is too common or repetitive. Please choose a stronger password or passphrase.", score: 1 };
  }

  let score = 2;
  if (pw.length >= 16) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw) || /[^a-zA-Z0-9\s]/.test(pw)) score++;
  if (pw.trim().includes(" ") && pw.length >= 14) score = Math.max(score, 4); // Passphrase bonus

  return { valid: true, score: Math.min(5, score) };
}

// Memory-hard Salted Scrypt Password Hashing
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (!storedHash || !storedHash.includes(":")) {
      // Legacy plaintext fallback check (for migration compatibility only)
      return password === storedHash;
    }
    const [salt, key] = storedHash.split(":");
    const keyBuffer = Buffer.from(key, "hex");
    const derivedKey = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  } catch {
    return false;
  }
}

interface RateLimitRecord {
  attempts: number;
  lockedUntil: number;
}

const globalForAuth = globalThis as unknown as {
  activeSessions?: Map<string, SessionData>;
  loginRateLimitMap?: Map<string, RateLimitRecord>;
};

export const activeSessions = globalForAuth.activeSessions || new Map<string, SessionData>();
export const loginRateLimitMap = globalForAuth.loginRateLimitMap || new Map<string, RateLimitRecord>();

globalForAuth.activeSessions = activeSessions;
globalForAuth.loginRateLimitMap = loginRateLimitMap;

export async function checkRateLimit(
  key: string,
  maxAttempts: number = 5
): Promise<{ allowed: boolean; waitSeconds?: number }> {
  const now = Date.now();
  await initDb();

  try {
    const res = await query(`SELECT attempts, locked_until FROM login_attempts WHERE key = $1`, [key]);
    if (res && res.rows.length > 0) {
      const row = res.rows[0];
      const lockedUntil = Number(row.locked_until || 0);
      if (lockedUntil > now) {
        const waitSeconds = Math.ceil((lockedUntil - now) / 1000);
        return { allowed: false, waitSeconds };
      }
      if (lockedUntil <= now && row.attempts >= maxAttempts) {
        await query(`DELETE FROM login_attempts WHERE key = $1`, [key]);
        loginRateLimitMap.delete(key);
        return { allowed: true };
      }
    }
  } catch {}

  const record = loginRateLimitMap.get(key);
  if (!record) return { allowed: true };

  if (record.lockedUntil > now) {
    return { allowed: false, waitSeconds: Math.ceil((record.lockedUntil - now) / 1000) };
  }
  if (record.lockedUntil <= now && record.attempts >= maxAttempts) {
    loginRateLimitMap.delete(key);
  }
  return { allowed: true };
}

export async function recordFailedLogin(key: string, maxAttempts: number = 5) {
  const now = Date.now();
  const record = loginRateLimitMap.get(key) || { attempts: 0, lockedUntil: 0 };
  record.attempts += 1;

  if (record.attempts >= maxAttempts) {
    record.lockedUntil = now + 5 * 60 * 1000;
  }
  loginRateLimitMap.set(key, record);

  try {
    await initDb();
    const lockedUntil = record.attempts >= maxAttempts ? now + 5 * 60 * 1000 : 0;
    await query(
      `INSERT INTO login_attempts (key, attempts, locked_until, updated_at)
       VALUES ($1, 1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET
         attempts = login_attempts.attempts + 1,
         locked_until = CASE WHEN login_attempts.attempts + 1 >= $4 THEN $3 ELSE login_attempts.locked_until END,
         updated_at = NOW()`,
      [key, lockedUntil, now + 5 * 60 * 1000, maxAttempts]
    );
  } catch {}
}

export async function resetLoginAttempts(key: string) {
  loginRateLimitMap.delete(key);
  try {
    await query(`DELETE FROM login_attempts WHERE key = $1`, [key]);
  } catch {}
}

export async function createSession(
  user: User,
  options?: {
    mustChangePassword?: boolean;
    onboardingRequired?: boolean;
    onboardingStatus?: string;
    passwordExpiresAt?: string | null;
    mfaVerified?: boolean;
    deviceVerified?: boolean;
    deviceId?: string | null;
    ipApprox?: string | null;
    userAgent?: string | null;
    authMethod?: SessionAuthMethod;
    passkeyCredentialId?: string | null;
  }
): Promise<SessionData> {
  await initDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const sessionId = "sess_" + crypto.randomBytes(12).toString("hex");
  const canonicalRole = normalizeRole(user.role);
  const mustChangePassword = Boolean(options?.mustChangePassword);
  const onboardingRequired = Boolean(options?.onboardingRequired);
  const authMethod: SessionAuthMethod = options?.authMethod || (options?.mfaVerified ? "password_mfa" : "password");

  // Restricted challenge/onboarding: 10 mins.
  // Admin & Sales: 20-min rolling inactivity timeout (up to 12h shift ceiling).
  // Other roles (Accounts, Staff, Purchase, Store): preserve existing 15-min fixed session policy.
  const isRestricted = mustChangePassword || onboardingRequired;
  const rollingPolicy = !isRestricted && usesRollingInactivitySession(canonicalRole);
  const durationMinutes = isRestricted
    ? 10
    : rollingPolicy
    ? ROLLING_INACTIVITY_MINUTES
    : canonicalRole === "Admin"
    ? 20
    : 15;
  const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000);
  const effectivePermissions = Array.from(resolveEffectivePermissions({ role: canonicalRole, permissions: user.permissions }));

  const sessionData: SessionData = {
    id: sessionId,
    userId: user.id,
    email: user.email,
    name: user.name,
    role: canonicalRole,
    permissions: effectivePermissions,
    mustChangePassword,
    onboardingRequired,
    onboardingStatus: options?.onboardingStatus || (onboardingRequired ? "Onboarding Pending" : "Legacy_Exempt"),
    passwordExpiresAt: options?.passwordExpiresAt ?? user.password_expires_at ?? null,
    authMethod,
    passkeyCredentialId: options?.passkeyCredentialId || null,
    deviceId: options?.deviceId || null,
    sessionPolicy: isRestricted ? "restricted" : rollingPolicy ? "inactivity_20m" : "fixed",
    expiresAt,
    token,
  };
  if (!isDbConfigured()) {
    activeSessions.set(token, sessionData);
  }

  try {
    await query(
      `INSERT INTO sessions (id, user_id, role, token, token_hash, expires_at, must_change_password, onboarding_required, mfa_verified, device_verified, device_id, ip_approx, user_agent, auth_method, passkey_credential_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        sessionId,
        user.id,
        canonicalRole,
        token,
        tokenHash,
        expiresAt.toISOString(),
        mustChangePassword,
        onboardingRequired,
        Boolean(options?.mfaVerified),
        options?.deviceVerified !== undefined ? Boolean(options.deviceVerified) : true,
        options?.deviceId || null,
        options?.ipApprox || null,
        options?.userAgent ? options.userAgent.slice(0, 240) : null,
        authMethod,
        options?.passkeyCredentialId || null,
      ]
    );
  } catch {
    try {
      await query(
        `INSERT INTO sessions (id, user_id, role, token, token_hash, expires_at, must_change_password, mfa_verified, device_verified, device_id, ip_approx, user_agent, auth_method, passkey_credential_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          sessionId,
          user.id,
          canonicalRole,
          token,
          tokenHash,
          expiresAt.toISOString(),
          mustChangePassword,
          Boolean(options?.mfaVerified),
          options?.deviceVerified !== undefined ? Boolean(options.deviceVerified) : true,
          options?.deviceId || null,
          options?.ipApprox || null,
          options?.userAgent ? options.userAgent.slice(0, 240) : null,
          authMethod,
          options?.passkeyCredentialId || null,
        ]
      );
    } catch {
      try {
        await query(
          `INSERT INTO sessions (id, user_id, role, token, expires_at, must_change_password)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [sessionId, user.id, canonicalRole, token, expiresAt.toISOString(), mustChangePassword]
        );
      } catch (e: any) {
        console.error("Failed to persist session in PostgreSQL:", e?.message || e);
        if (isProduction) {
          throw new Error("Unable to persist authenticated session to database.");
        }
      }
    }
  }

  await logAudit(
    user.id,
    mustChangePassword ? "LOGIN_PASSWORD_CHANGE_REQUIRED" : "LOGIN_SUCCESS",
    { role: canonicalRole, email: user.email, authMethod },
    { actorName: user.name, module: "auth", outcome: "SUCCESS" }
  );

  return sessionData;
}

export async function verifyStepUpPassword(
  userId: string,
  password?: string | null
): Promise<boolean> {
  if (!userId || !password) return false;
  try {
    const res = await query(`SELECT password FROM users WHERE id = $1 LIMIT 1`, [userId]);
    const stored = res?.rows[0]?.password;
    if (!stored) return false;
    return verifyPassword(String(password), String(stored));
  } catch {
    return false;
  }
}

export async function verifyStepUpAuthorization(
  session: SessionData,
  allowedPurposes: string[],
  maxAgeSeconds: number = 300
): Promise<boolean> {
  if (!session?.id || !session.stepUpVerifiedAt || !session.stepUpPurpose) return false;
  if (!allowedPurposes.includes(session.stepUpPurpose)) return false;
  const ageMs = Date.now() - new Date(session.stepUpVerifiedAt).getTime();
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= maxAgeSeconds * 1000;
}

export async function verifySession(token: string): Promise<SessionData | null> {
  if (!token) return null;
  await initDb();

  try {
    let res = await query(
      `SELECT s.id, s.user_id, s.role, s.expires_at, s.created_at, s.token, s.must_change_password AS sess_must_change,
              COALESCE(s.onboarding_required, false) AS sess_onboarding_required,
              s.mfa_verified, s.device_verified, s.device_id,
              s.auth_method AS sess_auth_method, s.passkey_credential_id, s.step_up_verified_at, s.step_up_purpose,
              u.email, u.name, u.role AS user_role, u.role_id, u.department_id,
              u.status, u.approval_status, u.mfa_enabled, u.offboarded_at, u.passkey_first_enabled,
              COALESCE(u.onboarding_required, false) AS user_onboarding_required,
              COALESCE(u.onboarding_status, 'Legacy_Exempt') AS user_onboarding_status,
              u.permissions, u.record_scopes, u.confidential_fields, u.permission_version,
              u.must_change_password AS user_must_change, u.password_expires_at,
              r.slug AS role_slug, r.is_active AS role_active,
              COALESCE(r.workspace_label, '') AS role_workspace_label,
              r.permissions AS role_permissions, r.record_scopes AS role_record_scopes,
              r.confidential_fields AS role_confidential_fields, r.permission_version AS role_perm_version,
              td.approval_status AS device_approval_status,
              EXISTS (
                SELECT 1 FROM user_passkeys up
                WHERE up.user_id = u.id
                  AND up.credential_id = s.passkey_credential_id
                  AND up.revoked_at IS NULL
              ) AS passkey_cred_active
       FROM sessions s
       JOIN users u ON s.user_id = u.id
       LEFT JOIN roles r ON u.role_id = r.id
       LEFT JOIN trusted_devices td ON s.device_id = td.id
       WHERE s.token = $1`,
      [token]
    ).catch(() => null);

    // Backward-compatible fallback query if migration 015 / 013 / 011 / 004 not yet applied
    if (!res) {
      res = await query(
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.token, s.must_change_password AS sess_must_change,
                s.mfa_verified, s.device_verified, s.device_id,
                s.auth_method AS sess_auth_method, s.passkey_credential_id, s.step_up_verified_at, s.step_up_purpose,
                u.email, u.name, u.role AS user_role, u.role_id, u.department_id,
                u.status, u.approval_status, u.mfa_enabled, u.offboarded_at, u.passkey_first_enabled,
                u.permissions, u.record_scopes, u.confidential_fields, u.permission_version,
                u.must_change_password AS user_must_change, u.password_expires_at,
                r.slug AS role_slug, r.is_active AS role_active,
                r.permissions AS role_permissions, r.record_scopes AS role_record_scopes,
                r.confidential_fields AS role_confidential_fields, r.permission_version AS role_perm_version,
                td.approval_status AS device_approval_status,
                EXISTS (
                  SELECT 1 FROM user_passkeys up
                  WHERE up.user_id = u.id
                    AND up.credential_id = s.passkey_credential_id
                    AND up.revoked_at IS NULL
                ) AS passkey_cred_active
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         LEFT JOIN roles r ON u.role_id = r.id
         LEFT JOIN trusted_devices td ON s.device_id = td.id
         WHERE s.token = $1`,
        [token]
      ).catch(() => null);
    }
    if (!res) {
      res = await query(
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.created_at, s.token, s.must_change_password AS sess_must_change,
                s.mfa_verified, s.device_verified, s.device_id,
                u.email, u.name, u.role AS user_role, u.role_id, u.department_id,
                u.status, u.approval_status, u.mfa_enabled, u.offboarded_at,
                u.permissions, u.record_scopes, u.confidential_fields, u.permission_version,
                u.must_change_password AS user_must_change, u.password_expires_at,
                r.slug AS role_slug, r.is_active AS role_active,
                r.permissions AS role_permissions, r.record_scopes AS role_record_scopes,
                r.confidential_fields AS role_confidential_fields, r.permission_version AS role_perm_version,
                td.approval_status AS device_approval_status
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         LEFT JOIN roles r ON u.role_id = r.id
         LEFT JOIN trusted_devices td ON s.device_id = td.id
         WHERE s.token = $1`,
        [token]
      ).catch(() => null);
    }

    if (!res) {
      res = await query(
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.created_at, s.token, s.must_change_password AS sess_must_change,
                s.mfa_verified, s.device_verified, s.device_id,
                u.email, u.name, u.role AS user_role, u.status, u.approval_status, u.mfa_enabled,
                u.permissions, u.must_change_password AS user_must_change, u.password_expires_at
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.token = $1`,
        [token]
      ).catch(() => null);
    }

    if (!res) {
      res = await query(
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.token, s.must_change_password AS sess_must_change,
                u.email, u.name, u.role AS user_role, u.status, u.permissions,
                u.must_change_password AS user_must_change, u.password_expires_at
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.token = $1`,
        [token]
      );
    }

    if (res && res.rows.length > 0) {
      const row = res.rows[0];
      const expiresAt = new Date(row.expires_at);

      if (row.status !== "active" || row.offboarded_at) {
        await revokeSession(token);
        return null;
      }

      if (row.role_active === false) {
        await revokeSession(token);
        return null;
      }

      if (row.approval_status && row.approval_status !== "Approved") {
        await revokeSession(token);
        return null;
      }

      if (row.mfa_enabled && row.mfa_verified === false) {
        await revokeSession(token);
        return null;
      }

      if (row.sess_auth_method === "passkey" && row.passkey_credential_id && row.passkey_cred_active === false) {
        await revokeSession(token);
        return null;
      }

      if (
        row.device_id &&
        (!row.device_approval_status ||
          ["Blocked", "Rejected", "Revoked", "Suspended", "Deactivated", "Pending Approval"].includes(
            String(row.device_approval_status)
          ))
      ) {
        if (row.device_approval_status !== undefined) {
          await revokeSession(token);
          return null;
        }
      }

      const canonicalRolePre = normalizeRole(row.user_role || row.role);
      const isRestrictedPre = Boolean(
        row.sess_must_change || row.user_must_change || row.sess_onboarding_required || row.user_onboarding_required
      );
      const usesRollingPre = !isRestrictedPre && usesRollingInactivitySession(canonicalRolePre);
      const maxShiftMs = ROLLING_MAX_SESSION_HOURS * 60 * 60 * 1000;
      const createdAtMs = row.created_at ? new Date(row.created_at).getTime() : NaN;
      const maxShiftExpired =
        usesRollingPre && Number.isFinite(createdAtMs) && Date.now() - createdAtMs >= maxShiftMs;

      if (maxShiftExpired) {
        await revokeSession(token);
        return null;
      }

      let coreExpiredAdaptive: AdaptiveSessionSnapshot | null = null;
      if (expiresAt.getTime() <= Date.now()) {
        if (usesRollingPre) {
          // Admin & Sales: 20-minute inactivity deadline is hard server authority (no communication fallback).
          await revokeSession(token);
          return null;
        }
        const adaptive = await evaluateAdaptiveWindowForSession(row.id);
        if (!adaptive || adaptive.tier === "locked") {
          await revokeSession(token);
          return null;
        }
        coreExpiredAdaptive = adaptive;
      } else if (!usesRollingPre && !row.sess_must_change && !row.user_must_change && !row.user_onboarding_required) {
        void ensureAdaptiveSessionInitialized(row.id);
      }

      const canonicalRole = normalizeRole(row.user_role || row.role);
      const pwExpired =
        ENABLE_PASSWORD_EXPIRY &&
        row.password_expires_at &&
        new Date(row.password_expires_at).getTime() <= Date.now();
      // Narrow owner-approved exception (Point 3):
      // ONLY server-verified Passkey sessions for Passkey-first-enrolled accounts with active unrevoked credential
      // avoid blocking solely on expired 15-day password_expires_at; explicit must_change_password resets still apply.
      const passkeyExpiryExemption =
        row.sess_auth_method === "passkey" &&
        Boolean(row.passkey_credential_id) &&
        Boolean(row.passkey_first_enabled) &&
        Boolean(row.passkey_cred_active);
      const effectivePwExpired = Boolean(pwExpired && !passkeyExpiryExemption);
      const mustChangePassword = Boolean(row.sess_must_change || row.user_must_change || effectivePwExpired);
      const basePermissions = Array.from(
        resolveEffectivePermissions({
          role: canonicalRole,
          roleSlug: row.role_slug,
          permissions: row.permissions,
          rolePermissions: row.role_permissions,
        })
      );
      const isCanonAdmin = isCanonicalAdminSubject({ role: canonicalRole, roleSlug: row.role_slug });
      const delegationCtx = !isCanonAdmin
        ? await getActiveDelegationContextForUser(row.user_id).catch(() => ({
            grantedPermissions: [] as string[],
            activeDelegations: [],
            tempAccessGrants: [],
          }))
        : { grantedPermissions: [] as string[], activeDelegations: [], tempAccessGrants: [] };
      const effectivePermissions = Array.from(
        new Set<PermissionKey>([
          ...(basePermissions as PermissionKey[]),
          ...(delegationCtx.grantedPermissions as PermissionKey[]),
        ])
      );
      const recordScopes: RecordScopeMap = {
        ...(row.role_record_scopes && typeof row.role_record_scopes === "object" ? row.role_record_scopes : {}),
        ...(row.record_scopes && typeof row.record_scopes === "object" ? row.record_scopes : {}),
      };
      const confidentialFields: ConfidentialFieldPolicy = {
        ...(row.role_confidential_fields && typeof row.role_confidential_fields === "object" ? row.role_confidential_fields : {}),
        ...(row.confidential_fields && typeof row.confidential_fields === "object" ? row.confidential_fields : {}),
      };

      const onboardingRequired = Boolean(row.user_onboarding_required || row.sess_onboarding_required);

      const sessionData: SessionData = {
        id: row.id,
        userId: row.user_id,
        email: row.email,
        name: row.name,
        role: canonicalRole,
        roleId: row.role_id || null,
        roleSlug: row.role_slug || canonicalRole,
        workspaceLabel: row.role_workspace_label || null,
        departmentId: row.department_id || null,
        permissions: effectivePermissions,
        recordScopes,
        confidentialFields,
        permissionVersion: Number(row.permission_version || 1) + Number(row.role_perm_version || 1),
        mustChangePassword,
        onboardingRequired,
        onboardingStatus: row.user_onboarding_status || (onboardingRequired ? "Onboarding Pending" : "Legacy_Exempt"),
        passwordExpiresAt: row.password_expires_at ? new Date(row.password_expires_at).toISOString() : null,
        authMethod: (row.sess_auth_method as SessionAuthMethod) || "password",
        passkeyCredentialId: row.passkey_credential_id || null,
        passkeyExpiryExempt: passkeyExpiryExemption,
        deviceId: row.device_id || null,
        stepUpVerifiedAt: row.step_up_verified_at ? new Date(row.step_up_verified_at).toISOString() : null,
        stepUpPurpose: row.step_up_purpose || null,
        sessionPolicy: isRestrictedPre ? "restricted" : usesRollingPre ? "inactivity_20m" : "fixed",
        activeDelegations: delegationCtx.activeDelegations.map((d) => ({
          id: d.id,
          delegatorUserId: d.delegatorUserId,
          delegatorName: d.delegatorName,
          approvalKinds: d.approvalKinds,
          departmentId: d.departmentId,
          maxMonetaryLimit: d.maxMonetaryLimit,
          expiresAt: d.expiresAt,
        })),
        tempAccessGrants: delegationCtx.tempAccessGrants.map((g) => ({
          id: g.id,
          requestType: g.requestType,
          permissions: g.permissions,
          expiresAt: g.expiresAt,
        })),
        expiresAt,
        token: row.token,
      };
      if (coreExpiredAdaptive) {
        (sessionData as any).coreExpired = true;
        (sessionData as any).adaptiveSession = coreExpiredAdaptive;
      }
      return sessionData;
    }
    return null;
  } catch {
    if (isDbConfigured()) {
      return null;
    }
  }

  if (!isProduction && !isDbConfigured()) {
    const memSession = activeSessions.get(token);
    if (memSession) {
      if (memSession.expiresAt.getTime() <= Date.now()) {
        activeSessions.delete(token);
        return null;
      }
      return memSession;
    }
  }

  return null;
}

export async function revokeSession(token: string): Promise<boolean> {
  if (!token) return false;
  activeSessions.delete(token);
  try {
    await query(`DELETE FROM sessions WHERE token = $1`, [token]);
  } catch {}
  return true;
}

export async function renewRollingInactivitySession(session: SessionData): Promise<{
  ok: boolean;
  expired?: boolean;
  renewed: boolean;
  throttled?: boolean;
  expiresAt: string;
  inactivitySecondsRemaining: number;
}> {
  const isRestricted = Boolean(session.mustChangePassword || session.onboardingRequired);
  if (isRestricted || !usesRollingInactivitySession(session.role)) {
    const left = Math.max(0, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
    return {
      ok: left > 0,
      expired: left <= 0,
      renewed: false,
      expiresAt: session.expiresAt.toISOString(),
      inactivitySecondsRemaining: left,
    };
  }

  try {
    const curRes = await query(
      `SELECT id, expires_at, COALESCE(created_at, NOW()) AS created_at
       FROM sessions
       WHERE id = $1
       LIMIT 1`,
      [session.id]
    );
    const row = curRes?.rows?.[0];
    if (!row) {
      return { ok: false, expired: true, renewed: false, expiresAt: new Date(0).toISOString(), inactivitySecondsRemaining: 0 };
    }
    const nowMs = Date.now();
    const curExpMs = new Date(row.expires_at).getTime();
    const createdMs = new Date(row.created_at).getTime();
    const hardCapMs = createdMs + ROLLING_MAX_SESSION_HOURS * 60 * 60 * 1000;
    if (!Number.isFinite(curExpMs) || curExpMs <= nowMs || (Number.isFinite(hardCapMs) && nowMs >= hardCapMs)) {
      await revokeSession(session.token);
      return { ok: false, expired: true, renewed: false, expiresAt: new Date(0).toISOString(), inactivitySecondsRemaining: 0 };
    }

    const minFreshThresholdMs = (ROLLING_INACTIVITY_MINUTES * 60 - ROLLING_RENEW_THROTTLE_SECONDS) * 1000;
    const remainingMs = curExpMs - nowMs;
    if (remainingMs >= minFreshThresholdMs || (Number.isFinite(hardCapMs) && curExpMs >= hardCapMs - 1000)) {
      return {
        ok: true,
        renewed: false,
        throttled: true,
        expiresAt: new Date(curExpMs).toISOString(),
        inactivitySecondsRemaining: Math.max(0, Math.floor(remainingMs / 1000)),
      };
    }

    const nextExpMs = Math.min(nowMs + ROLLING_INACTIVITY_MINUTES * 60 * 1000, hardCapMs);
    const nextExpIso = new Date(nextExpMs).toISOString();
    const updRes = await query(
      `UPDATE sessions
       SET expires_at = $1,
           core_expires_at = $1,
           last_comm_activity_at = NOW()
       WHERE id = $2 AND expires_at > NOW()
       RETURNING expires_at`,
      [nextExpIso, session.id]
    ).catch(() =>
      query(
        `UPDATE sessions
         SET expires_at = $1
         WHERE id = $2 AND expires_at > NOW()
         RETURNING expires_at`,
        [nextExpIso, session.id]
      )
    );
    const updatedRow = updRes?.rows?.[0];
    if (!updatedRow) {
      await revokeSession(session.token);
      return { ok: false, expired: true, renewed: false, expiresAt: new Date(0).toISOString(), inactivitySecondsRemaining: 0 };
    }
    const finalExpMs = new Date(updatedRow.expires_at).getTime();
    return {
      ok: true,
      renewed: true,
      expiresAt: new Date(finalExpMs).toISOString(),
      inactivitySecondsRemaining: Math.max(0, Math.floor((finalExpMs - Date.now()) / 1000)),
    };
  } catch {
    return { ok: false, expired: true, renewed: false, expiresAt: new Date(0).toISOString(), inactivitySecondsRemaining: 0 };
  }
}

export async function revokeDeviceSessions(deviceId: string): Promise<void> {
  if (!deviceId) return;
  for (const [tok, sess] of Array.from(activeSessions.entries())) {
    if (sess.deviceId === deviceId) {
      activeSessions.delete(tok);
    }
  }
  try {
    await query(`DELETE FROM sessions WHERE device_id = $1`, [deviceId]);
    await query(
      `UPDATE mobile_push_tokens SET is_active = false, revoked_at = CURRENT_TIMESTAMP WHERE device_id = $1 AND is_active = true`,
      [deviceId]
    ).catch(() => {});
  } catch {}
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  for (const [tok, sess] of Array.from(activeSessions.entries())) {
    if (sess.userId === userId) {
      activeSessions.delete(tok);
    }
  }
  try {
    await query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
  } catch {}
}

export async function revokeOtherUserSessions(userId: string, keepToken: string): Promise<void> {
  for (const [tok, sess] of Array.from(activeSessions.entries())) {
    if (sess.userId === userId && tok !== keepToken) {
      activeSessions.delete(tok);
    }
  }
  try {
    await query(`DELETE FROM sessions WHERE user_id = $1 AND token <> $2`, [userId, keepToken]);
  } catch {}
}

const SENSITIVE_AUDIT_KEYS = new Set([
  "password",
  "password_hash",
  "password_history",
  "totp_secret",
  "encrypted_refresh_token",
  "encrypted_access_token",
  "token",
  "refresh_token",
  "access_token",
  "pin",
]);

function sanitizeAuditPayload(val: any): any {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(sanitizeAuditPayload);
  if (typeof val === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeAuditPayload(v);
      }
    }
    return out;
  }
  return val;
}

function computeChangedFields(beforeData: any, afterData: any): string[] {
  if (!beforeData && !afterData) return [];
  const keys = new Set<string>([
    ...(beforeData && typeof beforeData === "object" ? Object.keys(beforeData) : []),
    ...(afterData && typeof afterData === "object" ? Object.keys(afterData) : []),
  ]);
  const changed: string[] = [];
  for (const k of keys) {
    if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
    const bStr = JSON.stringify(beforeData?.[k] ?? null);
    const aStr = JSON.stringify(afterData?.[k] ?? null);
    if (bStr !== aStr) changed.push(k);
  }
  return changed;
}

function canonicalAuditJson(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map((v) => canonicalAuditJson(v));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalAuditJson(v);
    }
    return out;
  }
  return value;
}

export function computeAuditRowHash(params: {
  id: string;
  userId: string;
  action: string;
  module: string | null;
  recordRef: string | null;
  outcome: string;
  details: any;
  beforeData: any;
  afterData: any;
  prevHash: string | null;
}): string {
  const payload = JSON.stringify({
    id: params.id,
    userId: params.userId,
    action: params.action,
    module: params.module,
    recordRef: params.recordRef,
    outcome: params.outcome,
    details: canonicalAuditJson(params.details ?? null),
    beforeData: canonicalAuditJson(params.beforeData ?? null),
    afterData: canonicalAuditJson(params.afterData ?? null),
    prevHash: params.prevHash ?? "",
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export async function logFinancialAudit(
  client: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> },
  params: {
    userId?: string | null;
    actorName?: string | null;
    action: string;
    module: string;
    recordRef?: string | null;
    outcome?: string | null;
    requestId?: string | null;
    details?: any;
    beforeData?: any;
    afterData?: any;
    reason?: string | null;
  }
): Promise<string> {
  const id = "log_" + Date.now() + "_" + crypto.randomBytes(4).toString("hex");
  const uid = String(params.userId || "system");
  const outcome = String(params.outcome || "SUCCESS");
  const safeBefore = sanitizeAuditPayload(params.beforeData);
  const safeAfter = sanitizeAuditPayload(params.afterData);
  const changed = computeChangedFields(safeBefore, safeAfter);
  const safeDetails = sanitizeAuditPayload(
    params.reason ? { ...(params.details || {}), reason: params.reason } : params.details || null
  );

  await client.query(`SELECT set_config('aven.audit_actor', $1, true)`, [uid]).catch(() => {});
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('aven_audit_logs_chain'))`, []).catch(() => {});

  const prevRes = await client
    .query(`SELECT row_hash FROM audit_logs WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`, [])
    .catch(() => null);
  const prevHash = prevRes?.rows?.[0]?.row_hash ? String(prevRes.rows[0].row_hash) : null;
  const rowHash = computeAuditRowHash({
    id,
    userId: uid,
    action: params.action,
    module: params.module,
    recordRef: params.recordRef || null,
    outcome,
    details: safeDetails,
    beforeData: safeBefore,
    afterData: safeAfter,
    prevHash,
  });

  try {
    await client.query(
      `INSERT INTO audit_logs (
         id, user_id, actor_name, action, module, record_ref, outcome, request_id,
         details, before_data, after_data, changed_fields, prev_hash, row_hash, created_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
         COALESCE(
           (SELECT GREATEST(clock_timestamp(), prev.created_at + interval '1 microsecond')
            FROM (SELECT created_at FROM audit_logs WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1) prev),
           clock_timestamp()
         )
       )`,
      [
        id,
        uid,
        params.actorName || null,
        params.action,
        params.module,
        params.recordRef || null,
        outcome,
        params.requestId || null,
        safeDetails ? JSON.stringify(safeDetails) : null,
        safeBefore ? JSON.stringify(safeBefore) : null,
        safeAfter ? JSON.stringify(safeAfter) : null,
        JSON.stringify(changed),
        prevHash,
        rowHash,
      ]
    );
  } catch (err: any) {
    // Backwards-compatible fallback only when Migration 029 columns have not been applied yet
    if (String(err?.code || "") === "42703" || String(err?.message || "").includes("does not exist")) {
      await client.query(
        `INSERT INTO audit_logs (id, user_id, actor_name, action, module, record_ref, outcome, request_id, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          uid,
          params.actorName || null,
          params.action,
          params.module,
          params.recordRef || null,
          outcome,
          params.requestId || null,
          JSON.stringify({ ...(safeDetails || {}), before_data: safeBefore, after_data: safeAfter, changed_fields: changed }),
        ]
      );
    } else {
      throw err;
    }
  }
  return id;
}

export async function logAudit(
  userId: string | null,
  action: string,
  details?: any,
  meta?: {
    actorName?: string | null;
    module?: string | null;
    recordRef?: string | null;
    outcome?: string | null;
    requestId?: string | null;
    beforeData?: any;
    afterData?: any;
  }
) {
  try {
    const id = "log_" + Date.now() + "_" + crypto.randomBytes(4).toString("hex");
    const uid = userId || "system";
    const safeBefore = sanitizeAuditPayload(meta?.beforeData);
    const safeAfter = sanitizeAuditPayload(meta?.afterData);
    const changed = computeChangedFields(safeBefore, safeAfter);
    const safeDetails = sanitizeAuditPayload(details);
    const pool = getDbPool();
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('aven_audit_logs_chain'))`, []).catch(() => {});
        const prevRes = await client
          .query(`SELECT row_hash FROM audit_logs WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`, [])
          .catch(() => null);
        const prevHash = prevRes?.rows?.[0]?.row_hash ? String(prevRes.rows[0].row_hash) : null;
        const rowHash = computeAuditRowHash({
          id,
          userId: uid,
          action,
          module: meta?.module || null,
          recordRef: meta?.recordRef || null,
          outcome: meta?.outcome || "SUCCESS",
          details: safeDetails,
          beforeData: safeBefore,
          afterData: safeAfter,
          prevHash,
        });
        try {
          await client.query(
            `INSERT INTO audit_logs (
               id, user_id, actor_name, action, module, record_ref, outcome, request_id,
               details, before_data, after_data, changed_fields, prev_hash, row_hash, created_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               COALESCE(
                 (SELECT GREATEST(clock_timestamp(), prev.created_at + interval '1 microsecond')
                  FROM (SELECT created_at FROM audit_logs WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1) prev),
                 clock_timestamp()
               )
             )`,
            [
              id,
              uid,
              meta?.actorName || null,
              action,
              meta?.module || null,
              meta?.recordRef || null,
              meta?.outcome || "SUCCESS",
              meta?.requestId || null,
              safeDetails ? JSON.stringify(safeDetails) : null,
              safeBefore ? JSON.stringify(safeBefore) : null,
              safeAfter ? JSON.stringify(safeAfter) : null,
              JSON.stringify(changed),
              prevHash,
              rowHash,
            ]
          );
        } catch {
          await client.query(
            `INSERT INTO audit_logs (id, user_id, actor_name, action, module, record_ref, outcome, request_id, details)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              id,
              uid,
              meta?.actorName || null,
              action,
              meta?.module || null,
              meta?.recordRef || null,
              meta?.outcome || "SUCCESS",
              meta?.requestId || null,
              safeDetails ? JSON.stringify(safeDetails) : null,
            ]
          );
        }
        await client.query("COMMIT");
        return;
      } catch (innerErr) {
        await client.query("ROLLBACK").catch(() => {});
        throw innerErr;
      } finally {
        client.release();
      }
    }

    const prevRes = await query(
      `SELECT row_hash FROM audit_logs WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
      []
    ).catch(() => null);
    const prevHash = prevRes?.rows?.[0]?.row_hash ? String(prevRes.rows[0].row_hash) : null;
    const rowHash = computeAuditRowHash({
      id,
      userId: uid,
      action,
      module: meta?.module || null,
      recordRef: meta?.recordRef || null,
      outcome: meta?.outcome || "SUCCESS",
      details: safeDetails,
      beforeData: safeBefore,
      afterData: safeAfter,
      prevHash,
    });

    const ins = await query(
      `INSERT INTO audit_logs (
         id, user_id, actor_name, action, module, record_ref, outcome, request_id,
         details, before_data, after_data, changed_fields, prev_hash, row_hash
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        uid,
        meta?.actorName || null,
        action,
        meta?.module || null,
        meta?.recordRef || null,
        meta?.outcome || "SUCCESS",
        meta?.requestId || null,
        safeDetails ? JSON.stringify(safeDetails) : null,
        safeBefore ? JSON.stringify(safeBefore) : null,
        safeAfter ? JSON.stringify(safeAfter) : null,
        JSON.stringify(changed),
        prevHash,
        rowHash,
      ]
    ).catch(() => null);
    if (!ins) {
      await query(
        `INSERT INTO audit_logs (id, user_id, actor_name, action, module, record_ref, outcome, request_id, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          uid,
          meta?.actorName || null,
          action,
          meta?.module || null,
          meta?.recordRef || null,
          meta?.outcome || "SUCCESS",
          meta?.requestId || null,
          safeDetails ? JSON.stringify(safeDetails) : null,
        ]
      );
    }
  } catch {
    // Non-transactional audit logging fallback
  }
}

export interface AuthGuardOptions {
  requiredRole?: "Admin" | "Staff";
  requiredPermission?: PermissionKey;
  allowPasswordChangeOnly?: boolean;
  allowOnboardingOnly?: boolean;
  allowCommunicationWindow?: boolean;
}

function isCommunicationWindowPath(req: NextRequest): boolean {
  const p = req.nextUrl.pathname;
  const m = req.method.toUpperCase();
  if (p.startsWith("/api/connect/") || p.startsWith("/api/calendar") || p.startsWith("/api/notifications") || p.startsWith("/api/auth/activity")) {
    return true;
  }
  if (p.startsWith("/api/mail/")) {
    if (p.startsWith("/api/mail/accounts") && m !== "GET") return false;
    if (p.startsWith("/api/mail/campaigns")) return false;
    if (p.startsWith("/api/mail/client-history")) return false;
    return true;
  }
  return false;
}

export async function authenticateRequest(
  req: NextRequest,
  roleOrOptions?: "Admin" | "User" | AuthGuardOptions
): Promise<{ user: SessionData } | { error: string; status: number; code?: string }> {
  if (!checkOriginCsrf(req)) {
    return { error: "Forbidden: Cross-site request blocked (CSRF protection)", status: 403, code: "CSRF_BLOCKED" };
  }

  const token =
    req.headers.get("x-tab-session") ||
    req.cookies.get("aven_session")?.value ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

  if (!token) {
    return { error: "Unauthorized: Missing authentication credentials", status: 401 };
  }

  if (!isDbConfigured()) {
    return {
      error: "DATABASE_UNAVAILABLE: Database service is currently unavailable.",
      status: 503,
      code: "DATABASE_UNAVAILABLE",
    };
  }

  const session = await verifySession(token);
  if (!session) {
    try {
      const pool = getDbPool();
      if (!pool) {
        return {
          error: "DATABASE_UNAVAILABLE: Database service is currently unavailable.",
          status: 503,
          code: "DATABASE_UNAVAILABLE",
        };
      }
      await pool.query("SELECT 1");
    } catch {
      return {
        error: "DATABASE_UNAVAILABLE: Database service is currently unavailable.",
        status: 503,
        code: "DATABASE_UNAVAILABLE",
      };
    }
    return { error: "Unauthorized: Invalid or expired session", status: 401 };
  }

  if (isCapacitorCrossOriginRequest(req)) {
    const devCreds = extractRequestDeviceCredentials(req, session.userId);
    if (devCreds.length === 0) {
      return {
        error: "Forbidden: Verified device credential required for native Capacitor request.",
        status: 403,
        code: "DEVICE_AUTHORIZATION_REQUIRED",
      };
    }
    const devHashes = devCreds.map((c) => hashToken(c));
    const devRes = await query(
      `SELECT id
       FROM trusted_devices
       WHERE user_id = $1
         AND device_token_hash = ANY($2::text[])
         AND approval_status = 'Approved'
         AND (expires_at IS NULL OR expires_at > NOW())
       LIMIT 1`,
      [session.userId, devHashes]
    ).catch(() => null);
    if (!devRes?.rows?.[0]) {
      return {
        error: "Forbidden: Registered approved device verification failed.",
        status: 403,
        code: "DEVICE_AUTHORIZATION_REQUIRED",
      };
    }
  }

  const opts: AuthGuardOptions =
    typeof roleOrOptions === "string"
      ? { requiredRole: roleOrOptions === "Admin" ? "Admin" : "Staff" }
      : roleOrOptions || {};

  if ((session as any).coreExpired) {
    const commEligible = opts.allowCommunicationWindow ?? isCommunicationWindowPath(req);
    if (!commEligible) {
      return {
        error: "Unauthorized: Core ERP session expired. Please re-authenticate to access ERP modules.",
        status: 401,
        code: "CORE_SESSION_EXPIRED",
      };
    }
  }

  if (session.onboardingRequired && !opts.allowOnboardingOnly) {
    return {
      error: "Mandatory security onboarding setup must be completed before accessing ERP modules.",
      status: 403,
      code: "ONBOARDING_REQUIRED",
    };
  }

  if (session.mustChangePassword && !opts.allowPasswordChangeOnly && !(session.onboardingRequired && opts.allowOnboardingOnly)) {
    return {
      error: "Password change required before accessing ERP modules.",
      status: 403,
      code: "PASSWORD_CHANGE_REQUIRED",
    };
  }

  if (opts.requiredRole === "Admin" && session.role !== "Admin") {
    void createSecurityAlert({
      severity: "warning",
      category: "privilege_escalation",
      title: "Unauthorized Admin Route Attempt",
      message: `${session.email} (${session.role}) attempted an Admin-only operation on ${req.nextUrl.pathname}`,
      actorEmail: session.email,
      targetRef: req.nextUrl.pathname,
    });
    return { error: "Forbidden: Admin privileges required", status: 403 };
  }

  if (ENABLE_RBAC_ENFORCEMENT && opts.requiredPermission && !hasPermission(session, opts.requiredPermission)) {
    void createSecurityAlert({
      severity: "warning",
      category: "access_control",
      title: "Permission Denied",
      message: `${session.email} attempted ${req.nextUrl.pathname} without ${opts.requiredPermission}`,
      actorEmail: session.email,
      targetRef: opts.requiredPermission,
    });
    return {
      error: `Forbidden: Missing required permission (${opts.requiredPermission})`,
      status: 403,
      code: "PERMISSION_DENIED",
    };
  }

  return { user: session };
}
