"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BookOpen, Download, Lock, Plus, RefreshCw, ShieldCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { isCanonicalAdminSubject } from "../lib/permissions";
import { getCurrentBusinessDate, getCurrentFY, getFYMonths, listAvailableFYs } from "../lib/financial-year";

interface AccountingLedgerPanelProps {
  isDark: boolean;
  currentUser: User | null;
}

export default function AccountingLedgerPanel({ isDark, currentUser }: AccountingLedgerPanelProps) {
  const isAdmin = isCanonicalAdminSubject(currentUser);
  const [loading, setLoading] = useState(true);
  const [activationState, setActivationState] = useState<any>({ double_entry_enabled: false });
  const [accounts, setAccounts] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [trialBalance, setTrialBalance] = useState<any[]>([]);
  const [openingBalances, setOpeningBalances] = useState<any[]>([]);
  const [openingSummary, setOpeningSummary] = useState<any>({ totalDebit: 0, totalCredit: 0, difference: 0 });
  const [periodLocks, setPeriodLocks] = useState<any[]>([]);
  const [monthlyCloses, setMonthlyCloses] = useState<any[]>([]);
  const [fyCarryForwards, setFyCarryForwards] = useState<any[]>([]);
  const [financeBankAccounts, setFinanceBankAccounts] = useState<any[]>([]);
  const [selectedPeriodFy, setSelectedPeriodFy] = useState<string>(getCurrentFY());
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => getCurrentBusinessDate().slice(0, 7));
  const [preCloseValidation, setPreCloseValidation] = useState<any>(null);
  const [statements, setStatements] = useState<any>(null);
  const [projectCosting, setProjectCosting] = useState<any[]>([]);
  const [fixedAssets, setFixedAssets] = useState<any[]>([]);
  const [assetForm, setAssetForm] = useState({ asset_name: "", category: "Plant & Machinery", purchase_cost: "", useful_life_years: "5" });
  const [subTab, setSubTab] = useState<"trial_balance" | "journals" | "statements" | "coa" | "opening_balances" | "projects" | "assets">("trial_balance");

  const [jvForm, setJvForm] = useState({
    entryDate: getCurrentBusinessDate(),
    narration: "",
    voucherType: "Journal",
    debitAccountId: "coa_1010",
    creditAccountId: "coa_4000",
    amount: "",
  });
  const [jvLines, setJvLines] = useState<Array<{ accountId: string; debit: string; credit: string; lineNarration: string }>>([
    { accountId: "coa_1010", debit: "", credit: "", lineNarration: "" },
    { accountId: "coa_4000", debit: "", credit: "", lineNarration: "" },
  ]);
  const [useMultiLineJv, setUseMultiLineJv] = useState(false);
  const [coaForm, setCoaForm] = useState({ code: "", name: "", accountType: "Expense", openingBalance: "0" });
  const [obForm, setObForm] = useState({
    entityType: "Customer",
    entityId: "",
    entityName: "",
    accountId: "coa_1100",
    debitAmount: "",
    creditAmount: "",
    asOfDate: getCurrentBusinessDate(),
    notes: "",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, bRes, astRes] = await Promise.all([
        fetch(`/api/finance/accounting?fy=${encodeURIComponent(selectedPeriodFy)}`, { cache: "no-store" }),
        fetch(`/api/finance/accounts?fy=${encodeURIComponent(selectedPeriodFy)}`, { cache: "no-store" }),
        fetch("/api/finance/assets", { cache: "no-store" }).catch(() => null),
      ]);
      if (astRes && astRes.ok) {
        const ad = await astRes.json().catch(() => null);
        setFixedAssets(ad?.assets || ad?.items || []);
      }
      if (res.ok) {
        const d = await res.json();
        setActivationState(d.activationState || { double_entry_enabled: false });
        setAccounts(d.accounts || []);
        setJournals(d.journals || []);
        setTrialBalance(d.trialBalance || []);
        setOpeningBalances(d.openingBalances || []);
        setOpeningSummary(d.openingBalanceSummary || { totalDebit: 0, totalCredit: 0, difference: 0 });
        setPeriodLocks(d.periodLocks || []);
        setMonthlyCloses(d.monthlyCloses || []);
        setFyCarryForwards(d.fyCarryForwards || []);
        setStatements(d.statements || null);
        setProjectCosting(d.projectCosting || []);
      }
      if (bRes.ok) {
        const bd = await bRes.json();
        setFinanceBankAccounts(bd.accounts || []);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedPeriodFy]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const cardCls = `rounded-[8px] border p-3.5 space-y-2.5 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  if (loading && accounts.length === 0) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Chart of Accounts & ledgers...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className={`${cardCls} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
        <div>
          <div className="flex items-center gap-2 font-semibold text-[15px]">
            <BookOpen className="w-4 h-4" />
            Double-Entry Ledgers, Trial Balance & Financial Statements
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            {activationState?.double_entry_enabled
              ? "Active: Balanced journals, Trial Balance, P&L, Balance Sheet, and Tally XML export enabled."
              : "Controlled Staging Gate: Double-entry auto-posting is disabled until Admin verifies opening balances."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/finance/accounting?format=tally_xml"
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium border ${
              isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Tally XML
          </a>
          {isAdmin && (
            <button
              type="button"
              onClick={async () => {
                const next = !activationState?.double_entry_enabled;
                const res = await fetch("/api/finance/accounting", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "toggle_activation",
                    doubleEntryEnabled: next,
                    openingBalancesVerified: next,
                  }),
                });
                if (res.ok) {
                  toast.success(next ? "Double-entry ledger mode activated." : "Double-entry ledger mode paused.");
                  await loadData();
                } else {
                  const eData = await res.json().catch(() => ({}));
                  toast.error(eData.error || "Failed to update ledger state.");
                }
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {activationState?.double_entry_enabled ? <ShieldCheck className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              {activationState?.double_entry_enabled ? "Ledger Active" : "Activate Ledgers"}
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            className={`h-8 px-2.5 rounded-[8px] border ${
              isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto">
        {(
          [
            { id: "trial_balance", label: "Trial Balance" },
            { id: "journals", label: `Journals (${journals.length})` },
            { id: "statements", label: "P&L & Balance Sheet" },
            { id: "coa", label: `Chart of Accounts (${accounts.length})` },
            { id: "opening_balances", label: `Opening Balances (${openingBalances.length})` },
            { id: "projects", label: `Project Costing (${projectCosting.length})` },
            { id: "assets", label: `Fixed Assets (${fixedAssets.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border ${
              subTab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "trial_balance" ? (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 text-left opacity-65">
                <th className="p-2.5">Code</th>
                <th className="p-2.5">Account</th>
                <th className="p-2.5">Type</th>
                <th className="p-2.5 text-right">Opening</th>
                <th className="p-2.5 text-right">Total Debit</th>
                <th className="p-2.5 text-right">Total Credit</th>
                <th className="p-2.5 text-right">Closing</th>
              </tr>
            </thead>
            <tbody>
              {trialBalance.map((row) => (
                <tr key={row.id} className="border-b border-black/5 dark:border-white/5">
                  <td className="p-2.5 font-mono text-[11.5px]">{row.code}</td>
                  <td className="p-2.5 font-medium">{row.name}</td>
                  <td className="p-2.5">{row.account_type}</td>
                  <td className="p-2.5 text-right tabular-nums">₹{Number(row.opening_balance || 0).toFixed(2)}</td>
                  <td className="p-2.5 text-right tabular-nums">₹{Number(row.total_debit).toFixed(2)}</td>
                  <td className="p-2.5 text-right tabular-nums">₹{Number(row.total_credit).toFixed(2)}</td>
                  <td className="p-2.5 text-right tabular-nums font-medium">₹{Number(row.net_balance || 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : subTab === "journals" ? (
        <div className={cardCls}>
          <div className="flex items-center justify-between flex-wrap gap-2 text-[12px]">
            <span className="font-semibold">Post Manual Journal Voucher</span>
            <button
              type="button"
              onClick={() => setUseMultiLineJv((v) => !v)}
              className="px-2.5 py-1 rounded border border-current/20 text-[11px] cursor-pointer"
            >
              {useMultiLineJv ? "Simple 2-Line JV" : "Multi-Line JV"}
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const lines = useMultiLineJv
                ? jvLines
                    .map((l) => ({
                      accountId: l.accountId,
                      debit: Number(l.debit || 0),
                      credit: Number(l.credit || 0),
                      lineNarration: l.lineNarration || "",
                    }))
                    .filter((l) => l.debit > 0 || l.credit > 0)
                : [
                    { accountId: jvForm.debitAccountId, debit: Number(jvForm.amount || 0), credit: 0 },
                    { accountId: jvForm.creditAccountId, debit: 0, credit: Number(jvForm.amount || 0) },
                  ];
              const res = await fetch("/api/finance/accounting", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "post_journal",
                  entryDate: jvForm.entryDate,
                  voucherType: jvForm.voucherType,
                  narration: jvForm.narration,
                  lines,
                }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Voucher ${d.voucherNo || ""} posted.`);
                setJvForm({ ...jvForm, narration: "", amount: "" });
                setJvLines([
                  { accountId: "coa_1010", debit: "", credit: "", lineNarration: "" },
                  { accountId: "coa_4000", debit: "", credit: "", lineNarration: "" },
                ]);
                await loadData();
              } else {
                toast.error(d.error || "Failed to post journal.");
              }
            }}
            className="space-y-2"
          >
            {!useMultiLineJv ? (
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                <input type="date" required value={jvForm.entryDate} onChange={(e) => setJvForm({ ...jvForm, entryDate: e.target.value })} className={inputCls} />
                <input required placeholder="Voucher Narration *" value={jvForm.narration} onChange={(e) => setJvForm({ ...jvForm, narration: e.target.value })} className={inputCls} />
                <select value={jvForm.debitAccountId} onChange={(e) => setJvForm({ ...jvForm, debitAccountId: e.target.value })} className={inputCls}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>Dr: {a.code} {a.name}</option>)}
                </select>
                <select value={jvForm.creditAccountId} onChange={(e) => setJvForm({ ...jvForm, creditAccountId: e.target.value })} className={inputCls}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>Cr: {a.code} {a.name}</option>)}
                </select>
                <input required type="number" step="0.01" placeholder="Amount ₹" value={jvForm.amount} onChange={(e) => setJvForm({ ...jvForm, amount: e.target.value })} className={inputCls} />
                <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                  Post Balanced JV
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input type="date" required value={jvForm.entryDate} onChange={(e) => setJvForm({ ...jvForm, entryDate: e.target.value })} className={inputCls} />
                  <input required placeholder="Voucher Narration *" value={jvForm.narration} onChange={(e) => setJvForm({ ...jvForm, narration: e.target.value })} className={inputCls} />
                  <select value={jvForm.voucherType} onChange={(e) => setJvForm({ ...jvForm, voucherType: e.target.value })} className={inputCls}>
                    <option value="Journal">Journal</option>
                    <option value="Adjustment">Adjustment</option>
                    <option value="Contra">Contra</option>
                  </select>
                </div>
                {jvLines.map((ln, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    <select
                      value={ln.accountId}
                      onChange={(e) => setJvLines((prev) => prev.map((x, i) => (i === idx ? { ...x, accountId: e.target.value } : x)))}
                      className={inputCls}
                    >
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                    </select>
                    <input type="number" step="0.01" placeholder="Debit ₹" value={ln.debit} onChange={(e) => setJvLines((prev) => prev.map((x, i) => (i === idx ? { ...x, debit: e.target.value } : x)))} className={inputCls} />
                    <input type="number" step="0.01" placeholder="Credit ₹" value={ln.credit} onChange={(e) => setJvLines((prev) => prev.map((x, i) => (i === idx ? { ...x, credit: e.target.value } : x)))} className={inputCls} />
                    <input placeholder="Line memo" value={ln.lineNarration} onChange={(e) => setJvLines((prev) => prev.map((x, i) => (i === idx ? { ...x, lineNarration: e.target.value } : x)))} className={inputCls} />
                    {jvLines.length > 2 && (
                      <button type="button" onClick={() => setJvLines((prev) => prev.filter((_, i) => i !== idx))} className="h-8 px-2 rounded border border-current/20 text-[11px]">
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => setJvLines((p) => [...p, { accountId: "coa_1010", debit: "", credit: "", lineNarration: "" }])} className="px-2.5 py-1 rounded border border-current/20 cursor-pointer">
                      + Add Line
                    </button>
                    <span>
                      Dr ₹{jvLines.reduce((s, l) => s + Number(l.debit || 0), 0).toFixed(2)} | Cr ₹{jvLines.reduce((s, l) => s + Number(l.credit || 0), 0).toFixed(2)}
                    </span>
                  </div>
                  <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                    Post Multi-Line JV
                  </button>
                </div>
              </div>
            )}
          </form>
          <div className="space-y-1.5">
            {journals.map((j) => (
              <div key={j.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap items-center justify-between gap-2">
                <span><strong>{j.voucher_no}</strong> ({String(j.entry_date).slice(0, 10)}) · {j.narration} <span className="opacity-60">[{j.status}]</span></span>
                <div className="flex items-center gap-2">
                  <span className="font-mono">₹{Number(j.total_debit).toFixed(2)}</span>
                  {j.status === "Posted" && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch("/api/finance/accounting", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "reverse_journal", journalId: j.id, reason: "User reversal from ledger" }),
                        });
                        if (res.ok) { toast.success("Voucher reversed."); await loadData(); }
                        else { const er = await res.json().catch(() => ({})); toast.error(er.error || "Reversal failed."); }
                      }}
                      className="px-2 py-0.5 rounded border border-current/20 text-[11px]"
                    >
                      Reverse
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : subTab === "statements" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className={cardCls}>
            <div className="font-semibold text-[13.5px]">Profit & Loss Statement</div>
            <div className="text-[12.5px] space-y-1">
              <div className="flex justify-between"><span>Operating Income</span><span>₹{statements?.profitAndLoss?.income?.toFixed(2) || "0.00"}</span></div>
              <div className="flex justify-between"><span>Total Expense</span><span>₹{statements?.profitAndLoss?.expense?.toFixed(2) || "0.00"}</span></div>
              <div className="flex justify-between font-semibold pt-2 border-t border-black/10 dark:border-white/10">
                <span>Net Surplus / Profit</span>
                <span>₹{statements?.profitAndLoss?.netProfit?.toFixed(2) || "0.00"}</span>
              </div>
            </div>
          </div>
          <div className={cardCls}>
            <div className="font-semibold text-[13.5px]">Balance Sheet Snapshot</div>
            <div className="text-[12.5px] space-y-1">
              <div className="flex justify-between"><span>Total Assets</span><span>₹{statements?.balanceSheet?.assets?.toFixed(2) || "0.00"}</span></div>
              <div className="flex justify-between"><span>Total Liabilities</span><span>₹{statements?.balanceSheet?.liabilities?.toFixed(2) || "0.00"}</span></div>
              <div className="flex justify-between font-semibold pt-2 border-t border-black/10 dark:border-white/10">
                <span>Equity + Retained Profit</span>
                <span>₹{statements?.balanceSheet?.equity?.toFixed(2) || "0.00"}</span>
              </div>
            </div>
          </div>
        </div>
      ) : subTab === "coa" ? (
        <div className={cardCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/finance/accounting", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_account", ...coaForm, openingBalance: Number(coaForm.openingBalance || 0) }),
              });
              if (res.ok) {
                toast.success("Ledger account added.");
                setCoaForm({ code: "", name: "", accountType: "Expense", openingBalance: "0" });
                await loadData();
              } else {
                const er = await res.json().catch(() => ({}));
                toast.error(er.error || "Unable to create account.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <input required placeholder="Code (e.g. 5400)" value={coaForm.code} onChange={(e) => setCoaForm({ ...coaForm, code: e.target.value })} className={inputCls} />
            <input required placeholder="Account Name" value={coaForm.name} onChange={(e) => setCoaForm({ ...coaForm, name: e.target.value })} className={inputCls} />
            <select value={coaForm.accountType} onChange={(e) => setCoaForm({ ...coaForm, accountType: e.target.value })} className={inputCls}>
              <option value="Asset">Asset</option>
              <option value="Liability">Liability</option>
              <option value="Equity">Equity</option>
              <option value="Income">Income</option>
              <option value="Expense">Expense</option>
            </select>
            <input type="number" step="0.01" placeholder="Opening Balance ₹" value={coaForm.openingBalance} onChange={(e) => setCoaForm({ ...coaForm, openingBalance: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Plus className="w-3.5 h-3.5 inline mr-1" />
              Add Account
            </button>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-current/10 text-left opacity-65">
                  <th className="p-2">Code</th>
                  <th className="p-2">Account Name</th>
                  <th className="p-2">Type</th>
                  <th className="p-2 text-right">Opening Balance</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className="border-b border-current/5">
                    <td className="p-2 font-mono">{a.code}</td>
                    <td className="p-2 font-medium">{a.name}</td>
                    <td className="p-2">{a.account_type}</td>
                    <td className="p-2 text-right">₹{Number(a.opening_balance || 0).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : subTab === "opening_balances" ? (
        <div className="space-y-4">
          <div className={cardCls}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span>Controlled Opening Balances — Dr: <strong>₹{Number(openingSummary.totalDebit || 0).toFixed(2)}</strong> · Cr: <strong>₹{Number(openingSummary.totalCredit || 0).toFixed(2)}</strong></span>
              <div className="flex flex-wrap items-center gap-2">
                <select value={selectedPeriodFy} onChange={(e) => setSelectedPeriodFy(e.target.value)} className={inputCls}>
                  {listAvailableFYs().map((f) => <option key={f} value={f}>FY {f}</option>)}
                </select>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={async () => {
                      const curLock = periodLocks.find((l) => l.fy_code === selectedPeriodFy)?.is_locked;
                      const r = await fetch("/api/finance/accounting", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "toggle_period_lock", fyCode: selectedPeriodFy, lock: !curLock, notes: curLock ? "Reopened by Admin" : "Locked for closing" }),
                      });
                      const jr = await r.json().catch(() => ({}));
                      if (r.ok) { toast.success(`FY ${selectedPeriodFy} ${!curLock ? "locked" : "reopened"}.`); await loadData(); }
                      else toast.error(jr.error || "Failed to toggle period lock.");
                    }}
                    className={`h-7 px-2.5 rounded-[7px] border text-[11px] font-medium ${isDark ? "border-white/15" : "border-black/15"}`}
                  >
                    {periodLocks.find((l) => l.fy_code === selectedPeriodFy)?.is_locked ? `Reopen FY ${selectedPeriodFy}` : `Lock FY ${selectedPeriodFy}`}
                  </button>
                )}
              </div>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch("/api/finance/accounting", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "upsert_opening_balance",
                    ...obForm,
                    debitAmount: Number(obForm.debitAmount || 0),
                    creditAmount: Number(obForm.creditAmount || 0),
                  }),
                });
                const er = await res.json().catch(() => ({}));
                if (res.ok) {
                  toast.success("Opening balance recorded.");
                  setObForm((p) => ({ ...p, entityId: "", entityName: "", debitAmount: "", creditAmount: "" }));
                  await loadData();
                } else {
                  toast.error(er.error || "Failed to save opening balance.");
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-6 gap-2"
            >
              <select value={obForm.entityType} onChange={(e) => setObForm({ ...obForm, entityType: e.target.value, entityId: "" })} className={inputCls}>
                <option value="Customer">Customer</option>
                <option value="Supplier">Supplier</option>
                <option value="Bank">Bank Account</option>
                <option value="Cash">Cash</option>
                <option value="Inventory">Inventory</option>
                <option value="GL">General Ledger</option>
              </select>
              {(obForm.entityType === "Bank" || obForm.entityType === "Cash") && financeBankAccounts.length > 0 ? (
                <select
                  value={obForm.entityId}
                  onChange={(e) => {
                    const acc = financeBankAccounts.find((x) => x.id === e.target.value);
                    setObForm({ ...obForm, entityId: e.target.value, entityName: acc?.name || obForm.entityName });
                  }}
                  className={inputCls}
                >
                  <option value="">Select {obForm.entityType} Account...</option>
                  {financeBankAccounts.map((fa) => <option key={fa.id} value={fa.id}>{fa.name} ({fa.account_type})</option>)}
                </select>
              ) : (
                <input required placeholder="Party / Ledger Name *" value={obForm.entityName} onChange={(e) => setObForm({ ...obForm, entityName: e.target.value })} className={inputCls} />
              )}
              <select value={obForm.accountId} onChange={(e) => setObForm({ ...obForm, accountId: e.target.value })} className={inputCls}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <input type="number" step="0.01" placeholder="Debit ₹" value={obForm.debitAmount} onChange={(e) => setObForm({ ...obForm, debitAmount: e.target.value })} className={inputCls} />
              <input type="number" step="0.01" placeholder="Credit ₹" value={obForm.creditAmount} onChange={(e) => setObForm({ ...obForm, creditAmount: e.target.value })} className={inputCls} />
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Save OB</button>
            </form>
            <div className="space-y-1.5">
              {openingBalances.map((o) => (
                <div key={o.id} className="p-2 rounded-[8px] border border-current/10 text-[12px] flex justify-between">
                  <span><strong>{o.entity_type}</strong> · {o.entity_name} ({String(o.as_of_date).slice(0, 10)})</span>
                  <span className="font-mono">{Number(o.debit_amount) > 0 ? `Dr ₹${Number(o.debit_amount).toFixed(2)}` : `Cr ₹${Number(o.credit_amount).toFixed(2)}`}</span>
                </div>
              ))}
            </div>
          </div>

          <div className={cardCls}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[13.5px]">Monthly Period Close &amp; FY Carry-Forward ({selectedPeriodFy})</div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={selectedMonthKey} onChange={(e) => setSelectedMonthKey(e.target.value)} className={inputCls}>
                  {getFYMonths(selectedPeriodFy).map((m) => (
                    <option key={m.monthKey} value={m.monthKey}>{m.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await fetch("/api/finance/accounting", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "validate_period_close", monthKey: selectedMonthKey, fyCode: selectedPeriodFy }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) setPreCloseValidation(d.validation);
                    else toast.error(d.error || "Pre-close check failed.");
                  }}
                  className="h-8 px-2.5 rounded-[8px] border border-current/20 text-[12px] font-medium cursor-pointer"
                >
                  Pre-Close Check
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await fetch("/api/finance/accounting", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "close_monthly_period", monthKey: selectedMonthKey, fyCode: selectedPeriodFy }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) { toast.success(`Closed ${selectedMonthKey}.`); setPreCloseValidation(null); await loadData(); }
                    else toast.error(d.error || "Failed to close month.");
                  }}
                  className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                >
                  Close Month
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={async () => {
                      const nextStart = Number(selectedPeriodFy.slice(0, 4)) + 1;
                      const toFy = `${nextStart}-${String((nextStart + 1) % 100).padStart(2, "0")}`;
                      const r = await fetch("/api/finance/accounting", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "fy_carry_forward", fromFy: selectedPeriodFy, toFy }),
                      });
                      const d = await r.json().catch(() => ({}));
                      if (r.ok) { toast.success(`FY ${selectedPeriodFy} carried forward to ${toFy}.`); await loadData(); }
                      else toast.error(d.error || "Carry-forward failed.");
                    }}
                    className="h-8 px-2.5 rounded-[8px] border border-current/20 text-[12px] font-medium cursor-pointer"
                  >
                    FY Carry-Forward
                  </button>
                )}
              </div>
            </div>
            {preCloseValidation && (() => {
              const canClosePeriod = Boolean(preCloseValidation.ready ?? preCloseValidation.canClose);
              const blockers = preCloseValidation.blockingChecks || preCloseValidation.blockers || [];
              const warnings = preCloseValidation.warnings || [];
              return (
                <div className="p-2.5 rounded-[8px] border border-current/15 text-[12px] space-y-1">
                  <div>
                    Month <strong>{preCloseValidation.monthCode || selectedMonthKey}</strong>:{" "}
                    {canClosePeriod ? "Ready to close" : `${blockers.length} blocker(s) detected`}
                  </div>
                  {blockers.map((b: any, i: number) => (
                    <div key={`blk_${i}`} className="text-rose-500">• {typeof b === "string" ? b : `${b.message || b.code}${b.count !== undefined ? ` (${b.count})` : ""}`}</div>
                  ))}
                  {warnings.map((w: any, i: number) => (
                    <div key={`wrn_${i}`} className="text-amber-500">• {typeof w === "string" ? w : w.message || String(w)}</div>
                  ))}
                </div>
              );
            })()}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
              {monthlyCloses.map((mc) => {
                const mcKey = mc.month_code || mc.month_key || mc.period_key;
                const mcLocked = Boolean(mc.is_locked ?? (mc.status === "Closed"));
                const mcLabel = mcLocked ? "Closed" : mc.status || "Reopened";
                return (
                  <div key={mc.period_key || mc.id || mcKey} className="p-2 rounded border border-current/10 flex items-center justify-between gap-2">
                    <span><strong>{mcKey}</strong> ({mcLabel})</span>
                    {mcLocked && isAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch("/api/finance/accounting", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "reopen_monthly_period", monthKey: mcKey, reason: "Authorized period reopen" }),
                          });
                          if (r.ok) { toast.success(`Reopened ${mcKey}.`); await loadData(); }
                          else { const d = await r.json().catch(() => ({})); toast.error(d.error || "Failed to reopen."); }
                        }}
                        className="px-2 py-0.5 rounded border border-current/20 text-[11px] cursor-pointer"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                );
              })}
              {fyCarryForwards.map((cf) => {
                let snapNetProfit = Number(cf.net_profit_carried || 0);
                if (!cf.net_profit_carried && cf.opening_snapshot) {
                  try {
                    const snap = typeof cf.opening_snapshot === "string" ? JSON.parse(cf.opening_snapshot) : cf.opening_snapshot;
                    if (snap && snap.netProfit !== undefined) snapNetProfit = Number(snap.netProfit || 0);
                  } catch {}
                }
                return (
                  <div key={cf.id} className="p-2 rounded border border-current/10">
                    Carry Forward: <strong>{cf.from_fy} → {cf.to_fy}</strong> · Retained Surplus: ₹{snapNetProfit.toFixed(2)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : subTab === "projects" ? (
        <div className={cardCls}>
          {projectCosting.map((p) => (
            <div key={p.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{p.project_no}</strong> · {p.title} ({p.status})</span>
              <span>Budget ₹{Number(p.budget_amount || 0).toFixed(0)} · Actual ₹{Number(p.actual_cost || 0).toFixed(0)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className={cardCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await fetch("/api/finance/assets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_asset",
                  asset_name: assetForm.asset_name,
                  category: assetForm.category,
                  purchase_cost: Number(assetForm.purchase_cost || 0),
                  useful_life_years: Number(assetForm.useful_life_years || 5),
                }),
              });
              if (r.ok) {
                toast.success("Fixed asset registered.");
                setAssetForm({ asset_name: "", category: "Plant & Machinery", purchase_cost: "", useful_life_years: "5" });
                await loadData();
              } else {
                const j = await r.json().catch(() => ({}));
                toast.error(j.error || "Unable to register fixed asset.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2 pb-2"
          >
            <input required placeholder="Asset Name *" value={assetForm.asset_name} onChange={(e) => setAssetForm({ ...assetForm, asset_name: e.target.value })} className={inputCls} />
            <input placeholder="Category" value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} className={inputCls} />
            <input required type="number" step="0.01" placeholder="Purchase Cost ₹" value={assetForm.purchase_cost} onChange={(e) => setAssetForm({ ...assetForm, purchase_cost: e.target.value })} className={inputCls} />
            <div className="flex gap-2">
              <input type="number" placeholder="Life (yrs)" value={assetForm.useful_life_years} onChange={(e) => setAssetForm({ ...assetForm, useful_life_years: e.target.value })} className={`${inputCls} w-24`} />
              <button type="submit" className={`flex-1 h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Add Asset</button>
            </div>
          </form>
          <div className="space-y-1.5">
            {fixedAssets.map((a) => (
              <div key={a.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="font-mono text-[11px] opacity-65 mr-2">{a.asset_code}</span>
                  <strong>{a.asset_name}</strong> ({a.category}) · Cost ₹{Number(a.purchase_cost || 0).toLocaleString("en-IN")} · NBV ₹{Number(a.net_book_value || 0).toLocaleString("en-IN")}
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded border border-current/15">{a.status || "Active"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
