"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  Settings,
  Mail,
  Sparkles,
  Database,
  Cloud,
  ShieldCheck,
  Users,
  ScrollText,
  Save,
  RotateCcw,
  Send,
  CheckCircle2,
  AlertTriangle,
  Building2,
  RefreshCw,
  Share2,
} from "lucide-react";
import { CompanyInfo, User } from "../lib/types";
import {
  getAuthorizedAdminSections,
  hasPermission,
  isCanonicalAdminSubject,
  resolveRoleWorkspaceLabel,
  type AdminSectionId,
} from "../lib/permissions";
import { useRegisterModuleRefresh } from "../contexts/SystemRefreshContext";
import { normalizeRecipientInput } from "../lib/email-sanitizer";
import SecurityCenterSection from "./SecurityCenterSection";
import AdminMailAccountsSection from "./AdminMailAccountsSection";
import AdminRolesAndOrgSection from "./AdminRolesAndOrgSection";
import CompanyProfilesManager from "./CompanyProfilesManager";
import { PageHeader } from "./ui/page-header";
import { AVEN_SURFACES } from "../lib/design-system";

const LazyIntegrationsSection = dynamic(() => import("./AdminIntegrationsSection"), { ssr: false });
const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });
const LazyEnterpriseGovernance = dynamic(() => import("./EnterpriseGovernancePanel"), { ssr: false });

interface AdminSettingsViewProps {
  theme: "dark" | "light";
  currentUser: User;
  company: CompanyInfo;
  enableReporting?: boolean;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string }) => void;
  onCompanyProfilesChanged?: () => void;
  onOpenUserManagement: () => void;
  onOpenAuditLogs: () => void;
  oauthFeedback?: { status: string; message: string } | null;
  onClearOAuthFeedback?: () => void;
  initialSection?: AdminSectionId;
  recoveredAdminPayload?: any;
  onAdminRecoveryChange?: (payload: any | null) => void;
  onClearRecoveredAdmin?: () => void;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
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

export default function AdminSettingsView({
  theme,
  currentUser,
  company,
  enableReporting = true,
  onEmailReport,
  onCompanyProfilesChanged,
  onOpenUserManagement,
  onOpenAuditLogs,
  oauthFeedback,
  onClearOAuthFeedback,
  initialSection,
  recoveredAdminPayload,
  onAdminRecoveryChange,
  onClearRecoveredAdmin,
}: AdminSettingsViewProps) {
  const isDark = theme === "dark";
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const canOpenAdminReports =
    Boolean(enableReporting) &&
    (hasPermission(currentUser, "audit_logs.view") || hasPermission(currentUser, "users.manage")) &&
    (hasPermission(currentUser, "reports.view") ||
      hasPermission(currentUser, "reports.export") ||
      isCanonicalAdminSubject(currentUser));
  const authorizedSections = React.useMemo(
    () => getAuthorizedAdminSections(currentUser),
    [currentUser]
  );
  const canReadSettingsApi = hasPermission(currentUser, "security.manage");
  const [activeSection, setActiveSection] = useState<AdminSectionId>(
    initialSection && authorizedSections.includes(initialSection)
      ? initialSection
      : authorizedSections[0] || "smtp"
  );

  useEffect(() => {
    if (initialSection && authorizedSections.includes(initialSection)) {
      setActiveSection(initialSection);
    }
  }, [initialSection, authorizedSections]);

  useEffect(() => {
    if (authorizedSections.length > 0 && !authorizedSections.includes(activeSection)) {
      setActiveSection(authorizedSections[0]);
    }
  }, [authorizedSections, activeSection]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const setBanner = (b: { type: "success" | "error"; text: string } | null) => {
    if (!b) return;
    if (b.type === "success") notify.success(b.text);
    else notify.error(b.text);
  };
  const [testRecipient, setTestRecipient] = useState("");

  const [smtp, setSmtp] = useState({
    enabled: true,
    provider: "Zoho Mail",
    host: "smtp.zoho.in",
    port: 465,
    encryption: "SSL" as "SSL" | "TLS" | "STARTTLS",
    displayName: "AVEN Industrial Automation",
    senderEmail: "",
    replyTo: "",
    username: "",
    password: "",
    hasPassword: false,
    defaultCc: "",
    defaultBcc: "",
    signatureHtml: "",
    lastTestResult: null as string | null,
    lastTestAt: null as string | null,
    lastTestError: null as string | null,
    source: "environment",
    configured: false,
  });

  const [ai, setAi] = useState({
    enabled: true,
    allowExternalAi: false,
    provider: "auto",
    geminiKey: "",
    hasGeminiKey: false,
    geminiModel: "gemini-2.0-flash",
    languageToolEnabled: true,
    localFallbackEnabled: true,
    defaultTone: "professional",
    dailyLimit: 50,
  });

  const [infra, setInfra] = useState<{
    database: { configured: boolean; connected: boolean; sslMode: string };
    cloudinary: { configured: boolean; cloudName: string | null; folder: string };
    security: {
      passwordExpiryDays: number;
      enablePasswordExpiry: boolean;
      enableRbacEnforcement: boolean;
      encryptionKeyExplicit: boolean;
    };
  } | null>(null);

  async function loadSettings() {
    if (!canReadSettingsApi) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/settings", { cache: "no-store", headers: getAuthHeaders() });
      const data = await res.json();
      if (res.ok) {
        const nextSmtp = {
          displayName: data.smtp?.displayName ?? "AVEN Industrial Automation",
          senderEmail: data.smtp?.senderEmail ?? "",
          replyTo: data.smtp?.replyTo ?? "",
          defaultCc: normalizeRecipientInput(data.smtp?.defaultCc),
          defaultBcc: normalizeRecipientInput(data.smtp?.defaultBcc),
          signatureHtml: data.smtp?.signatureHtml ?? "",
        };
        baselineAdminRef.current = JSON.stringify({
          displayName: nextSmtp.displayName,
          senderEmail: nextSmtp.senderEmail,
          replyTo: nextSmtp.replyTo,
          defaultCc: nextSmtp.defaultCc,
          defaultBcc: nextSmtp.defaultBcc,
          signatureHtml: nextSmtp.signatureHtml,
          defaultTone: data.ai?.defaultTone ?? "professional",
          dailyLimit: data.ai?.dailyLimit ?? 50,
          testRecipient: "",
        });
        setSmtp((prev) => ({
          ...prev,
          ...data.smtp,
          defaultCc: nextSmtp.defaultCc,
          defaultBcc: nextSmtp.defaultBcc,
          password: data.smtp?.hasPassword ? "••••••••" : "",
        }));
        setAi((prev) => ({
          ...prev,
          ...data.ai,
          geminiKey: data.ai?.hasGeminiKey ? "••••••••" : "",
        }));
        setInfra({
          database: data.database,
          cloudinary: data.cloudinary,
          security: data.security,
        });
      } else {
        setBanner({ type: "error", text: data.error || "Failed to load settings." });
      }
    } catch {
      setBanner({ type: "error", text: "Network error loading Admin Settings." });
    } finally {
      setLoading(false);
    }
  }

  const baselineAdminRef = React.useRef<string>("");
  const hadDirtyAdminRef = React.useRef<boolean>(false);

  React.useEffect(() => {
    if (!onAdminRecoveryChange || loading || !baselineAdminRef.current) return;
    // Strictly capture ONLY non-sensitive admin form edits (never SMTP passwords, API keys, or secrets)
    const nonSecretPayload = {
      displayName: smtp.displayName,
      senderEmail: smtp.senderEmail,
      replyTo: smtp.replyTo,
      defaultCc: smtp.defaultCc,
      defaultBcc: smtp.defaultBcc,
      signatureHtml: smtp.signatureHtml,
      defaultTone: ai.defaultTone,
      dailyLimit: ai.dailyLimit,
      testRecipient,
    };
    const serialized = JSON.stringify(nonSecretPayload);
    if (serialized === baselineAdminRef.current) {
      if (hadDirtyAdminRef.current) {
        hadDirtyAdminRef.current = false;
        onAdminRecoveryChange(null);
      }
      return;
    }
    hadDirtyAdminRef.current = true;
    onAdminRecoveryChange({ activeSection, ...nonSecretPayload });
  }, [
    loading,
    smtp.displayName,
    smtp.senderEmail,
    smtp.replyTo,
    smtp.defaultCc,
    smtp.defaultBcc,
    smtp.signatureHtml,
    ai.defaultTone,
    ai.dailyLimit,
    testRecipient,
    onAdminRecoveryChange,
  ]);

  React.useEffect(() => {
    if (!recoveredAdminPayload || typeof recoveredAdminPayload !== "object") return;
    if (
      recoveredAdminPayload.activeSection &&
      authorizedSections.includes(recoveredAdminPayload.activeSection)
    ) {
      setActiveSection(recoveredAdminPayload.activeSection);
    }
    setSmtp((prev) => ({
      ...prev,
      ...(recoveredAdminPayload.displayName !== undefined ? { displayName: String(recoveredAdminPayload.displayName) } : {}),
      ...(recoveredAdminPayload.senderEmail !== undefined ? { senderEmail: String(recoveredAdminPayload.senderEmail) } : {}),
      ...(recoveredAdminPayload.replyTo !== undefined ? { replyTo: String(recoveredAdminPayload.replyTo) } : {}),
      ...(recoveredAdminPayload.defaultCc !== undefined ? { defaultCc: String(recoveredAdminPayload.defaultCc) } : {}),
      ...(recoveredAdminPayload.defaultBcc !== undefined ? { defaultBcc: String(recoveredAdminPayload.defaultBcc) } : {}),
      ...(recoveredAdminPayload.signatureHtml !== undefined ? { signatureHtml: String(recoveredAdminPayload.signatureHtml) } : {}),
    }));
    setAi((prev) => ({
      ...prev,
      ...(recoveredAdminPayload.defaultTone !== undefined ? { defaultTone: String(recoveredAdminPayload.defaultTone) } : {}),
      ...(recoveredAdminPayload.dailyLimit !== undefined ? { dailyLimit: Number(recoveredAdminPayload.dailyLimit) || 50 } : {}),
    }));
    if (recoveredAdminPayload.testRecipient !== undefined) {
      setTestRecipient(String(recoveredAdminPayload.testRecipient));
    }
    onClearRecoveredAdmin?.();
  }, [recoveredAdminPayload, onClearRecoveredAdmin]);

  useRegisterModuleRefresh("admin_settings", async () => {
    await loadSettings();
  });

  useEffect(() => {
    loadSettings();
  }, []);

  async function handleSaveSmtp(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({ section: "smtp", data: smtp }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "Failed to save SMTP configuration." });
      } else {
        setBanner({ type: "success", text: "Email & SMTP configuration saved securely (encrypted)." });
        await loadSettings();
      }
    } catch {
      setBanner({ type: "error", text: "Error saving SMTP settings." });
    } finally {
      setSaving(false);
    }
  }

  async function handleSmtpAction(action: "test_smtp" | "send_test_email" | "reset_smtp") {
    setTesting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ action, testRecipient }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "SMTP action failed." });
      } else {
        setBanner({
          type: "success",
          text:
            action === "reset_smtp"
              ? "SMTP settings reset to environment defaults."
              : data.message || "SMTP check succeeded.",
        });
      }
      await loadSettings();
    } catch {
      setBanner({ type: "error", text: "Network error during SMTP test." });
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveAi(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: getAuthHeaders(),
        body: JSON.stringify({ section: "ai", data: ai }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "Failed to save AI settings." });
      } else {
        setBanner({ type: "success", text: "AI Assistant configuration saved securely." });
        await loadSettings();
      }
    } catch {
      setBanner({ type: "error", text: "Error saving AI settings." });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestAi() {
    setTesting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: "test_ai" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "AI test failed." });
      } else {
        setBanner({
          type: "success",
          text: `AI Assistant Ready (${data.providerMode})`,
        });
      }
    } catch {
      setBanner({ type: "error", text: "Network error testing AI." });
    } finally {
      setTesting(false);
    }
  }

  const cardCls = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.05)]";
  const inputCls = isDark
    ? "bg-[rgba(12,12,16,0.88)] border-[#34343C] text-[#FFFFFF] placeholder-[#8E8E98]"
    : "bg-[rgba(255,255,255,0.92)] border-[#DCDFE6] text-[#080808] placeholder-[#6B7280]";

  if (authorizedSections.length === 0) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto">
        <div className={`${cardCls} rounded-xl p-6 text-center space-y-2`}>
          <ShieldCheck className="w-8 h-8 mx-auto opacity-70" />
          <h2 className="text-sm font-semibold">Administrative Access Restricted</h2>
          <p className="text-xs opacity-75">
            Your account does not hold administrative section permissions. Personal settings are available in aSettings.
          </p>
        </div>
      </div>
    );
  }

  const isAdminTitle = isCanonicalAdminSubject(currentUser);
  const workspaceLabel = resolveRoleWorkspaceLabel(currentUser);
  return (
    <div className="p-3 sm:p-4 md:p-6 space-y-5 max-w-[1400px] mx-auto w-full min-w-0 overflow-x-hidden">
      {/* Header */}
      <div className={`${AVEN_SURFACES.card} p-3 sm:p-4`}>
        <PageHeader
          title={`${workspaceLabel} — ${isAdminTitle ? "Integration & Security Settings" : "Authorized Management Settings"}`}
          description={`Signed in as ${currentUser.email} · Role-scoped server-authorized controls`}
          icon={<Settings className="w-4 h-4" />}
          actions={
            (canReadSettingsApi || canOpenAdminReports) ? (
              <div className="flex items-center gap-2">
                {canOpenAdminReports && (
                  <button
                    type="button"
                    data-testid="admin-report-export-btn"
                    onClick={() => setReportDialogOpen(true)}
                    className={`h-[44px] md:h-[36px] px-3 rounded-[6px] border text-[12px] font-medium flex items-center gap-1.5 cursor-pointer ${
                      isDark ? "border-[#363636] bg-[#181818] hover:bg-[#222222] text-[#FFFFFF]" : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" /> Export &amp; Share
                  </button>
                )}
                {canReadSettingsApi && (
                  <button
                    onClick={loadSettings}
                    disabled={loading}
                    className={`h-[44px] md:h-[36px] px-3 rounded-[6px] border text-[13px] font-medium flex items-center gap-1.5 cursor-pointer ${
                      isDark ? "border-[#363636] bg-[#181818] hover:bg-[#222222] text-[#FFFFFF]" : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                    }`}
                  >
                    <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> Refresh
                  </button>
                )}
              </div>
            ) : undefined
          }
        />
      </div>

      {/* Navigation Tabs */}
      <div className="w-full min-w-0 max-w-full flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap sm:overflow-visible">
        {(
          [
            { id: "smtp", label: "Mail Integration", icon: Mail },
            { id: "ai", label: "AI Assistant", icon: Sparkles },
            { id: "infra", label: "Database & Cloudinary", icon: Database },
            { id: "integrations", label: "Integrations & Jobs", icon: Cloud },
            { id: "company", label: "Company Profile", icon: Building2 },
            { id: "security", label: "Security & Access", icon: ShieldCheck },
            { id: "roles", label: "Roles & Permissions", icon: Users },
            { id: "org", label: "Departments & Designations", icon: Building2 },
          ] as const
        )
          .filter((tab) => authorizedSections.includes(tab.id))
          .map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveSection(tab.id)}
              className={`h-[31px] px-2.5 rounded-[6px] text-[12px] leading-[16px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer transition-colors border ${
                activeSection === tab.id
                  ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                  : isDark
                  ? "bg-transparent text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818] border-[#363636]"
                  : "bg-transparent text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5] border-[#DADADA]"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. ZOHO MAIL OAUTH ACCOUNTS & RBAC */}
      {activeSection === "smtp" && authorizedSections.includes("smtp") && (
        <div className="space-y-4">
          <AdminMailAccountsSection
            theme={theme}
            oauthFeedback={oauthFeedback}
            onClearOAuthFeedback={onClearOAuthFeedback}
          />
        </div>
      )}

      {/* 2. AI ASSISTANT CONFIGURATION */}
      {activeSection === "ai" && authorizedSections.includes("ai") && (
        <form onSubmit={handleSaveAi} className={`${cardCls} rounded-xl p-4 sm:p-5 space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-zinc-800/60">
            <div>
              <h3 className="text-sm font-semibold">AI Email Assistant Configuration</h3>
              <p className="text-[11px] opacity-70">
                Free-tier provider chain with automatic sensitive data redaction (GSTIN/PAN/IFSC/Bank)
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={ai.enabled}
                onChange={(e) => setAi({ ...ai, enabled: e.target.checked })}
                className="accent-indigo-500"
              />
              AI Assistant Enabled
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold mb-1 opacity-75">Provider Priority</label>
              <select
                value={ai.provider}
                onChange={(e) => setAi({ ...ai, provider: e.target.value })}
                className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
              >
                <option value="auto">Auto (Gemini Free → LanguageTool → Local)</option>
                <option value="gemini">Gemini Free Tier Primary</option>
                <option value="languagetool">LanguageTool Primary</option>
                <option value="local">Local B2B Engine Only (Offline)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 opacity-75">
                Gemini API Key {ai.hasGeminiKey ? "(Stored Encrypted)" : "(Optional Free Tier)"}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={ai.geminiKey}
                onChange={(e) => setAi({ ...ai, geminiKey: e.target.value })}
                placeholder="Paste free-tier Gemini API key"
                className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 opacity-75">Default Writing Tone</label>
              <select
                value={ai.defaultTone}
                onChange={(e) => setAi({ ...ai, defaultTone: e.target.value })}
                className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
              >
                <option value="professional">Professional</option>
                <option value="formal">Formal</option>
                <option value="concise">Concise</option>
                <option value="polite">Polite</option>
                <option value="grammar">Grammar Only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 opacity-75">Daily Quota Per User</label>
              <input
                type="number"
                min={5}
                max={200}
                value={ai.dailyLimit}
                onChange={(e) => setAi({ ...ai, dailyLimit: Number(e.target.value) })}
                className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-5">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={ai.allowExternalAi}
                  onChange={(e) => setAi({ ...ai, allowExternalAi: e.target.checked })}
                />
                Allow External AI APIs (Opt-In)
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={ai.languageToolEnabled}
                  onChange={(e) => setAi({ ...ai, languageToolEnabled: e.target.checked })}
                />
                LanguageTool Fallback
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={ai.localFallbackEnabled}
                  onChange={(e) => setAi({ ...ai, localFallbackEnabled: e.target.checked })}
                />
                Local Engine Fallback
              </label>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-zinc-800/60">
            <button
              type="button"
              onClick={handleTestAi}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-slate-300 hover:bg-slate-100"
              }`}
            >
              Test AI Connection
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-lg text-xs font-medium border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save AI Settings
            </button>
          </div>
        </form>
      )}

      {/* 3. DATABASE & CLOUDINARY STATUS (READ-ONLY) */}
      {activeSection === "infra" && authorizedSections.includes("infra") && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className={`${cardCls} rounded-xl p-5 space-y-2`}>
            <div className="flex items-center gap-2 font-medium text-sm">
              <Database className="w-4 h-4 text-emerald-500" /> Neon PostgreSQL Connection
            </div>
            <p className="text-xs opacity-75">Read-only environment status (credentials never exposed in UI).</p>
            <div className="text-xs space-y-1 pt-2">
              <div>DATABASE_URL: <strong>{infra?.database.configured ? "Configured" : "Not Set"}</strong></div>
              <div>Live Connection: <strong>{infra?.database.connected ? "Connected" : "Unavailable"}</strong></div>
              <div>Transport Security: <strong>{infra?.database.sslMode || "-"}</strong></div>
            </div>
          </div>
          <div className={`${cardCls} rounded-xl p-5 space-y-2`}>
            <div className="flex items-center gap-2 font-medium text-sm">
              <Cloud className="w-4 h-4 text-sky-400" /> Cloudinary Image Storage
            </div>
            <p className="text-xs opacity-75">Read-only environment status (API secrets remain server-side).</p>
            <div className="text-xs space-y-1 pt-2">
              <div>Integration Status: <strong>{infra?.cloudinary.configured ? "Configured" : "Not Set"}</strong></div>
              <div>Cloud Name: <strong>{infra?.cloudinary.cloudName || "-"}</strong></div>
              <div>Target Folder: <strong>{infra?.cloudinary.folder || "new_erp"}</strong></div>
            </div>
          </div>
        </div>
      )}

      {/* 4. COMPANY PROFILES MANAGER */}
      {activeSection === "company" && authorizedSections.includes("company") && (
        <CompanyProfilesManager
          theme={theme}
          onProfilesChanged={onCompanyProfilesChanged}
        />
      )}

      {/* 5. SECURITY & ACCESS */}
      {activeSection === "security" && authorizedSections.includes("security") && (
        <div className="space-y-4">
          <div className={`${cardCls} rounded-xl p-5 space-y-4`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-zinc-800">
                <div className="opacity-65">Password Expiry Policy</div>
                <div className="font-medium mt-1">
                  {infra?.security.enablePasswordExpiry
                    ? `${infra.security.passwordExpiryDays} Days Mandatory`
                    : "Disabled"}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-zinc-800">
                <div className="opacity-65">RBAC Enforcement</div>
                <div className="font-medium mt-1">
                  {infra?.security.enableRbacEnforcement ? "Active (Default-Deny)" : "Disabled"}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-zinc-800">
                <div className="opacity-65">Encryption Key Mode</div>
                <div className="font-medium mt-1">
                  {infra?.security.encryptionKeyExplicit ? "SETTINGS_ENCRYPTION_KEY" : "Derived Server Key"}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-zinc-800">
                <div className="opacity-65">Session Timeout</div>
                <div className="font-medium mt-1">Admin 20m / Staff 15m</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {hasPermission(currentUser, "users.manage") && (
                <button
                  onClick={onOpenUserManagement}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer flex items-center gap-1.5"
                >
                  <Users className="w-4 h-4" /> Manage Users &amp; Role Permissions
                </button>
              )}
              {hasPermission(currentUser, "audit_logs.view") && (
                <button
                  onClick={onOpenAuditLogs}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-zinc-700 hover:bg-zinc-800 cursor-pointer flex items-center gap-1.5"
                >
                  <ScrollText className="w-4 h-4" /> View Security Audit Logs
                </button>
              )}
            </div>
          </div>
          <SecurityCenterSection theme={theme} onOpenUserManagement={onOpenUserManagement} />
          <LazyEnterpriseGovernance isDark={isDark} />
        </div>
      )}

      {activeSection === "integrations" && authorizedSections.includes("integrations") && (
        <LazyIntegrationsSection
          theme={theme}
          canManageSecurity={hasPermission(currentUser, "security.manage")}
          canManageGoogle={hasPermission(currentUser, "calendar.google_admin") || hasPermission(currentUser, "security.manage")}
          canManageMarketing={hasPermission(currentUser, "mail.manage_accounts") || hasPermission(currentUser, "security.manage")}
        />
      )}

      {activeSection === "roles" && authorizedSections.includes("roles") && (
        <AdminRolesAndOrgSection theme={theme} mode="roles" />
      )}

      {activeSection === "org" && authorizedSections.includes("org") && (
        <AdminRolesAndOrgSection theme={theme} mode="departments" />
      )}

      {reportDialogOpen && (
        <LazyReportDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="admin"
          reportOptions={[
            { value: "access_audit_report", label: "Security & Role Access Governance Report" },
            { value: "user_security_inventory", label: "User Security, MFA & Passkey Posture Report" },
          ]}
          defaultReportType="access_audit_report"
          onEmailReport={onEmailReport}
        />
      )}
    </div>
  );
}
