"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, ShieldCheck, X } from "lucide-react";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";
import { notify } from "../lib/notify";
import { INDIAN_STATE_CODE_TO_LABEL } from "../lib/gst-state";

interface ReconciliationReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onResolved?: () => void;
  isDark?: boolean;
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

export default function ReconciliationReviewModal({
  isOpen,
  onClose,
  onResolved,
  isDark = false,
}: ReconciliationReviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [issues, setIssues] = useState<any[]>([]);
  const [undatedPayments, setUndatedPayments] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [formState, setFormState] = useState<Record<string, any>>({});
  const [payDateInputs, setPayDateInputs] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [tab, setTab] = useState<"invoices" | "payments">("invoices");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/finance/reconciliation", {
        cache: "no-store",
        headers: getTabHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load reconciliation queue");
      const j = await res.json();
      setCanApprove(Boolean(j.canApprove));
      const invList = Array.isArray(j.invoiceIssues) ? j.invoiceIssues : [];
      setIssues(invList);
      setUndatedPayments(Array.isArray(j.undatedPayments) ? j.undatedPayments : []);
      if (invList.length > 0) {
        const first = invList[0];
        setSelectedId(first.id);
        setFormState({
          invoice_no: first.invoiceNo === "-" ? "" : first.invoiceNo,
          invoice_date: first.invoiceDate || "",
          gst_registration_type: first.gstRegistrationType || "B2C",
          customer_gstin: first.customerGstin || "",
          place_of_supply: first.normalizedPlaceOfSupply || first.placeOfSupply || "",
          taxable_value: String(first.taxableValue ?? 0),
          cgst_amount: String(first.cgstAmount ?? 0),
          sgst_amount: String(first.sgstAmount ?? 0),
          igst_amount: String(first.igstAmount ?? 0),
          total_amount: String(first.totalAmount ?? 0),
          resolution_note: "",
        });
      }
    } catch (e: any) {
      notify.error(e?.message || "Could not load reconciliation items.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) void loadData();
  }, [isOpen, loadData]);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onLayerBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aven:back-layer", onLayerBack);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aven:back-layer", onLayerBack);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const selected = issues.find((x) => x.id === selectedId) || issues[0] || null;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const stateOptions = Object.values(INDIAN_STATE_CODE_TO_LABEL);

  const selectIssue = (item: any) => {
    setSelectedId(item.id);
    setFormState({
      invoice_no: item.invoiceNo === "-" ? "" : item.invoiceNo,
      invoice_date: item.invoiceDate || "",
      gst_registration_type: item.gstRegistrationType || "B2C",
      customer_gstin: item.customerGstin || "",
      place_of_supply: item.normalizedPlaceOfSupply || item.placeOfSupply || "",
      taxable_value: String(item.taxableValue ?? 0),
      cgst_amount: String(item.cgstAmount ?? 0),
      sgst_amount: String(item.sgstAmount ?? 0),
      igst_amount: String(item.igstAmount ?? 0),
      total_amount: String(item.totalAmount ?? 0),
      resolution_note: "",
    });
  };

  const handleApproveFinalize = async () => {
    if (!selected || !canApprove) return;
    setSavingId(selected.id);
    try {
      const res = await fetch("/api/finance/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action: "approve_finalize_invoice",
          invoiceId: selected.id,
          updatedFields: {
            ...formState,
            taxable_value: Number(formState.taxable_value || 0),
            cgst_amount: Number(formState.cgst_amount || 0),
            sgst_amount: Number(formState.sgst_amount || 0),
            igst_amount: Number(formState.igst_amount || 0),
            total_amount: Number(formState.total_amount || 0),
          },
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Validation failed");
      notify.success(`Invoice ${j.invoiceNo} reconciled & finalized.`);
      await loadData();
      onResolved?.();
    } catch (e: any) {
      notify.error(e?.message || "Failed to approve reconciliation.");
    } finally {
      setSavingId(null);
    }
  };

  const handleMarkNeverIssued = async () => {
    if (!selected || !canApprove) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Exclude "${selected.invoiceNo || selected.orderNo}" as Never Issued? The order and all customer payments will remain completely intact.`
      )
    ) {
      return;
    }
    setSavingId(selected.id);
    try {
      const res = await fetch("/api/finance/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action: "mark_never_issued",
          invoiceId: selected.id,
          note: formState.resolution_note || "Confirmed never issued by owner",
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Could not update record");
      notify.success("Excluded as Never Issued. Order & payments preserved.");
      await loadData();
      onResolved?.();
    } catch (e: any) {
      notify.error(e?.message || "Failed to mark Never Issued.");
    } finally {
      setSavingId(null);
    }
  };

  const handleConfirmPaymentDate = async (paymentId: string) => {
    const dt = (payDateInputs[paymentId] || "").trim();
    if (!dt) {
      notify.warning("Enter the actual bank receipt date.");
      return;
    }
    setSavingId(paymentId);
    try {
      const res = await fetch("/api/finance/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          action: "update_payment_date",
          paymentId,
          paymentDate: dt,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Failed to save payment date");
      notify.success("Payment date updated.");
      await loadData();
      onResolved?.();
    } catch (e: any) {
      notify.error(e?.message || "Could not update payment date.");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Historical Reconciliation Review"
      data-testid="reconciliation-review-modal"
    >
      <div
        className={`w-full max-w-5xl max-h-[90dvh] rounded-[16px] border flex flex-col overflow-hidden shadow-2xl ${
          isDark ? "bg-[#121216] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
        }`}
      >
        <div className="px-4 py-3 border-b border-current/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold truncate">
                Historical Reconciliation Queue ({issues.length} Invoices · {undatedPayments.length} Undated Receipts)
              </h3>
              <p className={`text-[11px] truncate ${mutedCls}`}>
                Owner confirmation required. Original historical records are preserved with full audit logging.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" aria-label="Close reconciliation review">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-2 border-b border-current/10 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("invoices")}
            className={`px-3 py-1.5 text-[12px] font-medium border-b-2 cursor-pointer ${
              tab === "invoices" ? "border-current opacity-100" : "border-transparent opacity-60"
            }`}
          >
            Tax Invoices ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("payments")}
            className={`px-3 py-1.5 text-[12px] font-medium border-b-2 cursor-pointer ${
              tab === "payments" ? "border-current opacity-100" : "border-transparent opacity-60"
            }`}
          >
            Undated Historical Receipts ({undatedPayments.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {loading ? (
            <div className="py-12 text-center text-xs opacity-65">Loading reconciliation records...</div>
          ) : tab === "payments" ? (
            undatedPayments.length === 0 ? (
              <div className="py-10 text-center text-xs opacity-70 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                <span>All customer receipts have verified dates.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {undatedPayments.map((p) => (
                  <div key={p.id} className="p-3 rounded-[10px] border border-current/10 flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
                    <div className="min-w-0">
                      <div className="font-semibold">{p.orderNo} — {p.clientName}</div>
                      <div className={`text-[11px] ${mutedCls}`}>
                        {formatINR(p.amount)} · {p.paymentMode} · FY {p.fyCode} {p.remarks ? `· ${p.remarks}` : ""}
                      </div>
                    </div>
                    {canApprove && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="date"
                          value={payDateInputs[p.id] || ""}
                          onChange={(e) => setPayDateInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          className={AVEN_SURFACES.input}
                        />
                        <button
                          type="button"
                          disabled={savingId === p.id}
                          onClick={() => void handleConfirmPaymentDate(p.id)}
                          className={AVEN_SURFACES.primaryBtn}
                        >
                          {savingId === p.id ? "Saving..." : "Confirm Date"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : issues.length === 0 ? (
            <div className="py-10 text-center text-xs opacity-70 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
              <span>Zero Tax Invoices pending historical reconciliation.</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              <div className="lg:col-span-5 space-y-1.5">
                {issues.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`recon-item-${item.id}`}
                    onClick={() => selectIssue(item)}
                    className={`w-full p-2.5 rounded-[10px] border text-left transition cursor-pointer ${
                      selected?.id === item.id
                        ? isDark
                          ? "bg-white/[0.1] border-white/35"
                          : "bg-black/[0.05] border-black/30"
                        : "border-current/10 hover:bg-black/[0.02] dark:hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[12.5px] font-semibold">
                      <span className="truncate">{item.invoiceNo || "(Missing Invoice No)"}</span>
                      <span className="tabular-nums shrink-0">{formatINR(item.totalAmount)}</span>
                    </div>
                    <div className={`text-[11px] truncate ${mutedCls}`}>
                      {item.orderNo} · {item.clientName}
                    </div>
                    <div className="text-[10.5px] text-amber-600 dark:text-amber-300 mt-1 line-clamp-2">
                      {item.reconciliationReason}
                    </div>
                  </button>
                ))}
              </div>

              {selected && (
                <div className="lg:col-span-7 p-3.5 rounded-[12px] border border-current/12 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 opacity-75" />
                      <h4 className="text-[13.5px] font-semibold">{selected.orderNo} · {selected.clientName}</h4>
                    </div>
                    <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-amber-500/35 text-amber-700 dark:text-amber-300">
                      Pending Owner Review
                    </span>
                  </div>

                  <div className="p-2.5 rounded-[9px] bg-black/[0.03] dark:bg-white/[0.04] text-[11.5px] space-y-1">
                    <div><strong>Issue:</strong> {selected.reconciliationReason}</div>
                    <div>
                      <strong>Linked Order Evidence:</strong> Order Value {formatINR(selected.evidence.orderTotalValue)} (Basic {formatINR(selected.evidence.orderBasicValue)} + GST {formatINR(selected.evidence.orderGstAmount)}), Order Date {selected.evidence.orderDate || "-"}, Posted Receipts: {selected.evidence.orderPaidCount} ({formatINR(selected.evidence.orderPaidTotal)})
                    </div>
                    {selected.evidence.linkedQuotationNo && (
                      <div>
                        <strong>Quotation Ref:</strong> {selected.evidence.linkedQuotationNo} ({selected.evidence.quoteTaxInvoiceNo || "No TI on quote"})
                      </div>
                    )}
                    <div className={mutedCls}><strong>Recommended Check:</strong> {selected.suggestedAction}</div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                    <label className="space-y-1">
                      <span className={`block text-[11px] font-medium ${mutedCls}`}>Tax Invoice No *</span>
                      <input
                        type="text"
                        value={formState.invoice_no || ""}
                        onChange={(e) => setFormState((s) => ({ ...s, invoice_no: e.target.value }))}
                        placeholder="e.g. 26-27/AIA/024"
                        className={AVEN_SURFACES.input}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className={`block text-[11px] font-medium ${mutedCls}`}>Invoice Date *</span>
                      <input
                        type="date"
                        value={formState.invoice_date || ""}
                        onChange={(e) => setFormState((s) => ({ ...s, invoice_date: e.target.value }))}
                        className={AVEN_SURFACES.input}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className={`block text-[11px] font-medium ${mutedCls}`}>Place of Supply *</span>
                      <select
                        value={formState.place_of_supply || ""}
                        onChange={(e) => setFormState((s) => ({ ...s, place_of_supply: e.target.value }))}
                        className={AVEN_SURFACES.select}
                      >
                        <option value="">Select verified state...</option>
                        {stateOptions.map((st) => (
                          <option key={st} value={st} className={isDark ? "bg-[#121216]" : "bg-white"}>{st}</option>
                        ))}
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>GST Type</span>
                        <select
                          value={formState.gst_registration_type || "B2C"}
                          onChange={(e) => setFormState((s) => ({ ...s, gst_registration_type: e.target.value }))}
                          className={AVEN_SURFACES.select}
                        >
                          <option value="B2C">B2C</option>
                          <option value="B2B">B2B</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>Customer GSTIN</span>
                        <input
                          type="text"
                          value={formState.customer_gstin || ""}
                          onChange={(e) => setFormState((s) => ({ ...s, customer_gstin: e.target.value.toUpperCase() }))}
                          placeholder={formState.gst_registration_type === "B2B" ? "15-char GSTIN" : "Optional"}
                          className={AVEN_SURFACES.input}
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-4 gap-2 sm:col-span-2">
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>Taxable (₹)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formState.taxable_value ?? 0}
                          onChange={(e) => setFormState((s) => ({ ...s, taxable_value: e.target.value }))}
                          className={AVEN_SURFACES.input}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>CGST (₹)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formState.cgst_amount ?? 0}
                          onChange={(e) => setFormState((s) => ({ ...s, cgst_amount: e.target.value }))}
                          className={AVEN_SURFACES.input}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>SGST (₹)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formState.sgst_amount ?? 0}
                          onChange={(e) => setFormState((s) => ({ ...s, sgst_amount: e.target.value }))}
                          className={AVEN_SURFACES.input}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className={`block text-[11px] font-medium ${mutedCls}`}>IGST (₹)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formState.igst_amount ?? 0}
                          onChange={(e) => setFormState((s) => ({ ...s, igst_amount: e.target.value }))}
                          className={AVEN_SURFACES.input}
                        />
                      </label>
                    </div>

                    <label className="space-y-1">
                      <span className={`block text-[11px] font-medium ${mutedCls}`}>Total Invoice Value (₹) *</span>
                      <input
                        type="number"
                        step="0.01"
                        value={formState.total_amount ?? 0}
                        onChange={(e) => setFormState((s) => ({ ...s, total_amount: e.target.value }))}
                        className={AVEN_SURFACES.input}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className={`block text-[11px] font-medium ${mutedCls}`}>Audit Remark (Optional)</span>
                      <input
                        type="text"
                        value={formState.resolution_note || ""}
                        onChange={(e) => setFormState((s) => ({ ...s, resolution_note: e.target.value }))}
                        placeholder="Verified against GSTR-1 / Invoice copy"
                        className={AVEN_SURFACES.input}
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-current/10">
                    <button type="button" onClick={onClose} className={AVEN_SURFACES.neutralBtn}>Close</button>
                    {canApprove && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="recon-never-issued-btn"
                          disabled={savingId === selected.id}
                          onClick={() => void handleMarkNeverIssued()}
                          className={AVEN_SURFACES.neutralBtn}
                        >
                          Never Issued (Exclude)
                        </button>
                        <button
                          type="button"
                          data-testid="recon-approve-btn"
                          disabled={savingId === selected.id}
                          onClick={() => void handleApproveFinalize()}
                          className={AVEN_SURFACES.primaryBtn}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>{savingId === selected.id ? "Finalizing..." : "Confirm Issued & Finalize"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
