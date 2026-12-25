"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck2,
  FilePlus2,
  LayoutGrid,
  Receipt,
  RefreshCw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { Quotation, User } from "../lib/types";
import { useFinancialYear } from "../contexts/FinancialYearContext";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { listAvailableFYs, formatFYLabel } from "../lib/financial-year";
import { formatIsoToDdMmYyyy } from "../lib/vba-engine";
import { AVEN_SURFACES } from "../lib/design-system";
import { AvenMonogram } from "./PlatinumShieldHero";
import { notify } from "../lib/notify";
import DataPaginationBar from "./DataPaginationBar";
import ContextualReportMenu from "./ContextualReportMenu";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import type { WorkspaceShortcutKey } from "../app/api/dashboard/home/route";

interface DashboardScheduleItem {
  id: string;
  kind: string;
  title: string;
  dateIso: string;
  meta: string;
  statusLabel: string;
  targetView: string;
  targetId?: string;
}

interface DashboardKpis {
  activeOrdersCount: number;
  pendingApprovalsCount: number;
  upcomingVisitsCount: number;
  openTasksCount: number;
}

interface DashboardQuoteSummary {
  id: string;
  quotation_no: string;
  date: string;
  client_name: string;
  subject?: string;
  status: string;
  revision?: string | null;
  version?: number;
  updated_at?: string;
}

interface DashboardFollowupItem {
  id: string;
  order_id: string;
  order_no: string;
  client_name: string;
  next_followup_date: string;
  effective_status: string;
  days_overdue: number;
}

interface DashboardActivityItem {
  id: string;
  kind: "quotation" | "invoice" | "purchase" | "payment" | "challan";
  title: string;
  subtitle: string;
  targetView: string;
  targetId?: string;
  timestamp: string;
}

interface OverviewProps {
  quotations: Quotation[];
  quotesLoading?: boolean;
  quotesError?: string;
  onRetryQuotes?: () => void;
  theme?: "dark" | "light";
  currentUser?: User | null;
  onOpenQuotation: (q: Quotation) => void;
  onNewQuotation: () => void;
  onNavigateFinance?: () => void;
  onOpenPurchaseOrders?: () => void;
  onNavigateView?: (view: any, subTarget?: string) => void;
  externalSearchTerm?: string;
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

/**
 * Isolated IST Clock + Date Pill so Home Dashboard NEVER re-renders on clock ticks.
 */
function IstClockDatePill({ isDark }: { isDark: boolean }) {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);

  const dateStr = useMemo(
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(now),
    [now]
  );

  const timeStr = useMemo(
    () =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(now),
    [now]
  );

  const shortDateStr = useMemo(
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        day: "2-digit",
        month: "short",
      }).format(now),
    [now]
  );

  const ultraShortDateStr = useMemo(
    () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
      }).format(now),
    [now]
  );

  return (
    <div
      data-testid="home-datetime-pill"
      className={`inline-flex items-center gap-1.5 text-[11.5px] sm:text-[12px] font-medium whitespace-nowrap min-w-0 ${
        isDark ? "text-[#F1F3F5]" : "text-[#17191C]"
      }`}
    >
      <Calendar className="w-3.5 h-3.5 opacity-65 shrink-0" />
      <span className="min-[390px]:hidden">{ultraShortDateStr}</span>
      <span className="hidden min-[390px]:inline min-[480px]:hidden">{shortDateStr}</span>
      <span className="hidden min-[480px]:inline">{dateStr}</span>
      <span className="opacity-35 shrink-0">·</span>
      <span className="tabular-nums shrink-0">{timeStr}<span className="hidden sm:inline"> IST</span></span>
    </div>
  );
}

function formatActivityTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Recently";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const t = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
  if (sameDay) return `Today, ${t}`;
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
  }).format(d);
  return `${day}, ${t}`;
}

function statusPillClass(status: string, isDark: boolean): string {
  const s = status.toLowerCase();
  if (s.includes("approv") || s.includes("confirm") || s.includes("final") || s.includes("paid") || s.includes("deliver") || s.includes("compl")) {
    return isDark
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : "bg-emerald-500/12 text-emerald-700 border-emerald-600/20";
  }
  if (s.includes("review") || s.includes("pending") || s.includes("sent") || s.includes("progress")) {
    return isDark
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : "bg-amber-500/14 text-amber-800 border-amber-600/25";
  }
  if (s.includes("reject") || s.includes("cancel") || s.includes("overdu")) {
    return isDark
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-rose-500/12 text-rose-700 border-rose-600/25";
  }
  return isDark
    ? "bg-white/[0.08] text-[#D4D4DC] border-white/15"
    : "bg-black/[0.05] text-[#404048] border-black/10";
}

const SHORTCUT_META: Record<
  WorkspaceShortcutKey,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  quotation: { label: "Quotation", icon: FilePlus2 },
  invoice: { label: "Invoice", icon: FileCheck2 },
  purchase: { label: "Purchase", icon: ShoppingCart },
  dispatch: { label: "Dispatch", icon: Truck },
  payment: { label: "Payment", icon: Wallet },
  reports: { label: "Reports", icon: BarChart3 },
  followups: { label: "Follow-ups", icon: Clock },
  approvals: { label: "Approvals", icon: Receipt },
};

export default function Overview({
  quotations,
  theme = "light",
  currentUser,
  onOpenQuotation,
  onNewQuotation,
  onNavigateFinance,
  onOpenPurchaseOrders,
  onNavigateView,
  externalSearchTerm = "",
}: OverviewProps) {
  const isDark = theme === "dark";
  const { selectedFY, setSelectedFY, currentFY } = useFinancialYear();

  const [loading, setLoading] = useState(true);
  const [recentQuotations, setRecentQuotations] = useState<DashboardQuoteSummary[]>([]);
  const [recentActivity, setRecentActivity] = useState<DashboardActivityItem[]>([]);
  const [pendingFollowups, setPendingFollowups] = useState<DashboardFollowupItem[]>([]);
  const [upcomingSchedule, setUpcomingSchedule] = useState<DashboardScheduleItem[]>([]);
  const [kpis, setKpis] = useState<DashboardKpis>({
    activeOrdersCount: 0,
    pendingApprovalsCount: 0,
    upcomingVisitsCount: 0,
    openTasksCount: 0,
  });
  const [canViewFollowups, setCanViewFollowups] = useState(false);
  const [pendingPoCount, setPendingPoCount] = useState(0);
  const [shortcuts, setShortcuts] = useState<WorkspaceShortcutKey[]>([
    "quotation",
    "invoice",
    "purchase",
    "dispatch",
    "payment",
    "reports",
  ]);
  const [availableShortcuts, setAvailableShortcuts] = useState<WorkspaceShortcutKey[]>([]);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draftShortcuts, setDraftShortcuts] = useState<WorkspaceShortcutKey[]>([]);
  const [savingShortcuts, setSavingShortcuts] = useState(false);

  // Server-side Paginated Full Quotation Register drawer
  const [registerOpen, setRegisterOpen] = useState(false);
  const [regSearch, setRegSearch] = useState("");
  const [regFy, setRegFy] = useState<string>(selectedFY || currentFY);
  const [regMonth, setRegMonth] = useState<string>("all");
  const [regStatus, setRegStatus] = useState<string>("all");
  const [regPage, setRegPage] = useState(1);
  const [regLimit, setRegLimit] = useState(25);
  const [regItems, setRegItems] = useState<Quotation[]>([]);
  const [regTotal, setRegTotal] = useState(0);
  const [regTotalPages, setRegTotalPages] = useState(1);
  const [regLoading, setRegLoading] = useState(false);

  // Activity expanded view
  const [showAllActivity, setShowAllActivity] = useState(false);

  const loadHomeDashboard = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch(`/api/dashboard/home?fy=${encodeURIComponent(selectedFY)}`, {
          cache: "no-store",
          signal,
          headers: getTabHeaders(),
        });
        if (!res.ok) return;
        const json = await res.json();
        if (Array.isArray(json.recentQuotations)) setRecentQuotations(json.recentQuotations);
        if (Array.isArray(json.recentActivity)) setRecentActivity(json.recentActivity);
        if (Array.isArray(json.pendingFollowups)) setPendingFollowups(json.pendingFollowups);
        if (Array.isArray(json.upcomingSchedule)) setUpcomingSchedule(json.upcomingSchedule);
        if (json.kpis && typeof json.kpis === "object") {
          setKpis({
            activeOrdersCount: Number(json.kpis.activeOrdersCount || 0),
            pendingApprovalsCount: Number(json.kpis.pendingApprovalsCount || 0),
            upcomingVisitsCount: Number(json.kpis.upcomingVisitsCount || 0),
            openTasksCount: Number(json.kpis.openTasksCount || 0),
          });
        }
        if (typeof json.canViewFollowups === "boolean") setCanViewFollowups(json.canViewFollowups);
        if (typeof json.pendingPoCount === "number") setPendingPoCount(json.pendingPoCount);
        if (Array.isArray(json.shortcuts) && json.shortcuts.length > 0) setShortcuts(json.shortcuts);
        if (Array.isArray(json.availableShortcuts)) setAvailableShortcuts(json.availableShortcuts);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("aven:home-bootstrap", {
              detail: {
                unreadNotifications: json.unreadNotifications,
                pendingPoCount: json.pendingPoCount,
                kpis: json.kpis,
              },
            })
          );
        }
      } catch {} finally {
        setLoading(false);
      }
    },
    [selectedFY]
  );

  useEffect(() => {
    const c = new AbortController();
    void loadHomeDashboard(c.signal);
    return () => c.abort();
  }, [loadHomeDashboard]);

  useRegisterModuleRefresh("overview", async ({ signal }) => {
    await loadHomeDashboard(signal);
  });

  useEffect(() => {
    if ((!registerOpen && !customizeOpen) || typeof window === "undefined") return;
    const closeTopModal = () => {
      if (customizeOpen) { setCustomizeOpen(false); return true; }
      if (registerOpen) { setRegisterOpen(false); return true; }
      return false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTopModal();
    };
    const onLayerBack = (e: Event) => {
      if (closeTopModal()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aven:back-layer", onLayerBack);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aven:back-layer", onLayerBack);
    };
  }, [registerOpen, customizeOpen]);

  // Load paginated quotation register when View All is opened or filters change
  useEffect(() => {
    if (!registerOpen) return;
    const c = new AbortController();
    const timer = setTimeout(async () => {
      setRegLoading(true);
      try {
        const qs = new URLSearchParams({
          paginated: "1",
          page: String(regPage),
          limit: String(regLimit),
          fy: regFy,
          month: regMonth,
          status: regStatus,
          search: regSearch,
        });
        const res = await fetch(`/api/quotes?${qs.toString()}`, {
          cache: "no-store",
          signal: c.signal,
          headers: getTabHeaders(),
        });
        if (res.ok) {
          const j = await res.json();
          setRegItems(Array.isArray(j.items) ? j.items : []);
          setRegTotal(Number(j.total || 0));
          setRegTotalPages(Number(j.totalPages || 1));
        }
      } catch {} finally {
        setRegLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [registerOpen, regPage, regLimit, regFy, regMonth, regStatus, regSearch]);

  const handleShortcutClick = (key: WorkspaceShortcutKey) => {
    switch (key) {
      case "quotation":
        onNewQuotation();
        break;
      case "invoice":
        if (onNavigateView) onNavigateView("finance", "orders");
        else if (onNavigateFinance) onNavigateFinance();
        break;
      case "purchase":
        if (onOpenPurchaseOrders) onOpenPurchaseOrders();
        else if (onNavigateView) onNavigateView("purchase_orders");
        break;
      case "dispatch":
        if (onNavigateView) onNavigateView("challans");
        break;
      case "payment":
        if (onNavigateView) onNavigateView("finance", "payments");
        else if (onNavigateFinance) onNavigateFinance();
        break;
      case "reports":
        if (onNavigateView) onNavigateView("reports_hub");
        break;
      case "followups":
        if (onNavigateView) onNavigateView("finance", "followups");
        break;
      case "approvals":
        if (onNavigateView) onNavigateView("approvals");
        break;
    }
  };

  const openQuotationSummary = async (summary: DashboardQuoteSummary) => {
    const existing = quotations.find((q) => q.id === summary.id);
    if (existing) {
      onOpenQuotation(existing);
      return;
    }
    try {
      const res = await fetch(`/api/quotes?id=${encodeURIComponent(summary.id)}`, {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (res.ok) {
        const full = await res.json();
        onOpenQuotation(full);
      }
    } catch {
      notify.error("Could not open quotation.");
    }
  };

  const handleSaveCustomize = async () => {
    if (draftShortcuts.length === 0) {
      notify.warning("Select at least 1 shortcut.");
      return;
    }
    setSavingShortcuts(true);
    try {
      const res = await fetch("/api/dashboard/home", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({ shortcuts: draftShortcuts }),
      });
      if (res.ok) {
        const j = await res.json();
        if (Array.isArray(j.shortcuts)) setShortcuts(j.shortcuts);
        setCustomizeOpen(false);
        notify.success("Workspace shortcuts updated.");
      }
    } finally {
      setSavingShortcuts(false);
    }
  };

  const visibleQuotations = useMemo(() => {
    const q = externalSearchTerm.trim().toLowerCase();
    const list = q
      ? recentQuotations.filter(
          (item) =>
            item.quotation_no.toLowerCase().includes(q) ||
            item.client_name.toLowerCase().includes(q) ||
            item.status.toLowerCase().includes(q)
        )
      : recentQuotations;
    return list.slice(0, 4);
  }, [recentQuotations, externalSearchTerm]);

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";
  const fys = useMemo(() => ["ALL", ...listAvailableFYs()], []);
  const canExportQuotesReport = Boolean(
    currentUser &&
      (isCanonicalAdminSubject(currentUser) ||
        hasPermission(currentUser, "reports.export") ||
        hasPermission(currentUser, "quotations.export"))
  );
  const pad2 = (n: number) => String(Math.max(0, Number(n || 0))).padStart(2, "0");

  return (
    <div data-testid="aven-home-dashboard" className="w-full max-w-[1440px] mx-auto px-2.5 sm:px-4 lg:px-5 py-2.5 sm:py-3 space-y-2.5">
      {/* Row 1: Compact Precision Status Strip (Date/Time + Approvals + FY) */}
      <div className={`${cardCls} px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-w-0`}>
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`hidden sm:flex w-6 h-6 rounded-[6px] border items-center justify-center shrink-0 ${
              isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#080808] border-[#080808]"
            }`}
            aria-hidden="true"
          >
            <AvenMonogram className="w-3.5 h-3.5 text-white" />
          </div>
          <IstClockDatePill isDark={isDark} />
        </div>

        <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
          {(kpis.pendingApprovalsCount > 0 || pendingPoCount > 0) && (
            <button
              type="button"
              onClick={() => onNavigateView && onNavigateView("approvals")}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[6px] border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition ${
                isDark
                  ? "bg-amber-500/15 border-amber-500/30 text-amber-200 hover:bg-amber-500/25"
                  : "bg-amber-50 border-amber-300/80 text-amber-900 hover:bg-amber-100/70"
              }`}
            >
              <span>
                {kpis.pendingApprovalsCount || pendingPoCount} approval{(kpis.pendingApprovalsCount || pendingPoCount) > 1 ? "s" : ""}
              </span>
            </button>
          )}

          <div className="relative inline-flex items-center shrink-0">
            <select
              aria-label="Select Financial Year"
              data-testid="home-fy-select"
              value={selectedFY}
              onChange={(e) => setSelectedFY(e.target.value)}
              className={`appearance-none h-7 pl-2.5 pr-7 rounded-[6px] border text-[11.5px] font-medium leading-none shrink-0 cursor-pointer focus:outline-none ${
                isDark
                  ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]"
                  : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
              }`}
            >
              {fys.map((fy) => (
                <option key={fy} value={fy} className={isDark ? "bg-[#1B2026] text-[#F1F3F5]" : "bg-[#FFFFFF] text-[#17191C]"}>
                  {fy === "ALL" ? "All Years" : formatFYLabel(fy)}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 pointer-events-none absolute right-2 opacity-65" />
          </div>
        </div>
      </div>

      {/* Row 2: Business Overview Title + Contextual Report Actions */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h1 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">Business Overview</h1>
        <div className="flex items-center gap-1.5">
          <ContextualReportMenu
            reportType="quotation_register"
            filters={{ fy: selectedFY, search: externalSearchTerm || undefined }}
            isDark={isDark}
            canExport={canExportQuotesReport}
            testId="dashboard-workspace-overflow"
            label="Business Overview actions"
            extraItems={[
              {
                id: "customize",
                label: "Customize Shortcuts",
                icon: SlidersHorizontal,
                hidden: availableShortcuts.length === 0,
                testId: "workspace-customize-btn",
                onClick: () => {
                  setDraftShortcuts([...shortcuts]);
                  setCustomizeOpen(true);
                },
              },
              {
                id: "refresh",
                label: "Refresh Dashboard",
                icon: RefreshCw,
                onClick: () => void loadHomeDashboard(),
              },
              {
                id: "register",
                label: "Open Quotation Register",
                icon: FileCheck2,
                onClick: () => {
                  setRegFy(selectedFY || currentFY);
                  setRegPage(1);
                  setRegisterOpen(true);
                },
              },
            ]}
          />
        </div>
      </div>

      {/* Row 3: 4 Non-Confidential Operational KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2" data-testid="home-kpi-grid">
        <button
          type="button"
          onClick={() => onNavigateView && onNavigateView("finance", "orders")}
          className={`${cardCls} p-2.5 sm:p-3 flex items-center justify-between gap-2 text-left hover:border-[#8C949E] dark:hover:border-[#4A5460] transition-colors cursor-pointer`}
        >
          <div className="min-w-0">
            <div className={`text-[11px] font-medium truncate ${mutedCls}`}>Active Orders</div>
            <div className="text-[19px] leading-[24px] font-semibold tabular-nums mt-0.5">{pad2(kpis.activeOrdersCount)}</div>
          </div>
          <span className={`w-8 h-8 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
            <FileCheck2 className="w-4 h-4 opacity-80" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateView && onNavigateView("approvals")}
          className={`${cardCls} p-2.5 sm:p-3 flex items-center justify-between gap-2 text-left hover:border-[#8C949E] dark:hover:border-[#4A5460] transition-colors cursor-pointer`}
        >
          <div className="min-w-0">
            <div className={`text-[11px] font-medium truncate ${mutedCls}`}>Pending Approvals</div>
            <div className="text-[19px] leading-[24px] font-semibold tabular-nums mt-0.5">{pad2(kpis.pendingApprovalsCount)}</div>
          </div>
          <span className={`w-8 h-8 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
            <Receipt className="w-4 h-4 opacity-80" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateView && onNavigateView("crm")}
          className={`${cardCls} p-2.5 sm:p-3 flex items-center justify-between gap-2 text-left hover:border-[#8C949E] dark:hover:border-[#4A5460] transition-colors cursor-pointer`}
        >
          <div className="min-w-0">
            <div className={`text-[11px] font-medium truncate ${mutedCls}`}>Upcoming Visits</div>
            <div className="text-[19px] leading-[24px] font-semibold tabular-nums mt-0.5">{pad2(kpis.upcomingVisitsCount)}</div>
          </div>
          <span className={`w-8 h-8 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
            <Calendar className="w-4 h-4 opacity-80" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateView && onNavigateView("people")}
          className={`${cardCls} p-2.5 sm:p-3 flex items-center justify-between gap-2 text-left hover:border-[#8C949E] dark:hover:border-[#4A5460] transition-colors cursor-pointer`}
        >
          <div className="min-w-0">
            <div className={`text-[11px] font-medium truncate ${mutedCls}`}>Open Tasks</div>
            <div className="text-[19px] leading-[24px] font-semibold tabular-nums mt-0.5">{pad2(kpis.openTasksCount)}</div>
          </div>
          <span className={`w-8 h-8 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
            <LayoutGrid className="w-4 h-4 opacity-80" />
          </span>
        </button>
      </div>

      {/* Compact Authorized Quick Actions Strip */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2" aria-label="Workspace Shortcuts">
        {shortcuts.map((key) => {
          const meta = SHORTCUT_META[key];
          if (!meta) return null;
          const Icon = meta.icon;
          return (
            <button
              key={key}
              type="button"
              data-testid={`workspace-shortcut-${key}`}
              onClick={() => handleShortcutClick(key)}
              className="aven-workspace-tile py-2 px-2.5 flex items-center justify-center gap-2 text-left cursor-pointer"
            >
              <Icon className="w-3.5 h-3.5 shrink-0 opacity-85" />
              <span className="text-[12px] font-medium truncate">{meta.label}</span>
            </button>
          );
        })}
      </div>

      {/* Row 4: Two-Column Operational Grid (Quotations + Payment Follow-ups | Upcoming Schedule + Recent Activity) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
        {/* Left Column */}
        <div className="lg:col-span-7 space-y-2.5">
          {/* Quotations Table (Strictly Zero Status Badge & Zero Rupee Amounts) */}
          <section className={`${cardCls} overflow-hidden`} aria-label="Quotations">
            <div className="px-3 py-2 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold tracking-tight">Quotations</h2>
              <button
                type="button"
                data-testid="home-quotations-view-all"
                onClick={() => {
                  setRegFy(selectedFY || currentFY);
                  setRegPage(1);
                  setRegisterOpen(true);
                }}
                className="inline-flex items-center gap-0.5 text-[12px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
              >
                <span>View all</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {loading ? (
              <div className="p-2.5 space-y-1.5">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-9 rounded-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
                ))}
              </div>
            ) : visibleQuotations.length === 0 ? (
              <div className={`py-6 text-center text-[12px] ${mutedCls}`}>
                No quotations found for the selected filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className={isDark ? "bg-[#232A31] border-b border-[#373F48]" : "bg-[#F4F6F8] border-b border-[#AAB1BA]"}>
                      <th className={`px-3 py-1.5 text-left font-medium text-[11.5px] ${mutedCls}`}>Quotation</th>
                      <th className={`px-3 py-1.5 text-left font-medium text-[11.5px] ${mutedCls}`}>Customer</th>
                      <th className={`px-3 py-1.5 text-right font-medium text-[11.5px] ${mutedCls}`}>Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                    {visibleQuotations.map((q) => (
                      <tr
                        key={q.id}
                        data-testid={`home-quote-row-${q.id}`}
                        onClick={() => void openQuotationSummary(q)}
                        className="h-[38px] hover:bg-[#F4F6F8]/80 dark:hover:bg-[#232A31]/80 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-1.5 font-medium whitespace-nowrap">
                          <span>{q.quotation_no}</span>
                          {q.revision && (
                            <span className={`ml-1.5 px-1.5 py-0.5 rounded-[4px] border text-[10px] font-medium ${isDark ? "border-[#373F48] text-[#AAB5C1]" : "border-[#AAB1BA] text-[#62676D]"}`}>
                              {q.revision}
                            </span>
                          )}
                        </td>
                        <td className={`px-3 py-1.5 truncate max-w-[200px] ${mutedCls}`}>{q.client_name}</td>
                        <td className={`px-3 py-1.5 text-right whitespace-nowrap tabular-nums text-[12px] ${mutedCls}`}>
                          {q.date ? formatIsoToDdMmYyyy(q.date) : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {canViewFollowups && (
            <section className={`${cardCls} overflow-hidden`} aria-label="Pending Payment Follow-ups" data-testid="home-followups-card">
              <div className="px-3 py-2 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2">
                <h2 className="text-[13.5px] font-semibold tracking-tight">Payment Follow-ups</h2>
                <button
                  type="button"
                  onClick={() => onNavigateView && onNavigateView("finance", "followups")}
                  className="inline-flex items-center gap-0.5 text-[12px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <span>View all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {pendingFollowups.length === 0 ? (
                <div className={`px-3 py-4 text-[12px] ${mutedCls}`}>
                  All scheduled customer follow-ups are up to date.
                </div>
              ) : (
                <div className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                  {pendingFollowups.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onNavigateView && onNavigateView("finance", "followups")}
                      className="w-full px-3 py-2 hover:bg-[#F4F6F8]/80 dark:hover:bg-[#232A31]/80 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-7 h-7 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
                          <Wallet className="w-3.5 h-3.5 opacity-80" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{f.client_name}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>
                            {f.order_no} · Due {f.next_followup_date}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-[5px] border text-[10.5px] font-medium whitespace-nowrap shrink-0 ${statusPillClass(f.effective_status, isDark)}`}>
                        {f.days_overdue > 0 ? `Overdue ${f.days_overdue}d` : f.effective_status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Column: Upcoming Schedule + Recent Activity */}
        <div className="lg:col-span-5 space-y-2.5">
          {/* Upcoming Schedule */}
          <section className={`${cardCls} overflow-hidden`} aria-label="Upcoming Schedule" data-testid="home-upcoming-schedule-card">
            <div className="px-3 py-2 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold tracking-tight">Upcoming Schedule</h2>
              <button
                type="button"
                onClick={() => onNavigateView && onNavigateView("connect", "calendar")}
                className="inline-flex items-center gap-0.5 text-[12px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
              >
                <span>Calendar</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {upcomingSchedule.length === 0 ? (
              <div className={`px-3 py-4 text-[12px] ${mutedCls}`}>
                No upcoming scheduled events or site visits.
              </div>
            ) : (
              <div className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                {upcomingSchedule.map((item) => {
                  const Icon =
                    item.kind === "visit"
                      ? Calendar
                      : item.kind === "meeting"
                      ? Clock
                      : Truck;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        onNavigateView &&
                        (item.targetView === "calendar"
                          ? onNavigateView("connect", "calendar")
                          : onNavigateView(item.targetView))
                      }
                      className="w-full px-3 py-2 hover:bg-[#F4F6F8]/80 dark:hover:bg-[#232A31]/80 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-7 h-7 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
                          <Icon className="w-3.5 h-3.5 opacity-80" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{item.title}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>
                            {formatIsoToDdMmYyyy(item.dateIso)} · {item.meta}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-[5px] border text-[10.5px] font-medium whitespace-nowrap shrink-0 ${statusPillClass(item.statusLabel, isDark)}`}>
                        {item.statusLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Activity Feed (Privacy-Safe, No Amounts) */}
          <section className={`${cardCls} overflow-hidden`} aria-label="Recent Activity">
            <div className="px-3 py-2 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold tracking-tight">Recent Activity</h2>
              {recentActivity.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[12px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <span>{showAllActivity ? "Show less" : "View all"}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {loading ? (
              <div className="p-2.5 space-y-1.5">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-9 rounded-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
                ))}
              </div>
            ) : recentActivity.length === 0 ? (
              <div className={`py-5 text-center text-[12px] ${mutedCls}`}>
                No recent business activity recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                {(showAllActivity ? recentActivity : recentActivity.slice(0, 4)).map((act) => {
                  const Icon =
                    act.kind === "purchase"
                      ? ShoppingCart
                      : act.kind === "challan"
                      ? Truck
                      : act.kind === "payment"
                      ? Wallet
                      : FileCheck2;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => onNavigateView && onNavigateView(act.targetView)}
                      className="w-full px-3 py-2 hover:bg-[#F4F6F8]/80 dark:hover:bg-[#232A31]/80 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-7 h-7 rounded-[6px] border flex items-center justify-center shrink-0 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
                          <Icon className="w-3.5 h-3.5 opacity-80" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{act.title}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>{act.subtitle}</div>
                        </div>
                      </div>
                      <span className={`text-[11px] whitespace-nowrap shrink-0 tabular-nums ${mutedCls}`}>
                        {formatActivityTime(act.timestamp)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Customize Workspace Shortcuts Modal */}
      {customizeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Customize Workspace Shortcuts">
          <div className={`w-full max-w-md rounded-[10px] border p-4 space-y-3 shadow-xl ${isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">Customize Workspace Shortcuts</h3>
              <button type="button" onClick={() => setCustomizeOpen(false)} className="p-1 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-[11.5px] ${mutedCls}`}>Select up to 6 authorized quick actions for your Home Workspace.</p>
            <div className="grid grid-cols-2 gap-2">
              {availableShortcuts.map((key) => {
                const meta = SHORTCUT_META[key];
                const Icon = meta.icon;
                const checked = draftShortcuts.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setDraftShortcuts((prev) =>
                        checked ? prev.filter((k) => k !== key) : prev.length < 6 ? [...prev, key] : prev
                      )
                    }
                    className={`p-2 rounded-[6px] border flex items-center gap-2 text-left text-[12px] font-medium cursor-pointer ${
                      checked
                        ? isDark
                          ? "bg-[#E7EDF2] text-[#111418] border-[#E7EDF2]"
                          : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                        : isDark
                        ? "border-[#373F48] text-[#AAB5C1]"
                        : "border-[#AAB1BA] text-[#62676D]"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCustomizeOpen(false)} className={AVEN_SURFACES.neutralBtn}>
                Cancel
              </button>
              <button type="button" disabled={savingShortcuts} onClick={() => void handleSaveCustomize()} className={AVEN_SURFACES.primaryBtn}>
                {savingShortcuts ? "Saving..." : "Save Shortcuts"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Server-Side Paginated Full Quotation Register Modal */}
      {registerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Complete Quotation Register">
          <div className={`w-full max-w-4xl max-h-[88dvh] rounded-[10px] border flex flex-col overflow-hidden shadow-xl ${isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"}`}>
            <div className="px-4 py-2.5 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[14.5px] font-semibold">Quotation Register ({regTotal})</h3>
                <p className={`text-[11px] ${mutedCls}`}>Server-paginated quotation index with FY &amp; Month filters</p>
              </div>
              <div className="flex items-center gap-1.5">
                <ContextualReportMenu
                  reportType="quotation_register"
                  filters={{
                    fy: regFy,
                    month: regMonth !== "all" ? regMonth : undefined,
                    search: regSearch.trim() || undefined,
                  }}
                  isDark={isDark}
                  canExport={canExportQuotesReport}
                  testId="home-register-export-menu"
                  label="Export Quotation Register"
                />
                <button type="button" onClick={() => setRegisterOpen(false)} className="p-1.5 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-2.5 border-b border-[#AAB1BA] dark:border-[#373F48] grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="relative sm:col-span-2">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => {
                    setRegSearch(e.target.value);
                    setRegPage(1);
                  }}
                  placeholder="Search quotation no., customer, subject..."
                  className={AVEN_SURFACES.input + " pl-8"}
                />
              </div>
              <select
                value={regFy}
                onChange={(e) => {
                  setRegFy(e.target.value);
                  setRegPage(1);
                }}
                className={AVEN_SURFACES.select}
                aria-label="Filter register financial year"
              >
                {fys.map((fy) => (
                  <option key={fy} value={fy} className={isDark ? "bg-[#1B2026]" : "bg-[#FFFFFF]"}>
                    {fy === "ALL" ? "All Years" : formatFYLabel(fy)}
                  </option>
                ))}
              </select>
              <input
                type="month"
                value={regMonth === "all" ? "" : regMonth}
                onChange={(e) => {
                  setRegMonth(e.target.value || "all");
                  setRegPage(1);
                }}
                aria-label="Filter month"
                className={AVEN_SURFACES.input}
              />
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {regLoading ? (
                <div className="py-8 text-center text-xs opacity-65">Loading quotations...</div>
              ) : regItems.length === 0 ? (
                <div className="py-8 text-center text-xs opacity-65">No matching quotations found.</div>
              ) : (
                regItems.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setRegisterOpen(false);
                      onOpenQuotation(q);
                    }}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#AAB1BA] dark:border-[#373F48] hover:bg-[#F4F6F8] dark:hover:bg-[#232A31] flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold truncate">
                        {q.quotation_no} — {q.client_name}
                      </div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>
                        {q.subject || q.product_type || "Industrial Proposal"} · {q.date ? formatIsoToDdMmYyyy(q.date) : "-"}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-50 shrink-0" />
                  </button>
                ))
              )}
            </div>

            <DataPaginationBar
              page={regPage}
              totalPages={regTotalPages}
              totalItems={regTotal}
              limit={regLimit}
              onPageChange={(nextPg) => setRegPage(nextPg)}
              onLimitChange={(nextLim) => {
                setRegLimit(nextLim);
                setRegPage(1);
              }}
              isDark={isDark}
              itemLabel="quotations"
              testIdPrefix="home-register-pagination"
            />
          </div>
        </div>
      )}
    </div>
  );
}
