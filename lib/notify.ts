"use client";

import { toast } from "sonner";

export type NotifyKind = "success" | "info" | "warning" | "error";

export interface NotifyOptions {
  dedupeKey?: string;
}

export const NOTIFICATION_DURATIONS: Record<NotifyKind, number> = {
  success: 2000,
  info: 2000,
  warning: 3000,
  error: 3000,
};

const recentNotifications = new Map<string, number>();
const DEDUPE_COOLDOWN_MS = 1800;

function makeId(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `aven_toast_${(h >>> 0).toString(36)}`;
}

function normalizeMessage(raw: string): string {
  return String(raw || "").trim().replace(/\s+/g, " ");
}

function shouldEmit(kind: NotifyKind, msg: string, opts?: NotifyOptions): { emit: boolean; id: string } {
  const clean = normalizeMessage(msg);
  if (!clean) return { emit: false, id: "" };

  const dedupeKey = opts?.dedupeKey || `${kind}:${clean.toLowerCase()}`;
  const now = Date.now();
  const prev = recentNotifications.get(dedupeKey);
  if (prev && now - prev < DEDUPE_COOLDOWN_MS) {
    return { emit: false, id: makeId(dedupeKey) };
  }

  recentNotifications.set(dedupeKey, now);
  // Bounded cleanup so the map stays tiny in long-lived tabs
  if (recentNotifications.size > 60) {
    for (const [k, ts] of recentNotifications.entries()) {
      if (now - ts > 10_000) recentNotifications.delete(k);
    }
  }
  return { emit: true, id: makeId(dedupeKey) };
}

export const notify = {
  success(message: string, opts?: NotifyOptions): void {
    const clean = normalizeMessage(message);
    const { emit, id } = shouldEmit("success", clean, opts);
    if (!emit) return;
    toast.success(clean, {
      id,
      duration: NOTIFICATION_DURATIONS.success,
      closeButton: false,
    });
  },

  info(message: string, opts?: NotifyOptions): void {
    const clean = normalizeMessage(message);
    const { emit, id } = shouldEmit("info", clean, opts);
    if (!emit) return;
    toast.info(clean, {
      id,
      duration: NOTIFICATION_DURATIONS.info,
      closeButton: false,
    });
  },

  warning(message: string, opts?: NotifyOptions): void {
    const clean = normalizeMessage(message);
    const { emit, id } = shouldEmit("warning", clean, opts);
    if (!emit) return;
    toast.warning(clean, {
      id,
      duration: NOTIFICATION_DURATIONS.warning,
      closeButton: false,
    });
  },

  error(message: string, opts?: NotifyOptions): void {
    const clean = normalizeMessage(message);
    const { emit, id } = shouldEmit("error", clean, opts);
    if (!emit) return;
    toast.error(clean, {
      id,
      duration: NOTIFICATION_DURATIONS.error,
      closeButton: false,
    });
  },

  /**
   * Compact 3-second ordinary password expiry reminder, emitted once per login session.
   */
  passwordExpiryReminder(daysRemaining: number, sessionScopeKey: string): void {
    if (typeof window === "undefined") return;
    const storageKey = `aven_pw_expiry_notified_${sessionScopeKey}`;
    try {
      if (sessionStorage.getItem(storageKey)) return;
      sessionStorage.setItem(storageKey, "1");
    } catch {
      // Ignore storage access errors
    }
    const dayLabel = daysRemaining === 1 ? "1 day" : `${daysRemaining} days`;
    this.warning(
      daysRemaining === 0
        ? "Password expires today. Update it in aSettings → Security."
        : `Password expires in ${dayLabel}. Update it in aSettings → Security.`,
      { dedupeKey: `pw_expiry:${sessionScopeKey}` }
    );
  },
};
