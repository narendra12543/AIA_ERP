"use client";

import React from "react";
import {
  LayoutDashboard,
  FileText,
  HelpCircle,
  Users,
  LogOut,
  Building2,
  Mail,
  ScrollText,
  KeyRound,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Wallet,
  PlusCircle,
  Receipt,
  BadgeIndianRupee,
  Bell,
  UserCircle,
  ShoppingCart,
  ChevronRight,
} from "lucide-react";
import { User } from "../lib/types";
import { hasPermission, normalizeRole } from "../lib/permissions";
import type { StaffPortalTab } from "./StaffPortalView";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import { Sheet, SheetContent } from "./ui/sheet";
import { Separator } from "./ui/separator";
import { Badge } from "./ui/badge";

export type AppView = "overview" | "quotation" | "purchase_orders" | "mail" | "settings" | "finance" | "staff_portal";

interface SidebarProps {
  currentView: AppView;
  onSelectView: (view: AppView) => void;
  staffTab?: StaffPortalTab;
  onSelectStaffTab?: (tab: StaffPortalTab) => void;
  currentUser: User | null;
  theme?: "dark" | "light";
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenUserManagement: () => void;
  onOpenVendorManagement?: () => void;
  onOpenAuditLogs?: () => void;
  onOpenChangePassword?: () => void;
  onLogout: () => void;
  isOpen?: boolean;
  onClose?: () => void;
}

export default function Sidebar({
  currentView,
  onSelectView,
  staffTab = "dashboard",
  onSelectStaffTab,
  currentUser,
  theme = "dark",
  collapsed = false,
  onToggleCollapse,
  onOpenUserManagement,
  onOpenVendorManagement,
  onOpenAuditLogs,
  onOpenChangePassword,
  onLogout,
  isOpen = false,
  onClose,
}: SidebarProps) {
  const isDark = theme === "dark";
  const canonicalRole = normalizeRole(currentUser?.role);
  const isStaffOnly = canonicalRole === "Staff" || canonicalRole === "Store";
  const canManageUsers = hasPermission(currentUser, "users.manage");
  const canViewAuditLogs = hasPermission(currentUser, "audit_logs.view");
  const canViewVendors = hasPermission(currentUser, "vendors.view");
  const canViewOverview = hasPermission(currentUser, "overview.view");
  const canViewQuotations =
    hasPermission(currentUser, "quotations.view_all") ||
    hasPermission(currentUser, "quotations.view_own");
  const canViewPurchaseOrders =
    hasPermission(currentUser, "purchase_order.create") ||
    hasPermission(currentUser, "purchase_order.view_all") ||
    hasPermission(currentUser, "purchase_order.view_own") ||
    hasPermission(currentUser, "purchase_order.approve");
  const canUseMail =
    hasPermission(currentUser, "mail.send") || hasPermission(currentUser, "mail.view");
  const canViewFinance =
    hasPermission(currentUser, "finance.dashboard") ||
    hasPermission(currentUser, "finance.orders") ||
    hasPermission(currentUser, "expenses.view");
  const canViewOwnExpenses =
    hasPermission(currentUser, "expenses.view_own") || hasPermission(currentUser, "expenses.create");
  const canOpenSettings = hasPermission(currentUser, "mail.settings");

  const handleNav = (v: AppView) => {
    onSelectView(v);
    if (onClose) onClose();
  };

  const handleStaffNav = (t: StaffPortalTab) => {
    onSelectView("staff_portal");
    if (onSelectStaffTab) onSelectStaffTab(t);
    if (onClose) onClose();
  };

  function NavItem({
    label,
    tooltip,
    icon,
    active,
    onClick,
    isCollapsed,
  }: {
    label: string;
    tooltip?: string;
    icon: React.ReactNode;
    active?: boolean;
    onClick: () => void;
    isCollapsed: boolean;
  }) {
    const btn = (
      <button
        type="button"
        onClick={onClick}
        className={`group relative w-full flex items-center ${
          isCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
        } py-2 min-h-[38px] rounded-lg text-xs font-medium transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
          isDark ? "focus-visible:ring-[#FAFAFA]/60" : "focus-visible:ring-[#171717]/60"
        } ${
          active
            ? isDark
              ? "bg-[#FAFAFA] text-[#171717] font-semibold"
              : "bg-[#171717] text-[#FFFFFF] font-semibold"
            : isDark
            ? "text-[#A3A3A3] hover:text-[#FAFAFA] hover:bg-[#262626]"
            : "text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5]"
        }`}
      >
        <span className="shrink-0">
          {icon}
        </span>
        {!isCollapsed && <span className="truncate">{label}</span>}
      </button>
    );

    if (isCollapsed) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>{btn}</TooltipTrigger>
          <TooltipContent side="right">{tooltip || label}</TooltipContent>
        </Tooltip>
      );
    }
    return btn;
  }

  function renderSidebarBody(isCollapsed: boolean, isMobileSheet = false) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Brand Header */}
        <div
          className={`h-14 shrink-0 ${
            isCollapsed ? "px-2 justify-center" : "px-4 justify-between"
          } border-b ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"} flex items-center gap-2.5`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center font-semibold text-sm tracking-tight shrink-0 border ${
                isDark
                  ? "bg-[#FAFAFA] text-[#171717] border-[#FAFAFA]"
                  : "bg-[#171717] text-[#FFFFFF] border-[#171717]"
              }`}
            >
              A
            </div>
            {!isCollapsed && (
              <div className="flex-1 min-w-0">
                <h1
                  data-testid="aven360-brand-title"
                  className={`text-sm font-semibold tracking-tight leading-tight truncate ${
                    isDark ? "text-[#FAFAFA]" : "text-[#171717]"
                  }`}
                >
                  Aven360
                </h1>
                <p
                  data-testid="aven360-brand-subtitle"
                  className={`text-[10px] font-normal leading-tight truncate ${
                    isDark ? "text-[#A3A3A3]" : "text-[#737373]"
                  }`}
                >
                  Enterprise Management System
                </p>
              </div>
            )}
          </div>

          {!isMobileSheet && onToggleCollapse && !isCollapsed && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className={`hidden md:inline-flex p-1.5 rounded-lg transition-colors duration-150 cursor-pointer ${
                    isDark ? "text-[#A3A3A3] hover:text-[#FAFAFA] hover:bg-[#262626]" : "text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5]"
                  }`}
                  aria-label="Collapse sidebar"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Collapse Sidebar</TooltipContent>
            </Tooltip>
          )}
        </div>

        {!isMobileSheet && onToggleCollapse && isCollapsed && (
          <div className="hidden md:flex justify-center pt-2.5 shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className={`p-2 rounded-lg transition-colors duration-150 cursor-pointer ${
                    isDark ? "text-[#A3A3A3] hover:text-[#FAFAFA] hover:bg-[#262626]" : "text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5]"
                  }`}
                  aria-label="Expand sidebar"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Expand Sidebar</TooltipContent>
            </Tooltip>
          </div>
        )}

        {/* Independently Scrollable Navigation List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <nav className="px-2.5 py-3 space-y-1" aria-label="Primary Workspace Navigation">
            {!isCollapsed && (
              <p className={`px-3 text-[10px] font-medium tracking-wider uppercase mb-1.5 ${isDark ? "text-[#A3A3A3]" : "text-[#737373]"}`}>
                {isStaffOnly ? (canonicalRole === "Store" ? "aStore" : "aExpense") : "Workspace"}
              </p>
            )}

            {isStaffOnly ? (
              <>
                <NavItem
                  label="My Dashboard"
                  tooltip="My Dashboard"
                  icon={<LayoutDashboard className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "dashboard"}
                  onClick={() => handleStaffNav("dashboard")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Add Expense"
                  tooltip="Add Expense"
                  icon={<PlusCircle className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "add_expense"}
                  onClick={() => handleStaffNav("add_expense")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label={canonicalRole === "Store" ? "aStore" : "aExpense"}
                  tooltip={canonicalRole === "Store" ? "aStore — Inventory Management" : "aExpense — Expense Management"}
                  icon={<Receipt className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "my_expenses"}
                  onClick={() => handleStaffNav("my_expenses")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Reimbursements"
                  tooltip="Reimbursements"
                  icon={<BadgeIndianRupee className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "reimbursements"}
                  onClick={() => handleStaffNav("reimbursements")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Notifications"
                  tooltip="Notifications"
                  icon={<Bell className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "notifications"}
                  onClick={() => handleStaffNav("notifications")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="My Profile"
                  tooltip="My Profile"
                  icon={<UserCircle className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "profile"}
                  onClick={() => handleStaffNav("profile")}
                  isCollapsed={isCollapsed}
                />
              </>
            ) : (
              <>
                {canViewOverview && (
                  <NavItem
                    label="aDash"
                    tooltip="aDash — Business Overview"
                    icon={<LayoutDashboard className="w-4 h-4" />}
                    active={currentView === "overview"}
                    onClick={() => handleNav("overview")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewQuotations && (
                  <NavItem
                    label="aQuote"
                    tooltip="aQuote — Quotation & Invoicing"
                    icon={<FileText className="w-4 h-4" />}
                    active={currentView === "quotation"}
                    onClick={() => handleNav("quotation")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewPurchaseOrders && (
                  <NavItem
                    label="aPurchase"
                    tooltip="aPurchase — Purchase Management"
                    icon={<ShoppingCart className="w-4 h-4" />}
                    active={currentView === "purchase_orders"}
                    onClick={() => handleNav("purchase_orders")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewFinance && (
                  <NavItem
                    label="aFinance"
                    tooltip="aFinance — Finance & Operations"
                    icon={<Wallet className="w-4 h-4" />}
                    active={currentView === "finance"}
                    onClick={() => handleNav("finance")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewOwnExpenses && (
                  <NavItem
                    label="aExpense"
                    tooltip="aExpense — Expense Management"
                    icon={<Receipt className="w-4 h-4" />}
                    active={currentView === "staff_portal"}
                    onClick={() => handleStaffNav("dashboard")}
                    isCollapsed={isCollapsed}
                  />
                )}
              </>
            )}

            {/* Administration Section */}
            <div className="pt-3">
              {!isCollapsed && (
                <p className={`px-3 text-[10px] font-medium tracking-wider uppercase mb-1.5 ${isDark ? "text-[#A3A3A3]" : "text-[#737373]"}`}>
                  Administration
                </p>
              )}
              {!isStaffOnly && canOpenSettings && (
                <NavItem
                  label="aAdmin"
                  tooltip="aAdmin — System Administration"
                  icon={<Settings className="w-4 h-4" />}
                  active={currentView === "settings"}
                  onClick={() => handleNav("settings")}
                  isCollapsed={isCollapsed}
                />
              )}
              <NavItem
                label="aHelp"
                tooltip="aHelp — Help & Support"
                icon={<HelpCircle className="w-4 h-4" />}
                onClick={() => handleNav("overview")}
                isCollapsed={isCollapsed}
              />
            </div>
          </nav>
        </div>

        {/* Dedicated COMMUNICATION aMail Dock */}
        {canUseMail && (
          <div className={`px-2.5 py-2.5 border-t shrink-0 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
            {!isCollapsed && (
              <p
                data-testid="communication-section-label"
                className={`px-1 text-[10px] font-medium tracking-wider uppercase mb-1.5 ${
                  isDark ? "text-[#A3A3A3]" : "text-[#737373]"
                }`}
              >
                COMMUNICATION
              </p>
            )}
            {isCollapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-testid="amail-dock-btn"
                    onClick={() => handleNav("mail")}
                    aria-label="aMail — Enterprise Email Workspace"
                    className={`w-full flex items-center justify-center p-2.5 rounded-lg transition-colors duration-150 cursor-pointer ${
                      isDark
                        ? currentView === "mail"
                          ? "bg-[#FAFAFA] text-[#171717] ring-2 ring-[#FAFAFA]/40"
                          : "bg-[#FAFAFA] text-[#171717] hover:bg-[#E5E5E5]"
                        : currentView === "mail"
                        ? "bg-[#171717] text-[#FFFFFF] ring-2 ring-[#171717]/30"
                        : "bg-[#171717] text-[#FFFFFF] hover:bg-[#262626]"
                    }`}
                  >
                    <Mail className="w-4 h-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">aMail — Enterprise Email Workspace</TooltipContent>
              </Tooltip>
            ) : (
              <button
                type="button"
                data-testid="amail-dock-btn"
                onClick={() => handleNav("mail")}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg transition-colors duration-150 cursor-pointer text-left ${
                  isDark
                    ? currentView === "mail"
                      ? "bg-[#FAFAFA] text-[#171717] ring-2 ring-[#FAFAFA]/30"
                      : "bg-[#FAFAFA] text-[#171717] hover:bg-[#E5E5E5]"
                    : currentView === "mail"
                    ? "bg-[#171717] text-[#FFFFFF] ring-2 ring-[#171717]/25"
                    : "bg-[#171717] text-[#FFFFFF] hover:bg-[#262626]"
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                    isDark ? "bg-[#171717]/10 text-[#171717]" : "bg-[#FFFFFF]/12 text-[#FFFFFF]"
                  }`}
                >
                  <Mail className="w-4 h-4" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold leading-tight truncate">aMail</span>
                  <span
                    className={`block text-[10px] leading-tight truncate ${
                      isDark ? "text-[#737373]" : "text-[#A3A3A3]"
                    }`}
                  >
                    Enterprise Email
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 opacity-75" />
              </button>
            )}
          </div>
        )}

        {/* Bottom Profile & System Section */}
        <div className={`p-2.5 border-t shrink-0 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"} space-y-2.5`}>

          {isCollapsed ? (
            <div className="flex flex-col items-center gap-1.5 pt-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => onLogout()}
                    className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 border border-rose-500/20 transition-colors cursor-pointer"
                    aria-label="Sign Out"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">Logout ({currentUser?.name || "User"})</TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <div className={`p-3 rounded-xl border ${isDark ? "bg-zinc-900/80 border-zinc-800" : "bg-zinc-50 border-zinc-200"}`}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-full border flex items-center justify-center font-bold text-xs uppercase shrink-0 ${
                      isDark ? "bg-zinc-800 border-zinc-700 text-white" : "bg-white border-zinc-300 text-zinc-900"
                    }`}
                  >
                    {currentUser?.name?.slice(0, 2) || "NK"}
                  </div>
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold truncate ${isDark ? "text-white" : "text-zinc-900"}`}>
                      {currentUser?.name || "Super Admin"}
                    </p>
                    <p className={`text-[10px] truncate ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                      {currentUser?.email || "sales@avenautomation.in"}
                    </p>
                  </div>
                </div>
                <Badge variant="secondary" className="shrink-0 text-[9px] px-1.5 py-0.5 rounded">
                  {currentUser?.role || "Admin"}
                </Badge>
              </div>

              <Separator className="my-2" />

              <div className="flex flex-wrap items-center gap-1.5">
                {canManageUsers && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUserManagement();
                      if (onClose) onClose();
                    }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      isDark
                        ? "text-zinc-300 hover:text-white bg-zinc-800/60 hover:bg-zinc-800 border-zinc-700/50"
                        : "text-zinc-700 hover:text-black bg-white hover:bg-zinc-100 border-zinc-300"
                    }`}
                    title="Manage Users & Roles"
                  >
                    <Users className="w-3 h-3" />
                    <span>Users</span>
                  </button>
                )}
                {onOpenChangePassword && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChangePassword();
                      if (onClose) onClose();
                    }}
                    className={`flex items-center justify-center gap-1 py-1.5 px-2 text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      isDark
                        ? "text-zinc-300 hover:text-white bg-zinc-800/60 hover:bg-zinc-800 border-zinc-700/50"
                        : "text-zinc-700 hover:text-black bg-white hover:bg-zinc-100 border-zinc-300"
                    }`}
                    title="Change Password"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>PW</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onLogout()}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[10px] font-semibold text-rose-500 hover:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 rounded-md border border-rose-500/30 transition-colors cursor-pointer"
                  title="Sign Out"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={150}>
      {/* Desktop Persistent Collapsible Sidebar */}
      <aside
        className={`hidden md:flex flex-col h-screen fixed left-0 top-0 z-40 select-none border-r transition-[width] duration-250 ease-out overflow-hidden no-print ${
          collapsed ? "w-[68px]" : "w-64"
        } ${isDark ? "bg-[#0C0C0C] border-[#262626] text-[#FAFAFA]" : "bg-[#FFFFFF] border-[#E5E5E5] text-[#171717]"}`}
      >
        {renderSidebarBody(collapsed, false)}
      </aside>

      {/* Mobile Accessible Shadcn Sheet Drawer */}
      <Sheet open={isOpen} onOpenChange={(open) => { if (!open && onClose) onClose(); }}>
        <SheetContent
          side="left"
          className={`p-0 md:hidden ${
            isDark ? "bg-[#0C0C0C] border-[#262626] text-[#FAFAFA]" : "bg-[#FFFFFF] border-[#E5E5E5] text-[#171717]"
          }`}
        >
          {renderSidebarBody(false, true)}
        </SheetContent>
      </Sheet>
    </TooltipProvider>
  );
}
