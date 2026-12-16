"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Filter,
  HelpCircle,
  Layers,
  ListFilter,
  Mail,
  Monitor,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import AiAssistControl from "./AiAssistControl";
import {
  BLOCK_CATALOG,
  INDUSTRIAL_B2B_TEMPLATES,
  compileBlocksToEmailHtml,
  createBlockByType,
  ensureMandatoryComplianceBlocks,
  normalizeCompanyContext,
  uid,
  validateCampaignBlocks,
  type CampaignBlock,
  type CampaignBlockType,
  type CampaignCompanyContext,
} from "../lib/campaign-builder";

const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

interface MailCampaignsViewProps {
  theme: "dark" | "light";
  currentUser: User;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
  onOpenHelpGuide?: (section: "connect" | "mail" | "campaigns") => void;
}

type CampaignTab = "overview" | "builder" | "contacts" | "segments" | "suppressions" | "provider";
type BuilderMode = "guided" | "advanced";

interface LiveVerificationState {
  checkedAt: string;
  state: string;
  accountEmail?: string;
  planType?: string;
  remainingCredits?: number | null;
  dailyLimit: number;
  monthlyLimit: number;
  senderEmail?: string;
  senderVerified: boolean;
  blockerReason: string | null;
  details: string;
}

const WIZARD_STEPS = [
  { id: 1, title: "1. Campaign Setup", desc: "Name, subject, preview text & issuing company" },
  { id: 2, title: "2. Template Choice", desc: "Pick an industrial template or blank canvas" },
  { id: 3, title: "3. Visual Builder", desc: "Arrange blocks, edit copy, preview desktop/mobile" },
  { id: 4, title: "4. Target Audience", desc: "Choose a verified consented contact segment" },
  { id: 5, title: "5. Test & Pre-Check", desc: "Send internal test & verify links/compliance" },
  { id: 6, title: "6. Governance Approval", desc: "Submit draft or approve for authorized dispatch" },
  { id: 7, title: "7. Schedule & Launch", desc: "Verify provider quota, launch or schedule send" },
];

const SAMPLE_CSV_CONTENT = [
  "email,name,company,phone,department,designation,industry,city,state,country,category,tags",
  "procurement@acmemotors.in,Rajesh Sharma,Acme Motors Pvt Ltd,+919820000101,Purchase,Head of Procurement,Automotive,Pune,Maharashtra,India,Automotive,tier1;assembly",
  "planthead@bharatgears.example,Ananya Verma,Bharat Gears Ltd,+919811110202,Production,Plant Manager,Precision Machining,Chakan,Maharashtra,India,Manufacturing,fixture;rfq",
].join("\n");

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function humanStatusLabel(rawStatus: string): string {
  switch (String(rawStatus || "").toLowerCase()) {
    case "sent":
      return "Submitted to Provider";
    case "delivered":
      return "Verified Delivered";
    case "deferred":
      return "Deferred (Retrying)";
    case "bounced":
      return "Bounced (Suppressed)";
    case "unsubscribed":
      return "Unsubscribed";
    case "skipped_suppressed":
      return "Skipped (Suppressed)";
    case "failed":
      return "Failed";
    case "pending":
      return "Queued";
    case "uncertain":
      return "Uncertain";
    default:
      return rawStatus || "Unknown";
  }
}

export default function MailCampaignsView({
  theme,
  currentUser,
  onEmailReport,
  onOpenHelpGuide,
}: MailCampaignsViewProps) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_28px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.06)]";
  const subCls = isDark
    ? "bg-[rgba(28,28,34,0.82)] border-[#34343C]"
    : "bg-[rgba(244,245,248,0.88)] border-[#E2E4EA]";
  const inputCls = isDark
    ? "bg-[rgba(14,14,18,0.88)] border-[#34343C] text-[#FFFFFF] placeholder:text-[#737373]"
    : "bg-[rgba(255,255,255,0.94)] border-[#DCDFE6] text-[#080808] placeholder:text-[#737373]";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";
  const primaryBtnCls = isDark
    ? "bg-[#FFFFFF] text-[#080808] hover:bg-[#E5E5E5]"
    : "bg-[#080808] text-[#FFFFFF] hover:bg-[#242424]";

  const [tab, setTab] = useState<CampaignTab>("overview");
  const [builderMode, setBuilderMode] = useState<BuilderMode>("guided");
  const [wizardStep, setWizardStep] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [providerStatus, setProviderStatus] = useState<any>(null);
  const [liveCheck, setLiveCheck] = useState<LiveVerificationState | null>(null);
  const [liveChecking, setLiveChecking] = useState(false);
  const [sentToday, setSentToday] = useState(0);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [suppressions, setSuppressions] = useState<any[]>([]);
  const [companyProfiles, setCompanyProfiles] = useState<any[]>([]);
  const [signatures, setSignatures] = useState<any[]>([]);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);

  // Overview search / filter
  const [campaignSearch, setCampaignSearch] = useState("");
  const [campaignStatusFilter, setCampaignStatusFilter] = useState("ALL");

  // Walkthrough hint banner
  const [showWalkthrough, setShowWalkthrough] = useState(false);

  // Delivery report modal
  const [reportModalCampaign, setReportModalCampaign] = useState<any | null>(null);
  const [reportRecipients, setReportRecipients] = useState<any[]>([]);
  const [reportLoading, setReportLoading] = useState(false);

  // Campaign Draft & Visual Builder State (shared between Guided & Advanced mode)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("primary");
  const [campName, setCampName] = useState("");
  const [campSubject, setCampSubject] = useState("");
  const [campPreviewText, setCampPreviewText] = useState("");
  const [campSenderEmail, setCampSenderEmail] = useState("");
  const [campSenderName, setCampSenderName] = useState("");
  const [campSegmentId, setCampSegmentId] = useState("");
  const [campScheduleAt, setCampScheduleAt] = useState("");
  const [campModeSend, setCampModeSend] = useState<"now" | "schedule">("now");
  const [testEmail, setTestEmail] = useState(currentUser.email || "");

  // Visual blocks + Undo / Redo + HTML fallback toggle
  const [blocks, setBlocks] = useState<CampaignBlock[]>([]);
  const [undoStack, setUndoStack] = useState<CampaignBlock[][]>([]);
  const [redoStack, setRedoStack] = useState<CampaignBlock[][]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [dragBlockIdx, setDragBlockIdx] = useState<number | null>(null);
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "mobile">("desktop");
  const [useRawHtmlOverride, setUseRawHtmlOverride] = useState(false);
  const [rawHtmlOverride, setRawHtmlOverride] = useState("");

  // Contacts search & manual add
  const [contactSearch, setContactSearch] = useState("");
  const [consentFilter, setConsentFilter] = useState<string>("ALL");
  const [quickContactEmail, setQuickContactEmail] = useState("");
  const [quickContactName, setQuickContactName] = useState("");
  const [quickContactCompany, setQuickContactCompany] = useState("");
  const [quickContactCategory, setQuickContactCategory] = useState("General");

  // Import Excel / CSV state
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRawRows, setImportRawRows] = useState<string[][]>([]);
  const [colMap, setColMap] = useState<Record<string, string>>({
    email: "",
    name: "",
    company: "",
    phone: "",
    department: "",
    designation: "",
    industry: "",
    city: "",
    state: "",
    country: "",
    category: "",
    tags: "",
  });
  const [importConsent, setImportConsent] = useState<"pending_consent" | "legitimate_interest" | "opted_in">("pending_consent");
  const [importSourceNote, setImportSourceNote] = useState("CSV / Excel Import");
  const [importSummary, setImportSummary] = useState<any | null>(null);

  // Segments & Suppressions
  const [segName, setSegName] = useState("");
  const [segCategory, setSegCategory] = useState("");
  const [segConsentFilter, setSegConsentFilter] = useState<"all_eligible" | "opted_in" | "legitimate_interest">("all_eligible");
  const [suppEmail, setSuppEmail] = useState("");
  const [suppReason, setSuppReason] = useState("manual_opt_out");

  // Admin Brevo Config
  const [cfgSenderEmail, setCfgSenderEmail] = useState("");
  const [cfgSenderName, setCfgSenderName] = useState("");
  const [cfgApiKey, setCfgApiKey] = useState("");
  const [cfgDailyLimit, setCfgDailyLimit] = useState(300);

  const isAdmin = isCanonicalAdminSubject(currentUser);
  const canManage = hasPermission(currentUser, "mail.campaigns_manage");
  const canApprove = hasPermission(currentUser, "mail.campaigns_approve");
  const canSend = hasPermission(currentUser, "mail.campaigns_send");
  const canImportClients = hasPermission(currentUser, "clients.view");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      const dismissed = window.localStorage.getItem("aven_campaigns_walkthrough_v22");
      if (!dismissed) setShowWalkthrough(true);
    } catch {
      // ignore storage failure
    }
  }, []);

  const dismissWalkthrough = () => {
    setShowWalkthrough(false);
    try {
      window.localStorage.setItem("aven_campaigns_walkthrough_v22", "dismissed");
    } catch {
      // ignore
    }
  };

  const activeCompanyContext: CampaignCompanyContext = useMemo(() => {
    const found =
      companyProfiles.find((p) => p.id === selectedCompanyId) ||
      companyProfiles.find((p) => p.is_default) ||
      companyProfiles[0];
    if (found) {
      return normalizeCompanyContext({
        id: found.id,
        companyName: found.name || found.legal_name,
        shortCode: found.profile_code,
        tagline: found.tagline,
        logoUrl: found.logo_url,
        address: found.address,
        cityStateCountry: [found.city, found.state, found.country].filter(Boolean).join(", "),
        phone: found.phone,
        email: found.email,
        website: found.website,
        gstin: found.gstin,
      });
    }
    return normalizeCompanyContext({
      companyName: cfgSenderName || providerStatus?.senderName || "Issuing Company",
      email: cfgSenderEmail || providerStatus?.senderEmail || "",
    });
  }, [companyProfiles, selectedCompanyId, cfgSenderName, cfgSenderEmail, providerStatus]);

  // Initialize default starter blocks once company profiles load
  useEffect(() => {
    if (blocks.length === 0 && !editingId) {
      const tpl = INDUSTRIAL_B2B_TEMPLATES[0];
      const built = tpl.buildBlocks(activeCompanyContext);
      setBlocks(built);
      setSelectedBlockId(built[1]?.id || built[0]?.id || null);
      if (!campSenderName && activeCompanyContext.companyName) {
        setCampSenderName(activeCompanyContext.companyName);
      }
    }
  }, [blocks.length, editingId, activeCompanyContext, campSenderName]);

  const commitBlocks = useCallback((next: CampaignBlock[]) => {
    setBlocks((prev) => {
      setUndoStack((u) => [...u.slice(-24), prev]);
      setRedoStack([]);
      return ensureMandatoryComplianceBlocks(next, activeCompanyContext);
    });
  }, [activeCompanyContext]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, blocks]);
    setUndoStack((u) => u.slice(0, -1));
    setBlocks(previous);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, blocks]);
    setRedoStack((r) => r.slice(0, -1));
    setBlocks(next);
  };

  const compiledEmail = useMemo(() => {
    return compileBlocksToEmailHtml(blocks, {
      company: activeCompanyContext,
      previewText: campPreviewText,
    });
  }, [blocks, activeCompanyContext, campPreviewText]);

  const effectiveHtml = useRawHtmlOverride && rawHtmlOverride.trim() ? rawHtmlOverride : compiledEmail.html;
  const effectiveText = compiledEmail.text;

  const preflightWarnings = useMemo(() => {
    const warnings = validateCampaignBlocks(blocks, campSubject);
    if (!campName.trim()) warnings.push("Campaign internal name is empty.");
    if (!campSegmentId) warnings.push("No target audience segment selected yet.");
    if (campSenderEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(campSenderEmail)) {
      warnings.push("Sender email format appears invalid.");
    }
    return warnings;
  }, [blocks, campSubject, campName, campSegmentId, campSenderEmail]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/mail/campaigns", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      setProviderStatus(d.providerStatus || null);
      setSentToday(Number(d.sentToday || 0));
      setCampaigns(d.campaigns || []);
      setContacts(d.contacts || []);
      setSegments(d.segments || []);
      setSuppressions(d.suppressions || []);
      setCompanyProfiles(d.companyProfiles || []);
      setSignatures(d.signatures || []);

      if (d.companyProfiles?.length) {
        const defCo = d.companyProfiles.find((p: any) => p.is_default) || d.companyProfiles[0];
        setSelectedCompanyId((prev) => (prev && d.companyProfiles.some((p: any) => p.id === prev) ? prev : defCo.id));
      }
      if (d.providerStatus) {
        setCfgSenderEmail((prev) => prev || d.providerStatus.senderEmail || "");
        setCfgSenderName((prev) => prev || d.providerStatus.senderName || "");
        setCfgDailyLimit(Number(d.providerStatus.dailyLimit || 300));
        setCampSenderEmail((prev) => prev || d.providerStatus.senderEmail || "");
        setCampSenderName((prev) => prev || d.providerStatus.senderName || "");
      }
    } catch (err: any) {
      notify.error(err?.message || "Failed to load campaigns dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const verifyBrevoLive = async () => {
    setLiveChecking(true);
    try {
      const res = await fetch("/api/mail/campaigns?mode=verify_brevo_live", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Live verification failed.");
      setLiveCheck(data.live);
      if (data.providerStatus) setProviderStatus(data.providerStatus);
      if (data.live?.state === "Ready to send") {
        notify.success(data.live.details || "Brevo account & sender verified.");
      } else {
        notify.warning(data.live?.blockerReason || `Brevo status: ${data.live?.state || "Check details"}`);
      }
    } catch (err: any) {
      notify.error(err?.message || "Unable to verify Brevo connection.");
    } finally {
      setLiveChecking(false);
    }
  };

  const postAction = async (payload: Record<string, any>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/mail/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    } finally {
      setBusy(false);
    }
  };

  // KPI aggregations
  const kpis = useMemo(() => {
    const eligibleContacts = contacts.filter((c) => ["opted_in", "legitimate_interest"].includes(String(c.consent_status || ""))).length;
    const pendingContacts = contacts.filter((c) => c.consent_status === "pending_consent").length;
    const suppressedContacts = contacts.filter((c) => ["unsubscribed", "suppressed"].includes(String(c.consent_status || ""))).length;

    let drafts = 0;
    let pendingApproval = 0;
    let scheduledOrApproved = 0;
    let submitted = 0;
    let delivered = 0;
    let deferredOrFailed = 0;
    let unsubCount = 0;

    for (const c of campaigns) {
      if (c.status === "Archived") continue;
      if (c.status === "Draft") drafts++;
      if (c.status === "PendingApproval") pendingApproval++;
      if (["Approved", "Scheduled", "Sending"].includes(c.status)) scheduledOrApproved++;
      const ds = c.deliveryStats || {};
      submitted += Number(ds.submitted_count ?? c.sent_count ?? 0);
      delivered += Number(ds.delivered_count || 0);
      deferredOrFailed += Number(ds.deferred_count || 0) + Number(c.failed_count || 0);
      unsubCount += Number(ds.unsubscribed_count || 0);
    }

    return {
      totalContacts: contacts.length,
      eligibleContacts,
      pendingContacts,
      suppressedContacts,
      drafts,
      pendingApproval,
      scheduledOrApproved,
      submitted,
      delivered,
      deferredOrFailed,
      unsubCount,
    };
  }, [contacts, campaigns]);

  const filteredCampaigns = useMemo(() => {
    const q = campaignSearch.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (campaignStatusFilter === "ALL" && c.status === "Archived") return false;
      if (campaignStatusFilter !== "ALL" && c.status !== campaignStatusFilter) return false;
      if (!q) return true;
      return (
        String(c.name || "").toLowerCase().includes(q) ||
        String(c.subject || "").toLowerCase().includes(q) ||
        String(c.sender_email || "").toLowerCase().includes(q)
      );
    });
  }, [campaigns, campaignSearch, campaignStatusFilter]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (consentFilter !== "ALL" && c.consent_status !== consentFilter) return false;
      if (!q) return true;
      const tagsStr = Array.isArray(c.tags) ? c.tags.join(" ") : String(c.tags || "");
      return (
        String(c.email || "").toLowerCase().includes(q) ||
        String(c.name || "").toLowerCase().includes(q) ||
        String(c.company || "").toLowerCase().includes(q) ||
        String(c.category || "").toLowerCase().includes(q) ||
        tagsStr.toLowerCase().includes(q)
      );
    });
  }, [contacts, contactSearch, consentFilter]);

  const editingCampaign = useMemo(
    () => campaigns.find((c) => c.id === editingId) || null,
    [campaigns, editingId]
  );

  // Builder helpers
  const loadCampaignIntoBuilder = (c: any) => {
    setEditingId(c.id);
    setCampName(c.name || "");
    setCampSubject(c.subject || "");
    setCampSenderEmail(c.sender_email || providerStatus?.senderEmail || "");
    setCampSenderName(c.sender_name || activeCompanyContext.companyName || "");
    setCampSegmentId(c.segment_id || "");
    const meta = c.builderMeta || null;
    if (meta?.companyId) setSelectedCompanyId(String(meta.companyId));
    if (meta?.previewText) setCampPreviewText(String(meta.previewText));
    if (meta && Array.isArray(meta.blocks) && meta.blocks.length > 0) {
      setBlocks(ensureMandatoryComplianceBlocks(meta.blocks, activeCompanyContext));
      setUseRawHtmlOverride(false);
      setRawHtmlOverride("");
      setSelectedBlockId(meta.blocks[0]?.id || null);
    } else if (c.body_html) {
      setUseRawHtmlOverride(true);
      setRawHtmlOverride(c.body_html);
    }
    setUndoStack([]);
    setRedoStack([]);
    setTab("builder");
    setWizardStep(1);
  };

  const resetNewDraft = () => {
    setEditingId(null);
    setCampName("");
    setCampSubject("");
    setCampPreviewText("");
    setCampSegmentId("");
    setCampSenderEmail(providerStatus?.senderEmail || activeCompanyContext.email || "");
    setCampSenderName(activeCompanyContext.companyName || providerStatus?.senderName || "");
    const initial = INDUSTRIAL_B2B_TEMPLATES[0].buildBlocks(activeCompanyContext);
    setBlocks(initial);
    setSelectedBlockId(initial[1]?.id || initial[0]?.id || null);
    setUndoStack([]);
    setRedoStack([]);
    setUseRawHtmlOverride(false);
    setRawHtmlOverride("");
    setTab("builder");
    setWizardStep(1);
  };

  const applyTemplateToBuilder = (tplId: string) => {
    const tpl = INDUSTRIAL_B2B_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const built = tpl.buildBlocks(activeCompanyContext);
    commitBlocks(built);
    setSelectedBlockId(built[1]?.id || built[0]?.id || null);
    setUseRawHtmlOverride(false);
    if (!campSubject.trim()) setCampSubject(tpl.subject);
    if (!campPreviewText.trim()) setCampPreviewText(tpl.previewText);
    if (!campName.trim()) setCampName(tpl.name.replace(/^\d+\.\s*/, ""));
    notify.info(`Loaded "${tpl.name}" with ${activeCompanyContext.companyName} branding.`);
  };

  const applyCompanySwitch = (companyId: string) => {
    setSelectedCompanyId(companyId);
    const found = companyProfiles.find((p) => p.id === companyId);
    if (!found) return;
    const co = normalizeCompanyContext({
      id: found.id,
      companyName: found.name || found.legal_name,
      shortCode: found.profile_code,
      tagline: found.tagline,
      logoUrl: found.logo_url,
      address: found.address,
      cityStateCountry: [found.city, found.state, found.country].filter(Boolean).join(", "),
      phone: found.phone,
      email: found.email,
      website: found.website,
      gstin: found.gstin,
    });
    setCampSenderName(co.companyName);
    // Refresh logo/contact/footer blocks with newly selected company identity cleanly
    commitBlocks(
      blocks.map((blk) => {
        if (blk.type === "logo") {
          return { ...blk, data: { ...blk.data, text: co.companyName, imageUrl: co.logoUrl || "" } };
        }
        if (blk.type === "contact_info") {
          return {
            ...blk,
            data: {
              ...blk.data,
              text: co.companyName,
              phone: co.phone || "",
              email: co.email || "",
              website: co.website || "",
              address: [co.address, co.cityStateCountry].filter(Boolean).join(", "),
            },
          };
        }
        if (blk.type === "footer") {
          return {
            ...blk,
            data: {
              ...blk.data,
              text: `${co.companyName}${co.gstin ? ` · GSTIN: ${co.gstin}` : ""}`,
              address: [co.address, co.cityStateCountry].filter(Boolean).join(", "),
            },
          };
        }
        return blk;
      })
    );
  };

  const handleSaveDraft = async (): Promise<any | null> => {
    if (!campName.trim() || !campSubject.trim()) {
      notify.error("Campaign name and subject line are required before saving.");
      return null;
    }
    try {
      const res = await postAction({
        action: "save_campaign",
        id: editingId || undefined,
        name: campName.trim(),
        subject: campSubject.trim(),
        bodyHtml: effectiveHtml,
        bodyText: effectiveText,
        segmentId: campSegmentId || null,
        senderEmail: campSenderEmail || providerStatus?.senderEmail || "",
        senderName: campSenderName || activeCompanyContext.companyName || "",
        builderMeta: {
          companyId: selectedCompanyId,
          previewText: campPreviewText,
          blocks,
        },
      });
      if (res.campaign?.id) {
        setEditingId(res.campaign.id);
      }
      if (res.reapprovalRequired) {
        notify.warning("Material edits reset approval status to Draft. Re-approval is required before launch.");
      } else {
        notify.success(editingId ? "Campaign draft updated." : "Campaign draft created.");
      }
      await refresh();
      return res.campaign;
    } catch (err: any) {
      notify.error(err?.message || "Save failed.");
      return null;
    }
  };

  const openDeliveryReport = async (campaign: any) => {
    setReportModalCampaign(campaign);
    setReportLoading(true);
    setReportRecipients([]);
    try {
      const res = await fetch(`/api/mail/campaigns?mode=recipients&campaignId=${encodeURIComponent(campaign.id)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load delivery log.");
      setReportRecipients(data.recipients || []);
    } catch (err: any) {
      notify.error(err?.message || "Unable to fetch delivery log.");
    } finally {
      setReportLoading(false);
    }
  };

  // Block operations
  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = blocks[index];
    if (!target || target.locked) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= blocks.length) return;
    if (blocks[nextIdx]?.locked) return;
    const copy = [...blocks];
    [copy[index], copy[nextIdx]] = [copy[nextIdx], copy[index]];
    commitBlocks(copy);
  };

  const addBlock = (type: CampaignBlockType) => {
    const nb = createBlockByType(type, activeCompanyContext);
    const firstLockedIdx = blocks.findIndex((b) => b.locked);
    const insertAt = firstLockedIdx >= 0 ? firstLockedIdx : blocks.length;
    const copy = [...blocks];
    copy.splice(insertAt, 0, nb);
    commitBlocks(copy);
    setSelectedBlockId(nb.id);
  };

  const duplicateBlock = (index: number) => {
    const src = blocks[index];
    if (!src || src.locked) return;
    const clone: CampaignBlock = { ...src, id: uid(), data: { ...src.data } };
    const copy = [...blocks];
    copy.splice(index + 1, 0, clone);
    commitBlocks(copy);
    setSelectedBlockId(clone.id);
  };

  const deleteBlock = (index: number) => {
    const target = blocks[index];
    if (!target) return;
    if (target.locked || target.type === "footer" || target.type === "unsubscribe") {
      notify.warning("Mandatory compliance Footer & Unsubscribe blocks cannot be deleted.");
      return;
    }
    const copy = blocks.filter((_, idx) => idx !== index);
    commitBlocks(copy);
    if (selectedBlockId === target.id) {
      setSelectedBlockId(copy[Math.max(0, index - 1)]?.id || null);
    }
  };

  const updateSelectedBlock = (patch: Partial<CampaignBlock["data"]>) => {
    if (!selectedBlockId) return;
    setBlocks((prev) =>
      prev.map((b) => (b.id === selectedBlockId ? { ...b, data: { ...b.data, ...patch } } : b))
    );
  };

  // File parsing (ExcelJS + CSV)
  const handleFileUpload = async (file: File) => {
    setImportSummary(null);
    const nameLower = file.name.toLowerCase();
    try {
      let rows: string[][] = [];
      if (nameLower.endsWith(".csv")) {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          notify.error("CSV file needs a header row and at least one contact row.");
          return;
        }
        rows = lines.map(parseCsvLine);
      } else if (nameLower.endsWith(".xlsx")) {
        if (file.size > 10 * 1024 * 1024) {
          notify.error("Excel file exceeds the 10 MB browser import safety limit.");
          return;
        }
        const ExcelJS = (await import("exceljs")).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const ws = wb.worksheets[0];
        if (!ws) {
          notify.error("No worksheets found inside the Excel file.");
          return;
        }
        ws.eachRow((row) => {
          const vals = (row.values as any[]).slice(1).map((v) => String(v?.text ?? v ?? "").trim());
          if (vals.some(Boolean)) rows.push(vals);
        });
      } else {
        notify.error("Please choose a .csv or .xlsx spreadsheet.");
        return;
      }

      if (rows.length < 2) {
        notify.error("No data rows found in the uploaded file.");
        return;
      }

      const headers = rows[0].map((h, i) => h || `Column_${i + 1}`);
      const guess = (keywords: string[]) =>
        headers.find((h) => keywords.some((k) => h.toLowerCase().includes(k))) || "";

      setImportHeaders(headers);
      setImportRawRows(rows.slice(1));
      setColMap({
        email: guess(["email", "e-mail", "mail"]),
        name: guess(["name", "contact", "person"]),
        company: guess(["company", "org", "account", "client"]),
        phone: guess(["phone", "mobile", "tel"]),
        department: guess(["department", "dept"]),
        designation: guess(["designation", "title", "role"]),
        industry: guess(["industry", "sector"]),
        city: guess(["city", "town"]),
        state: guess(["state", "province"]),
        country: guess(["country"]),
        category: guess(["category", "segment", "group"]),
        tags: guess(["tag", "label"]),
      });
      notify.info(`Loaded ${rows.length - 1} contact rows. Review column mapping and click Import Contacts.`);
    } catch (err: any) {
      notify.error(err?.message || "Failed to parse spreadsheet.");
    }
  };

  const commitSpreadsheetImport = async () => {
    if (!colMap.email) {
      notify.error("Please map the Email column before importing.");
      return;
    }
    const idx = (field: string) => (colMap[field] ? importHeaders.indexOf(colMap[field]) : -1);
    const mapped = importRawRows.map((row) => {
      const getVal = (f: string) => {
        const i = idx(f);
        return i >= 0 ? String(row[i] || "").trim() : "";
      };
      const tagRaw = getVal("tags");
      return {
        email: getVal("email"),
        name: getVal("name"),
        company: getVal("company"),
        phone: getVal("phone"),
        department: getVal("department"),
        designation: getVal("designation"),
        industry: getVal("industry"),
        city: getVal("city"),
        state: getVal("state"),
        country: getVal("country"),
        category: getVal("category") || getVal("industry") || "General",
        tags: tagRaw ? tagRaw.split(/[;,]/).map((s) => s.trim()).filter(Boolean) : [],
        consentStatus: importConsent,
        consentSource: importSourceNote || "Spreadsheet Import",
      };
    });

    try {
      const res = await postAction({ action: "import_contacts", rows: mapped });
      setImportSummary(res.summary);
      setImportHeaders([]);
      setImportRawRows([]);
      notify.success(
        `Imported ${res.summary.inserted} new, updated ${res.summary.updated}, skipped ${res.summary.invalid} invalid & ${res.summary.duplicates} duplicates.`
      );
      await refresh();
    } catch (err: any) {
      notify.error(err?.message || "Contact import failed.");
    }
  };

  const downloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_CSV_CONTENT], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aven360_campaign_contacts_sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportContactsCsv = () => {
    const header = "email,name,company,phone,category,consent_status,tags";
    const rows = filteredContacts.map((c) => {
      const q = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
      const t = Array.isArray(c.tags) ? c.tags.join(";") : "";
      return [q(c.email), q(c.name), q(c.company), q(c.phone), q(c.category), q(c.consent_status), q(t)].join(",");
    });
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aven360_contacts_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selectedBlock = useMemo(
    () => blocks.find((b) => b.id === selectedBlockId) || null,
    [blocks, selectedBlockId]
  );

  const selectedBlockIndex = useMemo(
    () => blocks.findIndex((b) => b.id === selectedBlockId),
    [blocks, selectedBlockId]
  );

  const quotaPct = providerStatus?.dailyLimit
    ? Math.min(100, Math.round((sentToday / Number(providerStatus.dailyLimit || 300)) * 100))
    : 0;

  return (
    <div className={`w-full min-w-0 max-w-full flex-1 flex flex-col gap-3 p-3 sm:p-4 overflow-y-auto ${isDark ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#F8F8F8] text-[#080808]"}`}>
      {/* Header Bar */}
      <div className={`border rounded-[6px] p-3 flex flex-wrap items-center justify-between gap-2.5 ${cardCls}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Mail className="w-4 h-4 shrink-0" />
            <h2 className="text-[14px] font-semibold tracking-tight">aMail Campaigns</h2>
            <span
              className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-medium ${
                liveCheck?.state === "Ready to send" || providerStatus?.liveSendingAllowed
                  ? isDark ? "border-emerald-700 bg-emerald-950/50 text-emerald-300" : "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : isDark ? "border-amber-700 bg-amber-950/50 text-amber-300" : "border-amber-300 bg-amber-50 text-amber-800"
              }`}
            >
              {liveCheck?.state ||
                (providerStatus?.mockModeActive
                  ? "Local Simulation Mode"
                  : providerStatus?.liveSendingAllowed
                  ? "Brevo Key Configured"
                  : "Provider Setup Required")}
            </span>
            <span className={`text-[11px] ${mutedCls}`}>
              Sent today: <strong className={isDark ? "text-white" : "text-black"}>{sentToday}</strong> / {providerStatus?.dailyLimit || 300}
            </span>
          </div>
          <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
            Consented B2B email marketing with visual blocks, dynamic company branding, peer approval & delivery webhooks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={resetNewDraft}
            disabled={!canManage || busy}
            className={`h-[30px] px-2.5 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 ${primaryBtnCls}`}
          >
            <Plus className="w-3.5 h-3.5" /> New Campaign
          </button>
          <button
            type="button"
            onClick={() => setReportDialogOpen(true)}
            className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls} hover:opacity-80`}
            title="Export Campaign Summary PDF"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> PDF Summary
          </button>
          <button
            type="button"
            onClick={() => (onOpenHelpGuide ? onOpenHelpGuide("campaigns") : setShowWalkthrough(true))}
            className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls} hover:opacity-80`}
            title="Open non-technical Campaigns Guide in aHelp"
          >
            <HelpCircle className="w-3.5 h-3.5" /> Guide
          </button>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className={`h-[30px] w-[30px] rounded-[5px] border inline-flex items-center justify-center ${cardCls} hover:opacity-80`}
            title="Refresh campaign dashboard"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Dismissible First-Use Walkthrough Strip */}
      {showWalkthrough && (
        <div className={`border rounded-[6px] p-3 flex flex-wrap items-center justify-between gap-2 ${subCls}`}>
          <div className="flex items-start gap-2.5 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="text-[12px] leading-relaxed">
              <strong>How Campaigns Work:</strong> 1) Import & verify opted-in business contacts → 2) Create a segment → 3) Design your email visually in <strong>Guided Mode</strong> → 4) Send a test email → 5) Submit for peer/Admin approval → 6) Launch via Brevo.
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenHelpGuide && (
              <button
                type="button"
                onClick={() => onOpenHelpGuide("campaigns")}
                className="text-[11px] underline font-medium"
              >
                Open Full Guide
              </button>
            )}
            <button
              type="button"
              onClick={dismissWalkthrough}
              className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Primary Section Tabs */}
      <div className={`border rounded-[6px] p-1 flex flex-wrap gap-1 ${cardCls}`}>
        {([
          { id: "overview", label: "Overview", icon: Layers },
          { id: "builder", label: "Campaign Builder", icon: Edit3 },
          { id: "contacts", label: `Contacts (${contacts.length})`, icon: Users },
          { id: "segments", label: `Segments (${segments.length})`, icon: Filter },
          { id: "suppressions", label: `Suppressions (${suppressions.length})`, icon: Ban },
          { id: "provider", label: "Brevo Setup", icon: Settings2 },
        ] as const).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-[30px] px-2.5 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                active ? primaryBtnCls : `${mutedCls} hover:opacity-80`
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === "overview" && (
        <div className="flex flex-col gap-3">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {[
              { label: "Total Contacts", value: kpis.totalContacts, hint: "Imported CRM + CSV" },
              { label: "Eligible Contacts", value: kpis.eligibleContacts, hint: "Opted-in / Legitimate" },
              { label: "Pending Consent", value: kpis.pendingContacts, hint: "Need verification" },
              { label: "Suppressed / Opt-Out", value: kpis.suppressedContacts, hint: "Protected do-not-send" },
              { label: "Drafts", value: kpis.drafts, hint: "In preparation" },
              { label: "Pending Approval", value: kpis.pendingApproval, hint: "Awaiting sign-off" },
              { label: "Submitted to Brevo", value: kpis.submitted, hint: "Accepted by API" },
              { label: "Verified Delivered", value: kpis.delivered, hint: `${kpis.deferredOrFailed} failed/deferred` },
            ].map((k) => (
              <div key={k.label} className={`border rounded-[6px] p-2.5 ${cardCls}`}>
                <div className={`text-[10px] uppercase tracking-wide font-medium ${mutedCls}`}>{k.label}</div>
                <div className="text-[18px] font-bold mt-0.5 tabular-nums">{k.value}</div>
                <div className={`text-[10px] mt-0.5 truncate ${mutedCls}`}>{k.hint}</div>
              </div>
            ))}
          </div>

          {/* Brevo Connection & Quota Card */}
          <div className={`border rounded-[6px] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${cardCls}`}>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="text-[13px] font-semibold">Sending Provider & Daily Free-Tier Quota</span>
                {liveCheck && (
                  <span className={`text-[11px] px-2 py-0.5 rounded-[4px] border ${subCls}`}>
                    Live check: <strong>{liveCheck.state}</strong>
                    {typeof liveCheck.remainingCredits === "number" ? ` · ${liveCheck.remainingCredits} credits left` : ""}
                  </span>
                )}
              </div>
              <p className={`text-[11px] mt-1 ${mutedCls}`}>
                {liveCheck?.details ||
                  providerStatus?.blockerReason ||
                  `Sender: ${providerStatus?.senderEmail || "Not configured"} · Daily limit ${providerStatus?.dailyLimit || 300} emails · Monthly cap 9,000.`}
              </p>
              <div className="mt-2 max-w-md">
                <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? "bg-[#242424]" : "bg-[#E5E5E5]"}`}>
                  <div className={`h-full ${isDark ? "bg-white" : "bg-black"}`} style={{ width: `${quotaPct}%` }} />
                </div>
                <div className={`text-[10px] mt-1 ${mutedCls}`}>
                  Today: {sentToday} / {providerStatus?.dailyLimit || 300} ({quotaPct}% used) · Note: “Submitted to Provider” changes to “Verified Delivered” only when Brevo webhooks are configured.
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={verifyBrevoLive}
                disabled={liveChecking}
                className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-1.5 ${cardCls} hover:opacity-80`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${liveChecking ? "animate-spin" : ""}`} />
                {liveChecking ? "Checking Brevo..." : "Verify Brevo Live"}
              </button>
              <button
                type="button"
                onClick={() => setTab("provider")}
                className={`h-[30px] px-2.5 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
              >
                Brevo Setup Wizard
              </button>
            </div>
          </div>

          {/* Campaigns Table */}
          <div className={`border rounded-[6px] overflow-hidden ${cardCls}`}>
            <div className={`p-3 border-b flex flex-wrap items-center justify-between gap-2 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold">Campaigns</span>
                <span className={`text-[11px] ${mutedCls}`}>({filteredCampaigns.length})</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2 ${mutedCls}`} />
                  <input
                    type="text"
                    value={campaignSearch}
                    onChange={(e) => setCampaignSearch(e.target.value)}
                    placeholder="Search campaign or subject..."
                    className={`h-[30px] pl-8 pr-7 rounded-[5px] border text-[12px] w-48 sm:w-60 ${inputCls}`}
                  />
                  {campaignSearch && (
                    <button
                      type="button"
                      onClick={() => setCampaignSearch("")}
                      className={`absolute right-2 top-2 ${mutedCls}`}
                      aria-label="Clear campaign search"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={campaignStatusFilter}
                  onChange={(e) => setCampaignStatusFilter(e.target.value)}
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                >
                  <option value="ALL">Active & Completed</option>
                  <option value="Draft">Draft</option>
                  <option value="PendingApproval">Pending Approval</option>
                  <option value="Approved">Approved</option>
                  <option value="Scheduled">Scheduled</option>
                  <option value="Sending">Sending</option>
                  <option value="Completed">Completed</option>
                  <option value="Paused">Paused</option>
                  <option value="Cancelled">Cancelled</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>
            </div>

            {filteredCampaigns.length === 0 ? (
              <div className="p-8 text-center">
                <p className={`text-[13px] font-medium`}>No campaigns match this filter yet.</p>
                <p className={`text-[11px] mt-1 ${mutedCls}`}>
                  Start a guided B2B campaign using any company profile and industrial template.
                </p>
                {canManage && (
                  <button
                    type="button"
                    onClick={resetNewDraft}
                    className={`mt-3 h-[30px] px-3 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 ${primaryBtnCls}`}
                  >
                    <Plus className="w-3.5 h-3.5" /> Create First Campaign
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className={`text-[11px] uppercase ${subCls} ${mutedCls}`}>
                    <tr>
                      <th className="px-3 py-2 font-medium">Campaign</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Delivery Breakdown</th>
                      <th className="px-3 py-2 font-medium">Sender</th>
                      <th className="px-3 py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? "divide-[#242424]" : "divide-[#EBEBEB]"}`}>
                    {filteredCampaigns.map((c) => {
                      const ds = c.deliveryStats || {};
                      const canPeerApprove =
                        canApprove &&
                        c.status === "PendingApproval" &&
                        (isAdmin || c.created_by !== currentUser.id);
                      return (
                        <tr key={c.id} className={isDark ? "hover:bg-[#161616]" : "hover:bg-[#FAFAFA]"}>
                          <td className="px-3 py-2.5 max-w-[260px]">
                            <div className="font-semibold truncate">{c.name}</div>
                            <div className={`text-[11px] truncate ${mutedCls}`}>{c.subject}</div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-medium ${subCls}`}>
                              {c.status}
                            </span>
                            {c.approved_by_name && (
                              <div className={`text-[10px] mt-0.5 ${mutedCls}`}>by {c.approved_by_name}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-[11px]">
                            <div>
                              Submitted: <strong>{Number(ds.submitted_count ?? c.sent_count ?? 0)}</strong> · Delivered:{" "}
                              <strong>{Number(ds.delivered_count || 0)}</strong>
                            </div>
                            <div className={mutedCls}>
                              Bounced/Failed: {Number(c.failed_count || 0)} · Unsub: {Number(ds.unsubscribed_count || 0)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 max-w-[200px]">
                            <div className="truncate font-medium">{c.sender_name || "—"}</div>
                            <div className={`text-[11px] truncate ${mutedCls}`}>{c.sender_email || "Default verified"}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              {["Draft", "Paused", "Approved", "PendingApproval"].includes(c.status) && canManage && (
                                <button
                                  type="button"
                                  onClick={() => loadCampaignIntoBuilder(c)}
                                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                >
                                  Edit
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openDeliveryReport(c)}
                                className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                              >
                                Report
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    postAction({ action: "duplicate_campaign", campaignId: c.id })
                                      .then((r) => {
                                        notify.success("Campaign duplicated as Draft.");
                                        refresh();
                                        if (r?.campaign) loadCampaignIntoBuilder(r.campaign);
                                      })
                                      .catch((e) => notify.error(e.message))
                                  }
                                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                  title="Duplicate as new Draft"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                              )}
                              {canPeerApprove && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      postAction({ action: "approve", campaignId: c.id })
                                        .then(() => {
                                          notify.success("Campaign approved.");
                                          refresh();
                                        })
                                        .catch((e) => notify.error(e.message))
                                    }
                                    className={`h-[26px] px-2 rounded-[4px] text-[11px] font-medium ${primaryBtnCls}`}
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      postAction({ action: "reject", campaignId: c.id, note: "Changes requested" })
                                        .then(() => {
                                          notify.warning("Campaign returned to Draft.");
                                          refresh();
                                        })
                                        .catch((e) => notify.error(e.message))
                                    }
                                    className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              {["Scheduled", "Sending"].includes(c.status) && (canSend || canApprove) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    postAction({ action: "pause", campaignId: c.id })
                                      .then(() => {
                                        notify.info("Campaign paused.");
                                        refresh();
                                      })
                                      .catch((e) => notify.error(e.message))
                                  }
                                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                >
                                  <Pause className="w-3 h-3" />
                                </button>
                              )}
                              {c.status === "Paused" && (canSend || canApprove) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    postAction({ action: "resume", campaignId: c.id })
                                      .then(() => {
                                        notify.success("Campaign resumed.");
                                        refresh();
                                      })
                                      .catch((e) => notify.error(e.message))
                                  }
                                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                >
                                  <Play className="w-3 h-3" />
                                </button>
                              )}
                              {c.status !== "Archived" && !["Sending", "Scheduled"].includes(c.status) && canManage && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    postAction({ action: "archive_campaign", campaignId: c.id })
                                      .then(() => {
                                        notify.info("Campaign archived.");
                                        refresh();
                                      })
                                      .catch((e) => notify.error(e.message))
                                  }
                                  className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                                  title="Archive campaign"
                                >
                                  <Archive className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CAMPAIGN BUILDER (Guided 7-Step + Advanced Mode + 15-Block Visual Editor) */}
      {tab === "builder" && (
        <div className="flex flex-col gap-3">
          {/* Builder Top Controls */}
          <div className={`border rounded-[6px] p-2.5 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
            <div className="flex flex-wrap items-center gap-2">
              <div className={`inline-flex rounded-[5px] border p-0.5 ${subCls}`}>
                <button
                  type="button"
                  onClick={() => setBuilderMode("guided")}
                  className={`h-[26px] px-2.5 rounded-[4px] text-[11px] font-medium ${
                    builderMode === "guided" ? primaryBtnCls : mutedCls
                  }`}
                >
                  Guided Mode (7 Steps)
                </button>
                <button
                  type="button"
                  onClick={() => setBuilderMode("advanced")}
                  className={`h-[26px] px-2.5 rounded-[4px] text-[11px] font-medium ${
                    builderMode === "advanced" ? primaryBtnCls : mutedCls
                  }`}
                >
                  Advanced Mode
                </button>
              </div>
              {editingId && (
                <span className={`text-[11px] px-2 py-0.5 rounded-[4px] border ${subCls}`}>
                  Editing: <strong>{editingCampaign?.status || "Draft"}</strong>
                </span>
              )}
              {preflightWarnings.length > 0 && (
                <span className={`text-[11px] inline-flex items-center gap-1 ${isDark ? "text-amber-300" : "text-amber-700"}`}>
                  <AlertTriangle className="w-3.5 h-3.5" /> {preflightWarnings.length} check{preflightWarnings.length > 1 ? "s" : ""} pending
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                className={`h-[28px] px-2 rounded-[5px] border text-[11px] inline-flex items-center gap-1 disabled:opacity-40 ${cardCls}`}
                title="Undo block change"
              >
                <Undo2 className="w-3.5 h-3.5" /> Undo
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className={`h-[28px] px-2 rounded-[5px] border text-[11px] inline-flex items-center gap-1 disabled:opacity-40 ${cardCls}`}
                title="Redo block change"
              >
                <Redo2 className="w-3.5 h-3.5" /> Redo
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={busy}
                  className={`h-[28px] px-3 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
                >
                  {editingId ? "Save Changes" : "Save Draft"}
                </button>
              )}
            </div>
          </div>

          {/* Guided Step Bar */}
          {builderMode === "guided" && (
            <div className={`border rounded-[6px] p-2 overflow-x-auto ${cardCls}`}>
              <div className="flex items-center gap-1.5 min-w-max">
                {WIZARD_STEPS.map((st) => {
                  const active = wizardStep === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setWizardStep(st.id)}
                      className={`px-2.5 py-1.5 rounded-[5px] border text-left transition-colors ${
                        active
                          ? primaryBtnCls + " border-transparent"
                          : `${subCls} hover:opacity-80`
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{st.title}</div>
                      <div className={`text-[10px] ${active ? "opacity-80" : mutedCls}`}>{st.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 1 (or Advanced Meta Card): Campaign Setup & Dynamic Company Branding */}
          {(builderMode === "advanced" || wizardStep === 1) && (
            <div className={`border rounded-[6px] p-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 ${cardCls}`}>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Campaign Name *</label>
                <input
                  type="text"
                  value={campName}
                  onChange={(e) => setCampName(e.target.value)}
                  placeholder="e.g. Q2 Turnkey Automation Intro"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className={`text-[11px] font-medium ${mutedCls}`}>Email Subject Line *</label>
                  <AiAssistControl
                    theme={theme}
                    contextType="mail_campaign"
                    draftText={campSubject}
                    onApply={(next) => setCampSubject(next.split(/\r?\n/)[0].trim())}
                    onApplySubject={(subj) => setCampSubject(subj)}
                    contextData={{
                      campaignTopic: campName || campSubject,
                      companyName: activeCompanyContext.companyName,
                    }}
                    testId="campaign-subject-ai-btn"
                  />
                </div>
                <input
                  type="text"
                  value={campSubject}
                  onChange={(e) => setCampSubject(e.target.value)}
                  placeholder="Supports {{name}} and {{company}}"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Inbox Preview Text (Preheader)</label>
                <input
                  type="text"
                  value={campPreviewText}
                  onChange={(e) => setCampPreviewText(e.target.value)}
                  placeholder="Short summary shown beside subject in inbox"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>
                  <Building2 className="w-3 h-3 inline mr-1" /> Issuing Company Branding Profile
                </label>
                <select
                  value={selectedCompanyId}
                  onChange={(e) => applyCompanySwitch(e.target.value)}
                  className={`w-full h-[32px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                >
                  {companyProfiles.length === 0 ? (
                    <option value="primary">{activeCompanyContext.companyName}</option>
                  ) : (
                    companyProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.legal_name && p.legal_name !== p.name ? ` (${p.legal_name})` : ""}{p.is_default ? " — Default" : ""}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Sender Display Name</label>
                <input
                  type="text"
                  value={campSenderName}
                  onChange={(e) => setCampSenderName(e.target.value)}
                  placeholder={activeCompanyContext.companyName}
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Verified Sender Email</label>
                <input
                  type="email"
                  value={campSenderEmail}
                  onChange={(e) => setCampSenderEmail(e.target.value)}
                  placeholder={providerStatus?.senderEmail || "verified@yourdomain.in"}
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
            </div>
          )}

          {/* STEP 2: 10 Industrial B2B Templates Gallery */}
          {(builderMode === "advanced" || wizardStep === 2) && (
            <div className={`border rounded-[6px] p-3 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div>
                  <h3 className="text-[13px] font-semibold">Industrial B2B Starter Templates (10)</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Automatically parameterized with <strong>{activeCompanyContext.companyName}</strong> logo, contact info, and legal footer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const blank = ensureMandatoryComplianceBlocks(
                      [
                        createBlockByType("logo", activeCompanyContext),
                        createBlockByType("heading", activeCompanyContext),
                        createBlockByType("paragraph", activeCompanyContext),
                      ],
                      activeCompanyContext
                    );
                    commitBlocks(blank);
                    setUseRawHtmlOverride(false);
                  }}
                  className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] ${cardCls}`}
                >
                  Start Clean Minimal Email
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {INDUSTRIAL_B2B_TEMPLATES.map((tpl) => (
                  <div key={tpl.id} className={`border rounded-[5px] p-2.5 flex flex-col justify-between gap-2 ${subCls}`}>
                    <div>
                      <span className={`text-[10px] uppercase font-semibold ${mutedCls}`}>{tpl.category}</span>
                      <div className="text-[12px] font-semibold mt-0.5 leading-snug">{tpl.name}</div>
                      <p className={`text-[11px] mt-1 leading-snug ${mutedCls}`}>{tpl.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        applyTemplateToBuilder(tpl.id);
                        if (builderMode === "guided") setWizardStep(3);
                      }}
                      className={`h-[26px] w-full rounded-[4px] border text-[11px] font-medium ${cardCls} hover:opacity-80`}
                    >
                      Use Template
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 3: Visual Block Builder (15 blocks + Drag/Move + Inspector + Live Preview) */}
          {(builderMode === "advanced" || wizardStep === 3) && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
              {/* Left: Block Library + Layer List */}
              <div className={`xl:col-span-4 border rounded-[6px] p-3 flex flex-col gap-3 ${cardCls}`}>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[12px] font-semibold">Add Content Block</span>
                    <span className={`text-[10px] ${mutedCls}`}>15 block types</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1.5">
                    {BLOCK_CATALOG.filter((b) => b.type !== "footer" && b.type !== "unsubscribe").map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => addBlock(item.type)}
                        className={`text-left px-2 py-1.5 rounded-[5px] border text-[11px] transition-colors ${subCls} hover:opacity-80`}
                        title={item.description}
                      >
                        <div className="font-medium truncate">+ {item.label}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`border-t pt-2.5 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[12px] font-semibold">Email Structure ({blocks.length} blocks)</span>
                    <span className={`text-[10px] ${mutedCls}`}>Drag or ↑ / ↓</span>
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-[320px] overflow-y-auto pr-0.5">
                    {blocks.map((blk, idx) => {
                      const active = blk.id === selectedBlockId;
                      const label = BLOCK_CATALOG.find((c) => c.type === blk.type)?.label || blk.type;
                      return (
                        <div
                          key={blk.id}
                          draggable={!blk.locked}
                          onDragStart={() => setDragBlockIdx(idx)}
                          onDragOver={(e) => {
                            if (dragBlockIdx !== null && !blk.locked) e.preventDefault();
                          }}
                          onDrop={() => {
                            if (dragBlockIdx === null || dragBlockIdx === idx || blk.locked || blocks[dragBlockIdx]?.locked) {
                              setDragBlockIdx(null);
                              return;
                            }
                            const copy = [...blocks];
                            const [moved] = copy.splice(dragBlockIdx, 1);
                            copy.splice(idx, 0, moved);
                            commitBlocks(copy);
                            setDragBlockIdx(null);
                          }}
                          onClick={() => setSelectedBlockId(blk.id)}
                          className={`border rounded-[5px] p-2 flex items-center justify-between gap-2 cursor-pointer ${
                            active
                              ? isDark ? "border-white bg-[#1F1F1F]" : "border-black bg-[#EDEDED]"
                              : subCls
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold truncate">
                              {label} {blk.locked ? "(Protected)" : ""}
                            </div>
                            <div className={`text-[10px] truncate ${mutedCls}`}>
                              {blk.data.text || blk.data.buttonLabel || blk.data.linkTitle || blk.data.leftTitle || "Configured block"}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={blk.locked || idx === 0}
                              onClick={() => moveBlock(idx, -1)}
                              className="p-1 rounded hover:opacity-70 disabled:opacity-30"
                              title="Move Up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={blk.locked || blocks[idx + 1]?.locked || idx === blocks.length - 1}
                              onClick={() => moveBlock(idx, 1)}
                              className="p-1 rounded hover:opacity-70 disabled:opacity-30"
                              title="Move Down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            {!blk.locked && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => duplicateBlock(idx)}
                                  className="p-1 rounded hover:opacity-70"
                                  title="Duplicate Block"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteBlock(idx)}
                                  className="p-1 rounded text-rose-500 hover:opacity-70"
                                  title="Delete Block"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Block Inspector */}
                {selectedBlock && (
                  <div className={`border-t pt-2.5 flex flex-col gap-2 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold">
                        Edit: {BLOCK_CATALOG.find((c) => c.type === selectedBlock.type)?.label}
                      </span>
                      <span className={`text-[10px] ${mutedCls}`}>#{selectedBlockIndex + 1}</span>
                    </div>

                    {(selectedBlock.type === "logo" ||
                      selectedBlock.type === "heading" ||
                      selectedBlock.type === "paragraph" ||
                      selectedBlock.type === "richtext" ||
                      selectedBlock.type === "image_text" ||
                      selectedBlock.type === "contact_info" ||
                      selectedBlock.type === "footer" ||
                      selectedBlock.type === "unsubscribe") && (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className={`text-[10px] font-medium ${mutedCls}`}>Primary Text / Copy</label>
                          <div className="flex items-center gap-1">
                            <AiAssistControl
                              theme={theme}
                              contextType="mail_campaign"
                              draftText={selectedBlock.data.text || ""}
                              onApply={(next, kind) =>
                                updateSelectedBlock({
                                  text:
                                    kind === "insert" && selectedBlock.data.text
                                      ? `${selectedBlock.data.text}\n${next}`
                                      : next,
                                })
                              }
                              contextData={{
                                campaignTopic: campName || campSubject,
                                companyName: activeCompanyContext.companyName,
                              }}
                              showTranslateQuick
                              testId="campaign-block-ai-btn"
                            />
                            {["{{name}}", "{{company}}"].map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() =>
                                  updateSelectedBlock({
                                    text: `${selectedBlock.data.text || ""}${selectedBlock.data.text ? " " : ""}${v}`,
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded border text-[10px] ${subCls}`}
                              >
                                +{v}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          rows={selectedBlock.type === "paragraph" || selectedBlock.type === "richtext" ? 4 : 2}
                          value={selectedBlock.data.text || ""}
                          onChange={(e) => updateSelectedBlock({ text: e.target.value })}
                          className={`w-full p-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                      </div>
                    )}

                    {(selectedBlock.type === "logo" || selectedBlock.type === "richtext" || selectedBlock.type === "catalogue_link" || selectedBlock.type === "footer") && (
                      <div>
                        <label className={`block text-[10px] font-medium mb-1 ${mutedCls}`}>Subtitle / Note</label>
                        <input
                          type="text"
                          value={selectedBlock.data.subtext || ""}
                          onChange={(e) => updateSelectedBlock({ subtext: e.target.value })}
                          className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                      </div>
                    )}

                    {(selectedBlock.type === "product_image" || selectedBlock.type === "image_text" || selectedBlock.type === "logo") && (
                      <div className="grid grid-cols-1 gap-1.5">
                        <input
                          type="text"
                          value={selectedBlock.data.imageUrl || ""}
                          onChange={(e) => updateSelectedBlock({ imageUrl: e.target.value })}
                          placeholder="Image URL (https://... or /assets/logo.png)"
                          className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                        {selectedBlock.type === "product_image" && (
                          <input
                            type="text"
                            value={selectedBlock.data.caption || ""}
                            onChange={(e) => updateSelectedBlock({ caption: e.target.value })}
                            placeholder="Image caption"
                            className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                          />
                        )}
                      </div>
                    )}

                    {(selectedBlock.type === "button" || selectedBlock.type === "catalogue_link" || selectedBlock.type === "unsubscribe") && (
                      <div className="grid grid-cols-1 gap-1.5">
                        <input
                          type="text"
                          value={selectedBlock.data.buttonLabel || ""}
                          onChange={(e) => updateSelectedBlock({ buttonLabel: e.target.value })}
                          placeholder="Button label"
                          className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                        {selectedBlock.type === "button" && (
                          <input
                            type="text"
                            value={selectedBlock.data.buttonUrl || ""}
                            onChange={(e) => updateSelectedBlock({ buttonUrl: e.target.value })}
                            placeholder="https://... or mailto:sales@..."
                            className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                          />
                        )}
                        {selectedBlock.type === "catalogue_link" && (
                          <>
                            <input
                              type="text"
                              value={selectedBlock.data.linkTitle || ""}
                              onChange={(e) => updateSelectedBlock({ linkTitle: e.target.value })}
                              placeholder="Brochure title"
                              className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                            <input
                              type="text"
                              value={selectedBlock.data.linkUrl || ""}
                              onChange={(e) => updateSelectedBlock({ linkUrl: e.target.value })}
                              placeholder="https://... PDF or catalogue link"
                              className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                          </>
                        )}
                      </div>
                    )}

                    {(selectedBlock.type === "two_column" || selectedBlock.type === "image_text") && (
                      <div className="grid grid-cols-1 gap-1.5">
                        <input
                          type="text"
                          value={selectedBlock.data.leftTitle || ""}
                          onChange={(e) => updateSelectedBlock({ leftTitle: e.target.value })}
                          placeholder="Left / Feature Title"
                          className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                        {selectedBlock.type === "two_column" && (
                          <>
                            <textarea
                              rows={2}
                              value={selectedBlock.data.leftText || ""}
                              onChange={(e) => updateSelectedBlock({ leftText: e.target.value })}
                              placeholder="Left column copy"
                              className={`w-full p-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                            <input
                              type="text"
                              value={selectedBlock.data.rightTitle || ""}
                              onChange={(e) => updateSelectedBlock({ rightTitle: e.target.value })}
                              placeholder="Right Column Title"
                              className={`w-full h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                            <textarea
                              rows={2}
                              value={selectedBlock.data.rightText || ""}
                              onChange={(e) => updateSelectedBlock({ rightText: e.target.value })}
                              placeholder="Right column copy"
                              className={`w-full p-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                          </>
                        )}
                      </div>
                    )}

                    {(selectedBlock.type === "signature" || selectedBlock.type === "contact_info") && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {selectedBlock.type === "signature" && (
                          <>
                            <input
                              type="text"
                              value={selectedBlock.data.senderName || ""}
                              onChange={(e) => updateSelectedBlock({ senderName: e.target.value })}
                              placeholder="Sender Name"
                              className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                            <input
                              type="text"
                              value={selectedBlock.data.senderRole || ""}
                              onChange={(e) => updateSelectedBlock({ senderRole: e.target.value })}
                              placeholder="Designation"
                              className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                            />
                          </>
                        )}
                        <input
                          type="text"
                          value={selectedBlock.data.phone || ""}
                          onChange={(e) => updateSelectedBlock({ phone: e.target.value })}
                          placeholder="Phone"
                          className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                        <input
                          type="text"
                          value={selectedBlock.data.email || ""}
                          onChange={(e) => updateSelectedBlock({ email: e.target.value })}
                          placeholder="Email"
                          className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                        />
                        {selectedBlock.type === "contact_info" && (
                          <input
                            type="text"
                            value={selectedBlock.data.address || ""}
                            onChange={(e) => updateSelectedBlock({ address: e.target.value })}
                            placeholder="Factory / Office address"
                            className={`col-span-2 h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Live Email Preview (Desktop & Mobile) */}
              <div className={`xl:col-span-8 border rounded-[6px] p-3 flex flex-col gap-2.5 ${cardCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Eye className="w-4 h-4" />
                    <span className="text-[12px] font-semibold">Live Responsive Email Preview</span>
                    {signatures.length > 0 && (
                      <span className={`text-[11px] ${mutedCls}`}>({signatures.length} ERP signatures loaded)</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className={`inline-flex rounded-[5px] border p-0.5 ${subCls}`}>
                      <button
                        type="button"
                        onClick={() => setPreviewViewport("desktop")}
                        className={`h-[26px] px-2 rounded-[4px] text-[11px] inline-flex items-center gap-1 ${
                          previewViewport === "desktop" ? primaryBtnCls : mutedCls
                        }`}
                      >
                        <Monitor className="w-3 h-3" /> Desktop
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewViewport("mobile")}
                        className={`h-[26px] px-2 rounded-[4px] text-[11px] inline-flex items-center gap-1 ${
                          previewViewport === "mobile" ? primaryBtnCls : mutedCls
                        }`}
                      >
                        <Smartphone className="w-3 h-3" /> Mobile
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!useRawHtmlOverride) setRawHtmlOverride(compiledEmail.html);
                        setUseRawHtmlOverride((p) => !p);
                      }}
                      className={`h-[26px] px-2 rounded-[4px] border text-[11px] ${cardCls}`}
                    >
                      {useRawHtmlOverride ? "Use Visual Blocks" : "Advanced HTML"}
                    </button>
                  </div>
                </div>

                {useRawHtmlOverride ? (
                  <textarea
                    rows={18}
                    value={rawHtmlOverride}
                    onChange={(e) => setRawHtmlOverride(e.target.value)}
                    className={`w-full p-2.5 rounded-[5px] border font-mono text-[11px] ${inputCls}`}
                  />
                ) : (
                  <div className={`rounded-[6px] border p-3 flex justify-center overflow-x-auto ${subCls}`}>
                    <iframe
                      title="Email Preview"
                      sandbox="allow-same-origin"
                      srcDoc={effectiveHtml}
                      className="bg-white rounded-[6px] border border-[#DADADA] shadow-sm transition-all"
                      style={{
                        width: previewViewport === "mobile" ? "360px" : "100%",
                        maxWidth: "660px",
                        height: "520px",
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: Audience Selection */}
          {(builderMode === "advanced" || wizardStep === 4) && (
            <div className={`border rounded-[6px] p-3 flex flex-col gap-2.5 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold">Target Audience & Consent Protection</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Only opted-in and verified legitimate-interest business contacts receive emails. Suppressed & unsubscribed contacts are automatically excluded at dispatch.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab("contacts")}
                  className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] ${cardCls}`}
                >
                  Import / Manage Contacts →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {segments.length === 0 ? (
                  <div className={`col-span-full p-4 rounded-[5px] border text-[12px] ${subCls}`}>
                    No audience segments created yet. Create one in the <strong>Segments</strong> tab first.
                  </div>
                ) : (
                  segments.map((s) => {
                    const selected = campSegmentId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setCampSegmentId(s.id)}
                        className={`text-left p-3 rounded-[6px] border transition-colors ${
                          selected ? primaryBtnCls + " border-transparent" : subCls
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] font-semibold">{s.name}</span>
                          {selected && <CheckCircle2 className="w-4 h-4" />}
                        </div>
                        <div className={`text-[11px] mt-1 ${selected ? "opacity-80" : mutedCls}`}>
                          Consented audience rule: {JSON.stringify(s.filter_rules || {})}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* STEP 5: Test & Pre-Check */}
          {(builderMode === "advanced" || wizardStep === 5) && (
            <div className={`border rounded-[6px] p-3 flex flex-col gap-3 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold">Pre-Flight Safety Check & Test Email</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Verify subject variables, CTA URLs, and send a preview message before requesting approval.
                  </p>
                </div>
              </div>
              {preflightWarnings.length === 0 ? (
                <div className={`p-2.5 rounded-[5px] border text-[12px] flex items-center gap-2 ${isDark ? "border-emerald-800 bg-emerald-950/40 text-emerald-300" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  All pre-flight campaign checks pass (subject, company branding, mandatory compliance blocks, and segment).
                </div>
              ) : (
                <div className={`p-2.5 rounded-[5px] border text-[12px] flex flex-col gap-1 ${isDark ? "border-amber-800 bg-amber-950/40 text-amber-300" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
                  {preflightWarnings.map((w, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {w}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="test-recipient@yourdomain.in"
                  className={`h-[32px] px-2.5 rounded-[5px] border text-[12px] w-64 ${inputCls}`}
                />
                <button
                  type="button"
                  disabled={busy || !canManage}
                  onClick={async () => {
                    const saved = editingId ? { id: editingId } : await handleSaveDraft();
                    if (!saved?.id) return;
                    try {
                      const r = await postAction({ action: "send_test", campaignId: saved.id, testEmail });
                      notify.success(
                        r.mocked
                          ? `Simulated test email recorded for ${testEmail} (Local Mock Mode).`
                          : `Test email submitted for ${testEmail}.`
                      );
                    } catch (err: any) {
                      notify.error(err?.message || "Test send failed.");
                    }
                  }}
                  className={`h-[32px] px-3 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 ${primaryBtnCls}`}
                >
                  <Send className="w-3.5 h-3.5" /> Send Test Email
                </button>
              </div>
            </div>
          )}

          {/* STEP 6: Governance Approval */}
          {(builderMode === "advanced" || wizardStep === 6) && (
            <div className={`border rounded-[6px] p-3 flex flex-wrap items-center justify-between gap-3 ${cardCls}`}>
              <div>
                <h3 className="text-[13px] font-semibold">Governance & Peer Approval</h3>
                <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                  Current status: <strong>{editingCampaign?.status || "Unsaved Draft"}</strong>. Sales creators cannot self-approve their own campaign; an Admin or peer approver must sign off. Material edits reset approval.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManage && (!editingCampaign || ["Draft", "Paused"].includes(editingCampaign.status)) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const saved = await handleSaveDraft();
                      if (!saved?.id) return;
                      try {
                        await postAction({ action: "submit_for_approval", campaignId: saved.id });
                        notify.success("Campaign submitted for approval.");
                        await refresh();
                      } catch (err: any) {
                        notify.error(err?.message || "Submit for approval failed.");
                      }
                    }}
                    className={`h-[32px] px-3 rounded-[5px] border text-[12px] font-medium ${cardCls}`}
                  >
                    Save & Submit for Approval
                  </button>
                )}
                {canApprove && editingCampaign?.status === "PendingApproval" && (isAdmin || editingCampaign.created_by !== currentUser.id) && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        postAction({ action: "approve", campaignId: editingCampaign.id })
                          .then(() => {
                            notify.success("Campaign approved for dispatch.");
                            refresh();
                          })
                          .catch((e) => notify.error(e.message))
                      }
                      className={`h-[32px] px-3 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
                    >
                      Approve Campaign
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        postAction({ action: "reject", campaignId: editingCampaign.id, note: "Changes requested" })
                          .then(() => {
                            notify.warning("Returned to Draft.");
                            refresh();
                          })
                          .catch((e) => notify.error(e.message))
                      }
                      className={`h-[32px] px-3 rounded-[5px] border text-[12px] ${cardCls}`}
                    >
                      Return to Draft
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* STEP 7: Schedule & Launch */}
          {(builderMode === "advanced" || wizardStep === 7) && (
            <div className={`border rounded-[6px] p-3 flex flex-col gap-3 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold">Launch or Schedule Campaign Dispatch</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Requires an Approved campaign, valid consented segment, and verified sender/quota.
                  </p>
                </div>
                <span className={`text-[11px] px-2 py-0.5 rounded-[4px] border ${subCls}`}>
                  Daily quota left: {Math.max(0, Number(providerStatus?.dailyLimit || 300) - sentToday)} emails
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-[12px]">
                  <input type="radio" checked={campModeSend === "now"} onChange={() => setCampModeSend("now")} />
                  <span>Send First Batch Immediately</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[12px]">
                  <input type="radio" checked={campModeSend === "schedule"} onChange={() => setCampModeSend("schedule")} />
                  <span>Schedule Time</span>
                </label>
                {campModeSend === "schedule" && (
                  <input
                    type="datetime-local"
                    value={campScheduleAt}
                    onChange={(e) => setCampScheduleAt(e.target.value)}
                    className={`h-[32px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !canSend || !editingCampaign || editingCampaign.approval_status !== "Approved"}
                  onClick={async () => {
                    if (!editingCampaign?.id) return;
                    try {
                      const r = await postAction({
                        action: "schedule_or_send",
                        campaignId: editingCampaign.id,
                        mode: campModeSend,
                        scheduledAt: campScheduleAt || undefined,
                      });
                      notify.success(
                        campModeSend === "now"
                          ? `Queued ${r.insertedRecs} consented recipients & triggered dispatch batch.`
                          : `Campaign scheduled for ${r.scheduledAt} (${r.insertedRecs} recipients).`
                      );
                      await refresh();
                      setTab("overview");
                    } catch (err: any) {
                      notify.error(err?.message || "Dispatch failed.");
                    }
                  }}
                  className={`h-[32px] px-3.5 rounded-[5px] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 ${primaryBtnCls}`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  {campModeSend === "now" ? "Launch Campaign Now" : "Schedule Approved Campaign"}
                </button>
                {editingCampaign && editingCampaign.approval_status !== "Approved" && (
                  <span className={`text-[11px] ${mutedCls}`}>
                    Approval required before launch button becomes active.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Guided Prev / Next Footer */}
          {builderMode === "guided" && (
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={wizardStep <= 1}
                onClick={() => setWizardStep((s) => Math.max(1, s - 1))}
                className={`h-[30px] px-3 rounded-[5px] border text-[12px] disabled:opacity-40 ${cardCls}`}
              >
                ← Previous Step
              </button>
              <button
                type="button"
                disabled={wizardStep >= 7}
                onClick={() => setWizardStep((s) => Math.min(7, s + 1))}
                className={`h-[30px] px-3 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1 disabled:opacity-40 ${primaryBtnCls}`}
              >
                Next Step <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONTACTS + EXCEL/CSV IMPORT + SAMPLE CSV */}
      {tab === "contacts" && (
        <div className="flex flex-col gap-3">
          {/* Import & Quick Actions Card */}
          <div className={`border rounded-[6px] p-3 flex flex-col gap-3 ${cardCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold">Audience Contact Master & Spreadsheet Importer</h3>
                <p className={`text-[11px] ${mutedCls}`}>
                  Import from Excel (.xlsx), CSV, ERP Client Master, or add individually. Existing unsubscribed/suppressed emails stay protected automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                    e.target.value = "";
                  }}
                />
                {canManage && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`h-[30px] px-2.5 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 ${primaryBtnCls}`}
                  >
                    <Upload className="w-3.5 h-3.5" /> Import Excel / CSV
                  </button>
                )}
                {canManage && canImportClients && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      postAction({ action: "import_contacts", source: "erp_clients", consentStatus: "legitimate_interest" })
                        .then((r) => {
                          setImportSummary(r.summary);
                          notify.success(`ERP Clients imported: ${r.summary.inserted} new, ${r.summary.updated} updated.`);
                          refresh();
                        })
                        .catch((e) => notify.error(e.message))
                    }
                    className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls}`}
                  >
                    <Building2 className="w-3.5 h-3.5" /> Import ERP Clients
                  </button>
                )}
                <button
                  type="button"
                  onClick={downloadSampleCsv}
                  className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls}`}
                >
                  <Download className="w-3.5 h-3.5" /> Sample CSV
                </button>
                <button
                  type="button"
                  onClick={exportContactsCsv}
                  className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls}`}
                >
                  <Download className="w-3.5 h-3.5" /> Export Filtered
                </button>
              </div>
            </div>

            {importSummary && (
              <div className={`p-2.5 rounded-[5px] border text-[12px] flex flex-wrap gap-3 ${subCls}`}>
                <span>Inserted: <strong>{importSummary.inserted}</strong></span>
                <span>Updated: <strong>{importSummary.updated}</strong></span>
                <span>Invalid Emails: <strong>{importSummary.invalid}</strong></span>
                <span>Batch Duplicates: <strong>{importSummary.duplicates}</strong></span>
                <span>Protected Suppressed: <strong>{importSummary.skippedSuppressed || 0}</strong></span>
              </div>
            )}

            {/* Column Mapper Preview when file uploaded */}
            {importHeaders.length > 0 && (
              <div className={`border rounded-[6px] p-3 flex flex-col gap-3 ${subCls}`}>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold">
                    Map Columns ({importRawRows.length} rows ready)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setImportHeaders([]);
                      setImportRawRows([]);
                    }}
                    className="text-[11px] underline"
                  >
                    Cancel Import
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {[
                    ["email", "Email *"],
                    ["name", "Contact Name"],
                    ["company", "Company Name"],
                    ["phone", "Phone"],
                    ["department", "Department"],
                    ["designation", "Designation"],
                    ["industry", "Industry"],
                    ["city", "City"],
                    ["state", "State"],
                    ["country", "Country"],
                    ["category", "Category"],
                    ["tags", "Tags (; separated)"],
                  ].map(([key, label]) => (
                    <div key={key}>
                      <label className={`block text-[10px] font-medium mb-0.5 ${mutedCls}`}>{label}</label>
                      <select
                        value={colMap[key] || ""}
                        onChange={(e) => setColMap((prev) => ({ ...prev, [key]: e.target.value }))}
                        className={`w-full h-[28px] px-1.5 rounded-[4px] border text-[11px] ${inputCls}`}
                      >
                        <option value="">-- Skip --</option>
                        {importHeaders.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <label className={`block text-[10px] font-medium mb-0.5 ${mutedCls}`}>Consent Status for Imported Rows</label>
                    <select
                      value={importConsent}
                      onChange={(e) => setImportConsent(e.target.value as any)}
                      className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                    >
                      <option value="pending_consent">Pending Consent (Safe default — requires review)</option>
                      <option value="legitimate_interest">B2B Legitimate Interest (Eligible)</option>
                      <option value="opted_in">Verified Opted-In (Eligible)</option>
                    </select>
                  </div>
                  <div>
                    <label className={`block text-[10px] font-medium mb-0.5 ${mutedCls}`}>Source Reference</label>
                    <input
                      type="text"
                      value={importSourceNote}
                      onChange={(e) => setImportSourceNote(e.target.value)}
                      className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={commitSpreadsheetImport}
                    className={`self-end h-[30px] px-3.5 rounded-[5px] text-[12px] font-semibold ${primaryBtnCls}`}
                  >
                    Confirm & Import {importRawRows.length} Contacts
                  </button>
                </div>
              </div>
            )}

            {/* Quick Single Contact Add */}
            {canManage && (
              <div className={`grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
                <input
                  type="email"
                  value={quickContactEmail}
                  onChange={(e) => setQuickContactEmail(e.target.value)}
                  placeholder="Quick add email*"
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                />
                <input
                  type="text"
                  value={quickContactName}
                  onChange={(e) => setQuickContactName(e.target.value)}
                  placeholder="Contact name"
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                />
                <input
                  type="text"
                  value={quickContactCompany}
                  onChange={(e) => setQuickContactCompany(e.target.value)}
                  placeholder="Company"
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                />
                <input
                  type="text"
                  value={quickContactCategory}
                  onChange={(e) => setQuickContactCategory(e.target.value)}
                  placeholder="Category"
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                />
                <button
                  type="button"
                  disabled={busy || !quickContactEmail.trim()}
                  onClick={() =>
                    postAction({
                      action: "import_contacts",
                      rows: [
                        {
                          email: quickContactEmail.trim(),
                          name: quickContactName.trim(),
                          company: quickContactCompany.trim(),
                          category: quickContactCategory.trim() || "General",
                          consentStatus: "opted_in",
                          consentSource: "Manual Single Entry",
                        },
                      ],
                    })
                      .then(() => {
                        setQuickContactEmail("");
                        setQuickContactName("");
                        setQuickContactCompany("");
                        notify.success("Contact saved as Opted-In.");
                        refresh();
                      })
                      .catch((e) => notify.error(e.message))
                  }
                  className={`h-[30px] px-3 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
                >
                  + Add Contact
                </button>
              </div>
            )}
          </div>

          {/* Contacts Table */}
          <div className={`border rounded-[6px] overflow-hidden ${cardCls}`}>
            <div className={`p-3 border-b flex flex-wrap items-center justify-between gap-2 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <span className="text-[12px] font-semibold">Contacts ({filteredContacts.length})</span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2 ${mutedCls}`} />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search email, company, city, tag..."
                    className={`h-[30px] pl-8 pr-3 rounded-[5px] border text-[12px] w-56 ${inputCls}`}
                  />
                </div>
                <select
                  value={consentFilter}
                  onChange={(e) => setConsentFilter(e.target.value)}
                  className={`h-[30px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
                >
                  <option value="ALL">All Consent Statuses</option>
                  <option value="opted_in">Opted-In</option>
                  <option value="legitimate_interest">Legitimate Interest</option>
                  <option value="pending_consent">Pending Consent</option>
                  <option value="unsubscribed">Unsubscribed</option>
                  <option value="suppressed">Suppressed</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className={`text-[11px] uppercase ${subCls} ${mutedCls}`}>
                  <tr>
                    <th className="px-3 py-2 font-medium">Contact</th>
                    <th className="px-3 py-2 font-medium">Company & Category</th>
                    <th className="px-3 py-2 font-medium">Attributes / Tags</th>
                    <th className="px-3 py-2 font-medium">Consent Status</th>
                    <th className="px-3 py-2 font-medium text-right">Update</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDark ? "divide-[#242424]" : "divide-[#EBEBEB]"}`}>
                  {filteredContacts.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2">
                        <div className="font-medium">{c.email}</div>
                        <div className={`text-[11px] ${mutedCls}`}>{c.name || "—"} {c.phone ? `· ${c.phone}` : ""}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{c.company || "—"}</div>
                        <div className={`text-[11px] ${mutedCls}`}>{c.category || "General"}</div>
                      </td>
                      <td className="px-3 py-2 max-w-[240px]">
                        <div className="flex flex-wrap gap-1">
                          {(Array.isArray(c.tags) ? c.tags : []).slice(0, 6).map((t: string, i: number) => (
                            <span key={i} className={`px-1.5 py-0.5 rounded text-[10px] border ${subCls}`}>{t}</span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-[4px] border text-[11px] ${subCls}`}>
                          {c.consent_status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {canManage && (
                          <select
                            value={c.consent_status}
                            disabled={["unsubscribed", "suppressed"].includes(c.consent_status) && !isAdmin}
                            onChange={(e) =>
                              postAction({
                                action: "update_contact_consent",
                                contactId: c.id,
                                consentStatus: e.target.value,
                              })
                                .then(() => {
                                  notify.success("Consent updated.");
                                  refresh();
                                })
                                .catch((err) => notify.error(err.message))
                            }
                            className={`h-[26px] px-1.5 rounded-[4px] border text-[11px] ${inputCls}`}
                          >
                            <option value="opted_in">Opted-In</option>
                            <option value="legitimate_interest">Legitimate Interest</option>
                            <option value="pending_consent">Pending Consent</option>
                            <option value="unsubscribed">Unsubscribe</option>
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SEGMENTS */}
      {tab === "segments" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {canManage && (
            <div className={`lg:col-span-4 border rounded-[6px] p-3 flex flex-col gap-2.5 ${cardCls}`}>
              <h3 className="text-[13px] font-semibold">Create Audience Segment</h3>
              <input
                type="text"
                value={segName}
                onChange={(e) => setSegName(e.target.value)}
                placeholder="Segment name (e.g. Automotive Buyers)"
                className={`h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
              />
              <input
                type="text"
                value={segCategory}
                onChange={(e) => setSegCategory(e.target.value)}
                placeholder="Optional Category filter (blank = all)"
                className={`h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
              />
              <select
                value={segConsentFilter}
                onChange={(e) => setSegConsentFilter(e.target.value as any)}
                className={`h-[32px] px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="all_eligible">Opted-In + Legitimate Interest (Recommended)</option>
                <option value="opted_in">Explicitly Opted-In Only</option>
                <option value="legitimate_interest">Legitimate Interest Only</option>
              </select>
              <button
                type="button"
                disabled={busy || !segName.trim()}
                onClick={() =>
                  postAction({
                    action: "create_segment",
                    name: segName.trim(),
                    filterRules: {
                      ...(segCategory.trim() ? { category: segCategory.trim() } : {}),
                      ...(segConsentFilter === "opted_in" ? { consent: "opted_in" } : {}),
                      ...(segConsentFilter === "legitimate_interest" ? { consent: "legitimate_interest" } : {}),
                    },
                  })
                    .then(() => {
                      setSegName("");
                      setSegCategory("");
                      notify.success("Audience segment created.");
                      refresh();
                    })
                    .catch((e) => notify.error(e.message))
                }
                className={`h-[32px] px-3 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
              >
                Create Segment
              </button>
            </div>
          )}

          <div className={`${canManage ? "lg:col-span-8" : "lg:col-span-12"} border rounded-[6px] p-3 flex flex-col gap-2 ${cardCls}`}>
            <h3 className="text-[13px] font-semibold">Saved Segments ({segments.length})</h3>
            {segments.map((s) => (
              <div key={s.id} className={`border rounded-[5px] p-2.5 flex items-center justify-between gap-2 ${subCls}`}>
                <div>
                  <div className="text-[12px] font-semibold">{s.name}</div>
                  <div className={`text-[11px] ${mutedCls}`}>Rules: {JSON.stringify(s.filter_rules || {})}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCampSegmentId(s.id);
                    setTab("builder");
                    setWizardStep(4);
                  }}
                  className={`h-[26px] px-2.5 rounded-[4px] border text-[11px] ${cardCls}`}
                >
                  Select in Builder
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: SUPPRESSIONS */}
      {tab === "suppressions" && (
        <div className="flex flex-col gap-3">
          {canManage && (
            <div className={`border rounded-[6px] p-3 flex flex-wrap items-center gap-2 ${cardCls}`}>
              <input
                type="email"
                value={suppEmail}
                onChange={(e) => setSuppEmail(e.target.value)}
                placeholder="Suppress email permanently..."
                className={`h-[32px] px-2.5 rounded-[5px] border text-[12px] w-64 ${inputCls}`}
              />
              <input
                type="text"
                value={suppReason}
                onChange={(e) => setSuppReason(e.target.value)}
                placeholder="Reason (e.g. client_request)"
                className={`h-[32px] px-2.5 rounded-[5px] border text-[12px] w-48 ${inputCls}`}
              />
              <button
                type="button"
                disabled={busy || !suppEmail.trim()}
                onClick={() =>
                  postAction({ action: "add_suppression", email: suppEmail.trim(), reason: suppReason.trim() })
                    .then(() => {
                      setSuppEmail("");
                      notify.success("Email added to Do-Not-Email suppression registry.");
                      refresh();
                    })
                    .catch((e) => notify.error(e.message))
                }
                className={`h-[32px] px-3 rounded-[5px] text-[12px] font-medium ${primaryBtnCls}`}
              >
                Add to Suppression List
              </button>
            </div>
          )}

          <div className={`border rounded-[6px] overflow-hidden ${cardCls}`}>
            <table className="w-full text-left text-[12px]">
              <thead className={`text-[11px] uppercase ${subCls} ${mutedCls}`}>
                <tr>
                  <th className="px-3 py-2 font-medium">Suppressed Email</th>
                  <th className="px-3 py-2 font-medium">Reason</th>
                  <th className="px-3 py-2 font-medium">Recorded At</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isDark ? "divide-[#242424]" : "divide-[#EBEBEB]"}`}>
                {suppressions.map((u) => (
                  <tr key={u.id}>
                    <td className="px-3 py-2 font-medium">{u.email}</td>
                    <td className={`px-3 py-2 ${mutedCls}`}>{u.reason || "unsubscribed"}</td>
                    <td className={`px-3 py-2 ${mutedCls}`}>{u.unsubscribed_at ? new Date(u.unsubscribed_at).toLocaleString() : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: ADMIN BREVO SETUP WIZARD */}
      {tab === "provider" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className={`lg:col-span-6 border rounded-[6px] p-3 flex flex-col gap-3 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold">Brevo Integration & Live Connection Check</h3>
              <button
                type="button"
                onClick={verifyBrevoLive}
                disabled={liveChecking}
                className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] font-medium inline-flex items-center gap-1 ${cardCls}`}
              >
                <RefreshCw className={`w-3 h-3 ${liveChecking ? "animate-spin" : ""}`} />
                {liveChecking ? "Verifying..." : "Verify Live Connection"}
              </button>
            </div>

            {liveCheck && (
              <div className={`p-2.5 rounded-[5px] border text-[12px] ${subCls}`}>
                <div className="font-semibold">State: {liveCheck.state}</div>
                <div className={`text-[11px] mt-0.5 ${mutedCls}`}>{liveCheck.details}</div>
                {liveCheck.blockerReason && (
                  <div className={`text-[11px] mt-1 font-medium ${isDark ? "text-amber-300" : "text-amber-800"}`}>
                    Action needed: {liveCheck.blockerReason}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Verified Sender Email</label>
                <input
                  type="email"
                  value={cfgSenderEmail}
                  onChange={(e) => setCfgSenderEmail(e.target.value)}
                  disabled={!isAdmin}
                  placeholder="campaigns@avenautomation.in"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Sender Display Name</label>
                <input
                  type="text"
                  value={cfgSenderName}
                  onChange={(e) => setCfgSenderName(e.target.value)}
                  disabled={!isAdmin}
                  placeholder="AVEN Industrial Automation"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Brevo v3 API Key (Stored Encrypted)</label>
                <input
                  type="password"
                  value={cfgApiKey}
                  onChange={(e) => setCfgApiKey(e.target.value)}
                  disabled={!isAdmin}
                  placeholder="Leave blank to keep existing key"
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              <div>
                <label className={`block text-[11px] font-medium mb-1 ${mutedCls}`}>Daily Cap (Max 300 Free Tier)</label>
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={cfgDailyLimit}
                  onChange={(e) => setCfgDailyLimit(Math.min(300, Math.max(1, Number(e.target.value) || 300)))}
                  disabled={!isAdmin}
                  className={`w-full h-[32px] px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
            </div>

            {isAdmin ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  postAction({
                    action: "save_provider_config",
                    providerKey: "brevo",
                    senderEmail: cfgSenderEmail.trim(),
                    senderName: cfgSenderName.trim(),
                    apiKey: cfgApiKey.trim() || undefined,
                    dailyLimit: cfgDailyLimit,
                  })
                    .then(() => {
                      setCfgApiKey("");
                      notify.success("Brevo provider settings saved. Click Verify Live Connection to test.");
                      refresh();
                    })
                    .catch((e) => notify.error(e.message))
                }
                className={`h-[32px] px-3.5 rounded-[5px] text-[12px] font-medium self-start ${primaryBtnCls}`}
              >
                Save Brevo Configuration
              </button>
            ) : (
              <p className={`text-[11px] ${mutedCls}`}>
                Only Administrators can edit provider keys and sender configuration.
              </p>
            )}
          </div>

          <div className={`lg:col-span-6 border rounded-[6px] p-3 flex flex-col gap-2.5 ${cardCls}`}>
            <h3 className="text-[13px] font-semibold">Admin Setup Checklist (Free-Tier Brevo + Webhooks)</h3>
            <ol className={`text-[12px] space-y-2 list-decimal pl-4 ${mutedCls}`}>
              <li>
                <strong className={isDark ? "text-white" : "text-black"}>Create Free Brevo Account:</strong>{" "}
                Free plan allows up to <strong>300 emails/day</strong> cleanly without credit card charges.
              </li>
              <li>
                <strong className={isDark ? "text-white" : "text-black"}>Verify Domain & Sender:</strong>{" "}
                In Brevo → <em>Senders, Domains & Dedicated IPs</em>, add your domain’s <strong>SPF + DKIM TXT</strong> DNS records so emails do not land in spam.
              </li>
              <li>
                <strong className={isDark ? "text-white" : "text-black"}>Create API v3 Key:</strong>{" "}
                In Brevo → <em>SMTP & API → API Keys</em>, generate a key and save it on the left (encrypted in PostgreSQL) or set <code>BREVO_API_KEY</code> in Vercel.
              </li>
              <li>
                <strong className={isDark ? "text-white" : "text-black"}>Configure Delivery Webhook:</strong>{" "}
                In Brevo → <em>Transactional → Settings → Webhooks</em>, add URL{" "}
                <code className="px-1 rounded border">https://aven360.avenautomation.in/api/mail/campaigns/webhook</code>{" "}
                for <code>delivered</code>, <code>deferred</code>, <code>soft_bounce</code>, <code>hard_bounce</code>, <code>spam</code>, and <code>unsubscribed</code>, and pass your <code>BREVO_WEBHOOK_SECRET</code> in header <code>x-webhook-secret</code> (or query <code>?token=...</code>).
              </li>
              <li>
                <strong className={isDark ? "text-white" : "text-black"}>Scheduling on Vercel:</strong>{" "}
                Immediate Launch from the UI processes batches directly via API. Note that <strong>Vercel Hobby</strong> limits automated cron triggers to once per day, whereas <strong>Vercel Pro</strong> (or an external cron hitting <code>/api/cron/process</code> with <code>CRON_SECRET</code>) supports frequent scheduled execution.
              </li>
            </ol>
          </div>
        </div>
      )}

      {/* Delivery Report Modal */}
      {reportModalCampaign && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3">
          <div className={`w-full max-w-3xl max-h-[85vh] border rounded-[8px] flex flex-col overflow-hidden ${cardCls}`}>
            <div className={`p-3 border-b flex items-center justify-between gap-2 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <div>
                <h3 className="text-[13px] font-semibold">Delivery Report — {reportModalCampaign.name}</h3>
                <p className={`text-[11px] ${mutedCls}`}>
                  Honest tracking: “Submitted to Provider” becomes “Verified Delivered” only upon signed Brevo webhook confirmation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportModalCampaign(null)}
                className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] ${cardCls}`}
              >
                Close
              </button>
            </div>
            <div className="p-3 overflow-y-auto flex-1">
              {reportLoading ? (
                <div className={`text-[12px] py-6 text-center ${mutedCls}`}>Loading recipient delivery events...</div>
              ) : reportRecipients.length === 0 ? (
                <div className={`text-[12px] py-6 text-center ${mutedCls}`}>
                  No recipients queued for this campaign yet (or campaign has not launched).
                </div>
              ) : (
                <table className="w-full text-left text-[12px]">
                  <thead className={`text-[11px] uppercase ${subCls} ${mutedCls}`}>
                    <tr>
                      <th className="px-2.5 py-2">Recipient</th>
                      <th className="px-2.5 py-2">Honest Status</th>
                      <th className="px-2.5 py-2">Message ID / Error</th>
                      <th className="px-2.5 py-2">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? "divide-[#242424]" : "divide-[#EBEBEB]"}`}>
                    {reportRecipients.map((r) => (
                      <tr key={r.id}>
                        <td className="px-2.5 py-2">
                          <div className="font-medium">{r.email}</div>
                          <div className={`text-[11px] ${mutedCls}`}>{r.contact_name || "—"} {r.company_name ? `· ${r.company_name}` : ""}</div>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-[4px] border text-[11px] ${subCls}`}>
                            {humanStatusLabel(r.status)}
                          </span>
                        </td>
                        <td className={`px-2.5 py-2 text-[11px] max-w-[220px] truncate ${mutedCls}`}>
                          {r.last_error || r.provider_message_id || "—"}
                        </td>
                        <td className={`px-2.5 py-2 text-[11px] whitespace-nowrap ${mutedCls}`}>
                          {r.bounced_at
                            ? new Date(r.bounced_at).toLocaleString()
                            : r.sent_at
                            ? new Date(r.sent_at).toLocaleString()
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      <LazyReportDialog
        isOpen={reportDialogOpen}
        onClose={() => setReportDialogOpen(false)}
        theme={theme}
        currentUser={currentUser}
        module="campaigns"
        reportOptions={[{ value: "campaign_summary", label: "aMail Campaigns Summary" }]}
        defaultReportType="campaign_summary"
        onEmailReport={onEmailReport}
      />
    </div>
  );
}
