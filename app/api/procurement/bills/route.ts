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
import { allocateEntityNumber, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { GSTIN_REGEX } from "@/lib/company-profiles";
import {
  assertPeriodOpen,
  buildSupplierBillVoucherLines,
  normalizePartyDocRef,
  postBalancedVoucher,
  roundMoney,
} from "@/lib/accounting-engine";
import { effectiveSupplierPaymentSql } from "@/lib/payment-aggregation";

export const dynamic = "force-dynamic";

function deterministicExtractBillFields(rawText: string) {
  const text = String(rawText || "");
  const gstinMatch = text.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/i);
  const invMatch = text.match(/(?:Invoice\s*(?:No|Number|#)|Bill\s*(?:No|Number))\s*[:\-]?\s*([A-Za-z0-9\/\-]{3,28})/i);
  const dateIsoMatch = text.match(/(?:Invoice\s*Date|Bill\s*Date|Date)\s*[:\-]?\s*(\d{2}[-\/]\d{2}[-\/]\d{4}|\d{4}[-\/]\d{2}[-\/]\d{2})/i);
  const numAfter = (re: RegExp) => {
    const m = text.match(re);
    if (!m) return null;
    const n = Number(String(m[1]).replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? roundMoney(n) : null;
  };
  let invoiceDate = "";
  if (dateIsoMatch?.[1]) {
    const raw = dateIsoMatch[1].replace(/\//g, "-");
    const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    invoiceDate = dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : raw;
  }
  const subtotal = numAfter(/(?:Taxable\s*Value|Sub\s*Total|Taxable\s*Amt)\s*[:\-]?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const cgst = numAfter(/CGST\s*(?:@\s*\d+%?)?\s*[:\-]?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const sgst = numAfter(/(?:SGST|UTGST)\s*(?:@\s*\d+%?)?\s*[:\-]?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const igst = numAfter(/IGST\s*(?:@\s*\d+%?)?\s*[:\-]?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const total = numAfter(/(?:Grand\s*Total|Total\s*Invoice\s*Value|Invoice\s*Total)\s*[:\-]?\s*(?:Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const hsnMatches = Array.from(new Set(Array.from(text.matchAll(/\bHSN\s*[:\-]?\s*(\d{4,8})\b/gi)).map((m) => m[1])));
  const extracted = {
    vendor_gstin: gstinMatch ? gstinMatch[1].toUpperCase() : "",
    invoice_no: invMatch ? invMatch[1].trim() : "",
    invoice_date: invoiceDate,
    subtotal,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    total_amount: total,
    hsn_codes: hsnMatches,
  };
  const missingFields = Object.entries({
    vendor_gstin: extracted.vendor_gstin,
    invoice_no: extracted.invoice_no,
    invoice_date: extracted.invoice_date,
    subtotal: extracted.subtotal,
    total_amount: extracted.total_amount,
  })
    .filter(([, v]) => v === "" || v === null)
    .map(([k]) => k);
  const confidence = Number(((5 - missingFields.length) / 5).toFixed(2));
  return { extracted, missingFields, confidence };
}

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
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

    const where: string[] = [];
    const params: any[] = [];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`si.company_id = ANY($${params.length}::text[])`);
    }
    if (fy && fy !== "ALL") {
      params.push(normalizeFYCode(fy));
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
    const [billsRes, posRes, notesRes] = await Promise.all([
      query(
        `SELECT si.*,
                COALESCE(sp.paid, si.paid_amount, 0)::numeric AS settled_amount,
                GREATEST(0, si.total_amount - COALESCE(sp.paid, si.paid_amount, 0))::numeric AS outstanding_amount
         FROM supplier_invoices si
         LEFT JOIN (
           SELECT supplier_invoice_id, COALESCE(SUM(${effectiveSupplierPaymentSql("sp", { includeTds: true })}), 0) AS paid
           FROM supplier_payments sp
           WHERE sp.supplier_invoice_id IS NOT NULL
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
      query(
        `SELECT * FROM purchase_returns ORDER BY created_at DESC LIMIT 100`,
        []
      ).catch(() => ({ rows: [] })),
    ]);
    return NextResponse.json({
      items: billsRes?.rows || [],
      approvedPos: posRes?.rows || [],
      debitNotes: notesRes?.rows || [],
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load purchase bills." }, { status: 500 });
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
    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    if (action === "extract_bill") {
      const rawText = String(body.rawText || "");
      const out = deterministicExtractBillFields(rawText);
      return NextResponse.json({ success: true, ...out });
    }

    if (action === "update_itc") {
      const id = String(body.id || "").trim();
      const itcStatus = String(body.itc_status || "Verified Eligible");
      const allowedItc = ["Recorded", "Not Applicable", "Pending Verification", "Verified Eligible", "Claimed", "Ineligible", "Reversed", "Reconciled"];
      if (!id || !allowedItc.includes(itcStatus)) {
        return NextResponse.json({ error: "Valid bill id and ITC status are required." }, { status: 400 });
      }
      const eligible = roundMoney(Math.max(0, Number(body.itc_eligible_amount ?? 0)));
      const claimed = roundMoney(Math.max(0, Number(body.itc_claimed_amount ?? 0)));
      if (claimed > eligible + 0.01) {
        return NextResponse.json({ error: "Claimed ITC cannot exceed Verified Eligible ITC." }, { status: 400 });
      }
      await withTransaction(async (client) => {
        const cur = await client.query(`SELECT id, fy_code, invoice_date FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [id]);
        if (cur.rows.length === 0) throw new Error("NOT_FOUND");
        await assertPeriodOpen(client, cur.rows[0].fy_code, cur.rows[0].invoice_date);
        await client.query(
          `UPDATE supplier_invoices SET itc_status = $1, itc_eligible_amount = $2, itc_claimed_amount = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
          [itcStatus, eligible, claimed, id]
        );
      });
      await logAudit(auth.user.userId, "SUPPLIER_BILL_ITC_UPDATED", { id, itcStatus, eligible, claimed }, { actorName: auth.user.name, module: "procurement_bills", recordRef: id, outcome: "SUCCESS" });
      return NextResponse.json({ success: true });
    }

    if (action === "cancel") {
      const id = String(body.id || "").trim();
      const reason = String(body.reason || "Cancelled").trim();
      if (!id) return NextResponse.json({ error: "Bill id is required." }, { status: 400 });
      const out = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [id]);
        const bill = cur.rows[0];
        if (!bill) return { status: 404 as const, body: { error: "Supplier bill not found." } };
        if (bill.status === "Cancelled") return { status: 400 as const, body: { error: "Bill is already cancelled." } };
        await assertPeriodOpen(client, bill.fy_code, bill.invoice_date);
        const payRes = await client.query(
          `SELECT COALESCE(SUM(${effectiveSupplierPaymentSql("sp", { includeTds: true })}), 0)::numeric AS paid FROM supplier_payments sp WHERE sp.supplier_invoice_id = $1`,
          [id]
        );
        if (Number(payRes.rows[0]?.paid || 0) > 0) {
          return { status: 409 as const, body: { error: "Reverse posted supplier payments before cancelling this bill." } };
        }
        await client.query(
          `UPDATE supplier_invoices
           SET status = 'Cancelled', cancelled_reason = $1, cancelled_by = $2, cancelled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [reason, auth.user.email, id]
        );
        if (bill.po_id) {
          const billedRes = await client.query(
            `SELECT COALESCE(SUM(total_amount), 0)::numeric AS billed FROM supplier_invoices WHERE po_id = $1 AND COALESCE(status,'Posted') <> 'Cancelled'`,
            [bill.po_id]
          );
          const billedNow = Number(billedRes.rows[0]?.billed || 0);
          const poRow = await client.query(`SELECT total FROM purchase_orders WHERE id = $1`, [bill.po_id]);
          const poTotal = Number(poRow.rows[0]?.total || 0);
          const nextBillingStatus = billedNow <= 0 ? "Pending" : poTotal > 0 && billedNow + 1 >= poTotal ? "Fully Billed" : "Partially Billed";
          await client.query(`UPDATE purchase_orders SET billed_amount = $1, billing_status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`, [
            billedNow,
            nextBillingStatus,
            bill.po_id,
          ]);
        }
        const origLines = buildSupplierBillVoucherLines({
          classification: bill.classification,
          vendorId: bill.vendor_id,
          vendorName: bill.vendor_name,
          subtotal: Number(bill.subtotal || 0),
          eligibleItc: Number(bill.tax_amount || 0),
          ineligibleOrNonGstTax: 0,
          totalAmount: Number(bill.total_amount || 0),
          tdsAmount: Number(bill.tds_amount || 0),
          isDebitNote: true,
        });
        await postBalancedVoucher(client, {
          companyId: bill.company_id || "primary",
          entryDate: getCurrentBusinessDate(),
          fyCode: bill.fy_code,
          voucherType: "Debit Note / Reversal",
          voucherPrefix: "PBREV",
          referenceType: "supplier_invoice_cancel",
          referenceId: id,
          narration: `Cancelled Supplier Bill ${bill.invoice_no} (${bill.vendor_name}): ${reason}`,
          createdBy: auth.user.email,
          lines: origLines,
        });
        return { status: 200 as const, body: { success: true } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "SUPPLIER_BILL_CANCELLED", { id, reason }, { actorName: auth.user.name, module: "procurement_bills", recordRef: id, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "create_note") {
      const noteType = String(body.note_type || "Debit Note") === "Credit Note" ? "Credit Note" : "Debit Note";
      const billId = String(body.supplier_invoice_id || "").trim() || null;
      const vendorName = String(body.vendor_name || "").trim();
      const vendorId = String(body.vendor_id || "").trim() || null;
      const returnDate = body.return_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.return_date)) ? String(body.return_date) : getCurrentBusinessDate();
      const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(returnDate)));
      const taxableValue = roundMoney(body.taxable_value || 0);
      const cgst = roundMoney(body.cgst_amount || 0);
      const sgst = roundMoney(body.sgst_amount || 0);
      const igst = roundMoney(body.igst_amount || 0);
      const totalAmount = roundMoney(body.total_amount ?? taxableValue + cgst + sgst + igst);
      if ((!vendorName && !billId) || totalAmount <= 0) {
        return NextResponse.json({ error: "Vendor/Bill and positive note amount are required." }, { status: 400 });
      }
      const out = await withTransaction(async (client) => {
        await assertPeriodOpen(client, fyCode, returnDate);
        let bill: any = null;
        if (billId) {
          const bRes = await client.query(`SELECT * FROM supplier_invoices WHERE id = $1 FOR UPDATE`, [billId]);
          bill = bRes.rows[0];
          if (!bill) return { status: 404 as const, body: { error: "Linked supplier bill not found." } };
        }
        const { number: returnNumber } = await allocateEntityNumber(client, {
          companyId: bill?.company_id || "primary",
          entityType: noteType === "Credit Note" ? "vendor_credit_note" : "purchase_return",
          prefix: noteType === "Credit Note" ? "VCN" : "VDN",
          dateStr: returnDate,
        });
        const retId = `pnote_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        await client.query(
          `INSERT INTO purchase_returns (
             id, company_id, return_number, note_type, supplier_invoice_id, po_id, vendor_id, vendor_name,
             fy_code, return_date, taxable_value, cgst_amount, sgst_amount, igst_amount, total_amount,
             debit_note_amount, gst_status, reason, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16,$17,$18,$19)`,
          [
            retId,
            bill?.company_id || "primary",
            returnNumber,
            noteType,
            billId,
            bill?.po_id || null,
            bill?.vendor_id || vendorId,
            bill?.vendor_name || vendorName,
            fyCode,
            returnDate,
            taxableValue,
            cgst,
            sgst,
            igst,
            totalAmount,
            noteType === "Debit Note" ? "ITC Reversed" : "ITC Added",
            String(body.reason || `${noteType} recorded`),
            String(body.notes || ""),
            auth.user.email,
          ]
        );
        if (bill && noteType === "Debit Note") {
          const adjTax = roundMoney(cgst + sgst + igst);
          await postBalancedVoucher(client, {
            companyId: bill.company_id || "primary",
            entryDate: returnDate,
            fyCode,
            voucherType: "Debit Note",
            voucherPrefix: "VDN",
            referenceType: "supplier_debit_note",
            referenceId: retId,
            narration: `Vendor Debit Note ${returnNumber} against Bill ${bill.invoice_no}`,
            createdBy: auth.user.email,
            lines: buildSupplierBillVoucherLines({
              classification: bill.classification,
              vendorId: bill.vendor_id,
              vendorName: bill.vendor_name,
              subtotal: taxableValue,
              eligibleItc: adjTax,
              ineligibleOrNonGstTax: 0,
              totalAmount,
              isDebitNote: true,
            }),
          });
        }
        return { status: 200 as const, body: { success: true, id: retId, return_number: returnNumber } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "SUPPLIER_NOTE_CREATED", { id: out.body.id, noteType, totalAmount }, { actorName: auth.user.name, module: "procurement_bills", recordRef: out.body.return_number, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    const invoiceNo = String(body.invoice_no || "").trim();
    const vendorName = String(body.vendor_name || "").trim();
    if (!invoiceNo || !vendorName) {
      return NextResponse.json({ error: "Supplier name and supplier invoice number are required." }, { status: 400 });
    }
    const billType = String(body.bill_type || "Domestic") === "Import" ? "Import" : "Domestic";
    const vendorGstin = String(body.vendor_gstin || "").trim().toUpperCase();
    if (billType === "Domestic" && vendorGstin && !GSTIN_REGEX.test(vendorGstin)) {
      return NextResponse.json({ error: `Invalid supplier GSTIN '${vendorGstin}'.` }, { status: 400 });
    }

    const invoiceDate =
      body.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date))
        ? String(body.invoice_date)
        : getCurrentBusinessDate();
    const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(invoiceDate)));
    const poId = String(body.po_id || "").trim() || null;
    const subtotal = roundMoney(body.subtotal ?? 0);
    const cgst = roundMoney(body.cgst_amount ?? 0);
    const sgst = roundMoney(body.sgst_amount ?? 0);
    const igst = roundMoney(body.igst_amount ?? 0);
    const cess = roundMoney(body.cess_amount ?? 0);
    const taxAmount = roundMoney(body.tax_amount !== undefined ? body.tax_amount : cgst + sgst + igst);
    const totalAmount = roundMoney(body.total_amount !== undefined ? body.total_amount : subtotal + taxAmount + cess);
    const tdsAmount = roundMoney(Math.max(0, Number(body.tds_amount ?? 0)));
    const tdsSection = String(body.tds_section || "").trim();
    const classification = ["Inventory", "Direct Project", "Expense", "Fixed Asset"].includes(String(body.classification || ""))
      ? String(body.classification)
      : "Direct Project";
    const isReverseCharge = Boolean(body.is_reverse_charge);
    const duplicateOverrideReason = String(body.duplicate_override_reason || "").trim();
    const companyId = String(body.company_id || "primary").trim() || "primary";
    const normInvNo = normalizePartyDocRef(invoiceNo);

    if (!Number.isFinite(subtotal) || subtotal <= 0 || !Number.isFinite(totalAmount) || totalAmount <= 0) {
      return NextResponse.json({ error: "Taxable subtotal and total amount must be greater than zero." }, { status: 400 });
    }
    if (body.tax_amount !== undefined && Math.abs(roundMoney(cgst + sgst + igst) - taxAmount) > 0.5 && taxAmount > 0 && cgst + sgst + igst > 0) {
      return NextResponse.json({ error: `GST breakup CGST+SGST+IGST (₹${roundMoney(cgst + sgst + igst)}) does not match Tax Amount (₹${taxAmount}).` }, { status: 400 });
    }
    if (Math.abs(roundMoney(subtotal + taxAmount + cess) - totalAmount) > 1.0) {
      return NextResponse.json({ error: `Subtotal + Tax + Cess (${roundMoney(subtotal + taxAmount + cess)}) must reconcile with Total Bill Amount (${totalAmount}).` }, { status: 400 });
    }

    const result = await withTransaction(async (client) => {
      await assertPeriodOpen(client, fyCode, invoiceDate);

      const idem = await checkIdempotency(client, idempotencyKey, "supplier_bill_create", auth.user.userId, {
        vendorName,
        normInvNo,
        fyCode,
        invoiceDate,
        subtotal,
        taxAmount,
        totalAmount,
        poId,
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      // Resolve existing vendor; only allow inline vendor creation when user can add vendors or Admin
      let vendorId = String(body.vendor_id || "").trim();
      if (!vendorId) {
        const vLookup = await client.query(`SELECT id FROM vendors WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`, [vendorName]);
        if (vLookup.rows.length > 0) {
          vendorId = String(vLookup.rows[0].id);
        } else if (isCanonicalAdminSubject(auth.user) || hasPermission(auth.user, "vendors.add")) {
          vendorId = `v_bill_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
          await client.query(
            `INSERT INTO vendors (id, name, gstin, approval_status, vendor_category, data)
             VALUES ($1, $2, $3, 'Pending Approval', $4, $5::jsonb) ON CONFLICT (id) DO NOTHING`,
            [
              vendorId,
              vendorName,
              vendorGstin,
              billType === "Import" ? "Overseas" : "Domestic",
              JSON.stringify({ id: vendorId, name: vendorName, gstin: vendorGstin, approval_status: "Pending Approval" }),
            ]
          );
        } else {
          return { status: 400 as const, body: { error: `Supplier "${vendorName}" was not found in Vendor Master. Select a registered supplier.` } };
        }
      }

      // Concurrency-safe advisory lock + Duplicate supplier invoice guard across normalized ref + vendor + FY
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`sbill_dup:${vendorId}:${fyCode}:${normInvNo}`]);
      const dupCheck = await client.query(
        `SELECT id, invoice_no FROM supplier_invoices
         WHERE vendor_id = $1
           AND COALESCE(fy_code, $3) = $3
           AND COALESCE(status, 'Posted') <> 'Cancelled'
           AND (
             UPPER(REGEXP_REPLACE(COALESCE(NULLIF(vendor_invoice_no_norm, ''), invoice_no), '[^A-Za-z0-9]', '', 'g')) = $2
           )
         LIMIT 1`,
        [vendorId, normInvNo, fyCode]
      );
      if (dupCheck.rows.length > 0 && !duplicateOverrideReason) {
        return {
          status: 409 as const,
          body: { error: `Duplicate supplier invoice '${invoiceNo}' already recorded for ${vendorName} in ${fyCode}.` },
        };
      }

      let poNumber = String(body.po_number || "").trim();
      let financeOrderId = String(body.finance_order_id || "").trim() || null;
      if (poId) {
        const poRes = await client.query(`SELECT id, po_number, total, finance_order_id, approval_status FROM purchase_orders WHERE id = $1 FOR UPDATE`, [poId]);
        if (poRes.rows.length === 0) {
          return { status: 404 as const, body: { error: "Selected Purchase Order not found." } };
        }
        const po = poRes.rows[0];
        if (po.approval_status !== "Approved") {
          return { status: 409 as const, body: { error: `Purchase Order ${po.po_number} must be Admin-approved before linking actual Supplier Bills.` } };
        }
        poNumber = poNumber || String(po.po_number || "");
        financeOrderId = financeOrderId || po.finance_order_id || null;
      }

      const id = `sbill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const eligibleItcInit = Boolean(body.mark_itc_verified) && taxAmount > 0 ? taxAmount : 0;
      const itcStatusInit = taxAmount <= 0 ? "Not Applicable" : Boolean(body.mark_itc_verified) ? "Verified Eligible" : "Recorded";

      await client.query(
        `INSERT INTO supplier_invoices (
          id, company_id, invoice_no, vendor_invoice_no_norm, bill_type, po_id, po_number, finance_order_id, project_id,
          vendor_id, vendor_name, vendor_gstin, fy_code, invoice_date, due_date, purchase_category, classification,
          items, subtotal, cgst_amount, sgst_amount, igst_amount, cess_amount, tax_amount, total_amount,
          tds_section, tds_amount, is_reverse_charge, itc_status, itc_eligible_amount, payment_status,
          three_way_match_status, attachment_url, attachment_name, source_extraction, duplicate_override_reason,
          notes, idempotency_key, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,'Unpaid',$31,$32,$33,$34::jsonb,$35,$36,$37,$38)`,
        [
          id,
          companyId,
          invoiceNo,
          normInvNo,
          billType,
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
          classification,
          JSON.stringify(Array.isArray(body.items) ? body.items : []),
          subtotal,
          cgst,
          sgst,
          igst,
          cess,
          taxAmount,
          totalAmount,
          tdsSection,
          tdsAmount,
          isReverseCharge,
          itcStatusInit,
          eligibleItcInit,
          poId ? "PO Linked" : "Direct Purchase",
          body.attachment_url || null,
          body.attachment_name || null,
          body.source_extraction ? JSON.stringify(body.source_extraction) : null,
          duplicateOverrideReason,
          String(body.notes || ""),
          idempotencyKey,
          auth.user.email,
        ]
      );

      if (poId) {
        const billedRes = await client.query(
          `SELECT COALESCE(SUM(total_amount), 0)::numeric AS billed FROM supplier_invoices WHERE po_id = $1 AND COALESCE(status,'Posted') <> 'Cancelled'`,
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

      await postBalancedVoucher(client, {
        companyId,
        entryDate: invoiceDate,
        fyCode,
        voucherType: "Purchase",
        voucherPrefix: "PB",
        referenceType: "supplier_invoice",
        referenceId: id,
        narration: `Purchase Bill ${invoiceNo} (${vendorName})`,
        createdBy: auth.user.email,
        lines: buildSupplierBillVoucherLines({
          classification,
          vendorId,
          vendorName,
          subtotal,
          eligibleItc: eligibleItcInit > 0 ? eligibleItcInit : taxAmount,
          ineligibleOrNonGstTax: cess,
          totalAmount,
          tdsAmount,
        }),
      });

      const respBody = { success: true, id, invoice_no: invoiceNo, total_amount: totalAmount, itc_status: itcStatusInit };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "supplier_bill_create",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });
      return { status: 200 as const, body: respBody, replayed: false };
    });

    if (result.status !== 200) {
      return NextResponse.json(result.body, { status: result.status });
    }
    if (!result.replayed) {
      await logAudit(
        auth.user.userId,
        duplicateOverrideReason ? "SUPPLIER_BILL_RECORDED_DUPLICATE_OVERRIDE" : "SUPPLIER_BILL_RECORDED",
        { invoiceNo, vendorName, totalAmount, poId, duplicateOverrideReason },
        { actorName: auth.user.name, module: "procurement_bills", recordRef: invoiceNo, outcome: "SUCCESS" }
      );
    }
    return NextResponse.json(result.body);
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Failed to record supplier purchase bill.");
    return NextResponse.json(
      { error: msg },
      { status: msg === "NOT_FOUND" ? 404 : msg.startsWith("PERIOD_LOCKED") ? 423 : 500 }
    );
  }
}
