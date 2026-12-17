import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkOriginCsrf, logAudit } from "@/lib/auth";
import { withTransaction } from "@/lib/db-integrity";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { requireALeadsAuth } from "@/lib/aleads/server";
import type { ALeadsBrand } from "@/lib/aleads/types";
import { notifyALeadsUser } from "@/lib/aleads/ingestion";
import { zohoFetch } from "@/lib/zoho-mail";
import { isValidWhatsAppPhone, normalizePhoneE164 } from "@/lib/google-contacts";

export const dynamic = "force-dynamic";

function resolveTemplateVars(tpl: string, vars: Record<string, string>): string {
  return String(tpl || "")
    .replace(/\\n/g, "\n")
    .replace(/\{\{([a-z0-9_]+)\}\}/gi, (_m, k) => {
      const val = vars[String(k).toLowerCase()];
      return val !== undefined ? val : "";
    });
}

async function getAvenIdentityDomains(): Promise<Set<string>> {
  const domains = new Set<string>(["avenautomation.in"]);
  const profRes = await query(`SELECT email, website FROM company_profiles WHERE is_active = true`, []).catch(() => null);
  for (const r of profRes?.rows || []) {
    const emDomain = String(r.email || "").trim().toLowerCase().split("@")[1];
    if (emDomain && !emDomain.includes("evora")) domains.add(emDomain);
    const webRaw = String(r.website || "").trim().toLowerCase();
    if (webRaw) {
      try {
        const u = new URL(/^https?:\/\//.test(webRaw) ? webRaw : `https://${webRaw}`);
        const host = u.hostname.replace(/^www\./, "");
        if (host && !host.includes("evora")) domains.add(host);
      } catch {}
    }
  }
  return domains;
}

function isMailboxAllowedForBrand(emailAddress: string, displayName: string, brand: ALeadsBrand, avenDomains: Set<string>): boolean {
  const lower = String(emailAddress || "").trim().toLowerCase();
  const disp = String(displayName || "").trim().toLowerCase();
  if (!lower || lower.endsWith("@gmail.com") || lower.endsWith("@googlemail.com")) return false;
  const domain = lower.split("@")[1] || "";
  if (brand === "EVORA") {
    if (lower.includes("evora") || disp.includes("evora")) return true;
    // Strictly block AVEN company domains & mailboxes from sending EVORA marketing
    if (avenDomains.has(domain) || lower.includes("aven")) return false;
    return false;
  }
  return !lower.includes("evora");
}

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { user, authorizedBrands } = gate;

  const sp = req.nextUrl.searchParams;
  const brandFilter = String(sp.get("brand") || "ALL").toUpperCase();
  const activeBrands =
    brandFilter === "AVEN" || brandFilter === "EVORA"
      ? authorizedBrands.filter((b) => b === brandFilter)
      : authorizedBrands;

  if (activeBrands.length === 0) {
    return NextResponse.json({ error: "Forbidden for requested brand." }, { status: 403 });
  }

  const campaignId = String(sp.get("campaignId") || "").trim();
  if (campaignId) {
    const [campRes, recRes] = await Promise.all([
      query(`SELECT * FROM aleads_campaigns WHERE id = $1 LIMIT 1`, [campaignId]),
      query(`SELECT * FROM aleads_campaign_recipients WHERE campaign_id = $1 ORDER BY company_name ASC`, [campaignId]),
    ]);
    const camp = campRes?.rows?.[0];
    if (!camp) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    if (!authorizedBrands.includes(camp.brand as ALeadsBrand)) {
      return NextResponse.json({ error: `Forbidden for ${camp.brand} campaign.` }, { status: 403 });
    }
    return NextResponse.json({ campaign: camp, recipients: recRes?.rows || [] });
  }

  const [tplRes, campRes, fuRes, mbRes, supRes] = await Promise.all([
    query(`SELECT * FROM aleads_templates WHERE brand = ANY($1::text[]) AND is_active = true ORDER BY brand ASC, channel ASC, name ASC`, [activeBrands]),
    query(`SELECT * FROM aleads_campaigns WHERE brand = ANY($1::text[]) ORDER BY created_at DESC LIMIT 40`, [activeBrands]),
    query(
      `SELECT fu.*, al.lead_stage, ab.branch_name, ab.industrial_area, ac.canonical_name
       FROM aleads_followups fu
       JOIN aleads_leads al ON al.id = fu.lead_id
       JOIN aleads_branches ab ON ab.id = al.branch_id
       JOIN aleads_companies ac ON ac.id = ab.company_id
       WHERE fu.brand = ANY($1::text[])
       ORDER BY CASE WHEN fu.status = 'Pending' THEN 0 ELSE 1 END, fu.due_at ASC
       LIMIT 100`,
      [activeBrands]
    ),
    query(
      `SELECT ma.id, ma.email_address, ma.display_name, ma.connection_status
       FROM mail_accounts ma
       WHERE ma.is_enabled = true
         AND (
           $1::boolean = true OR EXISTS (
             SELECT 1 FROM mail_account_permissions map
             WHERE map.mailbox_id = ma.id AND map.subject_type = 'user' AND map.subject_value = $2 AND map.can_send = true
           )
         )
       ORDER BY ma.is_default DESC, ma.email_address ASC`,
      [isCanonicalAdminSubject(user), user.userId]
    ).catch(() => null),
    query(`SELECT COUNT(*)::int AS c FROM aleads_suppression WHERE brand = 'ALL' OR brand = ANY($1::text[])`, [activeBrands]),
  ]);

  const avenDomains = await getAvenIdentityDomains();
  const allMailboxes = mbRes?.rows || [];
  const avenMailboxes = allMailboxes.filter((m: any) => isMailboxAllowedForBrand(m.email_address, m.display_name, "AVEN", avenDomains));
  const evoraMailboxes = allMailboxes.filter((m: any) => isMailboxAllowedForBrand(m.email_address, m.display_name, "EVORA", avenDomains));
  const filteredMailboxes =
    brandFilter === "EVORA"
      ? evoraMailboxes
      : brandFilter === "AVEN"
      ? avenMailboxes
      : authorizedBrands.includes("AVEN")
      ? avenMailboxes
      : evoraMailboxes;

  return NextResponse.json({
    templates: tplRes?.rows || [],
    campaigns: campRes?.rows || [],
    followups: fuRes?.rows || [],
    authorizedMailboxes: filteredMailboxes,
    authorizedMailboxesByBrand: {
      AVEN: avenMailboxes,
      EVORA: evoraMailboxes,
    },
    evoraMailConfigured: evoraMailboxes.length > 0,
    suppressionCount: Number(supRes?.rows?.[0]?.c || 0),
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { user, authorizedBrands } = gate;
  const isAdmin = isCanonicalAdminSubject(user);

  try {
    const body = await req.json();
    const action = String(body.action || "");

    if (action === "save_template") {
      const brand = String(body.brand || "").toUpperCase() as ALeadsBrand;
      if (!authorizedBrands.includes(brand)) return NextResponse.json({ error: "Forbidden for brand." }, { status: 403 });
      if (!isAdmin && !hasPermission(user, "aleads.templates_manage")) {
        return NextResponse.json({ error: "Forbidden: aleads.templates_manage required." }, { status: 403 });
      }
      const id = String(body.id || `atpl_${brand.toLowerCase()}_${crypto.randomBytes(4).toString("hex")}`);
      const res = await query(
        `INSERT INTO aleads_templates (id, brand, channel, name, category, language, subject, body, brochure_url, sender_identity, website_url, created_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
         ON CONFLICT (id) DO UPDATE
           SET name=EXCLUDED.name, subject=EXCLUDED.subject, body=EXCLUDED.body, brochure_url=EXCLUDED.brochure_url,
               sender_identity=EXCLUDED.sender_identity, website_url=EXCLUDED.website_url, updated_at=NOW()
         RETURNING *`,
        [
          id,
          brand,
          String(body.channel || "whatsapp"),
          String(body.name || "").trim(),
          String(body.category || "Introduction"),
          String(body.language || "en"),
          String(body.subject || ""),
          String(body.body || ""),
          String(body.brochureUrl || ""),
          String(body.senderIdentity || ""),
          String(body.websiteUrl || ""),
          user.email,
        ]
      );
      return NextResponse.json({ template: res?.rows?.[0] });
    }

    if (action === "prepare_campaign") {
      if (!isAdmin && !hasPermission(user, "aleads.campaign_prepare")) {
        return NextResponse.json({ error: "Forbidden: aleads.campaign_prepare required." }, { status: 403 });
      }
      const brand = String(body.brand || "").toUpperCase() as ALeadsBrand;
      if (!authorizedBrands.includes(brand)) return NextResponse.json({ error: "Forbidden for brand." }, { status: 403 });
      const channel = String(body.channel || "whatsapp") as "whatsapp" | "email";
      const leadIds: string[] = Array.from(new Set((Array.isArray(body.leadIds) ? body.leadIds : []).map(String).filter(Boolean)));
      if (leadIds.length === 0) return NextResponse.json({ error: "Select at least one lead." }, { status: 400 });

      const tplRes = body.templateId ? await query(`SELECT * FROM aleads_templates WHERE id = $1 AND brand = $2 LIMIT 1`, [body.templateId, brand]) : null;
      const tpl = tplRes?.rows?.[0];
      const templateBody = String(body.customBody || tpl?.body || "").trim();
      const templateSubject = String(body.customSubject || tpl?.subject || "").trim();
      if (!templateBody) return NextResponse.json({ error: "Message template body is required." }, { status: 400 });

      // Load candidate leads & their eligible contacts
      const leadsRes = await query(
        `SELECT al.*, ab.branch_name, ab.industrial_area, ab.city, ab.state, ac.canonical_name, ac.industry, ac.official_website
         FROM aleads_leads al
         JOIN aleads_branches ab ON ab.id = al.branch_id
         JOIN aleads_companies ac ON ac.id = ab.company_id
         WHERE al.id = ANY($1::text[]) AND al.brand = $2`,
        [leadIds, brand]
      );
      const leads = leadsRes?.rows || [];
      if (leads.length === 0) return NextResponse.json({ error: `No matching ${brand} leads found.` }, { status: 404 });

      const ctType = channel === "whatsapp" ? "phone" : "email";
      const explicitContactIds: Set<string> | null = Array.isArray(body.contactIds) && body.contactIds.length > 0
        ? new Set(body.contactIds.map(String).filter(Boolean))
        : null;
      const includeMultipleContacts = body.includeAllDepartmentContacts !== false;
      const ctsRes = await query(
        `SELECT * FROM aleads_contacts WHERE branch_id = ANY($1::text[]) AND contact_type = $2 ORDER BY is_manual_override DESC, created_at ASC`,
        [leads.map((l: any) => l.branch_id), ctType]
      );
      const supRes = await query(
        `SELECT LOWER(normalized_value) AS v FROM aleads_suppression WHERE brand IN ('ALL', $1) AND channel IN ('all', $2)`,
        [brand, channel]
      );
      const suppressedSet = new Set((supRes?.rows || []).map((r: any) => r.v));
      const cooldownRes = await query(
        `SELECT DISTINCT LOWER(r.normalized_recipient) AS v
         FROM aleads_campaign_recipients r
         JOIN aleads_campaigns c ON c.id = r.campaign_id
         WHERE c.brand = $1 AND c.channel = $2
           AND r.status IN ('User-Confirmed Sent', 'Provider-Confirmed Sent')
           AND r.sent_at >= NOW() - INTERVAL '7 days'
           AND COALESCE(r.normalized_recipient, '') <> ''`,
        [brand, channel]
      ).catch(() => null);
      const cooldownSet = new Set((cooldownRes?.rows || []).map((r: any) => r.v));
      const validConsents = new Set(["opted_in", "explicit_consent", "customer_consent"]);

      const preparedRecipients: Array<{
        leadId: string;
        contactId: string;
        recipientValue: string;
        normalizedRecipient: string;
        companyName: string;
        department: string;
        renderedSubject: string;
        renderedBody: string;
      }> = [];
      const excluded: Array<{ leadId: string; companyName: string; reason: string }> = [];
      const seenValues = new Set<string>();

      for (const l of leads) {
        const branchContacts = (ctsRes?.rows || []).filter(
          (c: any) => c.branch_id === l.branch_id && (!explicitContactIds || explicitContactIds.has(c.id))
        );
        const eligibleContacts = branchContacts.filter((c: any) => {
          const norm = String(c.normalized_value || "").toLowerCase();
          if (!norm || c.suppressed || suppressedSet.has(norm)) return false;
          if (!c.marketing_eligible) return false;
          const chConsent = channel === "whatsapp" ? String(c.whatsapp_consent || "unknown") : String(c.email_consent || "unknown");
          if (!validConsents.has(chConsent)) return false;
          if (channel === "whatsapp" && !isValidWhatsAppPhone(c.normalized_value)) return false;
          return true;
        });

        if (eligibleContacts.length === 0) {
          const hasAnyUnsuppressed = branchContacts.some((c: any) => !c.suppressed);
          excluded.push({
            leadId: l.id,
            companyName: l.canonical_name,
            reason: hasAnyUnsuppressed
              ? `Public/unconsented ${channel} contact(s) excluded until explicit ${channel} marketing consent is recorded`
              : `No eligible/unsuppressed ${channel} contact available`,
          });
          continue;
        }

        const targets = includeMultipleContacts ? eligibleContacts : [eligibleContacts[0]];
        let addedForLead = 0;
        for (const match of targets) {
          const norm = String(match.normalized_value || "").toLowerCase();
          if (seenValues.has(norm)) {
            excluded.push({
              leadId: l.id,
              companyName: `${l.canonical_name} (${match.department || "Dept"})`,
              reason: `Duplicate ${channel} contact skipped within campaign`,
            });
            continue;
          }
          if (cooldownSet.has(norm)) {
            excluded.push({
              leadId: l.id,
              companyName: `${l.canonical_name} (${match.department || "Dept"})`,
              reason: `Already messaged via ${brand} ${channel} within 7-day cooldown window`,
            });
            continue;
          }
          seenValues.add(norm);
          addedForLead++;

          const vars = {
            company_name: l.canonical_name || "",
            branch_name: l.branch_name || "",
            industry: l.industry || "Industrial",
            location: [l.industrial_area, l.city, l.state].filter(Boolean).join(", "),
            department: match.department || "General Office",
            assigned_employee: l.assigned_to_name || user.name || "",
            sender_company: brand === "AVEN" ? "AVEN Industrial Automation" : "EVORA Industrial Solutions",
            website: tpl?.website_url || (brand === "AVEN" ? "https://avenautomation.in" : "https://www.evorasolutions.in/"),
          };

          preparedRecipients.push({
            leadId: l.id,
            contactId: match.id,
            recipientValue: match.normalized_value,
            normalizedRecipient: norm,
            companyName: `${l.canonical_name}${match.department && targets.length > 1 ? ` · ${match.department}` : ""}`,
            department: match.department || "General Office",
            renderedSubject: resolveTemplateVars(templateSubject, vars),
            renderedBody: resolveTemplateVars(templateBody, vars),
          });
        }
        if (addedForLead === 0 && targets.length === 0) {
          excluded.push({ leadId: l.id, companyName: l.canonical_name, reason: "No non-duplicate recipients left" });
        }
      }

      if (body.previewOnly) {
        return NextResponse.json({
          preview: true,
          eligibleCount: preparedRecipients.length,
          excludedCount: excluded.length,
          eligible: preparedRecipients,
          excluded,
        });
      }

      const campId = `acmp_${brand.toLowerCase()}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
      const camp = await withTransaction(async (client) => {
        const cIns = await client.query(
          `INSERT INTO aleads_campaigns (id, brand, name, channel, template_id, sender_identity, brochure_url, status, recipient_count, created_by_user_id, created_by_email)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'Prepared',$8,$9,$10)
           RETURNING *`,
          [
            campId,
            brand,
            String(body.name || `${brand} ${channel.toUpperCase()} Campaign ${new Date().toISOString().slice(0, 10)}`),
            channel,
            tpl?.id || null,
            String(body.senderIdentity || ""),
            String(body.brochureUrl || tpl?.brochure_url || ""),
            preparedRecipients.length,
            user.userId,
            user.email,
          ]
        );
        for (const r of preparedRecipients) {
          await client.query(
            `INSERT INTO aleads_campaign_recipients (id, campaign_id, lead_id, contact_id, recipient_value, normalized_recipient, company_name, rendered_subject, rendered_body, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Prepared')
             ON CONFLICT DO NOTHING`,
            [`acrec_${crypto.randomBytes(5).toString("hex")}`, campId, r.leadId, r.contactId, r.recipientValue, r.normalizedRecipient, r.companyName, r.renderedSubject, r.renderedBody]
          );
        }
        return cIns.rows[0];
      });

      await logAudit(
        user.userId,
        "ALEADS_CAMPAIGN_PREPARED",
        { campId, brand, channel, recipientCount: preparedRecipients.length, excludedCount: excluded.length },
        { actorName: user.name, module: "aleads", recordRef: campId, outcome: "SUCCESS" }
      );
      return NextResponse.json({ campaign: camp, eligibleCount: preparedRecipients.length, excludedCount: excluded.length, excluded });
    }

    if (action === "update_recipient_queue") {
      const recId = String(body.recipientId || "");
      const statusAction = String(body.queueAction || ""); // mark_user_confirmed_sent | skip | invalid | opt_out
      const recRes = await query(
        `SELECT r.*, c.brand, c.channel, c.id AS camp_id FROM aleads_campaign_recipients r JOIN aleads_campaigns c ON c.id = r.campaign_id WHERE r.id = $1 LIMIT 1`,
        [recId]
      );
      const rec = recRes?.rows?.[0];
      if (!rec) return NextResponse.json({ error: "Campaign recipient not found." }, { status: 404 });
      if (!authorizedBrands.includes(rec.brand as ALeadsBrand)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

      let nextStatus = "Skipped";
      if (statusAction === "mark_user_confirmed_sent") nextStatus = "User-Confirmed Sent";
      else if (statusAction === "invalid") nextStatus = "Failed";
      else if (statusAction === "opt_out") nextStatus = "Opted Out";

      await query(
        `UPDATE aleads_campaign_recipients
         SET status = $1::text, status_note = $2, sent_at = CASE WHEN $1::text = 'User-Confirmed Sent' THEN NOW() ELSE sent_at END, updated_at = NOW()
         WHERE id = $3`,
        [nextStatus, String(body.note || ""), recId]
      );

      if (statusAction === "mark_user_confirmed_sent") {
        await query(
          `UPDATE aleads_leads SET last_contact_at = NOW(), lead_stage = CASE WHEN lead_stage = 'New' THEN 'Contacted' ELSE lead_stage END WHERE id = $1`,
          [rec.lead_id]
        );
        await query(
          `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
           VALUES ($1,$2,$3,'whatsapp_sent',$4,$5,$6)`,
          [`aact_${crypto.randomBytes(5).toString("hex")}`, rec.lead_id, rec.brand, `User confirmed ${rec.channel} sent to ${rec.recipient_value}`, user.userId, user.name]
        );
      } else if (statusAction === "opt_out") {
        await query(
          `INSERT INTO aleads_suppression (id, brand, channel, normalized_value, reason, source, created_by)
           VALUES ($1,$2,$3,$4,'Recipient opted out in campaign','campaign_queue',$5)
           ON CONFLICT (brand, channel, normalized_value) DO NOTHING`,
          [`asup_${crypto.randomBytes(5).toString("hex")}`, rec.brand, rec.channel, rec.recipient_value.toLowerCase(), user.email]
        );
        await query(
          `UPDATE aleads_contacts
           SET suppressed = true,
               marketing_eligible = false,
               whatsapp_consent = CASE WHEN $2 = 'whatsapp' THEN 'opted_out' ELSE whatsapp_consent END,
               email_consent = CASE WHEN $2 = 'email' THEN 'opted_out' ELSE email_consent END,
               updated_at = NOW()
           WHERE id = $1`,
          [rec.contact_id, rec.channel]
        );
      } else if (statusAction === "invalid" && rec.contact_id) {
        await query(`UPDATE aleads_contacts SET verification_status = 'Invalid' WHERE id = $1`, [rec.contact_id]);
      }

      await query(
        `UPDATE aleads_campaigns
         SET sent_count = (SELECT COUNT(*)::int FROM aleads_campaign_recipients WHERE campaign_id = $1 AND status IN ('User-Confirmed Sent','Provider-Confirmed Sent')),
             skipped_count = (SELECT COUNT(*)::int FROM aleads_campaign_recipients WHERE campaign_id = $1 AND status IN ('Skipped','Opted Out')),
             failed_count = (SELECT COUNT(*)::int FROM aleads_campaign_recipients WHERE campaign_id = $1 AND status = 'Failed'),
             updated_at = NOW()
         WHERE id = $1`,
        [rec.camp_id]
      );
      return NextResponse.json({ success: true, status: nextStatus });
    }

    if (action === "send_email_recipient") {
      if (!isAdmin && !hasPermission(user, "aleads.campaign_send") && !hasPermission(user, "mail.send")) {
        return NextResponse.json({ error: "Forbidden: Sending permission required." }, { status: 403 });
      }
      const recId = String(body.recipientId || "");
      const mailboxId = String(body.mailboxId || "").trim();
      const recRes = await query(
        `SELECT r.*, c.brand, c.channel, c.id AS camp_id FROM aleads_campaign_recipients r JOIN aleads_campaigns c ON c.id = r.campaign_id WHERE r.id = $1 LIMIT 1`,
        [recId]
      );
      const rec = recRes?.rows?.[0];
      if (!rec) return NextResponse.json({ error: "Recipient not found." }, { status: 404 });
      if (!authorizedBrands.includes(rec.brand as ALeadsBrand)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      if (!mailboxId) {
        return NextResponse.json(
          { error: `No authorized Zoho sender mailbox configured for ${rec.brand}. Draft remains preserved; sending disabled.` },
          { status: 400 }
        );
      }

      const mbRes = await query(`SELECT * FROM mail_accounts WHERE id = $1 AND is_enabled = true LIMIT 1`, [mailboxId]);
      const mb = mbRes?.rows?.[0];
      if (!mb) return NextResponse.json({ error: "Authorized Zoho mailbox not found." }, { status: 404 });
      // Strictly never use personal Gmail addresses as official campaign sender
      if (/gmail\.com$/i.test(String(mb.email_address || ""))) {
        return NextResponse.json({ error: "Personal Gmail accounts are prohibited as official campaign senders." }, { status: 403 });
      }
      // Strictly enforce EVORA sender isolation (AVEN senders cannot send EVORA marketing)
      const avenDomains = await getAvenIdentityDomains();
      if (!isMailboxAllowedForBrand(mb.email_address, mb.display_name, rec.brand as ALeadsBrand, avenDomains)) {
        return NextResponse.json(
          {
            error:
              rec.brand === "EVORA"
                ? `EVORA Isolation Policy: AVEN mailbox (${mb.email_address}) cannot send EVORA marketing campaigns. Configure a dedicated EVORA mailbox first.`
                : `Brand Sender Isolation: Mailbox (${mb.email_address}) does not match ${rec.brand}.`,
            code: "BRAND_SENDER_ISOLATION",
          },
          { status: 403 }
        );
      }

      await zohoFetch(mb.id, "/messages", {
        method: "POST",
        body: {
          fromAddress: mb.email_address,
          toAddress: rec.recipient_value,
          subject: rec.rendered_subject || `Introduction from ${rec.brand}`,
          content: `<div style="font-family:Arial,sans-serif;white-space:pre-line;">${rec.rendered_body.replace(/</g, "&lt;")}</div>`,
          mailFormat: "html",
          askReceipt: "no",
        },
      });

      await query(
        `UPDATE aleads_campaign_recipients SET status = 'Provider-Confirmed Sent', status_note = $1, sent_at = NOW(), updated_at = NOW() WHERE id = $2`,
        [`Sent via ${mb.email_address}`, recId]
      );
      await query(
        `UPDATE aleads_campaigns SET sent_count = (SELECT COUNT(*)::int FROM aleads_campaign_recipients WHERE campaign_id = $1 AND status IN ('User-Confirmed Sent','Provider-Confirmed Sent')) WHERE id = $1`,
        [rec.camp_id]
      );
      return NextResponse.json({ success: true, status: "Provider-Confirmed Sent" });
    }

    if (action === "create_followup" || action === "update_followup") {
      const brand = String(body.brand || "").toUpperCase() as ALeadsBrand;
      if (action === "create_followup") {
        if (!authorizedBrands.includes(brand)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
        const leadId = String(body.leadId || "");
        const dueAt = String(body.dueAt || "").trim();
        if (!leadId || !dueAt) return NextResponse.json({ error: "leadId and dueAt required." }, { status: 400 });
        const fuId = `afu_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
        const assigneeId = String(body.assignedToUserId || user.userId);
        const fuRes = await query(
          `INSERT INTO aleads_followups (id, lead_id, brand, due_at, priority, notes, assigned_to_user_id, assigned_to_email, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [fuId, leadId, brand, dueAt, String(body.priority || "Medium"), String(body.notes || ""), assigneeId, String(body.assignedToEmail || user.email), user.email]
        );
        await query(`UPDATE aleads_leads SET next_followup_at = $1, updated_at = NOW() WHERE id = $2`, [dueAt, leadId]);
        await notifyALeadsUser({
          targetUserId: assigneeId,
          title: `aLeads ${brand} Follow-up Scheduled`,
          message: `Follow-up scheduled for ${new Date(dueAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}. Open aLeads for details.`,
          linkRef: `followup:${fuId}`,
          recordRef: leadId,
          createdByUserId: user.userId,
        }).catch(() => {});
        return NextResponse.json({ followup: fuRes?.rows?.[0] });
      } else {
        const fuId = String(body.followupId || "");
        const nextStatus = String(body.status || "Completed");
        const dueAt = body.dueAt ? String(body.dueAt) : null;
        const fuRes = await query(
          `UPDATE aleads_followups
           SET status = $1::text,
               due_at = COALESCE($2::timestamptz, due_at),
               response_status = COALESCE($3, response_status),
               completed_at = CASE WHEN $1::text = 'Completed' THEN NOW() ELSE completed_at END,
               updated_at = NOW()
           WHERE id = $4
           RETURNING *`,
          [nextStatus, dueAt, body.responseStatus ?? null, fuId]
        );
        return NextResponse.json({ followup: fuRes?.rows?.[0] });
      }
    }

    if (action === "build_whatsapp_draft") {
      const e164 = normalizePhoneE164(body.phone);
      const text = String(body.text || "").trim();
      if (!e164 || !isValidWhatsAppPhone(e164) || !text) {
        return NextResponse.json({ error: "Valid E.164 WhatsApp phone number and text are required." }, { status: 400 });
      }
      const digits = e164.replace(/\D/g, "");
      const waLink = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
      return NextResponse.json({ e164, waLink });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Campaign/follow-up operation failed." }, { status: 500 });
  }
}
