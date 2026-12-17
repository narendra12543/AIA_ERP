import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { canAccessDeliveryChallans, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { withTransaction } from "@/lib/db-integrity";
import { GSTIN_REGEX } from "@/lib/company-profiles";
import { resolveDocumentIssuingSnapshot } from "@/lib/company-profiles-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessDeliveryChallans(auth.user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    const fy = (req.nextUrl.searchParams.get("fy") || "ALL").trim();
    const status = (req.nextUrl.searchParams.get("status") || "ALL").trim();
    const search = (req.nextUrl.searchParams.get("search") || "").trim();

    const where: string[] = [];
    const params: any[] = [];
    if (orderId) {
      params.push(orderId);
      where.push(`dc.finance_order_id = $${params.length}`);
    }
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`dc.fy_code = $${params.length}`);
    }
    if (status && status !== "ALL") {
      params.push(status);
      where.push(`dc.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(dc.challan_no ILIKE $${params.length} OR dc.client_name ILIKE $${params.length} OR dc.consignee_name ILIKE $${params.length} OR COALESCE(dc.transporter,'') ILIKE $${params.length})`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT dc.*, fo.order_no, fo.project_name
       FROM dispatch_challans dc
       LEFT JOIN finance_orders fo ON fo.id = dc.finance_order_id
       ${whereSql}
       ORDER BY COALESCE(dc.challan_date, dc.created_at::date) DESC, dc.created_at DESC
       LIMIT 200`,
      params
    );
    return NextResponse.json({ items: res?.rows || [] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load delivery challans." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canManage =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "dispatch.manage") ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "manufacture.manage") ||
    hasPermission(auth.user, "store.manage");
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden: Delivery Challan permission required." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "create");

    if (action === "update_status" || action === "acknowledge") {
      const id = String(body.id || "").trim();
      const nextStatus = String(body.status || (action === "acknowledge" ? "Delivered" : "Dispatched"));
      if (!id) return NextResponse.json({ error: "Challan id is required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM dispatch_challans WHERE id = $1 FOR UPDATE`, [id]);
        if (cur.rows.length === 0) return { status: 404 as const, body: { error: "Delivery Challan not found." } };
        const row = cur.rows[0];
        await client.query(
          `UPDATE dispatch_challans
           SET status = $1,
               acknowledgment_name = COALESCE(NULLIF($2, ''), acknowledgment_name),
               acknowledgment_date = COALESCE($3, acknowledgment_date),
               acknowledgment_attachments = CASE WHEN $4::jsonb IS NOT NULL THEN $4::jsonb ELSE acknowledgment_attachments END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $5`,
          [
            nextStatus,
            body.acknowledgment_name || "",
            body.acknowledgment_date || null,
            Array.isArray(body.acknowledgment_attachments) ? JSON.stringify(body.acknowledgment_attachments) : null,
            id,
          ]
        );
        if (row.finance_order_id && (nextStatus === "Dispatched" || nextStatus === "Delivered")) {
          await client.query(
            `UPDATE finance_orders
             SET execution_status = CASE WHEN execution_status = 'Completed' THEN 'Completed' ELSE $1 END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [nextStatus, row.finance_order_id]
          );
        }
        return { status: 200 as const, body: { success: true, status: nextStatus } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      return NextResponse.json(out.body);
    }

    const consigneeName = String(body.consignee_name || body.client_name || "").trim();
    if (!consigneeName) {
      return NextResponse.json({ error: "Consignee / Receiver name is required." }, { status: 400 });
    }
    const consigneeGstin = String(body.consignee_gstin || "").trim().toUpperCase();
    if (consigneeGstin && !GSTIN_REGEX.test(consigneeGstin)) {
      return NextResponse.json({ error: `Invalid consignee GSTIN '${consigneeGstin}'.` }, { status: 400 });
    }
    const challanDate =
      body.challan_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.challan_date))
        ? String(body.challan_date)
        : getCurrentBusinessDate();
    const fyCode = String(body.fy_code || getFYFromDate(challanDate));
    const companyId = String(body.company_id || "primary");

    const out = await withTransaction(async (client) => {
      const issuing = await resolveDocumentIssuingSnapshot({
        requestedCompanyId: companyId,
        userRole: auth.user.role,
        isAdmin: isCanonicalAdminSubject(auth.user),
        runner: client,
      });
      const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
      const n = String(seqRes.rows[0]?.n || Date.now()).padStart(4, "0");
      const challanNo = String(body.challan_no || `${fyCode}/DC/${n}`);
      const status = String(body.status || "Issued");
      const financeOrderId = String(body.finance_order_id || "").trim() || null;

      const id = `dc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await client.query(
        `INSERT INTO dispatch_challans (
          id, company_id, challan_no, challan_type, finance_order_id, invoice_id, invoice_no, fy_code,
          challan_date, project_id, work_order_id, client_name, consignee_name, consignee_gstin,
          delivery_address, place_of_supply, purpose, consignor_snapshot, transporter, vehicle_no,
          lr_no, eway_bill_no, taxable_value, tax_amount, items, remarks, authorized_signatory, status, created_by
        ) VALUES ($1,$2,$3,'Delivery',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22,$23,$24::jsonb,$25,$26,$27,$28)`,
        [
          id,
          companyId,
          challanNo,
          financeOrderId,
          body.invoice_id || null,
          String(body.invoice_no || ""),
          fyCode,
          challanDate,
          body.project_id || null,
          body.work_order_id || null,
          consigneeName,
          consigneeName,
          consigneeGstin,
          String(body.delivery_address || ""),
          String(body.place_of_supply || issuing?.company_snapshot?.state || "").trim(),
          String(body.purpose || "Material movement for installation"),
          JSON.stringify(issuing?.company_snapshot || {}),
          String(body.transporter || ""),
          String(body.vehicle_no || ""),
          String(body.lr_no || ""),
          String(body.eway_bill_no || ""),
          Number(body.taxable_value || 0),
          Number(body.tax_amount || 0),
          JSON.stringify(Array.isArray(body.items) ? body.items : []),
          String(body.remarks || ""),
          String(body.authorized_signatory || auth.user.name),
          status,
          auth.user.email,
        ]
      );

      if (financeOrderId && (status === "Dispatched" || status === "Delivered")) {
        await client.query(
          `UPDATE finance_orders SET execution_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND execution_status <> 'Completed'`,
          [status, financeOrderId]
        );
      }
      return { status: 200 as const, body: { success: true, id, challan_no: challanNo } };
    });

    if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
    await logAudit(auth.user.userId, "CHALLAN_CREATED", { challanNo: out.body.challan_no, consigneeName }, { actorName: auth.user.name, module: "dispatch_challans", recordRef: out.body.challan_no, outcome: "SUCCESS" });
    return NextResponse.json(out.body);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to create delivery challan." }, { status: 500 });
  }
}
