import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit, logFinancialAudit } from "@/lib/auth";
import { normalizeRole } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYDateRange, getFYFromDate, normalizeFYCode } from "@/lib/financial-year";
import { allocateEntityNumber, assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import {
  IdempotencyConflictError,
  TxHttpError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import { assertPeriodOpen, postBalancedVoucher, resolveAccountCoaId, roundMoney } from "@/lib/accounting-engine";
import { effectiveCustomerPaymentSql } from "@/lib/payment-aggregation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "finance.payments" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const tbl = await query(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='finance_customer_payments'`, []);
    if (!tbl || tbl.rows.length === 0) return NextResponse.json({ items: [], tableMissing: true });

    const fy = req.nextUrl.searchParams.get("fy") || "ALL";
    const orderId = req.nextUrl.searchParams.get("orderId") || "";
    const where: string[] = [];
    const params: any[] = [];

    const range = fy === "ALL" ? null : getFYDateRange(normalizeFYCode(fy));
    if (range) {
      params.push(range.startDate, range.endDate, range.fy);
      where.push(`(fcp.fy_code = $${params.length} OR (fcp.payment_date >= $${params.length - 2} AND fcp.payment_date <= $${params.length - 1}))`);
    }
    if (orderId) {
      params.push(orderId);
      where.push(`fcp.order_id = $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT fcp.*, fo.order_no, COALESCE(fo.client_name, fcp.client_id, 'Customer Advance') AS client_name,
              fo.project_name, fo.total_order_value, fa.name AS account_name
       FROM finance_customer_payments fcp
       LEFT JOIN finance_orders fo ON fo.id = fcp.order_id
       LEFT JOIN finance_accounts fa ON fa.id = fcp.account_id
       ${whereSql}
       ORDER BY fcp.payment_date DESC NULLS LAST, fcp.created_at DESC
       LIMIT 250`,
      params
    );
    const items = res?.rows || [];
    return NextResponse.json({ items, payments: items, tableMissing: false });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to load payments." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "finance.payments" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "record");
    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    if (action === "reverse") {
      if (
        normalizeRole(auth.user.role) !== "Admin" &&
        String(auth.user.roleSlug || "").toLowerCase() !== "admin"
      ) {
        await logAudit(
          auth.user.userId,
          "PAYMENT_DELETE_DENIED",
          { paymentId: body.payment_id || null, reason: "Admin role required" },
          { actorName: auth.user.name, module: "finance_payments", outcome: "DENIED" }
        ).catch(() => {});
        return NextResponse.json(
          { error: "Forbidden: Only Administrators can delete/reverse posted customer payments." },
          { status: 403 }
        );
      }
      const payId = String(body.payment_id || "").trim();
      const txResult = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idempotencyKey, "finance_payment_reverse", auth.user.userId, {
          action,
          payId,
          reason: body.reason || null,
        });
        if (idem.replay) {
          return { status: idem.status, body: idem.body, replayed: true };
        }

        const origRes = await client.query(
          `SELECT * FROM finance_customer_payments WHERE id = $1 FOR UPDATE`,
          [payId]
        );
        const orig = origRes.rows[0];
        if (!orig) {
          return { status: 404, body: { error: "Payment not found." } };
        }
        if (orig.status !== "Posted") {
          return { status: 409, body: { error: `Payment has already been ${String(orig.status || "updated").toLowerCase()}.` } };
        }
        if (Boolean(orig.reversal_of_id) || String(orig.payment_type || "").trim().toLowerCase() === "reversal") {
          return { status: 409, body: { error: "Cannot reverse a reversal entry." } };
        }
        const existingRev = await client.query(
          `SELECT id FROM finance_customer_payments WHERE reversal_of_id = $1 AND status IN ('Posted', 'Reversal') LIMIT 1`,
          [payId]
        );
        if (existingRev.rows.length > 0) {
          return { status: 409, body: { error: "A linked reversal already exists for this payment." } };
        }
        const revDate = getCurrentBusinessDate();
        const revFy = getFYFromDate(revDate);
        await assertPeriodOpen(client, orig.fy_code, orig.payment_date);
        await assertPeriodOpen(client, revFy, revDate);
        const revId = `fpay_rev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        const origTds = roundMoney(orig.tds_amount || 0);
        const origAmt = Math.abs(Number(orig.amount));
        await client.query(`UPDATE finance_customer_payments SET status = 'Reversed' WHERE id = $1`, [payId]);
        const allocsRes = await client.query(
          `SELECT invoice_id, allocated_amount FROM customer_payment_allocations WHERE payment_id = $1`,
          [payId]
        ).catch(() => ({ rows: [] }));
        for (const al of allocsRes.rows) {
          await client.query(
            `UPDATE customer_invoices SET paid_amount = GREATEST(0, COALESCE(paid_amount, 0) - $1), updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [Number(al.allocated_amount || 0), al.invoice_id]
          ).catch(() => {});
        }
        await client.query(`DELETE FROM customer_payment_allocations WHERE payment_id = $1`, [payId]).catch(() => {});
        await client.query(
          `INSERT INTO finance_customer_payments (
            id, order_id, client_id, payment_date, fy_code, amount, tds_amount, payment_type, payment_mode,
            account_id, transaction_ref, notes, status, reversal_of_id, recorded_by, idempotency_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Reversal',$8,$9,$10,$11,'Reversal',$12,$13,$14)`,
          [
            revId,
            orig.order_id,
            orig.client_id,
            revDate,
            revFy,
            -origAmt,
            origTds > 0 ? -origTds : 0,
            orig.payment_mode,
            orig.account_id || "acc_bank_main",
            orig.transaction_ref,
            body.reason || `Reversal of ${payId}`,
            payId,
            auth.user.email,
            idempotencyKey,
          ]
        );
        // Record offsetting negative transaction in finance_transactions so cash balance & registers reconcile
        const revSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
            id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
            account_id, payment_mode, reference_no, source_type, source_record_id, related_order_id, reversal_of_id, created_by
          ) VALUES ($1,$2,$3,$4,'Customer Receipt','Customer Payment Reversal',$5,$6,$7,$8,$9,$10,'customer_payment_reversal',$11,$12,$13,$14)`,
          [
            `ftx_rev_${revId}`,
            `TX-REV-${String(revSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            revDate,
            revFy,
            orig.client_id || "Customer",
            body.reason || `Reversal of payment ${payId}`,
            -origAmt,
            orig.account_id || "acc_bank_main",
            orig.payment_mode || "Bank Transfer",
            orig.transaction_ref || null,
            revId,
            orig.order_id,
            `ftx_pay_${payId}`,
            auth.user.email,
          ]
        );
        const revBankCoa = await resolveAccountCoaId(client, orig.account_id);
        await postBalancedVoucher(client, {
          companyId: "primary",
          entryDate: revDate,
          fyCode: revFy,
          voucherType: "Receipt Reversal",
          voucherPrefix: "RCREV",
          referenceType: "customer_payment_reversal",
          referenceId: revId,
          narration: `Customer receipt reversal for ${orig.voucher_no || payId}`,
          createdBy: auth.user.email,
          lines: [
            {
              accountId: orig.payment_type === "Advance" ? "coa_2200" : "coa_1100",
              debit: roundMoney(origAmt + origTds),
              partyType: "Customer",
              partyId: orig.client_id || "",
              partyName: orig.client_id || "Customer",
            },
            { accountId: revBankCoa, credit: origAmt },
            ...(origTds > 0 ? [{ accountId: "coa_1170", credit: origTds, lineNarration: "Reverse customer TDS receivable" }] : []),
          ],
        });
        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "CUSTOMER_PAYMENT_REVERSED",
          module: "finance_payments",
          recordRef: orig.voucher_no || payId,
          reason: body.reason || undefined,
          beforeData: { status: orig.status, amount: origAmt, tds_amount: origTds },
          afterData: { status: "Reversed", reversal_id: revId },
        });

        // Recompute independent payment_status on order & reopen follow-up if needed
        const balRes = await client.query(
          `SELECT fo.total_order_value, fo.payment_due_date,
                  COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid
           FROM finance_orders fo
           LEFT JOIN finance_customer_payments fcp ON fcp.order_id = fo.id
           WHERE fo.id = $1
           GROUP BY fo.id, fo.total_order_value, fo.payment_due_date`,
          [orig.order_id]
        );
        const ordTotal = Number(balRes.rows[0]?.total_order_value || 0);
        const paidNow = Number(balRes.rows[0]?.paid || 0);
        const nextPayStatus =
          paidNow <= 0
            ? "Unpaid"
            : paidNow > ordTotal + 1
            ? "Overpaid"
            : paidNow + 1 >= ordTotal && ordTotal > 0
            ? "Fully Paid"
            : "Partially Paid";
        await client.query(`UPDATE finance_orders SET payment_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [
          nextPayStatus,
          orig.order_id,
        ]);
        if (nextPayStatus !== "Fully Paid" && nextPayStatus !== "Overpaid") {
          await client.query(
            `UPDATE payment_followups
             SET status = CASE WHEN due_date IS NOT NULL AND due_date < CURRENT_DATE THEN 'Overdue' ELSE 'Due Today' END,
                 last_outcome = 'Reopened due to payment reversal',
                 updated_at = CURRENT_TIMESTAMP
             WHERE order_id = $1 AND status = 'Completed'`,
            [orig.order_id]
          ).catch(() => {});
        }
        const respBody = { success: true, reversal_id: revId, payment_status: nextPayStatus };
        await saveIdempotencyResult(client, {
          key: idempotencyKey,
          scope: "finance_payment_reverse",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: respBody,
        });
        return { status: 200, body: respBody, replayed: false, amount: orig.amount };
      });

      if (txResult.status !== 200) {
        return NextResponse.json(txResult.body, { status: txResult.status });
      }
      if (!txResult.replayed) {
        await logAudit(auth.user.userId, "PAYMENT_REVERSED", { payId, amount: txResult.amount }, { actorName: auth.user.name, module: "finance_payments", recordRef: payId, outcome: "SUCCESS" });
      }
      return NextResponse.json(txResult.body);
    }

    const orderId = String(body.order_id || body.orderId || "").trim() || null;
    const invoiceAllocations: Array<{ invoice_id: string; allocated_amount: number; tds_amount?: number }> = Array.isArray(body.invoice_allocations)
      ? body.invoice_allocations
      : [];
    const amount = roundMoney(body.amount);
    const tdsAmount = roundMoney(Math.max(0, Number(body.tds_amount ?? body.tds_deducted ?? 0)));
    const retentionAmount = roundMoney(Math.max(0, Number(body.retention_amount ?? 0)));
    if ((!orderId && !body.client_id && !body.client_name && invoiceAllocations.length === 0) || !Number.isFinite(amount) || amount === 0) {
      return NextResponse.json({ error: "Valid order/customer and non-zero amount are required." }, { status: 400 });
    }

    const rawDate = body.payment_date || body.paymentDate;
    const paymentDate =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(String(rawDate))
        ? String(rawDate)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(paymentDate);
    const payMode = String(body.payment_mode || body.paymentMode || "Bank Transfer");
    const accountId = String(body.account_id || body.accountId || "acc_bank_main");
    const txRef = body.transaction_ref || body.referenceNo || null;
    const payType = String(body.payment_type || body.paymentType || (orderId ? "Progress Payment" : "Advance"));
    const notes = body.notes ? String(body.notes).trim() : null;

    const txResult = await withTransaction(async (client) => {
      await assertPeriodOpen(client, fyCode, paymentDate);

      const accCheck = await client.query(`SELECT id, account_type FROM finance_accounts WHERE id = $1 AND is_active = true LIMIT 1`, [accountId]);
      if (accCheck.rows.length === 0) {
        return { status: 400 as const, body: { error: `Selected Bank / Cash account (${accountId}) is invalid or inactive.` } };
      }

      const idem = await checkIdempotency(client, idempotencyKey, "finance_payment", auth.user.userId, {
        orderId,
        amount,
        tdsAmount,
        paymentDate,
        payMode,
        accountId,
        txRef: txRef ? String(txRef).trim() : null,
        payType,
        notes,
        invoiceAllocations,
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      let order: any = null;
      if (orderId) {
        const oRes = await client.query(
          `SELECT id, order_no, client_id, client_name, total_order_value FROM finance_orders WHERE id = $1 FOR UPDATE`,
          [orderId]
        );
        order = oRes.rows[0];
        if (!order) {
          return { status: 404, body: { error: "Financial order not found." } };
        }
        if (amount > 0 && !body.allowOverpayment) {
          const paidRes = await client.query(
            `SELECT COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid FROM finance_customer_payments fcp WHERE fcp.order_id = $1`,
            [orderId]
          );
          const alreadyPaid = Number(paidRes.rows[0]?.paid || 0);
          const outstanding = Math.max(0, Number(order.total_order_value) - alreadyPaid);
          if (amount + tdsAmount > outstanding + 0.01) {
            return {
              status: 400,
              body: { error: `Payment ₹${(amount + tdsAmount).toFixed(2)} exceeds remaining order balance ₹${outstanding.toFixed(2)}.`, code: "OVERPAYMENT" },
            };
          }
        }
      }

      const totalAllocated = roundMoney(invoiceAllocations.reduce((s, a) => s + Number(a.allocated_amount || 0), 0));
      if (totalAllocated > amount + tdsAmount + 0.01) {
        return { status: 400, body: { error: "Allocated invoice sum cannot exceed payment total." } };
      }
      const unallocatedAmt = Math.max(0, roundMoney(amount + tdsAmount - totalAllocated));
      const partyName = String(order?.client_name || body.client_name || body.client_id || "Customer");
      const partyId = order?.client_id || body.client_id || null;

      const payId = `fpay_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      const resolvedCompanyId = String(order?.company_id || body.company_id || "primary").trim() || "primary";
      const { number: voucherNo } = await allocateEntityNumber(client, {
        companyId: resolvedCompanyId,
        entityType: amount < 0 ? "customer_refund" : "customer_receipt",
        prefix: amount < 0 ? "CRFD" : "RCP",
        dateStr: paymentDate,
        padWidth: 4,
      });
      await client.query(
        `INSERT INTO finance_customer_payments (
          id, order_id, invoice_id, client_id, payment_date, fy_code, amount, tds_amount, retention_amount, unallocated_amount,
          payment_type, payment_mode, account_id, transaction_ref, attachment_url, attachment_name, notes,
          status, recorded_by, idempotency_key, voucher_no
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'Posted',$18,$19,$20)`,
        [
          payId,
          orderId,
          invoiceAllocations[0]?.invoice_id || body.invoice_id || null,
          partyId,
          paymentDate,
          fyCode,
          amount,
          tdsAmount,
          retentionAmount,
          unallocatedAmt,
          payType,
          payMode,
          accountId,
          txRef ? String(txRef).trim() : null,
          String(body.attachment_url || ""),
          String(body.attachment_name || ""),
          notes,
          auth.user.email,
          idempotencyKey,
          voucherNo,
        ]
      );

      for (const alloc of invoiceAllocations) {
        const allocAmt = roundMoney(alloc.allocated_amount);
        if (!alloc.invoice_id || allocAmt <= 0) continue;
        const invLock = await client.query(
          `SELECT id, invoice_no, invoice_type, status, total_amount, COALESCE(paid_amount, 0) AS paid_amount
           FROM customer_invoices WHERE id = $1 FOR UPDATE`,
          [alloc.invoice_id]
        );
        const targetInv = invLock.rows[0];
        if (!targetInv) {
          throw new TxHttpError(404, { error: `Allocated invoice ${alloc.invoice_id} not found.` });
        }
        if (targetInv.status !== "Finalized" || targetInv.invoice_type === "Proforma Invoice") {
          throw new TxHttpError(400, { error: `Invoice ${targetInv.invoice_no} must be a Finalized Tax Invoice / Debit Note before allocating payment.` });
        }
        const remainingInv = Math.max(0, roundMoney(Number(targetInv.total_amount || 0) - Number(targetInv.paid_amount || 0)));
        if (allocAmt > remainingInv + 0.01) {
          throw new TxHttpError(409, { error: `Allocation ₹${allocAmt} exceeds remaining balance ₹${remainingInv} on ${targetInv.invoice_no}.` });
        }
        await client.query(
          `INSERT INTO customer_payment_allocations (id, payment_id, invoice_id, order_id, allocated_amount, tds_amount, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            `cpa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            payId,
            alloc.invoice_id,
            orderId,
            allocAmt,
            roundMoney(alloc.tds_amount || 0),
            auth.user.email,
          ]
        );
        await client.query(
          `UPDATE customer_invoices SET paid_amount = COALESCE(paid_amount, 0) + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [allocAmt, alloc.invoice_id]
        );
      }

      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
      await client.query(
        `INSERT INTO finance_transactions (
          id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
          account_id, payment_mode, reference_no, source_type, source_record_id, related_order_id, created_by, idempotency_key
        ) VALUES ($1,$2,$3,$4,'Customer Receipt','Customer Payment',$5,$6,$7,$8,$9,$10,'customer_payment',$11,$12,$13,$14)`,
        [
          `ftx_pay_${payId}`,
          `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
          paymentDate,
          fyCode,
          partyName,
          order ? `Receipt for ${order.order_no}` : `On-Account Customer Receipt (${partyName})`,
          amount,
          accountId,
          payMode,
          txRef ? String(txRef).trim() : null,
          payId,
          orderId,
          auth.user.email,
          idempotencyKey ? `${idempotencyKey}:tx` : null,
        ]
      );

      const bankCoa = await resolveAccountCoaId(client, accountId);
      const partyCoa = payType === "Advance" && invoiceAllocations.length === 0 ? "coa_2200" : "coa_1100";
      const absAmt = Math.abs(amount);
      await postBalancedVoucher(client, {
        companyId: resolvedCompanyId,
        entryDate: paymentDate,
        fyCode,
        voucherType: amount < 0 ? "Refund" : "Receipt",
        voucherPrefix: amount < 0 ? "RFND" : "RCPT",
        referenceType: "customer_payment",
        referenceId: payId,
        narration: `${amount < 0 ? "Refund to" : "Receipt from"} ${partyName}${order ? ` (${order.order_no})` : ""} [${voucherNo}]`,
        createdBy: auth.user.email,
        lines:
          amount < 0
            ? [
                { accountId: partyCoa, debit: roundMoney(absAmt + tdsAmount), partyType: "Customer", partyId: partyId || "", partyName },
                { accountId: bankCoa, credit: absAmt },
                ...(tdsAmount > 0 ? [{ accountId: "coa_1170", credit: tdsAmount, lineNarration: "Customer TDS adjustment" }] : []),
              ]
            : [
                { accountId: bankCoa, debit: amount },
                ...(tdsAmount > 0 ? [{ accountId: "coa_1170", debit: tdsAmount, lineNarration: "Customer TDS Receivable deducted" }] : []),
                { accountId: partyCoa, credit: roundMoney(amount + tdsAmount), partyType: "Customer", partyId: partyId || "", partyName },
              ],
      });

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: amount < 0 ? "CUSTOMER_REFUND_RECORDED" : "CUSTOMER_PAYMENT_RECORDED",
        module: "finance_payments",
        recordRef: voucherNo,
        afterData: { payId, voucherNo, orderId, amount, tdsAmount, unallocatedAmt, accountId, paymentDate },
      });

      const respBody: any = { success: true, id: payId, voucher_no: voucherNo, unallocated_amount: unallocatedAmt };
      if (orderId && order) {
        const balAfter = await client.query(
          `SELECT COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid
           FROM finance_customer_payments fcp WHERE fcp.order_id = $1`,
          [orderId]
        );
        const totalPaidNow = Number(balAfter.rows[0]?.paid || 0);
        const ordVal = Number(order.total_order_value || 0);
        const nextPayStatus =
          totalPaidNow <= 0
            ? "Unpaid"
            : totalPaidNow > ordVal + 1
            ? "Overpaid"
            : totalPaidNow + 1 >= ordVal && ordVal > 0
            ? "Fully Paid"
            : "Partially Paid";
        await client.query(`UPDATE finance_orders SET payment_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [
          nextPayStatus,
          orderId,
        ]);
        if (nextPayStatus === "Fully Paid" || nextPayStatus === "Overpaid") {
          await client.query(
            `UPDATE payment_followups
             SET status = 'Completed', last_outcome = 'Settled on payment receipt', updated_at = CURRENT_TIMESTAMP
             WHERE order_id = $1 AND status <> 'Completed'`,
            [orderId]
          ).catch(() => {});
        }
        respBody.payment_status = nextPayStatus;
      }
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "finance_payment",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });

      return { status: 200, body: respBody, replayed: false, orderNo: order?.order_no || partyName };
    });

    if (txResult.status !== 200) {
      return NextResponse.json(txResult.body, { status: txResult.status });
    }
    if (!txResult.replayed) {
      await logAudit(auth.user.userId, "PAYMENT_RECORDED", { orderNo: txResult.orderNo, amount, paymentDate }, { actorName: auth.user.name, module: "finance_payments", recordRef: txResult.orderNo, outcome: "SUCCESS" });
    }
    return NextResponse.json(txResult.body);
  } catch (err: any) {
    if (err instanceof TxHttpError) {
      return NextResponse.json(err.body, { status: err.status });
    }
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    console.error("Failed to record payment:", err);
    return NextResponse.json({ error: "Failed to record payment." }, { status: 500 });
  }
}
