import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit, verifyStepUpAuthorization } from "@/lib/auth";
import { query } from "@/lib/db";
import { hashToken } from "@/lib/auth";
import { getDeviceCookieName } from "@/lib/device-trust";
import { isDeviceTotpEligibleAccount, validateSpkiForEnrollment } from "@/lib/device-credential";

export const dynamic = "force-dynamic";

async function resolveCurrentTrustedDeviceId(req: NextRequest, userId: string, sessionDeviceId?: string | null): Promise<{
  deviceId: string | null;
  approved: boolean;
}> {
  if (sessionDeviceId) {
    const r = await query(
      `SELECT id, approval_status, expires_at FROM trusted_devices WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [sessionDeviceId, userId]
    ).catch(() => null);
    const d = r?.rows[0];
    if (d) {
      const ok = d.approval_status === "Approved" && (!d.expires_at || new Date(d.expires_at).getTime() > Date.now());
      return { deviceId: String(d.id), approved: ok };
    }
  }
  const cookieName = getDeviceCookieName(userId);
  const raw = req.cookies.get(cookieName)?.value || req.cookies.get("aven_device")?.value || "";
  if (!raw) return { deviceId: null, approved: false };
  const r = await query(
    `SELECT id, approval_status, expires_at FROM trusted_devices WHERE user_id = $1 AND device_token_hash = $2 LIMIT 1`,
    [userId, hashToken(raw)]
  ).catch(() => null);
  const d = r?.rows[0];
  if (!d) return { deviceId: null, approved: false };
  const ok = d.approval_status === "Approved" && (!d.expires_at || new Date(d.expires_at).getTime() > Date.now());
  return { deviceId: String(d.id), approved: ok };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot manage device credentials." }, { status: 403 });
  }

  const uRes = await query(
    `SELECT u.id, u.role, u.status, u.approval_status, u.offboarded_at, u.permissions,
            u.mfa_enabled, u.mfa_secret_enc,
            r.slug AS role_slug, r.permissions AS role_permissions
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1 LIMIT 1`,
    [auth.user.userId]
  );
  const userRow = uRes?.rows[0];
  if (!userRow) return NextResponse.json({ error: "User not found." }, { status: 404 });

  const elig = isDeviceTotpEligibleAccount(userRow);
  const devInfo = await resolveCurrentTrustedDeviceId(req, auth.user.userId, auth.user.deviceId);

  let credentials: any[] = [];
  try {
    const cRes = await query(
      `SELECT udc.id, udc.trusted_device_id, udc.credential_label, udc.key_fingerprint,
              udc.last_used_at, udc.created_at, udc.revoked_at,
              td.device_name, td.approval_status AS device_approval_status
       FROM user_device_credentials udc
       JOIN trusted_devices td ON td.id = udc.trusted_device_id
       WHERE udc.user_id = $1 AND udc.revoked_at IS NULL
       ORDER BY udc.created_at DESC
       LIMIT 20`,
      [auth.user.userId]
    );
    credentials = cRes?.rows || [];
  } catch {
    return NextResponse.json({
      tableReady: false,
      eligible: false,
      reason: "Database migration 016 is required before enrolling cryptographic device keys.",
      currentDeviceId: devInfo.deviceId,
      currentDeviceApproved: devInfo.approved,
      credentials: [],
    });
  }

  return NextResponse.json({
    tableReady: true,
    eligible: elig.eligible,
    reason: elig.reason || null,
    currentDeviceId: devInfo.deviceId,
    currentDeviceApproved: devInfo.approved,
    credentials,
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Complete onboarding / password change first." }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "revoke") {
    const credId = String(body.credentialId || "").trim();
    if (!credId) return NextResponse.json({ error: "credentialId is required." }, { status: 400 });
    const upd = await query(
      `UPDATE user_device_credentials
       SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $1
       WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL
       RETURNING id`,
      [auth.user.email, credId, auth.user.userId]
    ).catch(() => null);
    if (!upd || upd.rows.length === 0) {
      return NextResponse.json({ error: "Active device credential not found." }, { status: 404 });
    }
    await logAudit(auth.user.userId, "DEVICE_CREDENTIAL_REVOKED", { credId }, {
      actorName: auth.user.name,
      module: "security",
      recordRef: credId,
      outcome: "SUCCESS",
    });
    return NextResponse.json({ success: true });
  }

  if (action === "enroll") {
    const stepUpOk = await verifyStepUpAuthorization(auth.user, ["passkey_enroll", "sensitive_op", "security_admin"]);
    if (!stepUpOk) {
      return NextResponse.json(
        {
          error: "Fresh strong identity verification required before binding a browser device key.",
          code: "STEP_UP_REQUIRED",
        },
        { status: 403 }
      );
    }

    const uRes = await query(
      `SELECT u.id, u.role, u.status, u.approval_status, u.offboarded_at, u.permissions,
              u.mfa_enabled, u.mfa_secret_enc,
              r.slug AS role_slug, r.permissions AS role_permissions
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1 LIMIT 1`,
      [auth.user.userId]
    );
    const userRow = uRes?.rows[0];
    if (!userRow) return NextResponse.json({ error: "User not found." }, { status: 404 });

    const elig = isDeviceTotpEligibleAccount(userRow);
    if (!elig.eligible) {
      return NextResponse.json({ error: elig.reason || "Ineligible account." }, { status: 403 });
    }

    const devInfo = await resolveCurrentTrustedDeviceId(req, auth.user.userId, auth.user.deviceId);
    if (!devInfo.deviceId || !devInfo.approved) {
      return NextResponse.json(
        { error: "Current device must be Admin-approved before binding a cryptographic device credential." },
        { status: 403 }
      );
    }

    const pubCheck = await validateSpkiForEnrollment(String(body.publicKeySpkiB64 || ""));
    if ("error" in pubCheck) {
      return NextResponse.json({ error: pubCheck.error }, { status: 400 });
    }

    const label = String(body.label || "Approved Browser Key").trim().slice(0, 120) || "Approved Browser Key";
    const id = `dcred_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

    // Revoke older active keys for the exact same trusted_device_id so 1 clean active key per approved device slot
    await query(
      `UPDATE user_device_credentials
       SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $1
       WHERE user_id = $2 AND trusted_device_id = $3 AND revoked_at IS NULL`,
      [auth.user.email, auth.user.userId, devInfo.deviceId]
    ).catch(() => {});

    const ins = await query(
      `INSERT INTO user_device_credentials (id, user_id, trusted_device_id, credential_label, public_key_spki, key_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, trusted_device_id, credential_label, key_fingerprint, created_at`,
      [id, auth.user.userId, devInfo.deviceId, label, String(body.publicKeySpkiB64).replace(/\s+/g, ""), pubCheck.fingerprint]
    );

    await logAudit(auth.user.userId, "DEVICE_CREDENTIAL_ENROLLED", {
      credId: id,
      trustedDeviceId: devInfo.deviceId,
      fingerprintPrefix: pubCheck.fingerprint.slice(0, 16),
    }, {
      actorName: auth.user.name,
      module: "security",
      recordRef: id,
      outcome: "SUCCESS",
    });

    return NextResponse.json({ success: true, credential: ins?.rows[0] }, { status: 201 });
  }

  return NextResponse.json({ error: "Unsupported device-credential action." }, { status: 400 });
}
