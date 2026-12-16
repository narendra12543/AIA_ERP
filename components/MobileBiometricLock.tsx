"use client";

import React, { useState } from "react";
import { Fingerprint, Lock, LogOut, ShieldCheck } from "lucide-react";
import { AvenGrowthEmblem } from "./SidebarGroupedNav";
import { authenticateNativeBiometric } from "../lib/native-bridge";

interface MobileBiometricLockProps {
  isOpen: boolean;
  theme: "dark" | "light";
  userName?: string;
  userEmail?: string;
  onUnlocked: () => void;
  onSignOut: () => void;
}

export default function MobileBiometricLock({
  isOpen,
  theme,
  userName,
  userEmail,
  onUnlocked,
  onSignOut,
}: MobileBiometricLockProps) {
  const isDark = theme === "dark";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (!isOpen) return null;

  const handleUnlock = async () => {
    setBusy(true);
    setErr("");
    try {
      const res = await authenticateNativeBiometric(
        "Unlock AVEN360 ERP",
        `Verify biometrics or device PIN for ${userEmail || "your account"}`
      );
      if (res.verified || ("unavailable" in res && res.unavailable)) {
        onUnlocked();
      } else if (res.error) {
        setErr(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="mobile-biometric-lock"
      className={`fixed inset-0 z-[200] flex items-center justify-center p-5 backdrop-blur-xl ${
        isDark ? "bg-[#080808]/95 text-white" : "bg-[#F4F5F8]/95 text-[#080808]"
      }`}
    >
      <div
        className={`w-full max-w-sm rounded-2xl border p-6 text-center space-y-4 shadow-2xl ${
          isDark ? "bg-[#121216] border-white/15" : "bg-white border-black/10"
        }`}
      >
        <div className="flex justify-center">
          <AvenGrowthEmblem isDark={isDark} />
        </div>
        <div>
          <h2 className="text-base font-semibold flex items-center justify-center gap-1.5">
            <Lock className="w-4 h-4" /> AVEN360 App Locked
          </h2>
          <p className="text-xs opacity-70 mt-1">
            {userName || "Authorized Employee"} · {userEmail}
          </p>
        </div>

        {err && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
            {err}
          </div>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleUnlock()}
          className={`w-full h-11 rounded-xl font-medium text-xs inline-flex items-center justify-center gap-2 cursor-pointer ${
            isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
          }`}
        >
          <Fingerprint className="w-4 h-4" />
          {busy ? "Verifying..." : "Unlock with Biometrics / Device PIN"}
        </button>

        <div className="text-[11px] opacity-60 flex items-center justify-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" /> Server session remains enforced
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="text-xs text-rose-500 hover:underline inline-flex items-center gap-1 cursor-pointer pt-1"
        >
          <LogOut className="w-3.5 h-3.5" /> Sign Out Completely
        </button>
      </div>
    </div>
  );
}
