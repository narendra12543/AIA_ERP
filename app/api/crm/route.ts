import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getRecordScopeForModule, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  allocateEntityNumber,
  assertUserPermittedForCompany,
  getPermittedCompanyIdsForUser,
  linkErpRecords,
  recordEntityTimeline,
} from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";

export const dynamic = "force-dynamic";

const ALLOWED_STAGES = [
  "New Enquiry",
  "Qualified",
  "Requirement Confirmed",
  "Quotation Sent",
  "Negotiation",
  "Won",
  "Lost",
];

function canViewCrm(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "crm.view") ||
    hasPermission(user, "crm.manage") ||
    hasPermission(user, "quotations.view_all") ||
    hasPermission(user, "clients.view")
  );
}

function canEditCrm(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "crm.manage") ||
    hasPermission(user, "quotations.create") ||
    hasPermission(user, "quotations.edit")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewCrm(auth.user)) {
    return NextResponse.json({ error: "Forbidden: CRM access required." }, { status: 403 });
  }

  const clientId = String(req.nextUrl.searchParams.get("clientId") || "").trim();
  const leadId = String(req.nextUrl.searchParams.get("leadId") || "").trim();
  const q = String(req.nextUrl.searchParams.get("q") || "").trim();

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
  const canReadClients =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "clients.view") ||
    hasPermission(auth.user, "crm.view") ||
    hasPermission(auth.user, "crm.manage");
  const quoteScope = getRecordScopeForModule(auth.user, "quotations", "own");
  let quoteScopeSql = "";
  const quoteScopeParams: any[] = [];
  if (!isCanonicalAdminSubject(auth.user) && quoteScope !== "company") {
    if (quoteScope === "own") {
      quoteScopeParams.push(auth.user.userId);
      quoteScopeSql = ` AND created_by_user_id = $%IDX%`;
    } else if (quoteScope === "assigned") {
      quoteScopeParams.push(auth.user.userId);
      quoteScopeSql = ` AND (assigned_user_id = $%IDX% OR created_by_user_id = $%IDX%)`;
    } else if (quoteScope === "department") {
      if (auth.user.departmentId) {
        quoteScopeParams.push(auth.user.departmentId);
        quoteScopeSql = ` AND department_id = $%IDX%`;
      } else {
        quoteScopeSql = ` AND 1 = 0`;
      }
    }
  }

  if (clientId) {
    const clientQuoteBaseParams: any[] = [clientId];
    if (permittedCompanies) clientQuoteBaseParams.push(permittedCompanies);
    const resolvedQuoteScopeSql = quoteScopeSql.replace(/\$%IDX%/g, () => `$${clientQuoteBaseParams.length + 1}`);
    const clientQuoteParams = [...clientQuoteBaseParams, ...quoteScopeParams];

    const [clientRes, contactsRes, leadsRes, quotesRes, visitsRes, projectsRes, ticketsRes] =
      await Promise.all([
        canReadClients
          ? query(`SELECT * FROM clients WHERE id = $1 LIMIT 1`, [clientId]).catch(() => null)
          : Promise.resolve({ rows: [] }),
        canReadClients
          ? query(`SELECT * FROM client_contacts WHERE client_id = $1 ORDER BY is_primary DESC, name ASC`, [clientId]).catch(() => null)
          : Promise.resolve({ rows: [] }),
        query(
          permittedCompanies
            ? `SELECT * FROM crm_leads WHERE client_id = $1 AND company_id = ANY($2::text[]) ORDER BY updated_at DESC`
            : `SELECT * FROM crm_leads WHERE client_id = $1 ORDER BY updated_at DESC`,
          permittedCompanies ? [clientId, permittedCompanies] : [clientId]
        ).catch(() => null),
        query(
          permittedCompanies
            ? `SELECT id, quotation_no, date, total, pi_number, tax_invoice_number, issuing_company_id, COALESCE(data->>'status', 'Draft') AS status FROM quotes WHERE LOWER(client_name) = (SELECT LOWER(name) FROM clients WHERE id = $1 LIMIT 1) AND COALESCE(issuing_company_id, 'primary') = ANY($2::text[])${resolvedQuoteScopeSql} ORDER BY updated_at DESC LIMIT 50`
            : `SELECT id, quotation_no, date, total, pi_number, tax_invoice_number, issuing_company_id, COALESCE(data->>'status', 'Draft') AS status FROM quotes WHERE LOWER(client_name) = (SELECT LOWER(name) FROM clients WHERE id = $1 LIMIT 1)${resolvedQuoteScopeSql} ORDER BY updated_at DESC LIMIT 50`,
          clientQuoteParams
        ).catch(() => null),
        query(
          permittedCompanies
            ? `SELECT * FROM crm_site_visits WHERE client_id = $1 AND company_id = ANY($2::text[]) ORDER BY created_at DESC`
            : `SELECT * FROM crm_site_visits WHERE client_id = $1 ORDER BY created_at DESC`,
          permittedCompanies ? [clientId, permittedCompanies] : [clientId]
        ).catch(() => null),
        query(
          permittedCompanies
            ? `SELECT id, project_no, title, status, progress_percent FROM erp_projects WHERE client_id = $1 AND company_id = ANY($2::text[]) ORDER BY created_at DESC LIMIT 25`
            : `SELECT id, project_no, title, status, progress_percent FROM erp_projects WHERE client_id = $1 ORDER BY created_at DESC LIMIT 25`,
          permittedCompanies ? [clientId, permittedCompanies] : [clientId]
        ).catch(() => null),
        query(
          permittedCompanies
            ? `SELECT id, ticket_no, subject, status, priority FROM service_tickets WHERE client_id = $1 AND company_id = ANY($2::text[]) ORDER BY created_at DESC LIMIT 25`
            : `SELECT id, ticket_no, subject, status, priority FROM service_tickets WHERE client_id = $1 ORDER BY created_at DESC LIMIT 25`,
          permittedCompanies ? [clientId, permittedCompanies] : [clientId]
        ).catch(() => null),
      ]);
    return NextResponse.json({
      customer: clientRes?.rows[0] || null,
      contacts: contactsRes?.rows || [],
      leads: leadsRes?.rows || [],
      quotations: quotesRes?.rows || [],
      siteVisits: visitsRes?.rows || [],
      projects: projectsRes?.rows || [],
      serviceTickets: ticketsRes?.rows || [],
    });
  }

  if (leadId) {
    const [leadRes, actRes, visitRes] = await Promise.all([
      query(
        permittedCompanies
          ? `SELECT * FROM crm_leads WHERE id = $1 AND company_id = ANY($2::text[]) LIMIT 1`
          : `SELECT * FROM crm_leads WHERE id = $1 LIMIT 1`,
        permittedCompanies ? [leadId, permittedCompanies] : [leadId]
      ).catch(() => null),
      query(`SELECT * FROM crm_activities WHERE lead_id = $1 ORDER BY created_at DESC`, [leadId]).catch(() => null),
      query(
        permittedCompanies
          ? `SELECT * FROM crm_site_visits WHERE lead_id = $1 AND company_id = ANY($2::text[]) ORDER BY created_at DESC`
          : `SELECT * FROM crm_site_visits WHERE lead_id = $1 ORDER BY created_at DESC`,
        permittedCompanies ? [leadId, permittedCompanies] : [leadId]
      ).catch(() => null),
    ]);
    if (!leadRes?.rows[0]) {
      return NextResponse.json({ error: "Lead not found or outside authorized company scope." }, { status: 404 });
    }
    return NextResponse.json({
      lead: leadRes?.rows[0] || null,
      activities: actRes?.rows || [],
      siteVisits: visitRes?.rows || [],
    });
  }
  const companyFilterSql = permittedCompanies ? `AND company_id = ANY($1::text[])` : "";

  const [leadsRes, clientsRes, visitsRes] = await Promise.all([
    query(
      q
        ? permittedCompanies
          ? `SELECT * FROM crm_leads WHERE company_id = ANY($2::text[]) AND (company_name ILIKE $1 OR lead_no ILIKE $1 OR contact_name ILIKE $1 OR gstin ILIKE $1) ORDER BY updated_at DESC LIMIT 200`
          : `SELECT * FROM crm_leads WHERE (company_name ILIKE $1 OR lead_no ILIKE $1 OR contact_name ILIKE $1 OR gstin ILIKE $1) ORDER BY updated_at DESC LIMIT 200`
        : permittedCompanies
          ? `SELECT * FROM crm_leads WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 200`
          : `SELECT * FROM crm_leads ORDER BY updated_at DESC LIMIT 200`,
      q ? (permittedCompanies ? [`%${q}%`, permittedCompanies] : [`%${q}%`]) : (permittedCompanies ? [permittedCompanies] : [])
    ).catch(() => null),
    canReadClients
      ? query(`SELECT * FROM clients ORDER BY name ASC LIMIT 300`, []).catch(() => null)
      : Promise.resolve({ rows: [] }),
    query(
      permittedCompanies
        ? `SELECT * FROM crm_site_visits WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM crm_site_visits ORDER BY created_at DESC LIMIT 100`,
      permittedCompanies ? [permittedCompanies] : []
    ).catch(() => null),
  ]);
  void companyFilterSql;

  return NextResponse.json({
    leads: leadsRes?.rows || [],
    customers: clientsRes?.rows || [],
    siteVisits: visitsRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canEditCrm(auth.user)) {
    return NextResponse.json({ error: "Forbidden: CRM edit permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const companyId = String(body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }
  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

  if (action === "create_lead") {
    const companyName = String(body.companyName || "").trim();
    if (!companyName) {
      return NextResponse.json({ error: "Company / customer name is required." }, { status: 400 });
    }
    const gstin = String(body.gstin || "").trim().toUpperCase();
    const email = String(body.email || "").trim().toLowerCase();
    const phoneDigits = String(body.phone || "").replace(/\D/g, "").slice(-10);

    // Duplicate Detection across GSTIN, Email, Phone, and normalized Company Name
    if (!body.confirmDuplicate) {
      const dupConditions: string[] = [`LOWER(company_name) = LOWER($1)`];
      const dupParams: any[] = [companyName];
      if (gstin) {
        dupParams.push(gstin);
        dupConditions.push(`UPPER(gstin) = $${dupParams.length}`);
      }
      if (email) {
        dupParams.push(email);
        dupConditions.push(`LOWER(email) = $${dupParams.length}`);
      }
      if (phoneDigits.length === 10) {
        dupParams.push(`%${phoneDigits}`);
        dupConditions.push(`REGEXP_REPLACE(phone, '\\D', '', 'g') LIKE $${dupParams.length}`);
      }
      const dupLeads = await query(
        `SELECT id, lead_no, company_name, gstin, email, phone, stage FROM crm_leads WHERE ${dupConditions.join(" OR ")} LIMIT 5`,
        dupParams
      ).catch(() => null);
      if ((dupLeads?.rows || []).length > 0) {
        return NextResponse.json(
          {
            error: "Potential duplicate enquiry/customer detected.",
            code: "DUPLICATE_WARNING",
            duplicates: dupLeads?.rows,
          },
          { status: 409 }
        );
      }
    }

    const { number: leadNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "crm_lead",
      prefix: "ENQ",
    });
    const id = `lead_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO crm_leads (
         id, workspace_id, company_id, lead_no, company_name, gstin, contact_name, email, phone,
         city, state, source, product_interest, estimated_value, stage, assigned_to_user_id,
         assigned_to_email, next_followup_at, whatsapp_opt_in, email_opt_in, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'New Enquiry',$15,$16,$17,$18,$19,$20,$21)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        leadNo,
        companyName,
        gstin,
        String(body.contactName || ""),
        email,
        String(body.phone || ""),
        String(body.city || ""),
        String(body.state || ""),
        String(body.source || "Direct"),
        String(body.productInterest || ""),
        Number(body.estimatedValue || 0),
        body.assignedToUserId || auth.user.userId,
        String(body.assignedToEmail || auth.user.email),
        body.nextFollowupAt || null,
        body.whatsappOptIn !== false,
        body.emailOptIn !== false,
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    await recordEntityTimeline({
      companyId,
      entityType: "lead",
      entityId: id,
      entityRef: leadNo,
      eventType: "LEAD_CREATED",
      summary: `New enquiry ${leadNo} created for ${companyName}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await logAudit(auth.user.userId, "CRM_LEAD_CREATED", { id, leadNo, companyName }, { actorName: auth.user.name, module: "crm", recordRef: leadNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, lead: res?.rows[0] });
  }

  if (action === "update_stage") {
    const id = String(body.id || "").trim();
    const stage = String(body.stage || "").trim();
    const lossReason = String(body.lossReason || "").trim();
    if (!id || !ALLOWED_STAGES.includes(stage)) {
      return NextResponse.json({ error: "Valid lead id and pipeline stage required." }, { status: 400 });
    }
    if (stage === "Lost" && lossReason.length < 3) {
      return NextResponse.json({ error: "Loss reason is mandatory when closing a lead as Lost." }, { status: 400 });
    }
    const res = await query(
      permittedCompanies
        ? `UPDATE crm_leads
           SET stage = $1, loss_reason = COALESCE(NULLIF($2, ''), loss_reason), updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 AND company_id = ANY($4::text[]) RETURNING *`
        : `UPDATE crm_leads
           SET stage = $1, loss_reason = COALESCE(NULLIF($2, ''), loss_reason), updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 RETURNING *`,
      permittedCompanies ? [stage, lossReason, id, permittedCompanies] : [stage, lossReason, id]
    );
    if (!res?.rows[0]) return NextResponse.json({ error: "Lead not found." }, { status: 404 });

    await query(
      `INSERT INTO crm_activities (id, lead_id, activity_type, summary, outcome, actor_email)
       VALUES ($1,$2,'Note',$3,$4,$5)`,
      [
        `act_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        id,
        `Stage moved to ${stage}${lossReason ? ` (${lossReason})` : ""}`,
        stage,
        auth.user.email,
      ]
    );
    await recordEntityTimeline({
      companyId,
      entityType: "lead",
      entityId: id,
      entityRef: res.rows[0].lead_no,
      eventType: "CRM_STAGE_UPDATED",
      summary: `Lead ${res.rows[0].lead_no} stage moved to ${stage}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, lead: res.rows[0] });
  }

  if (action === "log_activity") {
    const leadId = String(body.leadId || "").trim();
    const summary = String(body.summary || "").trim();
    if (!leadId || !summary) {
      return NextResponse.json({ error: "leadId and summary required." }, { status: 400 });
    }
    if (permittedCompanies) {
      const ownLead = await query(`SELECT 1 FROM crm_leads WHERE id = $1 AND company_id = ANY($2::text[]) LIMIT 1`, [leadId, permittedCompanies]);
      if (!ownLead?.rows?.length) return NextResponse.json({ error: "Lead not found or outside authorized company scope." }, { status: 404 });
    }
    const id = `act_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO crm_activities (id, lead_id, activity_type, summary, outcome, scheduled_at, actor_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        id,
        leadId,
        String(body.activityType || "Call"),
        summary,
        String(body.outcome || ""),
        body.nextFollowupAt || null,
        auth.user.email,
      ]
    );
    if (body.nextFollowupAt) {
      await query(`UPDATE crm_leads SET next_followup_at = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [
        body.nextFollowupAt,
        leadId,
      ]);
    }
    return NextResponse.json({ success: true, activity: res?.rows[0] });
  }

  if (action === "create_site_visit") {
    await ensureEnterpriseConnectivitySchema();
    const id = `sv_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const measObj = {
      ...(typeof body.measurements === "object" && body.measurements ? body.measurements : {}),
      electricalSpecs: String(body.electricalSpecs || ""),
      visitStatus: String(body.visitStatus || "Completed"),
    };
    const res = await query(
      `INSERT INTO crm_site_visits (
         id, workspace_id, company_id, lead_id, client_id, project_id, quotation_id, finance_order_id,
         visit_date, site_address, engineer_email, measurements, measurements_json, electrical_available,
         civil_requirements, installation_constraints, follow_up_actions, photo_urls, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        body.leadId || null,
        body.clientId || null,
        body.projectId || null,
        body.quotationId || null,
        body.financeOrderId || null,
        String(body.visitDate || new Date().toISOString().slice(0, 10)),
        String(body.siteAddress || ""),
        String(body.engineerEmail || auth.user.email),
        JSON.stringify(measObj),
        body.electricalAvailable !== undefined ? Boolean(body.electricalAvailable) : Boolean(body.electricalSpecs),
        String(body.civilRequirements || ""),
        String(body.constraints || body.installationConstraints || ""),
        String(body.followUpActions || ""),
        JSON.stringify(Array.isArray(body.photoUrls) ? body.photoUrls : []),
        String(body.notes || ""),
      ]
    );
    if (body.projectId || body.financeOrderId) {
      await recordEntityTimeline({
        companyId,
        entityType: body.financeOrderId ? "order" : "project",
        entityId: String(body.financeOrderId || body.projectId),
        eventType: "SITE_SURVEY_LOGGED",
        summary: `Site Survey logged at ${body.siteAddress || "Site"} (${body.visitStatus || "Completed"})`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
    return NextResponse.json({ success: true, siteVisit: res?.rows[0] });
  }

  if (action === "update_site_visit") {
    await ensureEnterpriseConnectivitySchema();
    const visitId = String(body.id || "").trim();
    if (!visitId) return NextResponse.json({ error: "Site visit id required." }, { status: 400 });
    const upd = await query(
      permittedCompanies
        ? `UPDATE crm_site_visits
           SET quotation_id = COALESCE($1, quotation_id),
               finance_order_id = COALESCE($2, finance_order_id),
               project_id = COALESCE($3, project_id),
               civil_requirements = COALESCE($4, civil_requirements),
               installation_constraints = COALESCE($5, installation_constraints),
               follow_up_actions = COALESCE($6, follow_up_actions),
               notes = COALESCE($7, notes)
           WHERE id = $8 AND company_id = ANY($9::text[]) RETURNING *`
        : `UPDATE crm_site_visits
           SET quotation_id = COALESCE($1, quotation_id),
               finance_order_id = COALESCE($2, finance_order_id),
               project_id = COALESCE($3, project_id),
               civil_requirements = COALESCE($4, civil_requirements),
               installation_constraints = COALESCE($5, installation_constraints),
               follow_up_actions = COALESCE($6, follow_up_actions),
               notes = COALESCE($7, notes)
           WHERE id = $8 RETURNING *`,
      [
        body.quotationId || null,
        body.financeOrderId || null,
        body.projectId || null,
        body.civilRequirements !== undefined ? String(body.civilRequirements) : null,
        body.constraints !== undefined || body.installationConstraints !== undefined ? String(body.constraints ?? body.installationConstraints) : null,
        body.followUpActions !== undefined ? String(body.followUpActions) : null,
        body.notes !== undefined ? String(body.notes) : null,
        visitId,
        ...(permittedCompanies ? [permittedCompanies] : []),
      ]
    );
    if (!upd?.rows?.[0]) return NextResponse.json({ error: "Site visit not found or outside authorized company scope." }, { status: 404 });
    return NextResponse.json({ success: true, siteVisit: upd?.rows?.[0] });
  }

  if (action === "link_quotation") {
    const leadId = String(body.leadId || "").trim();
    const quotationId = String(body.quotationId || "").trim();
    const quotationNo = String(body.quotationNo || "").trim();
    if (!leadId || !quotationId) {
      return NextResponse.json({ error: "leadId and quotationId required." }, { status: 400 });
    }
    if (permittedCompanies) {
      const ownLead = await query(`SELECT 1 FROM crm_leads WHERE id = $1 AND company_id = ANY($2::text[]) LIMIT 1`, [leadId, permittedCompanies]);
      if (!ownLead?.rows?.length) return NextResponse.json({ error: "Lead not found or outside authorized company scope." }, { status: 404 });
    }
    await query(
      `UPDATE crm_leads SET quotation_id = $1, stage = CASE WHEN stage IN ('New Enquiry','Qualified','Requirement Confirmed') THEN 'Quotation Sent' ELSE stage END, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [quotationId, leadId]
    );
    await linkErpRecords({
      companyId,
      sourceType: "lead",
      sourceId: leadId,
      targetType: "quotation",
      targetId: quotationId,
      targetRef: quotationNo,
      relationshipType: "quoted_from_lead",
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Unsupported CRM action." }, { status: 400 });
}
