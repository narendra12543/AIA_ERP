import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  allocateEntityNumber,
  assertUserPermittedForCompany,
  getPermittedCompanyIdsForUser,
  recordEntityTimeline,
} from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "service.view") &&
    !hasPermission(auth.user, "service.manage") &&
    !hasPermission(auth.user, "amc.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: Service access required." }, { status: 403 });
  }

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
  const compArgs = permittedCompanies ? [permittedCompanies] : [];

  const [eqRes, tktRes, amcRes] = await Promise.all([
    query(
      permittedCompanies
        ? `SELECT * FROM installed_equipment WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 200`
        : `SELECT * FROM installed_equipment ORDER BY created_at DESC LIMIT 200`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM service_tickets WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 200`
        : `SELECT * FROM service_tickets ORDER BY updated_at DESC LIMIT 200`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM amc_contracts WHERE company_id = ANY($1::text[]) ORDER BY end_date ASC LIMIT 200`
        : `SELECT * FROM amc_contracts ORDER BY end_date ASC LIMIT 200`,
      compArgs
    ).catch(() => null),
  ]);

  return NextResponse.json({
    equipment: eqRes?.rows || [],
    tickets: tktRes?.rows || [],
    amcs: amcRes?.rows || [],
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
  const companyId = String(body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }

  if (action === "register_equipment") {
    if (!isAdmin && !hasPermission(auth.user, "service.manage") && !hasPermission(auth.user, "dispatch.manage")) {
      return NextResponse.json({ error: "Forbidden: service.manage required." }, { status: 403 });
    }
    const serialNo = String(body.serialNo || "").trim();
    const equipmentName = String(body.equipmentName || "").trim();
    if (!serialNo || !equipmentName) {
      return NextResponse.json({ error: "serialNo and equipmentName required." }, { status: 400 });
    }
    const id = `eq_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO installed_equipment (
         id, workspace_id, company_id, serial_no, equipment_name, model, client_id, client_name,
         project_id, installation_date, warranty_start, warranty_end, status, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        serialNo,
        equipmentName,
        String(body.model || ""),
        body.clientId || null,
        String(body.clientName || ""),
        body.projectId || null,
        String(body.installationDate || new Date().toISOString().slice(0, 10)),
        String(body.warrantyStart || new Date().toISOString().slice(0, 10)),
        String(body.warrantyEnd || ""),
        String(body.status || "Under Warranty"),
        String(body.notes || ""),
        auth.user.email,
      ]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Equipment serial ${serialNo} already exists.` }, { status: 409 });
    }
    return NextResponse.json({ success: true, equipment: (res as any)?.rows?.[0] });
  }

  if (action === "create_ticket") {
    await ensureEnterpriseConnectivitySchema();
    if (!isAdmin && !hasPermission(auth.user, "service.manage")) {
      return NextResponse.json({ error: "Forbidden: service.manage required." }, { status: 403 });
    }
    const subject = String(body.subject || "").trim();
    if (!subject) return NextResponse.json({ error: "Ticket subject is required." }, { status: 400 });
    let isWarrantyCovered = Boolean(body.isWarrantyCovered);
    if (body.equipmentId) {
      const eqRes = await query(`SELECT warranty_end FROM installed_equipment WHERE id = $1 LIMIT 1`, [body.equipmentId]);
      const wEnd = eqRes?.rows[0]?.warranty_end;
      if (wEnd && String(wEnd) >= new Date().toISOString().slice(0, 10)) {
        isWarrantyCovered = true;
      }
    }
    // Keep Warranty Coverage vs Chargeable Billing strictly distinct
    const chargeableAmount = isWarrantyCovered && !body.overrideChargeableOutOfScope
      ? 0
      : Math.max(0, Number(body.chargeableAmount || 0));
    const { number: ticketNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "service_ticket",
      prefix: "SRV",
    });
    const id = `srv_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO service_tickets (
         id, workspace_id, company_id, ticket_no, equipment_id, client_id, client_name,
         subject, description, priority, issue_category, assigned_engineer_email,
         status, is_warranty_covered, spare_parts_json, chargeable_amount, billed_invoice_id, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Open',$13,$14::jsonb,$15,$16,$17) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        ticketNo,
        body.equipmentId || null,
        body.clientId || null,
        String(body.clientName || ""),
        subject,
        String(body.description || ""),
        String(body.priority || "Medium"),
        String(body.issueCategory || "Breakdown"),
        String(body.assignedEngineerEmail || auth.user.email),
        isWarrantyCovered,
        JSON.stringify(Array.isArray(body.spareParts) ? body.spareParts : []),
        chargeableAmount,
        body.billedInvoiceId || null,
        auth.user.email,
      ]
    );
    await recordEntityTimeline({
      companyId,
      entityType: "service_ticket",
      entityId: id,
      entityRef: ticketNo,
      eventType: "SERVICE_TICKET_OPENED",
      summary: `Service ticket ${ticketNo} (${isWarrantyCovered ? "Warranty" : `Chargeable ₹${chargeableAmount}`}): ${subject}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, ticket: res?.rows[0] });
  }

  if (action === "update_ticket") {
    await ensureEnterpriseConnectivitySchema();
    if (!isAdmin && !hasPermission(auth.user, "service.manage")) {
      return NextResponse.json({ error: "Forbidden: service.manage required." }, { status: 403 });
    }
    const id = String(body.id || "").trim();
    const res = await query(
      `UPDATE service_tickets
       SET status = COALESCE($1, status),
           resolution_notes = COALESCE($2, resolution_notes),
           chargeable_amount = COALESCE($3, chargeable_amount),
           billed_invoice_id = COALESCE($4, billed_invoice_id),
           customer_ack_name = COALESCE($5, customer_ack_name),
           spare_parts_json = COALESCE($6::jsonb, spare_parts_json),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7 RETURNING *`,
      [
        body.status || null,
        body.resolutionNotes !== undefined ? String(body.resolutionNotes) : null,
        body.chargeableAmount !== undefined ? Math.max(0, Number(body.chargeableAmount)) : null,
        body.billedInvoiceId || null,
        body.customerAckName !== undefined ? String(body.customerAckName) : null,
        Array.isArray(body.spareParts) ? JSON.stringify(body.spareParts) : null,
        id,
      ]
    );
    return NextResponse.json({ success: true, ticket: res?.rows[0] });
  }

  if (action === "create_amc") {
    if (!isAdmin && !hasPermission(auth.user, "amc.manage")) {
      return NextResponse.json({ error: "Forbidden: amc.manage required." }, { status: 403 });
    }
    const { number: amcNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "amc_contract",
      prefix: "AMC",
    });
    const id = `amc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO amc_contracts (
         id, workspace_id, company_id, amc_no, client_id, client_name, equipment_id,
         start_date, end_date, visit_frequency, contract_value, status, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Active',$12,$13) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        amcNo,
        body.clientId || null,
        String(body.clientName || ""),
        body.equipmentId || null,
        String(body.startDate || new Date().toISOString().slice(0, 10)),
        String(body.endDate || ""),
        String(body.visitFrequency || "Quarterly"),
        Number(body.contractValue || 0),
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "AMC_CREATED", { id, amcNo }, { actorName: auth.user.name, module: "service", recordRef: amcNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, amc: res?.rows[0] });
  }

  return NextResponse.json({ error: "Unsupported service action." }, { status: 400 });
}
