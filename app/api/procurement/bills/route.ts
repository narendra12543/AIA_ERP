import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { withTransaction } from "@/lib/db-integrity";
import { GSTIN_REGEX } from "@/lib/company-profiles";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "purchase_order.view_all") ||
    hasPermission(auth.user, "purchase_order.create") ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "finance.payments");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const fy = (req.nextUrl.searchParams.get("fy") || "ALL").trim();
    const poId = (req.nextUrl.searchParams.get("poId") || "").trim();
    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    const where: string[] = [];
    const params: any[] = [];
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`si.fy_code = $${params.length}`);
    }
    if (poId) {
      params.push(poId);
      where.push(`si.po_id = $${params.length}`);
    }
    if (orderId) {
      params.push(orderId);
      where.push(`si.finance_order_id = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const [billsRes, posRes] = await Promise.all([
      query(
        `SELECT si.*,
                COALESCE(sp.paid, si.paid_amount, 0)::numeric AS settled_amount,
                GREATEST(0, si.total_amount - COALESCE(sp.paid, si.paid_amount, 0))::numeric AS outstanding_amount
         FROM supplier_invoices si
         LEFT JOIN (
           SELECT supplier_invoice_id, COALESCE(SUM(CASE WHEN status='Posted' THEN amount ELSE 0 END), 0) AS paid
           FROM supplier_payments
           GROUP BY supplier_invoice_id
         ) sp ON sp.supplier_invoice_id = si.id
         ${whereSql}
         ORDER BY si.invoice_date DESC, si.created_at DESC
         LIMIT 250`,
        params
      ),
      query(
        `SELECT id, po_number, po_date, vendor_id, vendor_name, total, approval_status, billing_status, billed_amount, data
         FROM purchase_orders
         WHERE approval_status = 'Approved'
         ORDER BY po_date DESC, created_at DESC LIMIT 200`,
        []
      ).catch(() => null),
    ]);
    return NextResponse.json({
      items: billsRes?.rows || [],
      approvedPos: posRes?.rows || [],
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load purchase bills." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canCreate =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "purchase_order.create") ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "finance.payments");
  if (!canCreate) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "create");

    if (action === "update_itc") {
      const id = String(body.id || "").trim();
      const itcStatus = String(body.itc_status || "Verified Eligible");
      const eligible = Number(body.itc_eligible_amount ?? 0);
      const claimed = Number(body.itc_claimed_amount ?? 0);
      await query(
        `UPDATE supplier_invoices SET itc_status = $1, itc_eligible_amount = $2, itc_claimed_amount = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
        [itcStatus, eligible, claimed, id]
      );
      return NextResponse.json({ success: true });
    }

    const invoiceNo = String(body.invoice_no || "").trim();
    const vendorName = String(body.vendor_name || "").trim();
    if (!invoiceNo || !vendorName) {
      return NextResponse.json({ error: "Supplier name and supplier invoice number are required." }, { status: 400 });
    }
    const vendorGstin = String(body.vendor_gstin || "").trim().toUpperCase();
    if (vendorGstin && !GSTIN_REGEX.test(vendorGstin)) {
      return NextResponse.json({ error: `Invalid supplier GSTIN '${vendorGstin}'.` }, { status: 400 });
    }

    const invoiceDate =
      body.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date))
        ? String(body.invoice_date)
        : getCurrentBusinessDate();
    const fyCode = String(body.fy_code || getFYFromDate(invoiceDate));
    const poId = String(body.po_id || "").trim() || null;
    const subtotal = Number(body.subtotal ?? 0);
    const cgst = Number(body.cgst_amount ?? 0);
    const sgst = Number(body.sgst_amount ?? 0);
    const igst = Number(body.igst_amount ?? 0);
    const taxAmount = Number((body.tax_amount !== undefined ? body.tax_amount : cgst + sgst + igst).toFixed(2));
    const totalAmount = Number((body.total_amount !== undefined ? body.total_amount : subtotal + taxAmount).toFixed(2));

    if (!Number.isFinite(subtotal) || subtotal <= 0 || !Number.isFinite(totalAmount) || totalAmount <= 0) {
      return NextResponse.json({ error: "Taxable subtotal and total amount must be greater than zero." }, { status: 400 });
    }

    const result = await withTransaction(async (client) => {
      // Resolve or ensure vendor_id consistently
      let vendorId = String(body.vendor_id || "").trim();
      if (!vendorId) {
        const vLookup = await client.query(`SELECT id FROM vendors WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`, [vendorName]);
        if (vLookup.rows.length > 0) {
          vendorId = String(vLookup.rows[0].id);
        } else {
          vendorId = `v_bill_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
          await client.query(
            `INSERT INTO vendors (id, name, gstin, data) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (id) DO NOTHING`,
            [vendorId, vendorName, vendorGstin, JSON.stringify({ id: vendorId, name: vendorName, gstin: vendorGstin })]
          );
        }
      }

      // Duplicate supplier invoice guard
      const dupCheck = await client.query(
        `SELECT id FROM supplier_invoices WHERE vendor_id = $1 AND LOWER(TRIM(invoice_no)) = LOWER(TRIM($2)) LIMIT 1`,
        [vendorId, invoiceNo]
      );
      if (dupCheck.rows.length > 0) {
        return {
          status: 409 as const,
          body: { error: `Duplicate supplier invoice '${invoiceNo}' already recorded for ${vendorName}.` },
        };
      }

      let poNumber = String(body.po_number || "").trim();
      let financeOrderId = String(body.finance_order_id || "").trim() || null;
      if (poId) {
        const poRes = await client.query(`SELECT id, po_number, total, finance_order_id FROM purchase_orders WHERE id = $1 FOR UPDATE`, [poId]);
        if (poRes.rows.length === 0) {
          return { status: 404 as const, body: { error: "Selected Purchase Order not found." } };
        }
        const po = poRes.rows[0];
        poNumber = poNumber || String(po.po_number || "");
        financeOrderId = financeOrderId || po.finance_order_id || null;
      }

      const id = `sbill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await client.query(
        `INSERT INTO supplier_invoices (
          id, invoice_no, po_id, po_number, finance_order_id, project_id, vendor_id, vendor_name, vendor_gstin,
          fy_code, invoice_date, due_date, purchase_category, items, subtotal, cgst_amount, sgst_amount, igst_amount,
          tax_amount, total_amount, itc_status, itc_eligible_amount, payment_status, three_way_match_status,
          attachment_url, attachment_name, notes, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,'Unpaid',$23,$24,$25,$26,$27)`,
        [
          id,
          invoiceNo,
          poId,
          poNumber,
          financeOrderId,
          body.project_id || null,
          vendorId,
          vendorName,
          vendorGstin,
          fyCode,
          invoiceDate,
          body.due_date || null,
          String(body.purchase_category || "Project Material Purchase"),
          JSON.stringify(Array.isArray(body.items) ? body.items : []),
          subtotal,
          cgst,
          sgst,
          igst,
          taxAmount,
          totalAmount,
          taxAmount > 0 ? "Recorded" : "Not Applicable",
          0,
          poId ? "PO Linked" : "Direct Purchase",
          body.attachment_url || null,
          body.attachment_name || null,
          String(body.notes || ""),
          auth.user.email,
        ]
      );

      // Update Purchase Order billing progress automatically from posted bills
      if (poId) {
        const billedRes = await client.query(
          `SELECT COALESCE(SUM(total_amount), 0)::numeric AS billed FROM supplier_invoices WHERE po_id = $1 AND status <> 'Cancelled'`,
          [poId]
        );
        const billedNow = Number(billedRes.rows[0]?.billed || 0);
        const poRow = await client.query(`SELECT total FROM purchase_orders WHERE id = $1`, [poId]);
        const poTotal = Number(poRow.rows[0]?.total || 0);
        const nextBillingStatus = billedNow <= 0 ? "Pending" : poTotal > 0 && billedNow + 1 >= poTotal ? "Fully Billed" : "Partially Billed";
        await client.query(
          `UPDATE purchase_orders SET billed_amount = $1, billing_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [billedNow, nextBillingStatus, poId]
        );
      }

      return { status: 200 as const, body: { success: true, id, invoice_no: invoiceNo } };
    });

    if (result.status !== 200) {
      return NextResponse.json(result.body, { status: result.status });
    }
    await logAudit(auth.user.userId, "SUPPLIER_BILL_RECORDED", { invoiceNo, vendorName, totalAmount, poId }, { actorName: auth.user.name, module: "procurement_bills", recordRef: invoiceNo, outcome: "SUCCESS" });
    return NextResponse.json(result.body);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to record supplier purchase bill." }, { status: 500 });
  }
}
