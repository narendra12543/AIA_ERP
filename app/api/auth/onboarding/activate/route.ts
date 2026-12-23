import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { withTransaction } from "@/lib/db-integrity";
import {
  DEFAULT_PASSWORD_EXPIRY_DAYS,
  PASSWORD_HISTORY_LIMIT,
  checkOriginCsrf,
  checkRateLimit,
  createSecurityAlert,
  createSession,
  extractTrustedIp,
  getSessionCookieExpiry,
  hashPassword,
  hashToken,
  logAudit,
  recordFailedLogin,
  resetLoginAttempts,
  validatePasswordStrength,
  verifyPassword,
} from "@/lib/auth";
import { applyDeviceCookie, evaluateTrustedDevice } from "@/lib/device-trust";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function maskEmail(email: string): string {
  const [local, domain] = String(email || "").split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, 2);
  return `${prefix}${"*".repeat(Math.max(2, local.length - 2))}@${domain}`;
}

function noReferrerHeaders() {
  return {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  };
}

// Scanner-safe verification: NEVER consumes the single-use invitation token on GET!
export async function GET(req: NextRequest) {
  const ip = extractTrustedIp(req);
  const rate = await checkRateLimit(`onb_get:${ip}`, 30);
  if (!rate.allowed) {
    return NextResponse.json(
      { valid: false, error: `Too many requests. Please try again in ${rate.waitSeconds}s.` },
      { status: 429, headers: noReferrerHeaders() }
    );
  }

  const rawToken = String(req.nextUrl.searchParams.get("token") || "").trim();
  if (!rawToken || rawToken.length < 20) {
    return NextResponse.json(
      {
        valid: false,
        error: "This activation link is invalid, expired, or has already been used. Please request a fresh invitation from your AVEN360 Administrator.",
      },
      { status: 400, headers: noReferrerHeaders() }
    );
  }

  try {
    await initDb();
    const tokenHash = hashToken(rawToken);
    const res = await query(
      `SELECT ui.id, ui.status, ui.expires_at, ui.consumed_at, ui.revoked_at,
              u.id AS user_id, u.name, u.email, u.role, u.offboarded_at,
              r.name AS role_name, d.name AS department_name, ds.name AS designation_name,
              ep.employee_id
       FROM user_invitations ui
       JOIN users u ON ui.user_id = u.id
       LEFT JOIN roles r ON u.role_id = r.id
       LEFT JOIN departments d ON u.department_id = d.id
       LEFT JOIN designations ds ON u.designation_id = ds.id
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id
       WHERE ui.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );

    const row = res?.rows[0];
    if (
      !row ||
      row.status !== "pending" ||
      row.consumed_at ||
      row.revoked_at ||
      row.offboarded_at ||
      new Date(row.expires_at).getTime() <= Date.now()
    ) {
      await recordFailedLogin(`onb_get:${ip}`, 30);
      return NextResponse.json(
        {
          valid: false,
          error: "This activation link is invalid, expired, or has already been used. Please contact your AVEN360 Administrator for a fresh invitation.",
        },
        { status: 404, headers: noReferrerHeaders() }
      );
    }

    return NextResponse.json(
      {
        valid: true,
        employeeName: row.name,
        maskedEmail: maskEmail(row.email),
        roleName: row.role_name || normalizeRole(row.role),
        departmentName: row.department_name || null,
        designationName: row.designation_name || null,
        employeeId: row.employee_id || null,
        expiresAt: new Date(row.expires_at).toISOString(),
      },
      { status: 200, headers: noReferrerHeaders() }
    );
  } catch (err: any) {
    console.error("Onboarding activate GET error:", err?.message || err);
    return NextResponse.json(
      { valid: false, error: "Unable to verify activation link right now." },
      { status: 500, headers: noReferrerHeaders() }
    );
  }
}

// Explicit form POST consumes token atomically inside transaction after validating password strength
export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json(
      { error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" },
      { status: 403, headers: noReferrerHeaders() }
    );
  }

  const ip = extractTrustedIp(req);
  const ua = req.headers.get("user-agent") || "";
  const rate = await checkRateLimit(`onb_post:${ip}`, 15);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Too many activation attempts. Try again in ${rate.waitSeconds}s.` },
      { status: 429, headers: noReferrerHeaders() }
    );
  }

  try {
    await initDb();
    const body = await req.json();
    const rawToken = String(body.token || "").trim();
    const newPassword = String(body.newPassword || "");
    const confirmPassword = String(body.confirmPassword || "");

    if (!rawToken || rawToken.length < 20) {
      await recordFailedLogin(`onb_post:${ip}`, 15);
      return NextResponse.json(
        { error: "Valid activation token is required." },
        { status: 400, headers: noReferrerHeaders() }
      );
    }

    if (!newPassword || !confirmPassword || newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: "Personal password and confirmation must match." },
        { status: 400, headers: noReferrerHeaders() }
      );
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return NextResponse.json(
        { error: strength.error },
        { status: 400, headers: noReferrerHeaders() }
      );
    }

    const tokenHash = hashToken(rawToken);
    const newHash = hashPassword(newPassword);
    const nowIso = new Date().toISOString();

    const activatedUser = await withTransaction(async (client) => {
      // Atomic single-use token consumption: concurrent requests will have 0 rows on the loser!
      const invRes = await client.query(
        `UPDATE user_invitations
         SET status = 'consumed',
             consumed_at = NOW(),
             updated_at = NOW()
         WHERE token_hash = $1
           AND status = 'pending'
           AND consumed_at IS NULL
           AND revoked_at IS NULL
           AND expires_at > NOW()
         RETURNING id, user_id, email`,
        [tokenHash]
      );

      if (invRes.rows.length === 0) {
        return null;
      }

      const inv = invRes.rows[0];
      const uRes = await client.query(
        `SELECT u.*, r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.id = $1 FOR UPDATE OF u`,
        [inv.user_id]
      ).catch(() => client.query(`SELECT * FROM users WHERE id = $1 FOR UPDATE`, [inv.user_id]));
      const userRow = uRes.rows[0];
      if (!userRow || userRow.offboarded_at) {
        throw new Error("USER_UNAVAILABLE");
      }

      const history: string[] = Array.isArray(userRow.password_history) ? userRow.password_history : [];
      for (const oldHash of history.slice(0, PASSWORD_HISTORY_LIMIT)) {
        if (verifyPassword(newPassword, oldHash)) {
          throw new Error("PASSWORD_REUSED");
        }
      }

      const policyDays = Number(userRow.password_policy_days || DEFAULT_PASSWORD_EXPIRY_DAYS) || DEFAULT_PASSWORD_EXPIRY_DAYS;
      const pwExpiresIso = new Date(Date.now() + policyDays * 24 * 60 * 60 * 1000).toISOString();
      const updatedHistory = [newHash, ...history].filter(Boolean).slice(0, PASSWORD_HISTORY_LIMIT);

      await client.query(
        `UPDATE users
         SET password = $1,
             status = 'active',
             approval_status = 'Approved',
             approved_at = COALESCE(approved_at, NOW()),
             must_change_password = false,
             password_changed_at = $2,
             password_expires_at = $3,
             password_history = $4,
             onboarding_required = true,
             onboarding_status = 'Password Configured',
             onboarding_started_at = COALESCE(onboarding_started_at, NOW()),
             onboarding_password_set_at = NOW(),
             last_login_at = NOW(),
             updated_at = NOW()
         WHERE id = $5`,
        [newHash, nowIso, pwExpiresIso, JSON.stringify(updatedHistory), userRow.id]
      );

      // Revoke any pre-existing sessions
      await client.query(`DELETE FROM sessions WHERE user_id = $1`, [userRow.id]);

      return {
        invitationId: inv.id,
        userRow: {
          ...userRow,
          password_expires_at: pwExpiresIso,
        },
      };
    });

    if (!activatedUser) {
      await recordFailedLogin(`onb_post:${ip}`, 15);
      return NextResponse.json(
        {
          error: "This activation link is invalid, expired, or has already been used.",
          code: "INVITATION_INVALID_OR_USED",
        },
        { status: 400, headers: noReferrerHeaders() }
      );
    }

    await resetLoginAttempts(`onb_post:${ip}`);
    const { userRow, invitationId } = activatedUser;
    const canonicalRole = normalizeRole(userRow.role);

    await logAudit(
      userRow.id,
      "ONBOARDING_PASSWORD_ACTIVATED",
      { email: userRow.email, invitationId, ip },
      { actorName: userRow.name, module: "onboarding", recordRef: userRow.id, outcome: "SUCCESS" }
    );

    // Honor existing Trusted Device Approval Policy without silent auto-approval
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
      await query(
        `UPDATE users
         SET onboarding_device_pending = true,
             onboarding_status = 'Device Approval Pending',
             updated_at = NOW()
         WHERE id = $1`,
        [userRow.id]
      ).catch(() => {});

      const errData = await devCheck.response.json().catch(() => ({
        error: "Device approval required. Please contact your administrator to approve this device.",
        code: "DEVICE_PENDING_APPROVAL",
      }));

      const outRes = NextResponse.json(
        {
          ...errData,
          passwordConfigured: true,
        },
        { status: devCheck.response.status, headers: noReferrerHeaders() }
      );
      const setCookies =
        typeof (devCheck.response.headers as any).getSetCookie === "function"
          ? (devCheck.response.headers as any).getSetCookie()
          : [];
      if (setCookies.length > 0) {
        for (const sc of setCookies) outRes.headers.append("set-cookie", sc);
      } else {
        const setCookie = devCheck.response.headers.get("set-cookie");
        if (setCookie) outRes.headers.set("set-cookie", setCookie);
      }
      return outRes;
    }

    await query(
      `UPDATE users SET onboarding_device_pending = false, updated_at = NOW() WHERE id = $1`,
      [userRow.id]
    ).catch(() => {});

    // Issue restricted onboarding session (business endpoints blocked via 403 ONBOARDING_REQUIRED)
    const session = await createSession(
      {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: canonicalRole,
        permissions: Array.isArray(userRow.permissions) ? userRow.permissions : undefined,
        status: "active",
        password_expires_at: userRow.password_expires_at,
      },
      {
        mustChangePassword: false,
        onboardingRequired: true,
        onboardingStatus: "Password Configured",
        passwordExpiresAt: userRow.password_expires_at,
        mfaVerified: false,
        deviceVerified: true,
        deviceId: devCheck.deviceId,
        ipApprox: ip,
        userAgent: ua,
        authMethod: "password",
      }
    );

    void createSecurityAlert({
      severity: "info",
      category: "onboarding_started",
      title: "Employee Account Activated — Onboarding In Progress",
      message: `${userRow.email} activated their account and configured a personal password.`,
      actorEmail: userRow.email,
      targetRef: userRow.id,
    });

    const safeUser = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: session.role,
      permissions: Array.from(resolveEffectivePermissions({ role: session.role, permissions: userRow.permissions })),
      status: "active",
      must_change_password: false,
      onboarding_required: true,
      onboarding_status: "Password Configured",
      password_expires_at: userRow.password_expires_at,
    };

    const res = NextResponse.json(
      {
        success: true,
        user: safeUser,
        onboardingRequired: true,
        onboardingStatus: "Password Configured",
        session: {
          expiresAt: session.expiresAt.toISOString(),
          sessionPolicy: session.sessionPolicy || "fixed",
          token: session.token,
          mustChangePassword: false,
          onboardingRequired: true,
          onboardingStatus: "Password Configured",
          passwordExpiresAt: userRow.password_expires_at,
        },
      },
      { status: 200, headers: noReferrerHeaders() }
    );

    res.cookies.set("aven_session", session.token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      expires: getSessionCookieExpiry(session),
    });
    applyDeviceCookie(res, devCheck);
    return res;
  } catch (err: any) {
    if (err?.message === "PASSWORD_REUSED") {
      return NextResponse.json(
        { error: `Cannot reuse any of your last ${PASSWORD_HISTORY_LIMIT} passwords.` },
        { status: 400, headers: noReferrerHeaders() }
      );
    }
    if (err?.message === "USER_UNAVAILABLE") {
      return NextResponse.json(
        { error: "This account is no longer eligible for activation." },
        { status: 403, headers: noReferrerHeaders() }
      );
    }
    console.error("Onboarding activate POST error:", err?.message || err);
    return NextResponse.json(
      { error: "Failed to activate account. Please retry." },
      { status: 500, headers: noReferrerHeaders() }
    );
  }
}
