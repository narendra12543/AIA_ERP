import ExcelJS from "exceljs";
import type { SessionData } from "./auth";
import { query } from "./db";
import { getCurrentFY, getFYDateRange, normalizeFYCode } from "./financial-year";
import {
  getRecordScopeForModule,
  hasPermission,
  isCampaignPolicyEligibleRole,
  isCanonicalAdminSubject,
} from "./permissions";
import {
  getCompanyProfileByIdServer,
  getDefaultCompanyProfileServer,
} from "./company-profiles-server";
import { isProfilePermittedForUser } from "./company-profiles";
import { effectiveCustomerPaymentSql, sumEffectiveCustomerPayments } from "./payment-aggregation";

export type ReportModuleId =
  | "finance"
  | "overview"
  | "quotations"
  | "purchase_orders"
  | "expenses"
  | "employees"
  | "campaigns"
  | "connect"
  | "admin";

export type ReportPeriodPreset =
  | "today"
  | "this_week"
  | "this_month"
  | "previous_month"
  | "current_fy"
  | "previous_fy"
  | "all"
  | "custom";

export interface ReportFilterInput {
  module: ReportModuleId;
  reportType: string;
  periodPreset?: ReportPeriodPreset;
  fyCode?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  search?: string;
  summaryMode?: "summary" | "detailed";
  selectedIds?: string[];
  orderId?: string;
  companyId?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  align?: "left" | "right";
  isCurrency?: boolean;
}

export interface GeneratedReportResult {
  module: ReportModuleId;
  reportType: string;
  title: string;
  reportRef: string;
  fyCode: string;
  periodLabel: string;
  periodStart: string | null;
  periodEnd: string | null;
  appliedFilters: string;
  confidentialityLevel: "Internal" | "Confidential" | "Restricted";
  isConfidential: boolean;
  landscape: boolean;
  columns: ReportColumn[];
  rows: Array<Record<string, any>>;
  totals: Record<string, number>;
  summaryCards: Array<{ label: string; value: string }>;
  company: {
    name: string;
    legal_name?: string;
    gstin?: string;
    address?: string;
    logo_url?: string;
  };
  generatedByName: string;
  generatedAtIst: string;
}

export function resolvePeriodRange(input: ReportFilterInput): {
  fyCode: string;
  startDate: string | null;
  endDate: string | null;
  label: string;
} {
  const preset = input.periodPreset || (input.fyCode ? "current_fy" : "current_fy");
  const now = new Date();
  const istNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const y = istNow.getFullYear();
  const m = istNow.getMonth();
  const d = istNow.getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

  if (preset === "today") {
    const t = `${y}-${pad(m + 1)}-${pad(d)}`;
    return { fyCode: getCurrentFY(), startDate: t, endDate: t, label: `Today (${t})` };
  }
  if (preset === "this_week") {
    const start = new Date(y, m, d - istNow.getDay());
    const end = new Date(y, m, d);
    return { fyCode: getCurrentFY(), startDate: fmt(start), endDate: fmt(end), label: `This Week (${fmt(start)} to ${fmt(end)})` };
  }
  if (preset === "this_month") {
    const start = new Date(y, m, 1);
    const end = new Date(y, m + 1, 0);
    return { fyCode: getCurrentFY(), startDate: fmt(start), endDate: fmt(end), label: `This Month (${fmt(start)} to ${fmt(end)})` };
  }
  if (preset === "previous_month") {
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0);
    return { fyCode: getCurrentFY(), startDate: fmt(start), endDate: fmt(end), label: `Previous Month (${fmt(start)} to ${fmt(end)})` };
  }
  if (preset === "previous_fy") {
    const curFy = getCurrentFY();
    const startYr = parseInt(curFy.split("-")[0], 10) - 1;
    const prevFy = `${String(startYr).padStart(2, "0")}-${String(startYr + 1).padStart(2, "0")}`;
    const r = getFYDateRange(prevFy);
    return { fyCode: prevFy, startDate: r.startDate, endDate: r.endDate, label: `FY 20${prevFy}` };
  }
  if (preset === "custom" && input.startDate && input.endDate) {
    return { fyCode: input.fyCode || getCurrentFY(), startDate: input.startDate, endDate: input.endDate, label: `${input.startDate} to ${input.endDate}` };
  }
  if (preset === "all" || String(input.fyCode || "").toUpperCase() === "ALL") {
    return { fyCode: "ALL", startDate: null, endDate: null, label: "All Financial Years" };
  }

  const fy = normalizeFYCode(input.fyCode || getCurrentFY());
  const r = getFYDateRange(fy);
  return { fyCode: fy, startDate: r.startDate, endDate: r.endDate, label: `FY 20${fy}` };
}

export function canUserAccessReportModule(
  user: Pick<SessionData, "role" | "roleSlug" | "permissions">,
  module: ReportModuleId,
  forConfidentialFields = false
): boolean {
  if (isCanonicalAdminSubject(user)) return true;

  const hasExportBase =
    hasPermission(user, "reports.view") ||
    hasPermission(user, "reports.export") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "expenses.export") ||
    hasPermission(user, "quotations.export");

  if (!hasExportBase) return false;
  if (forConfidentialFields && !hasPermission(user, "reports.confidential")) return false;

  switch (module) {
    case "finance":
      return hasPermission(user, "finance.reports") || hasPermission(user, "finance.dashboard");
    case "overview":
      return hasPermission(user, "overview.view");
    case "quotations":
      return hasPermission(user, "quotations.view_all") || hasPermission(user, "quotations.view_own");
    case "purchase_orders":
      return (
        hasPermission(user, "purchase_order.view_all") ||
        hasPermission(user, "purchase_order.view_own") ||
        hasPermission(user, "purchase_order.approve")
      );
    case "expenses":
      return (
        hasPermission(user, "expenses.view") ||
        hasPermission(user, "expenses.view_own") ||
        hasPermission(user, "expenses.export")
      );
    case "employees":
      return hasPermission(user, "employees.manage") || hasPermission(user, "users.manage");
    case "campaigns":
      return isCampaignPolicyEligibleRole(user) && (hasPermission(user, "mail.campaigns_view") || hasPermission(user, "mail.campaigns_manage"));
    case "connect":
      return hasPermission(user, "connect.view") || hasPermission(user, "calendar.view");
    case "admin":
      return hasPermission(user, "audit_logs.view") || hasPermission(user, "users.manage");
    default:
      return false;
  }
}

export async function generateManagementReport(
  session: SessionData,
  workspaceId: string,
  input: ReportFilterInput
): Promise<GeneratedReportResult> {
  const mod = input.module;
  const rType = String(input.reportType || "summary").toLowerCase();
  const range = resolvePeriodRange(input);
  let company = await getDefaultCompanyProfileServer();
  if (input.companyId) {
    const requestedProfile = await getCompanyProfileByIdServer(input.companyId);
    if (
      !requestedProfile ||
      !requestedProfile.is_active ||
      (!isCanonicalAdminSubject(session) && !isProfilePermittedForUser(requestedProfile, session.role))
    ) {
      throw new Error("FORBIDDEN: Access denied for the requested issuing company profile.");
    }
    company = requestedProfile;
  }

  const allowConfidential =
    (isCanonicalAdminSubject(session) || hasPermission(session, "reports.confidential")) &&
    !session.confidentialFields?.hide_manufacturing_cost &&
    !session.confidentialFields?.hide_profit_margins;

  if (!canUserAccessReportModule(session, mod)) {
    throw new Error(`FORBIDDEN: Missing report access permission for module '${mod}'.`);
  }

  let title = "Management Report";
  let columns: ReportColumn[] = [];
  let rows: Array<Record<string, any>> = [];
  let totals: Record<string, number> = {};
  let summaryCards: Array<{ label: string; value: string }> = [];
  let isConfidential = false;

  const dateCond = (col: string, params: any[]) => {
    if (!range.startDate || !range.endDate) return "";
    params.push(range.startDate, range.endDate);
    return ` AND ${col}::date >= $${params.length - 1}::date AND ${col}::date <= $${params.length}::date `;
  };

  if (mod === "finance") {
    if (rType === "financial_summary" || rType === "turnover_profitability" || rType === "gross_profit" || rType === "net_profit") {
      isConfidential = true;
      title =
        rType === "gross_profit"
          ? "Gross Profit Report"
          : rType === "net_profit"
          ? "Net Profit & Profitability Analysis"
          : "Financial Summary & Profitability Overview";

      const p: any[] = [];
      const orderWhere = `WHERE fo.order_status <> 'Cancelled' ${dateCond("fo.order_date", p)}`;
      const ordRes = await query(
        `SELECT
           COUNT(*)::int AS order_count,
           COALESCE(SUM(fo.basic_value), 0)::numeric(14,2) AS basic_turnover,
           COALESCE(SUM(fo.gst_amount), 0)::numeric(14,2) AS gst_total,
           COALESCE(SUM(fo.total_order_value), 0)::numeric(14,2) AS gross_order_value,
           COALESCE(SUM(COALESCE(oi.total_cost, 0)), 0)::numeric(14,2) AS direct_cost,
           COALESCE(SUM(COALESCE(oi.gross_profit, 0)), 0)::numeric(14,2) AS gross_profit
         FROM finance_orders fo
         LEFT JOIN (SELECT order_id, SUM(total_cost) AS total_cost, SUM(gross_profit) AS gross_profit FROM finance_order_items GROUP BY order_id) oi ON oi.order_id = fo.id
         ${orderWhere}`,
        p
      ).catch(() => null);

      const pExp: any[] = [];
      const expRes = await query(
        `SELECT COALESCE(SUM(COALESCE(ec.approved_amount, ec.amount)), 0)::numeric(14,2) AS operating_expenses
         FROM expense_claims ec
         WHERE ec.status IN ('Approved','Partially Approved','Reimbursed','Settled') ${dateCond("ec.expense_date", pExp)}`,
        pExp
      ).catch(() => null);

      const pPay: any[] = [];
      const payRes = await query(
        `SELECT COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric(14,2) AS received_total
         FROM finance_customer_payments fcp
         WHERE 1=1 ${dateCond("fcp.payment_date", pPay)}`,
        pPay
      ).catch(() => null);

      const oRow = ordRes?.rows[0] || {};
      const basicTurnover = Number(oRow.basic_turnover || 0);
      const gstTotal = Number(oRow.gst_total || 0);
      const grossOrderValue = Number(oRow.gross_order_value || 0);
      const directCost = allowConfidential ? Number(oRow.direct_cost || 0) : 0;
      const grossProfit = allowConfidential ? Number(oRow.gross_profit || 0) : 0;
      const opExp = Number(expRes?.rows[0]?.operating_expenses || 0);
      const received = Number(payRes?.rows[0]?.received_total || 0);
      const netProfit = allowConfidential ? grossProfit - opExp : 0;

      columns = [
        { key: "metric", label: "Financial Metric" },
        { key: "category", label: "Classification" },
        { key: "amount", label: "Amount (INR)", align: "right", isCurrency: true },
      ];
      rows = [
        { metric: "Confirmed / Active Orders", category: "Volume", amount: Number(oRow.order_count || 0) },
        { metric: "Basic Turnover (Excl. GST)", category: "Revenue", amount: basicTurnover },
        { metric: "GST Collected / Billed", category: "Statutory", amount: gstTotal },
        { metric: "Total Order Value (Incl. GST)", category: "Revenue", amount: grossOrderValue },
        { metric: "Customer Payments Received", category: "Collections", amount: received },
        ...(allowConfidential
          ? [
              { metric: "Direct Project & Manufacturing Cost", category: "Cost of Sales", amount: directCost },
              { metric: "Gross Profit", category: "Profitability", amount: grossProfit },
            ]
          : []),
        { metric: "Approved Business Expenses", category: "Operating Expense", amount: opExp },
        ...(allowConfidential ? [{ metric: "Estimated Net Operating Profit", category: "Profitability", amount: netProfit }] : []),
      ];
      summaryCards = [
        { label: "Basic Turnover", value: `₹${basicTurnover.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
        { label: "Collections", value: `₹${received.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
        ...(allowConfidential ? [{ label: "Gross Profit", value: `₹${grossProfit.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` }] : []),
        { label: "Operating Expenses", value: `₹${opExp.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
      ];
    } else if (rType === "turnover_analysis") {
      title = "Confirmed Turnover & GST Revenue Register";
      const p: any[] = [];
      const res = await query(
        `SELECT fo.order_no, fo.order_date::text AS order_date, fo.fy_code, fo.client_name,
                fo.basic_value::numeric(14,2) AS basic_value,
                fo.gst_amount::numeric(14,2) AS gst_amount,
                fo.total_order_value::numeric(14,2) AS total_order_value
         FROM finance_orders fo
         WHERE fo.order_status <> 'Cancelled' ${dateCond("fo.order_date", p)}
         ORDER BY fo.order_date DESC`,
        p
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "order_no", label: "Order No" },
        { key: "order_date", label: "Date" },
        { key: "fy_code", label: "FY" },
        { key: "client_name", label: "Client" },
        { key: "basic_value", label: "Basic Value", align: "right", isCurrency: true },
        { key: "gst_amount", label: "GST", align: "right", isCurrency: true },
        { key: "total_order_value", label: "Turnover Incl. GST", align: "right", isCurrency: true },
      ];
      totals = {
        basic_value: rows.reduce((s, r) => s + Number(r.basic_value || 0), 0),
        gst_amount: rows.reduce((s, r) => s + Number(r.gst_amount || 0), 0),
        total_order_value: rows.reduce((s, r) => s + Number(r.total_order_value || 0), 0),
      };
    } else if (rType === "individual_order_statement") {
      isConfidential = allowConfidential;
      title = "Individual Order Financial Statement";
      const targetOrder = String(input.orderId || "").trim();
      const ordFind = await query(
        targetOrder
          ? `SELECT * FROM finance_orders WHERE id = $1 OR LOWER(order_no) = LOWER($1) LIMIT 1`
          : `SELECT * FROM finance_orders ORDER BY order_date DESC LIMIT 1`,
        targetOrder ? [targetOrder] : []
      ).catch(() => null);
      const ord = ordFind?.rows[0];
      if (ord) {
        title = `Order Statement — ${ord.order_no} (${ord.client_name})`;
        const [itemsRes, payRes] = await Promise.all([
          query(`SELECT product_name, qty, sales_value, total_cost, gross_profit FROM finance_order_items WHERE order_id = $1`, [ord.id]).catch(() => null),
          query(`SELECT id, order_id, payment_date::text AS payment_date, payment_type, payment_mode, transaction_ref, amount, status, reversal_of_id, notes FROM finance_customer_payments WHERE order_id = $1 ORDER BY payment_date ASC`, [ord.id]).catch(() => null),
        ]);
        const itemRows = (itemsRes?.rows || []).map((it: any) => ({
          entry_type: "Order Line Item",
          ref_or_date: `${it.qty}x`,
          description: it.product_name,
          amount: Number(it.sales_value || 0),
          extra: allowConfidential ? `Cost ₹${Number(it.total_cost || 0).toFixed(2)} | GP ₹${Number(it.gross_profit || 0).toFixed(2)}` : "-",
        }));
        const payRows = (payRes?.rows || []).map((py: any) => ({
          entry_type: `Payment (${py.status})`,
          ref_or_date: py.payment_date || "-",
          description: `${py.payment_type || "Receipt"} · ${py.payment_mode || "-"} · ${py.transaction_ref || "-"}`,
          amount: Number(py.amount || 0),
          extra: py.status === "Posted" ? "Credited" : py.status,
        }));
        const totalPaid = sumEffectiveCustomerPayments(payRes?.rows || []);
        rows = [
          ...itemRows,
          ...payRows,
          {
            entry_type: "Summary Balance",
            ref_or_date: ord.order_status,
            description: `Order Value ₹${Number(ord.total_order_value || 0).toFixed(2)} vs Received ₹${totalPaid.toFixed(2)}`,
            amount: Math.max(0, Number(ord.total_order_value || 0) - totalPaid),
            extra: "Outstanding Balance",
          },
        ];
        summaryCards = [
          { label: "Order Value", value: `₹${Number(ord.total_order_value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
          { label: "Received", value: `₹${totalPaid.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
          { label: "Balance", value: `₹${Math.max(0, Number(ord.total_order_value || 0) - totalPaid).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` },
        ];
      }
      columns = [
        { key: "entry_type", label: "Entry Type" },
        { key: "ref_or_date", label: "Qty / Date" },
        { key: "description", label: "Particulars" },
        { key: "amount", label: "Amount (INR)", align: "right", isCurrency: true },
        { key: "extra", label: "Notes" },
      ];
    } else if (rType === "account_balances") {
      title = "Finance Account Balances & Cash Position";
      const res = await query(
        `SELECT fa.name, fa.account_type, fa.opening_balance::numeric(14,2) AS opening_balance,
                COALESCE(SUM(CASE WHEN ft.posting_status='Posted' AND ft.tx_type IN ('Customer Receipt', 'Income', 'Credit', 'Opening Balance', 'Transfer In') THEN ft.amount ELSE 0 END), 0)::numeric(14,2) AS credits,
                COALESCE(SUM(CASE WHEN ft.posting_status='Posted' AND ft.tx_type IN ('Expense', 'Reimbursement', 'Supplier Payment', 'Refund', 'Debit', 'Bank Charges', 'Transfer Out') THEN ft.amount ELSE 0 END), 0)::numeric(14,2) AS debits,
                (fa.opening_balance
                  + COALESCE(SUM(CASE WHEN ft.posting_status='Posted' AND ft.tx_type IN ('Customer Receipt', 'Income', 'Credit', 'Opening Balance', 'Transfer In') THEN ft.amount ELSE 0 END), 0)
                  - COALESCE(SUM(CASE WHEN ft.posting_status='Posted' AND ft.tx_type IN ('Expense', 'Reimbursement', 'Supplier Payment', 'Refund', 'Debit', 'Bank Charges', 'Transfer Out') THEN ft.amount ELSE 0 END), 0))::numeric(14,2) AS closing_balance
         FROM finance_accounts fa
         LEFT JOIN finance_transactions ft ON ft.account_id = fa.id
         WHERE fa.is_active = true
         GROUP BY fa.id, fa.name, fa.account_type, fa.opening_balance
         ORDER BY fa.name ASC`,
        []
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "name", label: "Account" },
        { key: "account_type", label: "Type" },
        { key: "opening_balance", label: "Opening", align: "right", isCurrency: true },
        { key: "credits", label: "Credits", align: "right", isCurrency: true },
        { key: "debits", label: "Debits", align: "right", isCurrency: true },
        { key: "closing_balance", label: "Closing Balance", align: "right", isCurrency: true },
      ];
      totals = {
        opening_balance: rows.reduce((s, r) => s + Number(r.opening_balance || 0), 0),
        credits: rows.reduce((s, r) => s + Number(r.credits || 0), 0),
        debits: rows.reduce((s, r) => s + Number(r.debits || 0), 0),
        closing_balance: rows.reduce((s, r) => s + Number(r.closing_balance || 0), 0),
      };
    } else if (rType === "business_expenses") {
      title = "Approved Business Operating Expenses Summary";
      const p: any[] = [];
      const res = await query(
        `SELECT ec.claim_no, ec.expense_date::text AS expense_date, COALESCE(ep.full_name, u.name, 'Employee') AS claimant,
                ec.category_name, ec.paid_to, ec.status,
                COALESCE(ec.approved_amount, ec.amount)::numeric(14,2) AS approved_amount
         FROM expense_claims ec
         LEFT JOIN employee_profiles ep ON ep.id = ec.employee_profile_id
         LEFT JOIN users u ON u.id = ec.user_id
         WHERE ec.status IN ('Approved','Partially Approved','Reimbursed','Settled') ${dateCond("ec.expense_date", p)}
         ORDER BY ec.expense_date DESC LIMIT 1000`,
        p
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "claim_no", label: "Claim No" },
        { key: "expense_date", label: "Date" },
        { key: "claimant", label: "Employee" },
        { key: "category_name", label: "Category" },
        { key: "paid_to", label: "Payee" },
        { key: "status", label: "Status" },
        { key: "approved_amount", label: "Amount (INR)", align: "right", isCurrency: true },
      ];
      totals = { approved_amount: rows.reduce((s, r) => s + Number(r.approved_amount || 0), 0) };
    } else if (rType === "receivables") {
      title = "Customer Receivables & Outstanding Report";
      const p: any[] = [];
      const res = await query(
        `SELECT fo.order_no, fo.order_date::text AS order_date, fo.client_name, fo.order_status,
                fo.basic_value::numeric(14,2) AS basic_value,
                fo.total_order_value::numeric(14,2) AS total_order_value,
                COALESCE(pay.paid, 0)::numeric(14,2) AS paid_amount,
                GREATEST(0, fo.total_order_value - COALESCE(pay.paid, 0))::numeric(14,2) AS outstanding_amount
         FROM finance_orders fo
         LEFT JOIN (SELECT order_id, SUM(${effectiveCustomerPaymentSql("fcp")}) AS paid FROM finance_customer_payments fcp GROUP BY order_id) pay ON pay.order_id = fo.id
         WHERE fo.order_status <> 'Cancelled'
           AND GREATEST(0, fo.total_order_value - COALESCE(pay.paid, 0)) > 0
           ${dateCond("fo.order_date", p)}
         ORDER BY outstanding_amount DESC, fo.order_date DESC`,
        p
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "order_no", label: "Order No" },
        { key: "order_date", label: "Order Date" },
        { key: "client_name", label: "Client Name" },
        { key: "order_status", label: "Status" },
        { key: "total_order_value", label: "Order Value", align: "right", isCurrency: true },
        { key: "paid_amount", label: "Received", align: "right", isCurrency: true },
        { key: "outstanding_amount", label: "Outstanding", align: "right", isCurrency: true },
      ];
      totals = {
        total_order_value: rows.reduce((s, r) => s + Number(r.total_order_value || 0), 0),
        paid_amount: rows.reduce((s, r) => s + Number(r.paid_amount || 0), 0),
        outstanding_amount: rows.reduce((s, r) => s + Number(r.outstanding_amount || 0), 0),
      };
    } else if (rType === "payment_register") {
      title = "Customer Payment Register";
      const p: any[] = [];
      const [res, ctxRes] = await Promise.all([
        query(
          `SELECT fcp.id, fcp.order_id, fcp.payment_date::text AS payment_date,
                  COALESCE(fo.order_no, 'Advance / On-Account') AS order_no,
                  COALESCE(fo.client_name, c.name, fcp.client_id, '-') AS client_name,
                  fcp.payment_type, fcp.payment_mode, COALESCE(NULLIF(TRIM(fcp.transaction_ref), ''), '—') AS transaction_ref,
                  fcp.status, fcp.reversal_of_id, fcp.notes, fcp.amount::numeric(14,2) AS amount
           FROM finance_customer_payments fcp
           LEFT JOIN finance_orders fo ON fo.id = fcp.order_id
           LEFT JOIN clients c ON c.id = fcp.client_id
           WHERE 1=1 ${dateCond("fcp.payment_date", p)}
           ORDER BY fcp.payment_date DESC NULLS LAST`,
          p
        ).catch(() => null),
        query(`SELECT id, order_id, status, payment_type, reversal_of_id, notes, amount FROM finance_customer_payments`, []).catch(() => null),
      ]);
      rows = res?.rows || [];
      columns = [
        { key: "payment_date", label: "Date" },
        { key: "order_no", label: "Order No" },
        { key: "client_name", label: "Client Name" },
        { key: "payment_type", label: "Type" },
        { key: "payment_mode", label: "Mode" },
        { key: "transaction_ref", label: "Ref / UTR No." },
        { key: "status", label: "Status" },
        { key: "amount", label: "Amount", align: "right", isCurrency: true },
      ];
      totals = { amount: sumEffectiveCustomerPayments(rows, ctxRes?.rows || rows) };
    } else if (rType === "account_statement" || rType === "transaction_register") {
      title = "Accounts & Cash Flow Transaction Register";
      const p: any[] = [];
      const res = await query(
        `SELECT ft.tx_no, ft.tx_date::text AS tx_date, fa.name AS account_name, ft.tx_type, ft.category,
                COALESCE(ft.party, '-') AS party, ft.payment_mode, ft.amount::numeric(14,2) AS amount
         FROM finance_transactions ft
         LEFT JOIN finance_accounts fa ON fa.id = ft.account_id
         WHERE ft.posting_status = 'Posted' ${dateCond("ft.tx_date", p)}
         ORDER BY ft.tx_date DESC`,
        p
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "tx_no", label: "Tx No" },
        { key: "tx_date", label: "Date" },
        { key: "account_name", label: "Account" },
        { key: "tx_type", label: "Type" },
        { key: "category", label: "Category" },
        { key: "party", label: "Party" },
        { key: "amount", label: "Amount", align: "right", isCurrency: true },
      ];
      totals = { amount: rows.reduce((s, r) => s + Number(r.amount || 0), 0) };
    } else if (rType === "customer_ledger") {
      title = "Customer Financial Ledger Summary";
      const p: any[] = [];
      const res = await query(
        `SELECT fo.client_name,
                COUNT(*)::int AS orders_count,
                COALESCE(SUM(fo.basic_value), 0)::numeric(14,2) AS basic_turnover,
                COALESCE(SUM(fo.total_order_value), 0)::numeric(14,2) AS total_billed,
                COALESCE(SUM(COALESCE(pay.paid, 0)), 0)::numeric(14,2) AS total_received,
                COALESCE(SUM(GREATEST(0, fo.total_order_value - COALESCE(pay.paid, 0))), 0)::numeric(14,2) AS outstanding
         FROM finance_orders fo
         LEFT JOIN (SELECT order_id, SUM(${effectiveCustomerPaymentSql("fcp")}) AS paid FROM finance_customer_payments fcp GROUP BY order_id) pay ON pay.order_id = fo.id
         WHERE fo.order_status <> 'Cancelled' ${dateCond("fo.order_date", p)}
         GROUP BY fo.client_name
         ORDER BY total_billed DESC`,
        p
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "client_name", label: "Customer" },
        { key: "orders_count", label: "Orders", align: "right" },
        { key: "basic_turnover", label: "Basic Value", align: "right", isCurrency: true },
        { key: "total_billed", label: "Total incl. GST", align: "right", isCurrency: true },
        { key: "total_received", label: "Received", align: "right", isCurrency: true },
        { key: "outstanding", label: "Balance", align: "right", isCurrency: true },
      ];
      totals = {
        basic_turnover: rows.reduce((s, r) => s + Number(r.basic_turnover || 0), 0),
        total_billed: rows.reduce((s, r) => s + Number(r.total_billed || 0), 0),
        total_received: rows.reduce((s, r) => s + Number(r.total_received || 0), 0),
        outstanding: rows.reduce((s, r) => s + Number(r.outstanding || 0), 0),
      };
    } else {
      // order_register or direct_cost_analysis
      isConfidential = rType === "direct_cost_analysis";
      title = rType === "direct_cost_analysis" ? "Order-Wise Direct Cost & Margin Analysis" : "Confirmed Order Register";
      const p: any[] = [];
      const res = await query(
        `SELECT fo.order_no, fo.order_date::text AS order_date, fo.client_name, fo.project_name, fo.order_status,
                fo.basic_value::numeric(14,2) AS basic_value,
                fo.gst_amount::numeric(14,2) AS gst_amount,
                fo.total_order_value::numeric(14,2) AS total_order_value,
                COALESCE(oi.total_cost, 0)::numeric(14,2) AS direct_cost,
                COALESCE(oi.gross_profit, 0)::numeric(14,2) AS gross_profit
         FROM finance_orders fo
         LEFT JOIN (SELECT order_id, SUM(total_cost) AS total_cost, SUM(gross_profit) AS gross_profit FROM finance_order_items GROUP BY order_id) oi ON oi.order_id = fo.id
         WHERE 1=1 ${dateCond("fo.order_date", p)}
         ORDER BY fo.order_date DESC`,
        p
      ).catch(() => null);
      rows = (res?.rows || []).map((r: any) =>
        allowConfidential ? r : { ...r, direct_cost: undefined, gross_profit: undefined }
      );
      columns = [
        { key: "order_no", label: "Order No" },
        { key: "order_date", label: "Date" },
        { key: "client_name", label: "Client" },
        { key: "order_status", label: "Status" },
        { key: "basic_value", label: "Basic Value", align: "right", isCurrency: true },
        { key: "total_order_value", label: "Total Order Value", align: "right", isCurrency: true },
        ...(allowConfidential
          ? [
              { key: "direct_cost", label: "Direct Cost", align: "right" as const, isCurrency: true },
              { key: "gross_profit", label: "Gross Profit", align: "right" as const, isCurrency: true },
            ]
          : []),
      ];
      totals = {
        basic_value: rows.reduce((s, r) => s + Number(r.basic_value || 0), 0),
        total_order_value: rows.reduce((s, r) => s + Number(r.total_order_value || 0), 0),
        ...(allowConfidential
          ? {
              direct_cost: rows.reduce((s, r) => s + Number(r.direct_cost || 0), 0),
              gross_profit: rows.reduce((s, r) => s + Number(r.gross_profit || 0), 0),
            }
          : {}),
      };
    }
  } else if (mod === "quotations" || mod === "overview") {
    title =
      mod === "overview"
        ? "Executive Business Quotation Summary"
        : rType === "proforma_register"
        ? "Proforma Invoice (PI) Register"
        : rType === "tax_invoice_register"
        ? "Tax Invoice (GST) Register"
        : "Quotation, PI & Tax Invoice Register";
    const scope = getRecordScopeForModule(session, "quotations", "own");
    const p: any[] = [];
    let scopeSql = "";
    if (scope !== "company") {
      p.push(session.userId, session.name);
      scopeSql = ` AND (q.created_by_user_id = $${p.length - 1} OR q.assigned_user_id = $${p.length - 1} OR LOWER(COALESCE(q.data->>'created_by','')) = LOWER($${p.length}))`;
    }
    if (rType === "proforma_register") {
      scopeSql += ` AND COALESCE(q.pi_number,'') <> ''`;
    } else if (rType === "tax_invoice_register") {
      scopeSql += ` AND COALESCE(q.tax_invoice_number,'') <> ''`;
    }
    const res = await query(
      `SELECT q.id, q.quotation_no, q.date, q.client_name, q.product_type,
              COALESCE(q.pi_number, '-') AS pi_number,
              COALESCE(q.tax_invoice_number, '-') AS tax_invoice_number,
              COALESCE(q.data->>'status', 'Draft') AS status,
              q.subtotal::numeric(14,2) AS subtotal,
              q.tax_amount::numeric(14,2) AS tax_amount,
              q.total::numeric(14,2) AS total
       FROM quotes q
       WHERE 1=1 ${scopeSql} ${
        range.startDate && range.endDate
          ? (() => {
              p.push(range.startDate, range.endDate);
              return ` AND q.date >= $${p.length - 1} AND q.date <= $${p.length}`;
            })()
          : ""
      }
       ORDER BY q.updated_at DESC
       LIMIT 1000`,
      p
    ).catch(() => null);
    rows = res?.rows || [];
    if (Array.isArray(input.selectedIds) && input.selectedIds.length > 0) {
      const sel = new Set(input.selectedIds);
      rows = rows.filter((r) => sel.has(r.id) || sel.has(r.quotation_no));
    }
    if (input.status && input.status !== "ALL") {
      rows = rows.filter((r) => String(r.status).toLowerCase() === input.status!.toLowerCase());
    }
    if (input.search) {
      const s = input.search.toLowerCase();
      rows = rows.filter((r) => `${r.quotation_no} ${r.client_name} ${r.product_type}`.toLowerCase().includes(s));
    }
    columns = [
      { key: "quotation_no", label: "Quotation No" },
      { key: "date", label: "Date" },
      { key: "client_name", label: "Client Name" },
      { key: "status", label: "Status" },
      { key: "pi_number", label: "PI No" },
      { key: "tax_invoice_number", label: "Tax Inv No" },
      { key: "subtotal", label: "Basic", align: "right", isCurrency: true },
      { key: "total", label: "Total (incl. GST)", align: "right", isCurrency: true },
    ];
    totals = {
      subtotal: rows.reduce((s, r) => s + Number(r.subtotal || 0), 0),
      total: rows.reduce((s, r) => s + Number(r.total || 0), 0),
    };
  } else if (mod === "purchase_orders") {
    if (rType === "vendor_directory") {
      title = "Approved Vendor & Supplier Directory";
      const hideBank = Boolean(session.confidentialFields?.hide_vendor_bank);
      const res = await query(
        `SELECT name, phone, email, gstin, state, COALESCE(data->>'operational_status', 'Active') AS operational_status,
                COALESCE(data->>'bank_name', '-') AS bank_name
         FROM vendors ORDER BY name ASC LIMIT 1000`,
        []
      ).catch(() => null);
      rows = (res?.rows || []).map((v: any) => (hideBank ? { ...v, bank_name: "******" } : v));
      columns = [
        { key: "name", label: "Vendor Name" },
        { key: "phone", label: "Contact" },
        { key: "email", label: "Email" },
        { key: "gstin", label: "GSTIN" },
        { key: "state", label: "State" },
        { key: "operational_status", label: "Status" },
        { key: "bank_name", label: "Bank" },
      ];
    } else {
      title = rType === "pending_approval" ? "Purchase Orders Pending Approval" : "Purchase Order Register";
    const scope = getRecordScopeForModule(session, "purchase_orders", "own");
    const p: any[] = [];
    let where = "WHERE 1=1";
    if (scope !== "company") {
      p.push(session.email, session.userId);
      where += ` AND (LOWER(COALESCE(po.created_by,'')) = LOWER($${p.length - 1}) OR po.created_by = $${p.length})`;
    }
    if (rType === "pending_approval") {
      where += ` AND COALESCE(po.approval_status, po.status) = 'Pending Approval'`;
    }
    const res = await query(
      `SELECT po.po_number, po.po_date, po.vendor_name, po.linked_quotation_no,
              COALESCE(po.approval_status, po.status, 'Draft') AS approval_status,
              po.total::numeric(14,2) AS total
       FROM purchase_orders po
       ${where}
       ORDER BY po.created_at DESC LIMIT 1000`,
      p
    ).catch(() => null);
    rows = res?.rows || [];
    columns = [
      { key: "po_number", label: "PO Number" },
      { key: "po_date", label: "Date" },
      { key: "vendor_name", label: "Vendor Name" },
      { key: "linked_quotation_no", label: "Quote Ref" },
      { key: "approval_status", label: "Approval Status" },
      { key: "total", label: "PO Value", align: "right", isCurrency: true },
    ];
    totals = { total: rows.reduce((s, r) => s + Number(r.total || 0), 0) };
    }
  } else if (mod === "expenses") {
    title = "Employee Expense & Reimbursement Register";
    const canViewAllExp =
      isCanonicalAdminSubject(session) ||
      hasPermission(session, "expenses.view") ||
      hasPermission(session, "expenses.review") ||
      hasPermission(session, "expenses.approve");
    const p: any[] = [];
    let where = "WHERE 1=1";
    if (!canViewAllExp) {
      p.push(session.userId);
      where += ` AND ec.user_id = $${p.length}`;
    }
    where += dateCond("ec.expense_date", p);
    const res = await query(
      `SELECT ec.claim_no, ec.expense_date::text AS expense_date, COALESCE(ep.full_name, u.name, 'Employee') AS employee_name,
              ec.category_name, ec.paid_to, ec.status, ec.reimbursement_status,
              ec.amount::numeric(14,2) AS amount,
              COALESCE(ec.approved_amount, 0)::numeric(14,2) AS approved_amount
       FROM expense_claims ec
       LEFT JOIN employee_profiles ep ON ep.id = ec.employee_profile_id
       LEFT JOIN users u ON u.id = ec.user_id
       ${where}
       ORDER BY ec.expense_date DESC LIMIT 1000`,
      p
    ).catch(() => null);
    rows = res?.rows || [];
    columns = [
      { key: "claim_no", label: "Claim No" },
      { key: "expense_date", label: "Date" },
      { key: "employee_name", label: "Employee" },
      { key: "category_name", label: "Category" },
      { key: "paid_to", label: "Paid To" },
      { key: "status", label: "Claim Status" },
      { key: "reimbursement_status", label: "Reimbursement" },
      { key: "amount", label: "Claimed", align: "right", isCurrency: true },
      { key: "approved_amount", label: "Approved", align: "right", isCurrency: true },
    ];
    totals = {
      amount: rows.reduce((s, r) => s + Number(r.amount || 0), 0),
      approved_amount: rows.reduce((s, r) => s + Number(r.approved_amount || 0), 0),
    };
  } else if (mod === "employees") {
    title = "Employee Directory & Department Structure Report";
    const res = await query(
      `SELECT COALESCE(ep.employee_id, '-') AS employee_id, u.name, u.email, u.role,
              COALESCE(d.name, ep.department, 'Unassigned') AS department,
              COALESCE(ds.name, ep.designation, '-') AS designation,
              u.status
       FROM users u
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN designations ds ON ds.id = u.designation_id
       WHERE u.offboarded_at IS NULL
       ORDER BY u.name ASC`,
      []
    ).catch(() => null);
    rows = res?.rows || [];
    columns = [
      { key: "employee_id", label: "Employee ID" },
      { key: "name", label: "Full Name" },
      { key: "email", label: "Work Email" },
      { key: "role", label: "Security Role" },
      { key: "department", label: "Department" },
      { key: "designation", label: "Designation" },
      { key: "status", label: "Status" },
    ];
  } else if (mod === "campaigns") {
    title = "aMail Campaigns Performance & Suppression Report";
    const res = await query(
      `SELECT name, status, approval_status, total_recipients, sent_count, failed_count, skipped_suppressed_count, unsubscribed_count, updated_at::text AS updated_at
       FROM mail_campaigns WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 200`,
      [workspaceId]
    ).catch(() => null);
    rows = res?.rows || [];
    columns = [
      { key: "name", label: "Campaign" },
      { key: "status", label: "Status" },
      { key: "approval_status", label: "Approval" },
      { key: "total_recipients", label: "Recipients", align: "right" },
      { key: "sent_count", label: "Sent", align: "right" },
      { key: "failed_count", label: "Failed", align: "right" },
      { key: "skipped_suppressed_count", label: "Suppressed", align: "right" },
      { key: "unsubscribed_count", label: "Unsubscribed", align: "right" },
    ];
  } else if (mod === "connect") {
    title = "Meetings & Collaboration Schedule Report";
    const res = await query(
      `SELECT m.title, m.meeting_type, m.status, m.start_at::text AS start_at, m.location, u.name AS organizer
       FROM calendar_meetings m
       JOIN users u ON u.id = m.organizer_user_id
       LEFT JOIN calendar_participants cp ON cp.meeting_id = m.id AND cp.user_id = $2
       WHERE m.workspace_id = $1 AND (m.organizer_user_id = $2 OR cp.user_id IS NOT NULL)
       ORDER BY m.start_at DESC LIMIT 200`,
      [workspaceId, session.userId]
    ).catch(() => null);
    rows = res?.rows || [];
    columns = [
      { key: "title", label: "Meeting" },
      { key: "meeting_type", label: "Format" },
      { key: "status", label: "Status" },
      { key: "start_at", label: "Start Time" },
      { key: "location", label: "Location" },
      { key: "organizer", label: "Organizer" },
    ];
  } else if (mod === "admin") {
    isConfidential = true;
    if (rType === "user_security_inventory") {
      title = "User Security, MFA & Passkey Posture Report";
      const res = await query(
        `SELECT u.name, u.email, u.role, u.status, u.approval_status,
                CASE WHEN u.mfa_enabled THEN 'Enabled' ELSE 'Disabled' END AS mfa_status,
                CASE WHEN u.passkey_first_enabled THEN 'Passkey-First' ELSE 'Standard' END AS login_mode,
                COUNT(up.id)::int AS active_passkeys
         FROM users u
         LEFT JOIN user_passkeys up ON up.user_id = u.id AND up.revoked_at IS NULL
         GROUP BY u.id, u.name, u.email, u.role, u.status, u.approval_status, u.mfa_enabled, u.passkey_first_enabled
         ORDER BY u.name ASC`,
        []
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "name", label: "User" },
        { key: "email", label: "Email" },
        { key: "role", label: "Role" },
        { key: "status", label: "Status" },
        { key: "mfa_status", label: "Authenticator MFA" },
        { key: "login_mode", label: "Login Policy" },
        { key: "active_passkeys", label: "Passkeys", align: "right" },
      ];
    } else {
      title = "Security & Role Access Governance Report";
      const res = await query(
        `SELECT al.created_at::text AS created_at, al.actor_name, al.module, al.action, al.outcome, al.record_ref
         FROM audit_logs al
         ORDER BY al.created_at DESC
         LIMIT 250`,
        []
      ).catch(() => null);
      rows = res?.rows || [];
      columns = [
        { key: "created_at", label: "Timestamp" },
        { key: "actor_name", label: "Actor" },
        { key: "module", label: "Module" },
        { key: "action", label: "Event" },
        { key: "outcome", label: "Outcome" },
        { key: "record_ref", label: "Reference" },
      ];
    }
  }

  const istNowStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
  const reportRef = `RPT-${mod.toUpperCase().slice(0, 4)}-${Date.now().toString().slice(-6)}`;

  return {
    module: mod,
    reportType: rType,
    title,
    reportRef,
    fyCode: range.fyCode,
    periodLabel: range.label,
    periodStart: range.startDate,
    periodEnd: range.endDate,
    appliedFilters: [range.label, input.status && input.status !== "ALL" ? `Status=${input.status}` : "", input.search ? `Search="${input.search}"` : ""].filter(Boolean).join(" · "),
    confidentialityLevel: isConfidential ? "Confidential" : mod === "admin" ? "Restricted" : "Internal",
    isConfidential,
    landscape: columns.length >= 8,
    columns,
    rows,
    totals,
    summaryCards,
    company: {
      name: company.name,
      legal_name: company.legal_name,
      gstin: company.gstin,
      address: company.address,
      logo_url: company.logo_url,
    },
    generatedByName: `${session.name} (${session.role})`,
    generatedAtIst: istNowStr,
  };
}

export function sanitizeSpreadsheetCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

export function buildReportCsv(report: GeneratedReportResult): string {
  const escCsv = (val: unknown) => {
    const safe = sanitizeSpreadsheetCell(val);
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = report.columns.map((c) => escCsv(c.label)).join(",");
  const body = report.rows.map((row) => report.columns.map((c) => escCsv(row[c.key])).join(","));
  return [header, ...body].join("\r\n");
}

export async function buildReportXlsxBuffer(report: GeneratedReportResult): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Report");
  ws.addRow([report.company.name]);
  ws.addRow([report.title, `Ref: ${report.reportRef}`, `Period: ${report.periodLabel}`, `Generated By: ${report.generatedByName}`]);
  ws.addRow([]);
  const headerRow = ws.addRow(report.columns.map((c) => c.label));
  headerRow.font = { bold: true };
  for (const row of report.rows) {
    ws.addRow(report.columns.map((c) => sanitizeSpreadsheetCell(row[c.key])));
  }
  if (Object.keys(report.totals).length > 0) {
    ws.addRow(
      report.columns.map((c, idx) =>
        idx === 0 ? "TOTAL" : report.totals[c.key] !== undefined ? Number(report.totals[c.key]) : ""
      )
    );
  }
  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab as ArrayBuffer);
}
