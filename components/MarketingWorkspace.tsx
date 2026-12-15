"use client";

import React, { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ContactRound, ExternalLink, Loader2, Lock, Mail, Megaphone, MessageSquare, Send, UsersRound } from "lucide-react";
import { notify } from "../lib/notify";
import type { User } from "../lib/types";
import AiAssistControl from "./AiAssistControl";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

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

  const surfaceCls = `aven-liquid-glass rounded-[14px] border ${
    isDark ? "border-white/12 text-[#F5F5F5]" : "border-black/10 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form onSubmit={handlePrepareManualLink} className={`${surfaceCls} p-4 lg:col-span-2 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[14px]">Mode A — Manual Assisted WhatsApp (Zero Paid API Cost)</div>
              <div className="flex items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Pick contact from directory"
                      onClick={() => setPickerOpen(true)}
                      className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-[7px] border text-[11px] font-medium cursor-pointer ${
                        isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                      }`}
                    >
                      <ContactRound className="w-3.5 h-3.5" />
                      Contacts
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Pick contact from ERP directory or synced Google Contacts</TooltipContent>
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
      )}
      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="phone"
        title="Pick Recipient for Manual WhatsApp"
        onSelect={(c: PickedUnifiedContact) => {
          setPhone(c.phoneE164 || c.phone);
          setRecipientName(c.organization ? `${c.displayName} (${c.organization})` : c.displayName);
        }}
      />
    </div>
  );
}
