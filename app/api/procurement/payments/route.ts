import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode } from "@/lib/financial-year";
import {
  IdempotencyConflictError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import { assertPeriodOpen, postBalancedVoucher, roundMoney } from "@/lib/accounting-engine";
import { effectiveSupplierPaymentSql } from "@/lib/payment-aggregation";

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
      params.push(normalizeFYCode(fy));
      where.push(`sp.fy_code = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT sp.*, COALESCE(si.invoice_no, 'Advance / On Account') AS invoice_no,
              COALESCE(si.total_amount, 0) AS bill_total, fa.name AS account_name
       FROM supplier_payments sp
       LEFT JOIN supplier_invoices si ON si.id = sp.supplier_invoice_id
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
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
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
    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    if (action === "reverse") {
      const spId = String(body.payment_id || "").trim();
      if (!spId) return NextResponse.json({ error: "payment_id is required." }, { status: 400 });
      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idempotencyKey, "supplier_payment_reverse", auth.user.userId, { spId, reason: body.reason || "" });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };
        const curRes = await client.query(`SELECT * FROM supplier_payments WHERE id = $1 FOR UPDATE`, [spId]);
        const orig = curRes.rows[0];
        if (!orig) {
          return { status: 404 as const, body: { error: "Supplier payment not found." } };
        }
        if (orig.status !== "Posted") {
          return { status: 409 as const, body: { error: `Supplier payment has already been ${String(orig.status || "updated").toLowerCase()}.` } };
        }
        if (Boolean(orig.reversal_of_id) || String(orig.payment_type || "").trim().toLowerCase() === "reversal") {
          return { status: 409 as const, body: { error: "Cannot reverse a reversal entry." } };
        }
        const existingChild = await client.query(
          `SELECT id FROM supplier_payments WHERE reversal_of_id = $1 AND status IN ('Posted', 'Reversal') LIMIT 1`,
          [spId]
        );
        if (existingChild.rows.length > 0) {
          return { status: 409 as const, body: { error: "A linked reversal already exists for this supplier payment." } };
        }
        const revDate = getCurrentBusinessDate();
        const revFy = getFYFromDate(revDate);
        await assertPeriodOpen(client, revFy, revDate);
        const revId = `spay_rev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        await client.query(`UPDATE supplier_payments SET status = 'Reversed' WHERE id = $1`, [spId]);
        await client.query(`DELETE FROM supplier_payment_allocations WHERE payment_id = $1`, [spId]).catch(() => {});
        await client.query(
          `INSERT INTO supplier_payments (
            id, fy_code, supplier_invoice_id, vendor_id, vendor_name, payment_date, amount,
            payment_mode, payment_type, account_id, transaction_ref, notes, status, reversal_of_id, recorded_by, idempotency_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Reversal',$13,$14,$15)`,
          [
            revId,
            revFy,
            orig.supplier_invoice_id,
            orig.vendor_id,
            orig.vendor_name,
            revDate,
            -Math.abs(Number(orig.amount)),
            orig.payment_mode,
            orig.payment_type || "Bill Settlement",
            orig.account_id,
            orig.transaction_ref,
            body.reason || `Reversal of ${spId}`,
            spId,
            auth.user.email,
            idempotencyKey,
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

        await postBalancedVoucher(client, {
          companyId: "primary",
          entryDate: revDate,
          fyCode: revFy,
          voucherType: "Payment Reversal",
          voucherPrefix: "SPREV",
          referenceType: "supplier_payment_reversal",
          referenceId: revId,
          narration: `Supplier payment reversal (${orig.vendor_name})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: orig.payment_mode === "Cash" ? "coa_1000" : "coa_1010", debit: Math.abs(Number(orig.amount)) },
            { accountId: orig.payment_type === "Advance" ? "coa_1150" : "coa_2000", credit: Math.abs(Number(orig.amount)), partyType: "Vendor", partyId: orig.vendor_id || "", partyName: orig.vendor_name || "" },
          ],
        });

        let payStatus = "Reversed";
        if (orig.supplier_invoice_id) {
          const sumRes = await client.query(
            `SELECT COALESCE(SUM(${effectiveSupplierPaymentSql("sp", { includeTds: true })}), 0)::numeric AS paid FROM supplier_payments sp WHERE sp.supplier_invoice_id = $1`,
            [orig.supplier_invoice_id]
          );
          const paidNow = Math.max(0, Number(sumRes.rows[0]?.paid || 0));
          const invRow = await client.query(`SELECT total_amount FROM supplier_invoices WHERE id = $1`, [orig.supplier_invoice_id]);
          const billTot = Number(invRow.rows[0]?.total_amount || 0);
          payStatus = paidNow <= 0 ? "Unpaid" : paidNow + 1 >= billTot ? "Paid" : "Partially Paid";
          await client.query(
            `UPDATE supplier_invoices SET paid_amount = $1, payment_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [paidNow, payStatus, orig.supplier_invoice_id]
          );
        }
        const respBody = { success: true, reversal_id: revId, payment_status: payStatus };
        await saveIdempotencyResult(client, {
          key: idempotencyKey,
          scope: "supplier_payment_reverse",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: respBody,
        });
        return { status: 200 as const, body: respBody, replayed: false };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      if (!out.replayed) {
        await logAudit(auth.user.userId, "SUPPLIER_PAYMENT_REVERSED", { spId }, { actorName: auth.user.name, module: "procurement_payments", recordRef: spId, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body);
    }

    const supplierInvoiceId = String(body.supplier_invoice_id || "").trim() || null;
    const paymentType = String(body.payment_type || (supplierInvoiceId ? "Bill Settlement" : "Advance"));
    const amount = roundMoney(body.amount);
    const tdsAmount = roundMoney(Math.max(0, Number(body.tds_amount || 0)));
    if ((!supplierInvoiceId && paymentType !== "Advance") || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Valid purchase bill (or Advance type) and positive payment amount are required." }, { status: 400 });
    }
    const paymentDate =
      body.payment_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.payment_date))
        ? String(body.payment_date)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(paymentDate);
    const paymentMode = String(body.payment_mode || "Bank Transfer");
    const accountId = String(body.account_id || "acc_bank_main");

    const out = await withTransaction(async (client) => {
      await assertPeriodOpen(client, fyCode, paymentDate);
      const accCheck = await client.query(`SELECT id, account_type FROM finance_accounts WHERE id = $1 AND is_active = true LIMIT 1`, [accountId]);
      if (accCheck.rows.length === 0) {
        return { status: 400 as const, body: { error: `Selected Bank / Cash account (${accountId}) is invalid or inactive.` } };
      }

      const idem = await checkIdempotency(client, idempotencyKey, "supplier_payment_record", auth.user.userId, {
        supplierInvoiceId,
        paymentType,
        vendorId: body.vendor_id || null,
        amount,
        tdsAmount,
        paymentDate,
        accountId,
        ref: body.transaction_ref || "",
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      let inv: any = null;
      let alreadyPaid = 0;
      if (supplierInvoiceId) {
        const invRes = await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [supplierInvoiceId]);
        inv = invRes.rows[0];
        if (!inv) return { status: 404 as const, body: { error: "Supplier purchase bill not found." } };
        if (inv.status === "Cancelled") return { status: 400 as const, body: { error: "Cannot pay a cancelled supplier bill." } };
        const paidRes = await client.query(
          `SELECT COALESCE(SUM(${effectiveSupplierPaymentSql("sp", { includeTds: true })}), 0)::numeric AS paid FROM supplier_payments sp WHERE sp.supplier_invoice_id = $1`,
          [supplierInvoiceId]
        );
        alreadyPaid = Number(paidRes.rows[0]?.paid || 0);
        const billTotal = Number(inv.total_amount || 0);
        const outstanding = Math.max(0, roundMoney(billTotal - alreadyPaid));
        if (amount + tdsAmount > outstanding + 0.01) {
          return {
            status: 400 as const,
            body: { error: `Supplier settlement ₹${(amount + tdsAmount).toFixed(2)} exceeds outstanding payable ₹${outstanding.toFixed(2)}.` },
          };
        }
      }

      const vendorId = String(inv?.vendor_id || body.vendor_id || "");
      const vendorName = String(inv?.vendor_name || body.vendor_name || "Supplier");
      const id = `spay_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

      await client.query(
        `INSERT INTO supplier_payments (
          id, fy_code, supplier_invoice_id, vendor_id, vendor_name, payment_date, amount, tds_amount,
          unallocated_amount, payment_type, payment_mode, account_id, transaction_ref, attachment_url,
          attachment_name, notes, status, recorded_by, idempotency_key
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'Posted',$17,$18)`,
        [
          id,
          fyCode,
          supplierInvoiceId,
          vendorId,
          vendorName,
          paymentDate,
          amount,
          tdsAmount,
          supplierInvoiceId ? 0 : amount,
          paymentType,
          paymentMode,
          accountId,
          body.transaction_ref || "",
          body.attachment_url || null,
          body.attachment_name || null,
          String(body.notes || ""),
          auth.user.email,
          idempotencyKey,
        ]
      );

      if (supplierInvoiceId) {
        await client.query(
          `INSERT INTO supplier_payment_allocations (id, payment_id, supplier_invoice_id, allocated_amount, tds_amount, created_by)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [`spa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, id, supplierInvoiceId, amount, tdsAmount, auth.user.email]
        );
      }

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
          vendorName,
          inv ? `Payment against Bill ${inv.invoice_no}` : `Supplier Advance (${vendorName})`,
          amount,
          accountId,
          paymentMode,
          body.transaction_ref || inv?.invoice_no || "",
          id,
          inv?.finance_order_id || null,
          auth.user.email,
        ]
      );

      await postBalancedVoucher(client, {
        companyId: "primary",
        entryDate: paymentDate,
        fyCode,
        voucherType: "Payment",
        voucherPrefix: "SP",
        referenceType: "supplier_payment",
        referenceId: id,
        narration: inv ? `Payment against Bill ${inv.invoice_no} (${vendorName})` : `Supplier Advance (${vendorName})`,
        createdBy: auth.user.email,
        lines: [
          { accountId: paymentType === "Advance" ? "coa_1150" : "coa_2000", debit: roundMoney(amount + tdsAmount), partyType: "Vendor", partyId: vendorId, partyName: vendorName },
          { accountId: accCheck.rows[0].account_type === "Cash" ? "coa_1000" : "coa_1010", credit: amount },
          ...(tdsAmount > 0 ? [{ accountId: "coa_2300", credit: tdsAmount, lineNarration: "TDS deducted on supplier payment" }] : []),
        ],
      });

      let nextStatus = "Advance Posted";
      let newPaid = 0;
      if (inv && supplierInvoiceId) {
        newPaid = roundMoney(alreadyPaid + amount + tdsAmount);
        const billTotal = Number(inv.total_amount || 0);
        nextStatus = newPaid + 1 >= billTotal ? "Paid" : "Partially Paid";
        await client.query(
          `UPDATE supplier_invoices SET paid_amount = $1, payment_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [newPaid, nextStatus, supplierInvoiceId]
        );
      }

      const respBody = { success: true, id, payment_status: nextStatus, paid_amount: newPaid };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "supplier_payment_record",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });
      return { status: 200 as const, body: respBody, replayed: false };
    });

    if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
    if (!out.replayed) {
      await logAudit(auth.user.userId, "SUPPLIER_PAYMENT_RECORDED", { supplierInvoiceId, paymentType, amount }, { actorName: auth.user.name, module: "procurement_payments", recordRef: supplierInvoiceId || out.body.id, outcome: "SUCCESS" });
    }
    return NextResponse.json(out.body);
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Failed to record supplier payment.");
    return NextResponse.json({ error: msg }, { status: msg.startsWith("PERIOD_LOCKED") ? 423 : 500 });
  }
}
