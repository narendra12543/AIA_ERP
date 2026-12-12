import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * Brevo / Marketing Provider Delivery & Bounce Webhook Handler.
 * Authenticated via constant-time shared secret (`BREVO_WEBHOOK_SECRET`) supplied via header or query token.
 */
export async function POST(req: NextRequest) {
  const secret = (process.env.BREVO_WEBHOOK_SECRET || "").trim();
  if (!secret) {
    return NextResponse.json(
      { error: "BREVO_WEBHOOK_SECRET is not configured; webhook disabled." },
      { status: 503 }
    );
  }

  const provided = String(
    req.headers.get("x-webhook-secret") ||
      req.nextUrl.searchParams.get("token") ||
      ""
  ).trim();

  if (
    !provided ||
    provided.length !== secret.length ||
    !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(secret))
  ) {
    return NextResponse.json({ error: "Invalid webhook signature token." }, { status: 401 });
  }

  const payload = await req.json().catch(() => ({}));
  const event = String(payload.event || "").toLowerCase();
  const email = String(payload.email || "").trim().toLowerCase();
  const messageId = String(payload["message-id"] || payload.messageId || "").trim();
  const reason = String(payload.reason || event || "provider_webhook").slice(0, 240);

  if (!email) {
    return NextResponse.json({ ignored: true, reason: "Missing recipient email." });
  }

  if (event === "hard_bounce" || event === "soft_bounce" || event === "blocked" || event === "invalid_email" || event === "spam") {
    const recRes = await query(
      `UPDATE mail_campaign_recipients
       SET status = 'bounced',
           bounced_at = COALESCE(bounced_at, NOW()),
           last_error = $1,
           updated_at = NOW()
       WHERE ($2 <> '' AND provider_message_id = $2)
          OR (LOWER(email) = $3 AND status IN ('sent','pending','uncertain'))
       RETURNING campaign_id, workspace_id`,
      [reason, messageId, email]
    ).catch(() => null);

    const wsId = recRes?.rows[0]?.workspace_id || DEFAULT_WORKSPACE_ID;
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, campaign_id, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET unsubscribed_at = NOW(), reason = EXCLUDED.reason`,
      [
        `bnc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        wsId,
        crypto.randomBytes(24).toString("hex"),
        email,
        recRes?.rows[0]?.campaign_id || null,
        reason,
      ]
    ).catch(() => {});

    await query(
      `UPDATE campaign_contacts SET consent_status = 'suppressed', updated_at = NOW() WHERE LOWER(email) = $1`,
      [email]
    ).catch(() => {});

    for (const row of recRes?.rows || []) {
      await query(
        `UPDATE mail_campaigns
         SET failed_count = (SELECT COUNT(*)::int FROM mail_campaign_recipients WHERE campaign_id = $1 AND status IN ('failed','bounced')),
             updated_at = NOW()
         WHERE id = $1`,
        [row.campaign_id]
      ).catch(() => {});
    }
    return NextResponse.json({ ok: true, processed: "bounce_suppression", email });
  }

  if (event === "delivered") {
    const recRes = await query(
      `UPDATE mail_campaign_recipients
       SET status = 'delivered',
           last_error = NULL,
           sent_at = COALESCE(sent_at, NOW()),
           updated_at = NOW()
       WHERE status NOT IN ('bounced', 'unsubscribed', 'failed', 'delivered')
         AND (($1 <> '' AND provider_message_id = $1) OR (LOWER(email) = $2 AND status IN ('sent','deferred','uncertain')))
       RETURNING campaign_id`,
      [messageId, email]
    ).catch(() => null);
    for (const row of recRes?.rows || []) {
      await query(
        `UPDATE mail_campaigns
         SET sent_count = (SELECT COUNT(*)::int FROM mail_campaign_recipients WHERE campaign_id = $1 AND status IN ('sent','delivered')),
             updated_at = NOW()
         WHERE id = $1`,
        [row.campaign_id]
      ).catch(() => {});
    }
    return NextResponse.json({ ok: true, processed: "delivered", email, updated: recRes?.rows?.length || 0 });
  }

  if (event === "deferred" || event === "delayed") {
    const recRes = await query(
      `UPDATE mail_campaign_recipients
       SET status = 'deferred',
           last_error = $1,
           updated_at = NOW()
       WHERE status IN ('sent','pending','uncertain')
         AND (($2 <> '' AND provider_message_id = $2) OR LOWER(email) = $3)
       RETURNING campaign_id`,
      [reason || "Provider deferred temporarily", messageId, email]
    ).catch(() => null);
    return NextResponse.json({ ok: true, processed: "deferred", email, updated: recRes?.rows?.length || 0 });
  }

  if (event === "unsubscribed") {
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,'provider_unsubscribe',NOW())
       ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET unsubscribed_at = NOW(), reason = 'provider_unsubscribe'`,
      [`unsub_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, DEFAULT_WORKSPACE_ID, crypto.randomBytes(24).toString("hex"), email]
    ).catch(() => {});
    await query(
      `UPDATE campaign_contacts SET consent_status = 'unsubscribed', unsubscribed_at = NOW(), updated_at = NOW() WHERE LOWER(email) = $1`,
      [email]
    ).catch(() => {});
    await query(
      `UPDATE mail_campaign_recipients SET status = 'unsubscribed', unsubscribed_at = NOW(), updated_at = NOW() WHERE LOWER(email) = $1 AND status IN ('sent','pending','delivered','deferred','uncertain')`,
      [email]
    ).catch(() => {});
    return NextResponse.json({ ok: true, processed: "unsubscribe", email });
  }

  return NextResponse.json({ ok: true, ignored: true, event });
}
