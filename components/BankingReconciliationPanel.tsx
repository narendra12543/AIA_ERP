"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, CheckCircle2, FileSpreadsheet, Landmark, Link2, Plus, RefreshCw, Unlink } from "lucide-react";
import { notify } from "../lib/notify";
import { formatINR } from "../lib/format";

interface BankingReconciliationPanelProps {
  isDark: boolean;
  onBalanceUpdated?: () => void;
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

function parseCsvLines(rawCsv: string): Array<{ tx_date: string; description: string; reference_no: string; debit: number; credit: number; balance: string }> {
  const lines = rawCsv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const splitRow = (row: string) => row.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const idxDate = headers.findIndex((h) => h.includes("date"));
  const idxDesc = headers.findIndex((h) => h.includes("desc") || h.includes("particular") || h.includes("narration"));
  const idxRef = headers.findIndex((h) => h.includes("ref") || h.includes("utr") || h.includes("cheque"));
  const idxDebit = headers.findIndex((h) => h.includes("debit") || h.includes("withdraw") || h === "dr");
  const idxCredit = headers.findIndex((h) => h.includes("credit") || h.includes("deposit") || h === "cr");
  const idxAmt = headers.findIndex((h) => h === "amount");
  const idxBal = headers.findIndex((h) => h.includes("bal"));

  const out: Array<{ tx_date: string; description: string; reference_no: string; debit: number; credit: number; balance: string }> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const rawDate = cols[idxDate >= 0 ? idxDate : 0] || "";
    const dmy = rawDate.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    const isoDate = dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : rawDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) continue;
    const parseNum = (v: string) => {
      const n = Number(String(v || "0").replace(/[₹,\s]/g, ""));
      return Number.isFinite(n) ? n : 0;
    };
    let debit = idxDebit >= 0 ? Math.max(0, parseNum(cols[idxDebit])) : 0;
    let credit = idxCredit >= 0 ? Math.max(0, parseNum(cols[idxCredit])) : 0;
    if (debit === 0 && credit === 0 && idxAmt >= 0) {
      const amt = parseNum(cols[idxAmt]);
      if (amt < 0) debit = Math.abs(amt);
      else credit = amt;
    }
    if (debit === 0 && credit === 0) continue;
    out.push({
      tx_date: isoDate,
      description: cols[idxDesc >= 0 ? idxDesc : 1] || "",
      reference_no: idxRef >= 0 ? cols[idxRef] || "" : "",
      debit,
      credit,
      balance: idxBal >= 0 ? cols[idxBal] || "" : "",
    });
  }
  return out;
}

export default function BankingReconciliationPanel({ isDark, onBalanceUpdated }: BankingReconciliationPanelProps) {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [statementLines, setStatementLines] = useState<any[]>([]);
  const [selectedAccId, setSelectedAccId] = useState("");
  const [loading, setLoading] = useState(true);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState("statement.csv");
  const [lineClassifications, setLineClassifications] = useState<Record<string, string>>({});
  const [trfForm, setTrfForm] = useState({
    from_account_id: "",
    to_account_id: "",
    amount: "",
    tx_date: new Date().toISOString().slice(0, 10),
    reference_no: "",
    description: "",
  });

  const loadBanking = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedAccId ? `?accountId=${encodeURIComponent(selectedAccId)}` : "";
      const res = await fetch(`/api/finance/banking${qs}`, { cache: "no-store", headers: getTabHeaders() });
      if (res.ok) {
        const d = await res.json();
        setAccounts(d.accounts || []);
        setStatementLines(d.statementLines || []);
        if (!selectedAccId && d.accounts?.[0]?.id) {
          setSelectedAccId(d.accounts[0].id);
          setTrfForm((p) => ({
            ...p,
            from_account_id: d.accounts[0].id,
            to_account_id: d.accounts[1]?.id || d.accounts[0].id,
          }));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [selectedAccId]);

  useEffect(() => {
    void loadBanking();
  }, [loadBanking]);

  const cardCls = `rounded-[12px] border p-3.5 ${
    isDark ? "bg-[#141418] border-white/12 text-white" : "bg-white border-black/10 text-[#080808]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#18181E] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  const postBanking = async (payload: Record<string, any>, msg: string) => {
    const res = await fetch("/api/finance/banking", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify(payload),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error(d.error || "Banking operation failed.");
      return null;
    }
    notify.success(msg);
    await loadBanking();
    onBalanceUpdated?.();
    return d;
  };

  return (
    <div className="space-y-3" data-testid="banking-reconciliation-panel">
      {/* Account Summary Strip */}
      <div className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[13.5px]">
            <Landmark className="w-4 h-4" />
            Bank & Cash Reconciliation Workspace
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setShowTransfer((v) => !v)} className={`h-8 px-2.5 rounded-[8px] text-[12px] font-medium border inline-flex items-center gap-1.5 ${isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"}`}>
              <ArrowLeftRight className="w-3.5 h-3.5" /> Contra Transfer
            </button>
            <button type="button" onClick={() => setShowImport((v) => !v)} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <FileSpreadsheet className="w-3.5 h-3.5" /> Import Statement CSV
            </button>
            <button type="button" onClick={loadBanking} className={`h-8 px-2.5 rounded-[8px] border ${isDark ? "border-white/15" : "border-black/15"}`}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {accounts.map((acc) => (
            <button
              key={acc.id}
              type="button"
              onClick={() => setSelectedAccId(acc.id)}
              className={`text-left p-3 rounded-[10px] border transition ${
                selectedAccId === acc.id
                  ? isDark ? "border-white bg-white/10" : "border-[#080808] bg-black/5"
                  : isDark ? "border-white/10" : "border-black/10"
              }`}
            >
              <div className="flex justify-between items-center text-[11.5px] opacity-70">
                <span>{acc.account_type}</span>
                <span>Open: {formatINR(Number(acc.opening_balance || 0))}</span>
              </div>
              <div className="font-semibold text-[13px] mt-0.5 truncate">{acc.name}</div>
              <div className="text-[15px] font-bold mt-1">{formatINR(Number(acc.closing_balance || 0))}</div>
            </button>
          ))}
        </div>

        {showTransfer && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await postBanking({ action: "bank_transfer", ...trfForm, amount: Number(trfForm.amount || 0) }, "Contra bank/cash transfer posted.");
              if (res) setShowTransfer(false);
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-current/10"
          >
            <select value={trfForm.from_account_id} onChange={(e) => setTrfForm({ ...trfForm, from_account_id: e.target.value })} className={inputCls}>
              {accounts.map((a) => <option key={a.id} value={a.id}>From: {a.name}</option>)}
            </select>
            <select value={trfForm.to_account_id} onChange={(e) => setTrfForm({ ...trfForm, to_account_id: e.target.value })} className={inputCls}>
              {accounts.map((a) => <option key={a.id} value={a.id}>To: {a.name}</option>)}
            </select>
            <input required type="number" step="0.01" placeholder="Amount ₹" value={trfForm.amount} onChange={(e) => setTrfForm({ ...trfForm, amount: e.target.value })} className={inputCls} />
            <input type="date" value={trfForm.tx_date} onChange={(e) => setTrfForm({ ...trfForm, tx_date: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Post Transfer</button>
          </form>
        )}

        {showImport && (
          <div className="space-y-2 pt-2 border-t border-current/10">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setFileName(f.name);
                  setCsvText(await f.text());
                }}
              />
              <span className="opacity-65">CSV columns: Date (YYYY-MM-DD or DD-MM-YYYY), Description, Reference, Debit, Credit, Balance</span>
            </div>
            <textarea
              rows={3}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Date,Description,Reference,Debit,Credit,Balance&#10;2026-12-15,NEFT Customer Receipt,UTR123456,0,125000,325000"
              className={`w-full p-2 rounded-[8px] text-[11.5px] font-mono border ${isDark ? "bg-[#18181E] border-white/15" : "bg-white border-black/15"}`}
            />
            <button
              type="button"
              onClick={async () => {
                const parsed = parseCsvLines(csvText);
                if (parsed.length === 0) {
                  notify.error("No valid date/amount statement lines parsed from CSV.");
                  return;
                }
                const res = await postBanking({
                  action: "import_statement",
                  account_id: selectedAccId || accounts[0]?.id,
                  file_name: fileName,
                  rows: parsed,
                }, `Imported ${parsed.length} statement lines.`);
                if (res) {
                  setCsvText("");
                  setShowImport(false);
                }
              }}
              className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
            >
              Parse & Import Statement
            </button>
          </div>
        )}
      </div>

      {/* Statement Reconciliation Lines */}
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="border-b border-current/10 text-left opacity-65">
              <th className="p-2">Date</th>
              <th className="p-2">Description / Ref</th>
              <th className="p-2 text-right">Debit</th>
              <th className="p-2 text-right">Credit</th>
              <th className="p-2">Status & Match Suggestion</th>
              <th className="p-2 text-right">Reconciliation Action</th>
            </tr>
          </thead>
          <tbody>
            {statementLines.map((line) => (
              <tr key={line.id} className="border-b border-current/5">
                <td className="p-2 whitespace-nowrap">{String(line.tx_date || "").slice(0, 10)}</td>
                <td className="p-2">
                  <div className="font-medium">{line.description || "-"}</div>
                  {line.reference_no && <div className="text-[10.5px] opacity-65">Ref: {line.reference_no}</div>}
                </td>
                <td className="p-2 text-right font-mono">{Number(line.debit) > 0 ? formatINR(Number(line.debit)) : "-"}</td>
                <td className="p-2 text-right font-mono">{Number(line.credit) > 0 ? formatINR(Number(line.credit)) : "-"}</td>
                <td className="p-2">
                  <div className="font-medium">{line.match_status}</div>
                  {line.suggestions?.[0] && line.match_status === "Unmatched" && (
                    <div className="text-[10.5px] opacity-75">
                      Match: {line.suggestions[0].tx_no} ({line.suggestions[0].party || line.suggestions[0].tx_type})
                    </div>
                  )}
                </td>
                <td className="p-2 text-right">
                  <div className="inline-flex flex-wrap gap-1 justify-end">
                    {line.match_status === "Unmatched" && line.suggestions?.[0] && (
                      <button
                        type="button"
                        onClick={() => postBanking({ action: "match_line", line_id: line.id, tx_id: line.suggestions[0].tx_id }, "Bank line matched without creating duplicate posting.")}
                        className={`h-7 px-2 rounded-[6px] text-[11px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                      >
                        <Link2 className="w-3 h-3 inline mr-1" />Match ({line.suggestions[0].score}%)
                      </button>
                    )}
                    {line.match_status === "Unmatched" && (() => {
                      const isCredit = Number(line.credit || 0) > 0;
                      const options = isCredit
                        ? ["Other Income", "Interest Income", "Customer Receipt", "Customer Advance", "Loan / Capital", "Vendor Refund"]
                        : ["Bank Charges", "Direct Expense", "Supplier Advance", "Loan Repayment"];
                      const selectedClass = lineClassifications[line.id] || options[0];
                      return (
                        <div className="inline-flex items-center gap-1">
                          <select
                            aria-label="Missing transaction classification"
                            value={selectedClass}
                            onChange={(e) => setLineClassifications((prev) => ({ ...prev, [line.id]: e.target.value }))}
                            className={`h-7 px-1.5 rounded-[6px] text-[11px] border ${isDark ? "bg-[#18181E] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"}`}
                          >
                            {options.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              postBanking({
                                action: "create_missing_tx_from_line",
                                line_id: line.id,
                                classification: selectedClass,
                                confirm_create: true,
                              }, `Missing transaction posted as ${selectedClass}.`)
                            }
                            className={`h-7 px-2 rounded-[6px] text-[11px] border ${isDark ? "border-white/15" : "border-black/15"}`}
                          >
                            <Plus className="w-3 h-3 inline mr-1" />Post Missing
                          </button>
                        </div>
                      );
                    })()}
                    {line.match_status === "Matched" && (
                      <button
                        type="button"
                        onClick={() => postBanking({ action: "unmatch_line", line_id: line.id }, "Line unmatched.")}
                        className={`h-7 px-2 rounded-[6px] text-[11px] border ${isDark ? "border-white/15" : "border-black/15"}`}
                      >
                        <Unlink className="w-3 h-3 inline mr-1" />Unmatch
                      </button>
                    )}
                    {line.match_status === "CreatedTx" && (
                      <button
                        type="button"
                        onClick={() => postBanking({ action: "reverse_created_tx", line_id: line.id }, "Created transaction reversed and statement line reopened.")}
                        className={`h-7 px-2 rounded-[6px] text-[11px] border ${isDark ? "border-white/15" : "border-black/15"}`}
                      >
                        <Unlink className="w-3 h-3 inline mr-1" />Reverse Tx
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {statementLines.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center opacity-55">Import a CSV bank statement above to reconcile transactions without double-posting.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
