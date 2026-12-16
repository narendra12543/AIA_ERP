import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, hashToken } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { ensureMobilePlatformSchema } from "@/lib/mobile-platform";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!auth.user.deviceId) {
    return NextResponse.json({ error: "Authenticated device binding required for push registration." }, { status: 400 });
  }

  await initDb();
  await ensureMobilePlatformSchema();
  const body = await req.json().catch(() => ({}));
  const rawToken = String(body.token || "").trim();
  const platform = String(body.platform || "android_fcm").toLowerCase();

  if (rawToken.startsWith("{") || rawToken.includes("\"endpoint\"")) {
    return NextResponse.json(
      { error: "Expected a Firebase Cloud Messaging registration token, not a raw PushSubscription JSON object." },
      { status: 400 }
    );
  }
  if (!/^[A-Za-z0-9:_-]{20,4096}$/.test(rawToken)) {
    return NextResponse.json({ error: "Valid FCM registration token required." }, { status: 400 });
  }
  if (!["android_fcm", "ios_apns", "web_push"].includes(platform)) {
    return NextResponse.json({ error: "Unsupported push platform." }, { status: 400 });
  }

  const devRes = await query(
    `SELECT id, approval_status FROM trusted_devices WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [auth.user.deviceId, auth.user.userId]
  );
  if (!devRes?.rows?.[0] || devRes.rows[0].approval_status !== "Approved") {
    return NextResponse.json({ error: "Device must be Approved before registering push tokens." }, { status: 403 });
  }

  const id = `mpt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const tokenHash = hashToken(rawToken);
  const tokenEnc = encryptSecret(rawToken);

  // Deactivate older rotated tokens for the exact same device + platform to prevent duplicate push delivery
  await query(
    `UPDATE mobile_push_tokens
     SET is_active = false, revoked_at = CURRENT_TIMESTAMP
     WHERE device_id = $1 AND platform = $2 AND token_hash <> $3 AND is_active = true`,
    [auth.user.deviceId, platform, tokenHash]
  ).catch(() => {});

  await query(
    `INSERT INTO mobile_push_tokens (
       id, user_id, device_id, platform, token_hash, token_enc, is_active, last_registered_at, revoked_at
     ) VALUES ($1, $2, $3, $4, $5, $6, true, CURRENT_TIMESTAMP, NULL)
     ON CONFLICT (device_id, platform, token_hash) DO UPDATE SET
       token_enc = EXCLUDED.token_enc,
       is_active = true,
       last_registered_at = CURRENT_TIMESTAMP,
       revoked_at = NULL`,
    [id, auth.user.userId, auth.user.deviceId, platform, tokenHash, tokenEnc]
  );

  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!auth.user.deviceId) {
    return NextResponse.json({ success: true });
  }

  await initDb();
  await ensureMobilePlatformSchema();
  await query(
    `UPDATE mobile_push_tokens
     SET is_active = false, revoked_at = CURRENT_TIMESTAMP
     WHERE device_id = $1 AND user_id = $2 AND is_active = true`,
    [auth.user.deviceId, auth.user.userId]
  ).catch(() => {});

  return NextResponse.json({ success: true });
}
