"use client";

import React, { useEffect, useState } from "react";
import { X, RefreshCw, FileText, Clock, Building2, User as UserIcon } from "lucide-react";

interface CustomerSupplier360DrawerProps {
  open: boolean;
  mode: "customer" | "supplier" | "timeline";
  entityKey: string;
  fy?: string;
  isDark: boolean;
  onClose: () => void;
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

function fmt(n: unknown): string {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return "0.00";
  return num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function CustomerSupplier360Drawer({
  open,
  mode,
  entityKey,
  fy = "ALL",
  isDark,
  onClose,
}: CustomerSupplier360DrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [subTab, setSubTab] = useState<"overview" | "invoices" | "payments">("overview");

  useEffect(() => {
    if (!open || !entityKey) return;
    let active = true;
    setLoading(true);
    setError(null);
    setSubTab("overview");
    const qs =
      mode === "customer"
        ? `type=customer360&client=${encodeURIComponent(entityKey)}&fy=${encodeURIComponent(fy)}`
        : mode === "supplier"
        ? `type=supplier360&vendor=${encodeURIComponent(entityKey)}&fy=${encodeURIComponent(fy)}`
        : `type=timeline&orderId=${encodeURIComponent(entityKey)}`;
    fetch(`/api/finance/insights?${qs}`, { cache: "no-store", headers: getTabHeaders() })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j;
      })
      .then((j) => { if (active) setData(j); })
      .catch((e) => { if (active) setError(String(e?.message || "Failed to load.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, mode, entityKey, fy]);

  if (!open) return null;

  const panelBg = isDark ? "bg-[#111316] text-zinc-100 border-zinc-800" : "bg-white text-[#17191C] border-[#AAB1BA]";
  const cardBg = isDark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#F4F6F8] border-[#D5DAE0]";
  const muted = isDark ? "text-zinc-400" : "text-[#62676D]";
  const s = data?.summary || {};

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45" onClick={onClose}>
      <div
        className={`relative flex h-full w-full max-w-[640px] flex-col border-l shadow-2xl ${panelBg}`}
        onClick={(e) => e.stopPropagation()}
        data-testid="finance-360-drawer"
      >
        <div className={`flex items-center justify-between border-b px-3 py-2.5 ${isDark ? "border-zinc-800" : "border-[#D5DAE0]"}`}>
          <div className="flex items-center gap-2 min-w-0">
            {mode === "customer" ? <UserIcon className="h-4 w-4 shrink-0" /> : mode === "supplier" ? <Building2 className="h-4 w-4 shrink-0" /> : <Clock className="h-4 w-4 shrink-0" />}
            <div className="min-w-0">
              <div className="truncate text-[14px] font-semibold leading-tight">
                {mode === "customer" ? "Customer Financial 360" : mode === "supplier" ? "Supplier Financial 360" : "Order Financial Timeline"}
              </div>
              <div className={`truncate text-[11px] ${muted}`}>{entityKey}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className={`flex h-7 w-7 items-center justify-center rounded border ${isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-[#CBD2D9] hover:bg-zinc-100"}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[12px]">
          {loading && (
            <div className={`flex items-center gap-2 py-8 justify-center ${muted}`}>
              <RefreshCw className="h-4 w-4 animate-spin" /> Loading read-only snapshot...
            </div>
          )}
          {error && (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-700 text-[12px]">{error}</div>
          )}

          {!loading && !error && data && mode === "customer" && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  ["Order Basic", `₹${fmt(s.orderBasic)}`],
                  ["Order GST", `₹${fmt(s.orderGst)}`],
                  ["Order Total", `₹${fmt(s.orderTotal)}`],
                  ["Billed Basic", `₹${fmt(s.billedBasic)}`],
                  ["Unbilled Basic", `₹${fmt(s.unbilledBasic)}`],
                  ["Total Billed", `₹${fmt(s.totalBilled)}`],
                  ["Cash Received", `₹${fmt(s.cashReceived)}`],
                  ["Allocated", `₹${fmt(s.allocatedAmount)}`],
                  ["Unallocated Adv.", `₹${fmt(s.unallocatedAdvance)}`],
                  ["Invoice Due", `₹${fmt(s.invoiceDue)}`],
                  ["Order Balance", `₹${fmt(s.orderBalance)}`],
                  ["Overdue", `₹${fmt(s.overdueAmount)}`],
                ].map(([label, val]) => (
                  <div key={label} className={`rounded border px-2.5 py-2 ${cardBg}`}>
                    <div className={`text-[10px] uppercase tracking-wide ${muted}`}>{label}</div>
                    <div className="mt-0.5 text-[13px] font-semibold tabular-nums">{val}</div>
                  </div>
                ))}
              </div>
              <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]`}>
                <div className={`rounded border px-2 py-1.5 ${cardBg}`}><span className={muted}>TDS:</span> <span className="font-semibold tabular-nums">₹{fmt(s.tds)}</span></div>
                <div className={`rounded border px-2 py-1.5 ${cardBg}`}><span className={muted}>Retention:</span> <span className="font-semibold tabular-nums">₹{fmt(s.retention)}</span></div>
                <div className={`rounded border px-2 py-1.5 ${cardBg}`}><span className={muted}>Credit Notes:</span> <span className="font-semibold tabular-nums">₹{fmt(s.creditNotes)}</span></div>
                <div className={`rounded border px-2 py-1.5 ${cardBg}`}><span className={muted}>Avg Delay:</span> <span className="font-semibold tabular-nums">{s.avgPaymentDelayDays != null ? `${s.avgPaymentDelayDays}d` : "N/A"}</span></div>
              </div>

              <div className={`flex gap-1 border-b pb-1.5 ${isDark ? "border-zinc-800" : "border-[#D5DAE0]"}`}>
                {(["overview", "invoices", "payments"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setSubTab(t)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium ${subTab === t ? (isDark ? "bg-white text-black" : "bg-[#080808] text-white") : `${muted} hover:bg-zinc-200/50`}`}
                  >
                    {t === "overview" ? `Orders (${(data.orders || []).length})` : t === "invoices" ? `Invoices (${(data.invoices || []).length})` : `Receipts (${(data.payments || []).length})`}
                  </button>
                ))}
              </div>

              {subTab === "overview" && (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px] border-collapse">
                    <thead>
                      <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                        <th className="py-1.5 pr-2">Order</th>
                        <th className="py-1.5 pr-2">Date</th>
                        <th className="py-1.5 pr-2 text-right">Basic</th>
                        <th className="py-1.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.orders || []).map((o: any) => (
                        <tr key={o.id} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                          <td className="py-1.5 pr-2 font-medium">{o.orderNo}</td>
                          <td className={`py-1.5 pr-2 ${muted}`}>{o.orderDate || "-"}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(o.basicValue)}</td>
                          <td className="py-1.5 text-right font-medium tabular-nums">₹{fmt(o.totalOrderValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {subTab === "invoices" && (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px] border-collapse">
                    <thead>
                      <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                        <th className="py-1.5 pr-2">Invoice</th>
                        <th className="py-1.5 pr-2">Type</th>
                        <th className="py-1.5 pr-2 text-right">Total</th>
                        <th className="py-1.5 text-right">Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.invoices || []).map((inv: any) => (
                        <tr key={inv.id} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                          <td className="py-1.5 pr-2 font-medium">{inv.invoiceNo}</td>
                          <td className={`py-1.5 pr-2 ${muted}`}>{inv.invoiceType}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(inv.totalAmount)}</td>
                          <td className={`py-1.5 text-right tabular-nums ${inv.isOverdue ? "text-red-600 font-semibold" : ""}`}>₹{fmt(inv.dueAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {subTab === "payments" && (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px] border-collapse">
                    <thead>
                      <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                        <th className="py-1.5 pr-2">Date</th>
                        <th className="py-1.5 pr-2">Ref / Mode</th>
                        <th className="py-1.5 pr-2">Status</th>
                        <th className="py-1.5 text-right">Effective</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.payments || []).map((p: any) => (
                        <tr key={p.id} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                          <td className={`py-1.5 pr-2 ${muted}`}>{p.paymentDate || "-"}</td>
                          <td className="py-1.5 pr-2">{p.transactionRef || p.paymentMode || "-"}</td>
                          <td className="py-1.5 pr-2"><span className={`rounded px-1.5 py-0.5 text-[10px] ${p.status === "Reversed" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>{p.status}</span></td>
                          <td className="py-1.5 text-right font-medium tabular-nums">₹{fmt(p.effectiveAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {!loading && !error && data && mode === "supplier" && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  ["Ordered Value (PO)", `₹${fmt(s.orderedValue)}`],
                  ["Goods Received (GRN)", `₹${fmt(s.goodsReceivedValue)}`],
                  ["Purchase Bills", `₹${fmt(s.actualPurchaseValue)}`],
                  ["Input GST", `₹${fmt(s.inputGst)}`],
                  ["Payments Made", `₹${fmt(s.paymentsMade)}`],
                  ["Outstanding", `₹${fmt(s.outstandingAmount)}`],
                  ["Advance Paid", `₹${fmt(s.advancePaid)}`],
                  ["Dr/Cr Adjustments", `₹${fmt(s.debitCreditAdjustments)}`],
                ].map(([label, val]) => (
                  <div key={label} className={`rounded border px-2.5 py-2 ${cardBg}`}>
                    <div className={`text-[10px] uppercase tracking-wide ${muted}`}>{label}</div>
                    <div className="mt-0.5 text-[13px] font-semibold tabular-nums">{val}</div>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] border-collapse">
                  <thead>
                    <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                      <th className="py-1.5 pr-2">Bill No</th>
                      <th className="py-1.5 pr-2">Date</th>
                      <th className="py-1.5 pr-2 text-right">Total</th>
                      <th className="py-1.5 text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.bills || []).map((b: any) => (
                      <tr key={b.id} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                        <td className="py-1.5 pr-2 font-medium">{b.invoiceNo}</td>
                        <td className={`py-1.5 pr-2 ${muted}`}>{b.invoiceDate || "-"}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(b.totalAmount)}</td>
                        <td className="py-1.5 text-right tabular-nums">₹{fmt(b.outstanding)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!loading && !error && data && mode === "timeline" && (
            <div className="space-y-2">
              {data.order && (
                <div className={`rounded border px-2.5 py-2 flex items-center justify-between ${cardBg}`}>
                  <div>
                    <div className="font-semibold">{data.order.orderNo}</div>
                    <div className={`text-[11px] ${muted}`}>{data.order.clientName}</div>
                  </div>
                  <div className="text-[13px] font-semibold tabular-nums">₹{fmt(data.order.totalOrderValue)}</div>
                </div>
              )}
              {(data.events || []).length === 0 ? (
                <div className={`py-6 text-center ${muted}`}>No timeline events found.</div>
              ) : (
                <div className="space-y-1.5">
                  {(data.events || []).map((ev: any, idx: number) => (
                    <div key={`${ev.reference}-${idx}`} className={`rounded border px-2.5 py-2 flex items-start justify-between gap-2 ${cardBg}`}>
                      <div className="flex items-start gap-2 min-w-0">
                        <FileText className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${muted}`} />
                        <div className="min-w-0">
                          <div className="font-medium leading-tight">{ev.event}</div>
                          <div className={`text-[10.5px] ${muted}`}>{ev.date || "Undated"} &middot; {ev.reference} &middot; {ev.status}</div>
                        </div>
                      </div>
                      {ev.amount != null && <div className="shrink-0 font-semibold tabular-nums">₹{fmt(ev.amount)}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
