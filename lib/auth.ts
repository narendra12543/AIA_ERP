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
  normalizeRole,
  resolveEffectivePermissions,
} from "./permissions";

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

export function checkOriginCsrf(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;

  const host = req.headers.get("host");
  if (!host) return false;

  const origin = req.headers.get("origin");
  if (origin) {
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

export type SessionAuthMethod = "password" | "password_mfa" | "passkey" | "device_totp" | "recovery";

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

  // Fixed Session Expiry from login: ADMIN 20 mins, STAFF 15 mins (restricted challenge/onboarding: 10 mins)
  const durationMinutes = mustChangePassword || onboardingRequired ? 10 : canonicalRole === "Admin" ? 20 : 15;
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
      `SELECT s.id, s.user_id, s.role, s.expires_at, s.token, s.must_change_password AS sess_must_change,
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
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.token, s.must_change_password AS sess_must_change,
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
        `SELECT s.id, s.user_id, s.role, s.expires_at, s.token, s.must_change_password AS sess_must_change,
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

      let coreExpiredAdaptive: AdaptiveSessionSnapshot | null = null;
      if (expiresAt.getTime() <= Date.now()) {
        const adaptive = await evaluateAdaptiveWindowForSession(row.id);
        if (!adaptive || adaptive.tier === "locked") {
          await revokeSession(token);
          return null;
        }
        coreExpiredAdaptive = adaptive;
      } else if (!row.sess_must_change && !row.user_must_change && !row.user_onboarding_required) {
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
      const effectivePermissions = Array.from(
        resolveEffectivePermissions({
          role: canonicalRole,
          roleSlug: row.role_slug,
          permissions: row.permissions,
          rolePermissions: row.role_permissions,
        })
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
  }
) {
  try {
    const id = "log_" + Date.now() + "_" + crypto.randomBytes(4).toString("hex");
    await query(
      `INSERT INTO audit_logs (id, user_id, actor_name, action, module, record_ref, outcome, request_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        userId || "system",
        meta?.actorName || null,
        action,
        meta?.module || null,
        meta?.recordRef || null,
        meta?.outcome || "SUCCESS",
        meta?.requestId || null,
        details ? JSON.stringify(details) : null,
      ]
    );
  } catch {
    // Audit logging must never crash the primary transaction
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
