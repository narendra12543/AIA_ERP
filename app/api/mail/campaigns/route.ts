import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission, isCanonicalAdminSubject, isCampaignPolicyEligibleRole } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import {
  dispatchMarketingEmail,
  getMarketingProviderStatus,
  saveMarketingConfig,
  verifyBrevoProviderLive,
} from "@/lib/marketing-provider";
import { writeSettingJson } from "@/lib/settings-store";
import { enqueueJob } from "@/lib/job-queue";
import { processCampaignBatchJob } from "@/lib/campaign-runner";
import { createCentralNotification } from "@/lib/notifications";
import { sanitizeEmailHtml } from "@/lib/email-sanitizer";
import { canAccessCampaigns } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("amailCampaigns")) {
    return NextResponse.json({ error: "aMail Campaigns is disabled by feature flag." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessCampaigns(auth.user) && !isCanonicalAdminSubject(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Campaigns are restricted to Admin and explicitly authorized Sales users.", code: "FORBIDDEN" }, { status: 403 });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const mode = (req.nextUrl.searchParams.get("mode") || "dashboard").toLowerCase();
  const providerStatus = await getMarketingProviderStatus();

  if (mode === "provider_status") {
    return NextResponse.json({ providerStatus });
  }

  if (mode === "verify_brevo_live") {
    if (
      !isCanonicalAdminSubject(auth.user) &&
      !hasPermission(auth.user, "mail.campaigns_manage") &&
      !hasPermission(auth.user, "mail.campaigns_approve") &&
      !hasPermission(auth.user, "mail.campaigns_send")
    ) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const live = await verifyBrevoProviderLive();
    return NextResponse.json({ providerStatus, live });
  }

  if (mode === "recipients") {
    const campaignId = String(req.nextUrl.searchParams.get("campaignId") || "").trim();
    if (!campaignId) return NextResponse.json({ error: "campaignId required." }, { status: 400 });
    const rRes = await query(
      `SELECT id, email, contact_name, company_name, status, provider_message_id, attempt_count, last_error, uncertain_state, sent_at, bounced_at, unsubscribed_at
       FROM mail_campaign_recipients
       WHERE campaign_id = $1 AND workspace_id = $2
       ORDER BY created_at ASC
       LIMIT 500`,
      [campaignId, ws.workspaceId]
    );
    return NextResponse.json({ recipients: rRes?.rows || [] });
  }

  const [campRes, contactsRes, segRes, unsubRes, tplRes, sigRes, quotaRes, deliveryStatsRes, profilesRes, metaRes] = await Promise.all([
    query(`SELECT * FROM mail_campaigns WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 80`, [ws.workspaceId]),
    query(
      `SELECT * FROM campaign_contacts WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 300`,
      [ws.workspaceId]
    ),
    query(`SELECT * FROM campaign_segments WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50`, [ws.workspaceId]),
    query(
      `SELECT id, email, campaign_id, reason, unsubscribed_at FROM campaign_unsubscribes WHERE workspace_id = $1 AND unsubscribed_at IS NOT NULL ORDER BY unsubscribed_at DESC LIMIT 100`,
      [ws.workspaceId]
    ),
    query(`SELECT id, name, category, subject, body_html FROM email_templates ORDER BY name ASC LIMIT 40`, []).catch(() => null),
    query(
      `SELECT id, name, html_content FROM email_signatures WHERE COALESCE(is_disabled, false) = false AND (user_email IS NULL OR is_default = true OR LOWER(user_email) = LOWER($1)) ORDER BY is_default DESC, name ASC LIMIT 20`,
      [auth.user.email]
    ).catch(() => null),
    query(
      `SELECT COUNT(*)::int AS sent_today FROM mail_campaign_recipients WHERE workspace_id = $1 AND status IN ('sent','delivered') AND sent_at >= CURRENT_DATE`,
      [ws.workspaceId]
    ).catch(() => null),
    query(
      `SELECT campaign_id,
              COUNT(*) FILTER (WHERE status = 'sent')::int AS submitted_count,
              COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_count,
              COUNT(*) FILTER (WHERE status = 'deferred')::int AS deferred_count,
              COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced_count,
              COUNT(*) FILTER (WHERE status = 'unsubscribed')::int AS unsubscribed_count,
              COUNT(*) FILTER (WHERE status = 'skipped_suppressed')::int AS skipped_count
       FROM mail_campaign_recipients
       WHERE workspace_id = $1
       GROUP BY campaign_id`,
      [ws.workspaceId]
    ).catch(() => null),
    query(
      `SELECT id, profile_code, name, legal_name, tagline, logo_url, gstin, phone, email, website,
              address, city, state, country, is_default, is_active
       FROM company_profiles
       WHERE COALESCE(is_active, true) = true
       ORDER BY is_default DESC, name ASC LIMIT 25`,
      []
    ).catch(() => null),
    query(
      `SELECT key, value FROM system_settings WHERE key LIKE $1`,
      [`campaign_builder_meta:${ws.workspaceId}:%`]
    ).catch(() => null),
  ]);

  const statsMap = new Map<string, Record<string, number>>();
  for (const s of deliveryStatsRes?.rows || []) {
    statsMap.set(String(s.campaign_id), {
      submitted_count: Number(s.submitted_count || 0),
      delivered_count: Number(s.delivered_count || 0),
      deferred_count: Number(s.deferred_count || 0),
      bounced_count: Number(s.bounced_count || 0),
      unsubscribed_count: Number(s.unsubscribed_count || 0),
      skipped_count: Number(s.skipped_count || 0),
    });
  }
  const builderMetaMap: Record<string, unknown> = {};
  const metaPrefix = `campaign_builder_meta:${ws.workspaceId}:`;
  for (const row of metaRes?.rows || []) {
    const cid = String(row.key || "").replace(metaPrefix, "");
    try {
      builderMetaMap[cid] = JSON.parse(String(row.value || "{}"));
    } catch {
      // ignore invalid meta JSON
    }
  }
  const campaignsWithStats = (campRes?.rows || []).map((c: Record<string, unknown>) => ({
    ...c,
    deliveryStats: statsMap.get(String(c.id)) || {
      submitted_count: Number(c.sent_count || 0),
      delivered_count: 0,
      deferred_count: 0,
      bounced_count: 0,
      unsubscribed_count: 0,
      skipped_count: 0,
    },
    builderMeta: builderMetaMap[String(c.id)] || null,
  }));

  return NextResponse.json({
    providerStatus,
    sentToday: Number(quotaRes?.rows[0]?.sent_today || 0),
    campaigns: campaignsWithStats,
    contacts: contactsRes?.rows || [],
    segments: segRes?.rows || [],
    suppressions: unsubRes?.rows || [],
    templates: tplRes?.rows || [],
    signatures: sigRes?.rows || [],
    companyProfiles: profilesRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("amailCampaigns")) {
    return NextResponse.json({ error: "aMail Campaigns is disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });
  if (!isCampaignPolicyEligibleRole(auth.user)) {
    return NextResponse.json(
      { error: "Forbidden: aMail Campaigns is restricted to Admin and explicitly authorized Sales users.", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "save_provider_config") {
    if (!isCanonicalAdminSubject(auth.user)) {
      return NextResponse.json({ error: "Only canonical Admin may modify marketing provider settings.", code: "FORBIDDEN" }, { status: 403 });
    }
    await saveMarketingConfig(
      {
        providerKey: body.providerKey === "brevo" ? "brevo" : "unconfigured",
        apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
        senderEmail: typeof body.senderEmail === "string" ? body.senderEmail : undefined,
        senderName: typeof body.senderName === "string" ? body.senderName : undefined,
        dailyLimit: typeof body.dailyLimit === "number" ? body.dailyLimit : undefined,
      },
      auth.user.email
    );
    await logAudit(auth.user.userId, "CAMPAIGN_PROVIDER_UPDATED", { providerKey: body.providerKey }, { actorName: auth.user.name, module: "campaigns", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, providerStatus: await getMarketingProviderStatus() });
  }

  if (action === "import_contacts") {
    if (!hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Campaign preparation permission required." }, { status: 403 });
    }
    let inputRows: any[] = [];
    if (body.source === "erp_clients") {
      if (!hasPermission(auth.user, "clients.view")) {
        return NextResponse.json({ error: "clients.view permission required to import ERP clients." }, { status: 403 });
      }
      const cRes = await query(`SELECT name, contact, email FROM clients WHERE email IS NOT NULL AND email <> '' ORDER BY name ASC LIMIT 500`, []);
      inputRows = (cRes?.rows || []).map((c: any) => ({
        email: c.email,
        name: c.contact || c.name,
        company: c.name,
        category: "ERP Client",
        consentStatus: body.consentStatus || "legitimate_interest",
        consentSource: "ERP Client Master",
      }));
    } else if (Array.isArray(body.rows)) {
      inputRows = body.rows.slice(0, 1000);
    }

    let inserted = 0;
    let updated = 0;
    let invalid = 0;
    let duplicates = 0;
    let skippedSuppressed = 0;
    const seenBatch = new Set<string>();

    for (const r of inputRows) {
      const email = String(r.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email)) {
        invalid++;
        continue;
      }
      if (seenBatch.has(email)) {
        duplicates++;
        continue;
      }
      seenBatch.add(email);

      const unsub = await query(
        `SELECT 1 FROM campaign_unsubscribes WHERE workspace_id = $1 AND LOWER(email) = $2 AND unsubscribed_at IS NOT NULL LIMIT 1`,
        [ws.workspaceId, email]
      );
      const isSuppressed = Boolean(unsub && unsub.rows.length > 0);
      if (isSuppressed) skippedSuppressed++;

      const id = `ccont_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const consent = isSuppressed
        ? "unsubscribed"
        : ["opted_in", "legitimate_interest", "pending_consent"].includes(String(r.consentStatus || ""))
        ? String(r.consentStatus)
        : "pending_consent";

      const extraTags: string[] = Array.isArray(r.tags) ? r.tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [];
      for (const metaField of [
        r.department ? `dept:${String(r.department).trim()}` : "",
        r.designation ? `role:${String(r.designation).trim()}` : "",
        r.industry ? `ind:${String(r.industry).trim()}` : "",
        r.city ? `city:${String(r.city).trim()}` : "",
        r.state ? `state:${String(r.state).trim()}` : "",
        r.country ? `country:${String(r.country).trim()}` : "",
      ]) {
        if (metaField && !extraTags.includes(metaField)) extraTags.push(metaField);
      }

      const res = await query(
        `INSERT INTO campaign_contacts (
           id, workspace_id, email, name, company, phone, category, tags, source, consent_status, consent_source, consent_at, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,NOW(),$12)
         ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET
           name = COALESCE(NULLIF(EXCLUDED.name,''), campaign_contacts.name),
           company = COALESCE(NULLIF(EXCLUDED.company,''), campaign_contacts.company),
           phone = COALESCE(NULLIF(EXCLUDED.phone,''), campaign_contacts.phone),
           category = COALESCE(NULLIF(EXCLUDED.category,''), campaign_contacts.category),
           tags = CASE WHEN jsonb_array_length(EXCLUDED.tags) > 0 THEN EXCLUDED.tags ELSE campaign_contacts.tags END,
           consent_status = CASE
             WHEN campaign_contacts.consent_status IN ('unsubscribed','suppressed') THEN campaign_contacts.consent_status
             ELSE EXCLUDED.consent_status
           END,
           updated_at = NOW()
         RETURNING (xmax = 0) AS is_new`,
        [
          id,
          ws.workspaceId,
          email,
          String(r.name || "").slice(0, 200),
          String(r.company || "").slice(0, 200),
          String(r.phone || "").slice(0, 50),
          String(r.category || r.industry || "General").slice(0, 100),
          JSON.stringify(extraTags.slice(0, 16)),
          body.source === "erp_clients" ? "erp_clients" : "import",
          consent,
          String(r.consentSource || (body.source === "erp_clients" ? "ERP Client Master" : "Manual Import")).slice(0, 140),
          auth.user.userId,
        ]
      );
      if (res?.rows[0]?.is_new) inserted++;
      else updated++;
    }

    await logAudit(
      auth.user.userId,
      "CAMPAIGN_CONTACTS_IMPORTED",
      { inserted, updated, invalid, duplicates, skippedSuppressed },
      { actorName: auth.user.name, module: "campaigns", outcome: "SUCCESS" }
    );
    return NextResponse.json({
      success: true,
      summary: { inserted, updated, invalid, duplicates, skippedSuppressed },
    });
  }

  if (action === "create_segment") {
    if (!hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ error: "Segment name required." }, { status: 400 });
    const categoryFilter = String(body.category || "").trim();
    const cntRes = await query(
      `SELECT COUNT(*)::int AS cnt FROM campaign_contacts
       WHERE workspace_id = $1 AND consent_status IN ('opted_in','legitimate_interest')
         AND ($2 = '' OR LOWER(category) = LOWER($2))`,
      [ws.workspaceId, categoryFilter]
    );
    const id = `cseg_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const ins = await query(
      `INSERT INTO campaign_segments (id, workspace_id, name, description, filter_rules, contact_count_cached, created_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING *`,
      [
        id,
        ws.workspaceId,
        name.slice(0, 150),
        String(body.description || "").slice(0, 400),
        JSON.stringify({ category: categoryFilter }),
        Number(cntRes?.rows[0]?.cnt || 0),
        auth.user.userId,
      ]
    );
    return NextResponse.json({ segment: ins?.rows[0] }, { status: 201 });
  }

  if (action === "add_suppression") {
    if (!hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const email = String(body.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Valid email required." }, { status: 400 });
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET unsubscribed_at = NOW(), reason = EXCLUDED.reason`,
      [
        `unsub_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        ws.workspaceId,
        crypto.randomBytes(24).toString("hex"),
        email,
        String(body.reason || "manual_suppression").slice(0, 150),
      ]
    );
    await query(
      `UPDATE campaign_contacts SET consent_status = 'unsubscribed', unsubscribed_at = NOW(), updated_at = NOW()
       WHERE workspace_id = $1 AND LOWER(email) = $2`,
      [ws.workspaceId, email]
    );
    return NextResponse.json({ success: true });
  }

  if (action === "update_contact_consent") {
    if (!hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const contactId = String(body.contactId || "").trim();
    const nextConsent = ["opted_in", "legitimate_interest", "pending_consent", "unsubscribed"].includes(String(body.consentStatus || ""))
      ? String(body.consentStatus)
      : "";
    if (!contactId || !nextConsent) {
      return NextResponse.json({ error: "contactId and valid consentStatus required." }, { status: 400 });
    }
    await query(
      `UPDATE campaign_contacts SET consent_status = $1, consent_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND workspace_id = $3`,
      [nextConsent, contactId, ws.workspaceId]
    );
    return NextResponse.json({ success: true, consentStatus: nextConsent });
  }

  if (action === "save_campaign") {
    if (!hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const name = String(body.name || "").trim();
    const subject = String(body.subject || "").trim();
    const bodyHtml = sanitizeEmailHtml(String(body.bodyHtml || ""));
    if (!name || !subject) {
      return NextResponse.json({ error: "Campaign name and subject are required." }, { status: 400 });
    }
    const existingId = body.id ? String(body.id).trim() : null;
    if (existingId) {
      const priorRes = await query(
        `SELECT id, name, subject, body_html, segment_id, sender_email, sender_name, status, approval_status
         FROM mail_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
        [existingId, ws.workspaceId]
      );
      const prior = priorRes?.rows[0];
      if (!prior) {
        return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
      }
      if (!["Draft", "Paused", "Approved", "PendingApproval"].includes(String(prior.status || ""))) {
        return NextResponse.json(
          { error: `Campaigns in status "${prior.status}" cannot be edited directly. Duplicate it instead.` },
          { status: 409 }
        );
      }
      const nextSegment = body.segmentId || null;
      const nextSenderEmail = String(body.senderEmail || "");
      const nextSenderName = String(body.senderName || "");
      const materialChanged =
        String(prior.subject || "") !== subject.slice(0, 290) ||
        String(prior.body_html || "") !== bodyHtml ||
        String(prior.segment_id || "") !== String(nextSegment || "") ||
        String(prior.sender_email || "") !== nextSenderEmail ||
        String(prior.sender_name || "") !== nextSenderName;

      const mustResetApproval =
        materialChanged && ["Approved", "PendingApproval"].includes(String(prior.status || ""));

      const upd = await query(
        `UPDATE mail_campaigns
         SET name = $1, subject = $2, body_html = $3, body_text = $4, segment_id = $5,
             sender_email = $6, sender_name = $7, updated_by = $8, updated_at = NOW(),
             status = CASE WHEN $11::boolean THEN 'Draft' ELSE status END,
             approval_status = CASE WHEN $11::boolean THEN 'Draft' ELSE approval_status END,
             approved_by = CASE WHEN $11::boolean THEN NULL ELSE approved_by END,
             approved_by_name = CASE WHEN $11::boolean THEN NULL ELSE approved_by_name END,
             approved_at = CASE WHEN $11::boolean THEN NULL ELSE approved_at END
         WHERE id = $9 AND workspace_id = $10
         RETURNING *`,
        [
          name.slice(0, 190),
          subject.slice(0, 290),
          bodyHtml,
          String(body.bodyText || ""),
          nextSegment,
          nextSenderEmail,
          nextSenderName,
          auth.user.userId,
          existingId,
          ws.workspaceId,
          mustResetApproval,
        ]
      );
      if (body.builderMeta && typeof body.builderMeta === "object") {
        await writeSettingJson(`campaign_builder_meta:${ws.workspaceId}:${existingId}`, body.builderMeta, auth.user.email).catch(() => {});
      }
      if (mustResetApproval) {
        await logAudit(
          auth.user.userId,
          "CAMPAIGN_REAPPROVAL_REQUIRED",
          { campaignId: existingId, priorStatus: prior.status },
          { actorName: auth.user.name, module: "campaigns", outcome: "SUCCESS" }
        );
      }
      return NextResponse.json({ campaign: upd?.rows[0], reapprovalRequired: mustResetApproval });
    }

    const id = `camp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const idem = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 115) : `${auth.user.userId}:${id}`;
    const ins = await query(
      `INSERT INTO mail_campaigns (
         id, workspace_id, name, subject, body_html, body_text, segment_id, sender_email, sender_name,
         status, approval_status, idempotency_key, created_by, created_by_name
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Draft','Draft',$10,$11,$12)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [
        id,
        ws.workspaceId,
        name.slice(0, 190),
        subject.slice(0, 290),
        bodyHtml,
        String(body.bodyText || ""),
        body.segmentId || null,
        String(body.senderEmail || ""),
        String(body.senderName || ""),
        idem,
        auth.user.userId,
        auth.user.name,
      ]
    );
    if (!ins || ins.rows.length === 0) {
      const ex = await query(`SELECT * FROM mail_campaigns WHERE idempotency_key = $1 LIMIT 1`, [idem]);
      return NextResponse.json({ campaign: ex?.rows[0], deduplicated: true });
    }
    if (body.builderMeta && typeof body.builderMeta === "object") {
      await writeSettingJson(`campaign_builder_meta:${ws.workspaceId}:${id}`, body.builderMeta, auth.user.email).catch(() => {});
    }
    return NextResponse.json({ campaign: ins.rows[0] }, { status: 201 });
  }

  const campaignId = String(body.campaignId || "").trim();
  const campRes = campaignId
    ? await query(`SELECT * FROM mail_campaigns WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [campaignId, ws.workspaceId])
    : null;
  const camp = campRes?.rows[0];

  if (action === "submit_for_approval") {
    if (!hasPermission(auth.user, "mail.campaigns_manage") || !camp) {
      return NextResponse.json({ error: "Forbidden or campaign missing." }, { status: 403 });
    }
    await query(
      `UPDATE mail_campaigns SET status = 'Pending_Approval', approval_status = 'Pending_Approval', updated_at = NOW() WHERE id = $1`,
      [camp.id]
    );
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetRole: "ADMIN",
      title: `Campaign Approval Requested: ${camp.name}`,
      message: `${auth.user.name} submitted marketing campaign "${camp.name}" for Admin approval.`,
      module: "campaigns",
      category: "campaign_approval",
      recordRef: camp.id,
      linkView: "mail",
      linkRef: `campaign:${camp.id}`,
      createdByUserId: auth.user.userId,
    });
    return NextResponse.json({ success: true });
  }

  if (action === "approve" || action === "reject") {
    if (!isCanonicalAdminSubject(auth.user) || !hasPermission(auth.user, "mail.campaigns_approve") || !camp) {
      return NextResponse.json({ error: "Canonical Admin campaign approval permission required." }, { status: 403 });
    }
    // Enforce separation of duties for non-canonical Admin if preparer tries to self-approve
    if (!isCanonicalAdminSubject(auth.user) && camp.created_by === auth.user.userId && action === "approve") {
      return NextResponse.json(
        { error: "Separation of duties: Campaign preparer cannot self-approve their own campaign." },
        { status: 403 }
      );
    }
    if (action === "reject") {
      await query(
        `UPDATE mail_campaigns
         SET status = 'Draft', approval_status = 'Rejected', rejection_reason = $1, updated_at = NOW()
         WHERE id = $2`,
        [String(body.reason || "Changes requested").slice(0, 400), camp.id]
      );
      return NextResponse.json({ success: true, approvalStatus: "Rejected" });
    }
    await query(
      `UPDATE mail_campaigns
       SET status = 'Approved', approval_status = 'Approved', approved_by = $1, approved_by_name = $2, approved_at = NOW(), rejection_reason = NULL, updated_at = NOW()
       WHERE id = $3`,
      [auth.user.userId, auth.user.name, camp.id]
    );
    await logAudit(auth.user.userId, "CAMPAIGN_APPROVED", { campaignId: camp.id, name: camp.name }, { actorName: auth.user.name, module: "campaigns", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, approvalStatus: "Approved" });
  }

  if (action === "send_test") {
    if ((!hasPermission(auth.user, "mail.campaigns_manage") && !hasPermission(auth.user, "mail.campaigns_send")) || !camp) {
      return NextResponse.json({ error: "Forbidden or campaign missing." }, { status: 403 });
    }
    const provider = await getMarketingProviderStatus();
    if (!provider.liveSendingAllowed) {
      return NextResponse.json({ error: provider.blockerReason || "Marketing provider not configured." }, { status: 422 });
    }
    const targetEmail = String(body.testEmail || auth.user.email).trim().toLowerCase();
    if (!EMAIL_RE.test(targetEmail)) {
      return NextResponse.json({ error: "Valid test recipient email required." }, { status: 400 });
    }
    const res = await dispatchMarketingEmail({
      toEmail: targetEmail,
      toName: auth.user.name,
      subject: `[TEST] ${camp.subject}`,
      htmlContent: camp.body_html,
      textContent: camp.body_text || "",
      unsubscribeUrl: "https://aven360.avenautomation.in/api/mail/campaigns/unsubscribe",
      idempotencyKey: `test:${camp.id}:${Date.now()}`,
    });
    if (res.status !== "sent") {
      return NextResponse.json({ error: res.error || "Test send failed." }, { status: 502 });
    }
    return NextResponse.json({ success: true, messageId: res.providerMessageId });
  }

  if (action === "schedule_or_send") {
    if (!hasPermission(auth.user, "mail.campaigns_send") || !camp) {
      return NextResponse.json({ error: "Campaign send permission required." }, { status: 403 });
    }
    if (camp.approval_status !== "Approved") {
      return NextResponse.json({ error: "Campaign must be approved by Admin before scheduling or sending." }, { status: 403 });
    }
    const provider = await getMarketingProviderStatus();
    if (!provider.liveSendingAllowed) {
      return NextResponse.json({ error: provider.blockerReason || "Marketing email provider unconfigured." }, { status: 422 });
    }

    // Materialize recipients from segment or all opted-in contacts (idempotent via campaignId:email)
    let categoryRule = "";
    if (camp.segment_id) {
      const sRes = await query(`SELECT filter_rules FROM campaign_segments WHERE id = $1 AND workspace_id = $2`, [camp.segment_id, ws.workspaceId]);
      categoryRule = String(sRes?.rows[0]?.filter_rules?.category || "");
    }
    const contactsRes = await query(
      `SELECT id, email, name, company, consent_status
       FROM campaign_contacts
       WHERE workspace_id = $1
         AND ($2 = '' OR LOWER(category) = LOWER($2))
       LIMIT 1000`,
      [ws.workspaceId, categoryRule]
    );
    const contacts = contactsRes?.rows || [];
    if (contacts.length === 0) {
      return NextResponse.json({ error: "No matching contacts found for this campaign." }, { status: 400 });
    }
    const todayRes = await query(
      `SELECT COUNT(*)::int AS sent_today FROM mail_campaign_recipients WHERE workspace_id = $1 AND status = 'sent' AND sent_at >= CURRENT_DATE`,
      [ws.workspaceId]
    ).catch(() => null);
    const sentToday = Number(todayRes?.rows[0]?.sent_today || 0);
    const eligibleRecipients = contacts.filter((c: any) =>
      ["opted_in", "legitimate_interest"].includes(String(c.consent_status || ""))
    ).length;
    if (!body.scheduledAt && sentToday + eligibleRecipients > provider.dailyLimit) {
      return NextResponse.json(
        {
          error: `Daily quota exceeded: ${sentToday} sent today + ${eligibleRecipients} eligible recipients exceeds configured limit (${provider.dailyLimit}/day).`,
        },
        { status: 422 }
      );
    }

    let insertedRecs = 0;
    for (const c of contacts) {
      const idem = `${camp.id}:${String(c.email).toLowerCase()}`;
      const isConsentVerified = ["opted_in", "legitimate_interest"].includes(String(c.consent_status || ""));
      const rIns = await query(
        `INSERT INTO mail_campaign_recipients (
           id, campaign_id, workspace_id, contact_id, email, contact_name, company_name, status, idempotency_key
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          `crec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
          camp.id,
          ws.workspaceId,
          c.id,
          c.email,
          c.name || "",
          c.company || "",
          isConsentVerified ? "pending" : "skipped_suppressed",
          idem,
        ]
      );
      if (rIns && rIns.rows.length > 0) insertedRecs++;
    }

    const scheduledAt = body.scheduledAt ? new Date(String(body.scheduledAt)) : new Date();
    const runImmediate = !body.scheduledAt || scheduledAt.getTime() <= Date.now() + 5000;

    await query(
      `UPDATE mail_campaigns
       SET status = 'Scheduled',
           scheduled_at = $1,
           provider_key = $2,
           total_recipients = (SELECT COUNT(*)::int FROM mail_campaign_recipients WHERE campaign_id = $3),
           updated_at = NOW()
       WHERE id = $3`,
      [scheduledAt.toISOString(), provider.providerKey, camp.id]
    );

    if (runImmediate && provider.mockModeActive) {
      // Execute bounded first batch directly in local/mock verification or small immediate sends
      const runSummary = await processCampaignBatchJob({ campaignId: camp.id, batchSize: 25 });
      return NextResponse.json({ success: true, insertedRecs, immediateRun: runSummary });
    }

    await enqueueJob({
      workspaceId: ws.workspaceId,
      jobType: "campaign_dispatch_batch",
      idempotencyKey: `camp_start:${camp.id}`,
      payload: { campaignId: camp.id, batchSize: 20 },
      runAfter: scheduledAt,
      createdBy: auth.user.userId,
    });
    return NextResponse.json({ success: true, insertedRecs, scheduledAt: scheduledAt.toISOString() });
  }

  if (action === "duplicate_campaign") {
    if (!hasPermission(auth.user, "mail.campaigns_manage") || !camp) {
      return NextResponse.json({ error: "Cannot duplicate campaign." }, { status: 403 });
    }
    const newId = `camp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const copyRes = await query(
      `INSERT INTO mail_campaigns (
         id, workspace_id, name, subject, body_html, body_text, segment_id, sender_email, sender_name,
         status, approval_status, idempotency_key, created_by, created_by_name
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Draft','Draft',$10,$11,$12)
       RETURNING *`,
      [
        newId,
        ws.workspaceId,
        `${String(camp.name || "Campaign").slice(0, 175)} (Copy)`,
        camp.subject,
        camp.body_html,
        camp.body_text || "",
        camp.segment_id || null,
        camp.sender_email || "",
        camp.sender_name || "",
        `${auth.user.userId}:dup:${newId}`,
        auth.user.userId,
        auth.user.name,
      ]
    );
    const oldMetaRes = await query(
      `SELECT value FROM system_settings WHERE key = $1 LIMIT 1`,
      [`campaign_builder_meta:${ws.workspaceId}:${camp.id}`]
    ).catch(() => null);
    if (oldMetaRes?.rows[0]?.value) {
      try {
        await writeSettingJson(
          `campaign_builder_meta:${ws.workspaceId}:${newId}`,
          JSON.parse(String(oldMetaRes.rows[0].value)),
          auth.user.email
        );
      } catch {
        // ignore meta clone parse error
      }
    }
    return NextResponse.json({ campaign: copyRes?.rows[0] }, { status: 201 });
  }

  if (action === "archive_campaign") {
    if (!hasPermission(auth.user, "mail.campaigns_manage") || !camp) {
      return NextResponse.json({ error: "Cannot archive campaign." }, { status: 403 });
    }
    if (["Sending", "Scheduled"].includes(String(camp.status || ""))) {
      return NextResponse.json({ error: "Pause or cancel active sending before archiving." }, { status: 409 });
    }
    await query(
      `UPDATE mail_campaigns SET status = 'Archived', updated_by = $1, updated_at = NOW() WHERE id = $2 AND workspace_id = $3`,
      [auth.user.userId, camp.id, ws.workspaceId]
    );
    return NextResponse.json({ success: true, status: "Archived" });
  }

  if (action === "pause" || action === "resume" || action === "cancel") {
    if (!hasPermission(auth.user, "mail.campaigns_send") && !hasPermission(auth.user, "mail.campaigns_approve")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!camp) return NextResponse.json({ error: "Campaign missing." }, { status: 404 });
    const nextStatus = action === "pause" ? "Paused" : action === "cancel" ? "Cancelled" : "Scheduled";
    await query(`UPDATE mail_campaigns SET status = $1, updated_at = NOW() WHERE id = $2`, [nextStatus, camp.id]);
    if (action === "resume") {
      await enqueueJob({
        workspaceId: ws.workspaceId,
        jobType: "campaign_dispatch_batch",
        idempotencyKey: `camp_resume:${camp.id}:${Date.now()}`,
        payload: { campaignId: camp.id, batchSize: 20 },
        createdBy: auth.user.userId,
      });
    }
    return NextResponse.json({ success: true, status: nextStatus });
  }

  if (action === "record_bounce") {
    if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "mail.campaigns_manage")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const bounceEmail = String(body.email || "").trim().toLowerCase();
    const reason = String(body.reason || "hard_bounce").slice(0, 200);
    if (!EMAIL_RE.test(bounceEmail)) {
      return NextResponse.json({ error: "Valid email required for bounce recording." }, { status: 400 });
    }
    if (camp) {
      await query(
        `UPDATE mail_campaign_recipients
         SET status = 'bounced', bounced_at = NOW(), last_error = $1, updated_at = NOW()
         WHERE campaign_id = $2 AND LOWER(email) = $3`,
        [reason, camp.id, bounceEmail]
      );
      await query(
        `UPDATE mail_campaigns
         SET failed_count = (SELECT COUNT(*)::int FROM mail_campaign_recipients WHERE campaign_id = $1 AND status IN ('failed','bounced')),
             updated_at = NOW()
         WHERE id = $1`,
        [camp.id]
      );
    }
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, campaign_id, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (workspace_id, LOWER(email)) DO UPDATE SET unsubscribed_at = NOW(), reason = EXCLUDED.reason`,
      [`bnc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, ws.workspaceId, crypto.randomBytes(24).toString("hex"), bounceEmail, camp?.id || null, reason]
    );
    await query(
      `UPDATE campaign_contacts SET consent_status = 'suppressed', updated_at = NOW() WHERE workspace_id = $1 AND LOWER(email) = $2`,
      [ws.workspaceId, bounceEmail]
    );
    await logAudit(auth.user.userId, "CAMPAIGN_BOUNCE_RECORDED", { email: bounceEmail, reason, campaignId: camp?.id || null }, { actorName: auth.user.name, module: "campaigns", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, suppressedEmail: bounceEmail });
  }

  return NextResponse.json({ error: "Unsupported campaign action." }, { status: 400 });
}
