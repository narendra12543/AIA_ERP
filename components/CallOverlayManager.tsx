"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  ExternalLink,
  MicOff,
  Phone,
  PhoneIncoming,
  PhoneOff,
  SlidersHorizontal,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import {
  CallSoundPrefs,
  loadCallSoundPrefs,
  playCallSound,
  saveCallSoundPrefs,
  stopAllCallSounds,
  unlockCallAudio,
} from "../lib/call-sounds";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface CallParticipantItem {
  userId: string;
  name: string;
  email: string;
  state: string;
}

interface ActiveCallItem {
  id: string;
  conversation_id?: string | null;
  meeting_id?: string | null;
  caller_user_id: string;
  caller_name: string;
  caller_email: string;
  caller_department?: string;
  call_mode: "audio" | "video";
  call_scope: "direct" | "group";
  title: string;
  meet_link: string;
  google_organizer_email?: string;
  status: string;
  timeout_seconds: number;
  expires_at: string;
  created_at: string;
  participants: CallParticipantItem[];
}

interface CallOverlayManagerProps {
  currentUserId?: string | null;
  theme: "dark" | "light";
  isActiveSession: boolean;
  onAudioPrefsOpenSignal?: number;
}

function getInitials(name?: string): string {
  const parts = String(name || "U").trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "U";
}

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

export default function CallOverlayManager({
  currentUserId,
  theme,
  isActiveSession,
  onAudioPrefsOpenSignal = 0,
}: CallOverlayManagerProps) {
  const isDark = theme === "dark";
  const [incoming, setIncoming] = useState<ActiveCallItem[]>([]);
  const [outgoing, setOutgoing] = useState<ActiveCallItem[]>([]);
  const [mutedRingtone, setMutedRingtone] = useState(false);
  const [busyCallId, setBusyCallId] = useState<string>("");
  const [audioBlockedNotice, setAudioBlockedNotice] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [soundPrefs, setSoundPrefs] = useState<CallSoundPrefs>(() => loadCallSoundPrefs(currentUserId || undefined));
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const prevOutStateRef = useRef<Map<string, string>>(new Map());
  const activeRingingIdRef = useRef<string | null>(null);

  const mutedRingtoneRef = useRef(mutedRingtone);
  mutedRingtoneRef.current = mutedRingtone;
  const pollInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    setSoundPrefs(loadCallSoundPrefs(currentUserId || undefined));
  }, [currentUserId]);

  useEffect(() => {
    if (onAudioPrefsOpenSignal > 0) setPrefsOpen(true);
  }, [onAudioPrefsOpenSignal]);

  const pollCalls = useCallback(async () => {
    if (!isActiveSession || !currentUserId) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    try {
      const res = await fetch("/api/connect/calls?mode=active", {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (!res.ok) return;
      const json = await res.json();
      const incList: ActiveCallItem[] = Array.isArray(json.incomingCalls) ? json.incomingCalls : [];
      const rawOutList: ActiveCallItem[] = Array.isArray(json.outgoingCalls) ? json.outgoingCalls : [];
      const hasRingingOut = rawOutList.some((o) => o.status === "ringing" || o.status === "initiating");
      const outList = rawOutList
        .filter((o) => {
          if (o.status === "ringing" || o.status === "initiating") return true;
          // Show accepted call card briefly only if no active outgoing call has superseded it
          return o.status === "accepted" && !hasRingingOut;
        })
        .sort((a, b) => {
          const aAct = a.status === "ringing" || a.status === "initiating" ? 0 : 1;
          const bAct = b.status === "ringing" || b.status === "initiating" ? 0 : 1;
          return aAct - bAct;
        });
      setIncoming(incList);
      setOutgoing(outList);
      setNowMs(Date.now());

      // Detect outgoing outcome transitions cleanly for audio confirmation cue + compact toast
      for (const o of rawOutList) {
        const prev = prevOutStateRef.current.get(o.id);
        if (prev && prev !== o.status) {
          if (o.status === "accepted") {
            playCallSound("call_accepted", { userId: currentUserId });
          } else if (o.status === "declined") {
            playCallSound("call_declined", { userId: currentUserId });
            notify.info(`${o.participants?.[0]?.name || "Recipient"} declined the call.`);
          } else if (o.status === "missed") {
            playCallSound("missed_call", { userId: currentUserId });
            notify.warning(`Call "${o.title}" was not answered.`);
          }
        }
        prevOutStateRef.current.set(o.id, o.status);
      }

      const activeIncoming = incList[0];
      const activeOutgoing = outList.find((o) => o.status === "ringing" || o.status === "initiating");

      if (activeIncoming && !mutedRingtoneRef.current) {
        const played = playCallSound(
          activeIncoming.call_mode === "audio" ? "incoming_audio" : "incoming_video",
          { userId: currentUserId, callId: activeIncoming.id }
        );
        activeRingingIdRef.current = activeIncoming.id;
        const st = await unlockCallAudio();
        setAudioBlockedNotice(played && st === "suspended");
      } else if (activeOutgoing && !mutedRingtoneRef.current) {
        playCallSound("outgoing_ringback", { userId: currentUserId, callId: activeOutgoing.id });
        activeRingingIdRef.current = activeOutgoing.id;
      } else if (activeRingingIdRef.current) {
        stopAllCallSounds();
        activeRingingIdRef.current = null;
        setAudioBlockedNotice(false);
        setMutedRingtone(false);
      }
    } catch {} finally {
      pollInFlightRef.current = false;
    }
  }, [isActiveSession, currentUserId]);

  const hasActiveRing =
    incoming.length > 0 || outgoing.some((o) => o.status === "ringing" || o.status === "initiating");

  useEffect(() => {
    if (!isActiveSession || !currentUserId) {
      stopAllCallSounds();
      setIncoming([]);
      setOutgoing([]);
      return;
    }
    const initTimer = setTimeout(() => void pollCalls(), 2400);
    // Adaptive visibility-aware polling: 4s when an active call is ringing, 12s when idle
    const pollId = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void pollCalls();
    }, hasActiveRing ? 4000 : 12000);
    const onCallInitiated = () => {
      void unlockCallAudio();
      void pollCalls();
    };
    const onVisibility = () => {
      if (!document.hidden) void pollCalls();
    };
    window.addEventListener("aven:calls-refresh", onCallInitiated);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(initTimer);
      clearInterval(pollId);
      window.removeEventListener("aven:calls-refresh", onCallInitiated);
      document.removeEventListener("visibilitychange", onVisibility);
      stopAllCallSounds();
    };
  }, [isActiveSession, currentUserId, pollCalls, hasActiveRing]);

  // Run 1-second ring timer tick ONLY while an incoming or outgoing call card is actively ringing
  useEffect(() => {
    if (incoming.length === 0 && outgoing.length === 0) return;
    setNowMs(Date.now());
    const tickId = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tickId);
  }, [incoming.length, outgoing.length]);

  useEffect(() => {
    const onUnload = () => stopAllCallSounds();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  const handleCallAction = async (call: ActiveCallItem, action: "accept" | "decline" | "cancel") => {
    if (busyCallId === call.id) return;
    setBusyCallId(call.id);
    stopAllCallSounds();
    try {
      const res = await fetch("/api/connect/calls", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({ callId: call.id, action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || `Unable to ${action} call.`);
        await pollCalls();
        return;
      }
      if (action === "accept") {
        playCallSound("call_accepted", { userId: currentUserId || undefined });
        const link = json.meetLink || call.meet_link;
        if (link && typeof window !== "undefined") {
          window.open(link, "_blank", "noopener,noreferrer");
          void fetch("/api/connect/calls", {
            method: "PATCH",
            headers: { "Content-Type": "application/json", ...getTabHeaders() },
            body: JSON.stringify({ callId: call.id, action: "mark_join_opened" }),
          }).catch(() => {});
        }
        notify.success(
          call.call_mode === "audio"
            ? "Accepted — opening Google Meet (turn off camera for audio-only)."
            : "Accepted — opening Google Meet."
        );
      } else if (action === "decline") {
        playCallSound("call_declined", { userId: currentUserId || undefined });
      } else if (action === "cancel" && json.note) {
        notify.info(json.note);
      }
      await pollCalls();
    } finally {
      setBusyCallId("");
    }
  };

  const updatePrefs = (patch: Partial<CallSoundPrefs>) => {
    const next = { ...soundPrefs, ...patch };
    setSoundPrefs(next);
    saveCallSoundPrefs(next, currentUserId || undefined);
    if (!next.enabled || next.dnd) {
      stopAllCallSounds();
    }
  };

  const hasCards = incoming.length > 0 || outgoing.length > 0 || prefsOpen;
  if (!isActiveSession || !hasCards) return null;

  const cardCls = `rounded-[10px] border shadow-2xl p-3.5 ${
    isDark
      ? "border-[#373F48] bg-[#1B2026] text-[#F1F3F5]"
      : "border-[#AAB1BA] bg-[#FFFFFF] text-[#17191C]"
  }`;

  return (
    <div
      className="fixed aven-safe-overlay-top right-2 sm:right-4 z-[140] w-[calc(100vw-16px)] sm:w-[360px] flex flex-col gap-2 pointer-events-none"
      data-testid="call-overlay-container"
    >
      {/* Incoming Calls */}
      {incoming.map((call) => (
        <div key={call.id} data-testid="incoming-call-card" className={`${cardCls} pointer-events-auto space-y-2.5`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-10 w-10 rounded-full border border-black/15 dark:border-white/15 flex items-center justify-center font-semibold text-xs shrink-0 animate-pulse">
                {getInitials(call.caller_name)}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wider font-semibold opacity-65 flex items-center gap-1">
                  {call.call_mode === "audio" ? <PhoneIncoming className="w-3 h-3" /> : <Video className="w-3 h-3" />}
                  Incoming {call.call_mode === "audio" ? "Audio Call" : "Video Call"}
                </div>
                <div className="text-[13.5px] font-semibold truncate">{call.caller_name}</div>
                <div className="text-[10.5px] opacity-70 truncate">
                  {call.caller_email}
                  {call.caller_department ? ` · ${call.caller_department}` : ""}
                </div>
              </div>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    setMutedRingtone(true);
                    stopAllCallSounds();
                  }}
                  aria-label="Mute ringtone"
                  className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Mute Ringtone</TooltipContent>
            </Tooltip>
          </div>

          {audioBlockedNotice && (
            <button
              type="button"
              onClick={async () => {
                await unlockCallAudio();
                setAudioBlockedNotice(false);
                playCallSound(call.call_mode === "audio" ? "incoming_audio" : "incoming_video", {
                  userId: currentUserId || undefined,
                  callId: call.id,
                });
              }}
              className="w-full py-1 px-2 rounded border border-black/15 dark:border-white/15 text-[10.5px] text-center cursor-pointer"
            >
              Browser blocked autoplay audio — tap to enable ringtone
            </button>
          )}

          {call.call_mode === "audio" && (
            <div className="text-[10.5px] opacity-70 flex items-center gap-1">
              <MicOff className="w-3 h-3 shrink-0" /> Opens Google Meet — keep camera off for voice call.
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              data-testid="incoming-call-accept-btn"
              disabled={busyCallId === call.id}
              onClick={() => void handleCallAction(call, "accept")}
              className="flex-1 h-10 sm:h-9 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Phone className="w-3.5 h-3.5" /> Accept &amp; Join
            </button>
            <button
              type="button"
              data-testid="incoming-call-decline-btn"
              disabled={busyCallId === call.id}
              onClick={() => void handleCallAction(call, "decline")}
              className="flex-1 h-10 sm:h-9 rounded-[8px] bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <PhoneOff className="w-3.5 h-3.5" /> Decline
            </button>
          </div>
        </div>
      ))}

      {/* Outgoing Calls */}
      {outgoing.map((call) => {
        const elapsedSecs = Math.max(0, Math.floor((nowMs - new Date(call.created_at).getTime()) / 1000));
        const parts = Array.isArray(call.participants) ? call.participants : [];
        const firstTarget = parts[0];
        return (
          <div key={call.id} data-testid="outgoing-call-card" className={`${cardCls} pointer-events-auto space-y-2.5`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-full border border-black/15 dark:border-white/15 flex items-center justify-center font-semibold text-xs shrink-0">
                  {call.call_scope === "group" ? (
                    <Users className="w-4 h-4" />
                  ) : (
                    getInitials(firstTarget?.name || call.title)
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] uppercase tracking-wider font-semibold opacity-65 flex items-center gap-1">
                    {call.call_mode === "audio" ? <Phone className="w-3 h-3" /> : <Video className="w-3 h-3" />}
                    {call.status === "accepted"
                      ? "Call Accepted"
                      : call.status === "ringing"
                      ? `Ringing (${elapsedSecs}s / ${call.timeout_seconds}s)`
                      : `Call ${call.status}`}
                  </div>
                  <div className="text-[13px] font-semibold truncate">
                    {call.call_scope === "group"
                      ? `${call.title} (${parts.length})`
                      : firstTarget?.name || call.title}
                  </div>
                  {call.call_scope === "direct" && firstTarget?.email && (
                    <div className="text-[10.5px] opacity-70 truncate">{firstTarget.email}</div>
                  )}
                </div>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setPrefsOpen((v) => !v)}
                    aria-label="Call sound settings"
                    className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center justify-center cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Ringtone &amp; Sound Settings</TooltipContent>
              </Tooltip>
            </div>

            {parts.length > 0 && (
              <div className="space-y-1 max-h-24 overflow-y-auto text-[11px]">
                {parts.map((p) => (
                  <div key={p.userId} className="flex items-center justify-between gap-2 px-2 py-1 rounded border border-black/8 dark:border-white/8">
                    <span className="truncate">{p.name || p.email}</span>
                    <span className="uppercase text-[10px] font-medium opacity-75 shrink-0">{p.state}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              {call.meet_link && (
                <a
                  href={call.meet_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`flex-1 h-9 rounded-[8px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 ${
                    isDark
                      ? "bg-white text-[#080808]"
                      : "bg-[#080808] text-white dark:bg-white dark:text-[#080808]"
                  }`}
                >
                  Open Meet <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {(call.status === "ringing" || call.status === "initiating") && (
                <button
                  type="button"
                  data-testid="outgoing-call-cancel-btn"
                  disabled={busyCallId === call.id}
                  onClick={() => void handleCallAction(call, "cancel")}
                  className="h-9 px-3 rounded-[8px] bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <PhoneOff className="w-3.5 h-3.5" /> Cancel Call
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* Call Sound Preferences Popover Card */}
      {prefsOpen && (
        <div data-testid="call-sound-prefs-card" className={`${cardCls} pointer-events-auto space-y-2.5 text-[11.5px]`}>
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5" /> Call Audio &amp; Ringtone Settings
            </span>
            <button
              type="button"
              onClick={() => setPrefsOpen(false)}
              className="h-6 w-6 rounded flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Calling Sounds</span>
            <button
              type="button"
              onClick={() => updatePrefs({ enabled: !soundPrefs.enabled })}
              className="h-7 px-2.5 rounded border border-black/15 dark:border-white/15 font-medium cursor-pointer"
            >
              {soundPrefs.enabled ? "Enabled" : "Muted"}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Do Not Disturb</span>
            <button
              type="button"
              onClick={() => updatePrefs({ dnd: !soundPrefs.dnd })}
              className="h-7 px-2.5 rounded border border-black/15 dark:border-white/15 inline-flex items-center gap-1 font-medium cursor-pointer"
            >
              {soundPrefs.dnd ? <BellOff className="w-3 h-3 text-amber-500" /> : <Bell className="w-3 h-3" />}
              {soundPrefs.dnd ? "DND Active" : "DND Off"}
            </button>
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <span>Ringtone Volume</span>
              <span>{Math.round(soundPrefs.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={soundPrefs.volume}
              onChange={(e) => updatePrefs({ volume: Number(e.target.value) })}
              className="w-full"
            />
          </div>
          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={async () => {
                await unlockCallAudio();
                playCallSound("incoming_video", { userId: currentUserId || undefined, forceIgnoreDnd: true });
                setTimeout(() => stopAllCallSounds(false), 1800);
              }}
              className="flex-1 h-8 rounded border border-black/15 dark:border-white/15 font-medium cursor-pointer"
            >
              Test Ringtone
            </button>
            <button
              type="button"
              onClick={async () => {
                await unlockCallAudio();
                playCallSound("outgoing_ringback", { userId: currentUserId || undefined, forceIgnoreDnd: true });
                setTimeout(() => stopAllCallSounds(false), 1200);
              }}
              className="flex-1 h-8 rounded border border-black/15 dark:border-white/15 font-medium cursor-pointer"
            >
              Test Ringback
            </button>
            <button
              type="button"
              onClick={() => stopAllCallSounds()}
              className="h-8 px-2.5 rounded border border-black/15 dark:border-white/15 font-medium cursor-pointer"
            >
              Stop
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
