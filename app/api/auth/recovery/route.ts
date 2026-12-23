import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import {
  DEFAULT_PASSWORD_EXPIRY_DAYS,
  ENABLE_PASSWORD_EXPIRY,
  checkOriginCsrf,
  checkRateLimit,
  createSecurityAlert,
  createSession,
  extractTrustedIp,
  getSessionCookieExpiry,
  hashToken,
  logAudit,
  recordFailedLogin,
  verifyPassword,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { applyDeviceCookie, evaluateTrustedDevice } from "@/lib/device-trust";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";
import { verifyAndConsumeRecoveryCode, verifyTotpCode } from "@/lib/totp";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }

  const ip = extractTrustedIp(req);
  const ua = req.headers.get("user-agent") || "";

  try {
    const body = await req.json();
    const action = String(body.action || "");
    const email = String(body.email || "").trim().toLowerCase();

    if (!email) {
      return NextResponse.json({ error: "Work email address is required." }, { status: 400 });
    }

    // Separate recovery rate limit; recovery MUST NEVER reset existing login failure counters!
    const recAcctKey = `rec_acct:${email}`;
    const recIpKey = `rec_ip:${ip}`;
    const [acctRate, ipRate] = await Promise.all([
      checkRateLimit(recAcctKey, 5),
      checkRateLimit(recIpKey, 15),
    ]);
    if (!acctRate.allowed || !ipRate.allowed) {
      const wait = Math.max(acctRate.waitSeconds || 0, ipRate.waitSeconds || 0, 60);
      return NextResponse.json(
        { error: `Too many recovery attempts. Please try again in ${wait}s.` },
        { status: 429 }
      );
    }

    await initDb();

    if (action === "request_admin_recovery") {
      const reason = String(body.reason || "Lost Passkey / device unavailable").trim().slice(0, 400);
      const uRes = await query(
        `SELECT id, email, name, status, approval_status, offboarded_at FROM users WHERE LOWER(email) = $1 LIMIT 1`,
        [email]
      );
      const u = uRes?.rows[0];
      if (u && u.status === "active" && !u.offboarded_at && (!u.approval_status || u.approval_status === "Approved")) {
        const reqId = "rec_" + crypto.randomBytes(10).toString("hex");
        const exp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        await query(
          `INSERT INTO auth_recovery_requests (id, user_id, requested_email, method, reason, status, ip_approx, expires_at)
           VALUES ($1, $2, $3, 'admin_assisted', $4, 'Pending Approval', $5, $6)`,
          [reqId, u.id, u.email, reason, ip, exp]
        );
        void createSecurityAlert({
          severity: "warning",
          category: "account_recovery",
          title: "Account Recovery Requested",
          message: `${u.email} submitted an Admin-assisted recovery request from IP ${ip}: ${reason}`,
          actorEmail: u.email,
          targetRef: reqId,
        });
        await logAudit(u.id, "RECOVERY_REQUESTED", { email: u.email, reason, ip }, { actorName: u.name, module: "security", recordRef: reqId, outcome: "SUCCESS" });
      }
      // Uniform non-enumerating response
      return NextResponse.json({
        success: true,
        message: "If an eligible account matches, your recovery request has been logged for Administrator review.",
      });
    }

    if (action === "verify_recovery") {
      const password = String(body.password || "");
      const totpCode = String(body.totpCode || "").trim();
      const recoveryCode = String(body.recoveryCode || "").trim();

      if (!password || (!totpCode && !recoveryCode)) {
        return NextResponse.json(
          { error: "Password and either an Authenticator code or single-use Recovery Code are required." },
          { status: 400 }
        );
      }

      const uRes = await query(
        `SELECT u.*, r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE LOWER(u.email) = $1
         LIMIT 1`,
        [email]
      ).catch(() => query(`SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1`, [email]));
      const userRow = uRes?.rows[0];
      if (!userRow) {
        await recordFailedLogin(recAcctKey, 5);
        await recordFailedLogin(recIpKey, 15);
        return NextResponse.json({ error: "Recovery verification failed." }, { status: 401 });
      }

      if (
        userRow.status !== "active" ||
        userRow.offboarded_at ||
        (userRow.approval_status && userRow.approval_status !== "Approved")
      ) {
        return NextResponse.json({ error: "Account is inactive or not approved." }, { status: 403 });
      }

      if (!verifyPassword(password, userRow.password || "")) {
        await recordFailedLogin(recAcctKey, 5);
        await recordFailedLogin(recIpKey, 15);
        await logAudit(userRow.id, "RECOVERY_FAILED_PASSWORD", { ip }, { module: "auth", outcome: "FAILURE" });
        return NextResponse.json({ error: "Recovery verification failed." }, { status: 401 });
      }

      if (!userRow.mfa_enabled) {
        await recordFailedLogin(recAcctKey, 5);
        return NextResponse.json(
          { error: "Two-Factor Authenticator / recovery codes are not enrolled on this account. Contact Administrator." },
          { status: 403 }
        );
      }

      let mfaVerified = false;
      let matchedStep: number | undefined;

      if (recoveryCode) {
        const hashes = Array.isArray(userRow.mfa_recovery_hashes) ? userRow.mfa_recovery_hashes : [];
        const rec = verifyAndConsumeRecoveryCode(recoveryCode, hashes);
        if (rec.valid) {
          mfaVerified = true;
          await query(`UPDATE users SET mfa_recovery_hashes = $1 WHERE id = $2`, [
            JSON.stringify(rec.remainingHashes),
            userRow.id,
          ]);
        }
      } else {
        const secret = decryptSecret(userRow.mfa_secret_enc);
        const totp = verifyTotpCode(secret, totpCode, userRow.mfa_last_used_step);
        if (totp.valid) {
          mfaVerified = true;
          matchedStep = totp.matchedStep;
        }
      }

      if (!mfaVerified) {
        await recordFailedLogin(recAcctKey, 5);
        await recordFailedLogin(recIpKey, 15);
        await logAudit(userRow.id, "RECOVERY_FAILED_MFA", { ip }, { module: "auth", outcome: "FAILURE" });
        return NextResponse.json({ error: "Recovery verification failed." }, { status: 401 });
      }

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
      });
      if (devCheck.allowed === false) {
        return devCheck.response;
      }

      const policyDays = Number(userRow.password_policy_days || DEFAULT_PASSWORD_EXPIRY_DAYS) || DEFAULT_PASSWORD_EXPIRY_DAYS;
      const passwordExpiresAt = userRow.password_expires_at ? new Date(userRow.password_expires_at).toISOString() : null;
      const expiredByDate = ENABLE_PASSWORD_EXPIRY && passwordExpiresAt !== null && new Date(passwordExpiresAt).getTime() <= Date.now();
      // Point 3 strict safeguard: Recovery sessions NEVER bypass password expiry!
      const mustChangePassword = Boolean(userRow.must_change_password) || expiredByDate;

      const session = await createSession(
        {
          id: userRow.id,
          email: userRow.email,
          name: userRow.name,
          role: canonicalRole,
          permissions: Array.isArray(userRow.permissions) ? userRow.permissions : undefined,
          status: userRow.status,
          password_expires_at: passwordExpiresAt,
        },
        {
          mustChangePassword,
          passwordExpiresAt,
          mfaVerified: true,
          deviceVerified: true,
          deviceId: devCheck.deviceId,
          ipApprox: ip,
          userAgent: ua,
          authMethod: "recovery",
        }
      );

      void createSecurityAlert({
        severity: "info",
        category: "account_recovery",
        title: "Account Recovery Sign-In Completed",
        message: `${userRow.email} signed in using verified recovery (${recoveryCode ? "Recovery Code" : "Password+TOTP"}) from IP ${ip}.`,
        actorEmail: userRow.email,
      });
      await logAudit(userRow.id, "RECOVERY_SIGNIN_SUCCESS", { method: recoveryCode ? "recovery_code" : "totp", policyDays, ip }, { actorName: userRow.name, module: "auth", outcome: "SUCCESS" });

      const safeUser = {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: session.role,
        permissions: Array.from(resolveEffectivePermissions({ role: session.role, permissions: userRow.permissions })),
        status: userRow.status,
        must_change_password: mustChangePassword,
        password_expires_at: passwordExpiresAt,
      };

      const res = NextResponse.json({
        success: true,
        user: safeUser,
        mustChangePassword,
        authMethod: "recovery",
        session: {
          expiresAt: session.expiresAt.toISOString(),
          sessionPolicy: session.sessionPolicy || "fixed",
          token: session.token,
          mustChangePassword,
          passwordExpiresAt,
        },
      });
      res.cookies.set("aven_session", session.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        expires: getSessionCookieExpiry(session),
      });
      applyDeviceCookie(res, devCheck);
      return res;
    }

    return NextResponse.json({ error: "Unsupported recovery action." }, { status: 400 });
  } catch (err: any) {
    console.error("Recovery API error:", err?.message || err);
    return NextResponse.json({ error: "Recovery operation failed." }, { status: 500 });
  }
}
