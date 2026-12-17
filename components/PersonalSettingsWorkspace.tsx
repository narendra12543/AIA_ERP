"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BadgeCheck,
  CheckCircle2,
  Clock,
  KeyRound,
  Laptop,
  Link2,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  User as UserIcon,
} from "lucide-react";
import { User } from "../lib/types";
import {
  PERMISSION_GROUPS,
  canAccessMail,
  getAuthorizedModuleSummary,
  getRecordScopeForModule,
  hasPermission,
  resolveEffectivePermissions,
  type ScopedModule,
} from "../lib/permissions";
import { AVEN_SURFACES } from "../lib/design-system";
import { PageHeader } from "./ui/page-header";
import PersonalSecurityPanel from "./PersonalSecurityPanel";
import StepUpVerificationModal from "./StepUpVerificationModal";
import GoogleContactsSyncCard from "./GoogleContactsSyncCard";
import GoogleMeetOrganizerCard from "./GoogleMeetOrganizerCard";
import MobileApplicationsCenter from "./MobileApplicationsCenter";
import AdminMobileDeviceManager from "./AdminMobileDeviceManager";
import {
  loadCallSoundPrefs,
  playCallSound,
  saveCallSoundPrefs,
  stopAllCallSounds,
  unlockCallAudio,
} from "../lib/call-sounds";
import { notify } from "../lib/notify";
import {
  bindLocalDeviceKey,
  generateNonExtractableDeviceKey,
  isWebCryptoDeviceKeySupported,
  removeLocalDeviceKey,
} from "../lib/client-device-key";

export type PersonalSettingsSection =
  | "profile"
  | "security"
  | "devices"
  | "mobile_apps"
  | "mobile_admin"
  | "access"
  | "integrations"
  | "preferences"
  | "activity";

interface PersonalSettingsWorkspaceProps {
  theme: "dark" | "light";
  onToggleTheme: (next: "dark" | "light") => void;
  currentUser: User;
  initialSection?: PersonalSettingsSection;
  onSectionChange?: (section: PersonalSettingsSection) => void;
  onOpenChangePassword: () => void;
  onStatusChange?: () => void;
}

interface PersonalActivityEntry {
  id: string;
  action: string;
  module?: string | null;
  outcome?: string | null;
  created_at: string;
}

interface PersonalSettingsPayload {
  account: {
    id: string;
    email: string;
    name: string;
    role: string;
    employeeId?: string | null;
    department?: string | null;
    designation?: string | null;
    status?: string;
    approvalStatus?: string;
    isPrivileged: boolean;
    mfaEnabled: boolean;
    mfaEnrolledAt?: string | null;
    recoveryCodesRemaining: number;
    passkeyFirstEnabled: boolean;
    passkeyEnrolledAt?: string | null;
    passwordExpiresAt?: string | null;
  } | null;
  stepUpValid: boolean;
  sessions: any[];
  devices: any[];
  activity: PersonalActivityEntry[];
}

function getTabAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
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

const SECTION_ITEMS: Array<{
  id: PersonalSettingsSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}> = [
  {
    id: "profile",
    label: "My Profile",
    shortLabel: "Profile",
    icon: UserIcon,
    description: "Read-only identity, role & organization assignment",
  },
  {
    id: "security",
    label: "Security & Authentication",
    shortLabel: "Security",
    icon: ShieldCheck,
    description: "Passkeys, 2FA authenticator, recovery codes & password",
  },
  {
    id: "devices",
    label: "Devices & Sessions",
    shortLabel: "Devices",
    icon: Laptop,
    description: "Active sessions & registered browser devices",
  },
  {
    id: "mobile_apps",
    label: "Mobile Applications",
    shortLabel: "Mobile Apps",
    icon: Smartphone,
    description: "Private Android APK, iOS PWA installation & access status",
  },
  {
    id: "mobile_admin",
    label: "Mobile App & Device Management",
    shortLabel: "Device Admin",
    icon: Shield,
    description: "Approve downloads, manage devices & enforce security policy",
  },
  {
    id: "access",
    label: "Access & Permissions",
    shortLabel: "Access",
    icon: Lock,
    description: "Read-only effective modules, scopes & mailboxes",
  },
  {
    id: "integrations",
    label: "Connected Integrations",
    shortLabel: "Contacts",
    icon: Link2,
    description: "Personal Google Contacts live sync & directory preferences",
  },
  {
    id: "preferences",
    label: "Preferences",
    shortLabel: "Preferences",
    icon: SlidersHorizontal,
    description: "Workspace theme & personal interface settings",
  },
  {
    id: "activity",
    label: "Account Activity",
    shortLabel: "Activity",
    icon: Activity,
    description: "Self-scoped sign-in & security event history",
  },
];

const SCOPED_MODULE_LABELS: Array<{ key: ScopedModule; label: string }> = [
  { key: "quotations", label: "Quotations & Invoices" },
  { key: "purchase_orders", label: "Purchase Orders" },
  { key: "finance", label: "Finance & Orders" },
  { key: "expenses", label: "Expenses" },
  { key: "employees", label: "Employee Records" },
];

export default function PersonalSettingsWorkspace({
  theme,
  onToggleTheme,
  currentUser,
  initialSection = "profile",
  onSectionChange,
  onOpenChangePassword,
  onStatusChange,
}: PersonalSettingsWorkspaceProps) {
  const isDark = theme === "dark";
  const [activeSection, setActiveSection] = useState<PersonalSettingsSection>(initialSection);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  const handleSelectSection = (sec: PersonalSettingsSection) => {
    setActiveSection(sec);
    onSectionChange?.(sec);
  };

  const [personalData, setPersonalData] = useState<PersonalSettingsPayload | null>(null);
  const [loadingPersonal, setLoadingPersonal] = useState(true);
  const [personalError, setPersonalError] = useState("");
  const [deviceCredInfo, setDeviceCredInfo] = useState<{
    tableReady?: boolean;
    eligible: boolean;
    reason?: string | null;
    currentDeviceApproved: boolean;
    credentials: any[];
  } | null>(null);
  const [deviceCredBusy, setDeviceCredBusy] = useState(false);
  const [deviceStepUpOpen, setDeviceStepUpOpen] = useState(false);

  const loadDeviceCredentialStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/device-credential", { cache: "no-store", headers: getTabAuthHeaders() });
      if (res.ok) {
        setDeviceCredInfo(await res.json());
      }
    } catch {}
  }, []);

  async function enrollApprovedDeviceKey() {
    setDeviceCredBusy(true);
    try {
      const { privateKey, publicKeySpkiB64 } = await generateNonExtractableDeviceKey();
      const res = await fetch("/api/auth/device-credential", {
        method: "POST",
        headers: getTabAuthHeaders(),
        body: JSON.stringify({
          action: "enroll",
          label: `${navigator.platform || "Browser"} Device Key`,
          publicKeySpkiB64,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 403 && json?.code === "STEP_UP_REQUIRED") {
        setDeviceStepUpOpen(true);
        return;
      }
      if (!res.ok || !json?.credential?.id) {
        notify.error(json?.error || "Failed to register device credential.");
        return;
      }
      await bindLocalDeviceKey(json.credential.id, privateKey);
      notify.success("Browser device key enrolled on this approved device.");
      await loadDeviceCredentialStatus();
    } catch (err: any) {
      notify.error(err?.message || "Failed to generate local device key.");
    } finally {
      setDeviceCredBusy(false);
    }
  }

  // Mailboxes (lazy-fetched ONLY when user opens Access & Permissions and holds mail.view)
  const [mailboxes, setMailboxes] = useState<any[]>([]);
  const [loadingMailboxes, setLoadingMailboxes] = useState(false);
  const [mailboxesError, setMailboxesError] = useState("");
  const mailboxesFetchedForUserRef = useRef<string | null>(null);
  const userHasMailAccess = canAccessMail(currentUser);

  // Reset user-scoped state cleanly when authenticated user changes
  useEffect(() => {
    setPersonalData(null);
    setPersonalError("");
    setMailboxes([]);
    setMailboxesError("");
    mailboxesFetchedForUserRef.current = null;
    void loadDeviceCredentialStatus();
  }, [currentUser.id, loadDeviceCredentialStatus]);

  const loadPersonalSettings = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingPersonal(true);
      setPersonalError("");
      try {
        const res = await fetch("/api/auth/personal-security", {
          cache: "no-store",
          signal,
          headers: getTabAuthHeaders(),
        });
        if (signal?.aborted) return;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPersonalError(data?.error || `Unable to load personal settings (HTTP ${res.status}).`);
          return;
        }
        setPersonalData({
          account: data?.account || null,
          stepUpValid: Boolean(data?.stepUpValid),
          sessions: Array.isArray(data?.sessions) ? data.sessions : [],
          devices: Array.isArray(data?.devices) ? data.devices : [],
          activity: Array.isArray(data?.activity) ? data.activity : [],
        });
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setPersonalError("Network error while loading personal account settings.");
        }
      } finally {
        if (!signal?.aborted) setLoadingPersonal(false);
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPersonalSettings(controller.signal);
    return () => controller.abort();
  }, [loadPersonalSettings, currentUser.id]);

  // Lazy-fetch assigned mailboxes only when opening Access & Permissions
  useEffect(() => {
    if (activeSection !== "access" || !userHasMailAccess) return;
    if (mailboxesFetchedForUserRef.current === currentUser.id) return;

    const controller = new AbortController();
    mailboxesFetchedForUserRef.current = currentUser.id;
    setLoadingMailboxes(true);
    setMailboxesError("");

    fetch("/api/mail/accounts", {
      cache: "no-store",
      signal: controller.signal,
      headers: getTabAuthHeaders(),
    })
      .then(async (res) => {
        if (controller.signal.aborted) return;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMailboxesError(data?.error || "Could not inspect assigned mailboxes.");
          return;
        }
        setMailboxes(Array.isArray(data?.mailboxes) ? data.mailboxes : []);
      })
      .catch((err: any) => {
        if (err?.name !== "AbortError") {
          mailboxesFetchedForUserRef.current = null;
          setMailboxesError("Network error loading mailbox assignments.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMailboxes(false);
      });

    return () => controller.abort();
  }, [activeSection, userHasMailAccess, currentUser.id]);

  const effectivePerms = useMemo(() => resolveEffectivePermissions(currentUser), [currentUser]);
  const authorizedModules = useMemo(() => getAuthorizedModuleSummary(currentUser), [currentUser]);
  const permGroupsGranted = useMemo(() => {
    return PERMISSION_GROUPS.map((g) => ({
      category: g.category,
      items: g.items.filter((it) => effectivePerms.has(it.key)),
    })).filter((g) => g.items.length > 0);
  }, [effectivePerms]);

  const cardBg = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.05)]";
  const subCardBg = isDark
    ? "bg-[rgba(24,24,28,0.82)] border border-[#2C2C32]"
    : "bg-[rgba(248,249,252,0.88)] border border-[#E2E4EA]";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const pillCls = isDark
    ? "bg-[rgba(28,28,34,0.86)] border-[#34343C] text-[#E5E5E5]"
    : "bg-[rgba(244,245,248,0.92)] border-[#DCDFE6] text-[#18181B]";

  const account = personalData?.account;
  const initials = (account?.name || currentUser.name || "AV")
    .split(" ")
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div
      data-testid="asettings-workspace"
      className="p-3 sm:p-4 md:p-6 pb-20 sm:pb-8 space-y-5 max-w-[1360px] mx-auto w-full min-w-0 overflow-x-hidden"
    >
      {/* Header */}
      <div className={`${AVEN_SURFACES.card} p-3 sm:p-4`}>
        <PageHeader
          title="aSettings — Personal Account & Security"
          description={`Self-scoped settings for ${currentUser.email} · Strict user isolation active`}
          icon={<Settings className="w-4 h-4" />}
          actions={
            <button
              type="button"
              onClick={() => void loadPersonalSettings()}
              disabled={loadingPersonal}
              className={`h-[38px] md:h-[34px] px-3 rounded-[6px] border text-[12px] font-medium flex items-center gap-1.5 cursor-pointer ${
                isDark
                  ? "border-[#363636] bg-[#181818] hover:bg-[#222222] text-[#FFFFFF]"
                  : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPersonal ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          }
        />
      </div>

      {personalError && (
        <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span>{personalError}</span>
          <button
            type="button"
            onClick={() => void loadPersonalSettings()}
            className="px-2.5 py-1 rounded border border-rose-500/40 font-medium cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Responsive Settings Layout: Horizontal Pills on Mobile/Tablet + Vertical Nav Rail on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside className="lg:col-span-3 min-w-0">
          <nav
            aria-label="Personal Settings Sections"
            className={`${cardBg} rounded-xl p-1.5 flex lg:flex-col gap-1 overflow-x-auto no-scrollbar lg:overflow-visible`}
          >
            {SECTION_ITEMS.filter((sec) =>
              sec.id === "mobile_admin"
                ? hasPermission(currentUser, "security.manage") || hasPermission(currentUser, "users.manage")
                : true
            ).map((sec) => {
              const Icon = sec.icon;
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`asettings-tab-${sec.id}`}
                  onClick={() => handleSelectSection(sec.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 min-h-[38px] rounded-lg text-left text-xs font-medium whitespace-nowrap lg:whitespace-normal shrink-0 lg:w-full transition-colors cursor-pointer ${
                    active
                      ? isDark
                        ? "bg-[#FFFFFF] text-[#080808]"
                        : "bg-[#080808] text-[#FFFFFF]"
                      : isDark
                      ? "text-[#D4D4D8] hover:bg-[#181818]"
                      : "text-[#3F3F46] hover:bg-[#F4F4F5]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{sec.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="lg:col-span-9 min-w-0 space-y-4">
          {/* A. MY PROFILE (READ-ONLY) */}
          {activeSection === "profile" && (
            <div data-testid="asettings-section-profile" className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-5`}>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-full border flex items-center justify-center font-bold text-sm shrink-0 ${
                      isDark ? "bg-[#1A1A1A] border-[#363636] text-[#FFFFFF]" : "bg-[#F4F4F5] border-[#D4D4D8] text-[#080808]"
                    }`}
                  >
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold truncate">{account?.name || currentUser.name}</h2>
                    <p className={`text-xs truncate ${mutedCls}`}>{account?.email || currentUser.email}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${pillCls}`}>
                    {account?.role || currentUser.roleSlug || currentUser.role}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                      isDark
                        ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                        : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
                    }`}
                  >
                    {(account?.status || currentUser.status || "active").toUpperCase()}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {[
                  { label: "Full Name", value: account?.name || currentUser.name },
                  { label: "Registered Work Email", value: account?.email || currentUser.email },
                  { label: "Employee ID", value: account?.employeeId || currentUser.employee_id || "Not assigned" },
                  { label: "Assigned Role", value: account?.role || currentUser.roleSlug || currentUser.role },
                  { label: "Department", value: account?.department || currentUser.department || "Unassigned" },
                  { label: "Designation", value: account?.designation || currentUser.designation || "Standard" },
                  { label: "Account Approval", value: account?.approvalStatus || currentUser.approval_status || "Approved" },
                  {
                    label: "Authentication Mode",
                    value: account?.passkeyFirstEnabled ? "Passkey-First Protected" : "Password + Available MFA",
                  },
                ].map((field) => (
                  <div key={field.label} className={`${subCardBg} rounded-lg p-3 space-y-1`}>
                    <div className={`text-[10px] uppercase tracking-wider font-medium ${mutedCls}`}>{field.label}</div>
                    <div className="text-xs font-semibold break-words">{field.value}</div>
                  </div>
                ))}
              </div>

              <p className={`text-[11px] ${mutedCls}`}>
                Identity, employee ID, role, and department assignments are read-only and managed centrally by authorized administrators.
              </p>
            </div>
          )}

          {/* B. SECURITY & AUTHENTICATION */}
          {activeSection === "security" && (
            <div data-testid="asettings-section-security" className="space-y-4">
              {account && (
                <div className={`${cardBg} rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs`}>
                  <div className={`${subCardBg} rounded-lg p-3`}>
                    <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Passkey-First</div>
                    <div className="font-semibold mt-1">{account.passkeyFirstEnabled ? "Active" : "Not Enabled"}</div>
                  </div>
                  <div className={`${subCardBg} rounded-lg p-3`}>
                    <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Authenticator MFA</div>
                    <div className="font-semibold mt-1">{account.mfaEnabled ? "Protected" : "Not Enrolled"}</div>
                  </div>
                  <div className={`${subCardBg} rounded-lg p-3`}>
                    <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Recovery Codes</div>
                    <div className="font-semibold mt-1">{account.recoveryCodesRemaining} Remaining</div>
                  </div>
                  <div className={`${subCardBg} rounded-lg p-3`}>
                    <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Password Expiry</div>
                    <div className="font-semibold mt-1">
                      {account.passwordExpiresAt
                        ? new Date(account.passwordExpiresAt).toLocaleDateString()
                        : "Policy Standard"}
                    </div>
                  </div>
                </div>
              )}

              <PersonalSecurityPanel
                theme={theme}
                sectionMode="security_only"
                externalData={personalData}
                onExternalReload={() => loadPersonalSettings()}
                onOpenChangePassword={onOpenChangePassword}
                onStatusChange={onStatusChange}
              />

              {/* Approved Browser Cryptographic Device Key (Eligible Non-Admin Passwordless TOTP Fallback) */}
              {deviceCredInfo && (
                <div className={`${cardBg} rounded-xl p-4 space-y-3 text-xs`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold flex items-center gap-2">
                        <Laptop className="w-4 h-4" />
                        <span>Approved Device Key (Passwordless TOTP Fallback)</span>
                      </h3>
                      <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                        {deviceCredInfo.eligible
                          ? "Binds a non-extractable ECDSA P-256 key in this browser to sign in with your Authenticator Code when a Passkey prompt is unavailable."
                          : deviceCredInfo.reason || "Available only for eligible non-privileged accounts on Admin-approved devices."}
                      </p>
                    </div>
                    {deviceCredInfo.eligible && deviceCredInfo.currentDeviceApproved && isWebCryptoDeviceKeySupported() && (
                      <button
                        type="button"
                        disabled={deviceCredBusy}
                        data-testid="enroll-device-cred-btn"
                        onClick={() => void enrollApprovedDeviceKey()}
                        className="h-[30px] px-3 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-50"
                      >
                        {deviceCredBusy ? "Binding..." : "Bind This Approved Device Key"}
                      </button>
                    )}
                  </div>

                  {deviceCredInfo.credentials.length > 0 && (
                    <div className="space-y-1.5">
                      {deviceCredInfo.credentials.map((c) => (
                        <div key={c.id} className={`${subCardBg} rounded-lg px-3 py-2 flex items-center justify-between gap-2`}>
                          <div className="min-w-0">
                            <div className="font-medium truncate">{c.credential_label}</div>
                            <div className={`text-[11px] truncate ${mutedCls}`}>
                              {c.device_name || c.trusted_device_id} · Key #{String(c.key_fingerprint || "").slice(0, 12)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={deviceCredBusy}
                            onClick={async () => {
                              setDeviceCredBusy(true);
                              try {
                                const res = await fetch("/api/auth/device-credential", {
                                  method: "POST",
                                  headers: getTabAuthHeaders(),
                                  body: JSON.stringify({ action: "revoke", credentialId: c.id }),
                                });
                                if (res.ok) {
                                  await removeLocalDeviceKey(c.id);
                                  notify.success("Device key revoked.");
                                  await loadDeviceCredentialStatus();
                                } else {
                                  notify.error("Failed to revoke device key.");
                                }
                              } finally {
                                setDeviceCredBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-[#DADADA] dark:border-[#363636] text-[11px] hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer shrink-0"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* C. DEVICES & SESSIONS */}
          {activeSection === "devices" && (
            <div data-testid="asettings-section-devices" className="space-y-4">
              <div className={`${cardBg} rounded-xl p-3.5 text-xs flex items-center justify-between gap-3`}>
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 shrink-0 opacity-80" />
                  <span className={mutedCls}>
                    Only your own active sessions and registered devices are shown. New unrecognized devices require Administrator approval.
                  </span>
                </div>
              </div>
              <PersonalSecurityPanel
                theme={theme}
                sectionMode="devices_sessions_only"
                externalData={personalData}
                onExternalReload={() => loadPersonalSettings()}
                onStatusChange={onStatusChange}
              />
            </div>
          )}

          {/* D. ACCESS & PERMISSIONS (READ-ONLY) */}
          {activeSection === "access" && (
            <div data-testid="asettings-section-access" className="space-y-4">
              <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                  <div>
                    <h2 className="text-sm font-semibold">Effective Role &amp; Authorized Modules</h2>
                    <p className={`text-xs ${mutedCls}`}>
                      Read-only view resolved by server-side RBAC policy
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${pillCls}`}>
                    Role: {account?.role || currentUser.roleSlug || currentUser.role}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {authorizedModules.map((mod) => (
                    <div key={mod.view} className={`${subCardBg} rounded-lg p-3 space-y-1`}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{mod.label}</span>
                      </div>
                      <p className={`text-[11px] ${mutedCls}`}>{mod.description}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-3`}>
                <h3 className="text-sm font-semibold">Record Visibility Scopes</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  {SCOPED_MODULE_LABELS.map((m) => {
                    const scope = getRecordScopeForModule(currentUser, m.key, "own");
                    return (
                      <div key={m.key} className={`${subCardBg} rounded-lg p-3 flex items-center justify-between gap-2`}>
                        <span className="font-medium">{m.label}</span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${pillCls}`}>
                          {scope}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {userHasMailAccess && (
                <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-3`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold flex items-center gap-2">
                      <Mail className="w-4 h-4" /> Assigned Company Mailboxes
                    </h3>
                    {loadingMailboxes && <span className={`text-[11px] ${mutedCls}`}>Loading...</span>}
                  </div>
                  {mailboxesError ? (
                    <p className="text-xs text-rose-500">{mailboxesError}</p>
                  ) : mailboxes.length === 0 && !loadingMailboxes ? (
                    <p className={`text-xs ${mutedCls}`}>No authorized mailboxes assigned to this account.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {mailboxes.map((mb: any) => (
                        <div key={mb.id || mb.email} className={`${subCardBg} rounded-lg p-3 space-y-1 text-xs`}>
                          <div className="font-semibold truncate">{mb.email}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>{mb.display_name || "Zoho Mailbox"}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-3`}>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <BadgeCheck className="w-4 h-4" /> Effective Permitted Actions ({effectivePerms.size})
                </h3>
                <div className="space-y-3">
                  {permGroupsGranted.map((grp) => (
                    <div key={grp.category} className={`${subCardBg} rounded-lg p-3 space-y-2`}>
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-80">{grp.category}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {grp.items.map((it) => (
                          <span key={it.key} className={`px-2 py-0.5 rounded border text-[11px] font-medium ${pillCls}`}>
                            {it.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* E. PREFERENCES */}
          {activeSection === "preferences" && (
            <div data-testid="asettings-section-preferences" className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-4`}>
              <div className="pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <h2 className="text-sm font-semibold">Workspace Appearance &amp; Interface</h2>
                <p className={`text-xs mt-0.5 ${mutedCls}`}>
                  Uses your existing browser theme preference without altering the fixed login theme.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold">ERP Theme Mode</div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    Switch between Signature Monochrome Light and Dark workspaces
                  </div>
                </div>
                <div className={`inline-flex items-center p-1 rounded-lg border ${pillCls}`}>
                  <button
                    type="button"
                    data-testid="asettings-theme-light"
                    onClick={() => onToggleTheme("light")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      theme === "light"
                        ? "bg-[#080808] text-[#FFFFFF]"
                        : isDark
                        ? "text-[#D4D4D8] hover:text-[#FFFFFF]"
                        : "text-[#525252] hover:text-[#080808]"
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" /> Light
                  </button>
                  <button
                    type="button"
                    data-testid="asettings-theme-dark"
                    onClick={() => onToggleTheme("dark")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      theme === "dark"
                        ? "bg-[#FFFFFF] text-[#080808]"
                        : isDark
                        ? "text-[#D4D4D8] hover:text-[#FFFFFF]"
                        : "text-[#525252] hover:text-[#080808]"
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" /> Dark
                  </button>
                </div>
              </div>

              <div className={`${subCardBg} rounded-lg p-3.5 text-xs space-y-1.5`}>
                <div className="font-semibold">Fixed Session &amp; Workspace Rules</div>
                <p className={`text-[11px] ${mutedCls}`}>
                  Viewing personal settings or changing appearance never extends active session timers. Unsaved document drafts continue auto-saving every 2 minutes before session expiry.
                </p>
              </div>
            </div>
          )}

          {/* E0. CONNECTED PERSONAL INTEGRATIONS (GOOGLE CONTACTS + MEET & CALENDAR) */}
          {activeSection === "integrations" && (
            <div data-testid="asettings-section-integrations" className="space-y-4">
              <GoogleMeetOrganizerCard
                theme={theme}
                erpEmail={currentUser.email}
                onStatusUpdated={onStatusChange}
              />
              <CallAudioPreferencesCard
                theme={theme}
                userId={currentUser.id}
                cardBg={cardBg}
                mutedCls={mutedCls}
              />
              <GoogleContactsSyncCard theme={theme} onDirectoryUpdated={onStatusChange} />
            </div>
          )}

          {/* F. SELF-SCOPED ACCOUNT ACTIVITY */}
          {activeSection === "activity" && (
            <div data-testid="asettings-section-activity" className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <div>
                  <h2 className="text-sm font-semibold">Recent Account Security Activity</h2>
                  <p className={`text-xs mt-0.5 ${mutedCls}`}>
                    Self-scoped sign-in and credential events for {currentUser.email}
                  </p>
                </div>
              </div>

              {loadingPersonal && !personalData ? (
                <p className={`text-xs ${mutedCls}`}>Loading your recent security events...</p>
              ) : (personalData?.activity?.length || 0) === 0 ? (
                <div className={`${subCardBg} rounded-lg p-6 text-center text-xs ${mutedCls}`}>
                  No recent sign-in or credential events recorded for this account.
                </div>
              ) : (
                <div className="space-y-2">
                  {personalData?.activity.map((ev) => (
                    <div
                      key={ev.id}
                      className={`${subCardBg} rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{ev.action.replace(/_/g, " ")}</div>
                        <div className={`text-[11px] flex items-center gap-1.5 mt-0.5 ${mutedCls}`}>
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>{new Date(ev.created_at).toLocaleString()}</span>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                          ev.outcome === "SUCCESS"
                            ? isDark
                              ? "bg-[#111A14] border-[#284231] text-[#A7F3D0]"
                              : "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]"
                            : pillCls
                        }`}
                      >
                        {ev.outcome || "RECORDED"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* G. MOBILE APPLICATIONS (PRIVATE AUTHENTICATED APP CENTER) */}
          {activeSection === "mobile_apps" && (
            <MobileApplicationsCenter
              theme={theme}
              currentUser={currentUser}
              cardBg={cardBg}
              subCardBg={subCardBg}
              mutedCls={mutedCls}
              pillCls={pillCls}
            />
          )}

          {/* H. MOBILE APP & DEVICE MANAGEMENT (AUTHORIZED ADMIN ONLY) */}
          {activeSection === "mobile_admin" &&
            (hasPermission(currentUser, "security.manage") || hasPermission(currentUser, "users.manage")) && (
              <AdminMobileDeviceManager
                theme={theme}
                cardBg={cardBg}
                subCardBg={subCardBg}
                mutedCls={mutedCls}
                pillCls={pillCls}
              />
            )}
        </section>
      </div>

      <StepUpVerificationModal
        open={deviceStepUpOpen}
        theme={theme}
        purpose="sensitive_op"
        title="Verify Identity to Bind Device Key"
        description="Confirm your identity before binding a non-extractable ECDSA P-256 browser key to this Admin-approved device."
        hasVerifiedPasskey={Boolean(personalData?.account?.passkeyFirstEnabled)}
        mfaEnabled={Boolean(personalData?.account?.mfaEnabled)}
        onCancel={() => setDeviceStepUpOpen(false)}
        onVerified={async () => {
          setDeviceStepUpOpen(false);
          await loadPersonalSettings();
          await enrollApprovedDeviceKey();
        }}
      />
    </div>
  );
}

function CallAudioPreferencesCard({
  theme,
  userId,
  cardBg,
  mutedCls,
}: {
  theme: "dark" | "light";
  userId: string;
  cardBg: string;
  mutedCls: string;
}) {
  const [prefs, setPrefs] = useState(() => loadCallSoundPrefs(userId));
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );

  const patchPrefs = (patch: Partial<typeof prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    saveCallSoundPrefs(next, userId);
    if (!next.enabled || next.dnd) stopAllCallSounds();
  };

  return (
    <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-3 text-xs`} data-testid="call-audio-preferences-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Calling Sounds &amp; Ringtone Preferences</h3>
          <p className={`text-[11.5px] mt-0.5 ${mutedCls}`}>
            Customize incoming ringtones, outgoing ringback, Do Not Disturb, and browser notifications for aConnect calls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => patchPrefs({ enabled: !prefs.enabled })}
            className="h-8 px-2.5 rounded-lg border border-black/15 dark:border-white/15 font-medium cursor-pointer"
          >
            {prefs.enabled ? "Sounds On" : "Sounds Off"}
          </button>
          <button
            type="button"
            onClick={() => patchPrefs({ dnd: !prefs.dnd })}
            className={`h-8 px-2.5 rounded-lg border font-medium cursor-pointer ${
              prefs.dnd
                ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                : "border-black/15 dark:border-white/15"
            }`}
          >
            {prefs.dnd ? "DND Active" : "DND Off"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className={mutedCls}>Ringtone &amp; Ringback Volume</span>
            <span className="font-mono">{Math.round(prefs.volume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={prefs.volume}
            onChange={(e) => patchPrefs({ volume: Number(e.target.value) })}
            className="w-full"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
          <button
            type="button"
            onClick={async () => {
              await unlockCallAudio();
              playCallSound("incoming_video", { userId, forceIgnoreDnd: true });
              setTimeout(() => stopAllCallSounds(false), 1800);
            }}
            className="h-8 px-2.5 rounded-lg border border-black/15 dark:border-white/15 font-medium cursor-pointer"
          >
            Test Ringtone
          </button>
          <button
            type="button"
            onClick={async () => {
              await unlockCallAudio();
              playCallSound("outgoing_ringback", { userId, forceIgnoreDnd: true });
              setTimeout(() => stopAllCallSounds(false), 1200);
            }}
            className="h-8 px-2.5 rounded-lg border border-black/15 dark:border-white/15 font-medium cursor-pointer"
          >
            Test Ringback
          </button>
          {notifPerm !== "unsupported" && notifPerm !== "granted" && (
            <button
              type="button"
              onClick={async () => {
                if (typeof window !== "undefined" && "Notification" in window) {
                  const res = await Notification.requestPermission();
                  setNotifPerm(res);
                  if (res === "granted") notify.success("Browser call & meeting notifications enabled.");
                }
              }}
              className={`h-8 px-2.5 rounded-lg border border-black/15 dark:border-white/15 font-medium cursor-pointer ${
                theme === "dark" ? "hover:bg-white/10" : "hover:bg-black/5"
              }`}
            >
              Enable Browser Alerts
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
