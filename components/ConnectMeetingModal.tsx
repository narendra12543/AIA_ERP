"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Plug,
  UserRoundPlus,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import AiAssistControl from "./AiAssistControl";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface ParticipantOption {
  userId: string;
  name: string;
  email: string;
}

interface ConnectMeetingModalProps {
  isOpen: boolean;
  mode: "meet_now" | "schedule";
  onClose: () => void;
  theme: "dark" | "light";
  conversationId: string;
  conversationTitle: string;
  currentUserId: string;
  defaultParticipants: ParticipantOption[];
  onMeetingCreated: (info: { meetingId?: string; meetLink?: string }) => Promise<void> | void;
}

export default function ConnectMeetingModal({
  isOpen,
  mode,
  onClose,
  theme,
  conversationId,
  conversationTitle,
  currentUserId,
  defaultParticipants,
  onMeetingCreated,
}: ConnectMeetingModalProps) {
  const isDark = theme === "dark";
  const [title, setTitle] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [externalInput, setExternalInput] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [startTimeStr, setStartTimeStr] = useState("10:30");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [agenda, setAgenda] = useState("");
  const [sendZohoInvite, setSendZohoInvite] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [identityLoading, setIdentityLoading] = useState(true);
  const [googleIdentity, setGoogleIdentity] = useState<{
    connected: boolean;
    googleEmail: string;
    mockMode: boolean;
    envConfigured: boolean;
  } | null>(null);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createdResult, setCreatedResult] = useState<{ meetLink?: string; title: string; zohoSent?: number } | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) {
      setCreatedResult(null);
      return;
    }
    const baseName = conversationTitle || "Team Discussion";
    setTitle(mode === "meet_now" ? `${baseName} — Google Meet` : `${baseName} — Review Meeting`);
    setSelectedUserIds(
      defaultParticipants
        .map((p) => p.userId)
        .filter((uid) => Boolean(uid) && uid !== currentUserId)
    );
    setExternalEmails([]);
    setAgenda("");
    setSendZohoInvite(true);
    const tomorrow = new Date(Date.now() + 3600_000);
    setDateStr(tomorrow.toISOString().slice(0, 10));
    setStartTimeStr("11:00");

    setIdentityLoading(true);
    fetch("/api/integrations/google?action=status&scope=personal", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setGoogleIdentity({
            connected: Boolean(d.personal?.connected),
            googleEmail: String(d.personal?.googleEmail || ""),
            mockMode: Boolean(d.mockMode),
            envConfigured: Boolean(d.envConfigured),
          });
        }
      })
      .finally(() => setIdentityLoading(false));
  }, [isOpen, mode, conversationTitle, defaultParticipants, currentUserId]);

  if (!isOpen) return null;

  const handleConnectMyGoogle = async () => {
    setConnectingGoogle(true);
    try {
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_oauth", scopeMode: "personal", includeMeetScopes: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.authUrl) {
        notify.error(json.error || "Unable to open Google authorization.");
        return;
      }
      window.location.href = json.authUrl;
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handlePickedContacts = (pickedList: PickedUnifiedContact[]) => {
    const nextUserIds = new Set(selectedUserIds);
    const nextExt = new Set(externalEmails);
    for (const c of pickedList) {
      if (c.isInternalEmployee && c.id.startsWith("employee:")) {
        const uid = c.id.slice("employee:".length);
        if (uid && uid !== currentUserId) nextUserIds.add(uid);
      } else if (c.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email)) {
        nextExt.add(c.email.trim().toLowerCase());
      }
    }
    setSelectedUserIds(Array.from(nextUserIds));
    setExternalEmails(Array.from(nextExt));
  };

  const handleAddManualEmail = () => {
    const email = externalInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      notify.warning("Enter a valid email address.");
      return;
    }
    setExternalEmails((prev) => (prev.includes(email) ? prev : [...prev, email]));
    setExternalInput("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        action: mode === "meet_now" ? "meet_now" : "schedule",
        title: title.trim(),
        conversationId,
        participantUserIds: selectedUserIds,
        externalInvites: externalEmails,
        durationMinutes,
        timezone: "Asia/Kolkata",
        sendZohoInvite,
        useGoogleMeet: true,
        idempotencyKey: `conv_${mode}_${conversationId}_${currentUserId}_${Math.floor(Date.now() / 8000)}`,
      };
      if (mode === "schedule") {
        const startIso = new Date(`${dateStr}T${startTimeStr}:00+05:30`).toISOString();
        const endIso = new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString();
        payload.startAt = startIso;
        payload.endAt = endIso;
        payload.agenda = agenda.trim();
        payload.meetingType = "online";
      }

      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Unable to create meeting.");
        return;
      }

      const meetLink = String(json?.meeting?.meet_link || "");
      const zohoSent = Number(json?.zohoInvite?.sentCount || 0);
      notify.success(
        mode === "meet_now"
          ? "Google Meet created and posted to conversation."
          : "Meeting scheduled and shared in conversation."
      );
      setCreatedResult({ meetLink, title: title.trim(), zohoSent });
      await onMeetingCreated({ meetingId: json?.meeting?.id, meetLink });
    } finally {
      setSubmitting(false);
    }
  };

  const overlayCls = "fixed inset-0 z-[125] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4";
  const panelCls = `aven-liquid-glass w-full max-w-lg rounded-[16px] border shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
    isDark ? "border-white/15 bg-[#121216]/98 text-[#F5F5F5]" : "border-black/15 bg-white/98 text-[#080808]"
  }`;
  const inputCls = `h-9 px-2.5 rounded-[8px] border text-[12px] outline-none ${
    isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  const needsGoogleAuth =
    !identityLoading && googleIdentity && !googleIdentity.connected && !googleIdentity.mockMode;

  return (
    <>
      <div className={overlayCls} onClick={onClose} data-testid="connect-meeting-modal">
        <div className={panelCls} onClick={(e) => e.stopPropagation()}>
          <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {mode === "meet_now" ? <Video className="w-4 h-4 shrink-0" /> : <CalendarPlus className="w-4 h-4 shrink-0" />}
              <div className="min-w-0">
                <h3 className="text-[13.5px] font-semibold truncate">
                  {mode === "meet_now" ? "Start Google Meet" : "Schedule Meeting"}
                </h3>
                <p className="text-[10.5px] opacity-65 truncate">
                  Organizer: {googleIdentity?.connected ? googleIdentity.googleEmail : "Your verified Google identity"}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close meeting dialog"
              onClick={onClose}
              className="h-8 w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {createdResult ? (
            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-[12px] border border-emerald-500/30 bg-emerald-500/10 space-y-1">
                <div className="text-[13px] font-semibold">{createdResult.title}</div>
                <div className="text-[11.5px] opacity-80">
                  Meeting card posted to conversation.
                  {createdResult.zohoSent ? ` Sent ${createdResult.zohoSent} official invitation(s) via Zoho Mail.` : ""}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {createdResult.meetLink && (
                  <a
                    href={createdResult.meetLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`h-9 px-4 rounded-[8px] text-[12.5px] font-medium inline-flex items-center gap-1.5 ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    <Video className="w-4 h-4" /> Join Meeting <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {createdResult.meetLink && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Copy Google Meet link"
                        onClick={() => {
                          if (typeof navigator !== "undefined" && navigator.clipboard && createdResult.meetLink) {
                            void navigator.clipboard.writeText(createdResult.meetLink);
                            notify.success("Meeting link copied.");
                          }
                        }}
                        className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy Link
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>Copy Meet link</TooltipContent>
                  </Tooltip>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] ml-auto cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="p-4 space-y-3 overflow-y-auto">
              {needsGoogleAuth && (
                <div className="p-3 rounded-[10px] border border-amber-500/35 bg-amber-500/10 space-y-2 text-[11.5px]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>
                      Your employee Google account is not connected yet. Connect your own Google identity so meetings use your calendar and Meet host permissions.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={connectingGoogle || !googleIdentity?.envConfigured}
                    onClick={() => void handleConnectMyGoogle()}
                    className={`h-8 px-3 rounded-[7px] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    <Plug className="w-3.5 h-3.5" />
                    {connectingGoogle ? "Redirecting..." : "Connect Your Google Account"}
                  </button>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium opacity-75 mb-1">Meeting Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className={`${inputCls} w-full`}
                />
              </div>

              {mode === "schedule" && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Date (IST)</label>
                    <input
                      type="date"
                      required
                      value={dateStr}
                      onChange={(e) => setDateStr(e.target.value)}
                      className={`${inputCls} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Start Time</label>
                    <input
                      type="time"
                      required
                      value={startTimeStr}
                      onChange={(e) => setStartTimeStr(e.target.value)}
                      className={`${inputCls} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Duration</label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className={`${inputCls} w-full`}
                    >
                      <option value={15}>15 mins</option>
                      <option value={30}>30 mins</option>
                      <option value={45}>45 mins</option>
                      <option value={60}>60 mins</option>
                      <option value={90}>90 mins</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Participants */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium opacity-75 inline-flex items-center gap-1">
                    <UsersRound className="w-3.5 h-3.5" /> Participants ({selectedUserIds.length + externalEmails.length})
                  </span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Pick participants from Directory or Google Contacts"
                        onClick={() => setPickerOpen(true)}
                        className="h-7 px-2 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserRoundPlus className="w-3.5 h-3.5" /> Add from Contacts
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>Pick internal teammates or external Google Contacts</TooltipContent>
                  </Tooltip>
                </div>

                {defaultParticipants.filter((p) => p.userId !== currentUserId).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {defaultParticipants
                      .filter((p) => p.userId !== currentUserId)
                      .map((p) => {
                        const checked = selectedUserIds.includes(p.userId);
                        return (
                          <button
                            key={p.userId}
                            type="button"
                            onClick={() =>
                              setSelectedUserIds((prev) =>
                                prev.includes(p.userId)
                                  ? prev.filter((x) => x !== p.userId)
                                  : [...prev, p.userId]
                              )
                            }
                            className={`h-7 px-2 rounded-[7px] border text-[11px] cursor-pointer ${
                              checked
                                ? isDark
                                  ? "bg-white text-[#080808] border-white font-medium"
                                  : "bg-[#080808] text-white border-[#080808] font-medium"
                                : "border-black/15 dark:border-white/15 opacity-70"
                            }`}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="email"
                    value={externalInput}
                    onChange={(e) => setExternalInput(e.target.value)}
                    placeholder="Add external guest email..."
                    className={`${inputCls} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={handleAddManualEmail}
                    className="h-9 px-2.5 rounded-[8px] border border-black/15 dark:border-white/15 text-[11px] font-medium cursor-pointer"
                  >
                    Add
                  </button>
                </div>

                {externalEmails.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {externalEmails.map((em) => (
                      <span
                        key={em}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-black/15 dark:border-white/15 text-[10.5px]"
                      >
                        {em}
                        <button
                          type="button"
                          aria-label={`Remove ${em}`}
                          onClick={() => setExternalEmails((prev) => prev.filter((x) => x !== em))}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {mode === "schedule" && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium opacity-75">Agenda &amp; Meeting Notes (Optional)</label>
                    <AiAssistControl
                      theme={theme}
                      contextType="meeting_agenda"
                      draftText={agenda}
                      onApply={(next, kind) =>
                        setAgenda((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                      }
                      contextData={{ meetingTitle: title, meetingTime: `${dateStr} ${startTimeStr} IST` }}
                      testId="meeting-agenda-ai-btn"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={agenda}
                    onChange={(e) => setAgenda(e.target.value)}
                    placeholder="Agenda items or technical review points..."
                    className={`w-full p-2.5 rounded-[8px] border text-[12px] outline-none ${
                      isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
                    }`}
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-[11.5px] cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={sendZohoInvite}
                  onChange={(e) => setSendZohoInvite(e.target.checked)}
                />
                <Mail className="w-3.5 h-3.5 opacity-75" />
                <span>Send official invitation via Zoho Mail (coordinates notifications to prevent duplicates)</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 sm:h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || Boolean(needsGoogleAuth) || !title.trim()}
                  data-testid="connect-meeting-submit-btn"
                  className={`h-9 sm:h-8 px-4 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                  }`}
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : mode === "meet_now" ? (
                    <Video className="w-3.5 h-3.5" />
                  ) : (
                    <CalendarPlus className="w-3.5 h-3.5" />
                  )}
                  {submitting
                    ? "Creating..."
                    : mode === "meet_now"
                    ? "Start Google Meet"
                    : "Schedule & Share"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="email"
        multiSelect
        title="Add Meeting Participants"
        onSelect={(c) => handlePickedContacts([c])}
        onSelectMultiple={handlePickedContacts}
      />
    </>
  );
}
