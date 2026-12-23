import { NextRequest, NextResponse } from "next/server";
import { checkOriginCsrf, createSession, extractTrustedIp, getSessionCookieExpiry, logAudit } from "@/lib/auth";
import { query, isProduction } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { verifyDeviceTotpChallengeAndConsume } from "@/lib/device-credential";
import { getFeatureFlags } from "@/lib/feature-flags";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";

    const verified = await verifyDeviceTotpChallengeAndConsume({
      req,
      challengeToken: String(body.challengeToken || ""),
      credentialId: String(body.credentialId || ""),
      signatureB64: String(body.signatureB64 || ""),
      totpCode: String(body.totpCode || ""),
      ip,
      decryptSecretFn: decryptSecret,
    });

    if ("error" in verified) {
      await logAudit(
        null,
        "DEVICE_TOTP_LOGIN_FAILED",
        { reason: verified.code, ip },
        { module: "auth", outcome: "FAILED" }
      ).catch(() => {});
      return NextResponse.json({ error: verified.error, code: verified.code }, { status: verified.status });
    }

    const row = verified.userRow;
    const canonicalRole = normalizeRole(row.role);
    const passwordExpiresAt = row.password_expires_at ? new Date(row.password_expires_at).toISOString() : null;
    const pwExpired = Boolean(passwordExpiresAt && new Date(passwordExpiresAt).getTime() <= Date.now());
    // Approved Device + TOTP is NOT Passkey authentication — ordinary password expiry still applies cleanly
    const effectiveMustChangePassword = Boolean(row.must_change_password) || pwExpired;
    const onboardingRequired = Boolean(row.onboarding_required);
    const onboardingStatus = String(row.onboarding_status || "Legacy_Exempt");

    const session = await createSession(
      {
        id: row.id,
        email: row.email,
        name: row.name,
        role: canonicalRole,
        permissions: Array.isArray(row.permissions) ? row.permissions : undefined,
        status: row.status,
        password_expires_at: passwordExpiresAt,
      },
      {
        mustChangePassword: effectiveMustChangePassword,
        onboardingRequired,
        onboardingStatus,
        passwordExpiresAt,
        mfaVerified: true,
        deviceVerified: true,
        deviceId: verified.trustedDeviceId,
        ipApprox: ip,
        userAgent: ua,
        authMethod: "device_totp",
      }
    );

    const rolePermRes = await query(
      `SELECT workspace_label FROM roles WHERE id = $1 LIMIT 1`,
      [row.role_id || ""]
    ).catch(() => null);

    const safeUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: session.role,
      roleId: row.role_id || null,
      roleSlug: row.role_slug || session.role,
      workspaceLabel: rolePermRes?.rows[0]?.workspace_label || null,
      permissions: Array.from(
        resolveEffectivePermissions({
          role: session.role,
          roleSlug: row.role_slug,
          permissions: row.permissions,
          rolePermissions: Array.isArray(row.role_permissions) ? row.role_permissions : null,
        })
      ),
      status: row.status,
      must_change_password: effectiveMustChangePassword,
      onboarding_required: onboardingRequired,
      onboarding_status: onboardingStatus,
      password_expires_at: passwordExpiresAt,
    };

    await logAudit(
      row.id,
      "DEVICE_TOTP_LOGIN_SUCCESS",
      { trustedDeviceId: verified.trustedDeviceId, credentialId: verified.credentialId, ip },
      { actorName: row.name, module: "auth", outcome: "SUCCESS" }
    );

    const res = NextResponse.json({
      success: true,
      user: safeUser,
      featureFlags: getFeatureFlags(),
      mustChangePassword: effectiveMustChangePassword,
      onboardingRequired,
      onboardingStatus,
      authMethod: "device_totp",
      passkeyExpiryExempt: false,
      session: {
        expiresAt: session.expiresAt.toISOString(),
        sessionPolicy: session.sessionPolicy || "fixed",
        token: session.token,
        mustChangePassword: effectiveMustChangePassword,
        onboardingRequired,
        onboardingStatus,
        passwordExpiresAt,
        passkeyExpiryExempt: false,
      },
    });

    res.cookies.delete("aven_wa_ctx");
    res.cookies.set("aven_session", session.token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      expires: getSessionCookieExpiry(session),
    });
    return res;
  } catch (err: any) {
    console.error("Device-TOTP login verify error:", err?.message || err);
    return NextResponse.json({ error: "Device verification error." }, { status: 500 });
  }
}
