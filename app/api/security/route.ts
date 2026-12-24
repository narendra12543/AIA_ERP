import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { withTransaction } from "@/lib/db-integrity";
import {
  authenticateRequest,
  createSecurityAlert,
  logAudit,
  revokeAllUserSessions,
  revokeDeviceSessions,
  revokeSession,
  verifyStepUpAuthorization,
} from "@/lib/auth";
import { isPrivilegedAccount } from "@/lib/webauthn";
import { isCanonicalAdminSubject, normalizeRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "security.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const [
      usersRes,
      devicesRes,
      sessionsRes,
      alertsRes,
      attemptsRes,
      passkeysRes,
      recoveryRes,
      auditRes,
      empRes,
    ] = await Promise.all([
      query(
        `SELECT u.id, u.email, u.name, u.role, u.role_id, u.status, u.approval_status,
                u.mfa_enabled, u.mfa_recovery_hashes, u.passkey_first_enabled, u.passkey_enrolled_at,
                u.password_expires_at, u.must_change_password, u.last_login_at, u.offboarded_at, u.created_at,
                r.name AS role_name, r.slug AS role_slug, r.permissions AS role_permissions, u.permissions
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         ORDER BY u.created_at DESC`,
        []
      ).catch(() =>
        query(
          `SELECT id, email, name, role, status, approval_status, mfa_enabled, password_expires_at, last_login_at, created_at
           FROM users ORDER BY created_at DESC`,
          []
        ).catch(() => ({ rows: [] }))
      ),
      query(
        `SELECT d.id, d.user_id, u.email, u.name, d.device_name, d.browser, d.os, d.ip_approx,
                d.approval_status, d.approved_by, d.approved_at, d.first_login_at, d.last_activity_at
         FROM trusted_devices d
         JOIN users u ON d.user_id = u.id
         ORDER BY d.last_activity_at DESC
         LIMIT 150`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT s.id, s.user_id, u.email, u.name, s.role, s.device_id, s.passkey_credential_id,
                d.device_name, d.browser AS device_browser, d.os AS device_os,
                p.label AS passkey_label,
                s.ip_approx, s.user_agent, s.mfa_verified, s.device_verified,
                s.auth_method, s.expires_at, s.created_at,
                (s.token = $1) AS is_current
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         LEFT JOIN trusted_devices d ON s.device_id = d.id
         LEFT JOIN user_passkeys p ON p.credential_id = s.passkey_credential_id AND p.user_id = s.user_id
         WHERE s.expires_at > NOW()
         ORDER BY s.created_at DESC
         LIMIT 150`,
        [auth.user.token]
      ).catch(() =>
        query(
          `SELECT s.id, s.user_id, u.email, u.name, s.role, s.device_id,
                  d.device_name, d.browser AS device_browser, d.os AS device_os,
                  s.ip_approx, s.user_agent, s.mfa_verified, s.device_verified, s.expires_at, s.created_at,
                  (s.token = $1) AS is_current
           FROM sessions s
           JOIN users u ON s.user_id = u.id
           LEFT JOIN trusted_devices d ON s.device_id = d.id
           WHERE s.expires_at > NOW()
           ORDER BY s.created_at DESC LIMIT 150`,
          [auth.user.token]
        ).catch(() => ({ rows: [] }))
      ),
      query(
        `SELECT id, severity, category, title, message, actor_email, target_ref, acknowledged, acknowledged_by, created_at
         FROM security_alerts
         ORDER BY created_at DESC
         LIMIT 60`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT key, attempts, locked_until, failures_24h, updated_at FROM login_attempts ORDER BY updated_at DESC LIMIT 50`,
        []
      ).catch(() =>
        query(`SELECT key, attempts, locked_until, updated_at FROM login_attempts ORDER BY updated_at DESC LIMIT 50`, []).catch(() => ({ rows: [] }))
      ),
      query(
        `SELECT p.id, p.user_id, u.email, u.name, p.label, p.device_type, p.backed_up, p.device_bound,
                p.is_primary, p.is_backup, p.verified_at, p.last_used_at, p.revoked_at, p.revoke_reason, p.created_at
         FROM user_passkeys p
         JOIN users u ON p.user_id = u.id
         ORDER BY p.revoked_at IS NOT NULL ASC, p.created_at DESC`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT r.id, r.user_id, u.name AS user_name, r.requested_email, r.method, r.reason, r.status,
                r.approved_by, r.approved_at, r.rejected_by, r.ip_approx, r.expires_at, r.created_at
         FROM auth_recovery_requests r
         LEFT JOIN users u ON r.user_id = u.id
         ORDER BY r.created_at DESC
         LIMIT 50`,
        []
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, user_id, actor_name, action, module, record_ref, outcome, created_at
         FROM audit_logs
         WHERE module IN ('auth', 'security', 'users', 'dlp', 'delegation') OR action LIKE 'PASSKEY%' OR action LIKE 'LOGIN%' OR action LIKE 'MFA%'
         ORDER BY created_at DESC
         LIMIT 60`,
        []
      ).catch(() => ({ rows: [] })),
      query(`SELECT user_id, employee_id FROM employee_profiles`, []).catch(() => ({ rows: [] })),
    ]);

    const empMap = new Map<string, string>();
    for (const e of empRes?.rows || []) {
      if (e.user_id && e.employee_id) empMap.set(String(e.user_id), String(e.employee_id));
    }

    const allPasskeys = passkeysRes?.rows || [];
    const allDevices = devicesRes?.rows || [];
    const allSessions = sessionsRes?.rows || [];
    const allAttempts = attemptsRes?.rows || [];
    const allAlerts = alertsRes?.rows || [];
    const allRecovery = recoveryRes?.rows || [];

    const directory = (usersRes?.rows || []).map((u: any) => {
      const emailLower = String(u.email || "").toLowerCase();
      const userPks = allPasskeys.filter((p: any) => p.user_id === u.id && !p.revoked_at);
      const primaryVerified = userPks.some((p: any) => p.is_primary && p.verified_at);
      const backupVerified = userPks.some((p: any) => p.is_backup && p.verified_at);
      const userDevices = allDevices.filter((d: any) => d.user_id === u.id);
      const userSessions = allSessions.filter((s: any) => s.user_id === u.id);
      const recHashes = Array.isArray(u.mfa_recovery_hashes) ? u.mfa_recovery_hashes : [];
      const failedEntry = allAttempts.find(
        (a: any) => a.key === emailLower || a.key === `wa_acct:${emailLower}`
      );
      const userAlerts = allAlerts.filter(
        (a: any) => !a.acknowledged && (String(a.actor_email || "").toLowerCase() === emailLower || a.target_ref === u.id)
      );
      const privileged = isPrivilegedAccount({
        role: u.role,
        roleSlug: u.role_slug,
        permissions: u.permissions,
        rolePermissions: u.role_permissions,
      });

      return {
        id: u.id,
        employeeId: empMap.get(u.id) || null,
        email: u.email,
        name: u.name,
        role: u.role,
        roleName: u.role_name || u.role,
        roleSlug: u.role_slug || u.role,
        isPrivileged: privileged,
        status: u.status,
        approval_status: u.approval_status || "Approved",
        offboarded_at: u.offboarded_at || null,
        mfa_enabled: Boolean(u.mfa_enabled),
        recoveryCodesCount: recHashes.length,
        passkey_first_enabled: Boolean(u.passkey_first_enabled),
        passkey_enrolled_at: u.passkey_enrolled_at || null,
        activePasskeyCount: userPks.length,
        primaryVerified,
        backupVerified,
        recoveryReady: Boolean(backupVerified || (u.mfa_enabled && recHashes.length > 0)),
        last_login_at: u.last_login_at || null,
        password_expires_at: u.password_expires_at || null,
        must_change_password: Boolean(u.must_change_password),
        recentFailedAttempts: Number(failedEntry?.attempts || 0) + Number(failedEntry?.failures_24h || 0),
        lockedUntil: failedEntry?.locked_until && Number(failedEntry.locked_until) > Date.now() ? Number(failedEntry.locked_until) : null,
        activeSessionCount: userSessions.length,
        trustedDeviceCount: userDevices.filter((d: any) => d.approval_status === "Approved").length,
        pendingDeviceCount: userDevices.filter((d: any) => d.approval_status === "Pending Approval").length,
        activeAlertCount: userAlerts.length,
      };
    });

    const stepUpValid = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);

    return NextResponse.json({
      users: directory,
      devices: allDevices,
      sessions: allSessions,
      alerts: allAlerts,
      loginAttempts: allAttempts,
      passkeys: allPasskeys,
      recoveryRequests: allRecovery,
      auditHistory: auditRes?.rows || [],
      currentUserMfaEnabled: Boolean(directory.find((u: any) => u.id === auth.user.userId)?.mfa_enabled),
      currentUserStepUpValid: stepUpValid,
    });
  } catch (err: any) {
    console.error("Security Center GET failed:", err);
    return NextResponse.json({ error: "Failed to load Security Center data." }, { status: 500 });
  }
}

const STEP_UP_PROTECTED_ACTIONS = new Set([
  "revoke_passkey",
  "disable_passkey_first",
  "approve_recovery",
  "reject_recovery",
  "approve_device",
  "reject_device",
  "revoke_session",
  "revoke_user_sessions",
  "block_device",
  "revoke_device",
]);

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "security.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "");

    if (STEP_UP_PROTECTED_ACTIONS.has(action)) {
      const ok = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
      if (!ok) {
        return NextResponse.json(
          { error: "Fresh strong verification required for this security operation.", code: "STEP_UP_REQUIRED" },
          { status: 403 }
        );
      }
    }

    if (["approve_device", "reject_device", "revoke_device", "block_device"].includes(action)) {
      const deviceId = String(body.deviceId || "");
      if (!deviceId) return NextResponse.json({ error: "deviceId is required." }, { status: 400 });

      const statusMap: Record<string, string> = {
        approve_device: "Approved",
        reject_device: "Rejected",
        revoke_device: "Revoked",
        block_device: "Blocked",
      };
      const nextStatus = statusMap[action];

      const dRes = await query(
        `UPDATE trusted_devices
         SET approval_status = $1,
             approved_by = $2,
             approved_at = CURRENT_TIMESTAMP,
             expires_at = CASE
               WHEN $4::boolean THEN COALESCE(expires_at, CURRENT_TIMESTAMP + INTERVAL '90 days')
               ELSE expires_at
             END
         WHERE id = $3
         RETURNING user_id`,
        [nextStatus, auth.user.email, deviceId, action === "approve_device"]
      );
      if (action !== "approve_device" && dRes?.rows[0]?.user_id) {
        await query(
          `UPDATE user_device_credentials
           SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
           WHERE trusted_device_id = $1 AND revoked_at IS NULL`,
          [deviceId, auth.user.email]
        ).catch(() => {});
        await revokeDeviceSessions(deviceId);
      }

      await logAudit(auth.user.userId, `DEVICE_${nextStatus.toUpperCase()}`, { deviceId }, {
        actorName: auth.user.name,
        module: "security",
        recordRef: deviceId,
        outcome: "SUCCESS",
      });
      return NextResponse.json({ success: true });
    }

    if (action === "revoke_session") {
      const sessionId = String(body.sessionId || "");
      if (!sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
      const sRes = await query(`SELECT token FROM sessions WHERE id = $1`, [sessionId]);
      if (sRes?.rows[0]?.token) {
        await revokeSession(sRes.rows[0].token);
      } else {
        await query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
      }
      await logAudit(auth.user.userId, "SESSION_REVOKED", { sessionId }, { actorName: auth.user.name, module: "security", outcome: "SUCCESS" });
      return NextResponse.json({ success: true });
    }

    if (action === "revoke_user_sessions") {
      const targetUserId = String(body.userId || "");
      if (!targetUserId) return NextResponse.json({ error: "userId is required." }, { status: 400 });
      await revokeAllUserSessions(targetUserId);
      await createSecurityAlert({
        severity: "info",
        category: "session_revocation",
        title: "All Sessions Revoked",
        message: `${auth.user.email} revoked all active sessions for user ${targetUserId}.`,
        actorEmail: auth.user.email,
        targetRef: targetUserId,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "revoke_passkey") {
      const passkeyId = String(body.passkeyId || "");
      const reason = String(body.reason || "Revoked by Administrator").trim().slice(0, 200);
      if (!passkeyId) return NextResponse.json({ error: "passkeyId is required." }, { status: 400 });

      const outcome = await withTransaction(async (client) => {
        const pkRes = await client.query(
          `SELECT id, user_id, credential_id, label, verified_at, revoked_at FROM user_passkeys WHERE id = $1 FOR UPDATE`,
          [passkeyId]
        );
        const pk = pkRes.rows[0];
        if (!pk || pk.revoked_at) return { notFound: true };

        const uRes = await client.query(
          `SELECT u.id, u.email, u.role, u.passkey_first_enabled, u.permissions, r.slug AS role_slug, r.permissions AS role_permissions
           FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = $1 FOR UPDATE`,
          [pk.user_id]
        );
        const u = uRes.rows[0];
        const privileged = u && isPrivilegedAccount({ role: u.role, roleSlug: u.role_slug, permissions: u.permissions, rolePermissions: u.role_permissions });

        if (u?.passkey_first_enabled || privileged) {
          const allUserPks = await client.query(
            `SELECT id, verified_at FROM user_passkeys WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE`,
            [pk.user_id]
          );
          const remainingVerified = allUserPks.rows.filter((x: any) => x.id !== passkeyId && x.verified_at);
          if (remainingVerified.length === 0 && pk.verified_at && privileged) {
            throw new Error("LAST_PRIVILEGED_CREDENTIAL_PROTECTED");
          }
        }

        await client.query(
          `UPDATE user_passkeys SET revoked_at = NOW(), revoked_by = $1, revoke_reason = $2 WHERE id = $3`,
          [auth.user.email, reason, passkeyId]
        );
        await client.query(`DELETE FROM sessions WHERE passkey_credential_id = $1`, [pk.credential_id]);
        return { ok: true, targetEmail: u?.email || pk.user_id, label: pk.label };
      });

      if ("notFound" in outcome) {
        return NextResponse.json({ error: "Passkey not found or already revoked." }, { status: 404 });
      }
      void createSecurityAlert({
        severity: "critical",
        category: "passkey_revoked",
        title: "Passkey Revoked by Admin",
        message: `${auth.user.email} revoked Passkey "${outcome.label}" for ${outcome.targetEmail}.`,
        actorEmail: auth.user.email,
        targetRef: passkeyId,
      });
      await logAudit(auth.user.userId, "ADMIN_PASSKEY_REVOKED", { passkeyId, targetEmail: outcome.targetEmail, reason }, {
        actorName: auth.user.name,
        module: "security",
        recordRef: passkeyId,
        outcome: "SUCCESS",
      });
      return NextResponse.json({ success: true });
    }

    if (action === "disable_passkey_first") {
      const targetUserId = String(body.userId || "");
      if (!targetUserId) return NextResponse.json({ error: "userId is required." }, { status: 400 });
      if (targetUserId === auth.user.userId) {
        return NextResponse.json({ error: "You cannot disable Passkey-first protection on your own active session account." }, { status: 400 });
      }
      const tgtRes = await query(
        `SELECT u.id, u.email, u.role, u.permissions, r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = $1 LIMIT 1`,
        [targetUserId]
      );
      const tgt = tgtRes?.rows[0];
      if (!tgt) return NextResponse.json({ error: "Target user not found." }, { status: 404 });
      const tgtPrivileged =
        normalizeRole(tgt.role) === "Admin" ||
        isPrivilegedAccount({
          role: tgt.role,
          roleSlug: tgt.role_slug,
          permissions: tgt.permissions,
          rolePermissions: tgt.role_permissions,
        });
      if (tgtPrivileged && !isCanonicalAdminSubject(auth.user)) {
        await logAudit(auth.user.userId, "DISABLE_PASSKEY_FIRST_DENIED", { targetUserId, targetEmail: tgt.email }, {
          actorName: auth.user.name,
          module: "security",
          recordRef: targetUserId,
          outcome: "BLOCKED",
        });
        return NextResponse.json(
          { error: "Forbidden: Only canonical Administrators may modify Passkey-first enforcement on privileged accounts.", code: "CANONICAL_ADMIN_REQUIRED" },
          { status: 403 }
        );
      }
      await query(`UPDATE users SET passkey_first_enabled = false, updated_at = NOW() WHERE id = $1`, [targetUserId]);
      await revokeAllUserSessions(targetUserId);
      await logAudit(auth.user.userId, "ADMIN_DISABLED_PASSKEY_FIRST", { targetUserId, targetEmail: tgt.email }, {
        actorName: auth.user.name,
        module: "security",
        recordRef: targetUserId,
        outcome: "SUCCESS",
      });
      return NextResponse.json({ success: true });
    }

    if (action === "approve_recovery" || action === "reject_recovery") {
      const requestId = String(body.requestId || "");
      if (!requestId) return NextResponse.json({ error: "requestId is required." }, { status: 400 });

      const outcome = await withTransaction(async (client) => {
        const rRes = await client.query(
          `SELECT * FROM auth_recovery_requests WHERE id = $1 FOR UPDATE`,
          [requestId]
        );
        const rec = rRes.rows[0];
        if (!rec) return { kind: "not_found" as const };
        if (rec.user_id === auth.user.userId) {
          return { kind: "self_approval" as const, rec };
        }
        if (rec.status !== "Pending Approval") {
          return { kind: "already_processed" as const, rec };
        }
        if (new Date(rec.expires_at).getTime() <= Date.now()) {
          await client.query(
            `UPDATE auth_recovery_requests SET status = 'Expired' WHERE id = $1`,
            [requestId]
          );
          return { kind: "expired" as const, rec };
        }

        if (action === "approve_recovery") {
          await client.query(
            `UPDATE auth_recovery_requests SET status = 'Approved', approved_by = $1, approved_at = NOW() WHERE id = $2`,
            [auth.user.email, requestId]
          );
          // Revoke previously bound (lost/compromised) Passkeys, require mandatory password rotation,
          // preserve MFA requirement, and invalidate all active sessions so recovery cannot bypass controls.
          await client.query(
            `UPDATE user_passkeys
             SET revoked_at = NOW(), revoked_by = $1, revoke_reason = $2
             WHERE user_id = $3 AND revoked_at IS NULL`,
            [auth.user.email, `Revoked on approved account recovery (${requestId})`, rec.user_id]
          );
          await client.query(
            `UPDATE users SET passkey_first_enabled = false, must_change_password = true, updated_at = NOW() WHERE id = $1`,
            [rec.user_id]
          );
          await client.query(`DELETE FROM sessions WHERE user_id = $1`, [rec.user_id]);
          return { kind: "approved" as const, rec };
        } else {
          await client.query(
            `UPDATE auth_recovery_requests SET status = 'Rejected', rejected_by = $1, rejected_at = NOW() WHERE id = $2`,
            [auth.user.email, requestId]
          );
          return { kind: "rejected" as const, rec };
        }
      });

      if (outcome.kind === "not_found") {
        return NextResponse.json({ error: "Recovery request not found." }, { status: 404 });
      }
      if (outcome.kind === "self_approval") {
        await logAudit(
          auth.user.userId,
          "RECOVERY_SELF_APPROVAL_BLOCKED",
          { requestId, targetEmail: outcome.rec.requested_email },
          { actorName: auth.user.name, module: "security", recordRef: requestId, outcome: "BLOCKED" }
        );
        return NextResponse.json(
          { error: "Administrators cannot approve or process their own recovery request.", code: "RECOVERY_SELF_APPROVAL_BLOCKED" },
          { status: 403 }
        );
      }
      if (outcome.kind === "already_processed") {
        return NextResponse.json({ error: `Recovery request is already ${outcome.rec.status}.` }, { status: 409 });
      }
      if (outcome.kind === "expired") {
        return NextResponse.json({ error: "Recovery request has expired." }, { status: 410 });
      }

      if (outcome.kind === "approved") {
        void createSecurityAlert({
          severity: "warning",
          category: "account_recovery",
          title: "Account Recovery Approved (Passkeys Revoked & Password Reset Forced)",
          message: `${auth.user.email} approved recovery for ${outcome.rec.requested_email}. Prior Passkeys revoked and mandatory password rotation enforced.`,
          actorEmail: auth.user.email,
          targetRef: requestId,
        });
        await logAudit(auth.user.userId, "RECOVERY_APPROVED", { requestId, targetEmail: outcome.rec.requested_email }, {
          actorName: auth.user.name,
          module: "security",
          recordRef: requestId,
          outcome: "SUCCESS",
        });
      } else {
        await logAudit(auth.user.userId, "RECOVERY_REJECTED", { requestId, targetEmail: outcome.rec.requested_email }, {
          actorName: auth.user.name,
          module: "security",
          recordRef: requestId,
          outcome: "BLOCKED",
        });
      }
      return NextResponse.json({ success: true });
    }

    if (action === "acknowledge_alert") {
      const alertId = String(body.alertId || "");
      await query(
        `UPDATE security_alerts SET acknowledged = true, acknowledged_by = $1, acknowledged_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [auth.user.email, alertId]
      );
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown security action." }, { status: 400 });
  } catch (err: any) {
    if (err?.message === "LAST_PRIVILEGED_CREDENTIAL_PROTECTED") {
      return NextResponse.json(
        { error: "Cannot revoke the last verified Passkey of a privileged account while Passkey-first is active." },
        { status: 400 }
      );
    }
    console.error("Security Center POST failed:", err);
    return NextResponse.json({ error: "Security action failed." }, { status: 500 });
  }
}
