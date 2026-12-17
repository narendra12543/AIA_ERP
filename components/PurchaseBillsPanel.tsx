"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_SURFACES } from "../lib/design-system";
import { formatINR } from "../lib/format";

interface PurchaseBillsPanelProps {
  mode: "bills" | "payments";
  theme: "dark" | "light";
  initialOrderId?: string;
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

export default function PurchaseBillsPanel({ mode, theme, initialOrderId }: PurchaseBillsPanelProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [bills, setBills] = useState<any[]>([]);
  const [approvedPos, setApprovedPos] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);

  // Record Purchase Bill Form
  const [showBillForm, setShowBillForm] = useState(false);
  const [entryMethod, setEntryMethod] = useState<"po" | "direct">("po");
  const [selectedPoId, setSelectedPoId] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [vendorGstin, setVendorGstin] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [purchaseCategory, setPurchaseCategory] = useState("Project Material Purchase");
  const [itemDesc, setItemDesc] = useState("");
  const [subtotal, setSubtotal] = useState("");
  const [cgst, setCgst] = useState("0");
  const [sgst, setSgst] = useState("0");
  const [igst, setIgst] = useState("0");
  const [attachmentUrl, setAttachmentUrl] = useState("");
  const [attachmentName, setAttachmentName] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [submittingBill, setSubmittingBill] = useState(false);

  // Pay Bill Modal
  const [payingBill, setPayingBill] = useState<any | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payMode, setPayMode] = useState("Bank Transfer");
  const [payAccount, setPayAccount] = useState("acc_bank_main");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [submittingPay, setSubmittingPay] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = initialOrderId ? `?orderId=${encodeURIComponent(initialOrderId)}` : "";
      const [bRes, pRes, aRes] = await Promise.all([
        fetch(`/api/procurement/bills${qs}`, { cache: "no-store", headers: getTabHeaders() }),
        fetch(`/api/procurement/payments`, { cache: "no-store", headers: getTabHeaders() }),
        fetch(`/api/finance/accounts`, { cache: "no-store", headers: getTabHeaders() }),
      ]);
      if (bRes.ok) {
        const bj = await bRes.json();
        setBills(Array.isArray(bj.items) ? bj.items : []);
        setApprovedPos(Array.isArray(bj.approvedPos) ? bj.approvedPos : []);
      }
      if (pRes.ok) {
        const pj = await pRes.json();
        setPayments(Array.isArray(pj.items) ? pj.items : []);
      }
      if (aRes.ok) {
        const aj = await aRes.json();
        setAccounts(Array.isArray(aj.items) ? aj.items : []);
      }
    } finally {
      setLoading(false);
    }
  }, [initialOrderId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSelectPo = (poId: string) => {
    setSelectedPoId(poId);
    const po = approvedPos.find((x) => x.id === poId);
    if (po) {
      setVendorName(String(po.vendor_name || ""));
      setVendorGstin(String(po.data?.vendor_gstin || ""));
      const sub = Number(po.subtotal || 0);
      const tax = Number(po.tax_amount || 0);
      setSubtotal(sub > 0 ? String(sub) : "");
      setCgst(tax > 0 ? String((tax / 2).toFixed(2)) : "0");
      setSgst(tax > 0 ? String((tax - Number((tax / 2).toFixed(2))).toFixed(2)) : "0");
      setIgst("0");
      const firstDesc = po.data?.items?.[0]?.description || po.data?.items?.[0]?.product_name || "";
      if (firstDesc) setItemDesc(String(firstDesc));
    }
  };

  const handleFileAttach = async (file: File | null) => {
    if (!file) return;
    setUploadingFile(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "supplier_bills");
      const res = await fetch("/api/upload", { method: "POST", headers: getTabHeaders(), body: fd });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.url) {
        setAttachmentUrl(j.url);
        setAttachmentName(file.name);
        notify.success("Supplier bill uploaded.");
      } else {
        notify.error(j.error || "Upload failed.");
      }
    } finally {
      setUploadingFile(false);
    }
  };

  const handleCreateBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingBill(true);
    try {
      const subNum = Number(subtotal || 0);
      const c = Number(cgst || 0);
      const s = Number(sgst || 0);
      const i = Number(igst || 0);
      const taxTot = Number((c + s + i).toFixed(2));
      const res = await fetch("/api/procurement/bills", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          po_id: entryMethod === "po" ? selectedPoId : undefined,
          finance_order_id: initialOrderId || undefined,
          vendor_name: vendorName,
          vendor_gstin: vendorGstin,
          invoice_no: invoiceNo,
          invoice_date: invoiceDate,
          due_date: dueDate || undefined,
          purchase_category: purchaseCategory,
          items: itemDesc ? [{ description: itemDesc, amount: subNum }] : [],
          subtotal: subNum,
          cgst_amount: c,
          sgst_amount: s,
          igst_amount: i,
          tax_amount: taxTot,
          total_amount: subNum + taxTot,
          attachment_url: attachmentUrl || undefined,
          attachment_name: attachmentName || undefined,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Could not record purchase bill.");
        return;
      }
      notify.success(`Supplier Purchase Bill ${j.invoice_no} recorded!`);
      setShowBillForm(false);
      setInvoiceNo("");
      setSubtotal("");
      setAttachmentUrl("");
      setAttachmentName("");
      await loadData();
    } finally {
      setSubmittingBill(false);
    }
  };

  const handlePayBillSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingBill) return;
    setSubmittingPay(true);
    try {
      const res = await fetch("/api/procurement/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          supplier_invoice_id: payingBill.id,
          amount: Number(payAmount),
          payment_date: payDate,
          payment_mode: payMode,
          account_id: payAccount,
          transaction_ref: payRef,
          notes: payNotes,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Failed to record supplier payment.");
        return;
      }
      notify.success(`Supplier payment recorded (${j.payment_status}).`);
      setPayingBill(null);
      await loadData();
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleReversePayment = async (payId: string) => {
    const reason = window.prompt("Reason for reversing this supplier payment:");
    if (!reason) return;
    const res = await fetch("/api/procurement/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "reverse", payment_id: payId, reason }),
    });
    if (res.ok) {
      notify.success("Supplier payment reversed cleanly.");
      await loadData();
    } else {
      const j = await res.json().catch(() => ({}));
      notify.error(j.error || "Reversal failed.");
    }
  };

  const cardCls = AVEN_SURFACES.card;
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";

  return (
    <div data-testid={`purchase-${mode}-panel`} className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">
            {mode === "bills" ? "Supplier Purchase Bills (Against PO or Direct)" : "Supplier Payments & Payable History"}
          </h3>
          <p className={`text-[11px] ${mutedCls}`}>
            {mode === "bills"
              ? "Record actual supplier tax invoices & ITC status. Unbilled POs do not inflate expenses."
              : "Settle posted supplier bills cleanly without double-counting project expenses."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void loadData()} className={AVEN_SURFACES.neutralBtn}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          {mode === "bills" && (
            <button type="button" data-testid="new-purchase-bill-btn" onClick={() => setShowBillForm((v) => !v)} className={AVEN_SURFACES.primaryBtn}>
              <Plus className="w-3.5 h-3.5" /> Record Purchase Bill
            </button>
          )}
        </div>
      </div>

      {showBillForm && (
        <form onSubmit={handleCreateBill} className={`${cardCls} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold">Entry Method:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={entryMethod === "po"} onChange={() => setEntryMethod("po")} />
              <span>Record Against Existing PO</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" checked={entryMethod === "direct"} onChange={() => { setEntryMethod("direct"); setSelectedPoId(""); }} />
              <span>Direct Purchase Without PO</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {entryMethod === "po" && (
              <div className="sm:col-span-3">
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Select Issued Purchase Order</label>
                <select value={selectedPoId} onChange={(e) => handleSelectPo(e.target.value)} className={AVEN_SURFACES.select} required>
                  <option value="">Choose approved PO...</option>
                  {approvedPos.map((p) => (
                    <option key={p.id} value={p.id} className={isDark ? "bg-[#121216]" : "bg-white"}>
                      {p.po_number} — {p.vendor_name} ({formatINR(p.total)} · {p.billing_status || "Pending"})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Supplier Name *</label>
              <input type="text" value={vendorName} onChange={(e) => setVendorName(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Supplier Invoice No *</label>
              <input type="text" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Invoice Date</label>
              <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Supplier GSTIN (Optional)</label>
              <input type="text" value={vendorGstin} onChange={(e) => setVendorGstin(e.target.value.toUpperCase())} maxLength={15} className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Purchase Category</label>
              <select value={purchaseCategory} onChange={(e) => setPurchaseCategory(e.target.value)} className={AVEN_SURFACES.select}>
                {[
                  "Project Material Purchase",
                  "Fabrication",
                  "Automation Components",
                  "Installation",
                  "Transportation",
                  "Office Purchase",
                  "General Business Purchase",
                ].map((c) => (
                  <option key={c} value={c} className={isDark ? "bg-[#121216]" : "bg-white"}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Due Date (Optional)</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={AVEN_SURFACES.input} />
            </div>
            <div className="sm:col-span-3">
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Item / Material Description</label>
              <input type="text" value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} placeholder="MS structural channels, sliding gate motor, PLC kit..." className={AVEN_SURFACES.input} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1 ${mutedCls}`}>Taxable Amount (₹) *</label>
              <input type="number" step="0.01" min="1" value={subtotal} onChange={(e) => setSubtotal(e.target.value)} className={AVEN_SURFACES.input} required />
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:col-span-2">
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>CGST (₹)</label>
                <input type="number" step="0.01" min="0" value={cgst} onChange={(e) => setCgst(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>SGST (₹)</label>
                <input type="number" step="0.01" min="0" value={sgst} onChange={(e) => setSgst(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>IGST (₹)</label>
                <input type="number" step="0.01" min="0" value={igst} onChange={(e) => setIgst(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-current/10">
            <label className={`${AVEN_SURFACES.neutralBtn} cursor-pointer`}>
              {uploadingFile ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              <span>{attachmentName || "Attach Bill PDF / Photo"}</span>
              <input type="file" accept="application/pdf,image/*" capture="environment" className="hidden" onChange={(e) => void handleFileAttach(e.target.files?.[0] || null)} />
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowBillForm(false)} className={AVEN_SURFACES.neutralBtn}>Cancel</button>
              <button type="submit" disabled={submittingBill} className={AVEN_SURFACES.primaryBtn}>
                {submittingBill ? "Saving..." : "Save Purchase Bill"}
              </button>
            </div>
          </div>
        </form>
      )}

      {mode === "bills" ? (
        bills.length === 0 ? (
          <div className={`${cardCls} p-6 text-center ${mutedCls}`}>No supplier purchase bills recorded yet.</div>
        ) : (
          <div className="space-y-2.5">
            {bills.map((b) => {
              const outstanding = Math.max(0, Number(b.outstanding_amount ?? Number(b.total_amount || 0) - Number(b.paid_amount || 0)));
              return (
                <div key={b.id} className={`${cardCls} p-3.5 flex flex-wrap items-center justify-between gap-3`}>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[13px]">{b.invoice_no}</span>
                      <span className="px-2 py-0.5 rounded-full border border-current/20 text-[10.5px]">{b.vendor_name}</span>
                      {b.po_number && <span className="px-2 py-0.5 rounded border border-current/15 text-[10.5px]">PO {b.po_number}</span>}
                      <span className="px-2 py-0.5 rounded-full border border-current/20 text-[10.5px]">{b.payment_status}</span>
                    </div>
                    <div className={`text-[11px] ${mutedCls}`}>
                      {String(b.invoice_date).slice(0, 10)} · {b.purchase_category} · ITC: {b.itc_status || "Recorded"}
                      {b.attachment_url && (
                        <a href={b.attachment_url} target="_blank" rel="noreferrer" className="ml-2 underline">
                          View Bill
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right tabular-nums">
                      <div className="font-semibold">{formatINR(b.total_amount || 0)}</div>
                      <div className={`text-[10.5px] ${mutedCls}`}>Payable: {formatINR(outstanding)}</div>
                    </div>
                    {outstanding > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingBill(b);
                          setPayAmount(String(outstanding));
                        }}
                        className={AVEN_SURFACES.primaryBtn}
                      >
                        <CreditCard className="w-3.5 h-3.5" /> Pay Bill
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : payments.length === 0 ? (
        <div className={`${cardCls} p-6 text-center ${mutedCls}`}>No supplier payments recorded yet.</div>
      ) : (
        <div className="space-y-2">
          {payments.map((p) => (
            <div key={p.id} className={`${cardCls} p-3 flex flex-wrap items-center justify-between gap-2`}>
              <div>
                <div className="font-semibold">{p.vendor_name} · Bill {p.invoice_no}</div>
                <div className={mutedCls}>
                  {String(p.payment_date).slice(0, 10)} · {p.payment_mode} {p.account_name ? `(${p.account_name})` : ""} {p.transaction_ref ? `· Ref ${p.transaction_ref}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="font-semibold tabular-nums">{formatINR(p.amount || 0)}</span>
                <span className="px-2 py-0.5 rounded border border-current/20 text-[10.5px]">{p.status}</span>
                {p.status === "Posted" && (
                  <button type="button" onClick={() => void handleReversePayment(p.id)} className={AVEN_SURFACES.neutralBtn} title="Reverse supplier payment">
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {payingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Record Supplier Payment">
          <form onSubmit={handlePayBillSubmit} className={`w-full max-w-md rounded-2xl border p-4 space-y-3 shadow-2xl ${isDark ? "bg-[#121216] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"}`}>
            <h4 className="text-[14px] font-semibold">Pay Supplier Bill {payingBill.invoice_no}</h4>
            <p className={mutedCls}>{payingBill.vendor_name} · Bill Total {formatINR(payingBill.total_amount)}</p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Amount (₹)</label>
                <input type="number" step="0.01" min="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className={AVEN_SURFACES.input} required />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Payment Date</label>
                <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className={AVEN_SURFACES.input} required />
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Mode</label>
                <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className={AVEN_SURFACES.select}>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="UPI">UPI</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                </select>
              </div>
              <div>
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>Account</label>
                <select value={payAccount} onChange={(e) => setPayAccount(e.target.value)} className={AVEN_SURFACES.select}>
                  {accounts.length === 0 ? <option value="acc_bank_main">Main Bank</option> : accounts.map((a) => (
                    <option key={a.id} value={a.id} className={isDark ? "bg-[#121216]" : "bg-white"}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className={`block text-[11px] mb-1 ${mutedCls}`}>UTR / Reference</label>
                <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} className={AVEN_SURFACES.input} />
              </div>
              <div className="col-span-2">
                <input type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Notes (optional)" className={AVEN_SURFACES.input} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPayingBill(null)} className={AVEN_SURFACES.neutralBtn}>Cancel</button>
              <button type="submit" disabled={submittingPay} className={AVEN_SURFACES.primaryBtn}>
                {submittingPay ? "Recording..." : "Confirm Payment"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
