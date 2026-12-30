import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { canAccessReportsHub } from "@/lib/permissions";
import {
  canAccessSpecificReport,
  generateReportsHubPayload,
  type ReportsHubType,
} from "@/lib/reports-hub";

export const dynamic = "force-dynamic";

const VALID_TYPES: ReportsHubType[] = [
  "business_insights",
  "quotation_register",
  "order_execution_report",
  "crm_enquiries_visits",
  "calendar_activities",
  "leads_opportunities",
  "sales_register",
  "purchase_register",
  "po_register",
  "import_register",
  "stock_valuation",
  "challan_register",
  "customer_payment_register",
  "supplier_payment_register",
  "bank_cash_book",
  "outstanding_receivables",
  "outstanding_payables",
  "expense_register",
  "gst_summary",
  "day_book",
  "trial_balance",
  "profit_and_loss",
  "employee_statement",
  "reimbursement_register",
  "advance_ledger",
  "ageing_summary",
  "fixed_assets_register",
  "cash_flow_forecast",
  "needs_attention",
  "project_profitability",
  "opening_balance_statement",
  "physical_cash_verification",
  "sales_pipeline_summary",
  "project_execution_tracker",
  "production_qc_summary",
  "inventory_reservations_serials",
  "dispatch_installation_register",
  "service_amc_register",
  "employee_accountability_updates",
  "employee_register",
  "department_register",
  "attendance_register",
  "leave_report",
  "payroll_register",
  "salary_payment_report",
  "asset_custody_report",
  "joining_offboarding_report",
  "final_settlement_report",
  "order_financial_summary",
  "billing_unbilled_statement",
  "advance_payment_report",
  "period_breakup_monthly",
  "period_breakup_quarterly",
  "period_breakup_yearly",
  "payment_reconciliation_exceptions",
];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const sp = req.nextUrl.searchParams;
  const requestedType = sp.get("reportType");
  const reportType = (requestedType || "sales_register") as ReportsHubType;
  if (!VALID_TYPES.includes(reportType)) {
    return NextResponse.json({ error: `Unsupported reportType: ${reportType}` }, { status: 400 });
  }
  const hasScopedReportAccess = Boolean(requestedType) && canAccessSpecificReport(auth.user, reportType);
  if (!canAccessReportsHub(auth.user) && !hasScopedReportAccess) {
    await logAudit(auth.user.userId, "REPORT_ACCESS_DENIED", { reportType, mode: "view" }, { actorName: auth.user.name, module: "reports", outcome: "DENIED" }).catch(() => {});
    return NextResponse.json({ error: "Forbidden: aReports access required." }, { status: 403 });
  }
  if (!canAccessSpecificReport(auth.user, reportType)) {
    await logAudit(auth.user.userId, "REPORT_ACCESS_DENIED", { reportType, mode: "view" }, { actorName: auth.user.name, module: "reports", recordRef: reportType, outcome: "DENIED" }).catch(() => {});
    return NextResponse.json(
      { error: `Forbidden: Missing authorization to view ${reportType}.`, code: "REPORT_FORBIDDEN" },
      { status: 403 }
    );
  }

  try {
    await initDb();
    const periodPreset = sp.get("periodPreset") as "full_fy" | "this_month" | "last_month" | "quarter" | "custom" | "all_time" | null;
    const selectedIdsParam = (sp.get("selectedIds") || "").trim();
    const columnsParam = (sp.get("columns") || "").trim();
    const lastNRaw = parseInt(sp.get("lastN") || "", 10);
    const minAmtRaw = sp.get("minAmount");
    const maxAmtRaw = sp.get("maxAmount");
    const payload = await generateReportsHubPayload(auth.user, {
      reportType,
      fy: sp.get("fy") || undefined,
      periodPreset: periodPreset || undefined,
      month: sp.get("month") || undefined,
      quarter: sp.get("quarter") || undefined,
      fromDate: sp.get("fromDate") || undefined,
      toDate: sp.get("toDate") || undefined,
      client: sp.get("client") || undefined,
      supplier: sp.get("supplier") || undefined,
      employee: sp.get("employee") || undefined,
      accountId: sp.get("accountId") || undefined,
      orderNo: sp.get("orderNo") || undefined,
      department: sp.get("department") || undefined,
      selectedIds: selectedIdsParam ? selectedIdsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      gstType: sp.get("gstType") || undefined,
      paymentStatus: sp.get("paymentStatus") || undefined,
      docStatus: sp.get("docStatus") || undefined,
      search: sp.get("search") || undefined,
      lastN: Number.isFinite(lastNRaw) && lastNRaw > 0 ? lastNRaw : undefined,
      sortBy: sp.get("sortBy") || undefined,
      sortDir: sp.get("sortDir") === "asc" ? "asc" : sp.get("sortDir") === "desc" ? "desc" : undefined,
      columns: columnsParam ? columnsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      minAmount: minAmtRaw !== null && minAmtRaw !== "" && Number.isFinite(Number(minAmtRaw)) ? Number(minAmtRaw) : undefined,
      maxAmount: maxAmtRaw !== null && maxAmtRaw !== "" && Number.isFinite(Number(maxAmtRaw)) ? Number(maxAmtRaw) : undefined,
      page: parseInt(sp.get("page") || "1", 10) || 1,
      limit: parseInt(sp.get("limit") || "25", 10) || 25,
    });
    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to generate report." }, { status: 500 });
  }
}
