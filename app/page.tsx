"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, MessageSquare, Share2 } from "lucide-react";
import { notify } from "../lib/notify";
import { WhatsAppIcon } from "../components/ui/whatsapp-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import Sidebar, { AppView } from "../components/Sidebar";
import Header from "../components/Header";
import RecordPresenceBanner from "../components/RecordPresenceBanner";
import IssuingCompanySelector from "../components/IssuingCompanySelector";
import { applyNinePresetFields, evaluateQuotationSnapshotLock, resolveEffectiveCompany, toCompanySnapshot } from "../lib/company-profiles";
import type { MailComposeSeed } from "../components/MailCenter";
import type { StaffPortalTab } from "../components/StaffPortalView";
import type { PersonalSettingsSection } from "../components/PersonalSettingsWorkspace";
import { FinancialYearProvider } from "../contexts/FinancialYearContext";
import { SystemRefreshProvider, CoreRefreshResult } from "../contexts/SystemRefreshContext";
const Page1Technical = dynamic(() => import("../components/Page1Technical"), { ssr: false });
const CommercialOffer = dynamic(() => import("../components/CommercialOffer"), { ssr: false });
const ProformaInvoice = dynamic(() => import("../components/ProformaInvoice"), { ssr: false });
const TaxInvoice = dynamic(() => import("../components/TaxInvoice"), { ssr: false });
const PurchaseOrderComponent = dynamic(() => import("../components/PurchaseOrder"), { ssr: false });
const LoginScreen = dynamic(() => import("../components/LoginScreen"), {
  ssr: false,
  loading: () => (
    <div className="min-h-[100dvh] bg-[var(--background)] flex items-center justify-center">
      <div className="w-7 h-7 border-2 border-current border-t-transparent rounded-full animate-spin opacity-60" />
    </div>
  ),
});

const WorkspaceFallback = () => (
  <div className="flex items-center justify-center min-h-[240px] text-xs text-[#525252] dark:text-[#B5B5B5]">
    Loading workspace...
  </div>
);

function stripQuotationRevisionSuffix(quotationNo: string): string {
  return String(quotationNo || "")
    .trim()
    .replace(/(?:-R\d+)+$/i, "")
    .trim();
}

function getQuotationRevisionIndex(quotationNo: string): number {
  const m = String(quotationNo || "").trim().match(/-R(\d+)$/i);
  return m ? parseInt(m[1], 10) || 0 : 0;
}

import Overview from "../components/Overview";
const QuotationSystem = dynamic(() => import("../components/QuotationSystem"), { loading: WorkspaceFallback });
import {
  WorkspaceRecoveryScheduler,
  LARGE_QUOTE_WARNING,
  restoreQuoteDrawing,
  fetchRecoverySnapshots,
  type DraftSaveStatus,
  type RecoverySnapshotRecord,
} from "../lib/draft-recovery";
import {
  resolveQuotationDrawingForPdfExport,
  uploadQuotationDrawingDataUrl,
} from "../lib/quotation-drawing-client";
const PurchaseOrdersWorkspace = dynamic(() => import("../components/PurchaseOrdersWorkspace"), { loading: WorkspaceFallback });
const FinanceOperationsView = dynamic(() => import("../components/FinanceOperationsView"), { loading: WorkspaceFallback });
const StaffPortalView = dynamic(() => import("../components/StaffPortalView"), { loading: WorkspaceFallback });
const MailCenter = dynamic(() => import("../components/MailCenter"), { loading: WorkspaceFallback });
const ConnectWorkspace = dynamic(() => import("../components/ConnectWorkspace"), { loading: WorkspaceFallback });
const AdminSettingsView = dynamic(() => import("../components/AdminSettingsView"), { loading: WorkspaceFallback });
const PersonalSettingsWorkspace = dynamic(() => import("../components/PersonalSettingsWorkspace"), { loading: WorkspaceFallback });
const HelpWorkspace = dynamic(() => import("../components/HelpWorkspace"), { loading: WorkspaceFallback });
const ApprovalCentreView = dynamic(() => import("../components/ApprovalCentreView"), { loading: WorkspaceFallback });
const SharedTasksPanel = dynamic(() => import("../components/SharedTasksPanel"), { loading: WorkspaceFallback });
const StoreInventoryWorkspace = dynamic(() => import("../components/StoreInventoryWorkspace"), { loading: WorkspaceFallback });
const CrmWorkspace = dynamic(() => import("../components/CrmWorkspace"), { loading: WorkspaceFallback });
const ALeadsWorkspace = dynamic(() => import("../components/ALeadsWorkspace"), { loading: WorkspaceFallback });
const MarketingWorkspace = dynamic(() => import("../components/MarketingWorkspace"), { loading: WorkspaceFallback });
const ProjectsWorkspace = dynamic(() => import("../components/ProjectsWorkspace"), { loading: WorkspaceFallback });
const ManufactureWorkspace = dynamic(() => import("../components/ManufactureWorkspace"), { loading: WorkspaceFallback });
const ServiceWorkspace = dynamic(() => import("../components/ServiceWorkspace"), { loading: WorkspaceFallback });
const PeopleWorkspace = dynamic(() => import("../components/PeopleWorkspace"), { loading: WorkspaceFallback });
const DeliveryChallansWorkspace = dynamic(() => import("../components/DeliveryChallansWorkspace"), { loading: WorkspaceFallback });
const ReportsHubWorkspace = dynamic(() => import("../components/ReportsHubWorkspace"), { loading: WorkspaceFallback });
const GlobalSearchModal = dynamic(() => import("../components/GlobalSearchModal"), { ssr: false });
const MobileNavCapsule = dynamic(() => import("../components/MobileNavCapsule"), { ssr: false });
const UserManagementModal = dynamic(() => import("../components/UserManagementModal"), { ssr: false });
const VendorManagementModal = dynamic(() => import("../components/VendorManagementModal"), { ssr: false });
const PasswordChangeModal = dynamic(() => import("../components/PasswordChangeModal"), { ssr: false });
const AuditLogsModal = dynamic(() => import("../components/AuditLogsModal"), { ssr: false });
const OnboardingSecurityWizard = dynamic(() => import("../components/OnboardingSecurityWizard"), { ssr: false });
const ReportExportShareDialog = dynamic(() => import("../components/ReportExportShareDialog"), { ssr: false });
const DocShareToConnectModal = dynamic(() => import("../components/DocShareToConnectModal"), { ssr: false });
const WhatsAppQuickShareModal = dynamic(() => import("../components/WhatsAppQuickShareModal"), { ssr: false });
const CallOverlayManager = dynamic(() => import("../components/CallOverlayManager"), { ssr: false });
const MobileSwipeBackHandler = dynamic(() => import("../components/MobileSwipeBackHandler"), { ssr: false });
import MobileBiometricLock from "../components/MobileBiometricLock";
import {
  bindNativeDeviceAfterLogin,
  clearSensitiveMobileState,
  installNativeBlobDownloadInterceptor,
  isCapacitorNative,
  registerNativePushNotifications,
} from "../lib/native-bridge";
import {
  listenForegroundFirebaseMessages,
  registerFirebaseWebPushToken,
} from "../lib/firebase-web";
import { peekPendingMeetAction } from "../components/GoogleMeetOnboardingModal";
import { CompanyInfo, CompanyProfile, PurchaseOrder as POType, Quotation, SpecProfile, User, Vendor } from "../lib/types";
import type { EnterpriseFeatureFlags } from "../lib/feature-flags";
import {
  canAccessAdminWorkspace,
  canAccessApprovals,
  canAccessConnect,
  canAccessErpView,
  canAccessFinance,
  canAccessMail,
  canAccessOverview,
  canAccessPersonalSettings,
  canAccessPurchaseOrders,
  canAccessQuotations,
  getDefaultAuthorizedView,
  hasPermission,
  normalizeRole,
  resolveRoleWorkspaceLabel,
  type AdminSectionId,
} from "../lib/permissions";
import { resolveAuthorizedNavItems } from "../lib/navigation-registry";
import { initialData } from "../lib/mock-data";
import {
  buildQuotationPdfName,
  buildPIPdfName,
  buildTIPdfName,
  buildPOPdfName,
  nextPONumber,
  createRevision,
} from "../lib/vba-engine";
import {
  getCurrentFY,
  nextFYQuotationNo,
} from "../lib/financial-year";

// Heavy html2canvas/jsPDF export module is loaded lazily only when exporting a document PDF
async function exportPdfLazily(opts: Parameters<typeof import("../lib/pdf-export").exportElementsToPdf>[0]) {
  const { exportElementsToPdf } = await import("../lib/pdf-export");
  return exportElementsToPdf(opts);
}

function defaultViewForRole(user: User | null): AppView {
  return getDefaultAuthorizedView(user);
}

const EMPTY_PLACEHOLDER_QUOTE: Quotation = {
  id: "",
  quotation_no: "",
  date: "",
  client_name: "",
  client_address: "",
  client_contact: "",
  client_email: "",
  client_gstin: "",
  client_header: "To, ",
  subject: "",
  product_type: "",
  place_of_supply: "27-Maharashtra",
  state: "27-Maharashtra",
  terms: "",
  items: [],
  subtotal: 0,
  tax_amount: 0,
  cgst: 0,
  sgst: 0,
  igst: 0,
  round_off: 0,
  total: 0,
  packaging_mode: "not_applicable",
  packaging_percent: 0,
  packaging_amount: 0,
  packaging_hsn: "",
  advance_mode: "fixed",
  advance_percent: 0,
  advance_received: 0,
  balance_amount: 0,
  amount_words: "",
  status: "Draft",
  is_maharashtra: true,
  pi_number: "",
  tax_invoice_number: "",
  issuing_company_id: "primary",
  design_image_path: "",
  technical_specs: {},
  spec_profile_id: "",
};

function getTabAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

export default function Home() {
  const [currentView, setCurrentView] = useState<AppView>("overview");
  const [printSheetsMounted, setPrintSheetsMounted] = useState<boolean>(false);
  const [financeInitialTab, setFinanceInitialTab] = useState<string | undefined>(undefined);
  const [purchaseInitialTab, setPurchaseInitialTab] = useState<string | undefined>(undefined);
  const [challanInitialOrderId, setChallanInitialOrderId] = useState<string | undefined>(undefined);
  const [purchaseInitialOrderId, setPurchaseInitialOrderId] = useState<string | undefined>(undefined);
  const [staffTab, setStaffTab] = useState<StaffPortalTab>("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [searchTerm, setSearchTerm] = useState("");
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [sessionPolicy, setSessionPolicy] = useState<"inactivity_20m" | "fixed" | "restricted" | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(false);
  const [onboardingRequired, setOnboardingRequired] = useState<boolean>(false);
  const [passwordExpiresAt, setPasswordExpiresAt] = useState<string | null>(null);
  const [isPasskeyExpiryExempt, setIsPasskeyExpiryExempt] = useState<boolean>(false);
  const [featureFlags, setFeatureFlags] = useState<EnterpriseFeatureFlags>({
    aconnect: false,
    amailCampaigns: false,
    acalendar: false,
    managementReporting: false,
    backgroundJobs: false,
    whatsappCloudApi: false,
    customerPortal: false,
    vendorPortal: false,
    doubleEntryAutoPost: false,
    externalAiAssist: false,
    aleads: false,
  });
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState<boolean>(false);
  const [personalSettingsSection, setPersonalSettingsSection] = useState<PersonalSettingsSection>("profile");
  const [adminInitialSection, setAdminInitialSection] = useState<AdminSectionId | undefined>(undefined);
  const [helpSection, setHelpSection] = useState<"all" | "connect" | "mail" | "campaigns" | "security">("all");
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [isAuditLogsOpen, setIsAuditLogsOpen] = useState(false);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [activeSubTarget, setActiveSubTarget] = useState<string | undefined>(undefined);
  const [pendingApprovalCount, setPendingApprovalCount] = useState<number>(0);
  const [quoteReportDialogOpen, setQuoteReportDialogOpen] = useState(false);
  const [quoteShareDocKind, setQuoteShareDocKind] = useState<"quotation" | "pi" | "ti" | null>(null);
  const [quoteWaDocKind, setQuoteWaDocKind] = useState<"quote" | "pi" | "ti" | null>(null);
  const [users, setUsers] = useState<User[]>(initialData.users);
  const [mailSeed, setMailSeed] = useState<MailComposeSeed | null>(null);
  const [mailOauthFeedback, setMailOauthFeedback] = useState<{ status: string; message: string } | null>(null);

  // Business state
  const [company, setCompany] = useState<CompanyInfo>(initialData.company);
  const [companyProfiles, setCompanyProfiles] = useState<CompanyProfile[]>([]);
  const companyProfilesRef = useRef<CompanyProfile[]>([]);
  companyProfilesRef.current = companyProfiles;
  const activeSelectedCompanyIdRef = useRef<string | null>(null);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [quotesLoading, setQuotesLoading] = useState<boolean>(true);
  const [quotesError, setQuotesError] = useState<string>("");
  const [currentQuote, setCurrentQuote] = useState<Quotation>(EMPTY_PLACEHOLDER_QUOTE);
  const quoteDirtyRef = useRef<boolean>(false);
  const currentQuoteRef = useRef<Quotation>(currentQuote);
  currentQuoteRef.current = currentQuote;
  const applyCurrentQuote = useCallback((next: Quotation | ((prev: Quotation) => Quotation)) => {
    setCurrentQuote((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      currentQuoteRef.current = resolved;
      return resolved;
    });
  }, []);
  const persistedQuoteIdsRef = useRef<Set<string>>(new Set());
  const fullQuoteInFlightRef = useRef<Map<string, Promise<Quotation | null>>>(new Map());
  const hydratedQuoteCacheRef = useRef<Map<string, Quotation>>(new Map());
  const authoritativeQuoteVersionRef = useRef<Map<string, number>>(new Map());
  const selfSavedVersionByQuoteRef = useRef<Map<string, number>>(new Map());
  const [selfSavedVersions, setSelfSavedVersions] = useState<Record<string, number>>({});
  const [savingQuoteId, setSavingQuoteId] = useState<string | null>(null);
  const quoteSaveChainRef = useRef<Map<string, Promise<any>>>(new Map());
  const quoteSaveSeqRef = useRef<number>(0);
  const quoteEditSeqRef = useRef<number>(0);
  const quoteIdAliasRef = useRef<Map<string, string>>(new Map());
  const exportInFlightRef = useRef<boolean>(false);
  const exportStartedAtRef = useRef<number>(0);
  const exportSeqRef = useRef<number>(0);
  const drawingUploadPromisesRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const latestDrawingSignatureRef = useRef<Map<string, string>>(new Map());
  const savedDrawingSrcByQuoteRef = useRef<Map<string, string>>(new Map());
  const [pdfExportImgOverride, setPdfExportImgOverride] = useState<{
    quoteId: string;
    src: string;
    createdAt: number;
  } | null>(null);
  interface NavHistoryEntry {
    view: AppView;
    subTarget?: string;
    financeTab?: string;
    purchaseTab?: string;
    quoteId?: string;
    quoteViewOnly?: boolean;
    scrollTop?: number;
  }
  const [navHistory, setNavHistory] = useState<NavHistoryEntry[]>([]);
  const navHistoryRef = useRef<NavHistoryEntry[]>([]);
  const [quoteViewOnly, setQuoteViewOnly] = useState<boolean>(false);
  const currentViewRef = useRef<AppView>(currentView);
  currentViewRef.current = currentView;
  const activeSubTargetRef = useRef<string | undefined>(activeSubTarget);
  activeSubTargetRef.current = activeSubTarget;
  const financeTabRef = useRef<string>(financeInitialTab);
  financeTabRef.current = financeInitialTab;
  const purchaseTabRef = useRef<string>(purchaseInitialTab);
  purchaseTabRef.current = purchaseInitialTab;
  const quoteViewOnlyRef = useRef<boolean>(quoteViewOnly);
  quoteViewOnlyRef.current = quoteViewOnly;
  const handleUnifiedBackRef = useRef<(opts?: { fromPopState?: boolean }) => boolean>(() => false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = (ev: PopStateEvent) => {
      const stateDepth = typeof ev.state?.avenDepth === "number" ? ev.state.avenDepth : undefined;
      if (stateDepth === undefined || stateDepth < navHistoryRef.current.length) {
        handleUnifiedBackRef.current({ fromPopState: true });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired) return;
    if (!canAccessErpView(currentUser, currentView)) {
      setCurrentView(getDefaultAuthorizedView(currentUser));
    }
  }, [currentUser, currentView, mustChangePassword, onboardingRequired]);

  useEffect(() => {
    if (typeof window === "undefined" || !currentUser || mustChangePassword || onboardingRequired) return;
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [currentUser, mustChangePassword, onboardingRequired]);

  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired) {
      setPendingApprovalCount(0);
      return;
    }
    if (!canAccessApprovals(currentUser)) {
      setPendingApprovalCount(0);
      return;
    }
    let cancelled = false;
    const onHomeBoot = (ev: Event) => {
      const d = (ev as CustomEvent)?.detail;
      const cnt = typeof d?.kpis?.pendingApprovalsCount === "number" ? d.kpis.pendingApprovalsCount : d?.pendingPoCount;
      if (!cancelled && typeof cnt === "number") setPendingApprovalCount(cnt);
    };
    window.addEventListener("aven:home-bootstrap", onHomeBoot);
    // On Home view, /api/dashboard/home already delivers the consolidated approval count via aven:home-bootstrap
    const t =
      currentView === "overview"
        ? null
        : setTimeout(() => {
            fetch("/api/approvals?summary=1")
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (!cancelled && d && typeof d.pendingCount === "number") {
                  setPendingApprovalCount(d.pendingCount);
                }
              })
              .catch(() => {});
          }, currentView === "approvals" ? 0 : 1800);
    return () => {
      cancelled = true;
      window.removeEventListener("aven:home-bootstrap", onHomeBoot);
      if (t) clearTimeout(t);
    };
  }, [currentUser, mustChangePassword, onboardingRequired]);

  // Compact once-per-session 3-second password expiry reminder (respecting verified Passkey exemption)
  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired || isPasskeyExpiryExempt) return;
    if (!passwordExpiresAt) return;
    const daysRemaining = Math.ceil((new Date(passwordExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    if (daysRemaining >= 0 && daysRemaining <= 5) {
      const sessionScope = `${currentUser.id}_${sessionExpiresAt || passwordExpiresAt}`;
      notify.passwordExpiryReminder(daysRemaining, sessionScope);
    }
  }, [currentUser, mustChangePassword, onboardingRequired, isPasskeyExpiryExempt, passwordExpiresAt, sessionExpiresAt]);
  const [quoteConflict, setQuoteConflict] = useState<{
    message: string;
    localQuote: Quotation;
    serverQuote: Quotation;
  } | null>(null);
  const quoteConflictRef = useRef<boolean>(false);
  quoteConflictRef.current = Boolean(quoteConflict);
  const [specProfiles, setSpecProfiles] = useState<SpecProfile[]>(initialData.spec_profiles);
  const [sessionExpiredMsg, setSessionExpiredMsg] = useState<string>("");
  const [showSessionWarning, setShowSessionWarning] = useState<boolean>(false);
  const [showPreExpiryNotice, setShowPreExpiryNotice] = useState<boolean>(false);
  const [coreSessionLocked, setCoreSessionLocked] = useState<boolean>(false);
  const [commSessionMode, setCommSessionMode] = useState<"full" | "communication" | "meeting">("full");
  const [commInactivitySecondsLeft, setCommInactivitySecondsLeft] = useState<number | null>(null);
  const [unlockingCoreBusy, setUnlockingCoreBusy] = useState<boolean>(false);
  const coreExpiryTransitionRef = useRef<boolean>(false);
  const lastCommPingMsRef = useRef<number>(0);
  const lastUserInteractionAtRef = useRef<number>(Date.now());
  const lastActivityHeartbeatSentAtRef = useRef<number>(0);
  const activityHeartbeatInFlightRef = useRef<boolean>(false);
  const inactivityPreFlushDoneRef = useRef<boolean>(false);
  const hiddenAtRef = useRef<number>(0);

  const isRollingInactivityActive = Boolean(
    currentUser &&
      !mustChangePassword &&
      !onboardingRequired &&
      (sessionPolicy === "inactivity_20m" ||
        normalizeRole(currentUser.role) === "Admin" ||
        normalizeRole(currentUser.role) === "Sales" ||
        normalizeRole((currentUser as any).roleSlug) === "Admin" ||
        normalizeRole((currentUser as any).roleSlug) === "Sales")
  );

  // Automatic Server-Backed Workspace Recovery State
  const [draftSaveStatus, setDraftSaveStatus] = useState<DraftSaveStatus>("idle");
  const [draftStatusDetail, setDraftStatusDetail] = useState<string | null>(null);
  const [pendingRecoverySnapshots, setPendingRecoverySnapshots] = useState<RecoverySnapshotRecord[]>([]);
  const [recoveredMailPayload, setRecoveredMailPayload] = useState<any | null>(null);
  const [recoveredExpensePayload, setRecoveredExpensePayload] = useState<any | null>(null);
  const [recoveredFinancePayload, setRecoveredFinancePayload] = useState<any | null>(null);
  const [recoveredAdminPayload, setRecoveredAdminPayload] = useState<any | null>(null);
  const recoveryLoadedRef = useRef<boolean>(false);
  const recoverySchedulerRef = useRef<WorkspaceRecoveryScheduler | null>(null);

  if (!recoverySchedulerRef.current) {
    recoverySchedulerRef.current = new WorkspaceRecoveryScheduler((status, _savedAt, detail) => {
      // Keep healthy background autosaves ("saving" / "saved") silent with zero persistent layout bar.
      // Surface only actionable failure states (3s toast + persistent inline warning to prevent data loss).
      if (status === "error" || status === "offline" || status === "partial") {
        const msg =
          detail ||
          (status === "offline"
            ? "Offline — workspace draft pending sync"
            : status === "partial"
              ? "Draft text saved; oversized attachment(s) omitted"
              : "Draft sync warning — retrying");
        setDraftSaveStatus(status);
        setDraftStatusDetail(msg);
        if (msg === LARGE_QUOTE_WARNING) return; // already shown in the inline recovery banner
        if (status === "partial") {
          notify.warning(msg, { dedupeKey: `draft_partial_${msg}` });
        } else {
          notify.error(msg, { dedupeKey: `draft_err_${status}` });
        }
      } else {
        setDraftSaveStatus((prev) => (prev === "idle" ? prev : "idle"));
        setDraftStatusDetail((prev) => (prev === null ? prev : null));
      }
    });
  }

  const refreshRecoverySnapshots = useCallback(async () => {
    if (recoveryLoadedRef.current) return;
    recoveryLoadedRef.current = true;
    const snaps = await fetchRecoverySnapshots();
    if (snaps.length > 0) {
      setPendingRecoverySnapshots(snaps);
    }
  }, []);

  const handleComposeRecoveryChange = useCallback((payload: any | null) => {
    if (!payload) {
      void recoverySchedulerRef.current?.discardSnapshot("mail", "default");
    } else {
      recoverySchedulerRef.current?.scheduleSave("mail", "default", payload, 1);
    }
  }, []);

  const handleClearRecoveredMail = useCallback(() => {
    setRecoveredMailPayload(null);
  }, []);

  const handleExpenseRecoveryChange = useCallback((payload: any | null) => {
    if (!payload) {
      void recoverySchedulerRef.current?.discardSnapshot("expense_form", "default");
    } else {
      recoverySchedulerRef.current?.scheduleSave("expense_form", "default", payload, 1);
    }
  }, []);

  const handleClearRecoveredExpense = useCallback(() => {
    setRecoveredExpensePayload(null);
  }, []);

  const handleFinanceRecoveryChange = useCallback((payload: any | null) => {
    if (!payload) {
      void recoverySchedulerRef.current?.discardSnapshot("finance_form", "default");
    } else {
      recoverySchedulerRef.current?.scheduleSave("finance_form", "default", payload, 1);
    }
  }, []);

  const handleClearRecoveredFinance = useCallback(() => {
    setRecoveredFinancePayload(null);
  }, []);

  const handleAdminRecoveryChange = useCallback((payload: any | null) => {
    if (!payload) {
      void recoverySchedulerRef.current?.discardSnapshot("admin_form", "default");
    } else {
      recoverySchedulerRef.current?.scheduleSave("admin_form", "default", payload, 1);
    }
  }, []);

  const handleClearRecoveredAdmin = useCallback(() => {
    setRecoveredAdminPayload(null);
  }, []);

  // Dedicated PO Vendors state - strictly separated from customer/client database
  const [vendors, setVendors] = useState<Vendor[]>(initialData.vendors || []);
  const [isVendorModalOpen, setIsVendorModalOpen] = useState(false);
  const [workspacePoData, setWorkspacePoData] = useState<POType>({
    id: `po_${Date.now()}`,
    po_number: nextPONumber([]),
    po_date: new Date().toISOString().slice(0, 10),
    vendor_id: "",
    vendor_name: "",
    vendor_address: "",
    vendor_gstin: "",
    items: [
      {
        id: `po_item_${Date.now()}`,
        name: "",
        hsn: "",
        size: "",
        qty: 1,
        unit: "No",
        price: 0,
        amount: 0,
      },
    ],
    subtotal: 0,
    tax_rate: 0.18,
    tax_amount: 0,
    round_off: 0,
    total: 0,
    status: "Draft",
  });

  // PDF / Transient Status Refs (routed through global compact notify system)
  const loadPersistentInFlightRef = useRef<Promise<void> | null>(null);
  const quotesLoadedRef = useRef<boolean>(false);
  const vendorsLoadedRef = useRef<boolean>(false);
  const specsLoadedRef = useRef<boolean>(false);
  const usersLoadedRef = useRef<boolean>(false);

  const ensureFullQuote = useCallback(async (q: Quotation | null | undefined): Promise<Quotation | null> => {
    if (!q?.id) return q || null;
    if (!(q as any)._lightweight) {
      if (persistedQuoteIdsRef.current.has(q.id)) {
        const authVer = authoritativeQuoteVersionRef.current.get(q.id) || 0;
        const qVer = Number((q as any).version || 1);
        const existingCached = hydratedQuoteCacheRef.current.get(q.id);
        const cachedVer = Number((existingCached as any)?.version || 0);
        if (qVer >= authVer && qVer >= cachedVer) {
          hydratedQuoteCacheRef.current.set(q.id, q);
          return q;
        }
        if (existingCached && cachedVer >= authVer && !(existingCached as any)._lightweight) {
          return existingCached;
        }
      } else {
        return q;
      }
    }
    if (!persistedQuoteIdsRef.current.has(q.id)) return q;

    const targetVer = Math.max(
      Number((q as any).version || 1),
      authoritativeQuoteVersionRef.current.get(q.id) || 1
    );
    const cachedFull = hydratedQuoteCacheRef.current.get(q.id);
    if (cachedFull && Number((cachedFull as any).version || 1) >= targetVer && !(cachedFull as any)._lightweight) {
      if (typeof cachedFull.design_image_path === "string" && cachedFull.design_image_path) {
        savedDrawingSrcByQuoteRef.current.set(q.id, cachedFull.design_image_path);
      }
      recoverySchedulerRef.current?.rememberSavedDrawing(cachedFull);
      if (currentQuoteRef.current?.id === q.id && (currentQuoteRef.current as any)._lightweight) {
        const mergedCached: Quotation = quoteDirtyRef.current
          ? {
              ...cachedFull,
              ...currentQuoteRef.current,
              design_image_path: currentQuoteRef.current.design_image_path || cachedFull.design_image_path,
              company_snapshot: currentQuoteRef.current.company_snapshot || cachedFull.company_snapshot,
              version: Math.max(Number((currentQuoteRef.current as any).version || 1), Number((cachedFull as any).version || 1)),
              _lightweight: false,
            } as Quotation
          : cachedFull;
        applyCurrentQuote(mergedCached);
        return mergedCached;
      }
      return cachedFull;
    }
    if (cachedFull && Number((cachedFull as any).version || 1) < targetVer) {
      hydratedQuoteCacheRef.current.delete(q.id);
    }

    const existing = fullQuoteInFlightRef.current.get(q.id);
    if (existing) return existing;

    const p = (async (): Promise<Quotation | null> => {
      try {
        const res = await fetch(`/api/quotes?id=${encodeURIComponent(q.id)}`, {
          cache: "no-store",
          headers: getTabAuthHeaders(),
        });
        if (!res.ok) return q;
        const full = await res.json();
        if (!full?.id) return q;
        const serverVer = Number(full.version || 1);
        if (typeof full.design_image_path === "string" && full.design_image_path) {
          savedDrawingSrcByQuoteRef.current.set(full.id, full.design_image_path);
        }
        recoverySchedulerRef.current?.rememberSavedDrawing(full);
        const prevAuthVer = authoritativeQuoteVersionRef.current.get(full.id) || 0;
        const bestVer = Math.max(serverVer, prevAuthVer);
        authoritativeQuoteVersionRef.current.set(full.id, bestVer);

        const hydrated: Quotation = { ...full, version: bestVer, _lightweight: false } as Quotation;
        hydratedQuoteCacheRef.current.set(hydrated.id, hydrated);

        setQuotations((prev) =>
          prev.map((item) => {
            if (item.id !== hydrated.id) return item;
            const localVer = Number((item as any).version || 0);
            return localVer > bestVer ? { ...item, design_image_path: hydrated.design_image_path, company_snapshot: hydrated.company_snapshot, _lightweight: false } as Quotation : hydrated;
          })
        );
        if (currentQuoteRef.current?.id === hydrated.id || currentQuoteRef.current?.id === q.id) {
          if (quoteDirtyRef.current) {
            const curVer = Number((currentQuoteRef.current as any).version || 1);
            applyCurrentQuote((prev) => ({
              ...prev,
              design_image_path: prev.design_image_path || hydrated.design_image_path,
              company_snapshot: prev.company_snapshot || hydrated.company_snapshot,
              version: Math.max(curVer, bestVer),
              _lightweight: false,
            } as Quotation));
          } else {
            applyCurrentQuote(hydrated);
          }
        }
        return hydrated;
      } catch {
        return q;
      } finally {
        fullQuoteInFlightRef.current.delete(q.id);
      }
    })();

    fullQuoteInFlightRef.current.set(q.id, p);
    return p;
  }, [applyCurrentQuote]);

  const refreshQuotations = useCallback(async (explicitHeaders?: HeadersInit) => {
    const headers = explicitHeaders || getTabAuthHeaders();
    const fetchSeqSnapshot = quoteSaveSeqRef.current;
    setQuotesLoading(true);
    setQuotesError("");
    quotesLoadedRef.current = true;
    try {
      const qRes = await fetch("/api/quotes", { cache: "no-store", headers });
      if (qRes.ok) {
        const qData = await qRes.json();
        if (Array.isArray(qData)) {
          for (const srv of qData) {
            if (srv?.id) {
              persistedQuoteIdsRef.current.add(String(srv.id));
              const srvVer = Number((srv as any).version || 1);
              const prevVer = authoritativeQuoteVersionRef.current.get(String(srv.id)) || 0;
              if (srvVer >= prevVer) {
                authoritativeQuoteVersionRef.current.set(String(srv.id), srvVer);
              }
            }
          }

          setQuotations((prevList) => {
            const unsavedLocal = prevList.filter(
              (item) => item?.id && !persistedQuoteIdsRef.current.has(item.id) && ((item as any)._isRevisionDraft || item.id === currentQuoteRef.current?.id)
            );
            const mergedServer = qData.map((srv: Quotation) => {
              const localVer = authoritativeQuoteVersionRef.current.get(srv.id) || 0;
              const srvVer = Number((srv as any).version || 1);
              const existingLocal = prevList.find((x) => x.id === srv.id);
              const cachedFull = hydratedQuoteCacheRef.current.get(srv.id);
              if (cachedFull && srvVer > Number((cachedFull as any).version || 1)) {
                hydratedQuoteCacheRef.current.delete(srv.id);
              }
              if (fetchSeqSnapshot !== quoteSaveSeqRef.current && existingLocal && Number((existingLocal as any).version || 0) >= srvVer) {
                return existingLocal;
              }
              if (existingLocal && localVer > srvVer) {
                return existingLocal;
              }
              if (cachedFull && Number((cachedFull as any).version || 1) >= srvVer && !(cachedFull as any)._lightweight) {
                return cachedFull;
              }
              return srv;
            });
            return [...unsavedLocal, ...mergedServer];
          });

          if (!quoteDirtyRef.current && fetchSeqSnapshot === quoteSaveSeqRef.current) {
            const cur = currentQuoteRef.current;
            const matched = cur?.id
              ? qData.find((q: Quotation) => q.id === cur.id || q.quotation_no === cur.quotation_no)
              : null;
            if (matched) {
              const curVer = Number((cur as any).version || 0);
              const matchedVer = Number((matched as any).version || 1);
              if (curVer <= matchedVer) {
                const cachedFull = hydratedQuoteCacheRef.current.get(matched.id);
                if (cachedFull && Number((cachedFull as any).version || 1) >= matchedVer && !(cachedFull as any)._lightweight) {
                  applyCurrentQuote(cachedFull);
                } else if ((cur as any)._lightweight === false && (matched as any)._lightweight) {
                  applyCurrentQuote({
                    ...matched,
                    design_image_path: cur.design_image_path,
                    company_snapshot: cur.company_snapshot || matched.company_snapshot,
                    _lightweight: false,
                  } as Quotation);
                } else {
                  applyCurrentQuote(matched);
                }
              }
            } else if (qData.length > 0 && !((cur as any)?._isRevisionDraft)) {
              applyCurrentQuote(qData[0]);
            }
          }
          void import("../components/QuotationSystem").catch(() => {});
        }
      } else if (qRes.status !== 403) {
        quotesLoadedRef.current = false;
        setQuotesError(`Could not load quotations (HTTP ${qRes.status}).`);
      }
    } catch (e) {
      quotesLoadedRef.current = false;
      setQuotesError("Could not reach server to load quotations.");
      console.warn("Could not load quotes from API", e);
    } finally {
      setQuotesLoading(false);
    }
  }, []);

  // Helper to load persistent records from API with tab-scoped token (deduplicated & view-aware)
  async function loadPersistentData(token?: string, userObj?: User | null, targetView?: AppView) {
    if (loadPersistentInFlightRef.current) {
      return loadPersistentInFlightRef.current;
    }

    const runLoad = async () => {
      recoverySchedulerRef.current?.setEnabled(true);
      void refreshRecoverySnapshots();
      const headers: HeadersInit = token ? { "x-tab-session": token } : getTabAuthHeaders();
      const targetUser = userObj ?? currentUser;
      const role = targetUser ? normalizeRole(targetUser.role) : "";
      const resolvedView = targetView || currentView;
      const viewNeedsQuotes =
        resolvedView === "quotation" ||
        resolvedView === "purchase_orders" ||
        resolvedView === "finance";
      const viewNeedsVendors =
        resolvedView === "quotation" ||
        resolvedView === "purchase_orders";

      const allowQuotes =
        (!targetUser ||
          hasPermission(targetUser, "quotations.view_all") ||
          hasPermission(targetUser, "quotations.view_own")) &&
        viewNeedsQuotes;
      const allowVendors =
        (!targetUser ||
          role === "Admin" ||
          hasPermission(targetUser, "purchase_order.create") ||
          hasPermission(targetUser, "purchase_order.view_all") ||
          hasPermission(targetUser, "purchase_order.view_own") ||
          hasPermission(targetUser, "purchase_order.approve") ||
          hasPermission(targetUser, "quotations.view_all")) &&
        viewNeedsVendors;

      if (!allowQuotes) {
        setQuotesLoading(false);
      }

      if (
        !targetUser ||
        hasPermission(targetUser, "quotations.view_all") ||
        hasPermission(targetUser, "quotations.view_own")
      ) {
        setTimeout(() => {
          void import("../components/QuotationSystem").catch(() => {});
        }, 2500);
      }

      await Promise.allSettled([
        ...(allowQuotes ? [refreshQuotations(headers)] : []),
        (async () => {
          try {
            const cpRes = await fetch("/api/company?mode=list", { cache: "no-store", headers });
            if (cpRes.ok) {
              const cpData = await cpRes.json();
              if (Array.isArray(cpData?.profiles)) {
                companyProfilesRef.current = cpData.profiles;
                setCompanyProfiles(cpData.profiles);
                if (cpData.defaultCompany?.name) setCompany(cpData.defaultCompany);
                syncEditableDraftsWithProfiles(cpData.profiles, cpData.defaultCompany || null);
                return;
              }
            }
            const cRes = await fetch("/api/company", { cache: "no-store", headers });
            if (cRes.ok) {
              const cData = await cRes.json();
              if (cData && cData.name) {
                setCompany(cData);
                syncEditableDraftsWithProfiles([], cData);
              }
            }
          } catch (e) {
            console.warn("Could not load company from API", e);
          }
        })(),
        ...(allowVendors
          ? [
              (async () => {
                try {
                  vendorsLoadedRef.current = true;
                  const vRes = await fetch("/api/vendors", { headers });
                  if (vRes.ok) {
                    const vData = await vRes.json();
                    if (Array.isArray(vData) && vData.length > 0) setVendors(vData);
                  } else if (vRes.status !== 403) {
                    vendorsLoadedRef.current = false;
                  }
                } catch (e) {
                  vendorsLoadedRef.current = false;
                  console.warn("Could not load vendors from API", e);
                }
              })(),
            ]
          : []),
      ]);
    };

    const p = runLoad().finally(() => {
      loadPersistentInFlightRef.current = null;
    });
    loadPersistentInFlightRef.current = p;
    return p;
  }

  // Lazy-load heavy datasets (quotes, vendors, spec profiles, users) only when entering views that use them
  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired) return;
    const headers: HeadersInit = getTabAuthHeaders();
    const role = normalizeRole(currentUser.role);

    if (
      (currentView === "quotation" || currentView === "purchase_orders" || currentView === "finance") &&
      !quotesLoadedRef.current &&
      (hasPermission(currentUser, "quotations.view_all") || hasPermission(currentUser, "quotations.view_own"))
    ) {
      void refreshQuotations(headers);
    }

    if (
      currentView === "quotation" &&
      currentQuote?.id &&
      (currentQuote as any)._lightweight &&
      persistedQuoteIdsRef.current.has(currentQuote.id)
    ) {
      void ensureFullQuote(currentQuote);
    }

    if (
      (currentView === "quotation" || currentView === "purchase_orders") &&
      !vendorsLoadedRef.current &&
      (role === "Admin" ||
        hasPermission(currentUser, "purchase_order.create") ||
        hasPermission(currentUser, "purchase_order.view_all") ||
        hasPermission(currentUser, "purchase_order.view_own") ||
        hasPermission(currentUser, "purchase_order.approve") ||
        hasPermission(currentUser, "quotations.view_all"))
    ) {
      vendorsLoadedRef.current = true;
      fetch("/api/vendors", { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((vData) => {
          if (Array.isArray(vData) && vData.length > 0) setVendors(vData);
        })
        .catch(() => {
          vendorsLoadedRef.current = false;
        });
    }

    if (
      currentView === "quotation" &&
      !specsLoadedRef.current &&
      (hasPermission(currentUser, "quotations.view_all") || hasPermission(currentUser, "quotations.view_own"))
    ) {
      specsLoadedRef.current = true;
      fetch("/api/spec-profiles", { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((sData) => {
          if (Array.isArray(sData) && sData.length > 0) setSpecProfiles(sData);
        })
        .catch(() => {});
    }

    if (currentView === "settings" && !usersLoadedRef.current && hasPermission(currentUser, "users.manage")) {
      usersLoadedRef.current = true;
      fetch("/api/users", { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((uData) => {
          if (Array.isArray(uData) && uData.length > 0) setUsers(uData);
        })
        .catch(() => {});
    }
  }, [currentUser, currentView, mustChangePassword, onboardingRequired]);

  // Pre-hydrate switched quotation in background so PDF export & revisions never block on cold fetch
  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired || currentView !== "quotation") return;
    if (
      currentQuote?.id &&
      (currentQuote as any)._lightweight &&
      persistedQuoteIdsRef.current.has(currentQuote.id)
    ) {
      void ensureFullQuote(currentQuote);
    }
  }, [currentUser, mustChangePassword, onboardingRequired, currentView, currentQuote?.id, ensureFullQuote]);

  // Physical iPhone Standalone PWA: prevent WebKit virtual keyboard open/close from scrolling root window under the header
  useEffect(() => {
    if (typeof window === "undefined") return;
    const resetRootScroll = () => {
      if (document.documentElement.classList.contains("aven-ios-standalone") && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };
    window.addEventListener("scroll", resetRootScroll, { passive: true });
    window.addEventListener("focusout", resetRootScroll, { passive: true });
    window.addEventListener("pageshow", resetRootScroll, { passive: true });
    const onVis = () => {
      if (document.visibilityState === "visible") resetRootScroll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("scroll", resetRootScroll);
      window.removeEventListener("focusout", resetRootScroll);
      window.removeEventListener("pageshow", resetRootScroll);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Strict Tab-Level Authentication Check (Section 6)
  // When a new tab is opened in the browser, sessionStorage is empty by browser architecture.
  // This ensures new tabs strictly require authentication before exposing confidential ERP data.
  useEffect(() => {
    if (typeof window !== "undefined") {
      try { performance.mark("aven_react_hydrated"); } catch {}
      const savedTheme = localStorage.getItem("aven_theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        setTheme(savedTheme);
      }
      const savedSidebar = localStorage.getItem("aven_sidebar_collapsed");
      if (savedSidebar === "false") {
        setSidebarCollapsed(false);
      } else if (savedSidebar === "true") {
        setSidebarCollapsed(true);
      }

      // Clear legacy localStorage user token so new tabs cannot bypass login
      localStorage.removeItem("aven_current_user");

      // Capture OAuth callback feedback parameters (Zoho Mail, Google Contacts, Google Calendar/Meet Organizer)
      let hadMailOauth = false;
      let gContactsStatus = "";
      let gContactsMsg = "";
      let googleOrganizerStatus = "";
      let googleOrganizerMsg = "";
      let googleOrganizerMode = "";
      try {
        const sp = new URLSearchParams(window.location.search);
        const mailOauth = sp.get("mail_oauth");
        const mailMsg = sp.get("mail_msg");
        const gcontacts = sp.get("gcontacts");
        const googleOauth = sp.get("google_oauth");
        const oauthMode = sp.get("mode") || "";
        const oauthMsg = sp.get("msg") || "";
        let shouldCleanUrl = false;
        if (mailOauth && mailMsg) {
          hadMailOauth = true;
          setMailOauthFeedback({ status: mailOauth, message: mailMsg });
          shouldCleanUrl = true;
        }
        if (gcontacts) {
          gContactsStatus = gcontacts;
          gContactsMsg = oauthMsg;
          shouldCleanUrl = true;
        }
        if (googleOauth) {
          googleOrganizerStatus = googleOauth;
          googleOrganizerMsg = oauthMsg;
          googleOrganizerMode = oauthMode;
          shouldCleanUrl = true;
        }
        if (shouldCleanUrl) {
          window.history.replaceState({}, "", window.location.pathname);
        }
      } catch {}

      const tabSessionRaw = sessionStorage.getItem("aven_tab_session");
      if (tabSessionRaw) {
        try {
          const tabSession = JSON.parse(tabSessionRaw);
          const expiresMs = new Date(tabSession.expiresAt).getTime();
          const now = Date.now();
          if (expiresMs > now && tabSession.user) {
            // Verify tab session with server (reuse parallel <head> preflight if matching token)
            const boot = (window as any).__avenSessionBoot;
            if (boot) delete (window as any).__avenSessionBoot;
            const sessionPromise =
              boot && boot.token === (tabSession.token || "") && boot.promise
                ? boot.promise
                : fetch("/api/auth/session", {
                    cache: "no-store",
                    headers: { "x-tab-session": tabSession.token || "" },
                  }).then((res) => res.json());
            sessionPromise
              .then((data) => {
                if (data && data.authenticated && data.user) {
                  setCurrentUser(data.user);
                  if (data.sessionPolicy) setSessionPolicy(data.sessionPolicy);
                  if (data.featureFlags) setFeatureFlags(data.featureFlags);
                  setMustChangePassword(Boolean(data.mustChangePassword));
                  const needsOnb = Boolean(data.onboardingRequired || data.user?.onboarding_required);
                  setOnboardingRequired(needsOnb);
                  setPasswordExpiresAt(data.passwordExpiresAt || data.user.password_expires_at || null);
                  setIsPasskeyExpiryExempt(Boolean(data.passkeyExpiryExempt));
                  const serverExpiresMs = new Date(data.expiresAt).getTime();
                  setSessionExpiresAt(serverExpiresMs);
                  lastUserInteractionAtRef.current = Date.now();
                  lastActivityHeartbeatSentAtRef.current = Date.now();
                  inactivityPreFlushDoneRef.current = false;
                  const left = Math.max(0, Math.floor((serverExpiresMs - Date.now()) / 1000));
                  if (gContactsStatus === "connected") {
                    notify.success("Google Contacts connected and synchronized.", {
                      dedupeKey: "gcontacts_oauth_connected",
                    });
                  } else if (gContactsStatus) {
                    notify.error(
                      gContactsMsg || "Google Contacts authorization failed. Please try connecting again.",
                      { dedupeKey: "gcontacts_oauth_error" }
                    );
                  }
                  if (googleOrganizerStatus === "connected") {
                    notify.success("Google Calendar & Meet organizer connected.", {
                      dedupeKey: "google_organizer_oauth_connected",
                    });
                  } else if (googleOrganizerStatus) {
                    notify.error(
                      googleOrganizerMsg || "Google Organizer authorization failed. Please try again.",
                      { dedupeKey: "google_organizer_oauth_error" }
                    );
                  }
                  if (!data.mustChangePassword && !needsOnb) {
                    const pendingMeet = peekPendingMeetAction(data.user.userId);
                    const isPersonalGoogleOauth =
                      Boolean(googleOrganizerStatus) &&
                      (googleOrganizerMode === "personal" || !canAccessAdminWorkspace(data.user));
                    const canAdminOauth =
                      (hadMailOauth || (Boolean(googleOrganizerStatus) && !isPersonalGoogleOauth)) &&
                      canAccessAdminWorkspace(data.user);
                    const openPendingConnect =
                      googleOrganizerStatus === "connected" &&
                      pendingMeet &&
                      (pendingMeet.returnView === "connect" || pendingMeet.returnView === "calendar");
                    const openPendingPeople =
                      googleOrganizerStatus === "connected" && pendingMeet && pendingMeet.returnView === "people";
                    const openPersonalIntegrations =
                      !openPendingConnect &&
                      !openPendingPeople &&
                      (Boolean(gContactsStatus) || isPersonalGoogleOauth) &&
                      canAccessPersonalSettings(data.user);
                    if (googleOrganizerStatus && !isPersonalGoogleOauth && !openPendingConnect && canAccessAdminWorkspace(data.user)) {
                      setAdminInitialSection("integrations");
                    }
                    if (openPersonalIntegrations) {
                      setPersonalSettingsSection("integrations");
                    }
                    const initialRestoredView = openPendingConnect
                      ? "connect"
                      : openPendingPeople
                      ? "people"
                      : canAdminOauth && !isPersonalGoogleOauth
                      ? "settings"
                      : openPersonalIntegrations
                      ? "personal_settings"
                      : canAccessErpView(data.user, currentView)
                      ? currentView
                      : defaultViewForRole(data.user);
                    if (left > 0) {
                      loadPersistentData(tabSession.token, data.user, initialRestoredView);
                    }
                    if (openPendingConnect) {
                      setCurrentView("connect");
                    } else if (openPendingPeople) {
                      setCurrentView("people");
                    } else if (canAdminOauth && !isPersonalGoogleOauth) {
                      setCurrentView("settings");
                    } else if (openPersonalIntegrations) {
                      setCurrentView("personal_settings");
                    } else if (!canAccessErpView(data.user, currentView)) {
                      setCurrentView(initialRestoredView);
                    }
                  }
                } else {
                  sessionStorage.removeItem("aven_tab_session");
                  setCurrentUser(null);
                  if (gContactsStatus && gContactsStatus !== "connected") {
                    notify.error(gContactsMsg || "Please sign in to connect Google Contacts.", {
                      dedupeKey: "gcontacts_oauth_login_needed",
                    });
                  }
                  if (googleOrganizerStatus && googleOrganizerStatus !== "connected") {
                    notify.error(googleOrganizerMsg || "Please sign in to connect Google Organizer.", {
                      dedupeKey: "google_organizer_oauth_login_needed",
                    });
                  }
                }
              })
              .catch(() => {
                sessionStorage.removeItem("aven_tab_session");
                setCurrentUser(null);
              })
              .finally(() => {
                setIsAuthChecking(false);
              });
            return;
          } else {
            sessionStorage.removeItem("aven_tab_session");
          }
        } catch (e) {
          sessionStorage.removeItem("aven_tab_session");
        }
      }

      if (gContactsStatus && gContactsStatus !== "connected") {
        notify.error(gContactsMsg || "Please sign in to connect Google Contacts.", {
          dedupeKey: "gcontacts_oauth_unauth",
        });
      } else if (googleOrganizerStatus && googleOrganizerStatus !== "connected") {
        notify.error(googleOrganizerMsg || "Please sign in to connect Google Organizer.", {
          dedupeKey: "google_organizer_oauth_unauth",
        });
      }

      // Genuinely New Tab: No active tab session, prompt login
      setIsAuthChecking(false);
      setCurrentUser(null);
    }
  }, []);

  // Admin & Sales: Rolling 20-minute inactivity timeout (no fixed countdown interruption; server-authoritative).
  // Accounts, Staff & other roles: Preserve exact existing 15-minute fixed session + communication window policy.
  useEffect(() => {
    if (!currentUser || !isRollingInactivityActive) return;

    setShowSessionWarning(false);
    setShowPreExpiryNotice(false);
    setCoreSessionLocked(false);
    setCommInactivitySecondsLeft(null);
    lastUserInteractionAtRef.current = Date.now();
    lastActivityHeartbeatSentAtRef.current = Date.now();
    inactivityPreFlushDoneRef.current = false;
    hiddenAtRef.current = 0;

    const IDLE_LIMIT_MS = 20 * 60 * 1000;
    const PRE_FLUSH_MS = 19 * 60 * 1000;
    const HEARTBEAT_THROTTLE_MS = 45 * 1000;
    const SESSION_VERIFY_THROTTLE_MS = 3000;
    let disposed = false;
    let lastSessionVerifyAt = 0;
    let lastTickAt = Date.now();

    const syncExpiresStorage = (expiresIso: string) => {
      const nextMs = new Date(expiresIso).getTime();
      if (!Number.isFinite(nextMs)) return;
      setSessionExpiresAt(nextMs);
      if (typeof window !== "undefined") {
        try {
          const raw = sessionStorage.getItem("aven_tab_session");
          if (raw) {
            const parsed = JSON.parse(raw);
            parsed.expiresAt = expiresIso;
            sessionStorage.setItem("aven_tab_session", JSON.stringify(parsed));
          }
        } catch {}
      }
    };

    const sendActivityHeartbeat = () => {
      if (disposed || activityHeartbeatInFlightRef.current) return;
      const now = Date.now();
      if (now - lastActivityHeartbeatSentAtRef.current < HEARTBEAT_THROTTLE_MS) return;
      activityHeartbeatInFlightRef.current = true;
      lastActivityHeartbeatSentAtRef.current = now;

      fetch("/api/auth/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getTabAuthHeaders() },
        body: JSON.stringify({ action: "activity_heartbeat", source: "user_interaction" }),
      })
        .then(async (res) => {
          if (disposed) return;
          if (res.status === 401) {
            void handleLogout("Your session ended after 20 minutes of inactivity.");
            return;
          }
          const data = await res.json().catch(() => null);
          if (res.ok && data?.expiresAt) {
            syncExpiresStorage(String(data.expiresAt));
          }
        })
        .catch(() => {})
        .finally(() => {
          activityHeartbeatInFlightRef.current = false;
        });
    };

    const onGenuineActivity = () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      // If a sleep/idle gap already crossed 20 minutes before any event handler resumed, lock immediately.
      if (now - lastUserInteractionAtRef.current >= IDLE_LIMIT_MS) {
        void handleLogout("Your session ended after 20 minutes of inactivity.");
        return;
      }
      lastUserInteractionAtRef.current = now;
      inactivityPreFlushDoneRef.current = false;
      sendActivityHeartbeat();
    };

    const verifyOnResume = (force = false) => {
      if (disposed) return;
      const now = Date.now();
      const idleMs = now - lastUserInteractionAtRef.current;
      if (idleMs >= IDLE_LIMIT_MS) {
        void handleLogout("Your session ended after 20 minutes of inactivity.");
        return;
      }
      const hadHiddenGap = hiddenAtRef.current > 0;
      hiddenAtRef.current = 0;
      if (!force && !hadHiddenGap && now - lastSessionVerifyAt < SESSION_VERIFY_THROTTLE_MS) {
        return;
      }
      lastSessionVerifyAt = now;
      fetch("/api/auth/session", { cache: "no-store", headers: getTabAuthHeaders() })
        .then(async (res) => {
          if (disposed) return;
          if (res.status === 401) {
            void handleLogout("Your session has expired. Please sign in again.");
            return;
          }
          const data = await res.json().catch(() => null);
          if (!data?.authenticated) {
            void handleLogout("Your session has expired. Please sign in again.");
            return;
          }
          if (data.expiresAt) syncExpiresStorage(String(data.expiresAt));
          const hasProtectedUnsavedWork = () =>
            Boolean(
              quoteDirtyRef.current ||
                quoteConflictRef.current ||
                recoverySchedulerRef.current?.hasUnsyncedWork()
            );
          if (force && !hasProtectedUnsavedWork()) {
            const clientBuild = process.env.NEXT_PUBLIC_BUILD_VERSION || "";
            if (clientBuild) {
              void fetch("/api/health", { cache: "no-store" })
                .then(async (hr) => {
                  const hd = await hr.json().catch(() => null);
                  if (hr.ok && hd?.buildVersion && hd.buildVersion !== clientBuild && !hasProtectedUnsavedWork()) {
                    const guardKey = `aven_reload_${hd.buildVersion}`;
                    if (!sessionStorage.getItem(guardKey)) {
                      sessionStorage.setItem(guardKey, "1");
                      window.location.reload();
                    }
                  }
                })
                .catch(() => {});
            }
          }
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
      } else {
        verifyOnResume(true);
      }
    };

    const onWindowFocus = () => verifyOnResume(false);
    const onPageShow = () => verifyOnResume(true);

    const activityEvents: (keyof WindowEventMap)[] = [
      "pointermove",
      "pointerdown",
      "mousemove",
      "mousedown",
      "keydown",
      "wheel",
      "scroll",
      "touchstart",
      "touchmove",
    ];
    for (const evName of activityEvents) {
      window.addEventListener(evName, onGenuineActivity, { passive: true, capture: true });
    }
    window.addEventListener("input", onGenuineActivity, { passive: true, capture: true });
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Lightweight non-renewing idle & sleep-jump monitor (never calls activity heartbeat or resets idle clock)
    const idleCheckTimer = setInterval(() => {
      if (disposed) return;
      const now = Date.now();
      const tickDelta = now - lastTickAt;
      lastTickAt = now;
      const idleMs = now - lastUserInteractionAtRef.current;
      if (tickDelta >= 35000 && idleMs < IDLE_LIMIT_MS) {
        verifyOnResume(true);
      }
      if (idleMs >= PRE_FLUSH_MS && idleMs < IDLE_LIMIT_MS && !inactivityPreFlushDoneRef.current) {
        inactivityPreFlushDoneRef.current = true;
        void recoverySchedulerRef.current?.flushAll({ keepalive: true, timeoutMs: 2500 });
      }
      if (idleMs >= IDLE_LIMIT_MS) {
        clearInterval(idleCheckTimer);
        void recoverySchedulerRef.current?.flushAll({ keepalive: true, timeoutMs: 1200 });
        void handleLogout("You were signed out after 20 minutes of inactivity.");
      }
    }, 15000);

    return () => {
      disposed = true;
      clearInterval(idleCheckTimer);
      for (const evName of activityEvents) {
        window.removeEventListener(evName, onGenuineActivity, { capture: true });
      }
      window.removeEventListener("input", onGenuineActivity, { capture: true });
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [currentUser?.id, isRollingInactivityActive]);

  // Fixed Session Expiry from Login (Non-resetting) — Preserved ONLY for Accounts, Staff & restricted sessions
  // Fixed session deadline. Do NOT reset on mouse movement, scrolling, typing or activity.
  useEffect(() => {
    if (!currentUser || !sessionExpiresAt || isRollingInactivityActive) return;
    let warningFired = false;
    let preExpiryFlushFired = false;

    // Threshold monitor every 5s (Header SessionCountdownPill renders live seconds cleanly without re-rendering Home())
    const timer = setInterval(() => {
      const now = Date.now();
      const left = Math.max(0, Math.floor((sessionExpiresAt - now) / 1000));

      if (left <= 300 && left > 0 && !warningFired) {
        warningFired = true;
        setShowSessionWarning(true);
        setTimeout(() => setShowSessionWarning(false), 5000);
      }

      if (left <= 120 && left > 0 && !preExpiryFlushFired) {
        preExpiryFlushFired = true;
        setShowPreExpiryNotice(true);
        void recoverySchedulerRef.current?.flushAll({ keepalive: true, timeoutMs: 2500 });
      }

      if (left <= 0 && !coreExpiryTransitionRef.current) {
        coreExpiryTransitionRef.current = true;
        setShowPreExpiryNotice(false);
        void recoverySchedulerRef.current?.flushAll({ keepalive: true, timeoutMs: 2500 });
        fetch("/api/auth/activity", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const ad = j?.adaptive;
            if (ad && ad.supported && (ad.tier === "communication" || ad.tier === "meeting")) {
              setCoreSessionLocked(true);
              setCommSessionMode(ad.tier);
              setCommInactivitySecondsLeft(Number(ad.inactivitySecondsRemaining ?? 900));
            } else {
              clearInterval(timer);
              handleLogout("Your session has expired. For enterprise security, please sign in again.");
            }
          })
          .catch(() => {
            clearInterval(timer);
            handleLogout("Your session has expired. For enterprise security, please sign in again.");
          });
      }

      if (coreSessionLocked) {
        setCommInactivitySecondsLeft((prev) => {
          if (prev === null) return prev;
          const next = Math.max(0, prev - 5);
          if (next <= 0 && commSessionMode !== "meeting") {
            clearInterval(timer);
            handleLogout("Communication session locked due to inactivity.");
          }
          return next;
        });
      }
    }, 5000);

    return () => {
      clearInterval(timer);
    };
  }, [currentUser, sessionExpiresAt, coreSessionLocked, commSessionMode, isRollingInactivityActive]);

  // Genuine user interaction heartbeat ONLY while in Communication / Meeting mode (never polling!)
  useEffect(() => {
    if (!currentUser || !coreSessionLocked || isRollingInactivityActive) return;
    if (currentView !== "mail" && currentView !== "connect") return;

    const recordInteraction = () => {
      const now = Date.now();
      if (now - lastCommPingMsRef.current < 45000) return;
      lastCommPingMsRef.current = now;
      fetch("/api/auth/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ping" }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.adaptive) {
            setCommSessionMode(j.adaptive.tier);
            setCommInactivitySecondsLeft(Number(j.adaptive.inactivitySecondsRemaining ?? 900));
            if (j.adaptive.tier === "locked") {
              handleLogout("Communication session expired.");
            }
          }
        })
        .catch(() => {});
    };

    window.addEventListener("keydown", recordInteraction, { passive: true });
    window.addEventListener("pointerdown", recordInteraction, { passive: true });
    return () => {
      window.removeEventListener("keydown", recordInteraction);
      window.removeEventListener("pointerdown", recordInteraction);
    };
  }, [currentUser, coreSessionLocked, currentView]);

  async function handleUnlockCoreWithPasskey() {
    setUnlockingCoreBusy(true);
    try {
      const optRes = await fetch("/api/auth/passkey/step-up/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose: "core_unlock" }),
      });
      const optJson = await optRes.json();
      if (!optRes.ok || !optJson.options) {
        notify.error(optJson.error || "Passkey unlock unavailable. Please sign in again.");
        return;
      }
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const assertion = await startAuthentication({ optionsJSON: optJson.options });
      const verRes = await fetch("/api/auth/passkey/step-up/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "passkey",
          purpose: "core_unlock",
          challengeToken: optJson.challengeToken,
          assertion,
        }),
      });
      const verJson = await verRes.json();
      if (!verRes.ok || !verJson.success || !verJson.expiresAt) {
        notify.error(verJson.error || "Passkey verification failed.");
        return;
      }
      const nextExpMs = new Date(verJson.expiresAt).getTime();
      coreExpiryTransitionRef.current = false;
      setCoreSessionLocked(false);
      setCommSessionMode("full");
      setCommInactivitySecondsLeft(null);
      setSessionExpiresAt(nextExpMs);
      notify.success("Core ERP session unlocked with Passkey.");
    } catch (err: any) {
      if (err?.name !== "NotAllowedError") {
        notify.error(err?.message || "Passkey unlock cancelled.");
      }
    } finally {
      setUnlockingCoreBusy(false);
    }
  }

  // Vendor Management CRUD
  async function handleAddVendor(vendorData: Omit<Vendor, "id" | "created_at">) {
    const newVendor: Vendor = {
      ...vendorData,
      id: "ven_" + Date.now(),
      created_at: new Date().toISOString().slice(0, 10),
    };
    const updated = [newVendor, ...vendors];
    setVendors(updated);
    try {
      await fetch("/api/vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newVendor),
      });
    } catch (e) {
      console.warn("Failed to persist vendor via API", e);
    }
  }

  async function handleUpdateVendor(vendor: Vendor) {
    const updated = vendors.map((v) => (v.id === vendor.id ? vendor : v));
    setVendors(updated);
    try {
      await fetch("/api/vendors", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vendor),
      });
    } catch (e) {
      console.warn("Failed to update vendor via API", e);
    }
  }

  async function handleDeleteVendor(id: string) {
    const updated = vendors.filter((v) => v.id !== id);
    setVendors(updated);
    try {
      await fetch(`/api/vendors?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (e) {
      console.warn("Failed to delete vendor via API", e);
    }
  }

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
  }, [theme]);

  function handleToggleTheme(newTheme: "dark" | "light") {
    setTheme(newTheme);
    if (typeof window !== "undefined") {
      localStorage.setItem("aven_theme", newTheme);
    }
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", newTheme === "dark");
      document.documentElement.classList.toggle("light", newTheme === "light");
    }
  }

  // Update & Persist Quotation (Serialized per quotation ID to prevent false double-click concurrency conflicts)
  async function handleSaveQuotation(quote: Quotation, forceOverwrite = false): Promise<Quotation | null> {
    const initialAliasId = quote.id ? quoteIdAliasRef.current.get(quote.id) || quote.id : "";
    const queueKey = initialAliasId || quote.quotation_no || "active_quote";
    const queuedAtEditSeq = quoteEditSeqRef.current;
    const prevChain = quoteSaveChainRef.current.get(queueKey) || Promise.resolve();

    const executeSave = async (): Promise<Quotation | null> => {
      const saveSeq = ++quoteSaveSeqRef.current;
      const resolvedIdAlias = (quote.id && quoteIdAliasRef.current.get(quote.id)) || quote.id;
      const activeCur = currentQuoteRef.current;
      const isActiveSameRecord = Boolean(
        activeCur &&
          (activeCur.id === quote.id ||
            activeCur.id === resolvedIdAlias ||
            (Boolean(quote.quotation_no) && activeCur.quotation_no === quote.quotation_no))
      );

      // Only merge activeCur on top of quote when edits happened AFTER this save was queued;
      // otherwise an un-rendered currentQuoteRef must never clobber recalculated quoteToSave fields or newer versions.
      const baseSnapshot: Quotation =
        !forceOverwrite && isActiveSameRecord && quoteEditSeqRef.current > queuedAtEditSeq
          ? ({ ...quote, ...activeCur } as Quotation)
          : quote;

      const canonicalId = (baseSnapshot.id && quoteIdAliasRef.current.get(baseSnapshot.id)) || baseSnapshot.id;
      const isExisting =
        persistedQuoteIdsRef.current.has(canonicalId) || persistedQuoteIdsRef.current.has(baseSnapshot.id);
      const knownAuthVer = Math.max(
        authoritativeQuoteVersionRef.current.get(canonicalId) || 0,
        authoritativeQuoteVersionRef.current.get(baseSnapshot.id) || 0
      );
      const preparedVersion = isExisting
        ? Math.max(knownAuthVer, Number((baseSnapshot as any).version || 1))
        : (baseSnapshot as any).version;

      const preparedQuote: Quotation = {
        ...baseSnapshot,
        id: canonicalId,
        ...(preparedVersion !== undefined ? { version: preparedVersion } : {}),
      } as Quotation;

      setSavingQuoteId(preparedQuote.id);
      recoverySchedulerRef.current?.cancelPending("quotation", preparedQuote.id);
      if (quote.id && quote.id !== preparedQuote.id) {
        recoverySchedulerRef.current?.cancelPending("quotation", quote.id);
      }
      recoverySchedulerRef.current?.cancelPending("quotation", "current");
      setQuotations((prev) => {
        const idx = prev.findIndex((q) => q.id === preparedQuote.id || q.quotation_no === preparedQuote.quotation_no);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = preparedQuote;
          return copy;
        }
        return [preparedQuote, ...prev];
      });
      if (isActiveSameRecord) {
        applyCurrentQuote(preparedQuote);
      }

      const isRevisionDraft =
        !isExisting &&
        Boolean(
          (preparedQuote as any)._isRevisionDraft ||
            (preparedQuote as any).original_quotation_no ||
            /(?:-R\d+)+$/i.test(preparedQuote.quotation_no || "")
        );

      const preFetchEditSeq = quoteEditSeqRef.current;

      try {
        // Wait for any in-flight private drawing upload before serializing quotation JSON.
        const pendingUpload =
          drawingUploadPromisesRef.current.get(preparedQuote.id) ||
          (quote.id ? drawingUploadPromisesRef.current.get(quote.id) : undefined);
        if (pendingUpload) {
          const uploadedRef = await Promise.race([
            pendingUpload.catch(() => null),
            new Promise<null>((r) => setTimeout(() => r(null), 45_000)),
          ]);
          if (uploadedRef) {
            preparedQuote.design_image_path = uploadedRef;
          } else {
            notify.error("Design drawing upload did not complete. Quotation was not saved without its drawing — please retry.", {
              dedupeKey: `quote_draw_pending_fail_${preparedQuote.id}`,
            });
            return null;
          }
        }

        const payload: any = { ...preparedQuote };
        const rawDesignSrc = typeof payload.design_image_path === "string" ? payload.design_image_path : "";
        const isLargeInlineDrawing = rawDesignSrc.startsWith("data:image/") && rawDesignSrc.length >= 4096;
        if (isLargeInlineDrawing) {
          const persistedDrawingSrc =
            (canonicalId ? savedDrawingSrcByQuoteRef.current.get(canonicalId) : undefined) ||
            (quote.id ? savedDrawingSrcByQuoteRef.current.get(quote.id) : undefined);
          if (isExisting && persistedDrawingSrc === rawDesignSrc && rawDesignSrc.length > 65536) {
            // Historical unchanged inline drawing: avoid re-transmitting multi-MB JSON over Vercel.
            payload.omit_unchanged_drawing = true;
            delete payload.design_image_path;
          } else {
            const uploaded = await uploadQuotationDrawingDataUrl({
              dataUrl: rawDesignSrc,
              quoteId: isExisting ? canonicalId : undefined,
              headers: getTabAuthHeaders(),
              signal: AbortSignal.timeout(45_000),
            });
            payload.design_image_path = uploaded.src;
            preparedQuote.design_image_path = uploaded.src;
          }
        }

        if (!isExisting) {
          if (isRevisionDraft) {
            payload.auto_number = false;
            payload.is_revision = true;
            payload.revision_base_no = stripQuotationRevisionSuffix(
              (preparedQuote as any).original_quotation_no || preparedQuote.quotation_no
            );
          } else {
            payload.auto_number = true;
          }
        } else if (forceOverwrite && quoteConflict?.serverQuote) {
          payload.expected_version = (quoteConflict.serverQuote as any).version;
        } else {
          const expected = Math.max(knownAuthVer, Number((preparedQuote as any).version || 0));
          if (Number.isFinite(expected) && expected > 0) {
            payload.expected_version = expected;
          }
        }

        const res = await fetch("/api/quotes", {
          method: isExisting ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", ...getTabAuthHeaders() },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30_000),
        });
        const data = await res.json().catch(() => null);
        if (res.status === 413) {
          notify.error("Quotation payload too large for server limit. Ensure the design image is <= 10 MB and retry.", {
            dedupeKey: `quote_413_${preparedQuote.id}`,
          });
          return null;
        }

        if (res.status === 401) {
          void handleLogout("Your session has expired. Please sign in again.");
          return null;
        }
        if (res.status === 409 && data?.code === "CONCURRENCY_CONFLICT") {
          setQuoteConflict({
            message:
              data.error ||
              "This quotation has been updated elsewhere. Your unsaved changes are safe.",
            localQuote: preparedQuote,
            serverQuote: data.serverRecord || preparedQuote,
          });
          notify.warning("This quotation has been updated elsewhere. Your unsaved changes are safe.", {
            dedupeKey: `quote_conflict_${preparedQuote.id}`,
          });
          return null;
        }

        if (res.ok && data) {
          const serverQuote =
            data.quote && typeof data.quote === "object"
              ? data.quote
              : typeof data.id === "string" || data.version !== undefined || data.quotation_no
              ? data
              : null;
          if (!serverQuote) {
            return null;
          }
          const resolvedId = serverQuote.id || preparedQuote.id;
          const committedVer = Number(serverQuote.version ?? (Number((preparedQuote as any).version || 0) + 1));
          const resolvedUpdatedAt = serverQuote.updated_at || (preparedQuote as any).updated_at || new Date().toISOString();

          if (resolvedId && resolvedId !== preparedQuote.id) {
            quoteIdAliasRef.current.set(preparedQuote.id, resolvedId);
          }
          if (quote.id && resolvedId && quote.id !== resolvedId) {
            quoteIdAliasRef.current.set(quote.id, resolvedId);
          }

          persistedQuoteIdsRef.current.add(preparedQuote.id);
          if (resolvedId) persistedQuoteIdsRef.current.add(resolvedId);
          if (resolvedId) {
            authoritativeQuoteVersionRef.current.set(resolvedId, committedVer);
            selfSavedVersionByQuoteRef.current.set(resolvedId, committedVer);
          }
          authoritativeQuoteVersionRef.current.set(preparedQuote.id, committedVer);
          selfSavedVersionByQuoteRef.current.set(preparedQuote.id, committedVer);
          setSelfSavedVersions((prev) => ({
            ...prev,
            [preparedQuote.id]: committedVer,
            ...(resolvedId ? { [resolvedId]: committedVer } : {}),
          }));

          const liveNow = currentQuoteRef.current;
          const hadInFlightEdits = Boolean(
            liveNow &&
              (liveNow.id === preparedQuote.id || liveNow.id === resolvedId) &&
              quoteEditSeqRef.current > preFetchEditSeq
          );

          setQuoteConflict(null);
          quoteDirtyRef.current = hadInFlightEdits;

          // Cancel pending drafts and wait for serialized DELETE cleanup across all alias keys before continuing
          const discardKeys = Array.from(
            new Set([resolvedId, preparedQuote.id, quote.id, "current"].filter(Boolean) as string[])
          );
          await Promise.all(
            discardKeys.map((k) => recoverySchedulerRef.current?.discardSnapshot("quotation", k))
          );

          // Merge authoritative server fields onto any live keystrokes typed while PUT was in flight
          const liveBase =
            hadInFlightEdits && saveSeq === quoteSaveSeqRef.current && liveNow
              ? liveNow
              : preparedQuote;

          const syncedQuote: Quotation = {
            ...liveBase,
            ...(resolvedId ? { id: resolvedId } : {}),
            ...(serverQuote.quotation_no ? { quotation_no: serverQuote.quotation_no } : {}),
            ...(serverQuote.original_quotation_no !== undefined ? { original_quotation_no: serverQuote.original_quotation_no } : {}),
            ...(serverQuote.revision_index !== undefined ? { revision_index: serverQuote.revision_index } : {}),
            ...(serverQuote.pi_number !== undefined ? { pi_number: serverQuote.pi_number } : {}),
            ...(serverQuote.tax_invoice_number !== undefined ? { tax_invoice_number: serverQuote.tax_invoice_number } : {}),
            ...(serverQuote.issuing_company_id !== undefined ? { issuing_company_id: serverQuote.issuing_company_id } : {}),
            ...(serverQuote.company_snapshot !== undefined ? { company_snapshot: serverQuote.company_snapshot } : {}),
            ...(serverQuote.design_image_path !== undefined ? { design_image_path: serverQuote.design_image_path } : {}),
            updated_at: resolvedUpdatedAt,
            version: committedVer,
            _lightweight: false,
          } as Quotation;
          delete (syncedQuote as any)._isRevisionDraft;
          delete (syncedQuote as any)._unchanged_drawing_preserved;
          if (typeof syncedQuote.design_image_path === "string" && syncedQuote.design_image_path) {
            savedDrawingSrcByQuoteRef.current.set(resolvedId || preparedQuote.id, syncedQuote.design_image_path);
          }
          recoverySchedulerRef.current?.rememberSavedDrawing(syncedQuote);

          if (hadInFlightEdits) {
            // Preserve genuine edits typed while save was in flight against the new committed version (never old v1)
            recoverySchedulerRef.current?.scheduleSave(
              "quotation",
              resolvedId || preparedQuote.id,
              {
                quote: syncedQuote,
                recordId: resolvedId || preparedQuote.id,
                loadedUpdatedAt: resolvedUpdatedAt,
              },
              committedVer
            );
          } else {
            recoverySchedulerRef.current?.seedSavedHash("quotation", resolvedId || preparedQuote.id, {
              quote: syncedQuote,
              recordId: resolvedId || preparedQuote.id,
              loadedUpdatedAt: resolvedUpdatedAt,
            });
          }

          if (resolvedId && resolvedId !== preparedQuote.id) {
            hydratedQuoteCacheRef.current.delete(preparedQuote.id);
          }
          hydratedQuoteCacheRef.current.set(resolvedId || preparedQuote.id, syncedQuote);

          setQuotations((prev) =>
            prev.map((q) => (q.id === preparedQuote.id || q.id === resolvedId ? syncedQuote : q))
          );
          if (
            currentQuoteRef.current?.id === preparedQuote.id ||
            currentQuoteRef.current?.id === resolvedId
          ) {
            applyCurrentQuote(syncedQuote);
          }
          notify.success(`Saved ${syncedQuote.quotation_no}`, { dedupeKey: `quote_saved_${syncedQuote.quotation_no}` });
          return syncedQuote;
        }
        if (data?.error) {
          notify.error(data.error, { dedupeKey: `quote_save_err_${preparedQuote.id}` });
        }
      } catch (e: any) {
        console.warn("Failed to persist quote to database", e);
        const msg =
          e?.name === "TimeoutError" || e?.name === "AbortError"
            ? "Quotation save request timed out. Your local changes are preserved — please retry."
            : e?.message || "Could not save quotation right now. Your edits remain intact.";
        notify.error(msg, {
          dedupeKey: `quote_net_err_${preparedQuote.id}`,
        });
      } finally {
        setSavingQuoteId((prev) => (prev === preparedQuote.id ? null : prev));
      }
      return null;
    };

    const runPromise = prevChain.catch(() => null).then(executeSave);
    quoteSaveChainRef.current.set(queueKey, runPromise);
    return runPromise;
  }

  // Delete Quotation from Database
  async function handleDeleteQuotation(id: string) {
    const updated = quotations.filter((q) => q.id !== id && q.quotation_no !== id);
    setQuotations(updated);
    if (currentQuote.id === id || currentQuote.quotation_no === id) {
      if (updated.length > 0) setCurrentQuote(updated[0]);
    }
    try {
      await fetch(`/api/quotes?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: getTabAuthHeaders(),
      });
    } catch (e) {
      console.warn("Failed to delete quote via API", e);
    }
  }

  const syncEditableDraftsWithProfiles = useCallback(
    (profilesList: CompanyProfile[], defaultCo: CompanyInfo | null | undefined) => {
      const basePrimary: CompanyProfile | CompanyInfo | null =
        (defaultCo?.name ? defaultCo : null) ||
        profilesList.find((p) => p.is_default && p.is_active !== false) ||
        profilesList[0] ||
        null;

      const resolveForDraft = (doc?: { issuing_company_id?: string | null; branding_preset_id?: string | null } | null): CompanyInfo | null => {
        if (!basePrimary) return null;
        const pid = doc?.branding_preset_id || doc?.issuing_company_id;
        if (pid) {
          const match = profilesList.find((p) => p.id === pid);
          if (match) return applyNinePresetFields(basePrimary, match);
        }
        return basePrimary;
      };

      const isLockedQuote = (q: Quotation | null | undefined): boolean =>
        evaluateQuotationSnapshotLock(q).isLocked;

      const cur = currentQuoteRef.current;
      if (cur && !isLockedQuote(cur)) {
        const isUntouchedNewDraft =
          (cur.id === "q_new_draft" || !persistedQuoteIdsRef.current.has(cur.id)) &&
          !quoteDirtyRef.current &&
          !(cur as any).branding_preset_id;
        const nextComp = isUntouchedNewDraft
          ? resolveForDraft(null)
          : resolveForDraft(cur);
        if (nextComp && nextComp.name) {
          const nextSnap = toCompanySnapshot(nextComp);
          const nextQuote = {
            ...cur,
            issuing_company_id: cur.issuing_company_id || (basePrimary as any)?.id || "primary",
            company_snapshot: nextSnap,
          };
          applyCurrentQuote(nextQuote);
        }
      }

      hydratedQuoteCacheRef.current.forEach((cached, id) => {
        if (!isLockedQuote(cached)) {
          const nextComp = resolveForDraft(cached);
          if (nextComp && nextComp.name) {
            hydratedQuoteCacheRef.current.set(id, {
              ...cached,
              issuing_company_id: cached.issuing_company_id || (basePrimary as any)?.id || "primary",
              company_snapshot: toCompanySnapshot(nextComp),
            });
          }
        }
      });

      setQuotations((prev) =>
        prev.map((q) => {
          if (isLockedQuote(q)) return q;
          const nextComp = resolveForDraft(q);
          if (!nextComp || !nextComp.name) return q;
          return {
            ...q,
            issuing_company_id: q.issuing_company_id || (basePrimary as any)?.id || "primary",
            company_snapshot: toCompanySnapshot(nextComp),
          };
        })
      );

      setWorkspacePoData((prev) => {
        if (!prev || prev.approval_status === "Approved") return prev;
        const nextComp = resolveForDraft(prev);
        if (!nextComp || !nextComp.name) return prev;
        return {
          ...prev,
          issuing_company_id: prev.issuing_company_id || (basePrimary as any)?.id || "primary",
          company_snapshot: toCompanySnapshot(nextComp),
        };
      });
    },
    []
  );

  const refreshCompanyProfiles = useCallback(async () => {
    try {
      const headers = getTabAuthHeaders();
      const cpRes = await fetch("/api/company?mode=list", { cache: "no-store", headers });
      if (cpRes.ok) {
        const cpData = await cpRes.json();
        if (Array.isArray(cpData?.profiles)) {
          setCompanyProfiles(cpData.profiles);
          if (cpData.defaultCompany?.name) setCompany(cpData.defaultCompany);
          syncEditableDraftsWithProfiles(cpData.profiles, cpData.defaultCompany || null);
          return cpData;
        }
      }
      const cRes = await fetch("/api/company", { cache: "no-store", headers });
      if (cRes.ok) {
        const cData = await cRes.json();
        if (cData && cData.name) {
          setCompany(cData);
          syncEditableDraftsWithProfiles([], cData);
        }
      }
    } catch {}
    return null;
  }, [syncEditableDraftsWithProfiles]);

  // Centralized Company Profile Update (called after verified DB persistence or direct programmatic save)
  async function handleUpdateCompany(newCompany: CompanyInfo) {
    const savedId = (newCompany as any).id || company.id || "primary";
    const isAlreadySaved = Boolean((newCompany as any).updated_at);
    let authoritative: CompanyProfile | CompanyInfo = { ...newCompany, id: savedId };

    if (!isAlreadySaved) {
      try {
        const res = await fetch("/api/company", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...getTabAuthHeaders() },
          body: JSON.stringify({ ...newCompany, id: savedId }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.success === false) {
          notify.error(json?.error || "Failed to save company profile to database.");
          return;
        }
        if (json?.profile) {
          authoritative = json.profile;
        }
      } catch (e) {
        console.warn("Failed to persist company via API", e);
        notify.error("Network error while saving company profile.");
        return;
      }
    }

    const nextDefault = (authoritative as any).is_default !== false ? authoritative : company;
    if ((authoritative as any).is_default !== false || savedId === (company as any).id) {
      setCompany(authoritative);
    }
    const prevProfiles = companyProfilesRef.current;
    const exists = prevProfiles.some((p) => p.id === savedId);
    const nextProfiles = exists
      ? prevProfiles.map((p) => (p.id === savedId ? { ...p, ...(authoritative as any) } : p))
      : prevProfiles.length > 0
      ? prevProfiles
      : [authoritative as CompanyProfile];
    companyProfilesRef.current = nextProfiles;
    setCompanyProfiles(nextProfiles);
    syncEditableDraftsWithProfiles(nextProfiles, nextDefault);
    await refreshCompanyProfiles();
  }

  // New Fresh Quotation (Next sequential serial number in current IST FY & Single-Company ERP context)
  function handleNewQuotation() {
    const activeFy = getCurrentFY();
    const basePrimary =
      companyProfiles.find((p) => p.is_default && p.is_active !== false) ||
      companyProfiles.find((p) => p.id === "primary") ||
      company;
    const preferredId = activeSelectedCompanyIdRef.current;
    const preferredPreset =
      (preferredId ? companyProfiles.find((p) => p.id === preferredId && p.is_active !== false) : null) ||
      basePrimary;
    const defaultCoId = (basePrimary as any).id || "primary";
    const defaultSnap = toCompanySnapshot(applyNinePresetFields(basePrimary, preferredPreset));

    const nextNo = nextFYQuotationNo(quotations, activeFy);
    const newId = "q_" + Date.now();
    const todayStr = new Date().toISOString().slice(0, 10);

    const newQ: Quotation = {
      id: newId,
      quotation_no: nextNo,
      date: todayStr,
      client_name: "",
      client_address: "",
      client_contact: "",
      client_email: "",
      client_gstin: "",
      client_header: "To, ",
      subject: "",
      product_type: "",
      place_of_supply: "27-Maharashtra",
      state: "27-Maharashtra",
      terms:
        "• Delivery Within 1 weeks from the date of payment confirmation.\n• Payment Terms:\n1. 50% Advance 2. 50% Before Dispatch\n• Payment Retention: NIL\n• Freight and Installation Included.\n• Material unloading, civil work and material handling equipment during installation are in client's scope.\n• Power supply up to panel is in client's scope.\n• Validity: 15 days from the date of quotation.\n• Any additional changes will be charged extra.",
      items: [
        {
          id: "it_1",
          name: "",
          hsn: "",
          size: "",
          qty: 1,
          unit: "Nos",
          price: 0,
          amount: 0,
        },
      ],
      subtotal: 0,
      tax_amount: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      round_off: 0,
      total: 0,
      packaging_mode: "not_applicable",
      packaging_percent: 2,
      packaging_amount: 0,
      packaging_hsn: "",
      advance_mode: "fixed",
      advance_percent: 0,
      advance_received: 0,
      balance_amount: 0,
      amount_words: "",
      status: "Draft",
      is_maharashtra: true,
      pi_number: "",
      tax_invoice_number: "",
      issuing_company_id: defaultCoId,
      branding_preset_id: (preferredPreset as any).id || defaultCoId,
      company_snapshot: defaultSnap,
      design_image_path: "",
      technical_specs: {},
      spec_profile_id: "",
    };
    setQuotations([newQ, ...quotations]);
    applyCurrentQuote(newQ);
    quoteDirtyRef.current = false;
    setQuoteConflict(null);
    setQuoteViewOnly(false);

    // Preview authoritative company-scoped next numbers without consuming counters
    void (async () => {
      try {
        let token = "";
        try {
          const raw = sessionStorage.getItem("aven_tab_session");
          if (raw) token = JSON.parse(raw)?.token || "";
        } catch {}
        const res = await fetch(
          `/api/company/next-number?companyId=${encodeURIComponent(defaultCoId)}&date=${encodeURIComponent(todayStr)}`,
          { headers: token ? { "x-tab-session": token } : {} }
        );
        if (res.ok) {
          const preview = await res.json();
          applyCurrentQuote((prev) =>
            prev.id === newId
              ? {
                  ...prev,
                  quotation_no: preview.quotation_no || prev.quotation_no,
                }
              : prev
          );
          setQuotations((prevList) =>
            prevList.map((item) =>
              item.id === newId
                ? {
                    ...item,
                    quotation_no: preview.quotation_no || item.quotation_no,
                  }
                : item
            )
          );
        }
      } catch {}
    })();
  }

  // Revised Quotation Workflow: always allocate -R1, -R2, -R3 within the original quotation family without touching new-quote counter
  async function handleReviseQuotation() {
    if (!currentQuote) return;
    const baseSource = (await ensureFullQuote(currentQuote)) || currentQuote;
    const baseNo = stripQuotationRevisionSuffix(baseSource.original_quotation_no || baseSource.quotation_no);
    let maxFamilyRev = getQuotationRevisionIndex(baseSource.quotation_no);
    for (const q of quotations) {
      if (stripQuotationRevisionSuffix(q.original_quotation_no || q.quotation_no) === baseNo) {
        const revIdx = getQuotationRevisionIndex(q.quotation_no);
        if (revIdx > maxFamilyRev) maxFamilyRev = revIdx;
      }
    }
    const nextRevIndex = maxFamilyRev + 1;
    const baseRev = createRevision({
      ...baseSource,
      quotation_no: maxFamilyRev > 0 ? `${baseNo}-R${maxFamilyRev}` : baseNo,
    });
    const uniqueRevId = `qrev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const revisedQuote: Quotation = {
      ...baseRev,
      id: uniqueRevId,
      quotation_no: `${baseNo}-R${nextRevIndex}`,
      original_quotation_no: baseNo,
      revision_index: nextRevIndex,
      issuing_company_id: baseSource.issuing_company_id || company.id || "primary",
      company_snapshot: baseSource.company_snapshot || toCompanySnapshot(resolveEffectiveCompany(baseSource, companyProfiles, company)),
      tax_invoice_number: "",
      tax_invoice_date: "",
      _lightweight: false,
    } as Quotation;
    delete (revisedQuote as any).version;
    (revisedQuote as any)._isRevisionDraft = true;

    setQuotations((prev) => [revisedQuote, ...prev]);
    applyCurrentQuote(revisedQuote);
    quoteDirtyRef.current = false;
    setQuoteConflict(null);
    setQuoteViewOnly(false);
    notify.success(`Created Revision Draft: ${revisedQuote.quotation_no}`);
  }

  // ============================================================
  // EXACT UI-TO-PDF EXPORT SYSTEM (100% IDENTICAL APPEARANCE)
  // Direct High-Resolution Vector/Canvas PDF + Native Save As Picker
  // ============================================================

  async function ensurePrintElementReady(elementId: string): Promise<HTMLElement | null> {
    let el = document.getElementById(elementId);
    if (el) return el;
    setPrintSheetsMounted(true);
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 40));
      el = document.getElementById(elementId);
      if (el) return el;
    }
    return null;
  }

  function getQuotationDrawingSignature(src: string | null | undefined): string {
    if (!src) return "";
    return `${src.length}:${src.slice(0, 48)}:${src.slice(-48)}`;
  }

  function startQuotationDrawingUpload(targetQuote: Quotation): boolean {
    const raw = typeof targetQuote.design_image_path === "string" ? targetQuote.design_image_path : "";
    if (!raw.startsWith("data:image/") || raw.length < 4096) return false;
    const qId = targetQuote.id || "current";
    // Skip re-uploading an unchanged historical inline Base64 drawing already persisted in DB
    if (persistedQuoteIdsRef.current.has(qId) && savedDrawingSrcByQuoteRef.current.get(qId) === raw) {
      return false;
    }
    const sig = getQuotationDrawingSignature(raw);
    if (latestDrawingSignatureRef.current.get(qId) === sig && drawingUploadPromisesRef.current.has(qId)) {
      return true;
    }
    latestDrawingSignatureRef.current.set(qId, sig);
    const isExisting = persistedQuoteIdsRef.current.has(qId);

    const p = uploadQuotationDrawingDataUrl({
      dataUrl: raw,
      quoteId: isExisting ? qId : undefined,
      headers: getTabAuthHeaders(),
      signal: AbortSignal.timeout(45_000),
    })
      .then((uploaded) => {
        if (latestDrawingSignatureRef.current.get(qId) !== sig) {
          return uploaded.src;
        }
        const liveNow = currentQuoteRef.current;
        if (
          liveNow &&
          (liveNow.id === qId || quoteIdAliasRef.current.get(qId) === liveNow.id) &&
          getQuotationDrawingSignature(liveNow.design_image_path) === sig
        ) {
          const updatedLive: Quotation = { ...liveNow, design_image_path: uploaded.src } as Quotation;
          applyCurrentQuote(updatedLive);
          recoverySchedulerRef.current?.scheduleSave(
            "quotation",
            updatedLive.id || "current",
            {
              quote: updatedLive,
              recordId: updatedLive.id,
              loadedUpdatedAt: (updatedLive as any).updated_at || null,
            },
            Number((updatedLive as any).version || 1)
          );
        }
        setQuotations((prev) =>
          prev.map((row) =>
            (row.id === qId || quoteIdAliasRef.current.get(qId) === row.id) &&
            getQuotationDrawingSignature(row.design_image_path) === sig
              ? ({ ...row, design_image_path: uploaded.src } as Quotation)
              : row
          )
        );
        return uploaded.src;
      })
      .catch((err: any) => {
        const msg = err?.message || "Failed to store design drawing privately.";
        notify.error(msg, {
          dedupeKey: `quote_drawing_err_${qId}`,
        });
        const isValidationReject = /exceeds.*10 MB|Only PNG, JPG, JPEG, and WebP/i.test(msg);
        const liveNow = currentQuoteRef.current;
        if (liveNow && liveNow.id === qId && getQuotationDrawingSignature(liveNow.design_image_path) === sig) {
          const targetQuoteForRec = isValidationReject
            ? ({
                ...liveNow,
                design_image_path: savedDrawingSrcByQuoteRef.current.get(qId) || "",
              } as Quotation)
            : liveNow;
          if (isValidationReject) {
            applyCurrentQuote(targetQuoteForRec);
          }
          recoverySchedulerRef.current?.scheduleSave(
            "quotation",
            targetQuoteForRec.id || "current",
            {
              quote: targetQuoteForRec,
              recordId: targetQuoteForRec.id,
              loadedUpdatedAt: (targetQuoteForRec as any).updated_at || null,
            },
            Number((targetQuoteForRec as any).version || 1)
          );
        }
        return null;
      })
      .finally(() => {
        if (drawingUploadPromisesRef.current.get(qId) === p) {
          drawingUploadPromisesRef.current.delete(qId);
        }
      });

    drawingUploadPromisesRef.current.set(qId, p);
    return true;
  }

  async function waitForImagesInContainer(root: HTMLElement, timeoutMs = 15_000) {
    const imgs = Array.from(root.querySelectorAll("img"));
    if (imgs.length === 0) return;
    await Promise.race([
      Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete && img.naturalWidth > 0) {
                resolve();
                return;
              }
              const done = () => {
                img.removeEventListener("load", done);
                img.removeEventListener("error", done);
                resolve();
              };
              img.addEventListener("load", done, { once: true });
              img.addEventListener("error", done, { once: true });
              if (img.complete) resolve();
            })
        )
      ),
      new Promise<void>((r) => setTimeout(r, timeoutMs)),
    ]);
  }

  // 1. Export Official 2-Page Quotation PDF (Page 1 Technical + Page 2 Commercial Offer)
  async function handleExportQuotation() {
    if (exportInFlightRef.current) {
      if (exportStartedAtRef.current > 0 && Date.now() - exportStartedAtRef.current > 95_000) {
        exportInFlightRef.current = false;
      } else {
        notify.info("PDF generation is already in progress...", { dedupeKey: "pdf_busy_lock" });
        return;
      }
    }
    const myExportSeq = ++exportSeqRef.current;
    exportInFlightRef.current = true;
    exportStartedAtRef.current = Date.now();
    const exportController = new AbortController();
    const hardTimer = setTimeout(() => exportController.abort(), 95_000);
    try {
      if ((currentQuoteRef.current as any)?._lightweight) {
        await ensureFullQuote(currentQuoteRef.current);
        await new Promise((r) => setTimeout(r, 40));
      }
      const activeQuote = currentQuoteRef.current || currentQuote;
      const pendingUpload = activeQuote.id ? drawingUploadPromisesRef.current.get(activeQuote.id) : undefined;
      if (pendingUpload) {
        const uploadedRef = await Promise.race([
          pendingUpload.catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 30_000)),
        ]);
        if (!uploadedRef) {
          notify.error("Design drawing upload is still incomplete. Please wait or re-upload before generating PDF.", {
            dedupeKey: `pdf_draw_pending_${activeQuote.id}`,
          });
          return;
        }
      }
      const latestQuote = currentQuoteRef.current || activeQuote;
      const fileName = buildQuotationPdfName(latestQuote.quotation_no, latestQuote.date);

      const resolvedDrawing = await resolveQuotationDrawingForPdfExport({
        designImagePath: latestQuote.design_image_path,
        quoteId: persistedQuoteIdsRef.current.has(latestQuote.id) ? latestQuote.id : undefined,
        headers: getTabAuthHeaders(),
        signal: exportController.signal,
      }).catch((err: any) => {
        console.warn("[handleExportQuotation] Drawing export prep fallback:", err?.message || err);
        return { overrideSrc: null };
      });

      if (resolvedDrawing.overrideSrc) {
        setPdfExportImgOverride({
          quoteId: latestQuote.id,
          src: resolvedDrawing.overrideSrc,
          createdAt: Date.now(),
        });
        await new Promise((r) => setTimeout(r, 70));
      } else {
        setPdfExportImgOverride(null);
      }

      const p1 = await ensurePrintElementReady("export_page1");
      const p2 = await ensurePrintElementReady("export_table2");
      if (!p1 || !p2) {
        console.error("Quotation elements not found in DOM");
        return;
      }
      await waitForImagesInContainer(p1, 15_000);

      notify.info(`Preparing ${fileName}...`, { dedupeKey: `pdf_prep_${fileName}` });
      const success = await exportPdfLazily({
        fileName,
        elements: [p1, p2],
        signal: exportController.signal,
        timeoutMs: 90_000,
        onProgress: (msg) => {
          if (msg) notify.info(msg, { dedupeKey: `pdf_stage_${fileName}_${msg.slice(0, 14)}` });
        },
      });

      if (success) {
        notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
      }
    } catch (err: any) {
      notify.error(err?.message || "Failed to generate Quotation PDF.", { dedupeKey: "pdf_gen_err" });
    } finally {
      clearTimeout(hardTimer);
      if (exportSeqRef.current === myExportSeq) {
        setPdfExportImgOverride(null);
        exportInFlightRef.current = false;
        exportStartedAtRef.current = 0;
      }
    }
  }

  // 2. Export Official 1-Page Proforma Invoice (PI) PDF
  async function handleExportProforma() {
    if (exportInFlightRef.current) {
      notify.info("PDF generation is already in progress...", { dedupeKey: "pdf_busy_lock" });
      return;
    }
    exportInFlightRef.current = true;
    try {
      if ((currentQuoteRef.current as any)?._lightweight) {
        await ensureFullQuote(currentQuoteRef.current);
        await new Promise((r) => setTimeout(r, 40));
      }
      const activeQuote = currentQuoteRef.current || currentQuote;
      const fileName = buildPIPdfName(activeQuote.pi_number, activeQuote.date);
      const pi = await ensurePrintElementReady("export_pi");
      if (!pi) {
        console.error("PI element not found in DOM");
        return;
      }

      notify.info(`Preparing ${fileName}...`, { dedupeKey: `pdf_prep_${fileName}` });
      const success = await exportPdfLazily({
        fileName,
        elements: [pi],
        onProgress: (msg) => {
          if (msg) notify.info(msg, { dedupeKey: `pdf_stage_${fileName}_${msg.slice(0, 14)}` });
        },
      });

      if (success) {
        notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
      }
    } finally {
      exportInFlightRef.current = false;
    }
  }

  // 3. Export Official 1-Page Tax Invoice (TI) PDF
  async function handleExportTaxInvoice() {
    if (exportInFlightRef.current) {
      notify.info("PDF generation is already in progress...", { dedupeKey: "pdf_busy_lock" });
      return;
    }
    exportInFlightRef.current = true;
    try {
      if ((currentQuoteRef.current as any)?._lightweight) {
        await ensureFullQuote(currentQuoteRef.current);
        await new Promise((r) => setTimeout(r, 40));
      }
      const activeQuote = currentQuoteRef.current || currentQuote;
      // Statutory GST Validation Requirement: B2B registered requires valid 15-char GSTIN; B2C unregistered allows blank GSTIN
      const clientGstin = (activeQuote.client_gstin || "").trim();
      if (clientGstin) {
        const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/i;
        if (!gstinPattern.test(clientGstin)) {
          alert(
            `⚠️ Tax Invoice Generation Blocked: Client GSTIN '${clientGstin}' is invalid.\n\nLeave Client GSTIN blank for Unregistered (B2C) Tax Invoices, or enter a valid 15-character GSTIN (e.g. 27ABLCS1425N1ZX) for B2B Tax Invoices.`
          );
          return;
        }
      }

      const fileName = buildTIPdfName(activeQuote.tax_invoice_number, activeQuote.date);
      const ti = await ensurePrintElementReady("export_ti");
      if (!ti) {
        console.error("TI element not found in DOM");
        return;
      }

      notify.info(`Preparing ${fileName}...`, { dedupeKey: `pdf_prep_${fileName}` });
      const success = await exportPdfLazily({
        fileName,
        elements: [ti],
        onProgress: (msg) => {
          if (msg) notify.info(msg, { dedupeKey: `pdf_stage_${fileName}_${msg.slice(0, 14)}` });
        },
      });

      if (success) {
        notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
      }
    } finally {
      exportInFlightRef.current = false;
    }
  }

  // 4. Export Official 1-Page Purchase Order (PO) PDF
  async function handleExportPurchaseOrder(poOverride?: POType) {
    if (exportInFlightRef.current) {
      notify.info("PDF generation is already in progress...", { dedupeKey: "pdf_busy_lock" });
      return;
    }
    exportInFlightRef.current = true;
    exportStartedAtRef.current = Date.now();
    try {
      const activePo = poOverride || (effectiveView === "purchase_orders" ? workspacePoData : null);
      const fileName = buildPOPdfName(
        activePo?.po_number || "PO-2026-011",
        activePo?.po_date || currentQuote.date
      );
      const po = await ensurePrintElementReady("export_po");
      if (!po) {
        console.error("PO element not found in DOM");
        return;
      }

      notify.info(`Preparing ${fileName}...`, { dedupeKey: `pdf_prep_${fileName}` });
      const success = await exportPdfLazily({
        fileName,
        elements: [po],
        onProgress: (msg) => notify.info(msg, { dedupeKey: `pdf_prog_${fileName}` }),
      });

      if (success) {
        notify.success(`Saved ${fileName} successfully!`, { dedupeKey: `pdf_done_${fileName}` });
      }
    } finally {
      exportInFlightRef.current = false;
      exportStartedAtRef.current = 0;
    }
  }

  function handleExportSinglePage(tabKey: string) {
    if (tabKey === "pi") handleExportProforma();
    else if (tabKey === "ti") handleExportTaxInvoice();
    else if (tabKey === "po") handleExportPurchaseOrder();
    else handleExportQuotation();
  }

  // User Management with API persistence
  async function handleAddUser(userData: Omit<User, "id">) {
    const newUser: User = {
      ...userData,
      id: "usr_" + Date.now(),
      created_at: new Date().toISOString().slice(0, 10),
    };
    setUsers((prev) => [...prev, newUser]);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(userData),
      });
      if (res.ok) {
        const saved = await res.json();
        setUsers((prev) => prev.map((u) => (u.id === newUser.id ? saved : u)));
      }
    } catch (e) {
      console.warn("Failed to persist user via API", e);
    }
  }

  async function handleDeleteUser(id: string) {
    setUsers((prev) => prev.filter((u) => u.id !== id));
    try {
      await fetch(`/api/users?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (e) {
      console.warn("Failed to delete user via API", e);
    }
  }

  async function handleUpdateRole(id: string, role: "Admin" | "User") {
    setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, role } : u)));
    if (currentUser?.id === id) {
      const updated = { ...currentUser, role };
      setCurrentUser(updated);
      if (typeof window !== "undefined") {
        const raw = sessionStorage.getItem("aven_tab_session");
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            parsed.user = updated;
            sessionStorage.setItem("aven_tab_session", JSON.stringify(parsed));
          } catch (e) {}
        }
      }
    }
    try {
      await fetch("/api/users", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, role }),
      });
    } catch (e) {
      console.warn("Failed to update user role via API", e);
    }
  }

  async function refreshUsers(tokenOverride?: string) {
    try {
      let token = tokenOverride || "";
      if (!token && typeof window !== "undefined") {
        const raw = sessionStorage.getItem("aven_tab_session");
        if (raw) token = JSON.parse(raw)?.token || "";
      }
      const res = await fetch("/api/users", {
        headers: token ? { "x-tab-session": token } : {},
      });
      if (res.ok) {
        const uData = await res.json();
        if (Array.isArray(uData)) setUsers(uData);
      }
    } catch (e) {
      console.warn("Could not refresh users from API", e);
    }
  }

  function handleLogin(
    user: User,
    sessionInfo?: {
      expiresAt?: string;
      token?: string;
      mustChangePassword?: boolean;
      onboardingRequired?: boolean;
      passwordExpiresAt?: string | null;
      passkeyExpiryExempt?: boolean;
      sessionPolicy?: "inactivity_20m" | "fixed" | "restricted" | null;
      featureFlags?: EnterpriseFeatureFlags;
    }
  ) {
    setCurrentUser(user);
    setSessionPolicy(sessionInfo?.sessionPolicy || null);
    if (sessionInfo?.featureFlags) setFeatureFlags(sessionInfo.featureFlags);
    const nextDefaultView = defaultViewForRole(user);
    navHistoryRef.current = [];
    setNavHistory([]);
    setCurrentView(nextDefaultView);
    if (typeof window !== "undefined") {
      try {
        window.history.replaceState({ avenDepth: 0, avenView: nextDefaultView }, "");
      } catch {}
    }
    const forcedChange = Boolean(sessionInfo?.mustChangePassword || user.must_change_password);
    const needsOnb = Boolean(sessionInfo?.onboardingRequired || user.onboarding_required);
    setMustChangePassword(forcedChange);
    setOnboardingRequired(needsOnb);
    setPasswordExpiresAt(sessionInfo?.passwordExpiresAt || user.password_expires_at || null);
    setIsPasskeyExpiryExempt(Boolean(sessionInfo?.passkeyExpiryExempt));
    const token = sessionInfo?.token || "";
    let expiresMs: number;
    if (sessionInfo?.expiresAt) {
      expiresMs = new Date(sessionInfo.expiresAt).getTime();
    } else {
      const isAdmin = (user.role || "").toUpperCase() === "ADMIN";
      expiresMs = Date.now() + (isAdmin ? 20 * 60 : 15 * 60) * 1000;
    }
    setSessionExpiresAt(expiresMs);
    lastUserInteractionAtRef.current = Date.now();
    lastActivityHeartbeatSentAtRef.current = Date.now();
    inactivityPreFlushDoneRef.current = false;

    if (typeof window !== "undefined") {
      sessionStorage.setItem(
        "aven_tab_session",
        JSON.stringify({ user, expiresAt: new Date(expiresMs).toISOString(), token })
      );
      localStorage.removeItem("aven_current_user");
    }
    if (!forcedChange && !needsOnb) {
      loadPersistentData(token, user, nextDefaultView);
      installNativeBlobDownloadInterceptor();
      void bindNativeDeviceAfterLogin(token);
      void registerNativePushNotifications(token);
      if (typeof window !== "undefined" && !isCapacitorNative() && typeof Notification !== "undefined" && Notification.permission === "granted") {
        void registerFirebaseWebPushToken({ tabToken: token, interactive: false });
      }
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search);
        const deepView = sp.get("view") as AppView | null;
        if (deepView && canAccessErpView(user, deepView)) {
          setCurrentView(deepView);
        }
      }
    }
  }

  const [biometricLocked, setBiometricLocked] = useState(false);

  // Foreground FCM + Service Worker click-to-navigate listener (authorized & deduped)
  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired || typeof window === "undefined") return;
    let active = true;
    let stopFcm: (() => void) | null = null;
    const shownPushTags = new Set<string>();

    const showDedupedPushToast = (msg: { title: string; body: string; tag?: string }) => {
      const k = msg.tag || `${msg.title}_${msg.body}`;
      if (shownPushTags.has(k)) return;
      shownPushTags.add(k);
      if (shownPushTags.size > 80) {
        const first = shownPushTags.values().next().value;
        if (first) shownPushTags.delete(first);
      }
      notify.info(msg.title, { dedupeKey: `push_${k}` });
    };

    const navigateFromPush = (linkView?: string) => {
      const u = currentUserRef.current;
      if (!u || !linkView) return;
      const target = linkView as AppView;
      if (canAccessErpView(u, target)) {
        navigateWithUnsavedGuard(target);
      }
    };

    const onSwMessage = (ev: MessageEvent) => {
      const d = ev?.data;
      if (!d || typeof d !== "object") return;
      if (d.type === "AVEN_FOREGROUND_PUSH") {
        showDedupedPushToast({ title: String(d.title || "AVEN360"), body: String(d.body || ""), tag: String(d.tag || "") });
      } else if (d.type === "AVEN_PUSH_NAVIGATE") {
        navigateFromPush(typeof d.linkView === "string" ? d.linkView : "");
      } else if (d.type === "AVEN_SW_ACTIVATED") {
        void (async () => {
          const clientBuild = process.env.NEXT_PUBLIC_BUILD_VERSION || "";
          if (!clientBuild) return;
          const isUnsafeToReload = () =>
            Boolean(
              quoteDirtyRef.current ||
                quoteConflictRef.current ||
                recoverySchedulerRef.current?.hasUnsyncedWork()
            );
          if (isUnsafeToReload()) {
            if (recoverySchedulerRef.current?.hasUnsyncedWork()) {
              void recoverySchedulerRef.current.flushAll({ keepalive: true, timeoutMs: 1800 });
            }
            return;
          }
          try {
            const hRes = await fetch("/api/health", { cache: "no-store" });
            const hData = await hRes.json().catch(() => null);
            if (hRes.ok && hData?.buildVersion && hData.buildVersion !== clientBuild && !isUnsafeToReload()) {
              const guardKey = `aven_reload_${hData.buildVersion}`;
              if (!sessionStorage.getItem(guardKey)) {
                sessionStorage.setItem(guardKey, "1");
                window.location.reload();
              }
            }
          } catch {}
        })();
      }
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }
    if (!isCapacitorNative()) {
      void listenForegroundFirebaseMessages((msg) => {
        if (!active) return;
        showDedupedPushToast(msg);
      }).then((unsub) => {
        if (active) stopFcm = unsub;
        else unsub();
      });
    }

    return () => {
      active = false;
      stopFcm?.();
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, [currentUser, mustChangePassword, onboardingRequired]);

  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired || !isCapacitorNative()) return;
    let lastBackgroundAt = 0;
    let removeListener: (() => void) | null = null;
    void import("@capacitor/app").then(({ App }) => {
      const h = App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) {
          lastBackgroundAt = Date.now();
        } else if (lastBackgroundAt > 0 && Date.now() - lastBackgroundAt > 15000) {
          setBiometricLocked(true);
        }
      });
      removeListener = () => {
        void h.then((l) => l.remove()).catch(() => {});
      };
    }).catch(() => {});
    return () => removeListener?.();
  }, [currentUser, mustChangePassword, onboardingRequired]);

  async function handleLogout(reason?: string) {
    let tabTok = "";
    if (typeof window !== "undefined") {
      try {
        tabTok = JSON.parse(sessionStorage.getItem("aven_tab_session") || "{}")?.token || "";
      } catch {}
    }
    void clearSensitiveMobileState(tabTok);
    setBiometricLocked(false);
    const isExpiredAuto =
      typeof reason === "string" &&
      (reason.toLowerCase().includes("expired") || reason.toLowerCase().includes("inactivity"));
    recoverySchedulerRef.current?.setEnabled(false);
    if (!isExpiredAuto && currentUser) {
      await recoverySchedulerRef.current?.flushAll({ keepalive: true, timeoutMs: 1800 });
    }
    recoveryLoadedRef.current = false;
    setPendingRecoverySnapshots([]);
    setRecoveredMailPayload(null);
    setRecoveredExpensePayload(null);
    setRecoveredFinancePayload(null);
    setRecoveredAdminPayload(null);
    setDraftStatusDetail(null);
    setShowPreExpiryNotice(false);
    setDraftSaveStatus("idle");
    persistedQuoteIdsRef.current.clear();
    authoritativeQuoteVersionRef.current.clear();
    selfSavedVersionByQuoteRef.current.clear();
    setSelfSavedVersions({});
    setSavingQuoteId(null);
    quoteIdAliasRef.current.clear();
    quoteEditSeqRef.current = 0;
    hydratedQuoteCacheRef.current.clear();
    quoteSaveChainRef.current.clear();
    fullQuoteInFlightRef.current.clear();
    drawingUploadPromisesRef.current.clear();
    latestDrawingSignatureRef.current.clear();
    savedDrawingSrcByQuoteRef.current.clear();
    setPdfExportImgOverride(null);
    exportInFlightRef.current = false;
    exportStartedAtRef.current = 0;
    setQuoteConflict(null);
    setCurrentUser(null);
    setSessionExpiresAt(null);
    setSessionPolicy(null);
    setCoreSessionLocked(false);
    setCommSessionMode("full");
    setCommInactivitySecondsLeft(null);
    coreExpiryTransitionRef.current = false;
    setMustChangePassword(false);
    setOnboardingRequired(false);
    setPasswordExpiresAt(null);
    setIsPasskeyExpiryExempt(false);
    setIsChangePasswordOpen(false);
    setPersonalSettingsSection("profile");
    navHistoryRef.current = [];
    setNavHistory([]);
    setActiveSubTarget(undefined);
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("aven_tab_session");
      localStorage.removeItem("aven_current_user");
    }
    setMobileMenuOpen(false);
    setSessionExpiredMsg(typeof reason === "string" ? reason : "");
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: tabTok ? { "x-tab-session": tabTok } : undefined,
      });
    } catch (e) {
      // ignore
    }
  }

  const handleGlobalCoreRefresh = useCallback(
    async (signal: AbortSignal): Promise<CoreRefreshResult> => {
      const failed: string[] = [];
      let token = "";
      if (typeof window !== "undefined") {
        try {
          const raw = sessionStorage.getItem("aven_tab_session");
          if (raw) {
            const parsed = JSON.parse(raw);
            token = typeof parsed?.token === "string" ? parsed.token : "";
          }
        } catch {
          // ignore malformed sessionStorage
        }
      }

      const headers: HeadersInit = token ? { "x-tab-session": token } : {};
      let latestUser: User | null = currentUser;

      // 1. Revalidate authentication session & latest RBAC permissions
      try {
        const sRes = await fetch("/api/auth/session", {
          cache: "no-store",
          signal,
          headers,
        });
        if (sRes.status === 401) {
          handleLogout("Your session has expired. Please sign in again.");
          return { sessionValid: false, failed: ["session"] };
        }
        if (sRes.ok) {
          const sData = await sRes.json();
          if (sData?.authenticated === false || !sData?.user) {
            handleLogout("Your session has expired. Please sign in again.");
            return { sessionValid: false, failed: ["session"] };
          }
          latestUser = sData.user;
          setCurrentUser(sData.user);
          if (sData.sessionPolicy) setSessionPolicy(sData.sessionPolicy);
          setMustChangePassword(Boolean(sData.mustChangePassword));
          setOnboardingRequired(Boolean(sData.onboardingRequired || sData.user?.onboarding_required));
          if (sData.expiresAt) {
            const expMs =
              typeof sData.expiresAt === "number"
                ? sData.expiresAt
                : new Date(sData.expiresAt).getTime();
            if (!Number.isNaN(expMs)) setSessionExpiresAt(expMs);
          }
          if (typeof window !== "undefined") {
            try {
              const raw = sessionStorage.getItem("aven_tab_session");
              if (raw) {
                const parsed = JSON.parse(raw);
                parsed.user = sData.user;
                if (sData.expiresAt) parsed.expiresAt = sData.expiresAt;
                sessionStorage.setItem("aven_tab_session", JSON.stringify(parsed));
              }
            } catch {
              // non-fatal
            }
          }
        } else {
          failed.push("session");
        }
      } catch (e) {
        if ((e as Error)?.name === "AbortError") throw e;
        failed.push("session");
      }

      if (!latestUser) {
        return { sessionValid: false, failed: ["session"] };
      }

      // 2. Refresh only shared core datasets relevant to the active workspace
      const role = normalizeRole(latestUser.role);
      const needsQuotes =
        (currentView === "overview" || currentView === "quotation" || currentView === "purchase_orders" || currentView === "finance") &&
        (hasPermission(latestUser, "quotations.view_all") || hasPermission(latestUser, "quotations.view_own"));
      const needsVendors =
        (currentView === "purchase_orders" || currentView === "quotation" || currentView === "overview") &&
        (role === "Admin" ||
          hasPermission(latestUser, "purchase_order.create") ||
          hasPermission(latestUser, "purchase_order.view_all") ||
          hasPermission(latestUser, "purchase_order.view_own") ||
          hasPermission(latestUser, "purchase_order.approve") ||
          hasPermission(latestUser, "quotations.view_all"));
      const needsSpecs =
        currentView === "quotation" &&
        (hasPermission(latestUser, "quotations.view_all") || hasPermission(latestUser, "quotations.view_own"));
      const needsUsers = currentView === "settings" && hasPermission(latestUser, "users.manage");

      const tasks: Promise<void>[] = [];
      if (currentView === "settings" || currentView === "quotation" || currentView === "purchase_orders") {
        tasks.push(
          (async () => {
            try {
              const cpRes = await fetch("/api/company?mode=list", { cache: "no-store", signal, headers });
              if (cpRes.ok) {
                const cpData = await cpRes.json();
                if (Array.isArray(cpData?.profiles)) {
                  setCompanyProfiles(cpData.profiles);
                  if (cpData.defaultCompany?.name) setCompany(cpData.defaultCompany);
                  return;
                }
              }
              const cRes = await fetch("/api/company", { cache: "no-store", signal, headers });
              if (cRes.ok) {
                const cData = await cRes.json();
                if (cData && cData.name) setCompany(cData);
              } else {
                failed.push("company");
              }
            } catch (e) {
              if ((e as Error)?.name === "AbortError") throw e;
              failed.push("company");
            }
          })()
        );
      }

      if (needsQuotes) {
        tasks.push(
          (async () => {
            const fetchSeqSnapshot = quoteSaveSeqRef.current;
            try {
              const qRes = await fetch("/api/quotes", { cache: "no-store", signal, headers });
              if (qRes.ok) {
                const qData = await qRes.json();
                if (Array.isArray(qData)) {
                  for (const srv of qData) {
                    if (srv?.id) {
                      persistedQuoteIdsRef.current.add(String(srv.id));
                      const srvVer = Number((srv as any).version || 1);
                      const prevVer = authoritativeQuoteVersionRef.current.get(String(srv.id)) || 0;
                      if (srvVer >= prevVer) authoritativeQuoteVersionRef.current.set(String(srv.id), srvVer);
                    }
                  }
                  setQuotesError("");
                  setQuotations((prevList) => {
                    const unsavedLocal = prevList.filter(
                      (item) => item?.id && !persistedQuoteIdsRef.current.has(item.id) && ((item as any)._isRevisionDraft || item.id === currentQuoteRef.current?.id)
                    );
                    const mergedServer = qData.map((srv: Quotation) => {
                      const localVer = authoritativeQuoteVersionRef.current.get(srv.id) || 0;
                      const srvVer = Number((srv as any).version || 1);
                      const existingLocal = prevList.find((x) => x.id === srv.id);
                      const cachedFull = hydratedQuoteCacheRef.current.get(srv.id);
                      if (cachedFull && srvVer > Number((cachedFull as any).version || 1)) {
                        hydratedQuoteCacheRef.current.delete(srv.id);
                      }
                      if (fetchSeqSnapshot !== quoteSaveSeqRef.current && existingLocal && Number((existingLocal as any).version || 0) >= srvVer) {
                        return existingLocal;
                      }
                      if (existingLocal && localVer > srvVer) return existingLocal;
                      if (cachedFull && Number((cachedFull as any).version || 1) >= srvVer && !(cachedFull as any)._lightweight) {
                        return cachedFull;
                      }
                      return srv;
                    });
                    return [...unsavedLocal, ...mergedServer];
                  });
                  if (!quoteDirtyRef.current && fetchSeqSnapshot === quoteSaveSeqRef.current) {
                    const cur = currentQuoteRef.current;
                    const matched = qData.find(
                      (q: Quotation) => q.id === cur.id || q.quotation_no === cur.quotation_no
                    );
                    if (matched && Number((cur as any).version || 0) <= Number((matched as any).version || 1)) {
                      const cachedFull = hydratedQuoteCacheRef.current.get(matched.id);
                      if (cachedFull && Number((cachedFull as any).version || 1) >= Number((matched as any).version || 1) && !(cachedFull as any)._lightweight) {
                        applyCurrentQuote(cachedFull);
                      } else if ((cur as any)._lightweight === false && (matched as any)._lightweight) {
                        applyCurrentQuote({
                          ...matched,
                          design_image_path: cur.design_image_path,
                          company_snapshot: cur.company_snapshot || matched.company_snapshot,
                          _lightweight: false,
                        } as Quotation);
                      } else {
                        applyCurrentQuote(matched);
                      }
                    }
                  }
                }
              } else if (qRes.status !== 403) {
                failed.push("quotes");
              }
            } catch (e) {
              if ((e as Error)?.name === "AbortError") throw e;
              failed.push("quotes");
            }
          })()
        );
      }

      if (needsVendors) {
        tasks.push(
          (async () => {
            try {
              const vRes = await fetch("/api/vendors", { cache: "no-store", signal, headers });
              if (vRes.ok) {
                const vData = await vRes.json();
                if (Array.isArray(vData) && vData.length > 0) setVendors(vData);
              } else if (vRes.status !== 403) {
                failed.push("vendors");
              }
            } catch (e) {
              if ((e as Error)?.name === "AbortError") throw e;
              failed.push("vendors");
            }
          })()
        );
      }

      if (needsSpecs) {
        tasks.push(
          (async () => {
            try {
              const spRes = await fetch("/api/spec-profiles", { cache: "no-store", signal, headers });
              if (spRes.ok) {
                const spData = await spRes.json();
                if (Array.isArray(spData) && spData.length > 0) setSpecProfiles(spData);
              } else if (spRes.status !== 403) {
                failed.push("spec-profiles");
              }
            } catch (e) {
              if ((e as Error)?.name === "AbortError") throw e;
              failed.push("spec-profiles");
            }
          })()
        );
      }

      if (needsUsers) {
        tasks.push(
          (async () => {
            try {
              const uRes = await fetch("/api/users", { cache: "no-store", signal, headers });
              if (uRes.ok) {
                const uData = await uRes.json();
                if (Array.isArray(uData) && uData.length > 0) setUsers(uData);
              } else if (uRes.status !== 403) {
                failed.push("users");
              }
            } catch (e) {
              if ((e as Error)?.name === "AbortError") throw e;
              failed.push("users");
            }
          })()
        );
      }

      await Promise.allSettled(tasks);
      return { sessionValid: true, failed };
    },
    [currentUser]
  );

  // Mount offscreen PDF export sheets strictly when entering document/finance views or opening share modals
  // so Home Overview never eagerly downloads printable chunks or template assets.
  useEffect(() => {
    if (!currentUser || mustChangePassword || onboardingRequired) return;
    if (
      currentView === "quotation" ||
      currentView === "purchase_orders" ||
      currentView === "finance" ||
      currentView === "mail" ||
      Boolean(mailSeed?.autoAttachDoc) ||
      Boolean(quoteShareDocKind) ||
      Boolean(quoteWaDocKind)
    ) {
      setPrintSheetsMounted(true);
    }
  }, [currentUser, mustChangePassword, onboardingRequired, currentView, quoteShareDocKind, quoteWaDocKind]);

  const effectiveQuoteCompany = useMemo(
    () => resolveEffectiveCompany(currentQuote, companyProfiles, company),
    [
      currentQuote.id,
      currentQuote.issuing_company_id,
      (currentQuote as any).branding_preset_id,
      currentQuote.company_snapshot,
      currentQuote.status,
      (currentQuote as any)._raw_status,
      currentQuote.tax_invoice_number,
      (currentQuote as any).tax_invoice_date,
      (currentQuote as any).ti_issued,
      (currentQuote as any).company_snapshot_locked,
      (currentQuote as any).snapshot_lock_state,
      companyProfiles,
      company,
    ]
  );

  const effectivePoCompany = useMemo(
    () => resolveEffectiveCompany(workspacePoData, companyProfiles, company),
    [
      workspacePoData.id,
      workspacePoData.issuing_company_id,
      (workspacePoData as any).branding_preset_id,
      workspacePoData.company_snapshot,
      workspacePoData.approval_status,
      workspacePoData.status,
      companyProfiles,
      company,
    ]
  );

  // Premium Minimal Startup Screen (Zero description essay or splash footer; Platinum Light / Obsidian Dark + Safe Areas)
  if (isAuthChecking) {
    return (
      <div
        data-testid="startup-splash-screen"
        className="min-h-[100dvh] bg-gradient-to-br from-[#E1E5EA] via-[#D2D6DC] to-[#C2C6CC] dark:from-[#08080A] dark:via-[#08080A] dark:to-[#08080A] text-[#17191C] dark:text-[#FFFFFF] flex flex-col items-center justify-center px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none"
      >
        <div className="flex flex-col items-center text-center gap-3.5">
          <div className="w-12 h-12 rounded-[14px] bg-[#080808] dark:bg-white/10 border border-black/15 dark:border-white/20 shadow-lg flex items-center justify-center">
            <svg viewBox="0 0 100 92" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-7 h-7" aria-hidden="true">
              <path d="M46 6 L57 6 L33 84 L12 84 Z" fill="#FFFFFF" />
              <path d="M52 6 L66 6 L88 84 L69 84 L57 38 L46 6 Z" fill="#E5E5E5" opacity="0.94" />
              <path d="M20 71 C36 53 60 47 83 56 L77 69 C57 62 39 66 24 81 Z" fill="#FFFFFF" />
            </svg>
          </div>
          <div className="text-[16px] font-semibold tracking-tight">AVEN360 ERP</div>
          <div className="w-24 h-1 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
            <div className="h-full w-1/2 rounded-full bg-[#080808] dark:bg-white animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        onLogin={(u, s) => {
          setSessionExpiredMsg("");
          handleLogin(u, s);
        }}
        availableUsers={users}
        sessionMessage={sessionExpiredMsg}
      />
    );
  }

  // Non-bypassable Mandatory First-Login Security Setup Wizard (Steps 1-6)
  if (onboardingRequired) {
    return (
      <OnboardingSecurityWizard
        theme={theme}
        onToggleTheme={handleToggleTheme}
        currentUser={currentUser}
        onLogout={handleLogout}
        onCompleted={({ user: unlockedUser, session: unlockedSession }) => {
          setOnboardingRequired(false);
          setMustChangePassword(false);
          setCurrentUser(unlockedUser);
          setIsPasskeyExpiryExempt(Boolean(unlockedSession.passkeyExpiryExempt));
          const expMs = new Date(unlockedSession.expiresAt).getTime();
          setSessionExpiresAt(expMs);
          const nextDefaultView = defaultViewForRole(unlockedUser);
          setCurrentView(nextDefaultView);
          if (typeof window !== "undefined") {
            sessionStorage.setItem(
              "aven_tab_session",
              JSON.stringify({
                user: unlockedUser,
                expiresAt: unlockedSession.expiresAt,
                token: unlockedSession.token,
              })
            );
          }
          loadPersistentData(unlockedSession.token, unlockedUser, nextDefaultView);
        }}
      />
    );
  }

  // Non-bypassable 15-day / forced password change gate
  if (mustChangePassword) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${theme === "dark" ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"}`}>
        <PasswordChangeModal
          isOpen={true}
          forced={true}
          userEmail={currentUser.email}
          passwordExpiresAt={passwordExpiresAt}
          theme={theme}
          onLogout={() => handleLogout("Password change required before accessing ERP.")}
          onSuccess={({ token, expiresAt, passwordExpiresAt: nextExp }) => {
            setMustChangePassword(false);
            setPasswordExpiresAt(nextExp || null);
            const updatedUser = { ...currentUser, must_change_password: false, password_expires_at: nextExp || null };
            setCurrentUser(updatedUser);
            const expMs = new Date(expiresAt).getTime();
            setSessionExpiresAt(expMs);
            if (typeof window !== "undefined") {
              sessionStorage.setItem(
                "aven_tab_session",
                JSON.stringify({ user: updatedUser, expiresAt, token })
              );
            }
            loadPersistentData(token, updatedUser);
          }}
        />
      </div>
    );
  }

  const canExportPdf = hasPermission(currentUser, "quotations.export");
  const canCreateQuotation = hasPermission(currentUser, "quotations.create");
  const canSendEmail = hasPermission(currentUser, "mail.send");
  const canDeleteQuotation = hasPermission(currentUser, "quotations.delete");
  const canonicalRole = normalizeRole(currentUser.role);
  const canViewFinance = canAccessFinance(currentUser);
  const canViewOverview = canAccessOverview(currentUser);
  const canViewQuotations = canAccessQuotations(currentUser);
  const canViewPurchaseOrders = canAccessPurchaseOrders(currentUser);
  const canUseMail = canAccessMail(currentUser);
  const canOpenAdmin = canAccessAdminWorkspace(currentUser);
  const canOpenPersonalSettings = canAccessPersonalSettings(currentUser);
  const defaultAuthorizedView = getDefaultAuthorizedView(currentUser);

  const effectiveView: AppView =
    currentView === "connect" && (!featureFlags.aconnect || !canAccessConnect(currentUser))
      ? defaultAuthorizedView
      : canAccessErpView(currentUser, currentView)
      ? currentView
      : defaultAuthorizedView;

  function getActiveScrollTop(): number {
    if (typeof document === "undefined") return 0;
    const el = document.querySelector('[data-testid="workspace-scroll-container"]');
    return el instanceof HTMLElement ? el.scrollTop : 0;
  }

  function restoreScrollTop(top?: number) {
    if (typeof document === "undefined" || typeof top !== "number") return;
    window.requestAnimationFrame(() => {
      const targetTop = Math.max(0, top);
      const el = document.querySelector('[data-testid="workspace-scroll-container"]');
      if (el instanceof HTMLElement) el.scrollTop = targetTop;
    });
  }

  function navigateWithUnsavedGuard(
    targetView: AppView,
    opts?: {
      subTarget?: string;
      financeTab?: string;
      purchaseTab?: string;
      quoteId?: string;
      quoteViewOnly?: boolean;
      replaceHistory?: boolean;
    }
  ): boolean {
    if (!canAccessErpView(currentUser, targetView)) {
      setMobileMenuOpen(false);
      return false;
    }
    if (effectiveView === "quotation" && targetView !== "quotation" && quoteDirtyRef.current) {
      if (typeof window !== "undefined" && !window.confirm("You have unsaved changes in this quotation. Leave without saving?")) {
        setMobileMenuOpen(false);
        return false;
      }
      quoteDirtyRef.current = false;
    }
    const switchingQuote = targetView === "quotation" && Boolean(opts?.quoteId) && opts?.quoteId !== currentQuoteRef.current?.id;
    const changingSubTab =
      (opts?.financeTab !== undefined && opts.financeTab !== financeTabRef.current) ||
      (opts?.purchaseTab !== undefined && opts.purchaseTab !== purchaseTabRef.current) ||
      (opts?.subTarget !== undefined && opts.subTarget !== activeSubTargetRef.current);
    if (!opts?.replaceHistory && (targetView !== effectiveView || switchingQuote || changingSubTab)) {
      const entry: NavHistoryEntry = {
        view: effectiveView,
        subTarget: activeSubTargetRef.current,
        financeTab: financeTabRef.current,
        purchaseTab: purchaseTabRef.current,
        quoteId: effectiveView === "quotation" ? currentQuoteRef.current?.id : undefined,
        quoteViewOnly: quoteViewOnlyRef.current,
        scrollTop: getActiveScrollTop(),
      };
      const nextStack = [...navHistoryRef.current.slice(-24), entry];
      navHistoryRef.current = nextStack;
      setNavHistory(nextStack);
      if (typeof window !== "undefined") {
        try {
          window.history.pushState({ avenDepth: nextStack.length, avenView: targetView }, "");
        } catch {}
      }
    }
    if (opts?.financeTab !== undefined) setFinanceInitialTab(opts.financeTab);
    if (opts?.purchaseTab !== undefined) setPurchaseInitialTab(opts.purchaseTab);
    if (opts?.subTarget !== undefined) {
      setActiveSubTarget(opts.subTarget);
    } else if (targetView === "connect") {
      setActiveSubTarget("messages");
    }
    setQuoteViewOnly(Boolean(opts?.quoteViewOnly));
    setCurrentView(targetView);
    setMobileMenuOpen(false);
    restoreScrollTop(0);
    return true;
  }

  function handleUnifiedBack(opts?: { fromPopState?: boolean }): boolean {
    if (isGlobalSearchOpen) { setIsGlobalSearchOpen(false); return true; }
    if (mobileMenuOpen) { setMobileMenuOpen(false); return true; }
    if (isUserModalOpen) { setIsUserModalOpen(false); return true; }
    if (isVendorModalOpen) { setIsVendorModalOpen(false); return true; }
    if (isChangePasswordOpen) { setIsChangePasswordOpen(false); return true; }
    if (isAuditLogsOpen) { setIsAuditLogsOpen(false); return true; }
    if (quoteReportDialogOpen) { setQuoteReportDialogOpen(false); return true; }
    if (quoteShareDocKind) { setQuoteShareDocKind(null); return true; }
    if (quoteWaDocKind) { setQuoteWaDocKind(null); return true; }

    if (typeof window !== "undefined") {
      const layerEvent = new CustomEvent("aven:back-layer", { cancelable: true });
      if (!window.dispatchEvent(layerEvent)) {
        return true;
      }
      const activeDialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      if (activeDialog) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return true;
      }
    }

    if (effectiveView === "quotation" && quoteDirtyRef.current) {
      if (typeof window !== "undefined" && !window.confirm("You have unsaved changes in this quotation. Leave without saving?")) {
        if (opts?.fromPopState && typeof window !== "undefined") {
          try {
            window.history.pushState({ avenDepth: navHistoryRef.current.length, avenView: effectiveView }, "");
          } catch {}
        }
        return false;
      }
      quoteDirtyRef.current = false;
    }

    if (navHistoryRef.current.length > 0) {
      const prev = navHistoryRef.current[navHistoryRef.current.length - 1];
      const nextStack = navHistoryRef.current.slice(0, -1);
      navHistoryRef.current = nextStack;
      setNavHistory(nextStack);

      const safePrevView = canAccessErpView(currentUser, prev.view) ? prev.view : defaultAuthorizedView;
      if (prev.financeTab !== undefined) setFinanceInitialTab(prev.financeTab);
      if (prev.purchaseTab !== undefined) setPurchaseInitialTab(prev.purchaseTab);
      setActiveSubTarget(prev.subTarget);
      setQuoteViewOnly(Boolean(prev.quoteViewOnly));

      if (safePrevView === "quotation" && prev.quoteId) {
        const cached = hydratedQuoteCacheRef.current.get(prev.quoteId) || quotations.find((item) => item.id === prev.quoteId);
        if (cached) applyCurrentQuote(cached);
      }
      setCurrentView(safePrevView);
      restoreScrollTop(prev.scrollTop);
      if (!opts?.fromPopState && typeof window !== "undefined") {
        try {
          window.history.replaceState({ avenDepth: nextStack.length, avenView: safePrevView }, "");
        } catch {}
      }
      return true;
    }

    setQuoteViewOnly(false);
    if (effectiveView !== defaultAuthorizedView) {
      setCurrentView(defaultAuthorizedView);
      restoreScrollTop(0);
      if (!opts?.fromPopState && typeof window !== "undefined") {
        try {
          window.history.replaceState({ avenDepth: 0, avenView: defaultAuthorizedView }, "");
        } catch {}
      }
      return true;
    }
    return false;
  }

  handleUnifiedBackRef.current = handleUnifiedBack;

  async function openMailForQuotation(
    q: Quotation,
    docKind: "quotation" | "pi" | "ti" | "po" = "quotation"
  ) {
    setCurrentQuote(q);
    const hydrated = (await ensureFullQuote(q)) || q;
    setCurrentQuote(hydrated);
    const docComp = resolveEffectiveCompany(hydrated, companyProfiles, company);
    const subjectMap = {
      quotation: `Quotation ${hydrated.quotation_no} for ${hydrated.product_type || "Industrial Automation"} - ${docComp.name}`,
      pi: `Proforma Invoice ${hydrated.pi_number || hydrated.quotation_no} - ${docComp.name}`,
      ti: `Tax Invoice ${hydrated.tax_invoice_number || hydrated.quotation_no} - ${docComp.name}`,
      po: `Purchase Order ${workspacePoData.po_number || "PO-2026-011"} - ${effectivePoCompany.name}`,
    };
    const docTypeMap = {
      quotation: "Quotation" as const,
      pi: "Proforma Invoice" as const,
      ti: "Tax Invoice" as const,
      po: "Purchase Order" as const,
    };
    setMailSeed({
      to: docKind === "po" ? vendors[0]?.email || "" : hydrated.client_email || "",
      subject: subjectMap[docKind],
      bodyHtml: `<p>Dear ${docKind === "po" ? "Sir/Madam" : hydrated.client_contact || "Sir/Madam"},</p><p>Please find attached our <strong>${docTypeMap[docKind]}</strong> (Ref: <strong>${hydrated.quotation_no}</strong>) for your review.</p>`,
      quotation: hydrated,
      documentType: docTypeMap[docKind],
      autoAttachDoc: docKind,
    });
    navigateWithUnsavedGuard("mail");
  }

  function openMailForReport(info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) {
    setMailSeed({
      to: "",
      subject: `${info.title} (${info.reportRef}) - ${info.periodLabel}`,
      bodyHtml: `<p>Dear Team,</p><p>Please review the generated management report <strong>${info.title}</strong> (Reference: <code>${info.reportRef}</code>) covering <strong>${info.periodLabel}</strong>.</p><p>Generated in AVEN360 ERP.</p>`,
      documentType: "General",
      attachments: info.pdfAttachment ? [info.pdfAttachment] : undefined,
    });
    navigateWithUnsavedGuard("mail");
  }

  return (
    <FinancialYearProvider>
      <SystemRefreshProvider onRefreshCore={handleGlobalCoreRefresh}>
      {/* ============================================================ */}
      {/* 1. INTERACTIVE SCREEN UI ROOT CONTAINER                      */}
      {/* ============================================================ */}
      <div
        id="screen_app_root"
        className={`h-dvh overflow-hidden flex ${
          theme === "dark" ? "text-[#FFFFFF]" : "text-[#080808]"
        }`}
      >
        {/* Left Sidebar */}
        <Sidebar
          currentView={effectiveView}
          onSelectView={navigateWithUnsavedGuard}
          activeSubTarget={activeSubTarget}
          onSelectSubTarget={setActiveSubTarget}
          pendingApprovalCount={pendingApprovalCount}
          staffTab={staffTab}
          onSelectStaffTab={(t) => setStaffTab(t)}
          currentUser={currentUser}
          theme={theme}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() =>
            setSidebarCollapsed((prev) => {
              const next = !prev;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem("aven_sidebar_collapsed", String(next));
                } catch {}
              }
              return next;
            })
          }
          onOpenUserManagement={() => {
            refreshUsers();
            setIsUserModalOpen(true);
            setMobileMenuOpen(false);
          }}
          onOpenAuditLogs={() => {
            setIsAuditLogsOpen(true);
            setMobileMenuOpen(false);
          }}
          onOpenChangePassword={() => {
            setIsChangePasswordOpen(true);
            setMobileMenuOpen(false);
          }}
          onOpenPersonalSecurity={() => {
            setPersonalSettingsSection("security");
            navigateWithUnsavedGuard("personal_settings");
          }}
          onLogout={handleLogout}
          isOpen={mobileMenuOpen}
          onOpen={() => setMobileMenuOpen(true)}
          onClose={() => setMobileMenuOpen(false)}
          onOpenVendorManagement={() => setIsVendorModalOpen(true)}
          enableConnect={featureFlags.aconnect}
          enableALeads={featureFlags.aleads}
        />

        {/* Main App Content (Fixed Header + Independently Scrollable Workspace) */}
        <main
          className={`flex-1 ml-0 ${
            sidebarCollapsed ? "md:ml-[68px]" : "md:ml-64"
          } md:transition-[margin-left] md:duration-250 md:ease-out flex flex-col min-w-0 min-h-0 h-full overflow-hidden`}
        >
          <Header
            isHomeView={effectiveView === defaultAuthorizedView && navHistory.length === 0}
            canGoBack={navHistory.length > 0 || effectiveView !== defaultAuthorizedView}
            onBack={() => {
              handleUnifiedBack();
            }}
            title={
              effectiveView === "overview"
                ? "aDash"
                : effectiveView === "purchase_orders"
                ? "aPurchase"
                : effectiveView === "finance"
                ? "aFinance"
                : effectiveView === "staff_portal"
                ? canonicalRole === "Store" ? "aStore" : "aExpense"
                : effectiveView === "mail"
                ? "aMail"
                : effectiveView === "connect"
                ? "aConnect"
                : effectiveView === "settings"
                ? resolveRoleWorkspaceLabel(currentUser)
                : effectiveView === "personal_settings"
                ? "aSettings"
                : effectiveView === "help"
                ? "aHelp"
                : effectiveView === "approvals"
                ? "Approval Centre"
                : effectiveView === "tasks"
                ? "Shared Tasks"
                : effectiveView === "crm"
                ? "aCRM"
                : effectiveView === "aleads"
                ? "aLeads"
                : effectiveView === "marketing"
                ? "aMarketing"
                : effectiveView === "projects"
                ? "aProject"
                : effectiveView === "store"
                ? "aStore"
                : effectiveView === "manufacture"
                ? "aManufacture"
                : effectiveView === "service"
                ? "aService"
                : effectiveView === "challans"
                ? "Delivery Challans"
                : effectiveView === "reports_hub"
                ? "aReports"
                : effectiveView === "people"
                ? "aPeople"
                : "aQuote"
            }
            subtitle={
              effectiveView === "overview"
                ? "Quotation pipeline, billing & recent activity"
                : effectiveView === "purchase_orders"
                ? "RFQs, Purchase Orders, GRN & Admin approval workflow"
                : effectiveView === "finance"
                ? "Orders, receivables, ledgers, expenses & reports"
                : effectiveView === "staff_portal"
                ? "Quick expense claims, approvals & reimbursements"
                : effectiveView === "mail"
                ? "Integrated Zoho SMTP, templates & AI assistant"
                : effectiveView === "connect"
                ? "Internal messaging, channels, calendar & report requests"
                : effectiveView === "settings"
                ? "Role-authorized configuration, profiles & governance"
                : effectiveView === "personal_settings"
                ? "Personal profile, security, devices & preferences"
                : effectiveView === "help"
                ? "Plain-language workspace guides, tips & walkthroughs"
                : effectiveView === "approvals"
                ? "Centralized pending approvals & Admin Purchase Order authorization"
                : effectiveView === "tasks"
                ? "Enterprise follow-ups, milestones & employee handovers"
                : effectiveView === "crm"
                ? "Leads, enquiries, pipeline & Customer 360"
                : effectiveView === "aleads"
                ? "Industrial discovery, verification & branded campaigns (AVEN / EVORA)"
                : effectiveView === "marketing"
                ? "Consented Brevo email & WhatsApp campaigns"
                : effectiveView === "projects"
                ? "Order execution, milestones & drawing revisions"
                : effectiveView === "store"
                ? "Multi-warehouse stock ledger, receipts & issues"
                : effectiveView === "manufacture"
                ? "BOM, MRP, work orders, QC & dispatch"
                : effectiveView === "service"
                ? "Warranty, installed equipment, tickets & AMC"
                : effectiveView === "challans"
                ? "Material dispatch, transporter details & acknowledgments"
                : effectiveView === "reports_hub"
                ? "Registers, GST summary, P&L & protected Business Insights"
                : effectiveView === "people"
                ? "Directory, leave requests, assets & offboarding handover"
                : "Proposals and scope estimates"
            }
            theme={theme}
            onToggleTheme={handleToggleTheme}
            searchTerm={searchTerm}
            onSearchChange={(s) => setSearchTerm(s)}
            onOpenGlobalSearch={() => setIsGlobalSearchOpen(true)}
            currentUser={currentUser}
            sessionExpiresAt={sessionExpiresAt}
            onOpenUserModal={() => {
              refreshUsers();
              setIsUserModalOpen(true);
            }}
            onOpenChangePassword={() => setIsChangePasswordOpen(true)}
            onOpenPersonalSecurity={() => {
              setPersonalSettingsSection("security");
              navigateWithUnsavedGuard("personal_settings");
            }}
            onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
            onLogout={handleLogout}
            onNavigateView={(v) => navigateWithUnsavedGuard(v as AppView)}
            commSessionMode={commSessionMode}
            commInactivitySecondsLeft={commInactivitySecondsLeft}
            onUnlockCoreSession={handleUnlockCoreWithPasskey}
            hideSessionTimer={isRollingInactivityActive}
            sessionPolicy={sessionPolicy}
          />

          <div
            data-testid="workspace-scroll-container"
            data-view={effectiveView}
            className={`flex-1 min-h-0 min-w-0 w-full ${
              effectiveView === "connect"
                ? "flex flex-col overflow-hidden pb-[calc(70px+env(safe-area-inset-bottom,0px))] md:pb-0"
                : effectiveView === "mail"
                ? "flex flex-col overflow-y-auto lg:overflow-hidden pb-[calc(70px+env(safe-area-inset-bottom,0px))] lg:pb-0"
                : "overflow-y-auto overscroll-y-contain touch-pan-y md:pb-8"
            }`}
          >

          {/* 5-Minute Inactivity Session Warning Banner */}
          {showSessionWarning && (
            <div className="fixed top-18 right-6 z-50 bg-rose-950 border border-rose-500/80 text-rose-200 px-4 py-3 rounded-[8px] shadow-xl flex items-center gap-3 animate-in fade-in slide-in-from-top-2 no-print">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
              <div>
                <p className="text-[12px] leading-[18px] font-semibold text-white">Session Expiry Warning</p>
                <p className="text-[11px] leading-[16px] text-rose-300">Your session will expire in 5 minutes due to inactivity.</p>
              </div>
              <button
                onClick={() => setShowSessionWarning(false)}
                className="text-rose-400 hover:text-white text-xs ml-2 cursor-pointer p-1"
                aria-label="Dismiss warning"
              >
                ✕
              </button>
            </div>
          )}

          {/* 2-Minute Pre-Expiry Draft Protection Banner */}
          {showPreExpiryNotice && (
            <div className="mx-3 sm:mx-6 mt-3 px-4 py-2 rounded-[8px] bg-[#F5F5F5] dark:bg-[#181818] border border-[#DADADA] dark:border-[#363636] text-[#080808] dark:text-[#FFFFFF] text-[12px] flex items-center justify-between gap-2 no-print">
              <span>
                <strong className="font-semibold">Session ending soon (&lt; 2 min):</strong> Unsaved workspace drafts have been secured for recovery on next sign-in.
              </span>
              <button
                type="button"
                onClick={() => setShowPreExpiryNotice(false)}
                className="text-xs opacity-70 hover:opacity-100 cursor-pointer px-1.5"
                aria-label="Dismiss notice"
              >
                ✕
              </button>
            </div>
          )}

          {/* Inline Draft Protection Failure Alert (rendered ONLY on error/offline/partial to prevent data loss) */}
          {(draftSaveStatus === "error" || draftSaveStatus === "offline" || draftSaveStatus === "partial") && (
            <div
              data-testid="draft-error-banner"
              role="alert"
              className="mx-3 sm:mx-6 mt-3 px-4 py-2 rounded-[8px] bg-rose-500/10 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[12px] leading-[18px] flex items-center gap-2 no-print"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong className="font-semibold">
                  {draftSaveStatus === "offline"
                    ? "Offline — Draft Pending Sync:"
                    : draftSaveStatus === "partial"
                      ? "Draft Partially Saved:"
                      : "Draft Protection Warning:"}
                </strong>{" "}
                {draftStatusDetail || "Unable to sync workspace draft — save your record directly."}
              </span>
            </div>
          )}

          {/* Automatic Workspace Recovery Banner after Re-Login */}
          {pendingRecoverySnapshots.length > 0 && (
            <div
              data-testid="workspace-recovery-banner"
              className="mx-3 sm:mx-6 mt-3 px-4 py-3 rounded-[8px] bg-[#FFFFFF] dark:bg-[#101010] border border-[#080808]/25 dark:border-[#FFFFFF]/25 text-[#080808] dark:text-[#FFFFFF] text-[12px] leading-[18px] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm no-print"
            >
              <div className="space-y-1">
                <div className="font-semibold">
                  Unsaved Workspace Drafts Available ({pendingRecoverySnapshots.length})
                </div>
                <div className="text-[11px] text-[#525252] dark:text-[#B5B5B5] flex flex-wrap items-center gap-1.5">
                  <span>Modules:</span>
                  {pendingRecoverySnapshots.map((snap) => (
                    <span
                      key={snap.id}
                      className="px-2 py-0.5 rounded border border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[10px] font-medium"
                    >
                      {snap.module === "quotation"
                        ? "aQuote"
                        : snap.module === "mail"
                          ? "aMail"
                          : snap.module === "purchase_order"
                            ? "aPurchase"
                            : snap.module === "finance_form"
                              ? "aFinance"
                              : snap.module === "expense_form"
                                ? "aExpense"
                                : snap.module === "spec_profile"
                                  ? "Spec Profiles"
                                  : snap.module === "admin_form"
                                    ? "aAdmin"
                                    : snap.module}
                      {snap.conflict ? " (Conflict Detected)" : ""}
                    </span>
                  ))}
                </div>
                {pendingRecoverySnapshots.some((s) => s.conflict && s.conflictReason) && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Notice: {pendingRecoverySnapshots.find((s) => s.conflict)?.conflictReason}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const owner = currentUserRef.current;
                    const restoredSnaps: RecoverySnapshotRecord[] = [];
                    const retained: RecoverySnapshotRecord[] = [];
                    for (const snapshot of pendingRecoverySnapshots) {
                      try {
                        restoredSnaps.push(await restoreQuoteDrawing(snapshot));
                      } catch {
                        retained.push(snapshot);
                      }
                    }
                    if (currentUserRef.current !== owner) return;
                    if (retained.length) {
                      notify.error("Cannot verify an original quotation drawing. Its draft was retained. Check the connection and quotation version.");
                      if (!restoredSnaps.length) return;
                    }
                    let targetView: AppView | null = null;
                    for (const snap of restoredSnaps) {
                      if (snap.module === "quotation" && snap.payload?.quote) {
                        const rq = snap.payload.quote;
                        if (rq?.id && Number((rq as any).version || 0) >= 1) {
                          persistedQuoteIdsRef.current.add(String(rq.id));
                        }
                        if (snap.payload.drawingVersion) recoverySchedulerRef.current?.rememberSavedDrawing(rq);
                        quoteDirtyRef.current = true;
                        setCurrentQuote(rq);
                        if (!targetView) targetView = "quotation";
                      } else if (snap.module === "mail" && snap.payload?.tabs) {
                        setRecoveredMailPayload(snap.payload);
                        if (!targetView) targetView = "mail";
                      } else if (snap.module === "purchase_order" && snap.payload?.po) {
                        setWorkspacePoData(snap.payload.po);
                        if (!targetView) targetView = "purchase_orders";
                      } else if (snap.module === "expense_form" && snap.payload) {
                        setRecoveredExpensePayload(snap.payload);
                        setStaffTab("add_expense");
                        if (!targetView) targetView = "staff_portal";
                      } else if (snap.module === "finance_form" && snap.payload) {
                        setRecoveredFinancePayload(snap.payload);
                        if (!targetView) targetView = "finance";
                      } else if (snap.module === "admin_form" && snap.payload) {
                        setRecoveredAdminPayload(snap.payload);
                        if (!targetView) targetView = "settings";
                      } else if (snap.module === "spec_profile" && snap.payload) {
                        if (!targetView) targetView = "quotation";
                        setTimeout(() => {
                          if (typeof window !== "undefined") {
                            window.dispatchEvent(
                              new CustomEvent("aven:restore-spec-profile", { detail: snap.payload })
                            );
                          }
                        }, 300);
                      }
                    }
                    const count = restoredSnaps.length;
                    setPendingRecoverySnapshots(retained);
                    if (retained.length) {
                      await Promise.all(
                        restoredSnaps.map((snap) =>
                          recoverySchedulerRef.current?.discardSnapshot(snap.module, snap.recordKey)
                        )
                      );
                    } else {
                      await recoverySchedulerRef.current?.discardSnapshot();
                    }
                    if (targetView) setCurrentView(targetView);
                    notify.success(
                      `Recovered ${count} workspace draft${count > 1 ? "s" : ""}.`,
                      { dedupeKey: "workspace_draft_recovered" }
                    );
                  }}
                  className="px-3.5 py-1.5 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] font-semibold text-xs cursor-pointer"
                >
                  Restore Workspace
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setPendingRecoverySnapshots([]);
                    await recoverySchedulerRef.current?.discardSnapshot();
                  }}
                  className="px-3 py-1.5 rounded-[6px] border border-[#DADADA] dark:border-[#363636] text-xs font-medium cursor-pointer"
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          {/* Quotation Optimistic Concurrency Conflict Banner */}
          {quoteConflict && (
            <div data-testid="quote-conflict-banner" className="mx-3 sm:mx-6 mt-3 px-3 py-2 rounded-[8px] bg-[#F5F5F5] dark:bg-[#181818] border border-[#DADADA] dark:border-[#363636] text-[#080808] dark:text-[#FFFFFF] text-[12px] leading-[18px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
              <span>
                <strong className="font-semibold">Save Conflict:</strong> This quotation has been updated elsewhere. Your unsaved changes are safe.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    const latest = quoteConflict.serverQuote;
                    if (latest?.id) {
                      persistedQuoteIdsRef.current.add(latest.id);
                      const v = Number((latest as any).version || 1);
                      authoritativeQuoteVersionRef.current.set(latest.id, v);
                      selfSavedVersionByQuoteRef.current.set(latest.id, v);
                      setSelfSavedVersions((prev) => ({ ...prev, [latest.id]: v }));
                      hydratedQuoteCacheRef.current.set(latest.id, { ...latest, _lightweight: false } as Quotation);
                    }
                    quoteDirtyRef.current = false;
                    setQuotations((prev) =>
                      prev.map((q) => (q.id === latest.id ? latest : q))
                    );
                    applyCurrentQuote(latest);
                    setQuoteConflict(null);
                  }}
                  className="h-[30px] px-2.5 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] font-medium text-[12px] cursor-pointer"
                >
                  Reload Latest
                </button>
                <button
                  onClick={() => {
                    if (
                      typeof window !== "undefined" &&
                      !window.confirm(
                        "This quotation has been updated elsewhere. Overwrite the newer saved quotation with your local edits?"
                      )
                    ) {
                      return;
                    }
                    void handleSaveQuotation(quoteConflict.localQuote, true);
                  }}
                  className="h-[30px] px-2.5 rounded-[6px] border border-rose-500/40 bg-transparent hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 font-medium text-[12px] cursor-pointer"
                >
                  Overwrite with My Changes
                </button>
                <button
                  onClick={() => setQuoteConflict(null)}
                  className="px-1.5 py-1 text-[#525252] dark:text-[#B5B5B5] hover:text-[#080808] dark:hover:text-[#FFFFFF] cursor-pointer"
                  aria-label="Dismiss conflict banner"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {quotesError && (effectiveView === "overview" || effectiveView === "quotation") && (
            <div className="mx-3 sm:mx-6 mt-3 px-4 py-2.5 rounded-[8px] bg-rose-500/10 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[12px] leading-[18px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
              <span>
                <strong className="font-semibold">Quotation Load Error:</strong> {quotesError}
              </span>
              <button
                type="button"
                onClick={() => void refreshQuotations()}
                className="px-3 py-1 rounded-[6px] bg-rose-600 text-white font-medium text-[12px] cursor-pointer self-start sm:self-auto"
              >
                Retry
              </button>
            </div>
          )}

          {coreSessionLocked && effectiveView !== "mail" && effectiveView !== "connect" ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className={`max-w-md w-full border rounded-[8px] p-6 space-y-4 text-center ${
                theme === "dark" ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
              }`}>
                <h3 className="text-[16px] font-semibold">Core ERP Session Expired</h3>
                <p className="text-[12px] text-[#525252] dark:text-[#B5B5B5]">
                  Your fixed Core ERP security timer has ended. Unsaved drafts are preserved. You may continue using aMail &amp; aConnect during your active communication window, or re-authenticate to unlock Core ERP modules.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 justify-center pt-1">
                  <button
                    type="button"
                    disabled={unlockingCoreBusy}
                    onClick={() => void handleUnlockCoreWithPasskey()}
                    className="h-9 px-4 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    {unlockingCoreBusy ? "Verifying Passkey…" : "Unlock Core ERP with Passkey"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout("Core ERP session expired. Please sign in again.")}
                    className="h-9 px-4 rounded-[5px] border border-[#DADADA] dark:border-[#363636] text-[12px] font-medium cursor-pointer"
                  >
                    Sign In Again
                  </button>
                </div>
              </div>
            </div>
          ) : effectiveView === "overview" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <Overview
                quotations={quotations}
                quotesLoading={quotesLoading}
                quotesError={quotesError}
                onRetryQuotes={() => void refreshQuotations()}
                theme={theme}
                currentUser={currentUser}
                externalSearchTerm={searchTerm}
                onOpenQuotation={(q) => {
                  const cached = hydratedQuoteCacheRef.current.get(q.id);
                  const authVer = authoritativeQuoteVersionRef.current.get(q.id) || 0;
                  const target =
                    cached && !(cached as any)._lightweight && Number((cached as any).version || 0) >= Math.max(authVer, Number((q as any).version || 0))
                      ? cached
                      : q;
                  setQuoteConflict(null);
                  quoteDirtyRef.current = false;
                  applyCurrentQuote(target);
                  navigateWithUnsavedGuard("quotation", { quoteId: target.id, quoteViewOnly: false });
                  void ensureFullQuote(target);
                }}
                onNewQuotation={() => {
                  handleNewQuotation();
                  navigateWithUnsavedGuard("quotation", { quoteViewOnly: false });
                }}
                onNavigateFinance={canViewFinance ? () => navigateWithUnsavedGuard("finance", { financeTab: "orders" }) : undefined}
                onOpenPurchaseOrders={canViewPurchaseOrders ? () => navigateWithUnsavedGuard("purchase_orders", { purchaseTab: "orders" }) : undefined}
                onNavigateView={(v, subTarget) => {
                  navigateWithUnsavedGuard(v, {
                    financeTab: v === "finance" ? subTarget : undefined,
                    purchaseTab: v === "purchase_orders" ? subTarget : undefined,
                    subTarget,
                  });
                }}
              />
            </div>
          ) : effectiveView === "purchase_orders" && canViewPurchaseOrders ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <PurchaseOrdersWorkspace
                theme={theme}
                company={effectivePoCompany}
                companyProfiles={companyProfiles}
                vendors={vendors}
                allQuotations={quotations}
                currentQuote={currentQuote}
                poData={workspacePoData}
                onCompanyProfilesChanged={refreshCompanyProfiles}
                onOpenUserManagement={() => {
                  refreshUsers();
                  setIsUserModalOpen(true);
                }}
                onOpenAuditLogs={() => setIsAuditLogsOpen(true)}
                setPoData={(updater) => {
                  setWorkspacePoData((prev) => {
                    const next = typeof updater === "function" ? updater(prev) : updater;
                    recoverySchedulerRef.current?.scheduleSave(
                      "purchase_order",
                      next.id || "current",
                      { po: next, recordId: next.id, loadedUpdatedAt: (next as any).updated_at || null },
                      1
                    );
                    return next;
                  });
                }}
                currentUser={currentUser}
                onOpenVendorModal={() => setIsVendorModalOpen(true)}
                onPrintPo={(po) => {
                  setWorkspacePoData(po);
                  setTimeout(() => handleExportPurchaseOrder(po), 80);
                }}
                onEmailPo={(po) => {
                  const poComp = resolveEffectiveCompany(po, companyProfiles, company);
                  setWorkspacePoData(po);
                  setMailSeed({
                    to: po.vendor_email || "",
                    subject: `Purchase Order ${po.po_number} - ${poComp.name}`,
                    bodyHtml: `<p>Dear ${po.vendor_name || "Vendor"},</p><p>Please find attached Purchase Order <strong>${po.po_number}</strong>.</p>`,
                    documentType: "Purchase Order",
                    autoAttachDoc: "po",
                  });
                  navigateWithUnsavedGuard("mail");
                }}
                enableReporting={featureFlags.managementReporting}
                onEmailReport={openMailForReport}
                initialTab={purchaseInitialTab}
                initialOrderId={purchaseInitialOrderId}
              />
            </div>
          ) : effectiveView === "finance" && canViewFinance ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <FinanceOperationsView
                currentUser={currentUser}
                quotations={quotations}
                theme={theme}
                enableReporting={featureFlags.managementReporting}
                initialTab={financeInitialTab}
                onEmailReport={openMailForReport}
                onOpenChallanModule={(ordId) => {
                  setChallanInitialOrderId(ordId);
                  navigateWithUnsavedGuard("challans");
                }}
                onOpenPurchaseModule={(ordId) => {
                  setPurchaseInitialOrderId(ordId);
                  setPurchaseInitialTab("bills");
                  navigateWithUnsavedGuard("purchase_orders");
                }}
                recoveredFinancePayload={recoveredFinancePayload}
                onClearRecoveredFinance={handleClearRecoveredFinance}
                onFinanceRecoveryChange={handleFinanceRecoveryChange}
                onOpenAddEmployee={
                  hasPermission(currentUser, "users.manage")
                    ? () => {
                        refreshUsers();
                        setIsUserModalOpen(true);
                      }
                    : undefined
                }
              />
            </div>
          ) : effectiveView === "staff_portal" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <StaffPortalView
                currentUser={currentUser}
                theme={theme}
                enableReporting={featureFlags.managementReporting}
                onEmailReport={openMailForReport}
                activeTab={staffTab}
                onTabChange={(t) => setStaffTab(t)}
                recoveredExpensePayload={recoveredExpensePayload}
                onClearRecoveredExpense={handleClearRecoveredExpense}
                onExpenseRecoveryChange={handleExpenseRecoveryChange}
              />
            </div>
          ) : effectiveView === "mail" ? (
            <div className="w-full min-w-0 max-w-full flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden">
              <MailCenter
                theme={theme}
                currentUser={currentUser}
                enableCampaigns={featureFlags.amailCampaigns}
                company={mailSeed?.autoAttachDoc === "po" ? effectivePoCompany : effectiveQuoteCompany}
                companyProfiles={companyProfiles}
                onSelectQuoteForPrint={async (q) => {
                  const target = (q as any)?._lightweight ? (await ensureFullQuote(q)) || q : q;
                  applyCurrentQuote(target);
                  const resolved = await resolveQuotationDrawingForPdfExport({
                    designImagePath: target.design_image_path,
                    quoteId: persistedQuoteIdsRef.current.has(target.id) ? target.id : undefined,
                    headers: getTabAuthHeaders(),
                    signal: AbortSignal.timeout(35_000),
                  }).catch(() => ({ overrideSrc: null }));
                  if (resolved.overrideSrc) {
                    setPdfExportImgOverride({
                      quoteId: target.id,
                      src: resolved.overrideSrc,
                      createdAt: Date.now(),
                    });
                  } else {
                    setPdfExportImgOverride(null);
                  }
                  return target;
                }}
                quotations={quotations}
                currentQuote={currentQuote}
                vendors={vendors}
                composeSeed={mailSeed}
                onClearSeed={() => setMailSeed(null)}
                recoveredMailPayload={recoveredMailPayload}
                onClearRecoveredMail={handleClearRecoveredMail}
                onComposeRecoveryChange={handleComposeRecoveryChange}
                onOpenAdminSettings={
                  canOpenAdmin
                    ? () => navigateWithUnsavedGuard("settings")
                    : undefined
                }
                onOpenHelpGuide={(topic) => {
                  const mapped = topic === "campaigns" ? "campaigns" : topic === "security" ? "security" : "mail";
                  setHelpSection(mapped);
                  navigateWithUnsavedGuard("help");
                }}
              />
            </div>
          ) : effectiveView === "connect" && featureFlags.aconnect ? (
            <div className="w-full min-w-0 max-w-full flex-1 min-h-0 overflow-hidden flex flex-col">
              <ConnectWorkspace
                theme={theme}
                currentUser={currentUser}
                enableCalendar={featureFlags.acalendar}
                initialSection={activeSubTarget}
                onEmailReport={openMailForReport}
                onOpenHelpGuide={(topic) => {
                  const mapped = topic === "campaigns" ? "campaigns" : topic === "security" ? "security" : "connect";
                  setHelpSection(mapped);
                  navigateWithUnsavedGuard("help");
                }}
                onNavigateModule={(v, ctx) => {
                  const allowedViews = [
                    "overview",
                    "quotation",
                    "purchase_orders",
                    "finance",
                    "staff_portal",
                    "mail",
                    "settings",
                    "personal_settings",
                    "help",
                    "projects",
                    "store",
                    "manufacture",
                    "service",
                    "challans",
                    "crm",
                    "tasks",
                    "people",
                    "reports_hub",
                    "approvals",
                  ];
                  if (allowedViews.includes(v)) {
                    navigateWithUnsavedGuard(v as AppView, {
                      financeTab: v === "finance" ? (String(ctx?.linkRef || "").includes("followup") ? "followups" : "orders") : undefined,
                      purchaseTab: v === "purchase_orders" ? "orders" : undefined,
                      subTarget: ctx?.tab || ctx?.linkRef,
                    });
                  }
                }}
              />
            </div>
          ) : effectiveView === "settings" && canOpenAdmin ? (
            <div className="w-full min-w-0 max-w-full flex-1 flex flex-col">
              <AdminSettingsView
                theme={theme}
                currentUser={currentUser}
                company={company}
                enableReporting={featureFlags.managementReporting}
                onEmailReport={openMailForReport}
                onCompanyProfilesChanged={refreshCompanyProfiles}
                recoveredAdminPayload={recoveredAdminPayload}
                onClearRecoveredAdmin={handleClearRecoveredAdmin}
                onAdminRecoveryChange={handleAdminRecoveryChange}
                onOpenUserManagement={() => {
                  refreshUsers();
                  setIsUserModalOpen(true);
                }}
                onOpenAuditLogs={() => setIsAuditLogsOpen(true)}
                oauthFeedback={mailOauthFeedback}
                onClearOAuthFeedback={() => setMailOauthFeedback(null)}
                initialSection={activeSubTarget === "infra" ? "infra" : adminInitialSection}
              />
            </div>
          ) : effectiveView === "personal_settings" && canOpenPersonalSettings ? (
            <div className="w-full min-w-0 max-w-full flex-1 flex flex-col">
              <PersonalSettingsWorkspace
                theme={theme}
                onToggleTheme={handleToggleTheme}
                currentUser={currentUser}
                initialSection={personalSettingsSection}
                onSectionChange={setPersonalSettingsSection}
                onOpenChangePassword={() => setIsChangePasswordOpen(true)}
              />
            </div>
          ) : effectiveView === "approvals" && canAccessApprovals(currentUser) ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ApprovalCentreView
                isDark={theme === "dark"}
                userRole={currentUser.role}
                onPendingCountChange={(c) => setPendingApprovalCount(c)}
                onNavigateView={(v, ctx) => {
                  const tab =
                    v === "purchase_orders"
                      ? "orders"
                      : v === "finance" && ctx?.entityType === "expense_claim"
                      ? "expenses"
                      : undefined;
                  if (v === "settings") setAdminInitialSection("security");
                  navigateWithUnsavedGuard(v as AppView, {
                    financeTab: v === "finance" ? tab : undefined,
                    purchaseTab: v === "purchase_orders" ? tab : undefined,
                  });
                }}
              />
            </div>
          ) : effectiveView === "tasks" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <SharedTasksPanel isDark={theme === "dark"} />
            </div>
          ) : effectiveView === "store" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <StoreInventoryWorkspace theme={theme} currentUser={currentUser} />
            </div>
          ) : effectiveView === "crm" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <CrmWorkspace
                theme={theme}
                currentUser={currentUser}
                onCreateQuotationFromLead={(prefill) => {
                  handleNewQuotation();
                  applyCurrentQuote((prev) => ({
                    ...prev,
                    client_name: prefill.client_name,
                    client_gstin: prefill.client_gstin,
                    client_contact: prefill.client_contact,
                    client_email: prefill.client_email,
                    client_address: prefill.client_address,
                    subject: prefill.subject || prev.subject,
                  }));
                  navigateWithUnsavedGuard("quotation", { quoteViewOnly: false });
                }}
              />
            </div>
          ) : effectiveView === "aleads" && featureFlags.aleads ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ALeadsWorkspace
                theme={theme}
                currentUser={currentUser}
                onComposeMail={(seed) => {
                  setMailSeed({
                    to: seed.to,
                    subject: seed.subject,
                    bodyHtml: seed.bodyHtml,
                  });
                  navigateWithUnsavedGuard("mail");
                }}
              />
            </div>
          ) : effectiveView === "marketing" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <MarketingWorkspace
                theme={theme}
                currentUser={currentUser}
                onEmailReport={openMailForReport}
                onOpenHelpGuide={(topic) => {
                  setHelpSection(topic);
                  navigateWithUnsavedGuard("help");
                }}
              />
            </div>
          ) : effectiveView === "projects" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ProjectsWorkspace theme={theme} currentUser={currentUser} />
            </div>
          ) : effectiveView === "manufacture" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ManufactureWorkspace theme={theme} currentUser={currentUser} />
            </div>
          ) : effectiveView === "service" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ServiceWorkspace theme={theme} currentUser={currentUser} />
            </div>
          ) : effectiveView === "challans" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <DeliveryChallansWorkspace
                theme={theme}
                currentUser={currentUser}
                company={companyProfiles.find((p) => p.is_default && p.is_active !== false) || company}
                initialOrderId={challanInitialOrderId}
              />
            </div>
          ) : effectiveView === "reports_hub" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <ReportsHubWorkspace theme={theme} currentUser={currentUser} initialReportType={activeSubTarget as any} />
            </div>
          ) : effectiveView === "people" ? (
            <div className="w-full min-w-0 max-w-full flex-1">
              <PeopleWorkspace theme={theme} currentUser={currentUser} />
            </div>
          ) : effectiveView === "help" ? (
            <div className="w-full min-w-0 max-w-full flex-1 flex flex-col">
              <HelpWorkspace
                theme={theme}
                currentUser={currentUser}
                initialSection={helpSection}
                onNavigateModule={(v) => navigateWithUnsavedGuard(v)}
              />
            </div>
          ) : quotesLoading && !currentQuote?.id ? (
            <WorkspaceFallback />
          ) : (
            <div className="w-full min-w-0 max-w-full flex-1 flex flex-col">
              {currentQuote?.id && (
                <RecordPresenceBanner
                  key={currentQuote.id}
                  recordType="quotation"
                  recordId={currentQuote.id}
                  mode="edit"
                  knownVersion={
                    persistedQuoteIdsRef.current.has(currentQuote.id)
                      ? Math.max(
                          Number((currentQuote as any).version ?? 0),
                          authoritativeQuoteVersionRef.current.get(currentQuote.id) ?? 0
                        ) || null
                      : null
                  }
                  selfSavedVersion={
                    selfSavedVersions[currentQuote.id] ??
                    selfSavedVersionByQuoteRef.current.get(currentQuote.id) ??
                    null
                  }
                  isSaving={savingQuoteId === currentQuote.id}
                  hasActiveConflict={Boolean(quoteConflict)}
                  theme={theme}
                  viewOnly={quoteViewOnly}
                  onSetViewOnly={setQuoteViewOnly}
                  onReloadLatest={async () => {
                    if (
                      quoteDirtyRef.current &&
                      typeof window !== "undefined" &&
                      !window.confirm("Reloading latest version will discard your unsaved edits. Continue?")
                    ) {
                      return;
                    }
                    try {
                      const res = await fetch(`/api/quotes?id=${encodeURIComponent(currentQuote.id)}`, {
                        cache: "no-store",
                        headers: getTabAuthHeaders(),
                      });
                      if (res.ok) {
                        const latest = await res.json();
                        if (latest?.id) {
                          const v = Number(latest.version || 1);
                          persistedQuoteIdsRef.current.add(latest.id);
                          authoritativeQuoteVersionRef.current.set(latest.id, v);
                          selfSavedVersionByQuoteRef.current.set(latest.id, v);
                          setSelfSavedVersions((prev) => ({ ...prev, [latest.id]: v }));
                          const hydrated = { ...latest, version: v, _lightweight: false } as Quotation;
                          hydratedQuoteCacheRef.current.set(latest.id, hydrated);
                          quoteDirtyRef.current = false;
                          setQuoteConflict(null);
                          setQuotations((prev) => prev.map((q) => (q.id === hydrated.id ? hydrated : q)));
                          applyCurrentQuote(hydrated);
                        }
                      }
                    } catch {}
                  }}
                />
              )}
              <div className={`w-full min-w-0 max-w-full aquote-workspace-shell ${quoteViewOnly ? "pointer-events-none opacity-85 select-text" : ""}`}>
                <QuotationSystem
                  currentQuote={currentQuote}
                  company={effectiveQuoteCompany}
                  allQuotations={quotations}
                  specProfiles={specProfiles}
                  theme={theme}
                  vendors={vendors}
                  canExportPdf={canExportPdf}
                  canSendEmail={canSendEmail}
                  onEmailDocument={(docKind) => openMailForQuotation(currentQuote, docKind)}
                  onOpenVendorModal={() => setIsVendorModalOpen(true)}
                  onUpdateSpecProfiles={(profs) => setSpecProfiles(profs)}
                  onUpdateQuote={(q) => {
                    const liveCur = currentQuoteRef.current;
                    const resolvedQId = (q.id && quoteIdAliasRef.current.get(q.id)) || q.id;
                    const isSameRecord =
                      resolvedQId === liveCur.id ||
                      q.id === liveCur.id ||
                      (Boolean(q.quotation_no) && q.quotation_no === liveCur.quotation_no);
                    const authVer = Math.max(
                      authoritativeQuoteVersionRef.current.get(resolvedQId) || 0,
                      authoritativeQuoteVersionRef.current.get(q.id) || 0
                    );
                    const nextVersion =
                      authVer > 0 ? Math.max(authVer, Number((q as any).version || 0)) : (q as any).version;

                    let baseQ = q;
                    if (!isSameRecord) {
                      setQuoteConflict(null);
                      setQuoteViewOnly(false);
                      const cached = hydratedQuoteCacheRef.current.get(resolvedQId);
                      if (
                        cached &&
                        !(cached as any)._lightweight &&
                        Number((cached as any).version || 0) >= Math.max(authVer, Number((q as any).version || 0))
                      ) {
                        baseQ = cached;
                        recoverySchedulerRef.current?.rememberSavedDrawing(cached);
                      }
                    } else {
                      quoteEditSeqRef.current += 1;
                    }

                    const normalizedQ: Quotation = {
                      ...baseQ,
                      ...(resolvedQId ? { id: resolvedQId } : {}),
                      ...(nextVersion !== undefined ? { version: nextVersion } : {}),
                    } as Quotation;

                    quoteDirtyRef.current = isSameRecord;
                    applyCurrentQuote(normalizedQ);

                    if (isSameRecord) {
                      const prevDrawing = liveCur?.design_image_path || "";
                      const nextDrawing = normalizedQ.design_image_path || "";
                      if (prevDrawing !== nextDrawing && !nextDrawing.startsWith("data:image/")) {
                        latestDrawingSignatureRef.current.delete(normalizedQ.id || "current");
                      }
                      const startedUpload = startQuotationDrawingUpload(normalizedQ);
                      if (!startedUpload) {
                        recoverySchedulerRef.current?.scheduleSave(
                          "quotation",
                          normalizedQ.id || "current",
                          {
                            quote: normalizedQ,
                            recordId: normalizedQ.id,
                            loadedUpdatedAt: (normalizedQ as any).updated_at || null,
                          },
                          Number((normalizedQ as any).version || 1)
                        );
                      }
                    }
                  }}
                  onSaveQuote={handleSaveQuotation}
                  onNewQuote={handleNewQuotation}
                  onReviseQuote={handleReviseQuotation}
                  onDeleteQuote={handleDeleteQuotation}
                  onUpdateCompany={handleUpdateCompany}
                onPrintBothPages={handleExportQuotation}
                onPrintSinglePage={handleExportSinglePage}
              />
              </div>
              <IssuingCompanySelector
                theme={theme}
                profiles={companyProfiles}
                selectedCompanyId={(currentQuote as any).branding_preset_id || currentQuote.issuing_company_id || "primary"}
                effectiveCompany={effectiveQuoteCompany}
                canManage={normalizeRole(currentUser.role) === "Admin" || hasPermission(currentUser, "company.manage")}
                {...(() => {
                  const isPersisted = persistedQuoteIdsRef.current.has(currentQuote.id);
                  const lockEval = isPersisted
                    ? evaluateQuotationSnapshotLock(currentQuote)
                    : { state: "editable" as const, isLocked: false, needsReview: false, reason: "" };
                  return {
                    isLocked: lockEval.isLocked,
                    needsReview: lockEval.needsReview,
                    lockReason:
                      lockEval.reason ||
                      "This quotation is finalized / Tax-Invoiced; branding & banking snapshot is locked.",
                  };
                })()}
                label="Branding & Banking Preset"
                className="aquote-bottom-company-selector mx-3 sm:mx-5 mt-1 mb-4"
                onProfilesChanged={async (savedPreset, action, deletedId) => {
                  const cpData = await refreshCompanyProfiles();
                  const nextList: CompanyProfile[] = Array.isArray(cpData?.profiles) ? cpData.profiles : companyProfilesRef.current;
                  const basePrimary =
                    (cpData?.defaultCompany?.name ? cpData.defaultCompany : null) ||
                    nextList.find((p) => p.is_default && p.is_active !== false) ||
                    company;
                  const isPersisted = persistedQuoteIdsRef.current.has(currentQuoteRef.current?.id || "");
                  const lockEval = isPersisted ? evaluateQuotationSnapshotLock(currentQuoteRef.current) : { isLocked: false };

                  if (savedPreset && !lockEval.isLocked) {
                    const cur = currentQuoteRef.current;
                    const curPresetId = (cur as any)?.branding_preset_id || cur?.issuing_company_id || "primary";
                    const shouldSwitchToSaved = action === "create" || curPresetId === savedPreset.id;
                    if (shouldSwitchToSaved) {
                      activeSelectedCompanyIdRef.current = savedPreset.id;
                      const merged = applyNinePresetFields(basePrimary, savedPreset);
                      const nextQ: Quotation = {
                        ...cur,
                        issuing_company_id: cur?.issuing_company_id || (basePrimary as any).id || "primary",
                        branding_preset_id: savedPreset.id,
                        company_snapshot: toCompanySnapshot(merged),
                      } as Quotation;
                      applyCurrentQuote(nextQ);
                      setQuotations((prev) => prev.map((q) => (q.id === cur.id ? nextQ : q)));
                    }
                  } else if (deletedId && !lockEval.isLocked) {
                    const cur = currentQuoteRef.current;
                    const curPresetId = (cur as any)?.branding_preset_id || cur?.issuing_company_id || "primary";
                    if (curPresetId === deletedId) {
                      const fbId = (basePrimary as any).id || "primary";
                      activeSelectedCompanyIdRef.current = fbId;
                      const nextQ: Quotation = {
                        ...cur,
                        issuing_company_id: cur?.issuing_company_id || fbId,
                        branding_preset_id: fbId,
                        company_snapshot: toCompanySnapshot(basePrimary),
                      } as Quotation;
                      applyCurrentQuote(nextQ);
                      setQuotations((prev) => prev.map((q) => (q.id === cur.id ? nextQ : q)));
                    }
                  }
                }}
                onSelect={(preset) => {
                  // Apply ONLY the 9 permitted Branding & Banking fields; preserve ERP company_id, logo, address, prefixes, and numbering!
                  activeSelectedCompanyIdRef.current = preset.id;
                  const basePrimary =
                    companyProfiles.find((p) => p.is_default && p.is_active !== false) || company;
                  const merged = applyNinePresetFields(basePrimary, preset);
                  const snap = toCompanySnapshot(merged);
                  const updatedQuote: Quotation = {
                    ...currentQuote,
                    issuing_company_id: currentQuote.issuing_company_id || (basePrimary as any).id || "primary",
                    branding_preset_id: preset.id,
                    company_snapshot: snap,
                  } as Quotation;
                  quoteDirtyRef.current = true;
                  applyCurrentQuote(updatedQuote);
                  setQuotations((prev) =>
                    prev.map((q) => (q.id === currentQuote.id ? updatedQuote : q))
                  );
                }}
              />
              {(featureFlags.managementReporting || featureFlags.aconnect) && (
                <div className="no-print mx-3 sm:mx-5 mb-4 flex flex-wrap items-center justify-end gap-2">
                  {featureFlags.aconnect &&
                    canExportPdf &&
                    hasPermission(currentUser, "connect.message") && (
                      <>
                        <button
                          type="button"
                          data-testid="share-quote-connect-btn"
                          onClick={() => setQuoteShareDocKind("quotation")}
                          className={`inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                            theme === "dark"
                              ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                              : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                          }`}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share Quote &rarr; aConnect</span>
                        </button>
                        <button
                          type="button"
                          data-testid="share-pi-connect-btn"
                          onClick={() => setQuoteShareDocKind("pi")}
                          className={`inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                            theme === "dark"
                              ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                              : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                          }`}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share PI &rarr; aConnect</span>
                        </button>
                        <button
                          type="button"
                          data-testid="share-ti-connect-btn"
                          onClick={() => setQuoteShareDocKind("ti")}
                          className={`inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                            theme === "dark"
                              ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                              : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                          }`}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share TI &rarr; aConnect</span>
                        </button>
                      </>
                    )}
                  {(hasPermission(currentUser, "whatsapp.manual") || hasPermission(currentUser, "quotations.export")) && (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Share Quotation via WhatsApp"
                            data-testid="share-quote-whatsapp-btn"
                            onClick={() => setQuoteWaDocKind("quote")}
                            className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                              theme === "dark"
                                ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                                : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                            }`}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                            <span>Quote</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Share 2-Page Quotation PDF via WhatsApp (AI Draft + Contact Picker)</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Share Proforma Invoice via WhatsApp"
                            data-testid="share-pi-whatsapp-btn"
                            onClick={() => setQuoteWaDocKind("pi")}
                            className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                              theme === "dark"
                                ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                                : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                            }`}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                            <span>PI</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Share Proforma Invoice PDF via WhatsApp</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Share Tax Invoice via WhatsApp"
                            data-testid="share-ti-whatsapp-btn"
                            onClick={() => setQuoteWaDocKind("ti")}
                            className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                              theme === "dark"
                                ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                                : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                            }`}
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                            <span>TI</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Share Tax Invoice PDF via WhatsApp</TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                  {featureFlags.managementReporting &&
                    (hasPermission(currentUser, "reports.view") ||
                      hasPermission(currentUser, "reports.export") ||
                      hasPermission(currentUser, "quotations.export")) && (
                      <button
                        type="button"
                        data-testid="quotation-report-export-btn"
                        onClick={() => setQuoteReportDialogOpen(true)}
                        className={`inline-flex items-center gap-1.5 h-[30px] px-3 rounded-[6px] border text-[12px] font-medium cursor-pointer ${
                          theme === "dark"
                            ? "border-[#363636] bg-[#141414] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                            : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                        }`}
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Export &amp; Share Quotation Register</span>
                      </button>
                    )}
                </div>
              )}
              {quoteShareDocKind && (
                <DocShareToConnectModal
                  isOpen={Boolean(quoteShareDocKind)}
                  onClose={() => setQuoteShareDocKind(null)}
                  theme={theme}
                  docKind={quoteShareDocKind}
                  refNumber={
                    quoteShareDocKind === "pi"
                      ? currentQuote.pi_number || currentQuote.quotation_no
                      : quoteShareDocKind === "ti"
                      ? currentQuote.tax_invoice_number || currentQuote.quotation_no
                      : currentQuote.quotation_no
                  }
                  fileName={
                    quoteShareDocKind === "pi"
                      ? buildPIPdfName(currentQuote.pi_number, currentQuote.date)
                      : quoteShareDocKind === "ti"
                      ? buildTIPdfName(currentQuote.tax_invoice_number, currentQuote.date)
                      : buildQuotationPdfName(currentQuote.quotation_no, currentQuote.date)
                  }
                  getElements={() =>
                    quoteShareDocKind === "pi"
                      ? [document.getElementById("export_pi")]
                      : quoteShareDocKind === "ti"
                      ? [document.getElementById("export_ti")]
                      : [document.getElementById("export_page1"), document.getElementById("export_table2")]
                  }
                  moduleName="quotation"
                  recordId={currentQuote.id || currentQuote.quotation_no}
                />
              )}
              {quoteWaDocKind && (
                <WhatsAppQuickShareModal
                  isOpen={Boolean(quoteWaDocKind)}
                  onClose={() => setQuoteWaDocKind(null)}
                  theme={theme}
                  docKind={quoteWaDocKind}
                  refNumber={
                    quoteWaDocKind === "pi"
                      ? currentQuote.pi_number || currentQuote.quotation_no
                      : quoteWaDocKind === "ti"
                      ? currentQuote.tax_invoice_number || currentQuote.quotation_no
                      : currentQuote.quotation_no
                  }
                  fileName={
                    quoteWaDocKind === "pi"
                      ? buildPIPdfName(currentQuote.pi_number, currentQuote.date)
                      : quoteWaDocKind === "ti"
                      ? buildTIPdfName(currentQuote.tax_invoice_number, currentQuote.date)
                      : buildQuotationPdfName(currentQuote.quotation_no, currentQuote.date)
                  }
                  defaultRecipientName={currentQuote.client_name || ""}
                  defaultPhone={currentQuote.client_contact || ""}
                  companyId={currentQuote.issuing_company_id || "primary"}
                  contextData={{
                    docKind: quoteWaDocKind.toUpperCase(),
                    refNumber:
                      quoteWaDocKind === "pi"
                        ? currentQuote.pi_number || currentQuote.quotation_no
                        : quoteWaDocKind === "ti"
                        ? currentQuote.tax_invoice_number || currentQuote.quotation_no
                        : currentQuote.quotation_no,
                    customerName: currentQuote.client_name || undefined,
                    productName: currentQuote.product_type || undefined,
                    deliveryPeriod: currentQuote.delivery_date || undefined,
                    paymentTerms:
                      quoteWaDocKind === "pi"
                        ? currentQuote.pi_payment_terms || currentQuote.payment_terms || undefined
                        : currentQuote.payment_terms || undefined,
                    amountLabel: `INR ${Number(currentQuote.total || 0).toLocaleString("en-IN")}`,
                    revisionNo: currentQuote.revision_index || undefined,
                    attachmentStatus: `${
                      quoteWaDocKind === "pi"
                        ? "Proforma Invoice (1-page PDF)"
                        : quoteWaDocKind === "ti"
                        ? "Tax Invoice (1-page PDF)"
                        : "Quotation (2-page PDF)"
                    } ready for download/manual attachment`,
                  }}
                  getElements={() =>
                    quoteWaDocKind === "pi"
                      ? [document.getElementById("export_pi")]
                      : quoteWaDocKind === "ti"
                      ? [document.getElementById("export_ti")]
                      : [document.getElementById("export_page1"), document.getElementById("export_table2")]
                  }
                />
              )}
              {quoteReportDialogOpen && (
                <ReportExportShareDialog
                  isOpen={quoteReportDialogOpen}
                  onClose={() => setQuoteReportDialogOpen(false)}
                  theme={theme}
                  currentUser={currentUser}
                  module="quotations"
                  reportOptions={[
                    { value: "quotation_register", label: "Quotation Register" },
                    { value: "proforma_register", label: "Proforma Invoice (PI) Register" },
                    { value: "tax_invoice_register", label: "Tax Invoice (TI) Register" },
                  ]}
                  defaultReportType="quotation_register"
                  onEmailReport={openMailForReport}
                />
              )}
            </div>
          )}
          </div>

          {/* User Management Modal */}
          {isUserModalOpen && (
            <UserManagementModal
              isOpen={true}
              onClose={() => setIsUserModalOpen(false)}
              users={users}
              onRefreshUsers={() => refreshUsers()}
              currentUserId={currentUser?.id || "usr_1"}
            />
          )}

          {/* Audit Logs Modal (Admin) */}
          {isAuditLogsOpen && (
            <AuditLogsModal
              isOpen={true}
              onClose={() => setIsAuditLogsOpen(false)}
              theme={theme}
            />
          )}

          {/* Voluntary Change Password Modal */}
          {isChangePasswordOpen && (
            <PasswordChangeModal
              isOpen={true}
              forced={false}
              userEmail={currentUser.email}
              passwordExpiresAt={passwordExpiresAt}
              theme={theme}
              onClose={() => setIsChangePasswordOpen(false)}
              onLogout={() => handleLogout()}
              onSuccess={({ token, expiresAt, passwordExpiresAt: nextExp }) => {
                setIsChangePasswordOpen(false);
                setPasswordExpiresAt(nextExp || null);
                const updatedUser = { ...currentUser, must_change_password: false, password_expires_at: nextExp || null };
                setCurrentUser(updatedUser);
                const expMs = new Date(expiresAt).getTime();
                setSessionExpiresAt(expMs);
                if (typeof window !== "undefined") {
                  sessionStorage.setItem(
                    "aven_tab_session",
                    JSON.stringify({ user: updatedUser, expiresAt, token })
                  );
                }
              }}
            />
          )}

          {/* Dedicated Vendor / Supplier Management Modal */}
          {isVendorModalOpen && (
            <VendorManagementModal
              isOpen={true}
              onClose={() => setIsVendorModalOpen(false)}
              vendors={vendors}
              onAddVendor={handleAddVendor}
              onUpdateVendor={handleUpdateVendor}
              onDeleteVendor={handleDeleteVendor}
              canApprove={hasPermission(currentUser, "vendors.approve")}
              canViewBank={hasPermission(currentUser, "vendors.bank_view")}
              theme={theme}
            />
          )}
          {isGlobalSearchOpen && (
            <GlobalSearchModal
              isOpen={true}
              onClose={() => setIsGlobalSearchOpen(false)}
              isDark={theme === "dark"}
              authorizedNavItems={resolveAuthorizedNavItems(currentUser, featureFlags)}
              onNavigateView={(v) => navigateWithUnsavedGuard(v)}
              currentViewLabel={effectiveView}
              workspaceFilterTerm={searchTerm}
              onWorkspaceFilterChange={(val) => setSearchTerm(val)}
            />
          )}
        </main>
        <MobileSwipeBackHandler
          enabled={Boolean(currentUser && !biometricLocked)}
          canGoBack={
            mobileMenuOpen ||
            isGlobalSearchOpen ||
            isUserModalOpen ||
            isVendorModalOpen ||
            isChangePasswordOpen ||
            isAuditLogsOpen ||
            quoteReportDialogOpen ||
            Boolean(quoteShareDocKind) ||
            Boolean(quoteWaDocKind) ||
            navHistory.length > 0 ||
            effectiveView !== defaultAuthorizedView
          }
          theme={theme}
          onNavigateBack={() => {
            handleUnifiedBack();
          }}
        />
        {biometricLocked && Boolean(currentUser) && (
          <MobileBiometricLock
            isOpen={true}
            theme={theme}
            userName={currentUser?.name}
            userEmail={currentUser?.email}
            onUnlocked={() => setBiometricLocked(false)}
            onSignOut={() => void handleLogout("Locked session signed out.")}
          />
        )}
        <CallOverlayManager
          currentUserId={currentUser?.id}
          theme={theme}
          isActiveSession={Boolean(currentUser && !mustChangePassword && !onboardingRequired)}
        />
        <MobileNavCapsule
          currentView={effectiveView}
          currentUser={currentUser}
          theme={theme}
          enableConnect={featureFlags.aconnect}
          enableALeads={featureFlags.aleads}
          onSelectView={(v, subTarget) => {
            if (v === "quotation" && subTarget === "invoices") {
              navigateWithUnsavedGuard("finance", { financeTab: "orders", subTarget: "invoices" });
              return;
            }
            navigateWithUnsavedGuard(v, {
              financeTab: v === "finance" ? subTarget : undefined,
              purchaseTab: v === "purchase_orders" ? subTarget : undefined,
              subTarget,
            });
          }}
          onNewQuotation={() => {
            handleNewQuotation();
            navigateWithUnsavedGuard("quotation");
          }}
          forceHidden={
            mobileMenuOpen ||
            isGlobalSearchOpen ||
            isUserModalOpen ||
            isVendorModalOpen ||
            isChangePasswordOpen ||
            isAuditLogsOpen ||
            quoteReportDialogOpen ||
            Boolean(quoteShareDocKind) ||
            Boolean(quoteWaDocKind)
          }
        />
      </div>

      {/* ============================================================ */}
      {/* 2. DEDICATED HIGH-FIDELITY PRINT & EXPORT ROOT CONTAINER     */}
      {/* Positioned offscreen in screen mode; sole target in @media print */}
      {/* ============================================================ */}
      {printSheetsMounted && (
      <div id="dedicated_print_root" aria-hidden="true">
        {/* 1. Official 2-Page Quotation */}
        <div id="export_page1">
          <Page1Technical
            quote={
              pdfExportImgOverride &&
              pdfExportImgOverride.quoteId === currentQuote.id &&
              Date.now() - pdfExportImgOverride.createdAt < 150_000
                ? { ...currentQuote, design_image_path: pdfExportImgOverride.src }
                : currentQuote
            }
            company={effectiveQuoteCompany}
            specProfiles={specProfiles}
          />
        </div>
        <div id="export_table2">
          <CommercialOffer quote={currentQuote} company={effectiveQuoteCompany} />
        </div>

        {/* 2. Official 1-Page Proforma Invoice */}
        <div id="export_pi">
          <ProformaInvoice quote={currentQuote} company={effectiveQuoteCompany} />
        </div>

        {/* 3. Official 1-Page Tax Invoice */}
        <div id="export_ti">
          <TaxInvoice quote={currentQuote} company={effectiveQuoteCompany} />
        </div>

        {/* 4. Official 1-Page Purchase Order */}
        <div id="export_po">
          <PurchaseOrderComponent
            po={
              effectiveView === "purchase_orders"
                ? workspacePoData
                : {
                    po_number: "PO-2026-011",
                    po_date: currentQuote.date,
                    vendor_name: vendors[0]?.name || "Precision Steels & Tubes LLP",
                    vendor_address: vendors[0]?.address || "Plot No. 45, PCNTDA Bhosari, Pune - 411026",
                    vendor_gstin: vendors[0]?.gstin || "27AAACP1234F1Z8",
                    items: currentQuote.items,
                    subtotal: currentQuote.subtotal,
                    tax_rate: 0.18,
                    tax_amount: currentQuote.tax_amount,
                    total: currentQuote.total,
                    terms: currentQuote.terms,
                  }
            }
            company={effectivePoCompany}
          />
        </div>
      </div>
      )}
      </SystemRefreshProvider>
    </FinancialYearProvider>
  );
}
