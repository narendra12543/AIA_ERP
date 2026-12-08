import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, createSecurityAlert, extractTrustedIp, logAudit } from "@/lib/auth";
import {
  ENABLE_PASSKEY_AUTH,
  computeWebAuthnContextHash,
  consumeWebAuthnChallengeAtomically,
  getWebAuthnConfig,
  verifyRegistrationResponse,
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
    const session = auth.user;
    const ip = extractTrustedIp(req);
    const ua = req.headers.get("user-agent") || "";
    const body = await req.json();

    const challengeToken = String(body.challengeToken || "");
    const slot = body.slot === "backup" ? "backup" : "primary";
    const attestation = body.attestation;
    if (!challengeToken || !attestation) {
      return NextResponse.json({ error: "Passkey registration response and challenge are required." }, { status: 400 });
    }

    const cfg = getWebAuthnConfig(req);
    const contextHash = computeWebAuthnContextHash({
      bindingToken: session.token,
      rpID: cfg.rpID,
      expectedOrigin: cfg.expectedOrigin,
      userAgent: ua,
    });
    const purpose = slot === "backup" ? "webauthn_reg_backup" : "webauthn_reg_primary";

    const consumed = await consumeWebAuthnChallengeAtomically({
      challengeToken,
      purpose,
      contextHash,
      expectedUserId: session.userId,
    });
    if (consumed.ok === false) {
      return NextResponse.json({ error: consumed.reason }, { status: 401 });
    }

    const chal = consumed.challenge;
    const verification = await verifyRegistrationResponse({
      response: attestation,
      expectedChallenge: chal.challenge_b64url,
      expectedOrigin: chal.expected_origin,
      expectedRPID: chal.rp_id,
      requireUserPresence: true,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json({ error: "Passkey cryptographic registration verification failed." }, { status: 400 });
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid, userVerified } =
      verification.registrationInfo;

    if (!userVerified) {
      return NextResponse.json({ error: "User verification (PIN/biometric) is required to enroll a Passkey." }, { status: 400 });
    }

    const publicKeyB64 = Buffer.from(credential.publicKey).toString("base64url");
    const existingCredCheck = await query(
      `SELECT id, is_primary, is_backup FROM user_passkeys WHERE user_id = $1 AND credential_id = $2 AND revoked_at IS NULL LIMIT 1`,
      [session.userId, credential.id]
    ).catch(() => null);
    if (existingCredCheck && existingCredCheck.rows.length > 0) {
      return NextResponse.json(
        { error: "Primary and Backup Passkeys must be distinct credentials (different authenticator or device/provider)." },
        { status: 409 }
      );
    }

    const pkId = "pk_" + crypto.randomBytes(10).toString("hex");
    const label = String(body.label || chal.metadata?.label || (slot === "backup" ? "Backup Passkey" : "Primary Passkey"))
      .trim()
      .slice(0, 120);
    const deviceBound = credentialDeviceType === "singleDevice";

    await query(
      `INSERT INTO user_passkeys (
         id, user_id, credential_id, public_key, counter, transports,
         device_type, backed_up, aaguid, label, is_primary, is_backup, device_bound, created_by
       )
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        pkId,
        session.userId,
        credential.id,
        publicKeyB64,
        Number(credential.counter || 0),
        JSON.stringify(credential.transports || []),
        credentialDeviceType,
        Boolean(credentialBackedUp),
        aaguid || null,
        label,
        slot === "primary",
        slot === "backup",
        deviceBound,
        session.email,
      ]
    );

    await query(
      `UPDATE users SET passkey_enrolled_at = COALESCE(passkey_enrolled_at, NOW()), updated_at = NOW() WHERE id = $1`,
      [session.userId]
    ).catch(() => {});

    void createSecurityAlert({
      severity: "info",
      category: "passkey_enrolled",
      title: `${slot === "backup" ? "Backup" : "Primary"} Passkey Registered`,
      message: `${session.email} registered a ${deviceBound ? "device-bound" : "synced"} Passkey (${label}).`,
      actorEmail: session.email,
      targetRef: pkId,
    });
    await logAudit(
      session.userId,
      slot === "backup" ? "PASSKEY_BACKUP_REGISTERED" : "PASSKEY_PRIMARY_REGISTERED",
      { passkeyId: pkId, label, deviceType: credentialDeviceType, backedUp: credentialBackedUp, ip },
      { actorName: session.name, module: "security", recordRef: pkId, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      success: true,
      passkey: {
        id: pkId,
        credentialId: credential.id,
        label,
        isPrimary: slot === "primary",
        isBackup: slot === "backup",
        deviceType: credentialDeviceType,
        backedUp: Boolean(credentialBackedUp),
        deviceBound,
        verifiedAt: null,
      },
      message: "Passkey registered. Please verify it with a test prompt before enabling Passkey-first sign-in.",
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      return NextResponse.json({ error: "This authenticator credential is already registered." }, { status: 409 });
    }
    console.error("WebAuthn register verify error:", err?.message || err);
    return NextResponse.json({ error: "Failed to verify Passkey registration." }, { status: 500 });
  }
}
