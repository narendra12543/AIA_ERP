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
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import type { User } from "../lib/types";
import type { ReportsHubType } from "../lib/reports-hub";
import DataPaginationBar from "./DataPaginationBar";
import ReconciliationReviewModal from "./ReconciliationReviewModal";

interface ReportsHubWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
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

const REPORT_CATALOG: Array<{ id: ReportsHubType; label: string; confidential?: boolean }> = [
  { id: "business_insights", label: "Business Insights (Overview & Profit)", confidential: true },
  { id: "sales_register", label: "Sales Register (Tax Invoices)" },
  { id: "purchase_register", label: "Purchase Register (Supplier Bills)" },
  { id: "po_register", label: "Purchase Order Register" },
  { id: "challan_register", label: "Delivery Challan Register" },
  { id: "customer_payment_register", label: "Customer Payment Register" },
  { id: "supplier_payment_register", label: "Supplier Payment Register" },
  { id: "outstanding_receivables", label: "Outstanding Receivables" },
  { id: "outstanding_payables", label: "Outstanding Payables" },
  { id: "expense_register", label: "Approved Expense Register" },
  { id: "gst_summary", label: "GST Summary & ITC Reconciliation", confidential: true },
  { id: "profit_and_loss", label: "Profit & Loss Statement", confidential: true },
];

export default function ReportsHubWorkspace({ theme, currentUser }: ReportsHubWorkspaceProps) {
  const isDark = theme === "dark";
  const { selectedFY, currentFY } = useFinancialYear();

  const canConfidential =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "reports.confidential") ||
    hasPermission(currentUser, "finance.reports") ||
    hasPermission(currentUser, "finance.dashboard");
  const canExport =
    isCanonicalAdminSubject(currentUser) ||
    hasPermission(currentUser, "reports.export") ||
    hasPermission(currentUser, "finance.export");

  const permittedReports = useMemo(
    () => REPORT_CATALOG.filter((r) => !r.confidential || canConfidential),
    [canConfidential]
  );

  const [reportType, setReportType] = useState<ReportsHubType>(() =>
    permittedReports.find((r) => r.id === "business_insights")?.id || permittedReports[0]?.id || "sales_register"
  );
  const [fy, setFy] = useState<string>(selectedFY || currentFY);
  const [periodPreset, setPeriodPreset] = useState<"full_fy" | "this_month" | "last_month" | "quarter" | "custom">("full_fy");
  const [quarter, setQuarter] = useState<string>("");
  const [month, setMonth] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [partyFilter, setPartyFilter] = useState<string>("");
  const [gstType, setGstType] = useState<string>("all");
  const [paymentStatus, setPaymentStatus] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(25);
  const [reconModalOpen, setReconModalOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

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
      if (gstType !== "all") qs.set("gstType", gstType);
      if (paymentStatus !== "all") qs.set("paymentStatus", paymentStatus);
      if (search.trim()) qs.set("search", search.trim());
      return qs.toString();
    },
    [reportType, fy, periodPreset, page, limit, quarter, month, fromDate, toDate, partyFilter, isSupplierReport, isCustomerReport, gstType, paymentStatus, search]
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/reports/hub?${buildQueryString()}`, {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (res.ok) {
        setData(await res.json());
      } else {
        const j = await res.json().catch(() => ({}));
        const err = j.error || `Unable to load report (HTTP ${res.status}).`;
        setErrorMsg(err);
        setData(null);
        notify.error(err);
      }
    } catch {
      setErrorMsg("Network error loading financial report.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    const t = setTimeout(() => void loadReport(), 140);
    return () => clearTimeout(t);
  }, [loadReport]);

  const handleDownload = async (format: "xlsx" | "pdf") => {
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
    a.download = `aven360_${reportType}_${fy}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    notify.success(`${format === "pdf" ? "PDF report" : "Excel workbook"} downloaded.`);
  };

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const fys = useMemo(() => ["ALL", ...listAvailableFYs()], []);
  const isConfidentialReport = ["business_insights", "profit_and_loss", "gst_summary"].includes(reportType);
  const shouldMask = isConfidentialReport && !insightsRevealed;

  const displayAmount = (val: unknown, isCurrency?: boolean) => {
    if (!isCurrency) return String(val ?? "-");
    if (shouldMask) return "₹ ••••••";
    return formatINR(Number(val || 0));
  };

  return (
    <div data-testid="areports-hub-workspace" className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4 text-xs">
      {/* Header & Report Selector */}
      <div className={`${cardCls} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold flex items-center gap-2">
              <BarChart3 className="w-4 h-4" /> aReports — Unified Financial &amp; Operational Registers
            </h2>
            <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
              Server-filtered reporting with complete grand totals, GST breakup, and Excel/PDF exports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isConfidentialReport && (
              <button
                type="button"
                data-testid="toggle-business-insights-privacy"
                onClick={() => setInsightsRevealed((v) => !v)}
                className={AVEN_SURFACES.neutralBtn}
                title={insightsRevealed ? "Hide Confidential Figures" : "Reveal Confidential Figures"}
              >
                {insightsRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{insightsRevealed ? "Mask Figures" : "Reveal Figures"}</span>
              </button>
            )}
            <button type="button" onClick={() => void loadReport()} className={AVEN_SURFACES.neutralBtn} title="Refresh report">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            {canExport && (
              <>
                <button type="button" data-testid="areports-export-excel" onClick={() => void handleDownload("xlsx")} className={AVEN_SURFACES.neutralBtn}>
                  <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
                </button>
                <button type="button" data-testid="areports-export-pdf" onClick={() => void handleDownload("pdf")} className={AVEN_SURFACES.primaryBtn}>
                  <Printer className="w-3.5 h-3.5" /> Download PDF
                </button>
              </>
            )}
          </div>
        </div>

        {/* Universal Filters Bar — hides irrelevant date inputs when Full FY is selected */}
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1">
          <div className="sm:col-span-2">
            <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Report</label>
            <select
              data-testid="areports-selector"
              value={reportType}
              onChange={(e) => {
                setReportType(e.target.value as ReportsHubType);
                setPage(1);
                setPartyFilter("");
                setInsightsRevealed(false);
              }}
              className={AVEN_SURFACES.select}
            >
              {permittedReports.map((r) => (
                <option key={r.id} value={r.id} className={isDark ? "bg-[#121216]" : "bg-white"}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Financial Year</label>
            <select value={fy} onChange={(e) => { setFy(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
              {fys.map((f) => (
                <option key={f} value={f} className={isDark ? "bg-[#121216]" : "bg-white"}>
                  {f === "ALL" ? "All Years" : formatFYLabel(f)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Reporting Period</label>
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
              <option value="custom">Custom Date Range</option>
            </select>
          </div>
          {periodPreset === "quarter" && (
            <div>
              <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Quarter</label>
              <select value={quarter || "Q1"} onChange={(e) => { setQuarter(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                <option value="Q1">Q1 (Apr-Jun)</option>
                <option value="Q2">Q2 (Jul-Sep)</option>
                <option value="Q3">Q3 (Oct-Dec)</option>
                <option value="Q4">Q4 (Jan-Mar)</option>
              </select>
            </div>
          )}
          {periodPreset === "custom" && (
            <>
              <div>
                <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>From Date</label>
                <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setMonth(""); setPage(1); }} className={AVEN_SURFACES.input} />
              </div>
              <div>
                <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>To Date</label>
                <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setMonth(""); setPage(1); }} className={AVEN_SURFACES.input} />
              </div>
            </>
          )}
          {(isCustomerReport || isSupplierReport) && (
            <div>
              <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>{isSupplierReport ? "Supplier" : "Customer"}</label>
              <input
                type="text"
                value={partyFilter}
                onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}
                placeholder={isSupplierReport ? "Filter supplier..." : "Filter customer..."}
                className={AVEN_SURFACES.input}
              />
            </div>
          )}
          <div>
            <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Search</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input type="text" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Party, doc no..." className={AVEN_SURFACES.input + " pl-8"} />
            </div>
          </div>

          {reportType === "sales_register" && (
            <>
              <div>
                <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>GST Type</label>
                <select value={gstType} onChange={(e) => { setGstType(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                  <option value="all">All (B2B + B2C)</option>
                  <option value="B2B">B2B Registered</option>
                  <option value="B2C">B2C Unregistered</option>
                </select>
              </div>
              <div>
                <label className={`block text-[10.5px] mb-1 ${mutedCls}`}>Payment Status</label>
                <select value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }} className={AVEN_SURFACES.select}>
                  <option value="all">All</option>
                  <option value="paid">Paid</option>
                  <option value="partially paid">Partially Paid</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Explicit API Error State (never masked as zero records) */}
      {errorMsg && (
        <div data-testid="areports-error-banner" className="p-3.5 rounded-[12px] border border-rose-500/40 bg-rose-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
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
            {data.pendingReconciliation.count} historical Tax Invoice{data.pendingReconciliation.count > 1 ? "s" : ""} require reconciliation ({shouldMask ? "₹ ••••••" : formatINR(data.pendingReconciliation.totalAmount)})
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

      {/* Confidential Figures Privacy Banner */}
      {isConfidentialReport && (
        <div className={`${cardCls} px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]`}>
          <span className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5" />
            <span>
              Confidential figures are masked by default for screen privacy. Use Reveal Figures above when needed.
            </span>
          </span>
        </div>
      )}

      {/* Summary KPI Cards */}
      {Array.isArray(data?.summaryCards) && data.summaryCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {data.summaryCards.map((c: any) => (
            <div key={c.label} className={`${cardCls} p-3`}>
              <div className={`text-[10.5px] ${mutedCls}`}>{c.label}</div>
              <div className="text-[15px] font-semibold mt-1 tabular-nums">{displayAmount(c.value, c.isCurrency)}</div>
              {c.note && <div className={`text-[10px] mt-0.5 ${mutedCls}`}>{c.note}</div>}
            </div>
          ))}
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
              <tr className={isDark ? "bg-white/[0.04] border-b border-white/10" : "bg-black/[0.03] border-b border-black/10"}>
                {(data?.columns || []).map((col: any) => (
                  <th key={col.key} className={`px-3 py-2.5 font-semibold whitespace-nowrap ${col.align === "right" ? "text-right" : "text-left"}`}>
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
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
                  <tr key={idx} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                    {(data?.columns || []).map((col: any) => (
                      <td key={col.key} className={`px-3 py-2 whitespace-nowrap ${col.align === "right" ? "text-right tabular-nums" : "text-left"}`}>
                        {displayAmount(r[col.key], col.isCurrency)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
            {data?.totals && Object.keys(data.totals).length > 0 && (
              <tfoot>
                <tr className={isDark ? "bg-white/[0.06] font-semibold border-t border-white/15" : "bg-black/[0.04] font-semibold border-t border-black/15"}>
                  {(data?.columns || []).map((col: any, idx: number) => {
                    const totVal = data.totals[col.key];
                    return (
                      <td key={col.key} className={`px-3 py-2.5 whitespace-nowrap ${col.align === "right" ? "text-right tabular-nums" : "text-left"}`}>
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
