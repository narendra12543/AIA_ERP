"use client";

import React from "react";
import { ArrowLeft, Search, Moon, Sun, Bell, Menu, Clock, KeyRound, Users, LogOut, RefreshCw } from "lucide-react";
import { User } from "../lib/types";
import { useSystemRefresh } from "../contexts/SystemRefreshContext";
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
  currentUser?: User | null;
  sessionSecondsLeft?: number;
  onOpenUserModal?: () => void;
  onOpenChangePassword?: () => void;
  onToggleMobileMenu?: () => void;
  onLogout?: () => void;
  onRefreshSystem?: () => void;
  isRefreshing?: boolean;
  canGoBack?: boolean;
  onBack?: () => void;
}

export default function Header({
  title,
  subtitle,
  theme,
  onToggleTheme,
  searchTerm = "",
  onSearchChange,
  currentUser,
  sessionSecondsLeft,
  onOpenUserModal,
  onOpenChangePassword,
  onToggleMobileMenu,
  onLogout,
  onRefreshSystem,
  isRefreshing = false,
  canGoBack = false,
  onBack,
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
            ? "bg-[#18181B]/95 border-[#303036] text-[#E4E4E7]"
            : "bg-[#FFFFFF]/95 border-[#E4E4E7] text-[#18181B]"
        } backdrop-blur-md flex items-center justify-between gap-1.5 sm:gap-3 z-30 no-print select-none`}
      >
        {/* Left: Mobile Hamburger + Compact Quick Actions (Back | Refresh) + Stacked Branding */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className={`inline-flex items-center justify-center min-w-[36px] min-h-[36px] -ml-1 rounded-[6px] md:hidden shrink-0 transition-colors duration-150 cursor-pointer ${
              isDark
                ? "text-[#A1A1AA] hover:bg-[#27272A] hover:text-[#E4E4E7]"
                : "text-[#52525B] hover:bg-[#EDEDF0] hover:text-[#18181B]"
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
                        ? "text-[#A1A1AA] hover:text-[#E4E4E7] hover:bg-[#27272A] cursor-pointer"
                        : "text-[#52525B] hover:text-[#18181B] hover:bg-[#EDEDF0] cursor-pointer"
                      : isDark
                      ? "text-[#38383D] cursor-default"
                      : "text-[#D4D4D8] cursor-default"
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
                    className={`inline-flex items-center justify-center min-w-[30px] min-h-[30px] md:min-w-[28px] md:min-h-[28px] p-1 rounded-[6px] transition-colors duration-150 disabled:opacity-60 cursor-pointer ${
                      isDark
                        ? "text-[#A1A1AA] hover:text-[#E4E4E7] hover:bg-[#27272A]"
                        : "text-[#52525B] hover:text-[#18181B] hover:bg-[#EDEDF0]"
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${effectiveIsRefreshing ? "animate-spin" : ""}`} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Quick Refresh</TooltipContent>
              </Tooltip>
            )}
          </div>

          <div className="min-w-0 flex flex-col justify-center">
            <span
              className={`block text-[15px] md:text-[16px] leading-[22px] font-semibold tracking-[-0.01em] truncate ${
                isDark ? "text-[#E4E4E7]" : "text-[#18181B]"
              }`}
            >
              Aven360 ERP
            </span>
            <span
              className={`hidden sm:block text-[11px] leading-[15px] font-normal truncate ${
                isDark ? "text-[#A1A1AA]" : "text-[#52525B]"
              }`}
            >
              Enterprise Management System
            </span>
          </div>
        </div>

        {/* Right: Search, Sliding Theme Toggle, Notification, Password, Session, Profile Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 shrink-0">
          {onSearchChange && (
            <div className="relative hidden md:block">
              <Search
                className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${
                  isDark ? "text-zinc-500" : "text-zinc-400"
                }`}
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search records..."
                className={`${
                  isDark
                    ? "bg-[#101012] border-[#38383D] text-[#E4E4E7] placeholder-[#71717A] focus:border-[#71717A]"
                    : "bg-[#F4F4F5] border-[#D4D4D8] text-[#18181B] placeholder-[#71717A] focus:border-[#71717A]"
                } h-[32px] border rounded-[6px] pl-8 pr-3 text-[12px] leading-[16px] font-normal w-48 lg:w-64 focus:outline-none transition-colors duration-150`}
              />
            </div>
          )}

          {/* Sliding Theme Toggle Pill */}
          <div
            className={`relative flex items-center ${
              isDark ? "bg-[#202023] border-[#303036]" : "bg-[#F4F4F5] border-[#E4E4E7]"
            } border rounded-[6px] p-0.5 text-[12px] leading-[16px]`}
          >
            <button
              type="button"
              onClick={() => onToggleTheme("dark")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-[5px] transition-colors duration-150 font-medium cursor-pointer ${
                theme === "dark"
                  ? "bg-[#27272A] text-[#E4E4E7]"
                  : isDark
                  ? "text-[#A1A1AA] hover:text-[#E4E4E7]"
                  : "text-[#52525B] hover:text-[#18181B]"
              }`}
              title="Dark mode"
            >
              <Moon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dark</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme("light")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-[5px] transition-colors duration-150 font-medium cursor-pointer ${
                theme === "light"
                  ? "bg-[#FFFFFF] text-[#18181B] shadow-sm"
                  : isDark
                  ? "text-[#A1A1AA] hover:text-[#E4E4E7]"
                  : "text-[#52525B] hover:text-[#18181B]"
              }`}
              title="Light mode"
            >
              <Sun className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Light</span>
            </button>
          </div>

          {/* Notification Bell */}
          {/* <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`relative p-2 rounded-lg transition-colors duration-150 hidden sm:inline-flex cursor-pointer ${
                  isDark ? "text-zinc-400 hover:text-white hover:bg-zinc-900" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                }`}
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-500" />
              </button>
            </TooltipTrigger>
            <TooltipContent>System Alerts Active</TooltipContent>
          </Tooltip> */}

          {/* Voluntary Password Change */}
          {onOpenChangePassword && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onOpenChangePassword}
                  className={`hidden sm:inline-flex p-2 rounded-lg border transition-colors duration-150 cursor-pointer ${
                    isDark
                      ? "bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-800"
                      : "bg-zinc-100 border-zinc-200 text-zinc-700 hover:text-black hover:bg-zinc-200"
                  }`}
                  aria-label="Change Password"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Change Password</TooltipContent>
            </Tooltip>
          )}

          {/* Session Countdown Timer */}
          {sessionSecondsLeft !== undefined && (
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className={`flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-[6px] border text-[11px] leading-[16px] font-medium tabular-nums transition-colors ${
                    sessionSecondsLeft <= 300
                      ? "bg-rose-500/10 border-rose-500/40 text-rose-500 dark:text-rose-400"
                      : isDark
                      ? "bg-[#202023] border-[#303036] text-[#A1A1AA]"
                      : "bg-[#F4F4F5] border-[#E4E4E7] text-[#52525B]"
                  }`}
                >
                  <Clock className={`w-3 h-3 ${sessionSecondsLeft <= 300 ? "text-rose-500" : ""}`} />
                  <span>
                    <span className="hidden md:inline">Session </span>
                    {String(Math.floor(sessionSecondsLeft / 60)).padStart(2, "0")}:
                    {String(sessionSecondsLeft % 60).padStart(2, "0")}
                  </span>
                </div>
              </TooltipTrigger>
              <TooltipContent>Fixed session expiry countdown</TooltipContent>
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
