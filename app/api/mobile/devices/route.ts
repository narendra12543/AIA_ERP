import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import {
  authenticateRequest,
  checkOriginCsrf,
  createSecurityAlert,
  extractTrustedIp,
  hashToken,
  logAudit,
  revokeAllUserSessions,
  revokeDeviceSessions,
  revokeSession,
  verifyStepUpAuthorization,
} from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getDeviceCookieName } from "@/lib/device-trust";
import {
  ensureMobilePlatformSchema,
  extractMobileClientMeta,
  getMobileSecurityPolicy,
  issueMobileRefreshToken,
  revokeDevicePushTokens,
  rotateMobileRefreshToken,
  validateClientPolicyBeforeAuth,
} from "@/lib/mobile-platform";
import { validateSpkiForEnrollment } from "@/lib/device-credential";

export const dynamic = "force-dynamic";

const ADMIN_STEP_UP_ACTIONS = new Set([
  "approve_device",
  "reject_device",
  "reactivate_device",
  "suspend_device",
  "deactivate_device",
  "revoke_device",
  "block_device",
  "force_logout_device",
  "revoke_session",
  "revoke_user_sessions",
  "update_policy",
]);

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  await initDb();
  await ensureMobilePlatformSchema();
  const canAdmin =
    hasPermission(auth.user, "security.manage") ||
    hasPermission(auth.user, "users.manage");
  const view = (req.nextUrl.searchParams.get("view") || "self").toLowerCase();
  const policy = await getMobileSecurityPolicy();

  if (view === "admin") {
    if (!canAdmin) {
      return NextResponse.json({ error: "Forbidden: Security management permission required." }, { status: 403 });
    }
    const [devicesRes, sessionsRes, dlAuthRes, alertsRes] = await Promise.all([
      query(
        `SELECT td.*, u.name AS user_name, u.email AS user_email, u.role AS user_role,
                u.department_id, ep.employee_id, d.name AS dept_name,
                (
                  SELECT COUNT(*)::int FROM sessions s
                  WHERE s.device_id = td.id AND s.expires_at > NOW()
                ) AS active_session_count,
                (
                  SELECT COUNT(*)::int FROM mobile_push_tokens mpt
                  WHERE mpt.device_id = td.id AND mpt.is_active = true
                ) AS active_push_count
         FROM trusted_devices td
         JOIN users u ON u.id = td.user_id
         LEFT JOIN employee_profiles ep ON ep.user_id = u.id
         LEFT JOIN departments d ON d.id = u.department_id
         ORDER BY CASE WHEN td.approval_status = 'Pending Approval' THEN 0 ELSE 1 END,
                  td.last_activity_at DESC
         LIMIT 300`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT s.id, s.user_id, s.device_id, s.client_platform, s.app_version, s.ip_approx,
                s.auth_method, s.created_at, s.expires_at, s.last_activity_at,
                (s.token = $1) AS is_current
         FROM sessions s
         WHERE s.expires_at > NOW()
         ORDER BY s.last_activity_at DESC
         LIMIT 300`,
        [auth.user.token]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT user_id, platform, status, expires_at, download_count, last_downloaded_at
         FROM mobile_download_authorizations`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, severity, category, title, message, actor_email, target_ref, created_at
         FROM security_alerts
         WHERE category IN ('device_approval', 'device_limit_exceeded', 'refresh_replay', 'mobile_security')
         ORDER BY created_at DESC
         LIMIT 30`,
        []
      ).catch(() => ({ rows: [] })),
    ]);

    const stepUpValid = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);

    return NextResponse.json({
      policy,
      devices: devicesRes?.rows || [],
      sessions: sessionsRes?.rows || [],
      downloadAuthorizations: dlAuthRes?.rows || [],
      alerts: alertsRes?.rows || [],
      currentDeviceId: auth.user.deviceId || null,
      stepUpValid,
    });
  }

  const [selfDevices, selfSessions] = await Promise.all([
    query(
      `SELECT id, device_name, browser, os, platform, device_model, device_manufacturer,
              os_version, app_version, build_number, approval_status, attestation_type,
              approved_at, first_login_at, last_activity_at, expires_at, deactivated_at, suspended_reason
       FROM trusted_devices
       WHERE user_id = $1
       ORDER BY last_activity_at DESC`,
      [auth.user.userId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, device_id, client_platform, app_version, ip_approx, auth_method,
              created_at, expires_at, last_activity_at, (token = $2) AS is_current
       FROM sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY last_activity_at DESC`,
      [auth.user.userId, auth.user.token]
    ).catch(() => ({ rows: [] })),
  ]);

  return NextResponse.json({
    policy,
    devices: selfDevices?.rows || [],
    sessions: selfSessions?.rows || [],
    currentDeviceId: auth.user.deviceId || null,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden CSRF origin." }, { status: 403 });
  }

  await initDb();
  await ensureMobilePlatformSchema();
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const ip = extractTrustedIp(req);
  const ua = req.headers.get("user-agent") || "";

  // Refresh-token rotation does NOT require valid non-expired short session cookie
  if (action === "refresh_session") {
    const rawRefreshToken = String(body.refreshToken || "").trim();
    if (!rawRefreshToken) {
      return NextResponse.json({ error: "refreshToken is required." }, { status: 400 });
    }
    const meta = extractMobileClientMeta(req, body);
    if (meta.platform !== "android" && meta.platform !== "ios") {
      return NextResponse.json(
        { error: "Browser/web sessions cannot use mobile refresh-token rotation.", code: "BROWSER_SESSION_NOT_ELIGIBLE" },
        { status: 403 }
      );
    }
    const pol = await validateClientPolicyBeforeAuth(meta);
    if (!pol.allowed) {
      return NextResponse.json({ error: pol.error, code: pol.code }, { status: pol.status || 403 });
    }
    const rot = await rotateMobileRefreshToken({
      rawRefreshToken,
      userAgent: ua,
      ipApprox: ip,
      expectedPlatform: meta.platform,
    });
    if (!rot.ok) {
      const fail = rot as { status?: number; code?: string; error?: string };
      return NextResponse.json(
        { error: fail.error || "Refresh rejected.", code: fail.code || "REFRESH_FAILED" },
        { status: fail.status || 401 }
      );
    }
    const res = NextResponse.json({
      success: true,
      session: {
        token: rot.sessionToken,
        expiresAt: rot.sessionExpiresAt,
      },
      refreshToken: rot.refreshToken,
      refreshExpiresAt: rot.refreshExpiresAt,
      deviceId: rot.deviceId,
    });
    res.cookies.set("aven_session", rot.sessionToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      expires: new Date(rot.sessionExpiresAt),
    });
    return res;
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Complete onboarding/password change first." }, { status: 403 });
  }

  const buildNativeChallengePayload = (opts: {
    purpose: "native_device_bind" | "native_device_auth";
    challenge: string;
    userId: string;
    deviceId: string;
    platform: string;
  }) => `${opts.purpose}-v1:${opts.challenge}:${opts.userId}:${opts.deviceId}:${opts.platform}`;

  const resolveApprovedNativeDevice = async (meta: ReturnType<typeof extractMobileClientMeta>) => {
    if (meta.platform !== "android" && meta.platform !== "ios") {
      return {
        ok: false as const,
        response: NextResponse.json(
          { error: "Ordinary web browser sessions cannot access native mobile cryptographic flows.", code: "BROWSER_SESSION_NOT_ELIGIBLE" },
          { status: 403 }
        ),
      };
    }
    let deviceId = auth.user.deviceId || null;
    if (!deviceId) {
      const cookieToken = req.cookies.get(getDeviceCookieName(auth.user.userId))?.value || "";
      if (cookieToken) {
        const dr = await query(
          `SELECT id FROM trusted_devices WHERE user_id = $1 AND device_token_hash = $2 LIMIT 1`,
          [auth.user.userId, hashToken(cookieToken)]
        ).catch(() => null);
        deviceId = dr?.rows?.[0]?.id || null;
      }
    }
    if (!deviceId) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { error: "Current session is not bound to a registered device record." },
          { status: 400 }
        ),
      };
    }
    const devRes = await query(
      `SELECT id, platform, approval_status FROM trusted_devices WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [deviceId, auth.user.userId]
    );
    const dev = devRes?.rows?.[0];
    if (!dev || dev.approval_status !== "Approved") {
      return {
        ok: false as const,
        response: NextResponse.json(
          {
            error: "Device is not currently approved for native binding.",
            code: "DEVICE_PENDING_APPROVAL",
            approvalStatus: dev?.approval_status || "Pending Approval",
          },
          { status: 403 }
        ),
      };
    }
    if (dev.platform !== meta.platform) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { error: "Registered browser device cannot be escalated to a native mobile session.", code: "BROWSER_SESSION_NOT_ELIGIBLE" },
          { status: 403 }
        ),
      };
    }
    return { ok: true as const, deviceId, dev };
  };

  if (action === "challenge") {
    const meta = extractMobileClientMeta(req, body);
    const pol = await validateClientPolicyBeforeAuth(meta);
    if (!pol.allowed) {
      return NextResponse.json({ error: pol.error, code: pol.code }, { status: pol.status || 403 });
    }
    const devCheck = await resolveApprovedNativeDevice(meta);
    if (!devCheck.ok) return devCheck.response;

    const purpose = body.purpose === "auth" ? "native_device_auth" : "native_device_bind";
    const challenge = crypto.randomBytes(32).toString("base64url");
    const challengeToken = crypto.randomBytes(32).toString("hex");
    const chalId = `mchal_${crypto.randomBytes(10).toString("hex")}`;
    const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const hostOrigin = req.nextUrl?.origin || "https://aven360.avenautomation.in";
    const rpId = req.nextUrl?.hostname || "aven360.avenautomation.in";

    const ins = await query(
      `WITH pruned AS (
         DELETE FROM auth_challenges
         WHERE purpose IN ('native_device_bind', 'native_device_auth') AND expires_at < NOW() - INTERVAL '5 minutes'
       ),
       cnt AS (
         SELECT COUNT(*)::int AS pending_cnt
         FROM auth_challenges
         WHERE purpose = $2 AND consumed = false AND expires_at > NOW() AND user_id = $3
       )
       INSERT INTO auth_challenges (
         id, user_id, purpose, challenge_token_hash, challenge_b64url,
         rp_id, expected_origin, context_hash, ip_approx, metadata, expires_at
       )
       SELECT $1::text, $3::text, $2::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::jsonb, $11::timestamptz
       FROM cnt
       WHERE cnt.pending_cnt < 10
       RETURNING id`,
      [
        chalId,
        purpose,
        auth.user.userId,
        hashToken(challengeToken),
        challenge,
        rpId,
        hostOrigin,
        hashToken(`${auth.user.id}:${devCheck.deviceId}:${meta.platform}`),
        ip,
        JSON.stringify({ deviceId: devCheck.deviceId, platform: meta.platform, installId: meta.installId || "" }),
        expiresAt,
      ]
    );
    if (!ins?.rows?.[0]?.id) {
      return NextResponse.json({ error: "Too many pending device challenges. Retry shortly." }, { status: 429 });
    }
    const canonicalPayload = buildNativeChallengePayload({
      purpose,
      challenge,
      userId: auth.user.userId,
      deviceId: devCheck.deviceId,
      platform: meta.platform,
    });
    return NextResponse.json({
      success: true,
      purpose,
      challengeToken,
      challenge,
      canonicalPayload,
      expiresAt,
      deviceId: devCheck.deviceId,
    });
  }

  // Register native cryptographic identity (Android Keystore / iOS Keychain) + issue rotating refresh token
  if (action === "register_native_device") {
    const meta = extractMobileClientMeta(req, body);
    const pol = await validateClientPolicyBeforeAuth(meta);
    if (!pol.allowed) {
      return NextResponse.json({ error: pol.error, code: pol.code }, { status: pol.status || 403 });
    }
    const devCheck = await resolveApprovedNativeDevice(meta);
    if (!devCheck.ok) return devCheck.response;
    const { deviceId } = devCheck;

    const publicKeySpkiB64 = String(body.publicKeySpkiB64 || "").trim();
    const challengeToken = String(body.challengeToken || "").trim();
    const signatureB64 = String(body.signatureB64 || "").trim();
    if (!publicKeySpkiB64 || !challengeToken || !signatureB64) {
      return NextResponse.json(
        {
          error: "Cryptographic device public key, challengeToken, and ECDSA proof signature are required.",
          code: "DEVICE_CHALLENGE_REQUIRED",
        },
        { status: 400 }
      );
    }

    const parsed = await validateSpkiForEnrollment(publicKeySpkiB64);
    if (!parsed.ok) {
      const fail = parsed as { error?: string };
      return NextResponse.json({ error: fail.error || "Invalid device public key." }, { status: 400 });
    }
    const keyInfo = { keyObject: parsed.keyObject, fingerprint: parsed.fingerprint };

    const chalRes = await query(
      `UPDATE auth_challenges
       SET consumed = true
       WHERE challenge_token_hash = $1
         AND user_id = $2
         AND purpose = 'native_device_bind'
         AND context_hash = $3
         AND consumed = false
         AND expires_at > NOW()
       RETURNING challenge_b64url`,
      [hashToken(challengeToken), auth.user.userId, hashToken(`${auth.user.id}:${deviceId}:${meta.platform}`)]
    );
    const chal = chalRes?.rows?.[0];
    if (!chal) {
      return NextResponse.json(
        { error: "Device binding challenge is missing, expired, or already consumed.", code: "CHALLENGE_EXPIRED" },
        { status: 401 }
      );
    }

    const expectedPayload = buildNativeChallengePayload({
      purpose: "native_device_bind",
      challenge: chal.challenge_b64url,
      userId: auth.user.userId,
      deviceId,
      platform: meta.platform,
    });
    let sigValid = false;
    try {
      sigValid = crypto.verify(
        "sha256",
        Buffer.from(expectedPayload, "utf8"),
        keyInfo.keyObject,
        Buffer.from(signatureB64, "base64")
      );
    } catch {
      sigValid = false;
    }
    if (!sigValid) {
      return NextResponse.json(
        { error: "Invalid ECDSA P-256 hardware proof-of-possession signature.", code: "INVALID_DEVICE_SIGNATURE" },
        { status: 401 }
      );
    }

    await query(
      `UPDATE trusted_devices
       SET platform = $1,
           device_model = COALESCE(NULLIF($2, ''), device_model),
           device_manufacturer = COALESCE(NULLIF($3, ''), device_manufacturer),
           os_version = COALESCE(NULLIF($4, ''), os_version),
           app_version = COALESCE(NULLIF($5, ''), app_version),
           build_number = COALESCE($6, build_number),
           install_id = COALESCE(NULLIF($7, ''), install_id),
           attestation_type = $8,
           risk_flags = $9::jsonb,
           last_activity_at = CURRENT_TIMESTAMP
       WHERE id = $10`,
      [
        meta.platform,
        meta.deviceModel,
        meta.deviceManufacturer,
        meta.osVersion,
        meta.appVersion,
        meta.buildNumber,
        meta.installId || "",
        meta.attestationType,
        JSON.stringify(meta.riskFlags || {}),
        deviceId,
      ]
    ).catch(() => {});

    const cleanSpki = publicKeySpkiB64.replace(/\s+/g, "");
    const existingCred = await query(
      `SELECT id FROM user_device_credentials
       WHERE user_id = $1 AND trusted_device_id = $2 AND key_fingerprint = $3 AND revoked_at IS NULL
       LIMIT 1`,
      [auth.user.userId, deviceId, keyInfo.fingerprint]
    ).catch(() => null);

    let credentialId: string | null = existingCred?.rows?.[0]?.id || null;
    if (!credentialId) {
      credentialId = `mkey_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      await query(
        `UPDATE user_device_credentials
         SET revoked_at = CURRENT_TIMESTAMP
         WHERE user_id = $1 AND trusted_device_id = $2 AND revoked_at IS NULL`,
        [auth.user.userId, deviceId]
      ).catch(() => {});
      await query(
        `INSERT INTO user_device_credentials (
           id, user_id, trusted_device_id, credential_label, public_key_spki, key_fingerprint
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          credentialId,
          auth.user.userId,
          deviceId,
          `${meta.deviceManufacturer} ${meta.deviceModel}`.trim() || "Native Mobile Key",
          cleanSpki,
          keyInfo.fingerprint,
        ]
      );
    }

    const rotated = await issueMobileRefreshToken({
      sessionId: auth.user.id,
      deviceId,
    });

    await logAudit(
      auth.user.userId,
      "MOBILE_DEVICE_REGISTERED",
      { deviceId, platform: meta.platform, model: meta.deviceModel, credentialId, fingerprint: keyInfo.fingerprint },
      { actorName: auth.user.name, module: "security", recordRef: deviceId, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      success: true,
      deviceId,
      credentialId,
      keyFingerprint: keyInfo.fingerprint,
      refreshToken: rotated?.refreshToken || null,
      refreshExpiresAt: rotated?.refreshExpiresAt || null,
    });
  }

  if (action === "verify_challenge") {
    const meta = extractMobileClientMeta(req, body);
    const pol = await validateClientPolicyBeforeAuth(meta);
    if (!pol.allowed) {
      return NextResponse.json({ error: pol.error, code: pol.code }, { status: pol.status || 403 });
    }
    const devCheck = await resolveApprovedNativeDevice(meta);
    if (!devCheck.ok) return devCheck.response;
    const { deviceId } = devCheck;

    const challengeToken = String(body.challengeToken || "").trim();
    const signatureB64 = String(body.signatureB64 || "").trim();
    if (!challengeToken || !signatureB64) {
      return NextResponse.json({ error: "challengeToken and signatureB64 are required." }, { status: 400 });
    }

    const chalRes = await query(
      `UPDATE auth_challenges
       SET consumed = true
       WHERE challenge_token_hash = $1
         AND user_id = $2
         AND purpose = 'native_device_auth'
         AND context_hash = $3
         AND consumed = false
         AND expires_at > NOW()
       RETURNING challenge_b64url`,
      [hashToken(challengeToken), auth.user.userId, hashToken(`${auth.user.id}:${deviceId}:${meta.platform}`)]
    );
    const chal = chalRes?.rows?.[0];
    if (!chal) {
      return NextResponse.json({ error: "Challenge expired or invalid.", code: "CHALLENGE_EXPIRED" }, { status: 401 });
    }

    const credRes = await query(
      `SELECT id, public_key_spki FROM user_device_credentials
       WHERE user_id = $1 AND trusted_device_id = $2 AND revoked_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [auth.user.userId, deviceId]
    );
    const cred = credRes?.rows?.[0];
    if (!cred) {
      return NextResponse.json({ error: "No active cryptographic credential for this device.", code: "CREDENTIAL_MISSING" }, { status: 403 });
    }

    const parsed = await validateSpkiForEnrollment(String(cred.public_key_spki));
    if (!parsed.ok) {
      return NextResponse.json({ error: "Stored device key corrupted.", code: "CREDENTIAL_INVALID" }, { status: 403 });
    }

    const expectedPayload = buildNativeChallengePayload({
      purpose: "native_device_auth",
      challenge: chal.challenge_b64url,
      userId: auth.user.userId,
      deviceId,
      platform: meta.platform,
    });
    let sigValid = false;
    try {
      sigValid = crypto.verify(
        "sha256",
        Buffer.from(expectedPayload, "utf8"),
        parsed.keyObject,
        Buffer.from(signatureB64, "base64")
      );
    } catch {
      sigValid = false;
    }
    if (!sigValid) {
      return NextResponse.json({ error: "Invalid cryptographic device signature.", code: "INVALID_DEVICE_SIGNATURE" }, { status: 401 });
    }

    await query(`UPDATE user_device_credentials SET last_used_at = CURRENT_TIMESTAMP WHERE id = $1`, [cred.id]).catch(() => {});
    return NextResponse.json({ verified: true, deviceId, credentialId: cred.id });
  }

  // Self-revocation of own session or own device
  if (action === "revoke_own_session") {
    const sessionId = String(body.sessionId || "").trim();
    if (!sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
    const sRes = await query(`SELECT token FROM sessions WHERE id = $1 AND user_id = $2 LIMIT 1`, [
      sessionId,
      auth.user.userId,
    ]);
    if (!sRes?.rows?.[0]?.token) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    await revokeSession(sRes.rows[0].token);
    return NextResponse.json({ success: true });
  }

  if (action === "revoke_own_device") {
    const deviceId = String(body.deviceId || "").trim();
    if (!deviceId) return NextResponse.json({ error: "deviceId is required." }, { status: 400 });
    if (deviceId === auth.user.deviceId) {
      return NextResponse.json({ error: "Sign out normally instead of deactivating your current active session device." }, { status: 400 });
    }
    const own = await query(`SELECT id FROM trusted_devices WHERE id = $1 AND user_id = $2 LIMIT 1`, [
      deviceId,
      auth.user.userId,
    ]);
    if (!own?.rows?.[0]) return NextResponse.json({ error: "Device not found." }, { status: 404 });
    await query(
      `UPDATE trusted_devices
       SET approval_status = 'Deactivated', deactivated_at = CURRENT_TIMESTAMP, deactivated_by = $1
       WHERE id = $2`,
      [auth.user.email, deviceId]
    );
    await revokeDeviceSessions(deviceId);
    await revokeDevicePushTokens(deviceId);
    return NextResponse.json({ success: true });
  }

  // Administrator device governance actions
  const canAdmin =
    hasPermission(auth.user, "security.manage") ||
    hasPermission(auth.user, "users.manage");
  if (!canAdmin) {
    return NextResponse.json({ error: "Forbidden: Security management permission required." }, { status: 403 });
  }

  if (ADMIN_STEP_UP_ACTIONS.has(action)) {
    const stepOk = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
    if (!stepOk) {
      return NextResponse.json(
        { error: "Fresh strong verification required for sensitive device management actions.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }
  }

  if (
    [
      "approve_device",
      "reject_device",
      "suspend_device",
      "deactivate_device",
      "reactivate_device",
      "revoke_device",
      "block_device",
    ].includes(action)
  ) {
    const deviceId = String(body.deviceId || "").trim();
    const reason = String(body.reason || "").trim().slice(0, 300);
    if (!deviceId) return NextResponse.json({ error: "deviceId is required." }, { status: 400 });

    const isEnabling = action === "approve_device" || action === "reactivate_device";
    if (!isEnabling && auth.user.deviceId && deviceId === auth.user.deviceId) {
      return NextResponse.json(
        { error: "Self-lockout protection: You cannot suspend or deactivate your own currently active Administrator device." },
        { status: 400 }
      );
    }

    const statusMap: Record<string, string> = {
      approve_device: "Approved",
      reactivate_device: "Approved",
      reject_device: "Rejected",
      suspend_device: "Suspended",
      deactivate_device: "Deactivated",
      revoke_device: "Revoked",
      block_device: "Blocked",
    };
    const nextStatus = statusMap[action];

    const isDeactivating = ["Deactivated", "Revoked", "Blocked", "Rejected"].includes(nextStatus);
    const isSuspending = nextStatus === "Suspended";
    const dRes = await query(
      `UPDATE trusted_devices
       SET approval_status = $1::varchar,
           approved_by = CASE WHEN $4::boolean THEN $2::varchar ELSE approved_by END,
           approved_at = CASE WHEN $4::boolean THEN CURRENT_TIMESTAMP ELSE approved_at END,
           expires_at = CASE
             WHEN $4::boolean THEN COALESCE(expires_at, CURRENT_TIMESTAMP + INTERVAL '90 days')
             ELSE expires_at
           END,
           suspended_reason = CASE WHEN $6::boolean THEN $5::text ELSE NULL END,
           deactivated_at = CASE WHEN $7::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
           deactivated_by = CASE WHEN $7::boolean THEN $2::varchar ELSE NULL END
       WHERE id = $3::varchar
       RETURNING user_id, device_name, platform`,
      [nextStatus, auth.user.email, deviceId, isEnabling, reason || "Suspended by Administrator", isSuspending, isDeactivating]
    );
    const updated = dRes?.rows?.[0];
    if (!updated) {
      return NextResponse.json({ error: "Device record not found." }, { status: 404 });
    }

    if (!isEnabling) {
      await query(
        `UPDATE user_device_credentials
         SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
         WHERE trusted_device_id = $1 AND revoked_at IS NULL`,
        [deviceId, auth.user.email]
      ).catch(() => {});
      await revokeDeviceSessions(deviceId);
      await revokeDevicePushTokens(deviceId);
      await createSecurityAlert({
        severity: nextStatus === "Deactivated" || nextStatus === "Blocked" ? "warning" : "info",
        category: "mobile_security",
        title: `Device ${nextStatus}`,
        message: `${auth.user.email} marked ${updated.device_name || deviceId} (${updated.platform || "device"}) as ${nextStatus}.`,
        actorEmail: auth.user.email,
        targetRef: deviceId,
      });
    }

    await logAudit(
      auth.user.userId,
      `MOBILE_DEVICE_${nextStatus.toUpperCase()}`,
      { deviceId, targetUserId: updated.user_id, reason },
      { actorName: auth.user.name, module: "security", recordRef: deviceId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, approvalStatus: nextStatus });
  }

  if (action === "force_logout_device") {
    const deviceId = String(body.deviceId || "").trim();
    if (!deviceId) return NextResponse.json({ error: "deviceId is required." }, { status: 400 });
    if (auth.user.deviceId && deviceId === auth.user.deviceId) {
      return NextResponse.json({ error: "Self-lockout protection: Cannot force-logout your active Administrator device." }, { status: 400 });
    }
    await revokeDeviceSessions(deviceId);
    await revokeDevicePushTokens(deviceId);
    await logAudit(
      auth.user.userId,
      "DEVICE_FORCE_LOGOUT",
      { deviceId },
      { actorName: auth.user.name, module: "security", recordRef: deviceId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  if (action === "revoke_session") {
    const sessionId = String(body.sessionId || "").trim();
    if (!sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
    const sRes = await query(`SELECT token FROM sessions WHERE id = $1 LIMIT 1`, [sessionId]);
    if (sRes?.rows?.[0]?.token) {
      if (sRes.rows[0].token === auth.user.token) {
        return NextResponse.json({ error: "Cannot force-revoke your own current Administrator session." }, { status: 400 });
      }
      await revokeSession(sRes.rows[0].token);
    }
    return NextResponse.json({ success: true });
  }

  if (action === "revoke_user_sessions") {
    const targetUserId = String(body.userId || "").trim();
    if (!targetUserId) return NextResponse.json({ error: "userId is required." }, { status: 400 });
    if (targetUserId === auth.user.userId) {
      return NextResponse.json({ error: "Self-lockout protection: Use personal security settings to close other sessions." }, { status: 400 });
    }
    await revokeAllUserSessions(targetUserId);
    await logAudit(
      auth.user.userId,
      "ADMIN_USER_ALL_SESSIONS_REVOKED",
      { targetUserId },
      { actorName: auth.user.name, module: "security", recordRef: targetUserId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  if (action === "update_policy") {
    const maxRaw = body.maxDevicesPerUser;
    const maxDevices =
      maxRaw === null || maxRaw === "" || maxRaw === 0
        ? null
        : Math.max(1, Math.min(100, Number(maxRaw) || 5));
    const minAndroidBuild = Math.max(1, Number(body.minAndroidBuild || 1) || 1);
    const minIosBuild = Math.max(1, Number(body.minIosBuild || 1) || 1);
    const requireBiometric = body.requireBiometricLockNative !== false;
    const blockRooted = body.blockRootedDevices !== false;
    const allowPwa = body.allowIosPwa !== false;

    await query(
      `UPDATE mobile_security_policies
       SET max_devices_per_user = $1,
           min_android_build = $2,
           min_ios_build = $3,
           require_biometric_lock_native = $4,
           block_rooted_devices = $5,
           allow_ios_pwa = $6,
           updated_by = $7,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 'default'`,
      [maxDevices, minAndroidBuild, minIosBuild, requireBiometric, blockRooted, allowPwa, auth.user.email]
    );

    await logAudit(
      auth.user.userId,
      "MOBILE_SECURITY_POLICY_UPDATED",
      { maxDevices, minAndroidBuild, minIosBuild, requireBiometric, blockRooted, allowPwa },
      { actorName: auth.user.name, module: "security", recordRef: "default", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Unsupported mobile device action." }, { status: 400 });
}
