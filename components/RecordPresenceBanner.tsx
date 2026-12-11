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
  selfSavedVersion?: number | null;
  isSaving?: boolean;
  hasActiveConflict?: boolean;
  theme?: "dark" | "light";
  viewOnly?: boolean;
  onSetViewOnly?: (next: boolean) => void;
  onReloadLatest?: () => void;
}

function getTabAuthHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (typeof tok === "string" && tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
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
  selfSavedVersion,
  isSaving = false,
  hasActiveConflict = false,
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
  const isSavingRef = useRef<boolean>(isSaving);
  isSavingRef.current = Boolean(isSaving);
  const saveEpochRef = useRef<number>(0);

  useEffect(() => {
    if (isSaving || selfSavedVersion || knownVersion) {
      saveEpochRef.current += 1;
    }
  }, [isSaving, selfSavedVersion, knownVersion]);

  useEffect(() => {
    // Reset all record-specific state immediately whenever switching records so a higher version
    // from a previously viewed quotation can never flash against the newly selected record.
    setOtherUsers([]);
    setTotalActive(0);
    setLatestVersion(null);
    setDismissedBanner(false);
    lastSigRef.current = "";

    if (!recordId) return;
    tabIdRef.current = getTabId();
    let active = true;

    async function sendHeartbeat() {
      if (!active || isSavingRef.current || (typeof document !== "undefined" && document.hidden)) return;
      const epochAtStart = saveEpochRef.current;
      try {
        const res = await fetch("/api/presence", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getTabAuthHeader() },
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
        const overlappingOwnSave = isSavingRef.current || epochAtStart !== saveEpochRef.current;
        const nextVer = overlappingOwnSave
          ? null
          : data.latestVersion !== undefined && data.latestVersion !== null
          ? Number(data.latestVersion)
          : null;
        const sig = JSON.stringify({ u: nextUsers, t: nextTotal, v: nextVer ?? "skip" });
        if (sig !== lastSigRef.current) {
          lastSigRef.current = sig;
          setOtherUsers(nextUsers);
          setTotalActive(nextTotal);
          if (!overlappingOwnSave) {
            setLatestVersion(nextVer);
          }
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
        { method: "DELETE", keepalive: true, headers: getTabAuthHeader() }
      ).catch(() => null);
    };
  }, [recordType, recordId, mode, viewOnly]);

  const editors = otherUsers.filter((u) => u.mode === "edit");
  const viewers = otherUsers.filter((u) => u.mode === "view");
  const effectiveKnownVersion = Math.max(knownVersion ?? 0, selfSavedVersion ?? 0);
  const hasNewerVersion =
    !isSaving &&
    !hasActiveConflict &&
    knownVersion !== undefined &&
    knownVersion !== null &&
    latestVersion !== null &&
    latestVersion > effectiveKnownVersion;

  if (otherUsers.length === 0 && !hasNewerVersion && !viewOnly) {
    return null;
  }

  const primaryEditor = editors[0];
  const headline = primaryEditor
    ? `${primaryEditor.displayName} is currently editing this ${recordType.replace("_", " ")}.`
    : viewers[0]
    ? `${viewers[0].displayName} is currently viewing this ${recordType.replace("_", " ")}.`
    : hasNewerVersion
    ? "This quotation has been updated elsewhere. Your unsaved changes are safe."
    : `Viewing in read-only mode.`;

  if (dismissedBanner && !hasNewerVersion && !viewOnly) {
    return (
      <div className="mx-3 sm:mx-6 mt-2 flex justify-end no-print">
        <button
          type="button"
          onClick={() => setDismissedBanner(false)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
            isDark
              ? "bg-[#181818] border-[#363636] text-[#B5B5B5]"
              : "bg-[#F5F5F5] border-[#DADADA] text-[#525252]"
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
          ? "bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300"
          : isDark
          ? "bg-[#181818] border-[#363636] text-[#FFFFFF]"
          : "bg-[#F5F5F5] border-[#DADADA] text-[#080808]"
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
                  ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
                  : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
              }`}
            >
              {u.initials}
            </span>
          ))}
        </div>
        <span className="truncate font-medium">
          {headline}
          {totalActive > 1 ? ` (${totalActive} active)` : ""}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {onSetViewOnly && !viewOnly && primaryEditor && (
          <button
            type="button"
            onClick={() => onSetViewOnly(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] text-[11px] font-medium cursor-pointer"
          >
            <Eye className="w-3 h-3" />
            <span>View Only</span>
          </button>
        )}
        {onSetViewOnly && viewOnly && (
          <button
            type="button"
            onClick={() => onSetViewOnly(false)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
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
