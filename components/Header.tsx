"use client";

import React from "react";
import { Search, Moon, Sun, Bell, Menu, Clock, KeyRound, Users, LogOut, RefreshCw } from "lucide-react";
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
}: HeaderProps) {
  const isDark = theme === "dark";
  const sysRefresh = useSystemRefresh();
  const effectiveOnRefresh = onRefreshSystem ?? sysRefresh?.triggerSystemRefresh;
  const effectiveIsRefreshing = isRefreshing || Boolean(sysRefresh?.isRefreshing);

  return (
    <TooltipProvider delayDuration={150}>
      <header
        className={`h-14 px-4 sm:px-6 border-b ${
          isDark
            ? "bg-[#0C0C0C]/95 border-[#262626] text-[#FAFAFA]"
            : "bg-[#FFFFFF]/95 border-[#E5E5E5] text-[#171717]"
        } backdrop-blur-md flex items-center justify-between gap-3 sticky top-0 z-30 no-print select-none`}
      >
        {/* Left: Mobile Hamburger + Active Module Title */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className={`p-2 -ml-1 rounded-md md:hidden transition-colors duration-150 cursor-pointer ${
              isDark
                ? "text-[#A3A3A3] hover:bg-[#262626] hover:text-[#FAFAFA]"
                : "text-[#737373] hover:bg-[#F5F5F5] hover:text-[#171717]"
            }`}
            aria-label="Toggle navigation drawer"
            title="Open menu"
          >
            <Menu className="w-4 h-4" />
          </button>
          <div className="min-w-0 truncate">
            <span
              data-testid="header-module-title"
              className={`block text-[15px] sm:text-base font-semibold tracking-tight leading-tight truncate ${
                isDark ? "text-[#FAFAFA]" : "text-[#171717]"
              }`}
            >
              {title || "Aven360 ERP"}
            </span>
            <span
              data-testid="header-module-subtitle"
              className={`block text-[11px] font-normal leading-tight truncate ${
                isDark ? "text-[#A3A3A3]" : "text-[#737373]"
              }`}
            >
              {subtitle || "Enterprise Management System"}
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
                    ? "bg-[#171717] border-[#404040] text-[#FAFAFA] placeholder-[#A3A3A3] focus:border-[#FAFAFA]"
                    : "bg-[#FAFAFA] border-[#D4D4D4] text-[#171717] placeholder-[#737373] focus:border-[#171717]"
                } border rounded-lg pl-8 pr-3 py-1.5 text-xs w-48 lg:w-64 focus:outline-none transition-colors duration-150`}
              />
            </div>
          )}

          {/* Sliding Theme Toggle Pill */}
          <div
            className={`relative flex items-center ${
              isDark ? "bg-[#171717] border-[#262626]" : "bg-[#F5F5F5] border-[#E5E5E5]"
            } border rounded-full p-0.5 text-xs`}
          >
            <button
              type="button"
              onClick={() => onToggleTheme("dark")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-full transition-all duration-200 font-medium cursor-pointer ${
                theme === "dark"
                  ? "bg-[#FAFAFA] text-[#171717] font-semibold shadow-sm"
                  : isDark
                  ? "text-[#A3A3A3] hover:text-[#FAFAFA]"
                  : "text-[#737373] hover:text-[#171717]"
              }`}
              title="Dark mode"
            >
              <Moon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dark</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme("light")}
              className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-full transition-all duration-200 font-medium cursor-pointer ${
                theme === "light"
                  ? "bg-[#171717] text-[#FFFFFF] font-semibold shadow-sm"
                  : isDark
                  ? "text-[#A3A3A3] hover:text-[#FAFAFA]"
                  : "text-[#737373] hover:text-[#171717]"
              }`}
              title="Light mode"
            >
              <Sun className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Light</span>
            </button>
          </div>

          {/* Global End-to-End Refresh System Button */}
          {effectiveOnRefresh && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    void effectiveOnRefresh();
                  }}
                  disabled={effectiveIsRefreshing}
                  aria-label="Refresh System"
                  aria-busy={effectiveIsRefreshing}
                  className={`inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-500/60 disabled:opacity-60 cursor-pointer shrink-0 ${
                    isDark
                      ? "bg-[#171717] border-[#262626] text-[#FAFAFA] hover:bg-[#262626]"
                      : "bg-[#FFFFFF] border-[#E5E5E5] text-[#171717] hover:bg-[#F5F5F5]"
                  }`}
                >
                  <RefreshCw className={`w-[18px] h-[18px] ${effectiveIsRefreshing ? "animate-spin" : ""}`} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Refresh System</TooltipContent>
            </Tooltip>
          )}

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
                  className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full border text-[10px] sm:text-[11px] font-mono font-semibold transition-colors ${
                    sessionSecondsLeft <= 300
                      ? "bg-rose-500/10 border-rose-500/40 text-rose-400 animate-pulse"
                      : isDark
                      ? "bg-zinc-900 border-zinc-800 text-zinc-300"
                      : "bg-zinc-100 border-zinc-200 text-zinc-700"
                  }`}
                >
                  <Clock className={`w-3 h-3 ${sessionSecondsLeft <= 300 ? "text-rose-400" : "text-amber-400"}`} />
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
                  className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full border flex items-center justify-center font-bold text-[10px] sm:text-xs ${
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
                <p className="text-xs font-bold truncate">{currentUser?.name || "AVEN User"}</p>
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
