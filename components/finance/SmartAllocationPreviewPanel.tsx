"use client";

import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";

interface SmartAllocationPreviewPanelProps {
  orderId: string;
  amount: string;
  isDark: boolean;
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
  return Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Strictly read-only/preview FIFO allocation suggestion panel inside Record Payment modal.
 * Never mutates payment save/reversal logic and never triggers Workspace Restore dirty flags.
 */
export default function SmartAllocationPreviewPanel({
  orderId,
  amount,
  isDark,
}: SmartAllocationPreviewPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!expanded || !orderId) return;
    const amtNum = Number(amount || 0);
    if (!Number.isFinite(amtNum) || amtNum <= 0) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    fetch(`/api/finance/insights?type=allocation_preview&orderId=${encodeURIComponent(orderId)}&amount=${encodeURIComponent(String(amtNum))}`, {
      cache: "no-store",
      headers: getTabHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (active) setData(j); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [expanded, orderId, amount]);

  if (!orderId) return null;

  return (
    <div className={`mt-2 rounded border ${isDark ? "border-zinc-800 bg-zinc-900/50" : "border-[#D5DAE0] bg-[#F8FAFC]"}`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11.5px] font-medium"
      >
        <span className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" />
          FIFO Invoice Allocation Preview (Advisory)
        </span>
        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {expanded && (
        <div className="border-t px-2.5 py-2 text-[11px] space-y-1.5 border-inherit">
          {loading && <div className="text-zinc-500">Calculating suggestion...</div>}
          {!loading && (!data || (data.lines || []).length === 0) && (
            <div className="text-zinc-500">No open finalized invoices for this order. Receipt will be recorded as on-account / advance.</div>
          )}
          {!loading && data && (data.lines || []).length > 0 && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="text-left text-[10px] uppercase text-zinc-500 border-b border-inherit">
                      <th className="py-1 pr-2">Invoice</th>
                      <th className="py-1 pr-2 text-right">Due Before</th>
                      <th className="py-1 pr-2 text-right">Suggested</th>
                      <th className="py-1 text-right">Remaining</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lines.map((l: any) => (
                      <tr key={l.invoiceId} className="border-b border-inherit/50">
                        <td className="py-1 pr-2 font-medium">{l.invoiceNo}</td>
                        <td className="py-1 pr-2 text-right tabular-nums">₹{fmt(l.outstandingBefore)}</td>
                        <td className="py-1 pr-2 text-right font-semibold tabular-nums">₹{fmt(l.suggestedAmount)}</td>
                        <td className="py-1 text-right tabular-nums">₹{fmt(l.remainingAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between pt-1 text-[10.5px] font-medium">
                <span>Suggested Allocated: ₹{fmt(data.totalAllocated)}</span>
                <span>Unallocated Balance: ₹{fmt(data.unallocatedBalance)}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
