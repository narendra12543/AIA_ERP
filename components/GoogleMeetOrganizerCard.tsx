"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unlink,
  Video,
} from "lucide-react";
import { notify } from "../lib/notify";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface EmployeeGoogleStatusPayload {
  envConfigured?: boolean;
  configError?: string | null;
  personal?: {
    connected: boolean;
    googleEmail: string;
    matchesErpEmail: boolean;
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

export default function GoogleMeetOrganizerCard({
  theme,
  erpEmail,
  compact = false,
  onStatusUpdated,
}: GoogleMeetOrganizerCardProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string>("");
  const [data, setData] = useState<EmployeeGoogleStatusPayload | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations/google?action=status&scope=personal", {
        cache: "no-store",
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start_oauth",
          scopeMode: "personal",
          includeMeetScopes: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.authUrl) {
        notify.error(json.error || "Unable to start Google Calendar & Meet authorization.");
        return;
      }
      window.location.href = json.authUrl;
    } finally {
      setBusyAction("");
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    try {
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect", scopeMode: "personal" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Unable to disconnect Google account.");
        return;
      }
      notify.success("Personal Google Calendar & Meet account disconnected.");
      await loadStatus();
      onStatusUpdated?.();
    } finally {
      setBusyAction("");
    }
  };

  const personal = data?.personal;
  const connected = Boolean(personal?.connected);
  const surfaceCls = `aven-liquid-glass rounded-[14px] border p-4 ${
    isDark ? "border-white/12 text-[#F5F5F5]" : "border-black/10 text-[#0A0A0A]"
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
            <h3 className="text-[14px] font-semibold">
              Personal Google Meet &amp; Calendar Identity
            </h3>
            {connected ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30">
                <CheckCircle2 className="w-3 h-3" />
                Organizer: {personal?.googleEmail}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-black/15 dark:border-white/15 opacity-75">
                <Plug className="w-3 h-3" />
                Not Connected
              </span>
            )}
          </div>
          {!compact && (
            <p className="text-[11.5px] opacity-70 mt-1">
              Meetings and Google Meet rooms you host are created under your own verified Google account—never impersonating another employee. Official email invitations continue sending via Zoho Mail.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!connected ? (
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
              {busyAction === "connect" ? "Redirecting..." : "Connect Google Account"}
            </button>
          ) : (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Reconnect personal Google Meet account"
                    disabled={busyAction !== ""}
                    onClick={() => void handleConnect()}
                    className={btnCls}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Reconnect</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Reconnect Google Meet &amp; Calendar permissions</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Disconnect personal Google Meet account"
                    disabled={busyAction !== ""}
                    onClick={() => void handleDisconnect()}
                    className={`${btnCls} text-rose-500`}
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Disconnect</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Disconnect personal Google account</TooltipContent>
              </Tooltip>
            </>
          )}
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

      {connected && personal && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px]">
          <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
            <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
              <CalendarDays className="w-3 h-3" /> Calendar Events
            </div>
            <div className="font-semibold mt-0.5">
              {personal.hasCalendarScope ? "Authorized" : "Scope Missing"}
            </div>
          </div>
          <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
            <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
              <Video className="w-3 h-3" /> Google Meet Host
            </div>
            <div className="font-semibold mt-0.5">
              {personal.hasMeetCreateScope ? "Direct Meet REST Enabled" : "Calendar Fallback"}
            </div>
          </div>
          <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10">
            <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Identity Match
            </div>
            <div className="font-semibold mt-0.5 truncate" title={personal.googleEmail}>
              {personal.matchesErpEmail || !erpEmail
                ? "Matches ERP Work Email"
                : `Google: ${personal.googleEmail}`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
