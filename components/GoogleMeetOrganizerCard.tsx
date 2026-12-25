"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unlink,
  Video,
} from "lucide-react";
import { notify } from "../lib/notify";
import { isCapacitorNative, openExternalSecureUrl } from "../lib/native-bridge";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface EmployeeGoogleStatusPayload {
  envConfigured?: boolean;
  configError?: string | null;
  connectionState?: string;
  personal?: {
    connected: boolean;
    connectionState?:
      | "not_connected"
      | "connected"
      | "verification_required"
      | "reconnect_required"
      | "authorization_expired"
      | "access_revoked";
    googleEmail: string;
    matchesErpEmail: boolean;
    identityMismatch?: boolean;
    mismatchReason?: string | null;
    scopes: string[];
    hasCalendarScope: boolean;
    hasMeetCreateScope: boolean;
    hasMeetReadScope: boolean;
    connectedAt: string | null;
    lastError: string | null;
    connectionRequired: boolean;
  };
}

interface GoogleMeetOrganizerCardProps {
  theme: "dark" | "light";
  erpEmail?: string;
  compact?: boolean;
  onStatusUpdated?: () => void;
}

const STATE_LABELS: Record<string, { label: string; tone: string }> = {
  connected: {
    label: "Connected",
    tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
  },
  verification_required: {
    label: "Verification Required",
    tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
  },
  reconnect_required: {
    label: "Reconnect Required",
    tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
  },
  authorization_expired: {
    label: "Authorization Expired",
    tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
  },
  access_revoked: {
    label: "Access Revoked",
    tone: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30",
  },
  not_connected: {
    label: "Not Connected",
    tone: "border-black/15 dark:border-white/15 opacity-75",
  },
};

function getTabHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const tok = JSON.parse(raw)?.token;
        if (tok) headers["x-tab-session"] = tok;
      }
    } catch {}
  }
  return headers;
}

export default function GoogleMeetOrganizerCard({
  theme,
  erpEmail,
  compact = false,
  onStatusUpdated,
}: GoogleMeetOrganizerCardProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string>("");
  const [showGuide, setShowGuide] = useState(false);
  const [data, setData] = useState<EmployeeGoogleStatusPayload | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations/google?action=status&scope=personal", {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        setData(json);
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
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action: "start_oauth",
          scopeMode: "personal",
          includeMeetScopes: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.authUrl) {
        notify.error(json.error || "Unable to start Google Calendar & Meet authorization.");
        setBusyAction("");
        return;
      }
      if (isCapacitorNative()) {
        await openExternalSecureUrl(json.authUrl);
        setBusyAction("");
        return;
      }
      window.location.href = json.authUrl;
    } catch {
      notify.error("Network error starting Google authorization.");
      setBusyAction("");
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    try {
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({ action: "disconnect", scopeMode: "personal" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Unable to disconnect Google account.");
        return;
      }
      notify.success("Google Meet account disconnected (Zoho Mail, Google Contacts & past meetings preserved).");
      await loadStatus();
      onStatusUpdated?.();
    } finally {
      setBusyAction("");
    }
  };

  const personal = data?.personal;
  const connected = Boolean(personal?.connected);
  const effectiveState =
    busyAction === "connect"
      ? "connecting"
      : loading && !data
      ? "checking"
      : personal?.connectionState || (connected ? "connected" : "not_connected");
  const stateBadge =
    effectiveState === "connecting"
      ? { label: "Connecting...", tone: "border-black/20 dark:border-white/20" }
      : effectiveState === "checking"
      ? { label: "Checking...", tone: "border-black/20 dark:border-white/20 opacity-75" }
      : STATE_LABELS[effectiveState] || STATE_LABELS.not_connected;

  const surfaceCls = `rounded-[8px] border p-3.5 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const btnCls = `h-9 sm:h-8 px-3 rounded-[8px] border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
    isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
  }`;

  return (
    <div className={surfaceCls} data-testid="employee-google-meet-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Video className="w-4 h-4 shrink-0" />
            <h3 className="text-[14px] font-semibold">Google Meet Host Identity</h3>
            <span
              data-testid="google-meet-connection-status"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${stateBadge.tone}`}
            >
              {busyAction === "connect" || effectiveState === "checking" ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : effectiveState === "connected" ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : effectiveState === "not_connected" ? (
                <Plug className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              {stateBadge.label}
              {connected && personal?.googleEmail ? `: ${personal.googleEmail}` : ""}
            </span>
          </div>
          {!compact && (
            <p className="text-[11.5px] opacity-70 mt-1">
              Connect once, use everywhere. Meetings &amp; calls you host are created under{" "}
              <strong>{erpEmail || "your official company email"}</strong>—never personal Gmail.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!connected && effectiveState === "not_connected" ? (
            <button
              type="button"
              disabled={loading || busyAction !== "" || !data?.envConfigured}
              onClick={() => void handleConnect()}
              data-testid="employee-google-meet-connect-btn"
              className={`h-9 sm:h-8 px-3 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              <Plug className="w-3.5 h-3.5" />
              {busyAction === "connect" ? "Connecting..." : "Connect Account"}
            </button>
          ) : (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Reconnect Google Meet account"
                    disabled={busyAction !== "" || !data?.envConfigured}
                    onClick={() => void handleConnect()}
                    className={btnCls}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Reconnect Account</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Reconnect Account</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Disconnect Google Meet account"
                    disabled={busyAction !== ""}
                    onClick={() => void handleDisconnect()}
                    className={`${btnCls} text-rose-500`}
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Disconnect Account</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Disconnect Account</TooltipContent>
              </Tooltip>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className={btnCls}
          >
            {showGuide ? "Hide Guide" : "Setup Guide"}
          </button>
        </div>
      </div>

      {data?.configError && (
        <div className="mt-3 p-2.5 rounded-[9px] border border-amber-500/30 bg-amber-500/10 text-[11.5px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
          <span>{data.configError}</span>
        </div>
      )}

      {personal?.lastError && (
        <div className="mt-3 p-2.5 rounded-[9px] border border-rose-500/30 bg-rose-500/10 text-[11.5px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
          <span>{personal.lastError}</span>
        </div>
      )}

      {showGuide && (
        <div className="mt-3 p-3 rounded-[10px] border border-black/10 dark:border-white/10 text-[11.5px] space-y-1.5">
          <div className="font-semibold">How to link your official work email to Google Meet</div>
          <ol className="list-decimal list-inside space-y-1 opacity-80">
            <li>
              If you do not yet have a Google Account for <strong>{erpEmail || "your work email"}</strong>, open{" "}
              <a
                href="https://accounts.google.com/signup"
                target="_blank"
                rel="noopener noreferrer"
                className="underline inline-flex items-center gap-0.5"
              >
                accounts.google.com/signup <ExternalLink className="w-3 h-3" />
              </a>{" "}
              and select <strong>Use my existing email address instead</strong>.
            </li>
            <li>Enter the verification code sent to your existing Zoho Mail inbox.</li>
            <li>Return here and click <strong>Connect Account</strong> using that official email. Your Zoho Mail remains unchanged.</li>
          </ol>
        </div>
      )}

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11.5px]">
        <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> Official Company Email
          </div>
          <div className="font-semibold mt-0.5 truncate" title={erpEmail || ""}>
            {erpEmail || "Session Email"}
          </div>
        </div>
        <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
            <Video className="w-3 h-3" /> Verified Google Identity
          </div>
          <div className="font-semibold mt-0.5 truncate" title={personal?.googleEmail || ""}>
            {connected && personal?.googleEmail ? personal.googleEmail : "Not connected"}
          </div>
        </div>
        <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
            <CalendarDays className="w-3 h-3" /> Calendar Sync
          </div>
          <div className="font-semibold mt-0.5">
            {connected && personal?.hasCalendarScope ? "Authorized" : "Pending"}
          </div>
        </div>
        <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
            <Video className="w-3 h-3" /> Meet Hosting API
          </div>
          <div className="font-semibold mt-0.5">
            {connected && personal?.hasMeetCreateScope ? "Direct Meet v2" : "Not authorized"}
          </div>
        </div>
      </div>
    </div>
  );
}
