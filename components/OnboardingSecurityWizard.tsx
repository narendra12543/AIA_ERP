"use client";

import React, { useCallback, useEffect, useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
} from "lucide-react";
import { User } from "../lib/types";

interface OnboardingWizardProgress {
  userId: string;
  email: string;
  name: string;
  role: string;
  roleName: string | null;
  departmentName: string | null;
  designationName: string | null;
  employeeId: string | null;
  passwordConfigured: boolean;
  mfaConfigured: boolean;
  primaryPasskeyRegistered: boolean;
  primaryPasskeyVerified: boolean;
  backupPasskeyRegistered: boolean;
  backupPasskeyVerified: boolean;
  recoveryCodesConfigured: boolean;
  recoveryCodesRemaining: number;
  recoveryCodesAcknowledged: boolean;
  passkeyFirstEnabled: boolean;
  devicePendingApproval: boolean;
  onboardingCompleted: boolean;
  nextStep: 1 | 2 | 3 | 4 | 5 | 6 | "done";
  completedCount: number;
}

interface OnboardingSecurityWizardProps {
  theme: "dark" | "light";
  onToggleTheme: (next: "dark" | "light") => void;
  currentUser: User;
  onLogout: (reason?: string) => void;
  onCompleted: (result: { user: User; session: { token: string; expiresAt: string; passkeyExpiryExempt?: boolean } }) => void;
}

function getTabAuthHeaders(): HeadersInit {
  let token = "";
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) token = JSON.parse(raw)?.token || "";
    } catch {}
  }
  return {
    "Content-Type": "application/json",
    ...(token ? { "x-tab-session": token } : {}),
  };
}

export default function OnboardingSecurityWizard({
  theme,
  onToggleTheme,
  currentUser,
  onLogout,
  onCompleted,
}: OnboardingSecurityWizardProps) {
  const isDark = theme === "dark";

  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<OnboardingWizardProgress | null>(null);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [stepUpValid, setStepUpValid] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [devicePendingMsg, setDevicePendingMsg] = useState<string>("");

  // Step 1 inputs
  const [step1CurrentPw, setStep1CurrentPw] = useState("");
  const [step1NewPw, setStep1NewPw] = useState("");
  const [step1ConfirmPw, setStep1ConfirmPw] = useState("");

  // Step 2 MFA inputs
  const [mfaChallenge, setMfaChallenge] = useState<{
    qrDataUrl: string;
    manualKey: string;
    challengeToken: string;
  } | null>(null);
  const [mfaPassword, setMfaPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [copiedKey, setCopiedKey] = useState(false);

  // Step 3 & 4 Passkey inputs
  const [pkStepUpPassword, setPkStepUpPassword] = useState("");
  const [pkStepUpTotp, setPkStepUpTotp] = useState("");
  const [primaryLabel, setPrimaryLabel] = useState("Primary Work Device Passkey");
  const [backupLabel, setBackupLabel] = useState("Backup Mobile / Secondary Passkey");

  // Step 5 Recovery Codes inputs
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [recPassword, setRecPassword] = useState("");
  const [recTotp, setRecTotp] = useState("");
  const [recCopied, setRecCopied] = useState(false);
  const [recAckChecked, setRecAckChecked] = useState(false);

  const loadWizardState = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getTabAuthHeaders();
      const [wizRes, credRes] = await Promise.all([
        fetch("/api/auth/onboarding/wizard", { cache: "no-store", headers }),
        fetch("/api/auth/passkey/credentials", { cache: "no-store", headers }),
      ]);
      const wizData = await wizRes.json().catch(() => ({}));
      const credData = await credRes.json().catch(() => ({}));
      if (wizRes.ok && wizData?.progress) {
        setProgress(wizData.progress);
      }
      if (credRes.ok) {
        setCredentials(Array.isArray(credData?.credentials) ? credData.credentials.filter((c: any) => !c.revoked_at) : []);
        setStepUpValid(Boolean(credData?.stepUpValid));
      }
    } catch {
      // ignore transient
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWizardState();
  }, [loadWizardState]);

  async function handleStep1Submit(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    if (step1NewPw.length < 12) {
      setStatusMsg({ type: "err", text: "Password must be at least 12 characters long." });
      return;
    }
    if (step1NewPw !== step1ConfirmPw) {
      setStatusMsg({ type: "err", text: "New password and confirmation do not match." });
      return;
    }
    setBusyAction("step1");
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          currentPassword: step1CurrentPw,
          newPassword: step1NewPw,
          confirmPassword: step1ConfirmPw,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Failed to update personal password." });
        return;
      }
      if (typeof window !== "undefined" && data.session?.token) {
        const raw = sessionStorage.getItem("aven_tab_session");
        const prev = raw ? JSON.parse(raw) : {};
        sessionStorage.setItem(
          "aven_tab_session",
          JSON.stringify({
            ...prev,
            token: data.session.token,
            expiresAt: data.session.expiresAt,
          })
        );
      }
      setPkStepUpPassword(step1NewPw);
      setMfaPassword(step1NewPw);
      setStep1CurrentPw("");
      setStep1NewPw("");
      setStep1ConfirmPw("");
      setStatusMsg({ type: "ok", text: "Personal password configured. Proceed to Authenticator MFA." });
      await loadWizardState();
    } catch {
      setStatusMsg({ type: "err", text: "Network error setting password." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartMfa() {
    setStatusMsg(null);
    setBusyAction("mfa_start");
    try {
      const res = await fetch("/api/auth/mfa", { method: "GET", cache: "no-store", headers: getTabAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Unable to initialize Authenticator QR." });
        return;
      }
      if (data.mfaEnabled) {
        await loadWizardState();
        return;
      }
      setMfaChallenge({
        qrDataUrl: data.qrDataUrl,
        manualKey: data.manualKey,
        challengeToken: data.challengeToken,
      });
      setMfaCode("");
    } catch {
      setStatusMsg({ type: "err", text: "Network error starting 2FA enrollment." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallenge) return;
    setStatusMsg(null);
    setBusyAction("mfa_confirm");
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          action: "enroll_confirm",
          challengeToken: mfaChallenge.challengeToken,
          currentPassword: mfaPassword,
          code: mfaCode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Invalid authenticator verification." });
        return;
      }
      // Establish fresh step-up state seamlessly using verified password
      setPkStepUpPassword(mfaPassword);
      setMfaChallenge(null);
      setMfaCode("");
      if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setRecoveryCodes(data.recoveryCodes);
      }
      setStatusMsg({ type: "ok", text: "Authenticator 2FA enabled! Next: register and verify your Primary Passkey." });
      await loadWizardState();
    } catch {
      setStatusMsg({ type: "err", text: "Network error confirming 2FA code." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegisterAndVerifyPasskey(slot: "primary" | "backup") {
    setStatusMsg(null);
    setBusyAction(`reg_${slot}`);
    try {
      const headers = getTabAuthHeaders();

      // Authorize passkey_enroll step-up first if not already valid
      if (!stepUpValid) {
        if (!pkStepUpPassword || !pkStepUpTotp) {
          setStatusMsg({
            type: "err",
            text: "Enter your Personal Password and live 6-digit Authenticator code to authorize Passkey enrollment.",
          });
          setBusyAction(null);
          return;
        }
        const suRes = await fetch("/api/auth/passkey/step-up/verify", {
          method: "POST",
          headers,
          body: JSON.stringify({
            method: "password",
            purpose: "passkey_enroll",
            currentPassword: pkStepUpPassword,
            totpCode: pkStepUpTotp,
          }),
        });
        const suData = await suRes.json().catch(() => ({}));
        if (!suRes.ok) {
          setStatusMsg({ type: "err", text: suData.error || "Step-up authentication failed." });
          setBusyAction(null);
          return;
        }
        setStepUpValid(true);
      }

      const label = (slot === "backup" ? backupLabel : primaryLabel).trim() || (slot === "backup" ? "Backup Passkey" : "Primary Passkey");
      const optRes = await fetch("/api/auth/passkey/register/options", {
        method: "POST",
        headers,
        body: JSON.stringify({ slot, label }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        setStatusMsg({ type: "err", text: optData.error || "Could not prepare Passkey registration prompt." });
        setBusyAction(null);
        return;
      }

      const attestation = await startRegistration({ optionsJSON: optData.options });

      const verRes = await fetch("/api/auth/passkey/register/verify", {
        method: "POST",
        headers,
        body: JSON.stringify({
          slot,
          label,
          challengeToken: optData.challengeToken,
          attestation,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        setStatusMsg({
          type: "err",
          text:
            verData.error ||
            (verRes.status === 409
              ? "Backup Passkey must be a distinct credential on an independent device/provider."
              : "Passkey registration verification failed."),
        });
        setBusyAction(null);
        return;
      }

      // Immediately verify newly registered credential via test prompt to set verified_at
      const createdPkId = verData?.passkey?.id;
      if (createdPkId) {
        await verifyExistingPasskey(createdPkId, slot);
      } else {
        await loadWizardState();
      }
    } catch (err: any) {
      setStatusMsg({
        type: "err",
        text: err?.message?.includes("NotAllowedError") || err?.name === "NotAllowedError"
          ? "Passkey prompt was cancelled. Retry when ready with Windows Hello, Face ID, Touch ID, or Security Key."
          : err?.message || "Passkey registration failed.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function verifyExistingPasskey(passkeyRowId: string, slot: "primary" | "backup") {
    setStatusMsg(null);
    setBusyAction(`verify_${slot}`);
    try {
      const headers = getTabAuthHeaders();
      const optRes = await fetch("/api/auth/passkey/step-up/options", {
        method: "POST",
        headers,
        body: JSON.stringify({
          purpose: "verify_credential",
          credentialId: passkeyRowId,
        }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        setStatusMsg({ type: "err", text: optData.error || "Unable to initiate Passkey test prompt." });
        return;
      }
      const assertion = await startAuthentication({ optionsJSON: optData.options });
      const verRes = await fetch("/api/auth/passkey/step-up/verify", {
        method: "POST",
        headers,
        body: JSON.stringify({
          method: "passkey",
          purpose: "verify_credential",
          challengeToken: optData.challengeToken,
          assertion,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        setStatusMsg({ type: "err", text: verData.error || "Passkey verification prompt failed." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `${slot === "backup" ? "Backup" : "Primary"} Passkey registered and verified!`,
      });
      await loadWizardState();
    } catch (err: any) {
      setStatusMsg({
        type: "err",
        text: err?.name === "NotAllowedError"
          ? "Verification prompt cancelled — click 'Verify Test Prompt' to complete Passkey verification."
          : err?.message || "Passkey verification error.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateRecoveryCodes(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setStatusMsg(null);
    setBusyAction("gen_recovery");
    try {
      const res = await fetch("/api/auth/onboarding/wizard", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          action: "generate_recovery_codes",
          currentPassword: recPassword || pkStepUpPassword || undefined,
          totpCode: recTotp || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Unable to generate recovery codes." });
        return;
      }
      setRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);
      setRecCopied(false);
      setRecAckChecked(false);
      setStatusMsg({
        type: "ok",
        text: "8 single-use emergency recovery codes issued. Copy or download them before confirming.",
      });
      if (data.progress) setProgress(data.progress);
    } catch {
      setStatusMsg({ type: "err", text: "Network error generating recovery codes." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAcknowledgeRecoveryCodes() {
    if (!recAckChecked) {
      setStatusMsg({ type: "err", text: "Confirm the offline storage checkbox before continuing." });
      return;
    }
    setStatusMsg(null);
    setBusyAction("ack_recovery");
    try {
      const res = await fetch("/api/auth/onboarding/wizard", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({ action: "ack_recovery_codes", confirmed: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Failed to save acknowledgement." });
        return;
      }
      setRecoveryCodes(null);
      if (data.progress) setProgress(data.progress);
      setStatusMsg({ type: "ok", text: "Recovery codes confirmed. Final step: Activate Passkey-First Login!" });
    } catch {
      setStatusMsg({ type: "err", text: "Network error acknowledging recovery codes." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCompleteOnboarding() {
    setStatusMsg(null);
    setBusyAction("complete");
    try {
      const res = await fetch("/api/auth/onboarding/wizard", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({ action: "complete_onboarding" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "DEVICE_PENDING_APPROVAL") {
        setDevicePendingMsg(
          data.error || "Your device requires Administrator approval before accessing the AVEN360 ERP workspace."
        );
        return;
      }
      if (!res.ok) {
        setStatusMsg({ type: "err", text: data.error || "Unable to complete onboarding verification." });
        return;
      }
      onCompleted({
        user: data.user,
        session: {
          token: data.session.token,
          expiresAt: data.session.expiresAt,
          passkeyExpiryExempt: Boolean(data.passkeyExpiryExempt),
        },
      });
    } catch {
      setStatusMsg({ type: "err", text: "Network error finalizing onboarding." });
    } finally {
      setBusyAction(null);
    }
  }

  function downloadRecoveryFile() {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    const text = [
      "AVEN360 ERP — EMERGENCY SINGLE-USE RECOVERY CODES",
      `Account: ${currentUser.email}`,
      `Generated: ${new Date().toISOString()}`,
      "",
      ...recoveryCodes.map((c, idx) => `${idx + 1}. ${c}`),
      "",
      "Keep these codes offline in a secure physical safe or encrypted vault.",
    ].join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aven360-recovery-codes-${currentUser.email.split("@")[0]}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const bgMain = isDark ? "bg-[#080808] text-[#F5F5F5]" : "bg-[#F4F4F5] text-[#09090B]";
  const cardCls = isDark ? "bg-[#101010] border-[#262626]" : "bg-[#FFFFFF] border-[#E4E4E7]";
  const subCardCls = isDark ? "bg-[#0A0A0C] border-[#242428]" : "bg-[#FAFAFA] border-[#E4E4E7]";
  const inputCls = isDark
    ? "bg-[#09090B] border-[#323236] text-white placeholder-[#71717A]"
    : "bg-[#FFFFFF] border-[#D4D4D8] text-[#09090B] placeholder-[#A1A1AA]";
  const primaryBtnCls = isDark
    ? "bg-white text-[#080808] hover:bg-[#E4E4E7]"
    : "bg-[#09090B] text-white hover:bg-[#27272A]";
  const secondaryBtnCls = isDark
    ? "bg-[#18181B] border-[#323236] text-[#E4E4E7] hover:bg-[#27272A]"
    : "bg-white border-[#D4D4D8] text-[#18181B] hover:bg-[#F4F4F5]";

  const stepsMeta = [
    { num: 1, title: "Personal Password", done: Boolean(progress?.passwordConfigured) },
    { num: 2, title: "Authenticator 2FA", done: Boolean(progress?.mfaConfigured) },
    { num: 3, title: "Primary Passkey", done: Boolean(progress?.primaryPasskeyVerified) },
    { num: 4, title: "Backup Passkey", done: Boolean(progress?.backupPasskeyVerified) },
    { num: 5, title: "Recovery Codes", done: Boolean(progress?.recoveryCodesAcknowledged) },
    { num: 6, title: "Passkey-First Login", done: Boolean(progress?.passkeyFirstEnabled && progress?.onboardingCompleted) },
  ];

  const activeStep = progress?.nextStep === "done" ? 6 : progress?.nextStep || 1;
  const unverifiedPrimary = credentials.find((c) => c.is_primary && !c.verified_at);
  const unverifiedBackup = credentials.find((c) => c.is_backup && !c.verified_at);

  return (
    <div data-testid="onboarding-wizard-screen" className={`min-h-[100dvh] flex flex-col ${bgMain}`}>
      {/* Minimal Restricted Top Header — ZERO ERP Navigation */}
      <header className={`border-b px-4 sm:px-6 py-3 flex items-center justify-between gap-3 ${isDark ? "bg-[#0B0B0D] border-[#222226]" : "bg-white border-[#E4E4E7]"}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isDark ? "bg-[#161618] border-[#323236]" : "bg-[#09090B] border-[#09090B] text-white"}`}>
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold tracking-[0.12em] uppercase truncate">AVEN360 ERP</div>
            <div className="text-[11px] text-[#71717A] truncate">
              Mandatory First-Login Security Setup &bull; {currentUser.name} ({currentUser.email})
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onToggleTheme(isDark ? "light" : "dark")}
            aria-label="Toggle Light or Dark Theme"
            className={`p-2 rounded-lg border text-xs cursor-pointer transition ${secondaryBtnCls}`}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => onLogout("Signed out before completing security onboarding.")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition ${secondaryBtnCls}`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
        {loading && !progress ? (
          <div className={`rounded-2xl border p-12 flex flex-col items-center justify-center gap-3 ${cardCls}`}>
            <div className="w-7 h-7 border-2 border-current border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-[#71717A]">Loading your security setup progress...</p>
          </div>
        ) : devicePendingMsg || progress?.devicePendingApproval ? (
          <div data-testid="onboarding-device-pending-card" className={`rounded-2xl border p-6 space-y-4 ${cardCls}`}>
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h1 className="text-base font-bold">Pending Administrator Device Approval</h1>
                <p className="text-xs text-[#71717A] leading-relaxed">
                  {devicePendingMsg ||
                    "Your current device is awaiting Administrator security approval before AVEN360 ERP access can be unlocked."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onLogout("Device pending administrator approval.")}
              className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
            >
              Return to Sign In
            </button>
          </div>
        ) : (
          <>
            {/* Progress Stepper */}
            <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-sm sm:text-base font-bold tracking-tight">Complete All 6 Security Milestones</h1>
                  <p className="text-xs text-[#71717A]">
                    Progress is saved automatically — resume anytime without repeating verified steps.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold border border-[#3F3F46] bg-[#18181B] text-white">
                  {progress?.completedCount || 0} / 6 Verified
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {stepsMeta.map((s) => {
                  const isCurrent = !s.done && activeStep === s.num;
                  return (
                    <div
                      key={s.num}
                      className={`p-2.5 rounded-xl border text-xs transition ${
                        s.done
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                          : isCurrent
                          ? isDark
                            ? "border-white bg-[#18181B] text-white"
                            : "border-[#09090B] bg-[#F4F4F5] text-[#09090B]"
                          : `${subCardCls} opacity-65`
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider mb-1">
                        <span>Step {s.num}</span>
                        {s.done && <CheckCircle2 className="w-3.5 h-3.5" />}
                      </div>
                      <div className="font-semibold leading-tight">{s.title}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {statusMsg && (
              <div
                data-testid="onboarding-status-banner"
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
                  statusMsg.type === "ok"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : "border-rose-500/40 bg-rose-500/10 text-rose-400"
                }`}
              >
                {statusMsg.type === "ok" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{statusMsg.text}</span>
              </div>
            )}

            {/* Active Step Workspace */}
            <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${cardCls}`}>
              {activeStep === 1 && (
                <form data-testid="wizard-step-1" onSubmit={handleStep1Submit} className="space-y-4">
                  <div className="flex items-center gap-2.5">
                    <Lock className="w-5 h-5" />
                    <div>
                      <h2 className="text-sm font-bold">Step 1: Create Your Personal Password</h2>
                      <p className="text-xs text-[#71717A]">Set a strong personal password (min 12 characters).</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <input
                      type="password"
                      required
                      value={step1CurrentPw}
                      onChange={(e) => setStep1CurrentPw(e.target.value)}
                      placeholder="Current / Initial Password"
                      className={`rounded-xl border px-3 py-2.5 ${inputCls}`}
                    />
                    <input
                      type="password"
                      required
                      minLength={12}
                      value={step1NewPw}
                      onChange={(e) => setStep1NewPw(e.target.value)}
                      placeholder="New Personal Password (12+)"
                      className={`rounded-xl border px-3 py-2.5 ${inputCls}`}
                    />
                    <input
                      type="password"
                      required
                      minLength={12}
                      value={step1ConfirmPw}
                      onChange={(e) => setStep1ConfirmPw(e.target.value)}
                      placeholder="Confirm New Password"
                      className={`rounded-xl border px-3 py-2.5 ${inputCls}`}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction === "step1"}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
                  >
                    {busyAction === "step1" ? "Saving Password..." : "Save Personal Password & Continue"}
                  </button>
                </form>
              )}

              {activeStep === 2 && (
                <div data-testid="wizard-step-2" className="space-y-4">
                  <div className="flex items-center gap-2.5">
                    <Smartphone className="w-5 h-5" />
                    <div>
                      <h2 className="text-sm font-bold">Step 2: Enable Authenticator App 2FA (TOTP)</h2>
                      <p className="text-xs text-[#71717A]">
                        Scan the QR code in Google Authenticator, Microsoft Authenticator, or Authy and enter the rotating 6-digit code.
                      </p>
                    </div>
                  </div>

                  {!mfaChallenge ? (
                    <button
                      type="button"
                      data-testid="wizard-mfa-start-btn"
                      disabled={busyAction === "mfa_start"}
                      onClick={handleStartMfa}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
                    >
                      {busyAction === "mfa_start" ? "Generating QR Code..." : "Generate Authenticator QR Code"}
                    </button>
                  ) : (
                    <form onSubmit={handleConfirmMfa} className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                      <div className={`p-4 rounded-xl border flex flex-col items-center gap-3 ${subCardCls}`}>
                        <img
                          src={mfaChallenge.qrDataUrl}
                          alt="AVEN360 TOTP QR Code"
                          className="w-44 h-44 rounded-lg bg-white p-2 border border-zinc-300"
                        />
                        <div className="w-full space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#71717A] font-semibold">Manual Setup Key</div>
                          <div className="flex items-center gap-1.5">
                            <code data-testid="wizard-mfa-manual-key" className={`flex-1 text-xs font-mono px-2.5 py-1.5 rounded border break-all ${inputCls}`}>
                              {mfaChallenge.manualKey}
                            </code>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(mfaChallenge.manualKey);
                                setCopiedKey(true);
                                setTimeout(() => setCopiedKey(false), 1800);
                              }}
                              className={`p-2 rounded border text-xs cursor-pointer ${secondaryBtnCls}`}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {copiedKey && <div className="text-[10px] text-emerald-400">Secret copied!</div>}
                        </div>
                      </div>

                      <div className="space-y-3 text-xs">
                        <div>
                          <label className="block font-semibold mb-1">Confirm Personal Password</label>
                          <input
                            type="password"
                            required
                            data-testid="wizard-mfa-password"
                            value={mfaPassword}
                            onChange={(e) => setMfaPassword(e.target.value)}
                            placeholder="Your personal password"
                            className={`w-full rounded-xl border px-3 py-2.5 ${inputCls}`}
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">6-Digit Authenticator Code</label>
                          <input
                            type="text"
                            required
                            inputMode="numeric"
                            maxLength={6}
                            data-testid="wizard-mfa-code"
                            value={mfaCode}
                            onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                            placeholder="000000"
                            className={`w-full rounded-xl border px-3 py-2.5 font-mono text-base tracking-widest ${inputCls}`}
                          />
                        </div>
                        <button
                          type="submit"
                          data-testid="wizard-mfa-confirm-btn"
                          disabled={busyAction === "mfa_confirm"}
                          className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          {busyAction === "mfa_confirm" ? "Verifying Code..." : "Verify & Enable Authenticator 2FA"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {(activeStep === 3 || activeStep === 4) && (
                <div data-testid={`wizard-step-${activeStep}`} className="space-y-4">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-5 h-5" />
                    <div>
                      <h2 className="text-sm font-bold">
                        {activeStep === 3
                          ? "Step 3: Register & Verify Primary Passkey"
                          : "Step 4: Register & Verify Distinct Backup Passkey"}
                      </h2>
                      <p className="text-xs text-[#71717A]">
                        {activeStep === 3
                          ? "Enroll your main work device Passkey (Windows Hello, Face ID, Touch ID, or Chrome Google Password Manager)."
                          : "Enroll a SECOND independent Passkey (such as a mobile phone Passkey or hardware key). Note: Same-provider synced Chrome profiles share sync trust and duplicate credentials are rejected."}
                      </p>
                    </div>
                  </div>

                  {!stepUpValid && (
                    <div className={`p-3.5 rounded-xl border grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs ${subCardCls}`}>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">Personal Password</label>
                        <input
                          type="password"
                          data-testid="wizard-pk-stepup-password"
                          value={pkStepUpPassword}
                          onChange={(e) => setPkStepUpPassword(e.target.value)}
                          placeholder="Confirm your password"
                          className={`w-full rounded-lg border px-2.5 py-2 ${inputCls}`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1">6-Digit Authenticator Code</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          data-testid="wizard-pk-stepup-totp"
                          value={pkStepUpTotp}
                          onChange={(e) => setPkStepUpTotp(e.target.value.replace(/\D/g, ""))}
                          placeholder="Current 6-digit TOTP"
                          className={`w-full rounded-lg border px-2.5 py-2 font-mono ${inputCls}`}
                        />
                      </div>
                    </div>
                  )}

                  {activeStep === 3 ? (
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2 text-xs">
                        <input
                          type="text"
                          value={primaryLabel}
                          onChange={(e) => setPrimaryLabel(e.target.value)}
                          placeholder="Label (e.g. Work Laptop — Windows Hello)"
                          className={`flex-1 rounded-xl border px-3 py-2.5 ${inputCls}`}
                        />
                        <button
                          type="button"
                          data-testid="wizard-register-primary-btn"
                          disabled={busyAction !== null}
                          onClick={() => void handleRegisterAndVerifyPasskey("primary")}
                          className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          {busyAction === "reg_primary" || busyAction === "verify_primary"
                            ? "Prompting Passkey..."
                            : "Register & Verify Primary Passkey"}
                        </button>
                      </div>
                      {unverifiedPrimary && (
                        <button
                          type="button"
                          data-testid="wizard-verify-existing-primary-btn"
                          onClick={() => void verifyExistingPasskey(unverifiedPrimary.id, "primary")}
                          className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${secondaryBtnCls}`}
                        >
                          Complete Test Verification for &quot;{unverifiedPrimary.label}&quot;
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2 text-xs">
                        <input
                          type="text"
                          value={backupLabel}
                          onChange={(e) => setBackupLabel(e.target.value)}
                          placeholder="Label (e.g. Work Phone — Mobile Passkey)"
                          className={`flex-1 rounded-xl border px-3 py-2.5 ${inputCls}`}
                        />
                        <button
                          type="button"
                          data-testid="wizard-register-backup-btn"
                          disabled={busyAction !== null}
                          onClick={() => void handleRegisterAndVerifyPasskey("backup")}
                          className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer ${primaryBtnCls}`}
                        >
                          {busyAction === "reg_backup" || busyAction === "verify_backup"
                            ? "Prompting Backup Passkey..."
                            : "Register & Verify Backup Passkey"}
                        </button>
                      </div>
                      {unverifiedBackup && (
                        <button
                          type="button"
                          data-testid="wizard-verify-existing-backup-btn"
                          onClick={() => void verifyExistingPasskey(unverifiedBackup.id, "backup")}
                          className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${secondaryBtnCls}`}
                        >
                          Complete Test Verification for &quot;{unverifiedBackup.label}&quot;
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeStep === 5 && (
                <div data-testid="wizard-step-5" className="space-y-4">
                  <div className="flex items-center gap-2.5">
                    <Shield className="w-5 h-5" />
                    <div>
                      <h2 className="text-sm font-bold">Step 5: Save Emergency Recovery Codes</h2>
                      <p className="text-xs text-[#71717A]">
                        These 8 single-use codes recover account access if you lose your authenticator app or Passkey device.
                      </p>
                    </div>
                  </div>

                  {!recoveryCodes ? (
                    <form onSubmit={handleGenerateRecoveryCodes} className="space-y-3">
                      {!stepUpValid && (
                        <div className={`p-3 rounded-xl border grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs ${subCardCls}`}>
                          <input
                            type="password"
                            required
                            value={recPassword}
                            onChange={(e) => setRecPassword(e.target.value)}
                            placeholder="Personal Password"
                            className={`rounded-lg border px-2.5 py-2 ${inputCls}`}
                          />
                          <input
                            type="text"
                            required
                            inputMode="numeric"
                            maxLength={6}
                            value={recTotp}
                            onChange={(e) => setRecTotp(e.target.value.replace(/\D/g, ""))}
                            placeholder="6-Digit Authenticator Code"
                            className={`rounded-lg border px-2.5 py-2 font-mono ${inputCls}`}
                          />
                        </div>
                      )}
                      <button
                        type="submit"
                        data-testid="wizard-generate-recovery-btn"
                        disabled={busyAction === "gen_recovery"}
                        className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-2 ${primaryBtnCls}`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{busyAction === "gen_recovery" ? "Generating Codes..." : "Generate & Reveal 8 Recovery Codes"}</span>
                      </button>
                    </form>
                  ) : (
                    <div className="space-y-4">
                      <div data-testid="wizard-recovery-codes-grid" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {recoveryCodes.map((c) => (
                          <div key={c} className={`px-3 py-2 rounded-lg border font-mono text-xs text-center font-semibold ${subCardCls}`}>
                            {c}
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(recoveryCodes.join("\n"));
                            setRecCopied(true);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${secondaryBtnCls}`}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{recCopied ? "Copied All Codes!" : "Copy All Codes"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={downloadRecoveryFile}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${secondaryBtnCls}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download .txt Backup</span>
                        </button>
                      </div>
                      <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="wizard-recovery-ack-checkbox"
                          checked={recAckChecked}
                          onChange={(e) => setRecAckChecked(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          I confirm that I have copied or downloaded all 8 single-use recovery codes and stored them in a safe offline location.
                        </span>
                      </label>
                      <button
                        type="button"
                        data-testid="wizard-recovery-ack-btn"
                        disabled={busyAction === "ack_recovery" || !recAckChecked}
                        onClick={handleAcknowledgeRecoveryCodes}
                        className={`px-4 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer ${primaryBtnCls}`}
                      >
                        {busyAction === "ack_recovery" ? "Saving Confirmation..." : "Confirm Recovery Codes Saved →"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeStep === 6 && (
                <div data-testid="wizard-step-6" className="space-y-4">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-5 h-5" />
                    <div>
                      <h2 className="text-sm font-bold">Step 6: Activate Passkey-First Login &amp; Enter AVEN360</h2>
                      <p className="text-xs text-[#71717A]">
                        All mandatory identity protections have been verified. Activate Passkey-First sign-in to unlock your ERP workspace.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {[
                      { label: "Personal Password Configured", ok: progress?.passwordConfigured },
                      { label: "Authenticator TOTP 2FA Enabled", ok: progress?.mfaConfigured },
                      { label: "Primary Passkey Verified", ok: progress?.primaryPasskeyVerified },
                      { label: "Distinct Backup Passkey Verified", ok: progress?.backupPasskeyVerified },
                      { label: "Emergency Recovery Codes Confirmed", ok: progress?.recoveryCodesAcknowledged },
                    ].map((row) => (
                      <div key={row.label} className={`px-3 py-2 rounded-lg border flex items-center gap-2 ${row.ok ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : subCardCls}`}>
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{row.label}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    data-testid="wizard-complete-btn"
                    disabled={busyAction === "complete"}
                    onClick={handleCompleteOnboarding}
                    className={`w-full sm:w-auto px-5 py-3 rounded-xl text-xs font-bold tracking-wide cursor-pointer ${primaryBtnCls}`}
                  >
                    {busyAction === "complete"
                      ? "Activating Passkey-First Workspace..."
                      : "Activate Passkey-First Login & Enter AVEN360 →"}
                  </button>
                </div>
              )}
            </div>

            {/* Collapsible Employee Setup Manual & PIN Guide */}
            <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
              <button
                type="button"
                data-testid="wizard-manual-toggle"
                onClick={() => setManualOpen(!manualOpen)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <BookOpen className="w-4 h-4" />
                  <span>AVEN360 Onboarding Manual: Passkey &amp; Security Prompt Guide (PIN vs Authenticator Code)</span>
                </span>
                {manualOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {manualOpen && (
                <div className={`px-5 pb-5 pt-2 border-t text-xs space-y-3 leading-relaxed ${isDark ? "border-[#242428] text-[#D4D4D8]" : "border-[#E4E4E7] text-[#3F3F46]"}`}>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className={`p-3 rounded-xl border ${subCardCls}`}>
                      <div className="font-bold mb-1">1. Google Password Manager PIN</div>
                      <p className="text-[11px] text-[#71717A]">
                        A 6-digit encryption PIN protecting Passkeys synced to your Google Account across Chrome devices. Enter this PIN when Chrome prompts you to unlock synced Passkeys.
                      </p>
                    </div>
                    <div className={`p-3 rounded-xl border ${subCardCls}`}>
                      <div className="font-bold mb-1">2. Windows Hello PIN / Biometrics</div>
                      <p className="text-[11px] text-[#71717A]">
                        Your local Windows laptop unlock PIN, fingerprint, or facial scan used to unlock hardware-bound Windows Passkeys.
                      </p>
                    </div>
                    <div className={`p-3 rounded-xl border ${subCardCls}`}>
                      <div className="font-bold mb-1">3. Google Authenticator 6-Digit Code</div>
                      <p className="text-[11px] text-[#71717A]">
                        A rotating 30-second one-time TOTP code from your mobile Authenticator app — used exclusively for 2FA verification and step-up checks.
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#71717A]">
                    Daily login after setup: Visit AVEN360 ERP, enter your Work Email, and authenticate with your Primary or Backup Passkey.
                    Never share passwords, PINs, TOTP codes, or emergency recovery codes with anyone, including Administrators.
                  </p>
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
