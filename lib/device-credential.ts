import crypto from "crypto";
import { NextRequest } from "next/server";
import { query } from "./db";
import { hashToken } from "./auth";
import { getDeviceCookieName } from "./device-trust";
import { verifyTotpCode } from "./totp";
import {
  checkWebAuthnRateLimitsBatch,
  computeWebAuthnContextHash,
  getWebAuthnConfig,
  isPrivilegedAccount,
  recordWebAuthnVerifiedFailure,
  resetWebAuthnShortWindow,
  WEBAUTHN_CHALLENGE_TTL_MS,
  WEBAUTHN_MAX_PENDING_CHALLENGES,
} from "./webauthn";

export const ENABLE_DEVICE_TOTP_AUTH =
  (process.env.ENABLE_DEVICE_TOTP_AUTH || "true").toLowerCase() !== "false";

function normalizeSpkiPem(spkiB64: string): { ok: true; keyObject: crypto.KeyObject; fingerprint: string } | { ok: false; error: string } {
  const clean = String(spkiB64 || "").replace(/\s+/g, "");
  if (!clean || clean.length < 60 || clean.length > 1024) {
    return { ok: false, error: "Invalid SPKI public key payload." };
  }
  try {
    const der = Buffer.from(clean, "base64");
    const keyObject = crypto.createPublicKey({ key: der, format: "der", type: "spki" });
    if (keyObject.asymmetricKeyType !== "ec" || keyObject.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      return { ok: false, error: "Only ECDSA P-256 (prime256v1) device keys are permitted." };
    }
    const fingerprint = crypto.createHash("sha256").update(der).digest("hex");
    return { ok: true, keyObject, fingerprint };
  } catch {
    return { ok: false, error: "Malformed ECDSA public key." };
  }
}

export function buildDeviceChallengeCanonicalPayload(params: {
  challenge: string;
  credentialId: string;
  rpId: string;
  expectedOrigin: string;
}): string {
  return `aven360-device-auth-v1:${params.challenge}:${params.credentialId}:${params.rpId}:${params.expectedOrigin}`;
}

export function isDeviceTotpEligibleAccount(userRow: {
  role?: string | null;
  role_slug?: string | null;
  permissions?: unknown;
  role_permissions?: unknown;
  status?: string | null;
  approval_status?: string | null;
  offboarded_at?: string | Date | null;
  mfa_enabled?: boolean | null;
  mfa_secret_enc?: string | null;
}): { eligible: boolean; reason?: string } {
  if (!ENABLE_DEVICE_TOTP_AUTH) {
    return { eligible: false, reason: "Approved device + TOTP fallback is disabled by server configuration." };
  }
  if (userRow.status !== "active" || userRow.offboarded_at) {
    return { eligible: false, reason: "Account is inactive or offboarded." };
  }
  if (userRow.approval_status && userRow.approval_status !== "Approved") {
    return { eligible: false, reason: "Account is awaiting administrator approval." };
  }
  if (
    isPrivilegedAccount({
      role: userRow.role,
      roleSlug: userRow.role_slug,
      permissions: userRow.permissions,
      rolePermissions: userRow.role_permissions,
    })
  ) {
    return {
      eligible: false,
      reason: "Canonical Admin and privileged management accounts require Passkey or Password + MFA.",
    };
  }
  if (!userRow.mfa_enabled || !userRow.mfa_secret_enc) {
    return {
      eligible: false,
      reason: "Authenticator MFA must be enrolled before registering a cryptographic device key.",
    };
  }
  return { eligible: true };
}

export async function validateSpkiForEnrollment(spkiB64: string) {
  return normalizeSpkiPem(spkiB64);
}

/**
 * Finds an active, Admin-approved trusted device bound via HttpOnly cookie AND active cryptographic key
 * for the given non-privileged user. Fails closed if table is not yet migrated or any trust condition fails.
 */
export async function findEligibleDeviceCredentialForLogin(params: {
  req: NextRequest;
  userId: string;
}): Promise<{ credentialId: string; trustedDeviceId: string } | null> {
  if (!ENABLE_DEVICE_TOTP_AUTH) return null;
  const scopedName = getDeviceCookieName(params.userId);
  const rawToken = params.req.cookies.get(scopedName)?.value || params.req.cookies.get("aven_device")?.value || "";
  if (!rawToken) return null;

  try {
    const res = await query(
      `SELECT udc.id AS credential_id, td.id AS trusted_device_id, td.approval_status, td.expires_at
       FROM trusted_devices td
       JOIN user_device_credentials udc
         ON udc.trusted_device_id = td.id
        AND udc.user_id = td.user_id
        AND udc.revoked_at IS NULL
       WHERE td.user_id = $1
         AND td.device_token_hash = $2
         AND td.approval_status = 'Approved'
         AND (td.expires_at IS NULL OR td.expires_at > NOW())
       ORDER BY udc.created_at DESC
       LIMIT 1`,
      [params.userId, hashToken(rawToken)]
    );
    const row = res?.rows[0];
    if (!row) return null;
    return {
      credentialId: String(row.credential_id),
      trustedDeviceId: String(row.trusted_device_id),
    };
  } catch {
    // Table not migrated yet (before 016): cleanly unavailable
    return null;
  }
}

export async function issueDeviceTotpChallenge(params: {
  req: NextRequest;
  userId: string;
  email: string;
  credentialId: string;
  trustedDeviceId: string;
  bindingCookie: string;
  ip: string;
}): Promise<
  | {
      challengeToken: string;
      challenge: string;
      credentialId: string;
      canonicalPayload: string;
    }
  | { rateLimited: true; error: string }
> {
  const cfg = getWebAuthnConfig(params.req);
  const ua = params.req.headers.get("user-agent") || "";
  const contextHash = computeWebAuthnContextHash({
    bindingToken: params.bindingCookie,
    rpID: cfg.rpID,
    expectedOrigin: cfg.expectedOrigin,
    userAgent: ua,
  });

  const challenge = crypto.randomBytes(32).toString("base64url");
  const challengeToken = crypto.randomBytes(32).toString("hex");
  const id = "dchal_" + crypto.randomBytes(12).toString("hex");
  const expiresAt = new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString();

  const cte = await query(
    `WITH pruned AS (
       DELETE FROM auth_challenges
       WHERE purpose = 'device_totp_auth' AND expires_at < NOW() - INTERVAL '5 minutes'
     ),
     cnt AS (
       SELECT COUNT(*)::int AS pending_cnt
       FROM auth_challenges
       WHERE purpose = 'device_totp_auth' AND consumed = false AND expires_at > NOW() AND user_id = $9
     ),
     ins AS (
       INSERT INTO auth_challenges (id, user_id, purpose, challenge_token_hash, challenge_b64url, rp_id, expected_origin, context_hash, ip_approx, metadata, expires_at)
       SELECT $1::text, $2::text, 'device_totp_auth', $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $10::jsonb, $11::timestamptz
       FROM cnt
       WHERE cnt.pending_cnt < $12::int
       RETURNING id
     )
     SELECT (SELECT id FROM ins) AS inserted_id`,
    [
      id,
      params.userId,
      hashToken(challengeToken),
      challenge,
      cfg.rpID,
      cfg.expectedOrigin,
      contextHash,
      params.ip,
      params.userId,
      JSON.stringify({
        credentialId: params.credentialId,
        trustedDeviceId: params.trustedDeviceId,
        email: params.email,
      }),
      expiresAt,
      WEBAUTHN_MAX_PENDING_CHALLENGES,
    ]
  );

  if (!cte?.rows[0]?.inserted_id) {
    return { rateLimited: true, error: "Too many pending device verification prompts. Try again shortly." };
  }

  return {
    challengeToken,
    challenge,
    credentialId: params.credentialId,
    canonicalPayload: buildDeviceChallengeCanonicalPayload({
      challenge,
      credentialId: params.credentialId,
      rpId: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
    }),
  };
}

export async function verifyDeviceTotpChallengeAndConsume(params: {
  req: NextRequest;
  challengeToken: string;
  credentialId: string;
  signatureB64: string;
  totpCode: string;
  ip: string;
  decryptSecretFn: (enc: string) => string;
}): Promise<
  | { ok: true; userRow: any; trustedDeviceId: string; credentialId: string }
  | { ok: false; status: number; code: string; error: string }
> {
  if (!ENABLE_DEVICE_TOTP_AUTH) {
    return { ok: false, status: 403, code: "DISABLED", error: "Device key authentication is disabled." };
  }

  const bindingCookie = params.req.cookies.get("aven_wa_ctx")?.value || "";
  if (!bindingCookie || !params.challengeToken || !params.credentialId || !params.signatureB64 || !params.totpCode) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_REQUEST",
      error: "Challenge token, device signature, and authenticator code are required.",
    };
  }

  const rateRes = await checkWebAuthnRateLimitsBatch([{ key: `devtotp_ip:${params.ip}`, maxAttempts: 25 }]);
  if (!rateRes.allowed) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      error: `Too many authentication attempts. Try again in ${rateRes.waitSeconds || 60}s.`,
    };
  }

  const cfg = getWebAuthnConfig(params.req);
  const ua = params.req.headers.get("user-agent") || "";
  const contextHash = computeWebAuthnContextHash({
    bindingToken: bindingCookie,
    rpID: cfg.rpID,
    expectedOrigin: cfg.expectedOrigin,
    userAgent: ua,
  });

  // Atomically consume single-use server challenge
  const chalRes = await query(
    `UPDATE auth_challenges
     SET consumed = true
     WHERE challenge_token_hash = $1
       AND purpose = 'device_totp_auth'
       AND context_hash = $2
       AND consumed = false
       AND expires_at > NOW()
     RETURNING id, user_id, challenge_b64url, rp_id, expected_origin, metadata`,
    [hashToken(params.challengeToken), contextHash]
  );

  const chal = chalRes?.rows[0];
  if (!chal) {
    await recordWebAuthnVerifiedFailure({ key: `devtotp_ip:${params.ip}`, maxAttempts: 25, ip: params.ip, isIpBucket: true });
    return { ok: false, status: 401, code: "CHALLENGE_EXPIRED", error: "Authentication challenge expired or invalid. Please retry." };
  }

  const meta = chal.metadata || {};
  if (String(meta.credentialId || "") !== params.credentialId) {
    return { ok: false, status: 401, code: "CREDENTIAL_MISMATCH", error: "Device credential mismatch." };
  }

  // Re-fetch user + role + permissions + device + cryptographic key
  const uRes = await query(
    `SELECT u.*, r.slug AS role_slug, r.permissions AS role_permissions, r.workspace_label
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1
     LIMIT 1`,
    [chal.user_id]
  );
  const userRow = uRes?.rows[0];
  if (!userRow) {
    return { ok: false, status: 401, code: "USER_NOT_FOUND", error: "Account not found." };
  }

  const elig = isDeviceTotpEligibleAccount(userRow);
  if (!elig.eligible) {
    return { ok: false, status: 403, code: "INELIGIBLE_ROLE", error: elig.reason || "Account ineligible for device+TOTP sign-in." };
  }

  const scopedName = getDeviceCookieName(userRow.id);
  const rawDeviceCookie = params.req.cookies.get(scopedName)?.value || params.req.cookies.get("aven_device")?.value || "";
  if (!rawDeviceCookie) {
    return { ok: false, status: 403, code: "DEVICE_REQUIRED", error: "Approved device identity cookie missing." };
  }

  const credRes = await query(
    `SELECT udc.id, udc.public_key_spki, udc.trusted_device_id, td.approval_status, td.expires_at
     FROM user_device_credentials udc
     JOIN trusted_devices td ON td.id = udc.trusted_device_id AND td.user_id = udc.user_id
     WHERE udc.id = $1
       AND udc.user_id = $2
       AND udc.trusted_device_id = $3
       AND td.device_token_hash = $4
       AND udc.revoked_at IS NULL
     LIMIT 1`,
    [params.credentialId, userRow.id, String(meta.trustedDeviceId || ""), hashToken(rawDeviceCookie)]
  );
  const cred = credRes?.rows[0];
  if (!cred || cred.approval_status !== "Approved" || (cred.expires_at && new Date(cred.expires_at).getTime() <= Date.now())) {
    return {
      ok: false,
      status: 403,
      code: "DEVICE_NOT_APPROVED",
      error: "This device credential is revoked, expired, or awaiting Administrator approval.",
    };
  }

  // Per-account throttle check
  const acctRate = await checkWebAuthnRateLimitsBatch([{ key: `devtotp_acct:${userRow.email.toLowerCase()}`, maxAttempts: 5 }]);
  if (!acctRate.allowed) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      error: `Too many verification attempts. Try again in ${acctRate.waitSeconds || 60}s.`,
    };
  }

  // Verify ECDSA P-256 SHA-256 signature (IEEE P1363 format from WebCrypto)
  const parsedPub = normalizeSpkiPem(cred.public_key_spki);
  if ("error" in parsedPub) {
    return { ok: false, status: 403, code: "INVALID_KEY", error: "Stored device key is invalid." };
  }

  const canonicalPayload = buildDeviceChallengeCanonicalPayload({
    challenge: chal.challenge_b64url,
    credentialId: cred.id,
    rpId: chal.rp_id,
    expectedOrigin: chal.expected_origin,
  });

  let sigOk = false;
  try {
    const sigBuf = Buffer.from(params.signatureB64, "base64");
    sigOk = crypto.verify(
      "sha256",
      Buffer.from(canonicalPayload, "utf8"),
      { key: parsedPub.keyObject, dsaEncoding: "ieee-p1363" },
      sigBuf
    );
  } catch {
    sigOk = false;
  }

  if (!sigOk) {
    await recordWebAuthnVerifiedFailure({
      key: `devtotp_acct:${userRow.email.toLowerCase()}`,
      maxAttempts: 5,
      actorEmail: userRow.email,
      ip: params.ip,
    });
    return { ok: false, status: 401, code: "INVALID_DEVICE_SIGNATURE", error: "Cryptographic device signature verification failed." };
  }

  // Verify 6-digit TOTP + atomic anti-replay
  let secret = "";
  try {
    secret = params.decryptSecretFn(userRow.mfa_secret_enc);
  } catch {
    secret = "";
  }
  if (!secret) {
    return { ok: false, status: 500, code: "MFA_UNAVAILABLE", error: "MFA secret unavailable." };
  }

  const totpRes = verifyTotpCode(secret, params.totpCode, userRow.mfa_last_used_step);
  if (!totpRes.valid || totpRes.matchedStep === undefined) {
    await recordWebAuthnVerifiedFailure({
      key: `devtotp_acct:${userRow.email.toLowerCase()}`,
      maxAttempts: 5,
      actorEmail: userRow.email,
      ip: params.ip,
    });
    return { ok: false, status: 401, code: "INVALID_TOTP", error: "Invalid or already-used 6-digit Authenticator Code." };
  }

  const stepUpd = await query(
    `UPDATE users
     SET mfa_last_used_step = $1, updated_at = NOW()
     WHERE id = $2 AND COALESCE(mfa_last_used_step, -1) < $1
     RETURNING id`,
    [totpRes.matchedStep, userRow.id]
  );
  if (!stepUpd || stepUpd.rows.length === 0) {
    return { ok: false, status: 401, code: "TOTP_REPLAY", error: "This Authenticator Code was already used. Wait for the next code." };
  }

  await query(`UPDATE user_device_credentials SET last_used_at = CURRENT_TIMESTAMP WHERE id = $1`, [cred.id]).catch(() => {});
  await query(`UPDATE trusted_devices SET last_activity_at = CURRENT_TIMESTAMP, ip_approx = $1 WHERE id = $2`, [params.ip, cred.trusted_device_id]).catch(() => {});
  await resetWebAuthnShortWindow(`devtotp_acct:${userRow.email.toLowerCase()}`);

  return { ok: true, userRow, trustedDeviceId: cred.trusted_device_id, credentialId: cred.id };
}
