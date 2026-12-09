import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { query, initDb, isProduction } from "@/lib/db";
import {
  authenticateRequest,
  checkRateLimit,
  createSecurityAlert,
  createSession,
  extractTrustedIp,
  hashToken,
  logAudit,
  recordFailedLogin,
  revokeAllUserSessions,
  verifyPassword,
} from "@/lib/auth";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { applyDeviceCookie, evaluateTrustedDevice } from "@/lib/device-trust";
import { getFeatureFlags } from "@/lib/feature-flags";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";
import {
  buildOtpAuthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyAndConsumeRecoveryCode,
  verifyTotpCode,
} from "@/lib/totp";

async function startMfaEnrollmentChallenge(userId: string) {
  await initDb();
  const uRes = await query(`SELECT id, email, mfa_enabled FROM users WHERE id = $1`, [userId]);
  const row = uRes?.rows[0];
  if (!row) {
    return NextResponse.json({ error: "User record not found." }, { status: 404 });
  }
  if (row.mfa_enabled) {
    return NextResponse.json({ mfaEnabled: true, message: "MFA is already active on this account." });
  }

  const secret = generateTotpSecret();
  const otpAuthUri = buildOtpAuthUri(row.email, "AVEN Master ERP", secret);
  const qrDataUrl = await QRCode.toDataURL(otpAuthUri, { width: 220, margin: 1 });
  const challengeToken = crypto.randomBytes(24).toString("hex");
  const challengeId = "chal_" + crypto.randomBytes(8).toString("hex");

  await query(
    `INSERT INTO auth_challenges (id, user_id, purpose, challenge_token_hash, temp_secret_enc, expires_at)
     VALUES ($1, $2, 'mfa_enroll', $3, $4, $5)`,
    [
      challengeId,
      row.id,
      hashToken(challengeToken),
      encryptSecret(secret),
      new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    ]
  );

  return NextResponse.json({
    mfaEnabled: false,
    challengeToken,
    qrDataUrl,
    manualKey: secret,
  });
}

// GET /api/auth/mfa — Generate QR & temp secret for authenticated user's MFA enrollment
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    return await startMfaEnrollmentChallenge(auth.user.userId);
  } catch (err: any) {
    console.error("MFA setup error:", err);
    return NextResponse.json({ error: "Failed to initialize MFA enrollment." }, { status: 500 });
  }
}

// POST /api/auth/mfa — enroll_start | enroll_confirm | verify_login | reset_mfa
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || "");
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";

    if (action === "enroll_start") {
      const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
      if ("error" in auth) {
        return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
      }
      return await startMfaEnrollmentChallenge(auth.user.userId);
    }

    if (action === "enroll_confirm") {
      const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
      if ("error" in auth) {
        return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
      }
      const { challengeToken, code, currentPassword } = body;
      if (!challengeToken || !code || !currentPassword) {
        return NextResponse.json(
          { error: "Current password, challenge token, and 6-digit authenticator code are required." },
          { status: 400 }
        );
      }

      const uRes = await query(`SELECT id, email, password FROM users WHERE id = $1`, [auth.user.userId]);
      const userRow = uRes?.rows[0];
      if (!userRow || !verifyPassword(String(currentPassword), userRow.password || "")) {
        return NextResponse.json({ error: "Current password verification failed." }, { status: 401 });
      }

      const cRes = await query(
        `SELECT id, temp_secret_enc, attempts, max_attempts, consumed, expires_at
         FROM auth_challenges
         WHERE challenge_token_hash = $1 AND user_id = $2 AND purpose = 'mfa_enroll'`,
        [hashToken(String(challengeToken)), auth.user.userId]
      );
      const chal = cRes?.rows[0];
      if (!chal || chal.consumed || new Date(chal.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: "Enrollment challenge expired or invalid." }, { status: 400 });
      }
      if (chal.attempts >= chal.max_attempts) {
        return NextResponse.json({ error: "Maximum OTP attempts exceeded." }, { status: 429 });
      }

      const secret = decryptSecret(chal.temp_secret_enc);
      const check = verifyTotpCode(secret, String(code));
      if (!check.valid) {
        await query(`UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = $1`, [chal.id]);
        return NextResponse.json({ error: "Invalid 6-digit authenticator code." }, { status: 401 });
      }

      const recoveryCodes = generateRecoveryCodes(8);
      const recoveryHashes = recoveryCodes.map(hashRecoveryCode);

      await query(
        `UPDATE users
         SET mfa_enabled = true,
             mfa_secret_enc = $1,
             mfa_recovery_hashes = $2,
             mfa_enrolled_at = CURRENT_TIMESTAMP,
             mfa_last_used_step = $3,
             onboarding_status = CASE
               WHEN COALESCE(onboarding_required, false) = true AND onboarding_status IN ('Invitation Pending', 'Invitation Sent', 'Invitation Delivery Failed', 'Password Configured')
               THEN 'Authenticator Configured'
               ELSE onboarding_status
             END
         WHERE id = $4`,
        [encryptSecret(secret), JSON.stringify(recoveryHashes), check.matchedStep || null, auth.user.userId]
      );
      // Mark only the caller's current session as MFA-verified (and passkey_enroll step-up authorized during onboarding)
      // since they just cryptographically proved currentPassword + live TOTP
      await query(
        `UPDATE sessions
         SET mfa_verified = true,
             step_up_verified_at = CASE WHEN COALESCE(onboarding_required, false) = true THEN NOW() ELSE step_up_verified_at END,
             step_up_purpose = CASE WHEN COALESCE(onboarding_required, false) = true THEN 'passkey_enroll' ELSE step_up_purpose END
         WHERE id = $1 AND user_id = $2`,
        [auth.user.id, auth.user.userId]
      );
      await query(`UPDATE auth_challenges SET consumed = true WHERE id = $1`, [chal.id]);

      await logAudit(auth.user.userId, "MFA_ENROLLED", { email: auth.user.email }, {
        actorName: auth.user.name,
        module: "security",
        outcome: "SUCCESS",
      });

      return NextResponse.json({
        success: true,
        recoveryCodes,
        message: "Two-Factor Authentication enabled. Save these single-use recovery codes securely.",
      });
    }

    if (action === "verify_login") {
      const { challengeToken, code, recoveryCode } = body;
      if (!challengeToken || (!code && !recoveryCode)) {
        return NextResponse.json({ error: "Challenge token and OTP or recovery code are required." }, { status: 400 });
      }

      const rateKey = `mfa:${ip}`;
      const rateCheck = await checkRateLimit(rateKey);
      if (!rateCheck.allowed) {
        return NextResponse.json(
          { error: `Too many MFA attempts. Try again in ${rateCheck.waitSeconds}s.` },
          { status: 429 }
        );
      }

      const cRes = await query(
        `SELECT id, user_id, attempts, max_attempts, consumed, expires_at
         FROM auth_challenges
         WHERE challenge_token_hash = $1 AND purpose = 'mfa_login'`,
        [hashToken(String(challengeToken))]
      );
      const chal = cRes?.rows[0];
      if (!chal || chal.consumed || new Date(chal.expires_at).getTime() <= Date.now()) {
        await recordFailedLogin(rateKey);
        return NextResponse.json({ error: "MFA challenge expired or invalid. Please sign in again." }, { status: 401 });
      }
      if (chal.attempts >= chal.max_attempts) {
        return NextResponse.json({ error: "Maximum MFA verification attempts exceeded." }, { status: 429 });
      }

      const uRes = await query(
        `SELECT u.*, r.slug AS role_slug, r.permissions AS role_permissions,
                COALESCE(r.workspace_label, '') AS role_workspace_label
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.id = $1`,
        [chal.user_id]
      )
        .catch(() =>
          query(
            `SELECT u.*, r.slug AS role_slug, r.permissions AS role_permissions
             FROM users u
             LEFT JOIN roles r ON u.role_id = r.id
             WHERE u.id = $1`,
            [chal.user_id]
          )
        )
        .catch(() => query(`SELECT * FROM users WHERE id = $1`, [chal.user_id]));
      const userRow = uRes?.rows[0];
      if (!userRow || userRow.status !== "active" || (userRow.approval_status && userRow.approval_status !== "Approved")) {
        return NextResponse.json({ error: "Account is not approved or active." }, { status: 403 });
      }

      let verified = false;
      let matchedStep: number | undefined;
      if (recoveryCode) {
        const hashes = Array.isArray(userRow.mfa_recovery_hashes) ? userRow.mfa_recovery_hashes : [];
        const rec = verifyAndConsumeRecoveryCode(String(recoveryCode), hashes);
        if (rec.valid) {
          verified = true;
          await query(`UPDATE users SET mfa_recovery_hashes = $1 WHERE id = $2`, [
            JSON.stringify(rec.remainingHashes),
            userRow.id,
          ]);
        }
      } else {
        const secret = decryptSecret(userRow.mfa_secret_enc);
        const totp = verifyTotpCode(secret, String(code), userRow.mfa_last_used_step);
        if (totp.valid) {
          verified = true;
          matchedStep = totp.matchedStep;
        }
      }

      if (!verified) {
        await query(`UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = $1`, [chal.id]);
        await recordFailedLogin(rateKey);
        await logAudit(userRow.id, "MFA_VERIFICATION_FAILED", { ip }, { module: "auth", outcome: "FAILURE" });
        return NextResponse.json({ error: "Invalid MFA code or recovery code." }, { status: 401 });
      }

      // Consume challenge atomically & record replay step
      await query(`UPDATE auth_challenges SET consumed = true WHERE id = $1`, [chal.id]);
      if (matchedStep !== undefined) {
        await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [matchedStep, userRow.id]);
      }

      const canonicalRole = normalizeRole(userRow.role);
      const devCheck = await evaluateTrustedDevice({
        req,
        userId: userRow.id,
        userEmail: userRow.email,
        role: canonicalRole,
        roleSlug: userRow.role_slug || null,
        permissions: Array.isArray(userRow.permissions) ? userRow.permissions : null,
        rolePermissions: Array.isArray(userRow.role_permissions) ? userRow.role_permissions : null,
        ip,
        ua,
        rememberDevice: body.trustDevice !== false,
      });
      if (devCheck.allowed === false) {
        return devCheck.response;
      }
      const deviceId = devCheck.deviceId;

      const mustChangePassword = Boolean(userRow.must_change_password) || (userRow.password_expires_at && new Date(userRow.password_expires_at).getTime() <= Date.now());
      const onboardingRequired = Boolean(userRow.onboarding_required);
      const onboardingStatus = String(userRow.onboarding_status || "Legacy_Exempt");
      const session = await createSession(
        {
          id: userRow.id,
          email: userRow.email,
          name: userRow.name,
          role: canonicalRole,
          permissions: userRow.permissions,
          status: userRow.status,
          password_expires_at: userRow.password_expires_at,
        },
        {
          mustChangePassword,
          onboardingRequired,
          onboardingStatus,
          passwordExpiresAt: userRow.password_expires_at ? new Date(userRow.password_expires_at).toISOString() : null,
          mfaVerified: true,
          deviceVerified: true,
          deviceId,
          ipApprox: ip,
          userAgent: ua,
        }
      );

      const safeUser = {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: session.role,
        roleId: userRow.role_id || null,
        roleSlug: userRow.role_slug || session.role,
        workspaceLabel: userRow.role_workspace_label || null,
        permissions: Array.from(resolveEffectivePermissions({
          role: session.role,
          roleSlug: userRow.role_slug,
          permissions: userRow.permissions,
          rolePermissions: Array.isArray(userRow.role_permissions) ? userRow.role_permissions : null,
        })),
        status: userRow.status,
        must_change_password: mustChangePassword,
        onboarding_required: onboardingRequired,
        onboarding_status: onboardingStatus,
        password_expires_at: session.passwordExpiresAt,
      };

      const res = NextResponse.json({
        success: true,
        user: safeUser,
        featureFlags: getFeatureFlags(),
        mustChangePassword,
        onboardingRequired,
        onboardingStatus,
        session: {
          expiresAt: session.expiresAt.toISOString(),
          token: session.token,
          mustChangePassword,
          onboardingRequired,
          onboardingStatus,
          passwordExpiresAt: session.passwordExpiresAt,
        },
      });

      res.cookies.set("aven_session", session.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        expires: session.expiresAt,
      });
      applyDeviceCookie(res, devCheck);
      return res;
    }

    if (action === "reset_mfa") {
      const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
      if ("error" in auth) {
        return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
      }
      const { targetUserId, adminPassword } = body;
      if (!targetUserId || !adminPassword) {
        return NextResponse.json({ error: "Target user ID and Admin password confirmation are required." }, { status: 400 });
      }
      const adminRes = await query(`SELECT password FROM users WHERE id = $1`, [auth.user.userId]);
      if (!adminRes?.rows[0] || !verifyPassword(String(adminPassword), adminRes.rows[0].password || "")) {
        return NextResponse.json({ error: "Admin password verification failed." }, { status: 401 });
      }

      await query(
        `UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL, mfa_recovery_hashes = '[]'::jsonb, mfa_last_used_step = NULL WHERE id = $1`,
        [targetUserId]
      );
      await revokeAllUserSessions(String(targetUserId));
      await createSecurityAlert({
        severity: "critical",
        category: "mfa_reset",
        title: "User MFA Reset by Admin",
        message: `${auth.user.email} reset MFA for user ${targetUserId} and revoked active sessions.`,
        actorEmail: auth.user.email,
        targetRef: String(targetUserId),
      });
      await logAudit(auth.user.userId, "MFA_RESET", { targetUserId }, { actorName: auth.user.name, module: "security", outcome: "SUCCESS" });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unsupported MFA action." }, { status: 400 });
  } catch (err: any) {
    console.error("MFA POST error:", err);
    return NextResponse.json({ error: "MFA operation failed." }, { status: 500 });
  }
}
