"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Monitor,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sun,
  Moon,
  Trash2,
  Upload,
} from "lucide-react";
import {
  generateSignatureHtml,
  resolveSignaturePlaceholders,
  SIGNATURE_TEMPLATE_LIST,
  SignatureConfig,
  SignatureTemplateKey,
} from "../lib/signature-templates";

interface SignatureGeneratorPanelProps {
  theme: "dark" | "light";
  isAdmin: boolean;
  mailboxes: Array<{ id: string; email_address: string; display_name: string }>;
  activeMailboxId: string;
  onSaved: () => void;
}

const DEFAULT_CFG: SignatureConfig = {
  templateKey: "classic_corporate",
  fullName: "",
  designation: "",
  department: "",
  companyName: "Aven Industrial Automation",
  email: "sales@avenautomation.in",
  mobile: "+91 8766918892",
  telephone: "",
  website: "https://avenautomation.in",
  address: "Office No-03, Near Akurdi Railway Station, Tal- Haveli, Dist Pune- 411035",
  logoUrl: "/assets/logo.png",
  profilePhotoUrl: "",
  linkedinUrl: "",
  facebookUrl: "",
  instagramUrl: "",
  whatsappLink: "",
  closingMessage: "Regards,",
  disclaimer: "",
  fontFamily: "Verdana",
  fontSize: "10pt",
  textColor: "#1f2937",
  accentColor: "#d97706",
  logoSize: "md",
  logoHeightPx: 64,
  logoAlignment: "left",
  dividerStyle: "solid",
  showSocialIcons: true,
};

export default function SignatureGeneratorPanel({
  theme,
  isAdmin,
  mailboxes,
  activeMailboxId,
  onSaved,
}: SignatureGeneratorPanelProps) {
  const isDark = theme === "dark";
  const [signatures, setSignatures] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>("new");
  const [sigName, setSigName] = useState("AVEN Official Signature");
  const [cfg, setCfg] = useState<SignatureConfig>(DEFAULT_CFG);
  const [assignScope, setAssignScope] = useState<"selected" | "all" | "multiple" | "personal">("selected");
  const [selectedMailboxIds, setSelectedMailboxIds] = useState<string[]>(activeMailboxId ? [activeMailboxId] : []);
  const [assignedRoles, setAssignedRoles] = useState<string[]>([]);
  const [isDefault, setIsDefault] = useState(false);
  const [lockedBranding, setLockedBranding] = useState(false);

  // Auto-insert preferences
  const [prefs, setPrefs] = useState({
    auto_new: true,
    auto_reply: true,
    auto_reply_all: true,
    auto_forward: true,
  });

  // Preview controls
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [previewBg, setPreviewBg] = useState<"light" | "dark">(theme);
  const [showHtml, setShowHtml] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadData = async () => {
    try {
      const [sigRes, prefRes] = await Promise.all([
        fetch("/api/mail/signatures?withMeta=1", { cache: "no-store" }),
        fetch(`/api/mail/signatures/preferences?mailboxId=${encodeURIComponent(activeMailboxId || "all")}`, { cache: "no-store" }),
      ]);
      if (sigRes.ok) {
        const j = await sigRes.json();
        const list = Array.isArray(j.signatures) ? j.signatures : [];
        setSignatures(list);
        const emp = j.employeeProfile || {};
        const activeMbx = mailboxes.find((m) => m.id === activeMailboxId);
        setCfg((prev) => ({
          ...prev,
          fullName: prev.fullName || emp.name || "",
          designation: prev.designation || emp.designation || "",
          department: prev.department || emp.department || "",
          mobile: prev.mobile || emp.mobile || "+91 8766918892",
          email: activeMbx?.email_address || prev.email,
        }));
      }
      if (prefRes.ok) {
        const p = await prefRes.json();
        setPrefs({
          auto_new: p.auto_new !== false,
          auto_reply: p.auto_reply !== false,
          auto_reply_all: p.auto_reply_all !== false,
          auto_forward: p.auto_forward !== false,
        });
      }
    } catch {}
  };

  useEffect(() => {
    loadData();
  }, [activeMailboxId]);

  const generatedHtml = useMemo(() => {
    const activeMbx = mailboxes.find((m) => m.id === activeMailboxId);
    const raw = generateSignatureHtml(cfg);
    return resolveSignaturePlaceholders(raw, {
      email: cfg.email || activeMbx?.email_address,
      name: cfg.fullName,
      designation: cfg.designation,
      companyName: cfg.companyName,
    });
  }, [cfg, mailboxes, activeMailboxId]);

  const handleSelectSignature = (sig: any) => {
    setSelectedId(sig.id);
    setSigName(sig.name || "Signature");
    setIsDefault(Boolean(sig.is_default));
    setLockedBranding(Boolean(sig.locked_branding));
    if (sig.config_json && Object.keys(sig.config_json).length > 0) {
      setCfg({ ...DEFAULT_CFG, ...sig.config_json });
    }
    const mbxIds = Array.isArray(sig.assigned_mailbox_ids) ? sig.assigned_mailbox_ids : [];
    setSelectedMailboxIds(mbxIds.length > 0 ? mbxIds : activeMailboxId ? [activeMailboxId] : []);
    setAssignedRoles(Array.isArray(sig.assigned_roles) ? sig.assigned_roles : []);
  };

  const handleSave = async () => {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    try {
      const targetMailboxIds =
        assignScope === "all"
          ? mailboxes.map((m) => m.id)
          : assignScope === "selected"
          ? activeMailboxId
            ? [activeMailboxId]
            : []
          : assignScope === "multiple"
          ? selectedMailboxIds
          : [];

      const res = await fetch("/api/mail/signatures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: selectedId === "new" ? `sig_${Date.now()}` : selectedId,
          name: sigName.trim() || "Custom Signature",
          html_content: generatedHtml,
          logo_url: cfg.logoUrl,
          font_family: cfg.fontFamily,
          font_size: cfg.fontSize,
          is_default: isDefault,
          auto_insert: true,
          user_specific: assignScope === "personal" || !isAdmin,
          mailbox_id: targetMailboxIds[0] || null,
          assigned_mailbox_ids: targetMailboxIds,
          assigned_roles: assignedRoles,
          template_key: cfg.templateKey,
          config_json: cfg,
          locked_branding: isAdmin ? lockedBranding : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Failed to save signature." });
        return;
      }

      await fetch("/api/mail/signatures/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mailbox_id: activeMailboxId || "all",
          ...prefs,
          default_signature_id: json.id,
        }),
      });

      setNotice({ type: "ok", text: "Signature & preferences saved to database." });
      await loadData();
      onSaved();
    } catch {
      setNotice({ type: "err", text: "Failed to save signature." });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (id === "sig_aven_default") return;
    const res = await fetch(`/api/mail/signatures?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      setSelectedId("new");
      await loadData();
      onSaved();
    }
  };

  const cardCls = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Saved Signatures & 5 Templates */}
      <div className={`lg:col-span-3 p-3.5 rounded-xl border space-y-3 ${cardCls}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <PenTool className="w-3.5 h-3.5 text-[#52525B] dark:text-[#A1A1AA]" />
            <span>Saved Signatures</span>
          </h3>
          <button
            type="button"
            onClick={() => {
              setSelectedId("new");
              setSigName("New AVEN Signature");
              setCfg(DEFAULT_CFG);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-[11px] font-semibold cursor-pointer"
          >
            <Plus className="w-3 h-3" /> New
          </button>
        </div>

        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {signatures.map((s) => (
            <div
              key={s.id}
              onClick={() => handleSelectSignature(s)}
              className={`p-2 rounded-lg border text-xs cursor-pointer flex items-center justify-between gap-2 ${
                selectedId === s.id ? "border-amber-500 bg-[#F4F4F5] dark:bg-[#202023]" : subCls
              }`}
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{s.name}</div>
                <div className={`text-[10px] ${mutedCls}`}>
                  {s.is_default ? "Default • " : ""}
                  {s.user_email ? "Personal" : "Company"}
                </div>
              </div>
              {s.id !== "sig_aven_default" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(s.id);
                  }}
                  className="p-1 text-zinc-400 hover:text-rose-400 cursor-pointer"
                  aria-label="Delete signature"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-zinc-800/40 space-y-1.5">
          <p className={`text-[11px] font-semibold ${mutedCls}`}>Templates (5)</p>
          {SIGNATURE_TEMPLATE_LIST.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setCfg((prev) => ({ ...prev, templateKey: t.key as SignatureTemplateKey }))}
              className={`w-full text-left p-2 rounded-lg border text-xs cursor-pointer transition ${
                cfg.templateKey === t.key ? "border-amber-500 bg-[#F4F4F5] dark:bg-[#202023]" : subCls
              }`}
            >
              <div className="font-semibold">{t.label}</div>
              <div className={`text-[10px] ${mutedCls}`}>{t.description}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Center: Configuration Form */}
      <div className={`lg:col-span-5 p-4 rounded-xl border space-y-3 ${cardCls}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold">Signature Details &amp; Assignments</h3>
          <button
            type="button"
            onClick={() => setCfg(DEFAULT_CFG)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${subCls}`}
          >
            <RotateCcw className="w-3 h-3" /> Reset Default
          </button>
        </div>

        {notice && (
          <div className={`px-3 py-2 rounded-lg border text-xs ${notice.type === "ok" ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-rose-500/10 border-rose-500/30 text-rose-400"}`}>
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="sm:col-span-2">
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Signature Name</label>
            <input value={sigName} onChange={(e) => setSigName(e.target.value)} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Full Name</label>
            <input value={cfg.fullName} onChange={(e) => setCfg({ ...cfg, fullName: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Designation</label>
            <input value={cfg.designation} onChange={(e) => setCfg({ ...cfg, designation: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Department</label>
            <input value={cfg.department} onChange={(e) => setCfg({ ...cfg, department: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Company Name</label>
            <input value={cfg.companyName} disabled={lockedBranding && !isAdmin} onChange={(e) => setCfg({ ...cfg, companyName: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Email Address</label>
            <input value={cfg.email} onChange={(e) => setCfg({ ...cfg, email: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Mobile Number</label>
            <input value={cfg.mobile} onChange={(e) => setCfg({ ...cfg, mobile: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Telephone</label>
            <input value={cfg.telephone} onChange={(e) => setCfg({ ...cfg, telephone: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Website URL</label>
            <input value={cfg.website} onChange={(e) => setCfg({ ...cfg, website: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div className="sm:col-span-2">
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Company Address</label>
            <input value={cfg.address} onChange={(e) => setCfg({ ...cfg, address: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>LinkedIn URL</label>
            <input value={cfg.linkedinUrl || ""} onChange={(e) => setCfg({ ...cfg, linkedinUrl: e.target.value })} placeholder="https://linkedin.com/..." className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>WhatsApp Link</label>
            <input value={cfg.whatsappLink || ""} onChange={(e) => setCfg({ ...cfg, whatsappLink: e.target.value })} placeholder="https://wa.me/91..." className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Font Family</label>
            <select value={cfg.fontFamily} onChange={(e) => setCfg({ ...cfg, fontFamily: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`}>
              <option value="Verdana">Verdana</option>
              <option value="Arial">Arial</option>
              <option value="Calibri">Calibri</option>
              <option value="Segoe UI">Segoe UI</option>
            </select>
          </div>
          <div>
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Accent Colour</label>
            <input type="color" value={cfg.accentColor} onChange={(e) => setCfg({ ...cfg, accentColor: e.target.value })} className="w-full h-8 rounded border border-zinc-700 cursor-pointer" />
          </div>
          <div className="sm:col-span-2">
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Company Logo (Upload or URL)</label>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-[11px] font-semibold cursor-pointer ${subCls}`}>
                <Upload className="w-3.5 h-3.5 text-[#52525B] dark:text-[#A1A1AA]" />
                <span>Upload Logo</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 1024 * 1024) {
                      setNotice({ type: "err", text: "Logo file must be under 1 MB." });
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = async () => {
                      const dataUrl = String(reader.result || "");
                      try {
                        const raw = sessionStorage.getItem("aven_tab_session");
                        const tok = raw ? JSON.parse(raw)?.token : "";
                        const res = await fetch("/api/upload", {
                          method: "POST",
                          headers: {
                            "Content-Type": "application/json",
                            ...(tok ? { "x-tab-session": tok } : {}),
                          },
                          body: JSON.stringify({ fileName: file.name, dataUrl }),
                        });
                        const j = await res.json().catch(() => ({}));
                        if (res.ok && j.url && !String(j.url).startsWith("data:")) {
                          setCfg((p) => ({ ...p, logoUrl: j.url }));
                          setNotice({ type: "ok", text: "Logo uploaded successfully." });
                          return;
                        }
                        setNotice({
                          type: "err",
                          text: j?.error || "Logo upload failed. Use Cloudinary-configured upload or a stable HTTPS logo URL.",
                        });
                      } catch {
                        setNotice({
                          type: "err",
                          text: "Logo upload failed due to network error. Use a stable HTTPS logo URL.",
                        });
                      }
                    };
                    reader.readAsDataURL(file);
                    e.target.value = "";
                  }}
                />
              </label>
              <input
                value={cfg.logoUrl}
                onChange={(e) => setCfg({ ...cfg, logoUrl: e.target.value })}
                placeholder="/assets/logo.png or https://..."
                className={`flex-1 min-w-[140px] px-2.5 py-1.5 rounded border ${inputCls}`}
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label className={`text-[10px] font-semibold ${mutedCls}`}>Logo Size</label>
              <span className="text-[11px] font-mono text-[#52525B] dark:text-[#A1A1AA]">{cfg.logoHeightPx || 64} px</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={32}
                max={140}
                step={2}
                value={cfg.logoHeightPx || 64}
                onChange={(e) => setCfg({ ...cfg, logoHeightPx: Number(e.target.value) })}
                className="flex-1 accent-amber-500 cursor-pointer"
              />
              <input
                type="number"
                min={24}
                max={160}
                value={cfg.logoHeightPx || 64}
                onChange={(e) => setCfg({ ...cfg, logoHeightPx: Math.max(24, Math.min(160, Number(e.target.value) || 64)) })}
                className={`w-16 px-2 py-1 rounded border text-xs text-center ${inputCls}`}
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Closing Message</label>
            <input value={cfg.closingMessage} onChange={(e) => setCfg({ ...cfg, closingMessage: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
          <div className="sm:col-span-2">
            <label className={`block text-[10px] font-semibold mb-1 ${mutedCls}`}>Confidentiality Disclaimer (Optional)</label>
            <input value={cfg.disclaimer || ""} onChange={(e) => setCfg({ ...cfg, disclaimer: e.target.value })} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`} />
          </div>
        </div>

        {/* Assignment & Auto-Insert Preferences */}
        <div className={`p-3 rounded-lg border space-y-2 text-xs ${subCls}`}>
          <div className="font-semibold">Mailbox Assignment &amp; Auto-Insert</div>
          <select value={assignScope} onChange={(e) => setAssignScope(e.target.value as any)} className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`}>
            <option value="selected">Apply to Selected Mailbox</option>
            {isAdmin && <option value="all">Apply to All Authorized Mailboxes</option>}
            {isAdmin && <option value="multiple">Apply to Selected Multiple Mailboxes</option>}
            <option value="personal">Personal Signature Only</option>
          </select>

          <div className="flex flex-wrap gap-3 pt-1">
            {(
              [
                ["auto_new", "New Emails"],
                ["auto_reply", "Reply"],
                ["auto_reply_all", "Reply All"],
                ["auto_forward", "Forward"],
              ] as const
            ).map(([k, lbl]) => (
              <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs[k]}
                  onChange={(e) => setPrefs((p) => ({ ...p, [k]: e.target.checked }))}
                />
                <span>{lbl}</span>
              </label>
            ))}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                <span>Set as Company Default</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={lockedBranding} onChange={(e) => setLockedBranding(e.target.checked)} />
                <span>Lock Official Branding</span>
              </label>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={busy}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] font-semibold text-xs cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          <span>{busy ? "Saving..." : "Save Signature & Apply"}</span>
        </button>
      </div>

      {/* Right: Live Preview */}
      <div className={`lg:col-span-4 p-4 rounded-xl border space-y-3 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">Live Preview</h3>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPreviewDevice("desktop")}
              className={`p-1.5 rounded border cursor-pointer ${previewDevice === "desktop" ? "border-amber-500 text-[#52525B] dark:text-[#A1A1AA]" : subCls}`}
              title="Desktop preview"
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPreviewDevice("mobile")}
              className={`p-1.5 rounded border cursor-pointer ${previewDevice === "mobile" ? "border-amber-500 text-[#52525B] dark:text-[#A1A1AA]" : subCls}`}
              title="Mobile preview"
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPreviewBg(previewBg === "light" ? "dark" : "light")}
              className={`p-1.5 rounded border cursor-pointer ${subCls}`}
              title="Toggle preview background"
            >
              {previewBg === "light" ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowHtml(!showHtml)}
              className={`p-1.5 rounded border cursor-pointer ${showHtml ? "border-amber-500 text-[#52525B] dark:text-[#A1A1AA]" : subCls}`}
              title="View email-compatible HTML"
            >
              <Code2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          className={`p-4 rounded-lg border overflow-x-auto mx-auto transition-all ${
            previewDevice === "mobile" ? "max-w-[320px]" : "w-full"
          } ${
            previewBg === "light"
              ? "bg-white text-zinc-900 border-zinc-200"
              : "aven-sig-preview-dark bg-[#0c0d10] text-white border-zinc-800"
          }`}
        >
          {previewBg === "dark" && (
            <style>{`
              .aven-sig-preview-dark,
              .aven-sig-preview-dark p,
              .aven-sig-preview-dark span,
              .aven-sig-preview-dark td,
              .aven-sig-preview-dark div,
              .aven-sig-preview-dark strong {
                color: #ffffff !important;
              }
              .aven-sig-preview-dark a {
                color: #60a5fa !important;
              }
            `}</style>
          )}
          {showHtml ? (
            <pre className="text-[10px] font-mono whitespace-pre-wrap break-all">{generatedHtml}</pre>
          ) : (
            <div dangerouslySetInnerHTML={{ __html: generatedHtml }} />
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(generatedHtml);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className={`w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${subCls}`}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? "Copied HTML Signature!" : "Copy HTML Signature"}</span>
        </button>
      </div>
    </div>
  );
}
