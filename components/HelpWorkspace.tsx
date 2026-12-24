"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  Mail,
  Megaphone,
  MessageSquare,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { User } from "../lib/types";
import {
  canAccessCampaigns,
  canAccessConnect,
  canAccessCrm,
  canAccessFinance,
  canAccessMail,
  canAccessManufacture,
  canAccessProjects,
  canAccessPurchaseOrders,
  canAccessService,
  canAccessStore,
} from "../lib/permissions";

export type HelpSectionId =
  | "all"
  | "crm"
  | "procurement"
  | "projects"
  | "store"
  | "service"
  | "finance"
  | "connect"
  | "mail"
  | "campaigns"
  | "security";

interface HelpWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  initialSection?: HelpSectionId;
  onNavigateModule?: (view: "connect" | "mail" | "personal_settings" | "overview") => void;
}

interface GuideArticle {
  id: string;
  section: HelpSectionId;
  title: string;
  audience: string;
  summary: string;
  steps: string[];
  tips: string[];
}

const GUIDE_ARTICLES: GuideArticle[] = [
  {
    id: "connect_chat_files",
    section: "connect",
    title: "Using aConnect Messaging, Teams & Channels",
    audience: "All Staff & Managers",
    summary:
      "Send 1-to-1 direct messages, collaborate in project groups or department channels, share files/photos, and keep conversations organized without switching tabs.",
    steps: [
      "Pick a filter chip in the left rail (All, Unread, Favourites, Groups, @) or collapse/expand sections as needed.",
      "Click + New to start a Direct Chat, Create Group, Schedule a Meeting, or Request a Management Report.",
      "Use Chat | Files | Photos at the top of any thread to browse all paginated documents and images shared in that conversation.",
      "Hover or tap a message to Reply, React with an Emoji, Pin important instructions, Copy link, or Delete your own message.",
      "Watch live file upload progress right above the message box — you can Cancel an upload mid-way or click Retry if a connection drops.",
    ],
    tips: [
      "Private attachments are stored separately from your browser history and only conversation members can view or download them.",
      "Switching between Chats, Teams, or Activity clears stale messages automatically so you never reply into the wrong thread.",
    ],
  },
  {
    id: "connect_mobile_nav",
    section: "connect",
    title: "aConnect Mobile Experience",
    audience: "Phone & Tablet Users",
    summary:
      "Navigate Chats, Teams, Activity, Meetings, and Directory comfortably using the native bottom bar and floating + button.",
    steps: [
      "Tap Chats, Teams, Activity, Meetings, or Directory along the bottom navigation bar.",
      "Tap the floating + button to immediately start a new message, group, or meeting.",
      "Opening any conversation switches to full-screen mode with an accessible Back button that remembers your scroll position.",
    ],
    tips: [
      "The message composer respects your phone's bottom safe area and virtual keyboard so Send stays easy to tap.",
    ],
  },
  {
    id: "mail_zoho_inbox",
    section: "mail",
    title: "Managing Inbox, Search & Replies in aMail",
    audience: "Sales, Purchase, Accounts & Admin",
    summary:
      "Read, search, reply, attach official AVEN PDFs (Quotations, PI, TI, Purchase Orders), and send emails directly from your authorized company Zoho Mail mailboxes.",
    steps: [
      "Select an authorized mailbox at the top bar, then pick a folder (Inbox, Sent, Drafts, or custom folders).",
      "Use the Search box to filter emails by subject or sender — click the X icon inside the box anytime to clear the filter.",
      "Open an email to Reply, Reply All, or Forward, or click Compose to start a fresh multi-tab email.",
      "Inside Compose, use Quote PDF / PI PDF / TI PDF / PO PDF buttons to attach vector PDFs without leaving aMail.",
    ],
    tips: [
      "Inbox renders cached emails immediately and refreshes Zoho folders in the background.",
      "Only mailboxes assigned to you by an Administrator are accessible.",
    ],
  },
  {
    id: "campaigns_guided_flow",
    section: "campaigns",
    title: "Launching Safe B2B Campaigns in Guided Mode",
    audience: "Admin & Authorized Sales",
    summary:
      "Create branded industrial emails with 15 visual blocks, multi-company logos, Excel/CSV contact lists, peer approval, and Brevo delivery webhooks.",
    steps: [
      "Contacts tab: Import ERP Clients or upload an .xlsx/.csv file (use Sample CSV for reference), then map columns like Email, Name, Company, Department, and City.",
      "Segments tab: Create a target segment filtering only opted-in or verified legitimate-interest business contacts.",
      "Campaign Builder -> Guided Mode: Step through 1) Setup & Company Profile branding, 2) Industrial Template, 3) Visual Block Editor, 4) Audience, 5) Test Send, 6) Approval, and 7) Launch.",
      "Submit your draft for approval. For governance safety, a peer Approver or Admin signs off before sending — and editing an Approved campaign automatically resets approval.",
      "Track real results under Report: 'Submitted to Provider' means Brevo accepted the email; 'Verified Delivered' updates when Brevo's webhook confirms delivery.",
    ],
    tips: [
      "Mandatory Footer and Unsubscribe blocks stay locked at the bottom so compliance links are never removed accidentally.",
      "Free-tier Brevo accounts include up to 300 emails per day. Use Verify Brevo Live to check remaining credits anytime.",
    ],
  },
  {
    id: "security_passkeys_sessions",
    section: "security",
    title: "Passkeys, Session Timers & Safe Recovery",
    audience: "All Authenticated Staff",
    summary:
      "Protect ERP records with Passkeys, TOTP Authenticator codes, trusted devices, and automatic idle locking.",
    steps: [
      "Open aSettings from the sidebar (or click the Key icon in the top header) to enroll your Primary and Backup Passkeys or Authenticator App.",
      "In aConnect mobile/desktop, click Lock if stepping away; unlock communication sessions using your verified Passkey.",
    ],
    tips: [
      "Communication-only sessions cannot access Quotations, Finance, Purchase Orders, or Payroll unless unlocked.",
    ],
  },
  {
    id: "v3_crm_pipeline",
    section: "crm",
    title: "aCRM Leads, Site Visits & Quotation Conversion",
    audience: "Sales, Presales & Admin",
    summary: "Capture enquiries once with automatic GSTIN/email/phone duplicate detection, log site visits, and convert to aQuote without retyping.",
    steps: [
      "Open Sales -> aCRM -> New Enquiry. Review any duplicate warning before confirming.",
      "Move stages from New Enquiry -> Qualified -> Requirement Confirmed -> Quotation Sent -> Negotiation -> Won/Lost.",
      "Click Quote on any enquiry to launch aQuote with prefilled customer details.",
    ],
    tips: ["Customer 360 aggregates quotations, projects, and service tickets in one view."],
  },
  {
    id: "v3_po_mandatory_approval",
    section: "procurement",
    title: "aPurchase & Mandatory Admin PO Approval Workflow",
    audience: "Purchase, Store, Accounts & Admin",
    summary: "Create PRs, compare supplier RFQs, route every PO (including Admin-created POs) through explicit Admin review, and record GRN + 3-Way Match.",
    steps: [
      "Every new or materially edited PO starts as Draft. Click Submit for Approval.",
      "An Administrator explicitly reviews and approves the PO via Approval Centre or aPurchase.",
      "Final supplier PO PDF export and email dispatch unlock only after explicit Admin approval on the current version.",
    ],
    tips: ["3-Way Match verifies PO amount, Accepted GRN, and Supplier Invoice to prevent duplicate vendor billing."],
  },
  {
    id: "v3_store_and_mfg",
    section: "projects",
    title: "aProject, Locked Drawings, aStore & aManufacture",
    audience: "Project Engineers, Production & Store",
    summary: "Manage project milestones, lock approved production drawings, check BOM shortages via MRP, and track multi-warehouse stock movements.",
    steps: [
      "Register GA/production drawings in aProject -> Engineering Drawings and approve to lock for production.",
      "Build BOMs in aManufacture and run MRP Check to auto-detect Store shortages.",
      "Issue raw materials atomically to Work Orders and record QC & Installation Handover.",
    ],
    tips: ["Completed installation handovers automatically seed Equipment & Warranty records in aService."],
  },
  {
    id: "v3_service_amc",
    section: "service",
    title: "aService — Warranty, Service Tickets & AMC Contracts",
    audience: "Service Engineers & Admin",
    summary: "Log service complaints against serialized machinery with automatic warranty checking and track recurring AMC contracts.",
    steps: [
      "Select Installed Equipment when opening a ticket so warranty coverage is verified automatically.",
      "Track AMC renewal end dates and preventive maintenance schedules under AMC Contracts.",
    ],
    tips: ["Under-warranty breakdowns are flagged automatically before dispatch."],
  },
  {
    id: "v3_double_entry",
    section: "finance",
    title: "aFinance — Double-Entry Ledgers, Statements & Tally Export",
    audience: "Accounts & Admin",
    summary: "Maintain Chart of Accounts, post paise-balanced journals, view Trial Balance/P&L/Balance Sheet, and export Tally XML vouchers.",
    steps: [
      "Keep Ledgers in staging until opening balances are verified, then Admin clicks Activate Ledgers.",
      "Post balanced Debit = Credit vouchers and export Tally XML anytime.",
    ],
    tips: ["Unbalanced entries are rejected automatically at the API boundary."],
  },
  {
    id: "v31_my_workspace",
    section: "security",
    title: "My Workspace — Self-Service Tasks, Daily Updates & Custody",
    audience: "All Employees",
    summary: "View your assigned Today / Upcoming / Overdue tasks, submit daily work updates with hours, track leave approvals, and verify issued company assets.",
    steps: [
      "Open aPeople -> My Workspace to see your task accountability scorecard, due dates, and linked projects.",
      "Submit your daily work summary & hours; task completion notes and evidence stay linked to the order/project.",
      "Apply for leave or inspect reimbursement settlements directly from your self-service portal.",
    ],
    tips: ["Managers can switch employees via Employee 360; staff remain strictly scoped to their own workspace."],
  },
  {
    id: "v31_order_tracking_variations",
    section: "projects",
    title: "Smart Order Tracking, 6 Workflows & Scope Variations",
    audience: "Sales, Projects, Operations & Management",
    summary: "Track every confirmed order across 7 independent statuses (Payment, Approvals, Engineering, Procurement, Production, Dispatch, Installation) and manage scope changes safely.",
    steps: [
      "Select the matching workflow template on order confirmation (Standard Supply, Custom Manufacturing, Project/Turnkey, Direct Import + Supply, Service/AMC, or Custom).",
      "Open Track Order inside any Confirmed Order to update stages, log delays, and assign Next Actions.",
      "Use Scope & Variations to record extra customer work or engineering revisions without altering finalized Tax Invoices.",
    ],
    tips: ["Internal approval and customer confirmation are tracked separately for clear auditability."],
  },
  {
    id: "v31_eng_stock_qr_reports",
    section: "store",
    title: "Locked Drawings, Stock Reservations, QR Serials & On-Demand aReports",
    audience: "Engineering, Purchase, Store, Dispatch & Management",
    summary: "Enforce production drawing locks, reserve stock for orders with shortage alerts, generate authenticated QR labels, and export branded PDF/Excel reports on demand.",
    steps: [
      "Approve & Lock GA drawings before releasing manufacturing Work Orders.",
      "Reserve store materials in aStore -> Reservations; short quantities automatically raise Purchase shortage tasks.",
      "Register equipment serial numbers under Dispatch/Service to print & verify authenticated QR traceability tokens.",
      "Use aReports to filter and export any operational, financial, or Project P&L report with official company branding.",
    ],
    tips: ["Assigned Report Requests appear directly at the top of aReports for 1-click fulfillment."],
  },
  {
    id: "hr_delegation_dlp_v32",
    section: "security",
    title: "Employee Master, Attendance, Payroll & Delegated Authority",
    audience: "HR, Finance & Managers",
    summary:
      "Manage ERP and non-ERP factory/field employees in aPeople, track attendance & leave, run CA-verified Maker-Checker payroll, delegate approvals safely, and share protected reports via DLP links.",
    steps: [
      "Use aPeople -> Employee Master to create ERP or Non-ERP worker profiles; HR can propose ERP login access for Administrator approval in aAdmin -> Onboarding.",
      "Track daily Office, Factory, Site Visit, and Remote attendance, submit regularizations (no self-approval), and approve Monthly Payroll via Maker-Checker separation with Bank UTR.",
      "Delegate leave or routine expense approvals within set dates and monetary caps in aPeople -> Delegation & Access (Admin/PO/Security rights stay non-delegatable).",
      "Share sensitive management reports via time-limited watermarked Share Links governed by Admin approval.",
    ],
    tips: [
      "Configurable payroll rates include a clear CA Statutory Validation gate; statutory compliance must be verified with your CA.",
    ],
  },
];

export default function HelpWorkspace({
  theme,
  currentUser,
  initialSection = "all",
  onNavigateModule,
}: HelpWorkspaceProps) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[rgba(18,18,22,0.78)] backdrop-blur-xl border-[#2C2C32] text-[#FFFFFF] shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border-white/85 text-[#080808] shadow-[0_8px_24px_rgba(15,23,42,0.05)]";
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

  const [section, setSection] = useState<HelpSectionId>(initialSection || "all");

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);
  const [searchQuery, setSearchQuery] = useState("");
  const [walkthroughStatus, setWalkthroughStatus] = useState<"visible" | "reopened">("visible");
  const [downloadingManual, setDownloadingManual] = useState<"en" | "mr" | null>(null);

  const openOrDownloadManual = async (lang: "en" | "mr", download = false) => {
    setDownloadingManual(lang);
    try {
      const headers: Record<string, string> = {};
      try {
        const raw = sessionStorage.getItem("aven_tab_session");
        const tok = raw ? JSON.parse(raw)?.token : "";
        if (tok) headers["x-tab-session"] = tok;
      } catch {}
      const res = await fetch(`/api/manuals?lang=${lang}${download ? "&download=1" : ""}`, { headers });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      if (download) {
        a.download = lang === "mr" ? "AVEN360_Official_User_Manual_MR.pdf" : "AVEN360_Official_User_Manual_EN.pdf";
      } else {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    } finally {
      setDownloadingManual(null);
    }
  };

  const canConnect = canAccessConnect(currentUser);
  const canMail = canAccessMail(currentUser);
  const canCampaign = canAccessCampaigns(currentUser);
  const canCrm = canAccessCrm(currentUser);
  const canPo = canAccessPurchaseOrders(currentUser);
  const canProj = canAccessProjects(currentUser) || canAccessManufacture(currentUser) || canAccessStore(currentUser);
  const canService = canAccessService(currentUser);
  const canFin = canAccessFinance(currentUser);

  const filteredGuides = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GUIDE_ARTICLES.filter((g) => {
      if (g.section === "campaigns" && !canCampaign) return false;
      if (g.section === "mail" && !canMail) return false;
      if (g.section === "connect" && !canConnect) return false;
      if (g.section === "crm" && !canCrm) return false;
      if (g.section === "procurement" && !canPo) return false;
      if (g.section === "projects" && !canProj) return false;
      if (g.section === "service" && !canService) return false;
      if (g.section === "finance" && !canFin) return false;
      if (section !== "all" && g.section !== section) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.summary.toLowerCase().includes(q) ||
        g.steps.some((s) => s.toLowerCase().includes(q)) ||
        g.tips.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [section, searchQuery, canCampaign, canMail, canConnect, canCrm, canPo, canProj, canService, canFin]);

  const reopenWalkthroughs = () => {
    try {
      window.localStorage.removeItem("aven_campaigns_walkthrough_v22");
      window.localStorage.removeItem("aven_mail_walkthrough_v22");
      window.localStorage.removeItem("aven_connect_walkthrough_v22");
    } catch {
      // ignore
    }
    setWalkthroughStatus("reopened");
  };

  return (
    <div className={`w-full min-w-0 max-w-full flex-1 flex flex-col gap-3 p-3 sm:p-5 overflow-y-auto ${isDark ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#F8F8F8] text-[#080808]"}`}>
      {/* Header */}
      <div className={`border rounded-[6px] p-3.5 flex flex-wrap items-center justify-between gap-3 ${cardCls}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 shrink-0" />
            <h2 className="text-[15px] font-semibold tracking-tight">aHelp — Workspace Guides & Onboarding</h2>
          </div>
          <p className={`text-[12px] mt-0.5 ${mutedCls}`}>
            Step-by-step instructions in plain language for daily communication, email workflows, and safe campaigns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2 ${mutedCls}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search help topics..."
              className={`h-[30px] pl-8 pr-7 rounded-[5px] border text-[12px] w-52 sm:w-64 ${inputCls}`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className={`absolute right-2 top-2 ${mutedCls}`}
                aria-label="Clear help search"
              >
                <XCircle className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={reopenWalkthroughs}
            className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 ${cardCls} hover:opacity-80`}
            title="Restore first-use helpful tips inside modules"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Walkthroughs
          </button>
        </div>
      </div>

      {walkthroughStatus === "reopened" && (
        <div className={`border rounded-[6px] p-2.5 flex items-center gap-2 text-[12px] ${subCls}`}>
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          First-use walkthrough banners are enabled again across aConnect, aMail, and aMail Campaigns.
        </div>
      )}

      {/* Official Bilingual User Manuals (Served Authenticated PDF) */}
      <div className={`border rounded-[6px] p-3 flex flex-wrap items-center justify-between gap-2.5 ${cardCls}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="w-4 h-4 shrink-0" />
          <div>
            <div className="text-[12.5px] font-semibold">AVEN360 Official User Manuals (English &amp; मराठी)</div>
            <div className={`text-[11px] ${mutedCls}`}>
              Authenticated downloadable ERP reference guides for Sales, Procurement, Projects, HR, Payroll, Finance, aMail &amp; Security.
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={downloadingManual === "en"}
            onClick={() => void openOrDownloadManual("en", true)}
            data-testid="manual-download-en"
            className={`h-[30px] px-2.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${subCls} hover:opacity-85`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloadingManual === "en" ? "Loading..." : "English Manual (PDF)"}</span>
          </button>
          <button
            type="button"
            disabled={downloadingManual === "mr"}
            onClick={() => void openOrDownloadManual("mr", true)}
            data-testid="manual-download-mr"
            className={`h-[30px] px-2.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${subCls} hover:opacity-85`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloadingManual === "mr" ? "लोड होत आहे..." : "मराठी पुस्तिका (PDF)"}</span>
          </button>
        </div>
      </div>

      {/* Section Filter Pills & Module Deep-Links */}
      <div className={`border rounded-[6px] p-1.5 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
        <div className="flex flex-wrap gap-1">
          {([
            { id: "all", label: "All Topics", icon: Sparkles, visible: true },
            { id: "crm", label: "aCRM", icon: HelpCircle, visible: canCrm },
            { id: "projects", label: "Orders & Projects", icon: HelpCircle, visible: canProj },
            { id: "procurement", label: "Procurement", icon: HelpCircle, visible: canPo },
            { id: "store", label: "Store & QR", icon: HelpCircle, visible: canProj },
            { id: "service", label: "aService & AMC", icon: HelpCircle, visible: canService },
            { id: "finance", label: "aFinance & Assets", icon: HelpCircle, visible: canFin },
            { id: "connect", label: "aConnect", icon: MessageSquare, visible: canConnect },
            { id: "mail", label: "aMail", icon: Mail, visible: canMail },
            { id: "campaigns", label: "aMail Campaigns", icon: Megaphone, visible: canCampaign },
            { id: "security", label: "My Workspace & Security", icon: ShieldCheck, visible: true },
          ] as const)
            .filter((t) => t.visible)
            .map((t) => {
              const Icon = t.icon;
              const active = section === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSection(t.id)}
                  className={`h-[30px] px-2.5 rounded-[5px] text-[12px] font-medium inline-flex items-center gap-1.5 ${
                    active ? primaryBtnCls : mutedCls
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
        </div>

        {onNavigateModule && (
          <div className="flex flex-wrap gap-1.5">
            {canConnect && (
              <button
                type="button"
                onClick={() => onNavigateModule("connect")}
                className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] inline-flex items-center gap-1 ${subCls} hover:opacity-80`}
              >
                Open aConnect <ExternalLink className="w-3 h-3" />
              </button>
            )}
            {canMail && (
              <button
                type="button"
                onClick={() => onNavigateModule("mail")}
                className={`h-[28px] px-2.5 rounded-[5px] border text-[11px] inline-flex items-center gap-1 ${subCls} hover:opacity-80`}
              >
                Open aMail <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Guide Cards */}
      {filteredGuides.length === 0 ? (
        <div className={`border rounded-[6px] p-8 text-center ${cardCls}`}>
          <p className="text-[13px] font-medium">No help topics matched "{searchQuery}".</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSection("all");
            }}
            className={`mt-2.5 h-[28px] px-3 rounded-[5px] border text-[12px] ${cardCls}`}
          >
            Show All Topics
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filteredGuides.map((guide) => (
            <div key={guide.id} className={`border rounded-[6px] p-3.5 flex flex-col gap-2.5 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold">{guide.title}</h3>
                <span className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-medium ${subCls}`}>
                  {guide.audience}
                </span>
              </div>
              <p className={`text-[12px] leading-relaxed ${mutedCls}`}>{guide.summary}</p>
              <ol className="text-[12px] space-y-1.5 list-decimal pl-4">
                {guide.steps.map((step, idx) => (
                  <li key={idx} className="leading-snug">{step}</li>
                ))}
              </ol>
              {guide.tips.length > 0 && (
                <div className={`mt-auto p-2.5 rounded-[5px] border text-[11px] space-y-1 ${subCls} ${mutedCls}`}>
                  <div className={`font-semibold ${isDark ? "text-white" : "text-black"}`}>Good to know:</div>
                  {guide.tips.map((tip, idx) => (
                    <div key={idx}>• {tip}</div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
