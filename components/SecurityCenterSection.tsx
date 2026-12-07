"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Shield,
  ShieldCheck,
  Smartphone,
  Activity,
  AlertTriangle,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Lock,
  Trash2,
  Search,
  Users,
  UserCheck,
  ScrollText,
  X,
  BookOpen,
  Monitor,
  Clock,
} from "lucide-react";
import PasskeyManagementCard from "./PasskeyManagementCard";
import StepUpVerificationModal from "./StepUpVerificationModal";

interface SecurityCenterSectionProps {
  theme: "dark" | "light";
  onOpenUserManagement: () => void;
}

type SecuritySubTab = "directory" | "devices_sessions" | "recovery_audit" | "my_security";

export default function SecurityCenterSection({
  theme,
  onOpenUserManagement,
}: SecurityCenterSectionProps) {
  const isDark = theme === "dark";

  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<SecuritySubTab>("directory");
  const [directoryUsers, setDirectoryUsers] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [passkeys, setPasskeys] = useState<any[]>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<any[]>([]);
  const [auditHistory, setAuditHistory] = useState<any[]>([]);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [stepUpValid, setStepUpValid] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [postureFilter, setPostureFilter] = useState("ALL");

  // User Detail Drawer
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  // Personal 2FA Enrollment State
  const [enrollData, setEnrollData] = useState<{
    qrDataUrl: string;
    secret: string;
    manualKey: string;
  } | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Step-Up Verification Modal
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingSecurityPayload, setPendingSecurityPayload] = useState<Record<string, any> | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/security", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setDirectoryUsers(Array.isArray(data?.users) ? data.users : []);
        setDevices(Array.isArray(data?.devices) ? data.devices : []);
        setSessions(Array.isArray(data?.sessions) ? data.sessions : []);
        setAlerts(Array.isArray(data?.alerts) ? data.alerts : []);
        setPasskeys(Array.isArray(data?.passkeys) ? data.passkeys : []);
        setRecoveryRequests(Array.isArray(data?.recoveryRequests) ? data.recoveryRequests : []);
        setAuditHistory(Array.isArray(data?.auditHistory) ? data.auditHistory : []);
        setMfaEnabled(Boolean(data?.currentUserMfaEnabled));
        setStepUpValid(Boolean(data?.currentUserStepUpValid));
      }
    } catch {
      // ignore transient
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSecurityAction(payload: Record<string, any>, bypassPrecheck = false) {
    setStatusMsg(null);
    const stepUpProtected = new Set([
      "revoke_passkey",
      "disable_passkey_first",
      "approve_recovery",
      "reject_recovery",
      "revoke_user_sessions",
      "block_device",
      "revoke_device",
    ]);
    if (!bypassPrecheck && stepUpProtected.has(String(payload.action || "")) && !stepUpValid) {
      setPendingSecurityPayload(payload);
      setStepUpOpen(true);
      return;
    }
    try {
      const res = await fetch("/api/security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingSecurityPayload(payload);
        setStepUpOpen(true);
        return;
      }
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Security action failed." });
        return;
      }
      setStatusMsg({ type: "ok", text: "Security policy updated successfully." });
      await loadData();
    } catch {
      setStatusMsg({ type: "err", text: "Network error performing security action." });
    }
  }

  async function handleStartMfaEnroll() {
    setStatusMsg(null);
    const res = await fetch("/api/auth/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enroll_start" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setEnrollData(data);
    } else {
      setStatusMsg({ type: "err", text: data.error || "Failed to start 2FA enrollment." });
    }
  }

  async function handleConfirmMfaEnroll(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch("/api/auth/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enroll_confirm", code: enrollCode }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setRecoveryCodes(data.recoveryCodes || []);
      setEnrollData(null);
      setEnrollCode("");
      setMfaEnabled(true);
      setStatusMsg({ type: "ok", text: "Two-Factor Authentication activated! Store your recovery codes offline." });
      await loadData();
    } else {
      setStatusMsg({ type: "err", text: data.error || "Invalid authenticator code." });
    }
  }

  async function handleAdminResetMfa(targetUserId: string) {
    if (!window.confirm("Reset 2FA for this user? They must re-enroll MFA on their next password login.")) return;
    const res = await fetch("/api/auth/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "admin_reset", targetUserId }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg({ type: "ok", text: "User 2FA reset and active sessions invalidated." });
      await loadData();
    } else {
      setStatusMsg({ type: "err", text: data?.error || "Failed to reset MFA." });
    }
  }

  const uniqueRoles = useMemo(() => {
    const set = new Set<string>();
    for (const u of directoryUsers) {
      if (u.roleName) set.add(String(u.roleName));
    }
    return Array.from(set).sort();
  }, [directoryUsers]);

  const filteredDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directoryUsers.filter((u) => {
      if (q) {
        const hay = `${u.name || ""} ${u.email || ""} ${u.employeeId || ""} ${u.roleName || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (roleFilter !== "ALL" && u.roleName !== roleFilter) return false;
      if (postureFilter === "PASSKEY_FIRST" && !u.passkey_first_enabled) return false;
      if (postureFilter === "NO_PASSKEY" && u.activePasskeyCount > 0) return false;
      if (postureFilter === "PRIVILEGED" && !u.isPrivileged) return false;
      if (postureFilter === "PENDING_DEVICES" && !(u.pendingDeviceCount > 0)) return false;
      if (postureFilter === "LOCKED" && !u.lockedUntil) return false;
      return true;
    });
  }, [directoryUsers, searchQuery, roleFilter, postureFilter]);

  const selectedUser = useMemo(
    () => directoryUsers.find((u) => u.id === selectedUserId) || null,
    [directoryUsers, selectedUserId]
  );

  const selectedUserPasskeys = useMemo(
    () => (selectedUserId ? passkeys.filter((p) => p.user_id === selectedUserId) : []),
    [passkeys, selectedUserId]
  );
  const selectedUserDevices = useMemo(
    () => (selectedUserId ? devices.filter((d) => d.user_id === selectedUserId) : []),
    [devices, selectedUserId]
  );
  const selectedUserSessions = useMemo(
    () => (selectedUserId ? sessions.filter((s) => s.user_id === selectedUserId) : []),
    [sessions, selectedUserId]
  );
  const selectedUserRecoveries = useMemo(
    () => (selectedUserId ? recoveryRequests.filter((r) => r.user_id === selectedUserId) : []),
    [recoveryRequests, selectedUserId]
  );

  const cardBg = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCardBg = isDark ? "bg-[#161616] border-[#2E2E2E]" : "bg-[#FAFAFA] border-[#E5E5E5]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";
  const inputCls = isDark
    ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#737373]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#737373]";
  const primaryBtnCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] hover:bg-[#E5E5E5]"
    : "bg-[#080808] text-[#FFFFFF] hover:bg-[#1C1C1C]";
  const secondaryBtnCls = isDark
    ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] hover:bg-[#F5F5F5]";

  const pendingDevices = devices.filter((d) => d.approval_status === "Pending Approval");
  const pendingRecoveries = recoveryRequests.filter((r) => r.status === "Pending Approval");
  const unreadAlerts = alerts.filter((a) => !a.acknowledged);
  const passkeyFirstCount = directoryUsers.filter((u) => u.passkey_first_enabled).length;

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className={`rounded-xl border p-5 space-y-4 ${cardBg}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" /> AVEN360 Enterprise Security Center
            </h2>
            <p className={`text-xs mt-0.5 ${mutedCls}`}>
              Centralized identity governance, WebAuthn Passkeys, trusted devices, active sessions, recovery approvals, and security telemetry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-full border text-[11px] font-medium ${secondaryBtnCls}`}
              title="Step-up authorization stays active for 5 minutes after Passkey or Password+MFA confirmation"
            >
              {stepUpValid ? "Admin Step-Up Verified (5m)" : "Step-Up Ready"}
            </span>
            <button
              type="button"
              onClick={loadData}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${secondaryBtnCls}`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Total Accounts</div>
            <div className="text-lg font-semibold mt-0.5">{directoryUsers.length}</div>
          </div>
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Passkey-First</div>
            <div className="text-lg font-semibold mt-0.5">
              {passkeyFirstCount}/{directoryUsers.length}
            </div>
          </div>
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Active Sessions</div>
            <div className="text-lg font-semibold mt-0.5">{sessions.length}</div>
          </div>
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Pending Devices</div>
            <div className="text-lg font-semibold mt-0.5">{pendingDevices.length}</div>
          </div>
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Recovery Queue</div>
            <div className="text-lg font-semibold mt-0.5">{pendingRecoveries.length}</div>
          </div>
          <div className={`p-3 rounded-lg border ${subCardBg}`}>
            <div className={`text-[11px] ${mutedCls}`}>Unread Alerts</div>
            <div className="text-lg font-semibold mt-0.5">{unreadAlerts.length}</div>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            { id: "directory", label: `User Security Directory (${directoryUsers.length})`, icon: Users },
            { id: "devices_sessions", label: `Devices & Sessions (${sessions.length})`, icon: Monitor },
            { id: "recovery_audit", label: `Recovery (${pendingRecoveries.length}) & Audit`, icon: ScrollText },
            { id: "my_security", label: "My Passkeys & 2FA", icon: KeyRound },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as SecuritySubTab)}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active ? `${primaryBtnCls} border-transparent` : secondaryBtnCls
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
            statusMsg.type === "ok"
              ? isDark
                ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
              : isDark
                ? "bg-[#1A1212] border-[#523030] text-[#FCA5A5]"
                : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
          }`}
        >
          {statusMsg.type === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* TAB 1: ALL-USER SECURITY DIRECTORY */}
      {subTab === "directory" && (
        <div className={`rounded-xl border p-5 space-y-4 ${cardBg}`}>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">All-User Security Posture Directory</h3>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>
                Inspect Passkeys, MFA readiness, sessions, trusted devices, and lockouts across all canonical and custom roles.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenUserManagement}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer self-start md:self-auto ${secondaryBtnCls}`}
            >
              Open Full User Management
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative">
              <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedCls}`} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, or employee ID…"
                className={`w-full rounded-lg pl-8 pr-3 py-2 text-xs border outline-none ${inputCls}`}
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className={`rounded-lg px-3 py-2 text-xs border outline-none ${inputCls}`}
            >
              <option value="ALL">All Roles</option>
              {uniqueRoles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              value={postureFilter}
              onChange={(e) => setPostureFilter(e.target.value)}
              className={`rounded-lg px-3 py-2 text-xs border outline-none ${inputCls}`}
            >
              <option value="ALL">All Security States</option>
              <option value="PASSKEY_FIRST">Passkey-First Enabled</option>
              <option value="NO_PASSKEY">No Passkey Enrolled</option>
              <option value="PRIVILEGED">Privileged Accounts Only</option>
              <option value="PENDING_DEVICES">Has Pending Device Approval</option>
              <option value="LOCKED">Currently Locked / Throttled</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={`border-b ${isDark ? "border-[#2E2E2E] text-[#B5B5B5]" : "border-[#E5E5E5] text-[#525252]"}`}>
                  <th className="py-2.5 pr-3 font-medium">User / ID</th>
                  <th className="py-2.5 px-3 font-medium">Role &amp; Privilege</th>
                  <th className="py-2.5 px-3 font-medium">Passkey Status</th>
                  <th className="py-2.5 px-3 font-medium">MFA / Recovery</th>
                  <th className="py-2.5 px-3 font-medium">Sessions &amp; Devices</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isDark ? "divide-[#242424]" : "divide-[#EFEFEF]"}`}>
                {filteredDirectory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={`py-6 text-center ${mutedCls}`}>
                      No matching users found.
                    </td>
                  </tr>
                ) : (
                  filteredDirectory.map((u) => (
                    <tr key={u.id} className={isDark ? "hover:bg-[#161616]" : "hover:bg-[#FAFAFA]"}>
                      <td className="py-3 pr-3">
                        <div className="font-semibold">{u.name}</div>
                        <div className={`text-[11px] ${mutedCls}`}>{u.email}</div>
                        {u.employeeId && (
                          <div className={`text-[10px] font-mono ${mutedCls}`}>{u.employeeId}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium">{u.roleName}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {u.isPrivileged && (
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${secondaryBtnCls}`}>
                              Privileged
                            </span>
                          )}
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                            {u.offboarded_at ? "Offboarded" : u.status}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {u.passkey_first_enabled ? (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                              isDark ? "bg-[#FFFFFF] text-[#080808]" : "bg-[#080808] text-[#FFFFFF]"
                            }`}
                          >
                            Passkey-First ({u.activePasskeyCount})
                          </span>
                        ) : u.activePasskeyCount > 0 ? (
                          <span>
                            {u.activePasskeyCount} Passkey ({u.primaryVerified ? "Verified" : "Unverified"})
                          </span>
                        ) : (
                          <span className={mutedCls}>Not enrolled</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div>{u.mfa_enabled ? "TOTP Enabled" : "TOTP Not Set"}</div>
                        <div className={`text-[11px] ${mutedCls}`}>
                          {u.recoveryReady ? "Recovery Ready" : "Incomplete"} ({u.recoveryCodesCount} codes)
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div>{u.activeSessionCount} active session(s)</div>
                        <div className={`text-[11px] ${mutedCls}`}>
                          {u.trustedDeviceCount} trusted
                          {u.pendingDeviceCount > 0 ? ` · ${u.pendingDeviceCount} pending` : ""}
                        </div>
                        {u.lockedUntil && (
                          <span className="text-[10px] font-semibold text-rose-500">Locked / Throttled</span>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(u.id)}
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${secondaryBtnCls}`}
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DEVICES, SESSIONS & ALERTS */}
      {subTab === "devices_sessions" && (
        <div className="space-y-5">
          {/* Pending & Trusted Devices */}
          <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4" /> Device Approvals &amp; Trusted Devices ({devices.length})
            </h3>
            {devices.length === 0 ? (
              <p className={`text-xs ${mutedCls}`}>No devices registered yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {devices.map((d) => (
                  <div key={d.id} className={`p-3.5 rounded-lg border flex flex-col justify-between gap-2.5 text-xs ${subCardBg}`}>
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {d.device_name || d.browser || "Browser"} on {d.os || "OS"}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${secondaryBtnCls}`}>
                          {d.approval_status}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-1 ${mutedCls}`}>
                        {d.name} ({d.email}) · IP {d.ip_approx || "unknown"}
                      </div>
                      <div className={`text-[10px] mt-0.5 ${mutedCls}`}>
                        Last active: {d.last_activity_at ? new Date(d.last_activity_at).toLocaleString() : "—"}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {d.approval_status === "Pending Approval" && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSecurityAction({ action: "approve_device", deviceId: d.id })}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${primaryBtnCls}`}
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSecurityAction({ action: "reject_device", deviceId: d.id })}
                            className={`px-2.5 py-1 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${secondaryBtnCls}`}
                          >
                            <XCircle className="w-3 h-3" /> Reject
                          </button>
                        </>
                      )}
                      {d.approval_status === "Approved" && (
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "revoke_device", deviceId: d.id })}
                          className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                        >
                          Revoke Device
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Sessions & Alerts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Activity className="w-4 h-4" /> Active Sessions ({sessions.length})
              </h3>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {sessions.length === 0 ? (
                  <p className={`text-xs ${mutedCls}`}>No active sessions.</p>
                ) : (
                  sessions.map((s) => (
                    <div key={s.id} className={`p-3 rounded-lg border flex items-start justify-between gap-2 text-xs ${subCardBg}`}>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium truncate">
                            {s.name} · {s.role}
                          </span>
                          {s.is_current && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                isDark ? "bg-[#FFFFFF] text-[#080808]" : "bg-[#080808] text-[#FFFFFF]"
                              }`}
                            >
                              Current Session
                            </span>
                          )}
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                            {s.auth_method || "password"}
                          </span>
                          {s.passkey_label && (
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                              Passkey: {s.passkey_label}
                            </span>
                          )}
                        </div>
                        <div className={`text-[11px] truncate ${mutedCls}`}>
                          {s.email} · {s.device_name || (s.device_browser ? `${s.device_browser}${s.device_os ? ` on ${s.device_os}` : ""}` : s.user_agent ? s.user_agent.slice(0, 48) : "Unbound device")} · IP {s.ip_approx || "n/a"}
                        </div>
                        <div className={`text-[10px] ${mutedCls}`}>
                          Signed in: {s.created_at ? new Date(s.created_at).toLocaleString() : "—"} · Expires: {new Date(s.expires_at).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSecurityAction({ action: "revoke_session", sessionId: s.id })}
                        className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer shrink-0 ${secondaryBtnCls}`}
                      >
                        Revoke
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" /> Security Alerts ({unreadAlerts.length} Unread)
              </h3>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {alerts.length === 0 ? (
                  <p className={`text-xs ${mutedCls}`}>No security alerts recorded.</p>
                ) : (
                  alerts.map((a) => (
                    <div key={a.id} className={`p-3 rounded-lg border flex items-start justify-between gap-2 text-xs ${subCardBg}`}>
                      <div>
                        <div className="font-semibold">{a.title}</div>
                        <div className={`text-[11px] mt-0.5 ${mutedCls}`}>{a.message}</div>
                      </div>
                      {!a.acknowledged && (
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "acknowledge_alert", alertId: a.id })}
                          className={`px-2.5 py-1 rounded border text-[10px] font-medium cursor-pointer shrink-0 ${secondaryBtnCls}`}
                        >
                          Ack
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RECOVERY REQUESTS, AUDIT HISTORY & EMERGENCY GUIDE */}
      {subTab === "recovery_audit" && (
        <div className="space-y-5">
          {/* Controlled Recovery Approval Queue */}
          <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <UserCheck className="w-4 h-4" /> Account Recovery Requests ({recoveryRequests.length})
            </h3>
            {recoveryRequests.length === 0 ? (
              <p className={`text-xs ${mutedCls}`}>No recovery requests submitted.</p>
            ) : (
              <div className="space-y-2">
                {recoveryRequests.map((r) => (
                  <div key={r.id} className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${subCardBg}`}>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{r.user_name || r.requested_email}</span>
                        <span className={`text-[11px] ${mutedCls}`}>{r.requested_email}</span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${secondaryBtnCls}`}>
                          {r.status}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-1 ${mutedCls}`}>
                        Reason: {r.reason || "Lost Passkey"} · IP {r.ip_approx || "n/a"} ·{" "}
                        {new Date(r.created_at).toLocaleString()}
                      </div>
                    </div>
                    {r.status === "Pending Approval" && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "approve_recovery", requestId: r.id })}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          Approve Recovery
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "reject_recovery", requestId: r.id })}
                          className={`px-3 py-1.5 rounded-lg border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Auth & Security Audit Trail */}
          <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <ScrollText className="w-4 h-4" /> Recent Authentication &amp; Security Events
            </h3>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {auditHistory.length === 0 ? (
                <p className={`text-xs ${mutedCls}`}>No recent security events logged.</p>
              ) : (
                auditHistory.map((ev) => (
                  <div key={ev.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-3 text-xs ${subCardBg}`}>
                    <div className="min-w-0">
                      <span className="font-mono font-semibold">{ev.action}</span>
                      <span className={`ml-2 ${mutedCls}`}>
                        by {ev.actor_name || ev.user_id || "system"} ({ev.outcome || "INFO"})
                      </span>
                    </div>
                    <div className={`text-[10px] shrink-0 flex items-center gap-1 ${mutedCls}`}>
                      <Clock className="w-3 h-3" />
                      {new Date(ev.created_at).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Single-Owner Offline Emergency Recovery Guide */}
          <div className={`rounded-xl border p-5 space-y-2.5 text-xs ${cardBg}`}>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <BookOpen className="w-4 h-4" /> Single-Owner Offline Emergency Recovery Procedure
            </h3>
            <p className={mutedCls}>
              To guarantee the sole AVEN360 Administrator can never be locked out even if every device is lost:
            </p>
            <ol className={`list-decimal pl-5 space-y-1.5 ${mutedCls}`}>
              <li>
                Enroll at least one <strong className="text-current">Backup Passkey</strong> on a secondary device or hardware FIDO2 Security Key stored offline.
              </li>
              <li>
                Print and store your <strong className="text-current">8 single-use MFA Recovery Codes</strong> in your company physical safe.
              </li>
              <li>
                In total device loss, choose <strong className="text-current">Need help signing in? → Use a Recovery Code</strong> on the Login screen with your password and a physical recovery code (password expiry remains strictly enforced).
              </li>
              <li>
                If both Passkeys and all printed Recovery Codes are permanently unavailable, only direct authenticated PostgreSQL administrator maintenance can clear <code className="font-mono">passkey_first_enabled</code> and reset credentials with mandatory password rotation.
              </li>
            </ol>
          </div>
        </div>
      )}

      {/* TAB 4: MY PASSKEYS & PERSONAL 2FA */}
      {subTab === "my_security" && (
        <div className="space-y-5">
          <PasskeyManagementCard theme={theme} onStatusChange={loadData} />

          <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Shield className="w-4 h-4" /> Personal Two-Factor Authenticator (TOTP Recovery Backup)
                </h3>
                <p className={`text-xs mt-0.5 ${mutedCls}`}>
                  {mfaEnabled
                    ? "TOTP Authenticator MFA is active as an additional verification factor and recovery safeguard."
                    : "Enroll Google Authenticator / Authy / Microsoft Authenticator for account recovery backup."}
                </p>
              </div>
              {!mfaEnabled && !enrollData && (
                <button
                  type="button"
                  onClick={handleStartMfaEnroll}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${primaryBtnCls}`}
                >
                  <KeyRound className="w-3.5 h-3.5" /> Enroll 2FA Authenticator
                </button>
              )}
              {mfaEnabled && (
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 ${
                    isDark ? "bg-[#111A14] border border-[#284231] text-[#A7F3D0]" : "bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534]"
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 2FA Protected
                </span>
              )}
            </div>

            {enrollData && (
              <form onSubmit={handleConfirmMfaEnroll} className={`mt-2 p-4 rounded-lg border flex flex-col md:flex-row gap-4 items-center ${subCardBg}`}>
                <img src={enrollData.qrDataUrl} alt="2FA QR Code" className="w-36 h-36 bg-white p-2 rounded-lg" />
                <div className="space-y-2.5 flex-1">
                  <div className="text-xs font-semibold">1. Scan QR Code in your Authenticator App</div>
                  <div className={`text-[11px] font-mono break-all ${mutedCls}`}>Manual Key: {enrollData.manualKey}</div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={enrollCode}
                      onChange={(e) => setEnrollCode(e.target.value)}
                      placeholder="Enter 6-digit code"
                      className={`px-3 py-2 rounded-lg border text-sm font-mono w-44 outline-none ${inputCls}`}
                      required
                    />
                    <button type="submit" className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${primaryBtnCls}`}>
                      Verify &amp; Enable
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnrollData(null)}
                      className={`px-3 py-2 rounded-lg border text-xs cursor-pointer ${secondaryBtnCls}`}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            )}

            {recoveryCodes && (
              <div className={`p-4 rounded-lg border space-y-2 ${subCardBg}`}>
                <div className="text-xs font-semibold">
                  Save Your Single-Use Recovery Codes Offline (Shown Once):
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                  {recoveryCodes.map((c) => (
                    <div key={c} className={`px-2 py-1.5 rounded border text-center ${secondaryBtnCls}`}>
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* INDIVIDUAL USER SECURITY DETAIL DRAWER / MODAL */}
      {selectedUser && (
        <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex justify-end">
          <div
            className={`w-full max-w-xl h-full overflow-y-auto border-l p-6 space-y-5 shadow-2xl ${cardBg}`}
            role="dialog"
            aria-label={`Security Details for ${selectedUser.name}`}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#DADADA] dark:border-[#2E2E2E]">
              <div>
                <h3 className="text-base font-semibold">{selectedUser.name}</h3>
                <p className={`text-xs ${mutedCls}`}>
                  {selectedUser.email} {selectedUser.employeeId ? `· ${selectedUser.employeeId}` : ""}
                </p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${secondaryBtnCls}`}>
                    {selectedUser.roleName}
                  </span>
                  {selectedUser.isPrivileged && (
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${primaryBtnCls}`}>
                      Privileged Account
                    </span>
                  )}
                  <span className={`px-2 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                    {selectedUser.passkey_first_enabled ? "Passkey-First Enabled" : "Password + MFA Flow"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                aria-label="Close Security Drawer"
                className={`p-1.5 rounded-lg border cursor-pointer ${secondaryBtnCls}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Passkeys Section */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider">
                  Enrolled Passkeys ({selectedUserPasskeys.filter((p) => !p.revoked_at).length} Active)
                </h4>
                {selectedUser.passkey_first_enabled && (
                  <button
                    type="button"
                    onClick={() => handleSecurityAction({ action: "disable_passkey_first", userId: selectedUser.id })}
                    className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    Disable Passkey-First
                  </button>
                )}
              </div>
              {selectedUserPasskeys.length === 0 ? (
                <p className={`text-xs ${mutedCls}`}>No Passkeys enrolled for this user.</p>
              ) : (
                <div className="space-y-2">
                  {selectedUserPasskeys.map((pk) => (
                    <div key={pk.id} className={`p-3 rounded-lg border flex items-center justify-between gap-2 text-xs ${subCardBg}`}>
                      <div className="min-w-0">
                        <div className="font-semibold flex items-center gap-1.5">
                          <span className="truncate">{pk.label}</span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                            {pk.is_backup ? "Backup" : "Primary"}
                          </span>
                          {pk.revoked_at ? (
                            <span className="text-[10px] text-rose-500 font-semibold">Revoked</span>
                          ) : pk.verified_at ? (
                            <span className="text-[10px] text-emerald-500 font-semibold">Verified</span>
                          ) : (
                            <span className="text-[10px] text-amber-500 font-semibold">Unverified</span>
                          )}
                        </div>
                        <div className={`text-[10px] mt-0.5 ${mutedCls}`}>
                          {pk.backed_up ? "Synced" : "Device-bound"} · Last used:{" "}
                          {pk.last_used_at ? new Date(pk.last_used_at).toLocaleString() : "Never"}
                        </div>
                      </div>
                      {!pk.revoked_at && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSecurityAction({
                              action: "revoke_passkey",
                              passkeyId: pk.id,
                              reason: "Revoked via Security Center",
                            })
                          }
                          className={`px-2.5 py-1 rounded border text-[11px] flex items-center gap-1 cursor-pointer shrink-0 ${secondaryBtnCls}`}
                        >
                          <Trash2 className="w-3 h-3" /> Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active Sessions */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider">
                  Active Sessions ({selectedUserSessions.length})
                </h4>
                {selectedUserSessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSecurityAction({ action: "revoke_user_sessions", userId: selectedUser.id })}
                    className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    Revoke All Sessions
                  </button>
                )}
              </div>
              {selectedUserSessions.length === 0 ? (
                <p className={`text-xs ${mutedCls}`}>No active sessions for this user.</p>
              ) : (
                <div className="space-y-2">
                  {selectedUserSessions.map((s) => (
                    <div key={s.id} className={`p-2.5 rounded-lg border flex items-start justify-between gap-2 text-xs ${subCardBg}`}>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">
                          <span>{s.auth_method || "password"}</span>
                          {s.is_current && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                isDark ? "bg-[#FFFFFF] text-[#080808]" : "bg-[#080808] text-[#FFFFFF]"
                              }`}
                            >
                              Current Session
                            </span>
                          )}
                          {s.passkey_label && (
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                              {s.passkey_label}
                            </span>
                          )}
                        </div>
                        <div className={`text-[10px] truncate ${mutedCls}`}>
                          {s.device_name || (s.device_browser ? `${s.device_browser}${s.device_os ? ` on ${s.device_os}` : ""}` : s.user_agent ? s.user_agent.slice(0, 48) : "Unbound device")} · IP {s.ip_approx || "n/a"}
                        </div>
                        <div className={`text-[10px] ${mutedCls}`}>
                          Signed in: {s.created_at ? new Date(s.created_at).toLocaleString() : "—"} · Expires: {new Date(s.expires_at).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSecurityAction({ action: "revoke_session", sessionId: s.id })}
                        className={`px-2 py-1 rounded border text-[10px] cursor-pointer shrink-0 ${secondaryBtnCls}`}
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Devices & MFA Actions */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider">
                  Devices ({selectedUserDevices.length}) &amp; Recovery Controls
                </h4>
                {selectedUser.mfa_enabled && (
                  <button
                    type="button"
                    onClick={() => handleAdminResetMfa(selectedUser.id)}
                    className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    Reset TOTP 2FA
                  </button>
                )}
              </div>
              {selectedUserDevices.length === 0 ? (
                <p className={`text-xs ${mutedCls}`}>No trusted/pending devices recorded.</p>
              ) : (
                <div className="space-y-2">
                  {selectedUserDevices.map((d) => (
                    <div key={d.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs ${subCardBg}`}>
                      <div>
                        <div className="font-medium">
                          {d.device_name || d.browser || "Device"} · {d.os}
                        </div>
                        <div className={`text-[10px] ${mutedCls}`}>
                          {d.approval_status} · IP {d.ip_approx || "n/a"}
                        </div>
                      </div>
                      {d.approval_status === "Pending Approval" ? (
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "approve_device", deviceId: d.id })}
                          className={`px-2.5 py-1 rounded text-[10px] font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          Approve
                        </button>
                      ) : d.approval_status === "Approved" ? (
                        <button
                          type="button"
                          onClick={() => handleSecurityAction({ action: "revoke_device", deviceId: d.id })}
                          className={`px-2.5 py-1 rounded border text-[10px] cursor-pointer ${secondaryBtnCls}`}
                        >
                          Revoke
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedUserRecoveries.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider">Recovery History</h4>
                {selectedUserRecoveries.map((r) => (
                  <div key={r.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 text-xs ${subCardBg}`}>
                    <div>
                      <div className="font-medium">{r.status}</div>
                      <div className={`text-[10px] ${mutedCls}`}>{r.reason}</div>
                    </div>
                    {r.status === "Pending Approval" && (
                      <button
                        type="button"
                        onClick={() => handleSecurityAction({ action: "approve_recovery", requestId: r.id })}
                        className={`px-2.5 py-1 rounded text-[10px] font-semibold cursor-pointer ${primaryBtnCls}`}
                      >
                        Approve
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADMIN STEP-UP MODAL */}
      <StepUpVerificationModal
        open={stepUpOpen}
        theme={theme}
        purpose="security_admin"
        title="Security Center Authorization"
        description="Verify your identity to apply this administrative security change."
        hasVerifiedPasskey={passkeys.some((p) => !p.revoked_at && p.verified_at)}
        mfaEnabled={mfaEnabled}
        onVerified={async () => {
          setStepUpOpen(false);
          setStepUpValid(true);
          const payload = pendingSecurityPayload;
          setPendingSecurityPayload(null);
          if (payload) await handleSecurityAction(payload, true);
        }}
        onCancel={() => {
          setStepUpOpen(false);
          setPendingSecurityPayload(null);
        }}
      />
    </div>
  );
}
