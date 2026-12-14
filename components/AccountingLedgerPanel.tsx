"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BookOpen, Download, Lock, Plus, RefreshCw, ShieldCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { isCanonicalAdminSubject } from "../lib/permissions";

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
  const [statements, setStatements] = useState<any>(null);
  const [projectCosting, setProjectCosting] = useState<any[]>([]);
  const [subTab, setSubTab] = useState<"trial_balance" | "journals" | "statements" | "coa" | "projects">("trial_balance");

  const [jvForm, setJvForm] = useState({
    narration: "",
    voucherType: "Journal",
    debitAccountId: "coa_1010",
    creditAccountId: "coa_4000",
    amount: "",
  });
  const [coaForm, setCoaForm] = useState({ code: "", name: "", accountType: "Expense" });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/finance/accounting", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setActivationState(d.activationState || { double_entry_enabled: false });
        setAccounts(d.accounts || []);
        setJournals(d.journals || []);
        setTrialBalance(d.trialBalance || []);
        setStatements(d.statements || null);
        setProjectCosting(d.projectCosting || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const cardCls = `aven-liquid-glass rounded-[14px] border p-4 space-y-3 ${
    isDark ? "border-white/12 text-[#F5F5F5]" : "border-black/10 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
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
            { id: "projects", label: `Project Costing (${projectCosting.length})` },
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
                <th className="p-2.5 text-right">Total Debit</th>
                <th className="p-2.5 text-right">Total Credit</th>
              </tr>
            </thead>
            <tbody>
              {trialBalance.map((row) => (
                <tr key={row.id} className="border-b border-black/5 dark:border-white/5">
                  <td className="p-2.5 font-mono text-[11.5px]">{row.code}</td>
                  <td className="p-2.5 font-medium">{row.name}</td>
                  <td className="p-2.5">{row.account_type}</td>
                  <td className="p-2.5 text-right tabular-nums">₹{Number(row.total_debit).toFixed(2)}</td>
                  <td className="p-2.5 text-right tabular-nums">₹{Number(row.total_credit).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : subTab === "journals" ? (
        <div className={cardCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(jvForm.amount || 0);
              const res = await fetch("/api/finance/accounting", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "post_journal",
                  voucherType: jvForm.voucherType,
                  narration: jvForm.narration,
                  lines: [
                    { accountId: jvForm.debitAccountId, debit: amt, credit: 0 },
                    { accountId: jvForm.creditAccountId, debit: 0, credit: amt },
                  ],
                }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Voucher ${d.journal?.voucher_no || ""} posted.`);
                setJvForm({ ...jvForm, narration: "", amount: "" });
                await loadData();
              } else {
                toast.error(d.error || "Failed to post journal.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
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
          </form>
          <div className="space-y-1.5">
            {journals.map((j) => (
              <div key={j.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
                <span><strong>{j.voucher_no}</strong> ({j.entry_date}) · {j.narration}</span>
                <span className="font-mono">₹{Number(j.total_debit).toFixed(2)}</span>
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
                body: JSON.stringify({ action: "create_account", ...coaForm }),
              });
              if (res.ok) {
                toast.success("Ledger account added.");
                setCoaForm({ code: "", name: "", accountType: "Expense" });
                await loadData();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2"
          >
            <input required placeholder="Code (e.g. 5200)" value={coaForm.code} onChange={(e) => setCoaForm({ ...coaForm, code: e.target.value })} className={inputCls} />
            <input required placeholder="Account Name" value={coaForm.name} onChange={(e) => setCoaForm({ ...coaForm, name: e.target.value })} className={inputCls} />
            <select value={coaForm.accountType} onChange={(e) => setCoaForm({ ...coaForm, accountType: e.target.value })} className={inputCls}>
              <option value="Asset">Asset</option>
              <option value="Liability">Liability</option>
              <option value="Equity">Equity</option>
              <option value="Income">Income</option>
              <option value="Expense">Expense</option>
            </select>
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Plus className="w-3.5 h-3.5 inline mr-1" />
              Add Account
            </button>
          </form>
        </div>
      ) : (
        <div className={cardCls}>
          {projectCosting.map((p) => (
            <div key={p.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{p.project_no}</strong> · {p.title} ({p.status})</span>
              <span>Budget ₹{Number(p.budget_amount || 0).toFixed(0)} · Actual ₹{Number(p.actual_cost || 0).toFixed(0)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
