import { query, initDb } from "./db";
import { getFYDateRange, getCurrentBusinessDate, normalizeFYCode } from "./financial-year";
import {
  effectiveCustomerPaymentFilterSql,
  effectiveCustomerPaymentSql,
  effectiveSupplierPaymentSql,
} from "./payment-aggregation";

/**
 * Isolated Additive Finance Insights Service
 * Strictly read-only adapters over canonical existing tables and helpers.
 * Uses exact integer paise arithmetic to avoid floating-point rounding drift.
 * Never mutates historical records or introduces a competing accounting engine.
 */

export function toPaise(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function fmtIsoDate(val: unknown): string {
  if (!val) return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function daysBetweenIso(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return null;
  const a = Date.UTC(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)) - 1, Number(fromIso.slice(8, 10)));
  const b = Date.UTC(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)) - 1, Number(toIso.slice(8, 10)));
  return Math.round((b - a) / 86400000);
}

const tableExistsCache = new Map<string, { exists: boolean; ts: number }>();
async function tableExists(name: string): Promise<boolean> {
  const cached = tableExistsCache.get(name);
  if (cached && Date.now() - cached.ts < 60_000) return cached.exists;
  const res = await query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1 LIMIT 1`,
    [name]
  ).catch(() => null);
  const exists = Boolean(res && res.rows.length > 0);
  tableExistsCache.set(name, { exists, ts: Date.now() });
  return exists;
}

export function clearFinanceInsightsTableCache(): void {
  tableExistsCache.clear();
}

export function amountInWordsINR(amount: number): string {
  const paiseTotal = Math.abs(toPaise(amount));
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  if (rupees === 0 && paise === 0) return "Rupees Zero Only";

  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const twoDigits = (n: number): string => {
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]}${n % 10 ? " " + ones[n % 10] : ""}`.trim();
  };
  const threeDigits = (n: number): string => {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return `${h ? ones[h] + " Hundred" : ""}${h && rem ? " " : ""}${rem ? twoDigits(rem) : ""}`.trim();
  };

  let rem = rupees;
  const parts: string[] = [];
  const crore = Math.floor(rem / 10000000); rem %= 10000000;
  const lakh = Math.floor(rem / 100000); rem %= 100000;
  const thousand = Math.floor(rem / 1000); rem %= 1000;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rem) parts.push(threeDigits(rem));

  const prefix = amount < 0 ? "Minus " : "";
  const paisePart = paise > 0 ? ` and ${twoDigits(paise)} Paise` : "";
  return `${prefix}Rupees ${parts.join(" ") || "Zero"}${paisePart} Only`;
}

// ---------------------------------------------------------------------------
// 1. Customer Financial 360 (read-only, separated canonical figures)
// ---------------------------------------------------------------------------
export async function getCustomerFinancial360(clientName: string, fy?: string) {
  await initDb();
  const normClient = clientName.trim();
  if (!normClient) return { error: "Customer name is required." };

  const hasOrders = await tableExists("finance_orders");
  if (!hasOrders) return { clientName: normClient, tableMissing: true };

  const [hasInvoices, hasPayments, hasAllocs, hasQuotes] = await Promise.all([
    tableExists("customer_invoices"),
    tableExists("finance_customer_payments"),
    tableExists("customer_payment_allocations"),
    tableExists("quotes"),
  ]);

  const fyNorm = fy && fy !== "ALL" ? normalizeFYCode(fy) : null;
  const range = fyNorm ? getFYDateRange(fyNorm) : null;
  const ordParams: any[] = [normClient.toLowerCase()];
  let ordDateSql = "";
  if (range) {
    ordParams.push(range.startDate, range.endDate, range.fy);
    ordDateSql = `AND (fo.fy_code = $4 OR (fo.order_date >= $2::date AND fo.order_date <= $3::date))`;
  }

  const ordRes = await query(
    `SELECT fo.id, fo.order_no, fo.order_date, fo.fy_code, fo.client_name, fo.client_id,
            fo.customer_gstin, fo.place_of_supply, fo.quotation_id, fo.quotation_no,
            fo.project_name, fo.basic_value, fo.gst_amount, fo.total_order_value,
            fo.billing_status, fo.order_status, fo.pi_number
     FROM finance_orders fo
     WHERE LOWER(TRIM(fo.client_name)) = $1 ${ordDateSql}
     ORDER BY fo.order_date DESC NULLS LAST, fo.created_at DESC
     LIMIT 200`,
    ordParams
  );
  const orders = ordRes?.rows || [];
  const orderIds = orders.map((o: any) => String(o.id));
  const todayIso = getCurrentBusinessDate();

  let orderBasicP = 0, orderGstP = 0, orderTotalP = 0;
  for (const o of orders) {
    orderBasicP += toPaise(o.basic_value);
    orderGstP += toPaise(o.gst_amount);
    orderTotalP += toPaise(o.total_order_value);
  }

  // Independent Tax Invoices query (never joined to payments to prevent row multiplication)
  const invoices: any[] = [];
  let billedBasicP = 0, billedGstP = 0, totalBilledP = 0, creditNotesP = 0, invoiceDueP = 0, overdueP = 0;
  if (hasInvoices && orderIds.length > 0) {
    const invRes = await query(
      `SELECT id, order_id, invoice_no, invoice_date, due_date, invoice_type, status,
              taxable_value, tax_amount, cgst_amount, sgst_amount, igst_amount, total_amount, paid_amount
       FROM customer_invoices
       WHERE order_id = ANY($1::text[])
       ORDER BY invoice_date DESC NULLS LAST, id DESC`,
      [orderIds]
    );
    for (const r of invRes?.rows || []) {
      const invType = String(r.invoice_type || "Tax Invoice");
      const status = String(r.status || "");
      const taxableP = toPaise(r.taxable_value);
      const gstP = toPaise(r.tax_amount);
      const totalP = toPaise(r.total_amount);
      const paidP = toPaise(r.paid_amount);
      const dueDate = fmtIsoDate(r.due_date);
      const dueP = status === "Finalized" && invType !== "Credit Note" && invType !== "Proforma Invoice"
        ? Math.max(0, totalP - paidP)
        : 0;

      if (status === "Finalized") {
        if (invType === "Credit Note") {
          creditNotesP += Math.abs(totalP);
          billedBasicP -= Math.abs(taxableP);
          billedGstP -= Math.abs(gstP);
          totalBilledP -= Math.abs(totalP);
        } else if (invType === "Tax Invoice" || invType === "Debit Note") {
          billedBasicP += taxableP;
          billedGstP += gstP;
          totalBilledP += totalP;
          invoiceDueP += dueP;
          if (dueP > 0 && dueDate && dueDate < todayIso) overdueP += dueP;
        }
      }

      invoices.push({
        id: String(r.id),
        orderId: String(r.order_id || ""),
        invoiceNo: String(r.invoice_no || ""),
        invoiceDate: fmtIsoDate(r.invoice_date),
        dueDate: dueDate || null,
        invoiceType: invType,
        status,
        taxableValue: fromPaise(taxableP),
        gstAmount: fromPaise(gstP),
        totalAmount: fromPaise(totalP),
        paidAmount: fromPaise(paidP),
        dueAmount: fromPaise(dueP),
        isOverdue: dueP > 0 && Boolean(dueDate && dueDate < todayIso),
      });
    }
  }

  // Independent Customer Payments query using canonical effectiveCustomerPaymentSql
  const payments: any[] = [];
  let receivedP = 0, refundsP = 0, tdsP = 0, retentionP = 0, unallocatedP = 0;
  if (hasPayments && orderIds.length > 0) {
    const payRes = await query(
      `SELECT fcp.id, fcp.order_id, fcp.payment_date, fcp.amount, fcp.tds_amount,
              fcp.retention_amount, fcp.unallocated_amount, fcp.payment_mode, fcp.payment_type,
              fcp.transaction_ref, fcp.status, fcp.reversal_of_id, fcp.notes,
              (${effectiveCustomerPaymentSql("fcp")})::numeric AS eff_amount,
              (${effectiveCustomerPaymentFilterSql("fcp")}) AS is_effective
       FROM finance_customer_payments fcp
       WHERE fcp.order_id = ANY($1::text[])
       ORDER BY fcp.payment_date DESC NULLS LAST, fcp.created_at DESC`,
      [orderIds]
    );
    for (const r of payRes?.rows || []) {
      const effP = toPaise(r.eff_amount);
      receivedP += effP;
      if (String(r.status || "") === "Refund") refundsP += Math.abs(toPaise(r.amount));
      if (r.is_effective) {
        tdsP += toPaise(r.tds_amount);
        retentionP += toPaise(r.retention_amount);
        unallocatedP += toPaise(r.unallocated_amount);
      }
      payments.push({
        id: String(r.id),
        orderId: String(r.order_id || ""),
        paymentDate: fmtIsoDate(r.payment_date),
        amount: fromPaise(toPaise(r.amount)),
        effectiveAmount: fromPaise(effP),
        tdsAmount: fromPaise(toPaise(r.tds_amount)),
        retentionAmount: fromPaise(toPaise(r.retention_amount)),
        unallocatedAmount: fromPaise(toPaise(r.unallocated_amount)),
        paymentMode: String(r.payment_mode || ""),
        paymentType: String(r.payment_type || ""),
        transactionRef: String(r.transaction_ref || ""),
        status: String(r.status || ""),
        reversalOfId: r.reversal_of_id ? String(r.reversal_of_id) : null,
      });
    }
  }

  let allocatedP = 0;
  if (hasAllocs && payments.length > 0) {
    const payIds = payments.filter((p) => p.status === "Posted").map((p) => p.id);
    if (payIds.length > 0) {
      const aRes = await query(
        `SELECT COALESCE(SUM(allocated_amount), 0)::numeric AS alloc_total FROM customer_payment_allocations WHERE payment_id = ANY($1::text[])`,
        [payIds]
      );
      allocatedP = toPaise(aRes?.rows?.[0]?.alloc_total);
    }
  }

  // Average payment delay (only from reliable dated finalized invoices & payments)
  let delaySum = 0, delayCount = 0;
  const firstPayByOrder = new Map<string, string>();
  for (const p of payments) {
    if (p.status === "Posted" && p.paymentDate && p.orderId) {
      const existing = firstPayByOrder.get(p.orderId);
      if (!existing || p.paymentDate > existing) firstPayByOrder.set(p.orderId, p.paymentDate);
    }
  }
  for (const inv of invoices) {
    if (inv.status === "Finalized" && inv.invoiceType === "Tax Invoice" && inv.dueDate && inv.dueAmount === 0) {
      const pDate = firstPayByOrder.get(inv.orderId);
      if (pDate) {
        const diff = daysBetweenIso(inv.dueDate, pDate);
        if (diff !== null) { delaySum += diff; delayCount++; }
      }
    }
  }

  // PI references from orders & linked quotes
  const piRefs = new Set<string>();
  const quoteNos: string[] = [];
  for (const o of orders) {
    if (o.pi_number) piRefs.add(String(o.pi_number));
    if (o.quotation_no) quoteNos.push(String(o.quotation_no));
  }
  if (hasQuotes && quoteNos.length > 0) {
    const qRes = await query(
      `SELECT quotation_no, pi_number FROM quotes WHERE quotation_no = ANY($1::text[])`,
      [quoteNos]
    ).catch(() => null);
    for (const q of qRes?.rows || []) {
      if (q.pi_number) piRefs.add(String(q.pi_number));
    }
  }

  const unbilledBasicP = Math.max(0, orderBasicP - billedBasicP);
  const orderBalanceP = orderTotalP - receivedP;
  const advanceBalanceP = Math.max(0, receivedP - totalBilledP);

  return {
    clientName: String(orders[0]?.client_name || normClient),
    clientAccountRef: orders[0]?.client_id ? String(orders[0].client_id) : null,
    gstin: orders[0]?.customer_gstin ? String(orders[0].customer_gstin) : null,
    placeOfSupply: orders[0]?.place_of_supply ? String(orders[0].place_of_supply) : null,
    fy: fyNorm || "ALL",
    summary: {
      confirmedOrdersCount: orders.length,
      orderBasic: fromPaise(orderBasicP),
      orderGst: fromPaise(orderGstP),
      orderTotal: fromPaise(orderTotalP),
      billedBasic: fromPaise(billedBasicP),
      unbilledBasic: fromPaise(unbilledBasicP),
      invoiceGst: fromPaise(billedGstP),
      totalBilled: fromPaise(totalBilledP),
      cashReceived: fromPaise(receivedP),
      allocatedAmount: fromPaise(allocatedP),
      unallocatedAdvance: fromPaise(unallocatedP > 0 ? unallocatedP : advanceBalanceP),
      invoiceDue: fromPaise(invoiceDueP),
      orderBalance: fromPaise(orderBalanceP),
      creditNotes: fromPaise(creditNotesP),
      refunds: fromPaise(refundsP),
      tds: fromPaise(tdsP),
      retention: fromPaise(retentionP),
      overdueAmount: fromPaise(overdueP),
      avgPaymentDelayDays: delayCount > 0 ? Math.round((delaySum / delayCount) * 10) / 10 : null,
    },
    piReferences: Array.from(piRefs),
    orders: orders.map((o: any) => ({
      id: String(o.id),
      orderNo: String(o.order_no || ""),
      orderDate: fmtIsoDate(o.order_date),
      quotationNo: String(o.quotation_no || ""),
      projectName: String(o.project_name || ""),
      basicValue: fromPaise(toPaise(o.basic_value)),
      gstAmount: fromPaise(toPaise(o.gst_amount)),
      totalOrderValue: fromPaise(toPaise(o.total_order_value)),
      billingStatus: String(o.billing_status || ""),
      orderStatus: String(o.order_status || ""),
    })),
    invoices: invoices.slice(0, 100),
    payments: payments.slice(0, 100),
  };
}

// ---------------------------------------------------------------------------
// 2. Supplier Financial 360 (read-only, keeps PO / GRN / Bill / Pay separate)
// ---------------------------------------------------------------------------
export async function getSupplierFinancial360(vendorName: string, fy?: string) {
  await initDb();
  const normVendor = vendorName.trim();
  if (!normVendor) return { error: "Supplier name is required." };

  const [hasPO, hasGRN, hasBills, hasSupPay, hasReturns] = await Promise.all([
    tableExists("purchase_orders"),
    tableExists("purchase_grns"),
    tableExists("supplier_invoices"),
    tableExists("supplier_payments"),
    tableExists("purchase_returns"),
  ]);

  const fyNorm = fy && fy !== "ALL" ? normalizeFYCode(fy) : null;
  const range = fyNorm ? getFYDateRange(fyNorm) : null;

  let poRows: any[] = [], orderedP = 0;
  if (hasPO) {
    const pRes = await query(
      `SELECT id, po_number, po_date, vendor_name, total_amount, received_status, received_amount, status
       FROM purchase_orders
       WHERE LOWER(TRIM(COALESCE(vendor_name, ''))) = $1
       ORDER BY po_date DESC NULLS LAST LIMIT 100`,
      [normVendor.toLowerCase()]
    ).catch(() => null);
    poRows = pRes?.rows || [];
    for (const r of poRows) {
      if (String(r.status || "") !== "Cancelled") orderedP += toPaise(r.total_amount);
    }
  }

  let grnCount = 0, grnValueP = 0;
  if (hasGRN && poRows.length > 0) {
    const poIds = poRows.map((p) => String(p.id));
    const gRes = await query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(COALESCE(total_amount, 0)), 0)::numeric AS val
       FROM purchase_grns WHERE purchase_order_id = ANY($1::text[])`,
      [poIds]
    ).catch(() => null);
    grnCount = Number(gRes?.rows?.[0]?.cnt || 0);
    grnValueP = toPaise(gRes?.rows?.[0]?.val);
  }

  let bills: any[] = [], actualPurchaseP = 0, inputGstP = 0, pendingBillsP = 0, billPaidP = 0;
  if (hasBills) {
    const bParams: any[] = [normVendor.toLowerCase()];
    let bDateSql = "";
    if (range) {
      bParams.push(range.startDate, range.endDate, range.fy);
      bDateSql = `AND (fy_code = $4 OR (invoice_date >= $2::date AND invoice_date <= $3::date))`;
    }
    const bRes = await query(
      `SELECT id, vendor_id, vendor_name, vendor_invoice_no, invoice_date, due_date,
              taxable_value, tax_amount, total_amount, paid_amount, status, bill_type
       FROM supplier_invoices
       WHERE LOWER(TRIM(COALESCE(vendor_name, ''))) = $1 ${bDateSql}
       ORDER BY invoice_date DESC NULLS LAST LIMIT 150`,
      bParams
    ).catch(() => null);
    for (const r of bRes?.rows || []) {
      const st = String(r.status || "Posted");
      const totP = toPaise(r.total_amount);
      const paidP = toPaise(r.paid_amount);
      const gstP = toPaise(r.tax_amount);
      const outP = st !== "Cancelled" && st !== "Draft" ? Math.max(0, totP - paidP) : 0;
      if (st !== "Cancelled" && st !== "Draft") {
        actualPurchaseP += totP;
        inputGstP += gstP;
        billPaidP += paidP;
        pendingBillsP += outP;
      }
      bills.push({
        id: String(r.id),
        invoiceNo: String(r.vendor_invoice_no || ""),
        invoiceDate: fmtIsoDate(r.invoice_date),
        dueDate: fmtIsoDate(r.due_date) || null,
        billType: String(r.bill_type || "Domestic"),
        taxableValue: fromPaise(toPaise(r.taxable_value)),
        gstAmount: fromPaise(gstP),
        totalAmount: fromPaise(totP),
        paidAmount: fromPaise(paidP),
        outstanding: fromPaise(outP),
        status: st,
      });
    }
  }

  let payments: any[] = [], paymentsMadeP = 0, advancePaidP = 0;
  if (hasSupPay && bills.length > 0) {
    const billIds = bills.map((b) => b.id);
    const spRes = await query(
      `SELECT sp.id, sp.supplier_invoice_id, sp.payment_date, sp.amount, sp.tds_amount,
              sp.unallocated_amount, sp.payment_mode, sp.payment_type, sp.reference_no, sp.status,
              (${effectiveSupplierPaymentSql("sp")})::numeric AS eff_amount
       FROM supplier_payments sp
       WHERE sp.supplier_invoice_id = ANY($1::text[])
       ORDER BY sp.payment_date DESC NULLS LAST LIMIT 150`,
      [billIds]
    ).catch(() => null);
    for (const r of spRes?.rows || []) {
      const effP = toPaise(r.eff_amount);
      paymentsMadeP += effP;
      advancePaidP += toPaise(r.unallocated_amount);
      payments.push({
        id: String(r.id),
        invoiceId: String(r.supplier_invoice_id || ""),
        paymentDate: fmtIsoDate(r.payment_date),
        amount: fromPaise(toPaise(r.amount)),
        effectiveAmount: fromPaise(effP),
        tdsAmount: fromPaise(toPaise(r.tds_amount)),
        paymentMode: String(r.payment_mode || ""),
        referenceNo: String(r.reference_no || ""),
        status: String(r.status || ""),
      });
    }
  }

  let adjustmentsP = 0;
  if (hasReturns && bills.length > 0) {
    const billIds = bills.map((b) => b.id);
    const retRes = await query(
      `SELECT COALESCE(SUM(COALESCE(total_amount, 0)), 0)::numeric AS adj
       FROM purchase_returns WHERE supplier_invoice_id = ANY($1::text[])`,
      [billIds]
    ).catch(() => null);
    adjustmentsP = toPaise(retRes?.rows?.[0]?.adj);
  }

  return {
    vendorName: bills[0]?.vendorName || poRows[0]?.vendor_name || normVendor,
    fy: fyNorm || "ALL",
    summary: {
      purchaseOrdersCount: poRows.length,
      orderedValue: fromPaise(orderedP),
      goodsReceivedCount: grnCount,
      goodsReceivedValue: fromPaise(grnValueP),
      purchaseBillsCount: bills.length,
      actualPurchaseValue: fromPaise(actualPurchaseP),
      inputGst: fromPaise(inputGstP),
      advancePaid: fromPaise(advancePaidP),
      paymentsMade: fromPaise(paymentsMadeP > 0 ? paymentsMadeP : billPaidP),
      pendingBillsAmount: fromPaise(pendingBillsP),
      outstandingAmount: fromPaise(Math.max(0, pendingBillsP - adjustmentsP)),
      debitCreditAdjustments: fromPaise(adjustmentsP),
    },
    purchaseOrders: poRows.slice(0, 50).map((p: any) => ({
      id: String(p.id),
      poNumber: String(p.po_number || ""),
      poDate: fmtIsoDate(p.po_date),
      totalAmount: fromPaise(toPaise(p.total_amount)),
      receivedStatus: String(p.received_status || "Pending"),
      status: String(p.status || ""),
    })),
    bills: bills.slice(0, 100),
    payments: payments.slice(0, 100),
  };
}

// ---------------------------------------------------------------------------
// 3. Receivable & Payable Ageing (non-overlapping buckets, never unbilled!)
// ---------------------------------------------------------------------------
const AGEING_BUCKETS = [
  "Not due",
  "Due today",
  "1-15 days",
  "16-30 days",
  "31-60 days",
  "61-90 days",
  "Above 90 days",
  "Due date unavailable",
] as const;

type AgeingBucket = (typeof AGEING_BUCKETS)[number];

function classifyAgeingBucket(dueDate: string, asOfDate: string): { bucket: AgeingBucket; daysOverdue: number | null } {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { bucket: "Due date unavailable", daysOverdue: null };
  }
  const diff = daysBetweenIso(dueDate, asOfDate);
  if (diff === null) return { bucket: "Due date unavailable", daysOverdue: null };
  if (diff < 0) return { bucket: "Not due", daysOverdue: diff };
  if (diff === 0) return { bucket: "Due today", daysOverdue: 0 };
  if (diff <= 15) return { bucket: "1-15 days", daysOverdue: diff };
  if (diff <= 30) return { bucket: "16-30 days", daysOverdue: diff };
  if (diff <= 60) return { bucket: "31-60 days", daysOverdue: diff };
  if (diff <= 90) return { bucket: "61-90 days", daysOverdue: diff };
  return { bucket: "Above 90 days", daysOverdue: diff };
}

export async function getReceivablePayableAgeing(asOfDate?: string, fy?: string, side: "receivable" | "payable" | "both" = "both") {
  await initDb();
  const refDate = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : getCurrentBusinessDate();
  const fyNorm = fy && fy !== "ALL" ? normalizeFYCode(fy) : null;
  const range = fyNorm ? getFYDateRange(fyNorm) : null;

  const emptyBuckets = () => Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0])) as Record<AgeingBucket, number>;
  const recBucketsP = emptyBuckets();
  const payBucketsP = emptyBuckets();
  const recRows: any[] = [];
  const payRows: any[] = [];

  if ((side === "receivable" || side === "both") && (await tableExists("customer_invoices"))) {
    const params: any[] = [];
    let dateSql = "";
    if (range) {
      params.push(range.startDate, range.endDate);
      dateSql = `AND ci.invoice_date >= $1::date AND ci.invoice_date <= $2::date`;
    }
    const res = await query(
      `SELECT ci.id, ci.order_id, fo.order_no, fo.client_name, ci.invoice_no, ci.invoice_date,
              ci.due_date, ci.total_amount, ci.paid_amount
       FROM customer_invoices ci
       LEFT JOIN finance_orders fo ON fo.id = ci.order_id
       WHERE ci.status = 'Finalized'
         AND ci.invoice_type IN ('Tax Invoice', 'Debit Note')
         AND (COALESCE(ci.total_amount, 0) - COALESCE(ci.paid_amount, 0)) > 0.01
         ${dateSql}
       ORDER BY ci.due_date ASC NULLS LAST, ci.invoice_date ASC
       LIMIT 1000`,
      params
    );
    for (const r of res?.rows || []) {
      const dueP = Math.max(0, toPaise(r.total_amount) - toPaise(r.paid_amount));
      const dueDate = fmtIsoDate(r.due_date);
      const { bucket, daysOverdue } = classifyAgeingBucket(dueDate, refDate);
      recBucketsP[bucket] += dueP;
      recRows.push({
        id: String(r.id),
        orderNo: String(r.order_no || "-"),
        party: String(r.client_name || "Customer"),
        docNo: String(r.invoice_no || "-"),
        docDate: fmtIsoDate(r.invoice_date),
        dueDate: dueDate || null,
        daysOverdue,
        bucket,
        outstanding: fromPaise(dueP),
      });
    }
  }

  if ((side === "payable" || side === "both") && (await tableExists("supplier_invoices"))) {
    const params: any[] = [];
    let dateSql = "";
    if (range) {
      params.push(range.startDate, range.endDate);
      dateSql = `AND invoice_date >= $1::date AND invoice_date <= $2::date`;
    }
    const res = await query(
      `SELECT id, vendor_name, vendor_invoice_no, invoice_date, due_date, total_amount, paid_amount
       FROM supplier_invoices
       WHERE COALESCE(status, 'Posted') NOT IN ('Cancelled', 'Draft')
         AND (COALESCE(total_amount, 0) - COALESCE(paid_amount, 0)) > 0.01
         ${dateSql}
       ORDER BY due_date ASC NULLS LAST, invoice_date ASC
       LIMIT 1000`,
      params
    ).catch(() => null);
    for (const r of res?.rows || []) {
      const dueP = Math.max(0, toPaise(r.total_amount) - toPaise(r.paid_amount));
      const dueDate = fmtIsoDate(r.due_date);
      const { bucket, daysOverdue } = classifyAgeingBucket(dueDate, refDate);
      payBucketsP[bucket] += dueP;
      payRows.push({
        id: String(r.id),
        party: String(r.vendor_name || "Supplier"),
        docNo: String(r.vendor_invoice_no || "-"),
        docDate: fmtIsoDate(r.invoice_date),
        dueDate: dueDate || null,
        daysOverdue,
        bucket,
        outstanding: fromPaise(dueP),
      });
    }
  }

  const mapPaise = (obj: Record<AgeingBucket, number>) => {
    const out: Record<string, number> = {};
    let total = 0;
    for (const b of AGEING_BUCKETS) {
      out[b] = fromPaise(obj[b]);
      total += obj[b];
    }
    return { buckets: out, total: fromPaise(total) };
  };

  return {
    asOfDate: refDate,
    fy: fyNorm || "ALL",
    receivable: { ...mapPaise(recBucketsP), items: recRows.slice(0, 200) },
    payable: { ...mapPaise(payBucketsP), items: payRows.slice(0, 200) },
  };
}

// ---------------------------------------------------------------------------
// 4. Needs Attention — Read-Only Financial Exception Detection
// ---------------------------------------------------------------------------
export async function getFinanceNeedsAttention(fy?: string) {
  await initDb();
  const exceptions: Array<{
    category: string;
    severity: "high" | "medium" | "info";
    issue: string;
    amount: number;
    reference: string;
    reason: string;
  }> = [];

  const todayIso = getCurrentBusinessDate();
  const [hasInvoices, hasPayments, hasOrders, hasJournals, hasBankLines, hasSupBills, hasExpenses] = await Promise.all([
    tableExists("customer_invoices"),
    tableExists("finance_customer_payments"),
    tableExists("finance_orders"),
    tableExists("journal_entries"),
    tableExists("bank_statement_lines"),
    tableExists("supplier_invoices"),
    tableExists("expense_claims"),
  ]);

  if (hasInvoices) {
    const od = await query(
      `SELECT invoice_no, total_amount, paid_amount, due_date FROM customer_invoices
       WHERE status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note')
         AND due_date IS NOT NULL AND due_date < $1::date
         AND (COALESCE(total_amount, 0) - COALESCE(paid_amount, 0)) > 0.01
       ORDER BY due_date ASC LIMIT 25`,
      [todayIso]
    ).catch(() => null);
    for (const r of od?.rows || []) {
      exceptions.push({
        category: "Overdue Invoice",
        severity: "high",
        issue: "Invoice past due date",
        amount: fromPaise(Math.max(0, toPaise(r.total_amount) - toPaise(r.paid_amount))),
        reference: String(r.invoice_no || "-"),
        reason: `Due on ${fmtIsoDate(r.due_date)}`,
      });
    }
    const gstBad = await query(
      `SELECT invoice_no, tax_amount, cgst_amount, sgst_amount, igst_amount FROM customer_invoices
       WHERE status IN ('Finalized', 'Pending Reconciliation') AND COALESCE(tax_amount, 0) > 0
         AND ABS((COALESCE(cgst_amount,0)+COALESCE(sgst_amount,0)+COALESCE(igst_amount,0)) - COALESCE(tax_amount,0)) > 0.50
       LIMIT 20`
    ).catch(() => null);
    for (const r of gstBad?.rows || []) {
      exceptions.push({
        category: "GST Discrepancy",
        severity: "high",
        issue: "GST split mismatch",
        amount: fromPaise(toPaise(r.tax_amount)),
        reference: String(r.invoice_no || "-"),
        reason: "CGST + SGST + IGST does not equal total tax amount",
      });
    }
  }

  if (hasPayments) {
    const unalloc = await query(
      `SELECT id, order_id, unallocated_amount, transaction_ref FROM finance_customer_payments
       WHERE status = 'Posted' AND COALESCE(unallocated_amount, 0) > 0.01
       ORDER BY payment_date DESC NULLS LAST LIMIT 25`
    ).catch(() => null);
    for (const r of unalloc?.rows || []) {
      exceptions.push({
        category: "Unallocated Payment",
        severity: "medium",
        issue: "Customer receipt has unallocated balance",
        amount: fromPaise(toPaise(r.unallocated_amount)),
        reference: String(r.transaction_ref || r.id),
        reason: r.order_id ? `Order ${r.order_id}` : "Unlinked customer advance",
      });
    }
    const unlinked = await query(
      `SELECT id, amount, transaction_ref FROM finance_customer_payments
       WHERE status = 'Posted' AND (order_id IS NULL OR TRIM(order_id) = '')
       LIMIT 20`
    ).catch(() => null);
    for (const r of unlinked?.rows || []) {
      exceptions.push({
        category: "Unlinked Payment",
        severity: "medium",
        issue: "Missing order reference",
        amount: fromPaise(toPaise(r.amount)),
        reference: String(r.transaction_ref || r.id),
        reason: "Payment recorded without an order link",
      });
    }
    const dupPay = await query(
      `SELECT payment_date, amount, COALESCE(NULLIF(TRIM(transaction_ref), ''), 'NO-REF') AS ref, COUNT(*)::int AS cnt
       FROM finance_customer_payments
       WHERE status = 'Posted' AND payment_date IS NOT NULL
       GROUP BY payment_date, amount, COALESCE(NULLIF(TRIM(transaction_ref), ''), 'NO-REF')
       HAVING COUNT(*) > 1 AND COALESCE(NULLIF(TRIM(transaction_ref), ''), 'NO-REF') <> 'NO-REF'
       LIMIT 15`
    ).catch(() => null);
    for (const r of dupPay?.rows || []) {
      exceptions.push({
        category: "Duplicate Candidate",
        severity: "high",
        issue: `${r.cnt} identical payments detected`,
        amount: fromPaise(toPaise(r.amount)),
        reference: String(r.ref),
        reason: `Same date (${fmtIsoDate(r.payment_date)}), amount and UTR reference`,
      });
    }
  }

  if (hasOrders && hasPayments && hasInvoices) {
    const paidUnbilled = await query(
      `SELECT fo.order_no, fo.total_order_value,
              COALESCE((SELECT SUM(${effectiveCustomerPaymentSql("fcp")}) FROM finance_customer_payments fcp WHERE fcp.order_id = fo.id), 0) AS recv,
              COALESCE((SELECT SUM(ci.total_amount) FROM customer_invoices ci WHERE ci.order_id = fo.id AND ci.status = 'Finalized' AND ci.invoice_type = 'Tax Invoice'), 0) AS billed
       FROM finance_orders fo
       WHERE COALESCE(fo.total_order_value, 0) > 0
       LIMIT 500`
    ).catch(() => null);
    for (const r of paidUnbilled?.rows || []) {
      const ordP = toPaise(r.total_order_value);
      const recvP = toPaise(r.recv);
      const billP = toPaise(r.billed);
      if (recvP >= ordP && ordP > 0 && billP < ordP - 100) {
        exceptions.push({
          category: "Paid & Unbilled",
          severity: "medium",
          issue: "Fully paid order pending Tax Invoice",
          amount: fromPaise(ordP - billP),
          reference: String(r.order_no || "-"),
          reason: `Received ${fromPaise(recvP)} vs Billed ${fromPaise(billP)}`,
        });
      }
      if (billP > ordP + 100 && ordP > 0) {
        exceptions.push({
          category: "Over-Billed Order",
          severity: "high",
          issue: "Invoiced value exceeds order value",
          amount: fromPaise(billP - ordP),
          reference: String(r.order_no || "-"),
          reason: `Billed ${fromPaise(billP)} vs Order ${fromPaise(ordP)}`,
        });
      }
    }
  }

  if (hasJournals && (await tableExists("journal_lines"))) {
    const unbal = await query(
      `SELECT je.id, je.voucher_no,
              COALESCE(SUM(jl.debit), 0) AS dr, COALESCE(SUM(jl.credit), 0) AS cr
       FROM journal_entries je
       LEFT JOIN journal_lines jl ON jl.journal_id = je.id
       GROUP BY je.id, je.voucher_no
       HAVING ABS(COALESCE(SUM(jl.debit), 0) - COALESCE(SUM(jl.credit), 0)) > 0.01
       LIMIT 15`
    ).catch(() => null);
    for (const r of unbal?.rows || []) {
      exceptions.push({
        category: "Unbalanced Voucher",
        severity: "high",
        issue: "Journal debit != credit",
        amount: fromPaise(Math.abs(toPaise(r.dr) - toPaise(r.cr))),
        reference: String(r.voucher_no || r.id),
        reason: `DR ${fromPaise(toPaise(r.dr))} vs CR ${fromPaise(toPaise(r.cr))}`,
      });
    }
  }

  if (hasBankLines) {
    const um = await query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(debit + credit), 0)::numeric AS amt
       FROM bank_statement_lines WHERE match_status = 'Unmatched'`
    ).catch(() => null);
    const cnt = Number(um?.rows?.[0]?.cnt || 0);
    if (cnt > 0) {
      exceptions.push({
        category: "Bank Reconciliation",
        severity: "info",
        issue: `${cnt} unmatched bank statement entries`,
        amount: fromPaise(toPaise(um?.rows?.[0]?.amt)),
        reference: "Bank Statements",
        reason: "Open Banking tab to confirm matches",
      });
    }
  }

  if (hasSupBills) {
    const sb = await query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(GREATEST(0, COALESCE(total_amount,0) - COALESCE(paid_amount,0))), 0)::numeric AS due
       FROM supplier_invoices WHERE COALESCE(status, 'Posted') NOT IN ('Cancelled', 'Draft')
         AND (COALESCE(total_amount,0) - COALESCE(paid_amount,0)) > 0.01`
    ).catch(() => null);
    const cnt = Number(sb?.rows?.[0]?.cnt || 0);
    if (cnt > 0) {
      exceptions.push({
        category: "Pending Supplier Bills",
        severity: "info",
        issue: `${cnt} supplier bills pending payment`,
        amount: fromPaise(toPaise(sb?.rows?.[0]?.due)),
        reference: "Supplier Payables",
        reason: "Review supplier due dates in Ageing",
      });
    }
  }

  if (hasExpenses) {
    const ex = await query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(COALESCE(approved_amount, amount, 0)), 0)::numeric AS amt
       FROM expense_claims WHERE status IN ('Pending', 'Submitted', 'Approved')`
    ).catch(() => null);
    const cnt = Number(ex?.rows?.[0]?.cnt || 0);
    if (cnt > 0) {
      exceptions.push({
        category: "Pending Reimbursements",
        severity: "info",
        issue: `${cnt} employee claims/reimbursements pending`,
        amount: fromPaise(toPaise(ex?.rows?.[0]?.amt)),
        reference: "Expenses & Reimbursements",
        reason: "Awaiting approval or reimbursement settlement",
      });
    }
  }

  return {
    fy: fy || "ALL",
    totalCount: exceptions.length,
    highCount: exceptions.filter((e) => e.severity === "high").length,
    mediumCount: exceptions.filter((e) => e.severity === "medium").length,
    exceptions: exceptions.slice(0, 100),
  };
}

// ---------------------------------------------------------------------------
// 5. Cash Flow Forecast (actual vs confirmed vs estimated; zero double count)
// ---------------------------------------------------------------------------
export async function getCashFlowForecast(days = 30, fromDate?: string, toDate?: string) {
  await initDb();
  const safeDays = [7, 15, 30, 60, 90].includes(Number(days)) ? Number(days) : 30;
  const startIso = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : getCurrentBusinessDate();
  const endDateObj = new Date(`${startIso}T00:00:00Z`);
  endDateObj.setUTCDate(endDateObj.getUTCDate() + safeDays);
  const endIso = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : endDateObj.toISOString().slice(0, 10);

  let openingBalanceP = 0;
  if (await tableExists("finance_accounts")) {
    const accRes = await query(
      `SELECT COALESCE(SUM(COALESCE(current_balance, opening_balance, 0)), 0)::numeric AS bal
       FROM finance_accounts WHERE COALESCE(status, 'Active') <> 'Inactive'`
    ).catch(() => null);
    openingBalanceP = toPaise(accRes?.rows?.[0]?.bal);
  }

  let expectedCollectionsP = 0;
  const datedInflows = new Map<string, number>();
  if (await tableExists("customer_invoices")) {
    const invRes = await query(
      `SELECT due_date, (COALESCE(total_amount,0) - COALESCE(paid_amount,0))::numeric AS due
       FROM customer_invoices
       WHERE status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note')
         AND due_date IS NOT NULL AND due_date >= $1::date AND due_date <= $2::date
         AND (COALESCE(total_amount,0) - COALESCE(paid_amount,0)) > 0.01`,
      [startIso, endIso]
    ).catch(() => null);
    for (const r of invRes?.rows || []) {
      const p = Math.max(0, toPaise(r.due));
      const d = fmtIsoDate(r.due_date);
      expectedCollectionsP += p;
      if (d) datedInflows.set(d, (datedInflows.get(d) || 0) + p);
    }
  }

  let supplierPaymentsP = 0;
  const datedOutflows = new Map<string, number>();
  if (await tableExists("supplier_invoices")) {
    const sbRes = await query(
      `SELECT due_date, (COALESCE(total_amount,0) - COALESCE(paid_amount,0))::numeric AS due
       FROM supplier_invoices
       WHERE COALESCE(status, 'Posted') NOT IN ('Cancelled', 'Draft')
         AND due_date IS NOT NULL AND due_date >= $1::date AND due_date <= $2::date
         AND (COALESCE(total_amount,0) - COALESCE(paid_amount,0)) > 0.01`,
      [startIso, endIso]
    ).catch(() => null);
    for (const r of sbRes?.rows || []) {
      const p = Math.max(0, toPaise(r.due));
      const d = fmtIsoDate(r.due_date);
      supplierPaymentsP += p;
      if (d) datedOutflows.set(d, (datedOutflows.get(d) || 0) + p);
    }
  }

  let approvedReimbP = 0;
  if (await tableExists("expense_claims")) {
    const exRes = await query(
      `SELECT COALESCE(SUM(COALESCE(approved_amount, amount, 0)), 0)::numeric AS amt
       FROM expense_claims WHERE status = 'Approved'`
    ).catch(() => null);
    approvedReimbP = toPaise(exRes?.rows?.[0]?.amt);
  }

  const allDates = Array.from(new Set([...datedInflows.keys(), ...datedOutflows.keys()])).sort();
  let runningP = openingBalanceP;
  const dailyBreakup = allDates.map((d) => {
    const inP = datedInflows.get(d) || 0;
    const outP = datedOutflows.get(d) || 0;
    runningP += inP - outP;
    return { date: d, inflow: fromPaise(inP), outflow: fromPaise(outP), projectedBalance: fromPaise(runningP) };
  });

  const projectedClosingP = openingBalanceP + expectedCollectionsP - supplierPaymentsP - approvedReimbP;

  return {
    periodDays: safeDays,
    fromDate: startIso,
    toDate: endIso,
    openingBalance: fromPaise(openingBalanceP),
    expectedCustomerCollections: fromPaise(expectedCollectionsP),
    confirmedIncomingPayments: 0, // Future receipts are never fabricated as confirmed
    upcomingSupplierPayments: fromPaise(supplierPaymentsP),
    approvedReimbursements: fromPaise(approvedReimbP),
    otherConfirmedExpenses: 0,
    projectedClosingBalance: fromPaise(projectedClosingP),
    dailyBreakup,
    note: "Expected inflows/outflows derive strictly from finalized invoice due dates and approved claims. Undated balances are excluded rather than fabricated.",
  };
}

// ---------------------------------------------------------------------------
// 6. Order Financial Timeline (chronological, original record identifiers)
// ---------------------------------------------------------------------------
export async function getOrderFinancialTimeline(orderId: string) {
  await initDb();
  const id = orderId.trim();
  if (!id) return { events: [], order: null };

  const ordRes = await query(
    `SELECT id, order_no, order_date, client_name, quotation_id, quotation_no,
            basic_value, gst_amount, total_order_value, pi_number
     FROM finance_orders WHERE id = $1 OR order_no = $1 LIMIT 1`,
    [id]
  );
  const order = ordRes?.rows?.[0];
  if (!order) return { events: [], order: null };

  const events: Array<{ date: string; event: string; amount: number | null; reference: string; status: string; category: string }> = [];

  if (order.quotation_no) {
    const qRes = await query(
      `SELECT date, quotation_no, total FROM quotes WHERE quotation_no = $1 LIMIT 1`,
      [order.quotation_no]
    ).catch(() => null);
    const q = qRes?.rows?.[0];
    events.push({
      date: fmtIsoDate(q?.date) || fmtIsoDate(order.order_date),
      event: "Quotation Created",
      amount: q ? fromPaise(toPaise(q.total)) : null,
      reference: String(order.quotation_no),
      status: "Linked",
      category: "quote",
    });
  }

  events.push({
    date: fmtIsoDate(order.order_date),
    event: "Order Confirmed",
    amount: fromPaise(toPaise(order.total_order_value)),
    reference: String(order.order_no),
    status: "Confirmed",
    category: "order",
  });

  if (order.pi_number) {
    events.push({
      date: fmtIsoDate(order.order_date),
      event: "Proforma Invoice Generated",
      amount: fromPaise(toPaise(order.total_order_value)),
      reference: String(order.pi_number),
      status: "PI (Non-Sale)",
      category: "pi",
    });
  }

  if (await tableExists("customer_invoices")) {
    const invRes = await query(
      `SELECT invoice_no, invoice_date, invoice_type, total_amount, status FROM customer_invoices WHERE order_id = $1 ORDER BY invoice_date ASC NULLS LAST`,
      [order.id]
    ).catch(() => null);
    for (const r of invRes?.rows || []) {
      events.push({
        date: fmtIsoDate(r.invoice_date),
        event: `${r.invoice_type || "Tax Invoice"} Generated`,
        amount: fromPaise(toPaise(r.total_amount)),
        reference: String(r.invoice_no || "-"),
        status: String(r.status || ""),
        category: "invoice",
      });
    }
  }

  if (await tableExists("finance_customer_payments")) {
    const payRes = await query(
      `SELECT id, payment_date, amount, payment_type, transaction_ref, status, reversal_of_id
       FROM finance_customer_payments WHERE order_id = $1 ORDER BY payment_date ASC NULLS LAST, created_at ASC`,
      [order.id]
    ).catch(() => null);
    for (const r of payRes?.rows || []) {
      const st = String(r.status || "");
      const label = st === "Refund" ? "Customer Refund" : st === "Reversed" || r.reversal_of_id ? "Payment Reversal" : String(r.payment_type || "Customer Payment");
      events.push({
        date: fmtIsoDate(r.payment_date),
        event: label,
        amount: fromPaise(toPaise(r.amount)),
        reference: String(r.transaction_ref || r.id),
        status: st,
        category: st === "Reversed" || r.reversal_of_id ? "reversal" : "payment",
      });
    }
  }

  if (await tableExists("dispatch_challans")) {
    const dcRes = await query(
      `SELECT challan_no, challan_date, status FROM dispatch_challans WHERE finance_order_id = $1 ORDER BY challan_date ASC NULLS LAST`,
      [order.id]
    ).catch(() => null);
    for (const r of dcRes?.rows || []) {
      events.push({
        date: fmtIsoDate(r.challan_date),
        event: "Delivery Challan",
        amount: null,
        reference: String(r.challan_no || "-"),
        status: String(r.status || ""),
        category: "challan",
      });
    }
  }

  if (await tableExists("supplier_invoices")) {
    const sbRes = await query(
      `SELECT vendor_invoice_no, invoice_date, total_amount, status FROM supplier_invoices WHERE finance_order_id = $1 ORDER BY invoice_date ASC NULLS LAST`,
      [order.id]
    ).catch(() => null);
    for (const r of sbRes?.rows || []) {
      events.push({
        date: fmtIsoDate(r.invoice_date),
        event: "Supplier Bill Linked",
        amount: fromPaise(toPaise(r.total_amount)),
        reference: String(r.vendor_invoice_no || "-"),
        status: String(r.status || ""),
        category: "supplier",
      });
    }
  }

  events.sort((a, b) => (a.date || "9999-99-99").localeCompare(b.date || "9999-99-99"));
  return {
    order: {
      id: String(order.id),
      orderNo: String(order.order_no),
      clientName: String(order.client_name || ""),
      totalOrderValue: fromPaise(toPaise(order.total_order_value)),
    },
    events,
  };
}

// ---------------------------------------------------------------------------
// 7. Month-End Finance Review Checklist (strictly read-only!)
// ---------------------------------------------------------------------------
export async function getMonthEndFinanceReview(period?: string) {
  await initDb();
  const targetPeriod = period && /^\d{4}-\d{2}$/.test(period) ? period : getCurrentBusinessDate().slice(0, 7);

  type CheckStatus = "Passed" | "Review" | "Data Unavailable";
  const items: Array<{ key: string; label: string; status: CheckStatus; detail: string }> = [];

  if (await tableExists("bank_statement_lines")) {
    const r = await query(`SELECT COUNT(*)::int AS cnt FROM bank_statement_lines WHERE match_status = 'Unmatched'`).catch(() => null);
    const cnt = Number(r?.rows?.[0]?.cnt || 0);
    items.push({ key: "bank_recon", label: "Bank Reconciliation", status: cnt === 0 ? "Passed" : "Review", detail: cnt === 0 ? "All imported lines matched" : `${cnt} unmatched bank lines` });
  } else {
    items.push({ key: "bank_recon", label: "Bank Reconciliation", status: "Data Unavailable", detail: "Table not present" });
  }

  if (await tableExists("finance_customer_payments")) {
    const r = await query(`SELECT COUNT(*)::int AS cnt FROM finance_customer_payments WHERE status = 'Posted' AND COALESCE(unallocated_amount, 0) > 0.01`).catch(() => null);
    const cnt = Number(r?.rows?.[0]?.cnt || 0);
    items.push({ key: "cust_alloc", label: "Pending Customer Allocation", status: cnt === 0 ? "Passed" : "Review", detail: cnt === 0 ? "Zero unallocated receipts" : `${cnt} receipts have unallocated balance` });
  }

  if (await tableExists("customer_invoices")) {
    const r = await query(`SELECT COUNT(*)::int AS cnt FROM customer_invoices WHERE status = 'Pending Reconciliation'`).catch(() => null);
    const cnt = Number(r?.rows?.[0]?.cnt || 0);
    items.push({ key: "gst_recon", label: "GST & Invoice Reconciliation", status: cnt === 0 ? "Passed" : "Review", detail: cnt === 0 ? "No invoices pending reconciliation" : `${cnt} invoices pending reconciliation` });
  }

  if (await tableExists("journal_lines")) {
    const r = await query(`SELECT COALESCE(SUM(debit),0) AS dr, COALESCE(SUM(credit),0) AS cr FROM journal_lines`).catch(() => null);
    const drP = toPaise(r?.rows?.[0]?.dr);
    const crP = toPaise(r?.rows?.[0]?.cr);
    const diffP = Math.abs(drP - crP);
    items.push({ key: "dr_cr", label: "Debit / Credit Balance", status: diffP <= 1 ? "Passed" : "Review", detail: diffP <= 1 ? `Balanced (₹${fromPaise(drP).toLocaleString("en-IN")})` : `Difference ₹${fromPaise(diffP).toFixed(2)}` });
  } else {
    items.push({ key: "dr_cr", label: "Debit / Credit Balance", status: "Data Unavailable", detail: "Double-entry ledger not initialized" });
  }

  if (await tableExists("supplier_invoices")) {
    const r = await query(`SELECT COUNT(*)::int AS cnt FROM supplier_invoices WHERE COALESCE(status, 'Posted') NOT IN ('Cancelled','Draft') AND (COALESCE(total_amount,0) - COALESCE(paid_amount,0)) > 0.01`).catch(() => null);
    const cnt = Number(r?.rows?.[0]?.cnt || 0);
    items.push({ key: "sup_pay", label: "Pending Supplier Payments", status: cnt === 0 ? "Passed" : "Review", detail: cnt === 0 ? "All bills settled" : `${cnt} supplier bills unpaid` });
  }

  if (await tableExists("expense_claims")) {
    const r = await query(`SELECT COUNT(*)::int AS cnt FROM expense_claims WHERE status IN ('Pending','Submitted')`).catch(() => null);
    const cnt = Number(r?.rows?.[0]?.cnt || 0);
    items.push({ key: "exp_pending", label: "Pending Expense Approvals", status: cnt === 0 ? "Passed" : "Review", detail: cnt === 0 ? "No pending approvals" : `${cnt} claims awaiting approval` });
  }

  if (await tableExists("finance_period_locks")) {
    const r = await query(`SELECT is_locked, status FROM finance_period_locks WHERE period_key = $1 LIMIT 1`, [targetPeriod]).catch(() => null);
    const row = r?.rows?.[0];
    items.push({ key: "period_lock", label: "Period Lock Status", status: row ? "Passed" : "Review", detail: row?.is_locked ? `${targetPeriod} is Locked` : `${targetPeriod} is Open` });
  } else {
    items.push({ key: "period_lock", label: "Period Lock Status", status: "Data Unavailable", detail: "No period lock record" });
  }

  return {
    period: targetPeriod,
    passedCount: items.filter((i) => i.status === "Passed").length,
    reviewCount: items.filter((i) => i.status === "Review").length,
    unavailableCount: items.filter((i) => i.status === "Data Unavailable").length,
    items,
  };
}

// ---------------------------------------------------------------------------
// 8. Smart Payment Allocation Preview (FIFO suggestion only, exact paise)
// ---------------------------------------------------------------------------
export interface AllocationCandidate {
  invoiceId: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string | null;
  outstanding: number;
}

export function previewFifoAllocation(receiptAmount: number, candidates: AllocationCandidate[]) {
  let remainingP = Math.max(0, toPaise(receiptAmount));
  const sorted = [...candidates].sort((a, b) => (a.invoiceDate || "9999").localeCompare(b.invoiceDate || "9999"));
  const lines = sorted.map((c) => {
    const outP = Math.max(0, toPaise(c.outstanding));
    const suggestedP = Math.min(remainingP, outP);
    remainingP -= suggestedP;
    return {
      invoiceId: c.invoiceId,
      invoiceNo: c.invoiceNo,
      invoiceDate: c.invoiceDate,
      dueDate: c.dueDate,
      outstandingBefore: fromPaise(outP),
      suggestedAmount: fromPaise(suggestedP),
      remainingAfter: fromPaise(outP - suggestedP),
    };
  });
  return {
    receiptAmount: fromPaise(Math.max(0, toPaise(receiptAmount))),
    totalAllocated: fromPaise(Math.max(0, toPaise(receiptAmount)) - remainingP),
    unallocatedBalance: fromPaise(remainingP),
    lines,
  };
}

// ---------------------------------------------------------------------------
// 9. Payment Milestone Schedule Preview (exact paise, non-blocking)
// ---------------------------------------------------------------------------
export const MILESTONE_PRESETS: Record<string, Array<{ name: string; pct: number }>> = {
  "100_advance": [{ name: "100% Advance", pct: 100 }],
  "50_50": [{ name: "Advance", pct: 50 }, { name: "Balance on Completion", pct: 50 }],
  "50_40_10": [{ name: "Advance", pct: 50 }, { name: "Before Dispatch", pct: 40 }, { name: "After Installation", pct: 10 }],
  "60_30_10": [{ name: "Advance", pct: 60 }, { name: "Before Dispatch", pct: 30 }, { name: "After Installation", pct: 10 }],
  "40_40_20": [{ name: "Advance", pct: 40 }, { name: "Before Dispatch", pct: 40 }, { name: "After Handover", pct: 20 }],
};

export function computeMilestoneSchedulePreview(
  orderTotal: number,
  receivedAmount: number,
  stages: Array<{ name: string; pct: number; dueDate?: string }>
) {
  const totalP = Math.max(0, toPaise(orderTotal));
  let allocatedPctP = 0;
  let cashLeftP = Math.max(0, toPaise(receivedAmount));
  const todayIso = getCurrentBusinessDate();

  const rows = stages.map((st, idx) => {
    const isLast = idx === stages.length - 1;
    const expectedP = isLast ? Math.max(0, totalP - allocatedPctP) : Math.round((totalP * Number(st.pct || 0)) / 100);
    allocatedPctP += expectedP;
    const appliedP = Math.min(cashLeftP, expectedP);
    cashLeftP -= appliedP;
    const pendingP = Math.max(0, expectedP - appliedP);
    const overdue = pendingP > 0 && Boolean(st.dueDate && st.dueDate < todayIso);
    const status = pendingP === 0 ? "Paid" : appliedP > 0 ? "Partial" : overdue ? "Overdue" : "Pending";
    return {
      stage: st.name,
      percentage: Number(st.pct || 0),
      expectedAmount: fromPaise(expectedP),
      appliedAmount: fromPaise(appliedP),
      pendingAmount: fromPaise(pendingP),
      dueDate: st.dueDate || null,
      status,
    };
  });

  return {
    orderTotal: fromPaise(totalP),
    receivedAmount: fromPaise(Math.max(0, toPaise(receivedAmount))),
    advanceExcess: fromPaise(cashLeftP),
    stages: rows,
  };
}

// ---------------------------------------------------------------------------
// 10. Payment Receipt Data (for isolated Titanium Silver Receipt PDF)
// ---------------------------------------------------------------------------
export async function getPaymentReceiptData(paymentId: string) {
  await initDb();
  const id = paymentId.trim();
  if (!id) return null;

  const res = await query(
    `SELECT fcp.*, fo.order_no, fo.client_name AS order_client_name, fo.project_name,
            fo.total_order_value, fa.name AS account_name
     FROM finance_customer_payments fcp
     LEFT JOIN finance_orders fo ON fo.id = fcp.order_id
     LEFT JOIN finance_accounts fa ON fa.id = fcp.account_id
     WHERE fcp.id = $1 LIMIT 1`,
    [id]
  );
  const p = res?.rows?.[0];
  if (!p) return null;

  const compRes = await query(`SELECT name, gstin, pan, data FROM company_info WHERE id = 'primary' LIMIT 1`).catch(() => null);
  const compRow = compRes?.rows?.[0] || {};
  const compData = compRow.data || {};

  let allocations: any[] = [];
  if (await tableExists("customer_payment_allocations")) {
    const aRes = await query(
      `SELECT cpa.allocated_amount, cpa.tds_amount, ci.invoice_no, ci.total_amount, ci.paid_amount
       FROM customer_payment_allocations cpa
       LEFT JOIN customer_invoices ci ON ci.id = cpa.invoice_id
       WHERE cpa.payment_id = $1`,
      [id]
    ).catch(() => null);
    allocations = (aRes?.rows || []).map((a: any) => ({
      invoiceNo: String(a.invoice_no || "-"),
      allocatedAmount: fromPaise(toPaise(a.allocated_amount)),
      tdsAmount: fromPaise(toPaise(a.tds_amount)),
      remainingBalance: fromPaise(Math.max(0, toPaise(a.total_amount) - toPaise(a.paid_amount))),
    }));
  }

  const amt = fromPaise(toPaise(p.amount));
  const status = String(p.status || "Draft");
  return {
    receiptNo: String(p.receipt_no || p.id),
    paymentId: String(p.id),
    receiptDate: fmtIsoDate(p.payment_date) || getCurrentBusinessDate(),
    status,
    isFinalPosted: status === "Posted",
    isReversed: status === "Reversed" || Boolean(p.reversal_of_id),
    customerName: String(p.order_client_name || p.client_id || "Customer"),
    orderNo: String(p.order_no || "-"),
    projectName: String(p.project_name || ""),
    amountReceived: amt,
    amountInWords: amountInWordsINR(amt),
    paymentMode: String(p.payment_mode || "-"),
    paymentType: String(p.payment_type || "Receipt"),
    referenceNo: String(p.transaction_ref || "-"),
    accountName: String(p.account_name || "-"),
    tdsAmount: fromPaise(toPaise(p.tds_amount)),
    retentionAmount: fromPaise(toPaise(p.retention_amount)),
    unallocatedBalance: fromPaise(toPaise(p.unallocated_amount)),
    notes: String(p.notes || ""),
    reversalOfId: p.reversal_of_id ? String(p.reversal_of_id) : null,
    allocations,
    company: {
      name: String(compData.trade_name || compData.legal_name || compRow.name || "AVEN Industrial Automation"),
      legalName: String(compData.legal_name || compRow.name || ""),
      gstin: String(compRow.gstin || compData.gstin || ""),
      pan: String(compRow.pan || compData.pan || ""),
      address: String(compData.address || ""),
      email: String(compData.email || ""),
      phone: String(compData.phone || ""),
    },
  };
}
