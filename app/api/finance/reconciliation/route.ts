import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { canAccessFinance, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { withTransaction } from "@/lib/db-integrity";
import { GSTIN_REGEX } from "@/lib/company-profiles";
import { detectIntraStateOrNull, normalizePlaceOfSupplyLabel } from "@/lib/gst-state";
import { assertAndRegisterTaxInvoice } from "@/lib/company-profiles-server";
import { getFYFromDate, toIsoDate } from "@/lib/financial-year";
import { formatReadableReconReason } from "@/lib/reports-hub";
import { effectiveCustomerPaymentFilterSql, effectiveCustomerPaymentSql } from "@/lib/payment-aggregation";

export const dynamic = "force-dynamic";

function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function canApproveReconciliation(user: any): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "finance.ledger_post") ||
    hasPermission(user, "tax_invoice.create") ||
    hasPermission(user, "finance.orders")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessFinance(auth.user) && !hasPermission(auth.user, "reports.confidential")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const [invRes, payRes, undatedPayRes, compRes] = await Promise.all([
      query(
        `SELECT ci.*,
                fo.order_no, fo.order_date::text AS order_date, fo.basic_value AS order_basic_value,
                fo.gst_rate AS order_gst_rate, fo.gst_amount AS order_gst_amount, fo.total_order_value,
                fo.tax_invoice_number AS order_ti_no, fo.tax_invoice_date::text AS order_ti_date,
                fo.tax_invoice_amount AS order_ti_amount, fo.billing_status AS order_billing_status,
                fo.place_of_supply AS order_pos, fo.customer_gstin AS order_gstin,
                q.quotation_no AS linked_quote_no, q.tax_invoice_number AS quote_ti_no,
                q.total AS quote_total, q.subtotal AS quote_subtotal, q.tax_amount AS quote_tax
         FROM customer_invoices ci
         LEFT JOIN finance_orders fo ON fo.id = ci.order_id
         LEFT JOIN quotes q ON (q.id = ci.quotation_id OR (ci.quotation_no IS NOT NULL AND ci.quotation_no <> '' AND q.quotation_no = ci.quotation_no))
         WHERE ci.status = 'Pending Reconciliation'
         ORDER BY ci.updated_at DESC, ci.id ASC`,
        []
      ),
      query(
        `SELECT order_id, COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid_total,
                COUNT(*) FILTER (WHERE ${effectiveCustomerPaymentFilterSql("fcp")})::int AS posted_count
         FROM finance_customer_payments fcp
         GROUP BY order_id`,
        []
      ),
      query(
        `SELECT fcp.id, fcp.order_id, fo.order_no, fo.client_name, fcp.fy_code, fcp.amount, fcp.payment_mode, fcp.payment_type, fcp.transaction_ref, COALESCE(fcp.notes, '') AS remarks
         FROM finance_customer_payments fcp
         JOIN finance_orders fo ON fo.id = fcp.order_id
         WHERE ${effectiveCustomerPaymentFilterSql("fcp")} AND fcp.payment_date IS NULL
         ORDER BY fo.order_no ASC, fcp.id ASC`,
        []
      ),
      query(
        `SELECT id, name, prefix, gstin, state FROM company_profiles ORDER BY is_default DESC, id ASC`,
        []
      ).catch(() => null),
    ]);

    const paidByOrder = new Map<string, { paidTotal: number; postedCount: number }>();
    for (const r of payRes?.rows || []) {
      paidByOrder.set(String(r.order_id), {
        paidTotal: Number(r.paid_total || 0),
        postedCount: Number(r.posted_count || 0),
      });
    }

    const companyRows = compRes?.rows || [];
    const defaultComp = companyRows[0] || { id: "primary", gstin: "", state: "" };

    const issues = (invRes?.rows || []).map((r) => {
      const ordPaid = paidByOrder.get(String(r.order_id || "")) || { paidTotal: 0, postedCount: 0 };
      const comp = companyRows.find((c: any) => c.id === r.company_id) || defaultComp;
      const missingFields: string[] = [];
      const invNo = String(r.invoice_no || "").trim();
      if (!invNo || invNo === "-") missingFields.push("invoice_no");
      if (!r.invoice_date) missingFields.push("invoice_date");
      const normPos = normalizePlaceOfSupplyLabel(r.place_of_supply || r.order_pos, r.customer_gstin || r.order_gstin);
      if (!normPos) missingFields.push("place_of_supply");
      if (Number(r.total_amount || 0) <= 0) missingFields.push("total_amount");
      const cgst = Number(r.cgst_amount || 0);
      const sgst = Number(r.sgst_amount || 0);
      const igst = Number(r.igst_amount || 0);
      const tax = Number(r.tax_amount || 0);
      if (tax > 0 && Math.abs(cgst + sgst + igst - tax) > 0.5) {
        missingFields.push("gst_split");
      }

      const compIntra = detectIntraStateOrNull(normPos, r.customer_gstin, comp.gstin, comp.state);
      const taxable = Number(r.taxable_value || 0);

      let suggestedAction = "Review missing statutory fields against your Tax Invoice PDF / GSTR-1 record and confirm exact values before finalizing.";
      if (String(r.reconciliation_reason || "").includes("Duplicate")) {
        suggestedAction = "Assign the exact unique statutory Tax Invoice number and date from the issued invoice copy.";
      } else if (missingFields.length === 1 && missingFields[0] === "gst_split" && compIntra !== null) {
        suggestedAction = `Confirm normalized Place of Supply (${normPos}) and ${compIntra ? "CGST+SGST" : "IGST"} split, then approve finalization.`;
      }

      return {
        id: String(r.id),
        orderId: r.order_id ? String(r.order_id) : null,
        orderNo: String(r.order_no || "-"),
        companyId: String(r.company_id || "primary"),
        companyGstin: String(comp.gstin || ""),
        companyState: String(comp.state || ""),
        clientName: String(r.client_name || ""),
        invoiceNo: invNo,
        invoiceDate: toIsoDate(r.invoice_date),
        fyCode: String(r.fy_code || ""),
        gstRegistrationType: String(r.gst_registration_type || "B2C"),
        customerGstin: String(r.customer_gstin || ""),
        placeOfSupply: String(r.place_of_supply || ""),
        normalizedPlaceOfSupply: normPos || "",
        isIntraState: compIntra,
        taxableValue: taxable,
        cgstAmount: cgst,
        sgstAmount: sgst,
        igstAmount: igst,
        taxAmount: tax,
        totalAmount: Number(r.total_amount || 0),
        reconciliationReason: formatReadableReconReason(r.reconciliation_reason),
        notes: String(r.notes || ""),
        missingFields,
        suggestedAction,
        evidence: {
          orderDate: r.order_date ? toIsoDate(r.order_date) : null,
          orderBasicValue: Number(r.order_basic_value || 0),
          orderGstRate: Number(r.order_gst_rate || 0),
          orderGstAmount: Number(r.order_gst_amount || 0),
          orderTotalValue: Number(r.total_order_value || 0),
          orderPaidTotal: ordPaid.paidTotal,
          orderPaidCount: ordPaid.postedCount,
          linkedQuotationNo: r.linked_quote_no || null,
          quoteTaxInvoiceNo: r.quote_ti_no || null,
          quoteTotal: r.quote_total !== null && r.quote_total !== undefined ? Number(r.quote_total) : null,
        },
      };
    });

    const undatedPayments = (undatedPayRes?.rows || []).map((p) => ({
      id: String(p.id),
      orderId: String(p.order_id),
      orderNo: String(p.order_no || ""),
      clientName: String(p.client_name || ""),
      fyCode: String(p.fy_code || ""),
      amount: Number(p.amount || 0),
      paymentMode: String(p.payment_mode || ""),
      paymentType: String(p.payment_type || ""),
      transactionRef: String(p.transaction_ref || ""),
      remarks: String(p.remarks || ""),
    }));

    return NextResponse.json({
      canApprove: canApproveReconciliation(auth.user),
      invoiceIssues: issues,
      undatedPayments,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load reconciliation items." }, { status: 500 });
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
  if (!canApproveReconciliation(auth.user)) {
    return NextResponse.json(
      { error: "Only authorized Finance/Admin approvers may finalize or alter historical reconciliation records.", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  try {
    await initDb();
    const body = await req.json();
    const action = String(body?.action || "").trim();

    if (action === "update_payment_date") {
      const paymentId = String(body?.paymentId || "").trim();
      const paymentDate = String(body?.paymentDate || "").trim();
      if (!paymentId || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
        return NextResponse.json({ error: "Valid paymentId and ISO paymentDate (YYYY-MM-DD) are required." }, { status: 400 });
      }
      const existingRes = await query(`SELECT id, order_id, payment_date::text AS payment_date, fy_code, amount FROM finance_customer_payments WHERE id = $1`, [paymentId]);
      const existing = existingRes?.rows?.[0];
      if (!existing) {
        return NextResponse.json({ error: "Payment record not found." }, { status: 404 });
      }
      const derivedFy = getFYFromDate(paymentDate);
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE finance_customer_payments
           SET payment_date = $1::date, fy_code = $2, date_missing_flag = false, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [paymentDate, derivedFy, paymentId]
        );
        await client.query(
          `UPDATE finance_transactions
           SET tx_date = $1::date, fy_code = $2
           WHERE source_type = 'customer_payment' AND source_record_id = $3`,
          [paymentDate, derivedFy, paymentId]
        );
      });
      await logAudit(
        auth.user.userId,
        "HISTORICAL_PAYMENT_DATE_CONFIRMED",
        { entity: "finance_customer_payment", paymentId, previousDate: existing.payment_date, newDate: paymentDate, fy: derivedFy },
        { actorName: auth.user.name, module: "FINANCE_RECONCILIATION", recordRef: paymentId, outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true, paymentId, paymentDate, fyCode: derivedFy });
    }

    const invoiceId = String(body?.invoiceId || "").trim();
    if (!invoiceId) {
      return NextResponse.json({ error: "invoiceId is required." }, { status: 400 });
    }

    const existingInvRes = await query(`SELECT * FROM customer_invoices WHERE id = $1 LIMIT 1`, [invoiceId]);
    const existingInv = existingInvRes?.rows?.[0];
    if (!existingInv) {
      return NextResponse.json({ error: "Invoice record not found." }, { status: 404 });
    }

    if (action === "flag_invoice_note") {
      const note = String(body?.note || "").trim();
      await query(
        `UPDATE customer_invoices SET notes = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [note, invoiceId]
      );
      await logAudit(
        auth.user.userId,
        "RECONCILIATION_NOTE_UPDATED",
        { entity: "customer_invoice", invoiceId, note },
        { actorName: auth.user.name, module: "FINANCE_RECONCILIATION", recordRef: invoiceId, outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true, invoiceId });
    }

    if (action === "mark_never_issued") {
      const resolutionNote = String(body?.note || "Owner confirmed historical Tax Invoice was never issued").trim();
      await withTransaction(async (client) => {
        const updatedNotes = [existingInv.notes, `Excluded (Never Issued) by ${auth.user.name}: ${resolutionNote}`]
          .filter(Boolean)
          .join(" | ");
        await client.query(
          `UPDATE customer_invoices
           SET status = 'Never Issued',
               needs_reconciliation = false,
               reconciliation_reason = NULL,
               notes = $1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [updatedNotes, invoiceId]
        );
        if (existingInv.order_id) {
          const sumRes = await client.query(
            `SELECT
               COALESCE(SUM(CASE
                 WHEN status='Finalized' AND invoice_type IN ('Tax Invoice','Debit Note') THEN total_amount
                 WHEN status='Finalized' AND invoice_type='Credit Note' THEN -total_amount
                 ELSE 0
               END), 0)::numeric AS invoiced_total,
               COUNT(*) FILTER (WHERE status='Pending Reconciliation')::int AS pending_recon_count
             FROM customer_invoices WHERE order_id = $1`,
            [existingInv.order_id]
          );
          const ordRes = await client.query(`SELECT total_order_value FROM finance_orders WHERE id = $1`, [existingInv.order_id]);
          const ordTotal = Number(ordRes.rows[0]?.total_order_value || 0);
          const invoicedTotal = Number(sumRes.rows[0]?.invoiced_total || 0);
          const pendCount = Number(sumRes.rows[0]?.pending_recon_count || 0);
          const billingStatus =
            invoicedTotal <= 0
              ? "Not Invoiced"
              : ordTotal > 0 && invoicedTotal + 1 < ordTotal
              ? "Partially Invoiced"
              : "Fully Invoiced";
          await client.query(
            `UPDATE finance_orders
             SET invoiced_amount = $1,
                 billing_status = $2,
                 reconciliation_flag = $3,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $4`,
            [invoicedTotal, billingStatus, pendCount > 0, existingInv.order_id]
          );
        }
      });
      await logAudit(
        auth.user.userId,
        "HISTORICAL_INVOICE_MARKED_NEVER_ISSUED",
        { entity: "customer_invoice", invoiceId, invoiceNo: existingInv.invoice_no, orderId: existingInv.order_id, note: resolutionNote },
        { actorName: auth.user.name, module: "FINANCE_RECONCILIATION", recordRef: String(existingInv.invoice_no || invoiceId), outcome: "SUCCESS" }
      );
      return NextResponse.json({ success: true, invoiceId, status: "Never Issued" });
    }

    if (action !== "approve_finalize_invoice") {
      return NextResponse.json({ error: "Unsupported reconciliation action." }, { status: 400 });
    }

    const upd = body?.updatedFields || {};
    const invoiceNo = String(upd.invoice_no ?? existingInv.invoice_no ?? "").trim();
    const invoiceDate = String(upd.invoice_date ?? toIsoDate(existingInv.invoice_date)).trim();
    const gstRegType = String(upd.gst_registration_type ?? existingInv.gst_registration_type ?? "B2C").toUpperCase() === "B2B" ? "B2B" : "B2C";
    const customerGstin = String(upd.customer_gstin ?? existingInv.customer_gstin ?? "").trim().toUpperCase();
    const normPos = normalizePlaceOfSupplyLabel(upd.place_of_supply ?? existingInv.place_of_supply, customerGstin);

    const taxableValue = round2(Number(upd.taxable_value ?? existingInv.taxable_value ?? 0));
    const cgstAmount = round2(Number(upd.cgst_amount ?? existingInv.cgst_amount ?? 0));
    const sgstAmount = round2(Number(upd.sgst_amount ?? existingInv.sgst_amount ?? 0));
    const igstAmount = round2(Number(upd.igst_amount ?? existingInv.igst_amount ?? 0));
    const taxAmount = round2(cgstAmount + sgstAmount + igstAmount);
    const totalAmount = round2(Number(upd.total_amount ?? round2(taxableValue + taxAmount)));

    const validationErrors: string[] = [];
    if (!invoiceNo || invoiceNo === "-" || invoiceNo.length > 16 || !/^[A-Za-z0-9/-]+$/.test(invoiceNo)) {
      validationErrors.push("Invoice Number must be a valid statutory GST invoice number (1-16 alphanumeric, '/', '-' characters, not '-').");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
      validationErrors.push("Valid Invoice Date (YYYY-MM-DD) is required.");
    }
    if (!normPos) {
      validationErrors.push("Valid Indian GST Place of Supply (State code/name) is required.");
    }
    if (gstRegType === "B2B" && !GSTIN_REGEX.test(customerGstin)) {
      validationErrors.push("Valid 15-character Customer GSTIN is required for B2B invoices.");
    }
    if (taxableValue < 0 || totalAmount <= 0) {
      validationErrors.push("Total invoice amount must be greater than zero.");
    }
    if (Math.abs(round2(taxableValue + taxAmount) - totalAmount) > 1.0) {
      validationErrors.push(`Taxable (${taxableValue}) + GST (${taxAmount}) must match Total Amount (${totalAmount}).`);
    }

    const compRes = await query(`SELECT id, gstin, state FROM company_profiles WHERE id = $1 LIMIT 1`, [existingInv.company_id || "primary"]).catch(() => null);
    const comp = compRes?.rows?.[0] || { id: "primary", gstin: "", state: "" };
    const isIntra = detectIntraStateOrNull(normPos, customerGstin, comp.gstin, comp.state);
    if (taxAmount > 0) {
      if (isIntra === true && (igstAmount > 0.01 || Math.abs(cgstAmount - sgstAmount) > 0.5)) {
        validationErrors.push("Intra-state invoice must split GST evenly between CGST and SGST with IGST = 0.");
      }
      if (isIntra === false && (cgstAmount > 0.01 || sgstAmount > 0.01 || Math.abs(igstAmount - taxAmount) > 0.5)) {
        validationErrors.push("Inter-state invoice must record full GST under IGST with CGST = 0 and SGST = 0.");
      }
    }

    if (validationErrors.length > 0) {
      return NextResponse.json({ error: validationErrors[0], validationErrors }, { status: 400 });
    }

    const fyCode = getFYFromDate(invoiceDate);

    await withTransaction(async (client) => {
      const { assertPeriodOpen, buildSalesInvoiceVoucherLines, postBalancedVoucher } = await import("@/lib/accounting-engine");
      await assertPeriodOpen(client, invoiceDate);
      await assertAndRegisterTaxInvoice(client, {
        quoteId: existingInv.order_id || existingInv.id,
        gstin: String(comp.gstin || ""),
        dateStr: invoiceDate,
        invoiceNo,
        companyId: String(existingInv.company_id || "primary"),
      });

      const resolvedNote = String(upd.resolution_note || "").trim();
      const updatedNotes = resolvedNote
        ? [existingInv.notes, `Reconciled by ${auth.user.name}: ${resolvedNote}`].filter(Boolean).join(" | ")
        : existingInv.notes;

      await client.query(
        `UPDATE customer_invoices
         SET invoice_no = $1,
             invoice_date = $2::date,
             fy_code = $3,
             gst_registration_type = $4,
             customer_gstin = $5,
             place_of_supply = $6,
             taxable_value = $7,
             cgst_amount = $8,
             sgst_amount = $9,
             igst_amount = $10,
             tax_amount = $11,
             total_amount = $12,
             status = 'Finalized',
             needs_reconciliation = false,
             reconciliation_reason = NULL,
             notes = $13,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $14`,
        [
          invoiceNo,
          invoiceDate,
          fyCode,
          gstRegType,
          customerGstin,
          normPos,
          taxableValue,
          cgstAmount,
          sgstAmount,
          igstAmount,
          taxAmount,
          totalAmount,
          updatedNotes || "",
          invoiceId,
        ]
      );

      await postBalancedVoucher(client, {
        entryDate: invoiceDate,
        voucherType: String(existingInv.invoice_type || "Tax Invoice"),
        narration: `Reconciled ${existingInv.invoice_type || "Tax Invoice"} ${invoiceNo} — ${existingInv.client_name || ""}`,
        referenceType: "customer_invoice",
        referenceId: invoiceId,
        companyId: String(existingInv.company_id || "primary"),
        createdBy: auth.user.email,
        lines: buildSalesInvoiceVoucherLines({
          invoiceType: String(existingInv.invoice_type || "Tax Invoice"),
          clientId: existingInv.client_id,
          clientName: String(existingInv.client_name || "Customer"),
          taxableValue,
          taxAmount,
          totalAmount,
          roundOff: Number(existingInv.round_off || 0),
        }),
      });

      if (existingInv.order_id) {
        const sumRes = await client.query(
          `SELECT
             COALESCE(SUM(CASE
               WHEN status='Finalized' AND invoice_type IN ('Tax Invoice','Debit Note') THEN total_amount
               WHEN status='Finalized' AND invoice_type='Credit Note' THEN -total_amount
               ELSE 0
             END), 0)::numeric AS invoiced_total,
             COUNT(*) FILTER (WHERE status='Pending Reconciliation')::int AS pending_recon_count,
             MAX(CASE WHEN status='Finalized' AND invoice_type='Tax Invoice' THEN invoice_no END) AS latest_ti_no,
             MAX(CASE WHEN status='Finalized' AND invoice_type='Tax Invoice' THEN invoice_date::text END) AS latest_ti_date
           FROM customer_invoices
           WHERE order_id = $1`,
          [existingInv.order_id]
        );
        const ordRes = await client.query(`SELECT total_order_value FROM finance_orders WHERE id = $1`, [existingInv.order_id]);
        const ordTotal = Number(ordRes.rows[0]?.total_order_value || 0);
        const invoicedTotal = Number(sumRes.rows[0]?.invoiced_total || 0);
        const pendCount = Number(sumRes.rows[0]?.pending_recon_count || 0);
        const billingStatus =
          invoicedTotal <= 0
            ? "Not Invoiced"
            : ordTotal > 0 && invoicedTotal + 1 < ordTotal
            ? "Partially Invoiced"
            : "Fully Invoiced";

        await client.query(
          `UPDATE finance_orders
           SET invoiced_amount = $1,
               billing_status = $2,
               tax_invoice_number = COALESCE($3, tax_invoice_number),
               tax_invoice_date = COALESCE($4::date, tax_invoice_date),
               place_of_supply = $5,
               reconciliation_flag = $6,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $7`,
          [
            invoicedTotal,
            billingStatus,
            sumRes.rows[0]?.latest_ti_no || invoiceNo,
            sumRes.rows[0]?.latest_ti_date || invoiceDate,
            normPos,
            pendCount > 0,
            existingInv.order_id,
          ]
        );
      }
    });

    await logAudit(
      auth.user.userId,
      "FINANCE_RECONCILIATION_APPROVED",
      {
        entity: "customer_invoice",
        invoiceId,
        before: {
          invoice_no: existingInv.invoice_no,
          invoice_date: existingInv.invoice_date,
          place_of_supply: existingInv.place_of_supply,
          total_amount: existingInv.total_amount,
          status: existingInv.status,
        },
        after: {
          invoice_no: invoiceNo,
          invoice_date: invoiceDate,
          place_of_supply: normPos,
          total_amount: totalAmount,
          status: "Finalized",
        },
      },
      { actorName: auth.user.name, module: "FINANCE_RECONCILIATION", recordRef: invoiceNo, outcome: "SUCCESS" }
    );

    return NextResponse.json({ success: true, invoiceId, status: "Finalized", invoiceNo, totalAmount });
  } catch (err: any) {
    const msg = String(err?.message || "Failed to update reconciliation record.");
    const status = /duplicate|gst|unique|already exists/i.test(msg) ? 409 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
