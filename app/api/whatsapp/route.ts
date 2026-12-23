import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getFeatureFlags } from "@/lib/feature-flags";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { isValidWhatsAppPhone, normalizePhoneE164 } from "@/lib/google-contacts";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

function sanitizeWhatsAppDigits(raw: string): string {
  const e164 = normalizePhoneE164(raw);
  if (!e164 || !isValidWhatsAppPhone(e164)) return "";
  return e164.replace(/\D/g, "");
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "marketing.view") &&
    !hasPermission(auth.user, "whatsapp.manual") &&
    !hasPermission(auth.user, "whatsapp.api_send") &&
    !hasPermission(auth.user, "crm.view")
  ) {
    return NextResponse.json({ error: "Forbidden: Marketing/WhatsApp view required." }, { status: 403 });
  }

  const flags = getFeatureFlags();
  // Mode B Meta Cloud Webhook Challenge (strictly gated behind whatsappCloudApi flag)
  const hubMode = req.nextUrl.searchParams.get("hub.mode");
  const hubVerifyToken = req.nextUrl.searchParams.get("hub.verify_token");
  const hubChallenge = req.nextUrl.searchParams.get("hub.challenge");
  if (hubMode === "subscribe" && hubVerifyToken) {
    if (!flags.whatsappCloudApi) {
      return NextResponse.json({ error: "Official Meta WhatsApp Cloud API is disabled." }, { status: 403 });
    }
    const expectedToken = String(process.env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();
    if (!expectedToken || hubVerifyToken !== expectedToken) {
      return NextResponse.json({ error: "Invalid webhook verify token." }, { status: 403 });
    }
    return new NextResponse(hubChallenge || "", { status: 200 });
  }

  const [cfgRes, tplRes, msgRes] = await Promise.all([
    query(`SELECT * FROM whatsapp_configs WHERE id = 'wa_default' LIMIT 1`, []).catch(() => null),
    query(`SELECT * FROM whatsapp_templates ORDER BY name ASC LIMIT 100`, []).catch(() => null),
    query(`SELECT * FROM whatsapp_messages ORDER BY created_at DESC LIMIT 100`, []).catch(() => null),
  ]);

  return NextResponse.json({
    cloudApiEnabled: flags.whatsappCloudApi,
    config: cfgRes?.rows[0] || { mode: "manual", monthly_budget_inr: 1000, spent_month_inr: 0, consent_required: true, approval_required: true },
    templates: tplRes?.rows || [],
    messages: msgRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const action = String(body.action || "").trim();
  const flags = getFeatureFlags();

  // Mode A: Manual Assisted WhatsApp Link (No Paid API Required; honest Link Prepared status)
  if (action === "prepare_manual_link") {
    if (
      !isAdmin &&
      !hasPermission(auth.user, "whatsapp.manual") &&
      !hasPermission(auth.user, "crm.manage") &&
      !hasPermission(auth.user, "quotations.export") &&
      !hasPermission(auth.user, "service.manage")
    ) {
      return NextResponse.json({ error: "Forbidden: WhatsApp manual share permission required." }, { status: 403 });
    }
    const digits = sanitizeWhatsAppDigits(body.phone || "");
    const messageText = String(body.messageText || "").trim();
    if (digits.length < 10 || !messageText) {
      return NextResponse.json({ error: "Valid recipient phone and messageText are required." }, { status: 400 });
    }
    const waLink = `https://wa.me/${digits}?text=${encodeURIComponent(messageText)}`;
    const id = `wam_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO whatsapp_messages (
         id, workspace_id, company_id, lead_id, client_id, recipient_phone, recipient_name,
         mode, template_id, message_text, wa_link, status, cost_estimate_inr, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'manual',$8,$9,$10,'Link Prepared',0.00,$11)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        String(body.companyId || "primary"),
        body.leadId || null,
        body.clientId || null,
        digits,
        String(body.recipientName || ""),
        body.templateId || null,
        messageText,
        waLink,
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "WHATSAPP_MANUAL_LINK_PREPARED", { id, digits, campaignName: body.campaignName || null }, { actorName: auth.user.name, module: "whatsapp", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, waLink, message: res?.rows[0] });
  }

  if (action === "update_manual_status") {
    if (
      !isAdmin &&
      !hasPermission(auth.user, "whatsapp.manual") &&
      !hasPermission(auth.user, "marketing.manage") &&
      !hasPermission(auth.user, "crm.manage")
    ) {
      return NextResponse.json({ error: "Forbidden: WhatsApp manual outreach permission required." }, { status: 403 });
    }
    const msgId = String(body.messageId || "").trim();
    const rawStatus = String(body.status || "").trim();
    const allowedManual = ["Link Prepared", "Manually Confirmed Sent", "Skipped"] as const;
    if (!allowedManual.includes(rawStatus as any)) {
      return NextResponse.json({ error: "Invalid manual queue status." }, { status: 400 });
    }
    if (msgId) {
      const updated = await query(
        `UPDATE whatsapp_messages
         SET status = $1
         WHERE id = $2 AND mode = 'manual' AND (created_by = $3 OR $4 = true)
         RETURNING *`,
        [rawStatus, msgId, auth.user.email, isAdmin]
      );
      return NextResponse.json({ success: true, message: updated?.rows[0] || null });
    }
    // Log Skipped recipient directly when skipped prior to opening WhatsApp link
    const digits = sanitizeWhatsAppDigits(body.phone || "");
    const messageText = String(body.messageText || "").trim() || "(Skipped in manual queue)";
    if (!digits) {
      return NextResponse.json({ error: "Valid phone or messageId is required." }, { status: 400 });
    }
    const id = `wam_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const ins = await query(
      `INSERT INTO whatsapp_messages (
         id, workspace_id, company_id, recipient_phone, recipient_name,
         mode, message_text, wa_link, status, cost_estimate_inr, created_by
       ) VALUES ($1,$2,$3,$4,$5,'manual',$6,'',$7,0.00,$8)
       RETURNING *`,
      [id, DEFAULT_WORKSPACE_ID, String(body.companyId || "primary"), digits, String(body.recipientName || ""), messageText, rawStatus, auth.user.email]
    );
    return NextResponse.json({ success: true, message: ins?.rows[0] || null });
  }

  if (action === "create_template") {
    if (!isAdmin && !hasPermission(auth.user, "marketing.manage")) {
      return NextResponse.json({ error: "Forbidden: marketing.manage required." }, { status: 403 });
    }
    const name = String(body.name || "").trim();
    const bodyTemplate = String(body.bodyTemplate || "").trim();
    if (!name || !bodyTemplate) {
      return NextResponse.json({ error: "Template name and body are required." }, { status: 400 });
    }
    const id = `wat_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO whatsapp_templates (id, name, category, language, body_template, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [id, name, String(body.category || "UTILITY"), String(body.language || "en"), bodyTemplate, auth.user.email]
    );
    return NextResponse.json({ success: true, template: res?.rows[0] });
  }

  // Mode B: Official Meta WhatsApp Cloud API — strictly disabled by default + requires consent & budget & approval
  if (action === "queue_cloud_send") {
    if (!flags.whatsappCloudApi) {
      return NextResponse.json(
        {
          error: "Official Meta WhatsApp Cloud API is disabled by default. Use Manual WhatsApp Link mode or enable WHATSAPP_CLOUD_API_ENABLED explicitly with verified Meta credentials.",
          code: "FEATURE_DISABLED",
        },
        { status: 403 }
      );
    }
    if (!isAdmin && !hasPermission(auth.user, "whatsapp.api_send")) {
      return NextResponse.json({ error: "Forbidden: whatsapp.api_send permission required." }, { status: 403 });
    }
    const recipientPhone = sanitizeWhatsAppDigits(body.phone || "");
    const messageText = String(body.messageText || "").trim();
    const hasOptIn = Boolean(body.whatsappOptIn);
    if (!hasOptIn) {
      return NextResponse.json({ error: "Blocked: Recipient has not opted in to WhatsApp communication." }, { status: 403 });
    }
    const cfgRes = await query(`SELECT * FROM whatsapp_configs WHERE id = 'wa_default' LIMIT 1`, []);
    const cfg = cfgRes?.rows[0];
    const estCost = Number(body.costEstimateInr || 0.85);
    if (cfg && Number(cfg.spent_month_inr || 0) + estCost > Number(cfg.monthly_budget_inr || 0)) {
      return NextResponse.json({ error: "Blocked: Monthly WhatsApp Cloud API budget limit exceeded." }, { status: 403 });
    }
    const idempotencyKey = String(body.idempotencyKey || `wac_${recipientPhone}_${Date.now()}`);
    const id = `wam_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const status = cfg?.approval_required && !isAdmin ? "Pending Approval" : "Queued";
    const res = await query(
      `INSERT INTO whatsapp_messages (
         id, workspace_id, company_id, lead_id, client_id, recipient_phone, recipient_name,
         mode, template_id, message_text, idempotency_key, status, cost_estimate_inr, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'meta_cloud',$8,$9,$10,$11,$12,$13)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        String(body.companyId || "primary"),
        body.leadId || null,
        body.clientId || null,
        recipientPhone,
        String(body.recipientName || ""),
        body.templateId || null,
        messageText,
        idempotencyKey,
        status,
        estCost,
        auth.user.email,
      ]
    );
    return NextResponse.json({ success: true, message: res?.rows[0] || null });
  }

  if (action === "webhook_status_update") {
    if (!flags.whatsappCloudApi) {
      return NextResponse.json(
        { error: "Official Meta WhatsApp Cloud API is disabled.", code: "FEATURE_DISABLED" },
        { status: 403 }
      );
    }
    if (!isAdmin && !hasPermission(auth.user, "whatsapp.api_send")) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    const msgId = String(body.messageId || "").trim();
    const nextStatus = String(body.status || "").trim();
    if (!msgId || !["Queued", "Sent", "Delivered", "Read", "Failed"].includes(nextStatus)) {
      return NextResponse.json({ error: "Valid messageId and status are required." }, { status: 400 });
    }
    const updated = await query(
      `UPDATE whatsapp_messages SET status = $1 WHERE id = $2 RETURNING *`,
      [nextStatus, msgId]
    );
    const row = updated?.rows[0];
    if (row && ["Sent", "Delivered"].includes(nextStatus) && Number(row.cost_estimate_inr || 0) > 0) {
      await query(
        `UPDATE whatsapp_configs SET spent_month_inr = spent_month_inr + $1 WHERE id = 'wa_default'`,
        [Number(row.cost_estimate_inr)]
      ).catch(() => {});
    }
    return NextResponse.json({ success: true, message: row || null });
  }

  return NextResponse.json({ error: "Unsupported WhatsApp action." }, { status: 400 });
}
