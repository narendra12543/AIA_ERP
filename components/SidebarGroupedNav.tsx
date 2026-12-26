"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  BarChart3,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Compass,
  Factory,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Mail,
  Megaphone,
  MessagesSquare,
  Receipt,
  Shield,
  ShoppingCart,
  Truck,
  Users,
  UsersRound,
  Video,
  Wallet,
  Warehouse,
  Wrench,
} from "lucide-react";
import type { NavigableAppView } from "../lib/permissions";
import type { NavRegistryGroup, NavRegistryItem } from "../lib/navigation-registry";

export function AvenGrowthEmblem({ isDark }: { isDark: boolean }) {
  return (
    <div
      className={`w-7 h-7 rounded-[9px] border flex items-center justify-center shrink-0 ${
        isDark
          ? "bg-[#1E1E24] text-[#FFFFFF] border-[#383842]"
          : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
      }`}
      aria-hidden="true"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        shapeRendering="geometricPrecision"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M4 17.5L10.5 11L14.5 14.5L20 7.5"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 7.5H20V12"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M4 20.5H20"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.55"
        />
      </svg>
    </div>
  );
}

export function renderNavIcon(iconKey: NavRegistryItem["iconKey"], className = "w-4 h-4") {
  switch (iconKey) {
    case "home":
      return <LayoutDashboard className={className} />;
    case "crm":
      return <UsersRound className={className} />;
    case "aleads":
      return <Compass className={className} />;
    case "quote":
      return <FileText className={className} />;
    case "marketing":
      return <Megaphone className={className} />;
    case "projects":
      return <FolderKanban className={className} />;
    case "purchase":
      return <ShoppingCart className={className} />;
    case "store":
      return <Warehouse className={className} />;
    case "manufacture":
      return <Factory className={className} />;
    case "service":
      return <Wrench className={className} />;
    case "challan":
      return <Truck className={className} />;
    case "finance":
      return <Wallet className={className} />;
    case "expense":
      return <Receipt className={className} />;
    case "people":
      return <Users className={className} />;
    case "connect":
      return <MessagesSquare className={className} />;
    case "mail":
      return <Mail className={className} />;
    case "meetings":
      return <Video className={className} />;
    case "calendar":
      return <Calendar className={className} />;
    case "tasks":
      return <CheckSquare className={className} />;
    case "admin":
      return <Shield className={className} />;
    case "approvals":
      return <CheckCircle2 className={className} />;
    case "reports":
      return <BarChart3 className={className} />;
    case "health":
      return <Activity className={className} />;
    default:
      return <LayoutDashboard className={className} />;
  }
}

interface SidebarGroupedNavProps {
  groups: NavRegistryGroup[];
  currentView: NavigableAppView;
  activeSubTarget?: string;
  isCollapsed: boolean;
  isMobileSheet: boolean;
  isDark: boolean;
  pendingApprovalCount?: number;
  onSelectItem: (item: NavRegistryItem) => void;
}

export default function SidebarGroupedNav({
  groups,
  currentView,
  activeSubTarget,
  isCollapsed,
  isMobileSheet,
  isDark,
  pendingApprovalCount = 0,
  onSelectItem,
}: SidebarGroupedNavProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [flyoutGroupId, setFlyoutGroupId] = useState<string | null>(null);
  const [flyoutTop, setFlyoutTop] = useState<number>(72);
  const [flyoutFocusIdx, setFlyoutFocusIdx] = useState<number>(0);
  const flyoutRef = useRef<HTMLDivElement>(null);

  const isItemActive = (item: NavRegistryItem) => {
    if (item.view !== currentView) return false;
    if (item.subTarget) return item.subTarget === activeSubTarget;
    return !activeSubTarget;
  };

  useEffect(() => {
    const activeGroup = groups.find((g) => g.items.some((i) => isItemActive(i)));
    if (activeGroup) {
      setExpandedGroups((prev) =>
        prev[activeGroup.id] ? prev : { ...prev, [activeGroup.id]: true }
      );
    }
  }, [currentView, activeSubTarget, groups]);

  useEffect(() => {
    if (!flyoutGroupId) return;
    const onDocDown = (e: MouseEvent) => {
      if (flyoutRef.current && !flyoutRef.current.contains(e.target as Node)) {
        setFlyoutGroupId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const grp = groups.find((g) => g.id === flyoutGroupId);
      if (e.key === "Escape") {
        e.preventDefault();
        setFlyoutGroupId(null);
      } else if (grp && grp.items.length > 0 && e.key === "ArrowDown") {
        e.preventDefault();
        setFlyoutFocusIdx((p) => (p + 1) % grp.items.length);
      } else if (grp && grp.items.length > 0 && e.key === "ArrowUp") {
        e.preventDefault();
        setFlyoutFocusIdx((p) => (p - 1 + grp.items.length) % grp.items.length);
      } else if (grp && e.key === "Enter") {
        const target = grp.items[flyoutFocusIdx];
        if (target) {
          e.preventDefault();
          setFlyoutGroupId(null);
          onSelectItem(target);
        }
      }
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [flyoutGroupId, flyoutFocusIdx, groups, onSelectItem]);

  useEffect(() => {
    if (!isCollapsed) setFlyoutGroupId(null);
  }, [isCollapsed]);

  const activeFlyoutGroup =
    isCollapsed && !isMobileSheet
      ? groups.find((g) => g.id === flyoutGroupId) || null
      : null;

  return (
    <div className="space-y-1.5 relative">
      {groups.map((group) => {
        const isSingle = group.items.length === 1;
        const singleItem = group.items[0];
        const groupHasActive = group.items.some((i) => isItemActive(i));
        const hasPendingApprovals =
          pendingApprovalCount > 0 && group.items.some((i) => i.showBadgeCount);

        if (isCollapsed && !isMobileSheet) {
          return (
            <div key={group.id} className="relative">
              <button
                type="button"
                data-testid={isSingle ? singleItem.testId : `sidebar-group-${group.id}`}
                title={isSingle ? singleItem.label : group.label}
                aria-label={isSingle ? singleItem.label : `${group.label} workspaces`}
                aria-expanded={!isSingle ? flyoutGroupId === group.id : undefined}
                onClick={(e) => {
                  if (isSingle) {
                    setFlyoutGroupId(null);
                    onSelectItem(singleItem);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const estimatedHeight = Math.min(360, 56 + group.items.length * 46);
                  const maxTop =
                    typeof window !== "undefined"
                      ? Math.max(12, window.innerHeight - estimatedHeight - 12)
                      : 120;
                  setFlyoutTop(Math.max(12, Math.min(rect.top, maxTop)));
                  setFlyoutFocusIdx(0);
                  setFlyoutGroupId((prev) => (prev === group.id ? null : group.id));
                }}
                className={`relative w-full h-9 rounded-[8px] flex items-center justify-center transition-all cursor-pointer border ${
                  groupHasActive
                    ? isDark
                      ? "bg-[#E7EDF2] text-[#111418] border-[#E7EDF2] shadow-sm"
                      : "bg-[#080808] text-[#FFFFFF] border-[#080808] shadow-sm"
                    : flyoutGroupId === group.id
                    ? isDark
                      ? "bg-white/[0.14] text-white border-white/25"
                      : "bg-[#ECEFF3] text-[#080808] border-[#AAB1BA]"
                    : isDark
                    ? "text-[#D4D4DC] border-transparent hover:bg-white/[0.08]"
                    : "text-[#17191C] border-transparent hover:bg-[#F1F3F6]"
                }`}
              >
                {renderNavIcon(isSingle ? singleItem.iconKey : group.iconKey, "w-[17px] h-[17px]")}
                {hasPendingApprovals && (
                  <span
                    className={`absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${
                      groupHasActive
                        ? isDark
                          ? "bg-[#080808] text-white"
                          : "bg-white text-[#080808]"
                        : isDark
                        ? "bg-white text-[#080808]"
                        : "bg-[#080808] text-white"
                    }`}
                  >
                    {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
                  </span>
                )}
              </button>
            </div>
          );
        }

        if (isSingle) {
          const active = isItemActive(singleItem);
          return (
            <button
              key={group.id}
              type="button"
              data-testid={singleItem.testId}
              onClick={() => onSelectItem(singleItem)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 ${
                isMobileSheet ? "py-2 text-[13px]" : "py-1.5 text-[12.5px]"
              } rounded-[6px] font-medium transition-all cursor-pointer border ${
                active
                  ? isDark
                    ? "bg-[#E7EDF2] text-[#111418] border-[#E7EDF2]"
                    : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                  : isDark
                  ? "text-[#E5E5EB] border-transparent hover:bg-white/[0.08]"
                  : "text-[#17191C] border-transparent hover:bg-[#F1F3F6]"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {renderNavIcon(singleItem.iconKey, "w-4 h-4 shrink-0")}
                <span className="truncate">{singleItem.label}</span>
              </span>
              {singleItem.showBadgeCount && pendingApprovalCount > 0 && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                    active
                      ? isDark
                        ? "bg-[#080808] text-white"
                        : "bg-white text-[#080808]"
                      : isDark
                      ? "bg-white text-[#080808]"
                      : "bg-[#080808] text-white"
                  }`}
                >
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          );
        }

        const isOpen = expandedGroups[group.id] ?? groupHasActive;

        return (
          <div key={group.id} className="space-y-0.5">
            <button
              type="button"
              data-testid={`sidebar-group-${group.id}`}
              aria-expanded={isOpen}
              onClick={() =>
                setExpandedGroups((prev) => ({ ...prev, [group.id]: !isOpen }))
              }
              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-[9px] text-[10.5px] font-semibold uppercase tracking-[0.07em] transition-colors cursor-pointer ${
                groupHasActive
                  ? isDark
                    ? "text-white"
                    : "text-[#080808]"
                  : isDark
                  ? "text-[#A0A0AC] hover:text-white"
                  : "text-[#555562] hover:text-[#080808]"
              }`}
            >
              <span className="flex items-center gap-1.5">
                {group.label}
                {hasPendingApprovals && (
                  <span
                    className={`text-[9.5px] font-bold px-1.5 py-0 rounded-full ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    {pendingApprovalCount}
                  </span>
                )}
              </span>
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 opacity-60" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 opacity-60" />
              )}
            </button>

            {isOpen && (
              <div className="space-y-0.5 pl-1">
                {group.items.map((item) => {
                  const active = isItemActive(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={item.testId}
                      onClick={() => onSelectItem(item)}
                      className={`w-full flex items-center justify-between gap-2.5 px-2.5 ${
                        isMobileSheet ? "py-2.5 text-[13.5px]" : "py-1.5 text-[12.5px]"
                      } rounded-[9px] font-medium transition-all cursor-pointer border ${
                        active
                          ? isDark
                            ? "bg-white text-[#080808] border-white"
                            : "bg-[#080808] text-white border-[#080808]"
                          : isDark
                          ? "text-[#DFDFE6] border-transparent hover:bg-white/[0.08]"
                          : "text-[#1E1E24] border-transparent hover:bg-black/[0.05]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        {renderNavIcon(item.iconKey, "w-4 h-4 shrink-0")}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.showBadgeCount && pendingApprovalCount > 0 && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                            active
                              ? isDark
                                ? "bg-[#080808] text-white"
                                : "bg-white text-[#080808]"
                              : isDark
                              ? "bg-white text-[#080808]"
                              : "bg-[#080808] text-white"
                          }`}
                        >
                          {pendingApprovalCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {activeFlyoutGroup &&
        typeof document !== "undefined" &&
        createPortal(
        <div
          ref={flyoutRef}
          role="menu"
          aria-label={`${activeFlyoutGroup.label} workspaces`}
          style={{ top: `${flyoutTop}px`, left: "76px" }}
          className={`fixed z-[120] w-[248px] max-h-[calc(100vh-24px)] overflow-y-auto rounded-[8px] border p-2 shadow-2xl ${
            isDark
              ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
              : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
          }`}
        >
          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] opacity-55">
            {activeFlyoutGroup.label}
          </div>
          <div className="space-y-0.5">
            {activeFlyoutGroup.items.map((item, idx) => {
              const active = isItemActive(item);
              const focused = idx === flyoutFocusIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid={item.testId ? `${item.testId}-flyout` : undefined}
                  onClick={() => {
                    setFlyoutGroupId(null);
                    onSelectItem(item);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[9px] text-left transition-all cursor-pointer ${
                    active
                      ? isDark
                        ? "bg-white text-[#080808]"
                        : "bg-[#080808] text-white"
                      : focused
                      ? isDark
                        ? "bg-white/12"
                        : "bg-black/8"
                      : isDark
                      ? "hover:bg-white/[0.08]"
                      : "hover:bg-black/[0.05]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {renderNavIcon(item.iconKey, "w-4 h-4 shrink-0")}
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium truncate">{item.label}</div>
                      <div
                        className={`text-[10.5px] truncate ${
                          active ? "opacity-75" : "opacity-55"
                        }`}
                      >
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  {item.showBadgeCount && pendingApprovalCount > 0 && (
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                        active
                          ? isDark
                            ? "bg-[#080808] text-white"
                            : "bg-white text-[#080808]"
                          : isDark
                          ? "bg-white text-[#080808]"
                          : "bg-[#080808] text-white"
                      }`}
                    >
                      {pendingApprovalCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
