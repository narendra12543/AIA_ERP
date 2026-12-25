"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { startAuthentication } from "@simplewebauthn/browser";
import { User } from "../lib/types";
import { hasLocalDeviceKey, signDeviceAuthChallenge } from "../lib/client-device-key";
import { getNativeDeviceHeaders } from "../lib/native-bridge";
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  KeyRound,
  Smartphone,
  ShieldCheck,
  HelpCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  UserCheck,
} from "lucide-react";
import {
  AvenMonogram,
  PlatinumShieldPedestal,
  PlatinumWavesBackdrop,
} from "./PlatinumShieldHero";

interface LoginScreenProps {
  onLogin: (
    user: User,
    session?: {
      expiresAt: string;
      token?: string;
      mustChangePassword?: boolean;
      authMethod?: string;
      passkeyExpiryExempt?: boolean;
    }
  ) => void;
  availableUsers: User[];
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  sessionMessage?: string;
}

type AuthViewMode = "primary" | "password" | "device_totp" | "mfa_totp" | "recovery_verify" | "admin_recovery";

export default function LoginScreen({
  onLogin,
  theme = "light",
  onToggleTheme,
  sessionMessage,
}: LoginScreenProps) {
  const isDark = theme === "dark";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [mode, setMode] = useState<AuthViewMode>("primary");
  const [loading, setLoading] = useState(false);
  const [authStatusText, setAuthStatusText] = useState("Authenticating… Please wait");

  const LOGIN_ATTEMPTS_STORAGE_KEY = "aven_login_ui_attempts_v1";

  // Error / progressive 3-interaction recovery reveal
  const [error, setError] = useState("");
  const [infoNotice, setInfoNotice] = useState("");
  const [uiFailureCount, setUiFailureCount] = useState(0);
  const [recoveryExpanded, setRecoveryExpanded] = useState(false);

  useEffect(() => {
    try {
      const saved = Number(sessionStorage.getItem(LOGIN_ATTEMPTS_STORAGE_KEY) || "0");
      if (Number.isFinite(saved) && saved > 0) {
        setUiFailureCount(Math.floor(saved));
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  function resetUiAttempts() {
    setUiFailureCount(0);
    setRecoveryExpanded(false);
    try {
      sessionStorage.removeItem(LOGIN_ATTEMPTS_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }

  // MFA step state
  const [mfaChallengeToken, setMfaChallengeToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaUseRecoveryCode, setMfaUseRecoveryCode] = useState(false);
  const [trustDevice, setTrustDevice] = useState(true);

  // Approved Cryptographic Device Key + TOTP step state (eligible Non-Admin only)
  const [deviceTotpState, setDeviceTotpState] = useState<{
    challengeToken: string;
    credentialId: string;
    canonicalPayload: string;
    hasPasskeyToo: boolean;
  } | null>(null);
  const [deviceTotpCode, setDeviceTotpCode] = useState("");

  // Recovery view state
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodeInput, setRecoveryCodeInput] = useState("");
  const [adminRecoveryReason, setAdminRecoveryReason] = useState("");

  function recordUiUnsuccessfulInteraction(baseMsg: string, kind: "canceled" | "unsupported" | "network" | "rejected") {
    // Browser cancellations and transient network failures must not count as authentication failures
    if (kind === "canceled" || kind === "network") {
      setError(baseMsg);
      return;
    }

    const next = uiFailureCount + 1;
    setUiFailureCount(next);
    try {
      sessionStorage.setItem(LOGIN_ATTEMPTS_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage access errors
    }

    if (next >= 3) {
      // Do not auto-expand recovery panel when revealing "Need help signing in?" at threshold 3
      setError(`${baseMsg} Recovery options are now available below.`);
      return;
    }

    if (next === 1) {
      setError(baseMsg);
      return;
    }

    const hint =
      kind === "unsupported"
        ? " This browser or device cannot access a local Passkey. Verify your Work Email or use another enrolled method."
        : " Please check your Work Email and authentication credentials and try again.";
    setError(`${baseMsg}${hint}`);
  }

  function clearFeedback() {
    setError("");
    setInfoNotice("");
  }

  function classifyWebAuthnClientError(err: any): { message: string; kind: "canceled" | "unsupported" | "network" } {
    const name = String(err?.name || "");
    const msg = String(err?.message || "");
    if (name === "NotAllowedError" || name === "AbortError" || /cancel|abort|timeout/i.test(msg)) {
      return {
        message: "Passkey prompt was dismissed or timed out.",
        kind: "canceled",
      };
    }
    if (name === "NotSupportedError" || name === "SecurityError" || /not supported|not available/i.test(msg)) {
      return {
        message: "Passkeys are not supported or unavailable in this browser context.",
        kind: "unsupported",
      };
    }
    return {
      message: "Unable to complete device Passkey verification.",
      kind: "network",
    };
  }

  async function handlePrimarySignIn(
    e?: React.FormEvent,
    opts?: { discoverable?: boolean; isBackupAttempt?: boolean }
  ) {
    if (e) e.preventDefault();
    if (loading) return;
    clearFeedback();

    const cleanEmail = email.trim().toLowerCase();
    const discoverable = Boolean(opts?.discoverable);

    if (!discoverable && !cleanEmail) {
      recordUiUnsuccessfulInteraction("Please enter your Work Email address.", "rejected");
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      recordUiUnsuccessfulInteraction("Please enter a valid Work Email address.", "rejected");
      return;
    }

    setLoading(true);
    setAuthStatusText("Authenticating… Please wait");

    try {
      const optRes = await fetch("/api/auth/passkey/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(cleanEmail ? { email: cleanEmail } : {}),
          discoverable,
        }),
      });
      const optData = await optRes.json().catch(() => ({}));

      if (!optRes.ok) {
        setLoading(false);
        recordUiUnsuccessfulInteraction(
          optData?.error || "Unable to initiate sign in. Please try again.",
          optRes.status >= 500 ? "network" : "rejected"
        );
        return;
      }

      if (optData?.flow === "device_totp" && optData?.deviceTotp?.credentialId) {
        const hasKey = await hasLocalDeviceKey(optData.deviceTotp.credentialId);
        if (hasKey) {
          setDeviceTotpState({
            challengeToken: optData.deviceTotp.challengeToken,
            credentialId: optData.deviceTotp.credentialId,
            canonicalPayload: optData.deviceTotp.canonicalPayload,
            hasPasskeyToo: false,
          });
          setDeviceTotpCode("");
          setLoading(false);
          setMode("device_totp");
          return;
        }
        setDeviceTotpState(null);
        setLoading(false);
        setPassword("");
        setMode("password");
        setInfoNotice("Browser device key unavailable on this profile. Continue with Password + Authenticator Code or re-enroll in aSettings.");
        return;
      }

      if (optData?.flow === "password_required" || optData?.passkeyRequired === false) {
        setDeviceTotpState(null);
        if (opts?.isBackupAttempt) {
          setLoading(false);
          recordUiUnsuccessfulInteraction(
            "No enrolled Passkey found for this account on this browser. Try Password + MFA or Admin Recovery.",
            "unsupported"
          );
          return;
        }
        setLoading(false);
        setPassword("");
        setMode("password");
        return;
      }

      if (optData?.flow === "passkey" && optData?.options && optData?.challengeToken) {
        let localDevKeyReady = false;
        if (optData?.deviceTotp?.credentialId) {
          localDevKeyReady = await hasLocalDeviceKey(optData.deviceTotp.credentialId);
        }
        if (localDevKeyReady && optData?.deviceTotp) {
          setDeviceTotpState({
            challengeToken: optData.deviceTotp.challengeToken,
            credentialId: optData.deviceTotp.credentialId,
            canonicalPayload: optData.deviceTotp.canonicalPayload,
            hasPasskeyToo: true,
          });
        } else {
          setDeviceTotpState(null);
        }

        let assertion: any;
        try {
          assertion = await startAuthentication({ optionsJSON: optData.options });
        } catch (clientErr: any) {
          setLoading(false);
          const classified = classifyWebAuthnClientError(clientErr);
          recordUiUnsuccessfulInteraction(classified.message, classified.kind);
          return;
        }

        const devHeaders = await getNativeDeviceHeaders().catch(() => ({}));
        const verifyRes = await fetch("/api/auth/passkey/login/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...devHeaders },
          body: JSON.stringify({
            challengeToken: optData.challengeToken,
            assertion,
            ...(cleanEmail ? { email: cleanEmail } : {}),
          }),
        });
        const verifyData = await verifyRes.json().catch(() => ({}));

        if (!verifyRes.ok || !verifyData?.user) {
          setLoading(false);
          recordUiUnsuccessfulInteraction(
            verifyData?.error || "Passkey verification failed. Please retry.",
            "rejected"
          );
          return;
        }

        setLoading(false);
        resetUiAttempts();
        onLogin(verifyData.user, {
          ...(verifyData.session || {}),
          featureFlags: verifyData.featureFlags,
          authMethod: verifyData.authMethod || "passkey",
          passkeyExpiryExempt: Boolean(verifyData.passkeyExpiryExempt ?? verifyData.session?.passkeyExpiryExempt),
        });
        return;
      }

      setLoading(false);
      recordUiUnsuccessfulInteraction("Authentication could not be completed. Please try again.", "network");
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error while contacting authentication service.", "network");
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    clearFeedback();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      recordUiUnsuccessfulInteraction("Please enter your Work Email and password.", "rejected");
      return;
    }

    setLoading(true);
    setAuthStatusText("Authenticating… Please wait");

    try {
      const devHeaders = await getNativeDeviceHeaders().catch(() => ({}));
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...devHeaders },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setLoading(false);
        const code = String(data?.code || "");
        if (code === "DEVICE_PENDING_APPROVAL" || code === "DEVICE_BLOCKED" || code === "DEVICE_EXPIRED") {
          setPassword("");
          setMode("primary");
          setError(data?.error || "Device approval required. Please contact your administrator to approve this device.");
          return;
        }
        recordUiUnsuccessfulInteraction(
          data?.error || "Invalid Work Email or password.",
          "rejected"
        );
        return;
      }

      if (data?.mfaRequired && data?.challengeToken) {
        setMfaChallengeToken(data.challengeToken);
        setMfaCode("");
        setMfaUseRecoveryCode(false);
        setMode("mfa_totp");
        setLoading(false);
        return;
      }

      if (!data?.user) {
        setLoading(false);
        recordUiUnsuccessfulInteraction("Unexpected sign-in response.", "network");
        return;
      }

      setLoading(false);
      resetUiAttempts();
      onLogin(data.user, {
        ...(data.session || {}),
        featureFlags: data.featureFlags,
        authMethod: "password",
      });
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error while verifying credentials.", "network");
    }
  }

  async function handleDeviceTotpSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || !deviceTotpState) return;
    clearFeedback();

    const cleanCode = deviceTotpCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      recordUiUnsuccessfulInteraction("Please enter your 6-digit Authenticator Code.", "rejected");
      return;
    }

    setLoading(true);
    setAuthStatusText("Verifying approved device key & TOTP…");
    try {
      let signatureB64 = "";
      try {
        signatureB64 = await signDeviceAuthChallenge(
          deviceTotpState.credentialId,
          deviceTotpState.canonicalPayload
        );
      } catch (keyErr: any) {
        setLoading(false);
        setDeviceTotpState(null);
        setMode("primary");
        recordUiUnsuccessfulInteraction(
          keyErr?.message || "Local cryptographic device key unavailable on this browser.",
          "unsupported"
        );
        return;
      }

      const res = await fetch("/api/auth/device-totp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeToken: deviceTotpState.challengeToken,
          credentialId: deviceTotpState.credentialId,
          signatureB64,
          totpCode: cleanCode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.user) {
        const code = String(data?.code || "");
        if (code === "DEVICE_NOT_APPROVED" || code === "DEVICE_REQUIRED" || code === "INELIGIBLE_ROLE" || res.status === 429) {
          setLoading(false);
          setDeviceTotpState(null);
          setDeviceTotpCode("");
          setMode("primary");
          recordUiUnsuccessfulInteraction(
            data?.error || "Device verification expired or unavailable. Please sign in again.",
            res.status === 429 ? "network" : "rejected"
          );
          return;
        }
        // Single-use server challenge was consumed on this attempt; fetch a fresh single-use
        // challenge automatically so the user can retry their 6-digit TOTP without bouncing screens.
        try {
          const cleanEmail = email.trim().toLowerCase();
          if (cleanEmail) {
            const refreshRes = await fetch("/api/auth/passkey/login/options", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: cleanEmail }),
            });
            const refreshData = await refreshRes.json().catch(() => ({}));
            if (refreshRes.ok && refreshData?.deviceTotp?.credentialId && (await hasLocalDeviceKey(refreshData.deviceTotp.credentialId))) {
              setDeviceTotpState({
                challengeToken: refreshData.deviceTotp.challengeToken,
                credentialId: refreshData.deviceTotp.credentialId,
                canonicalPayload: refreshData.deviceTotp.canonicalPayload,
                hasPasskeyToo: refreshData.flow === "passkey",
              });
            } else {
              setDeviceTotpState(null);
              setMode("primary");
            }
          }
        } catch {
          // Keep current state or fall back cleanly on next attempt
        }
        setLoading(false);
        setDeviceTotpCode("");
        recordUiUnsuccessfulInteraction(
          data?.error || "Invalid Authenticator Code or device signature.",
          "rejected"
        );
        return;
      }

      setLoading(false);
      resetUiAttempts();
      onLogin(data.user, {
        ...(data.session || {}),
        featureFlags: data.featureFlags,
        authMethod: "device_totp",
        passkeyExpiryExempt: false,
      });
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error while verifying device credential.", "network");
    }
  }

  async function handleMfaSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    clearFeedback();

    const trimmedCode = mfaCode.trim();
    if (!trimmedCode) {
      recordUiUnsuccessfulInteraction(
        mfaUseRecoveryCode ? "Please enter your 8-character recovery code." : "Please enter the 6-digit authenticator code.",
        "rejected"
      );
      return;
    }

    setLoading(true);
    setAuthStatusText("Authenticating… Please wait");

    try {
      const devHeaders = await getNativeDeviceHeaders().catch(() => ({}));
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...devHeaders },
        body: JSON.stringify({
          action: "verify_login",
          challengeToken: mfaChallengeToken,
          code: trimmedCode,
          trustDevice,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.user) {
        setLoading(false);
        const code = String(data?.code || "");
        const errMsg = String(data?.error || "");
        if (code === "DEVICE_PENDING_APPROVAL" || code === "DEVICE_BLOCKED" || code === "DEVICE_EXPIRED") {
          setMfaChallengeToken("");
          setMfaCode("");
          setPassword("");
          setMode("primary");
          setError(errMsg || "Device approval required. Please contact your administrator to approve this device.");
          return;
        }
        if (res.status === 401 && /expired or invalid/i.test(errMsg)) {
          // Consumed or expired MFA challenge: restart authentication flow cleanly instead of reusing dead token
          setMfaChallengeToken("");
          setMfaCode("");
          setPassword("");
          setMode("primary");
          setError("Authentication challenge expired. Please sign in again.");
          return;
        }
        recordUiUnsuccessfulInteraction(
          data?.error || "Invalid verification code. Please try again.",
          "rejected"
        );
        return;
      }

      setLoading(false);
      resetUiAttempts();
      onLogin(data.user, {
        ...(data.session || {}),
        featureFlags: data.featureFlags,
        authMethod: "password",
      });
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error while verifying MFA.", "network");
    }
  }

  async function handleRecoveryVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    clearFeedback();

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = recoveryCodeInput.trim();
    if (!cleanEmail || !recoveryPassword || !cleanCode) {
      recordUiUnsuccessfulInteraction("Work Email, current password, and recovery or authenticator code are required.", "rejected");
      return;
    }

    setLoading(true);
    setAuthStatusText("Authenticating… Please wait");

    const isSixDigitTotp = /^\d{6}$/.test(cleanCode.replace(/\s+/g, ""));
    try {
      const res = await fetch("/api/auth/recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_recovery",
          email: cleanEmail,
          password: recoveryPassword,
          ...(isSixDigitTotp ? { totpCode: cleanCode } : { recoveryCode: cleanCode }),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.user) {
        setLoading(false);
        const code = String(data?.code || "");
        if (code === "DEVICE_PENDING_APPROVAL" || code === "DEVICE_BLOCKED" || code === "DEVICE_EXPIRED") {
          setRecoveryPassword("");
          setRecoveryCodeInput("");
          setMode("primary");
          setError(data?.error || "Device approval required. Please contact your administrator to approve this device.");
          return;
        }
        recordUiUnsuccessfulInteraction(
          data?.error || "Recovery verification failed.",
          "rejected"
        );
        return;
      }

      setLoading(false);
      resetUiAttempts();
      onLogin(data.user, {
        ...(data.session || {}),
        featureFlags: data.featureFlags,
        authMethod: data.authMethod || "recovery",
      });
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error during recovery verification.", "network");
    }
  }

  async function handleAdminRecoveryRequest(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    clearFeedback();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      recordUiUnsuccessfulInteraction("Please enter a valid Work Email address.", "rejected");
      return;
    }

    setLoading(true);
    setAuthStatusText("Authenticating… Please wait");
    try {
      const res = await fetch("/api/auth/recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_admin_recovery",
          email: cleanEmail,
          reason: adminRecoveryReason.trim() || "Lost Passkey or device unavailable",
        }),
      });
      const data = await res.json().catch(() => ({}));
      setLoading(false);

      if (!res.ok) {
        setError(data?.error || "Unable to log recovery request right now.");
        return;
      }
      setInfoNotice(
        data?.message ||
          "If an eligible account matches, your recovery request has been logged for Administrator review."
      );
    } catch {
      setLoading(false);
      setError("Network error while logging recovery request.");
    }
  }

  // Dual-mode AVEN360 Enterprise Tokens: Glossy Titanium Silver Light vs Obsidian Graphite Dark
  const cardSurfaceCls = isDark
    ? "relative rounded-[8px] border border-[#373F48] text-[#F1F3F5] bg-[#1B2026] shadow-[0_20px_50px_rgba(0,0,0,0.75)]"
    : "relative rounded-[8px] border border-[#AAB1BA] text-[#17191C] bg-[#FFFFFF] shadow-[0_12px_32px_rgba(15,17,20,0.10),inset_0_1px_0_#FFFFFF]";
  const mutedCls = isDark ? "text-[#A8A8A8]" : "text-[#62676D]";
  const labelCls = isDark ? "text-[#E5E5E5]" : "text-[#17191C]";
  const inputCls = isDark
    ? "bg-[#181818]/90 border-[#525252]/75 text-[#FFFFFF] placeholder-[#8C8C8C] focus:border-[#FFFFFF] focus:ring-2 focus:ring-[#FFFFFF]/20"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D] focus:border-[#080808] focus:ring-1 focus:ring-[#080808]";
  const primaryBtnCls = isDark
    ? "bg-gradient-to-b from-[#FFFFFF] via-[#E5E5E5] to-[#B8B8B8] text-[#080808] font-semibold border border-[#FFFFFF]/80 shadow-[0_6px_22px_rgba(255,255,255,0.12),inset_0_1px_0_#FFFFFF] hover:from-[#FFFFFF] hover:via-[#F2F2F2] hover:to-[#CCCCCC] active:scale-[0.995]"
    : "bg-gradient-to-b from-[#1E2126] to-[#080808] text-[#FFFFFF] font-semibold border border-[#080808] shadow-[0_4px_14px_rgba(8,8,8,0.22),inset_0_1px_0_rgba(255,255,255,0.16)] hover:from-[#262A30] hover:to-[#111317] active:scale-[0.995]";
  const secondaryBtnCls = isDark
    ? "bg-[#181818]/90 border-[#383838] text-[#E5E5E5] hover:bg-[#242424] hover:border-[#A8A8A8]/60 hover:text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] hover:bg-[#F4F6F8]";
  const noticeBoxCls = isDark ? "bg-[#141414]/95 border-[#3A3A3A] text-[#E5E5E5]" : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C]";
  const alertBoxCls = isDark ? "bg-[#191919] border-[#A8A8A8]/60 text-[#FFFFFF]" : "bg-rose-50 border-rose-300 text-rose-900";

  return (
    <div
      style={
        isDark
          ? undefined
          : {
              background:
                "radial-gradient(1100px 520px at 12% -8%, rgba(255,255,255,0.72), transparent 60%), linear-gradient(155deg, #E1E5EA 0%, #D2D6DC 50%, #C2C6CC 100%)",
            }
      }
      className={`min-h-[100dvh] w-full flex flex-col justify-between font-sans relative overflow-x-hidden pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pt-3 lg:pb-2 ${
        isDark ? "bg-[#050505] text-[#FFFFFF]" : "bg-[#D2D6DC] text-[#17191C]"
      }`}
    >
      {/* Monochrome wave backdrop */}
      {isDark && <PlatinumWavesBackdrop />}
      {onToggleTheme && (
        <div className="relative z-20 w-full max-w-[1260px] mx-auto px-4 sm:px-8 lg:px-12 pt-2 flex justify-end">
          <button
            type="button"
            onClick={onToggleTheme}
            className={`px-2.5 py-1 rounded-[6px] border text-[11px] font-medium cursor-pointer transition-colors ${secondaryBtnCls}`}
          >
            {isDark ? "Titanium Light" : "Obsidian Dark"}
          </button>
        </div>
      )}

      {/* Main Responsive Stage: Left Hero + Right Card on Desktop, Stacked Single Column on Mobile */}
      <main className="relative z-10 flex-1 w-full max-w-[1260px] mx-auto px-4 sm:px-8 lg:px-12 py-3 sm:py-5 lg:py-3 flex flex-col lg:grid lg:grid-cols-12 lg:items-center lg:gap-8 xl:gap-10 justify-center">
        {/* LEFT BRAND & SHIELD HERO (Desktop Left / Mobile Top) */}
        <section className="lg:col-span-6 xl:col-span-7 flex flex-col items-start lg:pr-4 w-full max-w-[440px] lg:max-w-[580px] mx-auto lg:mx-0">
          {/* Brand Row */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            <AvenMonogram metallic={isDark} className={`w-7 h-7 sm:w-8 sm:h-8 lg:w-9 lg:h-9 shrink-0 ${isDark ? "" : "text-[#080808]"}`} />
            <div className="flex items-baseline tracking-tight leading-none select-none">
              <span className={`text-[22px] sm:text-[26px] lg:text-[30px] font-bold ${isDark ? "text-[#FFFFFF]" : "text-[#080808]"}`}>
                AVEN360
              </span>
              <span className={`text-[22px] sm:text-[26px] lg:text-[30px] font-light ml-1.5 ${isDark ? "text-[#E5E5E5]" : "text-[#62676D]"}`}>
                ERP
              </span>
            </div>
          </div>

          {/* Enterprise Title */}
          <h1 className={`mt-2 sm:mt-3.5 lg:mt-4 text-[22px] sm:text-[30px] lg:text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] font-semibold tracking-tight ${isDark ? "text-[#FFFFFF]" : "text-[#17191C]"}`}>
            Enterprise
            <br />
            Management System
          </h1>
          <div className={`mt-2 sm:mt-3 w-10 sm:w-14 h-[2.5px] sm:h-[3px] rounded-full ${isDark ? "bg-gradient-to-r from-[#FFFFFF] via-[#E5E5E5] to-[#A8A8A8]" : "bg-[#080808]"}`} />
          {/* <p className="mt-2 sm:mt-2.5 text-[11.5px] sm:text-[12.5px] leading-relaxed text-[#B8B8B8] max-w-[430px]">
            Authorized internal ERP workspace for{" "}
            <span className="text-[#E5E5E5]">Aven Industrial Automation</span> managing
            quotations, procurement, finance, inventory, CRM, and optional Google Contacts &amp;
            Calendar workflows.{" "}
            <Link
              href="/privacy-policy"
              className="text-[#E5E5E5] hover:text-[#FFFFFF] underline underline-offset-2 transition-colors"
            >
              Privacy Policy
            </Link>
            .
          </p> */}

          {/* Mobile Compact Shield + Pedestal sitting cleanly above upper card rim */}
          <div className="lg:hidden w-full flex justify-center -mb-2 sm:-mb-3 mt-1.5 z-0">
            <PlatinumShieldPedestal className="w-[155px] sm:w-[200px] h-auto" />
          </div>

          {/* Desktop Centerpiece Metallic Shield & Pedestal */}
          <div className="hidden lg:flex w-full justify-center xl:justify-start xl:pl-14 mt-2 xl:mt-3">
            <PlatinumShieldPedestal className="w-[clamp(220px,36dvh,340px)] h-auto" />
          </div>
        </section>

        {/* RIGHT GRAPHITE GLASS LOGIN CARD */}
        <section className="lg:col-span-6 xl:col-span-5 w-full flex justify-center lg:justify-end z-10">
          <div className={`w-full max-w-[390px] sm:max-w-[410px] p-4 sm:p-5 ${cardSurfaceCls}`}>
            {/* Card Brand Wordmark */}
            <div className="relative flex flex-col items-center text-center mb-4">
              <AvenMonogram metallic={isDark} className={`w-7 h-7 sm:w-8 sm:h-8 mb-1.5 ${isDark ? "" : "text-[#080808]"}`} />
              <span className={`text-[19px] sm:text-[21px] font-bold tracking-[0.03em] leading-none select-none ${isDark ? "text-[#FFFFFF]" : "text-[#080808]"}`}>
                AVEN360
              </span>

              {/* Secure Access Subtitle & Short Bar */}
              <div className={`mt-2 flex items-center justify-center gap-1.5 ${labelCls}`}>
                <Lock className={`w-3.5 h-3.5 shrink-0 ${mutedCls}`} aria-hidden="true" />
                <span className="text-[12.5px] font-medium tracking-tight">Secure Access</span>
              </div>
              <div className={`mt-2 w-8 h-[2px] rounded-full ${isDark ? "bg-gradient-to-r from-[#A8A8A8] via-[#FFFFFF] to-[#A8A8A8]" : "bg-[#080808]"}`} />
            </div>

            {/* Session Timeout / Expiry Notification */}
            {sessionMessage && !error && !infoNotice && (
              <div
                role="status"
                className={`mb-3.5 p-2.5 rounded-[6px] border text-xs flex items-start gap-2 ${noticeBoxCls}`}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{sessionMessage}</span>
              </div>
            )}

            {/* Error Notification */}
            {error && (
              <div
                role="alert"
                className={`mb-3.5 p-2.5 rounded-[6px] border text-xs flex items-start gap-2 ${alertBoxCls}`}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Success / Info Notification */}
            {infoNotice && (
              <div
                role="status"
                className={`mb-3.5 p-2.5 rounded-[6px] border text-xs flex items-start gap-2 ${noticeBoxCls}`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoNotice}</span>
              </div>
            )}

            {/* VIEW 1: PRIMARY SIGN IN */}
            {mode === "primary" && (
              <form noValidate onSubmit={(e) => handlePrimarySignIn(e)} className="space-y-3.5">
                <div>
                  <label htmlFor="aven-work-email" className={`block text-xs font-medium mb-1.5 ${labelCls}`}>
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail
                      className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${mutedCls}`}
                      aria-hidden="true"
                    />
                    <input
                      id="aven-work-email"
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="username webauthn"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@avenautomation.in"
                      disabled={loading}
                      required
                      className={`w-full rounded-[6px] pl-9 pr-3 py-2 text-[15px] sm:text-sm border outline-none transition-colors min-h-[42px] ${inputCls}`}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className={`w-full rounded-[12px] px-4 py-2.5 text-[15px] transition-all flex items-center justify-center gap-2.5 min-h-[48px] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{authStatusText}</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                      <span>Secure Sign In</span>
                      <ArrowRight className="w-[17px] h-[17px] shrink-0" aria-hidden="true" />
                    </>
                  )}
                </button>

                {deviceTotpState && (
                  <button
                    type="button"
                    data-testid="use-approved-device-totp-btn"
                    disabled={loading}
                    onClick={() => {
                      clearFeedback();
                      setDeviceTotpCode("");
                      setMode("device_totp");
                    }}
                    className={`w-full rounded-[10px] px-3 py-2 text-xs font-medium border flex items-center justify-center gap-2 min-h-[40px] cursor-pointer transition-colors ${secondaryBtnCls}`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Use Approved Device + Authenticator Code</span>
                  </button>
                )}
              </form>
            )}

          {/* VIEW 1B: APPROVED CRYPTOGRAPHIC DEVICE KEY + TOTP (ELIGIBLE NON-ADMIN) */}
          {mode === "device_totp" && deviceTotpState && (
            <form onSubmit={handleDeviceTotpSubmit} className="space-y-4">
              <div className={`p-3 rounded-lg border text-xs ${secondaryBtnCls}`}>
                <div className="font-medium flex items-center gap-1.5 mb-0.5">
                  <ShieldCheck className="w-3.5 h-3.5" /> Approved Device + Authenticator Code
                </div>
                <p className={mutedCls}>
                  Verified browser cryptographic key detected. Enter your 6-digit Authenticator Code to sign in without a password.
                </p>
              </div>

              <div>
                <label htmlFor="aven-device-totp" className="block text-xs font-medium mb-1.5">
                  Authenticator Code
                </label>
                <input
                  id="aven-device-totp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={deviceTotpCode}
                  onChange={(e) => setDeviceTotpCode(e.target.value)}
                  placeholder="000000"
                  maxLength={6}
                  autoFocus
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm font-mono tracking-wider border outline-none transition-colors min-h-[46px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-[12px] px-4 py-2.5 text-sm transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{authStatusText}</span>
                  </>
                ) : (
                  <span>Verify Device &amp; Sign In</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setMode("primary");
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 text-xs py-1.5 cursor-pointer ${mutedCls} hover:underline`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Secure Sign In
              </button>
            </form>
          )}

          {/* VIEW 2: PASSWORD STEP (for non-passkey-first accounts or Password + MFA option) */}
          {mode === "password" && (
            <form noValidate onSubmit={handlePasswordSubmit} className="space-y-4">
              <div className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${secondaryBtnCls}`}>
                <span className="truncate font-medium">{email.trim().toLowerCase()}</span>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode("primary");
                  }}
                  className={`ml-2 shrink-0 underline underline-offset-2 cursor-pointer ${mutedCls}`}
                >
                  Change
                </button>
              </div>

              <div>
                <label htmlFor="aven-password" className="block text-xs font-medium mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="aven-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoFocus
                    disabled={loading}
                    required
                    className={`w-full rounded-[10px] pl-3.5 pr-10 py-2.5 text-[16px] sm:text-sm border outline-none transition-colors min-h-[46px] ${inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 cursor-pointer ${mutedCls} hover:text-[#FFFFFF]`}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-[12px] px-4 py-2.5 text-sm transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{authStatusText}</span>
                  </>
                ) : (
                  <span>Verify Password</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setMode("primary");
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 text-xs py-1.5 cursor-pointer ${mutedCls} hover:underline`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Secure Sign In
              </button>
            </form>
          )}

          {/* VIEW 3: TOTP / RECOVERY CODE MFA STEP */}
          {mode === "mfa_totp" && (
            <form onSubmit={handleMfaSubmit} className="space-y-4">
              <div className={`p-3 rounded-lg border text-xs ${secondaryBtnCls}`}>
                <div className="font-medium flex items-center gap-1.5 mb-0.5">
                  <ShieldCheck className="w-3.5 h-3.5" /> Two-Factor Authentication
                </div>
                <p className={mutedCls}>
                  {mfaUseRecoveryCode
                    ? "Enter one of your single-use 8-character backup recovery codes."
                    : "Enter the 6-digit code from your Authenticator app."}
                </p>
              </div>

              <div>
                <label htmlFor="aven-mfa-code" className="block text-xs font-medium mb-1.5">
                  {mfaUseRecoveryCode ? "Recovery Code" : "Authenticator Code"}
                </label>
                <input
                  id="aven-mfa-code"
                  type="text"
                  inputMode={mfaUseRecoveryCode ? "text" : "numeric"}
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={mfaUseRecoveryCode ? "XXXX-XXXX" : "000000"}
                  autoFocus
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm font-mono tracking-wider border outline-none transition-colors min-h-[46px] ${inputCls}`}
                />
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={trustDevice}
                  onChange={(e) => setTrustDevice(e.target.checked)}
                  className="rounded border-[#525252] accent-[#FFFFFF]"
                />
                <span className={mutedCls}>Remember this device for 90 days</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-[12px] px-4 py-2.5 text-sm transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{authStatusText}</span>
                  </>
                ) : (
                  <span>Verify & Sign In</span>
                )}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMfaCode("");
                    setMfaUseRecoveryCode((v) => !v);
                  }}
                  className={`${mutedCls} hover:underline cursor-pointer`}
                >
                  {mfaUseRecoveryCode ? "Use 6-digit app code" : "Use backup recovery code"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode("primary");
                  }}
                  className={`${mutedCls} hover:underline cursor-pointer`}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* VIEW 4: CONTROLLED RECOVERY CODE VERIFICATION */}
          {mode === "recovery_verify" && (
            <form onSubmit={handleRecoveryVerifySubmit} className="space-y-3.5">
              <div className={`p-3 rounded-lg border text-xs ${secondaryBtnCls}`}>
                <div className="font-medium mb-0.5">Controlled Account Recovery</div>
                <p className={mutedCls}>
                  Sign in with your Password and an Authenticator or single-use Recovery Code.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Work Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@avenautomation.in"
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm border outline-none min-h-[46px] ${inputCls}`}
                />
              </div>

              <div>
                <label className={`block text-xs font-medium mb-1 ${labelCls}`}>Password</label>
                <input
                  type="password"
                  value={recoveryPassword}
                  onChange={(e) => setRecoveryPassword(e.target.value)}
                  placeholder="Current password"
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm border outline-none min-h-[46px] ${inputCls}`}
                />
              </div>

              <div>
                <label className={`block text-xs font-medium mb-1 ${labelCls}`}>Authenticator or Recovery Code</label>
                <input
                  type="text"
                  value={recoveryCodeInput}
                  onChange={(e) => setRecoveryCodeInput(e.target.value)}
                  placeholder="6-digit code or 8-char recovery code"
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm font-mono border outline-none min-h-[46px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-[12px] px-4 py-2.5 text-sm transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{authStatusText}</span>
                  </>
                ) : (
                  <span>Verify Recovery Sign In</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setMode("primary");
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 text-xs py-1.5 cursor-pointer ${mutedCls} hover:underline`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Secure Sign In
              </button>
            </form>
          )}

          {/* VIEW 5: ADMIN RECOVERY REQUEST */}
          {mode === "admin_recovery" && (
            <form onSubmit={handleAdminRecoveryRequest} className="space-y-3.5">
              <div className={`p-3 rounded-lg border text-xs ${secondaryBtnCls}`}>
                <div className="font-medium mb-0.5">Request Administrator Recovery</div>
                <p className={mutedCls}>
                  Lost your primary and backup Passkeys? Submit a verification request for your AVEN360 Administrator.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Work Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@avenautomation.in"
                  disabled={loading}
                  required
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm border outline-none min-h-[46px] ${inputCls}`}
                />
              </div>

              <div>
                <label className={`block text-xs font-medium mb-1 ${labelCls}`}>Reason (Optional)</label>
                <input
                  type="text"
                  value={adminRecoveryReason}
                  onChange={(e) => setAdminRecoveryReason(e.target.value)}
                  placeholder="Replaced phone / lost security key"
                  disabled={loading}
                  maxLength={200}
                  className={`w-full rounded-[10px] px-3.5 py-2.5 text-[16px] sm:text-sm border outline-none min-h-[46px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-[12px] px-4 py-2.5 text-sm transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFFFF] ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting…</span>
                  </>
                ) : (
                  <span>Submit Recovery Request</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setMode("primary");
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 text-xs py-1.5 cursor-pointer ${mutedCls} hover:underline`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Secure Sign In
              </button>
            </form>
          )}

          {/* Footer Link & Progressive Recovery Options (strictly revealed after 3 unsuccessful attempts) */}
          {(mode === "primary" || mode === "device_totp" || mode === "password" || mode === "mfa_totp") && uiFailureCount >= 3 && (
            <div className="mt-5 pt-4 border-t border-dashed border-[#363636]">
              <button
                type="button"
                data-testid="need-help-signing-in-btn"
                onClick={() => setRecoveryExpanded((v) => !v)}
                className={`w-full flex items-center justify-center gap-1.5 text-xs font-medium py-1.5 transition-colors cursor-pointer ${mutedCls} hover:text-[#FFFFFF]`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Need help signing in?</span>
                {recoveryExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {recoveryExpanded && (
                <div className="mt-3 space-y-2" data-testid="recovery-options-panel">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handlePrimarySignIn(undefined, { discoverable: true })}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] border text-xs font-medium text-left transition-colors min-h-[44px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>Use Passkey on another device</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handlePrimarySignIn(undefined, { isBackupAttempt: true })}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] border text-xs font-medium text-left transition-colors min-h-[44px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <KeyRound className="w-4 h-4 shrink-0" />
                    <span>Use Backup Passkey</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      clearFeedback();
                      const clean = email.trim().toLowerCase();
                      if (!clean) {
                        setError("Enter your Work Email above first to continue with Password + MFA.");
                        return;
                      }
                      setPassword("");
                      setMode("password");
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] border text-xs font-medium text-left transition-colors min-h-[44px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Sign in with Password + MFA</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      clearFeedback();
                      setRecoveryPassword("");
                      setRecoveryCodeInput("");
                      setMode("recovery_verify");
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] border text-xs font-medium text-left transition-colors min-h-[44px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Use a Recovery Code</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      clearFeedback();
                      setMode("admin_recovery");
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] border text-xs font-medium text-left transition-colors min-h-[44px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <UserCheck className="w-4 h-4 shrink-0" />
                    <span>Request Admin Recovery</span>
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
        </section>
      </main>

      {/* Bottom enterprise signature with subtle monochrome horizontal rules & public legal links */}
      <footer className="relative z-10 w-full max-w-[1260px] mx-auto px-4 sm:px-8 pt-1.5 pb-[max(0.55rem,env(safe-area-inset-bottom))] lg:pb-1.5 flex items-center justify-center gap-4">
        <span
          aria-hidden="true"
          className="hidden sm:block h-px flex-1 max-w-[140px] lg:max-w-[200px] bg-gradient-to-r from-transparent via-[#A8A8A8]/70 to-[#FFFFFF]/85"
        />
        <div className={`flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs font-normal tracking-wide text-center ${labelCls}`}>
          <span className="whitespace-nowrap">AVEN360 – Aven Industrial Automation</span>
          <span aria-hidden="true" className={mutedCls}>•</span>
          <nav aria-label="Legal policies" className="inline-flex items-center gap-x-2.5">
            <Link
              href="/privacy-policy"
              className={`${mutedCls} hover:underline underline-offset-4 transition-colors whitespace-nowrap`}
            >
              Privacy Policy
            </Link>
            <span aria-hidden="true" className={mutedCls}>•</span>
            <Link
              href="/terms-of-service"
              className={`${mutedCls} hover:underline underline-offset-4 transition-colors whitespace-nowrap`}
            >
              Terms of Service
            </Link>
          </nav>
        </div>
        <span
          aria-hidden="true"
          className="hidden sm:block h-px flex-1 max-w-[140px] lg:max-w-[200px] bg-gradient-to-l from-transparent via-[#A8A8A8]/70 to-[#FFFFFF]/85"
        />
      </footer>
    </div>
  );
}
