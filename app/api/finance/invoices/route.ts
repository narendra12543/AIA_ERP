import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { withTransaction } from "@/lib/db-integrity";
import {
  allocateCompanyDocumentNumber,
  assertAndRegisterTaxInvoice,
  companyProfilesTableExists,
  resolveDocumentIssuingSnapshot,
} from "@/lib/company-profiles-server";
import { GSTIN_REGEX } from "@/lib/company-profiles";

export const dynamic = "force-dynamic";

const INDIAN_STATE_NAME_TO_CODE: Record<string, string> = {
  "JAMMU AND KASHMIR": "01",
  "JAMMU & KASHMIR": "01",
  "HIMACHAL PRADESH": "02",
  "PUNJAB": "03",
  "CHANDIGARH": "04",
  "UTTARAKHAND": "05",
  "UTTARANCHAL": "05",
  "HARYANA": "06",
  "DELHI": "07",
  "NEW DELHI": "07",
  "NCT OF DELHI": "07",
  "RAJASTHAN": "08",
  "UTTAR PRADESH": "09",
  "BIHAR": "10",
  "SIKKIM": "11",
  "ARUNACHAL PRADESH": "12",
  "NAGALAND": "13",
  "MANIPUR": "14",
  "MIZORAM": "15",
  "TRIPURA": "16",
  "MEGHALAYA": "17",
  "ASSAM": "18",
  "WEST BENGAL": "19",
  "JHARKHAND": "20",
  "ODISHA": "21",
  "ORISSA": "21",
  "CHHATTISGARH": "22",
  "MADHYA PRADESH": "23",
  "GUJARAT": "24",
  "DAMAN AND DIU": "25",
  "DAMAN & DIU": "25",
  "DADRA AND NAGAR HAVELI": "26",
  "DADRA & NAGAR HAVELI": "26",
  "DADRA AND NAGAR HAVELI AND DAMAN AND DIU": "26",
  "MAHARASHTRA": "27",
  "KARNATAKA": "29",
  "GOA": "30",
  "LAKSHADWEEP": "31",
  "KERALA": "32",
  "TAMIL NADU": "33",
  "TAMILNADU": "33",
  "PUDUCHERRY": "34",
  "PONDICHERRY": "34",
  "ANDAMAN AND NICOBAR ISLANDS": "35",
  "ANDAMAN & NICOBAR": "35",
  "TELANGANA": "36",
  "ANDHRA PRADESH": "37",
  "LADAKH": "38",
  "OTHER TERRITORY": "97",
};

const VALID_GST_STATE_CODES = new Set<string>([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, "0")),
  "97",
]);

function normalizeIndianGstStateCode(raw?: string | null): string | null {
  const clean = String(raw || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!clean) return null;
  const twoDigit = clean.match(/^(0[1-9]|[12][0-9]|3[0-8]|97)(?:$|[^0-9])/);
  if (twoDigit && VALID_GST_STATE_CODES.has(twoDigit[1])) return twoDigit[1];
  const oneDigit = clean.match(/^([1-9])(?:$|[^0-9])/);
  if (oneDigit) {
    const padded = `0${oneDigit[1]}`;
    if (VALID_GST_STATE_CODES.has(padded)) return padded;
  }
  return INDIAN_STATE_NAME_TO_CODE[clean] || null;
}

function detectIntraStateOrNull(
  placeOfSupply?: string | null,
  customerGstin?: string | null,
  issuingGstin?: string | null,
  issuingStateCode?: string | null
): boolean | null {
  const supplierCode =
    normalizeIndianGstStateCode(issuingGstin) ||
    normalizeIndianGstStateCode(issuingStateCode);
  const posCode =
    normalizeIndianGstStateCode(placeOfSupply) ||
    (customerGstin && GSTIN_REGEX.test(customerGstin) ? normalizeIndianGstStateCode(customerGstin) : null);
  if (!supplierCode || !posCode) return null;
  return supplierCode === posCode;
}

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
  netInvoiced = Math.max(0, Number(netInvoiced.toFixed(2)));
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
    const where: string[] = [];
    const params: any[] = [];
    if (orderId) {
      params.push(orderId);
      where.push(`ci.order_id = $${params.length}`);
    }
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`ci.fy_code = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT ci.*, fo.order_no, fo.project_name
       FROM customer_invoices ci
       LEFT JOIN finance_orders fo ON fo.id = ci.order_id
       ${whereSql}
       ORDER BY ci.invoice_date DESC, ci.created_at DESC
       LIMIT 200`,
      params
    );
    return NextResponse.json({ items: res?.rows || [] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load invoices." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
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

        await client.query(
          `UPDATE customer_invoices SET status = 'Cancelled', cancelled_reason = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [reason, invoiceId]
        );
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

    // Create Finalized / Draft Invoice (B2B Registered or B2C Unregistered)
    const orderId = String(body.order_id || "").trim() || null;
    const invoiceType = String(body.invoice_type || "Tax Invoice").trim();
    const gstRegType: "B2B" | "B2C" = String(body.gst_registration_type || "").toUpperCase() === "B2C"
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
    if (!clientName) {
      return NextResponse.json({ error: "Recipient / Client name is required." }, { status: 400 });
    }
    if (invoiceType === "Tax Invoice" && !clientAddress) {
      return NextResponse.json({ error: "Recipient billing address is required for a statutory Tax Invoice." }, { status: 400 });
    }

    const invoiceDate =
      body.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date))
        ? String(body.invoice_date)
        : getCurrentBusinessDate();
    const fyCode = String(body.fy_code || getFYFromDate(invoiceDate));
    const placeOfSupply = String(body.place_of_supply || body.client_state || "").trim();
    const taxableValue = Number(body.taxable_value ?? 0);
    if (body.gst_rate === undefined || body.gst_rate === null || String(body.gst_rate).trim() === "") {
      return NextResponse.json({ error: "Explicit GST rate is required (use 0 for zero-rated or exempt supplies)." }, { status: 400 });
    }
    const gstRate = Number(body.gst_rate);
    if (!Number.isFinite(taxableValue) || taxableValue <= 0) {
      return NextResponse.json({ error: "Taxable value must be greater than zero." }, { status: 400 });
    }
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) {
      return NextResponse.json({ error: "Invalid GST rate." }, { status: 400 });
    }

    const requestedStatus = String(body.status || "Finalized");
    const status = requestedStatus === "Draft" ? "Draft" : "Finalized";
    const companyId = String(body.company_id || "primary");

    const out = await withTransaction(async (client) => {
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
      const taxAmount = Number(((taxableValue * gstRate) / 100).toFixed(2));
      if (status === "Finalized" && taxAmount > 0 && intraResult === null) {
        return {
          status: 400 as const,
          body: {
            error:
              "Valid supplier GST state and Indian GST Place of Supply are required to finalize a taxable invoice.",
          },
        };
      }
      const isIntra = intraResult ?? false;
      const cgstAmount = isIntra ? Number((taxAmount / 2).toFixed(2)) : 0;
      const sgstAmount = isIntra ? Number((taxAmount - cgstAmount).toFixed(2)) : 0;
      const igstAmount = isIntra ? 0 : taxAmount;
      const rawTotal = taxableValue + taxAmount;
      const totalAmount = Math.round(rawTotal);
      const roundOff = Number((totalAmount - rawTotal).toFixed(2));

      let invoiceNo = String(body.invoice_no || "").trim();
      if (!invoiceNo) {
        if (hasMulti) {
          const docKind =
            invoiceType === "Proforma Invoice"
              ? "pi"
              : "tax_invoice";
          const alloc = await allocateCompanyDocumentNumber(client, {
            companyId,
            docType: docKind,
            dateStr: invoiceDate,
          });
          invoiceNo =
            invoiceType === "Credit Note"
              ? `CN-${alloc.number}`
              : invoiceType === "Debit Note"
              ? `DN-${alloc.number}`
              : alloc.number;
        } else {
          const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
          const n = String(seqRes.rows[0]?.n || Date.now()).padStart(4, "0");
          invoiceNo =
            invoiceType === "Proforma Invoice"
              ? `${fyCode}/AIA/PI/${n}`
              : invoiceType === "Credit Note"
              ? `${fyCode}/AIA/CN/${n}`
              : invoiceType === "Debit Note"
              ? `${fyCode}/AIA/DN/${n}`
              : `${fyCode}/AIA/TI/${n}`;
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
      await client.query(
        `INSERT INTO customer_invoices (
          id, company_id, order_id, quotation_id, quotation_no, invoice_no, invoice_type,
          reference_invoice_id, fy_code, invoice_date, due_date, client_id, client_name,
          client_address, place_of_supply, client_state, gst_registration_type, customer_gstin,
          taxable_value, cgst_amount, sgst_amount, igst_amount, tax_amount, round_off, total_amount,
          items, status, notes, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27,$28,$29)`,
        [
          id,
          companyId,
          orderId,
          body.quotation_id || null,
          body.quotation_no || null,
          invoiceNo,
          invoiceType,
          body.reference_invoice_id || null,
          fyCode,
          invoiceDate,
          body.due_date || null,
          body.client_id || null,
          clientName,
          clientAddress,
          placeOfSupply,
          placeOfSupply,
          gstRegType,
          customerGstin,
          taxableValue,
          cgstAmount,
          sgstAmount,
          igstAmount,
          taxAmount,
          roundOff,
          totalAmount,
          JSON.stringify(Array.isArray(body.items) ? body.items : []),
          status,
          String(body.notes || ""),
          auth.user.email,
        ]
      );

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
        billingState = await recomputeOrderBillingStatus(client, orderId);
      }

      return {
        status: 200 as const,
        body: {
          success: true,
          id,
          invoice_no: invoiceNo,
          gst_registration_type: gstRegType,
          total_amount: totalAmount,
          cgst_amount: cgstAmount,
          sgst_amount: sgstAmount,
          igst_amount: igstAmount,
          billingState,
        },
      };
    });

    if (out.status !== 200) {
      return NextResponse.json(out.body, { status: out.status });
    }
    await logAudit(
      auth.user.userId,
      "INVOICE_CREATED",
      { invoiceNo: out.body.invoice_no, gstRegType, orderId },
      { actorName: auth.user.name, module: "finance_invoices", recordRef: out.body.invoice_no, outcome: "SUCCESS" }
    );
    return NextResponse.json(out.body);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to generate invoice." }, { status: 500 });
  }
}
