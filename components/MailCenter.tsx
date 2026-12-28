"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import {
  Mail,
  Send,
  Save,
  Paperclip,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Clock,
  RefreshCw,
  Loader2,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  List,
  ListOrdered,
  Undo2,
  Redo2,
  RotateCcw,
  Plus,
  X,
  Check,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Link2,
  Table2,
  Eraser,
  Maximize2,
  Minimize2,
  Eye,
  Download,
  PenTool,
  Upload,
  Star,
  Indent,
  Outdent,
  Minus,
  Quote,
  Smile,
  ImagePlus,
  Unlink,
  Inbox,
  ExternalLink,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Menu,
  MoreVertical,
  Search,
  UserCheck,
  Archive,
  Bell,
  Folder,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldAlert,
  FileEdit,
  Megaphone,
  HelpCircle,
  UsersRound,
} from "lucide-react";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const LazyAiAssistControl = dynamic(() => import("./AiAssistControl"), { ssr: false });
import { useRegisterModuleRefresh, useSystemRefresh } from "../contexts/SystemRefreshContext";

function getZohoFolderIcon(folder: any) {
  const n = `${folder?.folderType || ""} ${folder?.folderName || ""}`.toLowerCase();
  if (n.includes("inbox")) return Inbox;
  if (n.includes("draft")) return FileEdit;
  if (n.includes("sent")) return Send;
  if (n.includes("star")) return Star;
  if (n.includes("archive")) return Archive;
  if (n.includes("spam") || n.includes("junk")) return ShieldAlert;
  if (n.includes("trash") || n.includes("delete")) return Trash2;
  if (n.includes("snooz")) return Clock;
  if (n.includes("template")) return FileText;
  if (n.includes("notif")) return Bell;
  if (n.includes("news")) return Newspaper;
  return Folder;
}
import { useFinancialYear } from "../contexts/FinancialYearContext";
import { matchesReportingFY } from "../lib/financial-year";
import ZohoMailboxWorkspace from "./ZohoMailboxWorkspace";
import SignatureGeneratorPanel from "./SignatureGeneratorPanel";
import { resolveSignaturePlaceholders } from "../lib/signature-templates";

const FontSizeTextStyle = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fontSize: {
        default: null,
        parseHTML: (element: HTMLElement) => element.style.fontSize || null,
        renderHTML: (attributes: Record<string, any>) => {
          if (!attributes.fontSize) return {};
          return { style: `font-size: ${attributes.fontSize}` };
        },
      },
    };
  },
});

const BLOCKED_ATTACH_EXT = /\.(exe|bat|cmd|sh|js|mjs|vbs|scr|msi|com|pif|dll)$/i;
const ALLOWED_ATTACH_ACCEPT =
  ".pdf,.dwg,.doc,.docx,.xls,.xlsx,.csv,.txt,.ppt,.pptx,.jpg,.jpeg,.png,.webp";

const FALLBACK_AVEN_SIGNATURE: EmailSignature = {
  id: "sig_aven_default",
  name: "AVEN Official Signature",
  html_content: `<div style="font-family: Verdana, Geneva, sans-serif; font-size: 10pt; line-height: 1.5; color: #1f2937;">
  <p style="margin: 0 0 4px 0;">Regards,</p>
  <p style="margin: 0 0 6px 0;"><strong>Aven Industrial Automation</strong></p>
  <p style="margin: 0 0 2px 0;">📞 +91 8766918892</p>
  <p style="margin: 0 0 2px 0;">📧 <a href="mailto:sales@avenautomation.in" style="color: #1d4ed8; text-decoration: none;">sales@avenautomation.in</a></p>
  <p style="margin: 0 0 8px 0;">🌐 <a href="https://avenautomation.in" style="color: #1d4ed8; text-decoration: none;">avenautomation.in</a></p>
  <img src="/assets/logo.png" alt="AVEN Industrial Automation" style="height: 46px; width: auto; display: block;" />
</div>`,
  logo_url: "/assets/logo.png",
  font_family: "Verdana",
  font_size: "10pt",
  is_default: true,
  auto_insert: true,
};
import {
  CompanyInfo,
  CompanyProfile,
  EmailDraft,
  EmailHistoryEntry,
  EmailSignature,
  EmailTemplate,
  Quotation,
  User,
  Vendor,
} from "../lib/types";
import { resolveEffectiveCompany } from "../lib/company-profiles";
import { canAccessCampaigns, hasPermission, normalizeRole } from "../lib/permissions";
import { exportElementsToPdfBase64 } from "../lib/pdf-export";

const LazyMailCampaignsView = dynamic(() => import("./MailCampaignsView"), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-[#525252] dark:text-[#B5B5B5]">Loading aMail Campaigns...</div>,
});
import {
  buildPOPdfName,
  buildPIPdfName,
  buildQuotationPdfName,
  buildTIPdfName,
} from "../lib/vba-engine";
import {
  cleanPastedEmailHtml,
  formatOutgoingEmailHtml,
  normalizeRecipientInput,
  normalizeSignatureLogoUrlsForBrowser,
  parseEmailList,
  sanitizeEmailHtml,
  stripHtmlToText,
} from "../lib/email-sanitizer";
import { RecipientChipInput, commitRecipientText } from "./RecipientChipInput";

const MAX_COMPOSE_TABS = 5;
const DEFAULT_COMPOSE_BODY = `<p>Dear Sir/Madam,</p><p>Please find attached the requested document for your review and kind consideration.</p>`;

interface ComposeTabState {
  tabId: string;
  draftId: string | null;
  providerDraftId?: string | null;
  draftUpdatedAt?: string | null;
  composeMode: "new" | "reply" | "replyAll" | "forward";
  replyMeta: { originalMessageId?: string; inReplyTo?: string };
  selectedQuoteNo: string;
  documentType: string;
  mailboxId: string | null;
  toChips: string[];
  toInput: string;
  ccChips: string[];
  ccInput: string;
  bccChips: string[];
  bccInput: string;
  showCc: boolean;
  showBcc: boolean;
  subject: string;
  bodyHtml: string;
  bodyDirty: boolean;
  attachments: PendingAttachment[];
  selectedSigId: string;
  includeSignature: boolean;
  userTouchedSignature: boolean;
  customSigOverrideHtml: string | null;
  editingCurrentSig: boolean;
  fontFamily: string;
  fontSize: string;
  lineSpacing: string;
  sending: boolean;
  savingDraft: boolean;
}

export interface MailComposeSeed {
  to?: string | string[] | Record<string, unknown>;
  cc?: string | string[] | Record<string, unknown>;
  subject?: string;
  bodyHtml?: string;
  quotation?: Quotation;
  documentType?: "Quotation" | "Proforma Invoice" | "Tax Invoice" | "Purchase Order" | "General";
  autoAttachDoc?: "quotation" | "pi" | "ti" | "po";
  attachments?: PendingAttachment[];
}

interface MailCenterProps {
  theme: "dark" | "light";
  currentUser: User;
  company: CompanyInfo;
  quotations: Quotation[];
  currentQuote: Quotation;
  vendors: Vendor[];
  composeSeed?: MailComposeSeed | null;
  onClearSeed?: () => void;
  onOpenAdminSettings?: () => void;
  recoveredMailPayload?: { tabs?: any[]; activeComposeTabId?: string | null; omittedAttachmentNames?: string[] } | null;
  onComposeRecoveryChange?: (payload: { tabs: any[]; activeComposeTabId: string | null } | null) => void;
  onClearRecoveredMail?: () => void;
  enableCampaigns?: boolean;
  onOpenHelpGuide?: (topic?: string) => void;
  companyProfiles?: CompanyProfile[];
  onSelectQuoteForPrint?: (q: Quotation) => void | Quotation | null | Promise<Quotation | null | void>;
}

interface PendingAttachment {
  id?: string;
  filename: string;
  contentType: string;
  base64?: string;
  storageRefId?: string;
  sizeBytes: number;
  uploadStatus?: "uploading" | "uploaded" | "error";
  uploadProgress?: number;
  uploadError?: string;
  rawFile?: File;
}

function missingDraftFile(filename: string): PendingAttachment {
  return {
    filename, contentType: "application/octet-stream", sizeBytes: 0,
    uploadStatus: "error", uploadError: "File not saved. Attach it again or remove it before sending.",
  };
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

export default function MailCenter({
  theme,
  currentUser,
  company,
  quotations,
  currentQuote,
  vendors,
  composeSeed,
  onClearSeed,
  onOpenAdminSettings,
  recoveredMailPayload,
  onComposeRecoveryChange,
  onClearRecoveredMail,
  enableCampaigns = false,
  onOpenHelpGuide,
  companyProfiles = [],
  onSelectQuoteForPrint,
}: MailCenterProps) {
  const isDark = theme === "dark";
  const [mailHelpOpen, setMailHelpOpen] = useState(false);
  const showCampaignsTab = enableCampaigns && canAccessCampaigns(currentUser);
  const { selectedFY } = useFinancialYear();
  const fyFilteredQuotations = useMemo(() => {
    if (selectedFY === "ALL") return quotations;
    const filtered = quotations.filter((q) => matchesReportingFY(q.date, q.quotation_no, selectedFY));
    return filtered.length > 0 ? filtered : quotations;
  }, [quotations, selectedFY]);
  const canSend = hasPermission(currentUser, "mail.send");
  const canManageTemplates = hasPermission(currentUser, "mail.templates");
  const canManageSignatures = hasPermission(currentUser, "mail.signatures") || canSend;
  const canUseAi = hasPermission(currentUser, "mail.compose");
  const isAdminUser =
    normalizeRole(currentUser.role) === "Admin" ||
    String((currentUser as any).roleSlug || "").trim().toLowerCase() === "admin";
  const canManageMailAccounts = isAdminUser || hasPermission(currentUser, "mail.manage_accounts");

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mailDrawerRef = useRef<HTMLDivElement>(null);
  const mailScrimRef = useRef<HTMLDivElement>(null);
  const uploadXhrMapRef = useRef<Map<string, XMLHttpRequest>>(new Map());
  const mailDragXRef = useRef<number | null>(null);
  const mailSwipeRef = useRef<{ startX: number; startY: number; startTime: number; locked: "h" | "v" | null }>({
    startX: 0,
    startY: 0,
    startTime: 0,
    locked: null,
  });

  // Lock background workspace scrolling & support Escape key when aMail mobile drawer is open
  useEffect(() => {
    if (!mobileDrawerOpen || typeof document === "undefined") return;
    const prevBodyOverflow = document.body.style.overflow;
    const ws = document.querySelector('[data-testid="workspace-scroll-container"]') as HTMLElement | null;
    const prevWsOverflow = ws ? ws.style.overflow : "";
    document.body.style.overflow = "hidden";
    if (ws) ws.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      if (ws) ws.style.overflow = prevWsOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileDrawerOpen]);
  const [mailSidebarCollapsed, setMailSidebarCollapsed] = useState(false);
  const [mailSidebarWidth, setMailSidebarWidth] = useState<number>(224);
  const [mailListWidth, setMailListWidth] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem("aven_mail_layout_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.sidebarWidth === "number" && parsed.sidebarWidth >= 176 && parsed.sidebarWidth <= 360) {
          setMailSidebarWidth(parsed.sidebarWidth);
        }
        if (typeof parsed?.listWidth === "number" && parsed.listWidth >= 240 && parsed.listWidth <= 480) {
          setMailListWidth(parsed.listWidth);
        }
      }
    } catch {}
  }, []);

  const persistMailLayout = useCallback((sidebarW: number, listW: number | null) => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(
        "aven_mail_layout_v1",
        JSON.stringify({ sidebarWidth: sidebarW, listWidth: listW })
      );
    } catch {}
  }, []);

  const handleResetMailLayout = useCallback(() => {
    setMailSidebarWidth(224);
    setMailListWidth(null);
    setMailSidebarCollapsed(false);
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem("aven_mail_layout_v1");
      } catch {}
    }
  }, []);

  const startSidebarResize = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (mailSidebarCollapsed) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = mailSidebarWidth;
      let latestW = startW;
      const onMove = (mv: MouseEvent) => {
        latestW = Math.min(360, Math.max(176, startW + (mv.clientX - startX)));
        setMailSidebarWidth(latestW);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        persistMailLayout(latestW, mailListWidth);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [mailSidebarCollapsed, mailSidebarWidth, mailListWidth, persistMailLayout]
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [clientMode, setClientMode] = useState(false);
  const [composeOptionsOpen, setComposeOptionsOpen] = useState(false);
  const [composeMoreOpen, setComposeMoreOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<
    "compose" | "inbox" | "drafts" | "history" | "templates" | "signatures" | "campaigns"
  >("inbox");
  const [loading, setLoading] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [showMoreTools, setShowMoreTools] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [dragOverAttach, setDragOverAttach] = useState(false);

  const [zohoStatus, setZohoStatus] = useState<{
    configured: boolean;
    enabled?: boolean;
    host: string;
    port: number;
    senderEmail: string | null;
    fromName: string;
    defaultCc: string | null;
    lastTestResult?: string | null;
    lastTestAt?: string | null;
    lastTestError?: string | null;
    oauthConfigured?: boolean;
  } | null>(null);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [history, setHistory] = useState<EmailHistoryEntry[]>([]);
  const [drafts, setDrafts] = useState<EmailDraft[]>([]);
  const [draftsUnavailable, setDraftsUnavailable] = useState(false);
  const [zohoDrafts, setZohoDrafts] = useState<any[]>([]);
  const [zohoDraftsLoading, setZohoDraftsLoading] = useState(false);
  const [zohoDraftsError, setZohoDraftsError] = useState<string | null>(null);
  const draftVersion = useRef(0);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [signatures, setSignatures] = useState<EmailSignature[]>([FALLBACK_AVEN_SIGNATURE]);
  const [defaultSigId, setDefaultSigId] = useState<string>("sig_aven_default");
  const [defaultIncludeSignature, setDefaultIncludeSignature] = useState(true);
  const [defaultLineSpacing, setDefaultLineSpacing] = useState("1.5");
  const [defaultFontFamily, setDefaultFontFamily] = useState("Verdana");
  const [defaultFontSize, setDefaultFontSize] = useState("10pt");

  // Multi-tab composer state (max 5 simultaneous independent tabs)
  const [composeTabs, setComposeTabs] = useState<ComposeTabState[]>([]);
  const composeTabsRef = useRef<ComposeTabState[]>([]);
  composeTabsRef.current = composeTabs;
  const [activeComposeTabId, setActiveComposeTabId] = useState<string | null>(null);
  const activeComposeTabIdRef = useRef<string | null>(null);
  const suppressEditorUpdateRef = useRef(false);
  const hadDirtyComposeRef = useRef(false);
  const [attachingStatus, setAttachingStatus] = useState("");
  const setStatusBanner = useCallback((b: { type: "success" | "error"; text: string } | null) => {
    if (!b) return;
    if (b.type === "success") notify.success(b.text);
    else notify.error(b.text);
  }, []);
  const [recipientSearch, setRecipientSearch] = useState("");
  const [showRecipientPicker, setShowRecipientPicker] = useState(false);
  const [unifiedPickerOpen, setUnifiedPickerOpen] = useState(false);

  // AI Assistant state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [lastAiMode, setLastAiMode] = useState<
    | "professional"
    | "grammar"
    | "improve"
    | "formal"
    | "concise"
    | "polite"
    | "clear"
    | "followup"
    | "marathi_en"
    | "hindi_en"
  >("professional");

  // Multi-account Zoho Mailbox & Folder state
  const [mailboxes, setMailboxes] = useState<any[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [activeMailbox, setActiveMailbox] = useState<any | null>(null);
  const activeMailboxIdRef = useRef<string | null>(null);
  activeMailboxIdRef.current = activeMailbox?.id || null;
  const [folders, setFolders] = useState<any[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("");
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [folderSyncStatus, setFolderSyncStatus] = useState<"idle" | "syncing" | "stale">("idle");
  const folderCacheRef = useRef<Map<string, any[]>>(new Map());
  const folderAbortRef = useRef<AbortController | null>(null);
  const folderInFlightRef = useRef<{ mailboxId: string; force: boolean; ctrl: AbortController; promise: Promise<void> } | null>(null);
  const folderReqSeqRef = useRef<number>(0);
  const lastFolderMailboxRef = useRef<string | null>(null);

  const loadFolders = useCallback(async (mailboxId: string, forceRefresh = false) => {
    if (
      folderInFlightRef.current &&
      folderInFlightRef.current.mailboxId === mailboxId &&
      !folderInFlightRef.current.ctrl.signal.aborted &&
      (!forceRefresh || folderInFlightRef.current.force)
    ) {
      return folderInFlightRef.current.promise;
    }

    const isSameMailbox = lastFolderMailboxRef.current === mailboxId;
    lastFolderMailboxRef.current = mailboxId;

    const cachedMem = folderCacheRef.current.get(mailboxId);
    const applyFolderList = (list: any[]) => {
      if (list.length === 0) return;
      folderCacheRef.current.set(mailboxId, list);
      setFolders(list);
      setActiveFolderId((prev) => {
        if (prev && list.some((f: any) => f.folderId === prev)) return prev;
        const inbox =
          list.find((f: any) => String(f.folderType || f.folderName).toLowerCase() === "inbox") || list[0];
        return inbox ? inbox.folderId : "";
      });
    };

    if (cachedMem && cachedMem.length > 0) {
      applyFolderList(cachedMem);
      if (!forceRefresh) return;
    } else if (!isSameMailbox) {
      setFolders([]);
      setActiveFolderId("");
    }

    folderAbortRef.current?.abort();
    const ctrl = new AbortController();
    folderAbortRef.current = ctrl;
    const reqSeq = ++folderReqSeqRef.current;

    if (!cachedMem || cachedMem.length === 0) {
      setLoadingFolders(true);
    }
    setFolderSyncStatus("syncing");

    const runPromise = (async () => {
      let liveSettled = false;
      try {
        const cachePromise =
          !cachedMem?.length
            ? fetch(`/api/mail/folders?mailboxId=${encodeURIComponent(mailboxId)}&cached=1`, {
                signal: ctrl.signal,
                cache: "no-store",
                headers: getAuthHeaders(),
              })
                .then((r) => (r.ok ? r.json().catch(() => null) : null))
                .then((j) => {
                  if (ctrl.signal.aborted || liveSettled || folderReqSeqRef.current !== reqSeq) return;
                  const cList = Array.isArray(j?.folders) ? j.folders : [];
                  if (cList.length > 0) {
                    applyFolderList(cList);
                    setLoadingFolders(false);
                  }
                })
                .catch(() => {})
            : Promise.resolve();

        const livePromise = fetch(`/api/mail/folders?mailboxId=${encodeURIComponent(mailboxId)}`, {
          signal: ctrl.signal,
          cache: "no-store",
          headers: getAuthHeaders(),
        })
          .then(async (res) => {
            const json = await res.json().catch(() => ({}));
            return { ok: res.ok, json };
          })
          .then(({ ok, json }) => {
            liveSettled = true;
            if (ctrl.signal.aborted || folderReqSeqRef.current !== reqSeq) return;
            if (!ok) {
              setFolderSyncStatus("stale");
              return;
            }
            const list = Array.isArray(json.folders) ? json.folders : [];
            if (list.length > 0) {
              applyFolderList(list);
            }
            setFolderSyncStatus(json?.stale ? "stale" : "idle");
          });

        await Promise.allSettled([cachePromise, livePromise]);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setFolderSyncStatus("stale");
          console.warn("Folder load error:", err);
        }
      } finally {
        if (folderInFlightRef.current?.ctrl === ctrl) {
          folderInFlightRef.current = null;
        }
        if (!ctrl.signal.aborted && folderReqSeqRef.current === reqSeq) {
          setLoadingFolders(false);
        }
      }
    })();
    folderInFlightRef.current = { mailboxId, force: forceRefresh, ctrl, promise: runPromise };
    return runPromise;
  }, []);

  useEffect(() => {
    if (activeMailbox?.id) {
      loadFolders(activeMailbox.id);
    }
    return () => folderAbortRef.current?.abort();
  }, [activeMailbox?.id, loadFolders]);
  const [aiDiff, setAiDiff] = useState<{
    originalHtml: string;
    originalText: string;
    improvedText: string;
    providerUsed: string;
    mode: string;
    selectionFrom?: number;
    selectionTo?: number;
  } | null>(null);
  const [lastPreAiHtml, setLastPreAiHtml] = useState<string | null>(null);
  const editVersionRef = useRef(0);
  const aiReqSeqRef = useRef(0);
  const aiAbortRef = useRef<AbortController | null>(null);

  // Template & Signature editor state
  const [editingTpl, setEditingTpl] = useState<Partial<EmailTemplate> | null>(null);
  const [editingSig, setEditingSig] = useState<Partial<EmailSignature> | null>(null);

  const activeComposeTab = useMemo(
    () => composeTabs.find((t) => t.tabId === activeComposeTabId) || composeTabs[0] || null,
    [composeTabs, activeComposeTabId]
  );

  const updateComposeTab = useCallback(
    (tabId: string, updater: Partial<ComposeTabState> | ((prev: ComposeTabState) => ComposeTabState)) => {
      setComposeTabs((prev) =>
        prev.map((t) => {
          if (t.tabId !== tabId) return t;
          return typeof updater === "function" ? updater(t) : { ...t, ...updater };
        })
      );
    },
    []
  );

  const updateActiveTab = useCallback(
    (updater: Partial<ComposeTabState> | ((prev: ComposeTabState) => ComposeTabState)) => {
      const tid = activeComposeTabIdRef.current;
      if (!tid) return;
      updateComposeTab(tid, updater);
    },
    [updateComposeTab]
  );

  const activeTabSigId = activeComposeTab?.selectedSigId ?? defaultSigId;
  const activeTabIncludeSig = activeComposeTab?.includeSignature ?? defaultIncludeSignature;
  const activeTabCustomSig = activeComposeTab?.customSigOverrideHtml ?? null;
  const activeTabMailbox = useMemo(() => {
    const mbxId = activeComposeTab?.mailboxId || activeMailbox?.id;
    return mailboxes.find((m) => m.id === mbxId) || activeMailbox || null;
  }, [activeComposeTab?.mailboxId, activeMailbox, mailboxes]);

  const activeSignature = useMemo(() => {
    const list = signatures.length > 0 ? signatures : [FALLBACK_AVEN_SIGNATURE];
    return (
      list.find((s) => s.id === activeTabSigId) ||
      list.find((s) => s.is_default) ||
      list[0] ||
      FALLBACK_AVEN_SIGNATURE
    );
  }, [signatures, activeTabSigId]);

  const resolveSignatureHtmlForTab = useCallback(
    (tab: ComposeTabState | null) => {
      if (!tab) return "";
      if (!tab.includeSignature) return "";
      const list = signatures.length > 0 ? signatures : [FALLBACK_AVEN_SIGNATURE];
      const sigObj =
        list.find((s) => s.id === tab.selectedSigId) ||
        list.find((s) => s.is_default) ||
        list[0] ||
        FALLBACK_AVEN_SIGNATURE;
      if (!sigObj) return "";
      const raw = tab.customSigOverrideHtml !== null ? tab.customSigOverrideHtml : sigObj.html_content || "";
      const tabMbx = mailboxes.find((m) => m.id === (tab.mailboxId || activeMailbox?.id)) || activeMailbox;
      return normalizeSignatureLogoUrlsForBrowser(
        resolveSignaturePlaceholders(raw, {
          email: tabMbx?.email_address || zohoStatus?.senderEmail || "sales@avenautomation.in",
          name: currentUser?.name,
          companyName: company?.name || "Aven Industrial Automation",
        })
      );
    },
    [signatures, mailboxes, activeMailbox, zohoStatus?.senderEmail, currentUser?.name, company?.name]
  );

  const activeSignatureHtml = useMemo(() => {
    if (!activeTabIncludeSig || !activeSignature) return "";
    const raw = activeTabCustomSig !== null ? activeTabCustomSig : activeSignature.html_content || "";
    return normalizeSignatureLogoUrlsForBrowser(
      resolveSignaturePlaceholders(raw, {
        email: activeTabMailbox?.email_address || zohoStatus?.senderEmail || "sales@avenautomation.in",
        name: currentUser?.name,
        companyName: company?.name || "Aven Industrial Automation",
      })
    );
  }, [activeTabIncludeSig, activeSignature, activeTabCustomSig, activeTabMailbox?.email_address, zohoStatus?.senderEmail, currentUser?.name, company?.name]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      FontSizeTextStyle,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Image,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: DEFAULT_COMPOSE_BODY,
    immediatelyRender: false,
    onUpdate: ({ editor: ed }) => {
      if (suppressEditorUpdateRef.current) return;
      editVersionRef.current += 1;
      const tid = activeComposeTabIdRef.current;
      if (tid) {
        const html = ed.getHTML();
        setComposeTabs((prev) =>
          prev.map((t) => (t.tabId === tid ? { ...t, bodyHtml: html, bodyDirty: true } : t))
        );
      }
    },
    editorProps: {
      transformPastedHTML: (html) => cleanPastedEmailHtml(html),
      attributes: {
        class: "min-h-[240px] max-h-[440px] overflow-y-auto p-4 focus:outline-none bg-white text-zinc-900",
      },
    },
  });

  const setEditorHtmlSilently = useCallback(
    (html: string) => {
      if (!editor) return;
      suppressEditorUpdateRef.current = true;
      try {
        editor.commands.setContent(html || DEFAULT_COMPOSE_BODY);
      } finally {
        suppressEditorUpdateRef.current = false;
      }
    },
    [editor]
  );

  const buildFreshTab = useCallback(
    (overrides: Partial<ComposeTabState> = {}): ComposeTabState => {
      const defaultCcList = parseEmailList(zohoStatus?.defaultCc);
      const ccChips = overrides.ccChips !== undefined ? overrides.ccChips : defaultCcList;
      return {
        tabId: overrides.tabId || `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        draftId: overrides.draftId ?? null,
        composeMode: overrides.composeMode || "new",
        replyMeta: overrides.replyMeta || {},
        selectedQuoteNo: overrides.selectedQuoteNo || "",
        documentType: overrides.documentType || "General",
        mailboxId: overrides.mailboxId !== undefined ? overrides.mailboxId : activeMailbox?.id || null,
        toChips: overrides.toChips || [],
        toInput: overrides.toInput || "",
        ccChips,
        ccInput: overrides.ccInput || "",
        bccChips: overrides.bccChips || [],
        bccInput: overrides.bccInput || "",
        showCc: overrides.showCc !== undefined ? overrides.showCc : ccChips.length > 0 || true,
        showBcc: overrides.showBcc !== undefined ? overrides.showBcc : (overrides.bccChips?.length || 0) > 0,
        subject: overrides.subject || "",
        bodyHtml: overrides.bodyHtml !== undefined ? overrides.bodyHtml : DEFAULT_COMPOSE_BODY,
        bodyDirty: overrides.bodyDirty ?? false,
        attachments: overrides.attachments || [],
        selectedSigId: overrides.selectedSigId || defaultSigId,
        includeSignature: overrides.includeSignature ?? defaultIncludeSignature,
        userTouchedSignature: overrides.userTouchedSignature ?? false,
        customSigOverrideHtml: overrides.customSigOverrideHtml ?? null,
        editingCurrentSig: false,
        fontFamily: overrides.fontFamily || defaultFontFamily,
        fontSize: overrides.fontSize || defaultFontSize,
        lineSpacing: overrides.lineSpacing || defaultLineSpacing,
        sending: false,
        savingDraft: false,
      };
    },
    [zohoStatus?.defaultCc, activeMailbox?.id, defaultSigId, defaultIncludeSignature, defaultFontFamily, defaultFontSize, defaultLineSpacing]
  );

  const switchComposeTab = useCallback(
    (targetTabId: string, tabSnapshot?: ComposeTabState) => {
      const prevId = activeComposeTabIdRef.current;
      const latestHtml = editor ? editor.getHTML() : null;
      setComposeTabs((prev) =>
        prev.map((t) =>
          prevId && t.tabId === prevId && latestHtml !== null && t.tabId !== targetTabId
            ? { ...t, bodyHtml: latestHtml }
            : t
        )
      );
      const nextTab = tabSnapshot || composeTabs.find((t) => t.tabId === targetTabId);
      activeComposeTabIdRef.current = targetTabId;
      setActiveComposeTabId(targetTabId);
      setActiveTab("compose");
      setShowRecipientPicker(false);
      setMobileDrawerOpen(false);
      if (nextTab) {
        setEditorHtmlSilently(nextTab.bodyHtml);
      }
    },
    [composeTabs, editor, setEditorHtmlSilently]
  );

  const openNewComposeTab = useCallback(
    (overrides: Partial<ComposeTabState> = {}): ComposeTabState | null => {
      if (overrides.draftId) {
        const existing = composeTabs.find((t) => t.draftId === overrides.draftId);
        if (existing) {
          switchComposeTab(existing.tabId, existing);
          return existing;
        }
      }
      if (composeTabs.length >= MAX_COMPOSE_TABS) {
        notify.error(`Maximum ${MAX_COMPOSE_TABS} compose tabs allowed. Please send or close an open draft first.`);
        return null;
      }
      const newTab = buildFreshTab(overrides);
      const prevId = activeComposeTabIdRef.current;
      const latestHtml = editor ? editor.getHTML() : null;
      setComposeTabs((prev) => [
        ...prev.map((t) =>
          prevId && t.tabId === prevId && latestHtml !== null ? { ...t, bodyHtml: latestHtml } : t
        ),
        newTab,
      ]);
      activeComposeTabIdRef.current = newTab.tabId;
      setActiveComposeTabId(newTab.tabId);
      setActiveTab("compose");
      setShowRecipientPicker(false);
      setMobileDrawerOpen(false);
      setEditorHtmlSilently(newTab.bodyHtml);
      return newTab;
    },
    [buildFreshTab, composeTabs, editor, setEditorHtmlSilently, switchComposeTab]
  );

  const isComposeTabDirty = useCallback((t: ComposeTabState): boolean => {
    return (
      t.bodyDirty ||
      t.toChips.length > 0 ||
      t.bccChips.length > 0 ||
      t.toInput.trim().length > 0 ||
      t.ccInput.trim().length > 0 ||
      t.bccInput.trim().length > 0 ||
      Boolean(t.subject.trim()) ||
      t.attachments.length > 0 ||
      t.customSigOverrideHtml !== null
    );
  }, []);

  const closeComposeTab = useCallback(
    (targetTabId: string, force = false) => {
      const target = composeTabs.find((t) => t.tabId === targetTabId);
      if (!target) return;
      if (!force && target.sending) {
        notify.error("Cannot close a compose tab while its email is being sent.");
        return;
      }
      if (!force && isComposeTabDirty(target)) {
        if (!window.confirm("Close this compose tab and discard unsaved changes?")) {
          return;
        }
      }
      const idx = composeTabs.findIndex((t) => t.tabId === targetTabId);
      const remaining = composeTabs.filter((t) => t.tabId !== targetTabId);
      setComposeTabs(remaining);
      if (activeComposeTabIdRef.current === targetTabId) {
        if (remaining.length > 0) {
          const fallback = remaining[Math.max(0, idx - 1)] || remaining[0];
          activeComposeTabIdRef.current = fallback.tabId;
          setActiveComposeTabId(fallback.tabId);
          setEditorHtmlSilently(fallback.bodyHtml);
        } else {
          activeComposeTabIdRef.current = null;
          setActiveComposeTabId(null);
          setEditorHtmlSilently(DEFAULT_COMPOSE_BODY);
          if (activeTab === "compose") {
            setActiveTab("inbox");
          }
        }
      }
    },
    [activeTab, composeTabs, isComposeTabDirty, setEditorHtmlSilently]
  );

  // Sync dirty multi-tab compose snapshots for intelligent recovery; clear only when user actually clears/sends
  useEffect(() => {
    if (!onComposeRecoveryChange) return;
    const dirtyTabs = composeTabs.filter((t) => isComposeTabDirty(t));
    if (dirtyTabs.length === 0) {
      if (hadDirtyComposeRef.current) {
        hadDirtyComposeRef.current = false;
        onComposeRecoveryChange(null);
      }
      return;
    }
    hadDirtyComposeRef.current = true;
    const serializableTabs = composeTabs.map((t) => ({
      ...t,
      sending: false,
      savingDraft: false,
    }));
    onComposeRecoveryChange({
      tabs: serializableTabs,
      activeComposeTabId: activeComposeTabIdRef.current || serializableTabs[0]?.tabId || null,
    });
  }, [composeTabs, activeComposeTabId, isComposeTabDirty, onComposeRecoveryChange]);

  // Restore saved multi-tab compose workspace when requested by user after re-login
  useEffect(() => {
    if (!recoveredMailPayload?.tabs || !Array.isArray(recoveredMailPayload.tabs) || recoveredMailPayload.tabs.length === 0) {
      return;
    }
    const omittedFiles: string[] = Array.isArray(recoveredMailPayload.omittedAttachmentNames)
      ? recoveredMailPayload.omittedAttachmentNames.map(String)
      : [];
    const restoredTabs: ComposeTabState[] = recoveredMailPayload.tabs
      .slice(0, MAX_COMPOSE_TABS)
      .map((rawTab: any, idx: number) => {
        const rawAtts = Array.isArray(rawTab?.attachments) ? rawTab.attachments : [];
        const usableAtts: PendingAttachment[] = [];
        for (const a of rawAtts) {
          if (a?.omittedOnRecovery || (!a?.base64 && !a?.storageRefId)) {
            if (a?.filename) usableAtts.push(missingDraftFile(String(a.filename)));
            if (a?.filename && !omittedFiles.includes(String(a.filename))) {
              omittedFiles.push(String(a.filename));
            }
          } else {
            usableAtts.push(a);
          }
        }
        return {
          ...rawTab,
          tabId: String(rawTab?.tabId || `tab_rec_${Date.now()}_${idx}`),
          toChips: Array.isArray(rawTab?.toChips) ? rawTab.toChips : [],
          toInput: String(rawTab?.toInput || ""),
          ccChips: Array.isArray(rawTab?.ccChips) ? rawTab.ccChips : [],
          ccInput: String(rawTab?.ccInput || ""),
          bccChips: Array.isArray(rawTab?.bccChips) ? rawTab.bccChips : [],
          bccInput: String(rawTab?.bccInput || ""),
          subject: String(rawTab?.subject || ""),
          bodyHtml: String(rawTab?.bodyHtml || DEFAULT_COMPOSE_BODY),
          bodyDirty: Boolean(rawTab?.bodyDirty),
          attachments: usableAtts,
          customSigOverrideHtml: rawTab?.customSigOverrideHtml ?? null,
          sending: false,
          savingDraft: false,
        };
      });
    if (restoredTabs.length > 0) {
      const targetActive =
        restoredTabs.find((t) => t.tabId === recoveredMailPayload.activeComposeTabId) || restoredTabs[0];
      setComposeTabs(restoredTabs);
      activeComposeTabIdRef.current = targetActive.tabId;
      setActiveComposeTabId(targetActive.tabId);
      setActiveTab("compose");
      setEditorHtmlSilently(targetActive.bodyHtml || DEFAULT_COMPOSE_BODY);
      if (omittedFiles.length > 0) {
        setStatusBanner({
          type: "error",
          text: `Restored compose text & recipients. Large attachment(s) omitted from recovery snapshot must be re-attached before sending: ${omittedFiles.join(", ")}`,
        });
      }
    }
    onClearRecoveredMail?.();
  }, [recoveredMailPayload, onClearRecoveredMail, setEditorHtmlSilently]);

  const selectedQuoteNo = activeComposeTab?.selectedQuoteNo || "";
  const activeQuoteObj = useMemo(
    () => quotations.find((q) => q.quotation_no === selectedQuoteNo) || currentQuote,
    [quotations, selectedQuoteNo, currentQuote]
  );

  const recipientDirectory = useMemo(() => {
    const list: Array<{ label: string; email: string; type: "Client" | "Vendor" }> = [];
    const seen = new Set<string>();
    for (const q of quotations) {
      const em = (q.client_email || "").trim();
      if (em && em.includes("@") && !seen.has(em.toLowerCase())) {
        seen.add(em.toLowerCase());
        list.push({ label: q.client_name || em, email: em, type: "Client" });
      }
    }
    for (const v of vendors) {
      const em = (v.email || "").trim();
      if (em && em.includes("@") && !seen.has(em.toLowerCase())) {
        seen.add(em.toLowerCase());
        list.push({
          label: `${v.vendor_code ? v.vendor_code + " — " : ""}${v.name}`,
          email: em,
          type: "Vendor",
        });
      }
    }
    return list;
  }, [quotations, vendors]);

  const filteredDirectory = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    if (!q) return recipientDirectory;
    return recipientDirectory.filter(
      (r) => r.label.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)
    );
  }, [recipientDirectory, recipientSearch]);

  async function fetchMailData() {
    setLoading(true);
    try {
      const mailTask = (async () => {
        const version = draftVersion.current;
        let mailRes = await fetch("/api/mail", { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }).catch(() => null);
        if (!mailRes || !mailRes.ok) {
          mailRes = await fetch("/api/mail", { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }).catch(() => null);
        }
        const data = mailRes?.ok ? await mailRes.json().catch(() => null) : null;
        if (!data && version === draftVersion.current) setDraftsUnavailable(true);
        if (data) {
          setZohoStatus(data.zoho);
          setAiEnabled(Boolean(data.aiEnabled));
          setHistory(Array.isArray(data.history) ? data.history : []);
          if (version === draftVersion.current) {
            const unavailable = Boolean(data.draftsUnavailable) || !Array.isArray(data.drafts);
            setDraftsUnavailable(unavailable);
            if (!unavailable) setDrafts(data.drafts);
          }
          setTemplates(Array.isArray(data.templates) ? data.templates : []);
          const normalizedDefaultCc = parseEmailList(data.zoho?.defaultCc);
          if (normalizedDefaultCc.length > 0) {
            setComposeTabs((prev) =>
              prev.map((t) =>
                t.composeMode === "new" && !t.draftId && t.ccChips.length === 0 && !t.bodyDirty
                  ? { ...t, ccChips: normalizedDefaultCc, showCc: true }
                  : t
              )
            );
          }
        }
      })();

      const sigTask = (async () => {
        const [sigRes, prefRes] = await Promise.all([
          fetch("/api/mail/signatures", { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }).catch(() => null),
          fetch("/api/mail/signatures/preferences", { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }).catch(() => null),
        ]);
        const sigData = sigRes?.ok ? await sigRes.json().catch(() => null) : null;
        const prefData = prefRes?.ok ? await prefRes.json().catch(() => null) : null;
        if (Array.isArray(sigData) && sigData.length > 0) {
          setSignatures(sigData);
          const prefId = prefData?.default_signature_id || prefData?.defaultSignatureId;
          const def = (prefId && sigData.find((s) => s.id === prefId)) || sigData.find((s) => s.is_default) || sigData[0];
          setDefaultSigId((prevId) => (prevId && sigData.some((s) => s.id === prevId) ? prevId : def.id));
          setDefaultIncludeSignature(
            prefData && prefData.auto_insert !== undefined ? prefData.auto_insert !== false : def.auto_insert !== false
          );
        }
      })();

      const accTask = (async () => {
        let accRes = await fetch("/api/mail/accounts", { cache: "no-store", headers: getAuthHeaders() }).catch(() => null);
        if (!accRes || !accRes.ok) {
          accRes = await fetch("/api/mail/accounts", { cache: "no-store", headers: getAuthHeaders() }).catch(() => null);
        }
        const accData = accRes?.ok ? await accRes.json().catch(() => null) : null;
        if (accData && Array.isArray(accData.mailboxes)) {
          setMailboxes(accData.mailboxes);
          const resolvedDefault =
            accData.mailboxes.find((m: any) => m.is_default) ||
            accData.mailboxes[0] ||
            null;
          const picked =
            accData.mailboxes.find((m: any) => m.id === activeMailboxIdRef.current) ||
            resolvedDefault;
          setActiveMailbox(picked);
          if (accData.mailboxes.length === 0) {
            setFolders([]);
            setActiveFolderId("");
            folderCacheRef.current.clear();
          }
        } else {
          setMailboxes([]);
          setActiveMailbox(null);
          setFolders([]);
          setActiveFolderId("");
        }
        setAccountsLoaded(true);
      })();

      await Promise.allSettled([mailTask, sigTask, accTask]);
    } catch (e) {
      console.warn("Could not load Mail Center data", e);
      setAccountsLoaded(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    folderCacheRef.current.clear();
    setFolders([]);
    setActiveFolderId("");
    setActiveMailbox(null);
    setAccountsLoaded(false);
    void fetchMailData();
  }, [currentUser?.id]);

  const sysRefresh = useSystemRefresh();
  useEffect(() => {
    if (!sysRefresh) return;
    return sysRefresh.registerCacheInvalidator("mail_folders", () => {
      folderCacheRef.current.clear();
    });
  }, [sysRefresh]);

  useRegisterModuleRefresh("mail_center", async () => {
    await fetchMailData();
    if (activeMailbox?.id) {
      await loadFolders(activeMailbox.id, true);
    }
    setRefreshNonce((n) => n + 1);
  });

  useEffect(() => {
    if (!composeSeed || !editor) return;
    const toList = composeSeed.to !== undefined ? parseEmailList(composeSeed.to) : [];
    const ccList = composeSeed.cc !== undefined ? parseEmailList(composeSeed.cc) : parseEmailList(zohoStatus?.defaultCc);
    const created = openNewComposeTab({
      selectedQuoteNo: composeSeed.quotation?.quotation_no || "",
      documentType: composeSeed.documentType || "General",
      toChips: toList,
      ccChips: ccList,
      showCc: true,
      subject: composeSeed.subject || "",
      bodyHtml: composeSeed.bodyHtml !== undefined ? composeSeed.bodyHtml : DEFAULT_COMPOSE_BODY,
      bodyDirty: false,
      attachments: Array.isArray(composeSeed.attachments) ? composeSeed.attachments : [],
    });
    if (created && composeSeed.autoAttachDoc) {
      void attachErpDocument(composeSeed.autoAttachDoc, composeSeed.quotation || currentQuote, created.tabId);
    }
    if (onClearSeed) onClearSeed();
  }, [composeSeed, editor]);

  async function handleLinkedDocumentChange(quoteNo: string, docType: string) {
    const tid = activeComposeTabIdRef.current;
    if (!tid) return;
    const patch: Partial<ComposeTabState> = {
      selectedQuoteNo: quoteNo,
      documentType: docType,
    };
    if (docType !== "General") {
      const rawQ = quotations.find((x) => x.quotation_no === quoteNo) || currentQuote;
      const hydrated = rawQ && onSelectQuoteForPrint ? (await Promise.resolve(onSelectQuoteForPrint(rawQ))) || rawQ : rawQ;
      const docCo = hydrated ? resolveEffectiveCompany(hydrated, companyProfiles, company) : company;
      if (docType === "Purchase Order") {
        const vEmail = vendors.find((v) => v.operational_status !== "Blocked")?.email || "";
        if (vEmail) patch.toChips = parseEmailList(vEmail);
        patch.subject = `Purchase Order PO-2026-011 - ${docCo.name || "AVEN Industrial Automation"}`;
      } else if (hydrated) {
        patch.toChips = hydrated.client_email && hydrated.client_email.includes("@") ? parseEmailList(hydrated.client_email) : [];
        const subjMap: Record<string, string> = {
          Quotation: `Quotation ${hydrated.quotation_no} for ${hydrated.product_type || "Industrial Automation"} - ${docCo.name}`,
          "Proforma Invoice": `Proforma Invoice ${hydrated.pi_number || hydrated.quotation_no} - ${docCo.name}`,
          "Tax Invoice": `Tax Invoice ${hydrated.tax_invoice_number || hydrated.quotation_no} - ${docCo.name}`,
        };
        if (subjMap[docType]) patch.subject = subjMap[docType];
      }
    }
    updateComposeTab(tid, patch);
  }

  function fillPlaceholders(raw: string, q: Quotation | undefined): string {
    if (!q) return raw;
    const totalFormatted = `₹${Number(q.total || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    const resolvedCo = resolveEffectiveCompany(q, companyProfiles, company);
    return raw
      .replace(/\{\{quotation_no\}\}/g, q.quotation_no || "")
      .replace(/\{\{pi_no\}\}/g, q.pi_number || `PI-${q.quotation_no || ""}`)
      .replace(/\{\{ti_no\}\}/g, q.tax_invoice_number || `TI-${q.quotation_no || ""}`)
      .replace(/\{\{po_no\}\}/g, "PO-2026-011")
      .replace(/\{\{client_name\}\}/g, q.client_name || "")
      .replace(/\{\{client_contact\}\}/g, q.client_contact || "Sir/Madam")
      .replace(/\{\{product_type\}\}/g, q.product_type || "Industrial Automation System")
      .replace(/\{\{date\}\}/g, q.date || "")
      .replace(/\{\{total_amount\}\}/g, totalFormatted)
      .replace(/\{\{company_name\}\}/g, resolvedCo.name || company.name || "AVEN Industrial Automation");
  }

  function applyTemplate(tpl: EmailTemplate) {
    if (!editor) return;
    const tid = activeComposeTabIdRef.current;
    const targetTab = tid ? composeTabs.find((t) => t.tabId === tid) : null;
    if (targetTab?.bodyDirty && !window.confirm("Replace current email body with the selected template?")) return;
    const newSubj = fillPlaceholders(tpl.subject_template || tpl.subject || "", activeQuoteObj);
    const newBody = fillPlaceholders(tpl.body_html, activeQuoteObj);
    if (targetTab) {
      updateComposeTab(targetTab.tabId, { subject: newSubj, bodyHtml: newBody, bodyDirty: false });
      setEditorHtmlSilently(newBody);
      setActiveTab("compose");
    } else {
      openNewComposeTab({ subject: newSubj, bodyHtml: newBody, bodyDirty: false });
    }
  }

  async function attachErpDocument(
    docKind: "quotation" | "pi" | "ti" | "po",
    quoteForName?: Quotation,
    explicitTabId?: string
  ) {
    const targetTabId = explicitTabId || activeComposeTabIdRef.current;
    const rawQ = quoteForName || activeQuoteObj;
    const q =
      rawQ && onSelectQuoteForPrint
        ? (await Promise.resolve(onSelectQuoteForPrint(rawQ))) || rawQ
        : rawQ;
    if (q && onSelectQuoteForPrint) {
      await new Promise((r) => setTimeout(r, 80));
    }
    let elements: (HTMLElement | null)[] = [];
    let fileName = "Document.pdf";

    if (docKind === "quotation") {
      elements = [document.getElementById("export_page1"), document.getElementById("export_table2")];
      fileName = buildQuotationPdfName(q.quotation_no, q.date);
    } else if (docKind === "pi") {
      elements = [document.getElementById("export_pi")];
      fileName = buildPIPdfName(q.pi_number || "PI-2627-001", q.date);
    } else if (docKind === "ti") {
      elements = [document.getElementById("export_ti")];
      fileName = buildTIPdfName(q.tax_invoice_number || "TI-2627-001", q.date);
    } else if (docKind === "po") {
      elements = [document.getElementById("export_po")];
      fileName = buildPOPdfName("PO-2026-011", q.date);
    }

    setAttachingStatus(`Generating ${fileName}...`);
    const result = await exportElementsToPdfBase64({
      fileName,
      elements,
      onProgress: (msg) => setAttachingStatus(msg),
    });
    setAttachingStatus("");

    if (!result || !targetTabId) return;
    if (result.sizeBytes > 10 * 1000 * 1000) {
      setStatusBanner({
        type: "error",
        text: `${result.fileName} (${(result.sizeBytes / 1_000_000).toFixed(2)} MB) exceeds the 10 MB per-attachment limit.`,
      });
      return;
    }
    const currentTab = composeTabsRef.current.find((t) => t.tabId === targetTabId);
    const existingInlineBytes = (currentTab?.attachments || [])
      .filter((a) => !a.storageRefId && a.base64 && a.filename !== result.fileName)
      .reduce((s, a) => s + a.sizeBytes, 0);
    const existingBase64Chars = (currentTab?.attachments || [])
      .filter((a) => !a.storageRefId && a.base64 && a.filename !== result.fileName)
      .reduce((s, a) => s + (a.base64?.length || 0), 0);
    const activeHtmlBytes = currentTab
      ? new Blob([buildFinalEmailHtml(currentTab, targetTabId === activeComposeTabIdRef.current && editor ? editor.getHTML() : currentTab.bodyHtml)]).size
      : 0;
    const projectedJsonBytes = activeHtmlBytes + existingBase64Chars + result.base64.length + 4096;

    if (
      result.sizeBytes > 1.5 * 1024 * 1024 ||
      existingInlineBytes + result.sizeBytes > 2 * 1024 * 1024 ||
      projectedJsonBytes > 3_400_000
    ) {
      const byteStr = atob(result.base64);
      const bytes = new Uint8Array(byteStr.length);
      for (let i = 0; i < byteStr.length; i++) bytes[i] = byteStr.charCodeAt(i);
      const pdfFile = new File([bytes], result.fileName, { type: "application/pdf" });
      void uploadDirectMailAttachment(pdfFile, targetTabId);
      return;
    }
    updateComposeTab(targetTabId, (prev) => ({
      ...prev,
      attachments: [
        ...prev.attachments.filter((a) => a.filename !== result.fileName),
        {
          id: `inline_${Date.now()}`,
          filename: result.fileName,
          contentType: "application/pdf",
          base64: result.base64,
          sizeBytes: result.sizeBytes,
          uploadStatus: "uploaded",
          uploadProgress: 100,
        },
      ],
    }));
  }

  async function uploadDirectMailAttachment(file: File, targetTabId: string, retryLocalId?: string): Promise<string | null> {
    const localId = retryLocalId || `mup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const tabMailboxId =
      composeTabsRef.current.find((t) => t.tabId === targetTabId)?.mailboxId || activeMailbox?.id || null;

    updateComposeTab(targetTabId, (prev) => ({
      ...prev,
      attachments: [
        ...prev.attachments.filter((a) => (retryLocalId ? a.id !== retryLocalId : a.filename !== file.name)),
        {
          id: localId,
          filename: file.name,
          contentType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          uploadStatus: "uploading",
          uploadProgress: 5,
          rawFile: file,
        },
      ],
    }));

    try {
      const signRes = await fetch("/api/mail/attachments/sign", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          mailboxId: tabMailboxId,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
        }),
      });
      const signData = await signRes.json().catch(() => ({}));
      if (!signRes.ok || !signData?.attachmentRefId || !signData?.uploadUrl) {
        throw new Error(signData?.error || "Could not authorize attachment upload.");
      }

      const attachmentRefId = String(signData.attachmentRefId);
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        uploadXhrMapRef.current.set(localId, xhr);
        xhr.open("POST", signData.uploadUrl);
        if (signData.mode === "local_direct") {
          const authHdrs = getAuthHeaders();
          if (authHdrs["x-tab-session"]) xhr.setRequestHeader("x-tab-session", authHdrs["x-tab-session"]);
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(95, Math.max(8, Math.round((ev.loaded / ev.total) * 90)));
            updateComposeTab(targetTabId, (prev) => ({
              ...prev,
              attachments: prev.attachments.map((a) => (a.id === localId ? { ...a, uploadProgress: pct } : a)),
            }));
          }
        };
        xhr.onload = () => {
          uploadXhrMapRef.current.delete(localId);
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else {
            let errTxt = `Upload failed (HTTP ${xhr.status}).`;
            try {
              const parsed = JSON.parse(xhr.responseText || "{}");
              if (typeof parsed?.error?.message === "string" && /^Invalid Signature/i.test(parsed.error.message)) {
                errTxt = "Private upload authorization failed. Retry or save to ERP Drafts.";
              } else if (parsed?.error?.message) errTxt = parsed.error.message;
              else if (parsed?.error) errTxt = String(parsed.error);
            } catch {}
            reject(new Error(errTxt));
          }
        };
        xhr.onerror = () => {
          uploadXhrMapRef.current.delete(localId);
          reject(new Error("Network error while uploading attachment."));
        };
        xhr.onabort = () => {
          uploadXhrMapRef.current.delete(localId);
          reject(new Error("UPLOAD_CANCELLED"));
        };
        const fd = new FormData();
        if (signData.fields && typeof signData.fields === "object") {
          for (const [k, v] of Object.entries(signData.fields)) {
            fd.append(k, String(v));
          }
        }
        fd.append("file", file);
        xhr.send(fd);
      });

      if (signData.mode === "cloudinary_direct") {
        const compRes = await fetch("/api/mail/attachments/complete", {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({ attachmentRefId }),
        });
        const compData = await compRes.json().catch(() => ({}));
        if (!compRes.ok || !compData?.success) {
          throw new Error(compData?.error || "Uploaded attachment verification failed.");
        }
      }

      updateComposeTab(targetTabId, (prev) => ({
        ...prev,
        attachments: prev.attachments.map((a) =>
          a.id === localId
            ? {
                ...a,
                base64: undefined,
                storageRefId: attachmentRefId,
                uploadStatus: "uploaded",
                uploadProgress: 100,
                uploadError: undefined,
                rawFile: undefined,
              }
            : a
        ),
      }));
      return attachmentRefId;
    } catch (err: any) {
      if (err?.message === "UPLOAD_CANCELLED") {
        updateComposeTab(targetTabId, (prev) => ({
          ...prev,
          attachments: prev.attachments.filter((a) => a.id !== localId),
        }));
        return null;
      }
      updateComposeTab(targetTabId, (prev) => ({
        ...prev,
        attachments: prev.attachments.map((a) =>
          a.id === localId
            ? {
                ...a,
                uploadStatus: "error",
                uploadError: err?.message || "Attachment upload failed.",
              }
            : a
        ),
      }));
      return null;
    }
  }

  async function ensureAttachmentsWithinJsonBudget(
    tabId: string,
    htmlString: string,
    initialAttachments?: PendingAttachment[]
  ): Promise<{ ok: boolean; attachments: PendingAttachment[] }> {
    const INLINE_RAW_BUDGET = 2 * 1024 * 1024;
    const SAFE_JSON_BUDGET = 3_400_000;
    const htmlUtf8Bytes = new Blob([htmlString || ""]).size;
    const working = (
      initialAttachments ||
      composeTabsRef.current.find((t) => t.tabId === tabId)?.attachments ||
      []
    ).map((a) => ({ ...a }));

    const calcState = (list: PendingAttachment[]) => {
      const inlineList = list.filter((a) => !a.storageRefId && a.base64);
      const inlineRaw = inlineList.reduce((s, a) => s + a.sizeBytes, 0);
      const attJsonBytes = list.reduce(
        (s, a) => s + (a.storageRefId ? 240 : (a.base64?.length || 0) + 200),
        0
      );
      return { inlineList, inlineRaw, estJsonBytes: htmlUtf8Bytes + attJsonBytes + 4096 };
    };

    let { inlineList, inlineRaw, estJsonBytes } = calcState(working);
    if (inlineList.length === 0 || (inlineRaw <= INLINE_RAW_BUDGET && estJsonBytes <= SAFE_JSON_BUDGET)) {
      return { ok: true, attachments: working };
    }

    // Promote largest inline Base64 attachments to private direct storage deterministically without relying on async React re-renders
    const candidates = inlineList
      .map((a, _i, arr) => ({ idx: working.indexOf(a), item: a, arrLen: arr.length }))
      .sort((a, b) => b.item.sizeBytes - a.item.sizeBytes);
    for (const { idx, item: att } of candidates) {
      ({ inlineRaw, estJsonBytes } = calcState(working));
      if (inlineRaw <= INLINE_RAW_BUDGET && estJsonBytes <= SAFE_JSON_BUDGET) break;
      if (!att.base64 || idx < 0) continue;
      const byteStr = atob(att.base64);
      const bytes = new Uint8Array(byteStr.length);
      for (let i = 0; i < byteStr.length; i++) bytes[i] = byteStr.charCodeAt(i);
      const file = new File([bytes], att.filename, { type: att.contentType || "application/pdf" });
      const refId = await uploadDirectMailAttachment(file, tabId, att.id);
      if (!refId) {
        return { ok: false, attachments: working };
      }
      working[idx] = {
        ...working[idx],
        id: refId,
        base64: undefined,
        storageRefId: refId,
        uploadStatus: "uploaded",
        uploadProgress: 100,
        uploadError: undefined,
        rawFile: undefined,
      };
    }

    const finalCheck = calcState(working);
    if (finalCheck.estJsonBytes > SAFE_JSON_BUDGET) {
      return { ok: false, attachments: working };
    }
    return { ok: true, attachments: working };
  }

  function cancelAttachmentUpload(targetTabId: string, att: PendingAttachment) {
    if (att.id) {
      const xhr = uploadXhrMapRef.current.get(att.id);
      if (xhr) {
        xhr.abort();
        return;
      }
    }
    updateComposeTab(targetTabId, (prev) => ({
      ...prev,
      attachments: prev.attachments.filter((a) => a.filename !== att.filename),
    }));
  }

  function processUploadedFiles(files: FileList | File[], explicitTabId?: string) {
    const targetTabId = explicitTabId || activeComposeTabIdRef.current;
    if (!targetTabId) return;
    Array.from(files).forEach((file) => {
      if (BLOCKED_ATTACH_EXT.test(file.name)) {
        setStatusBanner({ type: "error", text: `Blocked unsafe file type: ${file.name}` });
        return;
      }
      if (file.size > 10 * 1000 * 1000) {
        setStatusBanner({
          type: "error",
          text: `${file.name} (${(file.size / 1_000_000).toFixed(1)} MB) exceeds the 10 MB per-file attachment limit.`,
        });
        return;
      }
      const curTab = composeTabsRef.current.find((t) => t.tabId === targetTabId);
      const curTotal = (curTab?.attachments || []).filter((a) => a.filename !== file.name).reduce((s, a) => s + a.sizeBytes, 0);
      if (curTotal + file.size > 15 * 1024 * 1024) {
        setStatusBanner({
          type: "error",
          text: `Adding ${file.name} exceeds the 15 MB total message attachment limit.`,
        });
        return;
      }
      void uploadDirectMailAttachment(file, targetTabId);
    });
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) processUploadedFiles(e.target.files);
    e.target.value = "";
  }

  function handleInlineImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editor) return;
    if (file.size > 1.5 * 1024 * 1024) {
      setStatusBanner({ type: "error", text: "Inline image must be under 1.5 MB." });
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result || "");
      if (src.startsWith("data:image/")) {
        editor.chain().focus().setImage({ src }).run();
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  }

  function downloadAttachment(att: PendingAttachment) {
    if (att.storageRefId) {
      void fetch(`/api/mail/attachments/${encodeURIComponent(att.storageRefId)}`, { headers: getAuthHeaders() })
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = att.filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
        })
        .catch(() => setStatusBanner({ type: "error", text: `Failed to download ${att.filename}.` }));
      return;
    }
    if (!att.base64) return;
    const link = document.createElement("a");
    link.href = `data:${att.contentType};base64,${att.base64}`;
    link.download = att.filename;
    link.click();
  }

  function previewAttachment(att: PendingAttachment) {
    if (att.storageRefId) {
      void fetch(`/api/mail/attachments/${encodeURIComponent(att.storageRefId)}?disposition=inline`, { headers: getAuthHeaders() })
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          window.open(url, "_blank", "noopener");
        })
        .catch(() => setStatusBanner({ type: "error", text: `Failed to preview ${att.filename}.` }));
      return;
    }
    if (!att.base64) return;
    const byteChars = atob(att.base64);
    const bytes = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
    const blob = new Blob([bytes], { type: att.contentType });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
  }

  function buildFinalEmailHtml(tabOverride?: ComposeTabState | null, bodyHtmlOverride?: string): string {
    const tab = tabOverride || activeComposeTab;
    const rawBody =
      bodyHtmlOverride !== undefined
        ? bodyHtmlOverride
        : tab && tab.tabId === activeComposeTabIdRef.current
        ? editor?.getHTML() || tab.bodyHtml || ""
        : tab?.bodyHtml || "";
    const assetBase = (
      (typeof window !== "undefined" ? window.location.origin : "") ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://aven360.avenautomation.in"
    ).replace(/\/$/, "");
    const sigRaw = tab ? resolveSignatureHtmlForTab(tab) : activeSignatureHtml;
    const sigNormalized = sigRaw ? normalizeSignatureLogoUrlsForBrowser(sigRaw, assetBase) : "";
    return formatOutgoingEmailHtml({
      bodyHtml: rawBody,
      signatureHtml: sigNormalized,
      fontFamily: tab?.fontFamily || defaultFontFamily,
      fontSizePt: (tab?.fontSize || defaultFontSize).replace("pt", ""),
      lineHeight: tab?.lineSpacing || defaultLineSpacing,
    });
  }

  async function handleSendEmail(explicitTabId?: string) {
    const tid = explicitTabId || activeComposeTabIdRef.current;
    if (!canSend || !editor || !tid) return;
    const targetTab = composeTabs.find((t) => t.tabId === tid);
    if (!targetTab || targetTab.sending || targetTab.savingDraft) return;
    setStatusBanner(null);

    const committedTo = commitRecipientText(targetTab.toChips, targetTab.toInput);
    const committedCc = commitRecipientText(targetTab.ccChips, targetTab.ccInput);
    const committedBcc = commitRecipientText(targetTab.bccChips, targetTab.bccInput);

    // Sync any newly committed chips before validating/sending while preserving invalid input text
    updateComposeTab(tid, {
      toChips: committedTo.nextChips,
      toInput: committedTo.invalidTokens.join(", "),
      ccChips: committedCc.nextChips,
      ccInput: committedCc.invalidTokens.join(", "),
      bccChips: committedBcc.nextChips,
      bccInput: committedBcc.invalidTokens.join(", "),
    });

    const invalidAll = [
      ...committedTo.invalidTokens,
      ...committedCc.invalidTokens,
      ...committedBcc.invalidTokens,
    ];
    if (invalidAll.length > 0) {
      setStatusBanner({
        type: "error",
        text: `Invalid recipient email address: ${invalidAll[0]}. Please fix or remove it before sending.`,
      });
      return;
    }

    if (committedTo.nextChips.length === 0) {
      setStatusBanner({ type: "error", text: "Please enter at least one valid recipient email address in To." });
      return;
    }
    if (!targetTab.subject.trim()) {
      setStatusBanner({ type: "error", text: "Email subject is required." });
      return;
    }

    const tabMailbox = mailboxes.find((m) => m.id === (targetTab.mailboxId || activeMailbox?.id)) || activeMailbox;
    if (!tabMailbox?.id || tabMailbox?.connection_status !== "Connected") {
      setStatusBanner({
        type: "error",
        text: "No connected Zoho Mail account selected. Connect a Zoho OAuth mailbox in aAdmin → Mail Accounts.",
      });
      return;
    }

    if (targetTab.attachments.some((a) => a.uploadStatus === "uploading")) {
      setStatusBanner({ type: "error", text: "Please wait for attachments to finish uploading before sending." });
      return;
    }
    if (targetTab.attachments.some((a) => a.uploadStatus === "error")) {
      setStatusBanner({ type: "error", text: "Retry or remove failed attachment(s) before sending." });
      return;
    }
    const totalBytes = targetTab.attachments.reduce((s, a) => s + a.sizeBytes, 0);
    if (totalBytes > 15 * 1024 * 1024) {
      setStatusBanner({
        type: "error",
        text: "Total attachment size exceeds the 15 MB email limit.",
      });
      return;
    }

    const currentBodyHtml =
      tid === activeComposeTabIdRef.current ? editor.getHTML() : targetTab.bodyHtml;
    const finalHtml = buildFinalEmailHtml(targetTab, currentBodyHtml);
    if (/\[REDACTED_[A-Z_]+\]|AVEN_PROT_\d+/i.test(finalHtml + " " + targetTab.subject)) {
      setStatusBanner({
        type: "error",
        text: "Send blocked: Unresolved redaction placeholders detected. Please restore actual values first.",
      });
      return;
    }

    updateComposeTab(tid, { sending: true, bodyHtml: currentBodyHtml });
    try {
      const budgetResult = await ensureAttachmentsWithinJsonBudget(tid, finalHtml, targetTab.attachments);
      if (!budgetResult.ok) {
        updateComposeTab(tid, { sending: false });
        setStatusBanner({
          type: "error",
          text: "Combined email body and attachments exceed the upload payload limit. Remove or shrink inline images/attachments and retry.",
        });
        return;
      }
      const sendAttachments = budgetResult.attachments;
      const res = await fetch("/api/mail/messages", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          mailboxId: tabMailbox.id,
          mode: targetTab.composeMode,
          originalMessageId: targetTab.replyMeta.originalMessageId,
          inReplyTo: targetTab.replyMeta.inReplyTo,
          quotation_no: targetTab.documentType === "General" ? null : targetTab.selectedQuoteNo || null,
          document_type: targetTab.documentType,
          to: committedTo.nextChips,
          cc: committedCc.nextChips.join(", "),
          bcc: committedBcc.nextChips.join(", "),
          subject: targetTab.subject,
          body_html: finalHtml,
          attachments: sendAttachments.map((a) =>
            a.storageRefId
              ? {
                  filename: a.filename,
                  contentType: a.contentType,
                  sizeBytes: a.sizeBytes,
                  storageRefId: a.storageRefId,
                }
              : {
                  filename: a.filename,
                  contentType: a.contentType,
                  base64: a.base64,
                }
          ),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        updateComposeTab(tid, { sending: false });
        setStatusBanner({ type: "error", text: data.error || "Email delivery failed." });
        return;
      }

      // If this compose tab originated from a saved ERP draft, clear that draft now that send succeeded
      if (targetTab.draftId) {
        draftVersion.current += 1;
        const sentDraftId = targetTab.draftId;
        setDrafts((prev) => prev.filter((d) => String(d.id) !== sentDraftId));
        const removed = await fetch(`/api/mail/drafts?id=${encodeURIComponent(sentDraftId)}&deleteRemote=1`, {
          method: "DELETE",
          headers: getAuthHeaders(),
        }).catch(() => null);
        if (!removed?.ok) notify.info("Email sent. The saved ERP draft could not be cleared.");
      } else if (targetTab.providerDraftId && (targetTab.mailboxId || activeMailbox?.id)) {
        const mbxId = String(targetTab.mailboxId || activeMailbox?.id);
        await fetch(
          `/api/mail/drafts?deleteRemote=1&mailboxId=${encodeURIComponent(mbxId)}&providerDraftId=${encodeURIComponent(targetTab.providerDraftId)}`,
          { method: "DELETE", headers: getAuthHeaders() }
        ).catch(() => null);
      }

      // Remove ONLY the successfully sent compose tab and leave all other open tabs intact
      const liveTabs = composeTabsRef.current;
      const idx = liveTabs.findIndex((t) => t.tabId === tid);
      const remaining = liveTabs.filter((t) => t.tabId !== tid);
      setComposeTabs((prev) => prev.filter((t) => t.tabId !== tid));

      if (activeComposeTabIdRef.current === tid) {
        if (remaining.length > 0) {
          const nextFocus = remaining[Math.max(0, idx - 1)] || remaining[0];
          activeComposeTabIdRef.current = nextFocus.tabId;
          setActiveComposeTabId(nextFocus.tabId);
          setEditorHtmlSilently(nextFocus.bodyHtml);
        } else {
          activeComposeTabIdRef.current = null;
          setActiveComposeTabId(null);
          setEditorHtmlSilently(DEFAULT_COMPOSE_BODY);
          setActiveTab("inbox");
        }
      }

      setStatusBanner(null);
      notify.success("Email sent successfully.");
      void fetchMailData();
      if (activeMailbox?.id) void loadFolders(activeMailbox.id, true);
      setRefreshNonce((n) => n + 1);
    } catch {
      updateComposeTab(tid, { sending: false });
      setStatusBanner({ type: "error", text: "Network error while sending email." });
    }
  }

  async function handleSaveDraft(explicitTabId?: string) {
    const tid = explicitTabId || activeComposeTabIdRef.current;
    if (!canSend || !editor || !tid) return;
    const targetTab = composeTabs.find((t) => t.tabId === tid);
    if (!targetTab || targetTab.savingDraft || targetTab.sending) return;
    setStatusBanner(null);

    const committedTo = commitRecipientText(targetTab.toChips, targetTab.toInput);
    const committedCc = commitRecipientText(targetTab.ccChips, targetTab.ccInput);
    const committedBcc = commitRecipientText(targetTab.bccChips, targetTab.bccInput);

    updateComposeTab(tid, {
      toChips: committedTo.nextChips,
      toInput: committedTo.invalidTokens.join(", "),
      ccChips: committedCc.nextChips,
      ccInput: committedCc.invalidTokens.join(", "),
      bccChips: committedBcc.nextChips,
      bccInput: committedBcc.invalidTokens.join(", "),
    });

    const currentHtml = tid === activeComposeTabIdRef.current ? editor.getHTML() : targetTab.bodyHtml;
    const plainBody = stripHtmlToText(currentHtml).trim();
    const allTo = committedTo.nextChips.join(", ");
    const cleanCc = committedCc.nextChips.join(", ");
    const cleanBcc = committedBcc.nextChips.join(", ");
    if (!allTo && !cleanCc && !cleanBcc && !targetTab.subject.trim() && !plainBody && targetTab.attachments.length === 0) {
      setStatusBanner({
        type: "error",
        text: "Enter a recipient, subject, message, or attachment before saving a draft.",
      });
      return;
    }

    // Keep the editor and any in-flight retries intact. Save a reminder, never a
    // fake uploaded attachment, for every file that could not be persisted.
    const ready = targetTab.attachments.filter((a) =>
      a.uploadStatus !== "uploading" && a.uploadStatus !== "error" && (a.storageRefId || a.base64)
    );
    updateComposeTab(tid, { savingDraft: true, bodyHtml: currentHtml });
    try {
      const draftBudget = await ensureAttachmentsWithinJsonBudget(tid, currentHtml, ready);
      const persisted = draftBudget.attachments.filter((a) =>
        a.storageRefId || (draftBudget.ok && a.base64)
      );
      const missing = targetTab.attachments.filter((a) =>
        !persisted.some((saved) => saved.filename === a.filename)
      );
      const attachmentPayload = [
        ...persisted.map((a) => ({
          name: a.filename,
          mimeType: a.contentType,
          size: a.sizeBytes,
          filename: a.filename,
          contentType: a.contentType,
          sizeBytes: a.sizeBytes,
          ...(a.storageRefId ? { storageRefId: a.storageRefId } : { base64: a.base64 }),
        })),
        ...missing.map((a) => ({ filename: a.filename, needsReattach: true })),
      ];
      const res = await fetch("/api/mail/drafts", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          id: targetTab.draftId || undefined,
          provider_draft_id: targetTab.providerDraftId || null,
          expected_updated_at: targetTab.draftUpdatedAt || null,
          sync_to_zoho: Boolean((targetTab.mailboxId || activeMailbox?.id) && activeMailbox?.connection_status === "Connected"),
          mailbox_id: targetTab.mailboxId || activeMailbox?.id || null,
          quotation_no: targetTab.selectedQuoteNo || null,
          document_type: targetTab.documentType,
          to_emails: allTo,
          cc_emails: cleanCc,
          bcc_emails: cleanBcc,
          subject: targetTab.subject,
          body_html: currentHtml,
          attachments: attachmentPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.id) {
        const savedId = String(data.id);
        const savedProviderDraftId = data.provider_draft_id ? String(data.provider_draft_id) : targetTab.providerDraftId || null;
        const savedUpdatedAt = data.updated_at ? String(data.updated_at) : new Date().toISOString();
        draftVersion.current += 1;
        updateComposeTab(tid, (latest) => ({
          ...latest,
          draftId: savedId,
          providerDraftId: savedProviderDraftId,
          draftUpdatedAt: savedUpdatedAt,
          savingDraft: false,
          bodyDirty: latest.bodyHtml !== currentHtml || missing.length > 0,
        }));
        const savedDraftItem = {
          id: savedId,
          mailbox_id: targetTab.mailboxId || activeMailbox?.id || null,
          provider_draft_id: savedProviderDraftId,
          quotation_no: targetTab.selectedQuoteNo || null,
          document_type: targetTab.documentType,
          to_emails: allTo,
          cc_emails: cleanCc,
          bcc_emails: cleanBcc,
          subject: targetTab.subject,
          body_html: currentHtml,
          attachments: attachmentPayload,
          updated_at: savedUpdatedAt,
        } as unknown as EmailDraft;
        setDrafts((prev) => {
          const exists = prev.some((d) => String(d.id) === savedId);
          return exists
            ? prev.map((d) => (String(d.id) === savedId ? { ...d, ...savedDraftItem } : d))
            : [savedDraftItem, ...prev];
        });
        if (data.zohoSynced) {
          void loadZohoDrafts(false);
          notify.success(
            missing.length
              ? `Draft saved & synced (without ${missing.length} pending file(s)).`
              : "Draft saved & synced to Zoho."
          );
        } else if (data.zohoSyncError) {
          notify.info(`Draft saved locally in ERP. Zoho sync pending: ${data.zohoSyncError}`);
        } else if (missing.length) {
          notify.info(`Draft saved without ${missing.length} file(s). Finish or retry uploads and save again.`);
        } else {
          notify.success("Draft saved.");
        }
      } else {
        updateComposeTab(tid, { savingDraft: false });
        setStatusBanner({
          type: "error",
          text: res.status === 409
            ? (data?.error || "Draft was modified elsewhere. Refresh Drafts before overwriting.")
            : (data?.error || `Draft not saved (HTTP ${res.status}). Keep this tab open and retry.`),
        });
      }
    } catch {
      updateComposeTab(tid, { savingDraft: false });
      setStatusBanner({ type: "error", text: "Failed to save email draft." });
    }
  }

  function handleDiscardDraft() {
    const tid = activeComposeTabIdRef.current;
    if (!tid) return;
    if (!window.confirm("Discard current draft and close this compose tab?")) return;
    closeComposeTab(tid, true);
  }

  async function handleAiAssist(
    mode:
      | "professional"
      | "grammar"
      | "improve"
      | "formal"
      | "concise"
      | "polite"
      | "clear"
      | "followup"
      | "marathi_en"
      | "hindi_en"
  ) {
    if (!canUseAi || !editor || aiLoading) return;
    setAiMenuOpen(false);
    setLastAiMode(mode);

    const { from, to, empty } = editor.state.selection;
    const selectedText = !empty ? editor.state.doc.textBetween(from, to, "\n").trim() : "";
    const originalHtml = editor.getHTML();

    // Separate editable reply from any quoted original-message thread so quoted history is never sent or overwritten
    const quotedMatch = originalHtml.match(/(<div[^>]*data-aven-quoted="1"[^>]*>[\s\S]*$|<blockquote[\s\S]*$|<hr[^>]*>\s*<p[^>]*>[\s\S]*<strong>From:<\/strong>[\s\S]*$)/i);
    const editableHtml = quotedMatch ? originalHtml.slice(0, quotedMatch.index) : originalHtml;
    const quotedHtmlSuffix = quotedMatch ? originalHtml.slice(quotedMatch.index) : "";

    const originalText = selectedText || stripHtmlToText(editableHtml);
    if (!originalText && mode !== "followup") {
      setStatusBanner({ type: "error", text: "Please enter draft text before running AI Polish." });
      return;
    }

    aiAbortRef.current?.abort();
    const ctrl = new AbortController();
    aiAbortRef.current = ctrl;
    const reqSeq = ++aiReqSeqRef.current;
    const startEditVersion = editVersionRef.current;

    setAiLoading(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/ai/email-assist", {
        method: "POST",
        headers: getAuthHeaders(),
        signal: ctrl.signal,
        body: JSON.stringify({ mode, text: originalText, subject: activeComposeTab?.subject || "" }),
      });
      const data = await res.json().catch(() => ({}));
      if (ctrl.signal.aborted || reqSeq !== aiReqSeqRef.current) return;

      if (!res.ok) {
        setStatusBanner({ type: "error", text: data?.error || "AI Polish failed." });
        return;
      }

      // Prevent stale response from silently overwriting newer user typing
      if (editVersionRef.current !== startEditVersion) {
        setAiDiff({
          originalHtml,
          originalText,
          improvedText: data.improvedText,
          providerUsed: data.providerUsed,
          mode,
          selectionFrom: selectedText ? from : undefined,
          selectionTo: selectedText ? to : undefined,
        });
        notify.info("Draft changed while AI was running — review suggestion below.");
        return;
      }

      const improved = String(data.improvedText || "").trim();
      if (!improved || data.unchanged || improved === originalText.trim()) {
        notify.info("No changes needed — your draft already looks good.");
        return;
      }

      setLastPreAiHtml(originalHtml);
      setAiDiff(null);
      if (selectedText) {
        editor
          .chain()
          .focus()
          .insertContentAt({ from, to }, improved)
          .run();
      } else {
        const paragraphs = improved
          .split(/\n{2,}/)
          .map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`)
          .join("");
        editor.commands.setContent(`${paragraphs}${quotedHtmlSuffix}`);
      }
      updateActiveTab({ bodyDirty: true });
      const providerLabel =
        data.providerUsed === "gemini_free"
          ? "Gemini"
          : data.providerUsed === "languagetool"
          ? "LanguageTool"
          : "Local B2B Engine";
      notify.success(`Email polished (${providerLabel}).`);
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setStatusBanner({ type: "error", text: "AI Polish request failed. Original text preserved." });
      }
    } finally {
      if (reqSeq === aiReqSeqRef.current) {
        setAiLoading(false);
      }
    }
  }

  function acceptAiSuggestion() {
    if (!aiDiff || !editor) return;
    setLastPreAiHtml(aiDiff.originalHtml);
    if (typeof aiDiff.selectionFrom === "number" && typeof aiDiff.selectionTo === "number") {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: aiDiff.selectionFrom, to: aiDiff.selectionTo }, aiDiff.improvedText)
        .run();
    } else {
      const paragraphs = aiDiff.improvedText
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`)
        .join("");
      editor.commands.setContent(paragraphs);
    }
    setAiDiff(null);
  }

  function undoLastAiChange() {
    if (!lastPreAiHtml || !editor) return;
    editor.commands.setContent(lastPreAiHtml);
    setLastPreAiHtml(null);
  }

  async function saveTemplate() {
    if (!editingTpl || !canManageTemplates) return;
    const res = await fetch("/api/mail/templates", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(editingTpl),
    });
    if (res.ok) {
      setEditingTpl(null);
      await fetchMailData();
    }
  }

  async function deleteTemplate(id: string) {
    const res = await fetch(`/api/mail/templates?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    if (res.ok) await fetchMailData();
  }

  async function saveSignature() {
    if (!editingSig || !canManageSignatures) return;
    const res = await fetch("/api/mail/signatures", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(editingSig),
    });
    if (res.ok) {
      setEditingSig(null);
      await fetchMailData();
    } else {
      const err = await res.json().catch(() => ({}));
      setStatusBanner({ type: "error", text: err.error || "Failed to save signature." });
    }
  }

  async function handleSignatureLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editingSig) return;
    const fd = new FormData();
    fd.append("file", file);
    const hdrs = getAuthHeaders();
    delete (hdrs as any)["Content-Type"];
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: hdrs,
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.url) {
      const currentHtml = editingSig.html_content || "";
      const updatedHtml = currentHtml.includes("<img")
        ? currentHtml.replace(/src="[^"]*"/, `src="${data.url}"`)
        : `${currentHtml}<br/><img src="${data.url}" alt="Company Logo" style="height:46px;width:auto;" />`;
      setEditingSig({ ...editingSig, logo_url: data.url, html_content: updatedHtml });
    } else {
      setStatusBanner({ type: "error", text: data?.error || "Signature logo upload failed." });
    }
    e.target.value = "";
  }

  const cardCls = isDark
    ? "bg-[#1B2026] border border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]";
  const inputCls = isDark
    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder-[#AAB5C1]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D]";

  const shortMbx = activeMailbox?.email_address
    ? String(activeMailbox.email_address).split("@")[0]
    : "mail";
  const shortMbxTitle = shortMbx.charAt(0).toUpperCase() + shortMbx.slice(1);
  const isDraftsFolderObj = (f: any) => {
    const k = String(f?.folderType || f?.folderName || "").toLowerCase().trim();
    return k === "drafts" || k === "draft";
  };
  const isSentFolderObj = (f: any) => {
    const k = String(f?.folderType || f?.folderName || "").toLowerCase().trim();
    return k === "sent" || k === "sent mail" || k === "sent items";
  };
  const isTemplatesFolderObj = (f: any) => {
    const k = String(f?.folderType || f?.folderName || "").toLowerCase().trim();
    return k === "templates" || k === "template";
  };

  const zohoDraftsFolderObj = folders.find(isDraftsFolderObj) || null;
  const zohoSentFolderObj = folders.find(isSentFolderObj) || null;
  const visiblePrimaryFolders = folders.filter((f) => !isTemplatesFolderObj(f));

  const loadZohoDrafts = useCallback(async (forceSync = false) => {
    if (!activeMailbox?.id || activeMailbox?.connection_status !== "Connected" || !zohoDraftsFolderObj?.folderId) {
      setZohoDrafts([]);
      setZohoDraftsError(null);
      return;
    }
    setZohoDraftsLoading(true);
    setZohoDraftsError(null);
    try {
      const url = `/api/mail/messages?mailboxId=${encodeURIComponent(activeMailbox.id)}&folderId=${encodeURIComponent(zohoDraftsFolderObj.folderId)}${forceSync ? "&refresh=1" : ""}`;
      const res = await fetch(url, { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setZohoDraftsError(data?.error || `Zoho drafts sync failed (HTTP ${res.status}).`);
        return;
      }
      setZohoDrafts(Array.isArray(data?.messages) ? data.messages : []);
    } catch {
      setZohoDraftsError("Could not reach Zoho to sync drafts.");
    } finally {
      setZohoDraftsLoading(false);
    }
  }, [activeMailbox?.id, activeMailbox?.connection_status, zohoDraftsFolderObj?.folderId]);

  useEffect(() => {
    if (activeTab === "drafts") {
      void loadZohoDrafts(false);
    }
  }, [activeTab, loadZohoDrafts, refreshNonce]);

  // Deduplicate Zoho drafts against ERP drafts strictly by verified provider_draft_id (never subject alone)
  const erpProviderDraftIds = new Set(
    drafts.map((d) => String(d.provider_draft_id || "").trim().toLowerCase()).filter(Boolean)
  );
  const uniqueZohoDrafts = zohoDrafts.filter((z) => {
    const zid = String(z?.messageId || "").trim().toLowerCase();
    return zid && !erpProviderDraftIds.has(zid);
  });
  const unifiedDraftsCount = drafts.length + uniqueZohoDrafts.length;

  // Defensive deduplication for Templates (preserving all 14 ERP templates)
  const uniqueTemplates = (() => {
    const seen = new Set<string>();
    const out: EmailTemplate[] = [];
    for (const t of templates) {
      const tid = String(t?.id || "").trim();
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      out.push(t);
    }
    return out;
  })();

  const activeFolderObj = folders.find((f) => f.folderId === activeFolderId);
  const currentLocationLabel =
    activeTab === "inbox"
      ? clientMode
        ? "Client Emails"
        : activeFolderObj?.folderName || "Inbox"
      : activeTab === "compose"
      ? "Compose"
      : activeTab === "drafts"
      ? "Drafts"
      : activeTab === "history"
      ? "Sent"
      : activeTab === "templates"
      ? "Templates"
      : activeTab === "campaigns"
      ? "aMail Campaigns"
      : "Signatures";

  const handleOpenBlankCompose = () => {
    openNewComposeTab({
      composeMode: "new",
      replyMeta: {},
      selectedQuoteNo: "",
      documentType: "General",
      bodyDirty: false,
    });
  };

  const localRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const handleRefreshAll = async () => {
    if (localRefreshInFlightRef.current) return localRefreshInFlightRef.current;
    const run = (async () => {
      await fetchMailData();
      if (activeMailbox?.id) await loadFolders(activeMailbox.id, true);
      setRefreshNonce((n) => n + 1);
    })().finally(() => {
      localRefreshInFlightRef.current = null;
    });
    localRefreshInFlightRef.current = run;
    return run;
  };

  return (
    <div
      className={`${
        fullscreen
          ? `fixed inset-0 z-50 overflow-y-auto px-[10px] py-2 sm:p-3 ${isDark ? "bg-[#111418] text-[#F1F3F5]" : "bg-[#D2D6DC] text-[#17191C]"}`
          : "px-[10px] py-2 pb-24 sm:px-3 sm:py-2.5 sm:pb-24 lg:p-3 lg:pb-3 max-w-[1600px] mx-auto w-full min-w-0 lg:flex-1 lg:min-h-0 lg:overflow-hidden"
      } space-y-2 flex flex-col`}
    >
      {/* UNIFIED COMPACT MAIL HEADER (Desktop & Mobile — zero duplicate controls) */}
      <div className={`${cardCls} rounded-[8px] px-2.5 sm:px-3 py-1.5 space-y-1.5 relative z-20`}>
        <div className="flex items-center justify-between gap-2 min-w-0">
          {/* Left: Sidebar Toggle + Title + Single Desktop Mailbox Dropdown */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className={`lg:hidden p-1.5 rounded-lg border cursor-pointer shrink-0 ${
                isDark ? "border-[#363636] hover:bg-[#181818]" : "border-[#DADADA] hover:bg-[#F5F5F5]"
              }`}
              aria-label="Open Mail Menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMailSidebarCollapsed((c) => !c)}
              className={`hidden lg:inline-flex p-1.5 rounded-lg border cursor-pointer shrink-0 ${
                isDark ? "border-[#363636] hover:bg-[#181818]" : "border-[#DADADA] hover:bg-[#F5F5F5]"
              }`}
              aria-label={mailSidebarCollapsed ? "Expand Mail Sidebar" : "Collapse Mail Sidebar"}
              title={mailSidebarCollapsed ? "Expand Mail Sidebar" : "Collapse Mail Sidebar"}
            >
              {mailSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <div className="hidden lg:flex items-center gap-2 shrink-0">
              <Mail className={`w-4 h-4 ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`} />
              <span className="text-[15px] leading-[22px] font-semibold">aMail</span>
            </div>

            {/* Mobile compact active mailbox + full email / folder */}
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              title={activeMailbox?.email_address || shortMbxTitle}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  activeMailbox?.connection_status === "Connected" ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] leading-[18px] font-medium truncate">{shortMbxTitle}</span>
                  <span className="text-[11px] leading-[16px] text-zinc-500 dark:text-zinc-400 shrink-0">&bull; {currentLocationLabel}</span>
                </div>
                {activeMailbox?.email_address && (
                  <div className="text-[11px] leading-[14px] text-zinc-500 dark:text-zinc-400 truncate">
                    {activeMailbox.email_address}
                  </div>
                )}
              </div>
            </button>

            {/* Desktop Mailbox Control: dropdown for Admin or multi-mailbox users; static badge for single-mailbox non-Admin */}
            {mailboxes.length > 0 && (
              <div className="hidden lg:flex items-center gap-1.5 ml-1">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    activeMailbox?.connection_status === "Connected" ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                  title={activeMailbox?.connection_status || "Status"}
                />
                {isAdminUser || mailboxes.length > 1 ? (
                  <select
                    aria-label="Select Authorized Mailbox"
                    value={activeMailbox?.id || ""}
                    onChange={(e) => {
                      if (composeTabs.some((t) => isComposeTabDirty(t)) && !window.confirm("Switch mailbox? Unsaved compose changes will remain.")) return;
                      const found = mailboxes.find((m) => m.id === e.target.value);
                      if (found) setActiveMailbox(found);
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${inputCls}`}
                  >
                    {mailboxes.map((m) => {
                      const s = String(m.email_address || "").split("@")[0];
                      const lbl = s.charAt(0).toUpperCase() + s.slice(1);
                      return (
                        <option key={m.id} value={m.id}>
                          {lbl} — {m.email_address}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <span
                    data-testid="mail-single-mailbox-badge"
                    className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${inputCls}`}
                  >
                    {shortMbxTitle} — {activeMailbox?.email_address}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right: Search + Refresh (Desktop) + More */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden lg:block relative w-56 xl:w-64">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activeTab !== "inbox") setActiveTab("inbox");
                }}
                placeholder="Search sender, subject, or message..."
                title="Search emails in the active folder"
                className={`w-full pl-8 pr-7 py-1 rounded-lg border text-xs ${inputCls}`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                  aria-label="Clear search"
                  title="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setMobileSearchOpen((v) => !v);
                if (activeTab !== "inbox") setActiveTab("inbox");
              }}
              className={`lg:hidden p-1.5 rounded-lg border cursor-pointer ${
                mobileSearchOpen
                  ? "border-amber-500 text-[#52525B] dark:text-[#A1A1AA]"
                  : isDark
                  ? "border-zinc-700 hover:bg-zinc-800"
                  : "border-slate-300 hover:bg-slate-100"
              }`}
              aria-label="Search Mail"
              title="Search emails"
            >
              <Search className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={loading || loadingFolders}
              className={`hidden lg:inline-flex p-1.5 rounded-lg border cursor-pointer ${
                isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-slate-300 hover:bg-slate-100"
              }`}
              title="Sync & refresh Zoho folders and messages"
              aria-label="Refresh Mail"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || loadingFolders ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setMailHelpOpen(true)}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-slate-300 hover:bg-slate-100"
              }`}
              title="aMail Quick Help & Tips"
              aria-label="aMail Quick Help"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                isDark ? "border-zinc-700 hover:bg-zinc-800" : "border-slate-300 hover:bg-slate-100"
              }`}
              aria-label="More actions"
              title="More actions"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Mobile inline search row */}
        {mobileSearchOpen && (
          <div className="lg:hidden relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (activeTab !== "inbox") setActiveTab("inbox");
              }}
              placeholder="Search sender, subject, content..."
              className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
            />
          </div>
        )}

        {/* Shared More Actions Menu */}
        {mobileMoreOpen && (
          <div
            className={`absolute right-2 top-full mt-1 w-48 z-40 rounded-xl border shadow-xl p-1.5 space-y-1 text-xs ${
              isDark ? "bg-zinc-950 border-zinc-700 text-zinc-100" : "bg-white border-slate-200 text-zinc-900"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                handleRefreshAll();
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh Mail
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                setFullscreen((f) => !f);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 flex items-center gap-2 cursor-pointer"
            >
              {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {fullscreen ? "Exit Fullscreen" : "Fullscreen"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                handleResetMailLayout();
              }}
              className="hidden lg:flex w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Layout
            </button>
            {canManageMailAccounts && onOpenAdminSettings && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  onOpenAdminSettings();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 flex items-center gap-2 cursor-pointer text-[#52525B] dark:text-[#A1A1AA]"
              >
                <Settings className="w-3.5 h-3.5" /> Manage Mail Accounts
              </button>
            )}
          </div>
        )}
      </div>

      {/* MOBILE UNIFIED HAMBURGER DRAWER (<lg) — Fixed Header + Scrollable Body + Swipe Close */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="aMail navigation"
        >
          <div
            ref={mailScrimRef}
            className="fixed inset-0 bg-black/15 transition-opacity duration-200"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div
            ref={mailDrawerRef}
            data-testid="amail-mobile-drawer"
            onTouchStart={(e) => {
              if (e.touches.length !== 1) return;
              const t = e.touches[0];
              mailSwipeRef.current = { startX: t.clientX, startY: t.clientY, startTime: Date.now(), locked: null };
            }}
            onTouchMove={(e) => {
              const s = mailSwipeRef.current;
              if (e.touches.length !== 1) return;
              const t = e.touches[0];
              const dx = t.clientX - s.startX;
              const dy = t.clientY - s.startY;
              if (!s.locked) {
                if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
                  s.locked = "v";
                  return;
                }
                if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.4) s.locked = "h";
              }
              if (s.locked === "h") {
                const next = Math.min(0, dx);
                mailDragXRef.current = next;
                if (mailDrawerRef.current) {
                  mailDrawerRef.current.style.transition = "none";
                  mailDrawerRef.current.style.transform = `translate3d(${next}px, 0, 0)`;
                }
                if (mailScrimRef.current) {
                  mailScrimRef.current.style.opacity = String(Math.max(0.05, 1 + next / 300));
                }
              }
            }}
            onTouchEnd={() => {
              const s = mailSwipeRef.current;
              const cur = mailDragXRef.current;
              if (mailDrawerRef.current) {
                mailDrawerRef.current.style.transition = "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)";
                mailDrawerRef.current.style.transform = "translate3d(0, 0, 0)";
              }
              if (mailScrimRef.current) {
                mailScrimRef.current.style.opacity = "1";
              }
              if (cur !== null) {
                const dt = Math.max(1, Date.now() - s.startTime);
                const vel = cur / dt;
                if (cur < -72 || vel < -0.35) setMobileDrawerOpen(false);
              }
              mailSwipeRef.current.locked = null;
              mailDragXRef.current = null;
            }}
            style={{ transform: "translate3d(0, 0, 0)" }}
            className={`relative z-10 w-[80vw] max-w-[300px] h-full rounded-r-[24px] border-r flex flex-col overflow-hidden shadow-[12px_0_32px_rgba(0,0,0,0.22)] will-change-transform aven-slide-in-left ${
              isDark ? "aven-glass-drawer-dark" : "aven-glass-drawer-light"
            }`}
          >
            {/* Fixed Minimal Glass Header (Never Scrolls Out of View) */}
            <div
              data-testid="amail-mobile-drawer-header"
              className="shrink-0 flex items-center justify-between px-4 pt-3.5 pb-1.5"
            >
              <span className="text-[17px] leading-[22px] font-semibold flex items-center gap-2">
                <Mail className="w-4 h-4 shrink-0" />
                <span>aMail</span>
              </span>
              <button
                type="button"
                data-testid="amail-mobile-drawer-close"
                onClick={() => setMobileDrawerOpen(false)}
                className={`min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-[6px] transition-colors cursor-pointer ${
                  isDark
                    ? "text-[#080808]/75 hover:text-[#080808] hover:bg-black/[0.08]"
                    : "text-[#FFFFFF]/80 hover:text-[#FFFFFF] hover:bg-white/[0.12]"
                }`}
                aria-label="Close Mail Menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Independently Scrollable Drawer Body */}
            <div
              data-testid="amail-mobile-drawer-body"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 pb-[calc(20px+env(safe-area-inset-bottom,0px))] space-y-4"
            >
              {/* Responsive Mobile Mailbox Selector (Full Email Visible, Zero Clipping) */}
              {mailboxes.length > 0 && (
                <div
                  className={`p-2.5 rounded-[12px] space-y-2 ${
                    isDark ? "bg-black/[0.05]" : "bg-white/[0.08]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] leading-[16px] font-medium uppercase tracking-wider ${
                        isDark ? "text-[#080808]/60" : "text-[#FFFFFF]/65"
                      }`}
                    >
                      Mailbox
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] leading-[16px] font-medium ${
                        activeMailbox?.connection_status === "Connected"
                          ? isDark
                            ? "text-emerald-700"
                            : "text-emerald-300"
                          : isDark
                          ? "text-[#080808]/70"
                          : "text-[#FFFFFF]/70"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          activeMailbox?.connection_status === "Connected" ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                      />
                      {activeMailbox?.connection_status || "Pending"}
                    </span>
                  </div>

                  {activeMailbox && (
                    <div className="min-w-0">
                      <div className="text-[13px] leading-[18px] font-medium truncate">
                        {shortMbxTitle}
                      </div>
                      <div
                        data-testid="amail-mobile-active-email"
                        className={`text-[12px] leading-[18px] break-all ${
                          isDark ? "text-[#080808]/65" : "text-[#FFFFFF]/70"
                        }`}
                      >
                        {activeMailbox.email_address}
                      </div>
                    </div>
                  )}

                  {(isAdminUser || mailboxes.length > 1) && (
                    <select
                      aria-label="Mobile Select Mailbox"
                      value={activeMailbox?.id || ""}
                      onChange={(e) => {
                        if (composeTabs.some((t) => isComposeTabDirty(t)) && !window.confirm("Switch mailbox? Unsaved compose changes will remain.")) return;
                        const found = mailboxes.find((m) => m.id === e.target.value);
                        if (found) {
                          setActiveMailbox(found);
                          setClientMode(false);
                          setActiveTab("inbox");
                          setMobileDrawerOpen(false);
                        }
                      }}
                      className={`w-full min-w-0 min-h-[42px] px-2.5 py-2 rounded-[8px] border text-[16px] md:text-[13px] font-normal ${
                        isDark
                          ? "bg-white/90 border-black/15 text-[#080808]"
                          : "bg-[#141417]/90 border-white/20 text-[#FFFFFF]"
                      }`}
                    >
                      {mailboxes.map((m) => {
                        const s = String(m.email_address || "").split("@")[0];
                        const lbl = s.charAt(0).toUpperCase() + s.slice(1);
                        return (
                          <option key={m.id} value={m.id}>
                            {lbl} ({m.email_address})
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleOpenBlankCompose}
                className={`w-full min-h-[42px] py-2 rounded-[10px] text-[13px] leading-[20px] font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  isDark
                    ? "bg-[#080808] hover:bg-[#1E1E1E] text-[#FFFFFF]"
                    : "bg-[#FFFFFF] hover:bg-[#EAEAEA] text-[#080808]"
                }`}
              >
                <Send className="w-4 h-4" /> Compose
              </button>

              {/* Individual Zoho Provider Folders */}
              <div className="space-y-1">
                <div
                  className={`text-[11px] leading-[16px] font-medium uppercase tracking-wider px-1 pb-1 ${
                    isDark ? "text-[#080808]/55" : "text-[#FFFFFF]/55"
                  }`}
                >
                  Mail Folders
                </div>
                {loadingFolders && folders.length === 0 ? (
                  <div className="space-y-1.5 px-1 py-1" data-testid="mail-folders-loading-mobile">
                    <div className={`text-[11px] px-1 ${isDark ? "text-[#080808]/65" : "text-[#FFFFFF]/65"}`}>Syncing folders...</div>
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className={`h-8 rounded-[8px] animate-pulse ${isDark ? "bg-black/[0.08]" : "bg-white/[0.10]"}`} />
                    ))}
                  </div>
                ) : folders.length === 0 ? (
                  <div className="px-2 py-2 space-y-1.5">
                    <div className={`text-[12px] ${isDark ? "text-[#080808]/70" : "text-[#FFFFFF]/70"}`}>
                      {mailboxes.length === 0
                        ? "No mailbox assigned."
                        : activeMailbox?.connection_status === "Connected"
                        ? "Folders temporarily unavailable."
                        : "Mailbox not connected."}
                    </div>
                    {activeMailbox?.id && activeMailbox?.connection_status === "Connected" && (
                      <button
                        type="button"
                        onClick={() => loadFolders(activeMailbox.id, true)}
                        className="text-[11px] font-semibold underline cursor-pointer"
                      >
                        Retry folder sync
                      </button>
                    )}
                  </div>
                ) : (
                  visiblePrimaryFolders.map((f) => {
                    const Icon = getZohoFolderIcon(f);
                    const isDrafts = isDraftsFolderObj(f);
                    const isAct = isDrafts
                      ? activeTab === "drafts"
                      : activeTab === "inbox" && !clientMode && activeFolderId === f.folderId;
                    const badgeCount = isDrafts ? unifiedDraftsCount : f.unreadCount;
                    return (
                      <button
                        key={f.folderId}
                        type="button"
                        onClick={() => {
                          setClientMode(false);
                          if (isDrafts) {
                            setActiveFolderId(f.folderId);
                            setActiveTab("drafts");
                          } else {
                            setActiveFolderId(f.folderId);
                            setActiveTab("inbox");
                          }
                          setMobileDrawerOpen(false);
                        }}
                        className={`w-full min-h-[40px] px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium flex items-center justify-between gap-2 cursor-pointer ${
                          isAct
                            ? isDark
                              ? "bg-[#080808] text-[#FFFFFF]"
                              : "bg-[#FFFFFF] text-[#080808]"
                            : isDark
                            ? "text-[#080808]/80 hover:bg-black/[0.06]"
                            : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{f.folderName}</span>
                        </span>
                        {badgeCount > 0 && (
                          <span
                            className={`text-[11px] leading-[16px] px-1.5 py-0.5 rounded-full font-medium tabular-nums ${
                              isAct
                                ? isDark
                                  ? "bg-[#FFFFFF] text-[#080808]"
                                  : "bg-[#080808] text-[#FFFFFF]"
                                : isDark
                                ? "bg-black/[0.08] text-[#080808]"
                                : "bg-white/[0.14] text-[#FFFFFF]"
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
                {/* Always keep exactly one Sent, Drafts, and Templates entry accessible even when Zoho is disconnected */}
                {!zohoSentFolderObj && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientMode(false);
                      setActiveTab("history");
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium flex items-center justify-between gap-2 cursor-pointer ${
                      activeTab === "history"
                        ? isDark ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"
                        : isDark ? "text-[#080808]/80 hover:bg-black/[0.06]" : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span className="truncate">Sent</span>
                    </span>
                    {history.length > 0 && (
                      <span className={`text-[11px] leading-[16px] px-1.5 py-0.5 rounded-full font-medium tabular-nums ${isDark ? "bg-black/[0.08] text-[#080808]" : "bg-white/[0.14] text-[#FFFFFF]"}`}>
                        {history.length}
                      </span>
                    )}
                  </button>
                )}
                {!zohoDraftsFolderObj && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientMode(false);
                      setActiveTab("drafts");
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium flex items-center justify-between gap-2 cursor-pointer ${
                      activeTab === "drafts"
                        ? isDark ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"
                        : isDark ? "text-[#080808]/80 hover:bg-black/[0.06]" : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileEdit className="w-4 h-4 shrink-0" />
                      <span className="truncate">Drafts</span>
                    </span>
                    {unifiedDraftsCount > 0 && (
                      <span className={`text-[11px] leading-[16px] px-1.5 py-0.5 rounded-full font-medium tabular-nums ${isDark ? "bg-black/[0.08] text-[#080808]" : "bg-white/[0.14] text-[#FFFFFF]"}`}>
                        {unifiedDraftsCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setClientMode(false);
                    setActiveTab("templates");
                    setMobileDrawerOpen(false);
                  }}
                  className={`w-full min-h-[40px] px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium flex items-center justify-between gap-2 cursor-pointer ${
                    activeTab === "templates"
                      ? isDark ? "bg-[#080808] text-[#FFFFFF]" : "bg-[#FFFFFF] text-[#080808]"
                      : isDark ? "text-[#080808]/80 hover:bg-black/[0.06]" : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 shrink-0" />
                    <span className="truncate">Templates</span>
                  </span>
                  {uniqueTemplates.length > 0 && (
                    <span className={`text-[11px] leading-[16px] px-1.5 py-0.5 rounded-full font-medium tabular-nums ${activeTab === "templates" ? (isDark ? "bg-[#FFFFFF] text-[#080808]" : "bg-[#080808] text-[#FFFFFF]") : isDark ? "bg-black/[0.08] text-[#080808]" : "bg-white/[0.14] text-[#FFFFFF]"}`}>
                      {uniqueTemplates.length}
                    </span>
                  )}
                </button>
              </div>

              {/* ERP Tools (unique tools only; Drafts, Sent, Templates unified above) */}
              <div className={`space-y-1 pt-3 border-t ${isDark ? "border-black/10" : "border-white/12"}`}>
                <div
                  className={`text-[11px] leading-[16px] font-medium uppercase tracking-wider px-1 pb-1 ${
                    isDark ? "text-[#080808]/55" : "text-[#FFFFFF]/55"
                  }`}
                >
                  ERP Tools
                </div>
                {(
                  [
                    { id: "signatures", label: `Signatures (${signatures.length})`, icon: PenTool },
                    ...(showCampaignsTab ? [{ id: "campaigns" as const, label: "aMail Campaigns", icon: Megaphone }] : []),
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const isAct = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setClientMode(false);
                        setActiveTab(item.id);
                        setMobileDrawerOpen(false);
                      }}
                      className={`w-full min-h-[40px] text-left px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium cursor-pointer flex items-center gap-2 ${
                        isAct
                          ? isDark
                            ? "bg-[#080808] text-[#FFFFFF]"
                            : "bg-[#FFFFFF] text-[#080808]"
                          : isDark
                          ? "text-[#080808]/80 hover:bg-black/[0.06]"
                          : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setClientMode(true);
                    setActiveTab("inbox");
                    setMobileDrawerOpen(false);
                  }}
                  className={`w-full min-h-[40px] text-left px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium cursor-pointer flex items-center gap-2 ${
                    activeTab === "inbox" && clientMode
                      ? isDark
                        ? "bg-[#080808] text-[#FFFFFF]"
                        : "bg-[#FFFFFF] text-[#080808]"
                      : isDark
                      ? "text-[#080808]/80 hover:bg-black/[0.06]"
                      : "text-[#FFFFFF]/80 hover:bg-white/[0.10]"
                  }`}
                >
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span className="truncate">Client Emails</span>
                </button>
                {canManageMailAccounts && onOpenAdminSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileDrawerOpen(false);
                      onOpenAdminSettings();
                    }}
                    className={`w-full min-h-[40px] text-left px-2.5 py-2 rounded-[8px] text-[13px] leading-[20px] font-medium cursor-pointer flex items-center gap-2 ${
                      isDark
                        ? "text-[#080808]/75 hover:bg-black/[0.06]"
                        : "text-[#FFFFFF]/75 hover:bg-white/[0.10]"
                    }`}
                  >
                    <Settings className="w-4 h-4 shrink-0" />
                    <span className="truncate">Manage Mail Accounts</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Zoho-style Internal Mail & Multi-Compose Tab Strip (up to 5 independent compose tabs) */}
      {composeTabs.length > 0 && (
        <div
          data-testid="mail-compose-tabbar"
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0"
        >
          <button
            type="button"
            data-testid="mail-tab-mailbox"
            onClick={() => setActiveTab("inbox")}
            className={`px-3 h-[30px] rounded-[7px] border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              activeTab !== "compose"
                ? isDark
                  ? "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]"
                  : "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                : isDark
                ? "bg-[#101010] text-[#B5B5B5] border-[#363636] hover:text-[#FFFFFF] hover:bg-[#181818]"
                : "bg-[#FFFFFF] text-[#525252] border-[#DADADA] hover:text-[#080808] hover:bg-[#F5F5F5]"
            }`}
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Mail</span>
          </button>

          {composeTabs.map((t) => {
            const isTabActive = activeTab === "compose" && activeComposeTab?.tabId === t.tabId;
            const tabLabel = t.subject.trim() || "No Subject";
            return (
              <div
                key={t.tabId}
                data-testid={`mail-compose-tab-${t.tabId}`}
                className={`h-[30px] rounded-[7px] border text-xs inline-flex items-center shrink-0 max-w-[145px] sm:max-w-[220px] transition-colors ${
                  isTabActive
                    ? isDark
                      ? "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF] font-semibold"
                      : "bg-[#080808] text-[#FFFFFF] border-[#080808] font-semibold"
                    : isDark
                    ? "bg-[#101010] text-[#E4E4E7] border-[#363636] hover:bg-[#181818]"
                    : "bg-[#FFFFFF] text-[#18181B] border-[#DADADA] hover:bg-[#F5F5F5]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => switchComposeTab(t.tabId, t)}
                  title={tabLabel}
                  className="pl-2.5 pr-1.5 h-full inline-flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer"
                >
                  <FileEdit className="w-3 h-3 shrink-0 opacity-75" />
                  <span className="truncate">{tabLabel}</span>
                  {t.sending && <span className="text-[10px] opacity-70 shrink-0">...</span>}
                </button>
                <button
                  type="button"
                  aria-label={`Close compose tab: ${tabLabel}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeComposeTab(t.tabId);
                  }}
                  className="pr-2 pl-1 h-full inline-flex items-center justify-center shrink-0 cursor-pointer opacity-70 hover:opacity-100"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="mail-compose-new-tab-btn"
            onClick={handleOpenBlankCompose}
            title={
              composeTabs.length >= MAX_COMPOSE_TABS
                ? `Maximum ${MAX_COMPOSE_TABS} compose tabs open`
                : "New Compose Tab"
            }
            className={`px-2.5 h-[30px] rounded-[7px] border text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
              composeTabs.length >= MAX_COMPOSE_TABS ? "opacity-50" : ""
            } ${
              isDark
                ? "bg-[#101010] text-[#FFFFFF] border-[#363636] hover:bg-[#181818]"
                : "bg-[#FFFFFF] text-[#080808] border-[#DADADA] hover:bg-[#F5F5F5]"
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New</span>
          </button>
        </div>
      )}

      {/* UNIFIED WORKSPACE BODY: Desktop Mail Navigation Sidebar | Active Mail View */}
      <div className="flex flex-1 min-w-0 lg:min-h-0 lg:overflow-hidden gap-1.5">
        {/* DESKTOP COLLAPSIBLE MAIL CENTER SIDEBAR (independent of ERP main sidebar) */}
        <aside
          data-testid="mail-sidebar-panel"
          style={mailSidebarCollapsed ? undefined : { width: `${mailSidebarWidth}px` }}
          className={`hidden lg:flex flex-col shrink-0 rounded-xl border p-2 space-y-2 overflow-hidden lg:h-full lg:min-h-0 ${
            mailSidebarCollapsed ? "w-14 transition-[width] duration-200" : ""
          } ${cardCls}`}
        >
          <button
            type="button"
            onClick={handleOpenBlankCompose}
            title="Compose New Email"
            className={`w-full py-2 rounded-lg border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer shrink-0 ${
              mailSidebarCollapsed ? "px-0" : "px-3"
            }`}
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            {!mailSidebarCollapsed && <span>Compose</span>}
          </button>

          {/* Individual Zoho Provider Folders */}
          <div className="space-y-0.5 flex-1 overflow-y-auto min-h-0 overscroll-contain pr-0.5">
            {!mailSidebarCollapsed && (
              <div className={`text-[10px] font-medium uppercase tracking-wider px-2 py-1 flex items-center justify-between ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`}>
                <span>Mail Folders</span>
                {folderSyncStatus === "syncing" && <Loader2 className="w-3 h-3 animate-spin opacity-70" />}
              </div>
            )}
            {loadingFolders && folders.length === 0 ? (
              <div className="space-y-1.5 px-1 py-1" data-testid="mail-folders-loading-desktop">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className={`h-7 rounded-lg animate-pulse ${isDark ? "bg-[#181818]" : "bg-[#F5F5F5]"}`} />
                ))}
              </div>
            ) : folders.length === 0 ? (
              <div className={`px-2 py-2 text-[11px] space-y-1.5 ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`}>
                {!mailSidebarCollapsed && (
                  <>
                    <div>
                      {mailboxes.length === 0
                        ? "No mailbox assigned"
                        : activeMailbox?.connection_status === "Connected"
                        ? "Folders unavailable"
                        : "Connect mailbox"}
                    </div>
                    {activeMailbox?.id && activeMailbox?.connection_status === "Connected" && (
                      <button
                        type="button"
                        onClick={() => loadFolders(activeMailbox.id, true)}
                        className="underline font-semibold cursor-pointer"
                      >
                        Retry Sync
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              visiblePrimaryFolders.map((f) => {
                const Icon = getZohoFolderIcon(f);
                const isDrafts = isDraftsFolderObj(f);
                const isAct = isDrafts
                  ? activeTab === "drafts"
                  : activeTab === "inbox" && !clientMode && activeFolderId === f.folderId;
                const badgeCount = isDrafts ? unifiedDraftsCount : f.unreadCount;
                return (
                  <button
                    key={f.folderId}
                    type="button"
                    title={f.folderName}
                    onClick={() => {
                      setClientMode(false);
                      if (isDrafts) {
                        setActiveFolderId(f.folderId);
                        setActiveTab("drafts");
                      } else {
                        setActiveFolderId(f.folderId);
                        setActiveTab("inbox");
                      }
                    }}
                    className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                      mailSidebarCollapsed ? "justify-center px-0" : "justify-between px-2.5"
                    } ${
                      isAct
                        ? isDark
                          ? "bg-[#FFFFFF] text-[#080808] font-semibold"
                          : "bg-[#080808] text-[#FFFFFF] font-semibold"
                        : isDark
                        ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
                        : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      {!mailSidebarCollapsed && <span className="truncate">{f.folderName}</span>}
                    </span>
                    {!mailSidebarCollapsed && badgeCount > 0 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium shrink-0 ${
                          isAct
                            ? isDark
                              ? "bg-[#080808] text-[#FFFFFF] border-[#080808]"
                              : "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]"
                            : isDark
                            ? "bg-[#181818] text-[#FFFFFF] border-[#363636]"
                            : "bg-[#F5F5F5] text-[#080808] border-[#DADADA]"
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })
            )}
            {!zohoSentFolderObj && (
              <button
                type="button"
                title="Sent"
                onClick={() => {
                  setClientMode(false);
                  setActiveTab("history");
                }}
                className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                  mailSidebarCollapsed ? "justify-center px-0" : "justify-between px-2.5"
                } ${
                  activeTab === "history"
                    ? isDark ? "bg-[#FFFFFF] text-[#080808] font-semibold" : "bg-[#080808] text-[#FFFFFF] font-semibold"
                    : isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]" : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Clock className="w-4 h-4 shrink-0" />
                  {!mailSidebarCollapsed && <span className="truncate">Sent</span>}
                </span>
                {!mailSidebarCollapsed && history.length > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium shrink-0 ${isDark ? "bg-[#181818] text-[#FFFFFF] border-[#363636]" : "bg-[#F5F5F5] text-[#080808] border-[#DADADA]"}`}>
                    {history.length}
                  </span>
                )}
              </button>
            )}
            {!zohoDraftsFolderObj && (
              <button
                type="button"
                title="Drafts"
                onClick={() => {
                  setClientMode(false);
                  setActiveTab("drafts");
                }}
                className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                  mailSidebarCollapsed ? "justify-center px-0" : "justify-between px-2.5"
                } ${
                  activeTab === "drafts"
                    ? isDark ? "bg-[#FFFFFF] text-[#080808] font-semibold" : "bg-[#080808] text-[#FFFFFF] font-semibold"
                    : isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]" : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <FileEdit className="w-4 h-4 shrink-0" />
                  {!mailSidebarCollapsed && <span className="truncate">Drafts</span>}
                </span>
                {!mailSidebarCollapsed && unifiedDraftsCount > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium shrink-0 ${isDark ? "bg-[#181818] text-[#FFFFFF] border-[#363636]" : "bg-[#F5F5F5] text-[#080808] border-[#DADADA]"}`}>
                    {unifiedDraftsCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              title="Templates"
              onClick={() => {
                setClientMode(false);
                setActiveTab("templates");
              }}
              className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                mailSidebarCollapsed ? "justify-center px-0" : "justify-between px-2.5"
              } ${
                activeTab === "templates"
                  ? isDark ? "bg-[#FFFFFF] text-[#080808] font-semibold" : "bg-[#080808] text-[#FFFFFF] font-semibold"
                  : isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]" : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 shrink-0" />
                {!mailSidebarCollapsed && <span className="truncate">Templates</span>}
              </span>
              {!mailSidebarCollapsed && uniqueTemplates.length > 0 && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium shrink-0 ${activeTab === "templates" ? (isDark ? "bg-[#080808] text-[#FFFFFF] border-[#080808]" : "bg-[#FFFFFF] text-[#080808] border-[#FFFFFF]") : isDark ? "bg-[#181818] text-[#FFFFFF] border-[#363636]" : "bg-[#F5F5F5] text-[#080808] border-[#DADADA]"}`}>
                  {uniqueTemplates.length}
                </span>
              )}
            </button>

            {/* ERP Tools (unique tools only; Drafts, Sent, Templates unified above) */}
            <div className={`pt-2 mt-2 border-t space-y-0.5 ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              {!mailSidebarCollapsed && (
                <div className={`text-[10px] font-medium uppercase tracking-wider px-2 py-1 ${isDark ? "text-[#B5B5B5]" : "text-[#525252]"}`}>
                  ERP Tools
                </div>
              )}
              {(
                [
                  { id: "signatures", label: `Signatures (${signatures.length})`, short: "Configure personal & corporate signatures", icon: PenTool },
                  ...(showCampaignsTab ? [{ id: "campaigns" as const, label: "aMail Campaigns", short: "Guided B2B email marketing campaigns", icon: Megaphone }] : []),
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const isAct = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.short}
                    onClick={() => {
                      setClientMode(false);
                      setActiveTab(item.id);
                    }}
                    className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                      mailSidebarCollapsed ? "justify-center px-0" : "px-2.5"
                    } ${
                      isAct
                        ? isDark
                          ? "bg-[#FFFFFF] text-[#080808] font-semibold"
                          : "bg-[#080808] text-[#FFFFFF] font-semibold"
                        : isDark
                        ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
                        : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!mailSidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}

              <button
                type="button"
                title="Client Emails"
                onClick={() => {
                  setClientMode((v) => !v);
                  setActiveTab("inbox");
                }}
                className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                  mailSidebarCollapsed ? "justify-center px-0" : "px-2.5"
                } ${
                  activeTab === "inbox" && clientMode
                    ? isDark
                      ? "bg-[#FFFFFF] text-[#080808] font-semibold"
                      : "bg-[#080808] text-[#FFFFFF] font-semibold"
                    : isDark
                    ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]"
                    : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                {!mailSidebarCollapsed && <span className="truncate">Client Emails</span>}
              </button>

              {canManageMailAccounts && onOpenAdminSettings && (
                <button
                  type="button"
                  title="Manage Mail Accounts"
                  onClick={onOpenAdminSettings}
                  className={`w-full py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer ${
                    isDark ? "text-[#B5B5B5] hover:text-[#FFFFFF] hover:bg-[#181818]" : "text-[#525252] hover:text-[#080808] hover:bg-[#F5F5F5]"
                  } ${
                    mailSidebarCollapsed ? "justify-center px-0" : "px-2.5"
                  }`}
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  {!mailSidebarCollapsed && <span className="truncate">Manage Mail Accounts</span>}
                </button>
              )}
            </div>
          </div>
        </aside>

        {!mailSidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Mail Sidebar"
            data-testid="resize-mail-sidebar"
            tabIndex={0}
            onMouseDown={startSidebarResize}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                const w = Math.max(176, mailSidebarWidth - 16);
                setMailSidebarWidth(w);
                persistMailLayout(w, mailListWidth);
              } else if (e.key === "ArrowRight") {
                const w = Math.min(360, mailSidebarWidth + 16);
                setMailSidebarWidth(w);
                persistMailLayout(w, mailListWidth);
              }
            }}
            className={`hidden lg:flex items-center justify-center w-1.5 cursor-col-resize rounded transition-colors shrink-0 select-none ${
              isDark ? "hover:bg-white/25 active:bg-white/40" : "hover:bg-black/20 active:bg-black/35"
            }`}
            title="Drag to resize Mail Sidebar"
          />
        )}

        {/* ACTIVE MAIL VIEW CONTAINER */}
        <div
          className={`flex-1 min-w-0 flex flex-col lg:min-h-0 ${
            activeTab === "inbox" || activeTab === "compose"
              ? "lg:overflow-hidden"
              : "lg:overflow-y-auto lg:overscroll-contain"
          }`}
        >
      {/* COMPOSE WORKSPACE */}
      {activeTab === "compose" && activeComposeTab && (
        <div
          data-testid="mail-compose-panel"
          className={`${cardCls} rounded-xl flex flex-col lg:flex-1 lg:min-h-0 overflow-hidden`}
        >
          {/* Top Action Toolbar (Send prominent; secondary actions compact) */}
          <div
            className={`px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 relative shrink-0 ${
              isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]"
            }`}
          >
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("inbox")}
                className="lg:hidden inline-flex items-center gap-1 px-2 h-[32px] rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] text-[12px] font-medium cursor-pointer"
                aria-label="Back to Inbox"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Inbox</span>
              </button>
              {canSend && (
                <button
                  type="button"
                  disabled={activeComposeTab.sending || activeComposeTab.savingDraft}
                  onClick={() => handleSendEmail(activeComposeTab.tabId)}
                  className="px-3.5 h-[32px] rounded-[6px] text-[12px] font-medium border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" /> {activeComposeTab.sending ? "Sending..." : "Send"}
                </button>
              )}
              {canSend && (
                <button
                  type="button"
                  disabled={activeComposeTab.savingDraft || activeComposeTab.sending}
                  onClick={() => handleSaveDraft(activeComposeTab.tabId)}
                  className={`hidden sm:inline-flex px-3 h-[32px] rounded-[6px] text-xs font-medium border cursor-pointer items-center gap-1.5 disabled:opacity-50 ${
                    isDark ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]" : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                  }`}
                >
                  <Save className="w-3.5 h-3.5" /> {activeComposeTab.savingDraft ? "Saving..." : "Save Draft"}
                </button>
              )}
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="hidden sm:inline-flex px-3 h-[32px] rounded-[6px] text-xs font-medium text-rose-500 hover:bg-rose-500/10 cursor-pointer items-center"
              >
                Discard
              </button>
              {(() => {
                const mbxEmail = String(
                  (mailboxes.find((m) => m.id === (activeComposeTab.mailboxId || activeMailbox?.id)) || activeMailbox)?.email_address || ""
                ).toLowerCase();
                const mbxDom = mbxEmail.includes("@") ? mbxEmail.split("@").pop() || "" : "";
                const allRecs = [...activeComposeTab.toChips, ...activeComposeTab.ccChips, ...activeComposeTab.bccChips];
                const extDoms = Array.from(
                  new Set(
                    allRecs
                      .map((addr) => String(addr).trim().toLowerCase().replace(/^.*<([^<>]+)>$/, "$1").split("@").pop() || "")
                      .filter((dom) => dom && dom !== mbxDom && !dom.endsWith("avenautomation.in"))
                  )
                );
                if (extDoms.length === 0) return null;
                return (
                  <span
                    title={`External recipient domain(s): ${extDoms.join(", ")}`}
                    className="hidden md:inline-flex items-center gap-1 px-2 h-6 rounded-full text-[10px] font-medium border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                  >
                    External: {extDoms[0]}{extDoms.length > 1 ? ` +${extDoms.length - 1}` : ""}
                  </span>
                );
              })()}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setComposeOptionsOpen((v) => !v)}
                className={`px-2.5 h-[32px] rounded-[6px] text-xs font-medium border cursor-pointer flex items-center gap-1 ${
                  composeOptionsOpen
                    ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                    : isDark
                    ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]"
                    : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                }`}
              >
                <span>Options</span>
                {composeOptionsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className={`hidden sm:inline-flex px-3 h-[32px] rounded-[6px] text-xs font-medium border cursor-pointer items-center gap-1.5 ${
                  isDark ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]" : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> Preview Email
              </button>
              <button
                type="button"
                onClick={() => setComposeMoreOpen((v) => !v)}
                className={`sm:hidden p-1.5 rounded-[6px] border cursor-pointer ${
                  isDark ? "border-[#363636] bg-[#101010] hover:bg-[#181818]" : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5]"
                }`}
                aria-label="Compose options"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
            </div>

            {composeMoreOpen && (
              <div
                className={`sm:hidden absolute right-2 top-full mt-1 w-44 z-30 rounded-xl border shadow-xl p-1.5 space-y-1 text-xs ${
                  isDark ? "bg-zinc-950 border-zinc-700 text-zinc-100" : "bg-white border-slate-200 text-zinc-900"
                }`}
              >
                {canSend && (
                  <button
                    type="button"
                    onClick={() => {
                      setComposeMoreOpen(false);
                      void handleSaveDraft(activeComposeTab.tabId);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Save Draft
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setComposeMoreOpen(false);
                    setPreviewOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" /> Preview Email
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setComposeMoreOpen(false);
                    handleDiscardDraft();
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800/40 text-rose-400 flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Discard
                </button>
              </div>
            )}
          </div>

          <div
            data-testid="mail-compose-scroll"
            className="p-3 sm:p-4 space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-contain"
          >
            {/* Compact Expandable Options (Linked Quotation, Document Type, Template, Signature) */}
            {composeOptionsOpen && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-3 rounded-lg border border-zinc-800/40">
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-75">Linked Quotation</label>
                <select
                  value={activeComposeTab.selectedQuoteNo}
                  onChange={(e) => handleLinkedDocumentChange(e.target.value, activeComposeTab.documentType)}
                  className={`w-full h-9 px-3 rounded-lg border text-xs ${inputCls}`}
                >
                  <option value="">None (Standard Email)</option>
                  {fyFilteredQuotations.map((q) => (
                    <option key={q.id || q.quotation_no} value={q.quotation_no}>
                      {q.quotation_no} — {q.client_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-75">Document Type</label>
                <select
                  value={activeComposeTab.documentType}
                  onChange={(e) => handleLinkedDocumentChange(activeComposeTab.selectedQuoteNo, e.target.value)}
                  className={`w-full h-9 px-3 rounded-lg border text-xs ${inputCls}`}
                >
                  <option value="General">General Email</option>
                  <option value="Quotation">Quotation</option>
                  <option value="Proforma Invoice">Proforma Invoice</option>
                  <option value="Tax Invoice">Tax Invoice</option>
                  <option value="Purchase Order">Purchase Order</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-75">Insert Template</label>
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = templates.find((t) => t.id === e.target.value);
                    if (tpl) applyTemplate(tpl);
                  }}
                  className={`w-full h-9 px-3 rounded-lg border text-xs ${inputCls}`}
                >
                  <option value="" disabled>
                    Choose B2B template...
                  </option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.category}] {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-75">Signature</label>
                <div className="flex items-center gap-2">
                  <select
                    value={activeComposeTab.includeSignature ? activeComposeTab.selectedSigId : "__none__"}
                    onChange={(e) => {
                      if (e.target.value === "__none__") {
                        setDefaultIncludeSignature(false);
                        updateComposeTab(activeComposeTab.tabId, { userTouchedSignature: true, includeSignature: false });
                      } else {
                        setDefaultIncludeSignature(true);
                        setDefaultSigId(e.target.value);
                        updateComposeTab(activeComposeTab.tabId, {
                          userTouchedSignature: true,
                          includeSignature: true,
                          selectedSigId: e.target.value,
                        });
                      }
                    }}
                    className={`w-full h-9 px-3 rounded-lg border text-xs ${inputCls}`}
                  >
                    <option value="__none__">No Signature</option>
                    {signatures.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            )}

            {/* Zoho-Style Full-Width Header Rows: From, To, CC, BCC, Subject */}
            <div className={`rounded-lg border divide-y ${isDark ? "border-zinc-800 divide-zinc-800" : "border-slate-200 divide-slate-200"}`}>
              {/* From */}
              <div className="flex items-center px-3 py-2 gap-3 text-xs">
                <span className="w-14 shrink-0 font-semibold opacity-65">From</span>
                {mailboxes.length === 0 ? (
                  <span className="truncate font-medium text-[#52525B] dark:text-[#A1A1AA]">
                    No mailbox has been assigned to your account. Please contact your administrator.
                  </span>
                ) : !isAdminUser && mailboxes.length === 1 ? (
                  <span className="truncate font-medium">
                    {activeTabMailbox?.display_name || mailboxes[0].display_name} &lt;
                    {activeTabMailbox?.email_address || mailboxes[0].email_address}&gt;
                  </span>
                ) : (
                  <select
                    aria-label="Sending Mailbox"
                    value={activeTabMailbox?.id || ""}
                    onChange={(e) => {
                      if (activeComposeTab.bodyDirty && !window.confirm("Switch sending mailbox? Unsaved compose changes will remain in this tab.")) {
                        return;
                      }
                      const found = mailboxes.find((m) => m.id === e.target.value);
                      if (found) {
                        updateComposeTab(activeComposeTab.tabId, { mailboxId: found.id });
                        setActiveMailbox(found);
                      }
                    }}
                    className={`flex-1 min-w-0 max-w-full sm:flex-initial px-2 py-1 rounded border text-xs font-medium truncate ${inputCls}`}
                  >
                    {mailboxes.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name} &lt;{m.email_address}&gt; ({m.connection_status})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* To (Unified Chips + Autocomplete + Client/Vendor Picker + CC/BCC toggles) */}
              <div className="relative">
                <RecipientChipInput
                  fieldLabel="To"
                  fieldTestId="mail-to-field"
                  chips={activeComposeTab.toChips}
                  inputValue={activeComposeTab.toInput}
                  onChipsChange={(nextChips) => updateComposeTab(activeComposeTab.tabId, { toChips: nextChips })}
                  onInputChange={(nextText) => updateComposeTab(activeComposeTab.tabId, { toInput: nextText })}
                  placeholder="Type email & press Enter"
                  isDark={isDark}
                  directory={recipientDirectory}
                  onFetchSuggestions={async (q, signal) => {
                    const mbx = activeComposeTab.mailboxId || activeMailbox?.id || "";
                    const res = await fetch(
                      `/api/mail/recipients?q=${encodeURIComponent(q)}${mbx ? `&mailboxId=${encodeURIComponent(mbx)}` : ""}`,
                      { headers: getAuthHeaders(), signal }
                    );
                    if (!res.ok) return [];
                    const d = await res.json().catch(() => ({}));
                    return Array.isArray(d.recipients) ? d.recipients : [];
                  }}
                  rightActions={
                    <>
                      <button
                        type="button"
                        onClick={() => setShowRecipientPicker((v) => !v)}
                        className={`px-2.5 py-1 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                          isDark
                            ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]"
                            : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                        }`}
                      >
                        + Pick Client/Vendor
                      </button>
                      <button
                        type="button"
                        title="Pick email from Unified Directory & Google Contacts"
                        aria-label="Pick from Google Contacts or Unified Directory"
                        data-testid="mail-pick-unified-contact-btn"
                        onClick={() => setUnifiedPickerOpen(true)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                          isDark
                            ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]"
                            : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                        }`}
                      >
                        <UsersRound className="w-3 h-3" />
                        <span className="hidden sm:inline">Google/Dir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateComposeTab(activeComposeTab.tabId, (t) => ({ ...t, showCc: !t.showCc }))
                        }
                        className="text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        Cc
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateComposeTab(activeComposeTab.tabId, (t) => ({ ...t, showBcc: !t.showBcc }))
                        }
                        className="text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        Bcc
                      </button>
                    </>
                  }
                />

                {showRecipientPicker && (
                  <div
                    className={`absolute right-3 top-full mt-1 w-80 max-w-full z-30 rounded-xl border shadow-2xl p-2 space-y-2 ${
                      isDark ? "bg-zinc-950 border-zinc-700" : "bg-white border-slate-300"
                    }`}
                  >
                    <input
                      type="text"
                      value={recipientSearch}
                      onChange={(e) => setRecipientSearch(e.target.value)}
                      placeholder="Search client or vendor..."
                      className={`w-full px-2.5 py-1.5 rounded border text-xs ${inputCls}`}
                    />
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {filteredDirectory.map((r) => (
                        <button
                          key={r.email}
                          type="button"
                          onClick={() => {
                            const { nextChips } = commitRecipientText(activeComposeTab.toChips, r.email);
                            updateComposeTab(activeComposeTab.tabId, { toChips: nextChips });
                            setShowRecipientPicker(false);
                          }}
                          className={`w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between cursor-pointer ${
                            isDark ? "hover:bg-zinc-800" : "hover:bg-slate-100"
                          }`}
                        >
                          <span className="truncate font-medium">{r.label}</span>
                          <span className="text-[10px] opacity-60 ml-2 shrink-0">{r.type}</span>
                        </button>
                      ))}
                      {filteredDirectory.length === 0 && (
                        <div className="text-[11px] opacity-60 p-2 text-center">No matching email addresses</div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* CC (Unified Chip Input) */}
              {activeComposeTab.showCc && (
                <RecipientChipInput
                  fieldLabel="Cc"
                  fieldTestId="mail-cc-field"
                  chips={activeComposeTab.ccChips}
                  inputValue={activeComposeTab.ccInput}
                  onChipsChange={(nextChips) => updateComposeTab(activeComposeTab.tabId, { ccChips: nextChips })}
                  onInputChange={(nextText) => updateComposeTab(activeComposeTab.tabId, { ccInput: nextText })}
                  placeholder="Add CC recipient..."
                  isDark={isDark}
                  directory={recipientDirectory}
                  onFetchSuggestions={async (q, signal) => {
                    const mbx = activeComposeTab.mailboxId || activeMailbox?.id || "";
                    const res = await fetch(
                      `/api/mail/recipients?q=${encodeURIComponent(q)}${mbx ? `&mailboxId=${encodeURIComponent(mbx)}` : ""}`,
                      { headers: getAuthHeaders(), signal }
                    );
                    if (!res.ok) return [];
                    const d = await res.json().catch(() => ({}));
                    return Array.isArray(d.recipients) ? d.recipients : [];
                  }}
                />
              )}

              {/* BCC (Unified Chip Input) */}
              {activeComposeTab.showBcc && (
                <RecipientChipInput
                  fieldLabel="Bcc"
                  fieldTestId="mail-bcc-field"
                  chips={activeComposeTab.bccChips}
                  inputValue={activeComposeTab.bccInput}
                  onChipsChange={(nextChips) => updateComposeTab(activeComposeTab.tabId, { bccChips: nextChips })}
                  onInputChange={(nextText) => updateComposeTab(activeComposeTab.tabId, { bccInput: nextText })}
                  placeholder="Add BCC recipient..."
                  isDark={isDark}
                  directory={recipientDirectory}
                  onFetchSuggestions={async (q, signal) => {
                    const mbx = activeComposeTab.mailboxId || activeMailbox?.id || "";
                    const res = await fetch(
                      `/api/mail/recipients?q=${encodeURIComponent(q)}${mbx ? `&mailboxId=${encodeURIComponent(mbx)}` : ""}`,
                      { headers: getAuthHeaders(), signal }
                    );
                    if (!res.ok) return [];
                    const d = await res.json().catch(() => ({}));
                    return Array.isArray(d.recipients) ? d.recipients : [];
                  }}
                />
              )}

              {/* Subject */}
              <div className="flex items-center px-3 py-2 gap-3 text-xs">
                <span className="w-14 shrink-0 font-semibold opacity-65">Subject</span>
                <input
                  type="text"
                  value={activeComposeTab.subject}
                  onChange={(e) => updateComposeTab(activeComposeTab.tabId, { subject: e.target.value })}
                  placeholder="Enter email subject..."
                  className="flex-1 bg-transparent focus:outline-none text-xs font-medium"
                />
              </div>
            </div>

            {/* Rich-Text Toolbar + AI Toolbar */}
            <div className={`rounded-lg border overflow-hidden ${isDark ? "border-[#363636]" : "border-[#DADADA]"}`}>
              <div
                className={`aven-mail-rte-toolbar p-2 border-b flex flex-wrap items-center gap-1 ${
                  isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]"
                }`}
              >
                <select
                  value={activeComposeTab.fontFamily}
                  onChange={(e) => {
                    const ff = e.target.value;
                    setDefaultFontFamily(ff);
                    updateComposeTab(activeComposeTab.tabId, { fontFamily: ff });
                    editor?.chain().focus().setFontFamily(ff).run();
                  }}
                  className={`h-7 px-2 rounded border text-[11px] ${inputCls}`}
                  title="Font Family"
                >
                  <option value="Verdana">Verdana</option>
                  <option value="Arial">Arial</option>
                  <option value="Tahoma">Tahoma</option>
                  <option value="Georgia">Georgia</option>
                  <option value="Times New Roman">Times New Roman</option>
                </select>
                <select
                  value={activeComposeTab.fontSize}
                  onChange={(e) => {
                    const sz = e.target.value;
                    setDefaultFontSize(sz);
                    updateComposeTab(activeComposeTab.tabId, { fontSize: sz });
                    (editor?.chain().focus() as any).setMark("textStyle", { fontSize: sz }).run();
                  }}
                  className={`h-7 px-2 rounded border text-[11px] ${inputCls}`}
                  title="Font Size"
                >
                  <option value="8pt">8 pt</option>
                  <option value="9pt">9 pt</option>
                  <option value="10pt">10 pt</option>
                  <option value="11pt">11 pt</option>
                  <option value="12pt">12 pt</option>
                  <option value="14pt">14 pt</option>
                  <option value="18pt">18 pt</option>
                  <option value="24pt">24 pt</option>
                </select>

                <button type="button" onClick={() => editor?.chain().focus().toggleBold().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("bold") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Bold"><Bold className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().toggleItalic().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("italic") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Italic"><Italic className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().toggleUnderline().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("underline") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Underline"><UnderlineIcon className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().toggleStrike().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("strike") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Strikethrough"><Strikethrough className="w-3.5 h-3.5" /></button>

                <input
                  type="color"
                  onChange={(e) => editor?.chain().focus().setColor(e.target.value).run()}
                  className="w-6 h-6 p-0 border-0 bg-transparent cursor-pointer"
                  title="Text Color"
                />
                <input
                  type="color"
                  defaultValue="#fef08a"
                  onChange={(e) => editor?.chain().focus().toggleHighlight({ color: e.target.value }).run()}
                  className="w-6 h-6 p-0 border-0 bg-transparent cursor-pointer"
                  title="Highlight Color"
                />

                <button type="button" onClick={() => editor?.chain().focus().setTextAlign("left").run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive({ textAlign: "left" }) ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Align Left"><AlignLeft className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().setTextAlign("center").run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive({ textAlign: "center" }) ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Align Center"><AlignCenter className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().setTextAlign("right").run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive({ textAlign: "right" }) ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Align Right"><AlignRight className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().setTextAlign("justify").run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive({ textAlign: "justify" }) ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Justify"><AlignJustify className="w-3.5 h-3.5" /></button>

                <button type="button" onClick={() => editor?.chain().focus().toggleBulletList().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("bulletList") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Bullet List"><List className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().toggleOrderedList().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("orderedList") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Numbered List"><ListOrdered className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().sinkListItem("listItem").run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Increase Indent"><Indent className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().liftListItem("listItem").run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Decrease Indent"><Outdent className="w-3.5 h-3.5" /></button>

                <button
                  type="button"
                  onClick={() => {
                    const prev = editor?.getAttributes("link")?.href || "";
                    const url = window.prompt("Enter link URL:", prev);
                    if (url) editor?.chain().focus().setLink({ href: url }).run();
                  }}
                  className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("link") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`}
                  title="Insert / Edit Link"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                {editor?.isActive("link") && (
                  <button
                    type="button"
                    onClick={() => editor?.chain().focus().unsetLink().run()}
                    className="p-1.5 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                    title="Remove Link"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                )}
                <label className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Insert Inline Image">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleInlineImageUpload} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
                  className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                  title="Insert Table"
                >
                  <Table2 className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={() => setShowMoreTools((s) => !s)} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title={showMoreTools ? "Collapse Toolbar" : "Expand More Tools"}>
                  {showMoreTools ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                <button type="button" onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Clear Formatting"><Eraser className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().undo().run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Undo"><Undo2 className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => editor?.chain().focus().redo().run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Redo"><Redo2 className="w-3.5 h-3.5" /></button>

                    {showMoreTools && (
                  <div className="w-full flex flex-wrap items-center gap-1 pt-1.5 mt-1 border-t border-zinc-700/40 relative">
                    <select
                      value={activeComposeTab.lineSpacing}
                      onChange={(e) => {
                        const ls = e.target.value;
                        setDefaultLineSpacing(ls);
                        updateComposeTab(activeComposeTab.tabId, { lineSpacing: ls });
                      }}
                      className={`h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                      title="Line Spacing"
                    >
                      <option value="1.15">1.15x</option>
                      <option value="1.3">1.3x</option>
                      <option value="1.5">1.5x</option>
                      <option value="1.75">1.75x</option>
                      <option value="2.0">2.0x</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => (editor?.chain().focus() as any).setMark("textStyle", { fontSize: "8pt" }).run()}
                      className="px-1.5 py-1 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[10px] font-medium cursor-pointer"
                      title="Subscript / Small"
                    >
                      X₂
                    </button>
                    <button
                      type="button"
                      onClick={() => (editor?.chain().focus() as any).setMark("textStyle", { fontSize: "9pt" }).run()}
                      className="px-1.5 py-1 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[10px] font-medium cursor-pointer"
                      title="Superscript / Note"
                    >
                      X²
                    </button>
                    <button type="button" onClick={() => editor?.chain().focus().toggleBlockquote().run()} className={`p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${editor?.isActive("blockquote") ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]" : ""}`} title="Blockquote"><Quote className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => editor?.chain().focus().setHorizontalRule().run()} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Insert Horizontal Line"><Minus className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => setShowEmojiPicker((p) => !p)} className="p-1.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer" title="Insert Emoji"><Smile className="w-3.5 h-3.5" /></button>
                    {showEmojiPicker && (
                      <div className={`flex items-center gap-1 px-2 py-1 rounded border text-sm ${isDark ? "bg-[#080808] border-[#363636]" : "bg-[#FFFFFF] border-[#DADADA]"}`}>
                        {["👍", "🙏", "✅", "📄", "📎", "🤝", "📞", "📧", "⚙️", "🏭"].map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => {
                              editor?.chain().focus().insertContent(em).run();
                              setShowEmojiPicker(false);
                            }}
                            className="hover:scale-110 transition-transform cursor-pointer px-0.5"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    )}
                    {editor?.isActive("table") && (
                      <>
                        <button type="button" onClick={() => editor?.chain().focus().addRowAfter().run()} className="px-2 py-0.5 rounded text-[10px] border border-[#DADADA] dark:border-[#363636] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer">+ Row</button>
                        <button type="button" onClick={() => editor?.chain().focus().addColumnAfter().run()} className="px-2 py-0.5 rounded text-[10px] border border-[#DADADA] dark:border-[#363636] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer">+ Col</button>
                        <button type="button" onClick={() => editor?.chain().focus().deleteTable().run()} className="px-2 py-0.5 rounded text-[10px] border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 cursor-pointer">Delete Table</button>
                      </>
                    )}
                  </div>
                )}

                {canUseAi && aiEnabled && activeComposeTab && (
                  <div className="relative flex items-center gap-1 ml-auto pl-2 border-l border-[#DADADA] dark:border-[#363636]">
                    {(() => {
                      const rawHtml = editor ? editor.getHTML() : activeComposeTab.bodyHtml || "";
                      const quotedMatch = rawHtml.match(
                        /(<div[^>]*data-aven-quoted="1"[^>]*>[\s\S]*$|<blockquote[\s\S]*$|<hr[^>]*>\s*<p[^>]*>[\s\S]*<strong>From:<\/strong>[\s\S]*$)/i
                      );
                      const editableHtml = quotedMatch ? rawHtml.slice(0, quotedMatch.index) : rawHtml;
                      const quotedSuffix = quotedMatch ? rawHtml.slice(quotedMatch.index) : "";
                      const draftEditableText = stripHtmlToText(editableHtml);
                      const quotedSnippet = quotedSuffix
                        ? stripHtmlToText(quotedSuffix).slice(0, 750)
                        : undefined;
                      return (
                        <LazyAiAssistControl
                          theme={theme}
                          contextType={activeComposeTab.composeMode !== "new" ? "mail_reply" : "mail_compose"}
                          draftText={draftEditableText}
                          showTranslateQuick
                          showUndoQuick={false}
                          contextData={{
                            subject: activeComposeTab.subject || undefined,
                            replySnippet: quotedSnippet,
                          }}
                          onApplySubject={(subj) => updateActiveTab({ subject: subj })}
                          onApply={(nextText, applyKind) => {
                            if (!editor) return;
                            setLastPreAiHtml(editor.getHTML());
                            const { from, to, empty } = editor.state.selection;
                            if (!empty && applyKind === "replace") {
                              editor.chain().focus().insertContentAt({ from, to }, nextText).run();
                            } else {
                              const combinedText =
                                applyKind === "insert" && draftEditableText.trim()
                                  ? `${draftEditableText}\n\n${nextText}`
                                  : nextText;
                              const paragraphs = combinedText
                                .split(/\n{2,}/)
                                .map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`)
                                .join("");
                              editor.commands.setContent(`${paragraphs}${quotedSuffix}`);
                            }
                            updateActiveTab({ bodyDirty: true });
                          }}
                          testId="amail-awrite-ai-btn"
                        />
                      );
                    })()}
                    {lastPreAiHtml && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Undo last AI email change"
                            onClick={undoLastAiChange}
                            className="h-7 w-7 rounded-[7px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] inline-flex items-center justify-center cursor-pointer"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>Undo AI Changes</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>

              {/* White B2B Email Compose Canvas (prevents dark-mode bleed into outgoing emails) */}
              <div
                className="aven-mail-editor bg-white text-zinc-900"
                style={{
                  fontFamily: `${activeComposeTab.fontFamily}, Geneva, sans-serif`,
                  fontSize: activeComposeTab.fontSize,
                  lineHeight: activeComposeTab.lineSpacing,
                }}
              >
                <EditorContent editor={editor} />
              </div>

              {/* Separated Non-AI-Touched Signature Preview Block (excluded from outgoing body; signature attached cleanly on send) */}
              {activeComposeTab.includeSignature && activeSignatureHtml && (
                <div
                  data-aven-signature-preview="1"
                  className="bg-white border-t border-slate-200 px-4 py-3 text-zinc-900"
                >
                  <div
                    data-aven-signature-chrome="1"
                    className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1.5 flex flex-wrap items-center justify-between gap-2 select-none"
                  >
                    <span>Email Signature ({activeSignature?.name})</span>
                    <div className="flex items-center gap-3 normal-case">
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeComposeTab.editingCurrentSig && activeComposeTab.customSigOverrideHtml === null) {
                            updateComposeTab(activeComposeTab.tabId, {
                              customSigOverrideHtml: activeSignatureHtml,
                              editingCurrentSig: true,
                            });
                          } else {
                            updateComposeTab(activeComposeTab.tabId, (t) => ({
                              ...t,
                              editingCurrentSig: !t.editingCurrentSig,
                            }));
                          }
                        }}
                        className="text-sky-600 hover:underline cursor-pointer"
                      >
                        {activeComposeTab.editingCurrentSig ? "Done Editing" : "Edit for This Email"}
                      </button>
                      {activeComposeTab.customSigOverrideHtml !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            updateComposeTab(activeComposeTab.tabId, {
                              customSigOverrideHtml: null,
                              editingCurrentSig: false,
                            });
                          }}
                          className="text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer"
                        >
                          Reset Signature
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          updateComposeTab(activeComposeTab.tabId, {
                            userTouchedSignature: true,
                            includeSignature: false,
                          });
                        }}
                        className="text-rose-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("signatures")}
                        className="text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer"
                      >
                        Manage Signatures
                      </button>
                    </div>
                  </div>
                  {activeComposeTab.editingCurrentSig ? (
                    <textarea
                      rows={5}
                      value={activeComposeTab.customSigOverrideHtml ?? activeSignatureHtml}
                      onChange={(e) =>
                        updateComposeTab(activeComposeTab.tabId, { customSigOverrideHtml: e.target.value })
                      }
                      className="w-full p-2 border border-slate-300 rounded text-xs font-mono text-zinc-900 bg-slate-50"
                    />
                  ) : (
                    <div dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(activeSignatureHtml) }} />
                  )}
                </div>
              )}
            </div>

            {/* AI Diff Review Panel */}
            {aiDiff && (
              <div className="p-4 rounded-xl border border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#080808] dark:text-[#FFFFFF]">
                    <Sparkles className="w-4 h-4" />
                    AI Suggestion Review ({aiDiff.mode} · {aiDiff.providerUsed})
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => handleAiAssist(aiDiff.mode as any)}
                      className="px-3 py-1 rounded-lg text-xs border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] cursor-pointer disabled:opacity-50"
                    >
                      {aiLoading ? "Polishing..." : "Retry"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiDiff(null)}
                      className="px-3 py-1 rounded-lg text-xs border border-[#DADADA] dark:border-[#363636] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] cursor-pointer flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </button>
                    <button
                      type="button"
                      onClick={acceptAiSuggestion}
                      className="px-3 py-1 rounded-lg text-xs border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] font-medium cursor-pointer flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Accept
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className={`p-3 rounded-lg border ${isDark ? "bg-[#101010] border-[#363636]" : "bg-[#FFFFFF] border-[#DADADA]"}`}>
                    <div className="text-[10px] font-medium uppercase opacity-60 mb-1">Original</div>
                    <div className="whitespace-pre-wrap">{aiDiff.originalText}</div>
                  </div>
                  <div className={`p-3 rounded-lg border ${isDark ? "bg-[#101010] border-[#FFFFFF]/40" : "bg-[#FFFFFF] border-[#080808]/40"}`}>
                    <div className="text-[10px] font-medium uppercase text-[#525252] dark:text-[#B5B5B5] mb-1">AI Improved</div>
                    <div className="whitespace-pre-wrap">{aiDiff.improvedText}</div>
                  </div>
                </div>
              </div>
            )}

            {/* Enhanced Attachments Toolbar (Drag & Drop + ERP PDFs + Business Files) */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverAttach(true);
              }}
              onDragLeave={() => setDragOverAttach(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverAttach(false);
                if (e.dataTransfer?.files?.length) processUploadedFiles(e.dataTransfer.files);
              }}
              className={`p-3.5 rounded-xl border space-y-3 transition-colors ${
                dragOverAttach
                  ? "border-[#080808] dark:border-[#FFFFFF] bg-[#F5F5F5] dark:bg-[#181818]"
                  : isDark
                  ? "border-[#363636] bg-[#181818]"
                  : "border-[#DADADA] bg-[#F5F5F5]"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    isDark
                      ? "border-[#363636] bg-[#101010] hover:bg-[#181818] text-[#FFFFFF]"
                      : "border-[#DADADA] bg-[#FFFFFF] hover:bg-[#F5F5F5] text-[#080808]"
                  }`}
                >
                  <Paperclip className="w-3.5 h-3.5 text-[#525252] dark:text-[#B5B5B5]" />
                  <span>Attach File</span>
                  <input
                    type="file"
                    accept={ALLOWED_ATTACH_ACCEPT}
                    multiple
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
                <span className="text-[11px] opacity-60">Up to 10 MB/file · 15 MB total (Direct private upload)</span>
                {attachingStatus && <span className="text-[11px] text-emerald-500 font-medium">{attachingStatus}</span>}
              </div>
              {activeComposeTab.attachments.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {activeComposeTab.attachments.map((att) => (
                    <div
                      key={att.id || att.filename}
                      className={`flex flex-col gap-1.5 px-3 py-2 rounded-lg text-xs border ${
                        att.uploadStatus === "error"
                          ? "border-rose-500/50 bg-rose-500/5"
                          : isDark
                          ? "bg-[#101010] border-[#363636]"
                          : "bg-[#FFFFFF] border-[#DADADA]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-[#525252] dark:text-[#B5B5B5] shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate font-medium" title={att.filename}>{att.filename}</div>
                            <div className="text-[10px] opacity-60">
                              {att.sizeBytes >= 1024 * 1024
                                ? `${(att.sizeBytes / 1024 / 1024).toFixed(2)} MB`
                                : `${(att.sizeBytes / 1024).toFixed(1)} KB`}
                              {att.uploadStatus === "uploading" ? ` · Uploading ${att.uploadProgress || 0}%` : ""}
                              {att.storageRefId && att.uploadStatus !== "uploading" ? " · Encrypted Temp" : ""}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {att.uploadStatus === "uploading" ? (
                            <button
                              type="button"
                              onClick={() => cancelAttachmentUpload(activeComposeTab.tabId, att)}
                              className="px-1.5 py-0.5 rounded border border-rose-500/40 text-[10px] text-rose-500 cursor-pointer"
                            >
                              Cancel
                            </button>
                          ) : att.uploadStatus === "error" ? (
                            <>
                              {att.rawFile && (
                                <button
                                  type="button"
                                  onClick={() => void uploadDirectMailAttachment(att.rawFile!, activeComposeTab.tabId, att.id)}
                                  className="px-1.5 py-0.5 rounded border border-amber-500/40 text-[10px] text-amber-500 cursor-pointer"
                                >
                                  Retry
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => cancelAttachmentUpload(activeComposeTab.tabId, att)}
                                className="p-1 text-rose-500 cursor-pointer"
                                title="Remove"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button type="button" onClick={() => previewAttachment(att)} className="p-1 opacity-75 hover:opacity-100 cursor-pointer" title="Preview">
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button type="button" onClick={() => downloadAttachment(att)} className="p-1 opacity-75 hover:opacity-100 cursor-pointer" title="Download">
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (att.storageRefId && !activeComposeTab.draftId) {
                                    void fetch(`/api/mail/attachments/${encodeURIComponent(att.storageRefId)}`, {
                                      method: "DELETE",
                                      headers: getAuthHeaders(),
                                    }).catch(() => {});
                                  }
                                  updateComposeTab(activeComposeTab.tabId, (prev) => ({
                                    ...prev,
                                    attachments: prev.attachments.filter((a) => a.filename !== att.filename),
                                  }));
                                }}
                                className="p-1 text-rose-500 hover:text-rose-400 cursor-pointer"
                                title="Remove"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      {att.uploadStatus === "uploading" && (
                        <div className="h-1 w-full rounded bg-black/10 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-[#080808] dark:bg-[#FFFFFF] transition-all"
                            style={{ width: `${att.uploadProgress || 10}%` }}
                          />
                        </div>
                      )}
                      {att.uploadStatus === "error" && att.uploadError && (
                        <div className="text-[10px] text-rose-500 truncate" title={att.uploadError}>
                          {att.uploadError}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ZOHO MULTI-ACCOUNT MAIL WORKSPACE */}
      {activeTab === "inbox" && (
        <ZohoMailboxWorkspace
          theme={theme}
          isAdmin={isAdminUser}
          canManageAccounts={canManageMailAccounts}
          accountsLoaded={accountsLoaded}
          mailboxes={mailboxes}
          activeMailbox={activeMailbox}
          folders={folders}
          activeFolderId={activeFolderId}
          loadingFolders={loadingFolders}
          searchQuery={searchQuery}
          clientMode={clientMode}
          refreshNonce={refreshNonce}
          erpSentHistory={history}
          listWidth={mailListWidth}
          onChangeListWidth={(w) => {
            setMailListWidth(w);
            persistMailLayout(mailSidebarWidth, w);
          }}
          onRefreshFolders={() => activeMailbox?.id && loadFolders(activeMailbox.id, true)}
          onOpenAdminSettings={onOpenAdminSettings}
          onComposeAction={(opts) => {
            const selfAddr = (activeMailbox?.email_address || "").toLowerCase();
            const toList = opts.to
              ? parseEmailList(opts.to).filter((e) => opts.mode !== "replyAll" || e.toLowerCase() !== selfAddr)
              : [];
            const ccList =
              opts.cc !== undefined
                ? parseEmailList(opts.cc).filter((e) => e.toLowerCase() !== selfAddr)
                : opts.mode === "new"
                ? parseEmailList(zohoStatus?.defaultCc)
                : [];
            let nextSubj = opts.subject || "";
            if (opts.subject !== undefined) {
              const cleanSubj = opts.subject.replace(/^(Re:\s*|Fwd:\s*)+/i, "").trim();
              if (opts.mode === "reply" || opts.mode === "replyAll") {
                nextSubj = `Re: ${cleanSubj}`;
              } else if (opts.mode === "forward") {
                nextSubj = `Fwd: ${cleanSubj}`;
              }
            }
            openNewComposeTab({
              composeMode: opts.mode,
              replyMeta: { originalMessageId: opts.originalMessageId, inReplyTo: opts.inReplyTo },
              toChips: toList,
              ccChips: ccList,
              showCc: ccList.length > 0 || opts.mode === "new",
              subject: nextSubj,
              bodyHtml: opts.bodyHtml !== undefined ? opts.bodyHtml : DEFAULT_COMPOSE_BODY,
              bodyDirty: false,
            });
          }}
        />
      )}

      {/* UNIFIED DRAFTS TAB (Authorized ERP Drafts + Deduplicated Zoho Drafts) */}
      {activeTab === "drafts" && (
        <div className={`${cardCls} rounded-xl p-4 space-y-3`}>
          {(draftsUnavailable || zohoDraftsError) && (
            <div className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${isDark ? "border-amber-500/40 bg-amber-500/10 text-amber-200" : "border-amber-500/50 bg-amber-50 text-amber-900"}`}>
              <span>
                {draftsUnavailable ? "Could not refresh ERP drafts. " : ""}
                {zohoDraftsError ? `Zoho drafts sync failed: ${zohoDraftsError}` : ""}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (draftsUnavailable) void fetchMailData();
                  if (zohoDraftsError) void loadZohoDrafts(true);
                }}
                className="font-semibold underline cursor-pointer shrink-0"
              >
                Retry sync
              </button>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider opacity-75">
              Drafts ({unifiedDraftsCount})
            </h3>
            {zohoDraftsFolderObj?.folderId && (
              <button
                type="button"
                onClick={() => void loadZohoDrafts(true)}
                disabled={zohoDraftsLoading}
                className="text-[11px] font-medium px-2 py-1 rounded border border-[#DADADA] dark:border-[#363636] cursor-pointer disabled:opacity-50"
              >
                {zohoDraftsLoading ? "Syncing..." : "Sync Zoho Drafts"}
              </button>
            )}
          </div>
          {drafts.length === 0 && uniqueZohoDrafts.length === 0 && !draftsUnavailable && !zohoDraftsLoading ? (
            <p className="text-xs opacity-60 py-6 text-center">No saved email drafts.</p>
          ) : (
            <>
            {drafts.map((d) => (
              <div
                key={d.id}
                className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isDark ? "border-[#363636] bg-[#181818]" : "border-[#DADADA] bg-[#F5F5F5]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${isDark ? "border-[#373F48] bg-[#232A31] text-[#D1D5DB]" : "border-[#AAB1BA] bg-[#FFFFFF] text-[#17191C]"}`}>
                      {d.provider_draft_id ? "Synced" : "ERP"}
                    </span>
                    <div className="text-xs font-medium truncate">{d.subject || "(No subject)"}</div>
                  </div>
                  <div className="text-[11px] opacity-70 truncate mt-0.5">
                    To: {d.to_emails || "Unspecified"} · {d.document_type || "General"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const draftAny = d as any;
                      if (draftAny.mailbox_id) {
                        const mbx = mailboxes.find((m: any) => m.id === draftAny.mailbox_id);
                        if (mbx) setActiveMailbox(mbx);
                      }
                      const restoredAttachments: PendingAttachment[] = Array.isArray(draftAny.attachments)
                        ? draftAny.attachments
                            .filter((a: any) => a && (a.filename || a.name) && (a.base64 || a.storageRefId || a.needsReattach))
                            .map((a: any) => a.needsReattach ? missingDraftFile(String(a.filename || a.name)) : ({
                              id: a.storageRefId ? String(a.storageRefId) : undefined,
                              filename: String(a.filename || a.name),
                              contentType: String(a.contentType || a.mimeType || "application/pdf"),
                              ...(a.storageRefId ? { storageRefId: String(a.storageRefId) } : { base64: String(a.base64) }),
                              sizeBytes: Number(a.sizeBytes || a.size || 0),
                              uploadStatus: "uploaded" as const,
                              uploadProgress: 100,
                            }))
                        : [];
                      const draftCc = parseEmailList(d.cc_emails || "");
                      const draftBcc = parseEmailList(d.bcc_emails || "");
                      openNewComposeTab({
                        draftId: d.id,
                        providerDraftId: d.provider_draft_id || null,
                        draftUpdatedAt: d.updated_at || null,
                        mailboxId: draftAny.mailbox_id || activeMailbox?.id || null,
                        toChips: parseEmailList(d.to_emails || ""),
                        ccChips: draftCc,
                        bccChips: draftBcc,
                        showCc: draftCc.length > 0 || true,
                        showBcc: draftBcc.length > 0,
                        subject: d.subject || "",
                        selectedQuoteNo: d.quotation_no || "",
                        documentType: d.document_type || "General",
                        attachments: restoredAttachments,
                        bodyHtml: d.body_html || "<p></p>",
                        bodyDirty: false,
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer"
                  >
                    Resume
                  </button>
                  {!d.provider_draft_id && (d.mailbox_id || activeMailbox?.id) && activeMailbox?.connection_status === "Connected" && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const syncRes = await fetch("/api/mail/drafts", {
                            method: "POST",
                            headers: getAuthHeaders(),
                            body: JSON.stringify({
                              id: d.id,
                              mailbox_id: d.mailbox_id || activeMailbox?.id,
                              quotation_no: d.quotation_no || null,
                              document_type: d.document_type || "General",
                              to_emails: d.to_emails || "",
                              cc_emails: d.cc_emails || "",
                              bcc_emails: d.bcc_emails || "",
                              subject: d.subject || "",
                              body_html: d.body_html || "<p></p>",
                              attachments: Array.isArray(d.attachments) ? d.attachments : [],
                              expected_updated_at: d.updated_at || null,
                              sync_to_zoho: true,
                            }),
                          });
                          const syncData = await syncRes.json().catch(() => ({}));
                          if (syncRes.ok && syncData?.zohoSynced) {
                            notify.success("Draft synced to Zoho.");
                            draftVersion.current += 1;
                            await fetchMailData();
                            void loadZohoDrafts(false);
                          } else {
                            notify.error(syncData?.zohoSyncError || syncData?.error || "Zoho sync failed. Draft remains safe in ERP.");
                          }
                        } catch {
                          notify.error("Network error syncing draft to Zoho. Draft remains safe in ERP.");
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-[#DADADA] dark:border-[#363636] cursor-pointer"
                      title="Sync this ERP draft to Zoho Mail Drafts"
                    >
                      Sync to Zoho
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      const msg = d.provider_draft_id
                        ? "Delete this synced draft from both ERP and Zoho Mail?"
                        : "Delete this ERP draft?";
                      if (!window.confirm(msg)) return;
                      const response = await fetch(
                        `/api/mail/drafts?id=${encodeURIComponent(d.id)}${d.provider_draft_id ? "&deleteRemote=1" : ""}`,
                        { method: "DELETE", headers: getAuthHeaders() }
                      ).catch(() => null);
                      if (!response?.ok) {
                        notify.error("Draft could not be deleted. Refresh and retry.");
                        return;
                      }
                      draftVersion.current += 1;
                      await fetchMailData();
                      if (d.provider_draft_id) void loadZohoDrafts(false);
                    }}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    title="Delete draft"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
            {uniqueZohoDrafts.map((z) => (
              <div
                key={`zoho_${z.messageId}`}
                className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isDark ? "border-[#363636] bg-[#181818]" : "border-[#DADADA] bg-[#F5F5F5]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${isDark ? "border-[#373F48] bg-[#232A31] text-[#D1D5DB]" : "border-[#AAB1BA] bg-[#FFFFFF] text-[#17191C]"}`}>
                      Zoho
                    </span>
                    <div className="text-xs font-medium truncate">{z.subject || "(No subject)"}</div>
                  </div>
                  <div className="text-[11px] opacity-70 truncate mt-0.5">
                    To: {z.toAddress || "Unspecified"} · {z.receivedTime ? new Date(z.receivedTime).toLocaleDateString() : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      if (!activeMailbox?.id || !zohoDraftsFolderObj?.folderId) return;
                      try {
                        const res = await fetch(
                          `/api/mail/messages?mailboxId=${encodeURIComponent(activeMailbox.id)}&folderId=${encodeURIComponent(zohoDraftsFolderObj.folderId)}&messageId=${encodeURIComponent(String(z.messageId))}`,
                          { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }
                        );
                        const detail = res.ok ? await res.json().catch(() => null) : null;
                        const msg = detail?.message || z;
                        const zCc = parseEmailList(msg.ccAddress || "");
                        const zBcc = parseEmailList(msg.bccAddress || "");
                        // Restore existing Zoho draft attachments on demand (never silently omit!)
                        const restoredZohoAtts: PendingAttachment[] = [];
                        const rawZAtts = Array.isArray(msg.attachments) ? msg.attachments.filter((a: any) => !a?.isInline) : [];
                        for (const za of rawZAtts) {
                          const fn = String(za.attachmentName || za.fileName || za.name || "attachment");
                          const aid = String(za.attachmentId || "");
                          if (!aid) {
                            restoredZohoAtts.push(missingDraftFile(fn));
                            continue;
                          }
                          try {
                            const attResp = await fetch(
                              `/api/mail/messages?mailboxId=${encodeURIComponent(activeMailbox.id)}&folderId=${encodeURIComponent(zohoDraftsFolderObj.folderId)}&messageId=${encodeURIComponent(String(z.messageId))}&attachmentId=${encodeURIComponent(aid)}&download=1&name=${encodeURIComponent(fn)}`,
                              { cache: "no-store", credentials: "same-origin", headers: getAuthHeaders() }
                            );
                            if (!attResp.ok) throw new Error(`HTTP ${attResp.status}`);
                            const blob = await attResp.blob();
                            const ct = String(za.contentType || blob.type || "application/octet-stream");
                            const b64 = await new Promise<string>((resolve, reject) => {
                              const r = new FileReader();
                              r.onload = () => resolve(String(r.result || "").replace(/^data:[^;]+;base64,/, ""));
                              r.onerror = () => reject(new Error("read failed"));
                              r.readAsDataURL(blob);
                            });
                            restoredZohoAtts.push({
                              id: aid,
                              filename: fn,
                              contentType: ct,
                              sizeBytes: blob.size || Number(za.attachmentSize || 0),
                              base64: b64,
                              uploadStatus: "uploaded",
                              uploadProgress: 100,
                            });
                          } catch {
                            restoredZohoAtts.push({
                              filename: fn,
                              contentType: String(za.contentType || "application/octet-stream"),
                              sizeBytes: Number(za.attachmentSize || 0),
                              uploadStatus: "error",
                              uploadError: "Failed to load Zoho draft attachment. Re-attach or retry Resume.",
                            });
                          }
                        }
                        if (restoredZohoAtts.some((a) => a.uploadStatus === "error")) {
                          notify.error("Some Zoho draft attachments failed to load. Re-attach before sending.");
                        }
                        openNewComposeTab({
                          draftId: null,
                          providerDraftId: String(z.messageId),
                          mailboxId: activeMailbox.id,
                          toChips: parseEmailList(msg.toAddress || ""),
                          ccChips: zCc,
                          bccChips: zBcc,
                          showCc: zCc.length > 0 || true,
                          showBcc: zBcc.length > 0,
                          subject: msg.subject || "",
                          attachments: restoredZohoAtts,
                          bodyHtml: msg.htmlContent || "<p></p>",
                          bodyDirty: false,
                        });
                      } catch {
                        notify.error("Could not load Zoho draft. Retry sync.");
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer"
                  >
                    Resume
                  </button>
                  <button
                    onClick={async () => {
                      if (!activeMailbox?.id) return;
                      if (!window.confirm("Delete this draft from Zoho Mail?")) return;
                      const delRes = await fetch(
                        `/api/mail/drafts?deleteRemote=1&mailboxId=${encodeURIComponent(activeMailbox.id)}&providerDraftId=${encodeURIComponent(String(z.messageId))}`,
                        { method: "DELETE", headers: getAuthHeaders() }
                      ).catch(() => null);
                      if (!delRes?.ok) {
                        notify.error("Could not delete Zoho draft. Retry sync.");
                        return;
                      }
                      void loadZohoDrafts(true);
                      notify.success("Zoho draft deleted.");
                    }}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    title="Delete Zoho draft"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
            </>
          )}
        </div>
      )}

      {/* HISTORY TAB */}
      {activeTab === "history" && (
        <div className={`${cardCls} rounded-xl p-4 space-y-2 overflow-x-auto`}>
          {history.length === 0 ? (
            <p className="text-xs opacity-60 py-6 text-center">No sent email history recorded yet.</p>
          ) : (
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead>
                <tr className={`border-b ${isDark ? "border-[#363636] text-[#B5B5B5]" : "border-[#DADADA] text-[#525252]"}`}>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">To</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Document</th>
                  <th className="py-2 pr-3">Sent By</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className={`border-b ${isDark ? "border-[#363636]/70" : "border-[#DADADA]"}`}>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium uppercase ${
                          h.status === "sent" ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-400" : "bg-rose-500/15 text-rose-500 dark:text-rose-400"
                        }`}
                      >
                        {h.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 max-w-[180px] truncate">{h.to_emails}</td>
                    <td className="py-2.5 pr-3 max-w-[260px] truncate font-medium">{h.subject}</td>
                    <td className="py-2.5 pr-3">{h.quotation_no || h.document_type || "-"}</td>
                    <td className="py-2.5 pr-3">{h.sent_by}</td>
                    <td className="py-2.5 opacity-70 whitespace-nowrap">
                      <Clock className="w-3 h-3 inline mr-1" />
                      {h.sent_at ? new Date(h.sent_at).toLocaleString() : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TEMPLATES TAB */}
      {activeTab === "templates" && (
        <div className={`${cardCls} rounded-xl p-4 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider opacity-75">
                Email Templates ({uniqueTemplates.length})
              </h3>
              <p className="text-[11px] opacity-60 mt-0.5">
                Zoho Mail template sync requires ZohoMail.templates OAuth scope (not enabled). Showing ERP templates.
              </p>
            </div>
            {canManageTemplates && (
              <button
                onClick={() =>
                  setEditingTpl({
                    name: "",
                    category: "General",
                    subject_template: "",
                    body_html: "<p>Dear {{client_contact}},</p><p></p>",
                  })
                }
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA] text-[#FFFFFF] dark:text-[#080808] cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> New Template
              </button>
            )}
          </div>
          {editingTpl && (
            <div className={`p-4 rounded-xl border space-y-3 ${isDark ? "border-[#363636] bg-[#181818]" : "border-[#DADADA] bg-[#F5F5F5]"}`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Template Name"
                  value={editingTpl.name || ""}
                  onChange={(e) => setEditingTpl({ ...editingTpl, name: e.target.value })}
                  className={`px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                />
                <input
                  type="text"
                  placeholder="Category"
                  value={editingTpl.category || ""}
                  onChange={(e) => setEditingTpl({ ...editingTpl, category: e.target.value })}
                  className={`px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                />
              </div>
              <input
                type="text"
                placeholder="Subject Template"
                value={editingTpl.subject_template || ""}
                onChange={(e) => setEditingTpl({ ...editingTpl, subject_template: e.target.value })}
                className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
              />
              <textarea
                rows={4}
                placeholder="HTML Body"
                value={editingTpl.body_html || ""}
                onChange={(e) => setEditingTpl({ ...editingTpl, body_html: e.target.value })}
                className={`w-full px-3 py-2 rounded-lg border text-xs font-mono ${inputCls}`}
              />
              <div className="flex justify-end gap-2">
                <button onClick={() => setEditingTpl(null)} className="px-3 py-1.5 rounded-lg text-xs border border-[#DADADA] dark:border-[#363636] cursor-pointer">
                  Cancel
                </button>
                <button onClick={saveTemplate} className="px-4 py-1.5 rounded-lg text-xs font-medium border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] cursor-pointer">
                  Save Template
                </button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {uniqueTemplates.map((t) => (
              <div
                key={t.id}
                className={`p-3 rounded-lg border flex flex-col justify-between gap-2 ${
                  isDark ? "border-[#363636] bg-[#181818]" : "border-[#DADADA] bg-[#F5F5F5]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">{t.name}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded border ${isDark ? "bg-[#101010] border-[#363636] text-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#525252]"}`}>{t.category}</span>
                  </div>
                  <div className="text-[11px] opacity-70 mt-1 truncate">{t.subject_template || t.subject}</div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button onClick={() => applyTemplate(t)} className="px-2.5 py-1 rounded text-[11px] font-medium border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer">
                    Use Template
                  </button>
                  {canManageTemplates && (
                    <button onClick={() => setEditingTpl(t)} className="px-2.5 py-1 rounded text-[11px] border border-[#DADADA] dark:border-[#363636] cursor-pointer">
                      Edit
                    </button>
                  )}
                  {canManageTemplates && !t.is_default && (
                    <button onClick={() => deleteTemplate(t.id)} className="p-1 text-rose-500 hover:bg-rose-500/10 rounded cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DYNAMIC SIGNATURE GENERATOR & MANAGEMENT */}
      {activeTab === "signatures" && (
        <SignatureGeneratorPanel
          theme={theme}
          isAdmin={(currentUser.role || "").toLowerCase() === "admin"}
          mailboxes={mailboxes}
          activeMailboxId={activeMailbox?.id || ""}
          onSaved={fetchMailData}
        />
      )}

      {activeTab === "campaigns" && showCampaignsTab && (
        <LazyMailCampaignsView
          theme={theme}
          currentUser={currentUser}
          onOpenHelpGuide={onOpenHelpGuide}
          onEmailReport={(info) => {
            openNewComposeTab({
              documentType: "General",
              toChips: [],
              ccChips: parseEmailList(zohoStatus?.defaultCc),
              showCc: false,
              subject: `${info.title} (${info.reportRef}) - ${info.periodLabel}`,
              bodyHtml: `<p>Dear Team,</p><p>Please review the Campaign Performance Report <strong>${info.title}</strong> (Reference: <code>${info.reportRef}</code>) covering <strong>${info.periodLabel}</strong>.</p><p>Generated in AVEN360 ERP.</p>`,
              bodyDirty: false,
              attachments: info.pdfAttachment ? [info.pdfAttachment] : [],
            });
            setActiveTab("compose");
          }}
        />
      )}
        </div>
      </div>

      {/* Email Preview Modal */}
      {previewOpen && activeComposeTab && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white text-zinc-900 rounded-xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b flex items-center justify-between bg-slate-50 gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium truncate">{activeComposeTab.subject || "(No Subject)"}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  To: {commitRecipientText(activeComposeTab.toChips, activeComposeTab.toInput).nextChips.join(", ") || "-"}
                </div>
              </div>
              <button onClick={() => setPreviewOpen(false)} className="p-1.5 rounded hover:bg-slate-200 cursor-pointer shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 bg-white text-zinc-900">
              <div
                className="aven-email-content"
                dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(buildFinalEmailHtml(activeComposeTab)) }}
              />
            </div>
          </div>
        </div>
      )}
      {/* Contextual aMail Quick Guide Modal */}
      {mailHelpOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className={`${cardCls} max-w-md w-full rounded-xl p-4 space-y-3 text-xs shadow-2xl`}>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <HelpCircle className="w-4 h-4" /> aMail Quick Guide
              </h4>
              <button type="button" onClick={() => setMailHelpOpen(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <ul className="space-y-1.5 text-zinc-500 dark:text-zinc-300">
              <li><strong className="text-zinc-900 dark:text-white">Compose &amp; Multi-Tab:</strong> Click <strong>Compose</strong> to write up to 5 concurrent emails without losing drafts.</li>
              <li><strong className="text-zinc-900 dark:text-white">Recipients:</strong> Type email addresses and press <kbd className="px-1 border rounded">Enter</kbd>, comma, or click suggestions to add recipient chips.</li>
              <li><strong className="text-zinc-900 dark:text-white">Send ERP Docs:</strong> Inside Compose, use <strong>Attach ERP Doc</strong> to send Quotations, PIs, Tax Invoices, or Approved POs as vector PDFs.</li>
              <li><strong className="text-zinc-900 dark:text-white">Reply / Reply All / Forward:</strong> Select any email in your folder and use the sticky top toolbar to respond or preview attachments.</li>
            </ul>
            <div className="flex justify-end gap-2 pt-1">
              {onOpenHelpGuide && (
                <button
                  type="button"
                  onClick={() => { setMailHelpOpen(false); onOpenHelpGuide("amail"); }}
                  className="px-3 py-1.5 rounded-lg border border-[#DADADA] dark:border-[#363636] text-[11px] font-medium cursor-pointer"
                >
                  Open Full aHelp Guides
                </button>
              )}
              <button
                type="button"
                onClick={() => setMailHelpOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {unifiedPickerOpen && activeComposeTab && (
        <UnifiedContactPickerModal
          isOpen={unifiedPickerOpen}
          onClose={() => setUnifiedPickerOpen(false)}
          theme={theme}
          mode="email"
          title="Pick Email Recipient (Directory & Google Contacts)"
          onSelect={(c: PickedUnifiedContact) => {
            if (!c.email) return;
            const nextEmail = c.email.trim().toLowerCase();
            updateComposeTab(activeComposeTab.tabId, (t) => ({
              ...t,
              toChips: t.toChips.includes(nextEmail) ? t.toChips : [...t.toChips, nextEmail],
            }));
          }}
        />
      )}
    </div>
  );
}
