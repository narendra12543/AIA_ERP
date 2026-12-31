"use client";

import React, { useEffect, useState } from "react";
import { X, RefreshCw, AlertTriangle, TrendingUp, CheckCircle2, CalendarDays, Layers } from "lucide-react";

export type InsightsTab = "ageing" | "attention" | "cashflow" | "monthend" | "milestones";

interface FinanceInsightsHubProps {
  open: boolean;
  initialTab?: InsightsTab;
  fy?: string;
  isDark: boolean;
  defaultOrderTotal?: number;
  defaultReceived?: number;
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

export default function FinanceInsightsHub({
  open,
  initialTab = "ageing",
  fy = "ALL",
  isDark,
  defaultOrderTotal = 590000,
  defaultReceived = 0,
  onClose,
}: FinanceInsightsHubProps) {
  const [tab, setTab] = useState<InsightsTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [cfDays, setCfDays] = useState(30);
  const [msPreset, setMsPreset] = useState("50_40_10");
  const [msTotal, setMsTotal] = useState(String(defaultOrderTotal));
  const [msRecv, setMsRecv] = useState(String(defaultReceived));

  useEffect(() => { setTab(initialTab); }, [initialTab, open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    let qs = "";
    if (tab === "ageing") qs = `type=ageing&fy=${encodeURIComponent(fy)}`;
    else if (tab === "attention") qs = `type=attention&fy=${encodeURIComponent(fy)}`;
    else if (tab === "cashflow") qs = `type=cashflow&days=${cfDays}`;
    else if (tab === "monthend") qs = `type=monthend`;
    else qs = `type=milestones_preview&orderTotal=${encodeURIComponent(msTotal || "0")}&received=${encodeURIComponent(msRecv || "0")}&preset=${encodeURIComponent(msPreset)}`;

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
  }, [open, tab, fy, cfDays, msPreset, msTotal, msRecv]);

  if (!open) return null;

  const panelBg = isDark ? "bg-[#111316] text-zinc-100 border-zinc-800" : "bg-white text-[#17191C] border-[#AAB1BA]";
  const cardBg = isDark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#F4F6F8] border-[#D5DAE0]";
  const muted = isDark ? "text-zinc-400" : "text-[#62676D]";

  const tabs: Array<{ id: InsightsTab; label: string; icon: any }> = [
    { id: "ageing", label: "Ageing", icon: CalendarDays },
    { id: "attention", label: "Needs Attention", icon: AlertTriangle },
    { id: "cashflow", label: "Cash Flow", icon: TrendingUp },
    { id: "monthend", label: "Month-End", icon: CheckCircle2 },
    { id: "milestones", label: "Milestones", icon: Layers },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2 sm:p-4" onClick={onClose}>
      <div
        className={`flex max-h-[90vh] w-full max-w-[960px] flex-col rounded-lg border shadow-2xl ${panelBg}`}
        onClick={(e) => e.stopPropagation()}
        data-testid="finance-insights-hub"
      >
        <div className={`flex items-center justify-between border-b px-3 py-2 ${isDark ? "border-zinc-800" : "border-[#D5DAE0]"}`}>
          <div className="text-[14px] font-semibold">aFinance Insights &amp; Controls (Read-Only)</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Insights"
            className={`flex h-7 w-7 items-center justify-center rounded border ${isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-[#CBD2D9] hover:bg-zinc-100"}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className={`flex gap-1 overflow-x-auto border-b px-3 py-1.5 ${isDark ? "border-zinc-800" : "border-[#D5DAE0]"}`}>
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1 text-[11.5px] font-medium h-[30px] ${
                  active ? (isDark ? "bg-white text-black" : "bg-[#080808] text-white") : `${muted} hover:bg-zinc-200/50`
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-3 text-[12px] space-y-3">
          {loading && (
            <div className={`flex items-center justify-center gap-2 py-8 ${muted}`}>
              <RefreshCw className="h-4 w-4 animate-spin" /> Loading...
            </div>
          )}
          {error && <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-700">{error}</div>}

          {!loading && !error && data && tab === "ageing" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[["Customer Receivable Ageing", data.receivable], ["Supplier Payable Ageing", data.payable]].map(([title, block]: any) => (
                <div key={title} className={`rounded border p-2.5 ${cardBg}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-[12.5px]">{title}</span>
                    <span className="font-bold tabular-nums">₹{fmt(block?.total)}</span>
                  </div>
                  <div className="space-y-1">
                    {Object.entries(block?.buckets || {}).map(([bucket, val]) => (
                      <div key={bucket} className="flex justify-between text-[11.5px] border-b border-dashed border-zinc-300/60 pb-0.5">
                        <span className={muted}>{bucket}</span>
                        <span className="font-medium tabular-nums">₹{fmt(val)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!loading && !error && data && tab === "attention" && (
            <div className="space-y-2">
              <div className="flex gap-2 text-[11px]">
                <span className={`rounded border px-2 py-0.5 ${cardBg}`}>Total: <b>{data.totalCount}</b></span>
                <span className="rounded bg-red-100 text-red-700 px-2 py-0.5">High: <b>{data.highCount}</b></span>
                <span className="rounded bg-amber-100 text-amber-800 px-2 py-0.5">Medium: <b>{data.mediumCount}</b></span>
              </div>
              {(data.exceptions || []).length === 0 ? (
                <div className={`py-6 text-center ${muted}`}>No financial exceptions detected.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px] border-collapse">
                    <thead>
                      <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                        <th className="py-1.5 pr-2">Issue</th>
                        <th className="py-1.5 pr-2">Ref</th>
                        <th className="py-1.5 pr-2">Reason</th>
                        <th className="py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.exceptions || []).map((ex: any, i: number) => (
                        <tr key={`${ex.reference}-${i}`} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                          <td className="py-1.5 pr-2 font-medium">{ex.issue}</td>
                          <td className={`py-1.5 pr-2 ${muted}`}>{ex.reference}</td>
                          <td className={`py-1.5 pr-2 ${muted}`}>{ex.reason}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">₹{fmt(ex.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {!loading && !error && data && tab === "cashflow" && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1">
                {[7, 15, 30, 60, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCfDays(d)}
                    className={`rounded border px-2.5 h-[28px] text-[11px] font-medium ${cfDays === d ? (isDark ? "bg-white text-black border-white" : "bg-[#080808] text-white border-[#080808]") : cardBg}`}
                  >
                    {d} days
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  ["Opening Balance", `₹${fmt(data.openingBalance)}`],
                  ["Expected Collections", `₹${fmt(data.expectedCustomerCollections)}`],
                  ["Upcoming Supplier Pay.", `₹${fmt(data.upcomingSupplierPayments)}`],
                  ["Approved Reimbursements", `₹${fmt(data.approvedReimbursements)}`],
                  ["Confirmed Future Inflow", `₹${fmt(data.confirmedIncomingPayments)}`],
                  ["Projected Closing", `₹${fmt(data.projectedClosingBalance)}`],
                ].map(([l, v]) => (
                  <div key={l} className={`rounded border px-2.5 py-2 ${cardBg}`}>
                    <div className={`text-[10px] uppercase tracking-wide ${muted}`}>{l}</div>
                    <div className="mt-0.5 text-[13px] font-semibold tabular-nums">{v}</div>
                  </div>
                ))}
              </div>
              <div className={`text-[10.5px] ${muted}`}>{data.note}</div>
            </div>
          )}

          {!loading && !error && data && tab === "monthend" && (
            <div className="space-y-2">
              <div className="flex gap-2 text-[11px]">
                <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5">Passed: <b>{data.passedCount}</b></span>
                <span className="rounded bg-amber-100 text-amber-800 px-2 py-0.5">Review: <b>{data.reviewCount}</b></span>
                <span className={`rounded border px-2 py-0.5 ${cardBg}`}>N/A: <b>{data.unavailableCount}</b></span>
              </div>
              <div className="space-y-1.5">
                {(data.items || []).map((item: any) => (
                  <div key={item.key} className={`rounded border px-2.5 py-2 flex items-center justify-between gap-2 ${cardBg}`}>
                    <div>
                      <div className="font-medium">{item.label}</div>
                      <div className={`text-[11px] ${muted}`}>{item.detail}</div>
                    </div>
                    <span className={`shrink-0 rounded px-2 py-0.5 text-[10.5px] font-semibold ${
                      item.status === "Passed" ? "bg-emerald-100 text-emerald-800" : item.status === "Review" ? "bg-amber-100 text-amber-800" : "bg-zinc-200 text-zinc-700"
                    }`}>
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!loading && !error && data && tab === "milestones" && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 items-end">
                <label className="text-[11px]">
                  <span className={`block mb-0.5 ${muted}`}>Preset</span>
                  <select value={msPreset} onChange={(e) => setMsPreset(e.target.value)} className={`h-[30px] rounded border px-2 text-[11.5px] ${isDark ? "bg-zinc-900 border-zinc-700" : "bg-white border-[#AAB1BA]"}`}>
                    <option value="100_advance">100% Advance</option>
                    <option value="50_50">50 / 50</option>
                    <option value="50_40_10">50 / 40 / 10</option>
                    <option value="60_30_10">60 / 30 / 10</option>
                    <option value="40_40_20">40 / 40 / 20</option>
                  </select>
                </label>
                <label className="text-[11px]">
                  <span className={`block mb-0.5 ${muted}`}>Order Total (₹)</span>
                  <input type="number" value={msTotal} onChange={(e) => setMsTotal(e.target.value)} className={`h-[30px] w-36 rounded border px-2 text-[11.5px] tabular-nums ${isDark ? "bg-zinc-900 border-zinc-700" : "bg-white border-[#AAB1BA]"}`} />
                </label>
                <label className="text-[11px]">
                  <span className={`block mb-0.5 ${muted}`}>Received (₹)</span>
                  <input type="number" value={msRecv} onChange={(e) => setMsRecv(e.target.value)} className={`h-[30px] w-36 rounded border px-2 text-[11.5px] tabular-nums ${isDark ? "bg-zinc-900 border-zinc-700" : "bg-white border-[#AAB1BA]"}`} />
                </label>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] border-collapse">
                  <thead>
                    <tr className={`border-b text-left ${isDark ? "border-zinc-800 text-zinc-400" : "border-[#D5DAE0] text-[#62676D]"}`}>
                      <th className="py-1.5 pr-2">Stage</th>
                      <th className="py-1.5 pr-2 text-right">%</th>
                      <th className="py-1.5 pr-2 text-right">Expected</th>
                      <th className="py-1.5 pr-2 text-right">Applied</th>
                      <th className="py-1.5 pr-2 text-right">Pending</th>
                      <th className="py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.stages || []).map((st: any) => (
                      <tr key={st.stage} className={`border-b ${isDark ? "border-zinc-800/70" : "border-zinc-200"}`}>
                        <td className="py-1.5 pr-2 font-medium">{st.stage}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{st.percentage}%</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(st.expectedAmount)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(st.appliedAmount)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">₹{fmt(st.pendingAmount)}</td>
                        <td className="py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${st.status === "Paid" ? "bg-emerald-100 text-emerald-800" : st.status === "Overdue" ? "bg-red-100 text-red-700" : "bg-zinc-200 text-zinc-700"}`}>{st.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={`text-[10.5px] ${muted}`}>Advisory preview only — does not block invoicing, dispatch or production. Durable schedule table proposed in migration 034.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
