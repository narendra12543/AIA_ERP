"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Filter, X } from "lucide-react";

interface CompactFilterPopoverProps {
  activeCount: number;
  onApply?: () => void;
  onClear: () => void;
  isDark?: boolean;
  title?: string;
  testIdPrefix?: string;
  children: React.ReactNode;
}

export default function CompactFilterPopover({
  activeCount,
  onApply,
  onClear,
  isDark = false,
  title = "Filters",
  testIdPrefix = "compact-filter",
  children,
}: CompactFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 340,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mob = vw < 640;
    setIsMobile(mob);
    if (!mob && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const w = Math.min(380, vw - 24);
      let left = r.right - w;
      left = Math.max(12, Math.min(left, vw - w - 12));
      let top = r.bottom + 8;
      if (top + 340 > vh - 12) top = Math.max(12, vh - 360);
      setPos({ top, left, width: w });
    }
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onBackLayer = (e: Event) => {
      e.preventDefault();
      setOpen(false);
    };
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node | null;
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aven:back-layer", onBackLayer);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("touchstart", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aven:back-layer", onBackLayer);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("touchstart", onPointerDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid={`${testIdPrefix}-btn`}
        onClick={() => setOpen((v) => !v)}
        className={`h-8 px-2.5 sm:px-3 rounded-[8px] border inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer transition whitespace-nowrap ${
          activeCount > 0
            ? isDark
              ? "bg-white text-[#09090B] border-white"
              : "bg-[#09090B] text-white border-[#09090B]"
            : isDark
            ? "bg-white/[0.06] border-white/[0.14] text-white hover:bg-white/[0.12]"
            : "bg-white/95 border-black/[0.1] text-[#09090B] hover:bg-black/[0.04]"
        }`}
      >
        <Filter className="w-3.5 h-3.5 shrink-0" />
        <span>Filters</span>
        {activeCount > 0 && (
          <span
            data-testid={`${testIdPrefix}-count`}
            className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-semibold tabular-nums ${
              isDark ? "bg-[#09090B] text-white" : "bg-white text-[#09090B]"
            }`}
          >
            {activeCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={
              isMobile
                ? "fixed inset-0 z-[9998] bg-black/45 backdrop-blur-xs flex items-end justify-center"
                : "fixed inset-0 z-[9998] pointer-events-none"
            }
          >
            <div
              ref={panelRef}
              role="dialog"
              aria-modal={isMobile ? "true" : undefined}
              aria-label={title}
              data-testid={`${testIdPrefix}-popover`}
              style={
                isMobile
                  ? undefined
                  : {
                      position: "fixed",
                      top: pos.top,
                      left: pos.left,
                      width: pos.width,
                    }
              }
              className={`pointer-events-auto border shadow-2xl overflow-hidden flex flex-col ${
                isMobile
                  ? "w-full max-h-[82dvh] rounded-t-[18px] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]"
                  : "rounded-[14px] max-h-[75vh]"
              } ${
                isDark
                  ? "bg-[#141418] border-white/[0.16] text-white"
                  : "bg-white border-black/[0.12] text-[#09090B]"
              }`}
            >
              <div className="px-3.5 py-2.5 border-b border-current/10 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">
                  {title}{activeCount > 0 ? ` (${activeCount} active)` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close filters"
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 space-y-2.5 overflow-y-auto text-[12px]">
                {children}
              </div>

              <div className="px-3.5 py-2.5 border-t border-current/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-clear`}
                  onClick={() => {
                    onClear();
                    setOpen(false);
                  }}
                  className={`h-8 px-3 rounded-[8px] border text-[12px] font-medium cursor-pointer ${
                    isDark
                      ? "border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12]"
                      : "border-black/15 bg-white text-[#09090B] hover:bg-black/[0.04]"
                  }`}
                >
                  Clear All
                </button>
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-apply`}
                  onClick={() => {
                    onApply?.();
                    setOpen(false);
                  }}
                  className={`h-8 px-3.5 rounded-[8px] text-[12px] font-semibold cursor-pointer ${
                    isDark ? "bg-white text-[#09090B]" : "bg-[#09090B] text-white"
                  }`}
                >
                  Apply Filters
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
