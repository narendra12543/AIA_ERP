"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, RefreshCw, ShieldAlert } from "lucide-react";
import { notify } from "../lib/notify";
import { formatINR } from "../lib/format";

interface GstCompliancePanelProps {
  isDark: boolean;
  fy?: string;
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

export default function GstCompliancePanel({ isDark, fy = "ALL" }: GstCompliancePanelProps) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<"gstr3b" | "gstr1" | "gstr2b" | "exceptions">("gstr3b");
  const [g2bPeriod, setG2bPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [filterMonth, setFilterMonth] = useState("");
  const [g2bCsv, setG2bCsv] = useState("");
  const [showImport2b, setShowImport2b] = useState(false);

  const loadGst = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ fy });
      if (filterMonth) qs.set("month", filterMonth);
      const res = await fetch(`/api/finance/gst?${qs.toString()}`, { cache: "no-store", headers: getTabHeaders() });
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [fy, filterMonth]);

  useEffect(() => {
    void loadGst();
  }, [loadGst]);

  const cardCls = `rounded-[12px] border p-3.5 ${
    isDark ? "bg-[#141418] border-white/12 text-white" : "bg-white border-black/10 text-[#080808]"
  }`;

  const handleImport2b = async () => {
    const lines = g2bCsv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      notify.error("Paste GSTR-2B CSV rows (Header: GSTIN,Supplier,InvoiceNo,InvoiceDate,Taxable,IGST,CGST,SGST).");
      return;
    }
    const rows = lines.slice(1).map((line) => {
      const [supplier_gstin, supplier_name, invoice_no, invoice_date, taxable_value, igst_amount, cgst_amount, sgst_amount] = line.split(",").map((c) => c.trim());
      return { supplier_gstin, supplier_name, invoice_no, invoice_date, taxable_value, igst_amount, cgst_amount, sgst_amount };
    });
    const res = await fetch("/api/finance/gst", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({ action: "import_gstr2b", return_period: g2bPeriod, fy_code: fy, rows }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      notify.success(`GSTR-2B imported: ${d.matchedCount}/${d.imported} bills matched.`);
      setShowImport2b(false);
      setG2bCsv("");
      await loadGst();
    } else {
      notify.error(d.error || "Failed to import GSTR-2B.");
    }
  };

  return (
    <div className="space-y-3" data-testid="gst-compliance-panel">
      <div className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
        <div>
          <div className="font-semibold text-[14px]">GST Working Registers — GSTR-1, GSTR-3B Offset & GSTR-2B Reconciliation</div>
          <p className="text-[11px] opacity-65 mt-0.5">{data?.disclaimer || "Accounts/CA review working reports; not direct GST portal filing."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            aria-label="Filter GST working by month"
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
            className={`h-8 px-2 rounded-[8px] text-[12px] border ${isDark ? "bg-[#18181E] border-white/15" : "bg-white border-black/15"}`}
          />
          {filterMonth && (
            <button type="button" onClick={() => setFilterMonth("")} className={`h-8 px-2 rounded-[8px] text-[11px] border ${isDark ? "border-white/15" : "border-black/15"}`}>
              All Months
            </button>
          )}
          <button type="button" onClick={() => setShowImport2b((v) => !v)} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium border ${isDark ? "border-white/15" : "border-black/15"}`}>
            <FileSpreadsheet className="w-3.5 h-3.5 inline mr-1" /> Import GSTR-2B CSV
          </button>
          <button type="button" onClick={loadGst} className={`h-8 px-2.5 rounded-[8px] border ${isDark ? "border-white/15" : "border-black/15"}`}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {showImport2b && (
        <div className={`${cardCls} space-y-2`}>
          <div className="flex gap-2 items-center">
            <label className="text-[11.5px]">Return Period:</label>
            <input type="month" value={g2bPeriod} onChange={(e) => setG2bPeriod(e.target.value)} className={`h-8 px-2 rounded-[8px] text-[12px] border ${isDark ? "bg-[#18181E] border-white/15" : "bg-white border-black/15"}`} />
          </div>
          <textarea
            rows={3}
            value={g2bCsv}
            onChange={(e) => setG2bCsv(e.target.value)}
            placeholder="GSTIN,Supplier,InvoiceNo,InvoiceDate,Taxable,IGST,CGST,SGST&#10;27AABCS1234D1Z5,Sample Steel,INV-101,2026-12-10,100000,0,9000,9000"
            className={`w-full p-2 rounded-[8px] text-[11.5px] font-mono border ${isDark ? "bg-[#18181E] border-white/15" : "bg-white border-black/15"}`}
          />
          <button type="button" onClick={handleImport2b} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
            Match GSTR-2B Against Purchase Bills
          </button>
        </div>
      )}

      <div className="flex gap-1.5 overflow-x-auto">
        {(
          [
            { id: "gstr3b", label: "GSTR-3B Set-Off Working" },
            { id: "gstr1", label: `GSTR-1 (${(data?.gstr1?.b2b?.length || 0) + (data?.gstr1?.b2cs?.length || 0)} inv)` },
            { id: "gstr2b", label: `GSTR-2B (${data?.gstr2b?.length || 0})` },
            { id: "exceptions", label: `Exceptions (${data?.exceptions?.length || 0})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border ${
              subTab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12" : "border-black/10"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "gstr3b" && data?.gstr3b && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className={cardCls}>
            <div className="font-semibold text-[13px] mb-2">Section 49 / Rule 88A Cross-Utilization</div>
            <div className="space-y-1.5 text-[12px]">
              <div className="flex justify-between"><span>Outward Taxable Supplies</span><strong>{formatINR(data.gstr3b.outwardTaxable)}</strong></div>
              <div className="flex justify-between"><span>Output Liability (IGST / CGST / SGST)</span><span>{formatINR(data.gstr3b.offset.taxPayable.igst)} / {formatINR(data.gstr3b.offset.taxPayable.cgst)} / {formatINR(data.gstr3b.offset.taxPayable.sgst)}</span></div>
              <div className="flex justify-between"><span>Eligible Import IGST (BOE)</span><span>{formatINR(data.gstr3b.itcBreakdown.importGoodsIgst)}</span></div>
              <div className="flex justify-between"><span>Eligible Domestic ITC (I/C/S)</span><span>{formatINR(data.gstr3b.itcBreakdown.domesticIgst)} / {formatINR(data.gstr3b.itcBreakdown.domesticCgst)} / {formatINR(data.gstr3b.itcBreakdown.domesticSgst)}</span></div>
              <div className="flex justify-between font-bold pt-2 border-t border-current/10">
                <span>Net Cash GST Payable (After Cross-Utilization)</span>
                <span>{formatINR(data.gstr3b.offset.netCashPayable.total)}</span>
              </div>
              <div className="flex justify-between text-[11px] opacity-70">
                <span>Closing Carried-Forward ITC (I/C/S)</span>
                <span>{formatINR(data.gstr3b.offset.closingItcBalance.igst)} / {formatINR(data.gstr3b.offset.closingItcBalance.cgst)} / {formatINR(data.gstr3b.offset.closingItcBalance.sgst)}</span>
              </div>
            </div>
          </div>
          <div className={cardCls}>
            <div className="font-semibold text-[13px] mb-2">HSN / SAC Summary ({data.gstr1?.hsnSummary?.length || 0})</div>
            <div className="overflow-x-auto max-h-48">
              <table className="w-full text-[11.5px]">
                <thead>
                  <tr className="border-b border-current/10 text-left opacity-65">
                    <th className="p-1.5">HSN/SAC</th>
                    <th className="p-1.5 text-right">Qty</th>
                    <th className="p-1.5 text-right">Taxable</th>
                    <th className="p-1.5 text-right">Total GST</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.gstr1?.hsnSummary || []).map((h: any) => (
                    <tr key={h.hsn_sac} className="border-b border-current/5">
                      <td className="p-1.5 font-mono">{h.hsn_sac}</td>
                      <td className="p-1.5 text-right">{h.qty}</td>
                      <td className="p-1.5 text-right">{formatINR(h.taxable)}</td>
                      <td className="p-1.5 text-right">{formatINR(h.total_tax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === "gstr1" && data?.gstr1 && (
        <div className={`${cardCls} overflow-x-auto`}>
          <div className="text-[12px] font-semibold mb-2">
            B2B: {data.gstr1.b2b.length} · B2CL: {data.gstr1.b2cl.length} · B2CS: {data.gstr1.b2cs.length} · CDNR/CDNUR: {data.gstr1.cdnr.length + data.gstr1.cdnur.length}
          </div>
          <table className="w-full text-[11.5px]">
            <thead>
              <tr className="border-b border-current/10 text-left opacity-65">
                <th className="p-1.5">Section</th>
                <th className="p-1.5">Doc No</th>
                <th className="p-1.5">Party & GSTIN</th>
                <th className="p-1.5">POS</th>
                <th className="p-1.5 text-right">Taxable</th>
                <th className="p-1.5 text-right">GST</th>
                <th className="p-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...data.gstr1.b2b, ...data.gstr1.b2cl, ...data.gstr1.b2cs, ...data.gstr1.cdnr, ...data.gstr1.cdnur].map((inv: any) => (
                <tr key={inv.id} className="border-b border-current/5">
                  <td className="p-1.5">{inv.invoice_type === "Tax Invoice" ? inv.gst_registration_type : inv.invoice_type}</td>
                  <td className="p-1.5 font-mono">{inv.invoice_no}</td>
                  <td className="p-1.5">{inv.client_name} {inv.customer_gstin ? `(${inv.customer_gstin})` : ""}</td>
                  <td className="p-1.5">{inv.place_of_supply || "-"}</td>
                  <td className="p-1.5 text-right">{formatINR(Number(inv.taxable_value || 0))}</td>
                  <td className="p-1.5 text-right">{formatINR(Number(inv.tax_amount || 0))}</td>
                  <td className="p-1.5 text-right font-semibold">{formatINR(Number(inv.total_amount || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "gstr2b" && (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-[11.5px]">
            <thead>
              <tr className="border-b border-current/10 text-left opacity-65">
                <th className="p-1.5">Period</th>
                <th className="p-1.5">Supplier GSTIN</th>
                <th className="p-1.5">Invoice No</th>
                <th className="p-1.5 text-right">Taxable</th>
                <th className="p-1.5 text-right">Total GST</th>
                <th className="p-1.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {(data?.gstr2b || []).map((g: any) => (
                <tr key={g.id} className="border-b border-current/5">
                  <td className="p-1.5">{g.return_period}</td>
                  <td className="p-1.5 font-mono">{g.supplier_gstin}</td>
                  <td className="p-1.5">{g.invoice_no}</td>
                  <td className="p-1.5 text-right">{formatINR(Number(g.taxable_value || 0))}</td>
                  <td className="p-1.5 text-right">{formatINR(Number(g.igst_amount || 0) + Number(g.cgst_amount || 0) + Number(g.sgst_amount || 0))}</td>
                  <td className="p-1.5 font-medium">{g.match_status}</td>
                </tr>
              ))}
              {(data?.gstr2b || []).length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center opacity-55">No GSTR-2B rows imported yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "exceptions" && (
        <div className={`${cardCls} space-y-2`}>
          {(data?.exceptions || []).map((ex: any, i: number) => (
            <div key={i} className="p-2.5 rounded-[9px] border border-current/10 flex justify-between gap-2 text-[12px]">
              <div>
                <div className="font-semibold flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5" /> {ex.type} · {ex.ref}</div>
                <div className="opacity-70 text-[11px]">{ex.party} — {ex.reason}</div>
              </div>
              <div className="font-semibold whitespace-nowrap">{formatINR(ex.amount)}</div>
            </div>
          ))}
          {(data?.exceptions || []).length === 0 && (
            <div className="p-6 text-center text-[12px] opacity-65 flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Zero GST reconciliation exceptions for this period.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
