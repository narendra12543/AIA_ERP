import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { checkOriginCsrf, extractTrustedIp } from "@/lib/auth";
import {
  ENABLE_PASSKEY_AUTH,
  checkWebAuthnRateLimitsBatch,
  computeWebAuthnContextHash,
  generate256BitChallenge,
  generateAuthenticationOptions,
  getWebAuthnConfig,
  issueWebAuthnChallenge,
  recordWebAuthnVerifiedFailure,
} from "@/lib/webauthn";
import {
  findEligibleDeviceCredentialForLogin,
  isDeviceTotpEligibleAccount,
  issueDeviceTotpChallenge,
} from "@/lib/device-credential";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  if (!ENABLE_PASSKEY_AUTH) {
    return NextResponse.json({ flow: "password_required", passkeyEnabled: false });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const discoverable = Boolean(body.discoverable);
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";

    if (!email && !discoverable) {
      return NextResponse.json({ error: "Please enter your work email address." }, { status: 400 });
    }

    await initDb();

    // Batch rate limits AND single joined lookup for non-discoverable user+passkeys in 1 RTT
    const rateChecks = [
      { key: `wa_ip:${ip}`, maxAttempts: 30 },
      { key: `wa_chal_ip:${ip}`, maxAttempts: 45 },
      ...(email ? [{ key: `wa_acct:${email}`, maxAttempts: 5 }] : []),
    ];

    const [rateRes, userPasskeyRes] = await Promise.all([
      checkWebAuthnRateLimitsBatch(rateChecks),
      !discoverable
        ? query(
            `SELECT u.id, u.email, u.role, u.permissions, u.status, u.approval_status, u.offboarded_at,
                    u.passkey_first_enabled, u.mfa_enabled, u.mfa_secret_enc,
                    r.slug AS role_slug, r.permissions AS role_permissions,
                    p.credential_id, p.transports
             FROM users u
             LEFT JOIN roles r ON r.id = u.role_id
             LEFT JOIN user_passkeys p ON p.user_id = u.id AND p.revoked_at IS NULL
             WHERE LOWER(u.email) = $1
             ORDER BY p.is_primary DESC NULLS LAST, p.created_at ASC NULLS LAST`,
            [email]
          )
        : Promise.resolve(null),
    ]);

    if (!rateRes.allowed) {
      const wait = Math.max(rateRes.waitSeconds || 60, 1);
      const isAcct = Boolean(rateRes.blockedKey?.startsWith("wa_acct:"));
      return NextResponse.json(
        {
          error: isAcct
            ? `Passkey authentication temporarily throttled for security. Please try again in ${wait}s.`
            : `Too many authentication requests from this network. Please try again in ${wait}s.`,
        },
        { status: 429 }
      );
    }

    const cfg = getWebAuthnConfig(req);
    const bindingCookie = req.cookies.get("aven_wa_ctx")?.value || crypto.randomBytes(24).toString("hex");
    const contextHash = computeWebAuthnContextHash({
      bindingToken: bindingCookie,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });

    if (discoverable) {
      const chal = generate256BitChallenge();
      const [issued] = await Promise.all([
        issueWebAuthnChallenge({
          userId: null,
          purpose: "webauthn_auth",
          challengeB64url: chal.b64url,
          rpID: cfg.rpID,
          expectedOrigin: cfg.expectedOrigin,
          contextHash,
          ip,
          metadata: { discoverable: true, email: email || null },
        }),
        recordWebAuthnVerifiedFailure({ key: `wa_chal_ip:${ip}`, maxAttempts: 45, ip, isIpBucket: true }),
      ]);
      if ("rateLimited" in issued) {
        return NextResponse.json({ error: issued.error }, { status: 429 });
      }
      const options = await generateAuthenticationOptions({
        rpID: cfg.rpID,
        challenge: chal.raw,
        timeout: 120_000,
        userVerification: "required",
        allowCredentials: [],
      });
      const res = NextResponse.json({ flow: "passkey", options, challengeToken: issued.challengeToken });
      res.cookies.set("aven_wa_ctx", bindingCookie, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        maxAge: 180,
      });
      return res;
    }

    const rows = userPasskeyRes?.rows || [];
    const userRow = rows[0];

    // Uniform non-enumerating response for unknown, inactive, unapproved, or unenrolled users
    if (
      !userRow ||
      userRow.status !== "active" ||
      userRow.offboarded_at ||
      (userRow.approval_status && userRow.approval_status !== "Approved")
    ) {
      return NextResponse.json({ flow: "password_required" });
    }

    const passkeys = rows
      .filter((r: any) => r.credential_id)
      .map((r: any) => ({
        credential_id: String(r.credential_id),
        transports: Array.isArray(r.transports) ? r.transports : [],
      }));

    // Check if an already-approved non-privileged device holds an enrolled ECDSA P-256 device credential
    const accountElig = isDeviceTotpEligibleAccount(userRow);
    const boundDeviceCred = accountElig.eligible
      ? await findEligibleDeviceCredentialForLogin({ req, userId: userRow.id })
      : null;

    let deviceTotpPayload: {
      challengeToken: string;
      credentialId: string;
      canonicalPayload: string;
    } | null = null;
    if (boundDeviceCred) {
      const issuedDevChal = await issueDeviceTotpChallenge({
        req,
        userId: userRow.id,
        email: userRow.email,
        credentialId: boundDeviceCred.credentialId,
        trustedDeviceId: boundDeviceCred.trustedDeviceId,
        bindingCookie,
        ip,
      });
      if (!("rateLimited" in issuedDevChal)) {
        deviceTotpPayload = {
          challengeToken: issuedDevChal.challengeToken,
          credentialId: issuedDevChal.credentialId,
          canonicalPayload: issuedDevChal.canonicalPayload,
        };
      }
    }

    if (passkeys.length === 0) {
      if (deviceTotpPayload) {
        const devOnlyRes = NextResponse.json({
          flow: "device_totp",
          deviceTotp: deviceTotpPayload,
        });
        devOnlyRes.cookies.set("aven_wa_ctx", bindingCookie, {
          httpOnly: true,
          secure: isProduction,
          sameSite: "strict",
          path: "/",
          maxAge: 180,
        });
        return devOnlyRes;
      }
      return NextResponse.json({ flow: "password_required" });
    }

    const chal = generate256BitChallenge();
    const [issued] = await Promise.all([
      issueWebAuthnChallenge({
        userId: userRow.id,
        purpose: "webauthn_auth",
        challengeB64url: chal.b64url,
        rpID: cfg.rpID,
        expectedOrigin: cfg.expectedOrigin,
        contextHash,
        ip,
        metadata: { email },
      }),
      recordWebAuthnVerifiedFailure({ key: `wa_chal_ip:${ip}`, maxAttempts: 45, ip, isIpBucket: true }),
    ]);
    if ("rateLimited" in issued) {
      return NextResponse.json({ error: issued.error }, { status: 429 });
    }

    const options = await generateAuthenticationOptions({
      rpID: cfg.rpID,
      challenge: chal.raw,
      timeout: 120_000,
      userVerification: "required",
      allowCredentials: passkeys.map((pk) => ({
        id: pk.credential_id,
        transports: pk.transports,
      })),
    });

    const res = NextResponse.json({
      flow: "passkey",
      options,
      challengeToken: issued.challengeToken,
      ...(deviceTotpPayload ? { deviceTotp: deviceTotpPayload } : {}),
    });
    res.cookies.set("aven_wa_ctx", bindingCookie, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      maxAge: 180,
    });
    return res;
  } catch (err: any) {
    console.error("WebAuthn login options error:", err?.message || err);
    return NextResponse.json({ error: "Unable to initialize secure sign-in." }, { status: 500 });
  }
}
