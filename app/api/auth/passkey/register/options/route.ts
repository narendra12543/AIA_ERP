import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, extractTrustedIp, verifyPassword, verifyStepUpAuthorization } from "@/lib/auth";
import { verifyTotpCode } from "@/lib/totp";
import { decryptSecret } from "@/lib/crypto";
import {
  ENABLE_PASSKEY_AUTH,
  computeWebAuthnContextHash,
  generate256BitChallenge,
  generateRegistrationOptions,
  getActivePasskeysForUser,
  getWebAuthnConfig,
  isPrivilegedAccount,
  issueWebAuthnChallenge,
} from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowOnboardingOnly: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!ENABLE_PASSKEY_AUTH) {
    return NextResponse.json({ error: "Passkey authentication is disabled." }, { status: 403 });
  }

  try {
    await initDb();
    const body = await req.json();
    const slot = body.slot === "backup" ? "backup" : "primary";
    const label = String(body.label || (slot === "backup" ? "Backup Passkey" : "Primary Passkey"))
      .trim()
      .slice(0, 120);
    const currentPassword = String(body.currentPassword || "");
    const totpCode = String(body.totpCode || "");

    const session = auth.user;
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";

    // Require fresh strong authentication (cannot enroll from an idle/stolen session alone!)
    const hasRecentStepUp = await verifyStepUpAuthorization(session, [
      "passkey_enroll",
      "security_admin",
    ]);

    const uRes = await query(
      `SELECT u.id, u.email, u.name, u.role, u.permissions, u.password, u.mfa_enabled, u.mfa_secret_enc, u.mfa_last_used_step,
              r.slug AS role_slug, r.permissions AS role_permissions
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1 LIMIT 1`,
      [session.userId]
    );
    const userRow = uRes?.rows[0];
    if (!userRow) {
      return NextResponse.json({ error: "User record not found." }, { status: 404 });
    }

    if (!hasRecentStepUp) {
      if (!currentPassword || !verifyPassword(currentPassword, userRow.password || "")) {
        return NextResponse.json(
          {
            error: "Fresh authentication required: please confirm your current password (and MFA code if enabled).",
            code: "STEP_UP_REQUIRED",
          },
          { status: 403 }
        );
      }
      if (userRow.mfa_enabled) {
        const secret = decryptSecret(userRow.mfa_secret_enc);
        const totp = verifyTotpCode(secret, totpCode, userRow.mfa_last_used_step);
        if (!totp.valid) {
          return NextResponse.json(
            { error: "Valid 6-digit authenticator code is required for Passkey enrollment.", code: "MFA_CODE_REQUIRED" },
            { status: 403 }
          );
        }
        if (totp.matchedStep !== undefined) {
          await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [totp.matchedStep, userRow.id]);
        }
      }
    }

    const existing = await getActivePasskeysForUser(session.userId);
    const cfg = getWebAuthnConfig(req);
    const contextHash = computeWebAuthnContextHash({
      bindingToken: session.token,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });

    const chal = generate256BitChallenge();
    const purpose = slot === "backup" ? "webauthn_reg_backup" : "webauthn_reg_primary";
    const issued = await issueWebAuthnChallenge({
      userId: session.userId,
      purpose,
      challengeB64url: chal.b64url,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      contextHash,
      ip,
      metadata: { slot, label },
    });
    if ("rateLimited" in issued) {
      return NextResponse.json({ error: issued.error }, { status: 429 });
    }

    const privileged = isPrivilegedAccount({
      role: userRow.role,
      roleSlug: userRow.role_slug || session.roleSlug,
      permissions:
        Array.isArray(userRow.permissions) && userRow.permissions.length > 0
          ? userRow.permissions
          : session.permissions,
      rolePermissions: userRow.role_permissions,
    });

    const options = await generateRegistrationOptions({
      rpName: cfg.rpName,
      rpID: cfg.rpID,
      userName: userRow.email,
      userDisplayName: userRow.name,
      challenge: chal.raw,
      timeout: 120_000,
      attestationType: "none",
      excludeCredentials: existing.map((pk) => ({
        id: pk.credential_id,
        transports: pk.transports,
      })),
      authenticatorSelection: {
        userVerification: "required",
        residentKey: slot === "backup" ? "preferred" : "preferred",
        // Prefer device-bound/platform credentials when registering primary, without locking out valid roaming keys on backup or desktop without biometrics
        ...(slot === "primary" && privileged && existing.length === 0
          ? {}
          : {}),
      },
    });

    return NextResponse.json({
      options,
      challengeToken: issued.challengeToken,
      slot,
      label,
    });
  } catch (err: any) {
    console.error("WebAuthn register options error:", err?.message || err);
    return NextResponse.json({ error: "Failed to initialize Passkey registration." }, { status: 500 });
  }
}
