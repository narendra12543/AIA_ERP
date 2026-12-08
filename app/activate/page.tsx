"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

interface InvitationPreview {
  valid: boolean;
  employeeName?: string;
  maskedEmail?: string;
  roleName?: string;
  departmentName?: string | null;
  designationName?: string | null;
  employeeId?: string | null;
  expiresAt?: string;
  error?: string;
}

function ActivateAccountInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [token, setToken] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [inviteInfo, setInviteInfo] = useState<InvitationPreview | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [devicePendingMsg, setDevicePendingMsg] = useState("");

  useEffect(() => {
    const t = String(searchParams.get("token") || "").trim();
    if (t) {
      setToken(t);
      // Scrub token from address bar/browser history while retaining it safely in memory
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", "/activate");
      }
      void verifyTokenPreview(t);
    } else {
      setLoading(false);
      setInviteInfo({
        valid: false,
        error: "No activation token was found in this link. Please open the exact invitation link from your Welcome Email.",
      });
    }
  }, [searchParams]);

  async function verifyTokenPreview(rawToken: string) {
    setLoading(true);
    try {
      const res = await fetch(`/api/auth/onboarding/activate?token=${encodeURIComponent(rawToken)}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({ valid: false }));
      setInviteInfo(data);
    } catch {
      setInviteInfo({
        valid: false,
        error: "Unable to verify activation link right now. Please try again shortly.",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleActivateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError("");
    if (newPassword.length < 12) {
      setSubmitError("Personal password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setSubmitError("Personal password and confirmation do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/onboarding/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          token,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "DEVICE_PENDING_APPROVAL") {
        setDevicePendingMsg(
          data.error ||
            "Your personal password has been configured, and your device is now pending Administrator approval."
        );
        return;
      }
      if (!res.ok) {
        setSubmitError(data.error || "Unable to activate account.");
        return;
      }

      if (typeof window !== "undefined" && data.session?.token && data.user) {
        sessionStorage.setItem(
          "aven_tab_session",
          JSON.stringify({
            user: data.user,
            expiresAt: data.session.expiresAt,
            token: data.session.token,
          })
        );
        localStorage.removeItem("aven_current_user");
      }

      router.replace("/");
    } catch {
      setSubmitError("Network error during account activation. Please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  const pwChecks = [
    { ok: newPassword.length >= 12, label: "At least 12 characters (passphrases supported)" },
    { ok: /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword), label: "Uppercase & lowercase letters recommended" },
    { ok: /\d/.test(newPassword) || /[^A-Za-z0-9]/.test(newPassword), label: "Numbers or special symbols recommended" },
    { ok: newPassword.length >= 12 && newPassword === confirmPassword, label: "Passwords match" },
  ];

  return (
    <div className="min-h-[100dvh] bg-[#080808] text-[#F5F5F5] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg rounded-2xl border border-[#27272A] bg-[#101010] shadow-2xl overflow-hidden">
        {/* Monochrome Brand Header */}
        <div className="px-6 py-5 bg-[#09090B] border-b border-[#262626] flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold tracking-[0.16em] text-white uppercase">AVEN360 ERP</div>
            <div className="text-[11px] text-[#A1A1AA] mt-0.5">Secure Employee Identity Activation</div>
          </div>
          <div className="w-9 h-9 rounded-xl border border-[#323236] bg-[#161618] flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-[#E4E4E7]" />
          </div>
        </div>

        <div className="p-6 space-y-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
              <div className="w-7 h-7 border-2 border-[#E5E5E5] border-t-transparent rounded-full animate-spin" />
              <p className="text-xs text-[#A1A1AA]">Verifying single-use activation invitation...</p>
            </div>
          ) : devicePendingMsg ? (
            <div data-testid="activate-device-pending-card" className="space-y-4">
              <div className="p-4 rounded-xl border border-[#3F3F46] bg-[#18181B] flex items-start gap-3">
                <Clock className="w-5 h-5 text-[#F4F4F5] shrink-0 mt-0.5" />
                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-white text-sm">Pending Administrator Device Approval</div>
                  <p className="text-[#D4D4D8] leading-relaxed">{devicePendingMsg}</p>
                  <p className="text-[#A1A1AA] leading-relaxed">
                    Your personal password has been set securely and your activation link has been retired.
                    Once an Administrator approves this device in Security Devices, sign in with your work email and personal password to resume Step 2 (Authenticator 2FA &amp; Passkey setup).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.replace("/")}
                className="w-full py-2.5 px-4 rounded-xl bg-white text-[#080808] font-semibold text-xs hover:bg-[#E4E4E7] transition cursor-pointer"
              >
                Return to AVEN360 Sign In
              </button>
            </div>
          ) : !inviteInfo?.valid ? (
            <div data-testid="activate-invalid-card" className="space-y-4">
              <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-rose-200 text-sm">Activation Link Invalid or Expired</div>
                  <p className="text-rose-200/80 leading-relaxed">
                    {inviteInfo?.error ||
                      "This activation link is invalid, expired, or has already been used. Contact your AVEN360 Administrator to issue a fresh invitation."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.replace("/")}
                className="w-full py-2.5 px-4 rounded-xl border border-[#323236] bg-[#161618] hover:bg-[#1E1E22] text-white font-semibold text-xs transition cursor-pointer"
              >
                Go to AVEN360 Sign In
              </button>
            </div>
          ) : (
            <form onSubmit={handleActivateSubmit} className="space-y-4">
              <div className="p-4 rounded-xl border border-[#27272A] bg-[#0B0B0D] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-base font-bold text-white">Welcome, {inviteInfo.employeeName}</h1>
                    <p className="text-xs text-[#A1A1AA]">{inviteInfo.maskedEmail}</p>
                  </div>
                  {inviteInfo.employeeId && (
                    <span className="px-2 py-1 rounded-md bg-[#18181B] border border-[#323236] font-mono text-[11px] text-[#E4E4E7]">
                      {inviteInfo.employeeId}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-[#D4D4D8]">
                  <span className="px-2 py-0.5 rounded bg-[#18181B] border border-[#2E2E32]">
                    Role: <strong>{inviteInfo.roleName}</strong>
                  </span>
                  {inviteInfo.departmentName && (
                    <span className="px-2 py-0.5 rounded bg-[#18181B] border border-[#2E2E32]">
                      Dept: <strong>{inviteInfo.departmentName}</strong>
                    </span>
                  )}
                  {inviteInfo.designationName && (
                    <span className="px-2 py-0.5 rounded bg-[#18181B] border border-[#2E2E32]">
                      {inviteInfo.designationName}
                    </span>
                  )}
                </div>
              </div>

              <div className="text-xs text-[#A1A1AA] leading-relaxed">
                Step 1 of 6: Create your personal password to activate your account and begin mandatory 2FA &amp; Passkey setup.
              </div>

              {submitError && (
                <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#D4D4D8] mb-1.5">
                    Create Personal Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPw ? "text" : "password"}
                      required
                      minLength={12}
                      autoComplete="new-password"
                      data-testid="activate-new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 12 characters"
                      className="w-full bg-[#09090B] border border-[#323236] focus:border-[#E4E4E7] rounded-xl pl-9 pr-10 py-2.5 text-sm text-white outline-none transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw(!showPw)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-white cursor-pointer"
                      aria-label={showPw ? "Hide password" : "Show password"}
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#D4D4D8] mb-1.5">
                    Confirm Personal Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPw ? "text" : "password"}
                      required
                      minLength={12}
                      autoComplete="new-password"
                      data-testid="activate-confirm-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your personal password"
                      className="w-full bg-[#09090B] border border-[#323236] focus:border-[#E4E4E7] rounded-xl pl-9 pr-3 py-2.5 text-sm text-white outline-none transition"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-[#27272A] bg-[#0B0B0D] space-y-1.5">
                {pwChecks.map((c) => (
                  <div key={c.label} className={`flex items-center gap-2 text-[11px] ${c.ok ? "text-emerald-300" : "text-[#71717A]"}`}>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{c.label}</span>
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="activate-submit-btn"
                className="w-full py-3 px-4 rounded-xl bg-white text-[#080808] hover:bg-[#E4E4E7] disabled:opacity-50 font-bold text-xs tracking-wide flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <span>{submitting ? "Activating Account..." : "Set Personal Password & Continue Setup"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ActivatePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] bg-[#080808] flex items-center justify-center text-[#A1A1AA] text-xs">
          Loading activation workspace...
        </div>
      }
    >
      <ActivateAccountInner />
    </Suspense>
  );
}
