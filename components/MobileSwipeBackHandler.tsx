"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { isCapacitorNative, triggerHaptic } from "../lib/native-bridge";

interface MobileSwipeBackHandlerProps {
  enabled: boolean;
  canGoBack: boolean;
  onNavigateBack: () => void;
  theme: "dark" | "light";
}

function hasHorizontalScrollAncestor(el: HTMLElement | null): boolean {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const tag = cur.tagName;
    if (["INPUT", "TEXTAREA", "SELECT", "CANVAS"].includes(tag) || cur.isContentEditable) {
      return true;
    }
    if (cur.getAttribute("role") === "slider" || cur.dataset.noSwipeBack === "true") {
      return true;
    }
    const style = window.getComputedStyle(cur);
    if (
      (style.overflowX === "auto" || style.overflowX === "scroll") &&
      cur.scrollWidth > cur.clientWidth + 6 &&
      cur.scrollLeft > 2
    ) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

export default function MobileSwipeBackHandler({
  enabled,
  canGoBack,
  onNavigateBack,
  theme,
}: MobileSwipeBackHandlerProps) {
  const [dragDx, setDragDx] = useState(0);
  const startRef = useRef<{ x: number; y: number; active: boolean; locked: boolean; cancelled: boolean } | null>(null);
  const lastTriggerAtRef = useRef<number>(0);
  const hapticFiredRef = useRef<boolean>(false);

  const safeTriggerBack = () => {
    const now = Date.now();
    if (now - lastTriggerAtRef.current < 380) return;
    lastTriggerAtRef.current = now;
    void triggerHaptic("light");
    onNavigateBack();
  };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      // Strict 24px left-edge activation zone
      if (t.clientX > 24) return;
      const sel = window.getSelection()?.toString();
      if (sel && sel.length > 0) return;
      if (hasHorizontalScrollAncestor(e.target as HTMLElement | null)) return;

      hapticFiredRef.current = false;
      startRef.current = { x: t.clientX, y: t.clientY, active: true, locked: false, cancelled: false };
    };

    const onTouchMove = (e: TouchEvent) => {
      const st = startRef.current;
      if (!st || !st.active || st.cancelled || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - st.x;
      const dy = Math.abs(t.clientY - st.y);

      if (!st.locked) {
        if (dy > 18 && dy > Math.abs(dx)) {
          st.cancelled = true;
          setDragDx(0);
          return;
        }
        if (dx > 22 && dy < dx * 0.48) {
          st.locked = true;
        } else {
          return;
        }
      }

      if (dx > 0) {
        const clamped = Math.min(110, dx);
        setDragDx(clamped);
        if (clamped >= 72 && !hapticFiredRef.current) {
          hapticFiredRef.current = true;
          void triggerHaptic("light");
        }
      }
    };

    const onTouchEnd = () => {
      const st = startRef.current;
      const finalDx = dragDx;
      startRef.current = null;
      setDragDx(0);
      if (st && st.locked && !st.cancelled && finalDx >= 72) {
        safeTriggerBack();
      }
    };

    const onTouchCancel = () => {
      startRef.current = null;
      setDragDx(0);
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });

    let removeHwBack: (() => void) | null = null;
    if (isCapacitorNative()) {
      void import("@capacitor/app").then(({ App }) => {
        const listenerPromise = App.addListener("backButton", ({ canGoBack: webviewCanGoBack }) => {
          if (canGoBack || document.querySelector('[role="dialog"][aria-modal="true"]')) {
            safeTriggerBack();
          } else if (webviewCanGoBack) {
            safeTriggerBack();
          } else {
            // At root: minimize safely instead of logging user out or closing abruptly
            void App.minimizeApp().catch(() => {});
          }
        });
        removeHwBack = () => {
          void listenerPromise.then((h) => h.remove()).catch(() => {});
        };
      }).catch(() => {});
    }

    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
      removeHwBack?.();
    };
  });

  if (!enabled || dragDx <= 12) return null;

  const isDark = theme === "dark";
  const progress = Math.min(1, dragDx / 72);

  return (
    <div
      aria-hidden="true"
      data-testid="mobile-swipe-back-indicator"
      style={{
        transform: `translate3d(${Math.min(44, dragDx * 0.45)}px, -50%, 0) scale(${0.85 + progress * 0.15})`,
        opacity: Math.min(1, progress * 1.15),
      }}
      className={`md:hidden fixed left-0 top-1/2 z-[150] w-10 h-10 rounded-full border shadow-xl flex items-center justify-center pointer-events-none transition-none ${
        isDark
          ? "bg-[#121216]/90 border-white/25 text-white"
          : "bg-white/95 border-black/15 text-[#080808]"
      }`}
    >
      <ChevronLeft className="w-5 h-5" />
    </div>
  );
}
