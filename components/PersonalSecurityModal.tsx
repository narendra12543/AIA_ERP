"use client";

import React from "react";
import { ShieldCheck, X } from "lucide-react";
import PersonalSecurityPanel from "./PersonalSecurityPanel";

interface PersonalSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  userName?: string;
  userEmail?: string;
  userRole?: string;
  onOpenChangePassword?: () => void;
  onStatusChange?: () => void;
}

export default function PersonalSecurityModal({
  isOpen,
  onClose,
  theme,
  userName,
  userEmail,
  userRole,
  onOpenChangePassword,
  onStatusChange,
}: PersonalSecurityModalProps) {
  if (!isOpen) return null;

  const isDark = theme === "dark";

  return (
    <div
      data-testid="personal-security-modal"
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Personal Security Settings"
    >
      <div
        className={`w-full max-w-4xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          isDark
            ? "bg-[#0B0B0B] border-[#2A2A2A] text-[#F5F5F5]"
            : "bg-[#FFFFFF] border-[#DCDCDC] text-[#080808]"
        }`}
      >
        <div
          className={`px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
            isDark ? "border-[#222222] bg-[#101010]" : "border-[#E6E6E6] bg-[#FAFAFA]"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                isDark ? "bg-[#161616] border-[#333333] text-[#F5F5F5]" : "bg-[#FFFFFF] border-[#D4D4D4] text-[#080808]"
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold tracking-tight truncate">
                Personal Security &amp; Passkeys
              </h2>
              <p className={`text-xs truncate ${isDark ? "text-[#9A9A9A]" : "text-[#666666]"}`}>
                {userName ? `${userName} · ` : ""}
                {userEmail || ""}
                {userRole ? ` (${userRole})` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="personal-security-close-btn"
            onClick={onClose}
            aria-label="Close Personal Security Settings"
            className={`p-2 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              isDark
                ? "bg-[#161616] border-[#303030] text-[#D4D4D4] hover:text-[#FFFFFF] hover:bg-[#222222]"
                : "bg-[#FFFFFF] border-[#D4D4D4] text-[#525252] hover:text-[#080808] hover:bg-[#F3F3F3]"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          <PersonalSecurityPanel
            theme={theme}
            onOpenChangePassword={onOpenChangePassword}
            onStatusChange={onStatusChange}
          />
        </div>
      </div>
    </div>
  );
}
