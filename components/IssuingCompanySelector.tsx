"use client";

import React, { useState } from "react";
import { Building2, Lock, ChevronDown, Plus, Save, Trash2, Check, X } from "lucide-react";
import { CompanyInfo, CompanyProfile } from "../lib/types";
import { extractNinePresetFields } from "../lib/company-profiles";
import { notify } from "../lib/notify";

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
  canManage?: boolean;
  onSelect: (profile: CompanyProfile) => void;
  onProfilesChanged?: (savedProfile?: CompanyProfile | null, action?: "create" | "update" | "delete", deletedId?: string) => void | Promise<void>;
}

function getTabAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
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

const NINE_FIELD_LABEL_MAP: Array<{ label: string; key: keyof ReturnType<typeof extractNinePresetFields> }> = [
  { label: "Legal Company Entity", key: "tagline" },
  { label: "Brand Operating Trade Name", key: "name" },
  { label: "Company GSTIN", key: "gstin" },
  { label: "Company PAN", key: "pan" },
  { label: "Bank Name", key: "bank_name" },
  { label: "Bank Account Name", key: "account_name" },
  { label: "Bank Account Number", key: "account_no" },
  { label: "IFSC Code", key: "ifsc" },
  { label: "Branch Location", key: "branch" },
];

/**
 * Reads the live manually-editable values of ONLY the 9 permitted Branding & Banking fields
 * from Section 1d when visible, falling back to `fallbackCompany`.
 */
function readLiveNineFields(fallbackCompany: CompanyInfo) {
  const base = extractNinePresetFields(fallbackCompany);
  if (typeof document === "undefined") return base;
  const shell = document.querySelector(".aquote-workspace-shell");
  if (!shell) return base;
  const labels = Array.from(shell.querySelectorAll("label"));
  for (const { label, key } of NINE_FIELD_LABEL_MAP) {
    const lbl = labels.find((el) => el.textContent?.trim() === label);
    const inp = lbl?.parentElement?.querySelector("input");
    if (inp instanceof HTMLInputElement) {
      base[key] = inp.value;
    }
  }
  return base;
}

export default function IssuingCompanySelector({
  theme,
  profiles,
  selectedCompanyId,
  effectiveCompany,
  isLocked = false,
  needsReview = false,
  lockReason,
  label = "Branding & Banking Preset",
  className = "mx-3 sm:mx-5 mt-1 mb-3",
  canManage = false,
  onSelect,
  onProfilesChanged,
}: IssuingCompanySelectorProps) {
  const isDark = theme === "dark";
  const currentId = selectedCompanyId || effectiveCompany.id || "primary";
  const activeProfile = profiles.find((p) => p.id === currentId) || null;
  const inList = Boolean(activeProfile);

  const [busy, setBusy] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");

  const selectCls = isDark
    ? "bg-[#111317] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const btnCls = isDark
    ? "border-[#373F48] bg-[#1B2026] hover:bg-[#232A31] text-[#F1F3F5]"
    : "border-[#AAB1BA] bg-[#FFFFFF] hover:bg-[#F1F3F6] text-[#17191C]";

  async function handleSavePreset() {
    if (!canManage || isLocked || busy) return;
    const nine = readLiveNineFields(effectiveCompany);
    if (!nine.name.trim()) {
      notify.error("Brand Operating Trade Name is required.");
      return;
    }
    setBusy(true);
    try {
      const targetId = activeProfile?.id || "primary";
      const res = await fetch("/api/company", {
        method: "PUT",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          id: targetId,
          preset_nine_fields_only: true,
          ...nine,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.profile) {
        notify.error(json?.error || "Failed to save preset.");
        return;
      }
      notify.success(`Saved preset "${json.profile.preset_label || json.profile.name}".`);
      if (onProfilesChanged) await onProfilesChanged(json.profile, "update");
    } catch {
      notify.error("Network error saving preset.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePreset(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || isLocked || busy) return;
    const nine = readLiveNineFields(effectiveCompany);
    const labelText = newPresetName.trim() || nine.name.trim();
    if (!labelText) {
      notify.error("Enter a preset name or Brand Operating Trade Name.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/company", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          preset_nine_fields_only: true,
          preset_label: labelText,
          ...nine,
          name: nine.name.trim() || labelText,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.profile) {
        notify.error(json?.error || "Failed to create preset.");
        return;
      }
      notify.success(`Created preset "${json.profile.preset_label || json.profile.name}".`);
      setSaveAsOpen(false);
      setNewPresetName("");
      if (onProfilesChanged) await onProfilesChanged(json.profile, "create");
    } catch {
      notify.error("Network error creating preset.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePreset() {
    if (!canManage || isLocked || busy || !activeProfile || activeProfile.id === "primary" || activeProfile.is_default) {
      return;
    }
    const dispName = (activeProfile as any).preset_label || activeProfile.name;
    if (!window.confirm(`Delete unused preset "${dispName}"?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/company/${encodeURIComponent(activeProfile.id)}`, {
        method: "DELETE",
        headers: getTabAuthHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json?.error || "Cannot delete preset.");
        return;
      }
      notify.success(`Deleted preset "${dispName}".`);
      if (onProfilesChanged) await onProfilesChanged(null, "delete", activeProfile.id);
    } catch {
      notify.error("Network error deleting preset.");
    } finally {
      setBusy(false);
    }
  }

  const displayTitle = (p: CompanyProfile) =>
    `${(p as any).preset_label || p.name}${p.is_default ? " — Default" : ""}`;

  return (
    <div
      data-testid="issuing-company-selector-card"
      className={`no-print ${className} rounded-[8px] border px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 min-w-0 max-w-full ${
        isDark
          ? "bg-[#15181C] border-[#2C323B] text-[#F1F3F5]"
          : "bg-[#F7F8FA] border-[#D4D8DF] text-[#17191C]"
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
        <span className={`hidden sm:inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${isDark ? "text-[#9CA3AF]" : "text-[#62676D]"}`}>
          <Building2 className="w-3.5 h-3.5" />
          <span>{label}:</span>
        </span>
        <div className="relative min-w-0 max-w-[260px] flex-1 sm:flex-initial">
          <select
            aria-label={label}
            data-testid="issuing-company-select"
            disabled={isLocked || profiles.length === 0 || busy}
            value={currentId}
            onChange={(e) => {
              const found = profiles.find((p) => p.id === e.target.value);
              if (found) onSelect(found);
            }}
            className={`appearance-none h-[32px] rounded-[6px] border pl-2.5 pr-7 text-xs font-medium outline-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed w-full truncate ${selectCls}`}
          >
            {!inList && effectiveCompany?.name && (
              <option value={currentId}>
                {effectiveCompany.name} (Snapshot)
              </option>
            )}
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {displayTitle(p)}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 opacity-60" />
        </div>

        {canManage && !isLocked && !saveAsOpen && (
          <>
            <button
              type="button"
              data-testid="preset-save-btn"
              disabled={busy}
              onClick={handleSavePreset}
              title="Save current 9 Branding & Banking fields into selected preset"
              className={`h-[32px] px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 ${btnCls}`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
            <button
              type="button"
              data-testid="preset-save-as-new-btn"
              disabled={busy}
              onClick={() => {
                setNewPresetName(readLiveNineFields(effectiveCompany).name || "");
                setSaveAsOpen(true);
              }}
              title="Save current 9 Branding & Banking fields as a new reusable preset"
              className={`h-[32px] px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 ${btnCls}`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save As New</span>
            </button>
            {activeProfile && activeProfile.id !== "primary" && !activeProfile.is_default && (
              <button
                type="button"
                data-testid="preset-delete-btn"
                disabled={busy}
                onClick={handleDeletePreset}
                aria-label="Delete selected preset"
                title="Delete unused preset"
                className={`h-[32px] w-[32px] rounded-[6px] border inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 ${btnCls}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}

        {canManage && !isLocked && saveAsOpen && (
          <form onSubmit={handleCreatePreset} className="inline-flex items-center gap-1.5 flex-wrap">
            <input
              type="text"
              data-testid="preset-new-name-input"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              placeholder="Preset name (e.g. Evora)"
              autoFocus
              className={`h-[32px] w-40 rounded-[6px] border px-2 text-xs outline-none ${selectCls}`}
            />
            <button
              type="submit"
              data-testid="preset-create-confirm-btn"
              disabled={busy}
              className="h-[32px] px-2.5 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Create</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSaveAsOpen(false);
                setNewPresetName("");
              }}
              aria-label="Cancel new preset"
              className={`h-[32px] w-[32px] rounded-[6px] border inline-flex items-center justify-center cursor-pointer ${btnCls}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        {isLocked && (
          <span
            className={`text-[10px] font-medium px-2 py-0.5 rounded inline-flex items-center gap-1 shrink-0 ${
              needsReview
                ? "bg-orange-500/15 text-orange-400 border border-orange-500/30"
                : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
            }`}
            title={
              lockReason ||
              (needsReview
                ? "Populated Tax Invoice number without finalized issuance record — review required"
                : "Branding & Banking snapshot locked on finalized document")
            }
          >
            <Lock className="w-2.5 h-2.5" /> {needsReview ? "Review Required" : "Snapshot Locked"}
          </span>
        )}
      </div>

      {effectiveCompany.gstin && (
        <span className={`text-[11px] font-mono shrink-0 ${isDark ? "text-[#9CA3AF]" : "text-[#62676D]"}`}>
          GSTIN: {effectiveCompany.gstin}
        </span>
      )}
    </div>
  );
}
