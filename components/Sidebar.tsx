"use client";

import React, { useEffect, useRef, useState } from "react";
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
  MessageSquare,
  X,
} from "lucide-react";
import { User } from "../lib/types";
import {
  canAccessAdminWorkspace,
  canAccessConnect,
  canAccessFinance,
  canAccessMail,
  canAccessOverview,
  canAccessOwnExpenses,
  canAccessPersonalSettings,
  canAccessPurchaseOrders,
  canAccessQuotations,
  getManagementWorkspaceNav,
  hasPermission,
  isStaffPortalOnlyUser,
  normalizeRole,
} from "../lib/permissions";
import type { StaffPortalTab } from "./StaffPortalView";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import { Separator } from "./ui/separator";
import { Badge } from "./ui/badge";

export type AppView = "overview" | "quotation" | "purchase_orders" | "mail" | "connect" | "settings" | "personal_settings" | "finance" | "staff_portal" | "help";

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
  onOpenPersonalSecurity?: () => void;
  onLogout: () => void;
  isOpen?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  enableConnect?: boolean;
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
  onOpenPersonalSecurity,
  onLogout,
  isOpen = false,
  onOpen,
  onClose,
  enableConnect = true,
}: SidebarProps) {
  const isDark = theme === "dark";
  const canonicalRole = normalizeRole(currentUser?.role);
  const canManageUsers = hasPermission(currentUser, "users.manage");
  const canViewAuditLogs = hasPermission(currentUser, "audit_logs.view");
  const canViewVendors = hasPermission(currentUser, "vendors.view");
  const canViewOverview = canAccessOverview(currentUser);
  const canViewQuotations = canAccessQuotations(currentUser);
  const canViewPurchaseOrders = canAccessPurchaseOrders(currentUser);
  const canUseMail = canAccessMail(currentUser);
  const canUseConnect = enableConnect && canAccessConnect(currentUser);
  const canViewFinance = canAccessFinance(currentUser);
  const canViewOwnExpenses = canAccessOwnExpenses(currentUser);
  const mgmtNav = getManagementWorkspaceNav(currentUser);
  const canOpenSettings = mgmtNav.canAccess && mgmtNav.showSidebarEntry;
  const canOpenPersonalSettings = canAccessPersonalSettings(currentUser);
  const isStaffOnly = isStaffPortalOnlyUser(currentUser);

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
    icon,
    active,
    onClick,
    isCollapsed,
    testId,
  }: {
    label: string;
    icon: React.ReactNode;
    active?: boolean;
    onClick: () => void;
    isCollapsed: boolean;
    testId?: string;
  }) {
    // Adaptive Liquid Glass Monochrome Sidebar:
    // Light workspace => Platinum frosted glass (#080808 ink, #080808 active pill with #FFFFFF ink)
    // Dark  workspace => Obsidian frosted glass (#FFFFFF ink, #FFFFFF active pill with #080808 ink)
    const btn = (
      <button
        type="button"
        data-testid={testId}
        aria-label={label}
        onClick={onClick}
        className={`group relative w-full flex items-center ${
          isCollapsed ? "justify-center px-2" : "gap-2.5 px-3"
        } py-1.5 min-h-[36px] md:min-h-[34px] rounded-[10px] text-[13px] leading-[18px] font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] ${
          active
            ? isDark
              ? "bg-[#FFFFFF] text-[#080808] shadow-sm"
              : "bg-[#080808] text-[#FFFFFF] shadow-sm"
            : isDark
            ? "text-[#FFFFFF]/78 hover:text-[#FFFFFF] hover:bg-white/[0.08]"
            : "text-[#080808]/75 hover:text-[#080808] hover:bg-black/[0.06]"
        }`}
      >
        <span className="shrink-0">{icon}</span>
        {!isCollapsed && <span className="truncate">{label}</span>}
      </button>
    );

    if (isCollapsed) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>{btn}</TooltipTrigger>
          <TooltipContent side="right">{label}</TooltipContent>
        </Tooltip>
      );
    }
    return btn;
  }

  function renderSidebarBody(isCollapsed: boolean, isMobileSheet = false) {
    return (
      <div className="flex flex-col justify-between h-full min-h-0">
        {/* Fixed Top Brand Header */}
        <div
          className={`${isMobileSheet ? "h-14 pt-3 pb-1 px-4" : "h-13 py-2.5"} ${
            isCollapsed ? "px-2 justify-center" : isMobileSheet ? "justify-between" : "px-3.5 justify-between"
          } ${
            isMobileSheet
              ? "border-b border-transparent"
              : isDark
              ? "border-b border-white/[0.08]"
              : "border-b border-black/[0.07]"
          } flex items-center gap-2.5 shrink-0`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {!isMobileSheet && (
              <div
                className={`w-7 h-7 rounded-[9px] border flex items-center justify-center font-semibold text-[13px] tracking-tight shrink-0 ${
                  isDark
                    ? "bg-white/[0.12] text-[#FFFFFF] border-white/20"
                    : "bg-[#080808] text-[#FFFFFF] border-black/15"
                }`}
              >
                A
              </div>
            )}
            {!isCollapsed && (
              <div className="flex-1 min-w-0">
                <span
                  className={`block ${isMobileSheet ? "text-[18px] leading-[24px]" : "text-[15px] leading-[20px]"} font-semibold tracking-tight truncate ${
                    isDark ? "text-[#FFFFFF]" : "text-[#080808]"
                  }`}
                >
                  Aven360
                </span>
              </div>
            )}
          </div>

          {isMobileSheet && onClose ? (
            <button
              type="button"
              data-testid="sidebar-mobile-close"
              onClick={onClose}
              aria-label="Close navigation drawer"
              className={`min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                isDark
                  ? "text-[#FFFFFF]/80 hover:text-[#FFFFFF] hover:bg-white/[0.12]"
                  : "text-[#080808]/75 hover:text-[#080808] hover:bg-black/[0.08]"
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          ) : !isMobileSheet && onToggleCollapse && !isCollapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className={`hidden md:inline-flex p-1.5 rounded-[8px] transition-colors duration-150 cursor-pointer ${
                    isDark
                      ? "text-[#FFFFFF]/70 hover:text-[#FFFFFF] hover:bg-white/[0.12]"
                      : "text-[#080808]/70 hover:text-[#080808] hover:bg-black/[0.08]"
                  }`}
                  aria-label="Collapse sidebar"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Collapse Sidebar</TooltipContent>
            </Tooltip>
          ) : null}
        </div>

        {/* Independently Scrollable Navigation Area */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {!isMobileSheet && onToggleCollapse && isCollapsed && (
            <div className="hidden md:flex justify-center pt-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleCollapse}
                    className={`p-2 rounded-[8px] transition-colors duration-150 cursor-pointer ${
                      isDark
                        ? "text-[#FFFFFF]/70 hover:text-[#FFFFFF] hover:bg-white/[0.12]"
                        : "text-[#080808]/70 hover:text-[#080808] hover:bg-black/[0.08]"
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

          {/* Navigation Section */}
          <nav className="px-2.5 py-3 space-y-0.5" aria-label="Primary Workspace Navigation">
            {!isCollapsed && (
              <p
                className={`px-3 text-[11px] leading-[16px] font-medium tracking-wider uppercase mb-1.5 ${
                  isDark ? "text-[#FFFFFF]/55" : "text-[#080808]/55"
                }`}
              >
                {isStaffOnly ? (canonicalRole === "Store" ? "Store Portal" : "Staff Portal") : "Workspace"}
              </p>
            )}

            {isStaffOnly ? (
              <>
                <NavItem
                  label="My Dashboard"
                  icon={<LayoutDashboard className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "dashboard"}
                  onClick={() => handleStaffNav("dashboard")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Add Expense"
                  icon={<PlusCircle className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "add_expense"}
                  onClick={() => handleStaffNav("add_expense")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="aExpense"
                  icon={<Receipt className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "my_expenses"}
                  onClick={() => handleStaffNav("my_expenses")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Reimbursements"
                  icon={<BadgeIndianRupee className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "reimbursements"}
                  onClick={() => handleStaffNav("reimbursements")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="Notifications"
                  icon={<Bell className="w-4 h-4" />}
                  active={currentView === "staff_portal" && staffTab === "notifications"}
                  onClick={() => handleStaffNav("notifications")}
                  isCollapsed={isCollapsed}
                />
                <NavItem
                  label="My Profile"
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
                    icon={<LayoutDashboard className="w-4 h-4" />}
                    active={currentView === "overview"}
                    onClick={() => handleNav("overview")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewQuotations && (
                  <NavItem
                    label="aQuote"
                    icon={<FileText className="w-4 h-4" />}
                    active={currentView === "quotation"}
                    onClick={() => handleNav("quotation")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewPurchaseOrders && (
                  <NavItem
                    label="aPurchase"
                    icon={<ShoppingCart className="w-4 h-4" />}
                    active={currentView === "purchase_orders"}
                    onClick={() => handleNav("purchase_orders")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewFinance && (
                  <NavItem
                    label="aFinance"
                    icon={<Wallet className="w-4 h-4" />}
                    active={currentView === "finance"}
                    onClick={() => handleNav("finance")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canViewOwnExpenses && (
                  <NavItem
                    label="aExpense"
                    icon={<Receipt className="w-4 h-4" />}
                    active={currentView === "staff_portal"}
                    onClick={() => handleStaffNav("dashboard")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canOpenSettings && (
                  <NavItem
                    label={mgmtNav.label}
                    testId="sidebar-aadmin-btn"
                    icon={<Settings className="w-4 h-4" />}
                    active={currentView === "settings"}
                    onClick={() => handleNav("settings")}
                    isCollapsed={isCollapsed}
                  />
                )}

                {canUseConnect && (
                  <NavItem
                    label="aConnect"
                    testId="sidebar-aconnect-btn"
                    icon={<MessageSquare className="w-4 h-4" />}
                    active={currentView === "connect"}
                    onClick={() => handleNav("connect")}
                    isCollapsed={isCollapsed}
                  />
                )}
              </>
            )}
          </nav>
        </div>

        {/* Fixed Bottom Utility, Independent aMail, Help & Profile Section */}
        <div
          className={`shrink-0 p-2.5 pb-[calc(10px+env(safe-area-inset-bottom,0px))] border-t ${
            isMobileSheet
              ? isDark
                ? "border-black/10"
                : "border-white/12"
              : isDark
              ? "border-[#E5E5E5]"
              : "border-[#1F1F1F]"
          } space-y-1`}
        >
          {isStaffOnly && canUseConnect && (
            <NavItem
              label="aConnect"
              testId="sidebar-aconnect-btn"
              icon={<MessageSquare className="w-4 h-4" />}
              active={currentView === "connect"}
              onClick={() => handleNav("connect")}
              isCollapsed={isCollapsed}
            />
          )}
          {canUseMail && (() => {
            const mailActive = currentView === "mail";
            const mailBtn = (
              <button
                type="button"
                data-testid="sidebar-amail-btn"
                onClick={() => handleNav("mail")}
                aria-label="aMail"
                aria-current={mailActive ? "page" : undefined}
                className={`w-full flex items-center ${
                  isCollapsed ? "justify-center px-2" : "justify-between px-3"
                } py-1.5 min-h-[34px] rounded-[10px] text-[13px] leading-[18px] font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] ${
                  mailActive
                    ? isDark
                      ? "bg-[#FFFFFF] text-[#080808] shadow-sm"
                      : "bg-[#080808] text-[#FFFFFF] shadow-sm"
                    : isDark
                    ? "text-[#FFFFFF]/78 hover:text-[#FFFFFF] hover:bg-white/[0.08]"
                    : "text-[#080808]/75 hover:text-[#080808] hover:bg-black/[0.06]"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Mail className="w-4 h-4 shrink-0" />
                  {!isCollapsed && <span className="truncate">aMail</span>}
                </span>
                {!isCollapsed && (
                  <span
                    className={`text-[10px] leading-[14px] font-medium px-1.5 py-0.5 rounded-[4px] border ${
                      mailActive
                        ? isDark
                          ? "bg-black/[0.08] border-black/15 text-[#080808]"
                          : "bg-white/15 border-white/25 text-[#FFFFFF]"
                        : isDark
                        ? "bg-white/[0.08] border-white/15 text-[#FFFFFF]/80"
                        : "bg-black/[0.06] border-black/12 text-[#080808]/75"
                    }`}
                  >
                    Mail
                  </span>
                )}
              </button>
            );
            return isCollapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>{mailBtn}</TooltipTrigger>
                <TooltipContent side="right">aMail — Enterprise Mail</TooltipContent>
              </Tooltip>
            ) : (
              mailBtn
            );
          })()}

          {canOpenPersonalSettings && (
            <NavItem
              label="aSettings"
              testId="sidebar-asettings-btn"
              icon={<Settings className="w-4 h-4" />}
              active={currentView === "personal_settings"}
              onClick={() => handleNav("personal_settings")}
              isCollapsed={isCollapsed}
            />
          )}

          <NavItem
            label="aHelp"
            testId="sidebar-ahelp-btn"
            icon={<HelpCircle className="w-4 h-4" />}
            active={currentView === "help"}
            onClick={() => handleNav("help")}
            isCollapsed={isCollapsed}
          />

          {isCollapsed ? (
            <div className="flex flex-col items-center gap-1.5 pt-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => onLogout()}
                    className="p-2 rounded-[6px] text-rose-500 hover:bg-rose-500/10 border border-rose-500/30 transition-colors cursor-pointer"
                    aria-label="Sign Out"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">Logout ({currentUser?.name || "User"})</TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <div
              className={`mt-1.5 p-2.5 ${
                isMobileSheet
                  ? isDark
                    ? "rounded-[14px] bg-white/[0.06]"
                    : "rounded-[14px] bg-black/[0.04]"
                  : isDark
                  ? "rounded-[12px] border bg-white/[0.05] border-white/12"
                  : "rounded-[12px] border bg-black/[0.04] border-black/10"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-full border flex items-center justify-center font-semibold text-[11px] uppercase shrink-0 ${
                      isDark
                        ? "bg-white/[0.12] border-white/20 text-[#FFFFFF]"
                        : "bg-black/[0.08] border-black/15 text-[#080808]"
                    }`}
                  >
                    {currentUser?.name?.slice(0, 2) || "NK"}
                  </div>
                  <div className="min-w-0">
                    <p
                      className={`text-[12px] leading-[16px] font-medium truncate ${
                        isDark ? "text-[#FFFFFF]" : "text-[#080808]"
                      }`}
                    >
                      {currentUser?.name || "Super Admin"}
                    </p>
                    <p
                      className={`text-[11px] leading-[15px] truncate ${
                        isDark ? "text-[#FFFFFF]/65" : "text-[#080808]/65"
                      }`}
                    >
                      {currentUser?.email || "sales@avenautomation.in"}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[10px] leading-[14px] font-medium px-1.5 py-0.5 rounded-[5px] border ${
                    isDark
                      ? "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]"
                      : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                  }`}
                >
                  {currentUser?.role || "Admin"}
                </span>
              </div>

              <div className={`my-1.5 h-px ${isDark ? "bg-white/10" : "bg-black/10"}`} />

              <div className="flex flex-wrap items-center gap-1.5">
                {canManageUsers && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUserManagement();
                      if (onClose) onClose();
                    }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-1 text-[11px] font-medium rounded-[6px] border transition-colors cursor-pointer ${
                      isDark
                        ? "text-[#FFFFFF] hover:bg-white/[0.10] bg-transparent border-white/20"
                        : "text-[#080808] hover:bg-black/[0.06] bg-transparent border-black/15"
                    }`}
                    title="Manage Users & Roles"
                  >
                    <Users className="w-3 h-3" />
                    <span>Users</span>
                  </button>
                )}
                {(onOpenPersonalSecurity || onOpenChangePassword) && (
                  <button
                    type="button"
                    data-testid="sidebar-security-shortcut"
                    onClick={() => {
                      if (onOpenPersonalSecurity) {
                        onOpenPersonalSecurity();
                      } else if (onOpenChangePassword) {
                        onOpenChangePassword();
                      }
                      if (onClose) onClose();
                    }}
                    className={`flex items-center justify-center gap-1 py-1 px-2 text-[11px] font-medium rounded-[6px] border transition-colors cursor-pointer ${
                      isDark
                        ? "text-[#FFFFFF] hover:bg-white/[0.10] bg-transparent border-white/20"
                        : "text-[#080808] hover:bg-black/[0.06] bg-transparent border-black/15"
                    }`}
                    title="Personal Security & Password"
                    aria-label="Personal Security & Password"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Security</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onLogout()}
                  className={`flex items-center justify-center gap-1 py-1 px-2 text-[11px] font-medium rounded-[6px] border transition-colors cursor-pointer ${
                    isDark
                      ? "text-rose-300 hover:bg-rose-500/15 border-rose-400/35"
                      : "text-rose-700 hover:bg-rose-500/10 border-rose-500/35"
                  }`}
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

  // Interactive Mobile Swipe-to-Open (Left Edge) & Swipe-to-Close (Zero React rerenders during drag)
  const drawerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const dragXRef = useRef<number | null>(null);
  const swipeRef = useRef<{ startX: number; startY: number; startTime: number; mode: "open" | "close" | null; locked: "h" | "v" | null }>({
    startX: 0,
    startY: 0,
    startTime: 0,
    mode: null,
    locked: null,
  });

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    const ws = document.querySelector('[data-testid="workspace-scroll-container"]') as HTMLElement | null;
    const prevWsOverflow = ws ? ws.style.overflow : "";
    document.body.style.overflow = "hidden";
    if (ws) ws.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onClose) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      if (ws) ws.style.overflow = prevWsOverflow;
      window.removeEventListener("keydown", onKeyDown);
      dragXRef.current = null;
    };
  }, [isOpen, onClose]);

  const handleEdgeTouchStart = (e: React.TouchEvent) => {
    if (isOpen || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeRef.current = { startX: t.clientX, startY: t.clientY, startTime: Date.now(), mode: "open", locked: null };
  };

  const handleEdgeTouchMove = (e: React.TouchEvent) => {
    const s = swipeRef.current;
    if (s.mode !== "open" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;
    if (!s.locked) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        s.locked = "v";
        return;
      }
      if (dx > 16 && Math.abs(dx) > Math.abs(dy) * 1.8 && Math.abs(dy) < 20) {
        s.locked = "h";
      }
    }
    if (s.locked === "h" && dx > 48 && onOpen) {
      s.mode = null;
      onOpen();
    }
  };

  const handleDrawerTouchStart = (e: React.TouchEvent) => {
    if (!isOpen || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeRef.current = { startX: t.clientX, startY: t.clientY, startTime: Date.now(), mode: "close", locked: null };
  };

  const handleDrawerTouchMove = (e: React.TouchEvent) => {
    const s = swipeRef.current;
    if (s.mode !== "close" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;
    if (!s.locked) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        s.locked = "v";
        return;
      }
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        s.locked = "h";
      }
    }
    if (s.locked === "h") {
      const next = Math.min(0, dx);
      dragXRef.current = next;
      if (drawerRef.current) {
        drawerRef.current.style.transition = "none";
        drawerRef.current.style.transform = `translate3d(${next}px, 0, 0)`;
      }
      if (scrimRef.current) {
        scrimRef.current.style.opacity = String(Math.max(0.05, 1 + next / 292));
      }
    }
  };

  const handleDrawerTouchEnd = () => {
    const s = swipeRef.current;
    const curDragX = dragXRef.current;
    if (drawerRef.current) {
      drawerRef.current.style.transition = "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)";
      drawerRef.current.style.transform = "translate3d(0, 0, 0)";
    }
    if (scrimRef.current) {
      scrimRef.current.style.opacity = "1";
    }
    if (s.mode === "close" && curDragX !== null) {
      const dt = Math.max(1, Date.now() - s.startTime);
      const velocity = curDragX / dt;
      if ((curDragX < -72 || velocity < -0.35) && onClose) {
        onClose();
      }
    }
    swipeRef.current.mode = null;
    swipeRef.current.locked = null;
    dragXRef.current = null;
  };

  return (
    <TooltipProvider delayDuration={150}>
      {/* Desktop Persistent Collapsible Sidebar (Adaptive Liquid Glass Monochrome) */}
      <aside
        className={`hidden md:flex flex-col h-[100dvh] fixed left-0 top-0 z-40 select-none border-r transition-[width,background-color,color] duration-200 ease-out overflow-hidden no-print backdrop-blur-xl ${
          collapsed ? "w-[68px]" : "w-64"
        } ${
          isDark
            ? "bg-[#101013]/85 border-white/[0.09] text-[#FFFFFF]"
            : "bg-white/75 border-black/[0.08] text-[#080808]"
        }`}
      >
        {renderSidebarBody(collapsed, false)}
      </aside>

      {/* Mobile Safe In-App Left Gesture Area (Swipe Right to Open) */}
      {!isOpen && onOpen && (
        <div
          aria-hidden="true"
          data-testid="sidebar-swipe-edge"
          onTouchStart={handleEdgeTouchStart}
          onTouchMove={handleEdgeTouchMove}
          className="fixed left-0 top-14 bottom-0 w-5 z-30 md:hidden touch-pan-y"
        />
      )}

      {/* Mobile Full-Height Swipeable Frosted-Glass Drawer (Zero overlapping backdrop blur) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Primary Workspace Navigation"
        >
          <div
            ref={scrimRef}
            onClick={() => onClose && onClose()}
            className="fixed inset-0 bg-black/25 transition-opacity duration-200"
          />
          <div
            ref={drawerRef}
            data-testid="sidebar-mobile-drawer"
            onTouchStart={handleDrawerTouchStart}
            onTouchMove={handleDrawerTouchMove}
            onTouchEnd={handleDrawerTouchEnd}
            style={{ transform: "translate3d(0, 0, 0)" }}
            className={`relative z-10 w-[80vw] max-w-[292px] h-full rounded-r-[24px] border-r flex flex-col overflow-hidden shadow-[12px_0_32px_rgba(0,0,0,0.22)] will-change-transform aven-slide-in-left ${
              isDark ? "aven-glass-capsule-dark text-[#FFFFFF]" : "aven-glass-capsule-light text-[#080808]"
            }`}
          >
            {renderSidebarBody(false, true)}
          </div>
        </div>
      )}
    </TooltipProvider>
  );
}
