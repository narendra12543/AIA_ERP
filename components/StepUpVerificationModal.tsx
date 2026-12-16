"use client";

import React, { useEffect, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { ShieldCheck, KeyRound, Lock, Loader2, X, AlertCircle } from "lucide-react";

interface StepUpVerificationModalProps {
  open: boolean;
  theme?: "dark" | "light";
  purpose?: "passkey_enroll" | "verify_credential" | "security_admin" | "sensitive_op";
  title?: string;
  description?: string;
  hasVerifiedPasskey?: boolean;
  mfaEnabled?: boolean;
  onVerified: (result: { verifiedAt: string; method: "passkey" | "password" }) => void;
  onCancel: () => void;
}

function getTabAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const tok = JSON.parse(raw)?.token;
        if (tok) headers["x-tab-session"] = tok;
      }
    } catch {}
  }
  return headers;
}

export default function StepUpVerificationModal({
  open,
  theme = "light",
  purpose = "security_admin",
  title = "Confirm Your Identity",
  description = "A fresh verification check is required before performing this sensitive security action.",
  hasVerifiedPasskey = false,
  mfaEnabled = false,
  onVerified,
  onCancel,
}: StepUpVerificationModalProps) {
  const isDark = theme === "dark";
  const [resolvedHasPasskey, setResolvedHasPasskey] = useState(hasVerifiedPasskey);
  const [resolvedMfaEnabled, setResolvedMfaEnabled] = useState(mfaEnabled);
  const [checkingSecurity, setCheckingSecurity] = useState(false);
  const [method, setMethod] = useState<"passkey" | "password">(hasVerifiedPasskey ? "passkey" : "password");
  const [currentPassword, setCurrentPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setResolvedHasPasskey(hasVerifiedPasskey);
  }, [hasVerifiedPasskey]);

  useEffect(() => {
    setResolvedMfaEnabled(mfaEnabled);
  }, [mfaEnabled]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError("");
    setCurrentPassword("");
    setTotpCode("");
    setMethod(hasVerifiedPasskey ? "passkey" : "password");
    setCheckingSecurity(true);

    void fetch("/api/auth/passkey/credentials", {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!active || !data) return;
        const serverMfa = Boolean(data?.readiness?.mfaEnabled);
        const creds = Array.isArray(data?.credentials) ? data.credentials : [];
        const serverPasskey = creds.some((c: any) => !c.revoked_at && Boolean(c.verified_at));
        setResolvedMfaEnabled(serverMfa);
        setResolvedHasPasskey(serverPasskey);
        if (serverPasskey && !hasVerifiedPasskey) {
          setMethod("passkey");
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingSecurity(false);
      });

    return () => {
      active = false;
    };
  }, [open, hasVerifiedPasskey]);

  if (!open) return null;

  async function handlePasskeyVerify() {
    if (loading) return;
    setError("");
    setLoading(true);
    try {
      const optRes = await fetch("/api/auth/passkey/step-up/options", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ purpose }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok || !optData?.options || !optData?.challengeToken) {
        setLoading(false);
        setError(optData?.error || "No active Passkey available for step-up. Use password verification instead.");
        setMethod("password");
        return;
      }

      const assertion = await startAuthentication({ optionsJSON: optData.options });
      const verRes = await fetch("/api/auth/passkey/step-up/verify", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          method: "passkey",
          purpose,
          challengeToken: optData.challengeToken,
          assertion,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      setLoading(false);
      if (!verRes.ok || !verData?.success) {
        setError(verData?.error || "Passkey verification failed.");
        return;
      }
      onVerified({ verifiedAt: verData.verifiedAt || new Date().toISOString(), method: "passkey" });
    } catch (err: any) {
      setLoading(false);
      const name = String(err?.name || "");
      if (name === "NotAllowedError" || name === "AbortError") {
        setError("Passkey verification was cancelled or timed out.");
      } else {
        setError(err?.message || "Passkey prompt failed. You can verify with Password instead.");
      }
    }
  }

  async function handlePasswordVerify(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError("");
    if (!currentPassword) {
      setError("Current password is required.");
      return;
    }
    const cleanTotp = totpCode.replace(/\D/g, "").slice(0, 6);
    if (resolvedMfaEnabled && cleanTotp.length !== 6) {
      setError("Valid 6-digit authenticator code required.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/passkey/step-up/verify", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          method: "password",
          purpose,
          currentPassword,
          totpCode: cleanTotp,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setLoading(false);
      if (!res.ok || !data?.success) {
        if (data?.code === "MFA_CODE_REQUIRED") {
          setResolvedMfaEnabled(true);
        }
        setError(data?.error || "Password verification failed.");
        return;
      }
      setCurrentPassword("");
      setTotpCode("");
      onVerified({ verifiedAt: data.verifiedAt || new Date().toISOString(), method: "password" });
    } catch {
      setLoading(false);
      setError("Network error while verifying identity.");
    }
  }

  const cardCls = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";
  const inputCls = isDark
    ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#737373]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#737373]";
  const primaryBtnCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] hover:bg-[#E5E5E5]"
    : "bg-[#080808] text-[#FFFFFF] hover:bg-[#1C1C1C]";
  const secondaryBtnCls = isDark
    ? "bg-[#181818] border-[#363636] text-[#FFFFFF] hover:bg-[#222222]"
    : "bg-[#F5F5F5] border-[#DADADA] text-[#080808] hover:bg-[#EBEBEB]";

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`w-full max-w-md rounded-xl border p-6 shadow-2xl space-y-4 ${cardCls}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${secondaryBtnCls}`}>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">{title}</h3>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className={`p-1 rounded-md cursor-pointer ${mutedCls} hover:opacity-100`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {resolvedHasPasskey && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setError("");
                setMethod("passkey");
              }}
              className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                method === "passkey" ? primaryBtnCls : secondaryBtnCls
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> Passkey
            </button>
            <button
              type="button"
              onClick={() => {
                setError("");
                setMethod("password");
              }}
              className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                method === "password" ? primaryBtnCls : secondaryBtnCls
              }`}
            >
              <Lock className="w-3.5 h-3.5" /> Password
            </button>
          </div>
        )}

        {error && (
          <div
            className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
              isDark ? "bg-[#1A1212] border-[#523030] text-[#FCA5A5]" : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {method === "passkey" ? (
          <div className="space-y-3">
            <p className={`text-xs ${mutedCls}`}>
              Use your enrolled Passkey (Windows Hello, Touch ID, Face ID, or Hardware Key) to authorize this action.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${secondaryBtnCls}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handlePasskeyVerify}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                <span>{loading ? "Authenticating…" : "Verify with Passkey"}</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePasswordVerify} className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1">Current Password</label>
              <input
                type="password"
                autoComplete="current-password"
                data-testid="stepup-password-input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter your password"
                autoFocus
                required
                className={`w-full rounded-lg px-3 py-2 text-sm border outline-none ${inputCls}`}
              />
            </div>

            {resolvedMfaEnabled && (
              <div>
                <label className="block text-xs font-medium mb-1">Authenticator Code (6 digits)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  data-testid="stepup-totp-input"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  required
                  className={`w-full rounded-lg px-3 py-2 text-sm font-mono border outline-none ${inputCls}`}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onCancel}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${secondaryBtnCls}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || checkingSecurity}
                data-testid="stepup-submit-btn"
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${primaryBtnCls}`}
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{loading ? "Verifying…" : checkingSecurity ? "Checking MFA…" : "Confirm Identity"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
