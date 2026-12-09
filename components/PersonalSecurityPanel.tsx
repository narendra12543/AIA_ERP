"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
} from "lucide-react";
import PasskeyManagementCard from "./PasskeyManagementCard";

interface PersonalSecurityPanelProps {
  theme: "dark" | "light";
  onOpenChangePassword?: () => void;
  onStatusChange?: () => void;
  showSessionsAndDevices?: boolean;
  sectionMode?: "all" | "security_only" | "devices_sessions_only";
  externalData?: {
    account: PersonalAccountSummary | null;
    stepUpValid: boolean;
    sessions: any[];
    devices: any[];
  } | null;
  onExternalReload?: () => Promise<void> | void;
}

function getTabSessionHeaders(includeJson = false): Record<string, string> {
  const h: Record<string, string> = {};
  if (includeJson) h["Content-Type"] = "application/json";
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const tok = JSON.parse(raw)?.token;
        if (tok) h["x-tab-session"] = tok;
      }
    } catch {}
  }
  return h;
}

interface PersonalAccountSummary {
  id: string;
  email: string;
  name: string;
  role: string;
  isPrivileged: boolean;
  mfaEnabled: boolean;
  mfaEnrolledAt?: string | null;
  recoveryCodesRemaining: number;
  passkeyFirstEnabled: boolean;
  passkeyEnrolledAt?: string | null;
  passwordExpiresAt?: string | null;
}

export default function PersonalSecurityPanel({
  theme,
  onOpenChangePassword,
  onStatusChange,
  showSessionsAndDevices = true,
  sectionMode = "all",
  externalData,
  onExternalReload,
}: PersonalSecurityPanelProps) {
  const isDark = theme === "dark";

  const cardBg = isDark ? "bg-[#101010] border-[#262626] text-[#F5F5F5]" : "bg-[#FFFFFF] border-[#E0E0E0] text-[#080808]";
  const subCardBg = isDark ? "bg-[#080808] border-[#262626]" : "bg-[#FAFAFA] border-[#E6E6E6]";
  const mutedCls = isDark ? "text-[#9A9A9A]" : "text-[#666666]";
  const inputCls = isDark
    ? "bg-[#0A0A0A] border-[#333333] text-[#F5F5F5] placeholder-[#6B6B6B]"
    : "bg-[#FFFFFF] border-[#D4D4D4] text-[#080808] placeholder-[#8C8C8C]";
  const primaryBtnCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] hover:bg-[#E5E5E5]"
    : "bg-[#080808] text-[#FFFFFF] hover:bg-[#262626]";
  const secondaryBtnCls = isDark
    ? "bg-[#161616] border-[#303030] text-[#E5E5E5] hover:bg-[#202020]"
    : "bg-[#FFFFFF] border-[#D4D4D4] text-[#171717] hover:bg-[#F5F5F5]";

  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<PersonalAccountSummary | null>(null);
  const [stepUpValid, setStepUpValid] = useState(false);
  const [sessions, setSessions] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [passkeyRefreshTick, setPasskeyRefreshTick] = useState(0);

  // TOTP Enrollment state
  const [enrollData, setEnrollData] = useState<{
    qrDataUrl: string;
    manualKey: string;
    challengeToken: string;
  } | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [enrollPassword, setEnrollPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Recovery regeneration state
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState("");
  const [regenTotp, setRegenTotp] = useState("");

  // Inline password prompt for device revocation when step-up hasn't occurred
  const [devicePromptId, setDevicePromptId] = useState<string | null>(null);
  const [devicePassword, setDevicePassword] = useState("");

  const loadPersonal = useCallback(
    async (signal?: AbortSignal) => {
      if (externalData !== undefined) {
        if (externalData) {
          setAccount(externalData.account || null);
          setStepUpValid(Boolean(externalData.stepUpValid));
          setSessions(Array.isArray(externalData.sessions) ? externalData.sessions : []);
          setDevices(Array.isArray(externalData.devices) ? externalData.devices : []);
        }
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetch("/api/auth/personal-security", {
          cache: "no-store",
          signal,
          headers: getTabSessionHeaders(),
        });
        if (signal?.aborted) return;
        if (res.ok) {
          const data = await res.json();
          setAccount(data?.account || null);
          setStepUpValid(Boolean(data?.stepUpValid));
          setSessions(Array.isArray(data?.sessions) ? data.sessions : []);
          setDevices(Array.isArray(data?.devices) ? data.devices : []);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          // ignore transient
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [externalData]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPersonal(controller.signal);
    return () => controller.abort();
  }, [loadPersonal]);

  const reloadNow = useCallback(async () => {
    if (onExternalReload) {
      await onExternalReload();
    } else {
      await loadPersonal();
    }
  }, [onExternalReload, loadPersonal]);

  async function handleStartMfaEnroll() {
    setStatusMsg(null);
    setBusyAction("mfa_start");
    try {
      const res = await fetch("/api/auth/mfa", { method: "GET", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Failed to initialize 2FA enrollment." });
        return;
      }
      if (data?.mfaEnabled) {
        await loadPersonal();
        setStatusMsg({ type: "ok", text: "Two-Factor Authenticator is already active on this account." });
        return;
      }
      setEnrollData({
        qrDataUrl: data.qrDataUrl,
        manualKey: data.manualKey,
        challengeToken: data.challengeToken,
      });
      setEnrollCode("");
      setEnrollPassword("");
    } catch {
      setStatusMsg({ type: "err", text: "Network error while starting 2FA enrollment." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmMfaEnroll(e: React.FormEvent) {
    e.preventDefault();
    if (!enrollData?.challengeToken) return;
    setStatusMsg(null);
    setBusyAction("mfa_confirm");
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enroll_confirm",
          challengeToken: enrollData.challengeToken,
          code: enrollCode,
          currentPassword: enrollPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Failed to verify 2FA authenticator code." });
        return;
      }
      setEnrollData(null);
      setEnrollCode("");
      setEnrollPassword("");
      setRecoveryCodes(Array.isArray(data?.recoveryCodes) ? data.recoveryCodes : null);
      setCopiedCodes(false);
      setAccount((prev) =>
        prev
          ? {
              ...prev,
              mfaEnabled: true,
              recoveryCodesRemaining: Array.isArray(data?.recoveryCodes)
                ? data.recoveryCodes.length
                : prev.recoveryCodesRemaining,
            }
          : prev
      );
      setStatusMsg({ type: "ok", text: data?.message || "Two-Factor Authenticator enabled successfully." });
      setPasskeyRefreshTick((t) => t + 1);
      await reloadNow();
      onStatusChange?.();
    } catch {
      setStatusMsg({ type: "err", text: "Network error confirming 2FA enrollment." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegenerateRecoveryCodes(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setBusyAction("regen_recovery");
    try {
      const res = await fetch("/api/auth/personal-security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "regenerate_recovery_codes",
          currentPassword: regenPassword,
          totpCode: regenTotp,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Could not regenerate recovery codes." });
        return;
      }
      setRecoveryCodes(Array.isArray(data?.recoveryCodes) ? data.recoveryCodes : null);
      setCopiedCodes(false);
      setRegenOpen(false);
      setRegenPassword("");
      setRegenTotp("");
      setStatusMsg({ type: "ok", text: data?.message || "Recovery codes regenerated." });
      await reloadNow();
      onStatusChange?.();
    } catch {
      setStatusMsg({ type: "err", text: "Network error regenerating recovery codes." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setStatusMsg(null);
    setBusyAction(`sess_${sessionId}`);
    try {
      const res = await fetch("/api/auth/personal-security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke_my_session", sessionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Failed to revoke session." });
        return;
      }
      setStatusMsg({ type: "ok", text: "Session signed out and revoked." });
      await reloadNow();
      onStatusChange?.();
    } catch {
      setStatusMsg({ type: "err", text: "Network error revoking session." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeOtherSessions() {
    setStatusMsg(null);
    setBusyAction("revoke_others");
    try {
      const res = await fetch("/api/auth/personal-security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke_other_sessions" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Failed to revoke other sessions." });
        return;
      }
      setStatusMsg({ type: "ok", text: "All other active sessions for your account have been signed out." });
      await reloadNow();
      onStatusChange?.();
    } catch {
      setStatusMsg({ type: "err", text: "Network error signing out other sessions." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeDevice(deviceId: string, suppliedPassword?: string) {
    setStatusMsg(null);
    setBusyAction(`dev_${deviceId}`);
    try {
      const res = await fetch("/api/auth/personal-security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "revoke_my_device",
          deviceId,
          ...(suppliedPassword ? { currentPassword: suppliedPassword } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setDevicePromptId(deviceId);
        setDevicePassword("");
        setStatusMsg({ type: "err", text: "Confirm your current password below to revoke this device." });
        return;
      }
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data?.error || "Failed to revoke device." });
        return;
      }
      setDevicePromptId(null);
      setDevicePassword("");
      setStatusMsg({ type: "ok", text: "Device revoked and its active sessions signed out." });
      await reloadNow();
      onStatusChange?.();
    } catch {
      setStatusMsg({ type: "err", text: "Network error revoking device." });
    } finally {
      setBusyAction(null);
    }
  }

  async function copyCodesToClipboard() {
    if (!recoveryCodes || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopiedCodes(true);
    } catch {
      // ignore clipboard restrictions
    }
  }

  const mfaEnabled = Boolean(account?.mfaEnabled);
  const otherSessionsCount = sessions.filter((s) => !s.is_current).length;
  const showSecurityBlocks = sectionMode === "all" || sectionMode === "security_only";
  const showSessionDeviceBlocks =
    showSessionsAndDevices && (sectionMode === "all" || sectionMode === "devices_sessions_only");

  if (loading && !account) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-xs opacity-70">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading personal security state...</span>
      </div>
    );
  }

  return (
    <div data-testid="personal-security-panel" className="space-y-5">
      {statusMsg && (
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
            statusMsg.type === "ok"
              ? isDark
                ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
              : isDark
              ? "bg-[#221215] border-[#522026] text-[#FECDD3]"
              : "bg-[#FFF1F2] border-[#FECDD3] text-[#9F1239]"
          }`}
        >
          {statusMsg.type === "ok" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* 1. Password Management Bar (Optional when Change Password callback provided) */}
      {showSecurityBlocks && (
        <>
          {onOpenChangePassword && (
            <div className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${cardBg}`}>
              <div>
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Lock className="w-4 h-4" /> Account Password
                </div>
                <p className={`text-xs mt-0.5 ${mutedCls}`}>
                  {account?.passwordExpiresAt
                    ? `Password expires on ${new Date(account.passwordExpiresAt).toLocaleDateString()}.`
                    : "Rotate your AVEN360 Secure Access password at any time."}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenChangePassword}
                className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${secondaryBtnCls}`}
              >
                <KeyRound className="w-3.5 h-3.5" /> Change Password
              </button>
            </div>
          )}

          {/* 2. Passkeys & Passkey-First Authentication */}
          <PasskeyManagementCard
            theme={theme}
            refreshTrigger={passkeyRefreshTick}
            onStatusChange={() => {
              void reloadNow();
              onStatusChange?.();
            }}
          />

          {/* 3. Personal Two-Factor Authenticator (TOTP 2FA) & Recovery Codes */}
      <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Shield className="w-4 h-4" /> Personal Two-Factor Authenticator (TOTP 2FA)
            </h3>
            <p className={`text-xs mt-0.5 ${mutedCls}`}>
              {mfaEnabled
                ? `TOTP Authenticator MFA is active. ${account?.recoveryCodesRemaining ?? 0} single-use recovery codes remaining.`
                : "Enroll Google Authenticator, Authy, or Microsoft Authenticator for 2FA and account recovery backup."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!mfaEnabled && !enrollData && (
              <button
                type="button"
                data-testid="personal-mfa-enroll-btn"
                onClick={handleStartMfaEnroll}
                disabled={busyAction === "mfa_start"}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
              >
                {busyAction === "mfa_start" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                Enroll 2FA Authenticator
              </button>
            )}
            {mfaEnabled && (
              <>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 ${
                    isDark ? "bg-[#111A14] border border-[#284231] text-[#A7F3D0]" : "bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534]"
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 2FA Protected
                </span>
                <button
                  type="button"
                  data-testid="personal-mfa-regen-toggle"
                  onClick={() => setRegenOpen((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer flex items-center gap-1.5 ${secondaryBtnCls}`}
                >
                  <RefreshCw className="w-3 h-3" /> Regenerate Recovery Codes
                </button>
              </>
            )}
          </div>
        </div>

        {enrollData && (
          <form
            onSubmit={handleConfirmMfaEnroll}
            className={`mt-2 p-4 rounded-lg border flex flex-col md:flex-row gap-4 items-start md:items-center ${subCardBg}`}
          >
            <img src={enrollData.qrDataUrl} alt="2FA QR Code" className="w-36 h-36 bg-white p-2 rounded-lg shrink-0" />
            <div className="space-y-2.5 flex-1 min-w-0">
              <div className="text-xs font-semibold">1. Scan QR Code in your Authenticator App</div>
              <div className={`text-[11px] font-mono break-all select-all ${mutedCls}`}>
                Manual Key: {enrollData.manualKey}
              </div>
              <div className="text-xs font-semibold pt-1">
                2. Confirm with your Current Password and 6-Digit Authenticator Code
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  data-testid="personal-mfa-password-input"
                  value={enrollPassword}
                  onChange={(e) => setEnrollPassword(e.target.value)}
                  placeholder="Current Password"
                  autoComplete="current-password"
                  className={`px-3 py-2 rounded-lg border text-xs w-48 outline-none ${inputCls}`}
                  required
                />
                <input
                  type="text"
                  inputMode="numeric"
                  data-testid="personal-mfa-code-input"
                  value={enrollCode}
                  onChange={(e) => setEnrollCode(e.target.value)}
                  placeholder="6-digit code"
                  maxLength={8}
                  className={`px-3 py-2 rounded-lg border text-sm font-mono w-36 outline-none ${inputCls}`}
                  required
                />
                <button
                  type="submit"
                  data-testid="personal-mfa-confirm-btn"
                  disabled={busyAction === "mfa_confirm"}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 flex items-center gap-1.5 ${primaryBtnCls}`}
                >
                  {busyAction === "mfa_confirm" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Verify &amp; Enable
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEnrollData(null);
                    setEnrollCode("");
                    setEnrollPassword("");
                  }}
                  className={`px-3 py-2 rounded-lg border text-xs cursor-pointer ${secondaryBtnCls}`}
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        )}

        {regenOpen && mfaEnabled && (
          <form onSubmit={handleRegenerateRecoveryCodes} className={`p-3.5 rounded-lg border space-y-2.5 ${subCardBg}`}>
            <div className="text-xs font-semibold">
              Regenerate Single-Use Recovery Codes
            </div>
            <p className={`text-[11px] ${mutedCls}`}>
              {stepUpValid
                ? "Your recent Passkey step-up verification is active. Click Generate to replace previous recovery codes."
                : "Verify your current password and active 6-digit authenticator code to replace all previous recovery codes."}
            </p>
            <div className="flex flex-wrap gap-2 items-center">
              {!stepUpValid && (
                <>
                  <input
                    type="password"
                    data-testid="regen-password-input"
                    value={regenPassword}
                    onChange={(e) => setRegenPassword(e.target.value)}
                    placeholder="Current Password"
                    className={`px-3 py-2 rounded-lg border text-xs w-44 outline-none ${inputCls}`}
                    required
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    data-testid="regen-totp-input"
                    value={regenTotp}
                    onChange={(e) => setRegenTotp(e.target.value)}
                    placeholder="6-digit OTP"
                    className={`px-3 py-2 rounded-lg border text-xs font-mono w-32 outline-none ${inputCls}`}
                    required
                  />
                </>
              )}
              <button
                type="submit"
                data-testid="regen-submit-btn"
                disabled={busyAction === "regen_recovery"}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
              >
                {busyAction === "regen_recovery" ? "Generating..." : "Generate New Codes"}
              </button>
              <button
                type="button"
                onClick={() => setRegenOpen(false)}
                className={`px-3 py-2 rounded-lg border text-xs cursor-pointer ${secondaryBtnCls}`}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {recoveryCodes && (
          <div data-testid="personal-recovery-codes-box" className={`p-4 rounded-lg border space-y-2.5 ${subCardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold">
                Save Your Single-Use Recovery Codes Offline (Shown Once):
              </div>
              <button
                type="button"
                onClick={copyCodesToClipboard}
                className={`px-2.5 py-1 rounded border text-[11px] font-medium flex items-center gap-1 cursor-pointer ${secondaryBtnCls}`}
              >
                <Copy className="w-3 h-3" /> {copiedCodes ? "Copied" : "Copy All"}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
              {recoveryCodes.map((c) => (
                <div key={c} className={`px-2 py-1.5 rounded border text-center select-all ${secondaryBtnCls}`}>
                  {c}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
        </>
      )}

      {/* 4. Personal Active Sessions & Registered Devices */}
      {showSessionDeviceBlocks && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Active Sessions */}
          <div data-testid="personal-sessions-list" className={`rounded-xl border p-4 space-y-3 ${cardBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Laptop className="w-4 h-4" /> My Active Sessions ({sessions.length})
              </h3>
              {otherSessionsCount > 0 && (
                <button
                  type="button"
                  onClick={handleRevokeOtherSessions}
                  disabled={busyAction === "revoke_others"}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer ${secondaryBtnCls}`}
                >
                  <LogOut className="w-3 h-3" /> Sign Out Other Devices
                </button>
              )}
            </div>

            {sessions.length === 0 ? (
              <p className={`text-xs ${mutedCls}`}>No active sessions found.</p>
            ) : (
              <div className="space-y-2">
                {sessions.map((s) => (
                  <div key={s.id} className={`p-3 rounded-lg border flex items-center justify-between gap-2 ${subCardBg}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                        <span className="truncate">{s.device_name || s.device_browser || "Browser Session"}</span>
                        {s.is_current && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              isDark ? "bg-[#111A14] text-[#A7F3D0] border border-[#284231]" : "bg-[#F0FDF4] text-[#166534] border border-[#BBF7D0]"
                            }`}
                          >
                            Current Session
                          </span>
                        )}
                      </div>
                      <div className={`text-[11px] mt-0.5 ${mutedCls}`}>
                        {s.auth_method === "passkey"
                          ? `Passkey${s.passkey_label ? ` (${s.passkey_label})` : ""}`
                          : "Password Auth"}{" "}
                        · IP {s.ip_approx || "n/a"} · Expires{" "}
                        {new Date(s.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </div>
                    </div>
                    {!s.is_current && (
                      <button
                        type="button"
                        onClick={() => handleRevokeSession(s.id)}
                        disabled={busyAction === `sess_${s.id}`}
                        className={`px-2.5 py-1 rounded border text-[11px] font-medium shrink-0 cursor-pointer ${secondaryBtnCls}`}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Registered Devices */}
          <div data-testid="personal-devices-list" className={`rounded-xl border p-4 space-y-3 ${cardBg}`}>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4" /> My Registered Devices ({devices.length})
            </h3>
            {devices.length === 0 ? (
              <p className={`text-xs ${mutedCls}`}>No registered devices recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {devices.map((d) => (
                  <div key={d.id} className={`p-3 rounded-lg border space-y-2 ${subCardBg}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">
                          {d.device_name || d.browser || "Device"} · {d.os || "Unknown OS"}
                        </div>
                        <div className={`text-[11px] mt-0.5 ${mutedCls}`}>
                          {d.approval_status} · IP {d.ip_approx || "n/a"}
                        </div>
                      </div>
                      {d.approval_status !== "Revoked" && (
                        <button
                          type="button"
                          onClick={() => handleRevokeDevice(d.id)}
                          disabled={busyAction === `dev_${d.id}`}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium shrink-0 flex items-center gap-1 cursor-pointer ${secondaryBtnCls}`}
                        >
                          <Trash2 className="w-3 h-3" /> Revoke
                        </button>
                      )}
                    </div>
                    {devicePromptId === d.id && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <input
                          type="password"
                          value={devicePassword}
                          onChange={(e) => setDevicePassword(e.target.value)}
                          placeholder="Current Password"
                          className={`px-2.5 py-1.5 rounded border text-xs flex-1 min-w-[140px] outline-none ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() => handleRevokeDevice(d.id, devicePassword)}
                          disabled={!devicePassword || busyAction === `dev_${d.id}`}
                          className={`px-3 py-1.5 rounded text-[11px] font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          Confirm Revoke
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDevicePromptId(null);
                            setDevicePassword("");
                          }}
                          className={`px-2.5 py-1.5 rounded border text-[11px] cursor-pointer ${secondaryBtnCls}`}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
