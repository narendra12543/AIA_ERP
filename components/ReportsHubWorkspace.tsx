"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Lock,
  Printer,
  RefreshCw,
  Search,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";
import { useFinancialYear } from "../contexts/FinancialYearContext";
import { listAvailableFYs, formatFYLabel } from "../lib/financial-year";
import { canAccessHrReports, hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import type { User } from "../lib/types";
import type { ReportsHubType } from "../lib/reports-hub";
import DataPaginationBar from "./DataPaginationBar";
import ReconciliationReviewModal from "./ReconciliationReviewModal";
import ActionOverflowMenu from "./ActionOverflowMenu";
import CompactFilterPopover from "./CompactFilterPopover";
import GstCompliancePanel from "./GstCompliancePanel";

interface ReportsHubWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  initialReportType?: ReportsHubType;
}

function getTabHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

const REPORT_CATALOG: Array<{
  id: ReportsHubType;
  label: string;
  confidential?: boolean;
  hrGeneral?: boolean;
  hrPayroll?: boolean;
}> = [
  { id: "business_insights", label: "Business Insights (Overview & Profit)", confidential: true },
  { id: "quotation_register", label: "Quotation Register" },
  { id: "order_execution_report", label: "Order Execution & Stage Schedule" },
  { id: "crm_enquiries_visits", label: "CRM Enquiries & Site Visits" },
  { id: "calendar_activities", label: "Calendar & Scheduled Operations" },
  { id: "leads_opportunities", label: "aLeads Opportunities & Outreach" },
  { id: "sales_register", label: "Sales Register (Tax Invoices)" },
  { id: "purchase_register", label: "Purchase Register (Supplier Bills)" },
  { id: "po_register", label: "Purchase Order Register" },
  { id: "import_register", label: "Imports, BOE & Landed Cost Register" },
  { id: "stock_valuation", label: "Inventory & Stock Valuation" },
  { id: "challan_register", label: "Delivery Challan Register" },
  { id: "customer_payment_register", label: "Customer Payment Register" },
  { id: "supplier_payment_register", label: "Supplier Payment Register" },
  { id: "bank_cash_book", label: "Bank & Cash Book", confidential: true },
  { id: "outstanding_receivables", label: "Outstanding Receivables" },
  { id: "outstanding_payables", label: "Outstanding Payables" },
  { id: "ageing_summary", label: "Receivables & Payables Ageing Summary", confidential: true },
  { id: "expense_register", label: "Approved Expense Register" },
  { id: "reimbursement_register", label: "Reimbursement Voucher Register" },
  { id: "advance_ledger", label: "Employee Advance & Imprest Ledger" },
  { id: "employee_statement", label: "Employee Settlement Statement" },
  { id: "fixed_assets_register", label: "Fixed Assets & Depreciation Register", confidential: true },
  { id: "physical_cash_verification", label: "Physical Cash Verification Log", confidential: true },
  { id: "cash_flow_forecast", label: "7 / 15 / 30-Day Cash Flow Forecast", confidential: true },
  { id: "needs_attention", label: "Exceptions & Needs Attention", confidential: true },
  { id: "project_profitability", label: "Order / Project Actual Profitability & P&L", confidential: true },
  { id: "sales_pipeline_summary", label: "Sales Pipeline & Quotations Summary" },
  { id: "project_execution_tracker", label: "Projects, Drawings & Delay Tracker" },
  { id: "production_qc_summary", label: "Production Work Orders & QC Summary" },
  { id: "inventory_reservations_serials", label: "Stock Reservations & QR Serials" },
  { id: "dispatch_installation_register", label: "Dispatch & Installation Register" },
  { id: "service_amc_register", label: "Service Tickets & AMC Contracts" },
  { id: "employee_accountability_updates", label: "Employee Task & Daily Work Updates", confidential: true },
  { id: "employee_register", label: "HR: Employee Master Register", hrGeneral: true },
  { id: "department_register", label: "HR: Department & Hierarchy Register", hrGeneral: true },
  { id: "attendance_register", label: "HR: Attendance & Work Mode Register", hrGeneral: true },
  { id: "leave_report", label: "HR: Leave Requests & Balances", hrGeneral: true },
  { id: "payroll_register", label: "HR: Monthly Payroll Register", hrPayroll: true, confidential: true },
  { id: "salary_payment_report", label: "HR: Salary Payment & Bank UTR Register", hrPayroll: true, confidential: true },
  { id: "asset_custody_report", label: "HR: Employee Asset Custody Register", hrGeneral: true },
  { id: "joining_offboarding_report", label: "HR: Recruitment, Joining & Exit Pipeline", hrGeneral: true },
  { id: "final_settlement_report", label: "HR: Full & Final Settlement Register", hrPayroll: true, confidential: true },
  { id: "opening_balance_statement", label: "Opening Balances Statement", confidential: true },
  { id: "gst_summary", label: "GST Compliance (GSTR-1 / 3B / 2B & ITC)", confidential: true },
  { id: "day_book", label: "Accounting Day Book", confidential: true },
  { id: "trial_balance", label: "General Ledger Trial Balance", confidential: true },
  { id: "profit_and_loss", label: "Profit & Loss Statement", confidential: true },
];

export default function ReportsHubWorkspace({ theme, currentUser, initialReportType }: ReportsHubWorkspaceProps) {
  const isDark = theme === "dark";
  const { selectedFY, currentFY } = useFinancialYear();

  const canConfidential =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "reports.confidential") ||
    hasPermission(currentUser, "finance.reports") ||
    hasPermission(currentUser, "finance.dashboard");
  const canHrGeneral = canAccessHrReports(currentUser);
  const canHrPayroll =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "reports.hr") ||
    hasPermission(currentUser, "hr.payroll_prepare") ||
    hasPermission(currentUser, "hr.payroll_approve") ||
    hasPermission(currentUser, "finance.reports");
  const canExport =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "reports.export") ||
    hasPermission(currentUser, "finance.export");

  const permittedReports = useMemo(
    () =>
      REPORT_CATALOG.filter((r) => {
        if (r.hrPayroll) return canHrPayroll;
        if (r.hrGeneral) return canHrGeneral;
        return !r.confidential || canConfidential;
      }),
    [canConfidential, canHrGeneral, canHrPayroll]
  );

  const [reportType, setReportType] = useState<ReportsHubType>(() => {
    if (initialReportType && permittedReports.some((r) => r.id === initialReportType)) return initialReportType;
    return permittedReports.find((r) => r.id === "business_insights")?.id || permittedReports[0]?.id || "sales_register";
  });

  useEffect(() => {
    if (initialReportType && permittedReports.some((r) => r.id === initialReportType)) {
      setReportType(initialReportType);
    }
  }, [initialReportType, permittedReports]);
  const [fy, setFy] = useState<string>(selectedFY || currentFY);
  const [periodPreset, setPeriodPreset] = useState<"full_fy" | "this_month" | "last_month" | "quarter" | "custom" | "all_time">("full_fy");
  const [quarter, setQuarter] = useState<string>("");
  const [month, setMonth] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [partyFilter, setPartyFilter] = useState<string>("");
  const [employeeFilter, setEmployeeFilter] = useState<string>("");
  const [accountFilter, setAccountFilter] = useState<string>("");
  const [accountsList, setAccountsList] = useState<Array<{ id: string; name: string; account_type: string }>>([]);
  const [gstType, setGstType] = useState<string>("all");
  const [paymentStatus, setPaymentStatus] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(25);
  const [reconModalOpen, setReconModalOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [assignedRequests, setAssignedRequests] = useState<any[]>([]);

  useEffect(() => {
    fetch("/api/reports/requests", { headers: getTabHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.requests)) {
          setAssignedRequests(
            j.requests.filter((rq: any) => ["Assigned", "In Progress", "Changes Requested"].includes(rq.status))
          );
        }
      })
      .catch(() => {});
  }, []);

  // Sensitive amounts in Business Insights are masked by default; auto re-mask on tab hide/inactivity
  const [insightsRevealed, setInsightsRevealed] = useState<boolean>(false);

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) setInsightsRevealed(false);
    };
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (insightsRevealed) {
        idleTimer = setTimeout(() => setInsightsRevealed(false), 180_000);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pointerdown", resetIdle, { passive: true });
    window.addEventListener("keydown", resetIdle, { passive: true });
    return () => {
      if (idleTimer) clearTimeout(idleTimer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("keydown", resetIdle);
    };
  }, [insightsRevealed]);

  const isSupplierReport = ["purchase_register", "po_register", "supplier_payment_register", "outstanding_payables"].includes(reportType);
  const isCustomerReport = ["sales_register", "challan_register", "customer_payment_register", "outstanding_receivables"].includes(reportType);
  const isEmployeeReport = ["employee_statement", "reimbursement_register", "advance_ledger", "expense_register"].includes(reportType);
  const isAccountReport = ["bank_cash_book", "physical_cash_verification", "reimbursement_register", "advance_ledger"].includes(reportType);

  useEffect(() => {
    if (!canConfidential || accountsList.length > 0) return;
    let cancelled = false;
    fetch("/api/finance/accounts", { headers: getTabHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && Array.isArray(j?.accounts)) {
          setAccountsList(j.accounts.map((a: any) => ({ id: a.id, name: a.name, account_type: a.account_type || "Bank" })));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [canConfidential, accountsList.length]);

  const buildQueryString = useCallback(
    (overridePage?: number) => {
      const qs = new URLSearchParams({
        reportType,
        fy,
        periodPreset,
        page: String(overridePage ?? page),
        limit: String(limit),
      });
      if (periodPreset === "quarter" && quarter) qs.set("quarter", quarter);
      if (periodPreset === "custom") {
        if (month) qs.set("month", month);
        if (fromDate && toDate) {
          qs.set("fromDate", fromDate);
          qs.set("toDate", toDate);
        }
      }
      if (partyFilter.trim()) {
        if (isSupplierReport) qs.set("supplier", partyFilter.trim());
        else if (isCustomerReport) qs.set("client", partyFilter.trim());
      }
      if (isEmployeeReport && employeeFilter.trim()) qs.set("employee", employeeFilter.trim());
      if (isAccountReport && accountFilter) qs.set("accountId", accountFilter);
      if (gstType !== "all") qs.set("gstType", gstType);
      if (paymentStatus !== "all") qs.set("paymentStatus", paymentStatus);
      if (search.trim()) qs.set("search", search.trim());
      return qs.toString();
    },
    [reportType, fy, periodPreset, page, limit, quarter, month, fromDate, toDate, partyFilter, employeeFilter, accountFilter, isSupplierReport, isCustomerReport, isEmployeeReport, isAccountReport, gstType, paymentStatus, search]
  );

  const abortRef = React.useRef<AbortController | null>(null);

  const loadReport = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/reports/hub?${buildQueryString()}`, {
        cache: "no-store",
        signal: ctrl.signal,
        headers: getTabHeaders(),
      });
      if (ctrl.signal.aborted) return;
      if (res.ok) {
        setData(await res.json());
      } else {
        const j = await res.json().catch(() => ({}));
        const err = j.error || `Unable to load report (HTTP ${res.status}).`;
        setErrorMsg(err);
        setData(null);
        notify.error(err);
      }
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      setErrorMsg("Network error loading financial report.");
      setData(null);
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    const t = setTimeout(() => void loadReport(), 220);
    return () => {
      clearTimeout(t);
      abortRef.current?.abort();
    };
  }, [loadReport]);

  const handleDownload = async (format: "xlsx" | "csv" | "pdf" | "ca_workbook" | "audit_pack") => {
    if (!canExport) {
      notify.error("Export permission is required.");
      return;
    }
    const url = `/api/reports/hub/export?${buildQueryString(1)}&format=${format}`;
    const res = await fetch(url, { headers: getTabHeaders() });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      notify.error(errJson.error || `${format.toUpperCase()} export failed.`);
      return;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download =
      format === "ca_workbook"
        ? `AVEN360_Accounts_${fy}.xlsx`
        : format === "audit_pack"
        ? `AVEN360_Audit_Pack_${fy}.zip`
        : `aven360_${reportType}_${fy}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    notify.success(
      format === "pdf"
        ? "PDF report downloaded."
        : format === "csv"
        ? "CSV report downloaded."
        : format === "ca_workbook"
        ? "CA Consolidated Accounts Workbook downloaded."
        : format === "audit_pack"
        ? "Complete Audit Pack ZIP downloaded."
        : "Excel workbook downloaded."
    );
  };

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const fys = useMemo(() => ["ALL", ...listAvailableFYs()], []);
  const isConfidentialReport = [
    "business_insights",
    "profit_and_loss",
    "gst_summary",
    "trial_balance",
    "day_book",
    "bank_cash_book",
    "ageing_summary",
    "fixed_assets_register",
    "cash_flow_forecast",
    "needs_attention",
    "project_profitability",
    "opening_balance_statement",
    "physical_cash_verification",
    "payroll_register",
    "salary_payment_report",
    "final_settlement_report",
  ].includes(reportType);
  const shouldMask = isConfidentialReport && !insightsRevealed;

  const displayAmount = (val: unknown, isCurrency?: boolean) => {
    if (!isCurrency) return String(val ?? "-");
    if (shouldMask) return "₹ ••••••";
    return formatINR(Number(val || 0));
  };

  const activeFilterCount =
    (periodPreset !== "full_fy" ? 1 : 0) +
    (partyFilter.trim() ? 1 : 0) +
    (employeeFilter.trim() ? 1 : 0) +
    (accountFilter ? 1 : 0) +
    (gstType !== "all" ? 1 : 0) +
    (paymentStatus !== "all" ? 1 : 0);

  return (
    <div data-testid="areports-hub-workspace" className="w-full max-w-[1440px] mx-auto px-[10px] py-2 sm:px-3.5 sm:py-2.5 md:px-4 space-y-2 text-[12.5px]">
      {/* Compact Header Directly on Titanium Background + Filter Strip */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] sm:text-[16px] font-semibold flex items-center gap-2 tracking-tight">
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>aReports</span>
          </h2>
          <div className="flex items-center gap-1.5">
            {isConfidentialReport && (
              <button
                type="button"
                data-testid="toggle-business-insights-privacy"
                onClick={() => setInsightsRevealed((v) => !v)}
                className={AVEN_SURFACES.neutralBtn + " h-8"}
                title={insightsRevealed ? "Mask Confidential Figures" : "Reveal Confidential Figures"}
              >
                {insightsRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{insightsRevealed ? "Mask" : "Reveal"}</span>
              </button>
            )}
            <ActionOverflowMenu
              testId="areports-overflow"
              isDark={isDark}
              label="Report actions"
              items={[
                {
                  id: "pdf",
                  label: "PDF Report",
                  icon: Printer,
                  hidden: !canExport,
                  testId: "areports-export-pdf",
                  onClick: () => void handleDownload("pdf"),
                },
                {
                  id: "xlsx",
                  label: "Excel Report",
                  icon: Download,
                  hidden: !canExport,
                  testId: "areports-export-excel",
                  onClick: () => void handleDownload("xlsx"),
                },
                {
                  id: "print",
                  label: "Print",
                  icon: Printer,
                  hidden: !canExport,
                  testId: "areports-export-print",
                  onClick: () => {
                    const url = `/api/reports/hub/export?${buildQueryString(1)}&format=print`;
                    window.open(url, "_blank", "noopener,noreferrer");
                  },
                },
                {
                  id: "csv",
                  label: "Export CSV (.csv)",
                  icon: Download,
                  hidden: !canExport,
                  testId: "areports-export-csv",
                  onClick: () => void handleDownload("csv"),
                },
                {
                  id: "ca_workbook",
                  label: "CA Accounts Workbook (25 Sheets)",
                  icon: Download,
                  hidden: !canExport || !canConfidential,
                  testId: "areports-export-ca-workbook",
                  onClick: () => void handleDownload("ca_workbook"),
                },
                {
                  id: "audit_pack",
                  label: "Full Audit Pack (ZIP Bundle)",
                  icon: Download,
                  hidden: !canExport || !canConfidential,
                  testId: "areports-export-audit-pack",
                  onClick: () => void handleDownload("audit_pack"),
                },
                {
                  id: "refresh",
                  label: "Refresh Report",
                  icon: RefreshCw,
                  onClick: () => void loadReport(),
                },
                {
                  id: "reconciliation",
                  label: "Historical Reconciliation",
                  icon: Lock,
                  dividerBefore: true,
                  onClick: () => setReconModalOpen(true),
                },
              ]}
            />
          </div>
        </div>

        {/* Compact Single-Row Primary Controls: Report Selector + FY + Search + Secondary Filters Popover */}
        {assignedRequests.length > 0 && (
          <div className={`p-2 rounded-[10px] border text-[11.5px] flex flex-wrap items-center justify-between gap-2 ${isDark ? "border-white/12 bg-white/5" : "border-black/10 bg-black/[0.03]"}`}>
            <div>
              <strong>Requested Report:</strong> {assignedRequests[0].title} ({assignedRequests[0].report_type})
              {assignedRequests[0].due_date ? ` · Due ${String(assignedRequests[0].due_date).slice(0, 10)}` : ""}
            </div>
            <div className="flex items-center gap-1.5">
              {permittedReports.some((r) => r.id === assignedRequests[0].report_type) && (
                <button
                  type="button"
                  onClick={() => setReportType(assignedRequests[0].report_type)}
                  className="px-2 py-0.5 rounded border border-current/20 font-medium cursor-pointer"
                >
                  Load Filters
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const rq = assignedRequests[0];
                  const r = await fetch("/api/reports/requests", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", ...getTabHeaders() },
                    body: JSON.stringify({ id: rq.id, action: "submit_from_hub", reportType }),
                  });
                  if (r.ok) {
                    notify.success(`Submitted report for "${rq.title}".`);
                    setAssignedRequests((prev) => prev.slice(1));
                  }
                }}
                className="px-2.5 py-0.5 rounded border border-current/25 font-semibold cursor-pointer"
              >
                Submit from aReports
              </button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <select
            aria-label="Select report"
            data-testid="areports-selector"
            value={reportType}
            onChange={(e) => {
              setReportType(e.target.value as ReportsHubType);
              setPage(1);
              setPartyFilter("");
              setEmployeeFilter("");
              setAccountFilter("");
              setInsightsRevealed(false);
            }}
            className={AVEN_SURFACES.select + " !w-auto flex-1 min-w-[190px] h-8"}
          >
            {permittedReports.map((r) => (
              <option key={r.id} value={r.id} className={isDark ? "bg-[#121216]" : "bg-white"}>
                {r.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Financial Year"
            value={fy}
            onChange={(e) => { setFy(e.target.value); setPage(1); }}
            className={AVEN_SURFACES.select + " !w-auto min-w-[116px] shrink-0 h-8"}
          >
            {fys.map((f) => (
              <option key={f} value={f} className={isDark ? "bg-[#121216]" : "bg-white"}>
                {f === "ALL" ? "All Years" : formatFYLabel(f)}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[150px] sm:max-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search party, doc no..."
              className={AVEN_SURFACES.input + " pl-8 h-8"}
            />
          </div>

          <CompactFilterPopover
            title="Report Filters"
            activeCount={activeFilterCount}
            isDark={isDark}
            testIdPrefix="areports-filter"
            onApply={() => void loadReport()}
            onClear={() => {
              setPeriodPreset("full_fy");
              setQuarter("");
              setMonth("");
              setFromDate("");
              setToDate("");
              setPartyFilter("");
              setEmployeeFilter("");
              setAccountFilter("");
              setGstType("all");
              setPaymentStatus("all");
              setPage(1);
            }}
          >
            <label className="block space-y-1">
              <span className={`text-[11px] font-medium ${mutedCls}`}>Reporting Period</span>
              <select
                value={periodPreset}
                onChange={(e) => {
                  const v = e.target.value as any;
                  setPeriodPreset(v);
                  setPage(1);
                  if (v === "quarter" && !quarter) setQuarter("Q1");
                }}
                className={AVEN_SURFACES.select}
              >
                <option value="full_fy">Full FY</option>
                <option value="this_month">This Month</option>
                <option value="last_month">Last Month</option>
                <option value="quarter">Quarter</option>
                <option value="all_time">All Time</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </label>
            {periodPreset === "quarter" && (
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Quarter</span>
                <select value={quarter || "Q1"} onChange={(e) => { setQuarter(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                  <option value="Q1">Q1 (Apr-Jun)</option>
                  <option value="Q2">Q2 (Jul-Sep)</option>
                  <option value="Q3">Q3 (Oct-Dec)</option>
                  <option value="Q4">Q4 (Jan-Mar)</option>
                </select>
              </label>
            )}
            {periodPreset === "custom" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>From Date</span>
                  <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setMonth(""); setPage(1); }} className={AVEN_SURFACES.input} />
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>To Date</span>
                  <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setMonth(""); setPage(1); }} className={AVEN_SURFACES.input} />
                </label>
              </div>
            )}
            {(isCustomerReport || isSupplierReport) && (
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>{isSupplierReport ? "Supplier" : "Customer"}</span>
                <input
                  type="text"
                  value={partyFilter}
                  onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}
                  placeholder={isSupplierReport ? "Filter supplier..." : "Filter customer..."}
                  className={AVEN_SURFACES.input}
                />
              </label>
            )}
            {isEmployeeReport && (
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Employee</span>
                <input
                  type="text"
                  value={employeeFilter}
                  onChange={(e) => { setEmployeeFilter(e.target.value); setPage(1); }}
                  placeholder="Filter employee name..."
                  className={AVEN_SURFACES.input}
                />
              </label>
            )}
            {isAccountReport && accountsList.length > 0 && (
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Bank / Cash Account</span>
                <select value={accountFilter} onChange={(e) => { setAccountFilter(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                  <option value="">All Accounts</option>
                  {accountsList.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.account_type})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {reportType === "sales_register" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>GST Type</span>
                  <select value={gstType} onChange={(e) => { setGstType(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                    <option value="all">All (B2B + B2C)</option>
                    <option value="B2B">B2B Registered</option>
                    <option value="B2C">B2C Unregistered</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>Payment Status</span>
                  <select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                    <option value="all">All</option>
                    <option value="paid">Paid</option>
                    <option value="partially paid">Partially Paid</option>
                    <option value="unpaid">Unpaid</option>
                  </select>
                </label>
              </div>
            )}
          </CompactFilterPopover>
        </div>
      </div>

      {/* Explicit API Error State (never masked as zero records) */}
      {errorMsg && (
        <div data-testid="areports-error-banner" className="p-3 rounded-[10px] border border-rose-500/40 bg-rose-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
          <span><strong>Report Error:</strong> {errorMsg}</span>
          <button type="button" onClick={() => void loadReport()} className={AVEN_SURFACES.neutralBtn}>Retry</button>
        </div>
      )}

      {/* Compact Pending Historical Reconciliation Notice + View Issues */}
      {data?.pendingReconciliation && data.pendingReconciliation.count > 0 && (
        <div
          data-testid="reconciliation-compact-bar"
          className="px-3.5 py-2 rounded-[10px] border border-amber-500/35 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-[12px]"
        >
          <span className="font-medium">
            {data.pendingReconciliation.count} historical Tax Invoice{data.pendingReconciliation.count > 1 ? "s" : ""} require review ({shouldMask ? "₹ ••••••" : formatINR(data.pendingReconciliation.totalAmount)})
          </span>
          <button
            type="button"
            data-testid="reconciliation-view-issues-btn"
            onClick={() => setReconModalOpen(true)}
            className={AVEN_SURFACES.neutralBtn + " h-7 px-2.5 text-[11.5px] font-medium"}
          >
            View Issues
          </button>
        </div>
      )}

      {/* Domain A: Business & Order Financial Overview (Independent of Tax Invoice Issuance) */}
      {Array.isArray(data?.summaryCards) && data.summaryCards.length > 0 && (
        <div className="space-y-1.5">
          {Array.isArray(data?.billingSummaryCards) && data.billingSummaryCards.length > 0 && (
            <div className="flex items-center justify-between px-0.5">
              <h3 className="text-[12.5px] font-semibold tracking-tight">Business &amp; Order Overview</h3>
              {shouldMask && <span className={`text-[11px] ${mutedCls}`}>Masked — use Reveal above</span>}
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {data.summaryCards.map((c: any) => (
              <div key={c.label} className={`${cardCls} p-3`}>
                <div className={`text-[11px] font-medium truncate ${mutedCls}`}>{c.label}</div>
                <div className="text-[17px] sm:text-[18px] font-semibold mt-0.5 tabular-nums tracking-tight">
                  {displayAmount(c.value, c.isCurrency)}
                </div>
                {c.note && <div className={`text-[10.5px] mt-0.5 line-clamp-2 ${mutedCls}`}>{c.note}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Domain B: Billing, Accounting & GST Overview (Strictly Tax-Invoice Basis) */}
      {reportType === "gst_summary" && canConfidential && (
        <GstCompliancePanel isDark={isDark} fy={fy} />
      )}
      {Array.isArray(data?.billingSummaryCards) && data.billingSummaryCards.length > 0 && (
        <div data-testid="areports-billing-domain" className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-[12.5px] font-semibold tracking-tight">Billing, Accounting &amp; GST (Tax Invoice Basis)</h3>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {data.billingSummaryCards.map((c: any) => (
              <div key={c.label} className={`${cardCls} p-3`}>
                <div className={`text-[11px] font-medium truncate ${mutedCls}`}>{c.label}</div>
                <div className="text-[16px] font-semibold mt-0.5 tabular-nums tracking-tight">
                  {displayAmount(c.value, c.isCurrency)}
                </div>
                {c.note && <div className={`text-[10.5px] mt-0.5 line-clamp-2 ${mutedCls}`}>{c.note}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className={`${cardCls} overflow-hidden`}>
        <div className="px-4 py-3 border-b border-current/10 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold">{data?.title || "Report"}</h3>
            <p className={`text-[11px] ${mutedCls}`}>
              Period: {data?.periodLabel || fy} · {data?.allFilteredCount ?? 0} records
            </p>
          </div>
          {data?.reconciliationNote && (
            <span className={`text-[10.5px] max-w-md ${mutedCls}`}>{data.reconciliationNote}</span>
          )}
        </div>

        <div className="overflow-x-auto" data-no-swipe-back="true">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className={isDark ? "bg-[#232A31] border-b border-[#373F48]" : "bg-[#F4F6F8] border-b border-[#AAB1BA]"}>
                {(data?.columns || []).map((col: any) => (
                  <th key={col.key} className={`px-3 py-2 font-semibold whitespace-nowrap ${mutedCls} ${col.align === "right" ? "text-right" : "text-left"}`}>
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
              {loading ? (
                <tr>
                  <td colSpan={Math.max(1, data?.columns?.length || 1)} className="px-4 py-8 text-center opacity-60">
                    Generating report...
                  </td>
                </tr>
              ) : (data?.rows || []).length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, data?.columns?.length || 1)} className="px-4 py-8 text-center opacity-60">
                    No matching records for the selected filters.
                  </td>
                </tr>
              ) : (
                (data?.rows || []).map((r: any, idx: number) => (
                  <tr key={idx} className="h-[38px] hover:bg-[#F4F6F8]/70 dark:hover:bg-[#232A31]/70 transition-colors">
                    {(data?.columns || []).map((col: any) => (
                      <td key={col.key} className={`px-3 py-1.5 whitespace-nowrap ${col.align === "right" ? "text-right tabular-nums" : "text-left"}`}>
                        {displayAmount(r[col.key], col.isCurrency)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
            {data?.totals && Object.keys(data.totals).length > 0 && (
              <tfoot>
                <tr className={isDark ? "bg-[#232A31] font-semibold border-t border-[#373F48]" : "bg-[#F4F6F8] font-semibold border-t border-[#AAB1BA]"}>
                  {(data?.columns || []).map((col: any, idx: number) => {
                    const totVal = data.totals[col.key];
                    return (
                      <td key={col.key} className={`px-3 py-2 whitespace-nowrap ${col.align === "right" ? "text-right tabular-nums" : "text-left"}`}>
                        {idx === 0 ? "GRAND TOTAL (ALL FILTERED)" : totVal !== undefined ? displayAmount(totVal, col.isCurrency) : ""}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Universal Reusable Pagination */}
        {(data?.allFilteredCount ?? 0) > 0 && (
          <DataPaginationBar
            page={data?.page || page}
            totalPages={data?.totalPages || 1}
            totalItems={data?.allFilteredCount || 0}
            limit={limit}
            onPageChange={(nextPg) => setPage(nextPg)}
            onLimitChange={(nextLim) => {
              setLimit(nextLim);
              setPage(1);
            }}
            isDark={isDark}
            itemLabel="records"
            extraSummaryText={
              typeof data?.uniqueClientsCount === "number"
                ? `${data.uniqueClientsCount} unique clients`
                : undefined
            }
            testIdPrefix="reports-pagination"
          />
        )}
      </div>

      <ReconciliationReviewModal
        isOpen={reconModalOpen}
        onClose={() => setReconModalOpen(false)}
        onResolved={() => void loadReport()}
        isDark={isDark}
      />
    </div>
  );
}
