"use client";

import React, { useEffect, useState } from "react";
import { notify } from "../lib/notify";
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Send,
  Share2,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission } from "../lib/permissions";

export interface ReportExportShareDialogProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  currentUser: User | null;
  module:
    | "finance"
    | "overview"
    | "quotations"
    | "purchase_orders"
    | "expenses"
    | "employees"
    | "campaigns"
    | "connect"
    | "admin";
  reportOptions: Array<{ value: string; label: string }>;
  defaultReportType?: string;
  selectedIds?: string[];
  onEmailReport?: (info: {
    title: string;
    reportRef: string;
    periodLabel: string;
    pdfAttachment?: { filename: string; contentType: string; base64: string; sizeBytes: number };
  }) => void;
}

export default function ReportExportShareDialog({
  isOpen,
  onClose,
  theme,
  currentUser,
  module,
  reportOptions,
  defaultReportType,
  selectedIds,
  onEmailReport,
}: ReportExportShareDialogProps) {
  const isDark = theme === "dark";
  const cardCls = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#525252]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const canShare = hasPermission(currentUser, "reports.share") || hasPermission(currentUser, "reports.export");

  const [reportType, setReportType] = useState(defaultReportType || reportOptions[0]?.value || "summary");
  const [periodPreset, setPeriodPreset] = useState<string>("current_fy");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [orderIdInput, setOrderIdInput] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [previewData, setPreviewData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const setNotice = (n: { type: "ok" | "err"; text: string } | null) => {
    if (!n) return;
    if (n.type === "ok") notify.success(n.text);
    else notify.error(n.text);
  };

  const [conversations, setConversations] = useState<any[]>([]);
  const [targetConvId, setTargetConvId] = useState("");
  const [shareNote, setShareNote] = useState("");

  const [assignedRequests, setAssignedRequests] = useState<any[]>([]);
  const [targetRequestId, setTargetRequestId] = useState("");
  const [dlpEmail, setDlpEmail] = useState("");
  const [dlpClassification, setDlpClassification] = useState<"Internal" | "Confidential" | "Restricted">("Confidential");
  const [dlpExpiryHours, setDlpExpiryHours] = useState(24);
  const [generatedShareUrl, setGeneratedShareUrl] = useState<string | null>(null);
  const [generatedRequiresApproval, setGeneratedRequiresApproval] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    void loadPreview();
    if (canShare) {
      fetch("/api/connect/conversations", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const rows = Array.isArray(j?.conversations) ? j.conversations : [];
          setConversations(rows);
          if (rows[0]?.id) setTargetConvId((prev) => prev || rows[0].id);
        })
        .catch(() => {});
    }
    fetch("/api/reports/requests", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const myPending = (j?.requests || []).filter(
          (rq: any) =>
            rq.assignee_id === currentUser?.id &&
            rq.module === module &&
            ["Assigned", "In Progress", "Changes Requested"].includes(rq.status)
        );
        setAssignedRequests(myPending);
      })
      .catch(() => {});
  }, [isOpen, reportType, periodPreset]);

  async function loadPreview() {
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "preview",
          module,
          reportType,
          periodPreset,
          startDate: periodPreset === "custom" ? startDate : undefined,
          endDate: periodPreset === "custom" ? endDate : undefined,
          orderId: reportType === "individual_order_statement" && orderIdInput.trim() ? orderIdInput.trim() : undefined,
          status: statusFilter,
          selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Unable to preview report." });
        return;
      }
      setPreviewData(json.report);
    } finally {
      setLoading(false);
    }
  }

  async function downloadFormat(mode: "export_pdf" | "export_xlsx" | "export_csv", ext: string) {
    setBusyExport(mode);
    setNotice(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          module,
          reportType,
          periodPreset,
          startDate: periodPreset === "custom" ? startDate : undefined,
          endDate: periodPreset === "custom" ? endDate : undefined,
          orderId: reportType === "individual_order_statement" && orderIdInput.trim() ? orderIdInput.trim() : undefined,
          status: statusFilter,
          selectedIds,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setNotice({ type: "err", text: err.error || `Export failed (HTTP ${res.status}).` });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${previewData?.reportRef || `AVEN_${module}`}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setBusyExport(null);
    }
  }

  async function handleShareToConnect() {
    if (!targetConvId) return;
    setBusyExport("share");
    setNotice(null);
    try {
      const res = await fetch("/api/reports/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: targetConvId,
          note: shareNote.trim(),
          module,
          reportType,
          periodPreset,
          startDate: periodPreset === "custom" ? startDate : undefined,
          endDate: periodPreset === "custom" ? endDate : undefined,
          orderId: reportType === "individual_order_statement" && orderIdInput.trim() ? orderIdInput.trim() : undefined,
          status: statusFilter,
          selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Sharing blocked." });
        return;
      }
      setShareNote("");
      setNotice({ type: "ok", text: `Shared ${json.reportRef} PDF securely to aConnect.` });
    } finally {
      setBusyExport(null);
    }
  }

  async function handleSubmitReportRequest() {
    if (!targetRequestId) return;
    setBusyExport("submit_request");
    setNotice(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "submit_request",
          requestId: targetRequestId,
          module,
          reportType,
          periodPreset,
          startDate: periodPreset === "custom" ? startDate : undefined,
          endDate: periodPreset === "custom" ? endDate : undefined,
          orderId: reportType === "individual_order_statement" && orderIdInput.trim() ? orderIdInput.trim() : undefined,
          status: statusFilter,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Failed to submit report request." });
        return;
      }
      setNotice({ type: "ok", text: `Submitted report ${json.reportRef} directly to requester.` });
      setAssignedRequests((prev) => prev.filter((r) => r.id !== targetRequestId));
      setTargetRequestId("");
    } finally {
      setBusyExport(null);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-5">
      <div className={`w-full max-w-4xl max-h-[90dvh] border rounded-[8px] flex flex-col overflow-hidden ${cardCls}`}>
        <div className="px-4 py-3 border-b border-[#DADADA] dark:border-[#363636] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-semibold">Management Report Export &amp; Share ({module.toUpperCase()})</h3>
            {previewData && (
              <p className={`text-[11px] ${mutedCls}`}>
                {previewData.title} · Ref {previewData.reportRef} · Confidentiality: {previewData.confidentialityLevel}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {/* Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[12px]">
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Report Type</span>
              <select value={reportType} onChange={(e) => setReportType(e.target.value)} className={`w-full h-8 px-2 rounded border ${inputCls}`}>
                {reportOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Reporting Period</span>
              <select value={periodPreset} onChange={(e) => setPeriodPreset(e.target.value)} className={`w-full h-8 px-2 rounded border ${inputCls}`}>
                <option value="today">Today</option>
                <option value="this_week">This Week</option>
                <option value="this_month">This Month</option>
                <option value="previous_month">Previous Month</option>
                <option value="current_fy">Current Financial Year</option>
                <option value="previous_fy">Previous Financial Year</option>
                <option value="all">All Time</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </label>
            {periodPreset === "custom" ? (
              <>
                <label className="space-y-1">
                  <span className={`text-[11px] ${mutedCls}`}>From</span>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={`w-full h-8 px-2 rounded border ${inputCls}`} />
                </label>
                <label className="space-y-1">
                  <span className={`text-[11px] ${mutedCls}`}>To</span>
                  <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={`w-full h-8 px-2 rounded border ${inputCls}`} />
                </label>
              </>
            ) : (
              <div className="sm:col-span-2 flex items-end gap-2">
                {reportType === "individual_order_statement" && (
                  <label className="flex-1 space-y-1">
                    <span className={`text-[11px] ${mutedCls}`}>Order / PO Reference (optional)</span>
                    <input
                      type="text"
                      value={orderIdInput}
                      onChange={(e) => setOrderIdInput(e.target.value)}
                      placeholder="e.g. AIA/26-27/158 or UUID"
                      className={`w-full h-8 px-2 rounded border ${inputCls}`}
                    />
                  </label>
                )}
                <button type="button" onClick={() => void loadPreview()} disabled={loading} className={`h-8 px-3 rounded border text-[12px] inline-flex items-center gap-1 cursor-pointer shrink-0 ${subCls}`}>
                  <Eye className="w-3.5 h-3.5" /> Refresh Preview
                </button>
              </div>
            )}
          </div>

          {/* Export Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyExport)}
              onClick={() => void downloadFormat("export_pdf", "pdf")}
              className="h-[30px] px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busyExport === "export_pdf" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              disabled={Boolean(busyExport)}
              onClick={() => void downloadFormat("export_xlsx", "xlsx")}
              className={`h-[30px] px-3 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
            </button>
            <button
              type="button"
              disabled={Boolean(busyExport)}
              onClick={() => void downloadFormat("export_csv", "csv")}
              className={`h-[30px] px-3 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
            {onEmailReport && previewData && (
              <button
                type="button"
                disabled={Boolean(busyExport)}
                onClick={async () => {
                  setBusyExport("compose_mail");
                  setNotice(null);
                  try {
                    const res = await fetch("/api/reports", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        mode: "export_pdf",
                        module,
                        reportType,
                        periodPreset,
                        startDate: periodPreset === "custom" ? startDate : undefined,
                        endDate: periodPreset === "custom" ? endDate : undefined,
                        orderId: reportType === "individual_order_statement" && orderIdInput.trim() ? orderIdInput.trim() : undefined,
                        status: statusFilter,
                        selectedIds,
                      }),
                    });
                    let pdfAttachment: { filename: string; contentType: string; base64: string; sizeBytes: number } | undefined;
                    if (res.ok) {
                      const bytes = new Uint8Array(await res.arrayBuffer());
                      let binary = "";
                      for (let i = 0; i < bytes.length; i += 0x8000) {
                        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                      }
                      pdfAttachment = {
                        filename: `${previewData.reportRef || `AVEN_${module}`}.pdf`,
                        contentType: "application/pdf",
                        base64: btoa(binary),
                        sizeBytes: bytes.length,
                      };
                    }
                    onEmailReport({
                      title: previewData.title,
                      reportRef: previewData.reportRef,
                      periodLabel: previewData.periodLabel,
                      pdfAttachment,
                    });
                    onClose();
                  } finally {
                    setBusyExport(null);
                  }
                }}
                className={`h-[30px] px-3 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}
              >
                {busyExport === "compose_mail" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Compose in aMail</span>
              </button>
            )}
          </div>

          {/* Direct Share to aConnect */}
          {canShare && (
            <div className={`p-3 rounded-[6px] border space-y-2 ${subCls}`}>
              <h4 className="text-[12px] font-semibold flex items-center gap-1.5">
                <Share2 className="w-3.5 h-3.5" /> Direct Share to aConnect (Immutable Snapshot &amp; Permission Checked)
              </h4>
              <div className="flex flex-col sm:flex-row gap-2 text-[12px]">
                <select value={targetConvId} onChange={(e) => setTargetConvId(e.target.value)} className={`sm:w-56 h-8 px-2 rounded border ${inputCls}`}>
                  <option value="">Select Employee / Group / Channel</option>
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.conv_type})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={shareNote}
                  onChange={(e) => setShareNote(e.target.value)}
                  placeholder="Optional accompanying note..."
                  className={`flex-1 h-8 px-2.5 rounded border ${inputCls}`}
                />
                <button
                  type="button"
                  disabled={!targetConvId || Boolean(busyExport)}
                  onClick={() => void handleShareToConnect()}
                  className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-40"
                >
                  {busyExport === "share" ? "Sharing..." : "Share to aConnect"}
                </button>
              </div>
            </div>
          )}

          {/* DLP Expiring & Revocable Share Link */}
          {canShare && previewData && (
            <div className={`p-3 rounded-[6px] border space-y-2 ${subCls}`}>
              <h4 className="text-[12px] font-semibold">Protected Expiring Share Link (DLP Governed)</h4>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[12px]">
                <select
                  value={dlpClassification}
                  onChange={(e) => setDlpClassification(e.target.value as any)}
                  className={`h-8 px-2 rounded border ${inputCls}`}
                >
                  <option value="Internal">Internal</option>
                  <option value="Confidential">Confidential (Watermarked)</option>
                  <option value="Restricted">Restricted (Watermarked + Approval)</option>
                </select>
                <input
                  type="email"
                  value={dlpEmail}
                  onChange={(e) => setDlpEmail(e.target.value)}
                  placeholder="Recipient email (optional)"
                  className={`h-8 px-2 rounded border ${inputCls}`}
                />
                <select
                  value={dlpExpiryHours}
                  onChange={(e) => setDlpExpiryHours(Number(e.target.value))}
                  className={`h-8 px-2 rounded border ${inputCls}`}
                >
                  <option value={24}>Expires in 24 hours</option>
                  <option value={72}>Expires in 72 hours</option>
                  <option value={168}>Expires in 7 days</option>
                </select>
                <button
                  type="button"
                  disabled={Boolean(busyExport)}
                  onClick={async () => {
                    setBusyExport("dlp_link");
                    try {
                      const res = await fetch("/api/share-links", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "create_link",
                          resourceType: "management_report",
                          resourceId: `${module}:${reportType}`,
                          resourceRef: previewData.reportRef,
                          title: previewData.title,
                          classification: dlpClassification,
                          recipientEmail: dlpEmail.trim(),
                          expiryHours: dlpExpiryHours,
                          maxDownloads: 10,
                        }),
                      });
                      const j = await res.json();
                      if (!res.ok) {
                        notify.error(j.error || "Could not issue share link.");
                      } else {
                        setGeneratedShareUrl(j.shareUrl);
                        setGeneratedRequiresApproval(Boolean(j.requiresApproval));
                        notify.success(
                          j.requiresApproval
                            ? "Share link queued for Admin DLP approval."
                            : "Protected share link generated."
                        );
                      }
                    } finally {
                      setBusyExport(null);
                    }
                  }}
                  className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer"
                >
                  {busyExport === "dlp_link" ? "Issuing..." : "Generate Share Link"}
                </button>
              </div>
              {generatedShareUrl && (
                <div className={`p-2 rounded border text-[11px] flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
                  <span className="font-mono truncate flex-1">{generatedShareUrl}</span>
                  {generatedRequiresApproval && <span className="text-amber-500 font-medium">Awaiting Admin Approval</span>}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(generatedShareUrl);
                      notify.info("Copied protected share URL.");
                    }}
                    className="underline cursor-pointer"
                  >
                    Copy Link
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Direct Submit Assigned Report Request */}
          {assignedRequests.length > 0 && (
            <div className={`p-3 rounded-[6px] border flex flex-col sm:flex-row sm:items-center gap-2 ${subCls}`}>
              <select value={targetRequestId} onChange={(e) => setTargetRequestId(e.target.value)} className={`flex-1 h-8 px-2 rounded border text-[12px] ${inputCls}`}>
                <option value="">Submit to Assigned Report Request...</option>
                {assignedRequests.map((rq) => (
                  <option key={rq.id} value={rq.id}>{rq.title} ({rq.status})</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!targetRequestId || Boolean(busyExport)}
                onClick={() => void handleSubmitReportRequest()}
                className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-40"
              >
                Submit Report
              </button>
            </div>
          )}

          {/* Preview Table */}
          {loading ? (
            <div className="p-6 text-center text-[12px]">Loading preview...</div>
          ) : previewData ? (
            <div className="border rounded-[6px] border-[#DADADA] dark:border-[#363636] overflow-x-auto max-h-64">
              <table className="w-full text-[11px]">
                <thead className={subCls}>
                  <tr>
                    {(previewData.columns || []).map((c: any) => (
                      <th key={c.key} className={`p-2 font-semibold ${c.align === "right" ? "text-right" : "text-left"}`}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(previewData.rows || []).slice(0, 50).map((r: any, idx: number) => (
                    <tr key={idx} className="border-t border-[#DADADA]/60 dark:border-[#363636]/60">
                      {(previewData.columns || []).map((c: any) => (
                        <td key={c.key} className={`p-2 ${c.align === "right" ? "text-right tabular-nums" : ""}`}>
                          {c.isCurrency
                            ? `₹${Number(r[c.key] || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                            : String(r[c.key] ?? "-")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
