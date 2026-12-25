"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  MessageSquareWarning,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import type { NavigableAppView } from "@/lib/permissions";
import ContextualReportMenu from "./ContextualReportMenu";

export interface ApprovalItem {
  id: string;
  approvalKind: string;
  entityType: string;
  entityId: string;
  entityRef: string;
  title: string;
  requestedBy: string;
  companyId?: string | null;
  department?: string | null;
  submittedAt: string;
  amount?: number | null;
  version?: number | null;
  status: string;
  viewTarget: NavigableAppView;
  summary?: string;
}

interface ApprovalCentreViewProps {
  isDark?: boolean;
  userRole: string;
  onNavigateView?: (view: NavigableAppView, context?: { entityType?: string; id?: string; refNo?: string }) => void;
  onPendingCountChange?: (count: number) => void;
}

export default function ApprovalCentreView({
  isDark = false,
  userRole,
  onNavigateView,
  onPendingCountChange,
}: ApprovalCentreViewProps) {
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKind, setFilterKind] = useState("ALL");
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [actingId, setActingId] = useState<string | null>(null);

  const isCanonAdmin = String(userRole || "").toLowerCase().trim() === "admin";

  const getTabHeaders = (withJson = false): Record<string, string> => {
    const h: Record<string, string> = {};
    if (withJson) h["Content-Type"] = "application/json";
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const tok = JSON.parse(raw)?.token;
        if (tok) h["x-tab-session"] = tok;
      }
    } catch {}
    return h;
  };

  const fetchApprovals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/approvals", { cache: "no-store", headers: getTabHeaders(false) });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.items) ? data.items : [];
        setItems(list);
        onPendingCountChange?.(typeof data.pendingCount === "number" ? data.pendingCount : list.length);
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || "Failed to load approval queue.");
      }
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals]);

  const handleAction = async (
    item: ApprovalItem,
    action: "approve" | "reject" | "request_changes"
  ) => {
    const remarks = (remarksMap[item.id] || "").trim();
    if ((action === "reject" || action === "request_changes") && remarks.length < 3) {
      toast.error("Please enter remarks (min 3 characters) before rejecting or requesting changes.");
      return;
    }
    setActingId(item.id);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: getTabHeaders(true),
        body: JSON.stringify({
          approvalKind: item.approvalKind,
          id: item.entityId || item.id,
          action,
          remarks,
          expectedVersion: typeof item.version === "number" ? item.version : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Approval action blocked.");
        return;
      }
      toast.success(
        action === "approve"
          ? `Approved ${item.entityRef}.`
          : action === "reject"
          ? `Rejected ${item.entityRef}.`
          : `Requested changes for ${item.entityRef}.`
      );
      await fetchApprovals();
    } finally {
      setActingId(null);
    }
  };

  const kinds = ["ALL", ...Array.from(new Set(items.map((i) => i.approvalKind)))];
  const visibleItems =
    filterKind === "ALL" ? items : items.filter((i) => i.approvalKind === filterKind);

  return (
    <div className="space-y-2.5">
      <div
        className={`rounded-[8px] border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${
          isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
        }`}
      >
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              Central Approval Centre
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Purchase Orders enforce explicit Admin-only version-bound approval prior to supplier dispatch.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`text-[11.5px] font-medium px-2.5 py-1 rounded-[6px] border ${
              isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"
            }`}
          >
            Pending: {items.length}
          </span>
          <button
            type="button"
            onClick={fetchApprovals}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-[12px] font-medium border transition-colors cursor-pointer ${
              isDark ? "border-[#373F48] hover:bg-[#232A31]" : "border-[#AAB1BA] hover:bg-[#F4F6F8]"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <ContextualReportMenu
            reportType="needs_attention"
            isDark={isDark}
            testId="approvals-report-menu"
            label="Approvals & exceptions report actions"
          />
        </div>
      </div>

      {kinds.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {kinds.map((k) => {
            const active = filterKind === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setFilterKind(k)}
                className={`h-8 px-3 rounded-[8px] text-[11.5px] font-medium whitespace-nowrap border transition-all ${
                  active
                    ? isDark
                      ? "bg-white text-[#080808] border-white"
                      : "bg-[#080808] text-white border-[#080808]"
                    : isDark
                    ? "bg-white/[0.03] border-white/12 hover:bg-white/[0.08]"
                    : "bg-white/70 border-black/10 hover:bg-black/[0.04]"
                }`}
              >
                {k === "ALL" ? `All (${items.length})` : k.replace(/_/g, " ")}
              </button>
            );
          })}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center py-12 opacity-65 text-[13px] gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading authorized approvals...
        </div>
      ) : visibleItems.length === 0 ? (
        <div
          className={`rounded-[8px] border p-6 text-center text-[13px] opacity-65 ${
            isDark ? "bg-[#1B2026] border-[#373F48]" : "bg-[#FFFFFF] border-[#AAB1BA]"
          }`}
        >
          No pending approvals in your authorization scope.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const poLockedForNonAdmin =
              (item.approvalKind === "purchase_order" || item.approvalKind === "PURCHASE_ORDER") && !isCanonAdmin;
            return (
              <div
                key={`${item.approvalKind}-${item.id}`}
                className={`rounded-[8px] border p-3.5 space-y-2.5 ${
                  isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-[6px] border ${
                          isDark ? "bg-white/[0.08] border-white/15" : "bg-black/[0.05] border-black/10"
                        }`}
                      >
                        {item.approvalKind.replace(/_/g, " ")}
                      </span>
                      <span className="text-[13.5px] font-semibold truncate">{item.entityRef}</span>
                      {typeof item.version === "number" && (
                        <span className="text-[11px] opacity-60">v{item.version}</span>
                      )}
                      {poLockedForNonAdmin && (
                        <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-[6px] border border-amber-500/35 text-amber-500">
                          Admin Approval Required
                        </span>
                      )}
                    </div>
                    <div className="text-[13px] font-medium">{item.title}</div>
                    {item.summary && <div className="text-[12px] opacity-70">{item.summary}</div>}
                    <div className="text-[11px] opacity-55">
                      Requested by {item.requestedBy}
                      {item.submittedAt ? ` · ${new Date(item.submittedAt).toLocaleString("en-IN")}` : ""}
                    </div>
                  </div>
                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    {typeof item.amount === "number" && (
                      <div className="text-[14px] font-semibold tabular-nums">
                        ₹{Number(item.amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </div>
                    )}
                    {onNavigateView && (
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateView(item.viewTarget, {
                            entityType: item.entityType,
                            id: item.entityId,
                            refNo: item.entityRef,
                          })
                        }
                        className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[7px] text-[11px] font-medium border ${
                          isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                        }`}
                      >
                        Open
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 border-t border-black/10 dark:border-white/10">
                  <input
                    type="text"
                    value={remarksMap[item.id] || ""}
                    onChange={(e) =>
                      setRemarksMap((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder="Decision remarks (required for reject / changes)"
                    className={`flex-1 h-8 px-3 rounded-[8px] text-[12px] border outline-none ${
                      isDark
                        ? "bg-white/[0.04] border-white/15 placeholder:text-white/40"
                        : "bg-white border-black/15 placeholder:text-black/40"
                    }`}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={actingId === item.id || poLockedForNonAdmin}
                      onClick={() => handleAction(item, "approve")}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium transition-opacity disabled:opacity-40 ${
                        isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={actingId === item.id || poLockedForNonAdmin}
                      onClick={() => handleAction(item, "request_changes")}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] text-[12px] font-medium border disabled:opacity-40 ${
                        isDark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5"
                      }`}
                    >
                      <MessageSquareWarning className="w-3.5 h-3.5" />
                      Request Changes
                    </button>
                    <button
                      type="button"
                      disabled={actingId === item.id || poLockedForNonAdmin}
                      onClick={() => handleAction(item, "reject")}
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] text-[12px] font-medium border disabled:opacity-40 ${
                        isDark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5"
                      }`}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
