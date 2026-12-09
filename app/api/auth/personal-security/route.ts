import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import {
  authenticateRequest,
  extractTrustedIp,
  logAudit,
  revokeDeviceSessions,
  revokeOtherUserSessions,
  revokeSession,
  verifyPassword,
  verifyStepUpAuthorization,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { generateRecoveryCodes, hashRecoveryCode, verifyTotpCode } from "@/lib/totp";
import { isPrivilegedAccount } from "@/lib/webauthn";

export const dynamic = "force-dynamic";

const STEP_UP_PURPOSES = ["passkey_enroll", "verify_credential", "security_admin", "sensitive_op"];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;

    const [uRes, sessionsRes, devicesRes, profileMetaRes, selfActivityRes] = await Promise.all([
      query(
        `SELECT u.id, u.email, u.name, u.role, u.status, u.approval_status, u.department_id,
                u.permissions, r.name AS custom_role_name,
                r.slug AS role_slug, r.permissions AS role_permissions,
                u.mfa_enabled, u.mfa_enrolled_at, u.mfa_recovery_hashes,
                u.passkey_first_enabled, u.passkey_enrolled_at, u.password_expires_at,
                d.name AS dept_name
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.id = $1 LIMIT 1`,
        [session.userId]
      ).catch(() =>
        query(
          `SELECT u.id, u.email, u.name, u.role, u.status, u.permissions, r.name AS custom_role_name,
                  r.slug AS role_slug, r.permissions AS role_permissions,
                  u.mfa_enabled, u.mfa_enrolled_at, u.mfa_recovery_hashes,
                  u.passkey_first_enabled, u.passkey_enrolled_at, u.password_expires_at
           FROM users u
           LEFT JOIN roles r ON r.id = u.role_id
           WHERE u.id = $1 LIMIT 1`,
          [session.userId]
        )
      ),
      query(
        `SELECT s.id, s.device_id, s.passkey_credential_id, s.auth_method,
                d.device_name, d.browser AS device_browser, d.os AS device_os,
                p.label AS passkey_label,
                s.ip_approx, s.user_agent, s.mfa_verified, s.device_verified,
                s.created_at, s.expires_at,
                (s.token = $2) AS is_current
         FROM sessions s
         LEFT JOIN trusted_devices d ON s.device_id = d.id AND d.user_id = s.user_id
         LEFT JOIN user_passkeys p ON p.credential_id = s.passkey_credential_id AND p.user_id = s.user_id
         WHERE s.user_id = $1 AND s.expires_at > NOW()
         ORDER BY s.created_at DESC
         LIMIT 50`,
        [session.userId, session.token]
      ).catch(() =>
        query(
          `SELECT s.id, s.device_id, d.device_name, d.browser AS device_browser, d.os AS device_os,
                  s.ip_approx, s.user_agent, s.mfa_verified, s.device_verified,
                  s.created_at, s.expires_at, (s.token = $2) AS is_current
           FROM sessions s
           LEFT JOIN trusted_devices d ON s.device_id = d.id AND d.user_id = s.user_id
           WHERE s.user_id = $1 AND s.expires_at > NOW()
           ORDER BY s.created_at DESC
           LIMIT 50`,
          [session.userId, session.token]
        ).catch(() => ({ rows: [] }))
      ),
      query(
        `SELECT id, device_name, browser, os, ip_approx, approval_status,
                approved_at, first_login_at, last_activity_at
         FROM trusted_devices
         WHERE user_id = $1
         ORDER BY last_activity_at DESC
         LIMIT 50`,
        [session.userId]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT employee_id, designation, department, employment_status
         FROM employee_profiles
         WHERE user_id = $1
         LIMIT 1`,
        [session.userId]
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, action, module, outcome, created_at
         FROM audit_logs
         WHERE user_id = $1 AND module IN ('auth', 'security')
         ORDER BY created_at DESC
         LIMIT 20`,
        [session.userId]
      ).catch(() => ({ rows: [] })),
    ]);

    const userRow = uRes?.rows[0];
    if (!userRow) {
      return NextResponse.json({ error: "User record not found." }, { status: 404 });
    }

    const empRow = profileMetaRes?.rows?.[0] || null;
    const recoveryHashes = Array.isArray(userRow.mfa_recovery_hashes) ? userRow.mfa_recovery_hashes : [];
    const stepUpValid = await verifyStepUpAuthorization(session, STEP_UP_PURPOSES);
    const privileged = isPrivilegedAccount({
      role: session.role,
      roleSlug: userRow.role_slug || session.roleSlug,
      permissions:
        Array.isArray(userRow.permissions) && userRow.permissions.length > 0
          ? userRow.permissions
          : session.permissions,
      rolePermissions: userRow.role_permissions,
    });

    return NextResponse.json({
      account: {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: userRow.custom_role_name || userRow.role,
        employeeId: empRow?.employee_id || null,
        department: empRow?.department || userRow.dept_name || null,
        designation: empRow?.designation || null,
        status: userRow.status || "active",
        approvalStatus: userRow.approval_status || "Approved",
        isPrivileged: privileged,
        mfaEnabled: Boolean(userRow.mfa_enabled),
        mfaEnrolledAt: userRow.mfa_enrolled_at || null,
        recoveryCodesRemaining: recoveryHashes.length,
        passkeyFirstEnabled: Boolean(userRow.passkey_first_enabled),
        passkeyEnrolledAt: userRow.passkey_enrolled_at || null,
        passwordExpiresAt: userRow.password_expires_at || null,
      },
      stepUpValid,
      sessions: sessionsRes?.rows || [],
      devices: devicesRes?.rows || [],
      activity: (selfActivityRes?.rows || []).map((a: any) => ({
        id: a.id,
        action: a.action,
        module: a.module,
        outcome: a.outcome,
        created_at: a.created_at,
      })),
    });
  } catch (err: any) {
    console.error("Personal security GET error:", err?.message || err);
    return NextResponse.json({ error: "Failed to load personal security settings." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;
    const ip = extractTrustedIp(req);
    const body = await req.json();
    const action = String(body.action || "");

    // Defense-in-depth: block any attempt to target another user via personal endpoint
    if (
      (body.userId && String(body.userId) !== session.userId) ||
      (body.targetUserId && String(body.targetUserId) !== session.userId)
    ) {
      await logAudit(
        session.userId,
        "PERSONAL_SECURITY_CROSS_USER_DENIED",
        { attemptedTarget: body.userId || body.targetUserId, action, ip },
        { actorName: session.name, module: "security", outcome: "FAILURE" }
      );
      return NextResponse.json({ error: "Personal security settings only manage your own account." }, { status: 403 });
    }

    if (action === "revoke_my_session") {
      const sessionId = String(body.sessionId || "").trim();
      if (!sessionId) {
        return NextResponse.json({ error: "Session ID is required." }, { status: 400 });
      }
      const sRes = await query(`SELECT id, user_id, token FROM sessions WHERE id = $1 LIMIT 1`, [sessionId]);
      const target = sRes?.rows[0];
      if (!target) {
        return NextResponse.json({ error: "Session not found." }, { status: 404 });
      }
      if (target.user_id !== session.userId) {
        await logAudit(
          session.userId,
          "PERSONAL_SESSION_REVOKE_DENIED",
          { targetSessionId: sessionId, ip },
          { actorName: session.name, module: "security", outcome: "FAILURE" }
        );
        return NextResponse.json({ error: "Forbidden: cannot revoke another user's session." }, { status: 403 });
      }
      await revokeSession(target.token);
      await logAudit(
        session.userId,
        "PERSONAL_SESSION_REVOKED",
        { sessionId, ip },
        { actorName: session.name, module: "security", outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true, revokedCurrent: target.token === session.token });
    }

    if (action === "revoke_other_sessions") {
      await revokeOtherUserSessions(session.userId, session.token);
      await logAudit(
        session.userId,
        "PERSONAL_OTHER_SESSIONS_REVOKED",
        { ip },
        { actorName: session.name, module: "security", outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true });
    }

    if (action === "revoke_my_device") {
      const deviceId = String(body.deviceId || "").trim();
      if (!deviceId) {
        return NextResponse.json({ error: "Device ID is required." }, { status: 400 });
      }
      const dRes = await query(
        `SELECT id, user_id, device_name FROM trusted_devices WHERE id = $1 LIMIT 1`,
        [deviceId]
      );
      const device = dRes?.rows[0];
      if (!device) {
        return NextResponse.json({ error: "Device not found." }, { status: 404 });
      }
      if (device.user_id !== session.userId) {
        await logAudit(
          session.userId,
          "PERSONAL_DEVICE_REVOKE_DENIED",
          { targetDeviceId: deviceId, ip },
          { actorName: session.name, module: "security", outcome: "FAILURE" }
        );
        return NextResponse.json({ error: "Forbidden: cannot revoke another user's device." }, { status: 403 });
      }

      const stepUpValid = await verifyStepUpAuthorization(session, STEP_UP_PURPOSES);
      if (!stepUpValid) {
        const currentPassword = String(body.currentPassword || "");
        if (!currentPassword) {
          return NextResponse.json(
            { error: "Step-up verification required to revoke a registered device.", code: "STEP_UP_REQUIRED" },
            { status: 403 }
          );
        }
        const uRes = await query(`SELECT password FROM users WHERE id = $1 LIMIT 1`, [session.userId]);
        if (!uRes?.rows[0] || !verifyPassword(currentPassword, uRes.rows[0].password || "")) {
          return NextResponse.json({ error: "Current password verification failed." }, { status: 401 });
        }
      }

      await query(`UPDATE trusted_devices SET approval_status = 'Revoked' WHERE id = $1 AND user_id = $2`, [
        deviceId,
        session.userId,
      ]);
      await query(
        `UPDATE user_device_credentials
         SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
         WHERE trusted_device_id = $1 AND user_id = $3 AND revoked_at IS NULL`,
        [deviceId, session.email, session.userId]
      ).catch(() => {});
      await revokeDeviceSessions(deviceId);
      await logAudit(
        session.userId,
        "PERSONAL_DEVICE_REVOKED",
        { deviceId, deviceName: device.device_name, ip },
        { actorName: session.name, module: "security", outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true });
    }

    if (action === "regenerate_recovery_codes") {
      const currentPassword = String(body.currentPassword || "");
      const totpCode = String(body.totpCode || "").trim();
      const stepUpValid = await verifyStepUpAuthorization(session, STEP_UP_PURPOSES);

      const uRes = await query(
        `SELECT id, password, mfa_enabled, mfa_secret_enc, mfa_last_used_step FROM users WHERE id = $1 LIMIT 1`,
        [session.userId]
      );
      const userRow = uRes?.rows[0];
      if (!userRow) {
        return NextResponse.json({ error: "User record not found." }, { status: 404 });
      }
      if (!userRow.mfa_enabled) {
        return NextResponse.json({ error: "Enroll Two-Factor Authenticator before generating recovery codes." }, { status: 400 });
      }

      if (!stepUpValid) {
        if (!currentPassword || !verifyPassword(currentPassword, userRow.password || "")) {
          return NextResponse.json({ error: "Current password verification failed." }, { status: 401 });
        }
        if (userRow.mfa_secret_enc) {
          const secret = decryptSecret(userRow.mfa_secret_enc);
          const check = verifyTotpCode(secret, totpCode, userRow.mfa_last_used_step);
          if (!check.valid) {
            return NextResponse.json({ error: "Valid 6-digit authenticator code required." }, { status: 401 });
          }
          if (check.matchedStep !== undefined) {
            await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [check.matchedStep, userRow.id]);
          }
        }
      }

      const recoveryCodes = generateRecoveryCodes(8);
      const recoveryHashes = recoveryCodes.map(hashRecoveryCode);
      await query(`UPDATE users SET mfa_recovery_hashes = $1 WHERE id = $2`, [
        JSON.stringify(recoveryHashes),
        session.userId,
      ]);

      await logAudit(
        session.userId,
        "MFA_RECOVERY_CODES_REGENERATED",
        { ip },
        { actorName: session.name, module: "security", outcome: "SUCCESS" }
      );

      return NextResponse.json({
        success: true,
        recoveryCodes,
        recoveryCodesRemaining: recoveryCodes.length,
        message: "New single-use recovery codes generated. Previous recovery codes are now invalid.",
      });
    }

    return NextResponse.json({ error: "Unsupported personal security action." }, { status: 400 });
  } catch (err: any) {
    console.error("Personal security POST error:", err?.message || err);
    return NextResponse.json({ error: "Personal security operation failed." }, { status: 500 });
  }
}
