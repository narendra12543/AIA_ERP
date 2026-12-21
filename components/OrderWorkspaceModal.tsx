"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  Receipt,
  ShoppingCart,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";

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
  const [activeTab, setActiveTab] = useState<"summary" | "invoices" | "procurement" | "deliveries" | "followups">("summary");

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
      const res = await fetch(`/api/finance/orders?orderId=${encodeURIComponent(orderId)}`, {
        cache: "no-store",
        headers: getTabHeaders(),
      });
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Unified Order Workspace"
    >
      <div className={`w-full max-w-5xl max-h-[90dvh] rounded-[18px] border flex flex-col overflow-hidden shadow-2xl ${isDark ? "bg-[#101014] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"}`}>
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-current/10 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] sm:text-[16px] font-semibold">
                {ord ? `Order ${ord.order_no}` : "Unified Order Workspace"}
              </h2>
              {ord && (
                <>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold border border-current/20">
                    Billing: {ord.billing_status || "Not Invoiced"}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold border border-current/20">
                    Payment: {ord.payment_status || "Unpaid"}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold border border-current/20">
                    Execution: {ord.execution_status || "Confirmed"}
                  </span>
                </>
              )}
            </div>
            {ord && (
              <p className={`text-[11.5px] mt-0.5 truncate ${mutedCls}`}>
                {ord.client_name} · {ord.project_name} · Quote {ord.quotation_no || "-"} · PO {ord.customer_po_no || "-"}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Strip */}
        <div className="px-4 py-2 border-b border-current/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          {(
            [
              { id: "summary", label: "Overview & Statuses" },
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
