import crypto from "crypto";
import QRCode from "qrcode";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { recordEntityTimeline } from "@/lib/erp-core";

export const dynamic = "force-dynamic";

function canViewSerials(user: any): boolean {
  if (isCanonicalAdminSubject(user)) return true;
  return (
    hasPermission(user, "store.view") ||
    hasPermission(user, "store.manage") ||
    hasPermission(user, "manufacture.view") ||
    hasPermission(user, "manufacture.manage") ||
    hasPermission(user, "dispatch.manage") ||
    hasPermission(user, "service.view") ||
    hasPermission(user, "service.manage")
  );
}

function canManageSerials(user: any): boolean {
  if (isCanonicalAdminSubject(user)) return true;
  return (
    hasPermission(user, "store.manage") ||
    hasPermission(user, "manufacture.manage") ||
    hasPermission(user, "dispatch.manage") ||
    hasPermission(user, "service.manage")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewSerials(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Product serial & QR traceability permission required." }, { status: 403 });
  }
  await ensureEnterpriseConnectivitySchema();

  const qrToken = req.nextUrl.searchParams.get("qrToken")?.trim();
  const serialNo = req.nextUrl.searchParams.get("serialNo")?.trim();

  if (qrToken || serialNo) {
    const res = await query(
      `SELECT sr.*,
              o.order_no, o.client_name AS order_client_name,
              p.project_no, p.title AS project_title,
              dc.challan_no, dc.challan_date,
              ie.warranty_start, ie.warranty_end, ie.status AS warranty_status
       FROM product_serial_registry sr
       LEFT JOIN finance_orders o ON o.id = sr.finance_order_id
       LEFT JOIN erp_projects p ON p.id = sr.project_id
       LEFT JOIN dispatch_challans dc ON dc.id = sr.challan_id
       LEFT JOIN installed_equipment ie ON ie.id = sr.installed_equipment_id
       WHERE ($1 <> '' AND sr.qr_token = $1) OR ($2 <> '' AND sr.serial_no = $2)
       LIMIT 1`,
      [qrToken || "", serialNo || ""]
    );
    const rec = res?.rows?.[0];
    if (!rec) return NextResponse.json({ error: "Serialized product / QR token not found." }, { status: 404 });

    const ticketsRes = await query(
      `SELECT id, ticket_no, subject, status, priority, is_warranty_covered, created_at
       FROM service_tickets WHERE equipment_id = $1 OR ($2 <> '' AND subject ILIKE '%' || $2 || '%')
       ORDER BY created_at DESC LIMIT 20`,
      [rec.installed_equipment_id || "", rec.serial_no]
    ).catch(() => ({ rows: [] }));

    const qrSvg = await QRCode.toString(`AVEN360:SERIAL:${rec.qr_token}`, { type: "svg", margin: 1, width: 160 }).catch(() => "");
    return NextResponse.json({ serial: rec, serviceTickets: ticketsRes?.rows || [], qrSvg });
  }

  const listRes = await query(
    `SELECT sr.*, o.order_no, p.project_no, dc.challan_no
     FROM product_serial_registry sr
     LEFT JOIN finance_orders o ON o.id = sr.finance_order_id
     LEFT JOIN erp_projects p ON p.id = sr.project_id
     LEFT JOIN dispatch_challans dc ON dc.id = sr.challan_id
     ORDER BY sr.created_at DESC LIMIT 150`
  ).catch(() => ({ rows: [] }));

  return NextResponse.json({ serials: listRes?.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canManageSerials(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Serial registration permission required." }, { status: 403 });
  }
  await ensureEnterpriseConnectivitySchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const itemName = String(body.itemName || "").trim();
  if (!itemName) {
    return NextResponse.json({ error: "itemName is required for serialized traceability." }, { status: 400 });
  }

  const serialNo = String(body.serialNo || `SN-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`).trim();
  const qrToken = `qr_${crypto.randomBytes(12).toString("hex")}`;
  const id = `psr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const companyId = String(body.companyId || "primary").trim() || "primary";

  const wMonths = Math.max(0, Number(body.warrantyMonths ?? 12));
  const wStart = body.warrantyStart && /^\d{4}-\d{2}-\d{2}$/.test(String(body.warrantyStart))
    ? String(body.warrantyStart)
    : new Date().toISOString().slice(0, 10);
  const wEndDate = new Date(wStart);
  wEndDate.setMonth(wEndDate.getMonth() + wMonths);
  const wEnd = body.warrantyEnd && /^\d{4}-\d{2}-\d{2}$/.test(String(body.warrantyEnd))
    ? String(body.warrantyEnd)
    : wEndDate.toISOString().slice(0, 10);

  const ins = await query(
    `INSERT INTO product_serial_registry (
       id, company_id, serial_no, qr_token, item_id, item_code, item_name, category,
       finance_order_id, project_id, challan_id, installed_equipment_id, client_id,
       site_location, warranty_start, warranty_end, status, metadata_json, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::date,$16::date,$17,$18::jsonb,$19)
     RETURNING *`,
    [
      id,
      companyId,
      serialNo,
      qrToken,
      body.itemId || null,
      String(body.itemCode || ""),
      itemName,
      String(body.category || "Finished Equipment"),
      body.financeOrderId || null,
      body.projectId || null,
      body.challanId || null,
      body.installedEquipmentId || null,
      body.clientId || null,
      String(body.siteLocation || ""),
      wStart,
      wEnd,
      String(body.status || "Active"),
      JSON.stringify({ notes: String(body.notes || ""), warrantyMonths: wMonths }),
      auth.user.name,
    ]
  ).catch((e: any) => {
    if (e?.code === "23505") return { duplicate: true };
    throw e;
  });

  if ((ins as any)?.duplicate) {
    return NextResponse.json({ error: `Serial number ${serialNo} is already registered.` }, { status: 409 });
  }
  const row = (ins as any)?.rows?.[0];
  const qrSvg = await QRCode.toString(`AVEN360:SERIAL:${qrToken}`, { type: "svg", margin: 1, width: 160 }).catch(() => "");

  if (body.financeOrderId || body.projectId) {
    await recordEntityTimeline({
      companyId,
      entityType: body.financeOrderId ? "order" : "project",
      entityId: String(body.financeOrderId || body.projectId),
      entityRef: serialNo,
      eventType: "SERIAL_QR_REGISTERED",
      summary: `Registered QR Serial ${serialNo} for ${itemName}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
  }
  await logAudit(auth.user.userId, "SERIAL_QR_CREATED", { id, serialNo, qrToken, itemName }, { actorName: auth.user.name, module: "serials", recordRef: serialNo, outcome: "SUCCESS" });

  return NextResponse.json({ success: true, serial: row, qrToken, qrSvg }, { status: 201 });
}
