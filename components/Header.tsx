"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Search, Moon, Sun, Menu, Clock, KeyRound, RefreshCw, X, MoreVertical, Shield, LogOut } from "lucide-react";
import { User } from "../lib/types";
import { normalizeRole } from "../lib/permissions";
import { useSystemRefresh } from "../contexts/SystemRefreshContext";
import NotificationBell from "./NotificationBell";
import { AvenGrowthEmblem } from "./SidebarGroupedNav";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

interface HeaderProps {
  title: string;
  subtitle: string;
  isHomeView?: boolean;
  theme: "dark" | "light";
  onToggleTheme: (theme: "dark" | "light") => void;
  searchTerm?: string;
  onSearchChange?: (val: string) => void;
  onOpenGlobalSearch?: () => void;
  currentUser?: User | null;
  sessionExpiresAt?: number | null;
  onOpenUserModal?: () => void;
  onOpenChangePassword?: () => void;
  onOpenPersonalSecurity?: () => void;
  onToggleMobileMenu?: () => void;
  onLogout?: () => void;
  onRefreshSystem?: () => void;
  isRefreshing?: boolean;
  canGoBack?: boolean;
  onBack?: () => void;
  onNavigateView?: (view: string) => void;
  commSessionMode?: "full" | "communication" | "meeting" | null;
  commInactivitySecondsLeft?: number | null;
  onUnlockCoreSession?: () => void;
  hideSessionTimer?: boolean;
  sessionPolicy?: "inactivity_20m" | "fixed" | "restricted" | null;
}

/**
 * Isolated 1-second session countdown pill so root Home() NEVER re-renders once per second.
 */
function SessionCountdownPill({
  sessionExpiresAt,
  commSessionMode,
  commInactivitySecondsLeft,
  isDark,
  onUnlockCoreSession,
}: {
  sessionExpiresAt?: number | null;
  commSessionMode?: "full" | "communication" | "meeting" | null;
  commInactivitySecondsLeft?: number | null;
  isDark: boolean;
  onUnlockCoreSession?: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    sessionExpiresAt ? Math.max(0, Math.floor((sessionExpiresAt - Date.now()) / 1000)) : 0
  );

  useEffect(() => {
    if (!sessionExpiresAt) return;
    const calc = () => Math.max(0, Math.floor((sessionExpiresAt - Date.now()) / 1000));
    setSecondsLeft(calc());
    const id = setInterval(() => setSecondsLeft(calc()), 1000);
    return () => clearInterval(id);
  }, [sessionExpiresAt]);

  if (!sessionExpiresAt) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-1">
          <div
            className={`flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-[6px] border text-[11px] leading-[16px] font-medium tabular-nums transition-colors ${
              commSessionMode && commSessionMode !== "full"
                ? "bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-400"
                : secondsLeft <= 300
                ? "bg-rose-500/10 border-rose-500/40 text-rose-500 dark:text-rose-400"
                : isDark
                ? "bg-[#101010] border-[#363636] text-[#B5B5B5]"
                : "bg-[#FFFFFF] border-[#DADADA] text-[#525252]"
            }`}
          >
            <Clock className={`w-3 h-3 ${secondsLeft <= 300 && (!commSessionMode || commSessionMode === "full") ? "text-rose-500" : ""}`} />
            {commSessionMode === "meeting" ? (
              <span>Meeting Mode</span>
            ) : commSessionMode === "communication" ? (
              <span>
                <span className="hidden md:inline">Comm Idle </span>
                {commInactivitySecondsLeft !== null && commInactivitySecondsLeft !== undefined
                  ? `${String(Math.floor(commInactivitySecondsLeft / 60)).padStart(2, "0")}:${String(commInactivitySecondsLeft % 60).padStart(2, "0")}`
                  : "Active"}
              </span>
            ) : (
              <span>
                <span className="hidden md:inline">Session </span>
                {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:
                {String(secondsLeft % 60).padStart(2, "0")}
              </span>
            )}
          </div>
          {commSessionMode && commSessionMode !== "full" && onUnlockCoreSession && (
            <button
              type="button"
              onClick={onUnlockCoreSession}
              className="h-[26px] px-2 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[10px] font-semibold cursor-pointer whitespace-nowrap"
            >
              Unlock ERP
            </button>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent>
        {commSessionMode && commSessionMode !== "full"
          ? "Core ERP session expired. Communication mode active (15m inactivity lock, 8h max)."
          : "Fixed Core ERP session expiry countdown"}
      </TooltipContent>
    </Tooltip>
  );
}

function getUserInitials(name?: string | null): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "AU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function Header({
  title,
  subtitle,
  isHomeView = false,
  theme,
  onToggleTheme,
  searchTerm = "",
  onSearchChange,
  onOpenGlobalSearch,
  currentUser,
  sessionExpiresAt,
  onOpenChangePassword,
  onOpenPersonalSecurity,
  onToggleMobileMenu,
  onLogout,
  onRefreshSystem,
  isRefreshing = false,
  canGoBack = false,
  onBack,
  onNavigateView,
  commSessionMode = "full",
  commInactivitySecondsLeft = null,
  onUnlockCoreSession,
  hideSessionTimer = false,
  sessionPolicy = null,
}: HeaderProps) {
  const isDark = theme === "dark";
  const headerRef = useRef<HTMLElement | null>(null);
  const sysRefresh = useSystemRefresh();
  const effectiveOnRefresh = onRefreshSystem ?? sysRefresh?.triggerSystemRefresh;
  const effectiveIsRefreshing = isRefreshing || Boolean(sysRefresh?.isRefreshing);
  const initials = getUserInitials(currentUser?.name);

  // Measure fixed header height exclusively in iOS standalone PWA mode so document content starts cleanly below it
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    if (!root.classList.contains("aven-ios-standalone")) return;
    const el = headerRef.current;
    if (!el) return;
    const updateHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) root.style.setProperty("--aven-standalone-header-h", `${h}px`);
    };
    updateHeight();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateHeight);
      ro.observe(el);
    }
    window.addEventListener("resize", updateHeight, { passive: true });
    window.addEventListener("orientationchange", updateHeight, { passive: true });
    window.addEventListener("pageshow", updateHeight, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateHeight);
      window.removeEventListener("orientationchange", updateHeight);
      window.removeEventListener("pageshow", updateHeight);
    };
  }, [isHomeView, theme]);

  // Defense-in-depth: Admin and Sales rolling inactivity sessions never show a fixed countdown pill
  const uAny = currentUser as any;
  const isRollingRoleSelf = Boolean(
    currentUser &&
      !uAny?.must_change_password &&
      !uAny?.onboarding_required &&
      (normalizeRole(currentUser.role) === "Admin" ||
        normalizeRole(currentUser.role) === "Sales" ||
        normalizeRole(uAny?.roleSlug) === "Admin" ||
        normalizeRole(uAny?.roleSlug) === "Sales")
  );
  const effectiveHideSessionTimer = Boolean(
    hideSessionTimer || sessionPolicy === "inactivity_20m" || isRollingRoleSelf
  );

  return (
    <TooltipProvider delayDuration={150}>
      <div
        data-testid="ios-standalone-statusbar-plate"
        aria-hidden="true"
        className={`aven-ios-standalone-plate pointer-events-none no-print ${
          isDark ? "bg-[#1B2026]" : "bg-[#FFFFFF]"
        }`}
      />
      <header
        ref={headerRef}
        data-testid="erp-global-header"
        className={`relative isolate shrink-0 aven-safe-header sm:px-5 md:h-[50px] md:py-0 pb-1.5 border-b ${
          isDark
            ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
            : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
        } flex items-center justify-between gap-2 sm:gap-3 z-40 no-print select-none`}
      >
        {/* LEFT SECTION */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {/* Desktop: Back & Refresh buttons */}
          <div className="hidden md:flex items-center gap-1 shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="internal-back-btn"
                  onClick={canGoBack && onBack ? onBack : undefined}
                  disabled={!canGoBack || !onBack}
                  aria-label="Back"
                  className={`inline-flex items-center justify-center min-w-[28px] min-h-[28px] p-1 rounded-[6px] transition-colors duration-150 ${
                    canGoBack && onBack
                      ? isDark
                        ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818] cursor-pointer"
                        : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5] cursor-pointer"
                      : isDark
                      ? "text-[#363636] cursor-default"
                      : "text-[#DADADA] cursor-default"
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Back</TooltipContent>
            </Tooltip>

            {effectiveOnRefresh && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-testid="quick-refresh-btn"
                    onClick={() => {
                      void effectiveOnRefresh();
                    }}
                    disabled={effectiveIsRefreshing}
                    aria-label="Quick Refresh"
                    aria-busy={effectiveIsRefreshing}
                    className={`inline-flex items-center justify-center min-w-[28px] min-h-[28px] p-1 rounded-[6px] transition-colors duration-150 disabled:opacity-60 cursor-pointer ${
                      isDark
                        ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
                        : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${effectiveIsRefreshing ? "animate-spin" : ""}`} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Quick Refresh</TooltipContent>
              </Tooltip>
            )}
          </div>

          {/* Mobile: On Home = Branded AVEN360 Emblem + Title | On internal pages = Back + Module Title */}
          {isHomeView ? (
            <div className="flex md:hidden items-center gap-2 min-w-0">
              <AvenGrowthEmblem isDark={isDark} />
              <div className="min-w-0">
                <div className="text-[14px] leading-[17px] font-semibold tracking-[-0.015em] truncate">
                  AVEN360 ERP
                </div>
                <div className="text-[10.5px] leading-[13px] text-[#525252] dark:text-[#B5B5B5] truncate">
                  Enterprise Management System
                </div>
              </div>
            </div>
          ) : (
            <div className="flex md:hidden items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-testid="mobile-internal-back-btn"
                onClick={canGoBack && onBack ? onBack : onToggleMobileMenu}
                aria-label={canGoBack ? "Back" : "Open menu"}
                className={`inline-flex items-center justify-center w-9 h-9 rounded-[8px] border shrink-0 cursor-pointer ${
                  isDark
                    ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5]"
                    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
                }`}
              >
                {canGoBack && onBack ? <ArrowLeft className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
              <div className="min-w-0">
                <div data-testid="mobile-header-title" className="text-[15px] leading-[19px] font-semibold tracking-[-0.01em] whitespace-nowrap overflow-hidden text-ellipsis">
                  {title}
                </div>
                {subtitle && (
                  <div className="text-[10.5px] leading-[13px] text-[#525252] dark:text-[#B5B5B5] truncate max-w-[52vw]">
                    {subtitle}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Desktop Brand Block */}
          <div className="min-w-0 hidden md:flex flex-col justify-center shrink-0">
            <span className={`block text-[15px] lg:text-[16px] leading-[22px] font-semibold tracking-[-0.015em] whitespace-nowrap ${isDark ? "text-[#FFFFFF]" : "text-[#080808]"}`}>
              Aven360 ERP
            </span>
            <span className={`hidden lg:block text-[11px] leading-[15px] font-normal truncate ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`}>
              Enterprise Management System
            </span>
          </div>
        </div>

        {/* RIGHT SECTION */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 shrink-0">
          {/* Global Search */}
          {(onOpenGlobalSearch || onSearchChange) && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => (onOpenGlobalSearch ? onOpenGlobalSearch() : undefined)}
                data-testid="header-global-search-btn"
                title="Global Search (Ctrl+K)"
                aria-label="Global Search"
                className={`inline-flex items-center gap-2 h-8 w-8 lg:w-auto px-0 lg:px-2.5 justify-center lg:justify-start rounded-[6px] border text-[12px] cursor-pointer shadow-[0_1px_2px_rgba(15,17,20,0.04)] ${
                  isDark
                    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] hover:bg-[#232A31]"
                    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] hover:bg-[#F4F6F8]"
                }`}
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden lg:inline max-w-[165px] truncate">
                  {searchTerm.trim() ? `Filter: ${searchTerm.trim()}` : "Search ERP & records..."}
                </span>
                <kbd className={`hidden xl:inline-flex items-center px-1.5 py-0.5 text-[10px] rounded-[5px] border font-mono ${isDark ? "border-white/15 bg-white/[0.06]" : "border-black/10 bg-black/[0.04]"}`}>
                  ⌘K
                </kbd>
              </button>
              {searchTerm.trim() && onSearchChange && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  title="Clear active record filter"
                  aria-label="Clear active record filter"
                  className={`h-7 w-7 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                    isDark
                      ? "bg-[#24242A] border-[#34343C] text-[#D8D8E0] hover:bg-[#2F2F36]"
                      : "bg-[#F5F5F7] border-[#D8D8DF] text-[#33333A] hover:bg-[#ECECF0]"
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {/* Desktop Theme Pill */}
          <div className={`hidden md:flex relative items-center ${isDark ? "bg-white/[0.06] border-white/[0.12]" : "bg-black/[0.04] border-black/[0.08]"} border rounded-full p-0.5 text-[12px] leading-[16px]`}>
            <button
              type="button"
              onClick={() => onToggleTheme("dark")}
              className={`relative z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-colors duration-150 font-medium cursor-pointer ${
                theme === "dark" ? "bg-[#FFFFFF] text-[#080808] shadow-sm" : isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF]" : "text-[#525252] hover:text-[#080808]"
              }`}
              title="Dark mode"
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme("light")}
              className={`relative z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-full transition-colors duration-150 font-medium cursor-pointer ${
                theme === "light" ? "bg-[#080808] text-[#FFFFFF] shadow-sm" : isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF]" : "text-[#525252] hover:text-[#080808]"
              }`}
              title="Light mode"
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light</span>
            </button>
          </div>

          {/* Central Notification Bell (Mobile + Desktop) */}
          {currentUser && <NotificationBell theme={theme} onNavigateView={onNavigateView} />}

          {/* Desktop Personal Security Key Icon */}
          {(onOpenPersonalSecurity || onOpenChangePassword) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="header-personal-security-btn"
                  onClick={onOpenPersonalSecurity || onOpenChangePassword}
                  className={`hidden md:inline-flex items-center justify-center p-2 rounded-[6px] border transition-colors duration-150 cursor-pointer shrink-0 ${
                    isDark
                      ? "bg-[#101010] border-[#363636] text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
                      : "bg-[#FFFFFF] border-[#DADADA] text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                  }`}
                  aria-label="Personal Account & Security Settings"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>aSettings — Personal Security &amp; Passkeys</TooltipContent>
            </Tooltip>
          )}

          {/* Desktop Session Countdown Pill (Hidden for Admin & Sales rolling inactivity policy) */}
          {!effectiveHideSessionTimer && (
            <div className="hidden md:flex">
              <SessionCountdownPill
                sessionExpiresAt={sessionExpiresAt}
                commSessionMode={commSessionMode}
                commInactivitySecondsLeft={commInactivitySecondsLeft}
                isDark={isDark}
                onUnlockCoreSession={onUnlockCoreSession}
              />
            </div>
          )}

          {/* Mobile Profile / Overflow Menu (Secondary controls tucked neatly like reference screenshot "NK" badge) */}
          {currentUser && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="mobile-profile-overflow-btn"
                  aria-label="Profile & quick settings"
                  className={`md:hidden inline-flex items-center justify-center h-8 min-w-[32px] px-1.5 rounded-full border font-semibold text-[11px] shadow-sm cursor-pointer ${
                    isDark
                      ? "bg-white text-[#080808] border-white"
                      : "bg-[#080808] text-white border-[#080808]"
                  }`}
                >
                  {isHomeView ? initials : <MoreVertical className="w-3.5 h-3.5" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <div className="px-2.5 py-1.5">
                  <p className="text-xs font-semibold truncate">{currentUser.name}</p>
                  <p className="text-[10.5px] opacity-70 truncate">{currentUser.email}</p>
                  {!effectiveHideSessionTimer && (
                    <div className="mt-1.5">
                      <SessionCountdownPill
                        sessionExpiresAt={sessionExpiresAt}
                        commSessionMode={commSessionMode}
                        commInactivitySecondsLeft={commInactivitySecondsLeft}
                        isDark={isDark}
                        onUnlockCoreSession={onUnlockCoreSession}
                      />
                    </div>
                  )}
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onToggleTheme(theme === "dark" ? "light" : "dark")}>
                  {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>Switch to {theme === "dark" ? "Platinum Light" : "Obsidian Dark"}</span>
                </DropdownMenuItem>
                {(onOpenPersonalSecurity || onOpenChangePassword) && (
                  <DropdownMenuItem
                    data-testid="mobile-menu-personal-security"
                    onClick={onOpenPersonalSecurity || onOpenChangePassword}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Personal Security &amp; Passkeys</span>
                  </DropdownMenuItem>
                )}
                {effectiveOnRefresh && (
                  <DropdownMenuItem onClick={() => void effectiveOnRefresh()}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Workspace</span>
                  </DropdownMenuItem>
                )}
                {onToggleMobileMenu && (
                  <DropdownMenuItem onClick={onToggleMobileMenu}>
                    <Shield className="w-3.5 h-3.5" />
                    <span>Open Full Navigation Menu</span>
                  </DropdownMenuItem>
                )}
                {onLogout && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={onLogout} className="text-rose-500 focus:text-rose-500">
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
    </TooltipProvider>
  );
}
