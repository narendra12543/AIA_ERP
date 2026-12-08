"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Plus,
  Search,
  Star,
  Edit3,
  Power,
  Trash2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  X,
  RefreshCw,
  Shield,
  Image as ImageIcon,
} from "lucide-react";
import { CompanyProfile } from "../lib/types";
import { SYSTEM_ROLE_SLUGS } from "../lib/permissions";
import {
  COMPANY_LOGO_MAX_BYTES,
  formatCompanyNumberPrefixes,
  getFallbackDefaultCompany,
  validateCompanyProfileInput,
} from "../lib/company-profiles";

interface CompanyProfilesManagerProps {
  theme: "dark" | "light";
  onProfilesChanged?: () => void;
}

function getTabAuthHeaders(includeJsonContentType = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) headers["Content-Type"] = "application/json";
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.token) headers["x-tab-session"] = parsed.token;
      }
    } catch {}
  }
  return headers;
}

const EMPTY_FORM: Partial<CompanyProfile> = {
  profile_code: "",
  name: "",
  legal_name: "",
  tagline: "",
  address: "",
  city: "",
  state: "27-Maharashtra",
  state_code: "27",
  pincode: "",
  country: "India",
  phone: "",
  email: "",
  website: "",
  gstin: "",
  pan: "",
  logo_url: "",
  logo_public_id: "",
  bank_name: "",
  account_name: "",
  account_no: "",
  ifsc: "",
  branch: "",
  upi_id: "",
  terms_warranty: "",
  quotation_prefix: "",
  pi_prefix: "",
  ti_prefix: "",
  po_prefix: "PO",
  ti_gstin_shared_series: true,
  is_default: false,
  is_active: true,
  allowed_roles: [],
};

export default function CompanyProfilesManager({
  theme,
  onProfilesChanged,
}: CompanyProfilesManagerProps) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[#121214] border border-[#27272A] text-[#F4F4F5]"
    : "bg-white border border-[#E4E4E7] text-[#18181B]";
  const subtleCls = isDark
    ? "bg-[#18181B] border border-[#27272A] text-[#E4E4E7]"
    : "bg-[#FAFAFA] border border-[#E4E4E7] text-[#18181B]";
  const inputCls = isDark
    ? "bg-[#09090B] border border-[#27272A] text-[#F4F4F5] placeholder-[#71717A] focus:border-[#52525B]"
    : "bg-white border border-[#D4D4D8] text-[#18181B] placeholder-[#A1A1AA] focus:border-[#71717A]";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#71717A]";

  const [profiles, setProfiles] = useState<CompanyProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [editingId, setEditingId] = useState<string | null>(null); // null = list/idle, "__new__" = create, "<id>" = edit
  const [form, setForm] = useState<Partial<CompanyProfile>>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/company?mode=list&includeInactive=1", {
        cache: "no-store",
        headers: getTabAuthHeaders(false),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.profiles)) {
          setProfiles(data.profiles);
          return;
        }
      }
      setProfiles([getFallbackDefaultCompany()]);
    } catch {
      setProfiles([getFallbackDefaultCompany()]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (statusFilter === "active" && p.is_active === false) return false;
      if (statusFilter === "inactive" && p.is_active !== false) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.legal_name || "").toLowerCase().includes(q) ||
        (p.profile_code || "").toLowerCase().includes(q) ||
        (p.gstin || "").toLowerCase().includes(q) ||
        (p.email || "").toLowerCase().includes(q)
      );
    });
  }, [profiles, search, statusFilter]);

  function startCreate() {
    setNotice(null);
    setEditingId("__new__");
    setForm({ ...EMPTY_FORM });
  }

  function startEdit(p: CompanyProfile) {
    setNotice(null);
    setEditingId(p.id);
    setForm({ ...p });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  function updateField<K extends keyof CompanyProfile>(key: K, val: CompanyProfile[K]) {
    setForm((prev) => {
      const next = { ...prev, [key]: val };
      if (key === "gstin") {
        const g = String(val || "").trim().toUpperCase();
        next.gstin = g;
        if (g.length >= 12 && (!prev.pan || prev.pan.length === 0)) {
          next.pan = g.slice(2, 12);
        }
        if (/^[0-9]{2}/.test(g)) {
          next.state_code = g.slice(0, 2);
        }
      }
      if (key === "pan") next.pan = String(val || "").toUpperCase();
      if (key === "ifsc") next.ifsc = String(val || "").toUpperCase();
      if (key === "profile_code") next.profile_code = String(val || "").toUpperCase();
      return next;
    });
  }

  async function handleLogoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const validTypes = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
    if (!validTypes.has(file.type)) {
      setNotice({ type: "err", text: "Logo must be PNG, JPG, JPEG, or WebP." });
      return;
    }
    if (file.size > COMPANY_LOGO_MAX_BYTES) {
      setNotice({ type: "err", text: "Company logo file exceeds the 2 MB maximum size limit." });
      return;
    }

    setUploadingLogo(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("companyId", editingId === "__new__" ? "new_company" : String(editingId || "primary"));
      const res = await fetch("/api/company/logo", {
        method: "POST",
        headers: getTabAuthHeaders(false),
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.url) {
        setNotice({ type: "err", text: json.error || "Failed to upload company logo." });
        return;
      }
      setForm((prev) => ({
        ...prev,
        logo_url: json.url,
        logo_public_id: json.publicId || "",
      }));
      setNotice({ type: "ok", text: "Logo uploaded and ready. Click Save Profile to apply changes." });
    } catch {
      setNotice({ type: "err", text: "Network error while uploading logo." });
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    const isCreate = editingId === "__new__";
    const check = validateCompanyProfileInput(form as Record<string, any>, { isCreate });
    if (!check.valid) {
      setNotice({ type: "err", text: check.errors[0] });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const url = isCreate ? "/api/company" : `/api/company/${encodeURIComponent(String(editingId))}`;
      const method = isCreate ? "POST" : "PATCH";
      const res = await fetch(url, {
        method,
        headers: getTabAuthHeaders(true),
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Failed to save company profile." });
        return;
      }
      setNotice({
        type: "ok",
        text: isCreate
          ? `Company profile "${json.profile?.name || form.name}" created.`
          : `Company profile "${json.profile?.name || form.name}" updated.`,
      });
      setEditingId(null);
      await loadProfiles();
      onProfilesChanged?.();
    } catch {
      setNotice({ type: "err", text: "Network error while saving company profile." });
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickAction(id: string, action: "set_default" | "activate" | "deactivate") {
    setNotice(null);
    try {
      const res = await fetch(`/api/company/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: getTabAuthHeaders(true),
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Operation failed." });
        return;
      }
      setNotice({
        type: "ok",
        text:
          action === "set_default"
            ? `"${json.profile?.name}" is now the default issuing company.`
            : action === "activate"
            ? `"${json.profile?.name}" activated.`
            : `"${json.profile?.name}" deactivated (historical documents preserved).`,
      });
      await loadProfiles();
      onProfilesChanged?.();
    } catch {
      setNotice({ type: "err", text: "Network error while updating company status." });
    }
  }

  async function handleDeleteProfile(p: CompanyProfile) {
    if (!window.confirm(`Delete unused company profile "${p.name}"? Profiles linked to saved documents cannot be deleted.`)) {
      return;
    }
    setNotice(null);
    try {
      const res = await fetch(`/api/company/${encodeURIComponent(p.id)}`, {
        method: "DELETE",
        headers: getTabAuthHeaders(false),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Cannot delete company profile." });
        return;
      }
      setNotice({ type: "ok", text: `Deleted company profile "${p.name}".` });
      await loadProfiles();
      onProfilesChanged?.();
    } catch {
      setNotice({ type: "err", text: "Network error while deleting profile." });
    }
  }

  const numberPreview = useMemo(
    () => formatCompanyNumberPrefixes({ ...getFallbackDefaultCompany(), ...(form as CompanyProfile) }),
    [form]
  );

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className={`${cardCls} rounded-xl p-4 sm:p-5 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Building2 className="w-4 h-4" />
              <span>Multi-Company Branding, Logo &amp; Banking Profiles</span>
            </h3>
            <p className={`text-xs mt-0.5 ${mutedCls}`}>
              Manage independent issuing entities or multiple brands sharing one GSTIN. Existing documents retain their immutable company snapshot.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadProfiles}
              className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer border ${
                isDark ? "border-[#27272A] hover:bg-[#1E1E22]" : "border-[#D4D4D8] hover:bg-[#F4F4F5]"
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={startCreate}
              data-testid="add-company-profile-btn"
              className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                isDark
                  ? "bg-[#F4F4F5] text-[#09090B] hover:bg-white"
                  : "bg-[#18181B] text-white hover:bg-[#27272A]"
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Company Profile</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
              notice.type === "ok"
                ? isDark
                  ? "bg-emerald-950/30 border-emerald-800/60 text-emerald-300"
                  : "bg-emerald-50 border-emerald-200 text-emerald-800"
                : isDark
                ? "bg-red-950/30 border-red-800/60 text-red-300"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            <div className="flex items-center gap-2">
              {notice.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </div>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Search & Status Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedCls}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by brand name, legal name, code, or GSTIN..."
              className={`w-full pl-8 pr-3 py-2 rounded-lg border text-xs outline-none ${inputCls}`}
            />
          </div>
          <div className="flex gap-1.5">
            {(["all", "active", "inactive"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`px-3 py-2 rounded-lg text-xs font-medium capitalize cursor-pointer border ${
                  statusFilter === f
                    ? isDark
                      ? "bg-[#27272A] border-[#52525B] text-white"
                      : "bg-[#18181B] border-[#18181B] text-white"
                    : isDark
                    ? "border-[#27272A] text-[#A1A1AA] hover:bg-[#18181B]"
                    : "border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Create / Edit Form */}
      {editingId !== null && (
        <form onSubmit={handleSaveForm} className={`${cardCls} rounded-xl p-4 sm:p-5 space-y-5`}>
          <div className="flex items-center justify-between border-b pb-3 border-[#27272A]/40">
            <h4 className="text-sm font-bold">
              {editingId === "__new__" ? "Create New Issuing Company Profile" : `Edit Company Profile: ${form.name || editingId}`}
            </h4>
            <button
              type="button"
              onClick={cancelEdit}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer ${mutedCls} hover:opacity-100 flex items-center gap-1`}
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          </div>

          {/* Logo Upload & Preview Box */}
          <div className={`${subtleCls} rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center gap-4`}>
            <div className="w-28 h-20 rounded-lg border border-dashed border-[#52525B]/60 bg-white flex items-center justify-center p-2 shrink-0 overflow-hidden">
              {form.logo_url ? (
                <img
                  src={form.logo_url}
                  alt={`${form.name || "Company"} Logo`}
                  className="max-w-full max-h-full object-contain"
                />
              ) : (
                <div className="text-[10px] text-zinc-400 flex flex-col items-center gap-1 text-center">
                  <ImageIcon className="w-5 h-5" />
                  <span>No Logo</span>
                </div>
              )}
            </div>
            <div className="space-y-2 flex-1 min-w-0">
              <div className="text-xs font-semibold">Company Letterhead Logo</div>
              <p className={`text-[11px] ${mutedCls}`}>
                PNG, JPG, JPEG, or WebP up to 2 MB. Rendered proportionally inside existing A4 letterhead boxes on Quotation, PI, and Tax Invoice.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingLogo}
                  onClick={() => fileInputRef.current?.click()}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
                    isDark ? "border-[#3F3F46] bg-[#27272A] hover:bg-[#3F3F46]" : "border-[#D4D4D8] bg-white hover:bg-[#F4F4F5]"
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingLogo ? "Uploading..." : form.logo_url ? "Replace Logo" : "Upload Logo"}</span>
                </button>
                {form.logo_url && (
                  <button
                    type="button"
                    onClick={() => updateField("logo_url", "")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                      isDark ? "border-[#27272A] text-[#A1A1AA] hover:text-white" : "border-[#E4E4E7] text-[#52525B]"
                    }`}
                  >
                    Remove Logo
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Identity & Statutory Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Brand / Operating Name *</label>
              <input
                type="text"
                required
                value={form.name || ""}
                onChange={(e) => updateField("name", e.target.value)}
                placeholder="e.g. SPARECONN INDUSTRIAL SOLUTIONS"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none font-semibold ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Profile Code (Unique Short ID)</label>
              <input
                type="text"
                value={form.profile_code || ""}
                onChange={(e) => updateField("profile_code", e.target.value)}
                placeholder="e.g. SPR (auto if blank)"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono uppercase ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Authorized Signatory / Legal Name</label>
              <input
                type="text"
                value={form.legal_name || ""}
                onChange={(e) => updateField("legal_name", e.target.value)}
                placeholder="Printed in PDF Signatory block"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Legal Relationship / Brand Subtext</label>
              <input
                type="text"
                value={form.tagline || ""}
                onChange={(e) => updateField("tagline", e.target.value)}
                placeholder="e.g. A brand of SPARECONN SOLUTIONS PVT. LTD"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>GSTIN *</label>
              <input
                type="text"
                required
                value={form.gstin || ""}
                onChange={(e) => updateField("gstin", e.target.value)}
                placeholder="27ABLCS1425N1ZX"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono uppercase ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>PAN</label>
              <input
                type="text"
                value={form.pan || ""}
                onChange={(e) => updateField("pan", e.target.value)}
                placeholder="ABLCS1425N"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono uppercase ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>State (GST Place of Supply)</label>
              <input
                type="text"
                value={form.state || ""}
                onChange={(e) => updateField("state", e.target.value)}
                placeholder="27-Maharashtra"
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Phone</label>
              <input
                type="text"
                value={form.phone || ""}
                onChange={(e) => updateField("phone", e.target.value)}
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Email</label>
              <input
                type="email"
                value={form.email || ""}
                onChange={(e) => updateField("email", e.target.value)}
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Registered / Office Address</label>
              <input
                type="text"
                value={form.address || ""}
                onChange={(e) => updateField("address", e.target.value)}
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Website</label>
              <input
                type="text"
                value={form.website || ""}
                onChange={(e) => updateField("website", e.target.value)}
                className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
              />
            </div>
          </div>

          {/* Banking & Payment Details */}
          <div className="pt-2 border-t border-[#27272A]/40">
            <div className="text-xs font-bold mb-3">Banking &amp; Settlement Details</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Account Holder Name</label>
                <input
                  type="text"
                  value={form.account_name || ""}
                  onChange={(e) => updateField("account_name", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Account Number</label>
                <input
                  type="text"
                  value={form.account_no || ""}
                  onChange={(e) => updateField("account_no", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Bank Name</label>
                <input
                  type="text"
                  value={form.bank_name || ""}
                  onChange={(e) => updateField("bank_name", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>IFSC Code</label>
                <input
                  type="text"
                  value={form.ifsc || ""}
                  onChange={(e) => updateField("ifsc", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono uppercase ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Branch Location</label>
                <input
                  type="text"
                  value={form.branch || ""}
                  onChange={(e) => updateField("branch", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>UPI ID (Optional)</label>
                <input
                  type="text"
                  value={form.upi_id || ""}
                  onChange={(e) => updateField("upi_id", e.target.value)}
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none ${inputCls}`}
                />
              </div>
            </div>
          </div>

          {/* Document Numbering & Governance */}
          <div className="pt-2 border-t border-[#27272A]/40 space-y-3">
            <div className="text-xs font-bold">Document Numbering Prefixes &amp; Governance</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Quotation Prefix</label>
                <input
                  type="text"
                  value={form.quotation_prefix || ""}
                  onChange={(e) => updateField("quotation_prefix", e.target.value)}
                  placeholder="AIA"
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono ${inputCls}`}
                />
                <div className={`text-[10px] mt-1 font-mono ${mutedCls}`}>{numberPreview.quotationPrefix}101</div>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>PI Prefix</label>
                <input
                  type="text"
                  value={form.pi_prefix || ""}
                  onChange={(e) => updateField("pi_prefix", e.target.value)}
                  placeholder="Sale_Order_"
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono ${inputCls}`}
                />
                <div className={`text-[10px] mt-1 font-mono ${mutedCls}`}>{numberPreview.piPrefix}01</div>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Tax Invoice Prefix</label>
                <input
                  type="text"
                  value={form.ti_prefix || ""}
                  onChange={(e) => updateField("ti_prefix", e.target.value)}
                  placeholder="AIA"
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono ${inputCls}`}
                />
                <div className={`text-[10px] mt-1 font-mono ${mutedCls}`}>{numberPreview.tiPrefix}001</div>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>Purchase Order Prefix</label>
                <input
                  type="text"
                  value={form.po_prefix || ""}
                  onChange={(e) => updateField("po_prefix", e.target.value)}
                  placeholder="PO"
                  className={`w-full px-2.5 py-2 rounded-lg border outline-none font-mono ${inputCls}`}
                />
                <div className={`text-[10px] mt-1 font-mono ${mutedCls}`}>{numberPreview.poPrefix}001</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.ti_gstin_shared_series !== false}
                  onChange={(e) => updateField("ti_gstin_shared_series", e.target.checked)}
                />
                <span>Share Tax Invoice GST sequence across brands with same GSTIN (Recommended for statutory compliance)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(form.is_default)}
                  onChange={(e) => updateField("is_default", e.target.checked)}
                />
                <span>Set as Default Issuing Company</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_active !== false}
                  onChange={(e) => updateField("is_active", e.target.checked)}
                />
                <span>Active for new documents</span>
              </label>
            </div>

            <div>
              <div className={`text-[11px] font-semibold mb-1.5 flex items-center gap-1.5 ${mutedCls}`}>
                <Shield className="w-3.5 h-3.5" />
                <span>Restrict Selection to Specific Roles (Leave all unchecked to allow all authorized document users)</span>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {SYSTEM_ROLE_SLUGS.filter((r) => r !== "Admin").map((role) => {
                  const selected = Array.isArray(form.allowed_roles) && form.allowed_roles.includes(role);
                  return (
                    <label
                      key={role}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer flex items-center gap-1.5 ${
                        selected
                          ? isDark
                            ? "bg-[#27272A] border-[#52525B] text-white"
                            : "bg-[#18181B] border-[#18181B] text-white"
                          : isDark
                          ? "border-[#27272A] text-[#A1A1AA]"
                          : "border-[#E4E4E7] text-[#52525B]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={selected}
                        onChange={() => {
                          const cur = Array.isArray(form.allowed_roles) ? form.allowed_roles : [];
                          const next = selected ? cur.filter((x) => x !== role) : [...cur, role];
                          updateField("allowed_roles", next);
                        }}
                      />
                      <span>{role}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={cancelEdit}
              className={`px-4 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                isDark ? "border-[#27272A] hover:bg-[#1E1E22]" : "border-[#D4D4D8] hover:bg-[#F4F4F5]"
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                isDark
                  ? "bg-[#F4F4F5] text-[#09090B] hover:bg-white disabled:opacity-50"
                  : "bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-50"
              }`}
            >
              {saving ? "Saving..." : editingId === "__new__" ? "Create Company Profile" : "Save Changes"}
            </button>
          </div>
        </form>
      )}

      {/* Company Profiles Directory Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {filteredProfiles.map((p) => (
          <div key={p.id} className={`${cardCls} rounded-xl p-4 flex flex-col justify-between gap-3`}>
            <div className="flex items-start gap-3">
              <div className="w-16 h-14 rounded-lg border border-[#27272A]/30 bg-white flex items-center justify-center p-1.5 shrink-0 overflow-hidden">
                {p.logo_url || p.id === "primary" ? (
                  <img
                    src={p.logo_url || "/assets/logo.png"}
                    alt={p.name}
                    className="w-full h-full object-contain block"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (p.id === "primary" && !img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = "1";
                        img.src = "/assets/logo.png";
                      } else {
                        img.style.display = "none";
                      }
                    }}
                  />
                ) : (
                  <Building2 className="w-5 h-5 text-zinc-400" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold truncate">{p.name}</span>
                  <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    isDark ? "border-[#27272A] bg-[#18181B] text-[#D4D4D8]" : "border-[#E4E4E7] bg-[#F4F4F5] text-[#3F3F46]"
                  }`}>
                    {p.profile_code}
                  </span>
                  {p.is_default && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                      Default
                    </span>
                  )}
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                    p.is_active !== false
                      ? "bg-zinc-500/10 text-zinc-300 border-zinc-600/30"
                      : "bg-red-500/10 text-red-400 border-red-500/30"
                  }`}>
                    {p.is_active !== false ? "Active" : "Inactive"}
                  </span>
                </div>
                {p.tagline && <div className={`text-[11px] truncate ${mutedCls}`}>{p.tagline}</div>}
                <div className="text-[11px] font-mono">
                  GSTIN: <strong>{p.gstin || "-"}</strong> &bull; PAN: {p.pan || "-"}
                </div>
                <div className={`text-[11px] truncate ${mutedCls}`}>
                  Bank: {p.bank_name || "-"} &bull; A/C: <span className="font-mono">{p.account_no || "-"}</span> &bull; IFSC: <span className="font-mono">{p.ifsc || "-"}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#27272A]/40 text-[11px]">
              <div className={`font-mono ${mutedCls}`}>
                Series: {p.quotation_prefix} / {p.ti_prefix} / {p.po_prefix}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  className={`px-2.5 py-1 rounded border cursor-pointer flex items-center gap-1 ${
                    isDark ? "border-[#27272A] hover:bg-[#1E1E22]" : "border-[#D4D4D8] hover:bg-[#F4F4F5]"
                  }`}
                >
                  <Edit3 className="w-3 h-3" /> Edit
                </button>
                {!p.is_default && p.is_active !== false && (
                  <button
                    type="button"
                    onClick={() => handleQuickAction(p.id, "set_default")}
                    className={`px-2.5 py-1 rounded border cursor-pointer flex items-center gap-1 ${
                      isDark ? "border-[#27272A] hover:bg-[#1E1E22]" : "border-[#D4D4D8] hover:bg-[#F4F4F5]"
                    }`}
                  >
                    <Star className="w-3 h-3" /> Set Default
                  </button>
                )}
                {!p.is_default && (
                  <button
                    type="button"
                    onClick={() => handleQuickAction(p.id, p.is_active !== false ? "deactivate" : "activate")}
                    className={`px-2.5 py-1 rounded border cursor-pointer flex items-center gap-1 ${
                      isDark ? "border-[#27272A] hover:bg-[#1E1E22]" : "border-[#D4D4D8] hover:bg-[#F4F4F5]"
                    }`}
                  >
                    <Power className="w-3 h-3" /> {p.is_active !== false ? "Deactivate" : "Activate"}
                  </button>
                )}
                {p.id !== "primary" && !p.is_default && (
                  <button
                    type="button"
                    onClick={() => handleDeleteProfile(p)}
                    className="px-2 py-1 rounded border border-red-500/30 text-red-400 hover:bg-red-950/30 cursor-pointer flex items-center gap-1"
                    title="Delete unused company profile"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
