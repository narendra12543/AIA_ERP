import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * Scanner-safe marketing unsubscribe:
 * GET displays confirmation page (never mutates on email link pre-fetchers);
 * POST performs the actual suppression & opt-out update.
 */
export async function GET(req: NextRequest) {
  const email = String(req.nextUrl.searchParams.get("email") || "").trim();
  const token = String(req.nextUrl.searchParams.get("token") || "").trim();
  const safeEmail = email.replace(/[<>&"']/g, "");
  const safeToken = token.replace(/[<>&"']/g, "");

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe — AVEN360</title></head>
<body style="font-family:system-ui,sans-serif;background:#080808;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px;">
  <form method="POST" action="/api/mail/campaigns/unsubscribe" style="background:#101010;border:1px solid #363636;border-radius:8px;padding:24px;max-width:420px;width:100%;">
    <h1 style="font-size:18px;margin:0 0 8px;">Email Preferences</h1>
    <p style="font-size:13px;color:#b5b5b5;line-height:1.5;">Confirm unsubscribe for <strong>${safeEmail || "this email address"}</strong> from AVEN Industrial Automation marketing emails.</p>
    <input type="hidden" name="email" value="${safeEmail}" />
    <input type="hidden" name="token" value="${safeToken}" />
    <button type="submit" style="margin-top:16px;height:36px;padding:0 16px;background:#fff;color:#080808;border:none;border-radius:6px;font-weight:600;cursor:pointer;">Confirm Unsubscribe</button>
  </form>
</body>
</html>`;

  return new NextResponse(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function POST(req: NextRequest) {
  let email = "";
  let token = "";
  const ct = (req.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    const j = await req.json().catch(() => ({}));
    email = String(j.email || "").trim().toLowerCase();
    token = String(j.token || "").trim();
  } else {
    const fd = await req.formData().catch(() => null);
    email = String(fd?.get("email") || "").trim().toLowerCase();
    token = String(fd?.get("token") || "").trim();
  }

  if (!email && !token) {
    return NextResponse.json({ error: "Email or unsubscribe token required." }, { status: 400 });
  }

  const tokenHash = token ? crypto.createHash("sha256").update(token).digest("hex") : null;
  if (tokenHash) {
    const tokRes = await query(
      `UPDATE campaign_unsubscribes SET unsubscribed_at = NOW(), reason = 'one_click_unsubscribe'
       WHERE token_hash = $1 RETURNING email, workspace_id, campaign_id`,
      [tokenHash]
    );
    if (tokRes && tokRes.rows.length > 0) {
      email = tokRes.rows[0].email.toLowerCase();
    }
  }

  if (email) {
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,'recipient_unsubscribe',NOW())
       ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET unsubscribed_at = NOW(), reason = 'recipient_unsubscribe'`,
      [`unsub_${Date.now()}`, DEFAULT_WORKSPACE_ID, tokenHash || crypto.randomBytes(16).toString("hex"), email]
    ).catch(() => {});

    await query(
      `UPDATE campaign_contacts SET consent_status = 'unsubscribed', unsubscribed_at = NOW(), updated_at = NOW()
       WHERE LOWER(email) = $1`,
      [email]
    ).catch(() => {});

    await query(
      `UPDATE mail_campaign_recipients SET status = 'unsubscribed', unsubscribed_at = NOW(), updated_at = NOW()
       WHERE LOWER(email) = $1 AND status IN ('pending','sent')`,
      [email]
    ).catch(() => {});
  }

  if (ct.includes("application/json")) {
    return NextResponse.json({ success: true, unsubscribedEmail: email });
  }

  return new NextResponse(
    `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#080808;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;"><div style="background:#101010;border:1px solid #363636;padding:24px;border-radius:8px;"><h2>Unsubscribed</h2><p style="color:#b5b5b5;font-size:13px;">${email.replace(/[<>&]/g, "")} has been added to our suppression list.</p></div></body></html>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}
