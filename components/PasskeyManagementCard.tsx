"use client";

import React, { useCallback, useEffect, useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import {
  KeyRound,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  Lock,
  Smartphone,
  Shield,
} from "lucide-react";
import StepUpVerificationModal from "./StepUpVerificationModal";

interface PasskeyCred {
  id: string;
  label: string;
  device_type: string;
  backed_up: boolean;
  device_bound: boolean;
  is_primary: boolean;
  is_backup: boolean;
  verified_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  created_at: string;
}

interface PasskeyReadiness {
  primaryRegistered: boolean;
  primaryVerified: boolean;
  backupRegistered: boolean;
  backupVerified: boolean;
  mfaEnabled: boolean;
  recoveryCodesRemaining: number;
  canActivatePasskeyFirst: boolean;
}

interface PasskeyManagementCardProps {
  theme?: "dark" | "light";
  onStatusChange?: () => void;
  refreshTrigger?: number;
}

export default function PasskeyManagementCard({
  theme = "light",
  onStatusChange,
  refreshTrigger = 0,
}: PasskeyManagementCardProps) {
  const isDark = theme === "dark";

  const [credentials, setCredentials] = useState<PasskeyCred[]>([]);
  const [passkeyFirstEnabled, setPasskeyFirstEnabled] = useState(false);
  const [isPrivileged, setIsPrivileged] = useState(false);
  const [stepUpValid, setStepUpValid] = useState(false);
  const [readiness, setReadiness] = useState<PasskeyReadiness>({
    primaryRegistered: false,
    primaryVerified: false,
    backupRegistered: false,
    backupVerified: false,
    mfaEnabled: false,
    recoveryCodesRemaining: 0,
    canActivatePasskeyFirst: false,
  });

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabelVal, setEditLabelVal] = useState("");

  // Step-up modal gate
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpPurpose, setStepUpPurpose] = useState<"passkey_enroll" | "verify_credential" | "security_admin" | "sensitive_op">("passkey_enroll");
  const [pendingActionAfterStepUp, setPendingActionAfterStepUp] = useState<(() => Promise<void>) | null>(null);

  const loadCredentials = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/passkey/credentials", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setCredentials(Array.isArray(data?.credentials) ? data.credentials : []);
        setPasskeyFirstEnabled(Boolean(data?.passkeyFirstEnabled));
        setIsPrivileged(Boolean(data?.isPrivileged));
        setStepUpValid(Boolean(data?.stepUpValid));
        if (data?.readiness) setReadiness(data.readiness);
      }
    } catch {
      // ignore transient
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCredentials();
  }, [loadCredentials, refreshTrigger]);

  const activeCredentials = credentials.filter((c) => !c.revoked_at);
  const hasAnyVerified = activeCredentials.some((c) => Boolean(c.verified_at));

  function openStepUpGate(
    purpose: "passkey_enroll" | "verify_credential" | "security_admin" | "sensitive_op",
    fn: () => Promise<void>
  ) {
    setStepUpPurpose(purpose);
    setPendingActionAfterStepUp(() => fn);
    setStepUpOpen(true);
  }

  async function runEnrollFlow(slot: "primary" | "backup", bypassPrecheck = false) {
    setBanner(null);
    if (!bypassPrecheck && !stepUpValid) {
      openStepUpGate("passkey_enroll", async () => {
        await runEnrollFlow(slot, true);
      });
      return;
    }
    setBusyAction(`enroll_${slot}`);
    const labelToUse =
      newLabel.trim() ||
      (slot === "backup" ? "Backup Passkey" : "Primary Device Passkey");
    try {
      const optRes = await fetch("/api/auth/passkey/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot, label: labelToUse }),
      });
      const optData = await optRes.json().catch(() => ({}));

      if (optRes.status === 403 && (optData?.code === "STEP_UP_REQUIRED" || optData?.code === "MFA_CODE_REQUIRED")) {
        setBusyAction(null);
        openStepUpGate("passkey_enroll", async () => {
          await runEnrollFlow(slot);
        });
        return;
      }

      if (!optRes.ok || !optData?.options || !optData?.challengeToken) {
        setBusyAction(null);
        setBanner({ type: "err", text: optData?.error || "Could not start Passkey enrollment." });
        return;
      }

      const attestation = await startRegistration({ optionsJSON: optData.options });

      const verRes = await fetch("/api/auth/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeToken: optData.challengeToken,
          slot,
          label: labelToUse,
          attestation,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      setBusyAction(null);

      if (!verRes.ok || !verData?.success) {
        setBanner({ type: "err", text: verData?.error || "Passkey registration verification failed." });
        return;
      }

      setNewLabel("");
      await loadCredentials();
      setBanner({
        type: "ok",
        text: `${slot === "backup" ? "Backup" : "Primary"} Passkey registered. Click "Verify Now" to prove sign-in capability.`,
      });
      onStatusChange?.();
    } catch (err: any) {
      setBusyAction(null);
      const name = String(err?.name || "");
      if (name === "NotAllowedError" || name === "AbortError") {
        setBanner({ type: "err", text: "Passkey creation prompt was dismissed or cancelled." });
      } else if (name === "InvalidStateError") {
        setBanner({ type: "err", text: "This authenticator already holds a registered Passkey for your account." });
      } else {
        setBanner({ type: "err", text: err?.message || "Failed to register Passkey on this device." });
      }
    }
  }

  async function runVerifyCredential(cred: PasskeyCred) {
    setBanner(null);
    setBusyAction(`verify_${cred.id}`);
    try {
      const optRes = await fetch("/api/auth/passkey/step-up/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose: "verify_credential", credentialId: cred.id }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok || !optData?.options || !optData?.challengeToken) {
        setBusyAction(null);
        setBanner({ type: "err", text: optData?.error || "Failed to create credential verification challenge." });
        return;
      }

      const assertion = await startAuthentication({ optionsJSON: optData.options });

      const verRes = await fetch("/api/auth/passkey/step-up/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "passkey",
          purpose: "verify_credential",
          challengeToken: optData.challengeToken,
          assertion,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      setBusyAction(null);

      if (!verRes.ok || !verData?.success) {
        setBanner({ type: "err", text: verData?.error || "Passkey verification failed." });
        return;
      }

      setBanner({ type: "ok", text: `Passkey "${cred.label}" verified successfully.` });
      await loadCredentials();
      onStatusChange?.();
    } catch (err: any) {
      setBusyAction(null);
      const name = String(err?.name || "");
      setBanner({
        type: "err",
        text:
          name === "NotAllowedError" || name === "AbortError"
            ? "Passkey verification prompt was dismissed."
            : err?.message || "Credential verification cancelled.",
      });
    }
  }

  async function runActivatePasskeyFirst(activate: boolean, bypassPrecheck = false) {
    setBanner(null);
    if (!bypassPrecheck && !stepUpValid) {
      openStepUpGate("passkey_enroll", async () => {
        await runActivatePasskeyFirst(activate, true);
      });
      return;
    }
    setBusyAction("toggle_first");
    try {
      const res = await fetch("/api/auth/passkey/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: activate ? "activate_passkey_first" : "deactivate_passkey_first",
        }),
      });
      const data = await res.json().catch(() => ({}));
      setBusyAction(null);

      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        openStepUpGate("passkey_enroll", async () => {
          await runActivatePasskeyFirst(activate, true);
        });
        return;
      }
      if (!res.ok) {
        setBanner({ type: "err", text: data?.error || "Could not update Passkey-first policy." });
        return;
      }

      setBanner({
        type: "ok",
        text: activate
          ? "Passkey-first sign-in activated! You can now sign in seamlessly with your Passkey."
          : "Passkey-first sign-in disabled for this account.",
      });
      await loadCredentials();
      onStatusChange?.();
    } catch {
      setBusyAction(null);
      setBanner({ type: "err", text: "Network error while updating Passkey policy." });
    }
  }

  async function runRevokeCredential(credId: string) {
    setBanner(null);
    setBusyAction(`revoke_${credId}`);
    try {
      const res = await fetch(`/api/auth/passkey/credentials?id=${encodeURIComponent(credId)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      setBusyAction(null);

      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        openStepUpGate("passkey_enroll", async () => {
          await runRevokeCredential(credId);
        });
        return;
      }
      if (!res.ok) {
        setBanner({ type: "err", text: data?.error || "Failed to revoke Passkey." });
        return;
      }

      setBanner({ type: "ok", text: "Passkey credential revoked." });
      await loadCredentials();
      onStatusChange?.();
    } catch {
      setBusyAction(null);
      setBanner({ type: "err", text: "Network error while revoking Passkey." });
    }
  }

  async function runRename(credId: string) {
    const clean = editLabelVal.trim();
    if (!clean) return;
    setBusyAction(`rename_${credId}`);
    try {
      const res = await fetch("/api/auth/passkey/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rename", id: credId, label: clean }),
      });
      setBusyAction(null);
      if (res.ok) {
        setEditingId(null);
        await loadCredentials();
      }
    } catch {
      setBusyAction(null);
    }
  }

  const cardCls = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCardCls = isDark ? "bg-[#161616] border-[#2E2E2E]" : "bg-[#FAFAFA] border-[#E5E5E5]";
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

  const checklist = [
    {
      done: readiness.primaryVerified,
      label: "1. Register & Verify Primary Passkey",
      hint: readiness.primaryRegistered && !readiness.primaryVerified ? "Pending proof check" : "Your daily device",
    },
    {
      done: readiness.backupVerified || (!isPrivileged && readiness.mfaEnabled),
      label: isPrivileged
        ? "2. Register & Verify Backup Passkey (Mandatory for Privileged Roles)"
        : "2. Register Backup Passkey or Authenticator MFA",
      hint: readiness.backupRegistered && !readiness.backupVerified ? "Pending proof check" : "Recovery protection",
    },
    {
      done: passkeyFirstEnabled,
      label: "3. Activate Passkey-First Authentication",
      hint: passkeyFirstEnabled ? "Enabled" : readiness.canActivatePasskeyFirst ? "Ready to activate" : "Complete steps 1 & 2 first",
    },
  ];

  return (
    <div className={`rounded-xl border p-5 space-y-4 ${cardCls}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <KeyRound className="w-4 h-4" />
            <span>My Passkeys &amp; Passwordless Sign-In</span>
            {passkeyFirstEnabled && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  isDark ? "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]" : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                }`}
              >
                Passkey-First Active
              </span>
            )}
          </h3>
          <p className={`text-xs mt-1 ${mutedCls}`}>
            Enforce hardware-backed FIDO2 / WebAuthn sign-in with Windows Hello, Touch ID, Face ID, or Security Keys.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {passkeyFirstEnabled ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runActivatePasskeyFirst(false)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-50 ${secondaryBtnCls}`}
            >
              Disable Passkey-First
            </button>
          ) : (
            <button
              type="button"
              disabled={!readiness.canActivatePasskeyFirst || busyAction !== null}
              onClick={() => runActivatePasskeyFirst(true)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 ${primaryBtnCls}`}
            >
              {busyAction === "toggle_first" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              <span>Activate Passkey-First</span>
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
            banner.type === "ok"
              ? isDark
                ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
              : isDark
                ? "bg-[#1A1212] border-[#523030] text-[#FCA5A5]"
                : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
          }`}
        >
          {banner.type === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Guided Onboarding Checklist */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {checklist.map((step) => (
          <div key={step.label} className={`p-3 rounded-lg border text-xs ${subCardCls}`}>
            <div className="flex items-start gap-2">
              {step.done ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <Lock className={`w-4 h-4 shrink-0 mt-0.5 ${mutedCls}`} />
              )}
              <div>
                <div className="font-medium leading-snug">{step.label}</div>
                <div className={`text-[11px] mt-0.5 ${mutedCls}`}>{step.hint}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Enroll New Passkey Bar */}
      <div className={`p-3 rounded-lg border flex flex-col sm:flex-row gap-2.5 sm:items-center ${subCardCls}`}>
        <input
          type="text"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          placeholder="Device label (e.g. Office Laptop Hello, YubiKey Backup)"
          maxLength={100}
          className={`flex-1 rounded-lg px-3 py-2 text-xs border outline-none ${inputCls}`}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => runEnrollFlow("primary")}
            className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${primaryBtnCls}`}
          >
            {busyAction === "enroll_primary" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            <span>Add Primary Passkey</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => runEnrollFlow("backup")}
            className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${secondaryBtnCls}`}
          >
            {busyAction === "enroll_backup" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Smartphone className="w-3.5 h-3.5" />
            )}
            <span>Add Backup Passkey</span>
          </button>
        </div>
      </div>

      {/* Credential List */}
      <div className="space-y-2">
        {loading ? (
          <div className={`text-xs py-4 text-center ${mutedCls}`}>Loading enrolled Passkeys…</div>
        ) : activeCredentials.length === 0 ? (
          <div className={`p-4 rounded-lg border border-dashed text-xs text-center ${mutedCls}`}>
            No active Passkeys enrolled yet. Add a Primary Passkey above to begin.
          </div>
        ) : (
          activeCredentials.map((cred) => (
            <div
              key={cred.id}
              className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${subCardCls}`}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {editingId === cred.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={editLabelVal}
                        onChange={(e) => setEditLabelVal(e.target.value)}
                        className={`px-2 py-1 rounded border text-xs ${inputCls}`}
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => runRename(cred.id)}
                        className="p-1 rounded border cursor-pointer"
                        aria-label="Save name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1 rounded border cursor-pointer"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="font-semibold truncate">{cred.label}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(cred.id);
                          setEditLabelVal(cred.label);
                        }}
                        aria-label="Rename Passkey"
                        className={`p-0.5 cursor-pointer ${mutedCls} hover:text-current`}
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                    </>
                  )}

                  <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${secondaryBtnCls}`}>
                    {cred.is_backup ? "Backup" : "Primary"}
                  </span>

                  <span className={`px-2 py-0.5 rounded border text-[10px] ${secondaryBtnCls}`}>
                    {cred.backed_up ? "Synced Passkey" : "Device-Bound"}
                  </span>

                  {cred.verified_at ? (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold inline-flex items-center gap-1 ${
                        isDark ? "bg-[#111A14] text-[#A7F3D0] border border-[#284231]" : "bg-[#F0FDF4] text-[#166534] border border-[#BBF7D0]"
                      }`}
                    >
                      <Shield className="w-3 h-3" /> Verified
                    </span>
                  ) : (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        isDark ? "bg-[#262010] text-[#FDE68A] border border-[#52431C]" : "bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]"
                      }`}
                    >
                      Verification Required
                    </span>
                  )}
                </div>

                <div className={`text-[11px] flex flex-wrap gap-x-4 gap-y-0.5 ${mutedCls}`}>
                  <span>Added: {new Date(cred.created_at).toLocaleDateString()}</span>
                  <span>
                    Last used: {cred.last_used_at ? new Date(cred.last_used_at).toLocaleString() : "Never used"}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!cred.verified_at && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => runVerifyCredential(cred)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${primaryBtnCls}`}
                  >
                    {busyAction === `verify_${cred.id}` ? "Checking…" : "Verify Now"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runRevokeCredential(cred.id)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${secondaryBtnCls}`}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{busyAction === `revoke_${cred.id}` ? "Revoking…" : "Revoke"}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <StepUpVerificationModal
        open={stepUpOpen}
        theme={theme}
        purpose={stepUpPurpose}
        hasVerifiedPasskey={hasAnyVerified}
        mfaEnabled={readiness.mfaEnabled}
        onVerified={async () => {
          setStepUpOpen(false);
          setStepUpValid(true);
          const fn = pendingActionAfterStepUp;
          setPendingActionAfterStepUp(null);
          if (fn) await fn();
        }}
        onCancel={() => {
          setStepUpOpen(false);
          setPendingActionAfterStepUp(null);
        }}
      />
    </div>
  );
}
