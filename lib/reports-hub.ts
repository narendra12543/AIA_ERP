import { query } from "./db";
import { getFYDateRange, normalizeFYCode, getCurrentFY } from "./financial-year";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import {
  buildPaymentContext,
  effectiveCustomerPaymentSql,
  effectiveSupplierPaymentSql,
  isEffectiveCustomerPaymentRow,
  sumEffectiveCustomerPayments,
  sumEffectiveSupplierPayments,
} from "./payment-aggregation";

export type ReportsHubType =
  | "business_insights"
  | "sales_register"
  | "purchase_register"
  | "po_register"
  | "challan_register"
  | "import_register"
  | "stock_valuation"
  | "customer_payment_register"
  | "supplier_payment_register"
  | "bank_cash_book"
  | "outstanding_receivables"
  | "outstanding_payables"
  | "expense_register"
  | "gst_summary"
  | "day_book"
  | "trial_balance"
  | "profit_and_loss";

export interface ReportFilterParams {
  reportType: ReportsHubType;
  fy?: string;
  periodPreset?: "full_fy" | "this_month" | "last_month" | "quarter" | "custom";
  month?: string;
  quarter?: string;
  fromDate?: string;
  toDate?: string;
  client?: string;
  supplier?: string;
  orderNo?: string;
  gstType?: string;
  paymentStatus?: string;
  docStatus?: string;
  search?: string;
  page?: number;
  limit?: number;
  exportAll?: boolean;
}

export interface ReportColumnDef {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  isCurrency?: boolean;
}

export function canAccessSpecificReport(user: any, reportType: ReportsHubType): boolean {
  if (!user) return false;
  if (isCanonicalAdminSubject(user)) return true;

  const confidentialTypes: ReportsHubType[] = ["business_insights", "profit_and_loss", "gst_summary", "trial_balance", "day_book", "bank_cash_book"];
  if (confidentialTypes.includes(reportType)) {
    return (
      hasPermission(user, "reports.confidential") ||
      hasPermission(user, "finance.reports") ||
      hasPermission(user, "finance.dashboard")
    );
  }
  if (reportType === "po_register" || reportType === "purchase_register" || reportType === "supplier_payment_register" || reportType === "outstanding_payables" || reportType === "import_register" || reportType === "stock_valuation") {
    return (
      hasPermission(user, "reports.view") ||
      hasPermission(user, "finance.reports") ||
      hasPermission(user, "purchase_order.view_all") ||
      hasPermission(user, "purchase_order.approve")
    );
  }
  return (
    hasPermission(user, "reports.view") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "reports.export")
  );
}

function toIsoDateStr(d: unknown): string {
  if (!d) return "";
  if (d instanceof Date) {
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const raw = String(d).trim();
  if (!raw) return "";
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  }
  return "";
}

function resolveDateBounds(params: ReportFilterParams): { startDate?: string; endDate?: string; periodLabel: string } {
  const fy = (params.fy || getCurrentFY()).trim();
  const preset = params.periodPreset;
  const fromDate = (params.fromDate || "").trim();
  const toDate = (params.toDate || "").trim();
  const month = (params.month || "").trim();
  const quarter = (params.quarter || "").trim();

  if (preset === "this_month" || preset === "last_month") {
    // Use IST wall clock date cleanly for Indian business months
    const nowIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    let y = nowIst.getFullYear();
    let m = nowIst.getMonth() + 1;
    if (preset === "last_month") {
      m -= 1;
      if (m <= 0) {
        m = 12;
        y -= 1;
      }
    }
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDate: `${ym}-01`,
      endDate: `${ym}-${String(lastDay).padStart(2, "0")}`,
      periodLabel: preset === "this_month" ? `This Month (${ym})` : `Last Month (${ym})`,
    };
  }

  if (preset !== "full_fy") {
    if (fromDate && toDate) {
      return { startDate: fromDate, endDate: toDate, periodLabel: `${fromDate} to ${toDate}` };
    }
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [y, m] = month.split("-").map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      return {
        startDate: `${month}-01`,
        endDate: `${month}-${String(lastDay).padStart(2, "0")}`,
        periodLabel: `Month ${month}`,
      };
    }
  }

  if (fy && fy !== "ALL") {
    const norm = normalizeFYCode(fy);
    const r = getFYDateRange(norm);
    const sy = parseInt(norm.slice(0, 4), 10);
    if (preset !== "full_fy") {
      if (quarter === "Q1") return { startDate: `${sy}-04-01`, endDate: `${sy}-06-30`, periodLabel: `${norm} Q1 (Apr-Jun)` };
      if (quarter === "Q2") return { startDate: `${sy}-07-01`, endDate: `${sy}-09-30`, periodLabel: `${norm} Q2 (Jul-Sep)` };
      if (quarter === "Q3") return { startDate: `${sy}-10-01`, endDate: `${sy}-12-31`, periodLabel: `${norm} Q3 (Oct-Dec)` };
      if (quarter === "Q4") return { startDate: `${sy + 1}-01-01`, endDate: `${sy + 1}-03-31`, periodLabel: `${norm} Q4 (Jan-Mar)` };
    }
    return { startDate: r.startDate, endDate: r.endDate, periodLabel: `FY ${norm} (Full FY)` };
  }
  return { periodLabel: "All Financial Years" };
}

function matchesSearchAndText(val: unknown, needle?: string): boolean {
  if (!needle) return true;
  return String(val || "").toLowerCase().includes(needle.toLowerCase());
}

export function formatReadableReconReason(raw?: string | null): string {
  const txt = String(raw || "").trim();
  if (!txt) return "Historical billing record requires verification";
  const parts = txt.split(/;\s*/).map((p) => {
    const low = p.toLowerCase();
    if (low.includes("duplicate")) return "Duplicate or placeholder invoice number";
    if (low.includes("tax_invoice_amount") || low.includes("amount")) return "Invoice amount missing";
    if (low.includes("tax_invoice_date") || low.includes("invoice_date") || low.includes("date")) return "Invoice date missing";
    if (low.includes("place_of_supply") || low.includes("state")) return "Customer state / Place of Supply missing";
    if (low.includes("gstin")) return "Customer GSTIN incomplete";
    return p;
  });
  return Array.from(new Set(parts)).join(" · ");
}

export async function generateReportsHubPayload(
  user: any,
  rawParams: ReportFilterParams
): Promise<{
  reportType: ReportsHubType;
  title: string;
  periodLabel: string;
  columns: ReportColumnDef[];
  rows: any[];
  allFilteredCount: number;
  page: number;
  limit: number;
  totalPages: number;
  totals: Record<string, number>;
  summaryCards: Array<{ label: string; value: number; isCurrency?: boolean; note?: string }>;
  billingSummaryCards?: Array<{ label: string; value: number; isCurrency?: boolean; note?: string }>;
  monthlyChart?: Array<{ month: string; ordersConfirmed: number; invoicedSales: number; receipts: number; purchases: number; expenses: number }>;
  reconciliationNote?: string;
  pendingReconciliation?: { count: number; totalAmount: number; reasons: string[] };
}> {
  const reportType = rawParams.reportType;
  const { startDate, endDate, periodLabel } = resolveDateBounds(rawParams);
  const page = Math.max(1, Number(rawParams.page || 1));
  const maxLimit = rawParams.exportAll ? 10000 : 200;
  const limit = Math.min(maxLimit, Math.max(1, Number(rawParams.limit || (rawParams.exportAll ? 10000 : 25))));
  const search = (rawParams.search || "").trim().toLowerCase();
  const clientFilter = (rawParams.client || "").trim().toLowerCase();
  const supplierFilter = (rawParams.supplier || "").trim().toLowerCase();
  const orderFilter = (rawParams.orderNo || "").trim().toLowerCase();
  const gstFilter = (rawParams.gstType || "all").trim().toUpperCase();
  const payFilter = (rawParams.paymentStatus || "all").trim().toLowerCase();
  const docFilter = (rawParams.docStatus || "all").trim().toLowerCase();

  const inDateRange = (d: unknown) => {
    const s = toIsoDateStr(d);
    if (!startDate || !endDate) return true;
    if (!s) return false;
    return s >= startDate && s <= endDate;
  };

  const targetFyNorm = rawParams.fy && rawParams.fy !== "ALL" ? normalizeFYCode(rawParams.fy) : null;
  const isFullFyOrAll =
    !rawParams.periodPreset ||
    rawParams.periodPreset === "full_fy" ||
    rawParams.fy === "ALL";
  const matchesPaymentPeriod = (paymentDate: unknown, rowFy: unknown): boolean => {
    if (inDateRange(paymentDate)) return true;
    const hasDate = Boolean(toIsoDateStr(paymentDate));
    // Only attribute undated receipts by FY if fy_code was explicitly recorded on that payment
    if (!hasDate && isFullFyOrAll) {
      if (!targetFyNorm) return true;
      const rawRowFy = String(rowFy || "").trim();
      if (!rawRowFy) return false;
      return normalizeFYCode(rawRowFy) === targetFyNorm;
    }
    return false;
  };

  if (reportType === "business_insights") {
    const [qRes, ordRes, invRes, pendInvRes, neverIssuedRes, payRes, spRes, directCostRes, expRes] = await Promise.all([
      query(`SELECT date, COALESCE(total, 0) AS total, COALESCE(data->>'status', 'Draft') AS status FROM quotes`, []),
      query(`SELECT id, order_no, order_date::text AS order_date, basic_value, total_order_value, order_status FROM finance_orders`, []),
      query(`SELECT id, invoice_date::text AS invoice_date, invoice_type, total_amount, taxable_value, status FROM customer_invoices WHERE status = 'Finalized'`, []),
      query(`SELECT id, invoice_no, invoice_date::text AS invoice_date, total_amount, reconciliation_reason FROM customer_invoices WHERE status = 'Pending Reconciliation'`, []),
      query(`SELECT COUNT(*)::int AS cnt FROM customer_invoices WHERE status = 'Never Issued'`, []).catch(() => ({ rows: [{ cnt: 0 }] })),
      query(`SELECT id, order_id, payment_date::text AS payment_date, fy_code, COALESCE(date_missing_flag, false) AS date_missing_flag, amount, status, payment_type, reversal_of_id, notes FROM finance_customer_payments`, []),
      query(`SELECT finance_order_id, invoice_date::text AS invoice_date, subtotal, total_amount, paid_amount, payment_status FROM supplier_invoices WHERE COALESCE(status, 'Posted') <> 'Cancelled'`, []),
      query(
        `SELECT foi.order_id, fo.order_date::text AS order_date, fo.order_status, COALESCE(SUM(foi.total_cost), 0)::numeric AS direct_cost
         FROM finance_order_items foi
         JOIN finance_orders fo ON fo.id = foi.order_id
         GROUP BY foi.order_id, fo.order_date, fo.order_status`,
        []
      ).catch(() => ({ rows: [] })),
      query(`SELECT expense_date::text AS expense_date, COALESCE(approved_amount, amount) AS amt, status FROM expense_claims WHERE status IN ('Approved','Partially Approved','Reimbursed','Settled')`, []),
    ]);
    if (!qRes || !ordRes || !invRes || !pendInvRes || !payRes || !spRes || !expRes) {
      throw new Error("Database query failed while aggregating Business Insights.");
    }

    const quotesFiltered = qRes.rows.filter((r) => inDateRange(r.date));
    const ordersFiltered = ordRes.rows.filter((r) => inDateRange(r.order_date) && r.order_status !== "Cancelled");
    const invFiltered = invRes.rows.filter((r) => inDateRange(r.invoice_date));
    const pendInvFiltered = pendInvRes.rows.filter((r) => !r.invoice_date || inDateRange(r.invoice_date));
    const neverIssuedCount = Number(neverIssuedRes?.rows?.[0]?.cnt || 0);
    const custPayCtx = buildPaymentContext(payRes.rows);
    const postedPayFiltered = payRes.rows.filter((r) => isEffectiveCustomerPaymentRow(r, custPayCtx) && matchesPaymentPeriod(r.payment_date, r.fy_code));
    const undatedReceiptCount = postedPayFiltered.filter((r) => !toIsoDateStr(r.payment_date) || r.date_missing_flag).length;
    const spFiltered = spRes.rows.filter((r) => inDateRange(r.invoice_date));
    const billedOrderIds = new Set<string>(
      spRes.rows.map((r: any) => String(r.finance_order_id || "").trim()).filter(Boolean)
    );
    const directOrderCostFiltered = (directCostRes?.rows || []).filter(
      (r: any) =>
        r.order_status !== "Cancelled" &&
        inDateRange(r.order_date) &&
        !billedOrderIds.has(String(r.order_id || "").trim())
    );
    const directOrderCosts = directOrderCostFiltered.reduce((s: number, r: any) => s + Number(r.direct_cost || 0), 0);
    const expFiltered = expRes.rows.filter((r) => inDateRange(r.expense_date));

    const confirmedOrderValue = ordersFiltered.reduce((s, r) => s + Number(r.total_order_value || 0), 0);
    const confirmedOrderBasic = ordersFiltered.reduce((s, r) => s + Number(r.basic_value || 0), 0);
    const actualSalesTurnover = invFiltered.reduce((s, r) => {
      if (r.invoice_type === "Credit Note") return s - Number(r.total_amount || 0);
      if (r.invoice_type === "Proforma Invoice") return s;
      return s + Number(r.total_amount || 0);
    }, 0);
    const actualSalesTaxable = invFiltered.reduce((s, r) => {
      if (r.invoice_type === "Credit Note") return s - Number(r.taxable_value || 0);
      if (r.invoice_type === "Proforma Invoice") return s;
      return s + Number(r.taxable_value || 0);
    }, 0);
    const pendingReconAmt = pendInvFiltered.reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const customerReceipts = sumEffectiveCustomerPayments(postedPayFiltered, payRes.rows);
    const billedSupplierCosts = spFiltered.reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const billedSupplierTaxable = spFiltered.reduce((s, r) => s + Number(r.subtotal ?? r.total_amount ?? 0), 0);
    const purchaseCosts = billedSupplierCosts + directOrderCosts;
    const approvedExpenses = expFiltered.reduce((s, r) => s + Number(r.amt || 0), 0);
    const estimatedOrderProfit = confirmedOrderBasic - billedSupplierTaxable - directOrderCosts - approvedExpenses;
    const accountingProfit = actualSalesTaxable - billedSupplierTaxable - approvedExpenses;

    // Outstanding across active orders & supplier bills
    const allOrdPayMap = await query(
      `SELECT order_id, COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0) AS paid FROM finance_customer_payments fcp GROUP BY order_id`,
      []
    );
    const paidByOrd = new Map<string, number>();
    for (const r of allOrdPayMap?.rows || []) paidByOrd.set(String(r.order_id), Number(r.paid || 0));
    const outstandingReceivables = ordRes.rows
      .filter((o) => o.order_status !== "Cancelled")
      .reduce((s, o) => s + Math.max(0, Number(o.total_order_value || 0) - (paidByOrd.get(String(o.id)) || 0)), 0);
    const outstandingPayables = spRes.rows.reduce(
      (s, b) => s + Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0)),
      0
    );

    // Accounting profit kept separate in billingSummaryCards (Domain B)
    const supplierPayables = spRes.rows.reduce(
      (s, b) => s + Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0)),
      0
    );

    const monthMap = new Map<string, { month: string; ordersConfirmed: number; invoicedSales: number; receipts: number; purchases: number; expenses: number }>();
    const touchM = (d: unknown) => {
      const m = toIsoDateStr(d).slice(0, 7);
      if (!m || m.length !== 7) return null;
      if (!monthMap.has(m)) monthMap.set(m, { month: m, ordersConfirmed: 0, invoicedSales: 0, receipts: 0, purchases: 0, expenses: 0 });
      return monthMap.get(m)!;
    };
    for (const r of ordersFiltered) {
      const b = touchM(r.order_date);
      if (b) b.ordersConfirmed += Number(r.total_order_value || 0);
    }
    for (const r of invFiltered) {
      if (r.invoice_type === "Proforma Invoice") continue;
      const b = touchM(r.invoice_date);
      if (b) b.invoicedSales += r.invoice_type === "Credit Note" ? -Number(r.total_amount || 0) : Number(r.total_amount || 0);
    }
    for (const r of postedPayFiltered) {
      const b = touchM(r.payment_date);
      if (b) b.receipts += Number(r.amount || 0);
    }
    for (const r of spFiltered) {
      const b = touchM(r.invoice_date);
      if (b) b.purchases += Number(r.total_amount || 0);
    }
    for (const r of expFiltered) {
      const b = touchM(r.expense_date);
      if (b) b.expenses += Number(r.amt || 0);
    }
    const monthlyChart = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month));

    return {
      reportType,
      title: "Business Insights - Financial Overview",
      periodLabel,
      columns: [
        { key: "month", label: "Month" },
        { key: "ordersConfirmed", label: "Confirmed Orders", align: "right", isCurrency: true },
        { key: "invoicedSales", label: "Finalized Sales", align: "right", isCurrency: true },
        { key: "receipts", label: "Customer Receipts", align: "right", isCurrency: true },
        { key: "purchases", label: "Supplier Bills", align: "right", isCurrency: true },
        { key: "expenses", label: "Approved Expenses", align: "right", isCurrency: true },
      ],
      rows: monthlyChart,
      allFilteredCount: monthlyChart.length,
      page: 1,
      limit: monthlyChart.length || 12,
      totalPages: 1,
      totals: {
        ordersConfirmed: confirmedOrderValue,
        invoicedSales: actualSalesTurnover,
        receipts: customerReceipts,
        purchases: purchaseCosts,
        expenses: approvedExpenses,
      },
      summaryCards: [
        { label: "Confirmed Orders", value: confirmedOrderValue, isCurrency: true, note: `${ordersFiltered.length} active orders (incl. GST)` },
        {
          label: "Received Payments",
          value: customerReceipts,
          isCurrency: true,
          note: `${postedPayFiltered.length} posted receipts${undatedReceiptCount > 0 ? ` (${undatedReceiptCount} undated)` : ""}`,
        },
        { label: "Order Outstanding", value: outstandingReceivables, isCurrency: true, note: "Active order balances due" },
        {
          label: "Direct Costs",
          value: purchaseCosts,
          isCurrency: true,
          note:
            spFiltered.length > 0 && directOrderCosts > 0
              ? `${spFiltered.length} supplier bills + ${directOrderCostFiltered.length} order cost logs (no double count)`
              : directOrderCosts > 0
              ? `${directOrderCostFiltered.length} direct order cost logs`
              : `${spFiltered.length} supplier bills`,
        },
        { label: "Business Expenses", value: approvedExpenses, isCurrency: true, note: `${expFiltered.length} approved claims` },
        {
          label: "Estimated Order Profit",
          value: estimatedOrderProfit,
          isCurrency: true,
          note: "Estimated order margin (Excl. GST; not audited accounting profit)",
        },
      ],
      billingSummaryCards: [
        { label: "Finalized Tax Sales", value: actualSalesTurnover, isCurrency: true, note: `${invFiltered.length} finalized invoices (${invFiltered.length === 0 ? "Order totals shown above" : "incl. GST"})` },
        { label: "Pending Review TIs", value: pendingReconAmt, isCurrency: true, note: `${pendInvFiltered.length} awaiting check · ${neverIssuedCount} confirmed never issued` },
        { label: "Supplier Payables", value: supplierPayables, isCurrency: true, note: `${spFiltered.length} posted supplier bills` },
        {
          label: pendInvFiltered.length > 0 ? "Accounting Profit (Provisional)" : "Accounting Profit (Tax Invoices)",
          value: accountingProfit,
          isCurrency: true,
          note: "Finalized Sales Excl. GST minus Billed Purchases & Expenses",
        },
      ],
      monthlyChart,
      pendingReconciliation: pendInvFiltered.length > 0
        ? {
            count: pendInvFiltered.length,
            totalAmount: pendingReconAmt,
            reasons: Array.from(new Set(pendInvFiltered.map((x: any) => formatReadableReconReason(x.reconciliation_reason)).filter(Boolean))),
          }
        : undefined,
      reconciliationNote:
        "Order Overview and Tax Invoice Accounting are separated: orders, advances and direct costs are tracked even when Tax Invoices have not yet been issued.",
    };
  }

  let title = "";
  let columns: ReportColumnDef[] = [];
  let rows: any[] = [];
  let totals: Record<string, number> = {};
  let summaryCards: Array<{ label: string; value: number; isCurrency?: boolean; note?: string }> = [];
  let reconciliationNote: string | undefined;

  if (reportType === "sales_register") {
    title = "Sales Register (Finalized Tax Invoices & Notes)";
    const [invRes, payRes] = await Promise.all([
      query(
        `SELECT ci.*, fo.order_no
         FROM customer_invoices ci
         LEFT JOIN finance_orders fo ON fo.id = ci.order_id
         WHERE ci.invoice_type IN ('Tax Invoice', 'Credit Note', 'Debit Note')
           AND ci.status = 'Finalized'
         ORDER BY ci.invoice_date ASC, ci.created_at ASC`,
        []
      ),
      query(
        `SELECT order_id, COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid
         FROM finance_customer_payments fcp GROUP BY order_id`,
        []
      ),
    ]);
    // Allocate order receipts FIFO across invoices for each order (never double-counts same order payment across multiple invoices)
    const remainingByOrder = new Map<string, number>();
    for (const p of payRes?.rows || []) remainingByOrder.set(String(p.order_id), Number(p.paid || 0));

    const allocated = (invRes?.rows || []).map((inv) => {
      const sign = inv.invoice_type === "Credit Note" ? -1 : 1;
      const tot = Number(inv.total_amount || 0);
      let allocPaid = 0;
      if (inv.invoice_type === "Tax Invoice" && inv.order_id) {
        const poolAmt = remainingByOrder.get(String(inv.order_id)) || 0;
        allocPaid = Math.max(0, Math.min(tot, poolAmt));
        remainingByOrder.set(String(inv.order_id), Math.max(0, poolAmt - allocPaid));
      }
      const outstanding = inv.invoice_type === "Tax Invoice" ? Math.max(0, Number((tot - allocPaid).toFixed(2))) : 0;
      const payStatus =
        inv.invoice_type !== "Tax Invoice"
          ? inv.invoice_type
          : allocPaid <= 0
          ? "Unpaid"
          : outstanding <= 1
          ? "Paid"
          : "Partially Paid";
      return {
        invoice_no: inv.invoice_no,
        invoice_type: inv.invoice_type,
        invoice_date: toIsoDateStr(inv.invoice_date),
        client_name: inv.client_name,
        gst_type: inv.gst_registration_type || (inv.customer_gstin ? "B2B" : "B2C"),
        customer_gstin: inv.customer_gstin || "Unregistered (B2C)",
        order_no: inv.order_no || "-",
        taxable_value: sign * Number(inv.taxable_value || 0),
        cgst_amount: sign * Number(inv.cgst_amount || 0),
        sgst_amount: sign * Number(inv.sgst_amount || 0),
        igst_amount: sign * Number(inv.igst_amount || 0),
        total_amount: sign * tot,
        allocated_paid: allocPaid,
        outstanding_amount: outstanding,
        payment_status: payStatus,
      };
    });

    rows = allocated
      .filter((r) => inDateRange(r.invoice_date))
      .filter((r) => (!clientFilter || matchesSearchAndText(r.client_name, clientFilter)))
      .filter((r) => (!orderFilter || matchesSearchAndText(r.order_no, orderFilter)))
      .filter((r) => gstFilter === "ALL" || r.gst_type === gstFilter)
      .filter((r) => payFilter === "all" || r.payment_status.toLowerCase() === payFilter)
      .filter((r) => !search || [r.invoice_no, r.client_name, r.customer_gstin, r.order_no].some((x) => matchesSearchAndText(x, search)))
      .reverse();

    columns = [
      { key: "invoice_no", label: "Invoice No" },
      { key: "invoice_date", label: "Date" },
      { key: "client_name", label: "Customer" },
      { key: "customer_gstin", label: "GSTIN / Type" },
      { key: "order_no", label: "Order Ref" },
      { key: "taxable_value", label: "Taxable (₹)", align: "right", isCurrency: true },
      { key: "cgst_amount", label: "CGST (₹)", align: "right", isCurrency: true },
      { key: "sgst_amount", label: "SGST (₹)", align: "right", isCurrency: true },
      { key: "igst_amount", label: "IGST (₹)", align: "right", isCurrency: true },
      { key: "total_amount", label: "Total (₹)", align: "right", isCurrency: true },
      { key: "allocated_paid", label: "Allocated Paid (₹)", align: "right", isCurrency: true },
      { key: "outstanding_amount", label: "Outstanding (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      taxable_value: rows.reduce((s, r) => s + r.taxable_value, 0),
      cgst_amount: rows.reduce((s, r) => s + r.cgst_amount, 0),
      sgst_amount: rows.reduce((s, r) => s + r.sgst_amount, 0),
      igst_amount: rows.reduce((s, r) => s + r.igst_amount, 0),
      total_amount: rows.reduce((s, r) => s + r.total_amount, 0),
      allocated_paid: rows.reduce((s, r) => s + r.allocated_paid, 0),
      outstanding_amount: rows.reduce((s, r) => s + r.outstanding_amount, 0),
    };
  } else if (reportType === "purchase_register") {
    title = "Purchase Register (Posted Supplier Bills — Excludes Unbilled POs)";
    const res = await query(
      `SELECT si.*, fo.order_no
       FROM supplier_invoices si
       LEFT JOIN finance_orders fo ON fo.id = si.finance_order_id
       WHERE COALESCE(si.status, 'Posted') <> 'Cancelled'
       ORDER BY si.invoice_date DESC, si.created_at DESC`,
      []
    );
    rows = (res?.rows || [])
      .map((r) => ({
        invoice_no: r.invoice_no,
        invoice_date: toIsoDateStr(r.invoice_date),
        vendor_name: r.vendor_name,
        vendor_gstin: r.vendor_gstin || "Unregistered",
        po_number: r.po_number || "Direct",
        order_no: r.order_no || "-",
        purchase_category: r.purchase_category || "General",
        subtotal: Number(r.subtotal || 0),
        tax_amount: Number(r.tax_amount || 0),
        total_amount: Number(r.total_amount || 0),
        paid_amount: Number(r.paid_amount || 0),
        outstanding_amount: Math.max(0, Number(r.total_amount || 0) - Number(r.paid_amount || 0)),
        payment_status: r.payment_status || "Unpaid",
      }))
      .filter((r) => inDateRange(r.invoice_date))
      .filter((r) => !supplierFilter || matchesSearchAndText(r.vendor_name, supplierFilter))
      .filter((r) => payFilter === "all" || r.payment_status.toLowerCase() === payFilter)
      .filter((r) => !search || [r.invoice_no, r.vendor_name, r.po_number, r.order_no].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "invoice_no", label: "Bill No" },
      { key: "invoice_date", label: "Date" },
      { key: "vendor_name", label: "Supplier" },
      { key: "vendor_gstin", label: "GSTIN" },
      { key: "po_number", label: "Linked PO" },
      { key: "purchase_category", label: "Category" },
      { key: "subtotal", label: "Taxable (₹)", align: "right", isCurrency: true },
      { key: "tax_amount", label: "GST (₹)", align: "right", isCurrency: true },
      { key: "total_amount", label: "Total (₹)", align: "right", isCurrency: true },
      { key: "paid_amount", label: "Paid (₹)", align: "right", isCurrency: true },
      { key: "outstanding_amount", label: "Payable (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      subtotal: rows.reduce((s, r) => s + r.subtotal, 0),
      tax_amount: rows.reduce((s, r) => s + r.tax_amount, 0),
      total_amount: rows.reduce((s, r) => s + r.total_amount, 0),
      paid_amount: rows.reduce((s, r) => s + r.paid_amount, 0),
      outstanding_amount: rows.reduce((s, r) => s + r.outstanding_amount, 0),
    };
  } else if (reportType === "po_register") {
    title = "Purchase Order Register (Issued Commitments vs Billed)";
    const res = await query(
      `SELECT po_number, po_date, vendor_name, total, COALESCE(billed_amount, 0) AS billed_amount,
              COALESCE(billing_status, 'Pending') AS billing_status, approval_status
       FROM purchase_orders
       WHERE approval_status = 'Approved'
       ORDER BY po_date DESC`,
      []
    );
    rows = (res?.rows || [])
      .map((r) => {
        const poVal = Number(r.total || 0);
        const billed = Number(r.billed_amount || 0);
        return {
          po_number: r.po_number,
          po_date: toIsoDateStr(r.po_date),
          vendor_name: r.vendor_name,
          po_value: poVal,
          billed_amount: billed,
          remaining_commitment: Math.max(0, poVal - billed),
          billing_status: r.billing_status,
        };
      })
      .filter((r) => inDateRange(r.po_date))
      .filter((r) => !supplierFilter || matchesSearchAndText(r.vendor_name, supplierFilter))
      .filter((r) => docFilter === "all" || r.billing_status.toLowerCase() === docFilter)
      .filter((r) => !search || [r.po_number, r.vendor_name].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "po_number", label: "PO Number" },
      { key: "po_date", label: "Date" },
      { key: "vendor_name", label: "Supplier" },
      { key: "po_value", label: "PO Value (₹)", align: "right", isCurrency: true },
      { key: "billed_amount", label: "Actual Billed (₹)", align: "right", isCurrency: true },
      { key: "remaining_commitment", label: "Remaining Commitment (₹)", align: "right", isCurrency: true },
      { key: "billing_status", label: "PO Billing Status" },
    ];
    totals = {
      po_value: rows.reduce((s, r) => s + r.po_value, 0),
      billed_amount: rows.reduce((s, r) => s + r.billed_amount, 0),
      remaining_commitment: rows.reduce((s, r) => s + r.remaining_commitment, 0),
    };
  } else if (reportType === "challan_register") {
    title = "Delivery Challan Register";
    const res = await query(
      `SELECT dc.*, fo.order_no FROM dispatch_challans dc LEFT JOIN finance_orders fo ON fo.id = dc.finance_order_id ORDER BY dc.created_at DESC`,
      []
    );
    rows = (res?.rows || [])
      .map((r) => ({
        challan_no: r.challan_no,
        challan_date: toIsoDateStr(r.challan_date || r.dispatched_at || r.created_at),
        consignee_name: r.consignee_name || r.client_name,
        order_no: r.order_no || "-",
        purpose: r.purpose || "Material Movement",
        transporter: [r.transporter, r.vehicle_no].filter(Boolean).join(" / ") || "-",
        taxable_value: Number(r.taxable_value || 0),
        status: r.status || "Issued",
      }))
      .filter((r) => inDateRange(r.challan_date))
      .filter((r) => !clientFilter || matchesSearchAndText(r.consignee_name, clientFilter))
      .filter((r) => docFilter === "all" || r.status.toLowerCase() === docFilter)
      .filter((r) => !search || [r.challan_no, r.consignee_name, r.order_no, r.purpose].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "challan_no", label: "Challan No" },
      { key: "challan_date", label: "Date" },
      { key: "consignee_name", label: "Consignee" },
      { key: "order_no", label: "Order Ref" },
      { key: "purpose", label: "Movement Purpose" },
      { key: "transporter", label: "Transport / Vehicle" },
      { key: "taxable_value", label: "Value (₹)", align: "right", isCurrency: true },
      { key: "status", label: "Status" },
    ];
    totals = { taxable_value: rows.reduce((s, r) => s + r.taxable_value, 0) };
  } else if (reportType === "customer_payment_register") {
    title = "Customer Payment Register";
    const res = await query(
      `SELECT fcp.*, fo.order_no, fo.client_name, fa.name AS account_name
       FROM finance_customer_payments fcp
       JOIN finance_orders fo ON fo.id = fcp.order_id
       LEFT JOIN finance_accounts fa ON fa.id = fcp.account_id
       ORDER BY fcp.payment_date DESC, fcp.created_at DESC`,
      []
    );
    const allPayRows = res?.rows || [];
    const filteredPayRows = allPayRows
      .map((r) => ({
        ...r,
        payment_date: toIsoDateStr(r.payment_date) || (r.fy_code ? `Undated (${r.fy_code})` : "Undated"),
        _raw_date: toIsoDateStr(r.payment_date),
        _fy_code: r.fy_code,
        order_no: r.order_no,
        client_name: r.client_name,
        payment_type: r.payment_type,
        payment_mode: r.payment_mode,
        account_name: r.account_name || "-",
        transaction_ref: r.transaction_ref || "-",
        amount: Number(r.amount || 0),
        status: r.status,
      }))
      .filter((r) => matchesPaymentPeriod(r._raw_date, r._fy_code))
      .filter((r) => !clientFilter || matchesSearchAndText(r.client_name, clientFilter))
      .filter((r) => !search || [r.order_no, r.client_name, r.transaction_ref].some((x) => matchesSearchAndText(x, search)));

    rows = filteredPayRows.map(({ _raw_date: _d, _fy_code: _f, ...clean }) => clean);
    columns = [
      { key: "payment_date", label: "Date" },
      { key: "order_no", label: "Order No" },
      { key: "client_name", label: "Customer" },
      { key: "payment_mode", label: "Mode" },
      { key: "account_name", label: "Account" },
      { key: "transaction_ref", label: "Reference / UTR" },
      { key: "amount", label: "Amount (₹)", align: "right", isCurrency: true },
      { key: "status", label: "Status" },
    ];
    totals = { amount: sumEffectiveCustomerPayments(filteredPayRows, allPayRows) };
  } else if (reportType === "supplier_payment_register") {
    title = "Supplier Payment Register";
    const res = await query(
      `SELECT sp.*, si.invoice_no, fa.name AS account_name
       FROM supplier_payments sp
       JOIN supplier_invoices si ON si.id = sp.supplier_invoice_id
       LEFT JOIN finance_accounts fa ON fa.id = sp.account_id
       ORDER BY sp.payment_date DESC, sp.created_at DESC`,
      []
    );
    const allSpRows = res?.rows || [];
    const filteredSpRows = allSpRows
      .map((r) => ({
        ...r,
        payment_date: toIsoDateStr(r.payment_date),
        invoice_no: r.invoice_no,
        vendor_name: r.vendor_name,
        payment_mode: r.payment_mode,
        account_name: r.account_name || "-",
        transaction_ref: r.transaction_ref || "-",
        amount: Number(r.amount || 0),
        status: r.status,
      }))
      .filter((r) => inDateRange(r.payment_date))
      .filter((r) => !supplierFilter || matchesSearchAndText(r.vendor_name, supplierFilter))
      .filter((r) => !search || [r.invoice_no, r.vendor_name, r.transaction_ref].some((x) => matchesSearchAndText(x, search)));

    rows = filteredSpRows;
    columns = [
      { key: "payment_date", label: "Date" },
      { key: "invoice_no", label: "Bill No" },
      { key: "vendor_name", label: "Supplier" },
      { key: "payment_mode", label: "Mode" },
      { key: "account_name", label: "Account" },
      { key: "transaction_ref", label: "Reference / UTR" },
      { key: "amount", label: "Amount (₹)", align: "right", isCurrency: true },
      { key: "status", label: "Status" },
    ];
    totals = { amount: sumEffectiveSupplierPayments(filteredSpRows, allSpRows) };
  } else if (reportType === "outstanding_receivables") {
    title = "Outstanding Receivables (Invoiced vs Uninvoiced Separately Identified)";
    const res = await query(
      `SELECT fo.order_no, fo.client_name, fo.order_date, fo.payment_due_date, fo.total_order_value,
              COALESCE(fo.invoiced_amount, 0) AS invoiced_amount, COALESCE(fo.billing_status, 'Not Invoiced') AS billing_status,
              COALESCE((SELECT SUM(${effectiveCustomerPaymentSql("fcp")}) FROM finance_customer_payments fcp WHERE fcp.order_id = fo.id), 0) AS paid
       FROM finance_orders fo
       WHERE fo.order_status <> 'Cancelled'
       ORDER BY fo.order_date DESC`,
      []
    );
    const today = Date.now();
    rows = (res?.rows || [])
      .map((r) => {
        const ordVal = Number(r.total_order_value || 0);
        const invVal = Number(r.invoiced_amount || 0);
        const paid = Number(r.paid || 0);
        const totalOut = Math.max(0, ordVal - paid);
        const invoicedDue = Math.max(0, invVal - paid);
        const uninvoicedBal = Math.max(0, totalOut - invoicedDue);
        const dueDt = r.payment_due_date ? new Date(r.payment_due_date).getTime() : null;
        const agingDays = dueDt && totalOut > 1 ? Math.max(0, Math.floor((today - dueDt) / 86400000)) : 0;
        return {
          order_no: r.order_no,
          client_name: r.client_name,
          billing_status: r.billing_status,
          due_date: r.payment_due_date ? toIsoDateStr(r.payment_due_date) : "-",
          invoiced_due: invoicedDue,
          uninvoiced_balance: uninvoicedBal,
          total_outstanding: totalOut,
          aging_days: agingDays,
        };
      })
      .filter((r) => r.total_outstanding > 1)
      .filter((r) => !clientFilter || matchesSearchAndText(r.client_name, clientFilter))
      .filter((r) => !search || [r.order_no, r.client_name].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "order_no", label: "Order No" },
      { key: "client_name", label: "Customer" },
      { key: "billing_status", label: "Billing Status" },
      { key: "due_date", label: "Due Date" },
      { key: "invoiced_due", label: "Invoiced Due (₹)", align: "right", isCurrency: true },
      { key: "uninvoiced_balance", label: "Uninvoiced Order Bal (₹)", align: "right", isCurrency: true },
      { key: "total_outstanding", label: "Total Outstanding (₹)", align: "right", isCurrency: true },
      { key: "aging_days", label: "Overdue Days", align: "right" },
    ];
    totals = {
      invoiced_due: rows.reduce((s, r) => s + r.invoiced_due, 0),
      uninvoiced_balance: rows.reduce((s, r) => s + r.uninvoiced_balance, 0),
      total_outstanding: rows.reduce((s, r) => s + r.total_outstanding, 0),
    };
  } else if (reportType === "outstanding_payables") {
    title = "Outstanding Payables (Supplier Bill-Wise)";
    const res = await query(
      `SELECT si.invoice_no, si.invoice_date, si.due_date, si.vendor_name, si.total_amount,
              COALESCE(sp.paid, si.paid_amount, 0)::numeric AS paid_amount
       FROM supplier_invoices si
       LEFT JOIN (
         SELECT supplier_invoice_id, COALESCE(SUM(${effectiveSupplierPaymentSql("sp", { includeTds: true })}), 0) AS paid
         FROM supplier_payments sp
         WHERE sp.supplier_invoice_id IS NOT NULL
         GROUP BY supplier_invoice_id
       ) sp ON sp.supplier_invoice_id = si.id
       WHERE COALESCE(si.status, 'Posted') <> 'Cancelled' ORDER BY si.invoice_date DESC`,
      []
    );
    const today = Date.now();
    rows = (res?.rows || [])
      .map((r) => {
        const tot = Number(r.total_amount || 0);
        const paid = Number(r.paid_amount || 0);
        const payable = Math.max(0, tot - paid);
        const dueDt = r.due_date ? new Date(r.due_date).getTime() : null;
        return {
          invoice_no: r.invoice_no,
          vendor_name: r.vendor_name,
          invoice_date: toIsoDateStr(r.invoice_date),
          due_date: r.due_date ? toIsoDateStr(r.due_date) : "-",
          total_amount: tot,
          paid_amount: paid,
          outstanding_payable: payable,
          aging_days: dueDt && payable > 1 ? Math.max(0, Math.floor((today - dueDt) / 86400000)) : 0,
        };
      })
      .filter((r) => inDateRange(r.invoice_date))
      .filter((r) => r.outstanding_payable > 1)
      .filter((r) => !supplierFilter || matchesSearchAndText(r.vendor_name, supplierFilter))
      .filter((r) => !search || [r.invoice_no, r.vendor_name].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "invoice_no", label: "Bill No" },
      { key: "vendor_name", label: "Supplier" },
      { key: "invoice_date", label: "Bill Date" },
      { key: "due_date", label: "Due Date" },
      { key: "total_amount", label: "Bill Value (₹)", align: "right", isCurrency: true },
      { key: "paid_amount", label: "Paid (₹)", align: "right", isCurrency: true },
      { key: "outstanding_payable", label: "Payable (₹)", align: "right", isCurrency: true },
      { key: "aging_days", label: "Overdue Days", align: "right" },
    ];
    totals = {
      total_amount: rows.reduce((s, r) => s + r.total_amount, 0),
      paid_amount: rows.reduce((s, r) => s + r.paid_amount, 0),
      outstanding_payable: rows.reduce((s, r) => s + r.outstanding_payable, 0),
    };
  } else if (reportType === "expense_register") {
    title = "Approved Operating Expense Register";
    const res = await query(
      `SELECT claim_no, expense_date, category_name, paid_to, description, COALESCE(approved_amount, amount) AS amount, status, reimbursement_status
       FROM expense_claims WHERE status IN ('Approved','Partially Approved','Reimbursed','Settled') ORDER BY expense_date DESC`,
      []
    );
    rows = (res?.rows || [])
      .map((r) => ({
        claim_no: r.claim_no,
        expense_date: toIsoDateStr(r.expense_date),
        category_name: r.category_name,
        paid_to: r.paid_to,
        description: r.description,
        amount: Number(r.amount || 0),
        reimbursement_status: r.reimbursement_status,
      }))
      .filter((r) => inDateRange(r.expense_date))
      .filter((r) => !search || [r.claim_no, r.category_name, r.paid_to, r.description].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "claim_no", label: "Claim No" },
      { key: "expense_date", label: "Date" },
      { key: "category_name", label: "Category" },
      { key: "paid_to", label: "Payee" },
      { key: "description", label: "Particulars" },
      { key: "amount", label: "Amount (₹)", align: "right", isCurrency: true },
      { key: "reimbursement_status", label: "Settlement" },
    ];
    totals = { amount: rows.reduce((s, r) => s + r.amount, 0) };
  } else if (reportType === "gst_summary") {
    title = "Internal GST Summary (Output GST vs Domestic/Import ITC Working)";
    const [invRes, spRes, boeRes] = await Promise.all([
      query(`SELECT invoice_date, invoice_type, gst_registration_type, taxable_value, cgst_amount, sgst_amount, igst_amount FROM customer_invoices WHERE status = 'Finalized' AND invoice_type <> 'Proforma Invoice'`, []),
      query(`SELECT invoice_date, subtotal, cgst_amount, sgst_amount, igst_amount, tax_amount, itc_status, itc_eligible_amount, itc_claimed_amount FROM supplier_invoices WHERE COALESCE(status, 'Posted') <> 'Cancelled'`, []),
      query(`SELECT boe_date, import_igst_amount, itc_status, itc_eligible_amount, itc_claimed_amount FROM import_bills_of_entry WHERE COALESCE(is_estimate, false) = false`, []).catch(() => ({ rows: [] })),
    ]);
    const invF = (invRes?.rows || []).filter((r) => inDateRange(r.invoice_date));
    const spF = (spRes?.rows || []).filter((r) => inDateRange(r.invoice_date));
    const boeF = (boeRes?.rows || []).filter((r) => !r.boe_date || inDateRange(r.boe_date));

    const b2bTaxable = invF.filter((r) => r.gst_registration_type !== "B2C").reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.taxable_value || 0) : Number(r.taxable_value || 0)), 0);
    const b2cTaxable = invF.filter((r) => r.gst_registration_type === "B2C").reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.taxable_value || 0) : Number(r.taxable_value || 0)), 0);
    const outCgst = invF.reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.cgst_amount || 0) : Number(r.cgst_amount || 0)), 0);
    const outSgst = invF.reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.sgst_amount || 0) : Number(r.sgst_amount || 0)), 0);
    const outIgst = invF.reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.igst_amount || 0) : Number(r.igst_amount || 0)), 0);
    const totalOutputGst = outCgst + outSgst + outIgst;

    const domInCgst = spF.reduce((s, r) => s + Number(r.cgst_amount || 0), 0);
    const domInSgst = spF.reduce((s, r) => s + Number(r.sgst_amount || 0), 0);
    const domInIgst = spF.reduce((s, r) => s + Number(r.igst_amount || 0), 0);
    const importIgstPaid = boeF.reduce((s, r) => s + Number(r.import_igst_amount || 0), 0);
    const recordedInGst = spF.reduce((s, r) => s + Number(r.tax_amount || 0), 0) + importIgstPaid;
    const eligibleDomItc = spF
      .filter((r) => ["Verified Eligible", "Claimed", "Reconciled"].includes(String(r.itc_status || "")))
      .reduce((s, r) => s + Number(r.itc_eligible_amount || 0), 0);
    const eligibleImportItc = boeF
      .filter((r) => ["Verified Eligible", "Claimed", "Reconciled"].includes(String(r.itc_status || "")))
      .reduce((s, r) => s + Number(r.itc_eligible_amount || 0), 0);
    const eligibleItc = eligibleDomItc + eligibleImportItc;
    const claimedItc =
      spF.reduce((s, r) => s + Number(r.itc_claimed_amount || 0), 0) +
      boeF.reduce((s, r) => s + Number(r.itc_claimed_amount || 0), 0);
    const estNetLiability = Math.max(0, totalOutputGst - eligibleItc);

    rows = [
      { metric: "Taxable Sales — B2B (Registered)", amount: b2bTaxable, notes: `${invF.filter((r) => r.gst_registration_type !== "B2C").length} finalized invoices` },
      { metric: "Taxable Sales — B2C (Unregistered)", amount: b2cTaxable, notes: `${invF.filter((r) => r.gst_registration_type === "B2C").length} finalized invoices` },
      { metric: "Output CGST", amount: outCgst, notes: "Intra-state 50%" },
      { metric: "Output SGST", amount: outSgst, notes: "Intra-state 50%" },
      { metric: "Output IGST", amount: outIgst, notes: "Inter-state 100%" },
      { metric: "Total Output GST Liability", amount: totalOutputGst, notes: "CGST + SGST + IGST" },
      { metric: "Domestic Input CGST / SGST / IGST", amount: domInCgst + domInSgst + domInIgst, notes: `CGST ₹${domInCgst.toFixed(2)} | SGST ₹${domInSgst.toFixed(2)} | IGST ₹${domInIgst.toFixed(2)}` },
      { metric: "Import IGST Paid (Bill of Entry)", amount: importIgstPaid, notes: `${boeF.length} assessed Bills of Entry` },
      { metric: "Total Recorded Input GST", amount: recordedInGst, notes: "Domestic Purchase GST + Import IGST" },
      { metric: "Verified Eligible ITC", amount: eligibleItc, notes: "Only Verified Eligible / Claimed / Reconciled bills & BOEs" },
      { metric: "Actually Claimed ITC", amount: claimedItc, notes: "Reconciled / claimed in return" },
      { metric: "Estimated Net Cash GST Payable", amount: estNetLiability, notes: "Output GST minus Verified Eligible ITC (Internal estimation; CA review required)" },
    ];
    columns = [
      { key: "metric", label: "GST Component" },
      { key: "amount", label: "Amount (₹)", align: "right", isCurrency: true },
      { key: "notes", label: "Reconciliation Basis" },
    ];
    summaryCards = [
      { label: "Total Output GST", value: totalOutputGst, isCurrency: true },
      { label: "Recorded Purchase GST", value: recordedInGst, isCurrency: true },
      { label: "Verified Eligible ITC", value: eligibleItc, isCurrency: true },
      { label: "Est. Net GST Liability", value: estNetLiability, isCurrency: true },
    ];
    reconciliationNote = "Internal GST reconciliation helper based on finalized Tax Invoices and posted supplier bills. Does not perform statutory GST portal filing.";
  } else if (reportType === "import_register") {
    title = "Direct Import, Customs BOE & Landed Cost Register";
    const [ciRes, boeRes, lcRes] = await Promise.all([
      query(`SELECT ci.*, s.shipment_no, s.country_of_origin, s.customs_status FROM import_commercial_invoices ci JOIN import_shipments s ON s.id = ci.shipment_id ORDER BY ci.invoice_date DESC`, []).catch(() => ({ rows: [] })),
      query(`SELECT shipment_id, boe_no, boe_date, bcd_amount, sws_amount, import_igst_amount, total_customs_duty, itc_status FROM import_bills_of_entry`, []).catch(() => ({ rows: [] })),
      query(`SELECT shipment_id, SUM(total_landed_cost)::numeric AS landed_cost, SUM(allocated_charges)::numeric AS charges FROM import_landed_costs GROUP BY shipment_id`, []).catch(() => ({ rows: [] })),
    ]);
    const boeByShip = new Map<string, any>();
    for (const b of boeRes?.rows || []) boeByShip.set(b.shipment_id, b);
    const lcByShip = new Map<string, any>();
    for (const l of lcRes?.rows || []) lcByShip.set(l.shipment_id, l);

    rows = (ciRes?.rows || [])
      .filter((r: any) => inDateRange(r.invoice_date))
      .map((r: any) => {
        const boe = boeByShip.get(r.shipment_id) || {};
        const lc = lcByShip.get(r.shipment_id) || {};
        return {
          shipment_no: r.shipment_no,
          vendor_name: r.vendor_name,
          country: r.country_of_origin || "-",
          invoice_no: r.invoice_no,
          invoice_date: toIsoDateStr(r.invoice_date),
          currency_amt: `${r.currency} ${Number(r.foreign_amount || 0).toFixed(2)} @ ${Number(r.accounting_fx_rate || 1)}`,
          inr_value: Number(r.inr_value || 0),
          boe_no: boe.boe_no || "Pending",
          customs_duty: Number(boe.total_customs_duty || 0),
          import_igst: Number(boe.import_igst_amount || 0),
          landed_cost: Number(lc.landed_cost || r.inr_value || 0),
          paid_inr: Number(r.paid_inr_amount || 0),
        };
      })
      .filter((r: any) => !supplierFilter || matchesSearchAndText(r.vendor_name, supplierFilter))
      .filter((r: any) => !search || [r.shipment_no, r.vendor_name, r.invoice_no, r.boe_no].some((x) => matchesSearchAndText(x, search)));

    columns = [
      { key: "shipment_no", label: "Shipment" },
      { key: "vendor_name", label: "Overseas Supplier" },
      { key: "invoice_no", label: "Commercial Inv" },
      { key: "invoice_date", label: "Date" },
      { key: "currency_amt", label: "FX Value" },
      { key: "inr_value", label: "INR Booked (₹)", align: "right", isCurrency: true },
      { key: "boe_no", label: "BOE No" },
      { key: "import_igst", label: "Import IGST (₹)", align: "right", isCurrency: true },
      { key: "landed_cost", label: "Landed Cost (₹)", align: "right", isCurrency: true },
      { key: "paid_inr", label: "Remitted (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      inr_value: rows.reduce((s, r) => s + r.inr_value, 0),
      import_igst: rows.reduce((s, r) => s + r.import_igst, 0),
      landed_cost: rows.reduce((s, r) => s + r.landed_cost, 0),
      paid_inr: rows.reduce((s, r) => s + r.paid_inr, 0),
    };
  } else if (reportType === "stock_valuation") {
    title = "Store Inventory & Weighted-Average Valuation";
    const res = await query(
      `SELECT sb.quantity_on_hand, sb.reserved_qty, sb.available_qty, sb.avg_unit_cost,
              im.sku, im.name AS item_name, im.hsn_sac, im.uom, w.name AS warehouse_name
       FROM stock_balances sb
       JOIN items_master im ON im.id = sb.item_id
       JOIN warehouses w ON w.id = sb.warehouse_id
       ORDER BY im.name ASC`,
      []
    ).catch(() => ({ rows: [] }));
    rows = (res?.rows || [])
      .map((r: any) => ({
        warehouse_name: r.warehouse_name,
        sku: r.sku,
        item_name: r.item_name,
        hsn_sac: r.hsn_sac || "-",
        uom: r.uom || "Nos",
        on_hand: Number(r.quantity_on_hand || 0),
        avg_unit_cost: Number(r.avg_unit_cost || 0),
        valuation: Number((Number(r.quantity_on_hand || 0) * Number(r.avg_unit_cost || 0)).toFixed(2)),
      }))
      .filter((r: any) => !search || [r.sku, r.item_name, r.warehouse_name].some((x) => matchesSearchAndText(x, search)));
    columns = [
      { key: "warehouse_name", label: "Warehouse" },
      { key: "sku", label: "SKU" },
      { key: "item_name", label: "Item" },
      { key: "hsn_sac", label: "HSN" },
      { key: "on_hand", label: "On Hand", align: "right" },
      { key: "uom", label: "UOM" },
      { key: "avg_unit_cost", label: "Avg Cost (₹)", align: "right", isCurrency: true },
      { key: "valuation", label: "Total Value (₹)", align: "right", isCurrency: true },
    ];
    totals = { valuation: rows.reduce((s, r) => s + r.valuation, 0) };
  } else if (reportType === "bank_cash_book") {
    title = "Bank & Cash Book Register";
    const res = await query(
      `SELECT ft.tx_no, ft.tx_date, fa.name AS account_name, ft.tx_type, ft.party, ft.description, ft.reference_no, ft.amount
       FROM finance_transactions ft
       LEFT JOIN finance_accounts fa ON fa.id = ft.account_id
       WHERE ft.posting_status = 'Posted'
       ORDER BY ft.tx_date DESC, ft.posted_at DESC LIMIT 600`,
      []
    ).catch(() => ({ rows: [] }));
    rows = (res?.rows || [])
      .map((r: any) => {
        const isIn = ["Customer Receipt", "Income", "Credit", "Opening Balance", "Transfer In"].includes(r.tx_type);
        const amt = Number(r.amount || 0);
        return {
          tx_no: r.tx_no,
          tx_date: toIsoDateStr(r.tx_date),
          account_name: r.account_name || "-",
          tx_type: r.tx_type,
          party: r.party || "-",
          description: r.description || r.reference_no || "-",
          inflow: isIn ? amt : 0,
          outflow: isIn ? 0 : amt,
        };
      })
      .filter((r: any) => inDateRange(r.tx_date))
      .filter((r: any) => !search || [r.tx_no, r.account_name, r.party, r.description].some((x) => matchesSearchAndText(x, search)));
    columns = [
      { key: "tx_no", label: "Voucher Ref" },
      { key: "tx_date", label: "Date" },
      { key: "account_name", label: "Bank / Cash Account" },
      { key: "tx_type", label: "Type" },
      { key: "party", label: "Party" },
      { key: "description", label: "Particulars" },
      { key: "inflow", label: "Deposit / In (₹)", align: "right", isCurrency: true },
      { key: "outflow", label: "Withdrawal / Out (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      inflow: rows.reduce((s, r) => s + r.inflow, 0),
      outflow: rows.reduce((s, r) => s + r.outflow, 0),
    };
  } else if (reportType === "day_book") {
    title = "Accounting Day Book (Posted Vouchers)";
    const res = await query(
      `SELECT voucher_no, entry_date, voucher_type, narration, total_debit, total_credit, status, created_by
       FROM journal_entries WHERE status = 'Posted' ORDER BY entry_date DESC, created_at DESC LIMIT 500`,
      []
    ).catch(() => ({ rows: [] }));
    rows = (res?.rows || [])
      .map((r: any) => ({
        voucher_no: r.voucher_no,
        entry_date: toIsoDateStr(r.entry_date),
        voucher_type: r.voucher_type,
        narration: r.narration,
        total_debit: Number(r.total_debit || 0),
        total_credit: Number(r.total_credit || 0),
        created_by: r.created_by || "-",
      }))
      .filter((r: any) => inDateRange(r.entry_date))
      .filter((r: any) => !search || [r.voucher_no, r.voucher_type, r.narration].some((x) => matchesSearchAndText(x, search)));
    columns = [
      { key: "voucher_no", label: "Voucher No" },
      { key: "entry_date", label: "Date" },
      { key: "voucher_type", label: "Voucher Type" },
      { key: "narration", label: "Narration" },
      { key: "total_debit", label: "Debit (₹)", align: "right", isCurrency: true },
      { key: "total_credit", label: "Credit (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      total_debit: rows.reduce((s, r) => s + r.total_debit, 0),
      total_credit: rows.reduce((s, r) => s + r.total_credit, 0),
    };
  } else if (reportType === "trial_balance") {
    title = "General Ledger Trial Balance";
    const res = await query(
      `SELECT coa.code, coa.name, coa.account_type, coa.opening_balance,
              COALESCE(SUM(CASE WHEN je.status='Posted' THEN jl.debit ELSE 0 END), 0)::numeric AS dr,
              COALESCE(SUM(CASE WHEN je.status='Posted' THEN jl.credit ELSE 0 END), 0)::numeric AS cr
       FROM chart_of_accounts coa
       LEFT JOIN journal_lines jl ON jl.account_id = coa.id
       LEFT JOIN journal_entries je ON je.id = jl.journal_id
       WHERE coa.is_active = true
       GROUP BY coa.id, coa.code, coa.name, coa.account_type, coa.opening_balance
       ORDER BY coa.code ASC`,
      []
    ).catch(() => ({ rows: [] }));
    rows = (res?.rows || []).map((r: any) => {
      const ob = Number(r.opening_balance || 0);
      const dr = Number(r.dr || 0);
      const cr = Number(r.cr || 0);
      const isDrNorm = r.account_type === "Asset" || r.account_type === "Expense";
      const net = Number((isDrNorm ? ob + dr - cr : ob + cr - dr).toFixed(2));
      return { code: r.code, name: r.name, account_type: r.account_type, opening_balance: ob, debit: dr, credit: cr, net };
    });
    columns = [
      { key: "code", label: "Code" },
      { key: "name", label: "Account" },
      { key: "account_type", label: "Group" },
      { key: "opening_balance", label: "Opening (₹)", align: "right", isCurrency: true },
      { key: "debit", label: "Debit (₹)", align: "right", isCurrency: true },
      { key: "credit", label: "Credit (₹)", align: "right", isCurrency: true },
      { key: "net", label: "Closing Balance (₹)", align: "right", isCurrency: true },
    ];
    totals = {
      debit: rows.reduce((s, r) => s + r.debit, 0),
      credit: rows.reduce((s, r) => s + r.credit, 0),
    };
  } else {
    // profit_and_loss
    const [invRes, pendInvRes, spRes, directCostRes, expRes] = await Promise.all([
      query(`SELECT invoice_date, invoice_type, taxable_value FROM customer_invoices WHERE status = 'Finalized' AND invoice_type <> 'Proforma Invoice'`, []),
      query(`SELECT id FROM customer_invoices WHERE status = 'Pending Reconciliation'`, []).catch(() => ({ rows: [] })),
      query(`SELECT finance_order_id, invoice_date, subtotal, purchase_category FROM supplier_invoices WHERE COALESCE(status, 'Posted') <> 'Cancelled'`, []),
      query(
        `SELECT foi.order_id, fo.order_date::text AS order_date, fo.order_status, COALESCE(SUM(foi.total_cost), 0)::numeric AS direct_cost
         FROM finance_order_items foi
         JOIN finance_orders fo ON fo.id = foi.order_id
         GROUP BY foi.order_id, fo.order_date, fo.order_status`,
        []
      ).catch(() => ({ rows: [] })),
      query(`SELECT expense_date, COALESCE(approved_amount, amount) AS amt, category_name FROM expense_claims WHERE status IN ('Approved','Partially Approved','Reimbursed','Settled')`, []),
    ]);
    const salesTaxable = (invRes?.rows || [])
      .filter((r) => inDateRange(r.invoice_date))
      .reduce((s, r) => s + (r.invoice_type === "Credit Note" ? -Number(r.taxable_value || 0) : Number(r.taxable_value || 0)), 0);
    const spRowsInRange = (spRes?.rows || []).filter((r) => inDateRange(r.invoice_date));
    const billedOrderIds = new Set<string>(
      (spRes?.rows || []).map((r: any) => String(r.finance_order_id || "").trim()).filter(Boolean)
    );
    const billedPurchasesTaxable = spRowsInRange.reduce((s, r) => s + Number(r.subtotal || 0), 0);
    const directHistoricalPurchases = (directCostRes?.rows || [])
      .filter(
        (r: any) =>
          r.order_status !== "Cancelled" &&
          inDateRange(r.order_date) &&
          !billedOrderIds.has(String(r.order_id || "").trim())
      )
      .reduce((s: number, r: any) => s + Number(r.direct_cost || 0), 0);
    const purchasesTaxable = billedPurchasesTaxable + directHistoricalPurchases;
    const operatingExp = (expRes?.rows || [])
      .filter((r) => inDateRange(r.expense_date))
      .reduce((s, r) => s + Number(r.amt || 0), 0);
    const grossProfit = salesTaxable - purchasesTaxable;
    const netProfit = grossProfit - operatingExp;
    const pnlProvisional = (pendInvRes?.rows?.length || 0) > 0;
    title = pnlProvisional
      ? "Profit & Loss Statement (Provisional — Pending Historical TI Review)"
      : "Profit & Loss Statement (Accrual Recognized — Zero Double Counting)";

    rows = [
      { line_item: "1. Recognized Sales Revenue (Excl. GST)", amount: salesTaxable, basis: "Finalized Tax Invoices minus Credit Notes" },
      { line_item: "2. Direct Material & Purchase Costs", amount: purchasesTaxable, basis: "Posted Supplier Bills + Unbilled Historical Order Cost Logs (No Double Count)" },
      { line_item: pnlProvisional ? "3. Gross Profit (Provisional)" : "3. Gross Profit (1 - 2)", amount: grossProfit, basis: pnlProvisional ? "Provisional until historical Tax Invoices are reconciled" : "Sales minus Direct Purchases" },
      { line_item: "4. Operating & Site Expenses", amount: operatingExp, basis: "Approved Expense Claims (Supplier payments & reimbursements excluded)" },
      { line_item: pnlProvisional ? "5. Net Profit (Provisional)" : "5. Net Profit (3 - 4)", amount: netProfit, basis: pnlProvisional ? "Provisional net surplus before tax" : "Net operating surplus before income tax" },
    ];
    columns = [
      { key: "line_item", label: "P&L Particulars" },
      { key: "amount", label: "Amount (₹)", align: "right", isCurrency: true },
      { key: "basis", label: "Accounting Treatment" },
    ];
    summaryCards = [
      { label: "Recognized Sales", value: salesTaxable, isCurrency: true },
      { label: "Purchase Costs", value: purchasesTaxable, isCurrency: true },
      { label: pnlProvisional ? "Gross Profit (Provisional)" : "Gross Profit", value: grossProfit, isCurrency: true },
      { label: pnlProvisional ? "Net Profit (Provisional)" : "Net Profit", value: netProfit, isCurrency: true },
    ];
    reconciliationNote =
      "Unbilled POs and Supplier Payable payments do not reduce profit. Expenses only count Approved Claims once.";
  }

  const allFilteredCount = rows.length;
  const totalPages = Math.max(1, Math.ceil(allFilteredCount / limit));
  const safePage = Math.min(page, totalPages);
  const sliced = rows.slice((safePage - 1) * limit, safePage * limit);

  return {
    reportType,
    title,
    periodLabel,
    columns,
    rows: sliced,
    allFilteredCount,
    page: safePage,
    limit,
    totalPages,
    totals,
    summaryCards,
    reconciliationNote,
  };
}
