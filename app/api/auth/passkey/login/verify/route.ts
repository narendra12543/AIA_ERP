import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import {
  checkOriginCsrf,
  createSecurityAlert,
  createSession,
  extractTrustedIp,
  getSessionCookieExpiry,
  logAudit,
} from "@/lib/auth";
import { applyDeviceCookie, evaluateTrustedDevice } from "@/lib/device-trust";
import { getFeatureFlags } from "@/lib/feature-flags";
import { normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";
import {
  ENABLE_PASSKEY_AUTH,
  WEBAUTHN_MAX_FAILURES_PER_15M,
  WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M,
  checkWebAuthnRateLimit,
  checkWebAuthnRateLimitsBatch,
  computeWebAuthnContextHash,
  consumeWebAuthnChallengeAtomically,
  getWebAuthnConfig,
  recordWebAuthnVerifiedFailure,
  resetWebAuthnShortWindow,
  verifyAuthenticationResponse,
} from "@/lib/webauthn";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  if (!ENABLE_PASSKEY_AUTH) {
    return NextResponse.json({ error: "Passkey authentication is disabled." }, { status: 403 });
  }

  const ip = extractTrustedIp(req);
  const ua = req.headers.get("user-agent") || "";

  try {
    const body = await req.json();
    const challengeToken = String(body.challengeToken || "");
    const assertion = body.assertion;
    const hintedEmail = String(body.email || "").trim().toLowerCase();

    if (!challengeToken || !assertion || !assertion.id) {
      return NextResponse.json({ error: "Valid Passkey response and security challenge are required." }, { status: 400 });
    }

    const rateChecks = [
      { key: `wa_ip:${ip}`, maxAttempts: WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M },
      ...(hintedEmail ? [{ key: `wa_acct:${hintedEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M }] : []),
    ];

    const [rateRes] = await Promise.all([
      checkWebAuthnRateLimitsBatch(rateChecks),
      initDb(),
    ]);
    if (!rateRes.allowed) {
      const wait = Math.max(rateRes.waitSeconds || 60, 1);
      const isAcct = Boolean(rateRes.blockedKey?.startsWith("wa_acct:"));
      return NextResponse.json(
        {
          error: isAcct
            ? `Too many failed Passkey attempts. Try again in ${wait}s.`
            : `Too many failed verification attempts from this network. Try again in ${wait}s.`,
        },
        { status: 429 }
      );
    }

    const cfg = getWebAuthnConfig(req);
    const bindingCookie = req.cookies.get("aven_wa_ctx")?.value || "";
    if (!bindingCookie) {
      return NextResponse.json({ error: "Security session context missing. Please retry signing in." }, { status: 401 });
    }
    const contextHash = computeWebAuthnContextHash({
      bindingToken: bindingCookie,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });

    const credentialId = String(assertion.id);

    // 1. Atomic single-use challenge consumption BEFORE cryptographic verification + 2. Credential lookup in parallel
    const [consumed, credRes] = await Promise.all([
      consumeWebAuthnChallengeAtomically({
        challengeToken,
        purpose: "webauthn_auth",
        contextHash,
      }),
      query(
        `SELECT p.id AS pk_row_id, p.user_id, p.credential_id, p.public_key, p.counter, p.transports,
                p.device_type, p.backed_up, p.revoked_at,
                u.id, u.email, u.name, u.role, u.role_id, u.department_id,
                u.permissions, u.status, u.approval_status, u.offboarded_at,
                u.must_change_password, u.password_expires_at, u.passkey_first_enabled,
                COALESCE(u.onboarding_required, false) AS onboarding_required,
                COALESCE(u.onboarding_status, 'Legacy_Exempt') AS onboarding_status,
                r.slug AS role_slug, r.permissions AS role_permissions,
                COALESCE(r.workspace_label, '') AS role_workspace_label
         FROM user_passkeys p
         JOIN users u ON p.user_id = u.id
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE p.credential_id = $1
         LIMIT 1`,
        [credentialId]
      ).catch(() =>
        query(
          `SELECT p.id AS pk_row_id, p.user_id, p.credential_id, p.public_key, p.counter, p.transports,
                  p.device_type, p.backed_up, p.revoked_at,
                  u.id, u.email, u.name, u.role, u.role_id, u.department_id,
                  u.permissions, u.status, u.approval_status, u.offboarded_at,
                  u.must_change_password, u.password_expires_at, u.passkey_first_enabled,
                  COALESCE(u.onboarding_required, false) AS onboarding_required,
                  COALESCE(u.onboarding_status, 'Legacy_Exempt') AS onboarding_status,
                  r.slug AS role_slug, r.permissions AS role_permissions
           FROM user_passkeys p
           JOIN users u ON p.user_id = u.id
           LEFT JOIN roles r ON u.role_id = r.id
           WHERE p.credential_id = $1
           LIMIT 1`,
          [credentialId]
        )
      ),
    ]);

    if (consumed.ok === false) {
      await Promise.all([
        recordWebAuthnVerifiedFailure({ key: `wa_ip:${ip}`, maxAttempts: WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M, ip, isIpBucket: true }),
        hintedEmail
          ? recordWebAuthnVerifiedFailure({ key: `wa_acct:${hintedEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: hintedEmail, ip })
          : Promise.resolve(),
      ]);
      return NextResponse.json({ error: consumed.reason }, { status: 401 });
    }

    const chal = consumed.challenge;
    const row = credRes?.rows[0];
    if (!row) {
      await Promise.all([
        recordWebAuthnVerifiedFailure({ key: `wa_ip:${ip}`, maxAttempts: WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M, ip, isIpBucket: true }),
        hintedEmail
          ? recordWebAuthnVerifiedFailure({ key: `wa_acct:${hintedEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: hintedEmail, ip })
          : Promise.resolve(),
        logAudit(null, "PASSKEY_LOGIN_UNKNOWN_CREDENTIAL", { ip }, { module: "auth", outcome: "FAILURE" }),
      ]);
      return NextResponse.json({ error: "Passkey verification failed." }, { status: 401 });
    }

    const acctEmail = String(row.email || "").toLowerCase();
    if (!hintedEmail || acctEmail !== hintedEmail) {
      const acctRate = await checkWebAuthnRateLimit({ key: `wa_acct:${acctEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M });
      if (!acctRate.allowed) {
        return NextResponse.json(
          { error: `Too many failed Passkey attempts. Try again in ${acctRate.waitSeconds}s.` },
          { status: 429 }
        );
      }
    }

    // 3. Enforce challenge ownership when challenge was bound to a specific userId
    if (chal.user_id && chal.user_id !== row.user_id) {
      await recordWebAuthnVerifiedFailure({ key: `wa_acct:${acctEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: acctEmail, ip });
      await logAudit(row.user_id, "PASSKEY_OWNER_MISMATCH", { expectedUserId: chal.user_id, ip }, { module: "security", outcome: "BLOCKED" });
      return NextResponse.json({ error: "Passkey does not match the signing-in account." }, { status: 401 });
    }

    if (row.revoked_at) {
      await logAudit(row.user_id, "PASSKEY_LOGIN_REVOKED", { credentialId: row.pk_row_id, ip }, { module: "security", outcome: "BLOCKED" });
      return NextResponse.json({ error: "This Passkey has been revoked. Use another Passkey or recovery." }, { status: 403 });
    }

    if (row.status !== "active" || row.offboarded_at || (row.approval_status && row.approval_status !== "Approved")) {
      await logAudit(row.user_id, "PASSKEY_LOGIN_ACCOUNT_BLOCKED", { status: row.status, approval: row.approval_status, ip }, { module: "auth", outcome: "BLOCKED" });
      return NextResponse.json({ error: "Account access is restricted or inactive. Contact Administrator." }, { status: 403 });
    }

    // 4. Cryptographic WebAuthn Assertion Verification (with mandatory User Verification)
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: chal.challenge_b64url,
        expectedOrigin: chal.expected_origin,
        expectedRPID: chal.rp_id,
        requireUserVerification: true,
        credential: {
          id: row.credential_id,
          publicKey: new Uint8Array(Buffer.from(row.public_key, "base64url")),
          counter: Number(row.counter || 0),
          transports: Array.isArray(row.transports) ? row.transports : [],
        },
      });
    } catch (verifyErr: any) {
      await recordWebAuthnVerifiedFailure({ key: `wa_acct:${acctEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: acctEmail, ip });
      await recordWebAuthnVerifiedFailure({ key: `wa_ip:${ip}`, maxAttempts: WEBAUTHN_SHARED_IP_MAX_FAILURES_PER_15M, ip, isIpBucket: true });
      await logAudit(
        row.user_id,
        "PASSKEY_SIGNATURE_FAILED",
        { reason: String(verifyErr?.message || "verify_error").slice(0, 120), ip },
        { actorName: row.name, module: "auth", outcome: "FAILURE" }
      );
      return NextResponse.json({ error: "Passkey verification failed. Please retry." }, { status: 401 });
    }

    if (!verification.verified || !verification.authenticationInfo.userVerified) {
      await recordWebAuthnVerifiedFailure({ key: `wa_acct:${acctEmail}`, maxAttempts: WEBAUTHN_MAX_FAILURES_PER_15M, actorEmail: acctEmail, ip });
      return NextResponse.json({ error: "Device user verification is required for Passkey sign-in." }, { status: 401 });
    }

    const storedCounter = Number(row.counter || 0);
    const newCounter = Number(verification.authenticationInfo.newCounter || 0);
    const deviceType = verification.authenticationInfo.credentialDeviceType || row.device_type;

    // WebAuthn counter check: synced credentials may remain at 0; singleDevice with counter regression indicates possible clone
    if (deviceType === "singleDevice" && storedCounter > 0 && newCounter <= storedCounter) {
      void createSecurityAlert({
        severity: "critical",
        category: "passkey_counter_anomaly",
        title: "Passkey Counter Anomaly Blocked",
        message: `Possible cloned hardware authenticator detected for ${acctEmail} (stored=${storedCounter}, reported=${newCounter}).`,
        actorEmail: acctEmail,
        targetRef: row.pk_row_id,
      });
      await logAudit(row.user_id, "PASSKEY_COUNTER_ANOMALY", { storedCounter, newCounter, ip }, { module: "security", outcome: "BLOCKED" });
      return NextResponse.json({ error: "Passkey security anomaly detected. Use another Passkey or contact Administrator." }, { status: 401 });
    }

    // 5-6. Reset short-window rate limits + update counter/last_used_at + check Trusted Device + last_login_at in parallel
    const canonicalRole = normalizeRole(row.role);
    const [, , devCheck] = await Promise.all([
      resetWebAuthnShortWindow(`wa_acct:${acctEmail}`),
      query(
        `UPDATE user_passkeys
         SET counter = $1,
             device_type = $2,
             backed_up = $3,
             last_used_at = NOW(),
             verified_at = COALESCE(verified_at, NOW())
         WHERE id = $4`,
        [
          newCounter,
          deviceType,
          Boolean(verification.authenticationInfo.credentialBackedUp),
          row.pk_row_id,
        ]
      ),
      evaluateTrustedDevice({
        req,
        userId: row.id,
        userEmail: row.email,
        role: canonicalRole,
        roleSlug: row.role_slug || null,
        permissions: Array.isArray(row.permissions) ? row.permissions : null,
        rolePermissions: Array.isArray(row.role_permissions) ? row.role_permissions : null,
        ip,
        ua,
      }),
      query(`UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [row.id]).catch(() => {}),
    ]);
    if (devCheck.allowed === false) {
      return devCheck.response;
    }

    // 7. Existing Password Expiry Check WITH Point 3 Narrow Server-Verified Exemption
    const passwordExpiresAt = row.password_expires_at ? new Date(row.password_expires_at).toISOString() : null;
    const pwExpired = Boolean(passwordExpiresAt && new Date(passwordExpiresAt).getTime() <= Date.now());
    const passkeyFirstActive = Boolean(row.passkey_first_enabled);
    // Explicit admin must_change_password flag is NEVER bypassed!
    const effectiveMustChangePassword = Boolean(row.must_change_password) || (pwExpired && !passkeyFirstActive);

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
        deviceId: devCheck.deviceId,
        ipApprox: ip,
        userAgent: ua,
        authMethod: "passkey",
        passkeyCredentialId: row.credential_id,
      }
    );

    const safeUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: session.role,
      roleId: row.role_id || null,
      roleSlug: row.role_slug || session.role,
      workspaceLabel: row.role_workspace_label || null,
      permissions: Array.from(resolveEffectivePermissions({
        role: session.role,
        roleSlug: row.role_slug,
        permissions: row.permissions,
        rolePermissions: Array.isArray(row.role_permissions) ? row.role_permissions : null,
      })),
      status: row.status,
      must_change_password: effectiveMustChangePassword,
      onboarding_required: onboardingRequired,
      onboarding_status: onboardingStatus,
      password_expires_at: passwordExpiresAt,
    };

    const res = NextResponse.json({
      success: true,
      user: safeUser,
      featureFlags: getFeatureFlags(),
      mustChangePassword: effectiveMustChangePassword,
      onboardingRequired,
      onboardingStatus,
      authMethod: "passkey",
      passkeyExpiryExempt: passkeyFirstActive,
      session: {
        expiresAt: session.expiresAt.toISOString(),
        sessionPolicy: session.sessionPolicy || "fixed",
        token: session.token,
        mustChangePassword: effectiveMustChangePassword,
        onboardingRequired,
        onboardingStatus,
        passwordExpiresAt,
        passkeyExpiryExempt: passkeyFirstActive,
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
    applyDeviceCookie(res, devCheck);
    return res;
  } catch (err: any) {
    console.error("WebAuthn login verify error:", err?.message || err);
    return NextResponse.json({ error: "Passkey verification error." }, { status: 500 });
  }
}
