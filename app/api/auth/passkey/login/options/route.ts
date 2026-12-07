import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { checkOriginCsrf, extractTrustedIp } from "@/lib/auth";
import {
  ENABLE_PASSKEY_AUTH,
  checkWebAuthnRateLimit,
  computeWebAuthnContextHash,
  generate256BitChallenge,
  generateAuthenticationOptions,
  getActivePasskeysForUser,
  getWebAuthnConfig,
  issueWebAuthnChallenge,
  recordWebAuthnVerifiedFailure,
} from "@/lib/webauthn";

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

    // Separate challenge-generation and failure rate limits (anti-abuse without shared office NAT false positives)
    const [ipRate, chalIpRate] = await Promise.all([
      checkWebAuthnRateLimit({ key: `wa_ip:${ip}`, maxAttempts: 30 }),
      checkWebAuthnRateLimit({ key: `wa_chal_ip:${ip}`, maxAttempts: 45 }),
    ]);
    if (!ipRate.allowed || !chalIpRate.allowed) {
      const wait = Math.max(ipRate.waitSeconds || 0, chalIpRate.waitSeconds || 0, 60);
      return NextResponse.json(
        { error: `Too many authentication requests from this network. Please try again in ${wait}s.` },
        { status: 429 }
      );
    }

    if (email) {
      const acctRate = await checkWebAuthnRateLimit({ key: `wa_acct:${email}`, maxAttempts: 5 });
      if (!acctRate.allowed) {
        return NextResponse.json(
          { error: `Passkey authentication temporarily throttled for security. Please try again in ${acctRate.waitSeconds}s.` },
          { status: 429 }
        );
      }
    }

    await recordWebAuthnVerifiedFailure({ key: `wa_chal_ip:${ip}`, maxAttempts: 45, ip, isIpBucket: true });
    await initDb();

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
      const issued = await issueWebAuthnChallenge({
        userId: null,
        purpose: "webauthn_auth",
        challengeB64url: chal.b64url,
        rpID: cfg.rpID,
        expectedOrigin: cfg.expectedOrigin,
        contextHash,
        ip,
        metadata: { discoverable: true, email: email || null },
      });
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

    const uRes = await query(
      `SELECT id, email, status, approval_status, offboarded_at, passkey_first_enabled
       FROM users
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [email]
    );
    const userRow = uRes?.rows[0];

    // Uniform non-enumerating response for unknown, inactive, unapproved, or unenrolled users
    if (
      !userRow ||
      userRow.status !== "active" ||
      userRow.offboarded_at ||
      (userRow.approval_status && userRow.approval_status !== "Approved")
    ) {
      return NextResponse.json({ flow: "password_required" });
    }

    const passkeys = await getActivePasskeysForUser(userRow.id);
    if (passkeys.length === 0) {
      return NextResponse.json({ flow: "password_required" });
    }

    const chal = generate256BitChallenge();
    const issued = await issueWebAuthnChallenge({
      userId: userRow.id,
      purpose: "webauthn_auth",
      challengeB64url: chal.b64url,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      contextHash,
      ip,
      metadata: { email },
    });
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
