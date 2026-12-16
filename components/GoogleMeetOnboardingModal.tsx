"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Video,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { openExternalSecureUrl, isCapacitorNative } from "../lib/native-bridge";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export interface PendingMeetAction {
  returnView: "connect" | "calendar" | "people";
  kind: "meet_now" | "schedule" | "call_audio" | "call_video";
  conversationId?: string;
  conversationTitle?: string;
  title?: string;
  agenda?: string;
  dateStr?: string;
  startTimeStr?: string;
  durationMinutes?: number;
  participantUserIds?: string[];
  externalEmails?: string[];
  savedAt: number;
}

const PENDING_MAX_AGE_MS = 15 * 60 * 1000;

function pendingKey(userId: string): string {
  return `aven_pending_meet_action:${String(userId || "").trim()}`;
}

export function savePendingMeetAction(userId: string, action: Omit<PendingMeetAction, "savedAt">) {
  if (typeof window === "undefined" || !userId) return;
  try {
    sessionStorage.setItem(pendingKey(userId), JSON.stringify({ ...action, savedAt: Date.now() }));
  } catch {}
}

export function peekPendingMeetAction(userId: string): PendingMeetAction | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = sessionStorage.getItem(pendingKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingMeetAction;
    if (!parsed?.savedAt || Date.now() - parsed.savedAt > PENDING_MAX_AGE_MS) {
      sessionStorage.removeItem(pendingKey(userId));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingMeetAction(userId: string) {
  if (typeof window === "undefined" || !userId) return;
  try {
    sessionStorage.removeItem(pendingKey(userId));
  } catch {}
}

interface GoogleMeetOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  officialEmail: string;
  userId?: string;
  connectionState?: string;
  errorMessage?: string | null;
  pendingAction?: Omit<PendingMeetAction, "savedAt"> | null;
}

export default function GoogleMeetOnboardingModal({
  isOpen,
  onClose,
  theme,
  officialEmail,
  userId,
  connectionState = "not_connected",
  errorMessage = null,
  pendingAction = null,
}: GoogleMeetOnboardingModalProps) {
  const isDark = theme === "dark";
  const [copied, setCopied] = useState(false);
  const [hasExistingAccount, setHasExistingAccount] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(errorMessage);

  if (!isOpen) return null;

  const handleCopyEmail = () => {
    if (!officialEmail || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(officialEmail);
    setCopied(true);
    notify.success("Official company email copied.");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleConnect = async () => {
    if (connecting) return;
    setConnecting(true);
    setLocalError(null);
    if (userId && pendingAction) {
      savePendingMeetAction(userId, pendingAction);
    }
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
        setLocalError(json.error || "Unable to start Google authorization right now.");
        setConnecting(false);
        return;
      }
      if (isCapacitorNative()) {
        await openExternalSecureUrl(json.authUrl);
        setConnecting(false);
        return;
      }
      window.location.href = json.authUrl;
    } catch {
      setLocalError("Network error starting Google Meet authorization. Please try again.");
      setConnecting(false);
    }
  };

  const overlayCls =
    "fixed inset-0 z-[135] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4";
  const panelCls = `aven-liquid-glass w-full max-w-lg rounded-[16px] border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
    isDark ? "border-white/15 bg-[#121216]/98 text-[#F5F5F5]" : "border-black/15 bg-white/98 text-[#080808]"
  }`;

  const needsReconnectNote =
    connectionState === "verification_required" ||
    connectionState === "reconnect_required" ||
    connectionState === "authorization_expired" ||
    connectionState === "access_revoked";

  return (
    <div className={overlayCls} onClick={onClose} data-testid="google-meet-onboarding-modal">
      <div className={panelCls} onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center shrink-0">
              <Video className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold truncate">Get Started with Google Meet</h3>
              <p className="text-[11px] opacity-65 truncate">Connect once. Use everywhere.</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close setup dialog"
            onClick={onClose}
            className="h-8 w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 overflow-y-auto text-[12px]">
          {(localError || errorMessage || needsReconnectNote) && (
            <div className="p-2.5 rounded-[10px] border border-amber-500/35 bg-amber-500/10 text-[11.5px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>
                {localError ||
                  errorMessage ||
                  "Please connect using your verified official company Google identity."}
              </span>
            </div>
          )}

          {/* Official Company Email */}
          <div className="p-3 rounded-[10px] border border-black/12 dark:border-white/12 bg-black/[0.025] dark:bg-white/[0.03] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-semibold opacity-60">
                Your official company email
              </div>
              <div className="text-[13px] font-semibold truncate mt-0.5" data-testid="onboarding-official-email">
                {officialEmail || "Not configured"}
              </div>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  aria-label="Copy official company email"
                  className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>Copy email</TooltipContent>
            </Tooltip>
          </div>

          {/* Quick Setup */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider opacity-65">Quick Setup</div>
            <div className="space-y-2 text-[11.5px]">
              <div className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full border border-black/20 dark:border-white/20 text-[10.5px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div>
                  <div className="font-medium">Create a Google Account using your existing company email.</div>
                  <div className="opacity-70 mt-0.5">
                    Click <strong>Use my existing email address instead</strong> (do not create a new Gmail mailbox). Verification emails will arrive in your existing Zoho mailbox.
                  </div>
                </div>
              </div>
              <div className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full border border-black/20 dark:border-white/20 text-[10.5px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div>
                  <div className="font-medium">Securely connect your Google Account.</div>
                  <div className="opacity-70 mt-0.5">
                    Sign in via Google&apos;s official screen using <strong>{officialEmail}</strong>.
                  </div>
                </div>
              </div>
              <div className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 flex items-start gap-2.5">
                <span className="h-5 w-5 rounded-full border border-black/20 dark:border-white/20 text-[10.5px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <div>
                  <div className="font-medium">Start hosting meetings across AVEN360.</div>
                  <div className="opacity-70 mt-0.5">
                    {pendingAction
                      ? "Your pending meeting details are saved and will resume right after connection."
                      : "Audio calls, video calls, aConnect rooms, and aCalendar schedules use your own identity."}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-[9px] border border-emerald-500/25 bg-emerald-500/5 text-[11px] flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              Your existing Zoho Mail account, emails, password, and company email configuration will remain unchanged.
            </span>
          </div>

          {hasExistingAccount && (
            <div className="p-2 rounded-[8px] border border-black/10 dark:border-white/10 text-[11px] flex items-center gap-1.5 opacity-85">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>Great—click Connect Google Meet below and pick {officialEmail}.</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!hasExistingAccount && (
              <>
                <a
                  href="https://accounts.google.com/signup"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  Create Google Account <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setHasExistingAccount(true)}
                  className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] font-medium cursor-pointer"
                >
                  I Already Have a Google Account
                </button>
              </>
            )}

            <button
              type="button"
              disabled={connecting}
              onClick={() => void handleConnect()}
              data-testid="onboarding-connect-google-btn"
              className={`h-9 px-3.5 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {connecting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Connecting...
                </>
              ) : localError ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Connect Google Meet
                </>
              ) : (
                <>
                  <Plug className="w-3.5 h-3.5" /> Connect Google Meet
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] ml-auto cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
