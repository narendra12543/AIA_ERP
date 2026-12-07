"use client";

import React, { useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { User } from "../lib/types";
import {
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  KeyRound,
  Smartphone,
  ShieldCheck,
  HelpCircle,
  ArrowLeft,
  CheckCircle2,
  Sun,
  Moon,
  ChevronDown,
  ChevronUp,
  UserCheck,
} from "lucide-react";

interface LoginScreenProps {
  onLogin: (
    user: User,
    session?: { expiresAt: string; token?: string; mustChangePassword?: boolean; authMethod?: string }
  ) => void;
  availableUsers: User[];
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  sessionMessage?: string;
}

type AuthViewMode = "primary" | "password" | "mfa_totp" | "recovery_verify" | "admin_recovery";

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

  // Error / progressive 3-interaction recovery reveal
  const [error, setError] = useState("");
  const [infoNotice, setInfoNotice] = useState("");
  const [uiFailureCount, setUiFailureCount] = useState(0);
  const [recoveryExpanded, setRecoveryExpanded] = useState(false);

  // MFA step state
  const [mfaChallengeToken, setMfaChallengeToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaUseRecoveryCode, setMfaUseRecoveryCode] = useState(false);
  const [trustDevice, setTrustDevice] = useState(true);

  // Recovery view state
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodeInput, setRecoveryCodeInput] = useState("");
  const [adminRecoveryReason, setAdminRecoveryReason] = useState("");

  function recordUiUnsuccessfulInteraction(baseMsg: string, kind: "canceled" | "unsupported" | "network" | "rejected") {
    const next = uiFailureCount + 1;
    setUiFailureCount(next);

    if (next >= 3) {
      setRecoveryExpanded(true);
    }

    if (next === 1) {
      setError(baseMsg);
      return;
    }

    if (next === 2) {
      const hint =
        kind === "canceled"
          ? " Confirm your device biometric, PIN, or security key prompt to continue."
          : kind === "unsupported"
            ? " This browser or device cannot access a local Passkey. Try another device or sign in with Password + MFA."
            : " Verify your Work Email and authenticator/passkey, or prepare a backup option.";
      setError(`${baseMsg}${hint}`);
      return;
    }

    setError(`${baseMsg} Recovery options are now available below.`);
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
          optRes.status === 429 ? "rejected" : "network"
        );
        return;
      }

      if (optData?.flow === "password_required" || optData?.passkeyRequired === false) {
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
        let assertion: any;
        try {
          assertion = await startAuthentication({ optionsJSON: optData.options });
        } catch (clientErr: any) {
          setLoading(false);
          const classified = classifyWebAuthnClientError(clientErr);
          recordUiUnsuccessfulInteraction(classified.message, classified.kind);
          return;
        }

        const verifyRes = await fetch("/api/auth/passkey/login/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
        setUiFailureCount(0);
        setRecoveryExpanded(false);
        onLogin(verifyData.user, {
          ...(verifyData.session || {}),
          authMethod: verifyData.authMethod || "passkey",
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
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setLoading(false);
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
      setUiFailureCount(0);
      setRecoveryExpanded(false);
      onLogin(data.user, {
        ...(data.session || {}),
        authMethod: "password",
      });
    } catch {
      setLoading(false);
      recordUiUnsuccessfulInteraction("Network error while verifying credentials.", "network");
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
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
        recordUiUnsuccessfulInteraction(
          data?.error || "Invalid verification code. Please try again.",
          "rejected"
        );
        return;
      }

      setLoading(false);
      setUiFailureCount(0);
      setRecoveryExpanded(false);
      onLogin(data.user, {
        ...(data.session || {}),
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
        recordUiUnsuccessfulInteraction(
          data?.error || "Recovery verification failed.",
          "rejected"
        );
        return;
      }

      setLoading(false);
      setUiFailureCount(0);
      setRecoveryExpanded(false);
      onLogin(data.user, {
        ...(data.session || {}),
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

  // Signature Monochrome Tokens (Light default + Dark)
  const canvasCls = isDark
    ? "bg-[#080808] text-[#FFFFFF]"
    : "bg-[#FFFFFF] text-[#080808]";
  const cardCls = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF] shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] shadow-[0_20px_50px_-20px_rgba(8,8,8,0.12)]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";
  const inputCls = isDark
    ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#737373] focus:border-[#FFFFFF] focus:ring-1 focus:ring-[#FFFFFF]/20"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#737373] focus:border-[#080808] focus:ring-1 focus:ring-[#080808]/15";
  const primaryBtnCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] hover:bg-[#E5E5E5] active:bg-[#D4D4D4]"
    : "bg-[#080808] text-[#FFFFFF] hover:bg-[#1C1C1C] active:bg-[#262626]";
  const secondaryBtnCls = isDark
    ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]"
    : "bg-[#FAFAFA] border-[#DADADA] text-[#080808] hover:bg-[#F0F0F0]";
  const dividerCls = isDark ? "border-[#2A2A2A]" : "border-[#E5E5E5]";

  return (
    <div className={`min-h-[100dvh] w-full flex flex-col justify-between font-sans relative overflow-x-hidden ${canvasCls}`}>
      {/* Subtle monochrome top bar with optional theme switcher */}
      <div className="w-full flex items-center justify-end px-4 sm:px-6 pt-4 sm:pt-5">
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer min-h-[36px] ${secondaryBtnCls}`}
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? "Light" : "Dark"}</span>
          </button>
        )}
      </div>

      {/* Centered Authentication Card */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6">
        <div className={`w-full max-w-[400px] rounded-xl border p-6 sm:p-8 transition-colors ${cardCls}`}>
          {/* AVEN360 Wordmark & Enterprise Subtitle */}
          <div className="flex flex-col items-center text-center mb-7">
            <svg
              width="148"
              height="32"
              viewBox="0 0 148 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-label="AVEN360"
              className="mb-1.5 select-none"
            >
              <text
                x="74"
                y="24"
                textAnchor="middle"
                fill="currentColor"
                fontFamily="var(--font-geist-sans), Inter, system-ui, sans-serif"
                fontSize="26"
                fontWeight="700"
                letterSpacing="-0.03em"
              >
                AVEN360
              </text>
            </svg>
            <p className={`text-[13px] font-normal tracking-tight ${mutedCls}`}>
              Enterprise Management System
            </p>
          </div>

          {/* Secure Access Header */}
          <div className={`flex items-center justify-center gap-2 pb-4 mb-5 border-b ${dividerCls}`}>
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[14px] font-medium tracking-tight">Secure Access</span>
          </div>

          {/* Session Timeout / Expiry Notification */}
          {sessionMessage && !error && !infoNotice && (
            <div
              role="status"
              className={`mb-4 p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                isDark
                  ? "bg-[#161616] border-[#363636] text-[#E5E5E5]"
                  : "bg-[#F7F7F7] border-[#DADADA] text-[#262626]"
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sessionMessage}</span>
            </div>
          )}

          {/* Error Notification */}
          {error && (
            <div
              role="alert"
              className={`mb-4 p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                isDark
                  ? "bg-[#1A1212] border-[#523030] text-[#FCA5A5]"
                  : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Success / Info Notification */}
          {infoNotice && (
            <div
              role="status"
              className={`mb-4 p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                isDark
                  ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                  : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoNotice}</span>
            </div>
          )}

          {/* VIEW 1: PRIMARY SIGN IN (Approved Reference Screen) */}
          {mode === "primary" && (
            <form noValidate onSubmit={(e) => handlePrimarySignIn(e)} className="space-y-4">
              <div>
                <label htmlFor="aven-work-email" className="block text-xs font-medium mb-1.5">
                  Work Email
                </label>
                <input
                  id="aven-work-email"
                  name="email"
                  type="email"
                  autoComplete="username webauthn"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@avenautomation.in"
                  disabled={loading}
                  required
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border outline-none transition-colors min-h-[44px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${primaryBtnCls}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{authStatusText}</span>
                  </>
                ) : (
                  <span>Secure Sign In</span>
                )}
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
                    className={`w-full rounded-lg pl-3.5 pr-10 py-2.5 text-sm border outline-none transition-colors min-h-[44px] ${inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${mutedCls}`}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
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
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm font-mono tracking-wider border outline-none transition-colors min-h-[44px] ${inputCls}`}
                />
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={trustDevice}
                  onChange={(e) => setTrustDevice(e.target.checked)}
                  className="rounded border-[#DADADA] accent-[#080808]"
                />
                <span className={mutedCls}>Remember this device for 90 days</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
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
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border outline-none min-h-[44px] ${inputCls}`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Password</label>
                <input
                  type="password"
                  value={recoveryPassword}
                  onChange={(e) => setRecoveryPassword(e.target.value)}
                  placeholder="Current password"
                  disabled={loading}
                  required
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border outline-none min-h-[44px] ${inputCls}`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Authenticator or Recovery Code</label>
                <input
                  type="text"
                  value={recoveryCodeInput}
                  onChange={(e) => setRecoveryCodeInput(e.target.value)}
                  placeholder="6-digit code or 8-char recovery code"
                  disabled={loading}
                  required
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm font-mono border outline-none min-h-[44px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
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
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border outline-none min-h-[44px] ${inputCls}`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Reason (Optional)</label>
                <input
                  type="text"
                  value={adminRecoveryReason}
                  onChange={(e) => setAdminRecoveryReason(e.target.value)}
                  placeholder="Replaced phone / lost security key"
                  disabled={loading}
                  maxLength={200}
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border outline-none min-h-[44px] ${inputCls}`}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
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

          {/* Footer Link & Progressive Recovery Options */}
          {mode === "primary" && (
            <div className="mt-5 pt-4 border-t border-dashed border-[#DADADA] dark:border-[#2A2A2A]">
              <button
                type="button"
                onClick={() => setRecoveryExpanded((v) => !v)}
                className={`w-full flex items-center justify-center gap-1.5 text-xs font-medium py-1.5 transition-colors cursor-pointer ${mutedCls} hover:text-current`}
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium text-left transition-colors min-h-[42px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>Use Passkey on another device</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handlePrimarySignIn(undefined, { isBackupAttempt: true })}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium text-left transition-colors min-h-[42px] cursor-pointer ${secondaryBtnCls}`}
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium text-left transition-colors min-h-[42px] cursor-pointer ${secondaryBtnCls}`}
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium text-left transition-colors min-h-[42px] cursor-pointer ${secondaryBtnCls}`}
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium text-left transition-colors min-h-[42px] cursor-pointer ${secondaryBtnCls}`}
                  >
                    <UserCheck className="w-4 h-4 shrink-0" />
                    <span>Request Admin Recovery</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Subtle enterprise footer */}
      <footer className={`w-full text-center px-4 pb-5 text-[11px] ${mutedCls}`}>
        AVEN360 · Aven Industrial Automation
      </footer>
    </div>
  );
}
