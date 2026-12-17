import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { withTransaction } from "@/lib/db-integrity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "finance.payments") ||
    hasPermission(auth.user, "purchase_order.view_all") ||
    hasPermission(auth.user, "purchase_order.create");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const invoiceId = (req.nextUrl.searchParams.get("supplierInvoiceId") || "").trim();
    const fy = (req.nextUrl.searchParams.get("fy") || "ALL").trim();
    const where: string[] = [];
    const params: any[] = [];
    if (invoiceId) {
      params.push(invoiceId);
      where.push(`sp.supplier_invoice_id = $${params.length}`);
    }
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`sp.fy_code = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT sp.*, si.invoice_no, si.total_amount AS bill_total, fa.name AS account_name
       FROM supplier_payments sp
       JOIN supplier_invoices si ON si.id = sp.supplier_invoice_id
       LEFT JOIN finance_accounts fa ON fa.id = sp.account_id
       ${whereSql}
       ORDER BY sp.payment_date DESC, sp.created_at DESC
       LIMIT 250`,
      params
    );
    return NextResponse.json({ items: res?.rows || [] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load supplier payments." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canPay =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "finance.payments") ||
    hasPermission(auth.user, "purchase_order.create");
  if (!canPay) {
    return NextResponse.json({ error: "Forbidden: Supplier payment permission required." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "record");

    if (action === "reverse") {
      const spId = String(body.payment_id || "").trim();
      const out = await withTransaction(async (client) => {
        const curRes = await client.query(`SELECT * FROM supplier_payments WHERE id = $1 FOR UPDATE`, [spId]);
        const orig = curRes.rows[0];
        if (!orig || orig.status !== "Posted") {
          return { status: 404 as const, body: { error: "Supplier payment not found or already reversed." } };
        }
        const revDate = getCurrentBusinessDate();
        const revFy = getFYFromDate(revDate);
        const revId = `spay_rev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        await client.query(`UPDATE supplier_payments SET status = 'Reversed' WHERE id = $1`, [spId]);
        await client.query(
          `INSERT INTO supplier_payments (
            id, fy_code, supplier_invoice_id, vendor_id, vendor_name, payment_date, amount,
            payment_mode, account_id, transaction_ref, notes, status, reversal_of_id, recorded_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Reversal',$12,$13)`,
          [
            revId,
            revFy,
            orig.supplier_invoice_id,
            orig.vendor_id,
            orig.vendor_name,
            revDate,
            -Math.abs(Number(orig.amount)),
            orig.payment_mode,
            orig.account_id,
            orig.transaction_ref,
            body.reason || `Reversal of ${spId}`,
            spId,
            auth.user.email,
          ]
        );
        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
        await client.query(
          `INSERT INTO finance_transactions (
            id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
            account_id, payment_mode, reference_no, source_type, source_record_id, reversal_of_id, created_by
          ) VALUES ($1,$2,$3,$4,'Supplier Payment','Supplier Payment Reversal',$5,$6,$7,$8,$9,$10,'supplier_payment_reversal',$11,$12,$13)`,
          [
            `ftx_sprev_${revId}`,
            `TX-SPREV-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            revDate,
            revFy,
            orig.vendor_name,
            body.reason || `Supplier payment reversal ${spId}`,
            -Math.abs(Number(orig.amount)),
            orig.account_id || "acc_bank_main",
            orig.payment_mode,
            orig.transaction_ref || null,
            revId,
            `ftx_sp_${spId}`,
            auth.user.email,
          ]
        );
        const sumRes = await client.query(
          `SELECT COALESCE(SUM(CASE WHEN status='Posted' THEN amount ELSE 0 END), 0)::numeric AS paid FROM supplier_payments WHERE supplier_invoice_id = $1`,
          [orig.supplier_invoice_id]
        );
        const paidNow = Math.max(0, Number(sumRes.rows[0]?.paid || 0));
        const invRow = await client.query(`SELECT total_amount FROM supplier_invoices WHERE id = $1`, [orig.supplier_invoice_id]);
        const billTot = Number(invRow.rows[0]?.total_amount || 0);
        const payStatus = paidNow <= 0 ? "Unpaid" : paidNow + 1 >= billTot ? "Paid" : "Partially Paid";
        await client.query(
          `UPDATE supplier_invoices SET paid_amount = $1, payment_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [paidNow, payStatus, orig.supplier_invoice_id]
        );
        return { status: 200 as const, body: { success: true, reversal_id: revId, payment_status: payStatus } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      return NextResponse.json(out.body);
    }

    // Record Supplier Payment against Purchase Bill (Settles payable; NEVER creates duplicate expense)
    const supplierInvoiceId = String(body.supplier_invoice_id || "").trim();
    const amount = Number(body.amount);
    if (!supplierInvoiceId || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Valid purchase bill and positive payment amount are required." }, { status: 400 });
    }
    const paymentDate =
      body.payment_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.payment_date))
        ? String(body.payment_date)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(paymentDate);
    const paymentMode = String(body.payment_mode || "Bank Transfer");
    const accountId = String(body.account_id || "acc_bank_main");

    const out = await withTransaction(async (client) => {
      const invRes = await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [supplierInvoiceId]);
      const inv = invRes.rows[0];
      if (!inv) return { status: 404 as const, body: { error: "Supplier purchase bill not found." } };

      const paidRes = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN status='Posted' THEN amount ELSE 0 END), 0)::numeric AS paid FROM supplier_payments WHERE supplier_invoice_id = $1`,
        [supplierInvoiceId]
      );
      const alreadyPaid = Number(paidRes.rows[0]?.paid || 0);
      const billTotal = Number(inv.total_amount || 0);
      const outstanding = Math.max(0, billTotal - alreadyPaid);
      if (amount > outstanding + 0.01) {
        return {
          status: 400 as const,
          body: { error: `Supplier payment ₹${amount.toFixed(2)} exceeds outstanding payable ₹${outstanding.toFixed(2)}.` },
        };
      }

      const id = `spay_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      await client.query(
        `INSERT INTO supplier_payments (
          id, fy_code, supplier_invoice_id, vendor_id, vendor_name, payment_date, amount,
          payment_mode, account_id, transaction_ref, attachment_url, attachment_name, notes, status, recorded_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Posted',$14)`,
        [
          id,
          fyCode,
          supplierInvoiceId,
          inv.vendor_id,
          inv.vendor_name,
          paymentDate,
          amount,
          paymentMode,
          accountId,
          body.transaction_ref || "",
          body.attachment_url || null,
          body.attachment_name || null,
          String(body.notes || ""),
          auth.user.email,
        ]
      );

      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
      await client.query(
        `INSERT INTO finance_transactions (
          id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
          account_id, payment_mode, reference_no, source_type, source_record_id, related_order_id, created_by
        ) VALUES ($1,$2,$3,$4,'Supplier Payment','Supplier Payable Settlement',$5,$6,$7,$8,$9,$10,'supplier_payment',$11,$12,$13)`,
        [
          `ftx_sp_${id}`,
          `TX-SP-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
          paymentDate,
          fyCode,
          inv.vendor_name,
          `Payment against Bill ${inv.invoice_no}`,
          amount,
          accountId,
          paymentMode,
          body.transaction_ref || inv.invoice_no,
          id,
          inv.finance_order_id || null,
          auth.user.email,
        ]
      );

      const newPaid = alreadyPaid + amount;
      const nextStatus = newPaid + 1 >= billTotal ? "Paid" : "Partially Paid";
      await client.query(
        `UPDATE supplier_invoices SET paid_amount = $1, payment_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
        [newPaid, nextStatus, supplierInvoiceId]
      );

      return { status: 200 as const, body: { success: true, id, payment_status: nextStatus, paid_amount: newPaid } };
    });

    if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
    await logAudit(auth.user.userId, "SUPPLIER_PAYMENT_RECORDED", { supplierInvoiceId, amount }, { actorName: auth.user.name, module: "procurement_payments", recordRef: supplierInvoiceId, outcome: "SUCCESS" });
    return NextResponse.json(out.body);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to record supplier payment." }, { status: 500 });
  }
}
