"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Briefcase,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Filter,
  Globe,
  History,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Megaphone,
  Pause,
  Phone,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { AVEN_LAYOUT, AVEN_SURFACES, AVEN_TYPOGRAPHY } from "../lib/design-system";
import ContextualReportMenu from "./ContextualReportMenu";
import {
  getAuthorizedALeadsBrands,
  hasPermission,
  isCanonicalAdminSubject,
} from "../lib/permissions";
import DataPaginationBar from "./DataPaginationBar";
import ActionOverflowMenu from "./ActionOverflowMenu";
import CompactFilterPopover from "./CompactFilterPopover";
import { ALEADS_STAGES, ALEADS_VERIFICATION_STATUSES } from "../lib/aleads/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { WhatsAppIcon } from "./ui/whatsapp-icon";
import ALeadsLeadProfileDialog from "./ALeadsLeadProfileDialog";
import type { User } from "../lib/types";

type ALeadsTab =
  | "overview"
  | "discover"
  | "directory"
  | "campaigns"
  | "followups"
  | "opportunities"
  | "history"
  | "settings";

interface ALeadsWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  onComposeMail?: (seed: { to: string; subject: string; bodyHtml: string }) => void;
}

function getTabAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { ...(extra || {}) };
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem("aven_tab_session");
      const tok = raw ? JSON.parse(raw)?.token : "";
      if (tok) h["x-tab-session"] = tok;
    } catch {}
  }
  return h;
}

const MIDC_PRESETS = ["Chakan MIDC", "Bhosari MIDC", "Talegaon MIDC", "Ranjangaon MIDC", "Pune", "Pimpri MIDC"];
const KEYWORD_SUGGESTIONS = [
  "Manufacturing company",
  "Warehouse",
  "Automotive manufacturer",
  "Engineering company",
  "Logistics company",
  "Pharmaceutical company",
  "Industrial fabrication",
];

export default function ALeadsWorkspace({
  theme,
  currentUser,
  onComposeMail,
}: ALeadsWorkspaceProps) {
  const isDark = theme === "dark";
  const isAdmin = isCanonicalAdminSubject(currentUser);
  const authorizedBrands = useMemo(() => getAuthorizedALeadsBrands(currentUser), [currentUser]);
  const canDiscover = isAdmin || hasPermission(currentUser, "aleads.discover");
  const canVerify = isAdmin || hasPermission(currentUser, "aleads.enrich_verify");
  const canAssign = isAdmin || hasPermission(currentUser, "aleads.assign");
  const canImport = isAdmin || hasPermission(currentUser, "aleads.import");
  const canExport = isAdmin || hasPermission(currentUser, "aleads.export");
  const canPrepareCamp = isAdmin || hasPermission(currentUser, "aleads.campaign_prepare");
  const canManageTemplates = isAdmin || hasPermission(currentUser, "aleads.templates_manage");
  const canManageProviders = isAdmin || hasPermission(currentUser, "aleads.providers_manage");

  const [tab, setTab] = useState<ALeadsTab>("discover");
  const [brandView, setBrandView] = useState<"ALL" | "AVEN" | "EVORA">(
    authorizedBrands.length === 1 ? authorizedBrands[0] : "ALL"
  );
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewData, setOverviewData] = useState<any>(null);

  // Discover State
  const [discoverBrand, setDiscoverBrand] = useState<"AVEN" | "EVORA" | "BOTH">(
    authorizedBrands.length === 2 ? "BOTH" : authorizedBrands[0] || "AVEN"
  );
  const [discoverLocation, setDiscoverLocation] = useState("Chakan MIDC");
  const [discoverKeywords, setDiscoverKeywords] = useState("");
  const [discoverBizType, setDiscoverBizType] = useState("");
  const [discoverRadius, setDiscoverRadius] = useState(12);
  const [autoEnrichWeb, setAutoEnrichWeb] = useState(true);
  const [showDiscoverAdvanced, setShowDiscoverAdvanced] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [activeJob, setActiveJob] = useState<any>(null);
  const [activeJobBusy, setActiveJobBusy] = useState(false);
  const [manualMapsUrl, setManualMapsUrl] = useState(
    "https://www.google.com/maps/search/?api=1&query=Chakan+MIDC+Pune"
  );

  // Authorized Import State
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [importBrand, setImportBrand] = useState<"AVEN" | "EVORA">(authorizedBrands[0] || "AVEN");
  const [importSourceName, setImportSourceName] = useState("");
  const [importAuthConfirm, setImportAuthConfirm] = useState(false);
  const [importColMap, setImportColMap] = useState<Record<string, string>>({});
  const [importBusy, setImportBusy] = useState(false);

  // Directory State
  const [dirItems, setDirItems] = useState<any[]>([]);
  const [dirTotal, setDirTotal] = useState(0);
  const [dirPage, setDirPage] = useState(1);
  const [dirLimit, setDirLimit] = useState(25);
  const [dirTotalPages, setDirTotalPages] = useState(1);
  const [dirLoading, setDirLoading] = useState(false);
  const dirPageRef = useRef(1);
  dirPageRef.current = dirPage;
  const dirLimitRef = useRef(25);
  dirLimitRef.current = dirLimit;
  const dirFilterKeyRef = useRef("");
  const [filters, setFilters] = useState({
    q: "",
    location: "",
    industry: "",
    phoneAvailable: "ALL",
    emailAvailable: "ALL",
    verificationStatus: "ALL",
    leadStage: "ALL",
    assignedTo: "ALL",
    followupStatus: "ALL",
    source: "ALL",
  });
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set());
  const [selectedStats, setSelectedStats] = useState<{ phone: number; email: number } | null>(null);
  const [bulkAssignUserId, setBulkAssignUserId] = useState("");
  const [profileLeadId, setProfileLeadId] = useState<string | null>(null);
  const [expandedMobileCardId, setExpandedMobileCardId] = useState<string | null>(null);

  // Campaigns & Follow-ups State
  const [campData, setCampData] = useState<any>({ templates: [], campaigns: [], followups: [], authorizedMailboxes: [] });
  const [activeCampDetail, setActiveCampDetail] = useState<any>(null);
  const [campDraftBrand, setCampDraftBrand] = useState<"AVEN" | "EVORA">(authorizedBrands[0] || "AVEN");
  const [campDraftChannel, setCampDraftChannel] = useState<"whatsapp" | "email">("whatsapp");
  const [campDraftName, setCampDraftName] = useState("");
  const [campDraftTplId, setCampDraftTplId] = useState("");
  const [campDraftPreview, setCampDraftPreview] = useState<any>(null);
  const [selectedMailboxId, setSelectedMailboxId] = useState("");
  const [queueIndex, setQueueIndex] = useState(0);

  // Opportunities & History & Settings State
  const [oppData, setOppData] = useState<{ items: any[]; publicSources: any[] }>({ items: [], publicSources: [] });
  const [newOppOpen, setNewOppOpen] = useState(false);
  const [newOpp, setNewOpp] = useState({
    brand: authorizedBrands[0] || "AVEN",
    opportunityType: "Industrial Project",
    title: "",
    authorityOrCompany: "",
    location: "",
    closingDate: "",
    sourceUrl: "",
    productCategory: "",
    evidence: "",
  });
  const [historyJobs, setHistoryJobs] = useState<any[]>([]);
  const [providersData, setProvidersData] = useState<any[]>([]);
  const [googleKeyInput, setGoogleKeyInput] = useState("");
  const [googleBudgetInput, setGoogleBudgetInput] = useState(50);
  const [googleQuotaPreset, setGoogleQuotaPreset] = useState<string>("50");
  const [googleBillingApproved, setGoogleBillingApproved] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleKillSwitch, setGoogleKillSwitch] = useState(false);
  const [testingProviderKey, setTestingProviderKey] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await fetch(`/api/aleads/overview?brand=${brandView}`, {
        cache: "no-store",
        headers: getTabAuthHeaders(),
      });
      if (res.ok) {
        const j = await res.json();
        setOverviewData(j);
      }
    } catch {}
    setLoadingOverview(false);
  }, [brandView]);

  const dirAbortRef = useRef<AbortController | null>(null);

  const loadDirectory = useCallback(
    async (pageOverride?: number, limitOverride?: number) => {
      dirAbortRef.current?.abort();
      const ctrl = new AbortController();
      dirAbortRef.current = ctrl;
      const targetPage = Math.max(1, pageOverride ?? dirPageRef.current);
      const targetLimit = limitOverride ?? dirLimitRef.current;
      setDirLoading(true);
      try {
        const qs = new URLSearchParams();
        qs.set("brand", brandView);
        qs.set("page", String(targetPage));
        qs.set("limit", String(targetLimit));
        Object.entries(filters).forEach(([k, v]) => {
          if (v && v !== "ALL") qs.set(k, v);
        });
        const res = await fetch(`/api/aleads/leads?${qs.toString()}`, {
          cache: "no-store",
          signal: ctrl.signal,
          headers: getTabAuthHeaders(),
        });
        if (ctrl.signal.aborted) return;
        if (res.ok) {
          const j = await res.json();
          const nextPage = Number(j.page || targetPage);
          dirPageRef.current = nextPage;
          setDirItems(j.items || []);
          setDirTotal(Number(j.total || 0));
          setDirPage(nextPage);
          setDirTotalPages(Number(j.totalPages || 1));
        }
      } catch (e: any) {
        if (e?.name === "AbortError") return;
      } finally {
        if (!ctrl.signal.aborted) setDirLoading(false);
      }
    },
    [brandView, filters]
  );

  const loadCampaigns = useCallback(async () => {
    const res = await fetch(`/api/aleads/campaigns?brand=${brandView}`, {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setCampData(j);
      if (!selectedMailboxId && Array.isArray(j.authorizedMailboxes) && j.authorizedMailboxes[0]) {
        setSelectedMailboxId(j.authorizedMailboxes[0].id);
      }
    }
  }, [brandView, selectedMailboxId]);

  const loadOpportunities = useCallback(async () => {
    const res = await fetch(`/api/aleads/opportunities`, {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    }).catch(() => null);
    if (res?.ok) setOppData(await res.json());
  }, []);

  const loadHistory = useCallback(async () => {
    const res = await fetch(`/api/aleads/discover`, {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setHistoryJobs(j.jobs || []);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    const res = await fetch(`/api/aleads/providers`, {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setProvidersData(j.providers || []);
      const gp = (j.providers || []).find((p: any) => p.provider_key === "google_places");
      if (gp) {
        const b = Number(gp.monthly_budget_units || 0);
        setGoogleBudgetInput(b);
        setGoogleQuotaPreset(
          ["25", "50", "100", "250", "500", "1000", "2500", "5000"].includes(String(b))
            ? String(b)
            : "custom"
        );
        setGoogleBillingApproved(Boolean(gp.billing_approved));
        setGoogleEnabled(Boolean(gp.is_enabled));
        setGoogleKillSwitch(Boolean(gp.kill_switch_active));
      }
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === "directory") {
      const nextFilterKey = JSON.stringify({ brandView, filters, dirLimit });
      const filtersChanged = dirFilterKeyRef.current !== "" && dirFilterKeyRef.current !== nextFilterKey;
      dirFilterKeyRef.current = nextFilterKey;
      const t = setTimeout(() => {
        void loadDirectory(filtersChanged ? 1 : dirPageRef.current, dirLimit);
      }, filtersChanged ? 220 : 0);
      return () => clearTimeout(t);
    }
    else if (tab === "campaigns" || tab === "followups") void loadCampaigns();
    else if (tab === "opportunities") void loadOpportunities();
    else if (tab === "history") void loadHistory();
    else if (tab === "settings") {
      void loadProviders();
      void loadCampaigns();
    }
  }, [tab, loadDirectory, loadCampaigns, loadOpportunities, loadHistory, loadProviders]);

  // Continue running bounded incremental discovery steps until job reaches terminal status
  const advanceJobLoop = useCallback(
    async (jobId: string) => {
      let loops = 0;
      while (mountedRef.current && loops < 12) {
        loops++;
        const r = await fetch("/api/aleads/discover", {
          method: "POST",
          headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ action: "step", jobId }),
        }).catch(() => null);
        if (!r?.ok) break;
        const j = await r.json();
        if (j.job) setActiveJob(j.job);
        if (!j.remainingTasks || j.remainingTasks <= 0 || j.job?.status === "Cancelled") break;
        await new Promise((res) => setTimeout(res, Math.max(700, Number(j.waitMs || 700))));
      }
      setActiveJobBusy(false);
      void loadOverview();
      void loadHistory();
    },
    [loadOverview, loadHistory]
  );

  const handleStartDiscovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discoverLocation.trim()) {
      notify.error("Enter at least one MIDC, city, district, state, or PIN code.");
      return;
    }
    setActiveJobBusy(true);
    try {
      const res = await fetch("/api/aleads/discover", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          action: "create",
          brandScope: discoverBrand,
          location: discoverLocation,
          keywords: discoverKeywords,
          businessType: discoverBizType,
          radiusKm: discoverRadius,
          autoEnrichWebsites: autoEnrichWeb,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(j.error || "Discovery start failed.");
        setActiveJobBusy(false);
        return;
      }
      setActiveJob(j.job);
      if (j.manualGoogleMapsUrl) setManualMapsUrl(j.manualGoogleMapsUrl);
      if (j.remainingTasks > 0 && j.job?.id) {
        void advanceJobLoop(j.job.id);
      } else {
        setActiveJobBusy(false);
        notify.success(`Discovery finished: ${j.job?.metrics?.recordsDiscovered || 0} records processed.`);
        void loadOverview();
      }
    } catch {
      notify.error("Network error starting discovery.");
      setActiveJobBusy(false);
    }
  };

  const handleSelectAllMatching = async () => {
    const qs = new URLSearchParams();
    qs.set("brand", brandView);
    qs.set("selectAllMode", "1");
    Object.entries(filters).forEach(([k, v]) => {
      if (v && v !== "ALL") qs.set(k, v);
    });
    const res = await fetch(`/api/aleads/leads?${qs.toString()}`, {
      cache: "no-store",
      headers: getTabAuthHeaders(),
    });
    if (res.ok) {
      const j = await res.json();
      setSelectedLeadIds(new Set(j.allMatchingIds || []));
      setSelectedStats({ phone: Number(j.eligiblePhoneCount || 0), email: Number(j.eligibleEmailCount || 0) });
      notify.success(`Selected ${j.totalCount} matching leads across pages.`);
    }
  };

  const handleExportWorkbook = (brand: "AVEN" | "EVORA", format: "xlsx" | "csv", onlySelected = false) => {
    const qs = new URLSearchParams({ brand, format });
    if (onlySelected && selectedLeadIds.size > 0) {
      qs.set("leadIds", Array.from(selectedLeadIds).join(","));
    }
    if (filters.location) qs.set("location", filters.location);
    if (filters.q) qs.set("keyword", filters.q);
    if (filters.leadStage !== "ALL") qs.set("leadStage", filters.leadStage);
    window.open(`/api/aleads/export?${qs.toString()}`, "_blank", "noopener");
    notify.success(`Downloading ${brand} ${format.toUpperCase()} workbook.`);
  };

  const openCampaignPrepFromSelection = async (channel: "whatsapp" | "email", brandOverride?: "AVEN" | "EVORA") => {
    if (selectedLeadIds.size === 0) {
      notify.info("Select one or more leads first.");
      return;
    }
    const targetBrand =
      brandOverride ||
      (brandView === "AVEN" || brandView === "EVORA" ? brandView : authorizedBrands[0] || "AVEN");
    setCampDraftBrand(targetBrand);
    setCampDraftChannel(channel);
    setCampDraftName(`${targetBrand} ${channel === "whatsapp" ? "WhatsApp" : "Email"} Outreach ${new Date().toISOString().slice(0, 10)}`);
    const matchingTpl = (campData.templates || []).find((t: any) => t.brand === targetBrand && t.channel === channel);
    setCampDraftTplId(matchingTpl?.id || "");
    setTab("campaigns");

    const res = await fetch("/api/aleads/campaigns", {
      method: "POST",
      headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        action: "prepare_campaign",
        previewOnly: true,
        brand: targetBrand,
        channel,
        templateId: matchingTpl?.id || "",
        customBody: matchingTpl?.body || `Hello {{company_name}}, greetings from ${targetBrand}.`,
        leadIds: Array.from(selectedLeadIds),
      }),
    });
    if (res.ok) setCampDraftPreview(await res.json());
  };

  const handleRetryFailedJob = async (jobId: string) => {
    setActiveJobBusy(true);
    try {
      const r = await fetch("/api/aleads/discover", {
        method: "POST",
        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "retry", jobId }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.job) setActiveJob(j.job);
      if (j.remainingTasks > 0 && j.job?.id) {
        void advanceJobLoop(j.job.id);
      } else {
        setActiveJobBusy(false);
        void loadOverview();
      }
    } catch {
      setActiveJobBusy(false);
    }
  };

  const primaryTabs: Array<{ id: ALeadsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "discover", label: "Discover", icon: Compass },
    { id: "directory", label: "Business Directory", icon: Building2 },
    { id: "campaigns", label: "Campaigns", icon: Megaphone },
    { id: "followups", label: "Follow-ups", icon: CalendarClock },
    { id: "settings", label: "Settings", icon: Settings },
  ];
  const secondaryTabs: Array<{ id: ALeadsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "opportunities", label: "Opportunities", icon: Briefcase },
    { id: "history", label: "Search History", icon: History },
  ];

  const ov = overviewData?.overview || {};
  const assignees: any[] = overviewData?.assignableUsers || [];

  return (
    <div data-testid="aleads-workspace" className={`${AVEN_LAYOUT.workspacePadding} ${AVEN_LAYOUT.sectionGap} max-w-[1440px] mx-auto w-full overflow-x-hidden`}>
      {/* Top Toolbar: Title, Brand Scope & Contextual Navigation */}
      <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[11px] bg-[#09090B] dark:bg-white text-white dark:text-[#09090B] flex items-center justify-center shrink-0 shadow-sm">
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className={AVEN_TYPOGRAPHY.pageTitle}>aLeads</h1>
              <p className={AVEN_TYPOGRAPHY.secondary}>
                Industrial Business Discovery, Contact Verification &amp; Branded Marketing
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Brand Filter Switcher (hidden on Discover to avoid duplicate brand selectors) */}
            {tab !== "discover" && (
              <div className="inline-flex items-center rounded-[10px] border border-black/10 dark:border-white/15 p-0.5 bg-black/[0.03] dark:bg-white/[0.05]">
                {authorizedBrands.length === 2 && (
                  <button
                    type="button"
                    data-testid="aleads-brand-all"
                    onClick={() => setBrandView("ALL")}
                    className={`px-2.5 h-[30px] rounded-[8px] text-[11.5px] font-medium cursor-pointer transition ${
                      brandView === "ALL" ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]" : "opacity-75"
                    }`}
                  >
                    All Brands
                  </button>
                )}
                {authorizedBrands.includes("AVEN") && (
                  <button
                    type="button"
                    data-testid="aleads-brand-aven"
                    onClick={() => setBrandView("AVEN")}
                    className={`px-2.5 h-[30px] rounded-[8px] text-[11.5px] font-medium cursor-pointer transition ${
                      brandView === "AVEN" ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]" : "opacity-75"
                    }`}
                  >
                    AVEN
                  </button>
                )}
                {authorizedBrands.includes("EVORA") && (
                  <button
                    type="button"
                    data-testid="aleads-brand-evora"
                    onClick={() => setBrandView("EVORA")}
                    className={`px-2.5 h-[30px] rounded-[8px] text-[11.5px] font-medium cursor-pointer transition ${
                      brandView === "EVORA" ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]" : "opacity-75"
                    }`}
                  >
                    EVORA
                  </button>
                )}
              </div>
            )}
            <ContextualReportMenu
              reportType="leads_opportunities"
              isDark={isDark}
              testId="aleads-report-menu"
              label="aLeads report actions"
            />

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    void loadOverview();
                    if (tab === "directory") void loadDirectory();
                  }}
                  className={AVEN_SURFACES.neutralBtn}
                  aria-label="Refresh aLeads data"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? "animate-spin" : ""}`} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Refresh workspace</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* 5 Primary Navigation Tabs + More Menu */}
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          {primaryTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`aleads-tab-${t.id}`}
                onClick={() => {
                  setTab(t.id);
                  setShowMoreMenu(false);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap h-[36px] md:h-[32px] px-3 rounded-[9px] text-[12px] font-medium transition cursor-pointer shrink-0 ${
                  active
                    ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B] shadow-sm"
                    : "border border-black/[0.07] dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.04] hover:bg-white dark:hover:bg-white/[0.09]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}

          <div className="relative">
            <button
              type="button"
              data-testid="aleads-tab-more"
              onClick={() => setShowMoreMenu((v) => !v)}
              className={`inline-flex items-center gap-1 whitespace-nowrap h-[36px] md:h-[32px] px-3 rounded-[9px] text-[12px] font-medium transition cursor-pointer ${
                secondaryTabs.some((st) => st.id === tab)
                  ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B] shadow-sm"
                  : "border border-black/[0.07] dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.04] hover:bg-white dark:hover:bg-white/[0.09]"
              }`}
            >
              <span>
                {secondaryTabs.find((st) => st.id === tab)?.label || "More"}
              </span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            </button>
            {showMoreMenu && (
              <div className="absolute left-0 top-full mt-1.5 z-40 min-w-[175px] rounded-[12px] border border-black/10 dark:border-white/15 bg-white dark:bg-[#121216] shadow-xl p-1 space-y-0.5">
                {secondaryTabs.map((st) => {
                  const Icon = st.icon;
                  const active = tab === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`aleads-tab-${st.id}`}
                      onClick={() => {
                        setTab(st.id);
                        setShowMoreMenu(false);
                      }}
                      className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-[8px] text-[12px] font-medium text-left cursor-pointer transition ${
                        active
                          ? "bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]"
                          : "hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{st.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === "overview" && (
        <div className="space-y-3 md:space-y-4">
          {loadingOverview && !overviewData ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className={`${AVEN_SURFACES.card} h-24 animate-pulse`} />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 md:gap-3">
                {[
                  { label: "Unique Businesses", value: Number(ov.unique_businesses || 0), note: `${Number(ov.unique_branches || 0)} plants/branches` },
                  { label: "New Leads", value: Number(ov.new_leads || 0), note: "Awaiting review" },
                  { label: "Qualified Leads", value: Number(ov.qualified_leads || 0), note: "Qualified / Req." },
                  { label: "Contacted", value: Number(ov.contacted_businesses || 0), note: "Active outreach" },
                  { label: "Follow-ups Due", value: Number(ov.followups_due || 0), note: "Next 24h & overdue" },
                  { label: "Contacts Available", value: `${Number(ov.branches_with_phone || 0)} Ph / ${Number(ov.branches_with_email || 0)} Em`, note: `${Number(ov.confirmed_contacts || 0)} confirmed` },
                ].map((k) => (
                  <div key={k.label} className={`${AVEN_SURFACES.card} p-3.5 space-y-1`}>
                    <div className={AVEN_TYPOGRAPHY.secondary}>{k.label}</div>
                    <div className={AVEN_TYPOGRAPHY.kpiAmount}>{k.value}</div>
                    <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{k.note}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {/* Recent Discovery Runs */}
                <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
                  <div className="flex items-center justify-between">
                    <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Recent Searches</h3>
                    <button type="button" onClick={() => setTab("discover")} className="text-xs font-medium underline cursor-pointer">
                      New Discovery
                    </button>
                  </div>
                  {(overviewData?.recentSearches || []).length === 0 ? (
                    <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">No searches run yet. Start with Discover to pull live industrial companies.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(overviewData?.recentSearches || []).map((s: any) => (
                        <div key={s.id} className={`${AVEN_SURFACES.subTile} p-2.5 text-xs flex items-center justify-between gap-2`}>
                          <div className="min-w-0">
                            <div className="font-medium truncate">
                              {Array.isArray(s.locations) ? s.locations.join(", ") : ""} ({s.brand_scope})
                            </div>
                            <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                              {Number(s.metrics?.recordsDiscovered || 0)} records · {s.status}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] border border-current/20 shrink-0">{s.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Activity */}
                <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
                  <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Recent Lead Activity</h3>
                  {(overviewData?.recentActivities || []).length === 0 ? (
                    <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">No lead activity recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(overviewData?.recentActivities || []).slice(0, 6).map((a: any) => (
                        <div key={a.id} className={`${AVEN_SURFACES.subTile} p-2.5 text-xs`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium truncate">{a.canonical_name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded border border-current/15">{a.brand}</span>
                          </div>
                          <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA] line-clamp-2">{a.summary}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Provider Availability & Contact Verification Breakdown */}
                <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
                  <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Provider Availability &amp; Verification</h3>
                  <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                    <div className={`${AVEN_SURFACES.subTile} p-2`}>
                      <div className="font-semibold text-sm">{Number(ov.confirmed_contacts || 0)}</div>
                      <div className="text-[#525252] dark:text-[#A1A1AA]">Confirmed</div>
                    </div>
                    <div className={`${AVEN_SURFACES.subTile} p-2`}>
                      <div className="font-semibold text-sm">{Number(ov.source_listed_contacts || 0)}</div>
                      <div className="text-[#525252] dark:text-[#A1A1AA]">Listed Only</div>
                    </div>
                    <div className={`${AVEN_SURFACES.subTile} p-2`}>
                      <div className="font-semibold text-sm">{Number(ov.review_needed_contacts || 0)}</div>
                      <div className="text-[#525252] dark:text-[#A1A1AA]">Review Needed</div>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {(overviewData?.providers || []).map((p: any) => (
                      <div key={p.provider_key} className="flex items-center justify-between text-[11.5px] py-1 border-b border-black/[0.06] dark:border-white/[0.08] last:border-b-0">
                        <span className="truncate">{p.display_name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] border border-current/20 shrink-0">
                          {p.is_enabled && (!p.is_paid_provider || p.billing_approved) ? "Active" : p.is_paid_provider ? "Approval Req." : "Disabled"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: DISCOVER */}
      {tab === "discover" && (
        <div className="space-y-3 md:space-y-4">
          <form onSubmit={handleStartDiscovery} className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3.5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className={AVEN_TYPOGRAPHY.sectionHeading}>Find Businesses</h2>
                <p className={AVEN_TYPOGRAPHY.secondary}>
                  Select your brand, enter an industrial zone or city, optionally add a keyword, and run discovery.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDiscoverAdvanced((v) => !v)}
                  className={AVEN_SURFACES.neutralBtn}
                >
                  <Settings className="w-3.5 h-3.5" /> {showDiscoverAdvanced ? "Hide Advanced" : "Advanced Settings"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-2 space-y-1">
                <label className={AVEN_TYPOGRAPHY.inputLabel}>Brand *</label>
                <select
                  data-testid="aleads-discover-brand"
                  value={discoverBrand}
                  onChange={(e) => setDiscoverBrand(e.target.value as any)}
                  className={AVEN_SURFACES.select}
                >
                  {authorizedBrands.includes("AVEN") && <option value="AVEN">AVEN</option>}
                  {authorizedBrands.includes("EVORA") && <option value="EVORA">EVORA</option>}
                  {authorizedBrands.length === 2 && <option value="BOTH">Both (AVEN + EVORA)</option>}
                </select>
              </div>

              <div className="lg:col-span-4 space-y-1">
                <label className={AVEN_TYPOGRAPHY.inputLabel}>Location *</label>
                <input
                  data-testid="aleads-discover-location"
                  type="text"
                  required
                  value={discoverLocation}
                  onChange={(e) => setDiscoverLocation(e.target.value)}
                  placeholder="Chakan MIDC, Bhosari MIDC, Pune..."
                  className={AVEN_SURFACES.input}
                />
              </div>

              <div className="lg:col-span-4 space-y-1">
                <label className={AVEN_TYPOGRAPHY.inputLabel}>Business Name or Keyword (Optional)</label>
                <input
                  data-testid="aleads-discover-keywords"
                  type="text"
                  value={discoverKeywords}
                  onChange={(e) => setDiscoverKeywords(e.target.value)}
                  placeholder="Manufacturing, Warehouse, Automotive..."
                  className={AVEN_SURFACES.input}
                />
              </div>

              <div className="lg:col-span-2 flex items-end">
                <button
                  type="submit"
                  data-testid="aleads-find-max-btn"
                  disabled={!canDiscover || activeJobBusy}
                  className={`${AVEN_SURFACES.primaryBtn} w-full whitespace-nowrap`}
                >
                  {activeJobBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Find Businesses</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {MIDC_PRESETS.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setDiscoverLocation(loc)}
                  className="px-2.5 py-1 rounded-full text-[11px] border border-black/10 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] hover:bg-white dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  {loc}
                </button>
              ))}
              {KEYWORD_SUGGESTIONS.slice(0, 4).map((kw) => (
                <button
                  key={kw}
                  type="button"
                  onClick={() =>
                    setDiscoverKeywords((prev) =>
                      prev.trim() ? (prev.includes(kw) ? prev : `${prev}, ${kw}`) : kw
                    )
                  }
                  className="px-2.5 py-1 rounded-full text-[11px] border border-black/10 dark:border-white/15 bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.08] cursor-pointer opacity-80"
                >
                  + {kw}
                </button>
              ))}
            </div>

            {showDiscoverAdvanced && (
              <div className={`${AVEN_SURFACES.subTile} p-3 grid grid-cols-1 md:grid-cols-12 gap-3 border border-black/10 dark:border-white/10`}>
                <div className="md:col-span-3 space-y-1">
                  <label className={AVEN_TYPOGRAPHY.inputLabel}>Search Radius (km)</label>
                  <select
                    aria-label="Search Radius (km)"
                    value={discoverRadius}
                    onChange={(e) => setDiscoverRadius(Number(e.target.value || 10))}
                    className={AVEN_SURFACES.select}
                  >
                    <option value={5}>5 km (Tight MIDC Zone)</option>
                    <option value={10}>10 km (Standard Area)</option>
                    <option value={15}>15 km (City Corridor)</option>
                    <option value={25}>25 km (District Wide)</option>
                  </select>
                </div>
                <div className="md:col-span-5 space-y-1">
                  <label className={AVEN_TYPOGRAPHY.inputLabel}>Industry Category Focus (Optional)</label>
                  <input
                    type="text"
                    value={discoverBizType}
                    onChange={(e) => setDiscoverBizType(e.target.value)}
                    placeholder="e.g. Logistics Warehouse, CNC Plant"
                    className={AVEN_SURFACES.input}
                  />
                </div>
                <div className="md:col-span-4 flex flex-wrap items-end gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer h-[34px]">
                    <input type="checkbox" checked={autoEnrichWeb} onChange={(e) => setAutoEnrichWeb(e.target.checked)} />
                    Auto-enrich websites for public email &amp; phone
                  </label>
                </div>
                <div className="md:col-span-12 flex flex-wrap items-center gap-2 pt-1 border-t border-current/10">
                  <a
                    href={manualMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={AVEN_SURFACES.neutralBtn}
                  >
                    <MapPin className="w-3.5 h-3.5" /> Open in Google Maps <ExternalLink className="w-3 h-3" />
                  </a>
                  {canImport && (
                    <button type="button" onClick={() => setImportOpen((v) => !v)} className={AVEN_SURFACES.neutralBtn}>
                      <Upload className="w-3.5 h-3.5" /> Import CSV / XLSX
                    </button>
                  )}
                </div>
              </div>
            )}
          </form>

          {/* Clean Live Search Summary Card (Internal job IDs hidden) */}
          {activeJob && (
            <div data-testid="aleads-active-job" className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold flex flex-wrap items-center gap-2">
                    <span>
                      Search Results: {Array.isArray(activeJob.locations) ? activeJob.locations.join(", ") : discoverLocation}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] border border-current/20">{activeJob.status}</span>
                    <span>{Number(activeJob.progress_pct || 0)}%</span>
                  </div>
                  <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                    Active sources run independently; verified public website contacts are prepared for export.
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeJobBusy && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch("/api/aleads/discover", {
                          method: "POST",
                          headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                          body: JSON.stringify({ action: "cancel", jobId: activeJob.id }),
                        });
                        setActiveJobBusy(false);
                        notify.info("Search paused cleanly.");
                      }}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      Cancel
                    </button>
                  )}
                  {!activeJobBusy && (activeJob.status === "Partially Completed" || activeJob.status === "Failed") && (
                    <button
                      type="button"
                      onClick={() => void handleRetryFailedJob(activeJob.id)}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Retry Failed Sources
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setFilters((f) => ({
                        ...f,
                        location: Array.isArray(activeJob.locations) && activeJob.locations[0] ? String(activeJob.locations[0]) : "",
                      }));
                      setTab("directory");
                    }}
                    className={AVEN_SURFACES.primaryBtn}
                  >
                    View Contacts
                  </button>
                  {canExport && (discoverBrand === "AVEN" || discoverBrand === "EVORA") && (
                    <button
                      type="button"
                      onClick={() => handleExportWorkbook(discoverBrand, "xlsx", false)}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2 text-xs">
                {[
                  ["Businesses Found", activeJob.metrics?.recordsDiscovered || 0],
                  ["Unique Co.", activeJob.metrics?.uniqueCompanies || 0],
                  ["Brand Leads", activeJob.metrics?.newLeads || 0],
                  ["Phones Found", activeJob.metrics?.phonesAdded || 0],
                  ["Emails Found", activeJob.metrics?.emailsAdded || 0],
                  ["Websites Checked", activeJob.metrics?.websiteEnrichedCount || 0],
                  ["Missing Contact", activeJob.metrics?.missingContacts || 0],
                ].map(([lbl, val]) => (
                  <div key={String(lbl)} className={`${AVEN_SURFACES.subTile} p-2.5 text-center`}>
                    <div className="text-sm font-semibold tabular-nums">{val}</div>
                    <div className="text-[10.5px] text-[#525252] dark:text-[#A1A1AA]">{lbl}</div>
                  </div>
                ))}
              </div>

              {Array.isArray(activeJob.provider_errors) && activeJob.provider_errors.length > 0 && (
                <div className="text-[11px] p-2.5 rounded-[10px] border border-amber-500/35 bg-amber-500/10 space-y-1">
                  {activeJob.provider_errors.map((pe: any, idx: number) => (
                    <div key={idx}>
                      <strong>{pe.provider === "osm_overpass" ? "OpenStreetMap" : pe.provider === "google_places" ? "Google Places" : pe.provider}</strong> ({pe.location}): {pe.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Authorized CSV / XLSX Import Panel */}
          {importOpen && canImport && (
            <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Authorized XLSX / CSV Dataset Import</h3>
                <button type="button" onClick={() => setImportOpen(false)} className="text-xs opacity-65 cursor-pointer">Close</button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setImportFile(f);
                    setImportBusy(true);
                    try {
                      const fd = new FormData();
                      fd.append("action", "preview");
                      fd.append("file", f);
                      const r = await fetch("/api/aleads/import", { method: "POST", headers: getTabAuthHeaders(), body: fd });
                      const j = await r.json();
                      if (!r.ok) {
                        notify.error(j.error || "Import preview failed.");
                        return;
                      }
                      setImportPreview(j);
                      const h: string[] = j.headers || [];
                      const guess = (re: RegExp) => h.find((x) => re.test(x)) || "";
                      setImportColMap({
                        companyName: guess(/company|business|name/i),
                        phone: guess(/phone|mobile|tel|contact/i),
                        email: guess(/email|mail/i),
                        address: guess(/address/i),
                        industrialArea: guess(/area|midc|zone/i),
                        city: guess(/city|town/i),
                        state: guess(/state/i),
                        pincode: guess(/pin|zip/i),
                        industry: guess(/industry|sector/i),
                        website: guess(/web|url/i),
                      });
                    } finally {
                      setImportBusy(false);
                    }
                  }}
                  className="text-xs"
                />
                <select value={importBrand} onChange={(e) => setImportBrand(e.target.value as any)} className={AVEN_SURFACES.select}>
                  {authorizedBrands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                <input
                  type="text"
                  placeholder="Source name (e.g. MCCIA Directory Export)"
                  value={importSourceName}
                  onChange={(e) => setImportSourceName(e.target.value)}
                  className={AVEN_SURFACES.input}
                />
                <label className="inline-flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={importAuthConfirm} onChange={(e) => setImportAuthConfirm(e.target.checked)} />
                  I confirm legal permission to import this dataset
                </label>
              </div>
              {importPreview && (
                <div className="space-y-2.5 text-xs">
                  <div>
                    Detected <strong>{importPreview.rowCount}</strong> rows. Neutralized formula cells: <strong>{importPreview.formulaFlagsNeutralized}</strong>.
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {["companyName", "phone", "email", "address", "industrialArea", "city", "state", "pincode", "industry", "website"].map((field) => (
                      <div key={field} className="space-y-0.5">
                        <label className="text-[10.5px] opacity-75">{field}</label>
                        <select
                          value={importColMap[field] || ""}
                          onChange={(e) => setImportColMap((m) => ({ ...m, [field]: e.target.value }))}
                          className={AVEN_SURFACES.select}
                        >
                          <option value="">-- Skip --</option>
                          {(importPreview.headers || []).map((hdr: string) => (
                            <option key={hdr} value={hdr}>{hdr}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={importBusy || !importFile || !importSourceName.trim() || !importAuthConfirm}
                    onClick={async () => {
                      if (!importFile) return;
                      setImportBusy(true);
                      try {
                        const fd = new FormData();
                        fd.append("action", "confirm");
                        fd.append("file", importFile);
                        fd.append("brand", importBrand);
                        fd.append("sourceName", importSourceName);
                        fd.append("authorizationConfirmed", String(importAuthConfirm));
                        fd.append("columnMap", JSON.stringify(importColMap));
                        const r = await fetch("/api/aleads/import", { method: "POST", headers: getTabAuthHeaders(), body: fd });
                        const j = await r.json();
                        if (!r.ok) notify.error(j.error || "Import failed.");
                        else {
                          notify.success(`Imported ${j.newLeads} new ${importBrand} leads (${j.duplicateCandidates} duplicates flagged).`);
                          setImportPreview(null);
                          setImportOpen(false);
                          void loadOverview();
                        }
                      } finally {
                        setImportBusy(false);
                      }
                    }}
                    className={AVEN_SURFACES.primaryBtn}
                  >
                    Confirm &amp; Import Batch
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BUSINESS DIRECTORY */}
      {tab === "directory" && (
        <div className="space-y-3">
          {/* Compact Search, Filters Popover & Three-Dots Overflow */}
          <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2`}>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  data-testid="aleads-directory-search"
                  placeholder="Search company, area, industry..."
                  value={filters.q}
                  onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
                  className={AVEN_SURFACES.input + " pl-8 h-8"}
                />
              </div>

              <CompactFilterPopover
                title="Directory Filters"
                isDark={theme === "dark"}
                testIdPrefix="aleads-dir-filter"
                activeCount={
                  (filters.location ? 1 : 0) +
                  (filters.phoneAvailable !== "ALL" ? 1 : 0) +
                  (filters.emailAvailable !== "ALL" ? 1 : 0) +
                  (filters.leadStage !== "ALL" ? 1 : 0) +
                  (filters.source !== "ALL" ? 1 : 0)
                }
                onApply={() => void loadDirectory(1)}
                onClear={() =>
                  setFilters({
                    q: "",
                    location: "",
                    industry: "",
                    phoneAvailable: "ALL",
                    emailAvailable: "ALL",
                    verificationStatus: "ALL",
                    leadStage: "ALL",
                    assignedTo: "ALL",
                    followupStatus: "ALL",
                    source: "ALL",
                  })
                }
              >
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium opacity-75">Location / MIDC / PIN</span>
                  <input
                    type="text"
                    placeholder="e.g. Chakan MIDC, Pune"
                    value={filters.location}
                    onChange={(e) => setFilters((f) => ({ ...f, location: e.target.value }))}
                    className={AVEN_SURFACES.input}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium opacity-75">Phone</span>
                    <select
                      value={filters.phoneAvailable}
                      onChange={(e) => setFilters((f) => ({ ...f, phoneAvailable: e.target.value }))}
                      className={AVEN_SURFACES.select}
                    >
                      <option value="ALL">All</option>
                      <option value="YES">Has Phone</option>
                      <option value="NO">Missing Phone</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium opacity-75">Email</span>
                    <select
                      value={filters.emailAvailable}
                      onChange={(e) => setFilters((f) => ({ ...f, emailAvailable: e.target.value }))}
                      className={AVEN_SURFACES.select}
                    >
                      <option value="ALL">All</option>
                      <option value="YES">Has Email</option>
                      <option value="NO">Missing Email</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium opacity-75">Lead Stage</span>
                    <select
                      value={filters.leadStage}
                      onChange={(e) => setFilters((f) => ({ ...f, leadStage: e.target.value }))}
                      className={AVEN_SURFACES.select}
                    >
                      <option value="ALL">All</option>
                      {ALEADS_STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium opacity-75">Source</span>
                    <select
                      value={filters.source}
                      onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}
                      className={AVEN_SURFACES.select}
                    >
                      <option value="ALL">All</option>
                      <option value="osm_overpass">OpenStreetMap</option>
                      <option value="google_places">Google Places</option>
                      <option value="erp_directory">ERP Clients</option>
                      <option value="authorized_import">Authorized Import</option>
                    </select>
                  </label>
                </div>
              </CompactFilterPopover>

              <ActionOverflowMenu
                testId="aleads-directory-overflow"
                isDark={theme === "dark"}
                label="aLeads actions"
                items={[
                  {
                    id: "export-aven",
                    label: selectedLeadIds.size > 0 ? "Export Selected AVEN (.xlsx)" : "Export AVEN (.xlsx)",
                    icon: FileSpreadsheet,
                    hidden: !canExport || !authorizedBrands.includes("AVEN"),
                    testId: "aleads-export-aven-xlsx",
                    onClick: () => handleExportWorkbook("AVEN", "xlsx", selectedLeadIds.size > 0),
                  },
                  {
                    id: "export-evora",
                    label: selectedLeadIds.size > 0 ? "Export Selected EVORA (.xlsx)" : "Export EVORA (.xlsx)",
                    icon: FileSpreadsheet,
                    hidden: !canExport || !authorizedBrands.includes("EVORA"),
                    testId: "aleads-export-evora-xlsx",
                    onClick: () => handleExportWorkbook("EVORA", "xlsx", selectedLeadIds.size > 0),
                  },
                  {
                    id: "enrich-selected",
                    label: "Enrich Websites (Selected)",
                    icon: Globe,
                    hidden: !canVerify || selectedLeadIds.size === 0,
                    testId: "aleads-batch-enrich-btn",
                    onClick: async () => {
                      const r = await fetch("/api/aleads/leads", {
                        method: "POST",
                        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                        body: JSON.stringify({ action: "batch_enrich_websites", leadIds: Array.from(selectedLeadIds) }),
                      });
                      const j = await r.json().catch(() => ({}));
                      if (r.ok) {
                        notify.success(`Checked ${j.checked || 0} websites, added ${j.addedCount || 0} contact(s).`);
                        void loadDirectory(dirPageRef.current);
                      } else {
                        notify.error(j.error || "Could not run website enrichment.");
                      }
                    },
                  },
                  {
                    id: "select-page",
                    label: `Select Current Page (${dirItems.length})`,
                    icon: Check,
                    dividerBefore: true,
                    onClick: () => {
                      const next = new Set(selectedLeadIds);
                      dirItems.forEach((i) => next.add(i.id));
                      setSelectedLeadIds(next);
                    },
                  },
                  {
                    id: "select-all",
                    label: `Select All Matching (${dirTotal})`,
                    icon: Users,
                    onClick: () => void handleSelectAllMatching(),
                  },
                  {
                    id: "import",
                    label: "Import CSV / XLSX",
                    icon: Upload,
                    hidden: !canImport,
                    dividerBefore: true,
                    onClick: () => {
                      setTab("discover");
                      setShowDiscoverAdvanced(true);
                      setImportOpen(true);
                    },
                  },
                  {
                    id: "history",
                    label: "Search History",
                    icon: History,
                    onClick: () => setTab("history"),
                  },
                  {
                    id: "refresh",
                    label: "Refresh Directory",
                    icon: RefreshCw,
                    onClick: () => void loadDirectory(dirPageRef.current),
                  },
                  {
                    id: "settings",
                    label: "aLeads Settings",
                    icon: Settings,
                    onClick: () => setTab("settings"),
                  },
                ]}
              />
            </div>

            {selectedLeadIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-current/10 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11.5px] font-medium">
                    {selectedLeadIds.size} selected{selectedStats ? ` (${selectedStats.phone} WA-eligible · ${selectedStats.email} Email-eligible)` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLeadIds(new Set());
                      setSelectedStats(null);
                    }}
                    className={AVEN_SURFACES.neutralBtn + " h-7 px-2 text-[11px]"}
                  >
                    Clear
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canAssign && (
                    <div className="flex items-center gap-1">
                      <select
                        value={bulkAssignUserId}
                        onChange={(e) => setBulkAssignUserId(e.target.value)}
                        className="h-[30px] rounded-[8px] border border-black/15 dark:border-white/15 bg-white/80 dark:bg-black/40 px-2 text-xs"
                      >
                        <option value="">Assign Employee...</option>
                        {assignees.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkAssignUserId}
                        onClick={async () => {
                          const r = await fetch("/api/aleads/leads", {
                            method: "POST",
                            headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                            body: JSON.stringify({ action: "bulk_assign", leadIds: Array.from(selectedLeadIds), assignedToUserId: bulkAssignUserId }),
                          });
                          if (r.ok) {
                            notify.success("Leads assigned & notification sent.");
                            void loadDirectory(dirPageRef.current);
                          }
                        }}
                        className={AVEN_SURFACES.neutralBtn + " h-[30px]"}
                      >
                        Assign
                      </button>
                    </div>
                  )}

                  {canPrepareCamp && (
                    <>
                      <button type="button" onClick={() => void openCampaignPrepFromSelection("whatsapp")} className={AVEN_SURFACES.neutralBtn + " h-[30px]"}>
                        <WhatsAppIcon className="w-3.5 h-3.5" /> Prepare WhatsApp
                      </button>
                      <button type="button" onClick={() => void openCampaignPrepFromSelection("email")} className={AVEN_SURFACES.neutralBtn + " h-[30px]"}>
                        <Mail className="w-3.5 h-3.5" /> Prepare Email
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Desktop Table (>= 1024px) */}
          <div className={`${AVEN_SURFACES.card} hidden lg:block overflow-x-auto`}>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.08] dark:border-white/[0.1] text-[#525252] dark:text-[#A1A1AA]">
                  <th className="p-2.5 w-8">Sel</th>
                  <th className="p-2.5">Company Name</th>
                  <th className="p-2.5">Contact / Dept</th>
                  <th className="p-2.5">Phone</th>
                  <th className="p-2.5">Email</th>
                  <th className="p-2.5">Website</th>
                  <th className="p-2.5">Location</th>
                  <th className="p-2.5">Industry</th>
                  <th className="p-2.5">Source</th>
                  <th className="p-2.5">Follow-up</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {dirLoading ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-[#525252]">Loading directory...</td>
                  </tr>
                ) : dirItems.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-[#525252]">No businesses match the current filters.</td>
                  </tr>
                ) : (
                  dirItems.map((row) => (
                    <tr key={row.id} className="border-b border-black/[0.05] dark:border-white/[0.07] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          checked={selectedLeadIds.has(row.id)}
                          onChange={(e) => {
                            const next = new Set(selectedLeadIds);
                            if (e.target.checked) next.add(row.id);
                            else next.delete(row.id);
                            setSelectedLeadIds(next);
                          }}
                        />
                      </td>
                      <td className="p-2.5 max-w-[195px]">
                        <button type="button" onClick={() => setProfileLeadId(row.id)} className="font-semibold text-left hover:underline cursor-pointer truncate block w-full">
                          {row.canonical_name}
                        </button>
                        <div className="text-[10.5px] text-[#525252] dark:text-[#A1A1AA]">
                          <span className="font-medium">{row.brand}</span> {row.branch_name ? `| ${row.branch_name}` : ""}
                        </div>
                      </td>
                      <td className="p-2.5 text-[11px]">
                        <div>{row.primary_contact_person || row.primary_department || "-"}</div>
                        <div className="text-[10px] text-[#525252] dark:text-[#A1A1AA]">
                          {row.top_verification_status || "Pending"}
                        </div>
                      </td>
                      <td className="p-2.5 text-[11px] font-mono">
                        {row.primary_phone || <span className="opacity-50 font-sans">Not listed</span>}
                      </td>
                      <td className="p-2.5 text-[11px] max-w-[160px] truncate">
                        {row.primary_email || <span className="opacity-50">Not listed</span>}
                      </td>
                      <td className="p-2.5 text-[11px] max-w-[135px] truncate">
                        {row.official_website ? (
                          <a
                            href={/^https?:\/\//i.test(row.official_website) ? row.official_website : `https://${row.official_website}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline inline-flex items-center gap-1"
                          >
                            <Globe className="w-3 h-3 shrink-0 opacity-70" />
                            <span className="truncate">{row.official_website.replace(/^https?:\/\//i, "")}</span>
                          </a>
                        ) : (
                          <span className="opacity-45">-</span>
                        )}
                      </td>
                      <td className="p-2.5 text-[11px] max-w-[145px]">
                        <div className="truncate">{row.industrial_area || row.city || "-"}</div>
                        <div className="text-[10px] text-[#525252] dark:text-[#A1A1AA] truncate">{row.full_address}</div>
                      </td>
                      <td className="p-2.5 text-[11px] max-w-[115px] truncate">
                        {row.industry || row.business_category || "-"}
                      </td>
                      <td className="p-2.5 text-[11px] max-w-[110px] truncate">
                        {row.sources_summary || "-"}
                      </td>
                      <td className="p-2.5">
                        <span className="px-2 py-0.5 rounded text-[10.5px] bg-black/[0.05] dark:bg-white/[0.08] whitespace-nowrap">
                          {row.lead_stage}
                        </span>
                      </td>
                      <td className="p-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => setProfileLeadId(row.id)}
                                className="p-1.5 rounded-[7px] border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                                aria-label="View profile"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>View Profile</TooltipContent>
                          </Tooltip>
                          {row.primary_phone && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <a
                                  href={`tel:${row.primary_phone}`}
                                  className="p-1.5 rounded-[7px] border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                                  aria-label="Call contact"
                                >
                                  <Phone className="w-3.5 h-3.5" />
                                </a>
                              </TooltipTrigger>
                              <TooltipContent>Call</TooltipContent>
                            </Tooltip>
                          )}
                          {row.primary_phone && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedLeadIds(new Set([row.id]));
                                    void openCampaignPrepFromSelection("whatsapp", row.brand);
                                  }}
                                  className="p-1.5 rounded-[7px] border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                                  aria-label="WhatsApp contact"
                                >
                                  <WhatsAppIcon className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>WhatsApp</TooltipContent>
                            </Tooltip>
                          )}
                          {row.primary_email && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (onComposeMail) {
                                      onComposeMail({
                                        to: row.primary_email,
                                        subject: `Business Inquiry - ${row.canonical_name}`,
                                        bodyHtml: `<p>Dear ${row.canonical_name} Team,</p>`,
                                      });
                                    } else {
                                      setSelectedLeadIds(new Set([row.id]));
                                      void openCampaignPrepFromSelection("email", row.brand);
                                    }
                                  }}
                                  className="p-1.5 rounded-[7px] border border-black/10 dark:border-white/15 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                                  aria-label="Email contact"
                                >
                                  <Mail className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Send Email</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile & Tablet Business Cards (< 1024px) */}
          <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
            {dirItems.map((row) => {
              const expanded = expandedMobileCardId === row.id;
              return (
                <div key={row.id} className={`${AVEN_SURFACES.card} p-3 space-y-2 text-xs`}>
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 min-w-0">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedLeadIds.has(row.id)}
                        onChange={(e) => {
                          const next = new Set(selectedLeadIds);
                          if (e.target.checked) next.add(row.id);
                          else next.delete(row.id);
                          setSelectedLeadIds(next);
                        }}
                      />
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{row.canonical_name}</div>
                        <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA] truncate">
                          {row.brand} · {row.industrial_area || row.city || row.branch_name}
                        </div>
                      </div>
                    </label>
                    <span className="px-2 py-0.5 rounded text-[10.5px] border border-current/20 shrink-0">{row.lead_stage}</span>
                  </div>
                  <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                    {row.primary_phone || "No phone"} · {row.primary_email || "No email"}
                  </div>
                  {expanded && (
                    <div className="text-[11px] p-2 rounded-[8px] bg-black/[0.03] dark:bg-white/[0.04] space-y-1">
                      <div><strong>Address:</strong> {row.full_address || "-"}</div>
                      <div><strong>Source:</strong> {row.sources_summary || "-"}</div>
                      <div><strong>Verification:</strong> {row.top_verification_status || "Pending"}</div>
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-0.5">
                    <button type="button" onClick={() => setExpandedMobileCardId(expanded ? null : row.id)} className={AVEN_SURFACES.neutralBtn}>
                      {expanded ? "Hide" : "Details"}
                    </button>
                    <button type="button" onClick={() => setProfileLeadId(row.id)} className={AVEN_SURFACES.primaryBtn}>
                      Open Profile
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Universal Reusable Pagination */}
          <DataPaginationBar
            page={dirPage}
            totalPages={dirTotalPages}
            totalItems={dirTotal}
            limit={dirLimit}
            disabled={dirLoading}
            onPageChange={(nextPg) => void loadDirectory(nextPg, dirLimit)}
            onLimitChange={(nextLim) => {
              dirLimitRef.current = nextLim;
              dirPageRef.current = 1;
              setDirLimit(nextLim);
              setDirPage(1);
              void loadDirectory(1, nextLim);
            }}
            isDark={isDark}
            itemLabel="leads"
            selectedCount={selectedLeadIds.size}
            onClearSelection={() => {
              setSelectedLeadIds(new Set());
              setSelectedStats(null);
            }}
            testIdPrefix="aleads-directory-pagination"
          />
        </div>
      )}

      {/* TAB 4: CAMPAIGNS (WhatsApp Manual Queue + Zoho Mail) */}
      {tab === "campaigns" && (
        <div className="space-y-3 md:space-y-4">
          {/* Campaign Preparation Card */}
          {campDraftPreview && (
            <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>
                    Confirm Campaign Preparation ({campDraftBrand} · {campDraftChannel.toUpperCase()})
                  </h3>
                  <p className={AVEN_TYPOGRAPHY.secondary}>
                    Eligible Recipients: <strong>{campDraftPreview.eligibleCount}</strong> · Excluded / Suppressed / Duplicate: <strong>{campDraftPreview.excludedCount}</strong>
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setCampDraftPreview(null)} className={AVEN_SURFACES.neutralBtn}>Discard</button>
                  <button
                    type="button"
                    disabled={campDraftPreview.eligibleCount === 0}
                    onClick={async () => {
                      const matchingTpl = (campData.templates || []).find((t: any) => t.id === campDraftTplId);
                      const r = await fetch("/api/aleads/campaigns", {
                        method: "POST",
                        headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                        body: JSON.stringify({
                          action: "prepare_campaign",
                          brand: campDraftBrand,
                          channel: campDraftChannel,
                          name: campDraftName,
                          templateId: campDraftTplId,
                          customBody: matchingTpl?.body || `Hello {{company_name}}, greetings from ${campDraftBrand}.`,
                          leadIds: Array.from(selectedLeadIds),
                        }),
                      });
                      const j = await r.json();
                      if (r.ok && j.campaign) {
                        notify.success(`Campaign '${j.campaign.name}' prepared for manual review.`);
                        setCampDraftPreview(null);
                        await loadCampaigns();
                        const dRes = await fetch(`/api/aleads/campaigns?campaignId=${encodeURIComponent(j.campaign.id)}`, {
                          headers: getTabAuthHeaders(),
                        });
                        if (dRes.ok) {
                          setActiveCampDetail(await dRes.json());
                          setQueueIndex(0);
                        }
                      } else {
                        notify.error(j.error || "Could not create campaign.");
                      }
                    }}
                    className={AVEN_SURFACES.primaryBtn}
                  >
                    Create Prepared Campaign
                  </button>
                </div>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5 text-xs">
                {(campDraftPreview.eligible || []).slice(0, 8).map((r: any, idx: number) => (
                  <div key={idx} className={`${AVEN_SURFACES.subTile} p-2.5`}>
                    <div className="font-semibold">{r.companyName} — {r.recipientValue}</div>
                    <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA] line-clamp-2">{r.renderedBody}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active Campaign Manual Sending Queue */}
          {activeCampDetail?.campaign && (
            <div data-testid="aleads-campaign-queue" className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>
                    {activeCampDetail.campaign.name} ({activeCampDetail.campaign.brand} · {activeCampDetail.campaign.channel})
                  </h3>
                  <p className={AVEN_TYPOGRAPHY.secondary}>
                    Prepared: {activeCampDetail.campaign.recipient_count} · Confirmed Sent: {activeCampDetail.campaign.sent_count} · Skipped/Opt-out: {activeCampDetail.campaign.skipped_count}
                  </p>
                </div>
                {activeCampDetail.campaign.channel === "email" && (() => {
                  const campBrand = activeCampDetail.campaign.brand as "AVEN" | "EVORA";
                  const brandMailboxes =
                    campData?.authorizedMailboxesByBrand?.[campBrand] ||
                    (campBrand === "EVORA" ? [] : campData.authorizedMailboxes || []);
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={brandMailboxes.some((m: any) => m.id === selectedMailboxId) ? selectedMailboxId : ""}
                        onChange={(e) => setSelectedMailboxId(e.target.value)}
                        className="h-[34px] rounded-[9px] border border-black/15 dark:border-white/15 bg-white/80 dark:bg-black/40 px-2.5 text-xs"
                      >
                        <option value="">
                          {brandMailboxes.length === 0
                            ? `No dedicated ${campBrand} Zoho mailbox configured`
                            : `Select ${campBrand} Zoho Mailbox...`}
                        </option>
                        {brandMailboxes.map((mb: any) => (
                          <option key={mb.id} value={mb.id}>{mb.email_address} ({mb.display_name})</option>
                        ))}
                      </select>
                      {campBrand === "EVORA" && brandMailboxes.length === 0 && (
                        <span className="text-[11px] text-amber-700 dark:text-amber-300">
                          EVORA Isolation: AVEN mailboxes are blocked. Configure a dedicated EVORA Zoho mailbox to send EVORA emails.
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {(() => {
                const recs: any[] = activeCampDetail.recipients || [];
                const currentRec = recs[queueIndex];
                if (!currentRec) return <p className="text-xs">No recipients in queue.</p>;
                return (
                  <div className={`${AVEN_SURFACES.subTile} p-3.5 space-y-3 text-xs`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">
                          Queue {queueIndex + 1}/{recs.length}: {currentRec.company_name}
                        </span>{" "}
                        <span className="font-mono text-[11px]">({currentRec.recipient_value})</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] border border-current/20">{currentRec.status}</span>
                    </div>
                    {currentRec.rendered_subject && (
                      <div className="text-[11.5px] font-medium">Subject: {currentRec.rendered_subject}</div>
                    )}
                    <div className="p-2.5 rounded-[8px] bg-white/75 dark:bg-black/35 whitespace-pre-line text-[11.5px]">
                      {currentRec.rendered_body}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {activeCampDetail.campaign.channel === "whatsapp" ? (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await fetch("/api/aleads/campaigns", {
                                method: "POST",
                                headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                                body: JSON.stringify({
                                  action: "build_whatsapp_draft",
                                  phone: currentRec.recipient_value,
                                  text: currentRec.rendered_body,
                                }),
                              });
                              const j = await r.json();
                              if (r.ok && j.waLink) window.open(j.waLink, "_blank", "noopener,noreferrer");
                              else notify.error(j.error || "Invalid WhatsApp contact.");
                            }}
                            className={AVEN_SURFACES.neutralBtn}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" /> Open WhatsApp Draft
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch("/api/aleads/campaigns", {
                                method: "POST",
                                headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                                body: JSON.stringify({
                                  action: "update_recipient_queue",
                                  recipientId: currentRec.id,
                                  queueAction: "mark_user_confirmed_sent",
                                }),
                              });
                              notify.success("Marked User-Confirmed Sent.");
                              const dRes = await fetch(`/api/aleads/campaigns?campaignId=${encodeURIComponent(activeCampDetail.campaign.id)}`, {
                                headers: getTabAuthHeaders(),
                              });
                              if (dRes.ok) setActiveCampDetail(await dRes.json());
                              if (queueIndex + 1 < recs.length) setQueueIndex(queueIndex + 1);
                            }}
                            className={AVEN_SURFACES.primaryBtn}
                          >
                            <Check className="w-3.5 h-3.5" /> User-Confirmed Sent
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            if (activeCampDetail.campaign.brand === "EVORA" && !selectedMailboxId) {
                              notify.error("EVORA official mailbox sending is not configured; draft remains preserved.");
                              return;
                            }
                            const r = await fetch("/api/aleads/campaigns", {
                              method: "POST",
                              headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                              body: JSON.stringify({
                                action: "send_email_recipient",
                                recipientId: currentRec.id,
                                mailboxId: selectedMailboxId,
                              }),
                            });
                            const j = await r.json();
                            if (!r.ok) notify.error(j.error || "Send failed.");
                            else {
                              notify.success("Email sent via authorized Zoho mailbox.");
                              const dRes = await fetch(`/api/aleads/campaigns?campaignId=${encodeURIComponent(activeCampDetail.campaign.id)}`, {
                                headers: getTabAuthHeaders(),
                              });
                              if (dRes.ok) setActiveCampDetail(await dRes.json());
                            }
                          }}
                          className={AVEN_SURFACES.primaryBtn}
                        >
                          <Mail className="w-3.5 h-3.5" /> Confirm &amp; Send via aMail
                        </button>
                      )}
                      {["skip", "invalid", "opt_out"].map((act) => (
                        <button
                          key={act}
                          type="button"
                          onClick={async () => {
                            await fetch("/api/aleads/campaigns", {
                              method: "POST",
                              headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                              body: JSON.stringify({
                                action: "update_recipient_queue",
                                recipientId: currentRec.id,
                                queueAction: act,
                              }),
                            });
                            const dRes = await fetch(`/api/aleads/campaigns?campaignId=${encodeURIComponent(activeCampDetail.campaign.id)}`, {
                              headers: getTabAuthHeaders(),
                            });
                            if (dRes.ok) setActiveCampDetail(await dRes.json());
                            if (queueIndex + 1 < recs.length) setQueueIndex(queueIndex + 1);
                          }}
                          className={AVEN_SURFACES.neutralBtn}
                        >
                          {act === "opt_out" ? "Opt-Out" : act === "invalid" ? "Invalid" : "Skip"}
                        </button>
                      ))}
                      {queueIndex + 1 < recs.length && (
                        <button type="button" onClick={() => setQueueIndex(queueIndex + 1)} className={AVEN_SURFACES.neutralBtn}>
                          Next Recipient →
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Campaign History + Templates */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
              <div className="flex items-center justify-between">
                <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Campaigns History</h3>
                <button type="button" onClick={() => setTab("directory")} className="text-xs underline cursor-pointer">
                  Select Leads in Directory →
                </button>
              </div>
              {(campData.campaigns || []).length === 0 ? (
                <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">No campaigns prepared yet. Select leads in Business Directory to prepare one.</p>
              ) : (
                (campData.campaigns || []).map((c: any) => (
                  <div key={c.id} className={`${AVEN_SURFACES.subTile} p-2.5 flex items-center justify-between gap-2 text-xs`}>
                    <div>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                        {c.brand} · {c.channel.toUpperCase()} · Recipients: {c.recipient_count} · Sent: {c.sent_count}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const dRes = await fetch(`/api/aleads/campaigns?campaignId=${encodeURIComponent(c.id)}`, {
                          headers: getTabAuthHeaders(),
                        });
                        if (dRes.ok) {
                          setActiveCampDetail(await dRes.json());
                          setQueueIndex(0);
                        }
                      }}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      Open Queue
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
              <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Brand Templates (AVEN &amp; EVORA)</h3>
              {(campData.templates || []).map((t: any) => (
                <div key={t.id} className={`${AVEN_SURFACES.subTile} p-2.5 space-y-1 text-xs`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{t.name}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] border border-current/20">{t.brand} · {t.channel}</span>
                  </div>
                  <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA] line-clamp-2">{t.body}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: FOLLOW-UPS */}
      {tab === "followups" && (
        <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
          <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Scheduled Lead Follow-ups &amp; Reminders</h3>
          {(campData.followups || []).length === 0 ? (
            <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">No follow-ups scheduled yet. Open any lead profile to schedule one.</p>
          ) : (
            <div className="space-y-2">
              {(campData.followups || []).map((fu: any) => (
                <div key={fu.id} className={`${AVEN_SURFACES.subTile} p-3 flex flex-wrap items-center justify-between gap-2 text-xs`}>
                  <div>
                    <div className="font-semibold">{fu.canonical_name} ({fu.brand})</div>
                    <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                      Due: {new Date(fu.due_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · Priority: {fu.priority} · {fu.notes}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-[10.5px] border border-current/20">{fu.status}</span>
                    {fu.status !== "Completed" && (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch("/api/aleads/campaigns", {
                            method: "POST",
                            headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                            body: JSON.stringify({ action: "update_followup", followupId: fu.id, status: "Completed" }),
                          });
                          notify.success("Follow-up completed.");
                          void loadCampaigns();
                        }}
                        className={AVEN_SURFACES.primaryBtn}
                      >
                        Mark Done
                      </button>
                    )}
                    <button type="button" onClick={() => setProfileLeadId(fu.lead_id)} className={AVEN_SURFACES.neutralBtn}>
                      Open Lead
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: OPPORTUNITIES */}
      {tab === "opportunities" && (
        <div className="space-y-3">
          <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Industrial Opportunities &amp; Public Tender Portals</h3>
                <p className={AVEN_TYPOGRAPHY.secondary}>
                  Track factory expansions, warehouse projects &amp; public tenders without bypassing portal CAPTCHAs or paid subscriptions.
                </p>
              </div>
              <button type="button" onClick={() => setNewOppOpen((v) => !v)} className={AVEN_SURFACES.primaryBtn}>
                <Plus className="w-3.5 h-3.5" /> Add Opportunity
              </button>
            </div>

            {newOppOpen && (
              <div className={`${AVEN_SURFACES.subTile} p-3 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs`}>
                <select value={newOpp.brand} onChange={(e) => setNewOpp((o) => ({ ...o, brand: e.target.value as any }))} className={AVEN_SURFACES.select}>
                  {authorizedBrands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                <input type="text" placeholder="Project / Tender Title *" value={newOpp.title} onChange={(e) => setNewOpp((o) => ({ ...o, title: e.target.value }))} className={AVEN_SURFACES.input} />
                <input type="text" placeholder="Company / Authority *" value={newOpp.authorityOrCompany} onChange={(e) => setNewOpp((o) => ({ ...o, authorityOrCompany: e.target.value }))} className={AVEN_SURFACES.input} />
                <input type="text" placeholder="Location" value={newOpp.location} onChange={(e) => setNewOpp((o) => ({ ...o, location: e.target.value }))} className={AVEN_SURFACES.input} />
                <input type="date" value={newOpp.closingDate} onChange={(e) => setNewOpp((o) => ({ ...o, closingDate: e.target.value }))} className={AVEN_SURFACES.input} />
                <input type="url" placeholder="Official Source URL" value={newOpp.sourceUrl} onChange={(e) => setNewOpp((o) => ({ ...o, sourceUrl: e.target.value }))} className={AVEN_SURFACES.input} />
                <input type="text" placeholder="Product Category (Gates / Racking)" value={newOpp.productCategory} onChange={(e) => setNewOpp((o) => ({ ...o, productCategory: e.target.value }))} className={AVEN_SURFACES.input} />
                <button
                  type="button"
                  onClick={async () => {
                    const r = await fetch("/api/aleads/opportunities", {
                      method: "POST",
                      headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                      body: JSON.stringify(newOpp),
                    });
                    if (r.ok) {
                      notify.success("Opportunity saved.");
                      setNewOppOpen(false);
                      void loadOpportunities();
                    } else {
                      const j = await r.json().catch(() => ({}));
                      notify.error(j.error || "Failed to save opportunity.");
                    }
                  }}
                  className={AVEN_SURFACES.primaryBtn}
                >
                  Save Opportunity
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(oppData.publicSources || []).map((src: any) => (
                <div key={src.key} className={`${AVEN_SURFACES.subTile} p-3 flex items-start justify-between gap-2 text-xs`}>
                  <div>
                    <div className="font-semibold">{src.name}</div>
                    <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">{src.relevance}</div>
                    <div className="text-[10.5px] opacity-75 mt-1">{src.automationStatus}</div>
                  </div>
                  <a href={src.url} target="_blank" rel="noopener noreferrer" className={AVEN_SURFACES.neutralBtn}>
                    Open <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ))}
            </div>

            {(oppData.items || []).length > 0 && (
              <div className="space-y-2 pt-2">
                {oppData.items.map((item) => (
                  <div key={item.id} className={`${AVEN_SURFACES.subTile} p-3 flex flex-wrap items-center justify-between gap-2 text-xs`}>
                    <div>
                      <div className="font-semibold">{item.title} ({item.brand})</div>
                      <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                        {item.authority_or_company} · {item.location || "India"} {item.closing_date ? `· Closes ${String(item.closing_date).slice(0, 10)}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {item.source_url && (
                        <a href={item.source_url} target="_blank" rel="noopener noreferrer" className={AVEN_SURFACES.neutralBtn}>Source</a>
                      )}
                      <span className="px-2 py-0.5 rounded text-[10.5px] border border-current/20">{item.review_status}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: SEARCH HISTORY */}
      {tab === "history" && (
        <div className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-2.5`}>
          <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Search Job History</h3>
          {historyJobs.length === 0 ? (
            <p className="text-xs text-[#525252] dark:text-[#A1A1AA]">No discovery jobs recorded yet.</p>
          ) : (
            historyJobs.map((j) => (
              <div key={j.id} className={`${AVEN_SURFACES.subTile} p-3 flex flex-wrap items-center justify-between gap-2 text-xs`}>
                <div>
                  <div className="font-semibold">
                    {Array.isArray(j.locations) ? j.locations.join(", ") : ""} ({j.brand_scope}) — {j.status}
                  </div>
                  <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA]">
                    Keywords: {Array.isArray(j.keywords) && j.keywords.length > 0 ? j.keywords.join(", ") : "Area-only"} · Records: {j.metrics?.recordsDiscovered || 0} · Unique: {j.metrics?.uniqueCompanies || 0}
                  </div>
                </div>
                <div className="flex gap-2">
                  {(j.status === "Failed" || j.status === "Partially Completed" || j.status === "Cancelled") && canDiscover && (
                    <button
                      type="button"
                      onClick={async () => {
                        setActiveJob(j);
                        setActiveJobBusy(true);
                        setTab("discover");
                        void advanceJobLoop(j.id);
                      }}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Resume / Retry
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 8: SETTINGS -> DATA SOURCES & INTEGRATIONS */}
      {tab === "settings" && (
        <div data-testid="aleads-settings-providers" className={`${AVEN_SURFACES.card} ${AVEN_LAYOUT.cardPadding} space-y-4 pb-8`}>
          <div>
            <h3 className={AVEN_TYPOGRAPHY.sectionHeading}>Data Sources &amp; Integrations</h3>
            <p className={AVEN_TYPOGRAPHY.secondary}>
              Free-first operation by default. Google Places API (New) uses strict monthly request quotas with one-click pause control.
            </p>
          </div>

          <div className="space-y-3">
            {providersData.map((p) => {
              const usedUnits = Number(p.monthly_used_units || 0);
              const budgetUnits = Number(p.monthly_budget_units || 0);
              const remainingUnits = Math.max(0, budgetUnits - usedUnits);
              return (
              <div key={p.provider_key} className={`${AVEN_SURFACES.subTile} p-3.5 space-y-2.5 text-xs`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold flex flex-wrap items-center gap-2">
                      <span>{p.display_name}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] border border-current/20">
                        {p.is_paid_provider ? "Paid (Budget-Capped)" : "Free / Internal"}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-black/[0.06] dark:bg-white/[0.1]">
                        {p.last_test_status === "connected" || p.last_test_status === "ready" ? "Connected / Ready" : p.last_test_status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#525252] dark:text-[#A1A1AA] mt-0.5">
                      {p.last_test_message} {p.meta?.costSummary ? `| ${p.meta.costSummary}` : ""}
                    </div>
                  </div>
                  {canManageProviders && (
                    <button
                      type="button"
                      disabled={testingProviderKey === p.provider_key}
                      onClick={async () => {
                        setTestingProviderKey(p.provider_key);
                        try {
                          const r = await fetch("/api/aleads/providers", {
                            method: "POST",
                            headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                            body: JSON.stringify({ action: "test_connection", providerKey: p.provider_key }),
                          });
                          const j = await r.json();
                          if (j.ok) notify.success(j.message);
                          else notify.warning(j.message || "Provider check failed.");
                          void loadProviders();
                        } finally {
                          setTestingProviderKey(null);
                        }
                      }}
                      className={AVEN_SURFACES.neutralBtn}
                    >
                      {testingProviderKey === p.provider_key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      Test Connection
                    </button>
                  )}
                </div>

                {p.provider_key === "google_places" && canManageProviders && (
                  <div className="space-y-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] font-mono">
                        Quota Used: {usedUnits} reqs
                      </span>
                      <span className="px-2 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] font-mono">
                        Remaining: {remainingUnits} reqs
                      </span>
                      <span className="px-2 py-0.5 rounded border border-current/15">
                        {googleEnabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div className="space-y-1">
                        <label className={AVEN_TYPOGRAPHY.inputLabel}>API Key (Encrypted at Rest)</label>
                        <input
                          type="password"
                          placeholder={p.keyConfigured ? "Key configured (leave blank to keep)" : "GOOGLE_PLACES_API_KEY"}
                          value={googleKeyInput}
                          onChange={(e) => setGoogleKeyInput(e.target.value)}
                          className={AVEN_SURFACES.input}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className={AVEN_TYPOGRAPHY.inputLabel}>Monthly Quota (Requests / Month)</label>
                        <div className="flex gap-1.5">
                          <select
                            data-testid="google-quota-dropdown"
                            value={googleQuotaPreset}
                            onChange={(e) => {
                              const val = e.target.value;
                              setGoogleQuotaPreset(val);
                              if (val !== "custom") setGoogleBudgetInput(Number(val));
                            }}
                            className={AVEN_SURFACES.select}
                          >
                            {["25", "50", "100", "250", "500", "1000", "2500", "5000"].map((v) => (
                              <option key={v} value={v}>{v} requests / month</option>
                            ))}
                            <option value="custom">Custom request limit</option>
                          </select>
                          {googleQuotaPreset === "custom" && (
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              placeholder="Reqs"
                              value={googleBudgetInput}
                              onChange={(e) => setGoogleBudgetInput(Number(e.target.value || 0))}
                              className={AVEN_SURFACES.input + " w-24"}
                            />
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col justify-end gap-1.5 pb-1">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={googleEnabled} onChange={(e) => setGoogleEnabled(e.target.checked)} />
                          Enable Google Places
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={googleBillingApproved} onChange={(e) => setGoogleBillingApproved(e.target.checked)} />
                          Approve Paid Quota
                        </label>
                      </div>
                      <div className="flex flex-wrap items-end justify-between gap-2 pb-0.5">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={googleKillSwitch} onChange={(e) => setGoogleKillSwitch(e.target.checked)} />
                          Kill Switch
                        </label>
                        <button
                          type="button"
                          data-testid="google-settings-save"
                          onClick={async () => {
                            const r = await fetch("/api/aleads/providers", {
                              method: "POST",
                              headers: getTabAuthHeaders({ "Content-Type": "application/json" }),
                              body: JSON.stringify({
                                action: "update_config",
                                providerKey: "google_places",
                                apiKey: googleKeyInput || undefined,
                                isEnabled: googleEnabled,
                                billingApproved: googleBillingApproved,
                                killSwitchActive: googleKillSwitch,
                                monthlyBudgetUnits: googleBudgetInput,
                              }),
                            });
                            if (r.ok) {
                              notify.success("Google Places settings saved safely.");
                              setGoogleKeyInput("");
                              void loadProviders();
                            } else {
                              const j = await r.json().catch(() => ({}));
                              notify.error(j.error || "Update failed.");
                            }
                          }}
                          className={AVEN_SURFACES.primaryBtn}
                        >
                          Save Settings
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Business Profile Modal */}
      <ALeadsLeadProfileDialog
        leadId={profileLeadId}
        theme={theme}
        currentUser={currentUser}
        canVerify={canVerify}
        canAssign={canAssign}
        canExport={canExport}
        onClose={() => setProfileLeadId(null)}
        onUpdated={() => {
          void loadOverview();
          if (tab === "directory") void loadDirectory();
        }}
        onComposeMail={(seed) => {
          setProfileLeadId(null);
          onComposeMail?.({ to: seed.to, subject: seed.subject, bodyHtml: seed.bodyHtml });
        }}
      />
    </div>
  );
}
