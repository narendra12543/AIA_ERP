"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  AlertTriangle,
  BarChart3,
  Bold,
  CheckCircle2,
  Clock,
  Code2,
  Eye,
  FileSpreadsheet,
  Filter,
  Italic,
  Link2,
  List,
  Mail,
  Monitor,
  Pause,
  Plus,
  Send,
  Settings,
  Share2,
  Smartphone,
  Underline,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";

const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

interface MailCampaignsViewProps {
  theme: "dark" | "light";
  currentUser: User;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
}

type CampaignSection = "overview" | "campaigns" | "contacts" | "segments" | "templates" | "reports" | "settings";

export default function MailCampaignsView({ theme, currentUser, onEmailReport }: MailCampaignsViewProps) {
  const isDark = theme === "dark";
  const cardCls = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#525252]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const canPrepare = hasPermission(currentUser, "mail.campaigns_manage");
  const canApprove = isCanonicalAdminSubject(currentUser) && hasPermission(currentUser, "mail.campaigns_approve");
  const canSend = hasPermission(currentUser, "mail.campaigns_send");
  const isCampaignAdmin = isCanonicalAdminSubject(currentUser);

  const [section, setSection] = useState<CampaignSection>("overview");
  const [providerStatus, setProviderStatus] = useState<any>(null);
  const [sentToday, setSentToday] = useState(0);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [suppressions, setSuppressions] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [recipientsReport, setRecipientsReport] = useState<any[]>([]);
  const [selectedReportCampId, setSelectedReportCampId] = useState("");
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const setNotice = (n: { type: "ok" | "err"; text: string } | null) => {
    if (!n) return;
    if (n.type === "ok") notify.success(n.text);
    else notify.error(n.text);
  };
  const [busy, setBusy] = useState(false);

  // Campaign Draft Editor (with 7-step guided workflow & sessionStorage autosave recovery)
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7>(1);
  const [editorMode, setEditorMode] = useState<"visual" | "html">("visual");
  const visualEditorRef = useRef<HTMLDivElement>(null);
  const [draftId, setDraftId] = useState<string>("");
  const [campName, setCampName] = useState("");
  const [campSubject, setCampSubject] = useState("");
  const [campBodyHtml, setCampBodyHtml] = useState("<p>Dear {{name}},</p><p>Discover our latest industrial automation solutions for {{company}}.</p>");
  const [campSegmentId, setCampSegmentId] = useState("");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [testEmailTarget, setTestEmailTarget] = useState(currentUser.email || "");
  const [scheduleDateTime, setScheduleDateTime] = useState("");

  // Provider Config form (Admin only)
  const [provKeyInput, setProvKeyInput] = useState("");
  const [provSenderEmail, setProvSenderEmail] = useState("");
  const [provSenderName, setProvSenderName] = useState("AVEN Industrial Automation");
  const [provDailyLimit, setProvDailyLimit] = useState(300);

  // Import + Column Mapping state (NEVER auto-opts-in contacts without explicit verification!)
  const [rawImportHeaders, setRawImportHeaders] = useState<string[]>([]);
  const [rawImportRows, setRawImportRows] = useState<Array<Record<string, string>>>([]);
  const [colMap, setColMap] = useState({ email: "", name: "", company: "", category: "", consentCol: "", consent: "pending_consent" });
  const [segName, setSegName] = useState("");
  const [segCategory, setSegCategory] = useState("");
  const [supEmail, setSupEmail] = useState("");

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/mail/campaigns", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      setProviderStatus(json.providerStatus || null);
      if (json.providerStatus) {
        setProvSenderEmail((prev) => prev || json.providerStatus.senderEmail || "");
        setProvSenderName((prev) => prev || json.providerStatus.senderName || "AVEN Industrial Automation");
        if (json.providerStatus.dailyLimit) setProvDailyLimit(Number(json.providerStatus.dailyLimit));
      }
      setSentToday(Number(json.sentToday || 0));
      setCampaigns(json.campaigns || []);
      setContacts(json.contacts || []);
      setSegments(json.segments || []);
      setSuppressions(json.suppressions || []);
      setTemplates(json.templates || []);
      setSignatures(json.signatures || []);
      if (json.campaigns?.[0]?.id && !selectedReportCampId) {
        setSelectedReportCampId(json.campaigns[0].id);
      }
    } catch {}
  }, [selectedReportCampId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Recover unsaved draft
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = sessionStorage.getItem("aven_campaign_draft_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.campName) setCampName(parsed.campName);
        if (parsed.campSubject) setCampSubject(parsed.campSubject);
        if (parsed.campBodyHtml) setCampBodyHtml(parsed.campBodyHtml);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    sessionStorage.setItem("aven_campaign_draft_v1", JSON.stringify({ campName, campSubject, campBodyHtml }));
  }, [campName, campSubject, campBodyHtml]);

  useEffect(() => {
    if (section === "reports" && selectedReportCampId) {
      fetch(`/api/mail/campaigns?mode=recipients&campaignId=${encodeURIComponent(selectedReportCampId)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => setRecipientsReport(j?.recipients || []))
        .catch(() => {});
    }
  }, [section, selectedReportCampId]);

  async function handleFileImportParse(file: File) {
    setNotice(null);
    const nameLower = file.name.toLowerCase();
    try {
      let headers: string[] = [];
      let rows: Array<Record<string, string>> = [];

      if (nameLower.endsWith(".csv")) {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        if (lines.length < 2) {
          setNotice({ type: "err", text: "CSV must include header row and at least one contact row." });
          return;
        }
        headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
        rows = lines.slice(1, 500).map((line) => {
          const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => (obj[h] = cols[i] || ""));
          return obj;
        });
      } else if (nameLower.endsWith(".xlsx")) {
        const ExcelJS = (await import("exceljs")).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const ws = wb.worksheets[0];
        if (!ws) return;
        ws.eachRow((row, rowNumber) => {
          const vals = (row.values as any[]).slice(1).map((v) => String(v ?? "").trim());
          if (rowNumber === 1) {
            headers = vals.filter(Boolean);
          } else if (rows.length < 500 && vals.some(Boolean)) {
            const obj: Record<string, string> = {};
            headers.forEach((h, i) => (obj[h] = vals[i] || ""));
            rows.push(obj);
          }
        });
      } else {
        setNotice({ type: "err", text: "Please select a .csv or .xlsx contact file." });
        return;
      }

      if (headers.length === 0 || rows.length === 0) {
        setNotice({ type: "err", text: "No contact rows detected in the uploaded file." });
        return;
      }
      const findHdr = (candidates: string[]) =>
        headers.find((h) => candidates.some((c) => h.toLowerCase().includes(c))) || "";
      setRawImportHeaders(headers);
      setRawImportRows(rows);
      setColMap({
        email: findHdr(["email", "e-mail", "mail"]) || headers[0],
        name: findHdr(["name", "contact", "person"]),
        company: findHdr(["company", "org", "client"]),
        category: findHdr(["category", "segment", "industry"]),
        consentCol: findHdr(["consent", "opt", "subscribed"]),
        consent: "pending_consent",
      });
    } catch (e: any) {
      setNotice({ type: "err", text: e?.message || "Failed to parse contact file." });
    }
  }

  const mappedImportAnalysis = useMemo(() => {
    const seen = new Set<string>();
    const validRows: Array<{ email: string; name: string; company: string; category: string; consentStatus: string }> = [];
    let invalid = 0;
    let duplicates = 0;
    for (const r of rawImportRows) {
      const email = String(r[colMap.email] || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        invalid++;
        continue;
      }
      if (seen.has(email)) {
        duplicates++;
        continue;
      }
      seen.add(email);
      let parsedConsent = colMap.consent;
      if (colMap.consentCol) {
        const rawC = String(r[colMap.consentCol] || "").trim().toLowerCase();
        if (["yes", "true", "opted_in", "opt-in", "subscribed"].includes(rawC)) parsedConsent = "opted_in";
        else if (["b2b", "legitimate_interest", "client"].includes(rawC)) parsedConsent = "legitimate_interest";
        else if (["no", "false", "unsubscribed", "opt-out"].includes(rawC)) parsedConsent = "unsubscribed";
        else parsedConsent = "pending_consent";
      }
      validRows.push({
        email,
        name: colMap.name ? String(r[colMap.name] || "").trim() : "",
        company: colMap.company ? String(r[colMap.company] || "").trim() : "",
        category: colMap.category ? String(r[colMap.category] || "").trim() || "Imported" : "Imported",
        consentStatus: parsedConsent,
      });
    }
    return { validRows, invalid, duplicates };
  }, [rawImportRows, colMap]);

  async function postCampaignAction(payload: any, okMessage?: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/mail/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Action failed." });
        return null;
      }
      if (okMessage) setNotice({ type: "ok", text: okMessage });
      await loadData();
      return json;
    } finally {
      setBusy(false);
    }
  }

  function applyRichCmd(cmd: string, val?: string) {
    if (editorMode !== "visual") return;
    visualEditorRef.current?.focus();
    document.execCommand(cmd, false, val);
    if (visualEditorRef.current) setCampBodyHtml(visualEditorRef.current.innerHTML);
  }

  function insertTokenOrSnippet(htmlSnippet: string) {
    if (editorMode === "visual" && visualEditorRef.current) {
      visualEditorRef.current.focus();
      document.execCommand("insertHTML", false, htmlSnippet);
      setCampBodyHtml(visualEditorRef.current.innerHTML);
    } else {
      setCampBodyHtml((prev) => `${prev}${htmlSnippet}`);
    }
  }

  useEffect(() => {
    if (section === "campaigns" && wizardStep === 3 && editorMode === "visual" && visualEditorRef.current) {
      if (visualEditorRef.current.innerHTML !== campBodyHtml) {
        visualEditorRef.current.innerHTML = campBodyHtml;
      }
    }
  }, [section, wizardStep, editorMode, draftId]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewRenderedHtml = useMemo(() => {
    const sample = { name: "Rahul Patil", company: "Metalmind Engineering", email: "rahul@example.com" };
    return campBodyHtml
      .replace(/\{\{\s*name\s*\}\}/gi, sample.name)
      .replace(/\{\{\s*company\s*\}\}/gi, sample.company)
      .replace(/\{\{\s*email\s*\}\}/gi, sample.email);
  }, [campBodyHtml]);

  return (
    <div className="p-3 sm:p-4 space-y-3 min-w-0">
      {/* Sub-Tabs */}
      <div className={`border rounded-[6px] p-2.5 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            { id: "overview", label: "Overview", icon: BarChart3 },
            { id: "campaigns", label: "Campaigns", icon: Mail },
            { id: "contacts", label: `Contacts (${contacts.length})`, icon: Users },
            { id: "segments", label: `Segments (${segments.length})`, icon: Filter },
            { id: "templates", label: "Templates", icon: Eye },
            { id: "reports", label: "Reports", icon: FileSpreadsheet },
            ...(isCampaignAdmin ? [{ id: "settings", label: "Provider Settings", icon: Settings }] : []),
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id as CampaignSection)}
                className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                  section === t.id
                    ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                    : `${subCls} ${mutedCls}`
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <span className={`text-[11px] px-2 py-0.5 rounded border ${subCls}`}>
            {providerStatus?.liveSendingAllowed
              ? `Provider Ready (${sentToday}/${providerStatus.dailyLimit} today)`
              : "Live Sending Disabled (Draft/Approval Active)"}
          </span>
          {(hasPermission(currentUser, "reports.view") || hasPermission(currentUser, "reports.export")) && (
            <button
              type="button"
              onClick={() => setReportDialogOpen(true)}
              className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${subCls}`}
            >
              <Share2 className="w-3 h-3" /> Export &amp; Share
            </button>
          )}
        </div>
      </div>

      {providerStatus && !providerStatus.liveSendingAllowed && (
        <div className="p-2.5 rounded-[6px] border border-amber-500/40 bg-amber-500/10 text-[12px] text-amber-500 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{providerStatus.blockerReason}</span>
        </div>
      )}

      {section === "overview" && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: "Total Campaigns", val: campaigns.length },
            { label: "Consented Contacts", val: contacts.filter((c) => ["opted_in", "legitimate_interest"].includes(c.consent_status)).length },
            { label: "Suppressed / Unsub", val: suppressions.length },
            { label: "Total Sent", val: campaigns.reduce((s, c) => s + Number(c.sent_count || 0), 0) },
          ].map((k) => (
            <div key={k.label} className={`border rounded-[6px] p-3.5 ${cardCls}`}>
              <p className={`text-[11px] uppercase ${mutedCls}`}>{k.label}</p>
              <p className="text-[20px] font-semibold mt-1 tabular-nums">{k.val}</p>
            </div>
          ))}
        </div>
      )}

      {section === "campaigns" && (() => {
        const activeDraft = campaigns.find((c) => c.id === draftId) || null;
        const consentedContactsCount = contacts.filter((c) => ["opted_in", "legitimate_interest"].includes(c.consent_status)).length;
        const pendingConsentCount = contacts.filter((c) => c.consent_status === "pending_consent").length;
        const wizardStepsList = [
          { n: 1 as const, label: "1. Details" },
          { n: 2 as const, label: "2. Recipients" },
          { n: 3 as const, label: "3. Design Email" },
          { n: 4 as const, label: "4. Preview & Test" },
          { n: 5 as const, label: "5. Approval" },
          { n: 6 as const, label: "6. Schedule & Send" },
          { n: 7 as const, label: "7. Report" },
        ];
        return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* 7-Step Guided Workflow */}
          <div className={`lg:col-span-7 border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold">Guided 7-Step Campaign Builder</h4>
              <button
                type="button"
                onClick={() => {
                  setDraftId("");
                  setCampName("");
                  setCampSubject("");
                  setCampBodyHtml("<p>Dear {{name}},</p><p>Discover our latest industrial automation solutions for {{company}}.</p>");
                  setCampSegmentId("");
                  setWizardStep(1);
                }}
                className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
              >
                <Plus className="w-3 h-3" /> New Draft
              </button>
            </div>

            {/* Stepper Strip */}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1">
              {wizardStepsList.map((st) => (
                <button
                  key={st.n}
                  type="button"
                  onClick={() => setWizardStep(st.n)}
                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    wizardStep === st.n
                      ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                      : `${subCls} ${mutedCls}`
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {wizardStep === 1 && (
              <div className="space-y-2.5 text-[12px]">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>Campaign Name *</span>
                  <input
                    type="text"
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="e.g. Q2 Industrial Automation Product Update *"
                    className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>Email Subject (supports {"{{name}}"}, {"{{company}}"}) *</span>
                  <input
                    type="text"
                    value={campSubject}
                    onChange={(e) => setCampSubject(e.target.value)}
                    placeholder="Email Subject *"
                    className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
                  />
                </label>
              </div>
            )}

            {wizardStep === 2 && (
              <div className="space-y-2.5 text-[12px]">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>Target Audience Segment</span>
                  <select
                    value={campSegmentId}
                    onChange={(e) => setCampSegmentId(e.target.value)}
                    className={`w-full h-8 px-2 rounded border ${inputCls}`}
                  >
                    <option value="">All Consent-Verified Contacts ({consentedContactsCount} eligible)</option>
                    {segments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.contact_count_cached} active)
                      </option>
                    ))}
                  </select>
                </label>
                <div className={`p-2.5 rounded border text-[11px] space-y-1 ${subCls}`}>
                  <div>Eligible (Opted-in / Verified B2B): <strong>{consentedContactsCount}</strong></div>
                  <div>Suppressed / Unsubscribed: <strong>{suppressions.length}</strong></div>
                  {pendingConsentCount > 0 && (
                    <div className="text-amber-500">
                      {pendingConsentCount} imported contacts remain &quot;Pending Verification&quot; and will be skipped automatically until consent is confirmed.
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSection("contacts")}
                  className={`h-7 px-2.5 rounded border text-[11px] cursor-pointer ${subCls}`}
                >
                  Manage Contacts &amp; Import Excel / CSV →
                </button>
              </div>
            )}

            {wizardStep === 3 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <button type="button" onClick={() => applyRichCmd("bold")} className={`h-7 px-2 rounded border cursor-pointer ${subCls}`} title="Bold"><Bold className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => applyRichCmd("italic")} className={`h-7 px-2 rounded border cursor-pointer ${subCls}`} title="Italic"><Italic className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => applyRichCmd("underline")} className={`h-7 px-2 rounded border cursor-pointer ${subCls}`} title="Underline"><Underline className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => applyRichCmd("insertUnorderedList")} className={`h-7 px-2 rounded border cursor-pointer ${subCls}`} title="Bullet List"><List className="w-3.5 h-3.5" /></button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = window.prompt("Enter link URL (https://...)");
                      if (url) applyRichCmd("createLink", url);
                    }}
                    className={`h-7 px-2 rounded border cursor-pointer ${subCls}`}
                    title="Insert Link"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertTokenOrSnippet(`<p><a href="https://aven360.avenautomation.in" style="display:inline-block;padding:8px 16px;background:#080808;color:#ffffff;text-decoration:none;border-radius:4px;font-weight:600;">Request Technical Consultation</a></p>`)}
                    className={`h-7 px-2 rounded border text-[10px] cursor-pointer ${subCls}`}
                  >
                    + CTA Button
                  </button>
                  {["{{name}}", "{{company}}", "{{email}}"].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => insertTokenOrSnippet(` ${v}`)}
                      className={`h-7 px-2 rounded border font-mono text-[10px] cursor-pointer ${subCls}`}
                    >
                      + {v}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setEditorMode((m) => (m === "visual" ? "html" : "visual"))}
                    className={`h-7 px-2 rounded border text-[10px] inline-flex items-center gap-1 ml-auto cursor-pointer ${subCls}`}
                  >
                    <Code2 className="w-3 h-3" /> {editorMode === "visual" ? "HTML Source" : "Visual Editor"}
                  </button>
                </div>

                {signatures.length > 0 && (
                  <select
                    aria-label="Insert signature"
                    value=""
                    onChange={(e) => {
                      const sig = signatures.find((s) => s.id === e.target.value);
                      if (sig?.html_content) {
                        insertTokenOrSnippet(`<br/>${sig.html_content}`);
                        notify.info(`Inserted signature "${sig.name}".`);
                      }
                    }}
                    className={`h-7 px-2 rounded border text-[11px] ${inputCls}`}
                  >
                    <option value="">Insert Saved aMail Signature…</option>
                    {signatures.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                )}

                {editorMode === "visual" ? (
                  <div
                    ref={visualEditorRef}
                    contentEditable
                    suppressContentEditableWarning
                    onInput={(e) => setCampBodyHtml(e.currentTarget.innerHTML)}
                    className={`min-h-[160px] max-h-64 overflow-y-auto p-3 rounded border text-[12px] leading-relaxed focus:outline-none ${inputCls}`}
                  />
                ) : (
                  <textarea
                    rows={7}
                    value={campBodyHtml}
                    onChange={(e) => setCampBodyHtml(e.target.value)}
                    className={`w-full p-2.5 rounded border font-mono text-[12px] ${inputCls}`}
                  />
                )}
              </div>
            )}

            {wizardStep === 4 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewDevice("desktop")}
                      className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${previewDevice === "desktop" ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls}`}
                    >
                      <Monitor className="w-3 h-3" /> Desktop
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewDevice("mobile")}
                      className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${previewDevice === "mobile" ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls}`}
                    >
                      <Smartphone className="w-3 h-3" /> Mobile
                    </button>
                  </div>
                  {draftId && (canPrepare || canSend) && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={testEmailTarget}
                        onChange={(e) => setTestEmailTarget(e.target.value)}
                        placeholder="Test email recipient"
                        className={`h-[28px] w-44 px-2 rounded border text-[11px] ${inputCls}`}
                      />
                      <button
                        type="button"
                        disabled={busy || !testEmailTarget.trim()}
                        onClick={() =>
                          void postCampaignAction(
                            { action: "send_test", campaignId: draftId, testEmail: testEmailTarget.trim() },
                            "Test email dispatched."
                          )
                        }
                        className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] font-medium cursor-pointer disabled:opacity-40 ${subCls}`}
                      >
                        Send Test
                      </button>
                    </div>
                  )}
                </div>
                <div className={`border rounded p-3 ${subCls}`}>
                  <p className={`text-[10px] uppercase mb-1.5 ${mutedCls}`}>
                    Subject: {campSubject || "(Untitled)"} · Rendered Preview ({previewDevice})
                  </p>
                  <div
                    className={`mx-auto bg-white text-black p-3 rounded border text-[12px] ${previewDevice === "mobile" ? "max-w-[340px]" : "w-full"}`}
                    dangerouslySetInnerHTML={{ __html: previewRenderedHtml }}
                  />
                </div>
              </div>
            )}

            {wizardStep === 5 && (
              <div className={`p-3 rounded border space-y-2 text-[12px] ${subCls}`}>
                <div className="font-semibold">Admin Compliance &amp; Approval Gate</div>
                <p className={`text-[11px] ${mutedCls}`}>
                  {activeDraft
                    ? `Current Status: ${activeDraft.status} · Approval: ${activeDraft.approval_status}`
                    : "Save your campaign draft first, then submit for Canonical Admin approval."}
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeDraft && canPrepare && activeDraft.status === "Draft" && (
                    <button
                      type="button"
                      onClick={() => void postCampaignAction({ action: "submit_for_approval", campaignId: activeDraft.id }, "Submitted for Admin approval.")}
                      className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                    >
                      Submit for Admin Approval
                    </button>
                  )}
                  {activeDraft && canApprove && activeDraft.approval_status === "Pending_Approval" && (
                    <>
                      <button
                        type="button"
                        onClick={() => void postCampaignAction({ action: "approve", campaignId: activeDraft.id }, "Campaign approved.")}
                        className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                      >
                        Approve Campaign
                      </button>
                      <button
                        type="button"
                        onClick={() => void postCampaignAction({ action: "reject", campaignId: activeDraft.id }, "Returned to Draft.")}
                        className="h-8 px-3 rounded border border-rose-500/40 text-rose-500 text-[11px] cursor-pointer"
                      >
                        Reject to Draft
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {wizardStep === 6 && (
              <div className={`p-3 rounded border space-y-2 text-[12px] ${subCls}`}>
                <div className="font-semibold">Schedule &amp; Controlled Dispatch (Brevo Quota-Aware)</div>
                <p className={`text-[11px] ${mutedCls}`}>
                  Today&apos;s Daily Quota Usage: {sentToday} / {providerStatus?.dailyLimit || 300}
                </p>
                {activeDraft && canSend && activeDraft.approval_status === "Approved" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="datetime-local"
                      value={scheduleDateTime}
                      onChange={(e) => setScheduleDateTime(e.target.value)}
                      className={`h-8 px-2 rounded border text-[11px] ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void postCampaignAction(
                          {
                            action: activeDraft.status === "Paused" ? "resume" : "schedule_or_send",
                            campaignId: activeDraft.id,
                            ...(activeDraft.status === "Approved" && scheduleDateTime
                              ? { scheduledAt: new Date(scheduleDateTime).toISOString() }
                              : {}),
                          },
                          scheduleDateTime ? "Campaign scheduled." : "Campaign queued for delivery."
                        )
                      }
                      className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                    >
                      {activeDraft.status === "Paused" ? "Resume Campaign" : scheduleDateTime ? "Schedule Delivery" : "Send Approved Batch Now"}
                    </button>
                  </div>
                ) : (
                  <p className={`text-[11px] ${mutedCls}`}>Select an Approved campaign in the queue to schedule or send.</p>
                )}
              </div>
            )}

            {wizardStep === 7 && (
              <div className={`p-3 rounded border space-y-2 text-[12px] ${subCls}`}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Campaign Delivery Summary</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (draftId) setSelectedReportCampId(draftId);
                      setSection("reports");
                    }}
                    className={`h-7 px-2.5 rounded border text-[11px] cursor-pointer ${cardCls}`}
                  >
                    Open Full Delivery Report →
                  </button>
                </div>
                {activeDraft ? (
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div className={`p-2 rounded border ${cardCls}`}>Sent: <strong>{activeDraft.sent_count || 0}</strong></div>
                    <div className={`p-2 rounded border ${cardCls}`}>Recipients: <strong>{activeDraft.total_recipients || 0}</strong></div>
                    <div className={`p-2 rounded border ${cardCls}`}>Status: <strong>{activeDraft.status}</strong></div>
                  </div>
                ) : (
                  <p className={`text-[11px] ${mutedCls}`}>Select a campaign from the queue to inspect metrics.</p>
                )}
              </div>
            )}

            {/* Step Navigation & Save Draft Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DADADA] dark:border-[#363636]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={wizardStep === 1}
                  onClick={() => setWizardStep((s) => Math.max(1, s - 1) as any)}
                  className={`h-[28px] px-2.5 rounded border text-[11px] cursor-pointer disabled:opacity-40 ${subCls}`}
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={wizardStep === 7}
                  onClick={() => setWizardStep((s) => Math.min(7, s + 1) as any)}
                  className={`h-[28px] px-2.5 rounded border text-[11px] cursor-pointer disabled:opacity-40 ${subCls}`}
                >
                  Next Step
                </button>
              </div>
              {canPrepare && (
                <button
                  type="button"
                  disabled={busy || !campName.trim() || !campSubject.trim()}
                  onClick={async () => {
                    const res = await postCampaignAction(
                      {
                        action: "save_campaign",
                        id: draftId || undefined,
                        name: campName.trim(),
                        subject: campSubject.trim(),
                        bodyHtml: campBodyHtml,
                        segmentId: campSegmentId || undefined,
                      },
                      "Campaign saved."
                    );
                    if (res?.campaign?.id) setDraftId(res.campaign.id);
                  }}
                  className="h-[30px] px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-40"
                >
                  Save Campaign Draft
                </button>
              )}
            </div>
          </div>

          {/* Campaigns Lifecycle List */}
          <div className={`lg:col-span-5 border rounded-[6px] p-3.5 space-y-2.5 ${cardCls}`}>
            <h4 className="text-[13px] font-semibold">Campaign Queue &amp; Approvals</h4>
            {campaigns.length === 0 ? (
              <p className={`text-[12px] ${mutedCls}`}>No campaigns created yet.</p>
            ) : (
              campaigns.map((c) => (
                <div key={c.id} className={`p-2.5 rounded border space-y-2 ${subCls}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold truncate">{c.name}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${cardCls}`}>{c.status}</span>
                  </div>
                  <p className={`text-[11px] truncate ${mutedCls}`}>
                    Approval: {c.approval_status} · Sent {c.sent_count}/{c.total_recipients || 0}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canPrepare && c.status === "Draft" && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftId(c.id);
                            setCampName(c.name || "");
                            setCampSubject(c.subject || "");
                            setCampBodyHtml(c.body_html || "");
                            setCampSegmentId(c.segment_id || "");
                          }}
                          className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}
                        >
                          Edit Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => void postCampaignAction({ action: "submit_for_approval", campaignId: c.id }, "Submitted for Admin approval.")}
                          className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}
                        >
                          Submit for Approval
                        </button>
                      </>
                    )}
                    {canApprove && c.approval_status === "Pending_Approval" && (
                      <>
                        <button
                          type="button"
                          onClick={() => void postCampaignAction({ action: "approve", campaignId: c.id }, "Campaign approved.")}
                          className="h-7 px-2 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void postCampaignAction({ action: "reject", campaignId: c.id }, "Returned to Draft.")}
                          className="h-7 px-2 rounded border border-rose-500/40 text-rose-500 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" /> Reject
                        </button>
                      </>
                    )}
                    {canSend && c.approval_status === "Approved" && (c.status === "Approved" || c.status === "Paused") && (
                      <>
                        {c.status === "Approved" && (
                          <input
                            type="datetime-local"
                            aria-label="Schedule campaign date time"
                            value={scheduleDateTime}
                            onChange={(e) => setScheduleDateTime(e.target.value)}
                            className={`h-7 px-1.5 rounded border text-[10px] ${inputCls}`}
                          />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void postCampaignAction(
                              {
                                action: c.status === "Paused" ? "resume" : "schedule_or_send",
                                campaignId: c.id,
                                ...(c.status === "Approved" && scheduleDateTime
                                  ? { scheduledAt: new Date(scheduleDateTime).toISOString() }
                                  : {}),
                              },
                              scheduleDateTime ? "Campaign scheduled." : "Campaign queued for delivery."
                            )
                          }
                          className="h-7 px-2 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {scheduleDateTime && c.status === "Approved" ? <Clock className="w-3 h-3" /> : <Send className="w-3 h-3" />}
                          {c.status === "Paused" ? "Resume" : scheduleDateTime ? "Schedule Delivery" : "Send Now"}
                        </button>
                      </>
                    )}
                    {canSend && (c.status === "Sending" || c.status === "Scheduled") && (
                      <button
                        type="button"
                        onClick={() => void postCampaignAction({ action: "pause", campaignId: c.id }, "Campaign paused.")}
                        className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${cardCls}`}
                      >
                        <Pause className="w-3 h-3" /> Pause
                      </button>
                    )}
                    {canSend && ["Approved", "Scheduled", "Sending", "Paused"].includes(c.status) && (
                      <button
                        type="button"
                        onClick={() => void postCampaignAction({ action: "cancel", campaignId: c.id }, "Campaign cancelled.")}
                        className="h-7 px-2 rounded border border-rose-500/40 text-rose-500 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" /> Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        );
      })()}

      {section === "contacts" && (
        <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold">Campaign Contacts &amp; Suppressions</h4>
            {canPrepare && (
              <div className="flex flex-wrap items-center gap-2">
                <label className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}>
                  <Upload className="w-3.5 h-3.5" /> Import Excel / CSV
                  <input
                    type="file"
                    className="hidden"
                    accept=".csv,.xlsx"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleFileImportParse(f);
                      e.target.value = "";
                    }}
                  />
                </label>
                {hasPermission(currentUser, "clients.view") && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void postCampaignAction({ action: "import_contacts", source: "erp_clients" }, "Authorized ERP clients synced.")}
                    className="h-[30px] px-2.5 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer"
                  >
                    Import Authorized ERP Clients
                  </button>
                )}
              </div>
            )}
          </div>

          {rawImportRows.length > 0 && (
            <div className={`p-3 rounded border space-y-2.5 ${subCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[12px]">
                  <span className="font-semibold">Column Mapping &amp; Validation Preview</span>
                  <span className={`ml-2 text-[11px] ${mutedCls}`}>
                    Valid: {mappedImportAnalysis.validRows.length} · Invalid: {mappedImportAnalysis.invalid} · Duplicates: {mappedImportAnalysis.duplicates}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRawImportHeaders([]);
                      setRawImportRows([]);
                    }}
                    className={`h-7 px-2.5 rounded border text-[11px] cursor-pointer ${cardCls}`}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={mappedImportAnalysis.validRows.length === 0 || busy}
                    onClick={async () => {
                      await postCampaignAction(
                        { action: "import_contacts", rows: mappedImportAnalysis.validRows },
                        `Imported ${mappedImportAnalysis.validRows.length} validated contacts.`
                      );
                      setRawImportHeaders([]);
                      setRawImportRows([]);
                    }}
                    className="h-7 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer disabled:opacity-40"
                  >
                    Confirm Import
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px]">
                {[
                  { key: "email" as const, label: "Email Column *" },
                  { key: "name" as const, label: "Name Column" },
                  { key: "company" as const, label: "Company Column" },
                  { key: "category" as const, label: "Category Column" },
                  { key: "consentCol" as const, label: "Consent Column" },
                ].map((f) => (
                  <label key={f.key} className="space-y-0.5">
                    <span className={mutedCls}>{f.label}</span>
                    <select
                      value={colMap[f.key]}
                      onChange={(e) => setColMap((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      className={`w-full h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                    >
                      {f.key !== "email" && <option value="">(Unmapped)</option>}
                      {rawImportHeaders.map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="space-y-0.5">
                  <span className={mutedCls}>Default Consent</span>
                  <select
                    value={colMap.consent}
                    onChange={(e) => setColMap((prev) => ({ ...prev, consent: e.target.value }))}
                    className={`w-full h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                  >
                    <option value="pending_consent">Pending Verification (Safe Default)</option>
                    <option value="legitimate_interest">Legitimate B2B Interest</option>
                    <option value="opted_in">Verified Opted In</option>
                  </select>
                </label>
              </div>
              <div className="text-[11px] max-h-28 overflow-y-auto border-t border-[#DADADA] dark:border-[#363636] pt-1.5">
                {mappedImportAnalysis.validRows.slice(0, 8).map((r, i) => (
                  <div key={i} className="truncate">{r.email} — {r.name || "-"} ({r.company || "-"}) [{r.category}]</div>
                ))}
              </div>
            </div>
          )}

          {canPrepare && (
            <div className="flex items-center gap-2">
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder="Add email to suppression / unsubscribe list..."
                className={`h-8 px-2.5 rounded border text-[12px] flex-1 max-w-sm ${inputCls}`}
              />
              <button
                type="button"
                onClick={() => {
                  if (!supEmail.trim()) return;
                  void postCampaignAction({ action: "add_suppression", email: supEmail.trim() }, "Added to suppression list.");
                  setSupEmail("");
                }}
                className={`h-8 px-3 rounded border text-[11px] cursor-pointer ${subCls}`}
              >
                Suppress Email
              </button>
            </div>
          )}

          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[12px]">
              <thead className={subCls}>
                <tr>
                  <th className="text-left p-2 font-medium">Email</th>
                  <th className="text-left p-2 font-medium">Name</th>
                  <th className="text-left p-2 font-medium">Company</th>
                  <th className="text-left p-2 font-medium">Category</th>
                  <th className="text-left p-2 font-medium">Consent</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className="border-t border-[#DADADA] dark:border-[#363636]">
                    <td className="p-2 font-mono text-[11px]">{c.email}</td>
                    <td className="p-2">{c.name || "-"}</td>
                    <td className="p-2">{c.company || "-"}</td>
                    <td className="p-2">{c.category || "-"}</td>
                    <td className="p-2">
                      {canPrepare ? (
                        <select
                          aria-label={`Consent for ${c.email}`}
                          value={c.consent_status}
                          onChange={(e) =>
                            void postCampaignAction(
                              { action: "update_contact_consent", contactId: c.id, consentStatus: e.target.value },
                              "Updated contact consent status."
                            )
                          }
                          className={`h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                        >
                          <option value="pending_consent">pending_consent</option>
                          <option value="legitimate_interest">legitimate_interest</option>
                          <option value="opted_in">opted_in</option>
                          <option value="unsubscribed">unsubscribed</option>
                        </select>
                      ) : (
                        c.consent_status
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "segments" && (
        <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
          <h4 className="text-[13px] font-semibold">Audience Segments</h4>
          {canPrepare && (
            <div className="flex flex-wrap gap-2">
              <input type="text" value={segName} onChange={(e) => setSegName(e.target.value)} placeholder="Segment Name" className={`h-8 px-2.5 rounded border text-[12px] ${inputCls}`} />
              <input type="text" value={segCategory} onChange={(e) => setSegCategory(e.target.value)} placeholder="Category Filter (optional)" className={`h-8 px-2.5 rounded border text-[12px] ${inputCls}`} />
              <button
                type="button"
                onClick={() => {
                  if (!segName.trim()) return;
                  void postCampaignAction({ action: "create_segment", name: segName.trim(), category: segCategory.trim() }, "Segment created.");
                  setSegName("");
                  setSegCategory("");
                }}
                className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] cursor-pointer"
              >
                Save Segment
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {segments.map((s) => (
              <div key={s.id} className={`p-3 rounded border ${subCls}`}>
                <div className="text-[13px] font-semibold">{s.name}</div>
                <div className={`text-[11px] ${mutedCls}`}>{s.contact_count_cached} active contacts</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {section === "templates" && (
        <div className={`border rounded-[6px] p-3.5 space-y-2.5 ${cardCls}`}>
          <h4 className="text-[13px] font-semibold">Reusable ERP Email Templates</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {templates.map((t) => (
              <div key={t.id} className={`p-3 rounded border space-y-1.5 ${subCls}`}>
                <div className="text-[12px] font-semibold">{t.name}</div>
                <div className={`text-[11px] truncate ${mutedCls}`}>{t.subject || "(No subject)"}</div>
                <button
                  type="button"
                  onClick={() => {
                    setCampSubject(t.subject || campSubject);
                    setCampBodyHtml(t.body_html || campBodyHtml);
                    setSection("campaigns");
                  }}
                  className={`h-7 px-2.5 rounded border text-[11px] cursor-pointer ${cardCls}`}
                >
                  Use in Campaign
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {section === "reports" && (
        <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold">Delivery, Bounce &amp; Suppression Report</h4>
            <select
              value={selectedReportCampId}
              onChange={(e) => setSelectedReportCampId(e.target.value)}
              className={`h-8 px-2 rounded border text-[12px] ${inputCls}`}
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.status})</option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[12px]">
              <thead className={subCls}>
                <tr>
                  <th className="text-left p-2 font-medium">Recipient</th>
                  <th className="text-left p-2 font-medium">Status</th>
                  <th className="text-left p-2 font-medium">Provider Msg ID</th>
                  <th className="text-left p-2 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {recipientsReport.map((r) => (
                  <tr key={r.id} className="border-t border-[#DADADA] dark:border-[#363636]">
                    <td className="p-2">{r.email}</td>
                    <td className="p-2 font-medium">{r.status}</td>
                    <td className={`p-2 font-mono text-[11px] ${mutedCls}`}>{r.provider_message_id || "-"}</td>
                    <td className={`p-2 text-[11px] ${mutedCls}`}>{r.last_error || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "settings" && isCampaignAdmin && (
        <div className={`border rounded-[6px] p-3.5 space-y-4 text-[12px] ${cardCls}`}>
          <div>
            <h4 className="text-[13px] font-semibold">Brevo Marketing Provider Configuration (Admin Only)</h4>
            <p className={`text-[11px] ${mutedCls}`}>
              Configure Brevo API credentials &amp; verified sender domain. Credentials are encrypted at rest and never exposed to browsers.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Brevo API v3 Key</span>
              <input
                type="password"
                value={provKeyInput}
                onChange={(e) => setProvKeyInput(e.target.value)}
                placeholder={providerStatus?.configured ? "•••••••• (Configured)" : "xkeysib-..."}
                className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Verified Sender Email</span>
              <input
                type="email"
                value={provSenderEmail}
                onChange={(e) => setProvSenderEmail(e.target.value)}
                placeholder="campaigns@avenautomation.in"
                className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Sender Display Name</span>
              <input
                type="text"
                value={provSenderName}
                onChange={(e) => setProvSenderName(e.target.value)}
                className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Daily Quota Cap</span>
              <input
                type="number"
                min={10}
                max={10000}
                value={provDailyLimit}
                onChange={(e) => setProvDailyLimit(Number(e.target.value) || 300)}
                className={`w-full h-8 px-2.5 rounded border ${inputCls}`}
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void postCampaignAction(
                  {
                    action: "save_provider_config",
                    providerKey: "brevo",
                    ...(provKeyInput.trim() ? { apiKey: provKeyInput.trim() } : {}),
                    senderEmail: provSenderEmail.trim(),
                    senderName: provSenderName.trim(),
                    dailyLimit: provDailyLimit,
                  },
                  "Marketing provider configuration saved."
                )
              }
              className="h-8 px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer"
            >
              Save Brevo Configuration
            </button>
          </div>
          <div className={`p-3 rounded border space-y-1 text-[11px] ${subCls}`}>
            <div className="font-semibold">Provider Compatibility Reference</div>
            <p className={mutedCls}>{providerStatus?.providerFacts?.brevo}</p>
            <p className={mutedCls}>{providerStatus?.providerFacts?.zohoCampaigns}</p>
            <p className={mutedCls}>{providerStatus?.providerFacts?.resend}</p>
            <p className={mutedCls}>{providerStatus?.providerFacts?.mailchimp}</p>
          </div>
        </div>
      )}

      {reportDialogOpen && (
        <LazyReportDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="campaigns"
          reportOptions={[
            { value: "campaign_performance", label: "aMail Campaigns Performance & Suppression Report" },
          ]}
          defaultReportType="campaign_performance"
          onEmailReport={onEmailReport}
        />
      )}
    </div>
  );
}
