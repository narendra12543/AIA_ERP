"use client";

import React, { useEffect, useState } from "react";
import { ShieldAlert, Search, RefreshCw, ChevronLeft, ChevronRight, X, Download, ShieldCheck, ChevronDown, ChevronUp } from "lucide-react";
import { AuditLogEntry } from "../lib/types";

interface ExtendedAuditLogEntry extends AuditLogEntry {
  before_data?: Record<string, any> | null;
  after_data?: Record<string, any> | null;
  changed_fields?: string[] | null;
  prev_hash?: string | null;
  row_hash?: string | null;
}

interface AuditLogsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme?: "dark" | "light";
}

export default function AuditLogsModal({ isOpen, onClose, theme = "dark" }: AuditLogsModalProps) {
  const [logs, setLogs] = useState<ExtendedAuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | number | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<{ verified: boolean; checkedHashedRows: number; breakCount: number } | null>(null);

  const isDark = theme === "dark";

  function getTabToken() {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) return JSON.parse(raw).token || "";
    } catch {}
    return "";
  }

  async function verifyChain() {
    setVerifying(true);
    try {
      const token = getTabToken();
      const res = await fetch("/api/audit-logs?mode=verify_integrity", {
        credentials: "same-origin",
        headers: token ? { "x-tab-session": token } : {},
      });
      if (res.ok) setVerifyStatus(await res.json());
    } finally {
      setVerifying(false);
    }
  }

  async function exportLogs(format: "csv" | "json") {
    const token = getTabToken();
    const params = new URLSearchParams({ page: "1", limit: "250", format });
    if (search.trim()) params.set("q", search.trim());
    if (actionFilter) params.set("action", actionFilter);
    const res = await fetch(`/api/audit-logs?${params.toString()}`, {
      credentials: "same-origin",
      headers: token ? { "x-tab-session": token } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aven360_audit_logs.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  async function fetchLogs(targetPage = page) {
    setLoading(true);
    try {
      let token = "";
      try {
        const raw = sessionStorage.getItem("aven_tab_session");
        if (raw) token = JSON.parse(raw).token || "";
      } catch {}

      const params = new URLSearchParams({ page: String(targetPage), limit: "25" });
      if (search.trim()) params.set("q", search.trim());
      if (actionFilter) params.set("action", actionFilter);

      const res = await fetch(`/api/audit-logs?${params.toString()}`, {
        credentials: "same-origin",
        headers: token ? { "x-tab-session": token } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
        setTotal(data.total || 0);
        setPage(data.page || 1);
        setTotalPages(data.totalPages || 1);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isOpen) {
      fetchLogs(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, actionFilter]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div
        className={`rounded-xl max-w-5xl w-full p-4 sm:p-6 shadow-2xl border max-h-[92vh] flex flex-col ${
          isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
        }`}
      >
        <div className={`flex items-center justify-between border-b pb-3 mb-4 shrink-0 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-lg border ${isDark ? "bg-[#181818] border-[#363636] text-[#FFFFFF]" : "bg-[#F5F5F5] border-[#DADADA] text-[#080808]"}`}>
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-semibold">Security &amp; Activity Audit Logs</h2>
              <p className={`text-[11px] ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`}>
                Total Events: {total} &bull; Passwords, tokens, and secrets are never logged
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-lg transition cursor-pointer ${isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]" : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 mb-3 shrink-0 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && fetchLogs(1)}
              placeholder="Search actor, action, record ref..."
              className={`w-full pl-8 pr-3 py-1.5 rounded-lg border ${
                isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
              }`}
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className={`px-2.5 py-1.5 rounded-lg border ${
              isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
            }`}
          >
            <option value="">All Actions</option>
            <option value="LOGIN_SUCCESS">Login Success</option>
            <option value="LOGIN_FAILED_PASSWORD">Failed Password</option>
            <option value="PASSWORD_CHANGED">Password Changed</option>
            <option value="FORCED_PASSWORD_CHANGED">Forced Password Change</option>
            <option value="USER_CREATED">User Created</option>
            <option value="PERMISSIONS_UPDATED">Permissions Updated</option>
            <option value="COMPANY_PROFILE_UPDATED">Company Profile Updated</option>
            <option value="EMAIL_SENT">Email Sent</option>
          </select>
          <button
            onClick={() => fetchLogs(1)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
              isDark ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]" : "bg-[#F5F5F5] border-[#DADADA] text-[#080808] hover:bg-[#EBEBEB]"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void verifyChain()}
            disabled={verifying}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
              isDark ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]" : "bg-[#F5F5F5] border-[#DADADA] text-[#080808] hover:bg-[#EBEBEB]"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{verifying ? "Verifying..." : "Verify Chain"}</span>
          </button>
          <button
            type="button"
            onClick={() => void exportLogs("csv")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
              isDark ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]" : "bg-[#F5F5F5] border-[#DADADA] text-[#080808] hover:bg-[#EBEBEB]"
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void exportLogs("json")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
              isDark ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]" : "bg-[#F5F5F5] border-[#DADADA] text-[#080808] hover:bg-[#EBEBEB]"
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </button>
        </div>

        {verifyStatus && (
          <div className={`mb-3 px-3 py-2 rounded-lg border text-xs flex items-center justify-between ${
            verifyStatus.verified
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
              : "border-rose-500/30 bg-rose-500/10 text-rose-500"
          }`}>
            <span>
              {verifyStatus.verified
                ? `SHA-256 Hash Chain Verified (${verifyStatus.checkedHashedRows} hashed events intact, 0 breaks)`
                : `Integrity Warning: ${verifyStatus.breakCount} chain mismatch(es) across ${verifyStatus.checkedHashedRows} hashed events`}
            </span>
          </div>
        )}

        {/* Table */}
        <div className={`flex-1 overflow-auto border rounded-lg ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
          <table className="w-full text-left border-collapse text-xs">
            <thead className={isDark ? "bg-[#181818] text-[#B5B5B5]" : "bg-[#F5F5F5] text-[#525252]"}>
              <tr>
                <th className="p-2.5 font-medium">Timestamp</th>
                <th className="p-2.5 font-medium">Actor</th>
                <th className="p-2.5 font-medium">Action</th>
                <th className="p-2.5 font-medium">Module / Ref</th>
                <th className="p-2.5 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-zinc-400">
                    {loading ? "Loading audit logs..." : "No audit events found."}
                  </td>
                </tr>
              ) : (
                logs.map((log) => {
                  const isExp = expandedId === log.id;
                  return (
                    <React.Fragment key={log.id}>
                      <tr
                        onClick={() => setExpandedId(isExp ? null : log.id)}
                        className={`cursor-pointer ${isDark ? "hover:bg-zinc-900/50" : "hover:bg-zinc-50"}`}
                      >
                        <td className="p-2.5 font-mono text-[11px] whitespace-nowrap text-zinc-400">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="p-2.5">
                          <span className="font-semibold">{log.actor_name || log.user_id || "System"}</span>
                        </td>
                        <td className="p-2.5 font-mono text-[11px] text-[#52525B] dark:text-[#A1A1AA]">
                          {log.action}
                          {Array.isArray(log.changed_fields) && log.changed_fields.length > 0 && (
                            <span className="ml-1.5 text-[10px] opacity-70">[{log.changed_fields.join(", ")}]</span>
                          )}
                        </td>
                        <td className="p-2.5 text-[11px]">
                          {log.module || "-"} {log.record_ref ? `(${log.record_ref})` : ""}
                        </td>
                        <td className="p-2.5 flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                              log.outcome === "FAILURE" || log.outcome === "BLOCKED"
                                ? "bg-rose-500/10 text-rose-400"
                                : "bg-emerald-500/10 text-emerald-400"
                            }`}
                          >
                            {log.outcome || "SUCCESS"}
                          </span>
                          {isExp ? <ChevronUp className="w-3.5 h-3.5 opacity-60" /> : <ChevronDown className="w-3.5 h-3.5 opacity-60" />}
                        </td>
                      </tr>
                      {isExp && (
                        <tr className={isDark ? "bg-zinc-900/80" : "bg-zinc-50"}>
                          <td colSpan={5} className="p-3 text-[11px] space-y-2 font-mono">
                            {log.row_hash && (
                              <div className="opacity-75 break-all">
                                Row Hash: {log.row_hash} {log.prev_hash ? `| Prev: ${log.prev_hash.slice(0, 16)}...` : ""}
                              </div>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {log.before_data && (
                                <pre className="p-2 rounded border border-current/15 overflow-auto max-h-40">
                                  Before: {JSON.stringify(log.before_data, null, 2)}
                                </pre>
                              )}
                              <pre className="p-2 rounded border border-current/15 overflow-auto max-h-40">
                                After / Details: {JSON.stringify(log.after_data || log.details || {}, null, 2)}
                              </pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between pt-3 text-xs text-zinc-400 shrink-0">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1 || loading}
              onClick={() => fetchLogs(page - 1)}
              className="p-1.5 rounded border border-zinc-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              disabled={page >= totalPages || loading}
              onClick={() => fetchLogs(page + 1)}
              className="p-1.5 rounded border border-zinc-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
