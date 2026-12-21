"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical } from "lucide-react";

export interface OverflowMenuItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  hidden?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  dividerBefore?: boolean;
  testId?: string;
  confirmMessage?: string;
}

interface ActionOverflowMenuProps {
  items: OverflowMenuItem[];
  isDark?: boolean;
  label?: string;
  testId?: string;
  buttonClassName?: string;
  align?: "right" | "left";
}

export default function ActionOverflowMenu({
  items,
  isDark = false,
  label = "More actions",
  testId = "action-overflow-menu",
  buttonClassName = "",
  align = "right",
}: ActionOverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number }>({
    top: 0,
    left: 0,
    minWidth: 188,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter((item) => !item.hidden);

  useLayoutEffect(() => {
    if (!open || !btnRef.current || typeof window === "undefined") return;
    const rect = btnRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = Math.min(228, vw - 16);
    const estHeight = Math.min(340, visibleItems.length * 36 + 16);
    let left = align === "right" ? rect.right - menuWidth : rect.left;
    left = Math.max(8, Math.min(left, vw - menuWidth - 8));
    let top = rect.bottom + 6;
    if (top + estHeight > vh - 12 && rect.top - estHeight - 6 > 8) {
      top = Math.max(8, rect.top - estHeight - 6);
    }
    setPos({ top, left, minWidth: menuWidth });
  }, [open, align, visibleItems.length]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node | null;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onBackLayer = (e: Event) => {
      e.preventDefault();
      setOpen(false);
    };
    const onScrollOrResize = () => setOpen(false);

    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("touchstart", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("aven:back-layer", onBackLayer);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("touchstart", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("aven:back-layer", onBackLayer);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  if (visibleItems.length === 0) return null;

  const triggerCls =
    buttonClassName ||
    `h-8 w-8 sm:h-8 sm:w-8 min-h-[32px] min-w-[32px] rounded-[8px] border inline-flex items-center justify-center transition cursor-pointer ${
      isDark
        ? "bg-white/[0.06] border-white/[0.14] text-white hover:bg-white/[0.13]"
        : "bg-white/95 border-black/[0.1] text-[#09090B] hover:bg-black/[0.05] shadow-xs"
    }`;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={`${testId}-btn`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={triggerCls}
      >
        <MoreVertical className="w-4 h-4 shrink-0" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            data-testid={`${testId}-popover`}
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: pos.minWidth,
              zIndex: 9998,
            }}
            onClick={(e) => e.stopPropagation()}
            className={`rounded-[12px] border p-1.5 shadow-2xl max-h-[70vh] overflow-y-auto ${
              isDark
                ? "bg-[#141418] border-white/[0.16] text-white"
                : "bg-white border-black/[0.12] text-[#09090B]"
            }`}
          >
            {visibleItems.map((item, idx) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.id}>
                  {item.dividerBefore && idx > 0 && (
                    <div className="my-1 border-t border-current/10" />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    data-testid={item.testId || `${testId}-item-${item.id}`}
                    onClick={() => {
                      setOpen(false);
                      if (
                        item.confirmMessage &&
                        typeof window !== "undefined" &&
                        !window.confirm(item.confirmMessage)
                      ) {
                        return;
                      }
                      item.onClick();
                    }}
                    className={`w-full px-2.5 py-2 rounded-[8px] flex items-center gap-2 text-left text-[12.5px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      item.destructive
                        ? "text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                        : isDark
                        ? "hover:bg-white/[0.09] text-white"
                        : "hover:bg-black/[0.05] text-[#09090B]"
                    }`}
                  >
                    {Icon && <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />}
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
