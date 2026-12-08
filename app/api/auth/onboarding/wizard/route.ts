import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { withTransaction } from "@/lib/db-integrity";
import {
  ENABLE_DEVICE_APPROVAL,
  authenticateRequest,
  createSecurityAlert,
  createSession,
  extractTrustedIp,
  logAudit,
  verifyPassword,
  verifyStepUpAuthorization,
} from "@/lib/auth";
import { generateRecoveryCodes, hashRecoveryCode, verifyTotpCode } from "@/lib/totp";
import { decryptSecret } from "@/lib/crypto";
import { evaluateTrustedDevice } from "@/lib/device-trust";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";
import { getOnboardingProgress } from "@/lib/onboarding";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const progress = await getOnboardingProgress(auth.user.userId);
    if (!progress) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }
    return NextResponse.json({ progress });
  } catch (err: any) {
    console.error("Onboarding wizard GET error:", err?.message || err);
    return NextResponse.json({ error: "Failed to load onboarding progress." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const session = auth.user;
  const ip = extractTrustedIp(req);
  const ua = req.headers.get("user-agent") || "";

  try {
    await initDb();
    const body = await req.json();
    const action = String(body.action || "");

    const progress = await getOnboardingProgress(session.userId);
    if (!progress) {
      return NextResponse.json({ error: "Account record not found." }, { status: 404 });
    }

    // Generate / View One-Time Emergency Recovery Codes for Step 5
    if (action === "generate_recovery_codes") {
      if (!progress.mfaConfigured || !progress.primaryPasskeyVerified || !progress.backupPasskeyVerified) {
        return NextResponse.json(
          { error: "Complete Authenticator 2FA, Primary Passkey, and Backup Passkey verification before generating emergency recovery codes." },
          { status: 400 }
        );
      }

      const stepUpOk = await verifyStepUpAuthorization(
        session,
        ["passkey_enroll", "verify_credential", "security_admin", "sensitive_op"],
        600
      );

      if (!stepUpOk) {
        const currentPassword = String(body.currentPassword || "");
        const totpCode = String(body.totpCode || "");
        const uRes = await query(
          `SELECT id, password, mfa_secret_enc, mfa_last_used_step FROM users WHERE id = $1 LIMIT 1`,
          [session.userId]
        );
        const uRow = uRes?.rows[0];
        if (!uRow || !verifyPassword(currentPassword, uRow.password || "")) {
          return NextResponse.json(
            { error: "Confirm your personal password and authenticator code (or Passkey) to issue recovery codes.", code: "STEP_UP_REQUIRED" },
            { status: 403 }
          );
        }
        const secret = decryptSecret(uRow.mfa_secret_enc);
        const totp = verifyTotpCode(secret, totpCode, uRow.mfa_last_used_step);
        if (!totp.valid) {
          return NextResponse.json({ error: "Valid 6-digit authenticator code required." }, { status: 401 });
        }
        if (totp.matchedStep !== undefined) {
          await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [totp.matchedStep, uRow.id]);
        }
      }

      const recoveryCodes = generateRecoveryCodes(8);
      const recoveryHashes = recoveryCodes.map(hashRecoveryCode);
      await query(
        `UPDATE users
         SET mfa_recovery_hashes = $1,
             onboarding_recovery_acked_at = NULL,
             updated_at = NOW()
         WHERE id = $2`,
        [JSON.stringify(recoveryHashes), session.userId]
      );

      await logAudit(
        session.userId,
        "ONBOARDING_RECOVERY_CODES_GENERATED",
        { count: recoveryCodes.length, ip },
        { actorName: session.name, module: "onboarding", recordRef: session.userId, outcome: "SUCCESS" }
      );

      return NextResponse.json({
        success: true,
        recoveryCodes,
        progress: await getOnboardingProgress(session.userId),
      });
    }

    // Explicit Recovery Codes Acknowledgement (Step 5 -> Step 6)
    if (action === "ack_recovery_codes") {
      if (body.confirmed !== true) {
        return NextResponse.json(
          { error: "Please confirm you have securely saved your emergency recovery codes." },
          { status: 400 }
        );
      }
      if (!progress.mfaConfigured || !progress.primaryPasskeyVerified || !progress.backupPasskeyVerified) {
        return NextResponse.json(
          { error: "Prior onboarding steps (2FA + Primary Passkey + Backup Passkey) must be verified first." },
          { status: 400 }
        );
      }
      if (!progress.recoveryCodesConfigured || progress.recoveryCodesRemaining <= 0) {
        return NextResponse.json(
          { error: "Generate your emergency recovery codes before confirming backup." },
          { status: 400 }
        );
      }

      await query(
        `UPDATE users
         SET onboarding_recovery_acked_at = NOW(),
             onboarding_status = CASE
               WHEN COALESCE(onboarding_required, false) = true THEN 'Recovery Codes Acknowledged'
               ELSE onboarding_status
             END,
             updated_at = NOW()
         WHERE id = $1`,
        [session.userId]
      );

      await logAudit(
        session.userId,
        "ONBOARDING_RECOVERY_ACKNOWLEDGED",
        { remaining: progress.recoveryCodesRemaining, ip },
        { actorName: session.name, module: "onboarding", recordRef: session.userId, outcome: "SUCCESS" }
      );

      return NextResponse.json({
        success: true,
        progress: await getOnboardingProgress(session.userId),
      });
    }

    // Step 6: Activate Passkey-First Login & Finalize Mandatory Onboarding
    if (action === "complete_onboarding") {
      if (!progress.passwordConfigured) {
        return NextResponse.json({ error: "Step 1 incomplete: Personal password is not configured." }, { status: 400 });
      }
      if (!progress.mfaConfigured) {
        return NextResponse.json({ error: "Step 2 incomplete: Authenticator TOTP 2FA is not enabled." }, { status: 400 });
      }
      if (!progress.primaryPasskeyVerified) {
        return NextResponse.json({ error: "Step 3 incomplete: Primary Passkey must be registered and verified." }, { status: 400 });
      }
      if (!progress.backupPasskeyVerified) {
        return NextResponse.json(
          { error: "Step 4 incomplete: A distinct Backup Passkey must be registered and verified." },
          { status: 400 }
        );
      }
      if (!progress.recoveryCodesAcknowledged || progress.recoveryCodesRemaining <= 0) {
        return NextResponse.json(
          { error: "Step 5 incomplete: Emergency recovery codes must be saved and confirmed." },
          { status: 400 }
        );
      }

      // Enforce Trusted Device Approval policy before issuing unrestricted ERP session
      const devCheck = await evaluateTrustedDevice({
        req,
        userId: session.userId,
        userEmail: session.email,
        role: session.role,
        ip,
        ua,
      });
      if (devCheck.allowed === false) {
        await query(
          `UPDATE users SET onboarding_device_pending = true, onboarding_status = 'Device Approval Pending', updated_at = NOW() WHERE id = $1`,
          [session.userId]
        ).catch(() => {});
        return devCheck.response;
      }

      const finalRow = await withTransaction(async (client) => {
        // Re-verify passkeys inside transaction with distinct credential check
        const pkRes = await client.query(
          `SELECT credential_id, is_primary, is_backup, verified_at
           FROM user_passkeys
           WHERE user_id = $1 AND revoked_at IS NULL AND verified_at IS NOT NULL`,
          [session.userId]
        );
        const primary = pkRes.rows.find((r: any) => r.is_primary);
        const backup = pkRes.rows.find(
          (r: any) => r.is_backup && (!primary || r.credential_id !== primary.credential_id)
        );
        if (!primary || !backup) {
          throw new Error("PASSKEYS_INCOMPLETE");
        }

        const uRes = await client.query(
          `UPDATE users
           SET passkey_first_enabled = true,
               passkey_enrolled_at = COALESCE(passkey_enrolled_at, NOW()),
               onboarding_required = false,
               onboarding_status = 'Completed',
               onboarding_completed_at = COALESCE(onboarding_completed_at, NOW()),
               onboarding_device_pending = false,
               must_change_password = false,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [session.userId]
        );
        await client.query(`DELETE FROM sessions WHERE user_id = $1`, [session.userId]);
        return { userRow: uRes.rows[0], primaryCredId: primary.credential_id };
      });

      const userRow = finalRow.userRow;
      const canonicalRole = normalizeRole(userRow.role);

      // Issue full active ERP session
      const fullSession = await createSession(
        {
          id: userRow.id,
          email: userRow.email,
          name: userRow.name,
          role: canonicalRole,
          permissions: Array.isArray(userRow.permissions) ? userRow.permissions : undefined,
          status: userRow.status,
          password_expires_at: userRow.password_expires_at ? new Date(userRow.password_expires_at).toISOString() : null,
        },
        {
          mustChangePassword: false,
          onboardingRequired: false,
          onboardingStatus: "Completed",
          passwordExpiresAt: userRow.password_expires_at ? new Date(userRow.password_expires_at).toISOString() : null,
          mfaVerified: true,
          deviceVerified: true,
          deviceId: devCheck.deviceId,
          ipApprox: ip,
          userAgent: ua,
          authMethod: "passkey",
          passkeyCredentialId: finalRow.primaryCredId,
        }
      );

      void createSecurityAlert({
        severity: "info",
        category: "onboarding_completed",
        title: "Employee Security Onboarding Completed",
        message: `${userRow.email} completed mandatory 2FA, Primary/Backup Passkey, recovery code, and Passkey-first setup.`,
        actorEmail: userRow.email,
        targetRef: userRow.id,
      });

      await logAudit(
        userRow.id,
        "ONBOARDING_COMPLETED",
        { email: userRow.email, deviceId: devCheck.deviceId, ip },
        { actorName: userRow.name, module: "onboarding", recordRef: userRow.id, outcome: "SUCCESS" }
      );

      const safeUser = {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: fullSession.role,
        permissions: Array.from(resolveEffectivePermissions({ role: fullSession.role, permissions: userRow.permissions })),
        status: userRow.status,
        must_change_password: false,
        onboarding_required: false,
        onboarding_status: "Completed",
        password_expires_at: fullSession.passwordExpiresAt,
      };

      const nextProgress = await getOnboardingProgress(session.userId);

      const res = NextResponse.json({
        success: true,
        user: safeUser,
        onboardingRequired: false,
        onboardingStatus: "Completed",
        passkeyExpiryExempt: true,
        progress: nextProgress,
        session: {
          expiresAt: fullSession.expiresAt.toISOString(),
          token: fullSession.token,
          mustChangePassword: false,
          onboardingRequired: false,
          onboardingStatus: "Completed",
          passkeyExpiryExempt: true,
          passwordExpiresAt: fullSession.passwordExpiresAt,
        },
      });

      res.cookies.set("aven_session", fullSession.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        expires: fullSession.expiresAt,
      });
      if (devCheck.setNewDeviceCookie && devCheck.deviceToken) {
        res.cookies.set("aven_device", devCheck.deviceToken, {
          httpOnly: true,
          secure: isProduction,
          sameSite: "strict",
          path: "/",
          maxAge: 60 * 60 * 24 * 90,
        });
      }
      return res;
    }

    return NextResponse.json({ error: "Unsupported onboarding wizard action." }, { status: 400 });
  } catch (err: any) {
    if (err?.message === "PASSKEYS_INCOMPLETE") {
      return NextResponse.json(
        { error: "Verified distinct Primary and Backup Passkeys are required before completing onboarding." },
        { status: 400 }
      );
    }
    console.error("Onboarding wizard POST error:", err?.message || err);
    return NextResponse.json({ error: "Failed to advance onboarding setup." }, { status: 500 });
  }
}
