"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Activity, Globe, Lock, RefreshCw, Workflow, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface EnterpriseGovernancePanelProps {
  isDark: boolean;
}

export default function EnterpriseGovernancePanel({ isDark }: EnterpriseGovernancePanelProps) {
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<any>(null);
  const [rules, setRules] = useState<any[]>([]);
  const [portals, setPortals] = useState<any>(null);
  const [ruleName, setRuleName] = useState("");
  const [triggerEvent, setTriggerEvent] = useState("quotation.won");
  const [actionType, setActionType] = useState("create_task");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, wRes, pRes] = await Promise.all([
        fetch("/api/admin/health", { cache: "no-store" }),
        fetch("/api/workflows", { cache: "no-store" }),
        fetch("/api/portals", { cache: "no-store" }),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (wRes.ok) {
        const wd = await wRes.json();
        setRules(wd.rules || []);
      }
      if (pRes.ok) setPortals(await pRes.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const cardCls = `rounded-[12px] border p-4 space-y-3 ${
    isDark ? "bg-white/[0.03] border-white/12 text-[#F5F5F5]" : "bg-white/85 border-black/10 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  if (loading && !health) {
    return (
      <div className="py-8 flex items-center justify-center gap-2 text-[13px] opacity-65">
        <Loader2 className="w-4 h-4 animate-spin" />
        Running system health & governance checks...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className={cardCls}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[14px]">
            <Activity className="w-4 h-4" />
            System Health & Infrastructure Readiness
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="h-7 px-2.5 rounded-[7px] text-[11.5px] border border-black/15 dark:border-white/15"
          >
            <RefreshCw className={`w-3 h-3 inline mr-1 ${loading ? "animate-spin" : ""}`} />
            Recheck
          </button>
        </div>
        {health ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-[12px]">
            <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10">
              <div className="opacity-60">PostgreSQL</div>
              <div className="font-semibold mt-0.5">{health.database?.ok ? `OK (${health.database.latencyMs}ms)` : "Unavailable"}</div>
            </div>
            <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10">
              <div className="opacity-60">Migrations</div>
              <div className="font-semibold mt-0.5">{health.database?.migrationCount || 0} applied</div>
            </div>
            <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10">
              <div className="opacity-60">Cloudinary</div>
              <div className="font-semibold mt-0.5">{health.storage?.configured ? "Configured" : "Not Configured"}</div>
            </div>
            <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10">
              <div className="opacity-60">Mailboxes</div>
              <div className="font-semibold mt-0.5">{health.mail?.connectedMailboxes || 0} connected</div>
            </div>
            <div className="p-2.5 rounded-[8px] border border-black/10 dark:border-white/10">
              <div className="opacity-60">Background Jobs</div>
              <div className="font-semibold mt-0.5">{health.jobs?.pendingOrActive || 0} queued</div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={cardCls}>
          <div className="flex items-center gap-2 font-semibold text-[13.5px]">
            <Workflow className="w-4 h-4" />
            Durable Workflow Automation Rules
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/workflows", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_rule", name: ruleName, triggerEvent, actionType, isEnabled: false }),
              });
              if (res.ok) {
                toast.success("Workflow rule added (disabled until enabled).");
                setRuleName("");
                await loadAll();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2"
          >
            <input required placeholder="Rule Name" value={ruleName} onChange={(e) => setRuleName(e.target.value)} className={inputCls} />
            <select value={triggerEvent} onChange={(e) => setTriggerEvent(e.target.value)} className={inputCls}>
              <option value="quotation.won">Quotation Won</option>
              <option value="po.approved">PO Admin Approved</option>
              <option value="store.low_stock">Low Stock Alert</option>
              <option value="amc.renewal_due">AMC Renewal Due</option>
            </select>
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              Add Rule
            </button>
          </form>
          <div className="space-y-1.5">
            {rules.map((r) => (
              <div key={r.id} className="p-2 rounded-[8px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between items-center">
                <span><strong>{r.name}</strong> ({r.trigger_event})</span>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/workflows", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "toggle_rule", id: r.id, isEnabled: !r.is_enabled }),
                    });
                    await loadAll();
                  }}
                  className="text-[11px] px-2 py-0.5 rounded border border-black/15 dark:border-white/15"
                >
                  {r.is_enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className={cardCls}>
          <div className="flex items-center gap-2 font-semibold text-[13.5px]">
            <Globe className="w-4 h-4" />
            Controlled External Portals
          </div>
          <div className="text-[12px] space-y-1.5 opacity-80">
            <div className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Customer Portal: <strong>{portals?.customerPortalEnabled ? "Enabled" : "Disabled by Default"}</strong>
            </div>
            <div className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Vendor Portal: <strong>{portals?.vendorPortalEnabled ? "Enabled" : "Disabled by Default"}</strong>
            </div>
            <p className="text-[11.5px] opacity-65 pt-1">
              External Customer & Vendor portals remain disabled until explicitly activated via `CUSTOMER_PORTAL_ENABLED=true` or `VENDOR_PORTAL_ENABLED=true`. All portal sessions use isolated SHA-256 scoped read-only tokens and never expose internal ERP APIs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
