import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode, toIsoDate, toShortFY } from "@/lib/financial-year";
import {
  IdempotencyConflictError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import {
  allocateCompanyDocumentNumber,
  assertAndRegisterTaxInvoice,
  companyProfilesTableExists,
  resolveDocumentIssuingSnapshot,
} from "@/lib/company-profiles-server";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { GSTIN_REGEX } from "@/lib/company-profiles";
import { detectIntraStateOrNull, normalizeIndianGstStateCode, normalizePlaceOfSupplyLabel } from "@/lib/gst-state";
import {
  assertPeriodOpen,
  buildSalesInvoiceVoucherLines,
  fromPaise,
  postBalancedVoucher,
  roundMoney,
  toPaise,
} from "@/lib/accounting-engine";

export const dynamic = "force-dynamic";

async function recomputeOrderBillingStatus(client: any, orderId: string): Promise<{
  billingStatus: string;
  invoicedAmount: number;
  latestTiNo: string | null;
}> {
  const ordRes = await client.query(
    `SELECT id, total_order_value, order_status FROM finance_orders WHERE id = $1 FOR UPDATE`,
    [orderId]
  );
  const ord = ordRes.rows[0];
  if (!ord) {
    return { billingStatus: "Not Invoiced", invoicedAmount: 0, latestTiNo: null };
  }
  const invRes = await client.query(
    `SELECT invoice_no, invoice_type, total_amount, status, created_at
     FROM customer_invoices
     WHERE order_id = $1 AND status = 'Finalized'
     ORDER BY created_at DESC`,
    [orderId]
  );
  let netInvoiced = 0;
  let latestTiNo: string | null = null;
  for (const r of invRes.rows) {
    const t = String(r.invoice_type || "Tax Invoice");
    if (t === "Tax Invoice") {
      netInvoiced += Number(r.total_amount || 0);
      if (!latestTiNo) latestTiNo = String(r.invoice_no || "");
    } else if (t === "Debit Note") {
      netInvoiced += Number(r.total_amount || 0);
    } else if (t === "Credit Note") {
      netInvoiced -= Number(r.total_amount || 0);
    }
  }
  netInvoiced = Math.max(0, roundMoney(netInvoiced));
  const totalOrd = Number(ord.total_order_value || 0);
  let billingStatus = "Not Invoiced";
  if (ord.order_status === "Cancelled") {
    billingStatus = "Cancelled";
  } else if (netInvoiced > 0) {
    billingStatus = totalOrd > 0 && netInvoiced + 1 >= totalOrd ? "Fully Invoiced" : "Partially Invoiced";
  }
  await client.query(
    `UPDATE finance_orders
     SET invoiced_amount = $1::numeric,
         billing_status = $2::text,
         tax_invoice_amount = $1::numeric,
         tax_invoice_number = COALESCE($3::text, tax_invoice_number),
         invoice_status = CASE WHEN $2::text = 'Fully Invoiced' THEN 'Generated' WHEN $2::text = 'Partially Invoiced' THEN 'Partially Generated' ELSE invoice_status END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $4`,
    [netInvoiced, billingStatus, latestTiNo, orderId]
  );
  return { billingStatus, invoicedAmount: netInvoiced, latestTiNo };
}

async function allocateNoteNumber(client: any, companyId: string, fyCode: string, invoiceType: "Credit Note" | "Debit Note") {
  const shortFy = toShortFY(normalizeFYCode(fyCode));
  const tag = invoiceType === "Credit Note" ? "CN" : "DN";
  const prefix = `${shortFy}/${tag}/`;
  const key = `${tag.toLowerCase()}:${companyId}:${fyCode}`;
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [key]);
  const res = await client.query(
    `SELECT invoice_no FROM customer_invoices WHERE company_id = $1 AND fy_code = $2 AND invoice_type = $3`,
    [companyId, fyCode, invoiceType]
  );
  let maxN = 0;
  for (const r of res.rows) {
    const tail = String(r.invoice_no || "").match(/(\d+)$/);
    if (tail) {
      const n = parseInt(tail[1], 10);
      if (!Number.isNaN(n) && n > maxN) maxN = n;
    }
  }
  return `${prefix}${String(maxN + 1).padStart(3, "0")}`;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "tax_invoice.create") ||
    hasPermission(auth.user, "quotations.view_all");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    const fy = (req.nextUrl.searchParams.get("fy") || "ALL").trim();
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

    const where: string[] = [];
    const params: any[] = [];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`ci.company_id = ANY($${params.length}::text[])`);
    }
    if (orderId) {
      params.push(orderId);
      where.push(`ci.order_id = $${params.length}`);
    }
    if (fy && fy !== "ALL") {
      params.push(normalizeFYCode(fy));
      where.push(`ci.fy_code = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT ci.*, fo.order_no, fo.project_name
       FROM customer_invoices ci
       LEFT JOIN finance_orders fo ON fo.id = ci.order_id
       ${whereSql}
       ORDER BY ci.invoice_date DESC NULLS LAST, ci.created_at DESC
       LIMIT 250`,
      params
    );
    return NextResponse.json({ items: res?.rows || [] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load invoices." }, { status: 500 });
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
  if (
    !isCanonicalAdminSubject(auth.user) &&
    !hasPermission(auth.user, "tax_invoice.create") &&
    !hasPermission(auth.user, "finance.orders")
  ) {
    return NextResponse.json({ error: "Forbidden: Tax Invoice permission required." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "create");
    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    if (action === "cancel") {
      const invoiceId = String(body.invoice_id || "").trim();
      const reason = String(body.reason || "Cancelled").trim();
      if (!invoiceId) {
        return NextResponse.json({ error: "invoice_id is required." }, { status: 400 });
      }
      const out = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM customer_invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
        if (cur.rows.length === 0) return { status: 404 as const, body: { error: "Invoice not found." } };
        const inv = cur.rows[0];
        if (inv.status === "Cancelled") return { status: 400 as const, body: { error: "Invoice is already cancelled." } };
        const compCheck = await assertUserPermittedForCompany(auth.user, String(inv.company_id || "primary"));
        if (!compCheck.ok) return { status: 403 as const, body: { error: compCheck.error } };
        await assertPeriodOpen(client, inv.fy_code, toIsoDate(inv.invoice_date) || null);

        await client.query(
          `UPDATE customer_invoices
           SET status = 'Cancelled',
               cancelled_reason = $1,
               cancelled_by = $2,
               cancelled_at = CURRENT_TIMESTAMP,
               version = COALESCE(version, 1) + 1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [reason, auth.user.email, invoiceId]
        );
        if (inv.status === "Finalized" && inv.invoice_type !== "Proforma Invoice") {
          const origLines = buildSalesInvoiceVoucherLines({
            invoiceType: inv.invoice_type,
            clientId: inv.client_id,
            clientName: inv.client_name,
            taxableValue: Number(inv.taxable_value || 0),
            taxAmount: Number(inv.tax_amount || 0),
            totalAmount: Number(inv.total_amount || 0),
            roundOff: Number(inv.round_off || 0),
          });
          await postBalancedVoucher(client, {
            companyId: inv.company_id || "primary",
            entryDate: getCurrentBusinessDate(),
            fyCode: inv.fy_code,
            voucherType: "Reversal",
            voucherPrefix: "INVREV",
            referenceType: "customer_invoice_cancel",
            referenceId: invoiceId,
            narration: `Cancellation of ${inv.invoice_type} ${inv.invoice_no}: ${reason}`,
            createdBy: auth.user.email,
            lines: origLines.map((l) => ({ ...l, debit: l.credit || 0, credit: l.debit || 0 })),
          });
        }
        let billingState = null;
        if (inv.order_id) {
          billingState = await recomputeOrderBillingStatus(client, inv.order_id);
        }
        return { status: 200 as const, body: { success: true, billingState } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "INVOICE_CANCELLED", { invoiceId, reason }, { actorName: auth.user.name, module: "finance_invoices", recordRef: invoiceId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "finalize_draft") {
      const invoiceId = String(body.invoice_id || "").trim();
      if (!invoiceId) return NextResponse.json({ error: "invoice_id is required." }, { status: 400 });
      const out = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM customer_invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
        const inv = cur.rows[0];
        if (!inv) return { status: 404 as const, body: { error: "Draft invoice not found." } };
        if (inv.status !== "Draft") return { status: 400 as const, body: { error: `Invoice is ${inv.status}, not Draft.` } };
        const compCheck = await assertUserPermittedForCompany(auth.user, String(inv.company_id || "primary"));
        if (!compCheck.ok) return { status: 403 as const, body: { error: compCheck.error } };
        const invDate = toIsoDate(inv.invoice_date) || getCurrentBusinessDate();
        await assertPeriodOpen(client, inv.fy_code, invDate);

        const issuing = await resolveDocumentIssuingSnapshot({
          requestedCompanyId: inv.company_id || "primary",
          userRole: auth.user.role,
          isAdmin: isCanonicalAdminSubject(auth.user),
          runner: client,
        });
        if (inv.invoice_type === "Tax Invoice" && (await companyProfilesTableExists(client))) {
          await assertAndRegisterTaxInvoice(client, {
            quoteId: inv.order_id || inv.id,
            gstin: issuing?.company?.gstin || "",
            dateStr: invDate,
            invoiceNo: inv.invoice_no,
            companyId: inv.company_id || "primary",
          });
        }
        const snapshot = {
          company: issuing?.company_snapshot || null,
          customer: {
            client_id: inv.client_id,
            client_name: inv.client_name,
            customer_gstin: inv.customer_gstin,
            gst_registration_type: inv.gst_registration_type,
            client_address: inv.client_address,
            shipping_address: inv.shipping_address,
            place_of_supply: inv.place_of_supply,
          },
          finalized_by: auth.user.email,
        };
        await client.query(
          `UPDATE customer_invoices
           SET status = 'Finalized',
               finalized_by = $1,
               finalized_at = CURRENT_TIMESTAMP,
               document_snapshot = $2::jsonb,
               version = COALESCE(version, 1) + 1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [auth.user.email, JSON.stringify(snapshot), invoiceId]
        );
        if (inv.invoice_type !== "Proforma Invoice") {
          await postBalancedVoucher(client, {
            companyId: inv.company_id || "primary",
            entryDate: invDate,
            fyCode: inv.fy_code,
            voucherType: inv.invoice_type === "Credit Note" ? "Credit Note" : inv.invoice_type === "Debit Note" ? "Debit Note" : "Sales",
            voucherPrefix: inv.invoice_type === "Credit Note" ? "CNV" : inv.invoice_type === "Debit Note" ? "DNV" : "SL",
            referenceType: "customer_invoice",
            referenceId: invoiceId,
            narration: `${inv.invoice_type} ${inv.invoice_no} finalized for ${inv.client_name}`,
            createdBy: auth.user.email,
            lines: buildSalesInvoiceVoucherLines({
              invoiceType: inv.invoice_type,
              clientId: inv.client_id,
              clientName: inv.client_name,
              taxableValue: Number(inv.taxable_value || 0),
              taxAmount: Number(inv.tax_amount || 0),
              totalAmount: Number(inv.total_amount || 0),
              roundOff: Number(inv.round_off || 0),
            }),
          });
        }
        const billingState = inv.order_id ? await recomputeOrderBillingStatus(client, inv.order_id) : null;
        return { status: 200 as const, body: { success: true, invoice_no: inv.invoice_no, billingState } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "INVOICE_FINALIZED", { invoiceId }, { actorName: auth.user.name, module: "finance_invoices", recordRef: invoiceId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    // Create Draft or Finalized Tax Invoice / Proforma / Credit Note / Debit Note
    const companyId = String(body.company_id || "primary").trim() || "primary";
    const compPerm = await assertUserPermittedForCompany(auth.user, companyId);
    if (!compPerm.ok) {
      return NextResponse.json({ error: compPerm.error }, { status: 403 });
    }

    const orderId = String(body.order_id || "").trim() || null;
    const invoiceType = String(body.invoice_type || "Tax Invoice").trim();
    if (!["Tax Invoice", "Proforma Invoice", "Credit Note", "Debit Note"].includes(invoiceType)) {
      return NextResponse.json({ error: `Invalid invoice_type "${invoiceType}".` }, { status: 400 });
    }

    const gstRegType: "B2B" | "B2C" =
      String(body.gst_registration_type || "").toUpperCase() === "B2C"
        ? "B2C"
        : String(body.customer_gstin || "").trim()
        ? "B2B"
        : "B2C";
    const customerGstin = String(body.customer_gstin || "").trim().toUpperCase();

    if (customerGstin && !GSTIN_REGEX.test(customerGstin)) {
      return NextResponse.json(
        { error: `Invalid GSTIN format '${customerGstin}'. Enter a valid 15-character GSTIN or switch to B2C Unregistered.` },
        { status: 400 }
      );
    }
    if (gstRegType === "B2B" && !customerGstin) {
      return NextResponse.json(
        { error: "Customer GSTIN is required for B2B registered invoices. Select Unregistered (B2C) if customer has no GSTIN." },
        { status: 400 }
      );
    }

    const clientName = String(body.client_name || "").trim();
    const clientAddress = String(body.client_address || "").trim();
    const shippingAddress = String(body.shipping_address || clientAddress || "").trim();
    if (!clientName) {
      return NextResponse.json({ error: "Recipient / Client name is required." }, { status: 400 });
    }
    if ((invoiceType === "Tax Invoice" || invoiceType === "Credit Note" || invoiceType === "Debit Note") && !clientAddress) {
      return NextResponse.json({ error: "Recipient billing address is required for statutory invoices and notes." }, { status: 400 });
    }

    const invoiceDate =
      body.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date))
        ? String(body.invoice_date)
        : getCurrentBusinessDate();
    const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(invoiceDate)));
    const rawPos = String(body.place_of_supply || body.client_state || "").trim();
    const placeOfSupply = normalizePlaceOfSupplyLabel(rawPos, customerGstin) || rawPos;
    const stateCode = normalizeIndianGstStateCode(placeOfSupply) || "";

    // Compute exact paise-level taxable value & multi-slab GST when items specify per-line rates, or header gst_rate
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const hasLineRates =
      rawItems.length > 0 &&
      rawItems.some((it: any) => it?.gst_rate !== undefined || it?.rate !== undefined || it?.taxable_value !== undefined);

    let taxablePaise = 0;
    let taxPaise = 0;
    let cessPaise = 0;
    const hsnBuckets = new Map<string, { hsn_sac: string; qty: number; uom: string; taxable_value: number; gst_rate: number; tax_amount: number }>();
    const normalizedItems: any[] = [];

    if (hasLineRates && body.taxable_value === undefined) {
      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i];
        const qty = Number(it.qty ?? 1);
        const rate = Number(it.rate ?? it.selling_price ?? 0);
        const discount = Number(it.discount ?? 0);
        const lineTaxableP =
          it.taxable_value !== undefined
            ? toPaise(it.taxable_value)
            : Math.max(0, toPaise(qty * rate) - toPaise(discount));
        const treatment = String(it.tax_treatment || "Taxable");
        if (it.gst_rate === undefined || it.gst_rate === null || String(it.gst_rate).trim() === "") {
          if (treatment === "Taxable") {
            return NextResponse.json({ error: `Row ${i + 1}: Explicit GST rate is required (use 0 for exempt/nil-rated).` }, { status: 400 });
          }
        }
        const lineGstRate = treatment === "Taxable" ? Number(it.gst_rate ?? 0) : 0;
        if (!Number.isFinite(lineGstRate) || lineGstRate < 0 || lineGstRate > 28) {
          return NextResponse.json({ error: `Row ${i + 1}: Invalid GST rate.` }, { status: 400 });
        }
        const lineTaxP = Math.round((lineTaxableP * lineGstRate) / 100);
        const lineCessP = toPaise(it.cess_amount || 0);
        taxablePaise += lineTaxableP;
        taxPaise += lineTaxP;
        cessPaise += lineCessP;

        const hsn = String(it.hsn_sac || it.hsn || "").trim();
        const uom = String(it.uom || it.unit || "Nos").trim();
        const hsnKey = `${hsn}|${lineGstRate}|${uom}`;
        const prevB = hsnBuckets.get(hsnKey) || { hsn_sac: hsn || "-", qty: 0, uom, taxable_value: 0, gst_rate: lineGstRate, tax_amount: 0 };
        prevB.qty = Number((prevB.qty + qty).toFixed(3));
        prevB.taxable_value = roundMoney(prevB.taxable_value + fromPaise(lineTaxableP));
        prevB.tax_amount = roundMoney(prevB.tax_amount + fromPaise(lineTaxP));
        hsnBuckets.set(hsnKey, prevB);

        normalizedItems.push({
          ...it,
          description: String(it.description || it.product_name || "Item"),
          hsn_sac: hsn,
          qty,
          uom,
          rate,
          discount,
          tax_treatment: treatment,
          gst_rate: lineGstRate,
          taxable_value: fromPaise(lineTaxableP),
          tax_amount: fromPaise(lineTaxP),
          cess_amount: fromPaise(lineCessP),
        });
      }
    } else {
      const taxableInput = Number(body.taxable_value ?? 0);
      if (body.gst_rate === undefined || body.gst_rate === null || String(body.gst_rate).trim() === "") {
        return NextResponse.json({ error: "Explicit GST rate is required (use 0 for zero-rated or exempt supplies)." }, { status: 400 });
      }
      const gstRate = Number(body.gst_rate);
      if (!Number.isFinite(taxableInput) || taxableInput <= 0) {
        return NextResponse.json({ error: "Taxable value must be greater than zero." }, { status: 400 });
      }
      if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) {
        return NextResponse.json({ error: "Invalid GST rate." }, { status: 400 });
      }
      taxablePaise = toPaise(taxableInput);
      taxPaise = Math.round((taxablePaise * gstRate) / 100);
      cessPaise = toPaise(body.cess_amount || 0);
      for (const it of rawItems) {
        normalizedItems.push(it);
        const hsn = String(it?.hsn_sac || it?.hsn || "").trim();
        if (hsn) {
          const prevB = hsnBuckets.get(`${hsn}|${gstRate}`) || { hsn_sac: hsn, qty: 0, uom: String(it?.uom || "Nos"), taxable_value: 0, gst_rate: gstRate, tax_amount: 0 };
          prevB.qty += Number(it?.qty || 0);
          hsnBuckets.set(`${hsn}|${gstRate}`, prevB);
        }
      }
    }

    if (taxablePaise <= 0) {
      return NextResponse.json({ error: "Taxable value must be greater than zero." }, { status: 400 });
    }

    const requestedStatus = String(body.status || "Finalized");
    const status = requestedStatus === "Draft" ? "Draft" : "Finalized";
    const taxableValue = fromPaise(taxablePaise);
    const taxAmount = fromPaise(taxPaise);
    const cessAmount = fromPaise(cessPaise);
    const referenceInvoiceId = String(body.reference_invoice_id || "").trim() || null;

    if ((invoiceType === "Credit Note" || invoiceType === "Debit Note") && status === "Finalized" && !referenceInvoiceId) {
      return NextResponse.json(
        { error: `Original Tax Invoice reference is required to issue a ${invoiceType}.` },
        { status: 400 }
      );
    }

    const out = await withTransaction(async (client) => {
      const idem = await checkIdempotency(client, idempotencyKey, "customer_invoice_create", auth.user.userId, {
        companyId,
        orderId,
        invoiceType,
        referenceInvoiceId,
        invoiceDate,
        clientName,
        customerGstin,
        taxableValue,
        taxAmount,
        status,
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      if (status === "Finalized") {
        await assertPeriodOpen(client, fyCode, invoiceDate);
      }

      if (referenceInvoiceId) {
        const refRes = await client.query(`SELECT id, client_name, status FROM customer_invoices WHERE id = $1`, [referenceInvoiceId]);
        if (refRes.rows.length === 0) {
          return { status: 404 as const, body: { error: "Referenced original Tax Invoice was not found." } };
        }
      }

      const hasMulti = await companyProfilesTableExists(client);
      const issuing = await resolveDocumentIssuingSnapshot({
        requestedCompanyId: companyId,
        userRole: auth.user.role,
        isAdmin: isCanonicalAdminSubject(auth.user),
        runner: client,
      });
      const intraResult = detectIntraStateOrNull(
        placeOfSupply,
        customerGstin,
        issuing?.company?.gstin,
        issuing?.company?.state_code
      );
      if (status === "Finalized" && taxPaise > 0 && intraResult === null) {
        return {
          status: 400 as const,
          body: {
            error: "Valid supplier GST state and Indian GST Place of Supply are required to finalize a taxable invoice.",
          },
        };
      }

      const isIntra = intraResult ?? false;
      const cgstPaise = isIntra ? Math.round(taxPaise / 2) : 0;
      const sgstPaise = isIntra ? taxPaise - cgstPaise : 0;
      const igstPaise = isIntra ? 0 : taxPaise;
      const cgstAmount = fromPaise(cgstPaise);
      const sgstAmount = fromPaise(sgstPaise);
      const igstAmount = fromPaise(igstPaise);

      const rawTotalP = taxablePaise + taxPaise + cessPaise;
      const totalAmount = Math.round(rawTotalP / 100);
      const roundOff = fromPaise(totalAmount * 100 - rawTotalP);

      let invoiceNo = String(body.invoice_no || "").trim();
      if (!invoiceNo) {
        if (invoiceType === "Credit Note" || invoiceType === "Debit Note") {
          invoiceNo = await allocateNoteNumber(client, companyId, fyCode, invoiceType);
        } else if (hasMulti) {
          const docKind = invoiceType === "Proforma Invoice" ? "pi" : "tax_invoice";
          const alloc = await allocateCompanyDocumentNumber(client, { companyId, docType: docKind, dateStr: invoiceDate });
          invoiceNo = alloc.number;
        } else {
          const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
          const n = String(seqRes.rows[0]?.n || Date.now()).padStart(4, "0");
          const sFy = toShortFY(fyCode);
          invoiceNo = invoiceType === "Proforma Invoice" ? `${sFy}/PI/${n}` : `${sFy}/TI/${n}`;
        }
      }

      const id = `cinv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (status === "Finalized" && invoiceType === "Tax Invoice" && hasMulti) {
        await assertAndRegisterTaxInvoice(client, {
          quoteId: orderId || id,
          gstin: issuing?.company?.gstin || "",
          dateStr: invoiceDate,
          invoiceNo,
          companyId,
        });
      }

      const documentSnapshot =
        status === "Finalized"
          ? {
              company: issuing?.company_snapshot || null,
              customer: {
                client_id: body.client_id || null,
                client_name: clientName,
                customer_gstin: customerGstin,
                gst_registration_type: gstRegType,
                client_address: clientAddress,
                shipping_address: shippingAddress,
                place_of_supply: placeOfSupply,
                state_code: stateCode,
              },
              finalized_by: auth.user.email,
            }
          : null;

      await client.query(
        `INSERT INTO customer_invoices (
          id, company_id, order_id, quotation_id, quotation_no, invoice_no, invoice_type,
          reference_invoice_id, fy_code, invoice_date, due_date, client_id, client_name,
          client_address, shipping_address, place_of_supply, client_state, state_code,
          gst_registration_type, customer_gstin, taxable_value, cgst_amount, sgst_amount,
          igst_amount, cess_amount, tax_amount, round_off, total_amount, hsn_summary, items,
          is_reverse_charge, eway_bill_no, document_snapshot, finalized_by, finalized_at,
          status, notes, idempotency_key, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29::jsonb,$30::jsonb,$31,$32,$33::jsonb,$34,CASE WHEN $36='Finalized' THEN CURRENT_TIMESTAMP ELSE NULL END,$36,$35,$37,$38)`,
        [
          id,
          companyId,
          orderId,
          body.quotation_id || null,
          body.quotation_no || null,
          invoiceNo,
          invoiceType,
          referenceInvoiceId,
          fyCode,
          invoiceDate,
          body.due_date || null,
          body.client_id || null,
          clientName,
          clientAddress,
          shippingAddress,
          placeOfSupply,
          placeOfSupply,
          stateCode,
          gstRegType,
          customerGstin,
          taxableValue,
          cgstAmount,
          sgstAmount,
          igstAmount,
          cessAmount,
          taxAmount,
          roundOff,
          totalAmount,
          JSON.stringify(Array.from(hsnBuckets.values())),
          JSON.stringify(normalizedItems),
          Boolean(body.is_reverse_charge),
          String(body.eway_bill_no || ""),
          documentSnapshot ? JSON.stringify(documentSnapshot) : null,
          status === "Finalized" ? auth.user.email : "",
          String(body.notes || ""),
          status,
          idempotencyKey,
          auth.user.email,
        ]
      );

      if (status === "Finalized" && invoiceType !== "Proforma Invoice") {
        await postBalancedVoucher(client, {
          companyId,
          entryDate: invoiceDate,
          fyCode,
          voucherType: invoiceType === "Credit Note" ? "Credit Note" : invoiceType === "Debit Note" ? "Debit Note" : "Sales",
          voucherPrefix: invoiceType === "Credit Note" ? "CNV" : invoiceType === "Debit Note" ? "DNV" : "SL",
          referenceType: "customer_invoice",
          referenceId: id,
          narration: `${invoiceType} ${invoiceNo} (${gstRegType}) - ${clientName}`,
          createdBy: auth.user.email,
          lines: buildSalesInvoiceVoucherLines({
            invoiceType,
            clientId: body.client_id || null,
            clientName,
            taxableValue,
            taxAmount: taxAmount + cessAmount,
            totalAmount,
            roundOff,
          }),
        });
      }

      let billingState = null;
      if (orderId) {
        if (gstRegType === "B2C" || customerGstin) {
          await client.query(
            `UPDATE finance_orders
             SET customer_gstin = COALESCE(NULLIF($1, ''), customer_gstin),
                 billing_type = $2,
                 place_of_supply = COALESCE(NULLIF($3, ''), place_of_supply),
                 client_address = COALESCE(NULLIF($4, ''), client_address)
             WHERE id = $5`,
            [customerGstin, gstRegType, placeOfSupply, clientAddress, orderId]
          );
        }
        if (status === "Finalized") {
          billingState = await recomputeOrderBillingStatus(client, orderId);
        }
      }

      const respBody = {
        success: true,
        id,
        invoice_no: invoiceNo,
        invoice_type: invoiceType,
        status,
        gst_registration_type: gstRegType,
        total_amount: totalAmount,
        cgst_amount: cgstAmount,
        sgst_amount: sgstAmount,
        igst_amount: igstAmount,
        round_off: roundOff,
        billingState,
      };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "customer_invoice_create",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });
      return { status: 200 as const, body: respBody, replayed: false };
    });

    if (out.status !== 200) {
      return NextResponse.json(out.body, { status: out.status });
    }
    if (!out.replayed) {
      await logAudit(
        auth.user.userId,
        "INVOICE_CREATED",
        { invoiceNo: out.body.invoice_no, invoiceType, gstRegType, orderId, status },
        { actorName: auth.user.name, module: "finance_invoices", recordRef: out.body.invoice_no, outcome: "SUCCESS" }
      );
    }
    return NextResponse.json(out.body);
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Failed to generate invoice.");
    return NextResponse.json(
      { error: msg },
      { status: msg.startsWith("PERIOD_LOCKED") ? 423 : msg.startsWith("CONFLICT:") ? 409 : 500 }
    );
  }
}
