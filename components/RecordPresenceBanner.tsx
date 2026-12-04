"use client";

import React, { useEffect, useRef, useState } from "react";
import { Eye, Pencil, RefreshCw, Users } from "lucide-react";

interface ActivePresenceUser {
  displayName: string;
  initials: string;
  mode: "view" | "edit";
  isSelf: boolean;
}

interface RecordPresenceBannerProps {
  recordType: string;
  recordId?: string | null;
  mode?: "view" | "edit";
  knownVersion?: number | null;
  theme?: "dark" | "light";
  viewOnly?: boolean;
  onSetViewOnly?: (next: boolean) => void;
  onReloadLatest?: () => void;
}

function getTabId(): string {
  if (typeof window === "undefined") return "ssr";
  let id = sessionStorage.getItem("aven_presence_tab_id");
  if (!id) {
    id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    sessionStorage.setItem("aven_presence_tab_id", id);
  }
  return id;
}

export default function RecordPresenceBanner({
  recordType,
  recordId,
  mode = "edit",
  knownVersion,
  theme = "dark",
  viewOnly = false,
  onSetViewOnly,
  onReloadLatest,
}: RecordPresenceBannerProps) {
  const isDark = theme === "dark";
  const [otherUsers, setOtherUsers] = useState<ActivePresenceUser[]>([]);
  const [totalActive, setTotalActive] = useState(0);
  const [latestVersion, setLatestVersion] = useState<number | null>(null);
  const [dismissedBanner, setDismissedBanner] = useState(false);
  const tabIdRef = useRef<string>("");
  const lastSigRef = useRef<string>("");

  useEffect(() => {
    if (!recordId) return;
    tabIdRef.current = getTabId();
    let active = true;

    async function sendHeartbeat() {
      if (!active || (typeof document !== "undefined" && document.hidden)) return;
      try {
        const res = await fetch("/api/presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recordType,
            recordId,
            tabId: tabIdRef.current,
            mode: viewOnly ? "view" : mode,
          }),
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        const nextUsers = Array.isArray(data.otherUsers) ? data.otherUsers : [];
        const nextTotal = Number(data.totalActiveUsers || 0);
        const nextVer =
          data.latestVersion !== undefined && data.latestVersion !== null
            ? Number(data.latestVersion)
            : null;
        const sig = JSON.stringify({ u: nextUsers, t: nextTotal, v: nextVer });
        if (sig !== lastSigRef.current) {
          lastSigRef.current = sig;
          setOtherUsers(nextUsers);
          setTotalActive(nextTotal);
          setLatestVersion(nextVer);
        }
      } catch {
        // Presence is strictly advisory; failures never disrupt editing or saving
      }
    }

    sendHeartbeat();
    const hbTimer = setInterval(sendHeartbeat, 12000);

    const onVis = () => {
      if (!document.hidden) sendHeartbeat();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      active = false;
      clearInterval(hbTimer);
      document.removeEventListener("visibilitychange", onVis);
      fetch(
        `/api/presence?recordType=${encodeURIComponent(recordType)}&recordId=${encodeURIComponent(
          recordId
        )}&tabId=${encodeURIComponent(tabIdRef.current)}`,
        { method: "DELETE", keepalive: true }
      ).catch(() => null);
    };
  }, [recordType, recordId, mode, viewOnly]);

  const editors = otherUsers.filter((u) => u.mode === "edit");
  const viewers = otherUsers.filter((u) => u.mode === "view");
  const hasNewerVersion =
    knownVersion !== undefined &&
    knownVersion !== null &&
    latestVersion !== null &&
    latestVersion > knownVersion;

  if (otherUsers.length === 0 && !hasNewerVersion && !viewOnly) {
    return null;
  }

  const primaryEditor = editors[0];
  const headline = primaryEditor
    ? `${primaryEditor.displayName} is currently editing this ${recordType.replace("_", " ")}.`
    : viewers[0]
    ? `${viewers[0].displayName} is currently viewing this ${recordType.replace("_", " ")}.`
    : hasNewerVersion
    ? `A newer saved version (v${latestVersion}) is available.`
    : `Viewing in read-only mode.`;

  if (dismissedBanner && !hasNewerVersion && !viewOnly) {
    return (
      <div className="mx-3 sm:mx-6 mt-2 flex justify-end no-print">
        <button
          type="button"
          onClick={() => setDismissedBanner(false)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
            isDark
              ? "bg-[#F4F4F5] dark:bg-[#202023] border-[#D4D4D8] dark:border-[#38383D] text-[#52525B] dark:text-[#A1A1AA]"
              : "bg-amber-50 border-amber-300 text-amber-800"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>{totalActive} active</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="record-presence-banner"
      className={`mx-3 sm:mx-6 mt-2.5 px-3.5 py-2 rounded-lg border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print ${
        hasNewerVersion
          ? "bg-rose-500/15 border-rose-500/40 text-rose-200"
          : isDark
          ? "bg-[#F4F4F5] dark:bg-[#202023] border-[#D4D4D8] dark:border-[#38383D] text-amber-200"
          : "bg-amber-50 border-amber-300 text-amber-900"
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex -space-x-1.5 shrink-0">
          {otherUsers.slice(0, 3).map((u, idx) => (
            <span
              key={idx}
              title={`${u.displayName} (${u.mode})`}
              className={`w-6 h-6 rounded-full border flex items-center justify-center text-[10px] font-semibold ${
                isDark
                  ? "bg-zinc-900 border-[#D4D4D8] dark:border-[#38383D] text-[#52525B] dark:text-[#A1A1AA]"
                  : "bg-white border-amber-400 text-amber-900"
              }`}
            >
              {u.initials}
            </span>
          ))}
        </div>
        <span className="truncate font-medium">
          {headline}
          {totalActive > 1 ? ` (${totalActive} active)` : ""}
          {hasNewerVersion ? ` Newer version v${latestVersion} saved.` : ""}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {onSetViewOnly && !viewOnly && primaryEditor && (
          <button
            type="button"
            onClick={() => onSetViewOnly(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-600/60 bg-zinc-800/70 hover:bg-zinc-700 text-white text-[11px] font-medium cursor-pointer"
          >
            <Eye className="w-3 h-3" />
            <span>View Only</span>
          </button>
        )}
        {onSetViewOnly && viewOnly && (
          <button
            type="button"
            onClick={() => onSetViewOnly(false)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[11px] font-semibold cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
            <span>Continue Editing</span>
          </button>
        )}
        {onReloadLatest && hasNewerVersion && (
          <button
            type="button"
            onClick={onReloadLatest}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Reload Latest</span>
          </button>
        )}
        {!hasNewerVersion && !viewOnly && (
          <button
            type="button"
            onClick={() => setDismissedBanner(true)}
            className="px-1.5 py-0.5 text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
            aria-label="Minimize presence notice"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
