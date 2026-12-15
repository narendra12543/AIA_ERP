"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  ExternalLink,
  Link as LinkIcon,
  Loader2,
  Mail,
  Pin,
  Plug,
  Send,
  UserRoundPlus,
  Users,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { addMinutesToIstTime, getNextValidIstSlot, isPastIstDateTime } from "../lib/ist-time";
import AiAssistControl from "./AiAssistControl";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import GoogleMeetOnboardingModal, {
  clearPendingMeetAction,
  peekPendingMeetAction,
  type PendingMeetAction,
} from "./GoogleMeetOnboardingModal";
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
  conversationType?: "dm" | "group" | "channel" | "announcement" | string;
  canPublishAnnouncements?: boolean;
  currentUserId: string;
  currentUserEmail?: string;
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
  conversationType = "group",
  canPublishAnnouncements = false,
  currentUserId,
  currentUserEmail = "",
  defaultParticipants,
  onMeetingCreated,
}: ConnectMeetingModalProps) {
  const isDark = theme === "dark";
  const isAnnouncement = conversationType === "announcement";

  const [title, setTitle] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [externalInput, setExternalInput] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [startTimeStr, setStartTimeStr] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [agenda, setAgenda] = useState("");
  const [sendZohoInvite, setSendZohoInvite] = useState(false);
  const [pinAnnouncement, setPinAnnouncement] = useState(true);
  const [announcementAudience, setAnnouncementAudience] = useState<
    "custom" | "all_employees" | "departments" | "roles" | "teams"
  >("all_employees");
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [orgTargets, setOrgTargets] = useState<{
    departments: Array<{ id: string; name: string }>;
    groups: Array<{ id: string; name: string }>;
    roles: Array<{ id: string; name: string }>;
  }>({
    departments: [],
    groups: [],
    roles: [],
  });
  const [pickerOpen, setPickerOpen] = useState(false);

  const [identityLoading, setIdentityLoading] = useState(true);
  const [googleIdentity, setGoogleIdentity] = useState<{
    connected: boolean;
    connectionState?: string;
    mismatchReason?: string | null;
    googleEmail: string;
    mockMode: boolean;
    envConfigured: boolean;
  } | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingErr, setOnboardingErr] = useState<string | null>(null);
  const [zohoSender, setZohoSender] = useState<{
    available: boolean;
    email: string;
    displayName: string;
  }>({ available: false, email: "", displayName: "" });

  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [invitingZoho, setInvitingZoho] = useState(false);
  const [inviteDrawerOpen, setInviteDrawerOpen] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    meetingId: string;
    meetLink?: string;
    title: string;
    zohoSent?: number;
    zohoSkippedReason?: string;
    googleOrganizerEmail?: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setCreatedResult(null);
      setInviteDrawerOpen(false);
      return;
    }
    const baseName = conversationTitle || "Team Discussion";
    setTitle(mode === "meet_now" ? `${baseName} — Google Meet` : `${baseName} — Scheduled Meeting`);
    // Meet Now keeps optional participant selection clean without auto-inviting via email;
    // non-announcement conversations preserve thread visibility automatically via card.
    setSelectedUserIds(
      mode === "schedule" && !isAnnouncement
        ? defaultParticipants.map((p) => p.userId).filter((uid) => Boolean(uid) && uid !== currentUserId)
        : []
    );
    setExternalEmails([]);
    setAgenda("");
    setSendZohoInvite(false);
    setPinAnnouncement(isAnnouncement);
    setAnnouncementAudience(isAnnouncement ? "all_employees" : "custom");
    setSelectedDeptIds([]);
    setSelectedRoles([]);
    setSelectedGroupIds([]);

    const nextSlot = getNextValidIstSlot(45, 15);
    setDurationMinutes(45);
    setDateStr(nextSlot.dateStr);
    setStartTimeStr(nextSlot.startTime);

    // Restore pending details if returning from first-time Google Meet OAuth setup
    const restored: PendingMeetAction | null = peekPendingMeetAction(currentUserId);
    if (restored && restored.conversationId === conversationId) {
      if (restored.title) setTitle(restored.title);
      if (restored.agenda) setAgenda(restored.agenda);
      if (restored.dateStr) setDateStr(restored.dateStr);
      if (restored.startTimeStr) setStartTimeStr(restored.startTimeStr);
      if (restored.durationMinutes) setDurationMinutes(restored.durationMinutes);
      if (Array.isArray(restored.participantUserIds)) setSelectedUserIds(restored.participantUserIds);
      if (Array.isArray(restored.externalEmails)) setExternalEmails(restored.externalEmails);
      clearPendingMeetAction(currentUserId);
    }

    setIdentityLoading(true);
    fetch("/api/integrations/google?action=status&scope=personal", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setGoogleIdentity({
            connected: Boolean(d.personal?.connected),
            connectionState: String(d.personal?.connectionState || "not_connected"),
            mismatchReason: d.personal?.mismatchReason || null,
            googleEmail: String(d.personal?.googleEmail || ""),
            mockMode: Boolean(d.mockMode),
            envConfigured: Boolean(d.envConfigured),
          });
          setZohoSender({
            available: Boolean(d.zohoSender?.available),
            email: String(d.zohoSender?.email || ""),
            displayName: String(d.zohoSender?.displayName || ""),
          });
        }
      })
      .finally(() => setIdentityLoading(false));

    if (isAnnouncement) {
      fetch("/api/calendar?mode=targets", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            setOrgTargets({
              departments: Array.isArray(d.departments) ? d.departments : [],
              groups: Array.isArray(d.groups) ? d.groups : [],
              roles: Array.isArray(d.roles) ? d.roles : [],
            });
          }
        })
        .catch(() => {});
    }
  }, [isOpen, mode, conversationTitle, defaultParticipants, currentUserId, isAnnouncement]);

  if (!isOpen) return null;

  const computedEndTimeStr =
    dateStr && startTimeStr ? addMinutesToIstTime(dateStr, startTimeStr, durationMinutes) : "";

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
    const selfLower = currentUserEmail.trim().toLowerCase();
    for (const c of pickedList) {
      if (c.isInternalEmployee && c.id.startsWith("employee:")) {
        const uid = c.id.slice("employee:".length);
        if (uid && uid !== currentUserId) nextUserIds.add(uid);
      } else if (c.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email)) {
        const clean = c.email.trim().toLowerCase();
        if (clean !== selfLower) nextExt.add(clean);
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
    if (email === currentUserEmail.trim().toLowerCase()) {
      notify.info("Your own email is the organizer identity and does not need to be invited.");
      setExternalInput("");
      return;
    }
    setExternalEmails((prev) => (prev.includes(email) ? prev : [...prev, email]));
    setExternalInput("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (mode === "schedule" && dateStr && startTimeStr && isPastIstDateTime(dateStr, startTimeStr)) {
      notify.error("Cannot schedule a meeting in the past. Pick the next valid IST time slot.");
      return;
    }
    setSubmitting(true);
    try {
      const uniqueKey = `${mode}_${conversationId}_${currentUserId}_${Date.now()}`;
      const payload: Record<string, any> = {
        action: mode === "meet_now" ? "meet_now" : "schedule",
        title: title.trim(),
        conversationId,
        participantUserIds: selectedUserIds,
        externalInvites: externalEmails,
        durationMinutes,
        timezone: "Asia/Kolkata",
        // Meet Now NEVER automatically dispatches emails on creation
        sendZohoInvite: mode === "schedule" ? Boolean(sendZohoInvite && zohoSender.available) : false,
        useGoogleMeet: true,
        addAttendeesToGoogleCalendar: false,
        idempotencyKey: `conv_${uniqueKey}`,
      };
      if (isAnnouncement && canPublishAnnouncements) {
        payload.pinAnnouncement = pinAnnouncement;
        if (announcementAudience === "all_employees") payload.inviteAllEmployees = true;
        if (announcementAudience === "departments") payload.inviteDepartmentIds = selectedDeptIds;
        if (announcementAudience === "roles") payload.inviteRoles = selectedRoles;
        if (announcementAudience === "teams") payload.inviteGroupIds = selectedGroupIds;
      }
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
        if (
          json.code === "GOOGLE_EMPLOYEE_NOT_CONNECTED" ||
          json.code === "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
        ) {
          setOnboardingErr(json.error || null);
          setOnboardingOpen(true);
          return;
        }
        notify.error(json.error || "Unable to create meeting.");
        return;
      }

      const meetLink = String(json?.meeting?.meet_link || "");
      const zohoSent = Number(json?.zohoInvite?.sentCount || 0);
      const zohoSkippedReason = json?.zohoInvite?.skippedReason ? String(json.zohoInvite.skippedReason) : undefined;
      notify.success(
        mode === "meet_now"
          ? "Google Meet created & posted to chat (no emails sent automatically)."
          : "Meeting scheduled and shared in chat."
      );
      setCreatedResult({
        meetingId: String(json?.meeting?.id || ""),
        meetLink,
        title: title.trim(),
        zohoSent,
        zohoSkippedReason,
        googleOrganizerEmail: googleIdentity?.googleEmail || undefined,
      });
      await onMeetingCreated({ meetingId: json?.meeting?.id, meetLink });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendZohoInvitationsNow = async () => {
    if (!createdResult?.meetingId || invitingZoho) return;
    setInvitingZoho(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_invitations",
          meetingId: createdResult.meetingId,
          participantUserIds: selectedUserIds,
          externalInvites: externalEmails,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Unable to send official Zoho Mail invitations.");
        return;
      }
      const sent = Number(json?.zohoInvite?.sentCount || 0);
      notify.success(
        sent > 0
          ? `Sent ${sent} official invitation(s) via Zoho Mail (${json?.zohoInvite?.senderEmail || zohoSender.email}).`
          : "No eligible external/teammate recipients needed email invites."
      );
      setCreatedResult((prev) => (prev ? { ...prev, zohoSent: (prev.zohoSent || 0) + sent } : prev));
      setInviteDrawerOpen(false);
    } finally {
      setInvitingZoho(false);
    }
  };

  const overlayCls = "fixed inset-0 z-[125] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4";
  const panelCls = `aven-liquid-glass w-full max-w-lg rounded-[16px] border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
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
                  {mode === "meet_now" ? "Meet Now (Instant Google Meet)" : "Schedule Meeting (IST)"}
                </h3>
                <p className="text-[10.5px] opacity-65 truncate">
                  {isAnnouncement ? "Company Announcement · " : ""}Google Host:{" "}
                  {googleIdentity?.connected ? googleIdentity.googleEmail : "Connect personal Google"}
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
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div className="p-3.5 rounded-[12px] border border-emerald-500/30 bg-emerald-500/10 space-y-1">
                <div className="text-[13px] font-semibold">{createdResult.title}</div>
                <div className="text-[11.5px] opacity-80">
                  Meeting card shared in chat{createdResult.googleOrganizerEmail ? ` · Google Organizer: ${createdResult.googleOrganizerEmail}` : ""}.
                </div>
                {createdResult.zohoSent ? (
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    Official Zoho invitations sent: {createdResult.zohoSent} (via {zohoSender.email}).
                  </div>
                ) : createdResult.zohoSkippedReason ? (
                  <div className="text-[11px] text-amber-600 dark:text-amber-400">
                    {createdResult.zohoSkippedReason}
                  </div>
                ) : (
                  <div className="text-[11px] opacity-70">
                    No automatic Gmail/Zoho emails were sent. Use Invite Participants below if needed.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {createdResult.meetLink && (
                  <a
                    href={createdResult.meetLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`h-9 px-3.5 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 ${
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
                        <LinkIcon className="w-3.5 h-3.5" /> Copy Link
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>Copy Google Meet link</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-testid="meet-now-invite-btn"
                      onClick={() => setInviteDrawerOpen((v) => !v)}
                      className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" /> Invite Participants
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Send official Zoho Mail invitation (only after confirmation)</TooltipContent>
                </Tooltip>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] ml-auto cursor-pointer"
                >
                  Done
                </button>
              </div>

              {inviteDrawerOpen && (
                <div className="p-3 rounded-[10px] border border-black/15 dark:border-white/15 space-y-2.5 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" /> Select Participants for Zoho Invite
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      className="h-7 px-2 rounded-[6px] border border-black/15 dark:border-white/15 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserRoundPlus className="w-3 h-3" /> Pick Contacts
                    </button>
                  </div>

                  {zohoSender.available ? (
                    <div className="text-[11px] opacity-75">
                      Official Sender: <strong>{zohoSender.email}</strong> (your authorized Zoho mailbox; never sends from personal Gmail)
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400">
                      No authorized company Zoho mailbox assigned to your account. You can still share the Meet link directly in aConnect.
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <input
                      type="email"
                      value={externalInput}
                      onChange={(e) => setExternalInput(e.target.value)}
                      placeholder="Add participant email..."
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

                  {(selectedUserIds.length > 0 || externalEmails.length > 0) && (
                    <div className="text-[11px] opacity-75">
                      Queued for official invite: {selectedUserIds.length} teammate(s), {externalEmails.length} external email(s)
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={invitingZoho || !zohoSender.available || (selectedUserIds.length === 0 && externalEmails.length === 0)}
                      onClick={() => void handleSendZohoInvitationsNow()}
                      className={`h-8 px-3 rounded-[7px] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                        isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                      }`}
                    >
                      {invitingZoho ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Confirm &amp; Send Zoho Invite
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="p-4 space-y-3 overflow-y-auto">
              {/* Separated Identity Strip */}
              <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10.5px]">
                <div>
                  <div className="opacity-60 uppercase tracking-wider font-semibold">Google Meet Host</div>
                  <div className="font-medium truncate">
                    {identityLoading
                      ? "Checking..."
                      : googleIdentity?.connected
                      ? googleIdentity.googleEmail
                      : "Not connected"}
                  </div>
                </div>
                <div>
                  <div className="opacity-60 uppercase tracking-wider font-semibold">Official Zoho Mail</div>
                  <div className="font-medium truncate">
                    {identityLoading
                      ? "Checking..."
                      : zohoSender.available
                      ? zohoSender.email
                      : "Unavailable (Meet link only)"}
                  </div>
                </div>
              </div>

              {needsGoogleAuth && (
                <div className="p-3 rounded-[10px] border border-amber-500/35 bg-amber-500/10 space-y-2 text-[11.5px]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>
                      {googleIdentity?.mismatchReason ||
                        "One-time setup required: connect your official Google Account so meetings are hosted under your own company identity."}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!googleIdentity?.envConfigured}
                    onClick={() => {
                      setOnboardingErr(googleIdentity?.mismatchReason || null);
                      setOnboardingOpen(true);
                    }}
                    data-testid="open-meet-onboarding-btn"
                    className={`h-8 px-3 rounded-[7px] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    <Plug className="w-3.5 h-3.5" />
                    Get Started with Google Meet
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

              {mode === "meet_now" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Default Duration</label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className={`${inputCls} w-full`}
                    >
                      <option value={15}>15 mins (Quick Sync)</option>
                      <option value={30}>30 mins</option>
                      <option value={45}>45 mins</option>
                      <option value={60}>60 mins</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <div className="h-9 px-2.5 w-full rounded-[8px] border border-black/10 dark:border-white/10 text-[11px] flex items-center opacity-75">
                      Starts immediately (IST) · No auto emails
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Date (IST)</label>
                    <input
                      type="date"
                      required
                      min={getNextValidIstSlot(15, 15).dateStr}
                      value={dateStr}
                      onChange={(e) => setDateStr(e.target.value)}
                      className={`${inputCls} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">Start (IST)</label>
                    <input
                      type="time"
                      required
                      value={startTimeStr}
                      onChange={(e) => setStartTimeStr(e.target.value)}
                      className={`${inputCls} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] opacity-75 mb-1">
                      Duration {computedEndTimeStr ? `(Ends ${computedEndTimeStr})` : ""}
                    </label>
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

              {/* Company Announcements Audience Assignment */}
              {isAnnouncement && canPublishAnnouncements && (
                <div className="p-2.5 rounded-[10px] border border-black/10 dark:border-white/10 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">Announcement Audience</span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pinAnnouncement}
                        onChange={(e) => setPinAnnouncement(e.target.checked)}
                      />
                      <Pin className="w-3 h-3" />
                      <span>Pin announcement</span>
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ["all_employees", "All Eligible Employees"],
                        ["departments", "Departments"],
                        ["roles", "Roles"],
                        ["teams", "Teams / Channels"],
                        ["custom", "Specific Individuals"],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setAnnouncementAudience(k)}
                        className={`h-7 px-2 rounded-[6px] border cursor-pointer ${
                          announcementAudience === k
                            ? isDark
                              ? "bg-white text-[#080808] border-white font-medium"
                              : "bg-[#080808] text-white border-[#080808] font-medium"
                            : "border-black/15 dark:border-white/15 opacity-75"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  {announcementAudience === "departments" && orgTargets.departments.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {orgTargets.departments.map((d) => {
                        const on = selectedDeptIds.includes(d.id);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() =>
                              setSelectedDeptIds((prev) =>
                                prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                              )
                            }
                            className={`h-6 px-2 rounded border cursor-pointer ${
                              on ? "bg-[#080808] dark:bg-white text-white dark:text-[#080808]" : "border-black/15 dark:border-white/15 opacity-75"
                            }`}
                          >
                            {d.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {announcementAudience === "roles" && orgTargets.roles.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {orgTargets.roles.map((r) => {
                        const on = selectedRoles.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() =>
                              setSelectedRoles((prev) =>
                                prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id]
                              )
                            }
                            className={`h-6 px-2 rounded border cursor-pointer ${
                              on ? "bg-[#080808] dark:bg-white text-white dark:text-[#080808]" : "border-black/15 dark:border-white/15 opacity-75"
                            }`}
                          >
                            {r.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {announcementAudience === "teams" && orgTargets.groups.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {orgTargets.groups.map((g) => {
                        const on = selectedGroupIds.includes(g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() =>
                              setSelectedGroupIds((prev) =>
                                prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                              )
                            }
                            className={`h-6 px-2 rounded border cursor-pointer ${
                              on ? "bg-[#080808] dark:bg-white text-white dark:text-[#080808]" : "border-black/15 dark:border-white/15 opacity-75"
                            }`}
                          >
                            {g.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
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
                    <TooltipContent>Multi-select employees &amp; Google Contacts</TooltipContent>
                  </Tooltip>
                </div>

                {!isAnnouncement && defaultParticipants.filter((p) => p.userId !== currentUserId).length > 0 && (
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

              {mode === "schedule" && (
                <label className={`flex items-start gap-2 text-[11.5px] pt-0.5 ${zohoSender.available ? "cursor-pointer" : "opacity-55"}`}>
                  <input
                    type="checkbox"
                    disabled={!zohoSender.available}
                    checked={sendZohoInvite && zohoSender.available}
                    onChange={(e) => setSendZohoInvite(e.target.checked)}
                    className="mt-0.5"
                  />
                  <Mail className="w-3.5 h-3.5 opacity-75 shrink-0 mt-0.5" />
                  <span>
                    {zohoSender.available
                      ? `Send official invitations via Zoho Mail (${zohoSender.email}) — Google guest emails suppressed`
                      : "Official Zoho Mail unavailable for your account (meeting & in-chat card still work without email)"}
                  </span>
                </label>
              )}

              {(selectedUserIds.length + externalEmails.length >= 2 || isAnnouncement || conversationType === "group") && (
                <div className="p-2 rounded-[8px] border border-black/10 dark:border-white/10 text-[10.5px] opacity-75">
                  Note: Free Google Meet group sessions with 3+ participants are subject to Google&apos;s 60-minute duration limit.
                </div>
              )}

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
                    ? "Create Meeting"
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
        selectionPurpose="meeting_participants"
        excludeEmails={currentUserEmail ? [currentUserEmail] : []}
        title="Add Meeting Participants"
        onSelect={(c) => handlePickedContacts([c])}
        onSelectMultiple={handlePickedContacts}
      />

      <GoogleMeetOnboardingModal
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        theme={theme}
        officialEmail={currentUserEmail}
        userId={currentUserId}
        connectionState={googleIdentity?.connectionState}
        errorMessage={onboardingErr}
        pendingAction={{
          returnView: "connect",
          kind: mode,
          conversationId,
          conversationTitle,
          title,
          agenda,
          dateStr,
          startTimeStr,
          durationMinutes,
          participantUserIds: selectedUserIds,
          externalEmails,
        }}
      />
    </>
  );
}
