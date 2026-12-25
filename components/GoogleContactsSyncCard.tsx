"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";

interface GoogleContactsConnectionState {
  connected: boolean;
  status: string;
  googleEmail: string;
  scope: string;
  hasWriteScope: boolean;
  autoSyncEnabled: boolean;
  syncIntervalMinutes: number;
  allowSharedBusiness: boolean;
  allowWriteBack: boolean;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  contactCount: number;
  lastError: string;
  canWrite: boolean;
  canShare: boolean;
}

interface GoogleContactsSyncCardProps {
  theme: "dark" | "light";
  compact?: boolean;
  onDirectoryUpdated?: () => void;
}

export default function GoogleContactsSyncCard({
  theme,
  compact = false,
  onDirectoryUpdated,
}: GoogleContactsSyncCardProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string>("");
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [configError, setConfigError] = useState("");
  const [canSync, setCanSync] = useState(false);
  const [redirectUri, setRedirectUri] = useState("");
  const [conn, setConn] = useState<GoogleContactsConnectionState | null>(null);
  const [includeWriteOnConnect, setIncludeWriteOnConnect] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations/google/contacts?action=status", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setOauthConfigured(Boolean(d.oauthConfigured));
        setConfigError(String(d.configError || ""));
        setCanSync(Boolean(d.canSync));
        setRedirectUri(String(d.redirectUri || ""));
        setConn(d.connection || null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleConnect = async () => {
    setBusyAction("connect");
    try {
      const res = await fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start_oauth",
          includeWriteScope: includeWriteOnConnect && Boolean(conn?.canWrite),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.url) {
        toast.error(d.error || "Unable to start Google Contacts authorization.");
        return;
      }
      window.location.href = d.url;
    } finally {
      setBusyAction("");
    }
  };

  const handleSyncNow = async (forceFull = false) => {
    setBusyAction("sync");
    try {
      const res = await fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_now", forceFull }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        toast.error(d.error || "Google Contacts sync failed.");
      } else {
        toast.success(
          `Synced ${d.totalActive} Google Contacts${d.recoveredFrom410 ? " (auto-recovered expired sync token)" : ""}.`
        );
        onDirectoryUpdated?.();
      }
      if (d.connection) setConn(d.connection);
      else await loadStatus();
    } finally {
      setBusyAction("");
    }
  };

  const handleUpdatePrefs = async (patch: Record<string, any>) => {
    setBusyAction("prefs");
    try {
      const res = await fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_preferences", ...patch }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "Unable to update Google Contacts settings.");
        return;
      }
      if (d.connection) setConn(d.connection);
      toast.success("Google Contacts sync preferences updated.");
      onDirectoryUpdated?.();
    } finally {
      setBusyAction("");
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    try {
      const res = await fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (res.ok) {
        toast.info("Google Contacts disconnected. ERP Clients & Vendors remain untouched.");
        await loadStatus();
        onDirectoryUpdated?.();
      } else {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error || "Failed to disconnect.");
      }
    } finally {
      setBusyAction("");
    }
  };

  const cardCls = `rounded-[8px] border p-3.5 space-y-2.5 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const subCls = isDark
    ? "bg-white/[0.04] border border-white/10"
    : "bg-black/[0.025] border border-black/10";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const btnCls = `inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-[8px] border text-[12px] font-medium cursor-pointer transition-colors disabled:opacity-50 ${
    isDark ? "border-white/15 bg-white/[0.05] hover:bg-white/[0.1]" : "border-black/15 bg-white hover:bg-black/[0.04]"
  }`;

  return (
    <div className={cardCls} data-testid="google-contacts-sync-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className={`w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0 ${subCls}`}>
            <UsersRound className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13.5px] font-semibold">Google Contacts Live Sync</h3>
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" />
              ) : conn?.connected ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25">
                  <CheckCircle2 className="w-3 h-3" />
                  Connected{conn.googleEmail ? ` · ${conn.googleEmail}` : ""}
                </span>
              ) : (
                <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${subCls} ${mutedCls}`}>
                  Not Connected
                </span>
              )}
            </div>
            <p className={`text-[11.5px] mt-0.5 ${mutedCls}`}>
              Read-only People API incremental sync ({conn?.syncIntervalMinutes || 15}m auto-sync). Synced contacts remain private per user unless explicitly shared.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {conn?.connected ? (
            <>
              <button
                type="button"
                title="Sync Google Contacts now"
                aria-label="Sync Google Contacts now"
                onClick={() => void handleSyncNow(false)}
                disabled={busyAction !== "" || !canSync}
                className={btnCls}
                data-testid="gcontacts-sync-now-btn"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "sync" ? "animate-spin" : ""}`} />
                <span>Sync Now</span>
              </button>
              <button
                type="button"
                title="Reconnect Google Contacts or update permissions"
                aria-label="Reconnect Google Contacts"
                onClick={() => void handleConnect()}
                disabled={busyAction !== "" || !canSync || !oauthConfigured}
                className={btnCls}
                data-testid="gcontacts-reconnect-btn"
              >
                <Link2 className="w-3.5 h-3.5" />
                {!compact && <span>Reconnect</span>}
              </button>
              <button
                type="button"
                title="Disconnect Google Contacts"
                aria-label="Disconnect Google Contacts"
                onClick={() => void handleDisconnect()}
                disabled={busyAction !== ""}
                className={btnCls}
                data-testid="gcontacts-disconnect-btn"
              >
                <Unlink className="w-3.5 h-3.5" />
                {!compact && <span>Disconnect</span>}
              </button>
            </>
          ) : (
            <button
              type="button"
              title="Connect Google Contacts with OAuth 2.0"
              aria-label="Connect Google Contacts"
              onClick={() => void handleConnect()}
              disabled={busyAction !== "" || !canSync || !oauthConfigured}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer disabled:opacity-50 ${
                isDark ? "bg-white text-[#080808] hover:bg-[#E5E5E5]" : "bg-[#080808] text-white hover:bg-[#222222]"
              }`}
              data-testid="gcontacts-connect-btn"
            >
              {busyAction === "connect" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>Connect Google Contacts</span>
            </button>
          )}
        </div>
      </div>

      {(!oauthConfigured || configError) && !loading && (
        <div className={`p-2.5 rounded-[10px] border text-[11.5px] flex items-start gap-2 ${subCls}`}>
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
          <div>
            {configError
              ? configError
              : <>Google OAuth credentials (<code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code>) are not configured in server environment variables.</>}
          </div>
        </div>
      )}

      {conn?.lastError && (
        <div className="p-2.5 rounded-[10px] border border-rose-500/35 bg-rose-500/10 text-rose-500 dark:text-rose-300 text-[11.5px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Last sync error: {conn.lastError}</span>
        </div>
      )}

      {conn?.connected && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px]">
          <div className={`p-2.5 rounded-[10px] ${subCls}`}>
            <div className={`text-[10.5px] uppercase tracking-wider ${mutedCls}`}>Synced Contacts</div>
            <div className="text-[15px] font-semibold mt-0.5">{conn.contactCount}</div>
          </div>
          <div className={`p-2.5 rounded-[10px] ${subCls}`}>
            <div className={`text-[10.5px] uppercase tracking-wider ${mutedCls} flex items-center gap-1`}>
              <Clock className="w-3 h-3" /> Last Sync
            </div>
            <div className="font-medium mt-0.5 truncate">
              {conn.lastSyncAt ? new Date(conn.lastSyncAt).toLocaleString() : "Pending initial pull"}
            </div>
          </div>
          <div className={`p-2.5 rounded-[10px] ${subCls}`}>
            <div className={`text-[10.5px] uppercase tracking-wider ${mutedCls} flex items-center gap-1`}>
              <ShieldCheck className="w-3 h-3" /> Scope & Privacy
            </div>
            <div className="font-medium mt-0.5">
              {conn.hasWriteScope ? "Read + Write Opt-In" : "Read-Only"} · {conn.allowSharedBusiness ? "Shared" : "Private"}
            </div>
          </div>
        </div>
      )}

      {conn?.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11.5px]">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <span className={mutedCls}>Auto-sync:</span>
              <select
                value={conn.autoSyncEnabled ? String(conn.syncIntervalMinutes || 15) : "off"}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "off") void handleUpdatePrefs({ autoSyncEnabled: false });
                  else void handleUpdatePrefs({ autoSyncEnabled: true, syncIntervalMinutes: Number(v) });
                }}
                className={`h-7 px-2 rounded-[7px] border text-[11.5px] ${
                  isDark ? "bg-[#141418] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
                }`}
              >
                <option value="15">Every 15 mins</option>
                <option value="30">Every 30 mins</option>
                <option value="60">Every 60 mins</option>
                <option value="off">Manual only</option>
              </select>
            </label>

            {conn.canShare && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conn.allowSharedBusiness}
                  onChange={(e) => void handleUpdatePrefs({ allowSharedBusiness: e.target.checked })}
                />
                <span>Share synced contacts with ERP team</span>
              </label>
            )}

            {conn.canWrite && conn.hasWriteScope && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conn.allowWriteBack}
                  onChange={(e) => void handleUpdatePrefs({ allowWriteBack: e.target.checked })}
                />
                <span>Allow write-back</span>
              </label>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleSyncNow(true)}
            disabled={busyAction !== ""}
            className={`text-[11px] underline underline-offset-2 cursor-pointer ${mutedCls} hover:opacity-100`}
          >
            Force full resync
          </button>
        </div>
      ) : (
        conn?.canWrite && (
          <label className="inline-flex items-center gap-2 text-[11.5px] cursor-pointer">
            <input
              type="checkbox"
              checked={includeWriteOnConnect}
              onChange={(e) => setIncludeWriteOnConnect(e.target.checked)}
            />
            <span className={mutedCls}>Also request optional Google Contacts write scope (off by default)</span>
          </label>
        )
      )}

      {redirectUri && !compact && (
        <div className={`text-[10.5px] font-mono opacity-60 truncate`}>
          Authorized Redirect URI: {redirectUri}
        </div>
      )}
    </div>
  );
}
