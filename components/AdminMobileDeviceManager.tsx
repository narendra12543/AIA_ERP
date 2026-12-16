"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Download,
  Laptop,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
} from "lucide-react";
import { notify } from "../lib/notify";
import StepUpVerificationModal from "./StepUpVerificationModal";

interface AdminMobileDeviceManagerProps {
  theme: "dark" | "light";
  cardBg: string;
  subCardBg: string;
  mutedCls: string;
  pillCls: string;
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

export default function AdminMobileDeviceManager({
  theme,
  cardBg,
  subCardBg,
  mutedCls,
  pillCls,
}: AdminMobileDeviceManagerProps) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [devData, setDevData] = useState<any>(null);
  const [relData, setRelData] = useState<any>(null);
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingRetry, setPendingRetry] = useState<(() => Promise<void>) | null>(null);

  // Direct Download Grant state
  const [grantUserId, setGrantUserId] = useState("");
  const [grantPlatform, setGrantPlatform] = useState<"android" | "ios" | "all">("android");
  const [grantDays, setGrantDays] = useState<string>("90");

  // Policy Form state
  const [maxDevicesInput, setMaxDevicesInput] = useState<string>("5");
  const [minAndroidBuild, setMinAndroidBuild] = useState<string>("1");
  const [minIosBuild, setMinIosBuild] = useState<string>("1");
  const [requireBiometric, setRequireBiometric] = useState(true);
  const [blockRooted, setBlockRooted] = useState(true);

  // Release Publish Form
  const [relPlatform, setRelPlatform] = useState<"android" | "ios">("android");
  const [relVersion, setRelVersion] = useState("1.0.0");
  const [relBuild, setRelBuild] = useState("1");
  const [relStorageProvider, setRelStorageProvider] = useState<
    "supabase_private" | "github_private" | "cloudinary_authenticated" | "local_private"
  >("supabase_private");
  const [relArtifactRef, setRelArtifactRef] = useState("");
  const [relChecksum, setRelChecksum] = useState("");
  const [relNotes, setRelNotes] = useState("");
  const [relFile, setRelFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadPhase, setUploadPhase] = useState<string>("");
  const [uploadError, setUploadError] = useState<string>("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, rRes] = await Promise.all([
        fetch("/api/mobile/devices?view=admin", { cache: "no-store", headers: getTabAuthHeaders() }),
        fetch("/api/mobile/releases?scope=admin", { cache: "no-store", headers: getTabAuthHeaders() }),
      ]);
      if (dRes.ok) {
        const dj = await dRes.json();
        setDevData(dj);
        if (dj.policy) {
          setMaxDevicesInput(dj.policy.max_devices_per_user === null ? "" : String(dj.policy.max_devices_per_user));
          setMinAndroidBuild(String(dj.policy.min_android_build || 1));
          setMinIosBuild(String(dj.policy.min_ios_build || 1));
          setRequireBiometric(dj.policy.require_biometric_lock_native !== false);
          setBlockRooted(dj.policy.block_rooted_devices !== false);
        }
      }
      if (rRes.ok) {
        setRelData(await rRes.json());
      }
    } catch {
      notify.error("Failed to load Mobile & Device Governance panel.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const execAdminCall = async (url: string, body: Record<string, any>, successMsg: string) => {
    const run = async () => {
      setBusy(true);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(body),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === "STEP_UP_REQUIRED") {
          setPendingRetry(() => async () => {
            await execAdminCall(url, body, successMsg);
          });
          setStepUpOpen(true);
          return;
        }
        if (!res.ok) {
          notify.error(json.error || "Action failed.");
          return;
        }
        notify.success(successMsg);
        await loadAll();
      } finally {
        setBusy(false);
      }
    };
    await run();
  };

  const devices: any[] = Array.isArray(devData?.devices) ? devData.devices : [];
  const authorizations: any[] = Array.isArray(relData?.admin?.authorizations) ? relData.admin.authorizations : [];
  const activeEmployees: any[] = Array.isArray(relData?.admin?.activeEmployees) ? relData.admin.activeEmployees : [];
  const releases: any[] = Array.isArray(relData?.releases) ? relData.releases : [];

  const authByUser = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of authorizations) {
      if (!m.has(a.user_id) || a.status === "Approved") {
        m.set(a.user_id, a.status);
      }
    }
    return m;
  }, [authorizations]);

  const filteredDevices = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return devices.filter((d) => {
      if (statusFilter !== "all" && String(d.approval_status) !== statusFilter) return false;
      if (platformFilter !== "all" && String(d.platform || "web") !== platformFilter) return false;
      if (!q) return true;
      return [
        d.user_name,
        d.user_email,
        d.employee_id,
        d.user_role,
        d.dept_name,
        d.device_name,
        d.device_model,
        d.device_manufacturer,
        d.os_version,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [devices, searchQ, statusFilter, platformFilter]);

  return (
    <div data-testid="asettings-section-mobile_admin" className="space-y-4 text-xs">
      {/* Header */}
      <div className={`${cardBg} rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Shield className="w-4 h-4" /> Mobile App &amp; Device Governance
          </h2>
          <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
            Control private installer download permissions, inspect employee devices, suspend/deactivate compromised installations, and enforce policy limits.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="h-[32px] px-3 rounded-[6px] border border-[#DADADA] dark:border-[#363636] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {/* Security Alerts Banner */}
      {(devData?.alerts?.length || 0) > 0 && (
        <div className={`${cardBg} rounded-xl p-3.5 space-y-1.5 border-l-4 border-l-amber-500`}>
          <div className="font-semibold flex items-center gap-1.5 text-amber-600 dark:text-amber-300">
            <ShieldAlert className="w-4 h-4" /> Recent Mobile &amp; Device Security Events
          </div>
          <div className="space-y-1 max-h-28 overflow-y-auto text-[11px]">
            {devData.alerts.slice(0, 5).map((al: any) => (
              <div key={al.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{al.message}</span>
                <span className={`shrink-0 ${mutedCls}`}>{new Date(al.created_at).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configurable Mobile Security Policy */}
      <div className={`${cardBg} rounded-xl p-4 space-y-3`}>
        <h3 className="text-xs font-semibold flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> Enterprise Device &amp; App Policy
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <label className="space-y-1">
            <span className={`block text-[10.5px] ${mutedCls}`}>Max Devices per User (blank = unlimited)</span>
            <input
              type="number"
              min="1"
              max="100"
              value={maxDevicesInput}
              onChange={(e) => setMaxDevicesInput(e.target.value)}
              placeholder="Unlimited"
              className="w-full h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className={`block text-[10.5px] ${mutedCls}`}>Min Android Build #</span>
            <input
              type="number"
              min="1"
              value={minAndroidBuild}
              onChange={(e) => setMinAndroidBuild(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className={`block text-[10.5px] ${mutedCls}`}>Min iOS Build #</span>
            <input
              type="number"
              min="1"
              value={minIosBuild}
              onChange={(e) => setMinIosBuild(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            />
          </label>
          <div className="flex flex-col justify-end gap-1.5">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={requireBiometric} onChange={(e) => setRequireBiometric(e.target.checked)} />
              <span>Require Biometric App Lock</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={blockRooted} onChange={(e) => setBlockRooted(e.target.checked)} />
              <span>Block Rooted / Jailbroken</span>
            </label>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void execAdminCall(
              "/api/mobile/devices",
              {
                action: "update_policy",
                maxDevicesPerUser: maxDevicesInput.trim() === "" ? null : Number(maxDevicesInput),
                minAndroidBuild: Number(minAndroidBuild) || 1,
                minIosBuild: Number(minIosBuild) || 1,
                requireBiometricLockNative: requireBiometric,
                blockRootedDevices: blockRooted,
              },
              "Mobile security policy updated."
            )
          }
          className="h-[32px] px-3.5 rounded-[6px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-xs font-medium cursor-pointer disabled:opacity-50"
        >
          Save Mobile Policy
        </button>
      </div>

      {/* Layer A: Download Authorizations */}
      <div className={`${cardBg} rounded-xl p-4 space-y-3`}>
        <h3 className="text-xs font-semibold flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5" /> Layer A — Application Download Permissions ({authorizations.length})
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={grantUserId}
            onChange={(e) => setGrantUserId(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs min-w-[210px]"
            aria-label="Employee for download permission"
          >
            <option value="">Select Employee to Authorize...</option>
            {activeEmployees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} ({emp.email})
              </option>
            ))}
          </select>
          <select
            value={grantPlatform}
            onChange={(e) => setGrantPlatform(e.target.value as any)}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          >
            <option value="android">Android APK</option>
            <option value="ios">iOS</option>
            <option value="all">All Platforms</option>
          </select>
          <select
            value={grantDays}
            onChange={(e) => setGrantDays(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          >
            <option value="7">Expires in 7 days</option>
            <option value="30">Expires in 30 days</option>
            <option value="90">Expires in 90 days</option>
            <option value="0">No expiry</option>
          </select>
          <button
            type="button"
            disabled={busy || !grantUserId}
            onClick={() =>
              void execAdminCall(
                "/api/mobile/releases",
                {
                  action: "grant_download",
                  userId: grantUserId,
                  platform: grantPlatform,
                  expiresInDays: Number(grantDays) || 0,
                },
                "Download permission authorized."
              )
            }
            className="h-9 px-3 rounded-lg bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> Grant Download Access
          </button>
          {uploadError && relFile && (
            <span className="text-[11px] text-rose-500 font-medium">{uploadError} (click Upload &amp; Publish Binary to retry)</span>
          )}
        </div>
        {uploadProgress !== null && !uploadError && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className={mutedCls}>{uploadPhase || "Uploading…"}</span>
              <span className="font-mono font-semibold">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#080808] dark:bg-white transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5 max-h-60 overflow-y-auto">
          {authorizations.map((a) => (
            <div key={a.id} className={`${subCardBg} rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2`}>
              <div className="min-w-0">
                <div className="font-semibold">
                  {a.name} · {a.email} ({a.employee_id || "No EmpID"})
                </div>
                <div className={`text-[10.5px] ${mutedCls}`}>
                  Platform: <strong>{String(a.platform).toUpperCase()}</strong> · Status: <strong>{a.status}</strong> · Downloads: {a.download_count || 0}
                  {a.request_note ? ` · Note: "${a.request_note}"` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {a.status !== "Approved" && (
                  <button
                    type="button"
                    data-testid={`approve-dl-${a.user_id}`}
                    disabled={busy}
                    onClick={() =>
                      void execAdminCall(
                        "/api/mobile/releases",
                        { action: "grant_download", userId: a.user_id, platform: a.platform, expiresInDays: 90 },
                        `Approved download permission for ${a.name}.`
                      )
                    }
                    className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium cursor-pointer"
                  >
                    Approve Download
                  </button>
                )}
                {a.status === "Approved" && (
                  <button
                    type="button"
                    data-testid={`revoke-dl-${a.user_id}`}
                    disabled={busy}
                    onClick={() =>
                      void execAdminCall(
                        "/api/mobile/releases",
                        { action: "revoke_download", authorizationId: a.id },
                        `Revoked download permission for ${a.name}.`
                      )
                    }
                    className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 text-[11px] font-medium cursor-pointer"
                  >
                    Revoke Access
                  </button>
                )}
              </div>
            </div>
          ))}
          {authorizations.length === 0 && (
            <p className={mutedCls}>No employee download requests or authorizations yet.</p>
          )}
        </div>
      </div>

      {/* Layer B: Employee Multi-Device Registry & Remote Deactivation */}
      <div className={`${cardBg} rounded-xl p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5" /> Layer B — Registered Devices &amp; Active Sessions ({filteredDevices.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-55" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search employee, ID, model..."
                className="h-8 pl-8 pr-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
              />
            </div>
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="h-8 px-2 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            >
              <option value="all">All Platforms</option>
              <option value="android">Android</option>
              <option value="ios">iOS</option>
              <option value="ios_pwa">iOS PWA</option>
              <option value="web">Web Browser</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="Pending Approval">Pending Approval</option>
              <option value="Approved">Approved</option>
              <option value="Suspended">Suspended</option>
              <option value="Deactivated">Deactivated</option>
              <option value="Revoked">Revoked</option>
              <option value="Rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div className="space-y-2 max-h-[420px] overflow-y-auto">
          {filteredDevices.map((d) => {
            const isCurrentAdminDev = devData?.currentDeviceId && d.id === devData.currentDeviceId;
            return (
              <div key={d.id} data-testid={`admin-device-row-${d.id}`} className={`${subCardBg} rounded-lg p-3 space-y-2`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold flex flex-wrap items-center gap-1.5">
                      <span>{d.user_name}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] border ${pillCls}`}>
                        {d.employee_id || "Staff"} · {d.user_role}
                      </span>
                      {d.dept_name && <span className={`text-[10.5px] ${mutedCls}`}>{d.dept_name}</span>}
                      {isCurrentAdminDev && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-semibold">
                          Your Current Session
                        </span>
                      )}
                    </div>
                    <div className={`text-[11px] ${mutedCls}`}>{d.user_email}</div>
                    <div className="text-[11px] font-medium">
                      {d.device_manufacturer ? `${d.device_manufacturer} ` : ""}
                      {d.device_model || d.device_name || d.browser || "Device"} ·{" "}
                      <span className="uppercase">{d.platform || "web"}</span> · {d.os_version || d.os || "OS"} · App{" "}
                      {d.app_version || "Web"} {d.build_number ? `(#${d.build_number})` : ""}
                    </div>
                    <div className={`text-[10.5px] ${mutedCls}`}>
                      Registered {d.first_login_at ? new Date(d.first_login_at).toLocaleString() : "N/A"} · Active sessions:{" "}
                      <strong>{d.active_session_count || 0}</strong> · Download permission:{" "}
                      <strong>{authByUser.get(d.user_id) || "None"}</strong>
                      {d.risk_flags?.rootDetected ? " · ⚠️ Root/Integrity Flag" : ""}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${
                      d.approval_status === "Approved"
                        ? "border-emerald-500/35 text-emerald-600 dark:text-emerald-300"
                        : d.approval_status === "Pending Approval"
                        ? "border-amber-500/35 text-amber-600 dark:text-amber-300"
                        : "border-rose-500/35 text-rose-500"
                    }`}
                  >
                    {d.approval_status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {(d.approval_status === "Pending Approval" || d.approval_status === "Rejected") && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void execAdminCall("/api/mobile/devices", { action: "approve_device", deviceId: d.id }, "Device approved.")
                      }
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" /> Approve
                    </button>
                  )}
                  {d.approval_status === "Pending Approval" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void execAdminCall("/api/mobile/devices", { action: "reject_device", deviceId: d.id }, "Device rejected.")
                      }
                      className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 text-[11px] font-medium cursor-pointer"
                    >
                      Reject
                    </button>
                  )}
                  {d.approval_status === "Approved" && !isCurrentAdminDev && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void execAdminCall("/api/mobile/devices", { action: "suspend_device", deviceId: d.id }, "Device suspended & sessions revoked.")
                        }
                        className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-300 text-[11px] font-medium cursor-pointer"
                      >
                        Suspend
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void execAdminCall("/api/mobile/devices", { action: "deactivate_device", deviceId: d.id }, "Device remotely deactivated & sessions wiped.")
                        }
                        className="px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Ban className="w-3 h-3" /> Deactivate Device
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void execAdminCall("/api/mobile/devices", { action: "force_logout_device", deviceId: d.id }, "Device forced logged out.")
                        }
                        className="px-2.5 py-1 rounded border border-[#DADADA] dark:border-[#363636] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <LogOut className="w-3 h-3" /> Force Logout
                      </button>
                    </>
                  )}
                  {["Suspended", "Deactivated", "Revoked", "Blocked"].includes(String(d.approval_status)) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void execAdminCall("/api/mobile/devices", { action: "reactivate_device", deviceId: d.id }, "Device reactivated cleanly.")
                      }
                      className="px-2.5 py-1 rounded bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                    >
                      Reactivate Device
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {filteredDevices.length === 0 && <p className={mutedCls}>No matching device records.</p>}
        </div>
      </div>

      {/* Private Release Metadata Publishing */}
      <div className={`${cardBg} rounded-xl p-4 space-y-3`}>
        <h3 className="text-xs font-semibold flex items-center gap-1.5">
          <Upload className="w-3.5 h-3.5" /> Publish Private App Release Metadata
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={relPlatform}
            onChange={(e) => setRelPlatform(e.target.value as any)}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          >
            <option value="android">Android</option>
            <option value="ios">iOS</option>
          </select>
          <input
            type="text"
            value={relVersion}
            onChange={(e) => setRelVersion(e.target.value)}
            placeholder="Version e.g. 1.0.0"
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          />
          <input
            type="number"
            value={relBuild}
            onChange={(e) => setRelBuild(e.target.value)}
            placeholder="Build # e.g. 1"
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          />
          <select
            value={relStorageProvider}
            onChange={(e) => {
              setRelStorageProvider(e.target.value as any);
              setUploadError("");
              setUploadProgress(null);
            }}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          >
            <option value="supabase_private">Supabase Private Storage (Direct Signed Upload, &lt;=50 MB)</option>
            <option value="github_private">Private GitHub Release Asset (Signed 302)</option>
            <option value="cloudinary_authenticated">Cloudinary Authenticated Raw Asset (Non-APK)</option>
            <option value="local_private">Private Server Vault (Non-Public FS)</option>
          </select>
          <input
            type="text"
            value={relArtifactRef}
            onChange={(e) => setRelArtifactRef(e.target.value)}
            placeholder={
              relStorageProvider === "supabase_private"
                ? "Auto-generated versioned path on binary upload (or verified object path)"
                : "Asset API URL / Cloudinary Public ID / Filename"
            }
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs sm:col-span-2"
          />
          <input
            type="text"
            value={relChecksum}
            onChange={(e) => setRelChecksum(e.target.value)}
            placeholder="APK SHA-256 Checksum"
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          />
          <input
            type="text"
            value={relNotes}
            onChange={(e) => setRelNotes(e.target.value)}
            placeholder="Release notes..."
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs sm:col-span-2"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {relStorageProvider !== "github_private" && (
            <label className="h-[32px] px-3 rounded-[6px] border border-[#DADADA] dark:border-[#363636] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
              <Upload className="w-3.5 h-3.5" />
              {relFile
                ? `Selected: ${relFile.name} (${(relFile.size / 1048576).toFixed(2)} MB)`
                : relStorageProvider === "supabase_private"
                ? "Attach Signed APK / IPA Binary (<=50 MB)"
                : "Attach Signed Binary"}
              <input
                type="file"
                accept=".apk,.ipa"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setRelFile(f);
                  setUploadError("");
                  setUploadProgress(null);
                  setUploadPhase("");
                  e.target.value = "";
                }}
              />
            </label>
          )}
          <button
            type="button"
            disabled={busy || !relVersion.trim()}
            onClick={async () => {
              setUploadError("");
              if (relFile && relStorageProvider === "supabase_private") {
                const directSupabaseUpload = async (skipLocalStepCheck = false) => {
                  if (!skipLocalStepCheck && devData && devData.stepUpValid === false) {
                    setPendingRetry(() => () => directSupabaseUpload(true));
                    setStepUpOpen(true);
                    return;
                  }
                  setBusy(true);
                  setUploadError("");
                  setUploadProgress(2);
                  setUploadPhase("Computing binary SHA-256 checksum…");
                  try {
                    if (relFile.size > 50 * 1024 * 1024) {
                      setUploadError("Binary exceeds 50 MB Supabase private bucket limit.");
                      return;
                    }
                    const buf = await relFile.arrayBuffer();
                    const hashBuf = await crypto.subtle.digest("SHA-256", buf);
                    const shaHex = Array.from(new Uint8Array(hashBuf))
                      .map((b) => b.toString(16).padStart(2, "0"))
                      .join("");

                    setUploadProgress(8);
                    setUploadPhase("Authorizing signed private upload…");
                    const signRes = await fetch("/api/mobile/releases", {
                      method: "POST",
                      headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                      body: JSON.stringify({
                        action: "sign_supabase_upload",
                        platform: relPlatform,
                        versionName: relVersion.trim(),
                        buildNumber: Number(relBuild) || 1,
                      }),
                    });
                    const signJson = await signRes.json().catch(() => ({}));
                    if (signRes.status === 401) {
                      setUploadError(signJson.error || "Session expired — please sign in again.");
                      notify.error(signJson.error || "Session expired.");
                      return;
                    }
                    if (signRes.status === 403 && signJson.code === "STEP_UP_REQUIRED") {
                      setUploadPhase("");
                      setUploadProgress(null);
                      setPendingRetry(() => () => directSupabaseUpload(true));
                      setStepUpOpen(true);
                      return;
                    }
                    if (!signRes.ok || !signJson.uploadUrl || !signJson.objectPath) {
                      const msg = signJson.error || `Storage upload authorization failed (HTTP ${signRes.status}).`;
                      setUploadError(msg);
                      notify.error(msg);
                      return;
                    }

                    setUploadPhase("Uploading binary directly to private Supabase vault…");
                    await new Promise<void>((resolve, reject) => {
                      const xhr = new XMLHttpRequest();
                      xhr.open("PUT", String(signJson.uploadUrl), true);
                      xhr.setRequestHeader(
                        "Content-Type",
                        relPlatform === "android" ? "application/vnd.android.package-archive" : "application/octet-stream"
                      );
                      xhr.upload.onprogress = (ev) => {
                        if (ev.lengthComputable && ev.total > 0) {
                          const pct = Math.min(92, Math.max(10, Math.round(10 + (ev.loaded / ev.total) * 82)));
                          setUploadProgress(pct);
                        }
                      };
                      xhr.onload = () => {
                        if (xhr.status >= 200 && xhr.status < 300) {
                          resolve();
                        } else {
                          let detail = "";
                          try {
                            const j = JSON.parse(xhr.responseText || "{}");
                            detail = j.message || j.error || "";
                          } catch {}
                          reject(new Error(`Private storage upload failed (HTTP ${xhr.status}${detail ? `: ${detail}` : ""}).`));
                        }
                      };
                      xhr.onerror = () => reject(new Error("Network error during direct Supabase upload."));
                      xhr.ontimeout = () => reject(new Error("Timed out uploading binary to Supabase."));
                      xhr.send(relFile);
                    });

                    setUploadProgress(95);
                    setUploadPhase("Verifying server SHA-256 & APK signature before publishing…");
                    const pubRes = await fetch("/api/mobile/releases", {
                      method: "POST",
                      headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                      body: JSON.stringify({
                        action: "register_release",
                        platform: relPlatform,
                        versionName: relVersion.trim(),
                        buildNumber: Number(relBuild) || 1,
                        storageProvider: "supabase_private",
                        artifactRef: String(signJson.objectPath),
                        checksumSha256: shaHex,
                        fileSizeBytes: relFile.size,
                        releaseNotes: relNotes.trim(),
                      }),
                    });
                    const pubJson = await pubRes.json().catch(() => ({}));
                    if (pubRes.status === 403 && pubJson.code === "STEP_UP_REQUIRED") {
                      setPendingRetry(() => async () => {
                        await execAdminCall(
                          "/api/mobile/releases",
                          {
                            action: "register_release",
                            platform: relPlatform,
                            versionName: relVersion.trim(),
                            buildNumber: Number(relBuild) || 1,
                            storageProvider: "supabase_private",
                            artifactRef: String(signJson.objectPath),
                            checksumSha256: shaHex,
                            fileSizeBytes: relFile.size,
                            releaseNotes: relNotes.trim(),
                          },
                          "Signed binary verified and published via Supabase Private Storage."
                        );
                      });
                      setStepUpOpen(true);
                      return;
                    }
                    if (!pubRes.ok) {
                      const errMsg = pubJson.error || `Release verification failed (HTTP ${pubRes.status}).`;
                      setUploadError(errMsg);
                      notify.error(errMsg);
                      return;
                    }

                    setUploadProgress(100);
                    setUploadPhase("Published and checksum-verified.");
                    setRelFile(null);
                    setRelChecksum("");
                    notify.success("Signed APK uploaded directly to Supabase Private Storage & published.");
                    await loadAll();
                  } catch (err: any) {
                    const msg = err?.message || "Direct Supabase upload failed.";
                    setUploadError(msg);
                    notify.error(msg);
                  } finally {
                    setBusy(false);
                  }
                };
                await directSupabaseUpload();
                return;
              }
              if (relFile && relStorageProvider === "cloudinary_authenticated") {
                const directCloudinaryUpload = async () => {
                  setBusy(true);
                  try {
                    // Compute exact SHA-256 checksum locally before uploading directly to Cloudinary
                    const buf = await relFile.arrayBuffer();
                    const hashBuf = await crypto.subtle.digest("SHA-256", buf);
                    const shaHex = Array.from(new Uint8Array(hashBuf))
                      .map((b) => b.toString(16).padStart(2, "0"))
                      .join("");

                    const signRes = await fetch("/api/mobile/releases", {
                      method: "POST",
                      headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                      body: JSON.stringify({
                        action: "sign_cloudinary_upload",
                        platform: relPlatform,
                        buildNumber: Number(relBuild) || 1,
                      }),
                    });
                    const signJson = await signRes.json().catch(() => ({}));
                    if (signRes.status === 403 && signJson.code === "STEP_UP_REQUIRED") {
                      setPendingRetry(() => directCloudinaryUpload);
                      setStepUpOpen(true);
                      return;
                    }
                    if (!signRes.ok) {
                      notify.error(signJson.error || "Could not sign direct Cloudinary upload.");
                      return;
                    }

                    const cfd = new FormData();
                    cfd.append("file", relFile);
                    cfd.append("api_key", String(signJson.apiKey));
                    cfd.append("timestamp", String(signJson.timestamp));
                    cfd.append("signature", String(signJson.signature));
                    cfd.append("public_id", String(signJson.publicId));
                    cfd.append("type", String(signJson.type));
                    cfd.append("overwrite", "true");

                    const cloudResp = await fetch(String(signJson.uploadUrl), { method: "POST", body: cfd });
                    if (!cloudResp.ok) {
                      notify.error(`Direct Cloudinary upload failed (HTTP ${cloudResp.status}).`);
                      return;
                    }

                    await execAdminCall(
                      "/api/mobile/releases",
                      {
                        action: "register_release",
                        platform: relPlatform,
                        versionName: relVersion.trim(),
                        buildNumber: Number(relBuild) || 1,
                        storageProvider: "cloudinary_authenticated",
                        artifactRef: String(signJson.publicId),
                        checksumSha256: shaHex,
                        fileSizeBytes: relFile.size,
                        releaseNotes: relNotes.trim(),
                      },
                      "Signed APK uploaded directly to authenticated Cloudinary vault and published."
                    );
                    setRelFile(null);
                  } finally {
                    setBusy(false);
                  }
                };
                await directCloudinaryUpload();
                return;
              }
              if (relFile && relStorageProvider === "local_private") {
                const uploadFileRelease = async () => {
                  setBusy(true);
                  try {
                    const fd = new FormData();
                    fd.append("file", relFile);
                    fd.append("platform", relPlatform);
                    fd.append("versionName", relVersion.trim());
                    fd.append("buildNumber", String(Number(relBuild) || 1));
                    fd.append("storageProvider", relStorageProvider);
                    fd.append("releaseNotes", relNotes.trim());
                    const res = await fetch("/api/mobile/releases", {
                      method: "POST",
                      headers: getTabAuthHeaders(),
                      body: fd,
                    });
                    const json = await res.json().catch(() => ({}));
                    if (res.status === 403 && json.code === "STEP_UP_REQUIRED") {
                      setPendingRetry(() => uploadFileRelease);
                      setStepUpOpen(true);
                      return;
                    }
                    if (!res.ok) {
                      notify.error(json.error || "Binary upload failed.");
                      return;
                    }
                    setRelFile(null);
                    notify.success(`Uploaded & published via ${json.storageProvider || relStorageProvider}.`);
                    await loadAll();
                  } finally {
                    setBusy(false);
                  }
                };
                await uploadFileRelease();
                return;
              }
              await execAdminCall(
                "/api/mobile/releases",
                {
                  action: "register_release",
                  platform: relPlatform,
                  versionName: relVersion.trim(),
                  buildNumber: Number(relBuild) || 1,
                  storageProvider: relStorageProvider,
                  artifactRef: relArtifactRef.trim(),
                  checksumSha256: relChecksum.trim(),
                  releaseNotes: relNotes.trim(),
                },
                "Private mobile release published."
              );
            }}
            className="h-[32px] px-3.5 rounded-[6px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {relFile && relStorageProvider !== "github_private" ? "Upload & Publish Binary" : "Publish Release Entry"}
          </button>
          {uploadError && relFile && (
            <span className="text-[11px] text-rose-500 font-medium">{uploadError} (click Upload &amp; Publish Binary to retry)</span>
          )}
        </div>
        {uploadProgress !== null && !uploadError && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className={mutedCls}>{uploadPhase || "Uploading…"}</span>
              <span className="font-mono font-semibold">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#080808] dark:bg-white transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {releases.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-black/10 dark:border-white/10">
            {releases.map((r) => (
              <div key={r.id} className={`${subCardBg} rounded-lg p-2.5 flex items-center justify-between gap-2`}>
                <div className="min-w-0">
                  <div className="font-semibold">
                    {String(r.platform).toUpperCase()} v{r.version_name} (#{r.build_number}) · {r.status}
                  </div>
                  <div className={`text-[10.5px] truncate ${mutedCls}`}>
                    {r.storage_provider} · SHA256: {r.checksum_sha256 ? `${String(r.checksum_sha256).slice(0, 16)}…` : "N/A"}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void execAdminCall(
                      "/api/mobile/releases",
                      { action: r.status === "active" ? "withdraw_release" : "reactivate_release", releaseId: r.id },
                      r.status === "active" ? "Release withdrawn." : "Release reactivated."
                    )
                  }
                  className="px-2.5 py-1 rounded border border-[#DADADA] dark:border-[#363636] text-[11px] cursor-pointer shrink-0"
                >
                  {r.status === "active" ? "Withdraw Release" : "Reactivate"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <StepUpVerificationModal
        open={stepUpOpen}
        onCancel={() => {
          setStepUpOpen(false);
          setPendingRetry(null);
        }}
        purpose="security_admin"
        title="Verify Identity for Mobile Governance Action"
        description="Strong verification is required before changing mobile policies, download permissions, or deactivating employee devices."
        theme={theme}
        onVerified={() => {
          setStepUpOpen(false);
          setDevData((prev: any) => (prev ? { ...prev, stepUpValid: true } : prev));
          if (pendingRetry) {
            const fn = pendingRetry;
            setPendingRetry(null);
            void fn();
          }
        }}
      />
    </div>
  );
}
