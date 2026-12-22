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
import ActionOverflowMenu from "./ActionOverflowMenu";
import type { WorkspaceShortcutKey } from "../app/api/dashboard/home/route";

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
      className={`h-8 inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 rounded-full border text-[11.5px] sm:text-[12px] font-medium whitespace-nowrap shadow-sm min-w-0 ${
        isDark
          ? "bg-white/[0.06] border-white/[0.14] text-[#EAEAEF]"
          : "bg-white/90 border-black/[0.08] text-[#18181B]"
      }`}
    >
      <Calendar className="w-3 h-3 sm:w-3.5 sm:h-3.5 opacity-70 shrink-0" />
      <span className="min-[375px]:hidden truncate">{ultraShortDateStr}</span>
      <span className="hidden min-[375px]:inline min-[420px]:hidden truncate">{shortDateStr}</span>
      <span className="hidden min-[420px]:inline truncate">{dateStr}</span>
      <span className="opacity-35 shrink-0">|</span>
      <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5 opacity-70 shrink-0 hidden sm:inline" />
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
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const fys = useMemo(() => ["ALL", ...listAvailableFYs()], []);

  return (
    <div data-testid="aven-home-dashboard" className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-3.5 sm:py-5 space-y-4 sm:space-y-5">
      {/* Row 1: Abstract Platinum Liquid Glass Command Ribbon (Single Horizontal Date/Time + FY Row) */}
      <div className="aven-platinum-ribbon px-3 py-2 sm:px-5 sm:py-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div
              className={`hidden sm:flex w-8 h-8 rounded-[10px] border items-center justify-center shadow-sm shrink-0 ${
                isDark ? "bg-white/[0.08] border-white/15" : "bg-[#09090B] border-[#09090B]"
              }`}
              aria-hidden="true"
            >
              <AvenMonogram className="w-4 h-4 text-white" />
            </div>
            <IstClockDatePill isDark={isDark} />
          </div>

          <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
            {pendingPoCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateView && onNavigateView("approvals")}
                className={`hidden sm:inline-flex items-center gap-1 h-8 px-3 rounded-full border text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition ${
                  isDark
                    ? "bg-amber-500/15 border-amber-500/30 text-amber-200 hover:bg-amber-500/25"
                    : "bg-amber-500/12 border-amber-600/25 text-amber-900 hover:bg-amber-500/20"
                }`}
              >
                <span>{pendingPoCount} Approval{pendingPoCount > 1 ? "s" : ""} Pending</span>
                <ChevronRight className="w-3 h-3 shrink-0" />
              </button>
            )}

            <div className="relative inline-flex items-center shrink-0">
              <select
                aria-label="Select Financial Year"
                data-testid="home-fy-select"
                value={selectedFY}
                onChange={(e) => setSelectedFY(e.target.value)}
                className={`aven-compact-select appearance-none h-8 pl-2.5 sm:pl-3.5 pr-7 sm:pr-8 rounded-full border text-[11.5px] sm:text-[12.5px] font-medium leading-none shrink-0 cursor-pointer focus:outline-none shadow-sm ${
                  isDark
                    ? "bg-white/[0.09] border-white/[0.16] text-white"
                    : "bg-white/95 border-black/[0.08] text-[#09090B]"
                }`}
              >
                {fys.map((fy) => (
                  <option key={fy} value={fy} className={isDark ? "bg-[#121216] text-white" : "bg-white text-black"}>
                    {fy === "ALL" ? "All Years" : formatFYLabel(fy)}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 pointer-events-none absolute right-2.5 opacity-70" />
            </div>
          </div>
        </div>
        {pendingPoCount > 0 && (
          <div className="sm:hidden flex items-center justify-end">
            <button
              type="button"
              onClick={() => onNavigateView && onNavigateView("approvals")}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition ${
                isDark
                  ? "bg-amber-500/15 border-amber-500/30 text-amber-200"
                  : "bg-amber-500/12 border-amber-600/25 text-amber-900"
              }`}
            >
              <span>{pendingPoCount} Approval{pendingPoCount > 1 ? "s" : ""} Pending</span>
              <ChevronRight className="w-3 h-3 shrink-0" />
            </button>
          </div>
        )}
      </div>

      {/* Row 2: Workspace Quick Shortcuts Card (Platinum Liquid Glass) */}
      <section className={`${cardCls} p-4 sm:p-5 space-y-3.5`} aria-label="Workspace">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className={`w-7 h-7 rounded-[9px] border flex items-center justify-center ${isDark ? "bg-white/[0.07] border-white/15" : "bg-white/90 border-black/[0.07] shadow-sm"}`}>
              <LayoutGrid className="w-4 h-4 opacity-85" />
            </div>
            <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight">Workspace</h2>
          </div>
          <ActionOverflowMenu
            testId="dashboard-workspace-overflow"
            isDark={isDark}
            label="Workspace actions"
            items={[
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

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3.5">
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
                className="aven-workspace-tile py-3.5 px-2.5 flex flex-col items-center justify-center gap-2 text-center cursor-pointer group"
              >
                <span className={`w-9 h-9 rounded-[11px] border flex items-center justify-center transition-transform duration-150 group-hover:scale-105 ${isDark ? "bg-white/[0.07] border-white/[0.12]" : "bg-white border-black/[0.06] shadow-[0_2px_6px_rgba(15,23,42,0.05)]"}`}>
                  <Icon className="w-[18px] h-[18px] stroke-[1.75]" />
                </span>
                <span className="text-[12px] sm:text-[13px] font-medium leading-tight truncate max-w-full">
                  {meta.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Row 3: Business Content Grid (Quotations Register + Contextual Follow-ups + Recent Activity) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Quotations List (Strictly Zero Amounts on Home Dashboard) */}
        <section className={`${cardCls} lg:col-span-7 p-4 sm:p-5 space-y-3`} aria-label="Quotations">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className={`w-7 h-7 rounded-[9px] border flex items-center justify-center ${isDark ? "bg-white/[0.07] border-white/15" : "bg-white/90 border-black/[0.07] shadow-sm"}`}>
                <FileCheck2 className="w-4 h-4 opacity-85" />
              </div>
              <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight">Quotations</h2>
            </div>
            <button
              type="button"
              data-testid="home-quotations-view-all"
              onClick={() => {
                setRegFy(selectedFY || currentFY);
                setRegPage(1);
                setRegisterOpen(true);
              }}
              className="inline-flex items-center gap-1 text-[12.5px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
            >
              <span>View All</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-12 rounded-[11px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
              ))}
            </div>
          ) : visibleQuotations.length === 0 ? (
            <div className={`py-8 text-center text-[12.5px] ${mutedCls}`}>
              No quotations found for the selected filter.
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              {visibleQuotations.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  data-testid={`home-quote-row-${q.id}`}
                  onClick={() => void openQuotationSummary(q)}
                  className="w-full py-2.5 px-2 -mx-2 rounded-[11px] hover:bg-white/60 dark:hover:bg-white/[0.06] flex items-center justify-between gap-2.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className={`w-9 h-9 rounded-[10px] border flex items-center justify-center shrink-0 ${
                        isDark ? "bg-white/[0.07] border-white/15" : "bg-white border-black/[0.08] shadow-sm"
                      }`}
                    >
                      <FileCheck2 className="w-4 h-4 opacity-80" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold tracking-tight truncate">
                          {q.quotation_no}
                        </span>
                        {q.revision && (
                          <span className="px-1.5 py-0.5 rounded text-[10.5px] font-semibold border border-current/20 opacity-80">
                            {q.revision}
                          </span>
                        )}
                      </div>
                      <div className={`text-[12px] truncate ${mutedCls}`}>{q.client_name}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                    <span className={`hidden sm:inline-flex items-center gap-1 text-[11.5px] tabular-nums ${mutedCls}`}>
                      <Calendar className="w-3.5 h-3.5 opacity-70" />
                      {q.date ? formatIsoToDdMmYyyy(q.date).slice(0, 5) : "-"}
                    </span>
                    {q.status === "Order Confirmed" && (
                      <span className={`px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap ${statusPillClass("Order Confirmed", isDark)}`}>
                        Order Confirmed
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 opacity-45" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Contextual Pending Payment Follow-ups + Recent Activity (Zero Amounts on Home) */}
        <div className="lg:col-span-5 space-y-4 sm:space-y-5">
          {canViewFollowups && (
            <section className={`${cardCls} p-4 sm:p-5 space-y-3`} aria-label="Pending Payment Follow-ups" data-testid="home-followups-card">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className={`w-7 h-7 rounded-[9px] border flex items-center justify-center ${isDark ? "bg-white/[0.07] border-white/15" : "bg-white/90 border-black/[0.07] shadow-sm"}`}>
                    <Wallet className="w-4 h-4 opacity-85" />
                  </div>
                  <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight">Payment Follow-ups</h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateView && onNavigateView("finance", "followups")}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <span>Open</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {pendingFollowups.length === 0 ? (
                <div className={`py-3 text-[12.5px] ${mutedCls}`}>
                  All scheduled customer follow-ups are up to date.
                </div>
              ) : (
                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {pendingFollowups.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onNavigateView && onNavigateView("finance", "followups")}
                      className="w-full py-2.5 px-2 -mx-2 rounded-[11px] hover:bg-white/60 dark:hover:bg-white/[0.06] flex items-center justify-between gap-2.5 text-left transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate">{f.client_name}</div>
                        <div className={`text-[11.5px] truncate ${mutedCls}`}>
                          {f.order_no} · Due {f.next_followup_date}
                        </div>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${statusPillClass(f.effective_status, isDark)}`}>
                        {f.days_overdue > 0 ? `Overdue ${f.days_overdue}d` : f.effective_status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Recent Activity Feed (Privacy-Safe, No Amounts) */}
          <section className={`${cardCls} p-4 sm:p-5 space-y-3`} aria-label="Recent Activity">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className={`w-7 h-7 rounded-[9px] border flex items-center justify-center ${isDark ? "bg-white/[0.07] border-white/15" : "bg-white/90 border-black/[0.07] shadow-sm"}`}>
                  <Clock className="w-4 h-4 opacity-85" />
                </div>
                <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight">Recent Activity</h2>
              </div>
              {recentActivity.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <span>{showAllActivity ? "Show Less" : "View All"}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {loading ? (
              <div className="space-y-2 py-2">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-10 rounded-[11px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
                ))}
              </div>
            ) : recentActivity.length === 0 ? (
              <div className={`py-6 text-center text-[12.5px] ${mutedCls}`}>
                No recent business activity recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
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
                      className="w-full py-2.5 px-2 -mx-2 rounded-[11px] hover:bg-white/60 dark:hover:bg-white/[0.06] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 opacity-75 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium truncate">{act.title}</div>
                          <div className={`text-[11.5px] truncate ${mutedCls}`}>{act.subtitle}</div>
                        </div>
                      </div>
                      <span className={`text-[11.5px] whitespace-nowrap shrink-0 tabular-nums ${mutedCls}`}>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Customize Workspace Shortcuts">
          <div className={`w-full max-w-md rounded-[16px] border p-4 space-y-3 shadow-2xl ${isDark ? "bg-[#121216] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">Customize Workspace Shortcuts</h3>
              <button type="button" onClick={() => setCustomizeOpen(false)} className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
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
                    className={`p-2.5 rounded-[10px] border flex items-center gap-2 text-left text-[12px] font-medium cursor-pointer ${
                      checked
                        ? isDark
                          ? "bg-white text-[#080808] border-white"
                          : "bg-[#080808] text-white border-[#080808]"
                        : "border-current/15 opacity-80"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Complete Quotation Register">
          <div className={`w-full max-w-4xl max-h-[88dvh] rounded-[16px] border flex flex-col overflow-hidden shadow-2xl ${isDark ? "bg-[#121216] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"}`}>
            <div className="px-4 py-3 border-b border-current/10 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold">Quotation Register ({regTotal})</h3>
                <p className={`text-[11px] ${mutedCls}`}>Server-paginated quotation index with FY, Month &amp; Status filters</p>
              </div>
              <button type="button" onClick={() => setRegisterOpen(false)} className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-current/10 grid grid-cols-1 sm:grid-cols-4 gap-2">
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
                  <option key={fy} value={fy} className={isDark ? "bg-[#121216]" : "bg-white"}>
                    {fy === "ALL" ? "All Years" : formatFYLabel(fy)}
                  </option>
                ))}
              </select>
              <div className="flex gap-1.5">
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
                <select
                  value={regStatus}
                  onChange={(e) => {
                    setRegStatus(e.target.value);
                    setRegPage(1);
                  }}
                  aria-label="Filter status"
                  className={AVEN_SURFACES.select}
                >
                  <option value="all">All Status</option>
                  <option value="Draft">Draft</option>
                  <option value="Sent">Sent</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Revised">Revised</option>
                  <option value="Approved">Approved</option>
                  <option value="Order Confirmed">Order Confirmed</option>
                  <option value="Rejected">Rejected</option>
                  <option value="Expired">Expired</option>
                </select>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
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
                    className="w-full p-2.5 rounded-[10px] border border-current/10 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold truncate">
                        {q.quotation_no} — {q.client_name}
                      </div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>
                        {q.subject || q.product_type || "Industrial Proposal"} · {q.date ? formatIsoToDdMmYyyy(q.date) : "-"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {q.status === "Order Confirmed" && (
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${statusPillClass("Order Confirmed", isDark)}`}>
                          Order Confirmed
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 opacity-50" />
                    </div>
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
