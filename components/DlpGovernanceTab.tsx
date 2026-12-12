"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, RefreshCw, ShieldAlert, Trash2, XCircle } from "lucide-react";
import { notify } from "../lib/notify";

interface DlpGovernanceTabProps {
  theme: "dark" | "light";
}

export default function DlpGovernanceTab({ theme }: DlpGovernanceTabProps) {
  const isDark = theme === "dark";
  const cardBg = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCardBg = isDark ? "bg-[#161616] border-[#2E2E2E]" : "bg-[#FAFAFA] border-[#E5E5E5]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const primaryBtnCls = isDark ? "bg-[#FFFFFF] text-[#080808]" : "bg-[#080808] text-[#FFFFFF]";

  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState<any>(null);
  const [links, setLinks] = useState<any[]>([]);
  const [schemaPending017, setSchemaPending017] = useState(false);

  const loadDlp = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/share-links", { cache: "no-store" });
      if (res.ok) {
        const j = await res.json();
        setPolicy(j.policy || null);
        setLinks(Array.isArray(j.links) ? j.links : []);
        setSchemaPending017(Boolean(j.schemaPending017));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDlp();
  }, [loadDlp]);

  async function postShareAction(payload: any, msg: string) {
    const res = await fetch("/api/share-links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error(j.error || "DLP operation failed.");
      return;
    }
    notify.success(msg);
    await loadDlp();
  }

  return (
    <div className="space-y-4">
      <div className={`rounded-xl border p-5 space-y-4 ${cardBg}`}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Lock className="w-4 h-4" /> Enterprise Data Loss Prevention (DLP) Policy
            </h3>
            <p className={`text-xs mt-0.5 ${mutedCls}`}>
              Configure report watermarking, external sharing approvals, and bulk-export anomaly alert thresholds. Customer Quote/PI/TI/PO documents are never watermarked or distorted.
            </p>
          </div>
          <button type="button" onClick={() => void loadDlp()} className={`h-8 px-2.5 rounded border text-xs inline-flex items-center gap-1 cursor-pointer ${subCardBg}`}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>

        {policy && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className={mutedCls}>Default Report Classification</span>
              <select
                value={policy.defaultReportClassification}
                onChange={(e) => setPolicy({ ...policy, defaultReportClassification: e.target.value })}
                className={`w-full h-8 px-2 rounded border ${inputCls}`}
              >
                <option value="Internal">Internal</option>
                <option value="Confidential">Confidential</option>
                <option value="Restricted">Restricted</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className={mutedCls}>Bulk Export Anomaly Alert (10m)</span>
              <input
                type="number"
                min={2}
                max={100}
                value={policy.bulkExportAnomalyThreshold10m}
                onChange={(e) => setPolicy({ ...policy, bulkExportAnomalyThreshold10m: Number(e.target.value) || 8 })}
                className={`w-full h-8 px-2 rounded border ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={mutedCls}>Default Share Link Expiry (Hours)</span>
              <input
                type="number"
                min={1}
                max={168}
                value={policy.defaultShareExpiryHours}
                onChange={(e) => setPolicy({ ...policy, defaultShareExpiryHours: Number(e.target.value) || 24 })}
                className={`w-full h-8 px-2 rounded border ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={mutedCls}>Watermark Confidential Reports</span>
              <select
                value={policy.watermarkInternalReports ? "true" : "false"}
                onChange={(e) => setPolicy({ ...policy, watermarkInternalReports: e.target.value === "true" })}
                className={`w-full h-8 px-2 rounded border ${inputCls}`}
              >
                <option value="true">Enabled (Server PDF)</option>
                <option value="false">Disabled</option>
              </select>
            </label>
          </div>
        )}

        {policy && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy.requireApprovalForRestrictedExternalShare)}
                  onChange={(e) => setPolicy({ ...policy, requireApprovalForRestrictedExternalShare: e.target.checked })}
                />
                <span>Require Admin approval for Restricted external links</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy.requireApprovalForConfidentialExternalShare)}
                  onChange={(e) => setPolicy({ ...policy, requireApprovalForConfidentialExternalShare: e.target.checked })}
                />
                <span>Require Admin approval for Confidential external links</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() => void postShareAction({ action: "update_policy", policy }, "DLP policy updated.")}
              className={`h-8 px-3 rounded text-xs font-medium cursor-pointer ${primaryBtnCls}`}
            >
              Save DLP Policy
            </button>
          </div>
        )}
      </div>

      {/* Share Links Governance Queue */}
      <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4" /> Protected Share Links &amp; External Approval Queue ({links.length})
          </h4>
          {schemaPending017 && (
            <span className="text-[11px] text-amber-500">Migration 017 required for persistent share links</span>
          )}
        </div>
        {links.length === 0 ? (
          <p className={`text-xs ${mutedCls}`}>No protected share links issued yet.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {links.map((l) => (
              <div key={l.id} className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs ${subCardBg}`}>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <span className="truncate">{l.title}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${cardBg}`}>{l.classification}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${cardBg}`}>
                      {l.revoked_at ? "Revoked" : l.approval_status}
                    </span>
                  </div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    Created by {l.created_by_name} · Downloads {l.download_count}{l.max_downloads ? `/${l.max_downloads}` : ""}
                    {l.recipient_email ? ` · Recipient: ${l.recipient_email}` : ""} · Expires {new Date(l.expires_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!l.revoked_at && l.approval_status === "Pending_Approval" && (
                    <>
                      <button
                        type="button"
                        onClick={() => void postShareAction({ action: "approve_link", linkId: l.id }, "Share link approved.")}
                        className={`h-7 px-2.5 rounded text-[11px] inline-flex items-center gap-1 cursor-pointer ${primaryBtnCls}`}
                      >
                        <CheckCircle2 className="w-3 h-3" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void postShareAction({ action: "reject_link", linkId: l.id }, "Share link rejected.")}
                        className="h-7 px-2.5 rounded border border-rose-500/40 text-rose-500 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" /> Reject
                      </button>
                    </>
                  )}
                  {!l.revoked_at && (
                    <button
                      type="button"
                      onClick={() => void postShareAction({ action: "revoke_link", linkId: l.id }, "Share link revoked.")}
                      className="h-7 px-2.5 rounded border border-rose-500/40 text-rose-500 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
