import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, recordEntityTimeline } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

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
    if (!isAdmin && !hasPermission(auth.user, "quality.inspect") && !hasPermission(auth.user, "manufacture.manage")) {
      return NextResponse.json({ error: "Forbidden: quality.inspect permission required." }, { status: 403 });
    }
    const { number: inspectionNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "quality_inspection",
      prefix: "QC",
    });
    const id = `qc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO quality_inspections (
         id, workspace_id, company_id, inspection_no, entity_type, entity_id, entity_ref,
         checklist, result, ncr_notes, inspector_email
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        inspectionNo,
        String(body.entityType || "WorkOrder"),
        body.entityId || null,
        String(body.entityRef || ""),
        JSON.stringify(Array.isArray(body.checklist) ? body.checklist : []),
        String(body.result || "Pass"),
        String(body.ncrNotes || ""),
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "QC_INSPECTION_RECORDED", { id, inspectionNo, result: body.result || "Pass" }, { actorName: auth.user.name, module: "quality", recordRef: inspectionNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, inspection: res?.rows[0] });
  }

  if (action === "create_challan") {
    if (!isAdmin && !hasPermission(auth.user, "dispatch.manage") && !hasPermission(auth.user, "manufacture.manage")) {
      return NextResponse.json({ error: "Forbidden: dispatch.manage permission required." }, { status: 403 });
    }
    const { number: challanNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "dispatch_challan",
      prefix: "DC",
    });
    const id = `dc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO dispatch_challans (
         id, workspace_id, company_id, challan_no, challan_type, project_id, work_order_id,
         client_name, vendor_name, transporter, vehicle_no, lr_no, items, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        challanNo,
        String(body.challanType || "Delivery"),
        body.projectId || null,
        body.workOrderId || null,
        String(body.clientName || ""),
        String(body.vendorName || ""),
        String(body.transporter || ""),
        String(body.vehicleNo || ""),
        String(body.lrNo || ""),
        JSON.stringify(Array.isArray(body.items) ? body.items : []),
        auth.user.email,
      ]
    );
    if (body.projectId) {
      await recordEntityTimeline({
        companyId,
        entityType: "project",
        entityId: body.projectId,
        eventType: "DISPATCH_CHALLAN_CREATED",
        summary: `Dispatch Challan ${challanNo} issued`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
    return NextResponse.json({ success: true, challan: res?.rows[0] });
  }

  if (action === "create_handover") {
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
         id, workspace_id, company_id, handover_no, project_id, dispatch_id, client_id, client_name,
         site_address, engineer_email, commissioning_date, warranty_months, checklist, customer_signoff_name
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        handoverNo,
        body.projectId || null,
        body.dispatchId || null,
        body.clientId || null,
        String(body.clientName || ""),
        String(body.siteAddress || ""),
        String(body.engineerEmail || auth.user.email),
        commDate,
        warrantyMonths,
        JSON.stringify(Array.isArray(body.checklist) ? body.checklist : []),
        String(body.customerSignoffName || ""),
      ]
    );

    // Best-effort seed installed_equipment when Phase 6 migration 022 is present
    if (body.equipmentName) {
      const start = new Date(commDate);
      const end = new Date(start);
      end.setMonth(end.getMonth() + warrantyMonths);
      await query(
        `INSERT INTO installed_equipment (
           id, workspace_id, company_id, serial_no, equipment_name, client_id, client_name,
           project_id, installation_date, warranty_start, warranty_end, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,'Under Warranty',$11)`,
        [
          `eq_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          DEFAULT_WORKSPACE_ID,
          companyId,
          String(body.serialNo || handoverNo),
          String(body.equipmentName),
          body.clientId || null,
          String(body.clientName || ""),
          body.projectId || null,
          commDate,
          end.toISOString().slice(0, 10),
          auth.user.email,
        ]
      ).catch(() => {});
    }
    return NextResponse.json({ success: true, handover: res?.rows[0] });
  }

  return NextResponse.json({ error: "Unsupported quality-dispatch action." }, { status: 400 });
}
