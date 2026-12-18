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

function hasHorizontalScrollAncestor(el: EventTarget | null): boolean {
  let cur: HTMLElement | null =
    el instanceof HTMLElement ? el : el instanceof Node ? el.parentElement : null;
  while (cur && cur !== document.body && cur instanceof HTMLElement) {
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
      cur.scrollWidth > cur.clientWidth + 6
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
  const dragDxRef = useRef(0);
  const onNavigateBackRef = useRef(onNavigateBack);
  onNavigateBackRef.current = onNavigateBack;
  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;

  const startRef = useRef<{ x: number; y: number; active: boolean; locked: boolean; cancelled: boolean } | null>(null);
  const lastTriggerAtRef = useRef<number>(0);
  const hapticFiredRef = useRef<boolean>(false);

  const safeTriggerBack = () => {
    const now = Date.now();
    if (now - lastTriggerAtRef.current < 420) return;
    lastTriggerAtRef.current = now;
    void triggerHaptic("light");
    onNavigateBackRef.current();
  };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      // Strict 24px left-edge activation zone — dedicated exclusively to Back Navigation (never sidebar open)
      if (t.clientX > 24) return;
      const sel = window.getSelection()?.toString();
      if (sel && sel.length > 0) return;
      if (hasHorizontalScrollAncestor(e.target as HTMLElement | null)) return;

      hapticFiredRef.current = false;
      dragDxRef.current = 0;
      startRef.current = { x: t.clientX, y: t.clientY, active: true, locked: false, cancelled: false };
    };

    const onTouchMove = (e: TouchEvent) => {
      const st = startRef.current;
      if (!st || !st.active || st.cancelled || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - st.x;
      const dy = Math.abs(t.clientY - st.y);

      if (!st.locked) {
        if (dy > 16 && dy > Math.abs(dx)) {
          st.cancelled = true;
          dragDxRef.current = 0;
          setDragDx(0);
          return;
        }
        if (dx > 20 && dy < dx * 0.45) {
          st.locked = true;
        } else {
          return;
        }
      }

      if (dx > 0) {
        const clamped = Math.min(110, dx);
        dragDxRef.current = clamped;
        setDragDx(clamped);
        if (clamped >= 72 && !hapticFiredRef.current) {
          hapticFiredRef.current = true;
          void triggerHaptic("light");
        }
      }
    };

    const onTouchEnd = () => {
      const st = startRef.current;
      const finalDx = dragDxRef.current;
      startRef.current = null;
      dragDxRef.current = 0;
      setDragDx(0);
      if (st && st.locked && !st.cancelled && finalDx >= 72) {
        safeTriggerBack();
      }
    };

    const onTouchCancel = () => {
      startRef.current = null;
      dragDxRef.current = 0;
      setDragDx(0);
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });

    let removeHwBack: (() => void) | null = null;
    if (isCapacitorNative()) {
      void import("@capacitor/app")
        .then(({ App }) => {
          const listenerPromise = App.addListener("backButton", ({ canGoBack: webviewCanGoBack }) => {
            if (canGoBackRef.current || document.querySelector('[role="dialog"][aria-modal="true"]')) {
              safeTriggerBack();
            } else if (webviewCanGoBack) {
              safeTriggerBack();
            } else {
              void App.minimizeApp().catch(() => {});
            }
          });
          removeHwBack = () => {
            void listenerPromise.then((h) => h.remove()).catch(() => {});
          };
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
      removeHwBack?.();
    };
  }, [enabled]);

  if (!enabled || dragDx <= 12) return null;

  const isDark = theme === "dark";
  const progress = Math.min(1, dragDx / 72);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  return (
    <div
      aria-hidden="true"
      data-testid="mobile-swipe-back-indicator"
      style={{
        transform: reducedMotion
          ? "translate3d(16px, -50%, 0)"
          : `translate3d(${Math.min(44, dragDx * 0.45)}px, -50%, 0) scale(${0.85 + progress * 0.15})`,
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
