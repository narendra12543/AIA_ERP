"use client";

import React, { useState, useMemo, useEffect } from "react";
import dynamic from "next/dynamic";
import {
  TrendingUp,
  FileText,
  DollarSign,
  AlertCircle,
  Building2,
  Calendar,
  ArrowUpRight,
  Plus,
  Printer,
  Mail,
  Send,
  Eye,
  CheckCircle2,
  Clock,
  ShieldCheck,
  ChevronRight,
  ChevronLeft,
  Receipt,
  FileCheck2,
  HelpCircle,
  Search,
  Trash2,
  Wallet,
  Share2,
  Video,
  ExternalLink,
} from "lucide-react";
import { Quotation, Vendor, User } from "../lib/types";
import { hasPermission } from "../lib/permissions";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { inr, formatIsoToDdMmYyyy } from "../lib/vba-engine";
import { Badge } from "./ui/badge";
import { PageHeader } from "./ui/page-header";
import { MetricCard, MetricGroup } from "./ui/metric-card";
import { formatINR } from "../lib/format";
import { AVEN_SURFACES } from "../lib/design-system";
import { useFinancialYear } from "../contexts/FinancialYearContext";
import { listAvailableFYs, matchesReportingFY, formatFYLabel } from "../lib/financial-year";

const ReportExportShareDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

interface OverviewProps {
  quotations: Quotation[];
  quotesLoading?: boolean;
  quotesError?: string;
  onRetryQuotes?: () => void;
  theme?: "dark" | "light";
  vendors?: Vendor[];
  currentUser?: User | null;
  enableReporting?: boolean;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string }) => void;
  onOpenQuotation: (q: Quotation) => void;
  onNewQuotation: () => void;
  onOpenVendorModal?: () => void;
  onNavigateFinance?: () => void;
  onOpenPurchaseOrders?: () => void;
  onNavigateView?: (view: any) => void;
  onPrintQuotation?: (q: Quotation) => void;
  onSendEmail?: (q: Quotation) => void;
  onSendWhatsApp?: (q: Quotation) => void;
  onDeleteQuotation?: (q: Quotation) => void;
  canExportPdf?: boolean;
  canSendEmail?: boolean;
  canDeleteQuotation?: boolean;
  canCreateQuotation?: boolean;
  externalSearchTerm?: string;
  enableCalendar?: boolean;
}

export default function Overview({
  quotations,
  quotesLoading = false,
  quotesError = "",
  onRetryQuotes,
  theme = "dark",
  vendors = [],
  currentUser,
  enableReporting = true,
  onEmailReport,
  onOpenQuotation,
  onNewQuotation,
  onOpenVendorModal,
  onNavigateFinance,
  onOpenPurchaseOrders,
  onNavigateView,
  onPrintQuotation,
  onSendEmail,
  onSendWhatsApp,
  onDeleteQuotation,
  canExportPdf = true,
  canSendEmail = true,
  canDeleteQuotation = false,
  canCreateQuotation = true,
  externalSearchTerm,
  enableCalendar = false,
}: OverviewProps) {
  const isDark = theme === "dark";
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const canOpenReports =
    Boolean(enableReporting) &&
    (hasPermission(currentUser, "reports.view") ||
      hasPermission(currentUser, "reports.export") ||
      hasPermission(currentUser, "quotations.export"));
  const { selectedFY, setSelectedFY, currentFY, resetToCurrentFY } = useFinancialYear();
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [upcomingMeetings, setUpcomingMeetings] = useState<any[]>([]);

  useEffect(() => {
    if (externalSearchTerm !== undefined) {
      setSearchQuery(externalSearchTerm);
      setCurrentPage(1);
    }
  }, [externalSearchTerm]);

  useEffect(() => {
    if (!enableCalendar || !currentUser || !hasPermission(currentUser, "calendar.view")) {
      setUpcomingMeetings([]);
      return;
    }
    let cancelled = false;
    fetch("/api/calendar?mode=upcoming&limit=3", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && Array.isArray(j?.meetings)) {
          setUpcomingMeetings(j.meetings);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enableCalendar, currentUser]);
  const [revisionFilter, setRevisionFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"date_desc" | "date_asc" | "amount_desc" | "amount_asc">("date_desc");
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [financeData, setFinanceData] = useState<{
    tableMissing?: boolean;
    kpis?: {
      uniqueClients: number;
      convertedOrders: number;
      confirmedOrders: number;
      completedOrders: number;
      basicTurnover: number;
      gstInclusiveValue: number;
      customerReceived: number;
      selectedFYOutstanding: number;
      lifetimeOutstanding: number;
      grossProfit: number;
      operatingExpenses: number;
      otherIncome: number;
      netProfit: number;
      cashBalance: number;
      pendingApprovalsCount?: number;
      pendingApprovalsAmount?: number;
      pendingPoApprovalsCount?: number;
      purchaseOrdersCount?: number;
    };
    monthlySeries?: Array<{ month: string; turnover: number; order_total_incl_gst: number; expenses: number }>;
    outstandingOrders?: Array<{ id: string; order_no: string; client_name: string; order_date: string; total_order_value: number; paid_amount: number; outstanding: number }>;
  } | null>(null);
  const [financeLoading, setFinanceLoading] = useState(true);
  const [financeLoadedFY, setFinanceLoadedFY] = useState<string | null>(null);
  const [financeError, setFinanceError] = useState<string | null>(null);
  const [financeReloadNonce, setFinanceReloadNonce] = useState(0);

  const getTabHeaders = (): Record<string, string> => {
    if (typeof window === "undefined") return {};
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const tok = JSON.parse(raw)?.token;
        if (tok) return { "x-tab-session": tok };
      }
    } catch {}
    return {};
  };

  useEffect(() => {
    const controller = new AbortController();
    const loadFinance = async () => {
      setFinanceLoading(true);
      setFinanceError(null);
      try {
        const res = await fetch(`/api/finance/dashboard?fy=${encodeURIComponent(selectedFY)}`, {
          cache: "no-store",
          signal: controller.signal,
          headers: getTabHeaders(),
        });
        if (controller.signal.aborted) return;
        if (!res.ok) {
          if (res.status !== 403) {
            setFinanceError(`Could not load financial summary (HTTP ${res.status}).`);
          }
          setFinanceLoadedFY(selectedFY);
          return;
        }
        const json = await res.json();
        if (!controller.signal.aborted) {
          setFinanceData(json);
          setFinanceLoadedFY(selectedFY);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setFinanceError("Network error loading financial summary.");
          setFinanceLoadedFY(selectedFY);
        }
      } finally {
        if (!controller.signal.aborted) {
          setFinanceLoading(false);
        }
      }
    };
    loadFinance();
    return () => {
      controller.abort();
    };
  }, [selectedFY, financeReloadNonce]);

  useRegisterModuleRefresh("overview", async ({ signal }) => {
    const res = await fetch(`/api/finance/dashboard?fy=${encodeURIComponent(selectedFY)}`, {
      cache: "no-store",
      signal,
      headers: getTabHeaders(),
    });
    if (res.ok) {
      const json = await res.json();
      setFinanceData(json);
      setFinanceLoadedFY(selectedFY);
      setFinanceError(null);
    }
  });

  // Theme tokens (AVEN360 Signature Adaptive Liquid Glass)
  const cardBg = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.05)]";
  const subCardBg = isDark
    ? "bg-[rgba(28,28,34,0.82)] border-[#34343C]"
    : "bg-[rgba(244,245,248,0.88)] border-[#E2E4EA]";
  const textMuted = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const textHeader = isDark ? "text-[#FFFFFF]" : "text-[#080808]";
  const rowHover = isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]";

  const availableFYs = useMemo(() => {
    const dates = quotations.map((q) => q.date || "").filter(Boolean);
    return listAvailableFYs(dates, currentFY);
  }, [quotations, currentFY]);

  // Financial Year Filter
  const filteredQuotes = useMemo(() => {
    if (selectedFY === "ALL") return quotations;
    return quotations.filter((q) => matchesReportingFY(q.date, q.quotation_no, selectedFY));
  }, [quotations, selectedFY]);

  // Deduplicate logical quotations by base quotation number (latest revision only, excluding deleted/cancelled)
  const deduplicatedQuotes = useMemo(() => {
    const map = new Map<string, Quotation>();
    for (const q of filteredQuotes) {
      const st = String(q.status || "").trim().toLowerCase();
      if (st === "cancelled" || st === "deleted") continue;
      const rawNo = String(q.quotation_no || q.id || "").trim();
      const baseNo = rawNo.replace(/-R\d+$/i, "").toLowerCase();
      const existing = map.get(baseNo);
      if (!existing) {
        map.set(baseNo, q);
        continue;
      }
      const curRev = Number(q.revision_index || 0);
      const prevRev = Number(existing.revision_index || 0);
      if (curRev > prevRev) {
        map.set(baseNo, q);
      } else if (curRev === prevRev) {
        const curTs = new Date((q as any).updated_at || q.date || 0).getTime() || 0;
        const prevTs = new Date((existing as any).updated_at || existing.date || 0).getTime() || 0;
        if (curTs >= prevTs) map.set(baseNo, q);
      }
    }
    return Array.from(map.values());
  }, [filteredQuotes]);

  // Real Database Business Metrics (No duplicate counting)
  const metrics = useMemo(() => {
    let totalQuotationValue = 0; // Total commercial quotation value (Incl. GST), deduplicated by revision

    deduplicatedQuotes.forEach((q) => {
      totalQuotationValue += Number(q.total || 0);
    });

    return {
      totalQuotationValue,
      totalCount: deduplicatedQuotes.length,
      vendorsCount: vendors.length,
    };
  }, [deduplicatedQuotes, vendors]);

  // Monthly Performance Trend (Quotation Value Incl. GST vs. Confirmed Order Value Incl. GST)
  const monthlyData = useMemo(() => {
    const monthNames = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
    const monthTotals: { [key: string]: { quotes: number; orders: number; count: number } } = {};

    monthNames.forEach((m) => {
      monthTotals[m] = { quotes: 0, orders: 0, count: 0 };
    });

    const parseMonthIndex = (raw?: string): number | null => {
      const s = String(raw || "").trim();
      if (!s) return null;
      const ddmmyyyy = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
      if (ddmmyyyy) return Number(ddmmyyyy[2]) - 1;
      const yyyymm = s.match(/^(\d{4})-(\d{2})/);
      if (yyyymm) return Number(yyyymm[2]) - 1;
      const dt = new Date(s);
      return isNaN(dt.getTime()) ? null : dt.getMonth();
    };

    deduplicatedQuotes.forEach((q) => {
      const mIdx = parseMonthIndex(q.date);
      if (mIdx === null) return;
      const fyMonthIndex = (mIdx + 9) % 12;
      const mName = monthNames[fyMonthIndex];
      if (monthTotals[mName]) {
        monthTotals[mName].quotes += Number(q.total || 0);
        monthTotals[mName].count += 1;
      }
    });

    (financeData?.monthlySeries || []).forEach((row) => {
      const mIdx = parseMonthIndex(row.month);
      if (mIdx === null) return;
      const fyMonthIndex = (mIdx + 9) % 12;
      const mName = monthNames[fyMonthIndex];
      if (monthTotals[mName]) {
        monthTotals[mName].orders += Number(row.order_total_incl_gst || 0);
      }
    });

    const maxVal = Math.max(
      0,
      ...Object.values(monthTotals).map((m) => Math.max(m.quotes, m.orders))
    );
    const scaleMax = maxVal > 0 ? maxVal : 1;

    return {
      items: monthNames.map((name) => ({
        month: name,
        ...monthTotals[name],
        heightQuotesPct: monthTotals[name].quotes > 0 ? Math.min(100, Math.round((monthTotals[name].quotes / scaleMax) * 100)) : 0,
        heightOrdersPct: monthTotals[name].orders > 0 ? Math.min(100, Math.round((monthTotals[name].orders / scaleMax) * 100)) : 0,
      })),
      maxVal,
    };
  }, [deduplicatedQuotes, financeData?.monthlySeries]);

  // All Quotations (Search, Filter, Sort, Paginate)
  const searchedAndSortedQuotes = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    const list = filteredQuotes.filter((q) => {
      const isRev = (q.revision_index && q.revision_index > 0) || /-R\d+$/i.test(q.quotation_no || "");
      if (revisionFilter === "revised" && !isRev) return false;
      if (revisionFilter === "original" && isRev) return false;
      if (qLower) {
        const hay = `${q.quotation_no || ""} ${q.client_name || ""} ${q.product_type || ""} ${q.subject || ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const parseFlexibleDateMs = (raw?: string): number => {
  const s = (raw || "").trim();
  if (!s) return 0;
  const ddmmyyyy = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (ddmmyyyy) {
    return new Date(`${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}T00:00:00Z`).getTime() || 0;
  }
  const iso = new Date(s).getTime();
  return Number.isFinite(iso) ? iso : 0;
}

    return [...list].sort((a, b) => {
      if (sortBy === "date_asc") return parseFlexibleDateMs(a.date) - parseFlexibleDateMs(b.date);
      if (sortBy === "amount_desc") return Number(b.total || 0) - Number(a.total || 0);
      if (sortBy === "amount_asc") return Number(a.total || 0) - Number(b.total || 0);
      return parseFlexibleDateMs(b.date) - parseFlexibleDateMs(a.date);
    });
  }, [filteredQuotes, searchQuery, revisionFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(searchedAndSortedQuotes.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedQuotes = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return searchedAndSortedQuotes.slice(start, start + pageSize);
  }, [searchedAndSortedQuotes, safePage, pageSize]);

  // Action Items (Real Finance & Operations receivables, invoice GSTIN alerts, and Admin PO approvals)
  const actionItems = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      client: string;
      desc: string;
      amount?: number;
      type: "payment" | "gstin" | "po_approval";
      quote?: Quotation;
      actionTarget?: "finance" | "po";
    }> = [];

    if (currentUser?.role === "Admin" && (financeData?.kpis?.pendingPoApprovalsCount || 0) > 0) {
      items.push({
        id: "po_pending_approvals",
        title: `Pending PO Approvals (${financeData?.kpis?.pendingPoApprovalsCount})`,
        client: "Purchase Orders",
        desc: "Submitted supplier Purchase Orders awaiting Admin review",
        type: "po_approval",
        actionTarget: "po",
      });
    }

    (financeData?.outstandingOrders || []).forEach((ord) => {
      if (items.length >= 4) return;
      const bal = Number(ord.outstanding || 0);
      if (bal > 0) {
        items.push({
          id: `fin_ord_${ord.id}`,
          title: `Pending Balance: ${ord.order_no}`,
          client: ord.client_name,
          desc: `${ord.client_name} • Paid: ${inr.format(Number(ord.paid_amount || 0))} / ${inr.format(Number(ord.total_order_value || 0))}`,
          amount: bal,
          type: "payment",
          actionTarget: "finance",
        });
      }
    });

    filteredQuotes.forEach((q) => {
      if (items.length >= 4) return;
      const hasInvoiceWorkflow = Boolean(q.tax_invoice_number && q.tax_invoice_number.trim() !== "");
      if (hasInvoiceWorkflow && (!q.client_gstin || q.client_gstin.trim() === "")) {
        items.push({
          id: `gst_${q.id}`,
          title: `Missing GSTIN: ${q.client_name}`,
          client: q.quotation_no,
          desc: `Required for Tax Invoice ${q.tax_invoice_number}`,
          type: "gstin",
          quote: q,
        });
      }
    });

    return items.slice(0, 4);
  }, [currentUser?.role, financeData?.kpis?.pendingPoApprovalsCount, financeData?.outstandingOrders, filteredQuotes]);

  return (
    <div className="px-3 py-3 sm:px-4 sm:py-4 md:px-6 md:py-5 max-w-7xl mx-auto space-y-3 md:space-y-4">
      {/* 1. Functional Business Overview Page Header (no greeting banners) */}
      <div className={`border-b pb-3.5 ${isDark ? "border-[#2C2C32]" : "border-[#E2E4EA]"}`}>
        <PageHeader
          title="Business Overview"
          description={`Live quotation pipeline, revenue & actions · ${formatFYLabel(selectedFY)}`}
          actions={
          <>
            <div className={`flex items-center gap-1.5 border rounded-[6px] px-2.5 h-[32px] text-[12px] ${subCardBg} ${textHeader}`}>
              <Calendar className={`w-3.5 h-3.5 ${textMuted}`} />
              <select
                aria-label="Global Financial Year"
                value={selectedFY}
                onChange={(e) => {
                  setSelectedFY(e.target.value);
                  setCurrentPage(1);
                }}
                className="bg-transparent text-[12px] focus:outline-none cursor-pointer"
              >
                {availableFYs.map((fy) => (
                  <option key={fy} value={fy} className={isDark ? "bg-[#101010] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"}>
                    {fy === currentFY ? `${formatFYLabel(fy)} (Current)` : formatFYLabel(fy)}
                  </option>
                ))}
                <option value="ALL" className={isDark ? "bg-[#101010] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"}>
                  All Financial Years ({quotations.length})
                </option>
              </select>
            </div>
            {selectedFY !== currentFY && (
              <button
                onClick={resetToCurrentFY}
                className={AVEN_SURFACES.neutralBtn}
              >
                Reset to {formatFYLabel(currentFY)}
              </button>
            )}
            {canOpenReports && (
              <button
                type="button"
                data-testid="overview-report-export-btn"
                onClick={() => setReportDialogOpen(true)}
                className={AVEN_SURFACES.neutralBtn}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Export &amp; Share</span>
              </button>
            )}

            {/* <button
              onClick={onNewQuotation}
              className={AVEN_SURFACES.neutralBtn}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Quotation</span>
            </button> */}
          </>
        }
        />
      </div>

      {/* 2. Grouped Compact KPI Strip (2x2 on Mobile, 4-col on Desktop) */}
      <MetricGroup>
        <MetricCard
          grouped
          label="Total Quotation Value"
          value={
            quotesLoading && quotations.length === 0 ? (
              <div className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
            ) : quotesError && quotations.length === 0 ? (
              <span className="text-[12px] font-medium text-rose-500">Data unavailable</span>
            ) : (
              formatINR(metrics.totalQuotationValue)
            )
          }
          helper={
            quotesLoading && quotations.length === 0
              ? "Loading quotations..."
              : quotesError && quotations.length === 0
              ? quotesError
              : `${metrics.totalCount} Quotations • Incl. GST`
          }
          icon={<FileText className="w-3.5 h-3.5" />}
        />

        <MetricCard
          grouped
          label="Total Turnover (Excl. GST)"
          value={
            financeLoading && financeLoadedFY !== selectedFY ? (
              <div data-testid="overview-kpi-skeleton" className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
            ) : financeError && !financeData?.kpis ? (
              <span className="text-[12px] font-medium text-rose-500">Data unavailable</span>
            ) : (
              formatINR(financeData?.kpis ? financeData.kpis.basicTurnover : 0)
            )
          }
          helper={
            financeLoading && financeLoadedFY !== selectedFY
              ? "Loading confirmed orders..."
              : financeData?.kpis
              ? `${financeData.kpis.convertedOrders} Confirmed Orders`
              : "Finance & Operations Turnover"
          }
          icon={<TrendingUp className="w-3.5 h-3.5" />}
        />

        <MetricCard
          grouped
          label="Outstanding Receivables"
          value={
            financeLoading && financeLoadedFY !== selectedFY ? (
              <div className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
            ) : financeError && !financeData?.kpis ? (
              <span className="text-[12px] font-medium text-rose-500">Data unavailable</span>
            ) : (
              formatINR(financeData?.kpis ? financeData.kpis.selectedFYOutstanding : 0)
            )
          }
          helper={
            financeLoading && financeLoadedFY !== selectedFY
              ? "Loading receivables..."
              : `Received: ${formatINR(financeData?.kpis ? financeData.kpis.customerReceived : 0)}${
                  financeData?.kpis && selectedFY !== "ALL"
                    ? ` • Lifetime: ${formatINR(financeData.kpis.lifetimeOutstanding)}`
                    : ""
                }`
          }
          icon={<AlertCircle className="w-3.5 h-3.5" />}
          tone={(financeData?.kpis?.selectedFYOutstanding || 0) > 0 ? "warning" : "default"}
        />

        <MetricCard
          grouped
          label="Net Profit"
          value={
            financeLoading && financeLoadedFY !== selectedFY ? (
              <div className="h-6 w-24 rounded bg-zinc-500/20 animate-pulse" />
            ) : financeError && !financeData?.kpis ? (
              <span className="text-[12px] font-medium text-rose-500">Data unavailable</span>
            ) : (
              formatINR(financeData?.kpis ? financeData.kpis.netProfit : 0)
            )
          }
          helper={
            financeLoading && financeLoadedFY !== selectedFY
              ? "Loading expenses..."
              : `Expenses: ${formatINR(financeData?.kpis ? financeData.kpis.operatingExpenses : 0)}`
          }
          icon={<Wallet className="w-3.5 h-3.5" />}
          tone={financeData?.kpis && financeData.kpis.netProfit < 0 ? "danger" : "success"}
        />
      </MetricGroup>

      {/* Compact Secondary Finance Strip when Finance & Operations data is active */}
      {financeData?.kpis && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className={`px-4 py-3 rounded-lg border ${cardBg} flex items-center justify-between`}>
            <div>
              <p className={`text-[11px] font-medium ${textMuted}`}>Customer Received ({formatFYLabel(selectedFY)})</p>
              <p className={`text-[14px] font-semibold tabular-nums mt-0.5 ${textHeader}`}>{inr.format(financeData.kpis.customerReceived)}</p>
            </div>
            <CheckCircle2 className={`w-4 h-4 ${textMuted}`} />
          </div>
          <div className={`px-4 py-3 rounded-lg border ${cardBg} flex items-center justify-between`}>
            <div>
              <p className={`text-[11px] font-medium ${textMuted}`}>Approved Expenses ({formatFYLabel(selectedFY)})</p>
              <p className={`text-[14px] font-semibold tabular-nums mt-0.5 ${textHeader}`}>{inr.format(financeData.kpis.operatingExpenses)}</p>
            </div>
            <Receipt className={`w-4 h-4 ${textMuted}`} />
          </div>
          <div
            onClick={onNavigateFinance}
            className={`px-4 py-3 rounded-lg border ${cardBg} flex items-center justify-between ${onNavigateFinance ? "cursor-pointer hover:border-[#525252] dark:hover:border-[#B5B5B5]" : ""}`}
          >
            <div>
              <p className={`text-[11px] font-medium ${textMuted}`}>Pending Expense Approvals</p>
              <p className={`text-[14px] font-semibold tabular-nums mt-0.5 ${textHeader}`}>
                {financeData.kpis.pendingApprovalsCount || 0} Claims ({inr.format(financeData.kpis.pendingApprovalsAmount || 0)})
              </p>
            </div>
            <ArrowUpRight className={`w-4 h-4 ${textMuted}`} />
          </div>
        </div>
      )}

      {/* 3. Balanced Two-Column Row: Business Performance Chart & Action Required */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2/3 width): Business Performance Monthly Trend Chart */}
        <div className={`lg:col-span-2 min-w-0 border rounded-xl p-3 sm:p-5 ${cardBg} space-y-4`}>
          <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
            <div>
              <h2 className={`text-sm font-semibold flex items-center gap-2 ${textHeader}`}>
                <TrendingUp className={`w-4 h-4 ${textHeader}`} />
                <span>Monthly Business Performance</span>
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-xs ${isDark ? "bg-[#FFFFFF]" : "bg-[#080808]"}`}></span>
                <span className={textMuted}>Quotation Value (₹)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-xs ${isDark ? "bg-[#737373]" : "bg-[#A3A3A3]"}`}></span>
                <span className={textMuted}>Confirmed Order Value (₹)</span>
              </div>
            </div>
          </div>

          {/* Dynamic SVG / Bar Visualizer */}
          <div className="pt-2 min-w-0">
            <div className={`h-48 flex items-end justify-between gap-0.5 sm:gap-2 px-0.5 sm:px-1 border-b pb-2 overflow-x-auto no-scrollbar ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              {monthlyData.items.map((m, idx) => (
                <div key={idx} className="flex-1 min-w-[20px] flex flex-col items-center gap-1 h-full justify-end group">
                  <div className="w-full flex items-end justify-center gap-0.5 sm:gap-1 h-full">
                    {/* Quotation Value Bar */}
                    <div
                      style={{ height: `${m.heightQuotesPct}%` }}
                      className={`w-1/2 max-w-[18px] rounded-t-xs transition-all relative group ${
                        isDark ? "bg-[#FFFFFF]/85 hover:bg-[#FFFFFF]" : "bg-[#080808]/85 hover:bg-[#080808]"
                      }`}
                      title={`${m.month} Quotations: ${inr.format(m.quotes)} (${m.count} quotes)`}
                    ></div>
                    {/* Confirmed Order Value Bar */}
                    <div
                      style={{ height: `${m.heightOrdersPct}%` }}
                      className={`w-1/2 max-w-[18px] rounded-t-xs transition-all ${
                        isDark ? "bg-[#737373] hover:bg-[#A3A3A3]" : "bg-[#A3A3A3] hover:bg-[#737373]"
                      }`}
                      title={`${m.month} Confirmed Orders: ${inr.format(m.orders)}`}
                    ></div>
                  </div>
                  <span className={`text-[9px] sm:text-[10px] font-semibold mt-1 uppercase ${textMuted}`}>
                    {m.month}
                  </span>
                </div>
              ))}
            </div>

            <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] pt-3 ${textMuted}`}>
              <span>Peak Monthly Volume: <strong className={`${textHeader} font-mono`}>{inr.format(monthlyData.maxVal)}</strong></span>
            </div>
          </div>
        </div>

        {/* Right Column (1/3 width): Action Required Panel */}
        <div className={`border rounded-xl p-5 ${cardBg} space-y-3 flex flex-col justify-between`}>
          <div>
            <div className={`border-b pb-3 mb-3 flex items-center justify-between ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <h2 className={`text-sm font-semibold flex items-center gap-2 ${textHeader}`}>
                <AlertCircle className={`w-4 h-4 ${textMuted}`} />
                <span>Action Required</span>
              </h2>
              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${subCardBg} ${textMuted}`}>
                {financeLoading && financeLoadedFY !== selectedFY
                  ? "Loading..."
                  : financeError
                  ? "Unavailable"
                  : `${actionItems.length} Pending`}
              </span>
            </div>

            <div className="space-y-2.5">
              {financeLoading && financeLoadedFY !== selectedFY ? (
                <div data-testid="action-required-loading" className="text-center py-8 space-y-2">
                  <div className="w-5 h-5 border-2 border-zinc-400 border-t-transparent rounded-full animate-spin mx-auto" />
                  <p className={`text-xs font-medium ${textHeader}`}>Loading reconciliation checks...</p>
                  <p className={`text-[10px] ${textMuted}`}>Fetching receivables, PO approvals, and GSTIN status</p>
                </div>
              ) : financeError ? (
                <div data-testid="action-required-error" className="text-center py-6 space-y-2">
                  <AlertCircle className="w-6 h-6 text-rose-500 mx-auto opacity-85" />
                  <p className={`text-xs font-medium ${textHeader}`}>Unable to verify account reconciliation</p>
                  <p className={`text-[10px] ${textMuted}`}>{financeError}</p>
                  <button
                    type="button"
                    onClick={() => setFinanceReloadNonce((n) => n + 1)}
                    className={`mt-1 px-3 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${subCardBg} ${rowHover} ${textHeader}`}
                  >
                    Retry
                  </button>
                </div>
              ) : financeData?.tableMissing ? (
                <div className="text-center py-6 space-y-1.5">
                  <AlertCircle className={`w-5 h-5 mx-auto ${textMuted}`} />
                  <p className={`text-xs font-medium ${textHeader}`}>Financial ledger not initialized</p>
                  <p className={`text-[10px] ${textMuted}`}>Reconciliation status is unavailable until ledger tables exist.</p>
                </div>
              ) : actionItems.length === 0 ? (
                <div className="text-center py-8">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-1.5 opacity-80" />
                  <p className={`text-xs font-medium ${textHeader}`}>All accounts reconciled</p>
                  <p className={`text-[10px] ${textMuted}`}>No overdue receivables, PO approvals, or missing invoice GSTINs</p>
                </div>
              ) : (
                actionItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (item.actionTarget === "po" && onOpenPurchaseOrders) onOpenPurchaseOrders();
                      else if (item.actionTarget === "finance" && onNavigateFinance) onNavigateFinance();
                      else if (item.quote) onOpenQuotation(item.quote);
                    }}
                    className={`p-2.5 rounded-lg border transition cursor-pointer flex items-center justify-between gap-2.5 ${subCardBg} ${rowHover}`}
                  >
                    <div className="min-w-0">
                      <p className={`text-xs font-semibold truncate ${textHeader}`}>
                        {item.title}
                      </p>
                      <p className={`text-[10px] truncate ${textMuted}`}>
                        {item.desc}
                      </p>
                    </div>
                    {item.amount !== undefined ? (
                      <span className="text-xs font-mono font-medium text-rose-500 dark:text-rose-400 shrink-0">
                        {inr.format(item.amount)}
                      </span>
                    ) : (
                      <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded border shrink-0 ${subCardBg} ${textMuted}`}>
                        {item.type === "po_approval" ? "Review" : "Fix"}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {canCreateQuotation && (
            <div className={`pt-3 border-t ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <button
                onClick={onNewQuotation}
                className="w-full flex items-center justify-center gap-1.5 bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] font-medium text-xs py-2 rounded-lg transition cursor-pointer"
              >
                <span>Create New Proposal</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {upcomingMeetings.length > 0 && (
        <div className={`border rounded-xl p-4 space-y-2.5 ${cardBg}`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={`text-xs font-semibold uppercase tracking-[0.06em] flex items-center gap-1.5 ${textMuted}`}>
              <Video className="w-3.5 h-3.5" />
              <span>Upcoming Meetings</span>
            </h2>
            {onNavigateView && (
              <button
                type="button"
                onClick={() => onNavigateView("connect")}
                className={`text-[11px] font-medium underline underline-offset-2 cursor-pointer ${textMuted}`}
              >
                Open aCalendar
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {upcomingMeetings.map((m) => {
              const meetHref = m.meet_link || m.manual_meet_link;
              return (
                <div key={m.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${subCardBg}`}>
                  <div className="min-w-0">
                    <div className={`text-xs font-semibold truncate ${textHeader}`}>{m.title}</div>
                    <div className={`text-[10.5px] ${textMuted}`}>
                      {new Date(m.start_at).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      IST
                    </div>
                  </div>
                  {meetHref && (
                    <a
                      href={meetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 shrink-0 ${cardBg}`}
                    >
                      Join <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. All Quotations & Commercial Transactions */}
      <div className={`border rounded-xl p-4 sm:p-5 ${cardBg} space-y-3`}>
        <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
          <div>
            <h2 className={`text-sm font-semibold flex items-center gap-2 ${textHeader}`}>
              <Clock className={`w-4 h-4 ${textMuted}`} />
              <span>All Quotations &amp; Commercial Proposals</span>
            </h2>
          </div>

          <span className={`text-xs font-mono ${textMuted}`}>
            Total Quotations: {searchedAndSortedQuotes.length}
          </span>
        </div>

        {/* Search, Filter & Sort Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
          <div className="relative lg:col-span-2">
            <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search quote no, client, product, subject..."
              className={`w-full pl-8 pr-3 py-2 rounded-lg border min-h-[40px] ${
                isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#525252]"
              }`}
            />
          </div>

          <select
            value={revisionFilter}
            onChange={(e) => {
              setRevisionFilter(e.target.value);
              setCurrentPage(1);
            }}
            className={`px-2.5 py-2 rounded-lg border min-h-[40px] ${
              isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
            }`}
          >
            <option value="all">All Revisions</option>
            <option value="original">Originals Only</option>
            <option value="revised">Revisions Only</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className={`px-2.5 py-2 rounded-lg border min-h-[40px] ${
              isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
            }`}
          >
            <option value="date_desc">Newest Date First</option>
            <option value="date_asc">Oldest Date First</option>
            <option value="amount_desc">Highest Amount</option>
            <option value="amount_asc">Lowest Amount</option>
          </select>
        </div>

        {/* Desktop Table */}
        <div className={`hidden md:block border rounded-lg overflow-x-auto w-full ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
          <table className="w-full min-w-[720px] text-xs text-left">
            <thead className={`${isDark ? "bg-[#181818] border-[#363636] text-[#B5B5B5]" : "bg-[#F5F5F5] border-[#DADADA] text-[#525252]"} border-b uppercase text-[10px] font-medium`}>
              <tr>
                <th className="py-2.5 px-3 whitespace-nowrap">Quotation No</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                <th className="py-2.5 px-3">Client Company</th>
                <th className="py-2.5 px-3">Product / Subject</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Amount (₹)</th>
                <th className="py-2.5 px-3 text-center">Docs</th>
                <th className={`py-2.5 px-3 text-right sticky right-0 z-10 ${isDark ? "bg-[#181818]" : "bg-[#F5F5F5]"} shadow-[-8px_0_12px_-6px_rgba(0,0,0,0.18)]`}>Actions</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${isDark ? "divide-[#363636]/70" : "divide-[#DADADA]"}`}>
              {paginatedQuotes.length === 0 ? (
                <tr>
                  <td colSpan={7} className={`py-8 text-center ${textMuted}`}>
                    No quotations match your current search or filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedQuotes.map((q) => (
                  <tr
                    key={q.id || q.quotation_no}
                    onClick={() => onOpenQuotation(q)}
                    className={`transition cursor-pointer group ${rowHover}`}
                  >
                    <td className={`py-2.5 px-3 font-mono font-medium whitespace-nowrap ${textHeader}`}>
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        <FileText className={`w-3.5 h-3.5 ${textMuted} shrink-0`} />
                        <span className="whitespace-nowrap">{q.quotation_no}</span>
                      </div>
                    </td>
                    <td className={`py-2.5 px-3 font-mono whitespace-nowrap ${textMuted}`}>
                      {formatIsoToDdMmYyyy(q.date)}
                    </td>
                    <td className={`py-2.5 px-3 font-semibold ${textHeader}`}>
                      <div className="truncate max-w-[190px]">{q.client_name || "-"}</div>
                    </td>
                    <td className={`py-2.5 px-3 truncate max-w-[190px] ${textMuted}`}>
                      {q.product_type || q.subject || "-"}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono font-medium ${textHeader}`}>
                      {inr.format(q.total || 0)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1 text-[10px]">
                        {q.pi_number && (
                          <span className={`px-1.5 py-0.5 rounded border font-mono ${subCardBg} ${textHeader}`}>
                            PI
                          </span>
                        )}
                        {q.tax_invoice_number && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-mono">
                            TI
                          </span>
                        )}
                        {!q.pi_number && !q.tax_invoice_number && (
                          <span className={textMuted}>-</span>
                        )}
                      </div>
                    </td>
                    <td className={`py-2.5 px-3 text-right sticky right-0 z-10 whitespace-nowrap ${isDark ? "bg-[#101010]" : "bg-[#FFFFFF]"} shadow-[-8px_0_12px_-6px_rgba(0,0,0,0.18)]`} onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => onOpenQuotation(q)}
                          className={`p-1.5 rounded border transition cursor-pointer ${
                            isDark
                              ? "bg-[#181818] border-[#363636] hover:bg-[#222222] text-[#FFFFFF]"
                              : "bg-[#FFFFFF] border-[#DADADA] hover:bg-[#F5F5F5] text-[#080808]"
                          }`}
                          title="Open in aQuote"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canExportPdf && onPrintQuotation && (
                          <button
                            onClick={() => onPrintQuotation(q)}
                            className={`p-1.5 rounded border transition cursor-pointer ${
                              isDark
                                ? "bg-[#181818] border-[#363636] hover:bg-[#222222] text-[#FFFFFF]"
                                : "bg-[#FFFFFF] border-[#DADADA] hover:bg-[#F5F5F5] text-[#080808]"
                            }`}
                            title="Generate PDF"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canSendEmail && onSendEmail && (
                          <button
                            onClick={() => onSendEmail(q)}
                            className={`p-1.5 rounded border transition cursor-pointer ${
                              isDark
                                ? "bg-[#181818] border-[#363636] hover:bg-[#222222] text-[#FFFFFF]"
                                : "bg-[#FFFFFF] border-[#DADADA] hover:bg-[#F5F5F5] text-[#080808]"
                            }`}
                            title="Email Quotation"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteQuotation && onDeleteQuotation && (
                          <button
                            onClick={() => onDeleteQuotation(q)}
                            className={`p-1.5 rounded border transition cursor-pointer ${
                              isDark
                                ? "bg-[#181818] border-[#363636] hover:bg-rose-950 text-[#B5B5B5] hover:text-rose-400"
                                : "bg-[#FFFFFF] border-[#DADADA] hover:bg-rose-50 text-[#525252] hover:text-rose-600"
                            }`}
                            title="Delete Quotation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Quotation Cards */}
        <div className="md:hidden space-y-2.5">
          {paginatedQuotes.length === 0 ? (
            <div className={`p-6 text-center text-xs border rounded-lg ${cardBg} ${textMuted}`}>
              No quotations found.
            </div>
          ) : (
            paginatedQuotes.map((q) => (
              <div
                key={q.id || q.quotation_no}
                onClick={() => onOpenQuotation(q)}
                className={`p-3 rounded-lg border space-y-2 cursor-pointer ${cardBg}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className={`text-xs font-mono font-semibold ${textHeader}`}>
                      {q.quotation_no}
                    </div>
                    <div className={`text-xs font-semibold truncate ${textHeader}`}>
                      {q.client_name || "-"}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-xs font-mono font-medium ${textHeader}`}>
                      {inr.format(q.total || 0)}
                    </div>
                    <div className={`text-[10px] font-mono ${textMuted}`}>{formatIsoToDdMmYyyy(q.date)}</div>
                  </div>
                </div>
                <div className={`text-[11px] truncate ${textMuted}`}>
                  {q.product_type || q.subject || "-"}
                </div>
                <div className={`flex items-center justify-end pt-2 border-t ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`} onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => onOpenQuotation(q)}
                      className={`px-2.5 py-1.5 min-h-[32px] rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                        isDark
                          ? "bg-[#181818] border-[#363636] hover:bg-[#222222] text-[#FFFFFF]"
                          : "bg-[#FFFFFF] border-[#DADADA] hover:bg-[#F5F5F5] text-[#080808]"
                      }`}
                    >
                      Open
                    </button>
                    {canExportPdf && onPrintQuotation && (
                      <button
                        onClick={() => onPrintQuotation(q)}
                        className="px-2.5 py-1.5 min-h-[32px] rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#181818] hover:bg-[#F5F5F5] dark:hover:bg-[#222222] text-[#080808] dark:text-[#FFFFFF] text-[12px] font-medium transition-colors cursor-pointer"
                      >
                        PDF
                      </button>
                    )}
                    {canSendEmail && onSendEmail && (
                      <button
                        onClick={() => onSendEmail(q)}
                        className="px-2.5 py-1.5 min-h-[32px] rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#181818] hover:bg-[#F5F5F5] dark:hover:bg-[#222222] text-[#080808] dark:text-[#FFFFFF] text-[12px] font-medium transition-colors cursor-pointer"
                      >
                        Email
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pagination Bar */}
        <div className={`flex flex-wrap items-center justify-between gap-2 pt-2 text-xs ${textMuted}`}>
          <div className="flex items-center gap-2">
            <span>Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className={`px-2 py-1 rounded border ${isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"}`}
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span>
              Page {safePage} of {totalPages}
            </span>
            <button
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className={`p-1.5 rounded border disabled:opacity-40 cursor-pointer ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className={`p-1.5 rounded border disabled:opacity-40 cursor-pointer ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {reportDialogOpen && (
        <ReportExportShareDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser ?? null}
          module="overview"
          reportOptions={[
            { value: "executive_quotation_summary", label: "Executive Quotation Summary" },
          ]}
          defaultReportType="executive_quotation_summary"
          onEmailReport={onEmailReport}
        />
      )}
    </div>
  );
}
