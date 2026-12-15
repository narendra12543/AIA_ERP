"use client";

import React, { useEffect, useState } from "react";
import { ContactRound, Download, ExternalLink, Loader2, MessageSquare, Send, X } from "lucide-react";
import { notify } from "../lib/notify";
import { exportElementsToPdfBase64 } from "../lib/pdf-export";
import type { AiSafeContextData, AiWriteContextType } from "../lib/ai-writer";
import AiAssistControl from "./AiAssistControl";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface WhatsAppQuickShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  docKind: "quote" | "pi" | "ti" | "po" | "general";
  refNumber: string;
  fileName: string;
  defaultRecipientName?: string;
  defaultPhone?: string;
  defaultMessage?: string;
  companyId?: string;
  contextTypeOverride?: AiWriteContextType;
  contextData?: AiSafeContextData;
  getElements?: () => Array<HTMLElement | null>;
}

export default function WhatsAppQuickShareModal({
  isOpen,
  onClose,
  theme,
  docKind,
  refNumber,
  fileName,
  defaultRecipientName = "",
  defaultPhone = "",
  defaultMessage = "",
  companyId = "primary",
  contextTypeOverride,
  contextData,
  getElements,
}: WhatsAppQuickShareModalProps) {
  const isDark = theme === "dark";
  const [phone, setPhone] = useState(defaultPhone);
  const [recipientName, setRecipientName] = useState(defaultRecipientName);
  const [messageText, setMessageText] = useState(defaultMessage);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPhone(defaultPhone || "");
      setRecipientName(defaultRecipientName || "");
      setMessageText(
        defaultMessage ||
          `Hello${defaultRecipientName ? ` ${defaultRecipientName}` : ""}, please find attached ${docKind.toUpperCase()} (${refNumber}).`
      );
    }
  }, [isOpen, defaultPhone, defaultRecipientName, defaultMessage, docKind, refNumber]);

  if (!isOpen) return null;

  const handleQuickShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // 1. Log zero-cost manual WhatsApp outreach link on server
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare_manual_link",
          companyId,
          phone,
          recipientName,
          messageText,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(d.error || "Please enter a valid recipient phone number.");
        return;
      }

      // 2. Render clean PDF if document elements are available (uses existing protected renderer)
      let pdfBlob: Blob | null = null;
      if (getElements) {
        const els = getElements();
        if (els.some(Boolean)) {
          const pdfOut = await exportElementsToPdfBase64({ fileName, elements: els });
          const bytes = Uint8Array.from(atob(pdfOut.base64), (ch) => ch.charCodeAt(0));
          pdfBlob = new Blob([bytes], { type: "application/pdf" });
        }
      }

      // 3. Use native Web Share API with attached PDF where supported (mobile/supported desktops)
      if (pdfBlob && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          const pdfFile = new File([pdfBlob], fileName, { type: "application/pdf" });
          const canShareFiles =
            typeof (navigator as any).canShare === "function" &&
            (navigator as any).canShare({ files: [pdfFile] });
          if (canShareFiles) {
            await navigator.share({
              title: `${docKind.toUpperCase()} ${refNumber}`,
              text: messageText,
              files: [pdfFile],
            });
            notify.success("Shared PDF & WhatsApp message.");
            onClose();
            return;
          }
        } catch (shareErr: any) {
          if (shareErr?.name === "AbortError") {
            notify.info("Share cancelled.");
            return;
          }
        }
      }

      // 4. Desktop/Universal free fallback: download PDF + open prefilled wa.me link
      if (pdfBlob) {
        const url = URL.createObjectURL(pdfBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }

      if (d.waLink && typeof window !== "undefined") {
        window.open(d.waLink, "_blank", "noopener,noreferrer");
      }
      notify.success(
        pdfBlob
          ? "PDF downloaded & WhatsApp link opened — attach the downloaded PDF manually in WhatsApp."
          : "WhatsApp link opened with prepared message (manual send)."
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const overlayCls = "fixed inset-0 z-[115] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3";
  const panelCls = `aven-liquid-glass w-full max-w-md rounded-[16px] border shadow-2xl overflow-hidden ${
    isDark ? "border-white/15 bg-[#121216]/95 text-[#F5F5F5]" : "border-black/15 bg-white/95 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  return (
    <>
      <div className={overlayCls} onClick={onClose} data-testid="whatsapp-quick-share-modal">
        <form className={panelCls} onClick={(e) => e.stopPropagation()} onSubmit={handleQuickShare}>
          <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-[13.5px] font-semibold truncate">Free WhatsApp Quick Share</h3>
                <p className="text-[11px] opacity-65 truncate">{refNumber} · Zero API cost</p>
              </div>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Close WhatsApp share modal"
                  onClick={onClose}
                  className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Close</TooltipContent>
            </Tooltip>
          </div>

          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium">Recipient Contact</label>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Pick recipient from Unified Directory or Google Contacts"
                    onClick={() => setPickerOpen(true)}
                    className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    data-testid="wa-open-contact-picker-btn"
                  >
                    <ContactRound className="w-3.5 h-3.5" />
                    Contacts
                  </button>
                </TooltipTrigger>
                <TooltipContent>Pick from Directory or Google Contacts</TooltipContent>
              </Tooltip>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                required
                placeholder="WhatsApp Phone (+91... or 10-digit) *"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={inputCls}
              />
              <input
                placeholder="Recipient / Company Name"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-[11.5px] font-medium">WhatsApp Message</label>
                <AiAssistControl
                  theme={theme}
                  contextType={
                    contextTypeOverride ||
                    (docKind === "quote"
                      ? "whatsapp_quotation"
                      : docKind === "pi"
                      ? "whatsapp_pi"
                      : docKind === "ti"
                      ? "whatsapp_ti"
                      : docKind === "po"
                      ? "whatsapp_po"
                      : "whatsapp_chat")
                  }
                  draftText={messageText}
                  onApply={(next, kind) =>
                    setMessageText((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                  }
                  showTranslateQuick
                  contextData={{
                    docKind: docKind.toUpperCase(),
                    refNumber,
                    customerName: docKind !== "po" ? recipientName || defaultRecipientName : undefined,
                    vendorName: docKind === "po" ? recipientName || defaultRecipientName : undefined,
                    attachmentStatus: getElements
                      ? `${fileName} PDF prepared for download / manual attachment`
                      : "Text-only WhatsApp link (no file auto-attached)",
                    ...(contextData || {}),
                  }}
                  testId="wa-share-ai-btn"
                />
              </div>
              <textarea
                required
                rows={4}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className={`w-full p-2.5 rounded-[8px] text-[12px] border outline-none ${
                  isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
                }`}
              />
            </div>

            <div className="text-[11px] opacity-65 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>
                {getElements
                  ? `Prepares ${fileName} for native share or local download, then opens WhatsApp (` + "`wa.me`" + `).`
                  : "Opens WhatsApp with your prepared text message (no automatic background send)."}
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="h-9 sm:h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className={`inline-flex items-center gap-1.5 h-9 sm:h-8 px-3.5 rounded-[8px] text-[12px] font-medium cursor-pointer disabled:opacity-50 ${
                  isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                }`}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Open WhatsApp</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      <UnifiedContactPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        theme={theme}
        mode="phone"
        selectionPurpose="document_share"
        title="Pick WhatsApp Recipient"
        suggestedQuery={recipientName || defaultRecipientName}
        onSelect={(c: PickedUnifiedContact) => {
          setPhone(c.phoneE164 || c.phone);
          setRecipientName(c.organization ? `${c.displayName} (${c.organization})` : c.displayName);
        }}
      />
    </>
  );
}
