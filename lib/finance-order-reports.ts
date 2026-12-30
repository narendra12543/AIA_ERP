import { query, initDb } from "./db";
import { getFYDateRange, normalizeFYCode } from "./financial-year";
import {
  effectiveCustomerPaymentFilterSql,
  effectiveCustomerPaymentSql,
  effectiveSupplierPaymentSql,
} from "./payment-aggregation";

function fmtIsoDate(val: unknown): string {
  if (!val) return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s.slice(0, 10);
}

function r2(n: unknown): number {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export interface OrderFinancialReportFilter {
  fy?: string;
  fromDate?: string;
  toDate?: string;
  orderNo?: string;
  client?: string;
  search?: string;
  lastN?: number;
  selectedIds?: string[];
  limit?: number;
}

async function tableExists(name: string): Promise<boolean> {
  const res = await query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1 LIMIT 1`,
    [name]
  ).catch(() => null);
  return Boolean(res && res.rows.length > 0);
}

function buildOrderDateFilter(filter: OrderFinancialReportFilter, alias = "fo") {
  const where: string[] = [];
  const params: any[] = [];
  const fy = filter.fy && filter.fy !== "ALL" ? normalizeFYCode(filter.fy) : null;
  const range = fy ? getFYDateRange(fy) : null;

  if (filter.fromDate && filter.toDate) {
    params.push(filter.fromDate, filter.toDate);
    where.push(`${alias}.order_date >= $${params.length - 1} AND ${alias}.order_date <= $${params.length}`);
  } else if (range) {
    params.push(range.startDate, range.endDate, range.fy);
    where.push(
      `(${alias}.fy_code = $${params.length} OR (${alias}.order_date >= $${params.length - 2} AND ${alias}.order_date <= $${params.length - 1}))`
    );
  }
  if (filter.orderNo) {
    params.push(`%${filter.orderNo.trim().toLowerCase()}%`);
    where.push(`LOWER(${alias}.order_no) LIKE $${params.length}`);
  }
  if (filter.client) {
    params.push(`%${filter.client.trim().toLowerCase()}%`);
    where.push(`LOWER(${alias}.client_name) LIKE $${params.length}`);
  }
  if (filter.search) {
    params.push(`%${filter.search.trim().toLowerCase()}%`);
    where.push(
      `(LOWER(${alias}.order_no) LIKE $${params.length} OR LOWER(${alias}.client_name) LIKE $${params.length} OR LOWER(COALESCE(${alias}.project_name,'')) LIKE $${params.length} OR LOWER(COALESCE(${alias}.quotation_no,'')) LIKE $${params.length})`
    );
  }
  if (filter.selectedIds && filter.selectedIds.length > 0) {
    params.push(filter.selectedIds);
    where.push(`(${alias}.id = ANY($${params.length}::text[]) OR ${alias}.order_no = ANY($${params.length}::text[]))`);
  }
  return { whereSql: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "", params };
}

/**
 * 01. Consolidated Order Financial Summary
 * Aggregates each transaction source independently to prevent duplicate row multiplication.
 * Never counts PI/Draft/Cancelled as finalized billing; never double-counts supplier bills & payments.
 */
export async function computeOrderFinancialSummary(filter: OrderFinancialReportFilter = {}) {
  await initDb();
  if (!(await tableExists("finance_orders"))) {
    return { rows: [], totals: {}, tableMissing: true };
  }

  const [hasInvoices, hasPayments, hasBills, hasSupPays, hasExpenses] = await Promise.all([
    tableExists("customer_invoices"),
    tableExists("finance_customer_payments"),
    tableExists("supplier_invoices"),
    tableExists("supplier_payments"),
    tableExists("expense_claims"),
  ]);

  const { whereSql, params } = buildOrderDateFilter(filter, "fo");
  const limitNum =
    filter.lastN && filter.lastN > 0
      ? Math.min(filter.lastN, 5000)
      : Math.min(filter.limit || 2000, 50000);
  params.push(limitNum);

  const invJoin = hasInvoices
    ? `LEFT JOIN (
         SELECT order_id,
                COUNT(*) FILTER (WHERE status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note', 'Credit Note'))::int AS invoice_count,
                COALESCE(SUM(CASE
                  WHEN status = 'Finalized' AND invoice_type = 'Credit Note' THEN -ABS(COALESCE(taxable_value, 0))
                  WHEN status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note') THEN COALESCE(taxable_value, 0)
                  ELSE 0 END), 0)::numeric AS billed_basic,
                COALESCE(SUM(CASE
                  WHEN status = 'Finalized' AND invoice_type = 'Credit Note' THEN -ABS(COALESCE(tax_amount, 0))
                  WHEN status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note') THEN COALESCE(tax_amount, 0)
                  ELSE 0 END), 0)::numeric AS billed_gst,
                COALESCE(SUM(CASE
                  WHEN status = 'Finalized' AND invoice_type = 'Credit Note' THEN -ABS(COALESCE(total_amount, 0))
                  WHEN status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note') THEN COALESCE(total_amount, 0)
                  ELSE 0 END), 0)::numeric AS total_billed,
                COALESCE(SUM(CASE
                  WHEN status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Debit Note')
                    THEN GREATEST(0, COALESCE(total_amount, 0) - COALESCE(paid_amount, 0))
                  ELSE 0 END), 0)::numeric AS invoice_due
         FROM customer_invoices
         WHERE order_id IS NOT NULL
         GROUP BY order_id
       ) inv ON inv.order_id = fo.id`
    : `LEFT JOIN (SELECT NULL::text AS order_id, 0::int AS invoice_count, 0::numeric AS billed_basic, 0::numeric AS billed_gst, 0::numeric AS total_billed, 0::numeric AS invoice_due) inv ON false`;

  const payJoin = hasPayments
    ? `LEFT JOIN (
         SELECT fcp.order_id,
                COUNT(*) FILTER (WHERE ${effectiveCustomerPaymentFilterSql("fcp")})::int AS valid_payment_count,
                COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS received_amount,
                COALESCE(SUM(CASE WHEN ${effectiveCustomerPaymentFilterSql("fcp")} THEN COALESCE(fcp.tds_amount, 0) ELSE 0 END), 0)::numeric AS tds_amount,
                COALESCE(SUM(CASE WHEN ${effectiveCustomerPaymentFilterSql("fcp")} THEN COALESCE(fcp.retention_amount, 0) ELSE 0 END), 0)::numeric AS retention_amount,
                COALESCE(SUM(CASE WHEN ${effectiveCustomerPaymentFilterSql("fcp")} THEN COALESCE(fcp.unallocated_amount, 0) ELSE 0 END), 0)::numeric AS advance_unallocated
         FROM finance_customer_payments fcp
         WHERE fcp.order_id IS NOT NULL
         GROUP BY fcp.order_id
       ) pay ON pay.order_id = fo.id`
    : `LEFT JOIN (SELECT NULL::text AS order_id, 0::int AS valid_payment_count, 0::numeric AS received_amount, 0::numeric AS tds_amount, 0::numeric AS retention_amount, 0::numeric AS advance_unallocated) pay ON false`;

  const billJoin = hasBills
    ? `LEFT JOIN (
         SELECT finance_order_id AS order_id,
                COUNT(*) FILTER (WHERE COALESCE(status, 'Posted') NOT IN ('Cancelled', 'Draft'))::int AS bill_count,
                COALESCE(SUM(CASE WHEN COALESCE(status, 'Posted') NOT IN ('Cancelled', 'Draft') THEN COALESCE(total_amount, 0) ELSE 0 END), 0)::numeric AS bill_total
         FROM supplier_invoices
         WHERE finance_order_id IS NOT NULL
         GROUP BY finance_order_id
       ) sb ON sb.order_id = fo.id`
    : `LEFT JOIN (SELECT NULL::text AS order_id, 0::int AS bill_count, 0::numeric AS bill_total) sb ON false`;

  const spJoin =
    hasSupPays && hasBills
      ? `LEFT JOIN (
           SELECT si.finance_order_id AS order_id,
                  COALESCE(SUM(${effectiveSupplierPaymentSql("sp")}), 0)::numeric AS paid_to_suppliers
           FROM supplier_payments sp
           INNER JOIN supplier_invoices si ON si.id = sp.supplier_invoice_id
           WHERE si.finance_order_id IS NOT NULL
           GROUP BY si.finance_order_id
         ) spagg ON spagg.order_id = fo.id`
      : `LEFT JOIN (SELECT NULL::text AS order_id, 0::numeric AS paid_to_suppliers) spagg ON false`;

  const expJoin = hasExpenses
    ? `LEFT JOIN (
         SELECT order_id,
                COALESCE(SUM(CASE WHEN status IN ('Approved', 'Partially Approved', 'Reimbursed', 'Settled') THEN COALESCE(approved_amount, amount, 0) ELSE 0 END), 0)::numeric AS direct_expenses
         FROM expense_claims
         WHERE order_id IS NOT NULL
         GROUP BY order_id
       ) ex ON ex.order_id = fo.id`
    : `LEFT JOIN (SELECT NULL::text AS order_id, 0::numeric AS direct_expenses) ex ON false`;

  const res = await query(
    `SELECT fo.id, fo.order_no, fo.order_date, fo.fy_code, fo.client_name, fo.project_name,
            fo.quotation_no, fo.order_status, fo.payment_status,
            fo.basic_value, fo.gst_rate, fo.gst_amount, fo.total_order_value,
            COALESCE(inv.invoice_count, 0)::int AS invoice_count,
            COALESCE(inv.billed_basic, 0)::numeric AS billed_basic,
            COALESCE(inv.billed_gst, 0)::numeric AS billed_gst,
            COALESCE(inv.total_billed, 0)::numeric AS total_billed,
            COALESCE(inv.invoice_due, 0)::numeric AS invoice_due,
            COALESCE(pay.valid_payment_count, 0)::int AS valid_payment_count,
            COALESCE(pay.received_amount, 0)::numeric AS received_amount,
            COALESCE(pay.tds_amount, 0)::numeric AS tds_amount,
            COALESCE(pay.retention_amount, 0)::numeric AS retention_amount,
            COALESCE(pay.advance_unallocated, 0)::numeric AS advance_unallocated,
            COALESCE(sb.bill_count, 0)::int AS supplier_bill_count,
            COALESCE(sb.bill_total, 0)::numeric AS supplier_bill_value,
            COALESCE(spagg.paid_to_suppliers, 0)::numeric AS paid_to_suppliers,
            COALESCE(ex.direct_expenses, 0)::numeric AS direct_expenses
     FROM finance_orders fo
     ${invJoin}
     ${payJoin}
     ${billJoin}
     ${spJoin}
     ${expJoin}
     ${whereSql}
     ORDER BY fo.order_date DESC NULLS LAST, fo.order_no DESC, fo.id DESC
     LIMIT $${params.length}`,
    params
  );

  const totals = {
    order_count: 0,
    basic_amount: 0,
    gst_amount: 0,
    total_order_value: 0,
    invoice_count: 0,
    billed_basic: 0,
    invoice_gst: 0,
    total_billed: 0,
    unbilled_basic: 0,
    valid_payment_count: 0,
    received: 0,
    tds_amount: 0,
    retention_amount: 0,
    advance_unallocated: 0,
    supplier_bill_count: 0,
    supplier_bill_value: 0,
    paid_out: 0,
    invoice_due: 0,
    order_outstanding: 0,
    net_cash: 0,
    actual_cost: 0,
    profit: 0,
    profit_margin: 0,
  };

  const rows = (res?.rows || []).map((row: any) => {
    const basicMissing = row.basic_value === null || row.basic_value === undefined;
    const gstMissing = row.gst_amount === null || row.gst_amount === undefined;
    const basic = basicMissing ? null : r2(row.basic_value);
    const gst = gstMissing ? null : r2(row.gst_amount);
    const totalOrder = r2(row.total_order_value);
    const billedBasic = r2(row.billed_basic);
    const invGst = r2(row.billed_gst);
    const totalBilled = r2(row.total_billed);
    const unbilledBasic = basic === null ? null : r2(basic - billedBasic);
    const received = r2(row.received_amount);
    const supBillVal = r2(row.supplier_bill_value);
    const paidToSup = r2(row.paid_to_suppliers);
    const directExp = r2(row.direct_expenses);
    // Do NOT count a supplier bill and its payment twice as costs.
    const actualCost = r2(supBillVal + directExp);
    const paidOut = r2(paidToSup + directExp);
    const orderOutstanding = r2(totalOrder - received);
    const netCash = r2(received - paidOut);
    // Revenue basis for profit: actual basic value (excl. GST) if stored; never invent 18% GST.
    const profit = basic === null ? null : r2(basic - actualCost);
    const profitMargin = basic && basic > 0 && profit !== null ? r2((profit / basic) * 100) : null;

    totals.order_count += 1;
    if (basic !== null) totals.basic_amount = r2(totals.basic_amount + basic);
    if (gst !== null) totals.gst_amount = r2(totals.gst_amount + gst);
    totals.total_order_value = r2(totals.total_order_value + totalOrder);
    totals.invoice_count += Number(row.invoice_count || 0);
    totals.billed_basic = r2(totals.billed_basic + billedBasic);
    totals.invoice_gst = r2(totals.invoice_gst + invGst);
    totals.total_billed = r2(totals.total_billed + totalBilled);
    if (unbilledBasic !== null) totals.unbilled_basic = r2(totals.unbilled_basic + unbilledBasic);
    totals.valid_payment_count += Number(row.valid_payment_count || 0);
    totals.received = r2(totals.received + received);
    totals.tds_amount = r2(totals.tds_amount + r2(row.tds_amount));
    totals.retention_amount = r2(totals.retention_amount + r2(row.retention_amount));
    totals.advance_unallocated = r2(totals.advance_unallocated + r2(row.advance_unallocated));
    totals.supplier_bill_count += Number(row.supplier_bill_count || 0);
    totals.supplier_bill_value = r2(totals.supplier_bill_value + supBillVal);
    totals.paid_out = r2(totals.paid_out + paidOut);
    totals.invoice_due = r2(totals.invoice_due + r2(row.invoice_due));
    totals.order_outstanding = r2(totals.order_outstanding + orderOutstanding);
    totals.net_cash = r2(totals.net_cash + netCash);
    totals.actual_cost = r2(totals.actual_cost + actualCost);
    if (profit !== null) totals.profit = r2(totals.profit + profit);

    return {
      id: row.id,
      order_no: row.order_no,
      order_date: fmtIsoDate(row.order_date),
      client_name: row.client_name,
      project_name: row.project_name || "",
      quotation_no: row.quotation_no || "",
      order_status: row.order_status || "",
      payment_status: row.payment_status || "Pending Payment",
      basic_amount: basic,
      gst_rate: row.gst_rate !== null && row.gst_rate !== undefined ? Number(row.gst_rate) : null,
      gst_amount: gst,
      total_order_value: totalOrder,
      invoice_count: Number(row.invoice_count || 0),
      billed_basic: billedBasic,
      invoice_gst: invGst,
      total_billed: totalBilled,
      unbilled_basic: unbilledBasic,
      valid_payment_count: Number(row.valid_payment_count || 0),
      received,
      tds_amount: r2(row.tds_amount),
      retention_amount: r2(row.retention_amount),
      advance_unallocated: r2(row.advance_unallocated),
      supplier_bill_count: Number(row.supplier_bill_count || 0),
      supplier_bill_value: supBillVal,
      paid_out: paidOut,
      invoice_due: r2(row.invoice_due),
      order_outstanding: orderOutstanding,
      net_cash: netCash,
      actual_cost: actualCost,
      profit,
      profit_margin: profitMargin,
      incomplete_tax_data: basicMissing || gstMissing,
    };
  });

  totals.profit_margin =
    totals.basic_amount > 0 ? r2((totals.profit / totals.basic_amount) * 100) : 0;

  return { rows, totals, tableMissing: false };
}

/**
 * 02. Detailed Individual Order Financial Statement (all linked record sections)
 */
export async function computeDetailedOrderStatement(orderIdOrNo: string) {
  await initDb();
  const key = String(orderIdOrNo || "").trim();
  if (!key) return null;

  const ordRes = await query(
    `SELECT * FROM finance_orders WHERE id = $1 OR order_no = $1 LIMIT 1`,
    [key]
  );
  const order = ordRes?.rows?.[0];
  if (!order) return null;

  const baseQuoteNo = String(order.quotation_no || "").replace(/(?:-R\d+)+$/i, "").trim();

  const [
    itemsRes,
    quotesRes,
    invRes,
    payRes,
    poRes,
    billRes,
    supPayRes,
    expRes,
    challanRes,
  ] = await Promise.all([
    query(`SELECT * FROM finance_order_items WHERE order_id = $1 ORDER BY sort_order ASC`, [order.id]).catch(() => ({ rows: [] })),
    baseQuoteNo
      ? query(
          `SELECT id, quotation_no, date, status, COALESCE(version, 1) AS version, total, client_name
           FROM quotes WHERE quotation_no = $1 OR quotation_no LIKE $2 ORDER BY date ASC, quotation_no ASC`,
          [baseQuoteNo, `${baseQuoteNo}-R%`]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(`SELECT * FROM customer_invoices WHERE order_id = $1 ORDER BY invoice_date ASC, invoice_no ASC`, [order.id]).catch(() => ({ rows: [] })),
    query(`SELECT * FROM finance_customer_payments WHERE order_id = $1 ORDER BY payment_date ASC NULLS LAST, created_at ASC`, [order.id]).catch(() => ({ rows: [] })),
    query(`SELECT * FROM purchase_orders WHERE finance_order_id = $1 ORDER BY po_date ASC`, [order.id]).catch(() => ({ rows: [] })),
    query(`SELECT * FROM supplier_invoices WHERE finance_order_id = $1 ORDER BY invoice_date ASC`, [order.id]).catch(() => ({ rows: [] })),
    query(
      `SELECT sp.*, si.invoice_no AS bill_no, si.vendor_name AS supplier_name
       FROM supplier_payments sp
       INNER JOIN supplier_invoices si ON si.id = sp.supplier_invoice_id
       WHERE si.finance_order_id = $1
       ORDER BY sp.payment_date ASC NULLS LAST`,
      [order.id]
    ).catch(() => ({ rows: [] })),
    query(`SELECT * FROM expense_claims WHERE order_id = $1 ORDER BY expense_date ASC`, [order.id]).catch(() => ({ rows: [] })),
    query(`SELECT * FROM delivery_challans WHERE order_id = $1 ORDER BY challan_date ASC`, [order.id]).catch(() => ({ rows: [] })),
  ]);

  const invoices = invRes?.rows || [];
  const proformaInvoices = invoices.filter((i: any) => i.invoice_type === "Proforma Invoice");
  const taxInvoices = invoices.filter((i: any) => i.invoice_type === "Tax Invoice");
  const creditDebitNotes = invoices.filter((i: any) => i.invoice_type === "Credit Note" || i.invoice_type === "Debit Note");

  const expenses = expRes?.rows || [];
  const expByCat = {
    material: expenses.filter((e: any) => /material|raw|hardware/i.test(String(e.category_name || e.category || ""))),
    labour: expenses.filter((e: any) => /labo(u)?r|worker|wage/i.test(String(e.category_name || e.category || ""))),
    transport: expenses.filter((e: any) => /transport|freight|courier|logistics/i.test(String(e.category_name || e.category || ""))),
    installation: expenses.filter((e: any) => /install|site|commissioning/i.test(String(e.category_name || e.category || ""))),
    other: expenses.filter(
      (e: any) =>
        !/material|raw|hardware|labo(u)?r|worker|wage|transport|freight|courier|logistics|install|site|commissioning/i.test(
          String(e.category_name || e.category || "")
        )
    ),
  };

  const summaryRes = await computeOrderFinancialSummary({ selectedIds: [order.id], limit: 1 });
  return {
    order,
    summary: summaryRes.rows[0] || null,
    quotations: quotesRes?.rows || [],
    items: itemsRes?.rows || [],
    proformaInvoices,
    taxInvoices,
    creditDebitNotes,
    payments: payRes?.rows || [],
    purchaseOrders: poRes?.rows || [],
    supplierBills: billRes?.rows || [],
    supplierPayments: supPayRes?.rows || [],
    expensesByCategory: expByCat,
    deliveryChallans: challanRes?.rows || [],
  };
}

/**
 * 11. Monthly / Quarterly / Yearly Financial Breakup
 */
export async function computeOrderPeriodBreakup(
  granularity: "monthly" | "quarterly" | "yearly",
  filter: OrderFinancialReportFilter = {}
) {
  const { rows } = await computeOrderFinancialSummary({ ...filter, limit: 50000 });
  const map = new Map<string, any>();
  for (const r of rows) {
    const dt = String(r.order_date || "");
    if (!dt || dt.length < 7) continue;
    const yr = Number(dt.slice(0, 4));
    const mo = Number(dt.slice(5, 7));
    const bucket =
      granularity === "yearly"
        ? String(yr)
        : granularity === "quarterly"
        ? `${yr}-Q${Math.floor((mo - 1) / 3) + 1}`
        : `${yr}-${String(mo).padStart(2, "0")}`;
    const cur = map.get(bucket) || {
      period: bucket,
      order_count: 0,
      basic_amount: 0,
      gst_amount: 0,
      total_order_value: 0,
      total_billed: 0,
      received: 0,
      paid_out: 0,
      net_cash: 0,
      actual_cost: 0,
      profit: 0,
    };
    cur.order_count += 1;
    if (r.basic_amount !== null) cur.basic_amount = r2(cur.basic_amount + r.basic_amount);
    if (r.gst_amount !== null) cur.gst_amount = r2(cur.gst_amount + r.gst_amount);
    cur.total_order_value = r2(cur.total_order_value + r.total_order_value);
    cur.total_billed = r2(cur.total_billed + r.total_billed);
    cur.received = r2(cur.received + r.received);
    cur.paid_out = r2(cur.paid_out + r.paid_out);
    cur.net_cash = r2(cur.net_cash + r.net_cash);
    cur.actual_cost = r2(cur.actual_cost + r.actual_cost);
    if (r.profit !== null) cur.profit = r2(cur.profit + r.profit);
    map.set(bucket, cur);
  }
  return Array.from(map.values()).sort((a, b) => a.period.localeCompare(b.period));
}

/**
 * 12. Payment Reconciliation & Exceptions (strictly read-only diagnostic report)
 */
export async function computePaymentReconciliationExceptions(fy?: string) {
  await initDb();
  const [hasPay, hasBills] = await Promise.all([
    tableExists("finance_customer_payments"),
    tableExists("supplier_invoices"),
  ]);
  const exceptions: any[] = [];

  if (hasPay) {
    const res = await query(
      `SELECT fcp.id, fcp.order_id, fo.order_no, fcp.client_id, fcp.payment_date,
              fcp.amount, fcp.status, fcp.payment_type, fcp.reversal_of_id, fcp.transaction_ref, fcp.notes
       FROM finance_customer_payments fcp
       LEFT JOIN finance_orders fo ON fo.id = fcp.order_id
       WHERE ($1 = 'ALL' OR fcp.fy_code = $1)
       ORDER BY fcp.payment_date DESC NULLS LAST, fcp.created_at DESC
       LIMIT 2000`,
      [fy && fy !== "ALL" ? normalizeFYCode(fy) : "ALL"]
    );
    const rows = res?.rows || [];
    const byId = new Map<string, any>();
    for (const r of rows) byId.set(String(r.id), r);

    for (const r of rows) {
      const amt = Number(r.amount || 0);
      const revOf = String(r.reversal_of_id || "").trim();
      if (!r.order_id) {
        exceptions.push({
          type: "Unlinked Customer Payment",
          severity: "Warning",
          ref: r.transaction_ref || r.id,
          date: fmtIsoDate(r.payment_date),
          party: r.client_id || "Unknown",
          amount: r2(amt),
          detail: "Payment is not linked to any confirmed order (On-Account / Advance).",
        });
      }
      if (amt < 0 && !revOf && r.status !== "Refund") {
        exceptions.push({
          type: "Unlinked Negative Entry",
          severity: "Review",
          ref: r.transaction_ref || r.id,
          date: fmtIsoDate(r.payment_date),
          party: r.order_no || r.client_id || "Unknown",
          amount: r2(amt),
          detail: `Historical negative ${r.status} entry without explicit reversal_of_id linkage.`,
        });
      }
      if (revOf && !byId.has(revOf)) {
        exceptions.push({
          type: "Orphan Reversal Link",
          severity: "Review",
          ref: r.transaction_ref || r.id,
          date: fmtIsoDate(r.payment_date),
          party: r.order_no || r.client_id || "Unknown",
          amount: r2(amt),
          detail: `Points to original payment ${revOf} outside current FY filter or missing.`,
        });
      }
    }
  }

  if (hasBills) {
    const unlinkedBills = await query(
      `SELECT id, invoice_no, vendor_name, invoice_date, total_amount, status
       FROM supplier_invoices
       WHERE finance_order_id IS NULL AND COALESCE(status, 'Posted') NOT IN ('Cancelled')
       ORDER BY invoice_date DESC NULLS LAST
       LIMIT 500`
    ).catch(() => ({ rows: [] }));
    for (const b of unlinkedBills?.rows || []) {
      exceptions.push({
        type: "Unlinked Supplier Bill",
        severity: "Info",
        ref: b.invoice_no || b.id,
        date: fmtIsoDate(b.invoice_date),
        party: b.vendor_name || "Vendor",
        amount: r2(b.total_amount),
        detail: "Purchase bill has no linked finance_order_id (Overhead / General Inventory).",
      });
    }
  }

  return exceptions;
}
