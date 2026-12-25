"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ContactRound,
  Copy,
  ExternalLink,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  MessageSquare,
  Pause,
  Play,
  SkipForward,
  Trash2,
  Users,
} from "lucide-react";
import { notify } from "../lib/notify";
import type { User } from "../lib/types";
import AiAssistControl from "./AiAssistControl";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { WhatsAppIcon } from "./ui/whatsapp-icon";

interface WaQueueItem {
  id: string;
  contactId: string;
  displayName: string;
  organization: string;
  phoneE164: string;
  source: string;
  marketingOptIn: boolean;
  status: "pending" | "opened" | "sent_manual" | "skipped";
  waMessageId?: string;
}

function renderPersonalizedWaMessage(tpl: string, item?: Pick<WaQueueItem, "displayName" | "organization"> | null): string {
  const fullName = String(item?.displayName || "Sir/Madam").trim() || "Sir/Madam";
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const company = String(item?.organization || "your organization").trim() || "your organization";
  return String(tpl || "")
    .replace(/\{\{\s*name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*company\s*\}\}/gi, company);
}

const MailCampaignsView = dynamic(() => import("./MailCampaignsView"), { ssr: false });

interface MarketingWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
  onOpenHelpGuide?: (section: "connect" | "mail" | "campaigns") => void;
}

export default function MarketingWorkspace({
  theme,
  currentUser,
  onEmailReport,
  onOpenHelpGuide,
}: MarketingWorkspaceProps) {
  const isDark = theme === "dark";
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [waLoading, setWaLoading] = useState(false);
  const [cloudApiEnabled, setCloudApiEnabled] = useState(false);
  const [config, setConfig] = useState<any>(null);
  const [templates, setTemplates] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);

  const [phone, setPhone] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMultiMode, setPickerMultiMode] = useState(false);

  // Manual WhatsApp Marketing Campaign Queue (Zero Paid API Required)
  const queueStorageKey = `aven_wa_manual_queue_${currentUser.id || "default"}`;
  const [campaignName, setCampaignName] = useState("Industrial Solutions Outreach");
  const [campaignDraft, setCampaignDraft] = useState(
    "Hello {{first_name}}, greetings from AVEN Industrial Automation! We have prepared tailored automation solutions for {{company}}. Please let us know a convenient time to connect."
  );
  const [onlyOptedIn, setOnlyOptedIn] = useState(false);
  const [queueItems, setQueueItems] = useState<WaQueueItem[]>([]);
  const [queueCursor, setQueueCursor] = useState(0);
  const [queuePaused, setQueuePaused] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(queueStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.queueItems)) {
        setCampaignName(String(parsed.campaignName || "Industrial Solutions Outreach"));
        setCampaignDraft(String(parsed.campaignDraft || ""));
        setQueueItems(parsed.queueItems);
        setQueueCursor(Math.max(0, Math.min(parsed.queueItems.length - 1, Number(parsed.queueCursor || 0))));
        setQueuePaused(Boolean(parsed.queuePaused));
      }
    } catch {}
  }, [queueStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(
        queueStorageKey,
        JSON.stringify({ campaignName, campaignDraft, queueItems, queueCursor, queuePaused })
      );
    } catch {}
  }, [queueStorageKey, campaignName, campaignDraft, queueItems, queueCursor, queuePaused]);

  const queueStats = useMemo(() => {
    const pending = queueItems.filter((i) => i.status === "pending" || i.status === "opened").length;
    const sent = queueItems.filter((i) => i.status === "sent_manual").length;
    const skipped = queueItems.filter((i) => i.status === "skipped").length;
    return { pending, sent, skipped, total: queueItems.length };
  }, [queueItems]);

  const activeQueueItem = queueItems[queueCursor] || null;
  const activeRenderedPreview = useMemo(
    () => renderPersonalizedWaMessage(campaignDraft, activeQueueItem),
    [campaignDraft, activeQueueItem]
  );

  const handleAddQueueRecipients = (pickedList: PickedUnifiedContact[]) => {
    const seenPhones = new Set(queueItems.map((i) => i.phoneE164.replace(/\D/g, "").slice(-10)));
    const next: WaQueueItem[] = [...queueItems];
    let added = 0;
    let skippedConsent = 0;
    let skippedDupOrInvalid = 0;
    for (const c of pickedList) {
      const e164 = String(c.phoneE164 || "").trim();
      const digits10 = e164.replace(/\D/g, "").slice(-10);
      if (!e164 || digits10.length < 10) {
        skippedDupOrInvalid++;
        continue;
      }
      if (onlyOptedIn && !c.marketingOptIn) {
        skippedConsent++;
        continue;
      }
      if (seenPhones.has(digits10)) {
        skippedDupOrInvalid++;
        continue;
      }
      seenPhones.add(digits10);
      next.push({
        id: `wq_${digits10}_${Math.random().toString(36).slice(2, 7)}`,
        contactId: c.id,
        displayName: c.displayName,
        organization: c.organization || "",
        phoneE164: e164,
        source: c.source,
        marketingOptIn: Boolean(c.marketingOptIn),
        status: "pending",
      });
      added++;
    }
    setQueueItems(next);
    if (added > 0) {
      notify.success(
        `Added ${added} unique recipient(s) to queue.` +
          (skippedConsent > 0 ? ` Excluded ${skippedConsent} without marketing opt-in.` : "")
      );
    } else {
      notify.warning(
        skippedConsent > 0
          ? `All ${skippedConsent} selected contacts lack marketing opt-in consent.`
          : "No new valid unique recipients were added."
      );
    }
  };

  const advanceToNextPending = (list: WaQueueItem[], fromIndex: number) => {
    const after = list.findIndex((item, idx) => idx > fromIndex && (item.status === "pending" || item.status === "opened"));
    if (after >= 0) {
      setQueueCursor(after);
      return;
    }
    const anyPending = list.findIndex((item) => item.status === "pending" || item.status === "opened");
    if (anyPending >= 0) setQueueCursor(anyPending);
  };

  const handleOpenWhatsAppForQueueItem = async () => {
    if (!activeQueueItem || queuePaused) return;
    if (!campaignDraft.trim()) {
      notify.warning("Enter a campaign message before opening WhatsApp.");
      return;
    }
    setQueueBusy(true);
    try {
      const rendered = renderPersonalizedWaMessage(campaignDraft, activeQueueItem);
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare_manual_link",
          phone: activeQueueItem.phoneE164,
          recipientName: activeQueueItem.organization
            ? `${activeQueueItem.displayName} (${activeQueueItem.organization})`
            : activeQueueItem.displayName,
          messageText: rendered,
          campaignName,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(d.error || "Unable to prepare WhatsApp link.");
        return;
      }
      setQueueItems((prev) =>
        prev.map((it, idx) =>
          idx === queueCursor ? { ...it, status: "opened", waMessageId: d.message?.id || it.waMessageId } : it
        )
      );
      if (d.waLink && typeof window !== "undefined") {
        window.open(d.waLink, "_blank", "noopener,noreferrer");
      }
      notify.info("WhatsApp opened (`Link Prepared`). Confirm sending in WhatsApp, then click Mark Sent.");
      await loadWhatsApp();
    } finally {
      setQueueBusy(false);
    }
  };

  const handleUpdateQueueStatus = async (status: "sent_manual" | "skipped") => {
    if (!activeQueueItem || queuePaused) return;
    setQueueBusy(true);
    try {
      const mapped = status === "sent_manual" ? "Manually Confirmed Sent" : "Skipped";
      await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_manual_status",
          messageId: activeQueueItem.waMessageId,
          phone: activeQueueItem.phoneE164,
          recipientName: activeQueueItem.displayName,
          messageText: renderPersonalizedWaMessage(campaignDraft, activeQueueItem),
          status: mapped,
        }),
      });
      const updatedList = queueItems.map((it, idx) => (idx === queueCursor ? { ...it, status } : it));
      setQueueItems(updatedList);
      advanceToNextPending(updatedList, queueCursor);
      notify.success(status === "sent_manual" ? "Marked as sent manually." : "Recipient skipped.");
      await loadWhatsApp();
    } finally {
      setQueueBusy(false);
    }
  };

  const loadWhatsApp = useCallback(async () => {
    setWaLoading(true);
    try {
      const res = await fetch("/api/whatsapp", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setCloudApiEnabled(Boolean(d.cloudApiEnabled));
        setConfig(d.config || null);
        setTemplates(d.templates || []);
        setMessages(d.messages || []);
      }
    } finally {
      setWaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (channel === "whatsapp") loadWhatsApp();
  }, [channel, loadWhatsApp]);

  const handlePrepareManualLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare_manual_link",
          phone,
          recipientName,
          messageText,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(d.error || "Unable to prepare WhatsApp link.");
        return;
      }
      notify.success("WhatsApp link prepared & logged (manual outreach).");
      if (d.waLink && typeof window !== "undefined") {
        window.open(d.waLink, "_blank", "noopener,noreferrer");
      }
      setMessageText("");
      await loadWhatsApp();
    } finally {
      setSending(false);
    }
  };

  const surfaceCls = `rounded-[8px] border ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="p-3 sm:p-4 md:p-6 max-w-7xl mx-auto w-full min-w-0 overflow-x-hidden space-y-4">
      <div className={`${surfaceCls} p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
        <div>
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aMarketing — Unified Email & WhatsApp Campaigns
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Consented Brevo Email Campaigns plus cost-free Manual WhatsApp outreach and strictly gated Meta Cloud API controls.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setChannel("email")}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium border cursor-pointer ${
              channel === "email"
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            Email Campaigns
          </button>
          <button
            type="button"
            onClick={() => setChannel("whatsapp")}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium border cursor-pointer ${
              channel === "whatsapp"
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            WhatsApp Outreach
          </button>
        </div>
      </div>

      {channel === "email" ? (
        <MailCampaignsView
          theme={theme}
          currentUser={currentUser}
          onEmailReport={onEmailReport}
          onOpenHelpGuide={onOpenHelpGuide}
        />
      ) : (
        <div className="space-y-4">
          {/* Manual WhatsApp Marketing Campaign Queue */}
          <div className={`${surfaceCls} p-4 space-y-3`} data-testid="wa-manual-campaign-queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListChecks className="w-4 h-4" />
                <div>
                  <h3 className="text-[14px] font-semibold">Manual WhatsApp Marketing Queue (Zero Paid API)</h3>
                  <p className="text-[11px] opacity-65">
                    Select multiple valid recipients, personalize placeholders, open WhatsApp individually, and confirm each send manually.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-testid="wa-queue-pick-recipients-btn"
                      aria-label="Select multiple campaign recipients"
                      onClick={() => {
                        setPickerMultiMode(true);
                        setPickerOpen(true);
                      }}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] border text-[11.5px] font-medium cursor-pointer ${
                        isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      Select Recipients ({queueStats.total})
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Multi-select eligible phone contacts (validates phone &amp; prevents duplicates)</TooltipContent>
                </Tooltip>
                {queueStats.total > 0 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={queuePaused ? "Resume campaign queue" : "Pause campaign queue"}
                        onClick={() => setQueuePaused((p) => !p)}
                        className="h-8 px-2.5 rounded-[8px] border border-black/15 dark:border-white/15 text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        {queuePaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                        {queuePaused ? "Resume" : "Pause"}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{queuePaused ? "Resume manual queue" : "Pause manual queue"}</TooltipContent>
                  </Tooltip>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    placeholder="Campaign Name"
                    className={`${inputCls} flex-1`}
                  />
                  <label className="inline-flex items-center gap-1.5 text-[11px] px-2.5 h-8 rounded-[8px] border border-black/10 dark:border-white/10 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={onlyOptedIn}
                      onChange={(e) => setOnlyOptedIn(e.target.checked)}
                    />
                    <span>Opted-in consent only</span>
                  </label>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
                      <span className="opacity-65">Placeholders:</span>
                      {["{{first_name}}", "{{name}}", "{{company}}"].map((ph) => (
                        <button
                          key={ph}
                          type="button"
                          onClick={() => setCampaignDraft((prev) => `${prev}${prev.endsWith(" ") || !prev ? "" : " "}${ph}`)}
                          className="px-1.5 py-0.5 rounded border border-black/15 dark:border-white/15 font-mono cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          {ph}
                        </button>
                      ))}
                    </div>
                    <AiAssistControl
                      theme={theme}
                      contextType="whatsapp_marketing"
                      draftText={campaignDraft}
                      onApply={(next, kind) =>
                        setCampaignDraft((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                      }
                      showTranslateQuick
                      contextData={{ campaignTopic: campaignName }}
                      testId="wa-campaign-queue-ai-btn"
                    />
                  </div>
                  <textarea
                    rows={4}
                    value={campaignDraft}
                    onChange={(e) => setCampaignDraft(e.target.value)}
                    placeholder="Write personalized campaign draft..."
                    className={`w-full p-2.5 rounded-[8px] text-[12px] border outline-none ${
                      isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
                    }`}
                  />
                </div>
              </div>

              {/* Active Queue Runner & Progress */}
              <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] flex flex-col justify-between gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded border border-black/15 dark:border-white/15 font-medium">
                      Pending: {queueStats.pending}
                    </span>
                    <span className="px-2 py-0.5 rounded border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 font-medium">
                      Confirmed Sent: {queueStats.sent}
                    </span>
                    <span className="px-2 py-0.5 rounded border border-black/15 dark:border-white/15 opacity-70 font-medium">
                      Skipped: {queueStats.skipped}
                    </span>
                  </div>
                  {queueItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueueItems([]);
                        setQueueCursor(0);
                      }}
                      className="inline-flex items-center gap-1 text-rose-500 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear Queue
                    </button>
                  )}
                </div>

                {activeQueueItem ? (
                  <>
                    <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[12.5px] truncate">
                            #{queueCursor + 1}/{queueItems.length} · {activeQueueItem.displayName}
                          </div>
                          <div className="text-[11px] opacity-70 font-mono truncate">
                            {activeQueueItem.phoneE164}
                            {activeQueueItem.organization ? ` · ${activeQueueItem.organization}` : ""}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${
                            activeQueueItem.status === "sent_manual"
                              ? "border-emerald-500/35 text-emerald-600 dark:text-emerald-400"
                              : activeQueueItem.status === "skipped"
                              ? "border-black/20 dark:border-white/20 opacity-60"
                              : "border-amber-500/35 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          {activeQueueItem.status === "sent_manual"
                            ? "Manually Sent"
                            : activeQueueItem.status === "opened"
                            ? "Link Opened (Confirm)"
                            : activeQueueItem.status === "skipped"
                            ? "Skipped"
                            : "Pending"}
                        </span>
                      </div>
                      <div className="text-[11.5px] whitespace-pre-wrap p-2 rounded border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] max-h-24 overflow-y-auto">
                        {activeRenderedPreview}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              disabled={queueBusy || queuePaused}
                              data-testid="wa-queue-open-btn"
                              onClick={() => void handleOpenWhatsAppForQueueItem()}
                              className={`h-8 px-2.5 rounded-[7px] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                              }`}
                            >
                              <WhatsAppIcon className="w-3.5 h-3.5" /> Open WhatsApp
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Open official wa.me link (never auto-marks as delivered)</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label="Copy personalized message"
                              onClick={() => {
                                if (typeof navigator !== "undefined" && navigator.clipboard) {
                                  void navigator.clipboard.writeText(activeRenderedPreview);
                                  notify.success("Personalized message copied.");
                                }
                              }}
                              className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" /> Copy
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Copy personalized message</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              disabled={queueBusy || queuePaused}
                              data-testid="wa-queue-mark-sent-btn"
                              onClick={() => void handleUpdateQueueStatus("sent_manual")}
                              className="h-8 px-2.5 rounded-[7px] border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            >
                              <CheckCheck className="w-3.5 h-3.5" /> Mark Sent
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Manually confirm sent &amp; move to next</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              disabled={queueBusy || queuePaused}
                              data-testid="wa-queue-skip-btn"
                              onClick={() => void handleUpdateQueueStatus("skipped")}
                              className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            >
                              <SkipForward className="w-3.5 h-3.5" /> Skip
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Skip recipient &amp; move to next</TooltipContent>
                        </Tooltip>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Previous recipient"
                          disabled={queueCursor <= 0}
                          onClick={() => setQueueCursor((c) => Math.max(0, c - 1))}
                          className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Next recipient"
                          disabled={queueCursor >= queueItems.length - 1}
                          onClick={() => setQueueCursor((c) => Math.min(queueItems.length - 1, c + 1))}
                          className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-6 text-center text-[12px] opacity-65">
                    Click <strong>Select Recipients</strong> to load validated phone contacts into the manual sending queue.
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={handlePrepareManualLink} className={`${surfaceCls} p-4 lg:col-span-2 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[14px]">Quick Individual WhatsApp Outreach</div>
              <div className="flex items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Pick contact from directory"
                      onClick={() => {
                        setPickerMultiMode(false);
                        setPickerOpen(true);
                      }}
                      className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-[7px] border text-[11px] font-medium cursor-pointer ${
                        isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                      }`}
                    >
                      <ContactRound className="w-3.5 h-3.5" />
                      Contacts
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Pick single contact for individual outreach</TooltipContent>
                </Tooltip>
                <span className="text-[11px] px-2 py-0.5 rounded-[6px] border border-black/15 dark:border-white/15">
                  Cloud API: {cloudApiEnabled ? "Enabled" : "Disabled by Default"}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input required placeholder="Recipient Phone (10-digit or +91...)" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
              <input placeholder="Contact / Company Name" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} className={inputCls} />
            </div>
            {templates.length > 0 && (
              <select
                onChange={(e) => {
                  const tpl = templates.find((t) => t.id === e.target.value);
                  if (tpl) setMessageText(tpl.body_template);
                }}
                className={`${inputCls} w-full`}
              >
                <option value="">Insert Approved Template (optional)...</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.category})</option>)}
              </select>
            )}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-[11px] font-medium opacity-70">WhatsApp Outreach Message</label>
                <AiAssistControl
                  theme={theme}
                  contextType="whatsapp_marketing"
                  draftText={messageText}
                  onApply={(next, kind) =>
                    setMessageText((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                  }
                  showTranslateQuick
                  contextData={{ customerName: recipientName || undefined }}
                  testId="wa-marketing-ai-btn"
                />
              </div>
              <textarea
                required
                rows={4}
                placeholder="Write personalized WhatsApp message..."
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className={`w-full p-2.5 rounded-[8px] text-[12.5px] border outline-none ${
                  isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
                }`}
              />
            </div>
            <button
              type="submit"
              disabled={sending}
              className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[8px] text-[12px] font-medium ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {sending ? "Preparing..." : "Prepare & Open WhatsApp Link"}
            </button>
          </form>

          <div className={`${surfaceCls} p-4 space-y-3`}>
            <div className="flex items-center gap-2 font-semibold text-[13.5px]">
              <Lock className="w-4 h-4" />
              Mode B — Official Meta Cloud API
            </div>
            <p className="text-[12px] opacity-70">
              {cloudApiEnabled
                ? `Active. Monthly Budget: ₹${config?.monthly_budget_inr || 1000} (Spent ₹${config?.spent_month_inr || 0}). Consent & Admin approval enforced.`
                : "Disabled by default (`whatsappCloudApi = false`). Requires explicit Meta verification, opt-in consent, and Admin budget controls before any automated dispatch."}
            </p>
            <div className="border-t border-black/10 dark:border-white/10 pt-3 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-55">
                Outreach Log ({messages.length}) {waLoading && <Loader2 className="w-3 h-3 inline animate-spin" />}
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {messages.map((m) => (
                  <div key={m.id} className="p-2 rounded-[8px] border border-black/10 dark:border-white/10 text-[11.5px]">
                    <div className="font-medium">{m.recipient_name || m.recipient_phone}</div>
                    <div className="opacity-65">{m.mode} · {m.status}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        </div>
      )}
      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="phone"
        multiSelect={pickerMultiMode}
        selectionPurpose={pickerMultiMode ? "whatsapp_marketing" : "document_share"}
        title={pickerMultiMode ? "Select WhatsApp Marketing Recipients" : "Pick Single Recipient for WhatsApp"}
        onSelect={(c: PickedUnifiedContact) => {
          if (pickerMultiMode) {
            handleAddQueueRecipients([c]);
          } else {
            setPhone(c.phoneE164 || c.phone);
            setRecipientName(c.organization ? `${c.displayName} (${c.organization})` : c.displayName);
          }
        }}
        onSelectMultiple={handleAddQueueRecipients}
      />
    </div>
  );
}
