"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Share2, X } from "lucide-react";
import { notify } from "../lib/notify";
import { exportElementsToPdfBase64 } from "../lib/pdf-export";

interface DocShareToConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  docKind: "quotation" | "pi" | "ti" | "po";
  refNumber: string;
  fileName: string;
  getElements: () => (HTMLElement | null)[];
  moduleName: "quotation" | "purchase_orders";
  recordId?: string;
}

export default function DocShareToConnectModal({
  isOpen,
  onClose,
  theme,
  docKind,
  refNumber,
  fileName,
  getElements,
  moduleName,
  recordId,
}: DocShareToConnectModalProps) {
  const isDark = theme === "dark";
  const cardCls = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const [conversations, setConversations] = useState<any[]>([]);
  const [targetConvId, setTargetConvId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const labelMap: Record<string, string> = {
    quotation: "Quotation",
    pi: "Proforma Invoice",
    ti: "Tax Invoice",
    po: "Purchase Order",
  };

  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/connect/conversations", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list = Array.isArray(j?.conversations) ? j.conversations : [];
        setConversations(list);
        if (list[0]?.id) setTargetConvId((prev) => prev || list[0].id);
      })
      .catch(() => {});
  }, [isOpen]);

  async function handleShare() {
    if (!targetConvId || busy) return;
    setBusy(true);
    try {
      const elements = getElements().filter(Boolean) as HTMLElement[];
      if (elements.length === 0) {
        notify.error("Document preview elements are unavailable. Open the document tab first.");
        return;
      }
      const pdfRes = await exportElementsToPdfBase64({ fileName, elements });
      if (!pdfRes?.base64) {
        notify.error("Could not generate document PDF.");
        return;
      }

      const bin = atob(pdfRes.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/pdf" });
      const fd = new FormData();
      fd.append("file", blob, pdfRes.fileName || fileName);
      fd.append("sourceModule", "connect");
      if (recordId) fd.append("sourceRecordId", recordId);

      const upRes = await fetch("/api/connect/files", { method: "POST", body: fd });
      const upJson = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upJson?.file?.id) {
        notify.error(upJson?.error || "Failed to store private PDF for sharing.");
        return;
      }

      const label = labelMap[docKind] || "Document";
      const msgRes = await fetch("/api/connect/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: targetConvId,
          clientMsgId: `docshare_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          bodyText: note.trim() || `Shared ${label} ${refNumber} PDF`,
          attachments: [
            {
              fileId: upJson.file.id,
              name: upJson.file.name,
              mimeType: upJson.file.mimeType,
              sizeBytes: upJson.file.sizeBytes,
            },
          ],
          erpRefs: [
            {
              recordType: label,
              recordId: recordId || refNumber,
              title: `${label} ${refNumber}`,
              module: moduleName,
              fileId: upJson.file.id,
              reportRef: refNumber,
            },
          ],
        }),
      });
      if (!msgRes.ok) {
        const mj = await msgRes.json().catch(() => ({}));
        notify.error(mj?.error || "Failed to send document to aConnect.");
        return;
      }
      notify.success(`Shared ${label} ${refNumber} PDF to aConnect.`);
      setNote("");
      onClose();
    } finally {
      setBusy(false);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className={`w-full max-w-md border rounded-[8px] p-4 space-y-3 ${cardCls}`}>
        <div className="flex items-center justify-between">
          <h4 className="text-[14px] font-semibold flex items-center gap-1.5">
            <Share2 className="w-4 h-4" /> Share {labelMap[docKind]} PDF to aConnect
          </h4>
          <button type="button" onClick={onClose} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <p className={`text-[11px] ${mutedCls}`}>
          Generates the approved PDF ({refNumber}) directly and shares it via encrypted private aConnect storage without manual download/re-upload.
        </p>
        <div className={`p-2.5 rounded border space-y-2 ${subCls}`}>
          <select
            value={targetConvId}
            onChange={(e) => setTargetConvId(e.target.value)}
            className={`w-full h-8 px-2 rounded border text-[12px] ${inputCls}`}
          >
            <option value="">Select Employee / Group / Channel</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.conv_type})</option>
            ))}
          </select>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional message note..."
            className={`w-full h-8 px-2.5 rounded border text-[12px] ${inputCls}`}
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`h-8 px-3 rounded border text-[12px] cursor-pointer ${subCls}`}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!targetConvId || busy}
            onClick={() => void handleShare()}
            className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{busy ? "Generating & Sharing..." : "Share PDF Now"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
