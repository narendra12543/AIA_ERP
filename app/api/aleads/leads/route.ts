import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkOriginCsrf, logAudit } from "@/lib/auth";
import { withTransaction } from "@/lib/db-integrity";
import { getAuthorizedALeadsBrands, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { ALEADS_STAGES, type ALeadsBrand } from "@/lib/aleads/types";
import { enrichFromOfficialWebsite, verifyEmailSyntaxAndMx } from "@/lib/aleads/providers/enrichment";
import { purgeExpiredGooglePlacesCache } from "@/lib/aleads/providers/google-places";
import { normalizeEmailLower, normalizePhoneE164, isValidWhatsAppPhone } from "@/lib/google-contacts";
import { notifyALeadsUser } from "@/lib/aleads/ingestion";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { authorizedBrands } = gate;

  // Enforce Google Places caching policy: purge expired temporary Google fields while preserving google_place_id
  await purgeExpiredGooglePlacesCache().catch(() => {});

  const sp = req.nextUrl.searchParams;
  const leadId = String(sp.get("leadId") || "").trim();

  if (leadId) {
    const leadRes = await query(
      `SELECT al.*,
              ab.company_id, ab.branch_name, ab.full_address, ab.industrial_area, ab.city, ab.district,
              ab.state, ab.pincode, ab.country, ab.osm_id, ab.google_place_id, ab.google_maps_uri,
              ab.google_business_status, ab.data_confidence, ab.manual_verified_at, ab.manual_verified_by,
              ac.canonical_name, ac.legal_name, ac.company_domain, ac.industry, ac.business_category, ac.official_website
       FROM aleads_leads al
       JOIN aleads_branches ab ON ab.id = al.branch_id
       JOIN aleads_companies ac ON ac.id = ab.company_id
       WHERE al.id = $1 LIMIT 1`,
      [leadId]
    );
    const lead = leadRes?.rows?.[0];
    if (!lead) return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    if (!authorizedBrands.includes(lead.brand as ALeadsBrand)) {
      return NextResponse.json({ error: `Forbidden: Cross-brand access to ${lead.brand} lead denied.` }, { status: 403 });
    }

    const [contactsRes, evRes, actRes, fuRes, dupRes] = await Promise.all([
      query(`SELECT * FROM aleads_contacts WHERE branch_id = $1 ORDER BY suppressed ASC, is_manual_override DESC, created_at ASC`, [lead.branch_id]),
      query(`SELECT * FROM aleads_source_evidence WHERE branch_id = $1 ORDER BY fetched_at DESC LIMIT 20`, [lead.branch_id]),
      query(`SELECT * FROM aleads_activities WHERE lead_id = $1 AND brand = $2 ORDER BY created_at DESC LIMIT 40`, [lead.id, lead.brand]),
      query(`SELECT * FROM aleads_followups WHERE lead_id = $1 AND brand = $2 ORDER BY due_at ASC`, [lead.id, lead.brand]),
      query(
        `SELECT dc.*, b2.branch_name AS other_branch_name, b2.full_address AS other_address, c2.canonical_name AS other_company_name
         FROM aleads_duplicate_candidates dc
         JOIN aleads_branches b2 ON b2.id = CASE WHEN dc.primary_branch_id = $1 THEN dc.duplicate_branch_id ELSE dc.primary_branch_id END
         JOIN aleads_companies c2 ON c2.id = b2.company_id
         WHERE (dc.primary_branch_id = $1 OR dc.duplicate_branch_id = $1) AND dc.status = 'Pending'`,
        [lead.branch_id]
      ),
    ]);

    return NextResponse.json({
      lead,
      contacts: contactsRes?.rows || [],
      evidence: evRes?.rows || [],
      activities: actRes?.rows || [],
      followups: fuRes?.rows || [],
      duplicateCandidates: dupRes?.rows || [],
    });
  }

  // Directory listing with server-side filters & pagination
  const brandFilter = String(sp.get("brand") || "ALL").toUpperCase();
  const activeBrands =
    brandFilter === "AVEN" || brandFilter === "EVORA"
      ? authorizedBrands.filter((b) => b === brandFilter)
      : authorizedBrands;
  if (activeBrands.length === 0) {
    return NextResponse.json({ error: `Forbidden for brand ${brandFilter}.` }, { status: 403 });
  }

  const params: any[] = [activeBrands];
  const where: string[] = [`al.brand = ANY($1::text[])`];

  const location = String(sp.get("location") || "").trim();
  if (location) {
    params.push(`%${location}%`);
    where.push(`(ab.industrial_area ILIKE $${params.length} OR ab.city ILIKE $${params.length} OR ab.district ILIKE $${params.length} OR ab.state ILIKE $${params.length} OR ab.full_address ILIKE $${params.length} OR ab.pincode ILIKE $${params.length})`);
  }
  const industry = String(sp.get("industry") || "").trim();
  if (industry) {
    params.push(`%${industry}%`);
    where.push(`(ac.industry ILIKE $${params.length} OR ac.business_category ILIKE $${params.length})`);
  }
  const leadStage = String(sp.get("leadStage") || "").trim();
  if (leadStage && leadStage !== "ALL") {
    params.push(leadStage);
    where.push(`al.lead_stage = $${params.length}`);
  }
  const assignedTo = String(sp.get("assignedTo") || "").trim();
  if (assignedTo && assignedTo !== "ALL") {
    if (assignedTo === "UNASSIGNED") {
      where.push(`COALESCE(al.assigned_to_user_id, '') = ''`);
    } else {
      params.push(assignedTo);
      where.push(`al.assigned_to_user_id = $${params.length}`);
    }
  }
  const phoneAvail = String(sp.get("phoneAvailable") || "ALL");
  if (phoneAvail === "YES") {
    where.push(`EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false)`);
  } else if (phoneAvail === "NO") {
    where.push(`NOT EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false)`);
  }
  const emailAvail = String(sp.get("emailAvailable") || "ALL");
  if (emailAvail === "YES") {
    where.push(`EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false)`);
  } else if (emailAvail === "NO") {
    where.push(`NOT EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false)`);
  }
  const verStatus = String(sp.get("verificationStatus") || "").trim();
  if (verStatus && verStatus !== "ALL") {
    params.push(verStatus);
    where.push(`EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.verification_status = $${params.length})`);
  }
  const followupStatus = String(sp.get("followupStatus") || "ALL");
  if (followupStatus === "DUE") {
    where.push(`al.next_followup_at IS NOT NULL AND al.next_followup_at <= NOW() + INTERVAL '1 day'`);
  } else if (followupStatus === "OVERDUE") {
    where.push(`al.next_followup_at IS NOT NULL AND al.next_followup_at < NOW()`);
  }
  const sourceFilter = String(sp.get("source") || "").trim();
  if (sourceFilter && sourceFilter !== "ALL") {
    params.push(sourceFilter);
    where.push(`EXISTS (SELECT 1 FROM aleads_source_evidence ev WHERE ev.branch_id = ab.id AND ev.provider_key = $${params.length})`);
  }
  const fromDate = String(sp.get("fromDate") || "").trim();
  if (fromDate) {
    params.push(fromDate);
    where.push(`al.created_at::date >= $${params.length}::date`);
  }
  const toDate = String(sp.get("toDate") || "").trim();
  if (toDate) {
    params.push(toDate);
    where.push(`al.created_at::date <= $${params.length}::date`);
  }
  const q = String(sp.get("q") || "").trim();
  if (q) {
    params.push(`%${q}%`);
    where.push(`(ac.canonical_name ILIKE $${params.length} OR ab.branch_name ILIKE $${params.length} OR ab.full_address ILIKE $${params.length} OR ab.industrial_area ILIKE $${params.length} OR ac.industry ILIKE $${params.length})`);
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;

  if (sp.get("selectAllMode") === "1") {
    const allRes = await query(
      `SELECT al.id,
              EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false AND ct.marketing_eligible = true AND ct.whatsapp_consent IN ('opted_in','explicit_consent','customer_consent')) AS has_phone,
              EXISTS (SELECT 1 FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false AND ct.marketing_eligible = true AND ct.email_consent IN ('opted_in','explicit_consent','customer_consent')) AS has_email
       FROM aleads_leads al
       JOIN aleads_branches ab ON ab.id = al.branch_id
       JOIN aleads_companies ac ON ac.id = ab.company_id
       ${whereSql}
       ORDER BY al.updated_at DESC, al.id DESC
       LIMIT 2000`,
      params
    );
    const allRows = allRes?.rows || [];
    return NextResponse.json({
      allMatchingIds: allRows.map((r: any) => r.id),
      totalCount: allRows.length,
      eligiblePhoneCount: allRows.filter((r: any) => r.has_phone).length,
      eligibleEmailCount: allRows.filter((r: any) => r.has_email).length,
    });
  }

  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(10, parseInt(sp.get("limit") || "25", 10) || 25));
  const offset = (page - 1) * limit;

  const [countRes, rowsRes] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total
       FROM aleads_leads al
       JOIN aleads_branches ab ON ab.id = al.branch_id
       JOIN aleads_companies ac ON ac.id = ab.company_id
       ${whereSql}`,
      params
    ),
    query(
      `SELECT al.*,
              ab.company_id, ab.branch_name, ab.full_address, ab.industrial_area, ab.city, ab.district, ab.state, ab.pincode,
              ab.osm_id, ab.google_place_id, ab.google_maps_uri, ab.data_confidence, ab.manual_verified_at,
              ac.canonical_name, ac.industry, ac.business_category, ac.official_website,
              (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_phone,
              (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_email,
              (SELECT COUNT(*)::int FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.suppressed = false) AS contact_count,
              (SELECT COUNT(*)::int FROM aleads_duplicate_candidates dc WHERE (dc.primary_branch_id = ab.id OR dc.duplicate_branch_id = ab.id) AND dc.status = 'Pending') AS pending_dup_count,
              (SELECT STRING_AGG(DISTINCT ev.provider_key, ', ') FROM aleads_source_evidence ev WHERE ev.branch_id = ab.id) AS sources_summary,
              (SELECT ct.verification_status FROM aleads_contacts ct WHERE ct.branch_id = ab.id ORDER BY CASE WHEN ct.verification_status IN ('Contact Confirmed','Independently Confirmed') THEN 0 ELSE 1 END, ct.created_at ASC LIMIT 1) AS top_verification_status
       FROM aleads_leads al
       JOIN aleads_branches ab ON ab.id = al.branch_id
       JOIN aleads_companies ac ON ac.id = ab.company_id
       ${whereSql}
       ORDER BY al.updated_at DESC, al.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  const total = Number(countRes?.rows?.[0]?.total || 0);
  return NextResponse.json({
    items: rowsRes?.rows || [],
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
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

    const verifyLeadAccess = async (leadId: string) => {
      const r = await query(
        `SELECT al.*, ab.company_id, ab.full_address, ab.city, ab.state, ac.canonical_name, ac.official_website
         FROM aleads_leads al
         JOIN aleads_branches ab ON ab.id = al.branch_id
         JOIN aleads_companies ac ON ac.id = ab.company_id
         WHERE al.id = $1 LIMIT 1`,
        [leadId]
      );
      const lead = r?.rows?.[0];
      if (!lead) return { error: NextResponse.json({ error: "Lead not found." }, { status: 404 }) };
      if (!authorizedBrands.includes(lead.brand as ALeadsBrand)) {
        return { error: NextResponse.json({ error: `Forbidden: Cross-brand access to ${lead.brand} denied.` }, { status: 403 }) };
      }
      return { lead };
    };

    if (action === "update_stage" || action === "add_note") {
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;

      if (action === "update_stage") {
        const nextStage = String(body.leadStage || "").trim();
        if (!ALEADS_STAGES.includes(nextStage as any)) {
          return NextResponse.json({ error: `Invalid leadStage: ${nextStage}` }, { status: 400 });
        }
        await query(`UPDATE aleads_leads SET lead_stage = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [nextStage, lead.id]);
        await query(
          `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
           VALUES ($1,$2,$3,'stage_changed',$4,$5,$6)`,
          [`aact_${crypto.randomBytes(5).toString("hex")}`, lead.id, lead.brand, `Stage updated: ${lead.lead_stage} → ${nextStage}`, user.userId, user.name]
        );
      } else {
        const note = String(body.note || "").trim();
        if (!note) return NextResponse.json({ error: "Note text is required." }, { status: 400 });
        await query(`UPDATE aleads_leads SET notes = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [note, lead.id]);
        await query(
          `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
           VALUES ($1,$2,$3,'note',$4,$5,$6)`,
          [`aact_${crypto.randomBytes(5).toString("hex")}`, lead.id, lead.brand, note, user.userId, user.name]
        );
      }
      return NextResponse.json({ success: true });
    }

    if (action === "bulk_assign" || action === "bulk_tag") {
      if (action === "bulk_assign" && !isAdmin && !hasPermission(user, "aleads.assign")) {
        return NextResponse.json({ error: "Forbidden: aleads.assign required." }, { status: 403 });
      }
      const leadIds: string[] = Array.isArray(body.leadIds) ? body.leadIds.map(String).filter(Boolean) : [];
      if (leadIds.length === 0) return NextResponse.json({ error: "No leads selected." }, { status: 400 });

      const leadsRes = await query(`SELECT id, brand FROM aleads_leads WHERE id = ANY($1::text[])`, [leadIds]);
      const rows = leadsRes?.rows || [];
      if (rows.some((r: any) => !authorizedBrands.includes(r.brand))) {
        return NextResponse.json({ error: "Forbidden: Selection contains unauthorized brand leads." }, { status: 403 });
      }

      if (action === "bulk_assign") {
        const assigneeId = String(body.assignedToUserId || "").trim();
        const uRes = assigneeId ? await query(`SELECT id, name, email FROM users WHERE id = $1 LIMIT 1`, [assigneeId]) : null;
        const assignee = uRes?.rows?.[0] || null;
        await query(
          `UPDATE aleads_leads
           SET assigned_to_user_id = $1, assigned_to_email = $2, assigned_to_name = $3, updated_at = CURRENT_TIMESTAMP
           WHERE id = ANY($4::text[])`,
          [assignee?.id || null, assignee?.email || "", assignee?.name || "", leadIds]
        );
        if (assignee?.id) {
          await notifyALeadsUser({
            targetUserId: assignee.id,
            title: "aLeads Assignment",
            message: `${rows.length} lead(s) assigned to you by ${user.name}. Open aLeads Directory to review.`,
            recordRef: leadIds[0],
            createdByUserId: user.userId,
          }).catch(() => {});
        }
      } else {
        const tag = String(body.tag || "").trim();
        if (!tag) return NextResponse.json({ error: "Tag is required." }, { status: 400 });
        await query(
          `UPDATE aleads_leads
           SET tags = CASE WHEN NOT (tags ? $1) THEN tags || $2::jsonb ELSE tags END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ANY($3::text[])`,
          [tag, JSON.stringify([tag]), leadIds]
        );
      }
      return NextResponse.json({ success: true, count: rows.length });
    }

    if (action === "verify_or_add_contact") {
      if (!isAdmin && !hasPermission(user, "aleads.enrich_verify")) {
        return NextResponse.json({ error: "Forbidden: aleads.enrich_verify required." }, { status: 403 });
      }
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;

      const contactType = String(body.contactType || "phone") as "phone" | "email";
      const rawVal = String(body.contactValue || "").trim();
      const dept = String(body.department || "General Office").trim();
      const verStatus = String(body.verificationStatus || "Contact Confirmed").trim();
      const person = String(body.contactPerson || "").trim();
      const allowedConsent = new Set(["unknown", "opted_in", "opted_out", "customer_consent"]);
      const rawWaConsent = String(body.whatsappConsent || "").trim();
      const rawEmConsent = String(body.emailConsent || "").trim();
      const waConsent = allowedConsent.has(rawWaConsent) ? rawWaConsent : undefined;
      const emConsent = allowedConsent.has(rawEmConsent) ? rawEmConsent : undefined;
      const explicitMarketingEligible =
        typeof body.marketingEligible === "boolean"
          ? body.marketingEligible
          : (waConsent === "opted_in" || waConsent === "customer_consent" || emConsent === "opted_in" || emConsent === "customer_consent");
      const consentBasis = String(
        body.consentBasis ||
          (explicitMarketingEligible ? `Explicit Channel Consent Recorded (${user.name})` : "Verified Contact (Consent Pending)")
      ).trim();

      let normalized = "";
      let whatsappCapable: boolean | null = null;
      if (contactType === "phone") {
        normalized = normalizePhoneE164(rawVal);
        if (!normalized) return NextResponse.json({ error: `Invalid phone format: '${rawVal}'` }, { status: 400 });
        whatsappCapable = body.whatsappCapable !== undefined ? Boolean(body.whatsappCapable) : isValidWhatsAppPhone(normalized);
      } else {
        normalized = normalizeEmailLower(rawVal);
        if (!normalized) return NextResponse.json({ error: `Invalid email syntax: '${rawVal}'` }, { status: 400 });
        await verifyEmailSyntaxAndMx(normalized);
      }

      const ctId = String(body.contactId || `act_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`);
      await query(
        `INSERT INTO aleads_contacts (
           id, branch_id, contact_type, department, contact_person, contact_value, normalized_value,
           whatsapp_capable, verification_status, source_name, last_checked_at,
           marketing_eligible, consent_basis, whatsapp_consent, email_consent,
           consent_verified_at, consent_verified_by, is_manual_override
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),$11::boolean,$12::text,$13::varchar,$14::varchar,CASE WHEN $11::boolean THEN NOW() ELSE NULL END,CASE WHEN $11::boolean THEN $15::text ELSE '' END,true)
         ON CONFLICT (branch_id, contact_type, normalized_value) DO UPDATE
           SET department = EXCLUDED.department,
               contact_person = CASE WHEN EXCLUDED.contact_person <> '' THEN EXCLUDED.contact_person ELSE aleads_contacts.contact_person END,
               whatsapp_capable = COALESCE(EXCLUDED.whatsapp_capable, aleads_contacts.whatsapp_capable),
               verification_status = EXCLUDED.verification_status,
               marketing_eligible = CASE WHEN aleads_contacts.suppressed THEN false WHEN $16::boolean THEN EXCLUDED.marketing_eligible ELSE aleads_contacts.marketing_eligible END,
               consent_basis = CASE WHEN $16::boolean THEN EXCLUDED.consent_basis ELSE aleads_contacts.consent_basis END,
               whatsapp_consent = CASE WHEN aleads_contacts.suppressed THEN 'opted_out' WHEN $17::varchar IS NOT NULL THEN $17::varchar ELSE aleads_contacts.whatsapp_consent END,
               email_consent = CASE WHEN aleads_contacts.suppressed THEN 'opted_out' WHEN $18::varchar IS NOT NULL THEN $18::varchar ELSE aleads_contacts.email_consent END,
               consent_verified_at = CASE WHEN $11::boolean THEN NOW() ELSE aleads_contacts.consent_verified_at END,
               consent_verified_by = CASE WHEN $11::boolean THEN $15::text ELSE aleads_contacts.consent_verified_by END,
               last_checked_at = NOW(),
               is_manual_override = true,
               updated_at = CURRENT_TIMESTAMP`,
        [
          ctId,
          lead.branch_id,
          contactType,
          dept,
          person,
          normalized,
          normalized,
          whatsappCapable,
          verStatus,
          `Manual Review (${user.name})`,
          explicitMarketingEligible,
          consentBasis,
          waConsent || "unknown",
          emConsent || "unknown",
          user.email,
          typeof body.marketingEligible === "boolean" || Boolean(waConsent) || Boolean(emConsent),
          waConsent || null,
          emConsent || null,
        ]
      );
      await query(
        `UPDATE aleads_branches SET manual_verified_at = NOW(), manual_verified_by = $1, data_confidence = GREATEST(data_confidence, 85) WHERE id = $2`,
        [user.email, lead.branch_id]
      );
      await query(
        `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
         VALUES ($1,$2,$3,'contact_verified',$4,$5,$6)`,
        [`aact_${crypto.randomBytes(5).toString("hex")}`, lead.id, lead.brand, `${contactType.toUpperCase()} (${dept}): ${normalized} → ${verStatus}`, user.userId, user.name]
      );
      return NextResponse.json({ success: true, normalizedValue: normalized });
    }

    if (action === "enrich_website") {
      if (!isAdmin && !hasPermission(user, "aleads.enrich_verify")) {
        return NextResponse.json({ error: "Forbidden: aleads.enrich_verify required." }, { status: 403 });
      }
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;
      const websiteUrl = String(body.websiteUrl || lead.official_website || "").trim();
      if (!websiteUrl) return NextResponse.json({ error: "Official website URL is required to run permitted enrichment." }, { status: 400 });

      const enr = await enrichFromOfficialWebsite(websiteUrl);
      if (!enr.ok) {
        return NextResponse.json({ error: enr.error || "Website enrichment blocked or failed." }, { status: 400 });
      }
      if (!lead.official_website && websiteUrl) {
        await query(`UPDATE aleads_companies SET official_website = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [websiteUrl, lead.company_id]).catch(() => {});
      }

      let added = 0;
      let addedPhones = 0;
      let addedEmails = 0;
      for (const ct of enr.contacts) {
        const res = await query(
          `INSERT INTO aleads_contacts (
             id, branch_id, contact_type, department, contact_value, normalized_value,
             verification_status, source_name, source_url, last_checked_at,
             marketing_eligible, consent_basis, whatsapp_consent, email_consent
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),false,'Publicly Listed (Not Consented)','unknown','unknown')
           ON CONFLICT (branch_id, contact_type, normalized_value) DO NOTHING
           RETURNING id, contact_type`,
          [
            `act_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
            lead.branch_id,
            ct.contactType,
            ct.department,
            ct.contactValue,
            ct.normalizedValue,
            ct.verificationStatus,
            ct.sourceName,
            ct.sourceUrl || websiteUrl,
          ]
        );
        if (res && res.rows.length > 0) {
          added++;
          if (res.rows[0].contact_type === "phone") addedPhones++;
          else if (res.rows[0].contact_type === "email") addedEmails++;
        }
      }
      return NextResponse.json({
        success: true,
        foundCount: enr.contacts.length,
        phonesFound: enr.phonesFound,
        emailsFound: enr.emailsFound,
        addedCount: added,
        addedPhones,
        addedEmails,
        contacts: enr.contacts,
      });
    }

    if (action === "batch_enrich_websites") {
      if (!isAdmin && !hasPermission(user, "aleads.enrich_verify")) {
        return NextResponse.json({ error: "Forbidden: aleads.enrich_verify required." }, { status: 403 });
      }
      const leadIds: string[] = Array.isArray(body.leadIds) ? body.leadIds.map((x: any) => String(x)).slice(0, 15) : [];
      if (leadIds.length === 0) {
        return NextResponse.json({ error: "Select at least one lead first." }, { status: 400 });
      }
      const allowedBrand = !isAdmin ? getAuthorizedALeadsBrands(user) : ["AVEN", "EVORA"];
      const resLeads = await query(
        `SELECT al.id, al.brand, al.branch_id, ac.official_website
         FROM aleads_leads al
         JOIN aleads_branches ab ON ab.id = al.branch_id
         JOIN aleads_companies ac ON ac.id = ab.company_id
         WHERE al.id = ANY($1::text[]) AND al.brand = ANY($2::text[])`,
        [leadIds, allowedBrand]
      );
      let checked = 0;
      let totalAdded = 0;
      let skippedNoUrl = 0;
      for (const row of resLeads?.rows || []) {
        const wUrl = String(row.official_website || "").trim();
        if (!wUrl) {
          skippedNoUrl++;
          continue;
        }
        checked++;
        const enr = await enrichFromOfficialWebsite(wUrl);
        if (!enr.ok) continue;
        for (const ct of enr.contacts) {
          const ins = await query(
            `INSERT INTO aleads_contacts (
               id, branch_id, contact_type, department, contact_value, normalized_value,
               verification_status, source_name, source_url, last_checked_at,
               marketing_eligible, consent_basis, whatsapp_consent, email_consent
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),false,'Publicly Listed (Not Consented)','unknown','unknown')
             ON CONFLICT (branch_id, contact_type, normalized_value) DO NOTHING
             RETURNING id`,
            [
              `act_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
              row.branch_id,
              ct.contactType,
              ct.department,
              ct.contactValue,
              ct.normalizedValue,
              ct.verificationStatus,
              ct.sourceName,
              ct.sourceUrl || wUrl,
            ]
          );
          if (ins && ins.rows.length > 0) totalAdded++;
        }
      }
      return NextResponse.json({ success: true, checked, addedCount: totalAdded, skippedNoUrl });
    }

    if (action === "update_contact_consent") {
      if (!isAdmin && !hasPermission(user, "aleads.enrich_verify")) {
        return NextResponse.json({ error: "Forbidden: aleads.enrich_verify required." }, { status: 403 });
      }
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;
      const contactId = String(body.contactId || "").trim();
      const channel = String(body.channel || "whatsapp").toLowerCase();
      const nextStatus = String(body.consentStatus || "unknown");
      if (!contactId || !["whatsapp", "email"].includes(channel) || !["unknown", "opted_in", "opted_out", "customer_consent"].includes(nextStatus)) {
        return NextResponse.json({ error: "Invalid contactId, channel, or consentStatus." }, { status: 400 });
      }
      const col = channel === "whatsapp" ? "whatsapp_consent" : "email_consent";
      const basis = String(body.consentBasis || (nextStatus === "opted_out" ? "Opted Out" : nextStatus === "unknown" ? "Consent Cleared" : `Verified ${channel.toUpperCase()} Consent (${user.name})`)).trim();
      const upd = await query(
        `UPDATE aleads_contacts
         SET ${col} = $1::varchar,
             marketing_eligible = CASE
               WHEN suppressed THEN false
               WHEN $1::varchar IN ('opted_in', 'customer_consent') THEN true
               ELSE (
                 (CASE WHEN '${col}' = 'whatsapp_consent' THEN false ELSE whatsapp_consent IN ('opted_in', 'customer_consent') END)
                 OR (CASE WHEN '${col}' = 'email_consent' THEN false ELSE email_consent IN ('opted_in', 'customer_consent') END)
               )
             END,
             consent_basis = $2::text,
             consent_verified_at = CASE WHEN $1::varchar IN ('opted_in', 'customer_consent') THEN NOW() ELSE consent_verified_at END,
             consent_verified_by = CASE WHEN $1::varchar IN ('opted_in', 'customer_consent') THEN $3::text ELSE consent_verified_by END,
             is_manual_override = true,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4 AND branch_id = $5
         RETURNING *`,
        [nextStatus, basis, user.email, contactId, lead.branch_id]
      );
      if (!upd || upd.rows.length === 0) {
        return NextResponse.json({ error: "Contact not found for this branch." }, { status: 404 });
      }
      return NextResponse.json({ success: true, contact: upd.rows[0] });
    }

    if (action === "suppress_contact") {
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;
      const normVal = String(body.normalizedValue || "").trim().toLowerCase();
      const channel = String(body.channel || "all");
      const reason = String(body.reason || "Opt-out / Do Not Contact").trim();
      if (!normVal) return NextResponse.json({ error: "Contact value required." }, { status: 400 });

      await query(
        `INSERT INTO aleads_suppression (id, brand, channel, normalized_value, reason, source, created_by)
         VALUES ($1,$2,$3,$4,$5,'lead_profile',$6)
         ON CONFLICT (brand, channel, normalized_value) DO NOTHING`,
        [`asup_${crypto.randomBytes(5).toString("hex")}`, lead.brand, channel, normVal, reason, user.email]
      );
      await query(
        `UPDATE aleads_contacts SET suppressed = true, marketing_eligible = false, is_manual_override = true, updated_at = CURRENT_TIMESTAMP
         WHERE branch_id = $1 AND LOWER(normalized_value) = $2`,
        [lead.branch_id, normVal]
      );
      return NextResponse.json({ success: true });
    }

    if (action === "merge_duplicate" || action === "dismiss_duplicate") {
      if (!isAdmin && !hasPermission(user, "aleads.enrich_verify")) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      const dupId = String(body.candidateId || "").trim();
      const dRes = await query(`SELECT * FROM aleads_duplicate_candidates WHERE id = $1 LIMIT 1`, [dupId]);
      const dc = dRes?.rows?.[0];
      if (!dc) return NextResponse.json({ error: "Duplicate candidate not found." }, { status: 404 });

      if (action === "dismiss_duplicate") {
        await query(
          `UPDATE aleads_duplicate_candidates SET status = 'Dismissed', resolved_by = $1, resolved_at = NOW() WHERE id = $2`,
          [user.email, dupId]
        );
        return NextResponse.json({ success: true });
      }

      await withTransaction(async (client) => {
        // Move non-conflicting contacts & evidence from duplicate_branch_id to primary_branch_id safely
        await client.query(
          `INSERT INTO aleads_contacts (id, branch_id, contact_type, department, contact_person, contact_value, normalized_value, whatsapp_capable, verification_status, source_name, source_url, is_manual_override)
           SELECT 'act_' || substr(md5(random()::text), 1, 10), $1, contact_type, department, contact_person, contact_value, normalized_value, whatsapp_capable, verification_status, source_name, source_url, is_manual_override
           FROM aleads_contacts WHERE branch_id = $2
           ON CONFLICT (branch_id, contact_type, normalized_value) DO NOTHING`,
          [dc.primary_branch_id, dc.duplicate_branch_id]
        );
        await client.query(`UPDATE aleads_source_evidence SET branch_id = $1 WHERE branch_id = $2`, [dc.primary_branch_id, dc.duplicate_branch_id]);
        await client.query(
          `UPDATE aleads_duplicate_candidates SET status = 'Merged', resolved_by = $1, resolved_at = NOW() WHERE id = $2`,
          [user.email, dupId]
        );
      });
      return NextResponse.json({ success: true });
    }

    if (action === "convert_to_aven_erp") {
      if (!body.confirm) {
        return NextResponse.json({ error: "Explicit confirmation is required before converting an AVEN lead." }, { status: 400 });
      }
      const check = await verifyLeadAccess(String(body.leadId || ""));
      if ("error" in check) return check.error;
      const { lead } = check;

      if (lead.brand !== "AVEN") {
        return NextResponse.json(
          { error: "Forbidden: EVORA leads must remain strictly inside aLeads and cannot be converted into AVEN ERP clients or quotations.", code: "EVORA_ISOLATION_POLICY" },
          { status: 403 }
        );
      }

      if (lead.converted_client_id) {
        return NextResponse.json({ success: true, alreadyConverted: true, clientId: lead.converted_client_id, crmLeadId: lead.converted_crm_lead_id });
      }

      const ctRes = await query(
        `SELECT contact_type, contact_value FROM aleads_contacts WHERE branch_id = $1 AND suppressed = false ORDER BY is_manual_override DESC, created_at ASC`,
        [lead.branch_id]
      );
      const primaryPhone = ctRes?.rows?.find((c: any) => c.contact_type === "phone")?.contact_value || "";
      const primaryEmail = ctRes?.rows?.find((c: any) => c.contact_type === "email")?.contact_value || "";

      const out = await withTransaction(async (client) => {
        // Check existing clients by normalized name or email so zero duplicates are ever created
        const existingClient = await client.query(
          `SELECT id, name FROM clients WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) OR ($2 <> '' AND LOWER(TRIM(email)) = LOWER(TRIM($2))) LIMIT 1`,
          [lead.canonical_name, primaryEmail]
        );
        let clientId = existingClient.rows[0]?.id;
        let reusedExistingClient = Boolean(clientId);
        if (!clientId) {
          clientId = `cli_al_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
          await client.query(
            `INSERT INTO clients (id, name, address, contact, email, state) VALUES ($1,$2,$3,$4,$5,$6)`,
            [clientId, lead.canonical_name, lead.full_address || "", primaryPhone, primaryEmail, lead.state || "27-Maharashtra"]
          );
        }

        // Also create/link CRM enquiry idempotently
        const leadNo = `CRM-AL-${Date.now().toString().slice(-6)}`;
        const crmId = `crm_al_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
        await client.query(
          `INSERT INTO crm_leads (
             id, workspace_id, company_id, lead_no, company_name, email, phone, city, state,
             source, product_interest, stage, client_id, notes, created_by
           ) VALUES ($1,$2,'primary',$3,$4,$5,$6,$7,$8,'aLeads',$9,'Qualified',$10,$11,$12)
           ON CONFLICT DO NOTHING`,
          [
            crmId,
            DEFAULT_WORKSPACE_ID,
            leadNo,
            lead.canonical_name,
            primaryEmail,
            primaryPhone,
            lead.city || "",
            lead.state || "",
            lead.product_interest || "Industrial Entrance Automation",
            clientId,
            `Converted from aLeads AVEN lead (${lead.id})`,
            user.email,
          ]
        );

        await client.query(
          `UPDATE aleads_leads SET lead_stage = 'Converted', converted_client_id = $1, converted_crm_lead_id = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [clientId, crmId, lead.id]
        );
        await client.query(
          `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
           VALUES ($1,$2,'AVEN','converted',$3,$4,$5)`,
          [
            `aact_${crypto.randomBytes(5).toString("hex")}`,
            lead.id,
            `Converted to AVEN ERP Client (${clientId}${reusedExistingClient ? " - matched existing" : ""}) & CRM Enquiry (${leadNo})`,
            user.userId,
            user.name,
          ]
        );
        return { clientId, crmId, reusedExistingClient };
      });

      await logAudit(
        user.userId,
        "ALEADS_CONVERTED_TO_CLIENT",
        { leadId: lead.id, ...out },
        { actorName: user.name, module: "aleads", recordRef: lead.id, outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true, ...out });
    }

    return NextResponse.json({ error: `Unsupported lead action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Lead operation failed." }, { status: 500 });
  }
}
