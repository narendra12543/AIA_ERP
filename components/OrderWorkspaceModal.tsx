"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  GitBranch,
  Link2,
  Receipt,
  ShoppingCart,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";
import ContextualReportMenu from "./ContextualReportMenu";

interface OrderWorkspaceModalProps {
  orderId: string | null;
  theme: "dark" | "light";
  onClose: () => void;
  onOrderUpdated?: () => void;
  onRecordPayment?: (order: any) => void;
  onOpenChallanModule?: (orderId: string) => void;
  onOpenPurchaseModule?: (orderId: string) => void;
}

function getTabHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

export default function OrderWorkspaceModal({
  orderId,
  theme,
  onClose,
  onOrderUpdated,
  onRecordPayment,
  onOpenChallanModule,
  onOpenPurchaseModule,
}: OrderWorkspaceModalProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [tracking, setTracking] = useState<any>(null);
  const [assignableUsers, setAssignableUsers] = useState<any[]>([]);
  const [schedForm, setSchedForm] = useState<{
    confirmedDate: string;
    committedDeliveryDate: string;
    plannedInstallStartDate: string;
    plannedInstallEndDate: string;
    priority: string;
    plannedStartDate: string;
    targetDate: string;
    actualCompletionDate: string;
    projectManagerEmail: string;
    assignedUserIds: string[];
  }>({
    confirmedDate: "",
    committedDeliveryDate: "",
    plannedInstallStartDate: "",
    plannedInstallEndDate: "",
    priority: "Normal",
    plannedStartDate: "",
    targetDate: "",
    actualCompletionDate: "",
    projectManagerEmail: "",
    assignedUserIds: [],
  });
  const [planEditorOpen, setPlanEditorOpen] = useState(false);
  const [planHolidayWarnings, setPlanHolidayWarnings] = useState<Array<{ date: string; reason: string }>>([]);
  const [expandedStageKey, setExpandedStageKey] = useState<string | null>(null);
  const [stageEdits, setStageEdits] = useState<Record<string, any>>({});
  const [activeTab, setActiveTab] = useState<"summary" | "tracking" | "variations" | "invoices" | "procurement" | "deliveries" | "followups">("summary");
  const [varForm, setVarForm] = useState({ title: "", variationType: "Customer Modification", requestedChange: "", reason: "", costImpact: "", revenueImpact: "", scheduleImpactDays: "0" });
  const [savingTrack, setSavingTrack] = useState(false);

  // B2B / B2C Tax Invoice / Draft / Credit & Debit Note Form
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [invDocType, setInvDocType] = useState<"Tax Invoice" | "Credit Note" | "Debit Note">("Tax Invoice");
  const [invRefInvoiceId, setInvRefInvoiceId] = useState("");
  const [invStatusMode, setInvStatusMode] = useState<"Finalized" | "Draft">("Finalized");
  const [invRegType, setInvRegType] = useState<"B2B" | "B2C">("B2B");
  const [invGstin, setInvGstin] = useState("");
  const [invAddress, setInvAddress] = useState("");
  const [invPlaceOfSupply, setInvPlaceOfSupply] = useState("");
  const [invTaxable, setInvTaxable] = useState("");
  const [invGstRate, setInvGstRate] = useState("18");
  const [invDate, setInvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invNotes, setInvNotes] = useState("");
  const [submittingInv, setSubmittingInv] = useState(false);
  const [cancellingInvId, setCancellingInvId] = useState<string | null>(null);
  const [cancelInvReason, setCancelInvReason] = useState("");

  // Follow-up quick scheduler
  const [fuDate, setFuDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [fuNotes, setFuNotes] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);

  const loadWorkspace = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    try {
      const [res, trRes] = await Promise.all([
        fetch(`/api/finance/orders?orderId=${encodeURIComponent(orderId)}`, {
          cache: "no-store",
          headers: getTabHeaders(),
        }),
        fetch(`/api/orders/tracking?orderId=${encodeURIComponent(orderId)}`, {
          cache: "no-store",
          headers: getTabHeaders(),
        }).catch(() => null),
      ]);
      if (trRes && trRes.ok) {
        const trJson = await trRes.json().catch(() => null);
        if (trJson?.tracking) {
          setTracking(trJson.tracking);
          const prj = trJson.tracking.project || {};
          const oRow = trJson.tracking.order || {};
          const rawAssigned = Array.isArray(prj.assigned_user_ids) ? prj.assigned_user_ids : [];
          setSchedForm({
            confirmedDate: oRow.confirmed_date ? String(oRow.confirmed_date).slice(0, 10) : oRow.order_date ? String(oRow.order_date).slice(0, 10) : "",
            committedDeliveryDate: oRow.committed_delivery_date ? String(oRow.committed_delivery_date).slice(0, 10) : prj.target_date ? String(prj.target_date).slice(0, 10) : "",
            plannedInstallStartDate: oRow.planned_install_start_date ? String(oRow.planned_install_start_date).slice(0, 10) : "",
            plannedInstallEndDate: oRow.planned_install_end_date ? String(oRow.planned_install_end_date).slice(0, 10) : "",
            priority: String(oRow.priority || "Normal"),
            plannedStartDate: prj.planned_start_date ? String(prj.planned_start_date).slice(0, 10) : prj.start_date ? String(prj.start_date).slice(0, 10) : "",
            targetDate: prj.target_date ? String(prj.target_date).slice(0, 10) : "",
            actualCompletionDate: prj.actual_completion_date ? String(prj.actual_completion_date).slice(0, 10) : "",
            projectManagerEmail: prj.project_manager_email ? String(prj.project_manager_email) : "",
            assignedUserIds: rawAssigned.map((x: any) => String(x)),
          });
          const nextStageEdits: Record<string, any> = {};
          for (const st of trJson.tracking.stages || []) {
            nextStageEdits[st.stage_key] = {
              plannedStartDate: st.planned_start_date ? String(st.planned_start_date).slice(0, 10) : "",
              plannedDate: st.planned_date ? String(st.planned_date).slice(0, 10) : "",
              revisedTargetDate: st.revised_target_date ? String(st.revised_target_date).slice(0, 10) : "",
              dependsOnStageKey: st.depends_on_stage_key || "",
              delayReason: st.delay_reason || "",
              evidenceNotes: st.evidence_notes || "",
              evidenceUrl: st.evidence_url || "",
              revisionReason: "",
            };
          }
          setStageEdits(nextStageEdits);
        }
        if (Array.isArray(trJson?.assignableUsers)) {
          setAssignableUsers(trJson.assignableUsers);
        }
      }
      if (res.ok) {
        const json = await res.json();
        setData(json);
        const ord = json.order;
        if (ord) {
          const gst = String(ord.customer_gstin || "").trim();
          setInvGstin(gst);
          setInvRegType(gst ? "B2B" : "B2C");
          setInvAddress(String(ord.client_address || ord.quotation_snapshot?.client_address || ""));
          setInvPlaceOfSupply(String(ord.place_of_supply || ord.client_state || ""));
          const remainingTaxable = Math.max(0, Number(ord.basic_value || 0));
          setInvTaxable(remainingTaxable > 0 ? String(remainingTaxable) : "");
          setInvGstRate(ord.gst_rate !== null && ord.gst_rate !== undefined ? String(ord.gst_rate) : "");
        }
      } else {
        notify.error("Could not load unified order workspace.");
      }
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  if (!orderId) return null;

  const ord = data?.order;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const cardCls = isDark ? "bg-[#18181D] border-white/10" : "bg-[#F8F9FB] border-black/10";

  const handleUpdateExecutionStatus = async (nextStatus: string) => {
    if (!ord) return;
    setSavingStatus(true);
    try {
      const res = await fetch("/api/finance/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({ id: ord.id, expected_version: ord.version || 1, execution_status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Could not update execution status.");
        return;
      }
      notify.success(`Execution status updated to ${nextStatus}.`);
      await loadWorkspace();
      onOrderUpdated?.();
    } finally {
      setSavingStatus(false);
    }
  };

  const handleCreateTaxInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ord) return;
    setSubmittingInv(true);
    try {
      const res = await fetch("/api/finance/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          order_id: ord.id,
          invoice_type: invDocType,
          reference_invoice_id: invDocType === "Tax Invoice" ? undefined : invRefInvoiceId || undefined,
          status: invStatusMode,
          gst_registration_type: invRegType,
          customer_gstin: invRegType === "B2B" ? invGstin.trim().toUpperCase() : "",
          client_id: ord.client_id,
          client_name: ord.client_name,
          client_address: invAddress.trim(),
          place_of_supply: invPlaceOfSupply,
          taxable_value: Number(invTaxable || 0),
          gst_rate: invGstRate.trim() !== "" ? Number(invGstRate) : undefined,
          invoice_date: invDate,
          notes: invNotes,
          items: ord.items || [],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || `Failed to create ${invDocType}.`);
        return;
      }
      notify.success(`${invDocType} ${json.invoice_no} (${json.status}) saved!`);
      setShowInvoiceForm(false);
      await loadWorkspace();
      onOrderUpdated?.();
    } finally {
      setSubmittingInv(false);
    }
  };

  const handleFinalizeDraft = async (invoiceId: string) => {
    const res = await fetch("/api/finance/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "finalize_draft", invoice_id: invoiceId }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      notify.success(`Invoice ${j.invoice_no || ""} finalized cleanly.`);
      await loadWorkspace();
      onOrderUpdated?.();
    } else {
      notify.error(j.error || "Failed to finalize draft invoice.");
    }
  };

  const handleCancelInvoice = async (invoiceId: string) => {
    if (!cancelInvReason.trim()) {
      notify.error("Enter a cancellation reason.");
      return;
    }
    const res = await fetch("/api/finance/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "cancel", invoice_id: invoiceId, reason: cancelInvReason.trim() }),
    });
    if (res.ok) {
      notify.success("Invoice cancelled and order billing status recalculated.");
      setCancellingInvId(null);
      setCancelInvReason("");
      await loadWorkspace();
      onOrderUpdated?.();
    } else {
      const j = await res.json().catch(() => ({}));
      notify.error(j.error || "Failed to cancel invoice.");
    }
  };

  const handleScheduleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ord) return;
    const res = await fetch("/api/finance/followups", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ order_id: ord.id, next_followup_date: fuDate, notes: fuNotes }),
    });
    if (res.ok) {
      notify.success("Payment follow-up scheduled.");
      setFuNotes("");
      await loadWorkspace();
      onOrderUpdated?.();
    } else {
      const j = await res.json().catch(() => ({}));
      notify.error(j.error || "Failed to schedule follow-up.");
    }
  };

  return (
    <div
      data-testid="unified-order-workspace-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Unified Order Workspace"
    >
      <div className={`w-full max-w-5xl max-h-[90dvh] rounded-[10px] border flex flex-col overflow-hidden shadow-2xl ${isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"}`}>
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight">
                {ord ? `Order ${ord.order_no}` : "Unified Order Workspace"}
              </h2>
              {ord && (
                <>
                  <span className="px-2 py-0.5 rounded-[5px] text-[10.5px] font-medium border border-[#AAB1BA] dark:border-[#373F48] bg-[#F4F6F8] dark:bg-[#232A31]">
                    {ord.execution_status || "Confirmed"}
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] text-[10.5px] font-medium border border-[#AAB1BA] dark:border-[#373F48]">
                    Billing: {ord.billing_status || "Not Invoiced"}
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] text-[10.5px] font-medium border border-[#AAB1BA] dark:border-[#373F48]">
                    Payment: {ord.payment_status || "Unpaid"}
                  </span>
                </>
              )}
            </div>
            {ord && (
              <p className={`text-[11.5px] mt-0.5 truncate ${mutedCls}`}>
                {ord.project_name || ord.subject || "Industrial System"} · {ord.client_name} · Quotation {ord.quotation_no || "-"}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {ord && (
              <ContextualReportMenu
                reportType="order_execution_report"
                filters={{ orderNo: ord.order_no }}
                isDark={isDark}
                testId="order-workspace-overflow"
                label="Order report actions"
              />
            )}
            <button type="button" onClick={onClose} className="p-1.5 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <div className="px-4 py-2 border-b border-current/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          {(
            [
              { id: "summary", label: "Overview & Statuses" },
              { id: "tracking", label: `Track Order (${tracking?.progressPercent ?? 0}%)` },
              { id: "variations", label: `Scope & Variations (${tracking?.connected?.variations?.length || 0})` },
              { id: "invoices", label: `Invoices (${data?.invoices?.length || 0})` },
              { id: "deliveries", label: `Challans (${data?.challans?.length || 0})` },
              { id: "procurement", label: `Purchases & Costs (${(data?.purchaseBills?.length || 0) + (data?.expenses?.length || 0)})` },
              { id: "followups", label: `Payments & Follow-ups` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium whitespace-nowrap border cursor-pointer transition ${
                activeTab === t.id
                  ? isDark
                    ? "bg-white text-[#080808] border-white"
                    : "bg-[#080808] text-white border-[#080808]"
                  : "border-current/15 opacity-75 hover:opacity-100"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {loading || !ord ? (
            <div className="py-12 text-center opacity-65">Loading unified order details...</div>
          ) : (
            <>
              {activeTab === "summary" && (
                <div className="space-y-4">
                  {/* Commercial Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className={`p-3 rounded-xl border ${cardCls}`}>
                      <div className={`text-[10.5px] ${mutedCls}`}>Order Value (Incl. GST)</div>
                      <div className="text-[15px] font-semibold mt-0.5 tabular-nums">{formatINR(ord.total_order_value || 0)}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${cardCls}`}>
                      <div className={`text-[10.5px] ${mutedCls}`}>Finalized Invoiced</div>
                      <div className="text-[15px] font-semibold mt-0.5 tabular-nums">{formatINR(ord.invoiced_amount || 0)}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${cardCls}`}>
                      <div className={`text-[10.5px] ${mutedCls}`}>Total Received</div>
                      <div className="text-[15px] font-semibold mt-0.5 tabular-nums">{formatINR(ord.received_amount || 0)}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${cardCls}`}>
                      <div className={`text-[10.5px] ${mutedCls}`}>Outstanding</div>
                      <div className="text-[15px] font-semibold mt-0.5 tabular-nums">{formatINR(ord.outstanding_amount || 0)}</div>
                    </div>
                  </div>

                  {/* Independent Execution Status & Contextual Actions */}
                  <div className={`p-3.5 rounded-xl border space-y-3 ${cardCls}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[12.5px]">Execution Stage (Independent from Billing &amp; Payment)</span>
                      <select
                        value={ord.execution_status || "Confirmed"}
                        disabled={savingStatus}
                        onChange={(e) => void handleUpdateExecutionStatus(e.target.value)}
                        className="h-8 px-2.5 rounded-lg border border-current/20 bg-transparent text-xs font-medium cursor-pointer"
                        aria-label="Order execution status"
                      >
                        {["Confirmed", "In Progress", "Ready for Dispatch", "Dispatched", "Delivered", "Completed"].map((st) => (
                          <option key={st} value={st} className={isDark ? "bg-[#121216]" : "bg-white"}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => { setActiveTab("invoices"); setShowInvoiceForm(true); }} className={AVEN_SURFACES.primaryBtn}>
                        <FileCheck2 className="w-3.5 h-3.5" /> Generate Tax Invoice (B2B/B2C)
                      </button>
                      {onRecordPayment && (
                        <button type="button" onClick={() => onRecordPayment(ord)} className={AVEN_SURFACES.neutralBtn}>
                          <Wallet className="w-3.5 h-3.5" /> Record Customer Payment
                        </button>
                      )}
                      {onOpenChallanModule && (
                        <button type="button" onClick={() => onOpenChallanModule(ord.id)} className={AVEN_SURFACES.neutralBtn}>
                          <Truck className="w-3.5 h-3.5" /> Create Delivery Challan
                        </button>
                      )}
                      {onOpenPurchaseModule && (
                        <button type="button" onClick={() => onOpenPurchaseModule(ord.id)} className={AVEN_SURFACES.neutralBtn}>
                          <ShoppingCart className="w-3.5 h-3.5" /> Create Supplier PO / Bill
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Linked Quotations & Revisions */}
                  {Array.isArray(data?.quotations) && data.quotations.length > 0 && (
                    <div className={`p-3.5 rounded-xl border space-y-2 ${cardCls}`}>
                      <h4 className="font-semibold flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" /> Linked Quotations &amp; Revisions ({data.quotations.length})
                      </h4>
                      <div className="space-y-1">
                        {data.quotations.map((q: any) => (
                          <div key={q.id} className="flex items-center justify-between py-1 border-b border-current/10 last:border-b-0">
                            <span className="font-medium">{q.quotation_no}</span>
                            <span className={mutedCls}>{q.date} · {q.status}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "invoices" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold">Tax Invoices &amp; Adjustments (B2B Registered &amp; B2C Unregistered)</h4>
                    <button type="button" onClick={() => setShowInvoiceForm((v) => !v)} className={AVEN_SURFACES.primaryBtn}>
                      {showInvoiceForm ? "Close Form" : "+ New Tax Invoice"}
                    </button>
                  </div>

                  {showInvoiceForm && (
                    <form onSubmit={handleCreateTaxInvoice} className={`p-3.5 rounded-xl border space-y-3 ${cardCls}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <select value={invDocType} onChange={(e) => setInvDocType(e.target.value as any)} className={AVEN_SURFACES.select}>
                            <option value="Tax Invoice">Tax Invoice</option>
                            <option value="Credit Note">Credit Note (Sales Return / Disc.)</option>
                            <option value="Debit Note">Debit Note (Price Diff.)</option>
                          </select>
                          <select value={invStatusMode} onChange={(e) => setInvStatusMode(e.target.value as any)} className={AVEN_SURFACES.select}>
                            <option value="Finalized">Post Finalized</option>
                            <option value="Draft">Save as Draft</option>
                          </select>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input type="radio" name="regType" checked={invRegType === "B2B"} onChange={() => setInvRegType("B2B")} />
                            <span>B2B (GSTIN)</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input type="radio" name="regType" checked={invRegType === "B2C"} onChange={() => { setInvRegType("B2C"); setInvGstin(""); }} />
                            <span>B2C (Unregistered)</span>
                          </label>
                        </div>
                      </div>
                      {invDocType !== "Tax Invoice" && (
                        <div>
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Original Tax Invoice Reference *</label>
                          <select required value={invRefInvoiceId} onChange={(e) => setInvRefInvoiceId(e.target.value)} className={AVEN_SURFACES.select}>
                            <option value="">Select finalized Tax Invoice...</option>
                            {(data?.invoices || []).filter((i: any) => i.invoice_type === "Tax Invoice" && i.status === "Finalized").map((i: any) => (
                              <option key={i.id} value={i.id}>{i.invoice_no} ({formatINR(i.total_amount)})</option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {invRegType === "B2B" && (
                          <div>
                            <label className={`block text-[11px] mb-1 ${mutedCls}`}>Customer GSTIN (15-char)</label>
                            <input type="text" value={invGstin} onChange={(e) => setInvGstin(e.target.value.toUpperCase())} maxLength={15} placeholder="27ABLCS1425N1ZX" className={AVEN_SURFACES.input} required />
                          </div>
                        )}
                        <div>
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Place of Supply / State</label>
                          <input type="text" value={invPlaceOfSupply} onChange={(e) => setInvPlaceOfSupply(e.target.value)} className={AVEN_SURFACES.input} required />
                        </div>
                        <div>
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Invoice Date</label>
                          <input type="date" value={invDate} onChange={(e) => setInvDate(e.target.value)} className={AVEN_SURFACES.input} required />
                        </div>
                        <div>
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Taxable Value (₹)</label>
                          <input type="number" step="0.01" min="1" value={invTaxable} onChange={(e) => setInvTaxable(e.target.value)} className={AVEN_SURFACES.input} required />
                        </div>
                        <div>
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Applicable GST Rate (%)</label>
                          <select value={invGstRate} onChange={(e) => setInvGstRate(e.target.value)} className={AVEN_SURFACES.select}>
                            <option value="18">18% GST</option>
                            <option value="12">12% GST</option>
                            <option value="5">5% GST</option>
                            <option value="28">28% GST</option>
                            <option value="0">0% Exempt</option>
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className={`block text-[11px] mb-1 ${mutedCls}`}>Billing Address (Required)</label>
                          <input type="text" value={invAddress} onChange={(e) => setInvAddress(e.target.value)} placeholder="Customer full billing address" className={AVEN_SURFACES.input} required />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button type="submit" disabled={submittingInv} className={AVEN_SURFACES.primaryBtn}>
                          {submittingInv ? "Saving..." : invStatusMode === "Draft" ? `Save Draft ${invDocType}` : `Finalize ${invDocType}`}
                        </button>
                      </div>
                    </form>
                  )}

                  {(data?.invoices || []).length === 0 ? (
                    <p className={mutedCls}>No Tax Invoices issued for this order yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {(data?.invoices || []).map((inv: any) => (
                        <div key={inv.id} className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
                          <div>
                            <div className="font-semibold flex items-center gap-2">
                              <span>{inv.invoice_no}</span>
                              <span className="px-1.5 py-0.5 rounded border border-current/15 text-[10px]">
                                {inv.gst_registration_type || (inv.customer_gstin ? "B2B" : "B2C")}
                              </span>
                              <span className="px-1.5 py-0.5 rounded border border-current/15 text-[10px]">{inv.status}</span>
                            </div>
                            <div className={`text-[11px] ${mutedCls}`}>
                              {String(inv.invoice_date).slice(0, 10)} · {inv.customer_gstin || "Unregistered B2C"} · {inv.place_of_supply}
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="text-right tabular-nums">
                              <div className="font-semibold">{formatINR(inv.total_amount || 0)}</div>
                              <div className={`text-[10.5px] ${mutedCls}`}>
                                Taxable {formatINR(inv.taxable_value || 0)} + GST {formatINR(inv.tax_amount || 0)}
                              </div>
                            </div>
                            {inv.status === "Draft" && (
                              <button type="button" onClick={() => void handleFinalizeDraft(inv.id)} className={AVEN_SURFACES.primaryBtn}>
                                Finalize
                              </button>
                            )}
                            {inv.status === "Finalized" && (
                              <button type="button" onClick={() => { setCancellingInvId(inv.id); setCancelInvReason(""); }} className="px-2 py-1 rounded border border-rose-500/40 text-rose-500 text-[11px] cursor-pointer">
                                Cancel
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {cancellingInvId && (
                        <div className={`p-3 rounded-xl border space-y-2 ${cardCls}`}>
                          <div className="font-semibold">Confirm Statutory Cancellation (Audit Logged)</div>
                          <div className="flex gap-2">
                            <input type="text" placeholder="Enter reason for cancelling..." value={cancelInvReason} onChange={(e) => setCancelInvReason(e.target.value)} className={AVEN_SURFACES.input} />
                            <button type="button" onClick={() => void handleCancelInvoice(cancellingInvId)} className={AVEN_SURFACES.primaryBtn}>Confirm Cancel</button>
                            <button type="button" onClick={() => setCancellingInvId(null)} className={AVEN_SURFACES.neutralBtn}>Keep</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "deliveries" && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold">Linked Delivery Challans</h4>
                    {onOpenChallanModule && (
                      <button type="button" onClick={() => onOpenChallanModule(ord.id)} className={AVEN_SURFACES.primaryBtn}>
                        + New Delivery Challan
                      </button>
                    )}
                  </div>
                  {(data?.challans || []).length === 0 ? (
                    <p className={mutedCls}>No delivery challans issued for this order.</p>
                  ) : (
                    (data?.challans || []).map((ch: any) => (
                      <div key={ch.id} className={`p-3 rounded-xl border flex items-center justify-between ${cardCls}`}>
                        <div>
                          <div className="font-semibold">{ch.challan_no} · {ch.purpose}</div>
                          <div className={mutedCls}>{ch.transporter || "-"} {ch.vehicle_no ? `(${ch.vehicle_no})` : ""}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full border border-current/20 text-[11px] font-medium">{ch.status}</span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === "procurement" && (
                <div className="space-y-3">
                  <h4 className="font-semibold">Supplier POs, Purchase Bills &amp; Direct Expenses</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className={`p-3 rounded-xl border space-y-2 ${cardCls}`}>
                      <div className="font-semibold">Supplier POs ({data?.purchaseOrders?.length || 0}) &amp; Bills ({data?.purchaseBills?.length || 0})</div>
                      {(data?.purchaseOrders || []).map((po: any) => (
                        <div key={po.id} className="flex justify-between text-[11px] border-b border-current/10 pb-1">
                          <span>{po.po_number} · {po.vendor_name}</span>
                          <span className="tabular-nums">{formatINR(po.total)} ({po.billing_status || "Pending"})</span>
                        </div>
                      ))}
                      {(data?.purchaseBills || []).map((b: any) => (
                        <div key={b.id} className="flex justify-between text-[11px] border-b border-current/10 pb-1">
                          <span>Bill {b.invoice_no} · {b.vendor_name}</span>
                          <span className="tabular-nums">{formatINR(b.total_amount)} ({b.payment_status})</span>
                        </div>
                      ))}
                    </div>
                    <div className={`p-3 rounded-xl border space-y-2 ${cardCls}`}>
                      <div className="font-semibold">Direct Project Expenses ({data?.expenses?.length || 0})</div>
                      {(data?.expenses || []).length === 0 ? (
                        <p className={mutedCls}>No direct expenses linked to this order.</p>
                      ) : (
                        (data?.expenses || []).map((ex: any) => (
                          <div key={ex.id} className="flex justify-between text-[11px] border-b border-current/10 pb-1">
                            <span>{ex.claim_no} · {ex.category_name}</span>
                            <span className="tabular-nums">{formatINR(ex.approved_amount ?? ex.amount)} ({ex.status})</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "followups" && (
                <div className="space-y-3">
                  <div className={`p-3 rounded-xl border space-y-2.5 ${cardCls}`}>
                    <h4 className="font-semibold">Schedule Payment Follow-up</h4>
                    <form onSubmit={handleScheduleFollowup} className="flex flex-col sm:flex-row gap-2">
                      <input type="date" value={fuDate} onChange={(e) => setFuDate(e.target.value)} className={AVEN_SURFACES.input} required />
                      <input type="text" value={fuNotes} onChange={(e) => setFuNotes(e.target.value)} placeholder="Follow-up note or milestone reference..." className={AVEN_SURFACES.input} />
                      <button type="submit" className={AVEN_SURFACES.primaryBtn}>Schedule</button>
                    </form>
                  </div>
                  <div className="space-y-1.5">
                    {(data?.followups || []).map((f: any) => (
                      <div key={f.id} className={`p-2.5 rounded-xl border flex justify-between items-center ${cardCls}`}>
                        <div>
                          <div className="font-semibold">{f.status} · Follow-up: {String(f.next_followup_date).slice(0, 10)}</div>
                          <div className={mutedCls}>{f.notes || f.last_outcome || "Scheduled"}</div>
                        </div>
                        <Calendar className="w-4 h-4 opacity-60" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === "tracking" && tracking && (
                <div className="space-y-3">
                  <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
                    <div className="space-y-0.5">
                      <div className="font-semibold text-[13px] flex items-center gap-1.5">
                        <GitBranch className="w-4 h-4" />
                        Workflow: {tracking.workflowType} · {tracking.progressPercent}% Complete
                      </div>
                      <div className={`text-[11.5px] ${mutedCls}`}>
                        Next Action: {tracking.nextAction}
                        {tracking.project ? ` · Linked Project: ${tracking.project.project_no}` : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={tracking.workflowType}
                        disabled={savingTrack}
                        onChange={async (e) => {
                          setSavingTrack(true);
                          try {
                            const r = await fetch("/api/orders/tracking", {
                              method: "POST",
                              headers: { "Content-Type": "application/json", ...getTabHeaders() },
                              body: JSON.stringify({ action: "update_workflow", orderId: ord.id, workflowType: e.target.value }),
                            });
                            if (r.ok) { notify.success("Workflow updated."); await loadWorkspace(); }
                          } finally { setSavingTrack(false); }
                        }}
                        className={`${AVEN_SURFACES.input} !h-8 !text-[11.5px]`}
                        aria-label="Order workflow template"
                      >
                        {["Standard Supply", "Custom Manufacturing", "Project / Turnkey", "Direct Import + Supply", "Service / AMC", "Custom"].map((wf) => (
                          <option key={wf} value={wf}>{wf}</option>
                        ))}
                      </select>
                      {!tracking.project && (
                        <button
                          type="button"
                          disabled={savingTrack}
                          onClick={async () => {
                            setSavingTrack(true);
                            try {
                              const r = await fetch("/api/orders/tracking", {
                                method: "POST",
                                headers: { "Content-Type": "application/json", ...getTabHeaders() },
                                body: JSON.stringify({ action: "link_project", orderId: ord.id, autoCreateIfMissing: true }),
                              });
                              if (r.ok) { notify.success("Execution project linked."); await loadWorkspace(); }
                            } finally { setSavingTrack(false); }
                          }}
                          className="h-8 px-3 rounded-[9px] text-[12px] font-medium border border-current/20 hover:bg-current/5 cursor-pointer"
                        >
                          <Link2 className="w-3.5 h-3.5 inline mr-1" /> Create &amp; Link Project
                        </button>
                      )}
                    </div>
                  </div>

                  {tracking.delayAlert?.isDelayed && (
                    <div className="p-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 text-[12px] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
                      <span>
                        Delayed by <b>{tracking.delayAlert.daysOverdue} day(s)</b> (Target: {tracking.delayAlert.targetDate})
                        {tracking.delayAlert.delayReason ? ` · Reason: ${tracking.delayAlert.delayReason}` : ""}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      ["Payment", tracking.statuses?.paymentStatus],
                      ["Approvals", tracking.statuses?.approvalStatus],
                      ["Engineering", tracking.statuses?.engineeringStatus],
                      ["Procurement", tracking.statuses?.procurementStatus],
                      ["Production", tracking.statuses?.productionStatus],
                      ["Dispatch", tracking.statuses?.dispatchStatus],
                      ["Installation", tracking.statuses?.installationStatus],
                      ["Warranty", tracking.statuses?.warrantyStatus],
                    ].map(([lbl, val]) => (
                      <div key={String(lbl)} className={`p-2.5 rounded-xl border ${cardCls}`}>
                        <div className={`text-[10.5px] uppercase tracking-wider ${mutedCls}`}>{lbl}</div>
                        <div className="text-[12px] font-semibold mt-0.5 truncate">{String(val || "—")}</div>
                      </div>
                    ))}
                  </div>

                  <div className={`p-3 rounded-[8px] border space-y-2.5 ${cardCls}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <h4 className="font-semibold text-[13px]">Execution Schedule</h4>
                        <div className="hidden sm:flex items-center gap-2">
                          <div className={`w-24 h-1.5 rounded-full overflow-hidden ${isDark ? "bg-[#232A31]" : "bg-[#AAB1BA]"}`}>
                            <div className={`h-full ${isDark ? "bg-[#E7EDF2]" : "bg-[#080808]"}`} style={{ width: `${Math.min(100, Math.max(0, Number(tracking?.progressPercent ?? 0)))}%` }} />
                          </div>
                          <span className={`text-[11px] tabular-nums ${mutedCls}`}>{tracking?.progressPercent ?? 0}%</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="order-track-pdf-report-btn"
                          onClick={() => {
                            const url = `/api/reports/hub/export?reportType=order_execution_report&format=pdf&orderNo=${encodeURIComponent(ord.order_no)}`;
                            window.open(url, "_blank", "noopener,noreferrer");
                          }}
                          className={AVEN_SURFACES.neutralBtn + " !h-7 !px-2.5 !text-[11.5px]"}
                        >
                          <FileText className="w-3.5 h-3.5" /> PDF Report
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlanEditorOpen((v) => !v)}
                          className={AVEN_SURFACES.primaryBtn + " !h-7 !px-2.5 !text-[11.5px]"}
                        >
                          <Calendar className="w-3.5 h-3.5" /> {planEditorOpen ? "Hide Planner" : "Edit Schedule"}
                        </button>
                        {planEditorOpen && (
                          <button
                            type="button"
                            disabled={savingTrack}
                            onClick={async () => {
                              setSavingTrack(true);
                              try {
                                const r = await fetch("/api/orders/tracking", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json", ...getTabHeaders() },
                                  body: JSON.stringify({
                                    action: "update_plan",
                                    orderId: ord.id,
                                    confirmedDate: schedForm.confirmedDate || null,
                                    committedDeliveryDate: schedForm.committedDeliveryDate || schedForm.targetDate || null,
                                    plannedInstallStartDate: schedForm.plannedInstallStartDate || null,
                                    plannedInstallEndDate: schedForm.plannedInstallEndDate || null,
                                    priority: schedForm.priority,
                                    plannedStartDate: schedForm.plannedStartDate || null,
                                    targetDate: schedForm.committedDeliveryDate || schedForm.targetDate || null,
                                    actualCompletionDate: schedForm.actualCompletionDate || null,
                                    projectManagerEmail: schedForm.projectManagerEmail || undefined,
                                    assignedUserIds: schedForm.assignedUserIds,
                                  }),
                                });
                                const j = await r.json().catch(() => ({}));
                                if (r.ok) {
                                  setPlanHolidayWarnings(Array.isArray(j.holidayWarnings) ? j.holidayWarnings : []);
                                  notify.success("Order plan & team assignments saved.");
                                  await loadWorkspace();
                                } else {
                                  notify.error(j.error || "Unable to update order schedule.");
                                }
                              } finally {
                                setSavingTrack(false);
                              }
                            }}
                            className={AVEN_SURFACES.primaryBtn + " !h-7 !px-2.5 !text-[11.5px]"}
                          >
                            Save Order Plan
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className={`px-2.5 py-2 rounded-[6px] border ${isDark ? "border-[#373F48] bg-[#232A31]" : "border-[#AAB1BA] bg-[#F4F6F8]"}`}>
                        <div className={`text-[10.5px] ${mutedCls}`}>Committed delivery</div>
                        <div className="text-[12px] font-medium mt-0.5 tabular-nums">{schedForm.committedDeliveryDate || "Not set"}</div>
                      </div>
                      <div className={`px-2.5 py-2 rounded-[6px] border ${isDark ? "border-[#373F48] bg-[#232A31]" : "border-[#AAB1BA] bg-[#F4F6F8]"}`}>
                        <div className={`text-[10.5px] ${mutedCls}`}>Installation start</div>
                        <div className="text-[12px] font-medium mt-0.5 tabular-nums">{schedForm.plannedInstallStartDate || "Not set"}</div>
                      </div>
                      <div className={`px-2.5 py-2 rounded-[6px] border ${isDark ? "border-[#373F48] bg-[#232A31]" : "border-[#AAB1BA] bg-[#F4F6F8]"}`}>
                        <div className={`text-[10.5px] ${mutedCls}`}>Installation end</div>
                        <div className="text-[12px] font-medium mt-0.5 tabular-nums">{schedForm.plannedInstallEndDate || "Not set"}</div>
                      </div>
                      <div className={`px-2.5 py-2 rounded-[6px] border ${isDark ? "border-[#373F48] bg-[#232A31]" : "border-[#AAB1BA] bg-[#F4F6F8]"}`}>
                        <div className={`text-[10.5px] ${mutedCls}`}>Responsible team</div>
                        <div className="text-[12px] font-medium mt-0.5 truncate">{ord.assigned_department || "Operations"}</div>
                      </div>
                    </div>

                    {planHolidayWarnings.length > 0 && (
                      <div className="p-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-400">
                        Holiday / Weekly-Off Notice: {planHolidayWarnings.map((w) => `${w.date} (${w.reason})`).join(", ")}. Confirm customer dates if intentional.
                      </div>
                    )}

                    {planEditorOpen && (
                      <div className="space-y-2.5 pt-1 border-t border-current/10">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Confirmation Date</span>
                            <input type="date" aria-label="Order Confirmation Date" value={schedForm.confirmedDate} onChange={(e) => setSchedForm((p) => ({ ...p, confirmedDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Committed Delivery Date</span>
                            <input type="date" aria-label="Committed Delivery Date" value={schedForm.committedDeliveryDate} onChange={(e) => setSchedForm((p) => ({ ...p, committedDeliveryDate: e.target.value, targetDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Planned Start Date</span>
                            <input type="date" aria-label="Order Planned Start Date" value={schedForm.plannedStartDate} onChange={(e) => setSchedForm((p) => ({ ...p, plannedStartDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Priority</span>
                            <select aria-label="Order Priority" value={schedForm.priority} onChange={(e) => setSchedForm((p) => ({ ...p, priority: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`}>
                              {["Low", "Normal", "High", "Critical"].map((pr) => <option key={pr} value={pr}>{pr}</option>)}
                            </select>
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Planned Install Start</span>
                            <input type="date" aria-label="Planned Install Start Date" value={schedForm.plannedInstallStartDate} onChange={(e) => setSchedForm((p) => ({ ...p, plannedInstallStartDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Planned Install Completion</span>
                            <input type="date" aria-label="Planned Install End Date" value={schedForm.plannedInstallEndDate} onChange={(e) => setSchedForm((p) => ({ ...p, plannedInstallEndDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Actual Completion</span>
                            <input type="date" aria-label="Order Actual Completion Date" value={schedForm.actualCompletionDate} onChange={(e) => setSchedForm((p) => ({ ...p, actualCompletionDate: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`} />
                          </label>
                          <label className="space-y-0.5 text-[11px]">
                            <span className={mutedCls}>Project Lead / Manager</span>
                            <select aria-label="Order Project Manager" value={schedForm.projectManagerEmail} onChange={(e) => setSchedForm((p) => ({ ...p, projectManagerEmail: e.target.value }))} className={`${AVEN_SURFACES.input} !h-8`}>
                              <option value="">Select Lead...</option>
                              {assignableUsers.map((u) => (
                                <option key={u.id} value={u.email}>{u.name} ({u.role})</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {assignableUsers.length > 0 && (
                          <div className="space-y-1">
                            <div className={`text-[11px] ${mutedCls}`}>Assigned Team Members ({schedForm.assignedUserIds.length})</div>
                            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                              {assignableUsers.map((u) => {
                                const uid = String(u.id);
                                const active = schedForm.assignedUserIds.includes(uid);
                                return (
                                  <button
                                    key={uid}
                                    type="button"
                                    onClick={() =>
                                      setSchedForm((p) => ({
                                        ...p,
                                        assignedUserIds: active ? p.assignedUserIds.filter((x) => x !== uid) : [...p.assignedUserIds, uid],
                                      }))
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[11px] border cursor-pointer ${
                                      active
                                        ? isDark ? "bg-white text-[#080808] border-white font-medium" : "bg-[#080808] text-white border-[#080808] font-medium"
                                        : "border-current/20 opacity-75 hover:opacity-100"
                                    }`}
                                  >
                                    {u.name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className={`p-3 rounded-xl border space-y-2 ${cardCls}`}>
                    <h4 className="font-semibold text-[12.5px]">Execution Stage Progress &amp; Dependencies</h4>
                    <div className="space-y-1.5">
                      {(tracking.stages || []).map((st: any) => {
                        const ed = stageEdits[st.stage_key] || {};
                        const isExp = expandedStageKey === st.stage_key;
                        const revHist: any[] = Array.isArray(st.revision_history_json) ? st.revision_history_json : [];
                        return (
                          <div key={st.id} className="p-2 rounded-lg border border-current/10 text-[12px] space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <span className="font-medium">{st.stage_order}. {st.stage_label}</span>
                                <span className={`ml-2 text-[11px] ${mutedCls}`}>
                                  {st.assigned_department}
                                  {st.assigned_user_name ? ` · Lead: ${st.assigned_user_name}` : ""}
                                  {st.planned_start_date ? ` · Start: ${String(st.planned_start_date).slice(0, 10)}` : ""}
                                  {st.revised_target_date || st.planned_date ? ` · Target: ${String(st.revised_target_date || st.planned_date).slice(0, 10)}` : ""}
                                  {st.actual_date ? ` · Done: ${String(st.actual_date).slice(0, 10)}` : ""}
                                  {revHist.length > 0 ? ` · (${revHist.length} rev)` : ""}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  aria-label={`Assign ${st.stage_label}`}
                                  value={st.assigned_user_id || ""}
                                  onChange={async (e) => {
                                    const uid = e.target.value;
                                    if (!uid) return;
                                    const u = assignableUsers.find((x) => String(x.id) === uid);
                                    const r = await fetch("/api/orders/tracking", {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json", ...getTabHeaders() },
                                      body: JSON.stringify({
                                        action: "update_stage",
                                        orderId: ord.id,
                                        stageKey: st.stage_key,
                                        status: st.status,
                                        assignedUserId: uid,
                                        assignedUserName: u?.name || undefined,
                                      }),
                                    });
                                    if (r.ok) { notify.success(`Assigned ${u?.name || "employee"} to ${st.stage_label}.`); await loadWorkspace(); }
                                  }}
                                  className={`${AVEN_SURFACES.input} !h-7 !text-[11px] !w-36`}
                                >
                                  <option value="">Assign Employee...</option>
                                  {assignableUsers.map((u) => (
                                    <option key={u.id} value={u.id}>{u.name}</option>
                                  ))}
                                </select>
                                <select
                                  aria-label={`Status for ${st.stage_label}`}
                                  value={st.status}
                                  onChange={async (e) => {
                                    const r = await fetch("/api/orders/tracking", {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json", ...getTabHeaders() },
                                      body: JSON.stringify({ action: "update_stage", orderId: ord.id, stageKey: st.stage_key, status: e.target.value }),
                                    });
                                    const j = await r.json().catch(() => ({}));
                                    if (r.ok) { notify.success(`${st.stage_label} updated.`); await loadWorkspace(); }
                                    else notify.error(j.error || "Unable to update stage status.");
                                  }}
                                  className={`${AVEN_SURFACES.input} !h-7 !text-[11px] !w-auto`}
                                >
                                  {["Pending", "In Progress", "Completed", "Blocked", "Skipped"].map((s) => (
                                    <option key={s} value={s}>{s}</option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => setExpandedStageKey(isExp ? null : st.stage_key)}
                                  className="h-7 px-2 rounded border border-current/20 text-[11px] cursor-pointer"
                                >
                                  {isExp ? "Close" : "Schedule / Notes"}
                                </button>
                              </div>
                            </div>
                            {isExp && (
                              <div className="pt-2 border-t border-current/10 space-y-2">
                                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px]">
                                  <label className="space-y-0.5">
                                    <span className={mutedCls}>Planned Start</span>
                                    <input type="date" value={ed.plannedStartDate || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], plannedStartDate: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`} />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className={mutedCls}>Target Date</span>
                                    <input type="date" value={ed.plannedDate || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], plannedDate: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`} />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className={mutedCls}>Revised Target Date</span>
                                    <input type="date" value={ed.revisedTargetDate || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], revisedTargetDate: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`} />
                                  </label>
                                  <label className="space-y-0.5">
                                    <span className={mutedCls}>Depends On Stage</span>
                                    <select value={ed.dependsOnStageKey || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], dependsOnStageKey: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`}>
                                      <option value="">No dependency</option>
                                      {(tracking.stages || []).filter((x: any) => x.stage_key !== st.stage_key).map((x: any) => (
                                        <option key={x.stage_key} value={x.stage_key}>{x.stage_order}. {x.stage_label}</option>
                                      ))}
                                    </select>
                                  </label>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                                  <input placeholder="Delay / revision reason" value={ed.delayReason || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], delayReason: e.target.value, revisionReason: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`} />
                                  <input placeholder="Work notes & verification" value={ed.evidenceNotes || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], evidenceNotes: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px]`} />
                                  <div className="flex gap-1.5">
                                    <input placeholder="Evidence URL (optional)" value={ed.evidenceUrl || ""} onChange={(e) => setStageEdits((m) => ({ ...m, [st.stage_key]: { ...m[st.stage_key], evidenceUrl: e.target.value } }))} className={`${AVEN_SURFACES.input} !h-7 !text-[11px] flex-1`} />
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const r = await fetch("/api/orders/tracking", {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json", ...getTabHeaders() },
                                          body: JSON.stringify({
                                            action: "update_stage",
                                            orderId: ord.id,
                                            stageKey: st.stage_key,
                                            plannedStartDate: ed.plannedStartDate || undefined,
                                            plannedDate: ed.plannedDate || undefined,
                                            revisedTargetDate: ed.revisedTargetDate || undefined,
                                            dependsOnStageKey: ed.dependsOnStageKey || null,
                                            delayReason: ed.delayReason,
                                            revisionReason: ed.revisionReason || ed.delayReason,
                                            evidenceNotes: ed.evidenceNotes,
                                            evidenceUrl: ed.evidenceUrl,
                                          }),
                                        });
                                        const j = await r.json().catch(() => ({}));
                                        if (r.ok) {
                                          if (Array.isArray(j.holidayWarnings) && j.holidayWarnings.length > 0) {
                                            setPlanHolidayWarnings(j.holidayWarnings);
                                          }
                                          notify.success(`${st.stage_label} schedule saved.`);
                                          await loadWorkspace();
                                        } else {
                                          notify.error(j.error || "Failed to save stage schedule.");
                                        }
                                      }}
                                      className="h-7 px-2.5 rounded bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[11px] font-medium cursor-pointer shrink-0"
                                    >
                                      Save Stage
                                    </button>
                                  </div>
                                </div>
                                {(revHist.length > 0 || st.actual_start_at || st.actual_completed_at) && (
                                  <div className={`text-[10.5px] ${mutedCls} space-y-0.5`}>
                                    {(st.actual_start_at || st.actual_completed_at) && (
                                      <div>
                                        {st.actual_start_at ? `Started: ${String(st.actual_start_at).slice(0, 16).replace("T", " ")} · ` : ""}
                                        {st.actual_completed_at ? `Completed: ${String(st.actual_completed_at).slice(0, 16).replace("T", " ")}` : ""}
                                      </div>
                                    )}
                                    {revHist.length > 0 && (
                                      <div>
                                        Target Revisions: {revHist.map((rv) => `${rv.previousDate} -> ${rv.revisedDate} (${rv.changedBy})`).join(" | ")}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {(tracking.timeline || []).length > 0 && (
                    <div className={`p-3 rounded-xl border space-y-1.5 ${cardCls}`}>
                      <h4 className="font-semibold text-[12.5px]">Connected Audit &amp; Execution Timeline</h4>
                      {(tracking.timeline || []).slice(0, 15).map((ev: any) => (
                        <div key={ev.id} className="flex items-start justify-between gap-2 text-[11.5px] py-1 border-b border-current/5 last:border-0">
                          <div>
                            <span className="font-medium">{ev.summary}</span>
                            <span className={`ml-2 ${mutedCls}`}>by {ev.actor_name || "System"}</span>
                          </div>
                          <span className={`shrink-0 ${mutedCls}`}>{String(ev.created_at || "").slice(0, 16).replace("T", " ")}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "variations" && (
                <div className="space-y-3">
                  <div className={`p-3 rounded-xl border space-y-2.5 ${cardCls}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold text-[12.5px]">Propose Scope Modification / Cost Variation</h4>
                      <span className={`text-[11px] ${mutedCls}`}>Finalized Tax Invoices are never silently modified.</span>
                    </div>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!ord) return;
                        const r = await fetch("/api/orders/tracking", {
                          method: "POST",
                          headers: { "Content-Type": "application/json", ...getTabHeaders() },
                          body: JSON.stringify({
                            action: "propose_variation",
                            orderId: ord.id,
                            ...varForm,
                            costImpact: Number(varForm.costImpact || 0),
                            revenueImpact: Number(varForm.revenueImpact || 0),
                            scheduleImpactDays: Number(varForm.scheduleImpactDays || 0),
                          }),
                        });
                        if (r.ok) {
                          notify.success("Scope variation logged & routed for approval.");
                          setVarForm({ title: "", variationType: "Customer Modification", requestedChange: "", reason: "", costImpact: "", revenueImpact: "", scheduleImpactDays: "0" });
                          await loadWorkspace();
                        } else {
                          const j = await r.json().catch(() => ({}));
                          notify.error(j.error || "Failed to log scope variation.");
                        }
                      }}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    >
                      <input required placeholder="Variation Title *" value={varForm.title} onChange={(e) => setVarForm({ ...varForm, title: e.target.value })} className={AVEN_SURFACES.input} />
                      <select value={varForm.variationType} onChange={(e) => setVarForm({ ...varForm, variationType: e.target.value })} className={AVEN_SURFACES.input}>
                        <option value="Customer Modification">Customer Modification</option>
                        <option value="Design / Engineering Revision">Design / Engineering Revision</option>
                        <option value="Site Condition Extra Work">Site Condition Extra Work</option>
                        <option value="Material Substitution">Material Substitution</option>
                      </select>
                      <input type="number" step="0.01" placeholder="Commercial / Revenue Impact ₹" value={varForm.revenueImpact} onChange={(e) => setVarForm({ ...varForm, revenueImpact: e.target.value })} className={AVEN_SURFACES.input} />
                      <input required placeholder="Requested Change Description *" value={varForm.requestedChange} onChange={(e) => setVarForm({ ...varForm, requestedChange: e.target.value })} className={`${AVEN_SURFACES.input} sm:col-span-2`} />
                      <button type="submit" className={AVEN_SURFACES.primaryBtn}>Propose Variation</button>
                    </form>
                  </div>

                  <div className="space-y-2">
                    {(tracking?.connected?.variations || []).map((v: any) => (
                      <div key={v.id} className={`p-3 rounded-xl border space-y-1.5 ${cardCls}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-[11px] opacity-70 mr-2">{v.variation_no}</span>
                            <span className="font-semibold text-[12.5px]">{v.title}</span>
                            <span className={`ml-2 text-[11px] ${mutedCls}`}>({v.variation_type})</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="px-2 py-0.5 rounded-full border border-current/15">Internal: {v.internal_status}</span>
                            <span className="px-2 py-0.5 rounded-full border border-current/15">Customer: {v.customer_status}</span>
                          </div>
                        </div>
                        <div className={`text-[12px] ${mutedCls}`}>
                          {v.requested_change} · Revenue Impact: {formatINR(Number(v.revenue_impact || 0))}
                          {v.cost_impact !== undefined ? ` · Est. Cost Impact: ${formatINR(Number(v.cost_impact || 0))}` : ""}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {v.internal_status === "Pending Approval" && (
                            <>
                              <button type="button" onClick={async () => {
                                const r = await fetch("/api/orders/tracking", { method: "POST", headers: { "Content-Type": "application/json", ...getTabHeaders() }, body: JSON.stringify({ action: "internal_approve_variation", variationId: v.id }) });
                                if (r.ok) { notify.success("Internally approved."); await loadWorkspace(); }
                              }} className="text-[11px] px-2.5 py-1 rounded border border-current/20 font-medium">Internal Approve</button>
                              <button type="button" onClick={async () => {
                                const r = await fetch("/api/orders/tracking", { method: "POST", headers: { "Content-Type": "application/json", ...getTabHeaders() }, body: JSON.stringify({ action: "internal_reject_variation", variationId: v.id }) });
                                if (r.ok) { notify.info("Internally rejected."); await loadWorkspace(); }
                              }} className="text-[11px] px-2.5 py-1 rounded border border-current/20">Reject</button>
                            </>
                          )}
                          {v.internal_status === "Approved" && v.customer_status === "Pending" && (
                            <button type="button" onClick={async () => {
                              const r = await fetch("/api/orders/tracking", { method: "POST", headers: { "Content-Type": "application/json", ...getTabHeaders() }, body: JSON.stringify({ action: "customer_approve_variation", variationId: v.id }) });
                              if (r.ok) { notify.success("Customer confirmation recorded."); await loadWorkspace(); }
                            }} className="text-[11px] px-2.5 py-1 rounded border border-current/20 font-medium">Mark Customer Approved</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
