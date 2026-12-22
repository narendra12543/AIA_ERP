"use client";

import React from "react";
import { Building2, Lock, ChevronDown } from "lucide-react";
import { CompanyInfo, CompanyProfile } from "../lib/types";

interface IssuingCompanySelectorProps {
  theme: "dark" | "light";
  profiles: CompanyProfile[];
  selectedCompanyId?: string | null;
  effectiveCompany: CompanyInfo;
  isLocked?: boolean;
  needsReview?: boolean;
  lockReason?: string;
  label?: string;
  className?: string;
  onSelect: (profile: CompanyProfile) => void;
}

export default function IssuingCompanySelector({
  theme,
  profiles,
  selectedCompanyId,
  effectiveCompany,
  isLocked = false,
  needsReview = false,
  lockReason,
  label = "Issuing Company Profile",
  className = "mx-3 sm:mx-6 mt-3 mb-1",
  onSelect,
}: IssuingCompanySelectorProps) {
  const isDark = theme === "dark";
  const currentId = selectedCompanyId || effectiveCompany.id || "primary";
  const inList = profiles.some((p) => p.id === currentId);

  return (
    <div
      data-testid="issuing-company-selector-card"
      className={`no-print ${className} rounded-xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0 max-w-full ${
        isDark
          ? "bg-[#121214] border-[#27272A] text-[#F4F4F5]"
          : "bg-[#FAFAFA] border-[#E4E4E7] text-[#18181B]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-11 h-8 rounded-md bg-white border border-[#D4D4D8] flex items-center justify-center p-0.5 shrink-0 overflow-hidden">
          {effectiveCompany.logo_url || effectiveCompany.id === "primary" ? (
            <img
              key={effectiveCompany.logo_url || "/assets/logo.png"}
              src={effectiveCompany.logo_url || "/assets/logo.png"}
              alt={effectiveCompany.name}
              className="w-full h-full object-contain block"
              onError={(e) => {
                const img = e.currentTarget;
                if (effectiveCompany.id === "primary" && !img.dataset.fallbackApplied) {
                  img.dataset.fallbackApplied = "1";
                  img.src = "/assets/logo.png";
                } else {
                  img.style.display = "none";
                }
              }}
            />
          ) : (
            <Building2 className="w-4 h-4 text-zinc-400" />
          )}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-[#A1A1AA]" : "text-[#71717A]"}`}>
              {label}
            </span>
            {effectiveCompany.profile_code && (
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                  isDark ? "border-[#27272A] bg-[#18181B] text-[#D4D4D8]" : "border-[#D4D4D8] bg-white text-[#3F3F46]"
                }`}
              >
                {effectiveCompany.profile_code}
              </span>
            )}
            {isLocked && (
              <span
                className={`text-[10px] font-medium px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                  needsReview
                    ? "bg-orange-500/15 text-orange-400 border border-orange-500/30"
                    : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                }`}
                title={
                  lockReason ||
                  (needsReview
                    ? "Populated Tax Invoice number without finalized issuance record — review required"
                    : "Company snapshot locked on finalized document")
                }
              >
                <Lock className="w-2.5 h-2.5" /> {needsReview ? "Issuance Review Required" : "Snapshot Locked"}
              </span>
            )}
          </div>
          <div className="text-xs font-semibold truncate">
            {effectiveCompany.name}
            {effectiveCompany.gstin ? (
              <span className={`ml-2 font-mono text-[11px] font-normal ${isDark ? "text-[#A1A1AA]" : "text-[#52525B]"}`}>
                GSTIN: {effectiveCompany.gstin}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto min-w-0">
        <div className="relative w-full sm:w-auto min-w-0">
          <select
            aria-label={label}
            data-testid="issuing-company-select"
            disabled={isLocked || profiles.length === 0}
            value={currentId}
            onChange={(e) => {
              const found = profiles.find((p) => p.id === e.target.value);
              if (found) onSelect(found);
            }}
            className={`appearance-none rounded-lg border pl-3 pr-8 py-1.5 text-xs font-semibold outline-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed w-full sm:w-auto max-w-full truncate ${
              isDark
                ? "bg-[#09090B] border-[#27272A] text-[#F4F4F5]"
                : "bg-white border-[#D4D4D8] text-[#18181B]"
            }`}
          >
            {!inList && effectiveCompany?.name && (
              <option value={currentId}>
                {effectiveCompany.name} ({effectiveCompany.profile_code || "Snapshot"})
              </option>
            )}
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.profile_code}) {p.is_default ? "— Default" : ""}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60" />
        </div>
      </div>
    </div>
  );
}
