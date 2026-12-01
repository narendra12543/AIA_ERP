"use client";

import React, { useEffect, useState } from "react";
import { Search, CheckCircle2, FileCode2, Plus, Edit2, Trash2, X, Save, AlertCircle } from "lucide-react";
import { SpecProfile } from "../lib/types";

interface SpecProfilesViewProps {
  profiles: SpecProfile[];
  onApplyProfile: (profile: SpecProfile) => void;
  theme?: "dark" | "light";
  onUpdateProfiles?: (profiles: SpecProfile[]) => void;
}

function normalizeSpecKey(val: string): string {
  return String(val || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/:+$/, "")
    .trim()
    .toLowerCase();
}

export default function SpecProfilesView({
  profiles: initialProfiles,
  onApplyProfile,
  theme = "dark",
  onUpdateProfiles,
}: SpecProfilesViewProps) {
  const [profiles, setProfiles] = useState<SpecProfile[]>(initialProfiles);
  const [selectedProfileName, setSelectedProfileName] = useState(
    initialProfiles[0]?.name || ""
  );
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Modal / Form state for Add/Edit Spec
  const [isSpecModalOpen, setIsSpecModalOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [specKey, setSpecKey] = useState("");
  const [specVal, setSpecVal] = useState("");
  const [specError, setSpecError] = useState("");

  // Modal for Create / Edit Profile
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [editingProfileTarget, setEditingProfileTarget] = useState<SpecProfile | null>(null);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileProduct, setNewProfileProduct] = useState("");
  const [profileError, setProfileError] = useState("");

  // Explicit Delete Profile Confirmation Modal
  const [deleteConfirmProfile, setDeleteConfirmProfile] = useState<SpecProfile | null>(null);

  useEffect(() => {
    setProfiles(initialProfiles);
    if (initialProfiles.length > 0 && !initialProfiles.some((p) => p.name === selectedProfileName)) {
      setSelectedProfileName(initialProfiles[0]?.name || "");
    }
  }, [initialProfiles, selectedProfileName]);

  const isDark = theme === "dark";
  const cardBg = isDark ? "bg-[#171717] border-[#262626] text-[#FAFAFA]" : "bg-[#FFFFFF] border-[#E5E5E5] text-[#171717]";
  const subCardBg = isDark ? "bg-[#0C0C0C] border-[#262626]" : "bg-[#FAFAFA] border-[#E5E5E5]";
  const inputBg = isDark ? "bg-[#0C0C0C] border-[#404040] text-[#FAFAFA] placeholder-[#A3A3A3]" : "bg-[#FFFFFF] border-[#D4D4D4] text-[#171717] placeholder-[#737373]";
  const textMuted = isDark ? "text-[#A3A3A3]" : "text-[#737373]";
  const textHeader = isDark ? "text-[#FAFAFA]" : "text-[#171717]";
  const rowHover = isDark ? "hover:bg-[#262626]/70" : "hover:bg-[#F5F5F5]";
  const tableHeaderBg = isDark ? "bg-[#171717] text-[#A3A3A3] border-[#262626]" : "bg-[#F5F5F5] text-[#737373] border-[#E5E5E5]";
  const primaryBtnCls = isDark ? "bg-[#FAFAFA] hover:bg-[#E5E5E5] text-[#171717]" : "bg-[#171717] hover:bg-[#262626] text-[#FFFFFF]";

  const filtered = profiles.filter((p) =>
    (p.name || "").toLowerCase().includes(search.toLowerCase())
  );

  const activeProfile = profiles.find((p) => p.name === selectedProfileName) || profiles[0];

  function showNotification(text: string, type: "ok" | "err" = "ok") {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 5000);
  }

  function handleOpenAddSpec() {
    setEditingKey(null);
    setSpecKey("");
    setSpecVal("");
    setSpecError("");
    setIsSpecModalOpen(true);
  }

  function handleOpenEditSpec(key: string, val: string) {
    setEditingKey(key);
    setSpecKey(key);
    setSpecVal(val);
    setSpecError("");
    setIsSpecModalOpen(true);
  }

  function handleOpenCreateProfile() {
    setEditingProfileTarget(null);
    setNewProfileName("");
    setNewProfileProduct("");
    setProfileError("");
    setIsProfileModalOpen(true);
  }

  function handleOpenEditProfile(prof: SpecProfile) {
    setEditingProfileTarget(prof);
    setNewProfileName(prof.name || "");
    setNewProfileProduct(prof.product || prof.name || "");
    setProfileError("");
    setIsProfileModalOpen(true);
  }

  async function handleSaveSpec(e: React.FormEvent) {
    e.preventDefault();
    const cleanKey = specKey.trim();
    const cleanVal = specVal.trim();
    if (!cleanKey || !activeProfile) return;

    const normNew = normalizeSpecKey(cleanKey);
    const conflictKey = Object.keys(activeProfile.specs || {}).find(
      (k) => k !== editingKey && normalizeSpecKey(k) === normNew
    );
    if (conflictKey) {
      setSpecError(`Duplicate parameter: "${cleanKey}" conflicts with existing "${conflictKey}".`);
      return;
    }

    setLoading(true);
    setSpecError("");
    try {
      const isEdit = editingKey !== null;
      const res = await fetch("/api/spec-profiles", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit
            ? {
                action: "edit_spec",
                profileId: activeProfile.id,
                profileName: activeProfile.name,
                oldKey: editingKey,
                newKey: cleanKey,
                newVal: cleanVal,
              }
            : {
                action: "add_spec",
                profileId: activeProfile.id,
                profileName: activeProfile.name,
                specKey: cleanKey,
                specVal: cleanVal,
              }
        ),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setSpecError(data?.error || "Failed to save specification.");
        return;
      }

      const nextProfiles = Array.isArray(data.profiles)
        ? data.profiles
        : profiles.map((p) => (p.name === activeProfile.name ? data.profile : p));

      setProfiles(nextProfiles);
      onUpdateProfiles?.(nextProfiles);
      setIsSpecModalOpen(false);
      showNotification(`Specification "${cleanKey}" saved successfully.`);
    } catch {
      setSpecError("Network error while saving specification. Existing data preserved.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteSpec(keyToDelete: string) {
    if (!confirm(`Are you sure you want to delete specification: "${keyToDelete}"?`)) return;
    if (!activeProfile) return;

    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(activeProfile.id ? { profileId: String(activeProfile.id) } : {}),
        profileName: activeProfile.name || "",
        specKey: keyToDelete,
      });
      const res = await fetch(`/api/spec-profiles?${qs.toString()}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotification(data?.error || "Failed to remove specification.", "err");
        return;
      }

      const nextProfiles = Array.isArray(data.profiles)
        ? data.profiles
        : profiles.map((p) => {
            if (p.name === activeProfile.name) {
              const specs = { ...(p.specs || {}) };
              delete specs[keyToDelete];
              return { ...p, specs };
            }
            return p;
          });

      setProfiles(nextProfiles);
      onUpdateProfiles?.(nextProfiles);
      showNotification(`Specification "${keyToDelete}" removed.`);
    } catch {
      showNotification("Network error removing specification.", "err");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newProfileName.trim();
    const cleanProduct = newProfileProduct.trim() || cleanName;
    if (!cleanName) return;

    setLoading(true);
    setProfileError("");
    try {
      const isEdit = Boolean(editingProfileTarget);
      const res = await fetch("/api/spec-profiles", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit
            ? {
                action: "edit_profile",
                profileId: editingProfileTarget?.id,
                oldName: editingProfileTarget?.name,
                newName: cleanName,
                newProduct: cleanProduct,
              }
            : {
                action: "create_profile",
                name: cleanName,
                product: cleanProduct,
                specs: {
                  "Profile Name": cleanName,
                  "Product Type": cleanProduct,
                },
              }
        ),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setProfileError(data?.error || "Failed to save profile.");
        return;
      }

      const nextProfiles: SpecProfile[] = Array.isArray(data.profiles)
        ? data.profiles
        : isEdit
        ? profiles.map((p) => (p.name === editingProfileTarget?.name ? data.profile : p))
        : [...profiles, data.profile];

      setProfiles(nextProfiles);
      setSelectedProfileName(data.profile?.name || cleanName);
      onUpdateProfiles?.(nextProfiles);
      setIsProfileModalOpen(false);
      setEditingProfileTarget(null);
      setNewProfileName("");
      setNewProfileProduct("");
      showNotification(`Profile "${cleanName}" ${isEdit ? "updated" : "created"} successfully.`);
    } catch {
      setProfileError("Network error while saving profile. Existing profiles preserved.");
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmDeleteProfile() {
    if (!deleteConfirmProfile) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(deleteConfirmProfile.id ? { profileId: String(deleteConfirmProfile.id) } : {}),
        profileName: deleteConfirmProfile.name || "",
      });
      const res = await fetch(`/api/spec-profiles?${qs.toString()}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotification(data?.error || "Failed to delete profile.", "err");
        setDeleteConfirmProfile(null);
        return;
      }

      const nextProfiles: SpecProfile[] = Array.isArray(data.profiles)
        ? data.profiles
        : profiles.filter((p) => p.name !== deleteConfirmProfile.name);

      setProfiles(nextProfiles);
      onUpdateProfiles?.(nextProfiles);
      if (selectedProfileName === deleteConfirmProfile.name) {
        setSelectedProfileName(nextProfiles[0]?.name || "");
      }
      showNotification(`Profile "${deleteConfirmProfile.name}" deleted.`);
      setDeleteConfirmProfile(null);
    } catch {
      showNotification("Network error deleting profile.", "err");
      setDeleteConfirmProfile(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`border rounded-xl p-4 sm:p-6 transition-colors ${cardBg} space-y-4`}>
      {/* Top Header */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 border-b pb-4 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
        <div>
          <h2 className={`text-base sm:text-lg font-semibold flex items-center gap-2 ${textHeader}`}>
            <FileCode2 className={`w-5 h-5 ${textMuted}`} />
            <span>Technical Specification Profiles</span>
            <span
              data-testid="spec-profiles-count"
              className={`text-xs px-2.5 py-0.5 rounded-full font-medium tabular-nums ${
                isDark ? "bg-[#262626] text-[#FAFAFA]" : "bg-[#F5F5F5] text-[#171717]"
              }`}
            >
              {profiles.length} Standards
            </span>
          </h2>
          <p className={`text-xs mt-0.5 ${textMuted}`}>
            Engineering spec parameters used in Page 1 Technical Proposals & Documents
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="new-spec-profile-btn"
            onClick={handleOpenCreateProfile}
            className={`flex items-center gap-1.5 font-medium text-xs px-3 py-2 rounded-lg border transition cursor-pointer ${
              isDark ? "bg-[#262626] hover:bg-[#404040] text-[#FAFAFA] border-[#404040]" : "bg-[#F5F5F5] hover:bg-[#E5E5E5] text-[#171717] border-[#D4D4D4]"
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Profile</span>
          </button>

          {activeProfile && (
            <button
              type="button"
              onClick={() => onApplyProfile(activeProfile)}
              className={`flex items-center gap-2 font-semibold text-xs px-3.5 sm:px-4 py-2 rounded-lg transition cursor-pointer ${primaryBtnCls}`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Apply to Current Quote</span>
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div
          className={`text-xs px-3.5 py-2 rounded-lg border flex items-center gap-2 ${
            statusMessage.type === "err"
              ? "bg-rose-500/10 border-rose-500/30 text-rose-400"
              : "bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
          }`}
        >
          {statusMessage.type === "err" ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Left Column: List of profiles */}
        <div className={`border rounded-lg p-3 space-y-2.5 ${subCardBg}`}>
          <div className="relative">
            <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search profile..."
              className={`w-full rounded-md pl-8 pr-2 py-1.5 text-xs focus:outline-none border ${inputBg}`}
            />
          </div>

          <div data-testid="spec-profile-list" className="space-y-1 max-h-[500px] overflow-y-auto pr-1">
            {filtered.map((p) => {
              const isSelected = p.name === selectedProfileName;
              return (
                <button
                  type="button"
                  key={p.id || p.name}
                  onClick={() => setSelectedProfileName(p.name || "")}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs transition flex items-center justify-between cursor-pointer ${
                    isSelected
                      ? isDark
                        ? "bg-[#FAFAFA] text-[#171717] font-semibold"
                        : "bg-[#171717] text-[#FFFFFF] font-semibold"
                      : isDark
                      ? "text-[#A3A3A3] hover:text-[#FAFAFA] hover:bg-[#262626]"
                      : "text-[#737373] hover:text-[#171717] hover:bg-[#F5F5F5]"
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Column: Specifications Table with Add/Edit/Delete */}
        <div className={`md:col-span-2 border rounded-lg p-4 space-y-3 ${subCardBg}`}>
          {activeProfile ? (
            <>
              <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-2.5 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
                <div className="min-w-0">
                  <h3 className={`text-sm font-semibold truncate ${textHeader}`}>{activeProfile.name}</h3>
                  <p className={`text-[11px] truncate ${textMuted}`}>
                    Product: <span className={`font-medium ${textHeader}`}>{activeProfile.product || activeProfile.name}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="edit-spec-profile-btn"
                    onClick={() => handleOpenEditProfile(activeProfile)}
                    className={`p-1.5 rounded-md border text-xs transition cursor-pointer ${
                      isDark ? "border-[#404040] hover:bg-[#262626] text-[#A3A3A3] hover:text-[#FAFAFA]" : "border-[#D4D4D4] hover:bg-[#F5F5F5] text-[#737373] hover:text-[#171717]"
                    }`}
                    title="Edit profile details"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="delete-spec-profile-btn"
                    onClick={() => setDeleteConfirmProfile(activeProfile)}
                    className={`p-1.5 rounded-md border text-xs transition cursor-pointer ${
                      isDark ? "border-[#404040] hover:bg-rose-500/15 text-[#A3A3A3] hover:text-rose-400" : "border-[#D4D4D4] hover:bg-rose-50 text-[#737373] hover:text-rose-600"
                    }`}
                    title="Delete profile"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="add-new-spec-btn"
                    onClick={handleOpenAddSpec}
                    className={`flex items-center gap-1.5 font-semibold text-xs px-3 py-1.5 rounded-lg transition cursor-pointer ${primaryBtnCls}`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add New Spec</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onApplyProfile(activeProfile)}
                    className={`text-xs font-medium px-2 py-1 cursor-pointer ${textMuted} hover:${textHeader}`}
                  >
                    Use in Quote &rarr;
                  </button>
                </div>
              </div>

              <div className={`border rounded-lg overflow-hidden max-h-[460px] overflow-y-auto ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
                <table className="w-full text-left text-xs">
                  <thead className={`uppercase text-[10px] font-semibold border-b ${tableHeaderBg}`}>
                    <tr>
                      <th className="py-2.5 px-3 w-2/5">Technical Specification</th>
                      <th className="py-2.5 px-3">Standard Description</th>
                      <th className="py-2.5 px-2 w-20 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? "divide-[#262626]" : "divide-[#E5E5E5]"}`}>
                    {activeProfile.specs && Object.keys(activeProfile.specs).length > 0 ? (
                      Object.entries(activeProfile.specs).map(([sKey, sVal]) => (
                        <tr key={sKey} className={`transition ${rowHover}`}>
                          <td className={`py-2 px-3 font-medium ${textHeader}`}>
                            {sKey}
                          </td>
                          <td className={`py-2 px-3 ${textMuted}`}>
                            {sVal || "-"}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleOpenEditSpec(sKey, sVal)}
                                className={`p-1 rounded transition cursor-pointer ${textMuted} hover:${textHeader}`}
                                title="Edit specification"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSpec(sKey)}
                                className="p-1 rounded transition cursor-pointer text-[#737373] hover:text-rose-500"
                                title="Delete specification"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={3} className={`py-8 text-center text-xs ${textMuted}`}>
                          No specifications defined for this profile. Click &quot;Add New Spec&quot; above.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className={`text-xs text-center py-10 ${textMuted}`}>No profile selected</p>
          )}
        </div>
      </div>

      {/* Add / Edit Specification Modal */}
      {isSpecModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-xl border p-5 shadow-2xl ${cardBg}`}>
            <div className={`flex items-center justify-between border-b pb-3 mb-4 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
              <h3 className={`text-sm font-semibold ${textHeader}`}>
                {editingKey ? "Edit Technical Specification" : "Add New Technical Specification"}
              </h3>
              <button
                type="button"
                onClick={() => setIsSpecModalOpen(false)}
                className={`p-1 rounded cursor-pointer ${textMuted}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSpec} className="space-y-3 text-xs">
              {specError && (
                <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-400">
                  {specError}
                </div>
              )}
              <div>
                <label className={`block font-medium mb-1 ${textHeader}`}>Specification Title / Parameter</label>
                <input
                  type="text"
                  required
                  value={specKey}
                  onChange={(e) => setSpecKey(e.target.value)}
                  placeholder="e.g. Motor Power, Opening Speed, Material"
                  className={`w-full rounded-md px-3 py-2 border ${inputBg}`}
                />
              </div>

              <div>
                <label className={`block font-medium mb-1 ${textHeader}`}>Specification Value / Standard Description</label>
                <textarea
                  rows={3}
                  required
                  value={specVal}
                  onChange={(e) => setSpecVal(e.target.value)}
                  placeholder="e.g. 230VAC Single Phase, 12 m/Min, Mild Steel (MS)"
                  className={`w-full rounded-md px-3 py-2 border ${inputBg}`}
                />
              </div>

              <div className={`flex justify-end gap-2 pt-2 border-t ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
                <button
                  type="button"
                  onClick={() => setIsSpecModalOpen(false)}
                  className={`px-3 py-1.5 rounded-md border cursor-pointer font-medium ${
                    isDark ? "border-[#404040] hover:bg-[#262626] text-[#A3A3A3]" : "border-[#D4D4D4] hover:bg-[#F5F5F5] text-[#737373]"
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className={`px-4 py-1.5 rounded-md font-semibold cursor-pointer transition flex items-center gap-1.5 ${primaryBtnCls}`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{loading ? "Saving..." : "Save Specification"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Profile Modal */}
      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-xl border p-5 shadow-2xl ${cardBg}`}>
            <div className={`flex items-center justify-between border-b pb-3 mb-4 ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
              <h3 className={`text-sm font-semibold ${textHeader}`}>
                {editingProfileTarget ? "Edit Spec Profile" : "Create New Spec Profile"}
              </h3>
              <button
                type="button"
                onClick={() => setIsProfileModalOpen(false)}
                className={`p-1 rounded cursor-pointer ${textMuted}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3 text-xs">
              {profileError && (
                <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-400">
                  {profileError}
                </div>
              )}
              <div>
                <label className={`block font-medium mb-1 ${textHeader}`}>Profile Name</label>
                <input
                  type="text"
                  required
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="e.g. Automatic Boom Barrier System"
                  className={`w-full rounded-md px-3 py-2 border ${inputBg}`}
                />
              </div>

              <div>
                <label className={`block font-medium mb-1 ${textHeader}`}>Product Classification</label>
                <input
                  type="text"
                  value={newProfileProduct}
                  onChange={(e) => setNewProfileProduct(e.target.value)}
                  placeholder="e.g. Boom Barrier"
                  className={`w-full rounded-md px-3 py-2 border ${inputBg}`}
                />
              </div>

              <div className={`flex justify-end gap-2 pt-2 border-t ${isDark ? "border-[#262626]" : "border-[#E5E5E5]"}`}>
                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(false)}
                  className={`px-3 py-1.5 rounded-md border cursor-pointer font-medium ${
                    isDark ? "border-[#404040] hover:bg-[#262626] text-[#A3A3A3]" : "border-[#D4D4D4] hover:bg-[#F5F5F5] text-[#737373]"
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className={`px-4 py-1.5 rounded-md font-semibold cursor-pointer transition flex items-center gap-1.5 ${primaryBtnCls}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{loading ? "Saving..." : editingProfileTarget ? "Save Profile" : "Create Profile"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Explicit Delete Profile Confirmation Dialog */}
      {deleteConfirmProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-xl border p-5 shadow-2xl ${cardBg} space-y-4`}>
            <h3 className={`text-sm font-semibold ${textHeader}`}>Confirm Profile Deletion</h3>
            <p className={`text-xs leading-relaxed ${textMuted}`}>
              Are you sure you want to permanently delete the technical specification profile{" "}
              <strong className={textHeader}>&quot;{deleteConfirmProfile.name}&quot;</strong>? Existing saved quotations will not be affected.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-800/40">
              <button
                type="button"
                data-testid="cancel-delete-profile-btn"
                onClick={() => setDeleteConfirmProfile(null)}
                className={`px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                  isDark ? "border-[#404040] hover:bg-[#262626] text-[#A3A3A3]" : "border-[#D4D4D4] hover:bg-[#F5F5F5] text-[#737373]"
                }`}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-profile-btn"
                disabled={loading}
                onClick={handleConfirmDeleteProfile}
                className="px-4 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
              >
                {loading ? "Deleting..." : "Delete Profile"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
