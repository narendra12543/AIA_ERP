"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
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
  Wallet,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import type { AppView } from "./Sidebar";
import {
  canAccessConnect,
  canAccessFinance,
  canAccessMail,
  canAccessOverview,
  canAccessOwnExpenses,
  canAccessPersonalSettings,
  canAccessPurchaseOrders,
  canAccessQuotations,
  getManagementWorkspaceNav,
  isStaffPortalOnlyUser,
  normalizeRole,
} from "../lib/permissions";

interface MobileNavCapsuleProps {
  currentView: AppView;
  currentUser: User | null;
  theme: "dark" | "light";
  enableConnect: boolean;
  onSelectView: (view: AppView) => void;
  forceHidden?: boolean;
}

interface LauncherAppItem {
  id: AppView;
  label: string;
  subtitle: string;
  group: "Business" | "Communication" | "Account & Help";
  icon: React.ComponentType<{ className?: string }>;
}

export default function MobileNavCapsule({
  currentView,
  currentUser,
  theme,
  enableConnect,
  onSelectView,
  forceHidden = false,
}: MobileNavCapsuleProps) {
  const isDark = theme === "dark";
  const [appsOpen, setAppsOpen] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const [keyboardOrDialogHidden, setKeyboardOrDialogHidden] = useState(false);

  const canOverview = canAccessOverview(currentUser);
  const canQuotes = canAccessQuotations(currentUser);
  const canPO = canAccessPurchaseOrders(currentUser);
  const canFin = canAccessFinance(currentUser);
  const canExp = canAccessOwnExpenses(currentUser);
  const isStaffOnly = isStaffPortalOnlyUser(currentUser);
  const canonicalRole = normalizeRole(currentUser?.role);
  const canConnect = enableConnect && canAccessConnect(currentUser);
  const canMail = canAccessMail(currentUser);
  const mgmtNav = getManagementWorkspaceNav(currentUser);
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
  }, [appsOpen]);

  // Never render dual bottom navigation inside aConnect or when hidden
  const shouldHideCapsule = forceHidden || keyboardOrDialogHidden || currentView === "connect";

  const authorizedApps = useMemo<LauncherAppItem[]>(() => {
    const items: LauncherAppItem[] = [];
    if (canOverview && !isStaffOnly) {
      items.push({
        id: "overview",
        label: "aDash",
        subtitle: "Executive overview & summary",
        group: "Business",
        icon: Home,
      });
    }
    if (canQuotes && !isStaffOnly) {
      items.push({
        id: "quotation",
        label: "aQuote",
        subtitle: "Quotations, PI & Tax Invoices",
        group: "Business",
        icon: FileText,
      });
    }
    if (canPO && !isStaffOnly) {
      items.push({
        id: "purchase_orders",
        label: "aPurchase",
        subtitle: "Supplier purchase orders",
        group: "Business",
        icon: ShoppingCart,
      });
    }
    if (canFin && !isStaffOnly) {
      items.push({
        id: "finance",
        label: "aFinance",
        subtitle: "Orders, receivables & reports",
        group: "Business",
        icon: Wallet,
      });
    }
    if (canExp || isStaffOnly) {
      items.push({
        id: "staff_portal",
        label: canonicalRole === "Store" ? "aStore" : "aExpense",
        subtitle: canonicalRole === "Store" ? "Inventory & reimbursements" : "Expense claims & payouts",
        group: "Business",
        icon: Receipt,
      });
    }
    if (canConnect) {
      items.push({
        id: "connect",
        label: "aConnect",
        subtitle: "Chats, teams & calendar",
        group: "Communication",
        icon: MessageSquare,
      });
    }
    if (canMail) {
      items.push({
        id: "mail",
        label: "aMail",
        subtitle: "Company inbox & campaigns",
        group: "Communication",
        icon: Mail,
      });
    }
    if (mgmtNav.canAccess && mgmtNav.showSidebarEntry && !isStaffOnly) {
      items.push({
        id: "settings",
        label: mgmtNav.label,
        subtitle: "Admin, roles & governance",
        group: "Account & Help",
        icon: Shield,
      });
    }
    if (canPersonal) {
      items.push({
        id: "personal_settings",
        label: "aSettings",
        subtitle: "Passkeys, devices & profile",
        group: "Account & Help",
        icon: Settings,
      });
    }
    items.push({
      id: "help",
      label: "aHelp",
      subtitle: "Workflow guides & tips",
      group: "Account & Help",
      icon: HelpCircle,
    });
    return items;
  }, [
    canOverview,
    canQuotes,
    canPO,
    canFin,
    canExp,
    isStaffOnly,
    canonicalRole,
    canConnect,
    canMail,
    mgmtNav,
    canPersonal,
  ]);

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

  const primaryTabs = useMemo(() => {
    const tabs: Array<{ id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }> = [];
    if (canOverview && !isStaffOnly) {
      tabs.push({ id: "overview", label: "Home", icon: Home });
    } else if (canExp || isStaffOnly) {
      tabs.push({ id: "staff_portal", label: canonicalRole === "Store" ? "Store" : "Expense", icon: Receipt });
    }
    if (canQuotes && !isStaffOnly) {
      tabs.push({ id: "quotation", label: "Quote", icon: FileText });
    }
    if (canConnect) {
      tabs.push({ id: "connect", label: "Connect", icon: MessageSquare });
    }
    if (canMail) {
      tabs.push({ id: "mail", label: "Mail", icon: Mail });
    }
    return tabs;
  }, [canOverview, canQuotes, canConnect, canMail, canExp, isStaffOnly, canonicalRole]);

  const groupedSections: Array<"Business" | "Communication" | "Account & Help"> = [
    "Business",
    "Communication",
    "Account & Help",
  ];

  return (
    <>
      {/* Grouped & Searchable Authorized Apps Launcher */}
      {appsOpen && (
        <div
          data-testid="mobile-apps-launcher"
          className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/35 backdrop-blur-sm no-print aven-fade-in"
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
                <p className="text-[11px] opacity-65">Authorized ERP workspaces</p>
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
              {groupedSections.map((group) => {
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
                            key={item.id}
                            type="button"
                            data-testid={`mobile-app-${item.id}`}
                            onClick={() => {
                              setAppsOpen(false);
                              setAppSearch("");
                              onSelectView(item.id);
                            }}
                            className={`text-left p-2.5 rounded-[14px] border flex items-start gap-2.5 transition-all cursor-pointer ${
                              active
                                ? isDark
                                  ? "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]"
                                  : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                                : isDark
                                ? "bg-white/[0.04] border-white/[0.09] hover:bg-white/[0.08]"
                                : "bg-white/75 border-black/[0.08] hover:bg-white"
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                                active
                                  ? isDark
                                    ? "bg-black/10"
                                    : "bg-white/15"
                                  : isDark
                                  ? "bg-white/10"
                                  : "bg-black/[0.05]"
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

      {/* Floating Adaptive Liquid Glass Capsule (<= md screens, never duplicated with aConnect) */}
      {!shouldHideCapsule && (
        <div
          data-testid="global-mobile-nav-capsule"
          className="md:hidden fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pointer-events-none no-print"
        >
          <nav
            aria-label="Mobile quick navigation"
            className={`pointer-events-auto w-full max-w-[396px] rounded-full px-1.5 py-1.5 flex items-center justify-around gap-0.5 ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            {primaryTabs.map((tab) => {
              const Icon = tab.icon;
              const active = currentView === tab.id && !appsOpen;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`mobile-capsule-${tab.id}`}
                  onClick={() => {
                    setAppsOpen(false);
                    onSelectView(tab.id);
                  }}
                  className={`flex-1 min-w-0 py-1.5 px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                    active
                      ? isDark
                        ? "bg-[#FFFFFF] text-[#080808] shadow-sm font-semibold"
                        : "bg-[#080808] text-[#FFFFFF] shadow-sm font-semibold"
                      : isDark
                      ? "text-white/70 hover:text-white"
                      : "text-black/65 hover:text-black"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate max-w-full leading-none">{tab.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              data-testid="mobile-capsule-apps"
              onClick={() => setAppsOpen((v) => !v)}
              className={`flex-1 min-w-0 py-1.5 px-1 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-all cursor-pointer ${
                appsOpen
                  ? isDark
                    ? "bg-[#FFFFFF] text-[#080808] shadow-sm font-semibold"
                    : "bg-[#080808] text-[#FFFFFF] shadow-sm font-semibold"
                  : isDark
                  ? "text-white/70 hover:text-white"
                  : "text-black/65 hover:text-black"
              }`}
            >
              <LayoutGrid className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full leading-none">Apps</span>
            </button>
          </nav>
        </div>
      )}
    </>
  );
}
