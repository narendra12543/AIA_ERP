"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardList, FileCheck2, Users, BarChart3, Plus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { Vendor } from "../lib/types";

interface ProcurementAdvancedPanelProps {
  section: "procurement" | "receiving" | "vendors" | "reports";
  isDark: boolean;
  vendors: Vendor[];
  poList: any[];
  onCreatedPoFromRfq?: (poDraft: any) => void;
}

export default function ProcurementAdvancedPanel({
  section,
  isDark,
  vendors,
  poList,
}: ProcurementAdvancedPanelProps) {
  const [loading, setLoading] = useState(true);
  const [prs, setPrs] = useState<any[]>([]);
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [rfqQuotes, setRfqQuotes] = useState<any[]>([]);
  const [grns, setGrns] = useState<any[]>([]);
  const [supplierInvoices, setSupplierInvoices] = useState<any[]>([]);
  const [returns, setReturns] = useState<any[]>([]);
  const [storeItems, setStoreItems] = useState<any[]>([]);

  // Vendor 360 state
  const [selectedVendorId, setSelectedVendorId] = useState<string>("");
  const [vendor360, setVendor360] = useState<any>(null);

  // Forms
  const [prDesc, setPrDesc] = useState("");
  const [prQty, setPrQty] = useState("1");
  const [rfqTitle, setRfqTitle] = useState("");
  const [quoteForm, setQuoteForm] = useState({ rfqId: "", vendorId: "", totalAmount: "", leadTimeDays: "7", quoteRef: "" });
  const [grnForm, setGrnForm] = useState({ poId: "", itemId: "", qty: "1", unitCost: "0", grnType: "Goods", invoiceNo: "" });
  const [invForm, setInvForm] = useState({ vendorId: "", poId: "", grnId: "", invoiceNo: "", subtotal: "", taxAmount: "" });
  const [busy, setBusy] = useState(false);

  const loadProcurement = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, sRes] = await Promise.all([
        fetch("/api/procurement", { cache: "no-store" }),
        fetch("/api/store", { cache: "no-store" }),
      ]);
      if (pRes.ok) {
        const d = await pRes.json();
        setPrs(d.prs || []);
        setRfqs(d.rfqs || []);
        setRfqQuotes(d.rfqQuotes || []);
        setGrns(d.grns || []);
        setSupplierInvoices(d.supplierInvoices || []);
        setReturns(d.returns || []);
      }
      if (sRes.ok) {
        const sd = await sRes.json();
        setStoreItems(sd.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProcurement();
  }, [loadProcurement]);

  const loadVendor360 = useCallback(async (vid: string) => {
    if (!vid) return;
    const res = await fetch(`/api/vendor-360?vendorId=${encodeURIComponent(vid)}`, { cache: "no-store" });
    if (res.ok) setVendor360(await res.json());
  }, []);

  useEffect(() => {
    if (section === "vendors" && selectedVendorId) loadVendor360(selectedVendorId);
  }, [section, selectedVendorId, loadVendor360]);

  const postAction = async (payload: any, okMsg: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/procurement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "Procurement operation failed.");
        return false;
      }
      toast.success(okMsg);
      await loadProcurement();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const cardCls = `rounded-[8px] border p-3.5 space-y-2.5 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  if (loading && prs.length === 0 && grns.length === 0) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading procurement records...
      </div>
    );
  }

  if (section === "procurement") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await postAction({ action: "create_pr", submit: true, items: [{ description: prDesc, qty: Number(prQty || 1) }] }, "Purchase Requisition created.")) {
                setPrDesc("");
              }
            }}
            className={cardCls}
          >
            <div className="flex items-center gap-2 font-semibold text-[13.5px]">
              <ClipboardList className="w-4 h-4" />
              New Purchase Requisition (PR)
            </div>
            <div className="flex gap-2">
              <input
                required
                placeholder="Material / specification..."
                value={prDesc}
                onChange={(e) => setPrDesc(e.target.value)}
                className={`${inputCls} flex-1`}
              />
              <input
                type="number"
                placeholder="Qty"
                value={prQty}
                onChange={(e) => setPrQty(e.target.value)}
                className={`${inputCls} w-20`}
              />
              <button
                type="submit"
                disabled={busy}
                className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
              >
                <Plus className="w-3.5 h-3.5 inline mr-1" />
                Create PR
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {prs.map((pr) => (
                <div key={pr.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-semibold">{pr.pr_number}</span> · {pr.items?.[0]?.description || "Items"} ({pr.items?.[0]?.qty || 0})
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] px-2 py-0.5 rounded border border-black/15 dark:border-white/15">{pr.status}</span>
                    {pr.status === "Pending Approval" && (
                      <button type="button" disabled={busy} onClick={() => postAction({ action: "approve_pr", id: pr.id }, `${pr.pr_number} approved.`)} className="text-[11px] px-2 py-0.5 rounded border border-current/25 font-medium cursor-pointer">
                        Approve PR
                      </button>
                    )}
                    {pr.status === "Approved" && vendors[0]?.id && (
                      <button type="button" disabled={busy} onClick={() => postAction({ action: "convert_to_po", prId: pr.id, vendorId: vendors[0].id, vendorName: vendors[0].name }, `PO draft created from ${pr.pr_number} (Pending Admin Approval).`)} className="text-[11px] px-2 py-0.5 rounded border border-current/25 font-medium cursor-pointer">
                        Convert to PO
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </form>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await postAction({ action: "create_rfq", title: rfqTitle, items: [{ description: rfqTitle, qty: 1 }] }, "RFQ created.")) {
                setRfqTitle("");
              }
            }}
            className={cardCls}
          >
            <div className="font-semibold text-[13.5px]">Request for Quotation (RFQ) & Supplier Quotes</div>
            <div className="flex gap-2">
              <input
                required
                placeholder="RFQ title / scope..."
                value={rfqTitle}
                onChange={(e) => setRfqTitle(e.target.value)}
                className={`${inputCls} flex-1`}
              />
              <button
                type="submit"
                disabled={busy}
                className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
              >
                New RFQ
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <select value={quoteForm.rfqId} onChange={(e) => setQuoteForm({ ...quoteForm, rfqId: e.target.value })} className={inputCls}>
                <option value="">Select RFQ...</option>
                {rfqs.map((r) => (
                  <option key={r.id} value={r.id}>{r.rfq_number}</option>
                ))}
              </select>
              <select value={quoteForm.vendorId} onChange={(e) => setQuoteForm({ ...quoteForm, vendorId: e.target.value })} className={inputCls}>
                <option value="">Vendor...</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
              <input
                type="number"
                placeholder="Total ₹"
                value={quoteForm.totalAmount}
                onChange={(e) => setQuoteForm({ ...quoteForm, totalAmount: e.target.value })}
                className={inputCls}
              />
              <button
                type="button"
                disabled={busy || !quoteForm.rfqId || !quoteForm.vendorId}
                onClick={() => {
                  const v = vendors.find((x) => x.id === quoteForm.vendorId);
                  postAction(
                    {
                      action: "add_rfq_quote",
                      rfqId: quoteForm.rfqId,
                      vendorId: quoteForm.vendorId,
                      vendorName: v?.name || "Vendor",
                      totalAmount: Number(quoteForm.totalAmount || 0),
                      leadTimeDays: Number(quoteForm.leadTimeDays || 7),
                    },
                    "Supplier quote logged for comparison."
                  );
                }}
                className={`h-8 px-2.5 rounded-[8px] text-[12px] font-medium border ${isDark ? "border-white/20" : "border-black/20"}`}
              >
                Log Quote
              </button>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {rfqQuotes.map((q) => (
                <div key={q.id} className="p-2 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between items-center gap-2">
                  <div className="truncate">
                    <strong>{q.vendor_name}</strong> · ₹{Number(q.total_amount).toLocaleString("en-IN")} · {q.lead_time_days}d
                  </div>
                  {q.is_selected ? (
                    <span className="text-[11px] font-semibold">Selected</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        postAction(
                          { action: "select_rfq_quote", rfqId: q.rfq_id, quoteId: q.id, selectionReason: "Best commercial & lead time score" },
                          "Supplier quote selected."
                        )
                      }
                      className="text-[11px] px-2 py-0.5 rounded border border-black/20 dark:border-white/20"
                    >
                      Select Winner
                    </button>
                  )}
                  {Boolean(q.is_selected) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => postAction({ action: "convert_to_po", rfqId: q.rfq_id, vendorId: q.vendor_id, vendorName: q.vendor_name }, `PO submitted for Admin Approval from ${q.vendor_name} quote.`)}
                      className="text-[11px] px-2 py-0.5 rounded border border-current/25 font-medium cursor-pointer"
                    >
                      1-Click PO
                    </button>
                  )}
                </div>
              ))}
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (section === "receiving") {
    const approvedPos = poList.filter((p) => p.approval_status === "Approved");
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const po = approvedPos.find((x) => x.id === grnForm.poId);
            await postAction(
              {
                action: "create_grn",
                poId: po?.id || null,
                poNumber: po?.po_number || "",
                vendorId: po?.vendor_id || null,
                vendorName: po?.vendor_name || "",
                grnType: grnForm.grnType,
                invoiceNo: grnForm.invoiceNo,
                items: grnForm.itemId ? [{ itemId: grnForm.itemId, acceptedQty: Number(grnForm.qty || 1), unitCost: Number(grnForm.unitCost || 0) }] : [],
              },
              "GRN / Acceptance recorded."
            );
          }}
          className={cardCls}
        >
          <div className="flex items-center gap-2 font-semibold text-[13.5px]">
            <FileCheck2 className="w-4 h-4" />
            Goods Receipt (GRN) & Service Acceptance
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={grnForm.poId} onChange={(e) => setGrnForm({ ...grnForm, poId: e.target.value })} className={inputCls}>
              <option value="">Select Approved PO...</option>
              {approvedPos.map((p) => (
                <option key={p.id} value={p.id}>{p.po_number} — {p.vendor_name}</option>
              ))}
            </select>
            <select value={grnForm.grnType} onChange={(e) => setGrnForm({ ...grnForm, grnType: e.target.value })} className={inputCls}>
              <option value="Goods">Goods Receipt (Posts Stock)</option>
              <option value="Service Acceptance">Service Acceptance Certificate</option>
            </select>
            <select value={grnForm.itemId} onChange={(e) => setGrnForm({ ...grnForm, itemId: e.target.value })} className={inputCls}>
              <option value="">Store SKU (optional for service)...</option>
              {storeItems.map((it) => (
                <option key={it.id} value={it.id}>{it.sku} — {it.name}</option>
              ))}
            </select>
            <input type="number" step="0.001" placeholder="Accepted Qty" value={grnForm.qty} onChange={(e) => setGrnForm({ ...grnForm, qty: e.target.value })} className={inputCls} />
          </div>
          <button type="submit" disabled={busy} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
            Record GRN & Post Store Stock
          </button>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {grns.map((g) => (
              <div key={g.id} className="p-2 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
                <span><strong>{g.grn_number}</strong> · {g.po_number || g.grn_type}</span>
                <span>{g.stock_posted ? "Stock Posted" : g.status}</span>
              </div>
            ))}
          </div>
        </form>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const v = vendors.find((x) => x.id === invForm.vendorId);
            await postAction(
              {
                action: "create_supplier_invoice",
                vendorId: invForm.vendorId,
                vendorName: v?.name || "",
                poId: invForm.poId || null,
                grnId: invForm.grnId || null,
                invoiceNo: invForm.invoiceNo,
                subtotal: Number(invForm.subtotal || 0),
                taxAmount: Number(invForm.taxAmount || 0),
              },
              "Supplier invoice matched & saved."
            );
          }}
          className={cardCls}
        >
          <div className="font-semibold text-[13.5px]">Supplier Invoice & 3-Way Match</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select required value={invForm.vendorId} onChange={(e) => setInvForm({ ...invForm, vendorId: e.target.value })} className={inputCls}>
              <option value="">Vendor...</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <input required placeholder="Supplier Invoice No" value={invForm.invoiceNo} onChange={(e) => setInvForm({ ...invForm, invoiceNo: e.target.value })} className={inputCls} />
            <select value={invForm.poId} onChange={(e) => setInvForm({ ...invForm, poId: e.target.value })} className={inputCls}>
              <option value="">Match PO...</option>
              {approvedPos.map((p) => <option key={p.id} value={p.id}>{p.po_number} (₹{Number(p.total).toFixed(0)})</option>)}
            </select>
            <select value={invForm.grnId} onChange={(e) => setInvForm({ ...invForm, grnId: e.target.value })} className={inputCls}>
              <option value="">Match GRN...</option>
              {grns.map((g) => <option key={g.id} value={g.id}>{g.grn_number}</option>)}
            </select>
            <input type="number" placeholder="Subtotal ₹" value={invForm.subtotal} onChange={(e) => setInvForm({ ...invForm, subtotal: e.target.value })} className={inputCls} />
            <input type="number" placeholder="Tax ₹" value={invForm.taxAmount} onChange={(e) => setInvForm({ ...invForm, taxAmount: e.target.value })} className={inputCls} />
          </div>
          <button type="submit" disabled={busy} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
            Verify 3-Way Match & Save Invoice
          </button>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {supplierInvoices.map((inv) => (
              <div key={inv.id} className="p-2 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
                <span><strong>{inv.invoice_no}</strong> · {inv.vendor_name}</span>
                <span>{inv.three_way_match_status} · ₹{Number(inv.total_amount).toFixed(2)}</span>
              </div>
            ))}
          </div>
        </form>
      </div>
    );
  }

  if (section === "vendors") {
    return (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[14px]">
            <Users className="w-4 h-4" />
            Vendor 360 — Profile, KYC, Orders & Item Price History
          </div>
          <select value={selectedVendorId} onChange={(e) => setSelectedVendorId(e.target.value)} className={inputCls}>
            <option value="">Select Vendor for 360 View...</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
        {vendor360 ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[12px]">
            <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
              <div className="font-semibold text-[13px]">{vendor360.vendor.name}</div>
              <div>GSTIN: {vendor360.vendor.gstin || "-"}</div>
              <div>KYC Status: {vendor360.vendor.kyc_status || "Pending"}</div>
              <div>Bank Info Access: {vendor360.canViewBank ? "Authorized" : "Restricted"}</div>
            </div>
            <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
              <div className="font-semibold">POs ({vendor360.pos?.length || 0}) & GRNs ({vendor360.grns?.length || 0})</div>
              {(vendor360.pos || []).slice(0, 5).map((p: any) => (
                <div key={p.id}>{p.po_number} · {p.approval_status} · ₹{Number(p.total || 0).toFixed(0)}</div>
              ))}
            </div>
            <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 space-y-1">
              <div className="font-semibold">Item Price History</div>
              {(vendor360.priceHistory || []).slice(0, 5).map((ph: any, idx: number) => (
                <div key={idx} className="truncate">{ph.description}: ₹{ph.unit_price} ({ph.po_number})</div>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-[12.5px] opacity-65 py-4">Choose a vendor above to inspect contacts, bank visibility, GRNs, invoices, and item price history.</div>
        )}
      </div>
    );
  }

  return (
    <div className={cardCls}>
      <div className="flex items-center gap-2 font-semibold text-[14px]">
        <BarChart3 className="w-4 h-4" />
        Procurement Summary
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
        <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[18px] font-semibold">{prs.length}</div>
          <div className="text-[11px] opacity-65">Requisitions</div>
        </div>
        <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[18px] font-semibold">{rfqs.length}</div>
          <div className="text-[11px] opacity-65">RFQs</div>
        </div>
        <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[18px] font-semibold">{poList.length}</div>
          <div className="text-[11px] opacity-65">Purchase Orders</div>
        </div>
        <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[18px] font-semibold">{grns.length}</div>
          <div className="text-[11px] opacity-65">GRNs / SACs</div>
        </div>
        <div className="p-3 rounded-[10px] border border-black/10 dark:border-white/10">
          <div className="text-[18px] font-semibold">{returns.length}</div>
          <div className="text-[11px] opacity-65">Returns / Debit Notes</div>
        </div>
      </div>
    </div>
  );
}
