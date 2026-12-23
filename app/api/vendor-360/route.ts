import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "vendors.view") && !hasPermission(auth.user, "purchase_order.view_all")) {
    return NextResponse.json({ error: "Forbidden: Vendor view permission required." }, { status: 403 });
  }

  const vendorId = String(req.nextUrl.searchParams.get("vendorId") || "").trim();
  const canViewBank = isAdmin || hasPermission(auth.user, "vendors.bank_view");

  if (!vendorId) {
    const listRes = await query(`SELECT * FROM vendors ORDER BY name ASC LIMIT 300`, []).catch(() => null);
    const vendors = (listRes?.rows || []).map((v: any) =>
      canViewBank
        ? v
        : {
            ...v,
            bank_name: v.bank_name ? "Restricted" : "",
            bank_account_no: v.bank_account_no ? "••••" : "",
            ifsc_code: v.ifsc_code ? "••••" : "",
            pan: v.pan ? "••••" : "",
          }
    );
    return NextResponse.json({ vendors, canViewBank });
  }

  const [vRes, contactsRes, poRes, grnRes, invRes] = await Promise.all([
    query(`SELECT * FROM vendors WHERE id = $1 LIMIT 1`, [vendorId]).catch(() => null),
    query(`SELECT * FROM vendor_contacts WHERE vendor_id = $1 ORDER BY is_primary DESC, name ASC`, [vendorId]).catch(() => null),
    query(`SELECT id, po_number, po_date, total, approval_status, data FROM purchase_orders WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 50`, [vendorId]).catch(() => null),
    query(`SELECT id, grn_number, received_date, status, po_number FROM purchase_grns WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 50`, [vendorId]).catch(() => null),
    query(`SELECT id, invoice_no, invoice_date, total_amount, three_way_match_status, payment_status FROM supplier_invoices WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 50`, [vendorId]).catch(() => null),
  ]);

  const vendorRaw = vRes?.rows[0];
  if (!vendorRaw) return NextResponse.json({ error: "Vendor not found." }, { status: 404 });

  const vendor = canViewBank
    ? vendorRaw
    : {
        ...vendorRaw,
        bank_name: vendorRaw.bank_name ? "Restricted" : "",
        bank_account_no: vendorRaw.bank_account_no ? "••••" : "",
        ifsc_code: vendorRaw.ifsc_code ? "••••" : "",
        pan: vendorRaw.pan ? "••••" : "",
      };

  const priceHistory: Array<{ po_number: string; po_date: string; description: string; qty: number; unit_price: number }> = [];
  for (const po of poRes?.rows || []) {
    const items = Array.isArray(po.data?.items) ? po.data.items : [];
    for (const it of items) {
      priceHistory.push({
        po_number: po.po_number,
        po_date: po.po_date,
        description: it.description || it.item_name || "Item",
        qty: Number(it.qty || 0),
        unit_price: Number(it.unit_price || it.rate || 0),
      });
    }
  }

  return NextResponse.json({
    vendor,
    canViewBank,
    contacts: contactsRes?.rows || [],
    pos: poRes?.rows || [],
    grns: grnRes?.rows || [],
    invoices: invRes?.rows || [],
    priceHistory: priceHistory.slice(0, 60),
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "vendors.edit") && !hasPermission(auth.user, "vendors.add") && !hasPermission(auth.user, "purchase_order.create")) {
    return NextResponse.json({ error: "Forbidden: Vendor management permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  if (action === "add_contact") {
    const vendorId = String(body.vendorId || "").trim();
    const name = String(body.name || "").trim();
    if (!vendorId || !name) {
      return NextResponse.json({ error: "vendorId and contact name are required." }, { status: 400 });
    }
    const id = `vc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO vendor_contacts (id, vendor_id, name, designation, email, phone, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, vendorId, name, String(body.designation || ""), String(body.email || ""), String(body.phone || ""), Boolean(body.isPrimary)]
    );
    return NextResponse.json({ success: true, contact: res?.rows[0] });
  }

  if (action === "update_kyc_profile") {
    const vendorId = String(body.vendorId || "").trim();
    if (!vendorId) return NextResponse.json({ error: "vendorId required." }, { status: 400 });
    const res = await query(
      `UPDATE vendors
       SET vendor_code = COALESCE($1, vendor_code),
           credit_days = COALESCE($2, credit_days),
           rating = COALESCE($3, rating),
           kyc_status = COALESCE($4, kyc_status),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5
       RETURNING *`,
      [
        body.vendorCode || null,
        body.creditDays !== undefined ? Number(body.creditDays) : null,
        body.rating !== undefined ? Number(body.rating) : null,
        body.kycStatus || null,
        vendorId,
      ]
    );
    await logAudit(auth.user.userId, "VENDOR_360_UPDATED", { vendorId }, { actorName: auth.user.name, module: "vendor_360", recordRef: vendorId, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, vendor: res?.rows[0] });
  }

  return NextResponse.json({ error: "Unsupported vendor-360 action." }, { status: 400 });
}
