"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  Compass,
  FileText,
  HelpCircle,
  Home,
  LayoutGrid,
  Mail,
  MessageSquare,
  Receipt,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  Truck,
  Video,
  Wallet,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import type { AppView } from "./Sidebar";
import {
  canAccessConnect,
  canAccessDeliveryChallans,
  canAccessFinance,
  canAccessMail,
  canAccessOverview,
  canAccessOwnExpenses,
  canAccessPersonalSettings,
  canAccessPurchaseOrders,
  canAccessQuotations,
  canAccessReportsHub,
  hasPermission,
  isStaffPortalOnlyUser,
  normalizeRole,
} from "../lib/permissions";
import { resolveAuthorizedNavItems } from "../lib/navigation-registry";

interface MobileNavCapsuleProps {
  currentView: AppView;
  currentUser: User | null;
  theme: "dark" | "light";
  enableConnect: boolean;
  enableALeads?: boolean;
  onSelectView: (view: AppView, subTarget?: string) => void;
  onNewQuotation?: () => void;
  forceHidden?: boolean;
}

interface LauncherAppItem {
  id: AppView;
  subTarget?: string;
  label: string;
  subtitle: string;
  group: "Business" | "Communication" | "Account & Help";
  icon: React.ComponentType<{ className?: string }>;
}

/**
 * Approved Mobile Floating Bottom Navigation (Section 10):
 * Exactly 5 destinations: Home | Sales | Purchase | aConnect | Apps
 * (Reports moves into Apps & Workspace — never added as a 6th tab, never dual with aConnect).
 */
export default function MobileNavCapsule({
  currentView,
  currentUser,
  theme,
  enableConnect,
  enableALeads = false,
  onSelectView,
  onNewQuotation,
  forceHidden = false,
}: MobileNavCapsuleProps) {
  const isDark = theme === "dark";
  const [appsOpen, setAppsOpen] = useState(false);
  const [salesHubOpen, setSalesHubOpen] = useState(false);
  const [purchaseHubOpen, setPurchaseHubOpen] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const [keyboardOrDialogHidden, setKeyboardOrDialogHidden] = useState(false);

  const canOverview = canAccessOverview(currentUser);
  const canQuotes = canAccessQuotations(currentUser);
  const canPurchase = canAccessPurchaseOrders(currentUser);
  const canFin = canAccessFinance(currentUser);
  const canExp = canAccessOwnExpenses(currentUser);
  const isStaffOnly = isStaffPortalOnlyUser(currentUser);
  const canonicalRole = normalizeRole(currentUser?.role);
  const canConnect = enableConnect && canAccessConnect(currentUser);
  const canPersonal = canAccessPersonalSettings(currentUser);

  // Auto-hide floating capsule during virtual keyboard input / document editing / open modal dialogs
  useEffect(() => {
    if (typeof document === "undefined") return;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const evaluateState = () => {
      const hasModal = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"], [data-testid="quote-conflict-banner"]')
      );
      const ae = document.activeElement as HTMLElement | null;
      const inLauncherSearch = Boolean(ae?.closest('[data-testid="mobile-apps-launcher"]'));
      const isEditing =
        !inLauncherSearch &&
        Boolean(
          ae &&
            (ae.tagName === "INPUT" ||
              ae.tagName === "TEXTAREA" ||
              ae.tagName === "SELECT" ||
              ae.isContentEditable)
        );
      setKeyboardOrDialogHidden(hasModal || isEditing);
    };

    const onFocusIn = () => {
      if (blurTimer) clearTimeout(blurTimer);
      evaluateState();
    };
    const onFocusOut = () => {
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(evaluateState, 120);
    };

    const obs = new MutationObserver(() => evaluateState());
    obs.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    evaluateState();

    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      obs.disconnect();
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
    };
  }, [appsOpen, salesHubOpen, purchaseHubOpen]);

  const shouldHideCapsule = forceHidden || keyboardOrDialogHidden || currentView === "connect";

  const authorizedApps = useMemo<LauncherAppItem[]>(() => {
    const iconForKey = (k: string) =>
      k === "home"
        ? Home
        : k === "purchase" || k === "store"
        ? ShoppingCart
        : k === "challan"
        ? Truck
        : k === "finance"
        ? Wallet
        : k === "reports"
        ? BarChart3
        : k === "expense"
        ? Receipt
        : k === "connect"
        ? MessageSquare
        : k === "mail"
        ? Mail
        : k === "meetings"
        ? Video
        : k === "calendar"
        ? Calendar
        : k === "aleads"
        ? Compass
        : k === "admin" || k === "approvals" || k === "health"
        ? Shield
        : FileText;
    const baseItems: LauncherAppItem[] = resolveAuthorizedNavItems(currentUser, { aconnect: enableConnect, aleads: enableALeads })
      .filter((item) => !item.subTarget || item.subTarget === "meetings" || item.subTarget === "calendar")
      .map((item) => ({
        id: item.view,
        subTarget: item.subTarget,
        label: item.label,
        subtitle: item.subtitle,
        icon: iconForKey(item.iconKey),
        group:
          item.group === "communication"
            ? "Communication"
            : item.group === "administration"
            ? "Account & Help"
            : "Business",
      }));
    if (canPersonal) {
      baseItems.push({
        id: "personal_settings",
        label: "aSettings",
        subtitle: "Passkeys, devices & notifications",
        icon: Settings,
        group: "Account & Help",
      });
    }
    baseItems.push({
      id: "help",
      label: "aHelp",
      subtitle: "Workflow guides & tips",
      icon: HelpCircle,
      group: "Account & Help",
    });
    return baseItems;
  }, [currentUser, enableConnect, canPersonal]);

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return authorizedApps;
    return authorizedApps.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q)
    );
  }, [authorizedApps, appSearch]);

  const salesActions = useMemo(() => {
    const list: Array<{ label: string; desc: string; onClick: () => void }> = [];
    if (canQuotes) {
      list.push({
        label: "Quotations (aQuote)",
        desc: "Create or open proposals & revisions",
        onClick: () => onSelectView("quotation"),
      });
      if (hasPermission(currentUser, "quotations.create") && onNewQuotation) {
        list.push({
          label: "New Quotation",
          desc: "Start a fresh customer proposal",
          onClick: onNewQuotation,
        });
      }
      list.push({
        label: "Proforma & Tax Invoices",
        desc: "Generate B2B/B2C Tax Invoices & PI",
        onClick: () => onSelectView("quotation", "invoices"),
      });
    }
    if (canFin) {
      list.push({
        label: "Confirmed Customer Orders",
        desc: "Unified order workspace & billing status",
        onClick: () => onSelectView("finance", "orders"),
      });
      list.push({
        label: "Customer Payments & Follow-ups",
        desc: "Order-wise collections & overdue reminders",
        onClick: () => onSelectView("finance", "payments"),
      });
    }
    return list;
  }, [canQuotes, canFin, currentUser, onSelectView, onNewQuotation]);

  const purchaseActions = useMemo(() => {
    const list: Array<{ label: string; desc: string; onClick: () => void }> = [];
    if (canPurchase) {
      list.push({
        label: "Supplier Purchase Orders",
        desc: "Create & issue supplier POs",
        onClick: () => onSelectView("purchase_orders", "orders"),
      });
      list.push({
        label: "Record Purchase Bill",
        desc: "Against PO or direct supplier bill entry",
        onClick: () => onSelectView("purchase_orders", "bills"),
      });
      list.push({
        label: "Supplier Payments",
        desc: "Pay supplier bills & track payables",
        onClick: () => onSelectView("purchase_orders", "payments"),
      });
    }
    return list;
  }, [canPurchase, onSelectView]);

  const homeTarget: AppView = canOverview && !isStaffOnly ? "overview" : canExp || isStaffOnly ? "staff_portal" : "quotation";
  const homeLabel = canOverview && !isStaffOnly ? "Home" : canonicalRole === "Store" ? "Store" : "Expense";

  const pillActiveCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] shadow-sm font-semibold"
    : "bg-[#080808] text-[#FFFFFF] shadow-sm font-semibold";
  const pillIdleCls = isDark ? "text-white/75 hover:text-white" : "text-black/65 hover:text-black";

  return (
    <>
      {/* Sales Sheet (Quotations | Confirmed Orders | PI | TI | Customer Payments) */}
      {salesHubOpen && (
        <div
          data-testid="mobile-sales-sheet"
          className="md:hidden fixed inset-x-0 bottom-0 top-[62px] z-40 flex flex-col justify-end bg-black/40 no-print aven-fade-in"
          onClick={() => setSalesHubOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full rounded-t-[24px] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            <div className="w-10 h-1 rounded-full bg-current/20 mx-auto" />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold">Sales &amp; Billing</h3>
                <p className="text-[11px] opacity-65">Quotations, Orders, PI, Tax Invoices &amp; Collections</p>
              </div>
              <button
                type="button"
                onClick={() => setSalesHubOpen(false)}
                className="w-8 h-8 rounded-full border border-current/15 inline-flex items-center justify-center cursor-pointer"
                aria-label="Close Sales menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              {salesActions.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  onClick={() => {
                    setSalesHubOpen(false);
                    act.onClick();
                  }}
                  className="w-full text-left p-2.5 rounded-[8px] border border-current/10 bg-[#FFFFFF] dark:bg-[#1B2026] hover:bg-[#F4F6F8] dark:hover:bg-[#232A31] transition cursor-pointer"
                >
                  <div className="text-[13px] font-semibold">{act.label}</div>
                  <div className="text-[11px] opacity-65">{act.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Purchase Sheet (Supplier POs | Record Purchase Bill | Supplier Payments) */}
      {purchaseHubOpen && (
        <div
          data-testid="mobile-purchase-sheet"
          className="md:hidden fixed inset-x-0 bottom-0 top-[62px] z-40 flex flex-col justify-end bg-black/40 no-print aven-fade-in"
          onClick={() => setPurchaseHubOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full rounded-t-[24px] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            <div className="w-10 h-1 rounded-full bg-current/20 mx-auto" />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold">Purchase &amp; Payables</h3>
                <p className="text-[11px] opacity-65">Supplier POs, Purchase Bills &amp; Supplier Payments</p>
              </div>
              <button
                type="button"
                onClick={() => setPurchaseHubOpen(false)}
                className="w-8 h-8 rounded-full border border-current/15 inline-flex items-center justify-center cursor-pointer"
                aria-label="Close Purchase menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              {purchaseActions.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  onClick={() => {
                    setPurchaseHubOpen(false);
                    act.onClick();
                  }}
                  className="w-full text-left p-2.5 rounded-[8px] border border-current/10 bg-[#FFFFFF] dark:bg-[#1B2026] hover:bg-[#F4F6F8] dark:hover:bg-[#232A31] transition cursor-pointer"
                >
                  <div className="text-[13px] font-semibold">{act.label}</div>
                  <div className="text-[11px] opacity-65">{act.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Grouped & Searchable Authorized Apps Launcher */}
      {appsOpen && (
        <div
          data-testid="mobile-apps-launcher"
          className="md:hidden fixed inset-x-0 bottom-0 top-[62px] z-40 flex flex-col justify-end bg-black/40 no-print aven-fade-in"
          onClick={() => setAppsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-h-[82dvh] rounded-t-[24px] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3 overflow-hidden ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            <div className="w-10 h-1 rounded-full bg-current/20 mx-auto shrink-0" />
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[14px] font-semibold tracking-tight">AVEN360 Apps</h3>
                <p className="text-[11px] opacity-65">Authorized ERP modules &amp; workspaces</p>
              </div>
              <button
                type="button"
                onClick={() => setAppsOpen(false)}
                className="w-8 h-8 rounded-full border border-black/10 dark:border-white/15 inline-flex items-center justify-center cursor-pointer"
                aria-label="Close Apps launcher"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 opacity-55" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="Search authorized modules..."
                className={`w-full h-9 pl-8 pr-8 rounded-full border text-[13px] focus:outline-none ${
                  isDark
                    ? "bg-white/[0.06] border-white/[0.14] text-white placeholder:text-white/45"
                    : "bg-black/[0.04] border-black/[0.1] text-black placeholder:text-black/45"
                }`}
              />
              {appSearch && (
                <button
                  type="button"
                  onClick={() => setAppSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 cursor-pointer"
                  aria-label="Clear app search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
              {(["Business", "Communication", "Account & Help"] as const).map((group) => {
                const items = filteredApps.filter((a) => a.group === group);
                if (items.length === 0) return null;
                return (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider opacity-55 px-1">
                      {group}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {items.map((item) => {
                        const Icon = item.icon;
                        const active = currentView === item.id;
                        return (
                          <button
                            key={`${item.id}-${item.subTarget || "main"}`}
                            type="button"
                            data-testid={`mobile-app-${item.subTarget || item.id}`}
                            onClick={() => {
                              setAppsOpen(false);
                              setAppSearch("");
                              onSelectView(item.id, item.subTarget);
                            }}
                            className={`text-left p-2.5 rounded-[8px] border flex items-start gap-2.5 transition-all cursor-pointer ${
                              active
                                ? isDark
                                  ? "bg-[#E7EDF2] text-[#111418] border-[#E7EDF2]"
                                  : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                                : isDark
                                ? "bg-[#1B2026] border-[#373F48] hover:bg-[#232A31]"
                                : "bg-[#FFFFFF] border-[#AAB1BA] hover:bg-[#F4F6F8]"
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                                active ? (isDark ? "bg-black/10" : "bg-white/15") : isDark ? "bg-white/10" : "bg-black/[0.05]"
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[12px] font-semibold truncate">{item.label}</div>
                              <div className={`text-[10px] leading-tight line-clamp-2 ${active ? "opacity-80" : "opacity-60"}`}>
                                {item.subtitle}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {filteredApps.length === 0 && (
                <p className="text-center text-[12px] opacity-60 py-6">No matching authorized apps found.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Glossy Bottom Navigation: Home | Sales | Purchase | aConnect | Apps */}
      {!shouldHideCapsule && (
        <div
          data-testid="global-mobile-nav-capsule"
          className="md:hidden fixed inset-x-0 bottom-0 z-30 flex justify-center px-2.5 pb-[max(0.45rem,env(safe-area-inset-bottom,0px))] pointer-events-none no-print"
        >
          <nav
            aria-label="Mobile primary navigation"
            className={`pointer-events-auto w-full max-w-[404px] h-[50px] rounded-full px-1.5 py-0.5 flex items-center justify-around gap-0.5 ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            {/* 1. Home */}
            <button
              type="button"
              data-testid="mobile-capsule-overview"
              onClick={() => {
                setAppsOpen(false);
                setSalesHubOpen(false);
                setPurchaseHubOpen(false);
                onSelectView(homeTarget);
              }}
              className={`flex-1 min-w-0 h-[42px] px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                currentView === homeTarget && !appsOpen && !salesHubOpen && !purchaseHubOpen ? pillActiveCls : pillIdleCls
              }`}
            >
              <Home className="w-[17px] h-[17px] shrink-0" />
              <span className="truncate max-w-full leading-none">{homeLabel}</span>
            </button>

            {/* 2. Sales */}
            {(canQuotes || canFin) && !isStaffOnly && (
              <button
                type="button"
                data-testid="mobile-capsule-sales"
                onClick={() => {
                  setAppsOpen(false);
                  setPurchaseHubOpen(false);
                  if (salesActions.length <= 1) {
                    onSelectView(canQuotes ? "quotation" : "finance");
                  } else {
                    setSalesHubOpen((v) => !v);
                  }
                }}
                className={`flex-1 min-w-0 h-[42px] px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                  (currentView === "quotation" || currentView === "crm" || salesHubOpen) && !appsOpen ? pillActiveCls : pillIdleCls
                }`}
              >
                <FileText className="w-[17px] h-[17px] shrink-0" />
                <span className="truncate max-w-full leading-none">Sales</span>
              </button>
            )}

            {/* 3. Purchase */}
            {canPurchase && !isStaffOnly && (
              <button
                type="button"
                data-testid="mobile-capsule-purchase"
                onClick={() => {
                  setAppsOpen(false);
                  setSalesHubOpen(false);
                  if (purchaseActions.length <= 1) {
                    onSelectView("purchase_orders");
                  } else {
                    setPurchaseHubOpen((v) => !v);
                  }
                }}
                className={`flex-1 min-w-0 h-[42px] px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                  (currentView === "purchase_orders" || purchaseHubOpen) && !appsOpen ? pillActiveCls : pillIdleCls
                }`}
              >
                <ShoppingCart className="w-[17px] h-[17px] shrink-0" />
                <span className="truncate max-w-full leading-none">Purchase</span>
              </button>
            )}

            {/* 4. aConnect */}
            {canConnect && (
              <button
                type="button"
                data-testid="mobile-capsule-connect"
                onClick={() => {
                  setAppsOpen(false);
                  setSalesHubOpen(false);
                  setPurchaseHubOpen(false);
                  onSelectView("connect");
                }}
                className={`flex-1 min-w-0 h-[42px] px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${pillIdleCls}`}
              >
                <MessageSquare className="w-[17px] h-[17px] shrink-0" />
                <span className="truncate max-w-full leading-none">aConnect</span>
              </button>
            )}

            {/* 5. Apps */}
            <button
              type="button"
              data-testid="mobile-capsule-apps"
              onClick={() => {
                setSalesHubOpen(false);
                setPurchaseHubOpen(false);
                setAppsOpen((v) => !v);
              }}
              className={`flex-1 min-w-0 h-[42px] px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                appsOpen ? pillActiveCls : pillIdleCls
              }`}
            >
              <LayoutGrid className="w-[17px] h-[17px] shrink-0" />
              <span className="truncate max-w-full leading-none">Apps</span>
            </button>
          </nav>
        </div>
      )}
    </>
  );
}
