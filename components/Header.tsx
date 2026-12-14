"use client";

import React from "react";
import { ArrowLeft, Search, Moon, Sun, Menu, Clock, KeyRound, RefreshCw, X } from "lucide-react";
import { User } from "../lib/types";
import { useSystemRefresh } from "../contexts/SystemRefreshContext";
import NotificationBell from "./NotificationBell";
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
  theme: "dark" | "light";
  onToggleTheme: (theme: "dark" | "light") => void;
  searchTerm?: string;
  onSearchChange?: (val: string) => void;
  onOpenGlobalSearch?: () => void;
  currentUser?: User | null;
  sessionSecondsLeft?: number;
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
}

export default function Header({
  title,
  subtitle,
  theme,
  onToggleTheme,
  searchTerm = "",
  onSearchChange,
  onOpenGlobalSearch,
  currentUser,
  sessionSecondsLeft,
  onOpenUserModal,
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
}: HeaderProps) {
  const isDark = theme === "dark";
  const sysRefresh = useSystemRefresh();
  const effectiveOnRefresh = onRefreshSystem ?? sysRefresh?.triggerSystemRefresh;
  const effectiveIsRefreshing = isRefreshing || Boolean(sysRefresh?.isRefreshing);

  return (
    <TooltipProvider delayDuration={150}>
      <header
        className={`shrink-0 px-2.5 sm:px-6 py-1.5 border-b ${
          isDark
            ? "bg-[#101013]/78 border-white/[0.08] text-[#FFFFFF]"
            : "bg-white/75 border-black/[0.07] text-[#080808]"
        } backdrop-blur-xl flex items-center justify-between gap-1.5 sm:gap-3 z-30 no-print select-none`}
      >
        {/* Left: Mobile Hamburger + Compact Quick Actions (Back | Refresh) + Stacked Branding */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className={`inline-flex items-center justify-center min-w-[36px] min-h-[36px] -ml-1 rounded-[6px] md:hidden shrink-0 transition-colors duration-150 cursor-pointer ${
              isDark
                ? "text-[#B5B5B5] hover:bg-[#181818] hover:text-[#FFFFFF]"
                : "text-[#525252] hover:bg-[#F5F5F5] hover:text-[#080808]"
            }`}
            aria-label="Toggle navigation drawer"
            title="Open menu"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="internal-back-btn"
                  onClick={canGoBack && onBack ? onBack : undefined}
                  disabled={!canGoBack || !onBack}
                  aria-label="Back"
                  className={`inline-flex items-center justify-center min-w-[30px] min-h-[30px] md:min-w-[28px] md:min-h-[28px] p-1 rounded-[6px] transition-colors duration-150 ${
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
                    className={`hidden min-[360px]:inline-flex items-center justify-center min-w-[30px] min-h-[30px] md:min-w-[28px] md:min-h-[28px] p-1 rounded-[6px] transition-colors duration-150 disabled:opacity-60 cursor-pointer ${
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

          <div className="min-w-0 hidden min-[375px]:flex flex-col justify-center">
            <span
              className={`block text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em] truncate ${
                isDark ? "text-[#FFFFFF]" : "text-[#080808]"
              }`}
            >
              Aven360 ERP
            </span>
            <span
              className={`hidden lg:block text-[11px] leading-[15px] font-normal truncate ${
                isDark ? "text-[#B5B5B5]" : "text-[#525252]"
              }`}
            >
              Enterprise Management System
            </span>
          </div>
        </div>

        {/* Right: Unified Global Search, Sliding Theme Toggle, Password, Session, Profile Menu */}
        <div className="flex items-center gap-1 sm:gap-2.5 lg:gap-3 shrink-0">
          {(onOpenGlobalSearch || onSearchChange) && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => (onOpenGlobalSearch ? onOpenGlobalSearch() : undefined)}
                data-testid="header-global-search-btn"
                title="Global Search (Ctrl+K)"
                aria-label="Global Search"
                className={`inline-flex items-center gap-2 h-8 w-8 md:w-auto px-0 md:px-3 justify-center md:justify-start rounded-full md:rounded-[10px] border text-[12px] transition-all cursor-pointer ${
                  isDark
                    ? "bg-white/[0.06] border-white/15 text-[#D8D8E0] hover:bg-white/[0.12]"
                    : "bg-white/75 border-black/10 text-[#33333A] hover:bg-black/[0.05]"
                }`}
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline max-w-[160px] truncate">
                  {searchTerm.trim() ? `Filter: ${searchTerm.trim()}` : "Search ERP & records..."}
                </span>
                <kbd
                  className={`hidden xl:inline-flex items-center px-1.5 py-0.5 text-[10px] rounded-[5px] border font-mono ${
                    isDark ? "border-white/15 bg-white/[0.06]" : "border-black/10 bg-black/[0.04]"
                  }`}
                >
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
                      ? "bg-white/[0.06] border-white/15 text-[#D8D8E0] hover:bg-white/[0.12]"
                      : "bg-white/80 border-black/10 text-[#33333A] hover:bg-black/[0.05]"
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {/* Sliding Theme Toggle Pill */}
          <div
            className={`relative flex items-center ${
              isDark ? "bg-white/[0.06] border-white/[0.12]" : "bg-black/[0.04] border-black/[0.08]"
            } border rounded-full p-0.5 text-[12px] leading-[16px]`}
          >
            <button
              type="button"
              onClick={() => onToggleTheme("dark")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full transition-colors duration-150 font-medium cursor-pointer ${
                theme === "dark"
                  ? "bg-[#FFFFFF] text-[#080808] shadow-sm"
                  : isDark
                  ? "text-[#B5B5B5] hover:text-[#FFFFFF]"
                  : "text-[#525252] hover:text-[#080808]"
              }`}
              title="Dark mode"
            >
              <Moon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dark</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme("light")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full transition-colors duration-150 font-medium cursor-pointer ${
                theme === "light"
                  ? "bg-[#080808] text-[#FFFFFF] shadow-sm"
                  : isDark
                  ? "text-[#B5B5B5] hover:text-[#FFFFFF]"
                  : "text-[#525252] hover:text-[#080808]"
              }`}
              title="Light mode"
            >
              <Sun className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Light</span>
            </button>
          </div>

          {/* Central Notification Centre Bell */}
          {currentUser && <NotificationBell theme={theme} onNavigateView={onNavigateView} />}

          {/* Personal Security & Passkeys (All Authenticated Roles) */}
          {(onOpenPersonalSecurity || onOpenChangePassword) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="header-personal-security-btn"
                  onClick={onOpenPersonalSecurity || onOpenChangePassword}
                  className={`inline-flex items-center justify-center p-1.5 sm:p-2 rounded-[6px] border transition-colors duration-150 cursor-pointer shrink-0 ${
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

          {/* Session Countdown Timer (Core Fixed or Adaptive Communication Mode) */}
          {sessionSecondsLeft !== undefined && (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex items-center gap-1">
                  <div
                    className={`flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-[6px] border text-[11px] leading-[16px] font-medium tabular-nums transition-colors ${
                      commSessionMode && commSessionMode !== "full"
                        ? "bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-400"
                        : sessionSecondsLeft <= 300
                        ? "bg-rose-500/10 border-rose-500/40 text-rose-500 dark:text-rose-400"
                        : isDark
                        ? "bg-[#101010] border-[#363636] text-[#B5B5B5]"
                        : "bg-[#FFFFFF] border-[#DADADA] text-[#525252]"
                    }`}
                  >
                    <Clock className={`w-3 h-3 ${sessionSecondsLeft <= 300 && (!commSessionMode || commSessionMode === "full") ? "text-rose-500" : ""}`} />
                    {commSessionMode === "meeting" ? (
                      <span>Meeting Mode</span>
                    ) : commSessionMode === "communication" ? (
                      <span>
                        <span className="hidden md:inline">Comm Idle </span>
                        {commInactivitySecondsLeft !== null
                          ? `${String(Math.floor(commInactivitySecondsLeft / 60)).padStart(2, "0")}:${String(commInactivitySecondsLeft % 60).padStart(2, "0")}`
                          : "Active"}
                      </span>
                    ) : (
                      <span>
                        <span className="hidden md:inline">Session </span>
                        {String(Math.floor(sessionSecondsLeft / 60)).padStart(2, "0")}:
                        {String(sessionSecondsLeft % 60).padStart(2, "0")}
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
          )}

          {/* User Profile Dropdown */}
          {/* <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={`flex items-center gap-1.5 sm:gap-2 p-1 pl-1.5 sm:pl-2 rounded-lg border transition-all duration-150 active:scale-95 cursor-pointer ${
                  isDark
                    ? "bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-200"
                    : "bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-800"
                }`}
                aria-label="Account menu"
              >
                <div
                  className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full border flex items-center justify-center font-medium text-[10px] sm:text-xs ${
                    isDark ? "bg-zinc-800 border-zinc-700 text-white" : "bg-white border-zinc-300 text-zinc-900"
                  }`}
                >
                  {currentUser?.name ? currentUser.name.slice(0, 2).toUpperCase() : "NK"}
                </div>
                <span className="text-xs font-semibold pr-1 hidden sm:inline">
                  {currentUser?.role || "Admin"}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <div className="px-2.5 py-1.5">
                <p className="text-xs font-medium truncate">{currentUser?.name || "AVEN User"}</p>
                <p className="text-[10px] text-zinc-400 truncate">{currentUser?.email || ""}</p>
              </div>
              <DropdownMenuSeparator />
              {onOpenUserModal && (currentUser?.role || "").toUpperCase() === "ADMIN" && (
                <DropdownMenuItem onClick={onOpenUserModal}>
                  <Users className="w-3.5 h-3.5" />
                  <span>Manage Users &amp; Roles</span>
                </DropdownMenuItem>
              )}
              {onOpenChangePassword && (
                <DropdownMenuItem onClick={onOpenChangePassword}>
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Change Password</span>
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
          </DropdownMenu> */}
        </div>
      </header>
    </TooltipProvider>
  );
}
