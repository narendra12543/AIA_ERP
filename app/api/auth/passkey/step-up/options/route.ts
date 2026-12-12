import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { authenticateRequest, extractTrustedIp } from "@/lib/auth";
import {
  ENABLE_PASSKEY_AUTH,
  computeWebAuthnContextHash,
  generate256BitChallenge,
  generateAuthenticationOptions,
  getActivePasskeysForUser,
  getWebAuthnConfig,
  issueWebAuthnChallenge,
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
  if (!ENABLE_PASSKEY_AUTH) {
    return NextResponse.json({ error: "Passkey authentication is disabled." }, { status: 403 });
  }

  try {
    await initDb();
    const session = auth.user;
    const body = await req.json().catch(() => ({}));
    const targetPurpose = ALLOWED_STEPUP_PURPOSES.has(String(body.purpose || ""))
      ? String(body.purpose)
      : "security_admin";
    const specificCredentialId = body.credentialId ? String(body.credentialId) : null;

    const passkeys = await getActivePasskeysForUser(session.userId);
    const matching = specificCredentialId
      ? passkeys.filter(
          (p) => p.id === specificCredentialId || p.credential_id === specificCredentialId
        )
      : passkeys;

    if (matching.length === 0) {
      return NextResponse.json(
        { error: "No eligible active Passkey found for verification.", code: "NO_PASSKEY" },
        { status: 404 }
      );
    }

    const cfg = getWebAuthnConfig(req);
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";
    const contextHash = computeWebAuthnContextHash({
      bindingToken: session.token,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });

    const chal = generate256BitChallenge();
    const issued = await issueWebAuthnChallenge({
      userId: session.userId,
      purpose: "webauthn_stepup",
      challengeB64url: chal.b64url,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      contextHash,
      ip,
      metadata: { targetPurpose, specificCredentialId },
    });
    if ("rateLimited" in issued) {
      return NextResponse.json({ error: issued.error }, { status: 429 });
    }

    const options = await generateAuthenticationOptions({
      rpID: cfg.rpID,
      challenge: chal.raw,
      timeout: 120_000,
      userVerification: "required",
      allowCredentials: matching.map((pk) => ({
        id: pk.credential_id,
        transports: pk.transports,
      })),
    });

    return NextResponse.json({
      options,
      challengeToken: issued.challengeToken,
      targetPurpose,
    });
  } catch (err: any) {
    console.error("Step-up options error:", err?.message || err);
    return NextResponse.json({ error: "Failed to initialize verification prompt." }, { status: 500 });
  }
}
