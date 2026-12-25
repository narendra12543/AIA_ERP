"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, BellOff, Calendar, CheckCheck, ExternalLink, MessageSquare, ShieldAlert, SlidersHorizontal, X } from "lucide-react";
import { notify } from "../lib/notify";

interface NotificationBellProps {
  theme: "dark" | "light";
  onNavigateView?: (view: string) => void;
}

export default function NotificationBell({ theme, onNavigateView }: NotificationBellProps) {
  const isDark = theme === "dark";
  const [open, setOpen] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dndEnabled, setDndEnabled] = useState(false);
  const [browserPush, setBrowserPush] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [quietCategories, setQuietCategories] = useState<string[]>([]);
  const [catFilter, setCatFilter] = useState<"all" | "unread" | "messages" | "security" | "calendar" | "approvals">("all");
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [popoverCoords, setPopoverCoords] = useState<{ top: number; right: number; isMobile: boolean }>({ top: 56, right: 16, isMobile: false });
  const prevTopIdRef = useRef<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());

  const playSubtleChime = useCallback(() => {
    if (typeof window === "undefined") return;
    if (soundEnabled) {
      try {
        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(880, ctx.currentTime);
          osc.frequency.exponentialRampToValueAtTime(1174, ctx.currentTime + 0.09);
          gain.gain.setValueAtTime(0.04, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.17);
        }
      } catch {}
    }
    if (vibrationEnabled && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate([80, 40, 80]);
      } catch {}
    }
  }, [soundEnabled, vibrationEnabled]);

  const fetchNotifications = useCallback(async () => {
    if (typeof document !== "undefined" && document.hidden) return;
    try {
      const headers: Record<string, string> = {};
      if (typeof window !== "undefined") {
        const raw = sessionStorage.getItem("aven_tab_session");
        if (raw) {
          const tok = JSON.parse(raw)?.token;
          if (tok) headers["x-tab-session"] = tok;
        }
      }
      const res = await fetch("/api/notifications", { cache: "no-store", headers });
      if (!res.ok) return;
      const json = await res.json();
      const nextItems = Array.isArray(json.items) ? json.items : [];
      setItems(nextItems);
      const nextUnread = Number(json.unreadCount || 0);
      setUnreadCount(nextUnread);
      if (typeof navigator !== "undefined" && typeof (navigator as any).setAppBadge === "function") {
        void (navigator as any).setAppBadge(nextUnread > 0 ? nextUnread : 0).catch(() => {});
      }
      if (json.preferences) {
        setDndEnabled(Boolean(json.preferences.dnd_enabled));
        setSoundEnabled(json.preferences.sound_enabled !== false);
        setVibrationEnabled(json.preferences.vibration_enabled !== false);
      }

      const top = nextItems[0];
      if (
        top &&
        !top.is_read &&
        prevTopIdRef.current &&
        prevTopIdRef.current !== top.id &&
        !seenIdsRef.current.has(top.id)
      ) {
        seenIdsRef.current.add(top.id);
        const isMuted = !top.is_security_critical && (dndEnabled || quietCategories.includes(String(top.category || "")));
        if (!isMuted) {
          playSubtleChime();
          if (browserPush && typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
            new Notification(top.title, {
              body: String(top.message || "").slice(0, 140),
              tag: String(top.id),
              icon: "/icons/aven-icon-192.png",
            });
          }
        }
      }
      if (top?.id) {
        prevTopIdRef.current = top.id;
        seenIdsRef.current.add(top.id);
      }
    } catch {}
  }, [browserPush, dndEnabled, quietCategories, playSubtleChime]);

  useEffect(() => {
    const onBoot = (ev: Event) => {
      const cnt = (ev as CustomEvent)?.detail?.unreadNotifications;
      if (typeof cnt === "number") setUnreadCount(cnt);
    };
    window.addEventListener("aven:home-bootstrap", onBoot);
    // Delay full notification list sync so Home shell paints cleanly first, then sync deltas on focus/online
    const bootTimer = setTimeout(() => void fetchNotifications(), 2600);
    const t = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchNotifications();
    }, 45000);
    const onReconnect = () => void fetchNotifications();
    const onSwMessage = (ev: MessageEvent) => {
      const msg = ev?.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "AVEN_FOREGROUND_PUSH") {
        if (typeof msg.title === "string" && msg.title) {
          notify.info(`${msg.title}${msg.body ? `: ${String(msg.body).slice(0, 90)}` : ""}`, {
            dedupeKey: msg.tag ? `fg_${msg.tag}` : undefined,
          });
        }
        playSubtleChime();
        void fetchNotifications();
      } else if (msg.type === "AVEN_PUSH_NAVIGATE") {
        if (msg.linkView && onNavigateView) {
          onNavigateView(String(msg.linkView));
        }
        void fetchNotifications();
      }
    };
    window.addEventListener("online", onReconnect);
    window.addEventListener("focus", onReconnect);
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }
    return () => {
      window.removeEventListener("aven:home-bootstrap", onBoot);
      clearTimeout(bootTimer);
      clearInterval(t);
      window.removeEventListener("online", onReconnect);
      window.removeEventListener("focus", onReconnect);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, [fetchNotifications, onNavigateView, playSubtleChime]);

  const updatePopoverPosition = useCallback(() => {
    if (typeof window === "undefined" || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const isMobile = vw < 640;
    const top = Math.max(52, Math.round(rect.bottom + 8));
    const right = isMobile ? 12 : Math.max(12, Math.round(vw - rect.right));
    setPopoverCoords({ top, right, isMobile });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePopoverPosition();
    void fetchNotifications();
    fetch("/api/notifications/preferences", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.preferences) {
          setDndEnabled(Boolean(j.preferences.dnd_enabled));
          setBrowserPush(Boolean(j.preferences.browser_push_enabled));
          setQuietCategories(Array.isArray(j.preferences.quiet_categories) ? j.preferences.quiet_categories : []);
        }
      })
      .catch(() => {});

    const onOutside = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (containerRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", updatePopoverPosition);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, updatePopoverPosition]);

  async function markAllRead() {
    await fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    });
    await fetchNotifications();
  }

  async function savePrefs(nextDnd: boolean, nextPush: boolean, nextQuiet: string[] = quietCategories) {
    if (nextPush && typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission().catch(() => {});
    }
    setDndEnabled(nextDnd);
    setBrowserPush(nextPush);
    setQuietCategories(nextQuiet);
    await fetch("/api/notifications/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dnd_enabled: nextDnd, browser_push_enabled: nextPush, quiet_categories: nextQuiet }),
    });
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="header-notification-bell"
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex items-center justify-center p-1.5 sm:p-2 rounded-[6px] border transition-colors cursor-pointer ${
          isDark
            ? "bg-[#101010] border-[#363636] text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
            : "bg-[#FFFFFF] border-[#DADADA] text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
        }`}
        aria-label="Central Notifications"
        aria-expanded={open}
        title="Notifications"
      >
        {dndEnabled ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[9px] font-bold flex items-center justify-center tabular-nums border border-white/20">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="notification-popover"
            role="dialog"
            aria-label="Notifications"
            style={{
              position: "fixed",
              top: `${popoverCoords.top}px`,
              right: `${popoverCoords.right}px`,
              left: popoverCoords.isMobile ? "12px" : "auto",
              width: popoverCoords.isMobile ? "auto" : "min(400px, calc(100vw - 24px))",
              maxWidth: "400px",
              maxHeight: "70vh",
              marginLeft: popoverCoords.isMobile ? "auto" : undefined,
            }}
            className={`flex flex-col rounded-[12px] border shadow-2xl z-[120] overflow-hidden ${
              isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
            }`}
          >
            <div className="px-3.5 py-2.5 border-b border-[#DADADA] dark:border-[#363636] flex items-center justify-between shrink-0">
              <span className="text-[12.5px] font-semibold">Notifications ({unreadCount} unread)</span>
              <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    data-testid="notif-mark-all-read"
                    onClick={() => void markAllRead()}
                    className="text-[11px] inline-flex items-center gap-1 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="w-3 h-3" /> Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPrefs((v) => !v)}
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  title="Notification preferences"
                  aria-label="Notification preferences"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  aria-label="Close notifications"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {showPrefs && (
              <div className={`p-3 border-b border-[#DADADA] dark:border-[#363636] space-y-2 text-[11px] shrink-0 ${isDark ? "bg-[#181818]" : "bg-[#F5F5F5]"}`}>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Do Not Disturb (Non-security alerts)</span>
                  <input
                    type="checkbox"
                    checked={dndEnabled}
                    onChange={(e) => void savePrefs(e.target.checked, browserPush, quietCategories)}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Browser Push Notifications</span>
                  <input
                    type="checkbox"
                    checked={browserPush}
                    onChange={(e) => void savePrefs(dndEnabled, e.target.checked, quietCategories)}
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-[10px] opacity-75 block">Quiet Non-Security Categories</span>
                  <div className="flex flex-wrap gap-1">
                    {["message", "calendar", "report_request", "announcement"].map((cat) => {
                      const isQuiet = quietCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => {
                            const next = isQuiet
                              ? quietCategories.filter((x) => x !== cat)
                              : [...quietCategories, cat];
                            void savePrefs(dndEnabled, browserPush, next);
                          }}
                          className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                            isQuiet ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : "opacity-75"
                          }`}
                        >
                          {isQuiet ? `Muted: ${cat}` : cat}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <p className="text-[10px] opacity-70">Security-critical &amp; DLP alerts are never muted.</p>
              </div>
            )}

            {/* Category Filter Strip */}
            <div className="px-3 py-2 border-b border-[#DADADA] dark:border-[#363636] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "unread", label: "Unread" },
                  { id: "messages", label: "Messages" },
                  { id: "security", label: "Security" },
                  { id: "calendar", label: "Calendar" },
                  { id: "approvals", label: "Approvals" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCatFilter(f.id)}
                  className={`px-2 py-0.5 rounded border text-[10.5px] whitespace-nowrap cursor-pointer ${
                    catFilter === f.id
                      ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                      : "border-current/20 opacity-75"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#DADADA]/60 dark:divide-[#363636]/60">
              {(() => {
                const filteredItems = items.filter((n) => {
                  if (!n.is_security_critical && quietCategories.includes(String(n.category || ""))) {
                    if (catFilter === "all") return false;
                  }
                  if (catFilter === "unread") return !n.is_read;
                  if (catFilter === "messages") return n.module === "connect" || n.module === "mail" || n.category === "message";
                  if (catFilter === "security") return n.is_security_critical || n.module === "security" || n.module === "dlp";
                  if (catFilter === "calendar") return n.module === "calendar";
                  if (catFilter === "approvals") return String(n.category || "").includes("approval") || n.module === "campaigns";
                  return true;
                });
                if (filteredItems.length === 0) {
                  return <div className="p-6 text-center text-[12px] opacity-70">No notifications in this filter.</div>;
                }
                return filteredItems.map((n) => {
                  const IconComp =
                    n.is_security_critical || n.module === "security"
                      ? ShieldAlert
                      : n.module === "connect" || n.module === "mail"
                      ? MessageSquare
                      : n.module === "calendar"
                      ? Calendar
                      : Bell;
                  const ts = n.created_at
                    ? new Date(n.created_at).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "";
                  return (
                    <div
                      key={n.id}
                      onClick={async () => {
                        if (!n.is_read) {
                          await fetch("/api/notifications", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: n.id }),
                          });
                          void fetchNotifications();
                        }
                        if (n.link_view && onNavigateView) {
                          onNavigateView(n.link_view);
                          setOpen(false);
                        }
                      }}
                      className={`px-3.5 py-2.5 text-[12px] cursor-pointer transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05] ${
                        n.is_read ? "opacity-75" : isDark ? "bg-[#181818]" : "bg-[#F5F5F5]"
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="relative mt-0.5 shrink-0">
                          <IconComp className={`w-4 h-4 ${n.is_security_critical ? "text-amber-500" : "opacity-70"}`} />
                          {!n.is_read && (
                            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500" aria-label="Unread" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate">{n.title}</span>
                            {ts && <span className="text-[10px] opacity-55 shrink-0 tabular-nums">{ts}</span>}
                          </div>
                          <p className="text-[11px] opacity-80 mt-0.5 line-clamp-2">{n.message}</p>
                          {n.link_view && (
                            <span className="inline-flex items-center gap-1 text-[10px] underline mt-1">
                              Open <ExternalLink className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            {onNavigateView && (
              <div className="px-3.5 py-2 border-t border-[#DADADA] dark:border-[#363636] flex items-center justify-between text-[11px] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onNavigateView("personal_settings");
                    setOpen(false);
                  }}
                  className="opacity-75 hover:opacity-100 underline cursor-pointer"
                >
                  Notification settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatFilter("all");
                    void fetchNotifications();
                  }}
                  className="opacity-75 hover:opacity-100 cursor-pointer"
                >
                  View all ({items.length})
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
