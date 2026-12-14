"use client";

import GoogleContactsSyncCard from "./GoogleContactsSyncCard";

import React, { useEffect, useState } from "react";
import { notify } from "../lib/notify";
import {
  Calendar,
  CheckCircle2,
  Cloud,
  Cpu,
  HardDrive,
  Mail,
  Play,
  RefreshCw,
  ShieldAlert,
  Unlink,
  Video,
} from "lucide-react";

interface AdminIntegrationsSectionProps {
  theme: "dark" | "light";
  canManageSecurity: boolean;
  canManageGoogle: boolean;
  canManageMarketing: boolean;
}

export default function AdminIntegrationsSection({
  theme,
  canManageSecurity,
  canManageGoogle,
  canManageMarketing,
}: AdminIntegrationsSectionProps) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark
    ? "bg-[#181818] border-[#363636]"
    : "bg-[#F5F5F5] border-[#DADADA]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const setBanner = (b: { type: "ok" | "err"; text: string } | null) => {
    if (!b) return;
    if (b.type === "ok") notify.success(b.text);
    else notify.error(b.text);
  };
  const [jobsData, setJobsData] = useState<any>(null);
  const [googleData, setGoogleData] = useState<any>(null);
  const [cloudinaryData, setCloudinaryData] = useState<any>(null);

  // Brevo Marketing Adapter Config (encrypted via /api/mail/campaigns/provider)
  const [providerKey, setProviderKey] = useState<"unconfigured" | "brevo">("unconfigured");
  const [brevoApiKey, setBrevoApiKey] = useState("");
  const [senderEmail, setSenderEmail] = useState("");
  const [senderName, setSenderName] = useState("AVEN Industrial Automation");

  async function loadAll() {
    setLoading(true);
    try {
      const [jRes, gRes, mRes, sRes] = await Promise.all([
        fetch("/api/jobs", { cache: "no-store" }),
        fetch("/api/integrations/google?action=status", { cache: "no-store" }),
        fetch("/api/mail/campaigns?mode=provider_status", { cache: "no-store" }).catch(() => null),
        canManageSecurity ? fetch("/api/settings", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
      ]);
      if (jRes.ok) setJobsData(await jRes.json());
      if (gRes.ok) setGoogleData(await gRes.json());
      if (mRes?.ok) {
        const mJson = await mRes.json();
        const st = mJson.providerStatus;
        if (st) {
          setProviderKey(st.providerKey || "unconfigured");
          setSenderEmail(st.senderEmail || "");
          setSenderName(st.senderName || "AVEN Industrial Automation");
          setBrevoApiKey(st.configured ? "••••••••" : "");
        }
      }
      if (sRes?.ok) {
        const sJson = await sRes.json();
        setCloudinaryData(sJson.cloudinary || null);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleStartGoogleOAuth() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_oauth" }),
      });
      const json = await res.json();
      if (!res.ok || !json.authUrl) {
        setBanner({ type: "err", text: json.error || "Google OAuth unavailable." });
        return;
      }
      window.location.href = json.authUrl;
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectGoogle() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Failed to disconnect Google Organizer." });
      } else {
        setBanner({ type: "ok", text: "Google Organizer disconnected & token revoked." });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRunJobsBatch() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_batch", limit: 10 }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Job batch failed." });
      } else {
        setBanner({
          type: "ok",
          text: `Processed ${json.result?.claimed ?? 0} job(s): ${json.result?.completed ?? 0} completed, ${json.result?.retried ?? 0} retried, ${json.result?.failed ?? 0} failed.`,
        });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMarketingConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/mail/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_provider_config",
          providerKey,
          apiKey: brevoApiKey,
          senderEmail,
          senderName,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner({ type: "err", text: json.error || "Failed to save marketing provider configuration." });
      } else {
        setBanner({ type: "ok", text: "Marketing provider configuration saved (encrypted)." });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  }

  const usedMb = jobsData?.storageUsage
    ? (Number(jobsData.storageUsage.usedBytes || 0) / (1024 * 1024)).toFixed(2)
    : "0.00";
  const quotaMb = jobsData?.storageUsage
    ? Math.round(Number(jobsData.storageUsage.quotaBytes || 0) / (1024 * 1024))
    : 500;

  return (
    <div className="space-y-4">
      <div className={`border rounded-lg p-4 flex items-center justify-between gap-3 ${cardCls}`}>
        <div>
          <h3 className="text-[14px] font-semibold flex items-center gap-2">
            <Cloud className="w-4 h-4" />
            <span>Integrations, Background Jobs &amp; Quotas</span>
          </h3>
          <p className={`text-[12px] ${mutedCls}`}>
            Server-side OAuth status, marketing provider limits, private attachment usage, and background queues.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className={`h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {/* 1. Google Calendar & Meet Organizer */}
      {canManageGoogle && (
        <div className={`border rounded-lg p-4 space-y-3 ${cardCls}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-[13px] font-semibold flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                <span>Google Workspace / Organizer (aCalendar &amp; Meet)</span>
              </h4>
              <p className={`text-[11px] ${mutedCls}`}>
                {googleData?.connected
                  ? `Connected Organizer: ${googleData.organizerEmail}`
                  : googleData?.envConfigured
                  ? "Not connected. Manual Google Meet & physical meeting fallbacks remain active."
                  : "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in server environment."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {googleData?.connected ? (
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  disabled={busy}
                  className="h-[30px] px-3 rounded-[6px] border border-rose-500/40 text-rose-500 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" /> Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartGoogleOAuth}
                  disabled={busy || !googleData?.envConfigured}
                  className="h-[30px] px-3 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Connect Google Organizer
                </button>
              )}
            </div>
          </div>

          {googleData?.lastError && (
            <div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-500">
              Configuration / Sync Notice: {googleData.lastError}
            </div>
          )}

          {/* Independent Google Calendar & Google Meet REST API Status Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11.5px]">
            <div className={`p-3 rounded-lg border space-y-1.5 ${subCls}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" /> Google Calendar API
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border uppercase ${cardCls}`}>
                  {googleData?.calendar?.status || (googleData?.connected ? "connected" : "disconnected")}
                </span>
              </div>
              <p className={mutedCls}>
                {googleData?.calendar?.connected
                  ? `Account: ${googleData.calendar.organizerEmail} · Scope: calendar.events`
                  : "Scope required: calendar.events (schedule, reschedule, cancel & attendee invites)."}
              </p>
            </div>

            <div className={`p-3 rounded-lg border space-y-1.5 ${subCls}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5" /> Google Meet REST API
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border uppercase ${cardCls}`}>
                  {googleData?.meet?.status || (googleData?.connected ? "connected" : "disconnected")}
                </span>
              </div>
              <p className={mutedCls}>
                {googleData?.meet?.note ||
                  "Direct instant Meet space creation (meetings.space.created & meetings.space.readonly)."}
              </p>
              {googleData?.connected && !googleData?.meet?.spaceCreateGranted && (
                <button
                  type="button"
                  onClick={handleStartGoogleOAuth}
                  disabled={busy}
                  className="text-[11px] underline underline-offset-2 font-medium cursor-pointer"
                >
                  Reconnect to grant Google Meet REST API scopes
                </button>
              )}
            </div>
          </div>

          <div className={`p-2.5 rounded border text-[11px] space-y-1 ${subCls} ${mutedCls}`}>
            <p>{googleData?.notes?.quotaNote}</p>
            <p>{googleData?.notes?.consentWarning}</p>
            {googleData?.redirectUri && (
              <p className="font-mono text-[10px] break-all">Authorized Redirect URI: {googleData.redirectUri}</p>
            )}
          </div>
        </div>
      )}

      {/* 1b. Google Contacts Live Sync (Per-User OAuth + Incremental Sync + Directory Isolation) */}
      <GoogleContactsSyncCard theme={theme} />

      {/* 2. Marketing Email Provider Adapter */}
      {canManageMarketing && (
        <form onSubmit={handleSaveMarketingConfig} className={`border rounded-lg p-4 space-y-3 ${cardCls}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-[13px] font-semibold flex items-center gap-2">
                <Mail className="w-4 h-4" />
                <span>aMail Campaigns — Marketing Provider Adapter</span>
              </h4>
              <p className={`text-[11px] ${mutedCls}`}>
                Regular Zoho Mail transactional SMTP is never used for bulk marketing. Configure an authorized provider below or keep live delivery disabled.
              </p>
            </div>
            <span className={`text-[11px] px-2 py-0.5 rounded border ${subCls}`}>
              {jobsData?.marketingStatus?.liveSendingAllowed
                ? `Active (${jobsData.marketingStatus.dailyLimit}/day cap)`
                : "Draft/Approval Only"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[12px]">
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Provider</span>
              <select
                value={providerKey}
                onChange={(e) => setProviderKey(e.target.value as any)}
                className={`w-full h-8 px-2 rounded border text-[12px] ${subCls}`}
              >
                <option value="unconfigured">Disabled (Draft &amp; Approval Only)</option>
                <option value="brevo">Brevo API (Free 300/day Tier)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Verified Sender Email</span>
              <input
                type="email"
                value={senderEmail}
                onChange={(e) => setSenderEmail(e.target.value)}
                placeholder="updates@avenautomation.in"
                className={`w-full h-8 px-2.5 rounded border text-[12px] ${subCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Sender Display Name</span>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="AVEN Industrial Automation"
                className={`w-full h-8 px-2.5 rounded border text-[12px] ${subCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Brevo API Key (Encrypted)</span>
              <input
                type="password"
                value={brevoApiKey}
                onChange={(e) => setBrevoApiKey(e.target.value)}
                placeholder="xkeysib-..."
                className={`w-full h-8 px-2.5 rounded border text-[12px] ${subCls}`}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`text-[11px] ${mutedCls}`}>
              Brevo Free: 300 emails/day, 100k contacts, REST API + commercial rights (mandatory Brevo footer on free plan).
            </p>
            <button
              type="submit"
              disabled={busy}
              className="h-[30px] px-3 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer"
            >
              Save Provider Settings
            </button>
          </div>
        </form>
      )}

      {/* 3. Private Storage Quota, Cloudinary Health & Background Jobs */}
      {canManageSecurity && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={`border rounded-lg p-4 space-y-2.5 ${cardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold flex items-center gap-2">
                <HardDrive className="w-4 h-4" />
                <span>Private File Vault &amp; Cloudinary Storage</span>
              </h4>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await fetch("/api/settings", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "test_cloudinary" }),
                    });
                    const j = await res.json();
                    if (res.ok) notify.success(`Cloudinary live API OK (${j.cloudNameMasked}, folder: ${j.privateFolder})`);
                    else notify.error(j.error || "Cloudinary test failed.");
                  } finally {
                    setBusy(false);
                  }
                }}
                className={`h-[26px] px-2 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
              >
                Test Connection
              </button>
            </div>
            <p className={`text-[12px] ${mutedCls}`}>
              {jobsData?.storageUsage?.fileCount ?? 0} private files · {usedMb} MB / {quotaMb} MB workspace quota.
            </p>
            {cloudinaryData && (
              <div className={`p-2 rounded border text-[11px] space-y-1 ${subCls}`}>
                <div className="flex items-center justify-between">
                  <span>Cloudinary Runtime State</span>
                  <span className={`font-medium ${cloudinaryData.configured ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                    {cloudinaryData.configured
                      ? `Configured (${cloudinaryData.cloudName})`
                      : cloudinaryData.hasPlaceholder
                      ? "Placeholder Rejected"
                      : "Missing Credentials"}
                  </span>
                </div>
                {!cloudinaryData.configured && cloudinaryData.placeholderFields?.length > 0 && (
                  <p className="text-rose-500">
                    Placeholder value found in Vercel env: <code className="font-mono">{cloudinaryData.placeholderFields.join(", ")}</code>. Update with your real Cloudinary dashboard keys in Vercel Production and redeploy.
                  </p>
                )}
              </div>
            )}
            <p className={`text-[11px] ${mutedCls}`}>
              Files use authenticated private storage + SHA-256 deduplication; malware status is explicitly flagged `not_scanned` unless an external scanner is configured.
            </p>
          </div>

          <div className={`border rounded-lg p-4 space-y-2.5 ${cardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold flex items-center gap-2">
                <Cpu className="w-4 h-4" />
                <span>PostgreSQL Background Job Queue</span>
              </h4>
              <button
                type="button"
                onClick={handleRunJobsBatch}
                disabled={busy}
                className="h-[28px] px-2.5 rounded-[5px] border border-[#D4D4D8] dark:border-[#38383D] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3 h-3" /> Process Batch
              </button>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] tabular-nums">
              <span>Pending: <strong>{jobsData?.counts?.pending ?? 0}</strong></span>
              <span>Processing: <strong>{jobsData?.counts?.processing ?? 0}</strong></span>
              <span>Retry: <strong>{jobsData?.counts?.retry ?? 0}</strong></span>
              <span>Completed: <strong>{jobsData?.counts?.completed ?? 0}</strong></span>
              <span className="text-rose-500">Failed: <strong>{jobsData?.counts?.failed ?? 0}</strong></span>
            </div>
            <p className={`text-[11px] ${mutedCls}`}>
              {jobsData?.hostingNote}
            </p>
            {!jobsData?.cronConfigured && (
              <p className="text-[11px] text-amber-500 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>`CRON_SECRET` is unset; automated `/api/cron/process` runs remain disabled until configured.</span>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
