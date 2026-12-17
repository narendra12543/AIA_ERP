"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Info,
  Laptop,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AvenGrowthEmblem } from "./SidebarGroupedNav";
import {
  detectWebPushEnvironment,
  registerFirebaseWebPushToken,
  type WebPushSupportState,
} from "../lib/firebase-web";
import type { User } from "../lib/types";

interface MobileApplicationsCenterProps {
  theme: "dark" | "light";
  currentUser: User;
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

function formatBytes(n?: number): string {
  const v = Number(n || 0);
  if (!v) return "N/A";
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

export default function MobileApplicationsCenter({
  theme,
  currentUser,
  cardBg,
  subCardBg,
  mutedCls,
  pillCls,
}: MobileApplicationsCenterProps) {
  const isDark = theme === "dark";
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<any>(null);
  const [requestPlatform, setRequestPlatform] = useState<"android" | "ios" | "all">("android");
  const [requestNote, setRequestNote] = useState("");
  const [copiedSha, setCopiedSha] = useState<string | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [pushEnv, setPushEnv] = useState<WebPushSupportState | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);

  useEffect(() => {
    void detectWebPushEnvironment().then(setPushEnv).catch(() => {});
  }, []);

  const loadCenter = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/mobile/releases?scope=self", {
        cache: "no-store",
        headers: getTabAuthHeaders(),
      });
      if (res.ok) {
        setData(await res.json());
      } else {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Unable to load Mobile Applications Center.");
      }
    } catch {
      notify.error("Network error loading Mobile Applications Center.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/mobile/releases", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          action: "request_access",
          platform: requestPlatform,
          requestNote,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(json.error || "Could not submit mobile access request.");
        return;
      }
      notify.success(json.message || "Mobile download request submitted for Administrator approval.");
      setRequestNote("");
      await loadCenter();
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizedDownload = async (release: any) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/mobile/releases/${encodeURIComponent(release.id)}/download`, {
        method: "GET",
        cache: "no-store",
        headers: getTabAuthHeaders(),
      });
      if (res.redirected && res.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
        notify.success(`Authorized ${release.platform} ${release.version_name} download started.`);
        await loadCenter();
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Download rejected by server authorization policy.");
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `aven360-${release.platform}-${release.version_name}.${release.platform === "android" ? "apk" : "ipa"}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      notify.success(`AVEN360 ${release.version_name} download complete.`);
      await loadCenter();
    } catch {
      notify.error("Failed to download authorized package.");
    } finally {
      setBusy(false);
    }
  };

  const handleInstallPwa = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice.catch(() => null);
      setDeferredPrompt(null);
      if (choice?.outcome === "accepted") {
        notify.success("AVEN360 web app installation started.");
      }
      return;
    }
    setShowIosGuide((v) => !v);
  };

  const releases: any[] = Array.isArray(data?.releases) ? data.releases : [];
  const androidRelease = releases.find((r) => r.platform === "android" && r.is_latest) || releases.find((r) => r.platform === "android");
  const iosRelease = releases.find((r) => r.platform === "ios" && r.is_latest) || releases.find((r) => r.platform === "ios");
  const myAuths: any[] = Array.isArray(data?.myAuthorizations) ? data.myAuthorizations : [];
  const myDevices: any[] = Array.isArray(data?.myDevices) ? data.myDevices : [];
  const myDownloads: any[] = Array.isArray(data?.myDownloads) ? data.myDownloads : [];
  const policy = data?.policy || {};

  const getAuthForPlatform = (plat: "android" | "ios") =>
    myAuths.find((a) => a.platform === plat) || myAuths.find((a) => a.platform === "all") || null;

  const androidAuth = getAuthForPlatform("android");
  const iosAuth = getAuthForPlatform("ios");
  const latestDevice = myDevices[0] || null;
  const approvedDeviceCount = myDevices.filter((d) => d.approval_status === "Approved").length;
  const pushPermissionLabel = pushEnv
    ? pushEnv.permission === "granted"
      ? "Active"
      : pushEnv.permission === "denied"
      ? "Blocked in Browser"
      : pushEnv.reasonCode === "IOS_ADD_TO_HOME_SCREEN_REQUIRED"
      ? "Add to Home Screen First"
      : "Not Enabled"
    : "Checking";

  return (
    <div data-testid="asettings-section-mobile_apps" className="space-y-4 text-xs">
      {/* Header Overview */}
      <div className={`${cardBg} rounded-xl p-4 sm:p-5 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AvenGrowthEmblem isDark={isDark} />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <span>Mobile Applications</span>
                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${pillCls}`}>
                  Signed-In Access
                </span>
              </h2>
              <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                Install AVEN360 on Android or iPhone/iPad for {currentUser.email}. Uses your same AVEN360 login, permissions, mail, meetings and alerts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadCenter()}
            disabled={loading}
            className="h-[32px] px-3 rounded-[6px] border border-[#DADADA] dark:border-[#363636] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Independent 4-Dimension Status Strip (Eliminates Contradictory Status Messages) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className={`${subCardBg} rounded-lg p-2.5`}>
            <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Download Permission</div>
            <div className="text-[12px] font-semibold mt-0.5">{androidAuth?.status || "Approval Required"}</div>
          </div>
          <div className={`${subCardBg} rounded-lg p-2.5`}>
            <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Device Approval</div>
            <div className="text-[12px] font-semibold mt-0.5">
              {approvedDeviceCount > 0 ? `Approved (${approvedDeviceCount})` : latestDevice?.approval_status || "Pending Sign-In"}
            </div>
          </div>
          <div className={`${subCardBg} rounded-lg p-2.5`}>
            <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>App Installation</div>
            <div className="text-[12px] font-semibold mt-0.5">
              {androidRelease ? `v${androidRelease.version_name} Ready` : "Pending Release"}
            </div>
          </div>
          <div className={`${subCardBg} rounded-lg p-2.5`}>
            <div className={`text-[10px] uppercase tracking-wider ${mutedCls}`}>Push Notifications</div>
            <div className="text-[12px] font-semibold mt-0.5">{pushPermissionLabel}</div>
          </div>
        </div>
      </div>

      {/* Platform Distribution Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Android Private APK */}
        {androidAuth?.status === "Approved" && androidRelease ? (
          <div data-testid="mobile-download-android-section" className={`${cardBg} rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4`}>
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg border border-black/10 dark:border-white/15 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold">AVEN360 for Android</h3>
                    <p className={`text-[11px] ${mutedCls}`}>
                      {`v${androidRelease.version_name} (Build #${androidRelease.build_number}) · ${formatBytes(androidRelease.file_size_bytes)}`}
                    </p>
                  </div>
                </div>
                <span
                  data-testid="mobile-android-auth-badge"
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-300"
                >
                  Approved
                </span>
              </div>

              <div className={`${subCardBg} rounded-lg p-3 space-y-1.5 text-[11px]`}>
                <div className="flex items-center justify-between gap-2">
                  <span className={mutedCls}>SHA-256 Checksum</span>
                  {androidRelease.checksum_sha256 ? (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(androidRelease.checksum_sha256);
                        setCopiedSha(androidRelease.id);
                        setTimeout(() => setCopiedSha(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 font-mono text-[10px] hover:underline cursor-pointer"
                    >
                      {copiedSha === androidRelease.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {String(androidRelease.checksum_sha256).slice(0, 16)}…
                    </button>
                  ) : (
                    <span>Pending build metadata</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className={mutedCls}>Minimum Supported Build</span>
                  <span className="font-medium">v{androidRelease.min_supported_version} (#{androidRelease.min_supported_build})</span>
                </div>
                {androidRelease.release_notes && (
                  <p className={`pt-1 border-t border-black/10 dark:border-white/10 ${mutedCls}`}>
                    {androidRelease.release_notes}
                  </p>
                )}
              </div>

              <div className={`text-[11px] space-y-1 ${mutedCls}`}>
                <div className="font-medium text-[#080808] dark:text-white">How to Install on Android:</div>
                <ol className="list-decimal pl-4 space-y-0.5">
                  <li>Tap <strong>Download Authorized APK</strong> below and open the downloaded file.</li>
                  <li>Allow installation from your browser if prompted, then tap <strong>Install</strong>.</li>
                  <li>Sign in with your AVEN360 work email — once approved, notifications and files work automatically.</li>
                </ol>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                data-testid="mobile-download-android-btn"
                disabled={busy}
                onClick={() => void handleAuthorizedDownload(androidRelease)}
                className="h-[34px] px-3.5 rounded-[7px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Download Authorized APK
              </button>
              {androidAuth?.expires_at && (
                <span className={`text-[10.5px] ${mutedCls}`}>
                  Expires {new Date(androidAuth.expires_at).toLocaleDateString()}
                </span>
              )}
            </div>
          </div>
        ) : androidAuth?.status === "Approved" && !androidRelease ? (
          <div data-testid="mobile-android-access-locked" className={`${cardBg} rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3`}>
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg border border-black/10 dark:border-white/15 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold">Android Access Approved — Installer Pending</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Download Permission: Approved · Release Status: No Android APK published yet
                  </p>
                </div>
              </div>
              <p className={`text-[11px] ${mutedCls}`}>
                Your account is already authorized to download the Android app. Once your administrator publishes the next release APK, the download button will appear here automatically.
              </p>
            </div>
          </div>
        ) : (
          <div data-testid="mobile-android-access-locked" className={`${cardBg} rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3`}>
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg border border-black/10 dark:border-white/15 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold">Android Download Approval Required</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Download Permission: {androidAuth?.status || "Not Requested"}
                  </p>
                </div>
              </div>
              <p className={`text-[11px] ${mutedCls}`}>
                Submit a request below to unlock the AVEN360 Android app installer. Up to {policy.max_devices_per_user ?? "Unlimited"} approved devices are permitted per account.
              </p>
            </div>
          </div>
        )}

        {/* iOS Free PWA + Native iOS Source Architecture */}
        <div className={`${cardBg} rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4`}>
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg border border-black/10 dark:border-white/15 flex items-center justify-center shrink-0">
                  <Tablet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold">AVEN360 for iPhone &amp; iPad</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Free Installable iOS PWA + Native Xcode/Capacitor Source
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-300">
                iOS PWA Ready (₹0)
              </span>
            </div>

            <div className={`${subCardBg} rounded-lg p-3 space-y-1.5 text-[11px]`}>
              <div className="font-semibold">Install on iPhone &amp; iPad (Free Web App)</div>
              <ol className={`list-decimal pl-4 space-y-0.5 ${mutedCls}`}>
                <li>Open <strong>https://aven360.avenautomation.in</strong> in <strong>Safari</strong> and sign in.</li>
                <li>Tap <strong>Share</strong> at the bottom of Safari, then choose <strong>Add to Home Screen</strong>.</li>
                <li>Open the AVEN360 icon from your Home Screen and tap <strong>Enable Push Alerts</strong> below.</li>
              </ol>
            </div>

            {showIosGuide && (
              <div className={`${subCardBg} rounded-lg p-3 space-y-1.5 text-[11px] border-l-2 border-l-[#080808] dark:border-l-white`}>
                <div className="font-semibold">Install AVEN360 on iPhone / iPad (Safari):</div>
                <ol className={`list-decimal pl-4 space-y-0.5 ${mutedCls}`}>
                  <li>Open <strong>https://aven360.avenautomation.in</strong> in <strong>Safari</strong> and sign in with your official AVEN360 credentials.</li>
                  <li>Tap Safari&apos;s <strong>Share</strong> icon (square with upward arrow).</li>
                  <li>Scroll down and tap <strong>Add to Home Screen → Add</strong>.</li>
                  <li>Launch the AVEN360 Home Screen app — Admin will approve your new device under <em>Mobile App &amp; Device Management</em>.</li>
                </ol>
              </div>
            )}

            {iosRelease && (
              <div className={`${subCardBg} rounded-lg p-2.5 flex items-center justify-between text-[11px]`}>
                <span>Signed iOS Release (if enterprise/Xcode signed): v{iosRelease.version_name} (#{iosRelease.build_number})</span>
                {iosAuth?.status === "Approved" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAuthorizedDownload(iosRelease)}
                    className="px-2.5 py-1 rounded bg-[#080808] dark:bg-white text-white dark:text-[#080808] font-medium cursor-pointer"
                  >
                    Download IPA
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              data-testid="mobile-install-pwa-btn"
              onClick={() => void handleInstallPwa()}
              className="h-[34px] px-3.5 rounded-[7px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {deferredPrompt ? "Install App Now" : showIosGuide ? "Hide iPhone Setup Steps" : "iPhone / iPad PWA Install Guide"}
            </button>
            {pushEnv && pushEnv.reasonCode !== "NATIVE_SHELL" && (
              <button
                type="button"
                data-testid="mobile-enable-web-push-btn"
                disabled={enablingPush || !pushEnv.supported || pushEnv.reasonCode === "PERMISSION_DENIED"}
                onClick={async () => {
                  setEnablingPush(true);
                  try {
                    const headers = getTabAuthHeaders();
                    const res = await registerFirebaseWebPushToken({
                      tabToken: headers["x-tab-session"],
                      interactive: true,
                    });
                    setPushEnv(await detectWebPushEnvironment());
                    if (res.subscribed) {
                      notify.success("Push alerts enabled for this device.");
                    } else {
                      notify.warning(res.reason || "Could not enable push alerts.");
                    }
                  } finally {
                    setEnablingPush(false);
                  }
                }}
                className="h-[34px] px-3.5 rounded-[7px] border border-[#DADADA] dark:border-[#363636] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
              >
                <Bell className="w-3.5 h-3.5" />
                {enablingPush
                  ? "Enabling…"
                  : pushEnv.permission === "granted"
                  ? "Refresh Push Alerts"
                  : pushEnv.reasonCode === "IOS_ADD_TO_HOME_SCREEN_REQUIRED"
                  ? "Add to Home Screen for Push"
                  : pushEnv.reasonCode === "PERMISSION_DENIED"
                  ? "Push Blocked in Browser"
                  : "Enable Push Alerts"}
              </button>
            )}
          </div>
          {pushEnv && pushEnv.reasonCode !== "NATIVE_SHELL" && pushEnv.message && (
            <p className={`text-[10.5px] ${mutedCls}`} data-testid="mobile-web-push-status">
              {pushEnv.message}
            </p>
          )}
        </div>
      </div>

      {/* Explicit Mobile Access Request Form (Optional Custom Note) */}
      <form onSubmit={handleRequestAccess} className={`${cardBg} rounded-xl p-4 space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" /> Submit or Renew Mobile Access Request
          </h3>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={requestPlatform}
            onChange={(e) => setRequestPlatform(e.target.value as any)}
            className="h-9 px-2.5 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
            aria-label="Target mobile platform"
          >
            <option value="android">Android APK</option>
            <option value="ios">iOS Native / Managed</option>
            <option value="all">All Mobile Platforms</option>
          </select>
          <input
            type="text"
            value={requestNote}
            onChange={(e) => setRequestNote(e.target.value)}
            placeholder="Reason or device model (e.g., Samsung S24 for field quotations)"
            className="flex-1 h-9 px-3 rounded-lg border border-[#DADADA] dark:border-[#363636] bg-transparent text-xs"
          />
          <button
            type="submit"
            disabled={busy}
            className="h-9 px-3.5 rounded-lg border border-[#DADADA] dark:border-[#363636] text-xs font-medium cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
          >
            Send Request
          </button>
        </div>
      </form>

      {/* Registered Devices & Download History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={`${cardBg} rounded-xl p-4 space-y-2.5`}>
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <Laptop className="w-3.5 h-3.5" /> My Registered Devices ({myDevices.length})
          </h3>
          {myDevices.length === 0 ? (
            <p className={mutedCls}>No devices registered yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {myDevices.map((d) => (
                <div key={d.id} className={`${subCardBg} rounded-lg p-2.5 flex items-center justify-between gap-2`}>
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {d.device_name || d.device_model || "Registered Device"} ({String(d.platform || "web").toUpperCase()})
                    </div>
                    <div className={`text-[10.5px] truncate ${mutedCls}`}>
                      {d.os_version || d.os || "OS"} · App {d.app_version || "Web"} · Last active{" "}
                      {d.last_activity_at ? new Date(d.last_activity_at).toLocaleDateString() : "recently"}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${
                      d.approval_status === "Approved"
                        ? "border-emerald-500/35 text-emerald-600 dark:text-emerald-300"
                        : "border-amber-500/35 text-amber-600 dark:text-amber-300"
                    }`}
                  >
                    {d.approval_status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`${cardBg} rounded-xl p-4 space-y-2.5`}>
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> My Authorized Download History ({myDownloads.length})
          </h3>
          {myDownloads.length === 0 ? (
            <p className={mutedCls}>No authorized mobile binary downloads recorded for your account.</p>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {myDownloads.map((ev) => (
                <div key={ev.id} className={`${subCardBg} rounded-lg p-2.5 flex items-center justify-between gap-2`}>
                  <div>
                    <div className="font-medium">
                      {String(ev.platform || "android").toUpperCase()} v{ev.version_name}
                    </div>
                    <div className={`text-[10.5px] ${mutedCls}`}>
                      IP: {ev.ip_approx || "Recorded"}
                    </div>
                  </div>
                  <span className={`text-[10.5px] ${mutedCls}`}>
                    {new Date(ev.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
