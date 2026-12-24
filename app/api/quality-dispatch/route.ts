import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, recordEntityTimeline } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "manufacture.view") &&
    !hasPermission(auth.user, "quality.inspect") &&
    !hasPermission(auth.user, "dispatch.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: QC/Dispatch access required." }, { status: 403 });
  }

  const [qcRes, dcRes, instRes] = await Promise.all([
    query(`SELECT * FROM quality_inspections ORDER BY inspected_at DESC LIMIT 150`, []).catch(() => null),
    query(`SELECT * FROM dispatch_challans ORDER BY created_at DESC LIMIT 150`, []).catch(() => null),
    query(`SELECT * FROM installation_handovers ORDER BY created_at DESC LIMIT 150`, []).catch(() => null),
  ]);

  return NextResponse.json({
    inspections: qcRes?.rows || [],
    challans: dcRes?.rows || [],
    installations: instRes?.rows || [],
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

  if (action === "create_inspection") {
    await ensureEnterpriseConnectivitySchema();
    if (!isAdmin && !hasPermission(auth.user, "quality.inspect") && !hasPermission(auth.user, "manufacture.manage")) {
      return NextResponse.json({ error: "Forbidden: quality.inspect permission required." }, { status: 403 });
    }
    const { number: inspectionNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "quality_inspection",
      prefix: "QC",
    });
    const id = `qc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const resultVal = String(body.result || "Pass");
    const reworkReq = Boolean(body.reworkRequired ?? resultVal === "Fail");
    const ncrCombined = reworkReq
      ? `[REWORK REQUIRED] ${String(body.ncrNotes || "Corrective rework logged")}`.trim()
      : String(body.ncrNotes || "");
    const res = await query(
      `INSERT INTO quality_inspections (
         id, workspace_id, company_id, inspection_no, entity_type, entity_id, entity_ref,
         finance_order_id, project_id, checklist, result, ncr_notes, inspector_email
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        inspectionNo,
        String(body.entityType || "WorkOrder"),
        body.entityId || null,
        String(body.entityRef || ""),
        body.financeOrderId || null,
        body.projectId || null,
        JSON.stringify(Array.isArray(body.checklist) ? body.checklist : []),
        resultVal,
        ncrCombined,
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "QC_INSPECTION_RECORDED", { id, inspectionNo, result: resultVal, reworkReq }, { actorName: auth.user.name, module: "quality", recordRef: inspectionNo, outcome: "SUCCESS" });
    if (resultVal === "Pass" || resultVal === "Passed") {
      await triggerDomainAutomationEvent({
        event: "qc.passed",
        companyId,
        entityType: "quality_inspection",
        entityId: id,
        entityRef: inspectionNo,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      }).catch(() => {});
    }
    return NextResponse.json({ success: true, inspection: res?.rows[0] });
  }

  if (action === "create_challan") {
    await ensureEnterpriseConnectivitySchema();
    if (!isAdmin && !hasPermission(auth.user, "dispatch.manage") && !hasPermission(auth.user, "manufacture.manage")) {
      return NextResponse.json({ error: "Forbidden: dispatch.manage permission required." }, { status: 403 });
    }
    const { number: challanNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "dispatch_challan",
      prefix: "DC",
    });
    const id = `dc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const challanDate = String(body.challanDate || new Date().toISOString().slice(0, 10));
    const status = String(body.status || "Dispatched");
    const res = await query(
      `INSERT INTO dispatch_challans (
         id, workspace_id, company_id, challan_no, challan_type, finance_order_id, project_id, work_order_id,
         challan_date, client_name, consignee_name, vendor_name, transporter, vehicle_no, lr_no, status, items, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16::jsonb,$17) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        challanNo,
        String(body.challanType || "Delivery"),
        body.financeOrderId || null,
        body.projectId || null,
        body.workOrderId || null,
        challanDate,
        String(body.clientName || ""),
        String(body.vendorName || ""),
        String(body.transporter || ""),
        String(body.vehicleNo || ""),
        String(body.lrNo || ""),
        status,
        JSON.stringify(Array.isArray(body.items) ? body.items : []),
        auth.user.email,
      ]
    );
    if (body.financeOrderId) {
      await query(
        `UPDATE finance_orders SET delivery_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [status === "Delivered" ? "Delivered" : "Dispatched", body.financeOrderId]
      ).catch(() => {});
    }
    if (body.projectId || body.financeOrderId) {
      await recordEntityTimeline({
        companyId,
        entityType: body.financeOrderId ? "order" : "project",
        entityId: String(body.financeOrderId || body.projectId),
        entityRef: challanNo,
        eventType: "DISPATCH_CHALLAN_CREATED",
        summary: `Dispatch Challan ${challanNo} issued`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
    await triggerDomainAutomationEvent({
      event: "dispatch.completed",
      companyId,
      entityType: "challan",
      entityId: id,
      entityRef: challanNo,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    }).catch(() => {});
    return NextResponse.json({ success: true, challan: res?.rows[0] });
  }

  if (action === "create_handover") {
    await ensureEnterpriseConnectivitySchema();
    if (!isAdmin && !hasPermission(auth.user, "dispatch.manage") && !hasPermission(auth.user, "projects.manage") && !hasPermission(auth.user, "service.manage")) {
      return NextResponse.json({ error: "Forbidden: Installation handover permission required." }, { status: 403 });
    }
    const { number: handoverNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "installation_handover",
      prefix: "INST",
    });
    const id = `inst_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const warrantyMonths = Math.max(0, Number(body.warrantyMonths ?? 12));
    const commDate = String(body.commissioningDate || new Date().toISOString().slice(0, 10));
    const res = await query(
      `INSERT INTO installation_handovers (
         id, workspace_id, company_id, handover_no, project_id, finance_order_id, dispatch_id, challan_id,
         client_id, client_name, site_address, engineer_email, commissioning_date, warranty_months,
         site_readiness_verified, team_names, installation_schedule_date, punch_list_json, photos_json,
         checklist, customer_signoff_name, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20::jsonb,$21,$22) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        handoverNo,
        body.projectId || null,
        body.financeOrderId || null,
        body.dispatchId || null,
        body.challanId || body.dispatchId || null,
        body.clientId || null,
        String(body.clientName || ""),
        String(body.siteAddress || ""),
        String(body.engineerEmail || auth.user.email),
        commDate,
        warrantyMonths,
        Boolean(body.siteReadinessVerified ?? true),
        String(body.teamNames || auth.user.name),
        body.installationScheduleDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.installationScheduleDate)) ? String(body.installationScheduleDate) : commDate,
        JSON.stringify(Array.isArray(body.punchList) ? body.punchList : []),
        JSON.stringify(Array.isArray(body.photos) ? body.photos : []),
        JSON.stringify(Array.isArray(body.checklist) ? body.checklist : []),
        String(body.customerSignoffName || ""),
        String(body.status || "Commissioned"),
      ]
    );

    const start = new Date(commDate);
    const end = new Date(start);
    end.setMonth(end.getMonth() + warrantyMonths);
    const warrantyEndIso = end.toISOString().slice(0, 10);

    if (body.financeOrderId) {
      await query(
        `UPDATE finance_orders
         SET installation_status = 'Commissioned', warranty_status = 'Active', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [body.financeOrderId]
      ).catch(() => {});
    }
    if (body.projectId) {
      await query(
        `UPDATE erp_projects
         SET warranty_months = $1, warranty_start_date = $2::date, warranty_end_date = $3::date, updated_at = CURRENT_TIMESTAMP
         WHERE id = $4`,
        [warrantyMonths, commDate, warrantyEndIso, body.projectId]
      ).catch(() => {});
    }

    if (body.equipmentName) {
      await query(
        `INSERT INTO installed_equipment (
           id, workspace_id, company_id, serial_no, equipment_name, client_id, client_name,
           project_id, finance_order_id, challan_id, installation_date, warranty_start, warranty_end, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,'Under Warranty',$13)`,
        [
          `eq_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          DEFAULT_WORKSPACE_ID,
          companyId,
          String(body.serialNo || handoverNo),
          String(body.equipmentName),
          body.clientId || null,
          String(body.clientName || ""),
          body.projectId || null,
          body.financeOrderId || null,
          body.challanId || body.dispatchId || null,
          commDate,
          warrantyEndIso,
          auth.user.email,
        ]
      ).catch(() => {});
    }
    await triggerDomainAutomationEvent({
      event: "installation.completed",
      companyId,
      entityType: "installation_handover",
      entityId: id,
      entityRef: handoverNo,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    }).catch(() => {});
    return NextResponse.json({ success: true, handover: res?.rows[0], warrantyEnd: warrantyEndIso });
  }

  return NextResponse.json({ error: "Unsupported quality-dispatch action." }, { status: 400 });
}
