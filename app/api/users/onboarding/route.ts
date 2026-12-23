import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import { withTransaction } from "@/lib/db-integrity";
import {
  DEFAULT_PASSWORD_EXPIRY_DAYS,
  authenticateRequest,
  hashPassword,
  logAudit,
  revokeAllUserSessions,
  verifyPassword,
  verifyStepUpAuthorization,
  createSecurityAlert,
} from "@/lib/auth";
import { getDefaultPermissionsForRole, normalizeRole } from "@/lib/permissions";
import { generateNextEmployeeId } from "@/lib/employee-id";
import { ensureEmployeeDefaultMailboxMapping, getAuthorizedMailboxes } from "@/lib/mail-auth";
import { getCanonicalAppOrigin, resolveTrustedRequestOrigin } from "@/lib/app-origin";
import { decryptSecret } from "@/lib/crypto";
import { verifyTotpCode } from "@/lib/totp";
import { revokeAllUserPasskeys } from "@/lib/webauthn";
import {
  INVITE_RESEND_COOLDOWN_SECONDS,
  ONBOARDING_TOKEN_TTL_HOURS,
  buildActivationUrl,
  buildRedactedActivationUrl,
  generateActivationToken,
  getOnboardingProgress,
} from "@/lib/onboarding";
import {
  buildEmployeeOnboardingEmailHtml,
  buildEmployeeOnboardingEmailSubject,
  sendOnboardingInvitationEmail,
} from "@/lib/onboarding-email";

export const dynamic = "force-dynamic";

async function verifyAdminStepUpOrInline(
  adminSession: any,
  body: any
): Promise<{ ok: true } | { ok: false; error: string; code: string; status: number }> {
  const stepUpValid = await verifyStepUpAuthorization(
    adminSession,
    ["security_admin", "sensitive_op", "passkey_enroll"],
    300
  );
  if (stepUpValid) return { ok: true };

  const adminPassword = String(body?.adminPassword || body?.currentPassword || "");
  const adminTotpCode = String(body?.adminTotpCode || body?.totpCode || "");

  if (!adminPassword) {
    return {
      ok: false,
      error: "Fresh Admin step-up verification (Admin password / Passkey) is required for onboarding actions.",
      code: "STEP_UP_REQUIRED",
      status: 403,
    };
  }

  const uRes = await query(
    `SELECT id, password, mfa_enabled, mfa_secret_enc, mfa_last_used_step FROM users WHERE id = $1 LIMIT 1`,
    [adminSession.userId]
  );
  const adminRow = uRes?.rows[0];
  if (!adminRow || !verifyPassword(adminPassword, adminRow.password || "")) {
    await logAudit(
      adminSession.userId,
      "ONBOARDING_ADMIN_STEPUP_FAILED",
      { action: body?.action || "unknown" },
      { actorName: adminSession.name, module: "onboarding", outcome: "FAILURE" }
    );
    return {
      ok: false,
      error: "Admin password verification failed.",
      code: "STEP_UP_FAILED",
      status: 401,
    };
  }

  if (adminRow.mfa_enabled) {
    const secret = decryptSecret(adminRow.mfa_secret_enc);
    const totp = verifyTotpCode(secret, adminTotpCode, adminRow.mfa_last_used_step);
    if (!totp.valid) {
      return {
        ok: false,
        error: "Valid 6-digit Admin authenticator code required for onboarding step-up.",
        code: "MFA_CODE_REQUIRED",
        status: 403,
      };
    }
    if (totp.matchedStep !== undefined) {
      await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [totp.matchedStep, adminRow.id]);
    }
  }

  await query(
    `UPDATE sessions SET step_up_verified_at = NOW(), step_up_purpose = 'security_admin' WHERE id = $1`,
    [adminSession.id]
  ).catch(() => {});

  return { ok: true };
}

function getErpPortalUrl(reqOrigin?: string | null): string {
  if (process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production") {
    return getCanonicalAppOrigin();
  }
  return resolveTrustedRequestOrigin(reqOrigin);
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await initDb();
    const admin = auth.user;
    const targetUserId = req.nextUrl.searchParams.get("userId");

    const [mailboxes, rolesRes, stepUpValid, progress] = await Promise.all([
      getAuthorizedMailboxes(admin),
      query(`SELECT id, name, slug FROM roles WHERE is_active = true ORDER BY name ASC`).catch(() => ({ rows: [] })),
      verifyStepUpAuthorization(admin, ["security_admin", "sensitive_op", "passkey_enroll"], 300),
      targetUserId ? getOnboardingProgress(targetUserId) : Promise.resolve(null),
    ]);

    const sendableMailboxes = mailboxes.filter(
      (m) => m.is_enabled && m.connection_status === "Connected" && m.capabilities?.send
    );

    return NextResponse.json({
      mailboxes: sendableMailboxes.length > 0 ? sendableMailboxes : mailboxes.filter((m) => m.is_enabled),
      roles: rolesRes?.rows || [],
      stepUpValid,
      progress,
    });
  } catch (err: any) {
    console.error("Onboarding admin GET error:", err?.message || err);
    return NextResponse.json({ error: "Failed to load onboarding configuration." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
  }

  const admin = auth.user;

  try {
    await initDb();
    const body = await req.json();
    const action = String(body.action || "");
    const reqOrigin = req.headers.get("origin") || req.nextUrl.origin;

    // 1. Read-only sanitized preview (never generates or persists a real activation token)
    if (action === "preview_email") {
      const targetUserId = body.targetUserId ? String(body.targetUserId).trim() : "";
      const mailboxes = await getAuthorizedMailboxes(admin);
      const selectedMbx =
        mailboxes.find((m) => m.id === body.senderMailboxId) ||
        mailboxes.find((m) => m.is_enabled && m.capabilities?.send) ||
        mailboxes[0];

      const senderEmail = selectedMbx?.email_address || "info@avenautomation.in";
      let employeeName = String(body.name || "New Employee").trim();
      let workEmail = String(body.email || "employee@avenautomation.in").trim().toLowerCase();
      let roleLabel = String(body.role || "Staff");
      let departmentLabel: string | null = body.department ? String(body.department).trim() : null;
      let designationLabel: string | null = body.designation ? String(body.designation).trim() : null;
      let employeeId: string | null = body.employeeId ? String(body.employeeId).trim() : null;

      if (targetUserId) {
        const prog = await getOnboardingProgress(targetUserId);
        if (prog) {
          employeeName = prog.name;
          workEmail = prog.email;
          roleLabel = prog.roleName || prog.role;
          departmentLabel = prog.departmentName;
          designationLabel = prog.designationName;
          employeeId = prog.employeeId;
        }
      }

      const expiresAtIso = new Date(Date.now() + ONBOARDING_TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString();
      const erpUrl = getErpPortalUrl(reqOrigin);
      const previewActivationUrl = buildRedactedActivationUrl(reqOrigin);
      const subject = buildEmployeeOnboardingEmailSubject(employeeName);
      const html = buildEmployeeOnboardingEmailHtml({
        employeeName,
        employeeId,
        workEmail,
        roleLabel,
        departmentLabel,
        designationLabel,
        erpUrl,
        activationUrl: previewActivationUrl,
        expiresAtIso,
        senderEmail,
        adminName: admin.name,
        adminSupportEmail: senderEmail,
      });

      return NextResponse.json({
        success: true,
        subject,
        html,
        senderEmail,
        senderMailboxId: selectedMbx?.id || null,
      });
    }

    // All state-mutating actions require verified Admin step-up
    const stepUp = await verifyAdminStepUpOrInline(admin, body);
    if (stepUp.ok === false) {
      return NextResponse.json({ error: stepUp.error, code: stepUp.code }, { status: stepUp.status });
    }

    // 2. Create User (+ optional immediate Send Invitation)
    if (action === "create_invite") {
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const role = normalizeRole(body.role);
      const sendEmail = body.sendEmail !== false;
      const senderMailboxId = String(body.senderMailboxId || "").trim();

      if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return NextResponse.json({ error: "Valid employee full name and work email are required." }, { status: 400 });
      }

      if (sendEmail && !senderMailboxId) {
        return NextResponse.json({ error: "Please select an authorized Zoho sender mailbox." }, { status: 400 });
      }

      const assignedPermissions =
        role === "Admin"
          ? null
          : Array.isArray(body.permissions)
          ? body.permissions
          : body.roleId
          ? null
          : getDefaultPermissionsForRole(role);

      const requestedRoleId = body.roleId ? String(body.roleId).trim() : `role_${role.toLowerCase()}`;
      const newUserId = "usr_" + Date.now() + "_" + crypto.randomBytes(3).toString("hex");
      const invitationId = "inv_" + crypto.randomBytes(10).toString("hex");
      const { rawToken, tokenHash } = generateActivationToken();
      const expiresAtIso = new Date(Date.now() + ONBOARDING_TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString();
      const placeholderSecret = crypto.randomBytes(48).toString("base64url");
      const placeholderHash = hashPassword(placeholderSecret);
      const createdAtDate = new Date().toISOString().slice(0, 10);

      let resolvedDeptId: string | null = body.departmentId ? String(body.departmentId).trim() : null;
      let resolvedDesigId: string | null = body.designationId ? String(body.designationId).trim() : null;
      let employeeId: string | null = null;

      await withTransaction(async (client) => {
        const dup = await client.query(`SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`, [email]);
        if (dup.rows.length > 0) {
          throw Object.assign(new Error("DUPLICATE_EMAIL"), { code: "23505" });
        }

        await client.query(
          `INSERT INTO users (
             id, email, name, role, role_id, department_id, designation_id, reporting_manager_id,
             password, status, approval_status, approved_by, approved_at, created_by, permissions,
             must_change_password, onboarding_required, onboarding_status, created_at
           )
           VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8,
             $9, 'inactive', 'Approved', $10, CURRENT_TIMESTAMP, $10, $11,
             true, true, 'Invitation Pending', $12
           )`,
          [
            newUserId,
            email,
            name,
            role,
            requestedRoleId,
            resolvedDeptId,
            resolvedDesigId,
            body.reportingManagerId ? String(body.reportingManagerId).trim() : null,
            placeholderHash,
            admin.email,
            assignedPermissions ? JSON.stringify(assignedPermissions) : null,
            createdAtDate,
          ]
        );

        const epCheck = await client.query(
          `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='employee_profiles'`
        );
        if (epCheck.rows.length > 0) {
          const gen = await generateNextEmployeeId(body.joiningDate || null);
          employeeId = gen.employeeId;
          await client.query(
            `INSERT INTO employee_profiles (
               id, user_id, employee_id, full_name, email, mobile, designation, department,
               role, joining_date, employment_status, created_by
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Active',$11)
             ON CONFLICT (user_id) DO NOTHING`,
            [
              `emp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              newUserId,
              employeeId,
              name,
              email,
              body.mobile ? String(body.mobile).trim() : null,
              body.designation ? String(body.designation).trim() : null,
              body.department ? String(body.department).trim() : null,
              role.toUpperCase(),
              gen.joiningDate,
              admin.email,
            ]
          );
        }

        await client.query(
          `INSERT INTO user_invitations (
             id, user_id, email, token_hash, status, expires_at, delivery_status, created_by, created_by_name
           )
           VALUES ($1, $2, $3, $4, 'pending', $5, 'pending', $6, $7)`,
          [invitationId, newUserId, email, tokenHash, expiresAtIso, admin.email, admin.name]
        );
      });

      await logAudit(
        admin.userId,
        "ONBOARDING_USER_CREATED",
        { targetUserId: newUserId, targetEmail: email, role, employeeId, sendEmail },
        { actorName: admin.name, module: "onboarding", recordRef: newUserId, outcome: "SUCCESS" }
      );

      let emailResult: any = { sent: false };
      if (sendEmail) {
        const erpUrl = getErpPortalUrl(reqOrigin);
        const activationUrl = buildActivationUrl(rawToken, reqOrigin);
        const emailPayload = {
          employeeName: name,
          employeeId,
          workEmail: email,
          roleLabel: role,
          departmentLabel: body.department ? String(body.department).trim() : null,
          designationLabel: body.designation ? String(body.designation).trim() : null,
          erpUrl,
          activationUrl,
          expiresAtIso,
          senderEmail: "",
          adminName: admin.name,
        };
        const redactedHtmlForLog = buildEmployeeOnboardingEmailHtml({
          ...emailPayload,
          activationUrl: buildRedactedActivationUrl(reqOrigin),
          senderEmail: "redacted@avenautomation.in",
        });

        const delivery = await sendOnboardingInvitationEmail({
          actingAdmin: admin,
          mailboxId: senderMailboxId,
          targetUserId: newUserId,
          invitationId,
          emailPayload,
          redactedHtmlForLog,
        });
        emailResult = delivery;
      }

      const mailboxMapping = await ensureEmployeeDefaultMailboxMapping({
        userId: newUserId,
        email,
        grantedBy: admin.email,
      }).catch(() => ({ mapped: false }));

      const progress = await getOnboardingProgress(newUserId);
      return NextResponse.json({
        success: true,
        userId: newUserId,
        employeeId,
        invitationId,
        mailboxMapping,
        emailDelivery: emailResult,
        progress,
      });
    }

    // 3. Send or Resend Invitation for Existing Pending User
    if (action === "send_invite" || action === "resend_invite") {
      const targetUserId = String(body.targetUserId || "").trim();
      const senderMailboxId = String(body.senderMailboxId || "").trim();
      if (!targetUserId || !senderMailboxId) {
        return NextResponse.json({ error: "Target user and authorized sender mailbox are required." }, { status: 400 });
      }

      const progressBefore = await getOnboardingProgress(targetUserId);
      if (!progressBefore) {
        return NextResponse.json({ error: "Target user not found." }, { status: 404 });
      }
      if (!progressBefore.onboardingRequired && progressBefore.onboardingCompleted) {
        return NextResponse.json(
          { error: "This employee has already completed mandatory security onboarding." },
          { status: 400 }
        );
      }

      // Cooldown protection against rapid duplicate sends unless last attempt failed
      if (progressBefore.latestInvitation?.lastSentAt && progressBefore.latestInvitation.deliveryStatus !== "failed") {
        const elapsedSec = (Date.now() - new Date(progressBefore.latestInvitation.lastSentAt).getTime()) / 1000;
        if (elapsedSec < INVITE_RESEND_COOLDOWN_SECONDS) {
          const waitSec = Math.ceil(INVITE_RESEND_COOLDOWN_SECONDS - elapsedSec);
          return NextResponse.json(
            { error: `Duplicate invitation cooldown active. Please wait ${waitSec}s before resending.` },
            { status: 429 }
          );
        }
      }

      const { rawToken, tokenHash } = generateActivationToken();
      const invitationId = "inv_" + crypto.randomBytes(10).toString("hex");
      const expiresAtIso = new Date(Date.now() + ONBOARDING_TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString();
      const placeholderSecret = crypto.randomBytes(48).toString("base64url");
      const placeholderHash = hashPassword(placeholderSecret);

      await withTransaction(async (client) => {
        await client.query(
          `UPDATE user_invitations
           SET status = 'revoked', revoked_at = NOW(), revoked_by = $1, revoke_reason = 'Superseded by new invitation', updated_at = NOW()
           WHERE user_id = $2 AND status = 'pending'`,
          [admin.email, targetUserId]
        );

        await client.query(
          `UPDATE users
           SET password = CASE WHEN onboarding_password_set_at IS NULL THEN $1 ELSE password END,
               status = CASE WHEN onboarding_password_set_at IS NULL THEN 'inactive' ELSE status END,
               must_change_password = CASE WHEN onboarding_password_set_at IS NULL THEN true ELSE must_change_password END,
               onboarding_required = true,
               onboarding_status = CASE WHEN onboarding_password_set_at IS NULL THEN 'Invitation Pending' ELSE onboarding_status END,
               updated_at = NOW()
           WHERE id = $2`,
          [placeholderHash, targetUserId]
        );

        await client.query(
          `INSERT INTO user_invitations (
             id, user_id, email, token_hash, status, expires_at, delivery_status, created_by, created_by_name
           )
           VALUES ($1, $2, $3, $4, 'pending', $5, 'pending', $6, $7)`,
          [invitationId, targetUserId, progressBefore.email, tokenHash, expiresAtIso, admin.email, admin.name]
        );
      });

      const erpUrl = getErpPortalUrl(reqOrigin);
      const activationUrl = buildActivationUrl(rawToken, reqOrigin);
      const emailPayload = {
        employeeName: progressBefore.name,
        employeeId: progressBefore.employeeId,
        workEmail: progressBefore.email,
        roleLabel: progressBefore.roleName || progressBefore.role,
        departmentLabel: progressBefore.departmentName,
        designationLabel: progressBefore.designationName,
        erpUrl,
        activationUrl,
        expiresAtIso,
        senderEmail: "",
        adminName: admin.name,
      };
      const redactedHtmlForLog = buildEmployeeOnboardingEmailHtml({
        ...emailPayload,
        activationUrl: buildRedactedActivationUrl(reqOrigin),
        senderEmail: "redacted@avenautomation.in",
      });

      const delivery = await sendOnboardingInvitationEmail({
        actingAdmin: admin,
        mailboxId: senderMailboxId,
        targetUserId,
        invitationId,
        emailPayload,
        redactedHtmlForLog,
      });

      const progressAfter = await getOnboardingProgress(targetUserId);
      return NextResponse.json(
        {
          success: delivery.success,
          error: delivery.error || undefined,
          invitationId,
          emailDelivery: delivery,
          progress: progressAfter,
        },
        { status: delivery.success ? 200 : delivery.statusCode || 502 }
      );
    }

    // 4. Revoke Pending Invitation
    if (action === "revoke_invite") {
      const targetUserId = String(body.targetUserId || "").trim();
      const reason = String(body.reason || "Revoked by Administrator").trim().slice(0, 300);
      if (!targetUserId) {
        return NextResponse.json({ error: "Target user ID is required." }, { status: 400 });
      }

      const rev = await withTransaction(async (client) => {
        const invRes = await client.query(
          `UPDATE user_invitations
           SET status = 'revoked', revoked_at = NOW(), revoked_by = $1, revoke_reason = $2, updated_at = NOW()
           WHERE user_id = $3 AND status = 'pending'
           RETURNING id`,
          [admin.email, reason, targetUserId]
        );
        await client.query(
          `UPDATE users
           SET onboarding_status = CASE
             WHEN onboarding_password_set_at IS NULL THEN 'Invitation Revoked'
             ELSE onboarding_status
           END,
           updated_at = NOW()
           WHERE id = $1`,
          [targetUserId]
        );
        return invRes.rows.length;
      });

      await logAudit(
        admin.userId,
        "ONBOARDING_INVITATION_REVOKED",
        { targetUserId, revokedCount: rev, reason },
        { actorName: admin.name, module: "onboarding", recordRef: targetUserId, outcome: "SUCCESS" }
      );

      const progress = await getOnboardingProgress(targetUserId);
      return NextResponse.json({ success: true, revokedCount: rev, progress });
    }

    // 5. Admin-Assisted Onboarding Recovery / Controlled Reset
    if (action === "admin_reset_onboarding") {
      const targetUserId = String(body.targetUserId || "").trim();
      const senderMailboxId = body.senderMailboxId ? String(body.senderMailboxId).trim() : "";
      const resetMfa = Boolean(body.resetMfa);
      const resetPasskeys = Boolean(body.resetPasskeys);
      const sendEmail = Boolean(body.sendEmail && senderMailboxId);

      if (!targetUserId) {
        return NextResponse.json({ error: "Target user ID is required." }, { status: 400 });
      }
      if (targetUserId === admin.userId) {
        return NextResponse.json({ error: "Administrators cannot reset their own onboarding lockouts." }, { status: 400 });
      }

      const before = await getOnboardingProgress(targetUserId);
      if (!before) {
        return NextResponse.json({ error: "Target user not found." }, { status: 404 });
      }

      const { rawToken, tokenHash } = generateActivationToken();
      const invitationId = "inv_" + crypto.randomBytes(10).toString("hex");
      const expiresAtIso = new Date(Date.now() + ONBOARDING_TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString();
      const placeholderSecret = crypto.randomBytes(48).toString("base64url");
      const placeholderHash = hashPassword(placeholderSecret);

      await withTransaction(async (client) => {
        await client.query(
          `UPDATE user_invitations
           SET status = 'revoked', revoked_at = NOW(), revoked_by = $1, revoke_reason = 'Superseded by Admin Onboarding Recovery', updated_at = NOW()
           WHERE user_id = $2 AND status = 'pending'`,
          [admin.email, targetUserId]
        );

        await client.query(
          `UPDATE users
           SET password = $1,
               status = 'inactive',
               must_change_password = true,
               passkey_first_enabled = false,
               onboarding_required = true,
               onboarding_status = 'Invitation Pending',
               onboarding_password_set_at = NULL,
               onboarding_recovery_acked_at = NULL,
               onboarding_completed_at = NULL,
               mfa_enabled = CASE WHEN $2 THEN false ELSE mfa_enabled END,
               mfa_secret_enc = CASE WHEN $2 THEN NULL ELSE mfa_secret_enc END,
               mfa_recovery_hashes = CASE WHEN $2 THEN '[]'::jsonb ELSE mfa_recovery_hashes END,
               mfa_last_used_step = CASE WHEN $2 THEN NULL ELSE mfa_last_used_step END,
               updated_at = NOW()
           WHERE id = $3`,
          [placeholderHash, resetMfa, targetUserId]
        );

        if (resetPasskeys) {
          await client.query(
            `UPDATE user_passkeys
             SET revoked_at = NOW(), revoked_by = $1, revoke_reason = 'Admin Onboarding Recovery Reset'
             WHERE user_id = $2 AND revoked_at IS NULL`,
            [admin.email, targetUserId]
          );
        }

        await client.query(
          `INSERT INTO user_invitations (
             id, user_id, email, token_hash, status, expires_at, delivery_status, created_by, created_by_name
           )
           VALUES ($1, $2, $3, $4, 'pending', $5, 'pending', $6, $7)`,
          [invitationId, targetUserId, before.email, tokenHash, expiresAtIso, admin.email, admin.name]
        );
      });

      if (resetPasskeys) {
        await revokeAllUserPasskeys(targetUserId, admin.email, "Admin Onboarding Recovery Reset").catch(() => {});
      }
      await revokeAllUserSessions(targetUserId);

      void createSecurityAlert({
        severity: "warning",
        category: "onboarding_recovery",
        title: "Admin-Assisted Onboarding Recovery Initiated",
        message: `${admin.email} reset onboarding state for ${before.email} (resetMfa=${resetMfa}, resetPasskeys=${resetPasskeys}).`,
        actorEmail: admin.email,
        targetRef: targetUserId,
      });

      await logAudit(
        admin.userId,
        "ONBOARDING_ADMIN_RECOVERY",
        { targetUserId, targetEmail: before.email, resetMfa, resetPasskeys, sendEmail },
        { actorName: admin.name, module: "onboarding", recordRef: targetUserId, outcome: "SUCCESS" }
      );

      let emailDelivery: any = { sent: false };
      if (sendEmail) {
        const erpUrl = getErpPortalUrl(reqOrigin);
        const activationUrl = buildActivationUrl(rawToken, reqOrigin);
        const emailPayload = {
          employeeName: before.name,
          employeeId: before.employeeId,
          workEmail: before.email,
          roleLabel: before.roleName || before.role,
          departmentLabel: before.departmentName,
          designationLabel: before.designationName,
          erpUrl,
          activationUrl,
          expiresAtIso,
          senderEmail: "",
          adminName: admin.name,
        };
        emailDelivery = await sendOnboardingInvitationEmail({
          actingAdmin: admin,
          mailboxId: senderMailboxId,
          targetUserId,
          invitationId,
          emailPayload,
          redactedHtmlForLog: buildEmployeeOnboardingEmailHtml({
            ...emailPayload,
            activationUrl: buildRedactedActivationUrl(reqOrigin),
            senderEmail: "redacted@avenautomation.in",
          }),
        });
      }

      const progress = await getOnboardingProgress(targetUserId);
      return NextResponse.json({ success: true, invitationId, emailDelivery, progress });
    }

    return NextResponse.json({ error: "Unsupported onboarding admin action." }, { status: 400 });
  } catch (err: any) {
    if (err?.code === "23505" || err?.message === "DUPLICATE_EMAIL") {
      return NextResponse.json({ error: "An account with this work email already exists." }, { status: 409 });
    }
    console.error("Onboarding admin POST error:", err?.message || err);
    return NextResponse.json({ error: "Failed to process onboarding request." }, { status: 500 });
  }
}
