import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, extractTrustedIp, logAudit, verifyPassword } from "@/lib/auth";
import { verifyTotpCode } from "@/lib/totp";
import { decryptSecret } from "@/lib/crypto";
import { refreshCoreWindowAfterVerifiedAuth } from "@/lib/adaptive-session";
import {
  WEBAUTHN_MAX_FAILURES_PER_15M,
  checkWebAuthnRateLimit,
  computeWebAuthnContextHash,
  consumeWebAuthnChallengeAtomically,
  recordWebAuthnVerifiedFailure,
  resetWebAuthnShortWindow,
  verifyAuthenticationResponse,
} from "@/lib/webauthn";

const ALLOWED_STEPUP_PURPOSES = new Set([
  "passkey_enroll",
  "verify_credential",
  "security_admin",
  "sensitive_op",
  "core_unlock",
]);

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, {
    allowPasswordChangeOnly: false,
    allowOnboardingOnly: true,
    allowCommunicationWindow: true,
  });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const session = auth.user;
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";
    const body = await req.json();
    const method = body.method === "password" ? "password" : "passkey";
    const targetPurpose = ALLOWED_STEPUP_PURPOSES.has(String(body.purpose || ""))
      ? String(body.purpose)
      : "security_admin";

    if (method === "password") {
      const password = String(body.currentPassword || "");
      const totpCode = String(body.totpCode || "");
      const uRes = await query(
        `SELECT id, password, mfa_enabled, mfa_secret_enc, mfa_last_used_step FROM users WHERE id = $1 LIMIT 1`,
        [session.userId]
      );
      const userRow = uRes?.rows[0];
      if (!userRow || !verifyPassword(password, userRow.password || "")) {
        await logAudit(session.userId, "STEP_UP_PASSWORD_FAILED", { targetPurpose, ip }, { module: "security", outcome: "FAILURE" });
        return NextResponse.json({ error: "Current password verification failed." }, { status: 401 });
      }
      if (userRow.mfa_enabled) {
        const secret = decryptSecret(userRow.mfa_secret_enc);
        const totp = verifyTotpCode(secret, totpCode, userRow.mfa_last_used_step);
        if (!totp.valid) {
          return NextResponse.json(
            { error: "Valid 6-digit authenticator code required.", code: "MFA_CODE_REQUIRED" },
            { status: 401 }
          );
        }
        if (totp.matchedStep !== undefined) {
          await query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [totp.matchedStep, userRow.id]);
        }
      }

      await query(
        `UPDATE sessions SET step_up_verified_at = NOW(), step_up_purpose = $1 WHERE id = $2`,
        [targetPurpose, session.id]
      );
      await logAudit(session.userId, "STEP_UP_VERIFIED_PASSWORD", { targetPurpose, ip }, { actorName: session.name, module: "security", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, verifiedAt: new Date().toISOString(), purpose: targetPurpose });
    }

    // WebAuthn Passkey step-up
    const rateKey = `wa_acct:${session.email.toLowerCase()}`;
    const acctRate = await checkWebAuthnRateLimit({ key: rateKey, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M });
    if (!acctRate.allowed) {
      return NextResponse.json({ error: `Verification throttled. Try again in ${acctRate.waitSeconds}s.` }, { status: 429 });
    }

    const challengeToken = String(body.challengeToken || "");
    const assertion = body.assertion;
    if (!challengeToken || !assertion?.id) {
      return NextResponse.json({ error: "Passkey response and challenge are required." }, { status: 400 });
    }

    const { getWebAuthnConfig } = await import("@/lib/webauthn");
    const cfg = getWebAuthnConfig(req);
    const contextHash = computeWebAuthnContextHash({
      bindingToken: session.token,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });

    const consumed = await consumeWebAuthnChallengeAtomically({
      challengeToken,
      purpose: "webauthn_stepup",
      contextHash,
      expectedUserId: session.userId,
    });
    if (consumed.ok === false) {
      await recordWebAuthnVerifiedFailure({ key: rateKey, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: session.email, ip });
      return NextResponse.json({ error: consumed.reason }, { status: 401 });
    }

    const chal = consumed.challenge;
    const resolvedPurpose = String(chal.metadata?.targetPurpose || targetPurpose);
    const credRes = await query(
      `SELECT id, credential_id, public_key, counter, transports, device_type, is_primary, is_backup, revoked_at
       FROM user_passkeys
       WHERE user_id = $1 AND credential_id = $2
       LIMIT 1`,
      [session.userId, String(assertion.id)]
    );
    const cred = credRes?.rows[0];
    if (!cred || cred.revoked_at) {
      await recordWebAuthnVerifiedFailure({ key: rateKey, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: session.email, ip });
      return NextResponse.json({ error: "Passkey credential is missing or revoked." }, { status: 401 });
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: chal.challenge_b64url,
        expectedOrigin: chal.expected_origin,
        expectedRPID: chal.rp_id,
        requireUserVerification: true,
        credential: {
          id: cred.credential_id,
          publicKey: new Uint8Array(Buffer.from(cred.public_key, "base64url")),
          counter: Number(cred.counter || 0),
          transports: Array.isArray(cred.transports) ? cred.transports : [],
        },
      });
    } catch {
      await recordWebAuthnVerifiedFailure({ key: rateKey, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: session.email, ip });
      return NextResponse.json({ error: "Passkey verification failed." }, { status: 401 });
    }

    if (!verification.verified || !verification.authenticationInfo.userVerified) {
      await recordWebAuthnVerifiedFailure({ key: rateKey, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: session.email, ip });
      return NextResponse.json({ error: "User verification required." }, { status: 401 });
    }

    await resetWebAuthnShortWindow(rateKey);
    await query(
      `UPDATE user_passkeys
       SET counter = $1, backed_up = $2, last_used_at = NOW(), verified_at = COALESCE(verified_at, NOW())
       WHERE id = $3`,
      [
        Number(verification.authenticationInfo.newCounter || cred.counter || 0),
        Boolean(verification.authenticationInfo.credentialBackedUp),
        cred.id,
      ]
    );

    if (session.onboardingRequired && (cred.is_primary || cred.is_backup)) {
      const nextStatus = cred.is_backup ? "Backup Passkey Verified" : "Primary Passkey Verified";
      await query(
        `UPDATE users
         SET onboarding_status = CASE
           WHEN COALESCE(onboarding_required, false) = true AND onboarding_status NOT IN ('Recovery Codes Acknowledged', 'Completed')
           THEN $1
           ELSE onboarding_status
         END,
         updated_at = NOW()
         WHERE id = $2`,
        [nextStatus, session.userId]
      ).catch(() => {});
    }

    await query(
      `UPDATE sessions
       SET step_up_verified_at = NOW(),
           step_up_purpose = CASE
             WHEN $1 = 'verify_credential'
              AND step_up_purpose IN ('passkey_enroll', 'security_admin')
              AND step_up_verified_at > NOW() - INTERVAL '5 minutes'
             THEN step_up_purpose
             ELSE $1
           END
       WHERE id = $2`,
      [resolvedPurpose, session.id]
    );
    await logAudit(
      session.userId,
      "STEP_UP_VERIFIED_PASSKEY",
      { targetPurpose: resolvedPurpose, passkeyId: cred.id, ip },
      { actorName: session.name, module: "security", recordRef: cred.id, outcome: "SUCCESS" }
    );

    let renewedExpiresAt: string | null = null;
    if (resolvedPurpose === "core_unlock") {
      const renewed = await refreshCoreWindowAfterVerifiedAuth(session.id, session.role);
      renewedExpiresAt = renewed.expiresAt;
    }

    return NextResponse.json({
      success: true,
      verifiedAt: new Date().toISOString(),
      purpose: resolvedPurpose,
      verifiedPasskeyId: cred.id,
      ...(renewedExpiresAt ? { expiresAt: renewedExpiresAt } : {}),
    });
  } catch (err: any) {
    console.error("Step-up verify error:", err?.message || err);
    return NextResponse.json({ error: "Step-up verification failed." }, { status: 500 });
  }
}
