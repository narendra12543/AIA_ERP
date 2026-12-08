"use client";

import React, { useEffect, useState } from "react";
import {
  X,
  UserPlus,
  Shield,
  Trash2,
  Key,
  Check,
  Lock,
  Unlock,
  RefreshCw,
  LogOut,
  Sliders,
  UserCheck,
  UserX,
  Mail,
  Ban,
  History,
  Eye,
  Send,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RotateCcw,
} from "lucide-react";
import { User } from "../lib/types";
import {
  DEFAULT_STAFF_PERMISSIONS,
  PERMISSION_GROUPS,
  PermissionKey,
  getDefaultPermissionsForRole,
  normalizeRole,
} from "../lib/permissions";

interface UserManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  users: User[];
  onRefreshUsers: () => void;
  currentUserId?: string;
}

export default function UserManagementModal({
  isOpen,
  onClose,
  users,
  onRefreshUsers,
  currentUserId,
}: UserManagementModalProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"Admin" | "Sales" | "Accounts" | "Purchase" | "Store" | "Staff">("Staff");
  const [designation, setDesignation] = useState("");
  const [department, setDepartment] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [mustChangeOnFirst, setMustChangeOnFirst] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingPermUser, setEditingPermUser] = useState<User | null>(null);
  const [selectedPerms, setSelectedPerms] = useState<Set<PermissionKey>>(new Set());
  const [resetTargetUser, setResetTargetUser] = useState<User | null>(null);
  const [tempPassword, setTempPassword] = useState("");
  const [mfaResetTarget, setMfaResetTarget] = useState<User | null>(null);
  const [mfaResetAdminPassword, setMfaResetAdminPassword] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  // Employee Onboarding & Zoho Invitation state
  const [userFilter, setUserFilter] = useState<"all" | "pending" | "completed">("all");
  const [createMode, setCreateMode] = useState<"invite" | "legacy_password">("invite");
  const [inviteMailboxes, setInviteMailboxes] = useState<any[]>([]);
  const [selectedSenderMailboxId, setSelectedSenderMailboxId] = useState<string>("");
  const [onboardingRoles, setOnboardingRoles] = useState<any[]>([]);
  const [stepUpValid, setStepUpValid] = useState<boolean>(false);
  const [adminStepUpPassword, setAdminStepUpPassword] = useState<string>("");
  const [adminStepUpTotp, setAdminStepUpTotp] = useState<string>("");
  const [emailPreview, setEmailPreview] = useState<{ subject: string; html: string; senderEmail: string } | null>(null);
  const [inviteActionUser, setInviteActionUser] = useState<{
    user: User;
    mode: "resend" | "revoke" | "recovery";
  } | null>(null);
  const [recoveryResetMfa, setRecoveryResetMfa] = useState(true);
  const [recoveryResetPasskeys, setRecoveryResetPasskeys] = useState(true);
  const [recoverySendEmail, setRecoverySendEmail] = useState(true);

  // Compact Admin Mailbox Access Management state
  const [modalTab, setModalTab] = useState<"users" | "mailboxes">("users");
  const [mailboxes, setMailboxes] = useState<any[]>([]);
  const [mailboxPerms, setMailboxPerms] = useState<any[]>([]);
  const [mailboxRoles, setMailboxRoles] = useState<any[]>([]);
  const [mailboxAuditLogs, setMailboxAuditLogs] = useState<any[]>([]);
  const [mailboxLoading, setMailboxLoading] = useState(false);
  const [mbxAssignId, setMbxAssignId] = useState("");
  const [mbxSubjectType, setMbxSubjectType] = useState<"role" | "user">("role");
  const [mbxSubjectValue, setMbxSubjectValue] = useState("Sales");
  const [mbxGrantMode, setMbxGrantMode] = useState<"allow" | "restrict">("allow");
  const [inspectUserId, setInspectUserId] = useState<string>("");
  const [inspectRows, setInspectRows] = useState<any[] | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  async function loadMailboxMeta(selectedInspectId?: string) {
    setMailboxLoading(true);
    try {
      const qInspect = selectedInspectId !== undefined ? selectedInspectId : inspectUserId;
      const qs = new URLSearchParams({ includeMeta: "1" });
      if (qInspect) qs.set("inspectUserId", qInspect);
      const res = await fetch(`/api/mail/accounts?${qs.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: getAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const list = Array.isArray(json.mailboxes) ? json.mailboxes : [];
        setMailboxes(list);
        setMailboxPerms(Array.isArray(json.permissions) ? json.permissions : []);
        setMailboxRoles(Array.isArray(json.roles) ? json.roles : []);
        setMailboxAuditLogs(Array.isArray(json.auditLogs) ? json.auditLogs : []);
        if (Array.isArray(json.effectiveInspection)) {
          setInspectRows(json.effectiveInspection);
        }
        if (!mbxAssignId && list[0]?.id) setMbxAssignId(list[0].id);
      }
    } catch {
      // ignore
    } finally {
      setMailboxLoading(false);
    }
  }

  async function inspectUser(uid: string) {
    setInspectUserId(uid);
    if (!uid) {
      setInspectRows(null);
      return;
    }
    setInspectLoading(true);
    try {
      const res = await fetch(`/api/mail/accounts?inspectUserId=${encodeURIComponent(uid)}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: getAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(json.effectiveInspection)) {
        setInspectRows(json.effectiveInspection);
      }
    } finally {
      setInspectLoading(false);
    }
  }

  async function updateMailboxRule(payload: Record<string, any>, successMsg: string) {
    setActionError("");
    setActionSuccess("");
    setBusy(true);
    try {
      const res = await fetch("/api/mail/accounts", {
        method: "PUT",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(json.error || "Failed to update mailbox permission.");
      } else {
        setActionSuccess(successMsg);
        await loadMailboxMeta(inspectUserId);
      }
    } catch {
      setActionError("Network error while updating mailbox access.");
    } finally {
      setBusy(false);
    }
  }

  async function loadOnboardingMeta() {
    try {
      const res = await fetch("/api/users/onboarding", {
        cache: "no-store",
        credentials: "same-origin",
        headers: getAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const mbx = Array.isArray(json.mailboxes) ? json.mailboxes : [];
        setInviteMailboxes(mbx);
        if (!selectedSenderMailboxId && mbx[0]?.id) {
          setSelectedSenderMailboxId(mbx[0].id);
        }
        if (Array.isArray(json.roles)) setOnboardingRoles(json.roles);
        setStepUpValid(Boolean(json.stepUpValid));
      }
    } catch {}
  }

  useEffect(() => {
    if (isOpen) {
      void loadOnboardingMeta();
    }
    if (isOpen && modalTab === "mailboxes") {
      void loadMailboxMeta();
    }
  }, [isOpen, modalTab]);

  if (!isOpen) return null;

  function getAuthHeaders(): HeadersInit {
    let token = "";
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) token = JSON.parse(raw).token || "";
    } catch {}
    return {
      "Content-Type": "application/json",
      ...(token ? { "x-tab-session": token } : {}),
    };
  }

  async function handlePreviewOnboardingEmail(opts?: { targetUserId?: string; mailboxId?: string }) {
    setActionError("");
    setBusy(true);
    try {
      const res = await fetch("/api/users/onboarding", {
        method: "POST",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: "preview_email",
          targetUserId: opts?.targetUserId || undefined,
          senderMailboxId: opts?.mailboxId || selectedSenderMailboxId || undefined,
          name: name || "New Employee",
          email: email || "employee@avenautomation.in",
          role,
          department: department.trim() || undefined,
          designation: designation.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Unable to preview Welcome Email.");
      } else {
        setEmailPreview({
          subject: data.subject,
          html: data.html,
          senderEmail: data.senderEmail,
        });
      }
    } catch {
      setActionError("Network error while building Welcome Email preview.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOnboardingInvite(sendEmail: boolean) {
    setActionError("");
    setActionSuccess("");
    if (!name.trim() || !email.trim()) {
      setActionError("Employee full name and work email are required.");
      return;
    }
    if (sendEmail && !selectedSenderMailboxId) {
      setActionError("Select an authorized Zoho sender mailbox before sending an invitation.");
      return;
    }
    if (!stepUpValid && !adminStepUpPassword) {
      setActionError("Confirm your Admin password for step-up authorization.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/users/onboarding", {
        method: "POST",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: "create_invite",
          name: name.trim(),
          email: email.trim().toLowerCase(),
          role,
          designation: designation.trim() || undefined,
          department: department.trim() || undefined,
          joiningDate: joiningDate || undefined,
          sendEmail,
          senderMailboxId: selectedSenderMailboxId || undefined,
          adminPassword: adminStepUpPassword || undefined,
          adminTotpCode: adminStepUpTotp || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Failed to create employee invitation.");
      } else {
        setStepUpValid(true);
        setAdminStepUpPassword("");
        setAdminStepUpTotp("");
        if (sendEmail && data.emailDelivery && !data.emailDelivery.success) {
          setActionSuccess(
            `Employee created (${data.employeeId || email}), but Zoho delivery failed (${data.emailDelivery.error || "error"}). You can safely retry Send Invitation from the list below.`
          );
        } else {
          setActionSuccess(
            sendEmail
              ? `Employee ${email} created (${data.employeeId || "ID assigned"}) & activation invitation sent via Zoho.`
              : `Invited employee ${email} created (${data.employeeId || "ID assigned"}). Send invitation when ready.`
          );
        }
        setName("");
        setEmail("");
        setPassword("");
        setDesignation("");
        setDepartment("");
        setJoiningDate("");
        setShowAddForm(false);
        onRefreshUsers();
        void loadOnboardingMeta();
      }
    } catch {
      setActionError("Network error while creating employee invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function submitInviteUserAction(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteActionUser) return;
    if (!stepUpValid && !adminStepUpPassword) {
      setActionError("Confirm your Admin password to authorize this onboarding operation.");
      return;
    }
    setActionError("");
    setActionSuccess("");
    setBusy(true);
    const { user: target, mode } = inviteActionUser;
    const actionName =
      mode === "resend"
        ? "resend_invite"
        : mode === "revoke"
        ? "revoke_invite"
        : "admin_reset_onboarding";

    try {
      const res = await fetch("/api/users/onboarding", {
        method: "POST",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: actionName,
          targetUserId: target.id,
          senderMailboxId: selectedSenderMailboxId || undefined,
          adminPassword: adminStepUpPassword || undefined,
          adminTotpCode: adminStepUpTotp || undefined,
          resetMfa: recoveryResetMfa,
          resetPasskeys: recoveryResetPasskeys,
          sendEmail: recoverySendEmail,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Onboarding action failed.");
      } else {
        setStepUpValid(true);
        setAdminStepUpPassword("");
        setAdminStepUpTotp("");
        setInviteActionUser(null);
        setActionSuccess(
          mode === "resend"
            ? `Fresh single-use activation email sent to ${target.email}.`
            : mode === "revoke"
            ? `Pending invitations revoked for ${target.email}.`
            : `Onboarding recovery completed for ${target.email}.`
        );
        onRefreshUsers();
      }
    } catch {
      setActionError("Network error executing onboarding action.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (createMode === "invite") {
      await handleCreateOnboardingInvite(true);
      return;
    }
    setActionError("");
    setActionSuccess("");
    if (password.length < 12) {
      setActionError("Password must be at least 12 characters long.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name,
          email,
          password,
          role,
          designation: designation.trim() || undefined,
          department: department.trim() || undefined,
          joiningDate: joiningDate || undefined,
          mustChangePassword: mustChangeOnFirst,
          permissions: getDefaultPermissionsForRole(role),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Failed to create user.");
      } else {
        setActionSuccess(
          data.employeeId
            ? `User ${email} created (${data.employeeId}).`
            : `User ${email} created.`
        );
        setName("");
        setEmail("");
        setPassword("");
        setDesignation("");
        setDepartment("");
        setJoiningDate("");
        setShowAddForm(false);
        onRefreshUsers();
      }
    } catch {
      setActionError("Network error while creating user.");
    } finally {
      setBusy(false);
    }
  }

  function generateStrongPassword() {
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnopqrstuvwxyz";
    const digits = "23456789";
    const symbols = "!@#$%^&*-_";
    const all = upper + lower + digits + symbols;
    const arr = new Uint32Array(16);
    if (typeof window !== "undefined" && window.crypto) {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 100000);
    }
    const chars = [
      upper[arr[0] % upper.length],
      lower[arr[1] % lower.length],
      digits[arr[2] % digits.length],
      symbols[arr[3] % symbols.length],
    ];
    for (let i = 4; i < 16; i++) chars.push(all[arr[i] % all.length]);
    setPassword(chars.join(""));
  }

  async function handleResetMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaResetTarget || !mfaResetAdminPassword) return;
    setActionError("");
    setActionSuccess("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          action: "reset_mfa",
          targetUserId: mfaResetTarget.id,
          adminPassword: mfaResetAdminPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Failed to reset MFA.");
      } else {
        setActionSuccess(`MFA reset and sessions revoked for ${mfaResetTarget.name}.`);
        setMfaResetTarget(null);
        setMfaResetAdminPassword("");
        onRefreshUsers();
      }
    } catch {
      setActionError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUserAction(id: string, payload: Record<string, any>, successMessage: string) {
    setActionError("");
    setActionSuccess("");
    setBusy(true);
    try {
      const res = await fetch("/api/users", {
        method: "PUT",
        credentials: "same-origin",
        headers: getAuthHeaders(),
        body: JSON.stringify({ id, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Operation failed.");
      } else {
        setActionSuccess(successMessage);
        onRefreshUsers();
      }
    } catch {
      setActionError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUser(id: string) {
    setActionError("");
    setActionSuccess("");
    setBusy(true);
    try {
      const res = await fetch(`/api/users?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Failed to delete user.");
      } else {
        setActionSuccess("User deleted.");
        onRefreshUsers();
      }
    } catch {
      setActionError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  function openPermEditor(u: User) {
    const initial =
      Array.isArray(u.permissions) && u.permissions.length > 0
        ? (u.permissions as PermissionKey[])
        : DEFAULT_STAFF_PERMISSIONS;
    setSelectedPerms(new Set(initial));
    setEditingPermUser(u);
  }

  async function savePermissions() {
    if (!editingPermUser) return;
    await handleUserAction(
      editingPermUser.id,
      { permissions: Array.from(selectedPerms) },
      `Permissions updated for ${editingPermUser.name}.`
    );
    setEditingPermUser(null);
  }

  async function submitTempPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTargetUser) return;
    if (tempPassword.length < 12) {
      setActionError("Temporary password must be at least 12 characters.");
      return;
    }
    await handleUserAction(
      resetTargetUser.id,
      { password: tempPassword },
      `Temporary password set for ${resetTargetUser.name}. User must change it on next login.`
    );
    setTempPassword("");
    setResetTargetUser(null);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div className="bg-[#101010] border border-[#363636] rounded-xl max-w-4xl w-full p-4 sm:p-6 text-[#FFFFFF] shadow-2xl relative max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#363636] pb-3 sm:pb-4 mb-3 sm:mb-4 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="p-2 bg-[#181818] border border-[#363636] rounded-lg">
              <Shield className="w-5 h-5 text-[#B5B5B5]" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-[#FFFFFF] tracking-wide">
                User Management &amp; RBAC Permissions
              </h2>
              <p className="text-[10px] sm:text-xs text-[#B5B5B5]">
                Manage Admin &amp; Staff accounts, granular permissions, password expiry, and active sessions
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-[#B5B5B5] hover:text-[#FFFFFF] rounded-lg hover:bg-[#181818] transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-2 border-b border-[#27272A] pb-3 mb-3 shrink-0">
          <button
            type="button"
            onClick={() => setModalTab("users")}
            data-testid="usermgmt-tab-users"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
              modalTab === "users"
                ? "bg-[#FFFFFF] text-[#080808]"
                : "bg-[#181818] text-[#B5B5B5] hover:text-[#FFFFFF] border border-[#363636]"
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Users &amp; RBAC ({users.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalTab("mailboxes");
              void loadMailboxMeta();
            }}
            data-testid="usermgmt-tab-mailboxes"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
              modalTab === "mailboxes"
                ? "bg-[#FFFFFF] text-[#080808]"
                : "bg-[#181818] text-[#B5B5B5] hover:text-[#FFFFFF] border border-[#363636]"
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Mailbox Access</span>
          </button>
        </div>

        {actionError && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs">
            {actionError}
          </div>
        )}
        {actionSuccess && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs">
            {actionSuccess}
          </div>
        )}

        {modalTab === "mailboxes" ? (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1" data-testid="usermgmt-mailbox-access-panel">
            {/* Connected Mailboxes Overview */}
            <div className="p-3 rounded-lg bg-zinc-900/70 border border-zinc-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Connected &amp; Configured Mailboxes ({mailboxes.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => void loadMailboxMeta()}
                  disabled={mailboxLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-700 bg-zinc-950 text-[11px] text-zinc-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${mailboxLoading ? "animate-spin" : ""}`} /> Refresh
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {mailboxes.map((m) => (
                  <div key={m.id} className="p-2.5 rounded-lg border border-zinc-800 bg-black/50 text-xs space-y-1">
                    <div className="font-semibold text-white truncate">{m.email_address}</div>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded border ${
                          m.connection_status === "Connected"
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : "bg-zinc-800 text-zinc-400 border-zinc-700"
                        }`}
                      >
                        {m.connection_status}
                      </span>
                      {!m.is_enabled && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/30">
                          Disabled
                        </span>
                      )}
                      {m.is_default && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                          Default
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Assign Mailbox to Role or Individual User */}
            <div className="p-3 rounded-lg bg-zinc-900/70 border border-zinc-800 space-y-2.5">
              <div className="text-xs font-semibold text-white">Assign or Restrict Mailbox Access</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
                <select
                  value={mbxAssignId}
                  onChange={(e) => setMbxAssignId(e.target.value)}
                  className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                  aria-label="Select Mailbox to Assign"
                >
                  {mailboxes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.email_address}
                    </option>
                  ))}
                </select>

                <select
                  value={mbxSubjectType}
                  onChange={(e) => {
                    const nextType = e.target.value === "user" ? "user" : "role";
                    setMbxSubjectType(nextType);
                    setMbxSubjectValue(
                      nextType === "role" ? "Sales" : users.find((u) => normalizeRole(u.role) !== "Admin")?.email || ""
                    );
                    if (nextType === "role") setMbxGrantMode("allow");
                  }}
                  className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                  aria-label="Target Type"
                >
                  <option value="role">Role / Custom Role</option>
                  <option value="user">Individual User</option>
                </select>

                {mbxSubjectType === "role" ? (
                  <select
                    value={mbxSubjectValue}
                    onChange={(e) => setMbxSubjectValue(e.target.value)}
                    className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                    aria-label="Target Role"
                  >
                    {["Sales", "Purchase", "Accounts", "Store", "Staff"].map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                    {mailboxRoles
                      .filter((r) => !["admin", "sales", "purchase", "accounts", "store", "staff"].includes(String(r.slug || "").toLowerCase()))
                      .map((r) => (
                        <option key={r.id} value={r.slug}>
                          {r.name} (Custom)
                        </option>
                      ))}
                  </select>
                ) : (
                  <select
                    value={mbxSubjectValue}
                    onChange={(e) => setMbxSubjectValue(e.target.value)}
                    className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                    aria-label="Target User"
                  >
                    <option value="">Select user…</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.email}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={mbxGrantMode}
                  onChange={(e) => setMbxGrantMode(e.target.value === "restrict" ? "restrict" : "allow")}
                  className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                  aria-label="Access Rule Mode"
                >
                  <option value="allow">Allow Mailbox Access</option>
                  {mbxSubjectType === "user" && (
                    <option value="restrict">Restrict User (Override Role)</option>
                  )}
                </select>

                <button
                  type="button"
                  disabled={busy || !mbxAssignId || !mbxSubjectValue}
                  onClick={() =>
                    void updateMailboxRule(
                      {
                        mailbox_id: mbxAssignId,
                        subject_type: mbxSubjectType,
                        subject_value: mbxSubjectValue,
                        restrict: mbxGrantMode === "restrict",
                      },
                      mbxGrantMode === "restrict"
                        ? `Restricted ${mbxSubjectValue} from ${mbxAssignId}.`
                        : `Assigned ${mbxAssignId} to ${mbxSubjectType} ${mbxSubjectValue}.`
                    )
                  }
                  className="px-3 py-1.5 rounded bg-white text-black font-semibold hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
                >
                  Save Rule
                </button>
              </div>
              <p className="text-[11px] text-zinc-400">
                User-specific allow or restrict overrides take precedence over inherited role permissions. Assigning multiple mailboxes grants access to each selected account.
              </p>

              {/* Active Explicit Rules */}
              <div className="space-y-1.5 max-h-40 overflow-y-auto pt-1">
                {mailboxPerms.length === 0 ? (
                  <div className="text-[11px] text-zinc-500">No explicit mailbox permission assignments configured.</div>
                ) : (
                  mailboxPerms.map((p) => {
                    const mbx = mailboxes.find((m) => m.id === p.mailbox_id);
                    const isDeny = p.can_read === false;
                    return (
                      <div
                        key={p.id}
                        className="px-2.5 py-1.5 rounded border border-zinc-800 bg-black/40 text-[11px] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-white">{mbx?.email_address || p.mailbox_id}</span>
                          <span className="text-zinc-500 mx-1.5">&rarr;</span>
                          <span className="uppercase text-[10px] text-zinc-400 mr-1">{p.subject_type}:</span>
                          <span className="font-medium text-zinc-200">{p.subject_value}</span>
                          {isDeny ? (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[9px]">
                              Restricted (Deny)
                            </span>
                          ) : (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 text-[9px]">
                              Allowed
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void updateMailboxRule(
                              {
                                mailbox_id: p.mailbox_id,
                                subject_type: p.subject_type,
                                subject_value: p.subject_value,
                                revoke: true,
                              },
                              `Removed ${p.subject_type} rule (${p.subject_value}) for ${mbx?.email_address || p.mailbox_id}.`
                            )
                          }
                          className="text-rose-400 hover:underline shrink-0 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Effective Per-User Mailbox Permissions Inspector */}
            <div className="p-3 rounded-lg bg-zinc-900/70 border border-zinc-800 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Inspect User Effective Mailbox Permissions</span>
                </span>
                <select
                  value={inspectUserId}
                  onChange={(e) => void inspectUser(e.target.value)}
                  aria-label="Inspect User Mailboxes"
                  className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="">Select user to inspect…</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} — {u.role} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
              {inspectLoading && <div className="text-[11px] text-zinc-400">Calculating effective permissions…</div>}
              {!inspectLoading && inspectUserId && inspectRows && (
                <div className="space-y-1.5">
                  {inspectRows.map((row) => {
                    const targetU = users.find((u) => u.id === inspectUserId);
                    return (
                      <div
                        key={row.mailboxId}
                        className="px-2.5 py-2 rounded border border-zinc-800 bg-black/50 text-[11px] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-white">{row.emailAddress}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                row.authorized
                                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                                  : "bg-zinc-800 text-zinc-400 border-zinc-700"
                              }`}
                            >
                              {row.authorized ? "Authorized" : "Denied / Unassigned"}
                            </span>
                            <span className="text-[10px] text-zinc-400">Source: {row.accessSource}</span>
                          </div>
                        </div>
                        {targetU && normalizeRole(targetU.role) !== "Admin" && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!row.authorized && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMailboxRule(
                                    { mailbox_id: row.mailboxId, subject_type: "user", subject_value: targetU.email },
                                    `Granted ${row.emailAddress} to ${targetU.email}.`
                                  )
                                }
                                className="px-2 py-1 rounded bg-white text-black text-[10px] font-semibold hover:bg-zinc-200 cursor-pointer"
                              >
                                Grant
                              </button>
                            )}
                            {row.authorized && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMailboxRule(
                                    { mailbox_id: row.mailboxId, subject_type: "user", subject_value: targetU.email, restrict: true },
                                    `Restricted ${targetU.email} from ${row.emailAddress}.`
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 text-[10px] cursor-pointer"
                              >
                                <Ban className="w-3 h-3" /> Restrict
                              </button>
                            )}
                            {row.userOverride && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMailboxRule(
                                    {
                                      mailbox_id: row.mailboxId,
                                      subject_type: "user",
                                      subject_value: row.userOverride.subject_value,
                                      revoke: true,
                                    },
                                    `Cleared user override on ${row.emailAddress} for ${targetU.email}.`
                                  )
                                }
                                className="px-2 py-1 rounded border border-zinc-700 text-zinc-300 hover:text-white text-[10px] cursor-pointer"
                              >
                                Clear Override
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Mailbox Permission Audit History */}
            <div className="p-3 rounded-lg bg-zinc-900/70 border border-zinc-800 space-y-2">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-zinc-400" />
                <span>Mailbox Permission Audit History ({mailboxAuditLogs.length})</span>
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto text-[11px]">
                {mailboxAuditLogs.length === 0 ? (
                  <div className="text-zinc-500">No mailbox permission changes logged yet.</div>
                ) : (
                  mailboxAuditLogs.map((log) => (
                    <div key={log.id} className="px-2.5 py-1.5 rounded border border-zinc-800/80 bg-black/40 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-[10px] text-zinc-200 mr-1.5">{log.action}</span>
                        <span className="text-zinc-400">
                          {log.record_ref} &bull; {log.actor_name || log.user_id}
                          {log.details?.subjectValue ? ` (${log.details.subjectType}: ${log.details.subjectValue})` : ""}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-500 shrink-0">
                        {log.created_at ? new Date(log.created_at).toLocaleString() : ""}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-300">System Accounts ({users.length})</span>
              <div className="inline-flex rounded-lg border border-zinc-800 bg-black/50 p-0.5 text-[10px]">
                {(["all", "pending", "completed"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    data-testid={`usermgmt-filter-${f}`}
                    onClick={() => setUserFilter(f)}
                    className={`px-2 py-1 rounded-md font-medium cursor-pointer transition ${
                      userFilter === f ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {f === "all" ? "All" : f === "pending" ? "Onboarding Pending" : "Completed / Active"}
                  </button>
                ))}
              </div>
            </div>
            <button
              data-testid="usermgmt-add-user-btn"
              onClick={() => {
                setShowAddForm(!showAddForm);
                setCreateMode("invite");
              }}
              className="flex items-center gap-1.5 text-xs font-medium bg-white text-black px-3 py-1.5 rounded-lg hover:bg-zinc-200 transition cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{showAddForm ? "Cancel" : "Add & Invite Employee"}</span>
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleCreateUser} className="p-3 sm:p-4 bg-zinc-900 border border-zinc-800 rounded-lg space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider">Create New Account</h3>
                <div className="inline-flex rounded-lg border border-zinc-700 bg-black/60 p-0.5 text-[10px]">
                  <button
                    type="button"
                    data-testid="create-mode-invite"
                    onClick={() => setCreateMode("invite")}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                      createMode === "invite" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Activation Invite (No Shared Password)
                  </button>
                  <button
                    type="button"
                    data-testid="create-mode-legacy"
                    onClick={() => setCreateMode("legacy_password")}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                      createMode === "legacy_password" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Manual Temp Password
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    data-testid="invite-fullname-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sales Executive"
                    className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Work Email</label>
                  <input
                    type="email"
                    required
                    autoComplete="off"
                    data-testid="invite-email-input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="staff@avenautomation.in"
                    className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                  />
                </div>
                {createMode === "legacy_password" ? (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-zinc-400">
                        Temporary Password (Min 12 chars)
                      </label>
                      <button
                        type="button"
                        onClick={generateStrongPassword}
                        className="text-[10px] font-semibold text-[#52525B] dark:text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Generate Strong
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 12 characters"
                      className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-zinc-400 mb-1">
                      Authorized Zoho Sender Mailbox
                    </label>
                    <select
                      data-testid="invite-sender-mailbox-select"
                      value={selectedSenderMailboxId}
                      onChange={(e) => setSelectedSenderMailboxId(e.target.value)}
                      className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                    >
                      {inviteMailboxes.length === 0 ? (
                        <option value="">No connected sender mailbox</option>
                      ) : (
                        inviteMailboxes.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.email_address} ({m.display_name || m.mailbox_type})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Role</label>
                  <select
                    data-testid="invite-role-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value as "Admin" | "Sales" | "Accounts" | "Purchase" | "Store" | "Staff")}
                    className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                  >
                    <option value="Admin">Admin — Full Enterprise Access</option>
                    <option value="Sales">Sales — Quotations &amp; Common Access</option>
                    <option value="Accounts">Accounts — Finance, Reports &amp; Common Access</option>
                    <option value="Purchase">Purchase — Purchase Orders &amp; Common Access</option>
                    <option value="Store">Store — Common Access</option>
                    <option value="Staff">Staff — Staff Portal &amp; Common Access</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Designation (Optional)</label>
                  <input
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. Site Engineer"
                    className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-zinc-400 mb-1">Department (Optional)</label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Operations / Sales / Accounts"
                    className="w-full bg-black border border-zinc-700 rounded px-2.5 py-2 text-white"
                  />
                </div>
              </div>

              {createMode === "invite" && !stepUpValid && (
                <div className="p-2.5 rounded-lg border border-zinc-700 bg-black/50 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[10px] font-semibold text-zinc-400 mb-1">
                      Admin Step-Up Password Required
                    </label>
                    <input
                      type="password"
                      data-testid="invite-admin-stepup-password"
                      value={adminStepUpPassword}
                      onChange={(e) => setAdminStepUpPassword(e.target.value)}
                      placeholder="Enter your Admin password to authorize"
                      className="w-full bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-zinc-400 mb-1">
                      Admin 6-Digit 2FA Code (If MFA Enabled)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={adminStepUpTotp}
                      onChange={(e) => setAdminStepUpTotp(e.target.value.replace(/\D/g, ""))}
                      placeholder="123456"
                      className="w-full bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white font-mono"
                    />
                  </div>
                </div>
              )}

              {createMode === "legacy_password" ? (
                <>
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mustChangeOnFirst}
                      onChange={(e) => setMustChangeOnFirst(e.target.checked)}
                    />
                    <span>Require password change on first login</span>
                  </label>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex items-center gap-1.5 border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-medium px-4 py-2 rounded-lg cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Create Account</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="invite-preview-email-btn"
                    disabled={busy}
                    onClick={() => void handlePreviewOnboardingEmail()}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-700 bg-black hover:bg-zinc-800 text-zinc-200 text-xs font-medium cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview Welcome Email</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="invite-create-only-btn"
                      disabled={busy}
                      onClick={() => void handleCreateOnboardingInvite(false)}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-medium cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Create User</span>
                    </button>
                    <button
                      type="submit"
                      data-testid="invite-create-send-btn"
                      disabled={busy || inviteMailboxes.length === 0}
                      className="flex items-center gap-1.5 bg-white text-black hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Create User &amp; Send Invitation</span>
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          {/* Sanitized Corporate Welcome Email Preview */}
          {emailPreview && (
            <div data-testid="onboarding-email-preview-panel" className="p-3 bg-zinc-950 border border-zinc-700 rounded-lg space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{emailPreview.subject}</div>
                  <div className="text-[10px] text-zinc-400">
                    From: {emailPreview.senderEmail} &bull; Live activation token stays sealed until official Zoho dispatch
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEmailPreview(null)}
                  className="p-1 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="bg-white rounded-lg overflow-hidden border border-zinc-800">
                <iframe
                  title="Welcome Email Preview"
                  srcDoc={emailPreview.html}
                  className="w-full h-80 border-0"
                  sandbox=""
                />
              </div>
            </div>
          )}

          {/* Inline Step-Up Action Panel for Resend / Revoke / Recovery */}
          {inviteActionUser && (
            <form onSubmit={submitInviteUserAction} className="p-3 rounded-lg border border-zinc-700 bg-zinc-900 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-white">
                  {inviteActionUser.mode === "resend"
                    ? `Send / Reissue Single-Use Activation Invite — ${inviteActionUser.user.name}`
                    : inviteActionUser.mode === "revoke"
                    ? `Revoke Pending Activation Invitations — ${inviteActionUser.user.name}`
                    : `Admin-Assisted Onboarding Recovery — ${inviteActionUser.user.name}`}
                </div>
                <button type="button" onClick={() => setInviteActionUser(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(inviteActionUser.mode === "resend" || inviteActionUser.mode === "recovery") && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-zinc-400 mb-1">Zoho Sender Mailbox</label>
                    <select
                      value={selectedSenderMailboxId}
                      onChange={(e) => setSelectedSenderMailboxId(e.target.value)}
                      className="w-full bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                    >
                      {inviteMailboxes.map((m) => (
                        <option key={m.id} value={m.id}>{m.email_address}</option>
                      ))}
                    </select>
                  </div>
                  {inviteActionUser.mode === "recovery" && (
                    <div className="flex flex-col justify-center gap-1 text-[11px] text-zinc-300">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={recoveryResetMfa} onChange={(e) => setRecoveryResetMfa(e.target.checked)} />
                        <span>Reset TOTP 2FA</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={recoveryResetPasskeys} onChange={(e) => setRecoveryResetPasskeys(e.target.checked)} />
                        <span>Revoke Lost Passkeys</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={recoverySendEmail} onChange={(e) => setRecoverySendEmail(e.target.checked)} />
                        <span>Email fresh activation link immediately</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {!stepUpValid && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="password"
                    required
                    value={adminStepUpPassword}
                    onChange={(e) => setAdminStepUpPassword(e.target.value)}
                    placeholder="Admin Password (Step-Up Verification)"
                    className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={adminStepUpTotp}
                    onChange={(e) => setAdminStepUpTotp(e.target.value.replace(/\D/g, ""))}
                    placeholder="Admin 2FA Code (if enabled)"
                    className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setInviteActionUser(null)} className="px-3 py-1.5 rounded border border-zinc-700 text-zinc-300 cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded bg-white text-black font-semibold hover:bg-zinc-200 cursor-pointer"
                >
                  {busy ? "Processing..." : "Confirm & Execute"}
                </button>
              </div>
            </form>
          )}

          {/* Reset Temp Password Inline Box */}
          {resetTargetUser && (
            <form onSubmit={submitTempPassword} className="p-3 bg-amber-950/20 border border-amber-700/40 rounded-lg space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  Admin Password Recovery for {resetTargetUser.name} ({resetTargetUser.email})
                </span>
                <button type="button" onClick={() => setResetTargetUser(null)} className="text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  placeholder="Enter temporary password (min 12 chars)"
                  className="flex-1 bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] font-medium px-4 py-1.5 rounded cursor-pointer"
                >
                  Set &amp; Force Change
                </button>
              </div>
            </form>
          )}

          {/* Staff Permission Matrix Editor */}
          {editingPermUser && (
            <div className="p-3 sm:p-4 bg-[#181818] border border-[#363636] rounded-lg space-y-3">
              <div className="flex items-center justify-between border-b border-[#363636] pb-2">
                <div>
                  <h3 className="text-xs font-semibold text-white">
                    Configure Staff Permissions — {editingPermUser.name}
                  </h3>
                  <p className="text-[10px] text-zinc-400">{editingPermUser.email}</p>
                </div>
                <button onClick={() => setEditingPermUser(null)} className="text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-72 overflow-y-auto pr-1">
                {PERMISSION_GROUPS.map((group) => {
                  const groupKeys = group.items.map((i) => i.key);
                  return (
                    <div key={group.category} className="p-2.5 rounded-lg bg-black/50 border border-zinc-800 space-y-2">
                      <div className="flex items-center justify-between gap-2 border-b border-zinc-800/70 pb-1.5">
                        <span className="text-[11px] font-medium text-[#52525B] dark:text-[#A1A1AA]">{group.category}</span>
                        <div className="flex items-center gap-2 text-[10px]">
                          <button
                            type="button"
                            onClick={() => {
                              const next = new Set(selectedPerms);
                              groupKeys.forEach((k) => next.add(k));
                              setSelectedPerms(next);
                            }}
                            className="text-emerald-400 hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = new Set(selectedPerms);
                              groupKeys.forEach((k) => next.delete(k));
                              setSelectedPerms(next);
                            }}
                            className="text-zinc-400 hover:text-rose-400 hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        {group.items.map((item) => (
                          <label key={item.key} className="flex items-start gap-2 text-[11px] text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedPerms.has(item.key)}
                              onChange={(e) => {
                                const next = new Set(selectedPerms);
                                if (e.target.checked) next.add(item.key);
                                else next.delete(item.key);
                                setSelectedPerms(next);
                              }}
                              className="mt-0.5"
                            />
                            <span>
                              <strong className="font-medium text-white">{item.label}</strong>
                              <span className="block text-[10px] text-zinc-500">{item.description}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setEditingPermUser(null)}
                  className="px-3 py-1.5 text-xs rounded border border-zinc-700 text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={savePermissions}
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-medium rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                >
                  Save Staff Permissions
                </button>
              </div>
            </div>
          )}

          {/* Confirm Admin Password to Reset User MFA */}
          {mfaResetTarget && (
            <form onSubmit={handleResetMfa} className="p-3 rounded-lg border border-zinc-700 bg-zinc-900/70 space-y-2">
              <div className="text-xs font-semibold text-zinc-100">
                Confirm Admin Password to Reset 2FA for {mfaResetTarget.name} ({mfaResetTarget.email})
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={mfaResetAdminPassword}
                  onChange={(e) => setMfaResetAdminPassword(e.target.value)}
                  placeholder="Your Admin Password"
                  className="bg-black border border-zinc-700 rounded px-2.5 py-1.5 text-xs text-white flex-1 min-w-[180px]"
                  required
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 rounded text-xs font-semibold bg-white text-black hover:bg-zinc-200 cursor-pointer"
                >
                  {busy ? "Resetting..." : "Confirm MFA Reset"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMfaResetTarget(null);
                    setMfaResetAdminPassword("");
                  }}
                  className="px-2.5 py-1.5 rounded border border-zinc-700 text-xs text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Users List */}
          <div className="space-y-2.5">
            {users
              .filter((u: any) => {
                if (userFilter === "pending") return Boolean(u.onboarding_required);
                if (userFilter === "completed") return !u.onboarding_required;
                return true;
              })
              .map((u: any) => {
              const canonRole = normalizeRole(u.role);
              const isSelf = u.id === currentUserId;
              const isInactive = u.status === "inactive";
              const isLocked = Boolean(u.locked_until && u.locked_until > Date.now());
              const inv = u.latest_invitation;
              const onbBadge = u.onboarding_required
                ? u.onboarding_device_pending
                  ? "Device Approval Pending"
                  : u.onboarding_status || "Invitation Pending"
                : u.onboarding_status === "Completed"
                ? "Onboarding Completed"
                : "Legacy Exempt";
              return (
                <div
                  key={u.id}
                  data-testid={`user-card-${u.email}`}
                  className="p-3 bg-zinc-900/60 border border-zinc-800 rounded-lg space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center font-medium text-xs text-white shrink-0">
                        {u.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-white truncate">{u.name}</span>
                          {isSelf && (
                            <span className="text-[9px] bg-sky-500/10 text-sky-400 border border-sky-500/30 px-1.5 py-0.5 rounded">
                              You
                            </span>
                          )}
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded border ${
                              isInactive
                                ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            }`}
                          >
                            {isInactive ? "Inactive" : "Active"}
                          </span>
                          {u.approval_status && (
                            <span
                              className={`text-[9px] px-1.5 py-0.5 rounded border ${
                                u.approval_status === "Approved"
                                  ? "bg-sky-500/10 text-sky-400 border-sky-500/30"
                                  : u.approval_status === "Pending Approval"
                                  ? "bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA] border-[#D4D4D8] dark:border-[#38383D]"
                                  : "bg-rose-500/10 text-rose-400 border-rose-500/30"
                              }`}
                            >
                              {u.approval_status}
                            </span>
                          )}
                          {u.mfa_enabled && (
                            <span className="text-[9px] bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.5 rounded">
                              MFA On
                            </span>
                          )}
                          {isLocked && (
                            <span className="text-[9px] bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA] border border-[#D4D4D8] dark:border-[#38383D] px-1.5 py-0.5 rounded">
                              Locked
                            </span>
                          )}
                          {u.must_change_password && (
                            <span className="text-[9px] bg-purple-500/10 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded">
                              PW Reset Req
                            </span>
                          )}
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded border ${
                              u.onboarding_required
                                ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                                : "bg-zinc-800 text-zinc-300 border-zinc-700"
                            }`}
                          >
                            {onbBadge}
                          </span>
                          {u.employee_id && (
                            <span className="text-[9px] font-mono bg-zinc-800 text-zinc-300 border border-zinc-700 px-1.5 py-0.5 rounded">
                              {u.employee_id}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {u.email}
                          {inv?.lastSentAt ? ` • Invite sent via ${inv.senderEmail || "Zoho"}` : ""}
                          {inv?.deliveryStatus === "failed" ? ` • Delivery Failed: ${inv.lastDeliveryError || "Error"}` : ""}
                        </div>
                        {(u.onboarding_required || u.onboarding_status === "Completed") && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[9px] text-zinc-400">
                            <span className={u.onboarding_password_set ? "text-emerald-300" : "text-zinc-500"}>PW:{u.onboarding_password_set ? "✓" : "○"}</span>
                            <span className={u.mfa_enabled ? "text-emerald-300" : "text-zinc-500"}>2FA:{u.mfa_enabled ? "✓" : "○"}</span>
                            <span className={u.primary_passkey_verified ? "text-emerald-300" : "text-zinc-500"}>PK1:{u.primary_passkey_verified ? "✓" : "○"}</span>
                            <span className={u.backup_passkey_verified ? "text-emerald-300" : "text-zinc-500"}>PK2:{u.backup_passkey_verified ? "✓" : "○"}</span>
                            <span className={u.onboarding_recovery_acked ? "text-emerald-300" : "text-zinc-500"}>Rec:{u.onboarding_recovery_acked ? "✓" : "○"}</span>
                            <span className={u.passkey_first_enabled ? "text-emerald-300" : "text-zinc-500"}>PK-First:{u.passkey_first_enabled ? "✓" : "○"}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        value={canonRole}
                        disabled={busy || isSelf}
                        onChange={(e) => handleUserAction(u.id, { role: e.target.value }, `Role updated to ${e.target.value}.`)}
                        className="bg-black border border-zinc-700 rounded px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <option value="Admin">Admin</option>
                        <option value="Sales">Sales</option>
                        <option value="Accounts">Accounts</option>
                        <option value="Purchase">Purchase</option>
                        <option value="Store">Store</option>
                        <option value="Staff">Staff</option>
                      </select>

                      {canonRole !== "Admin" && (
                        <>
                          <button
                            type="button"
                            onClick={() => openPermEditor(u)}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/20 text-[10px] font-semibold cursor-pointer"
                            title="Configure Staff Permissions"
                          >
                            <Sliders className="w-3 h-3" />
                            <span>Permissions</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setModalTab("mailboxes");
                              void loadMailboxMeta(u.id);
                              void inspectUser(u.id);
                            }}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 border border-zinc-700 text-zinc-200 hover:text-white text-[10px] font-semibold cursor-pointer"
                            title="Inspect & Assign Mailboxes"
                          >
                            <Mail className="w-3 h-3" />
                            <span>Mailboxes</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Metadata & Admin Controls Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80 text-[10px] text-zinc-400">
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        Last Login:{" "}
                        <strong className="text-zinc-300">
                          {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "Never"}
                        </strong>
                      </span>
                      <span>
                        PW Expiry:{" "}
                        <strong className="text-zinc-300">
                          {u.password_expires_at ? new Date(u.password_expires_at).toLocaleDateString() : "Baseline on login"}
                        </strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isSelf && u.onboarding_required && (
                        <>
                          <button
                            type="button"
                            data-testid={`user-resend-invite-${u.email}`}
                            onClick={() => setInviteActionUser({ user: u, mode: "resend" })}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-white text-black font-semibold hover:bg-zinc-200 cursor-pointer"
                            title="Send or Reissue Single-Use Activation Invitation"
                          >
                            <Send className="w-3 h-3" />
                            <span>{inv ? "Resend Invite" : "Send Invite"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePreviewOnboardingEmail({ targetUserId: u.id })}
                            className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                            title="Preview Welcome Email"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Preview Email</span>
                          </button>
                          {inv?.status === "pending" && (
                            <button
                              type="button"
                              data-testid={`user-revoke-invite-${u.email}`}
                              onClick={() => setInviteActionUser({ user: u, mode: "revoke" })}
                              className="flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Revoke Invite</span>
                            </button>
                          )}
                        </>
                      )}
                      {!isSelf && (
                        <button
                          type="button"
                          data-testid={`user-recovery-onboarding-${u.email}`}
                          onClick={() => setInviteActionUser({ user: u, mode: "recovery" })}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                          title="Admin-Assisted Onboarding Recovery & Reset"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Recover Setup</span>
                        </button>
                      )}
                      {isLocked && (
                        <button
                          type="button"
                          onClick={() => handleUserAction(u.id, { unlockAccount: true }, `Unlocked ${u.name}.`)}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA] border border-[#D4D4D8] dark:border-[#38383D] cursor-pointer"
                        >
                          <Unlock className="w-3 h-3" />
                          <span>Unlock</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setResetTargetUser(u)}
                        className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                        title="Admin Password Recovery"
                      >
                        <Key className="w-3 h-3" />
                        <span>Reset PW</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUserAction(u.id, { forcePasswordChange: true }, `Forced password change on ${u.name}.`)}
                        className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                        title="Force Password Change & Revoke Sessions"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Force PW</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUserAction(u.id, { revokeSessions: true }, `Sessions revoked for ${u.name}.`)}
                        className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                        title="Revoke All Active Sessions"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Revoke</span>
                      </button>
                      {!isSelf && u.approval_status !== "Approved" && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleUserAction(
                                u.id,
                                { approvalAction: "approve" },
                                `${u.name} approved and activated.`
                              )
                            }
                            className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleUserAction(
                                u.id,
                                { approvalAction: "reject" },
                                `${u.name} rejected.`
                              )
                            }
                            className="flex items-center gap-1 px-2 py-1 rounded bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 cursor-pointer"
                          >
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                      {!isSelf && u.approval_status === "Approved" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(
                              u.id,
                              { approvalAction: "revoke" },
                              `Approval revoked for ${u.name}.`
                            )
                          }
                          className="flex items-center gap-1 px-2 py-1 rounded bg-amber-600/20 hover:bg-amber-600/30 text-[#52525B] dark:text-[#A1A1AA] border border-[#D4D4D8] dark:border-[#38383D] cursor-pointer"
                        >
                          <span>Revoke Approval</span>
                        </button>
                      )}
                      {u.mfa_enabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setMfaResetTarget(u);
                            setMfaResetAdminPassword("");
                            setActionError("");
                            setActionSuccess("");
                          }}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
                          title="Reset User MFA & Revoke Sessions"
                        >
                          <Shield className="w-3 h-3" />
                          <span>Reset MFA</span>
                        </button>
                      )}
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleUserAction(
                                u.id,
                                { status: isInactive ? "active" : "inactive" },
                                `${u.name} ${isInactive ? "activated" : "deactivated"}.`
                              )
                            }
                            className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                          >
                            {isInactive ? <UserCheck className="w-3 h-3 text-emerald-400" /> : <UserX className="w-3 h-3 text-[#52525B] dark:text-[#A1A1AA]" />}
                            <span>{isInactive ? "Activate" : "Deactivate"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u.id)}
                            className="p-1 text-zinc-500 hover:text-rose-400 rounded cursor-pointer"
                            title="Delete User"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
