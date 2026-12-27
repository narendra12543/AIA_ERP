"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import ConnectDetailsPanel from "./ConnectDetailsPanel";
import {
  Archive,
  ArrowLeft,
  AtSign,
  Bell,
  BellOff,
  Bookmark,
  Briefcase,
  Calendar,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  Edit2,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flag,
  FolderOpen,
  Forward,
  Hash,
  HelpCircle,
  History,
  Image as ImageIcon,
  Info,
  Link as LinkIcon,
  Loader2,
  Lock,
  LogOut,
  MailCheck,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Paperclip,
  Phone,
  PhoneCall,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Smile,
  Star,
  Trash2,
  UserPlus,
  Users,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission } from "../lib/permissions";
import { captureOrPickNativeMedia, isCapacitorNative } from "../lib/native-bridge";
import { Camera } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { unlockCallAudio } from "../lib/call-sounds";
import GoogleMeetOnboardingModal, {
  clearPendingMeetAction,
  peekPendingMeetAction,
  type PendingMeetAction,
} from "./GoogleMeetOnboardingModal";

const LazyCalendarWorkspace = dynamic(() => import("./CalendarWorkspace"), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-[#525252] dark:text-[#B5B5B5]">Loading aCalendar...</div>,
});

const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });
const LazyConnectMeetingModal = dynamic(() => import("./ConnectMeetingModal"), { ssr: false });
const LazyAiAssistControl = dynamic(() => import("./AiAssistControl"), { ssr: false });

interface ConnectWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  enableCalendar?: boolean;
  initialSection?: string;
  onNavigateModule?: (view: string, ctx?: any) => void;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
  onOpenHelpGuide?: (topic?: string) => void;
}

type ConnectSection =
  | "messages"
  | "channels"
  | "meetings"
  | "calendar"
  | "announcements"
  | "files"
  | "saved"
  | "activity"
  | "requests";

type ConvQuickFilter = "all" | "unread" | "mentions" | "favorites" | "groups" | "meetings";
type ThreadSubTab = "chat" | "files" | "photos";

interface LocalQueuedMsg {
  clientMsgId: string;
  bodyText: string;
  attachments: any[];
  status: "sending" | "failed";
  error?: string;
}

function getInitials(name?: string): string {
  const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDateLabelIST(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const fmt = (x: Date) =>
    x.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const key = fmt(d);
  if (key === fmt(now)) return "Today";
  const yest = new Date(now.getTime() - 86400 * 1000);
  if (key === fmt(yest)) return "Yesterday";
  return d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
}

export default function ConnectWorkspace({
  theme,
  currentUser,
  enableCalendar = true,
  initialSection,
  onNavigateModule,
  onEmailReport,
  onOpenHelpGuide,
}: ConnectWorkspaceProps) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const subCls = isDark
    ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C]";
  const popoverCls = isDark
    ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5] shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_12px_28px_rgba(17,20,24,0.12)]";
  const inputCls = isDark
    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder-[#AAB5C1]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D]";
  const mutedCls = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";

  const canMessage = hasPermission(currentUser, "connect.message");
  const canAnnouncements = hasPermission(currentUser, "connect.announcements");
  const canCreateChannels = hasPermission(currentUser, "connect.channels_manage") || hasPermission(currentUser, "connect.manage");
  const canSyncOrg = hasPermission(currentUser, "connect.manage") || hasPermission(currentUser, "users.manage");
  const canViewCalendar = enableCalendar && hasPermission(currentUser, "calendar.view");
  const canRequestReports = hasPermission(currentUser, "reports.request");

  const [section, setSection] = useState<ConnectSection>(() =>
    initialSection && ["messages", "channels", "meetings", "calendar", "announcements", "files", "saved", "activity", "requests"].includes(initialSection)
      ? (initialSection as ConnectSection)
      : "messages"
  );

  useEffect(() => {
    if (initialSection && ["messages", "channels", "meetings", "calendar", "announcements", "files", "saved", "activity", "requests"].includes(initialSection)) {
      setSection(initialSection as ConnectSection);
    }
  }, [initialSection]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<any[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>("");
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [messages, setMessages] = useState<any[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<string | null>(null);
  const [msgFilter, setMsgFilter] = useState<"all" | "pinned" | "saved">("all");
  const [threadSubTab, setThreadSubTab] = useState<ThreadSubTab>("chat");
  const [queuedMsgs, setQueuedMsgs] = useState<LocalQueuedMsg[]>([]);

  // Resizable & Collapsible layout state
  const [listWidth, setListWidth] = useState<number>(300);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [quickFilter, setQuickFilter] = useState<ConvQuickFilter>("all");
  const [showHiddenOrArchived, setShowHiddenOrArchived] = useState(false);
  const [convMenuId, setConvMenuId] = useState<string | null>(null);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [threadHeaderMenuOpen, setThreadHeaderMenuOpen] = useState(false);
  const [listSearchOpen, setListSearchOpen] = useState(false);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearchQ, setThreadSearchQ] = useState("");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [helpSheetOpen, setHelpSheetOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [activeMobileMsgMenuId, setActiveMobileMsgMenuId] = useState<string | null>(null);
  const [unreadWatermarkCount, setUnreadWatermarkCount] = useState<number>(0);

  // Composer state
  const [composerText, setComposerText] = useState("");
  const [replyTo, setReplyTo] = useState<any | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [stagedMentions, setStagedMentions] = useState<string[]>([]);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [erpPickerOpen, setErpPickerOpen] = useState(false);
  const [erpSearchQ, setErpSearchQ] = useState("");
  const [erpRecordResults, setErpRecordResults] = useState<any[]>([]);
  const [stagedErpRefs, setStagedErpRefs] = useState<any[]>([]);
  const [stagedAttachments, setStagedAttachments] = useState<any[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [failedUploadFile, setFailedUploadFile] = useState<File | null>(null);
  const [uploadErrorMsg, setUploadErrorMsg] = useState<string>("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [convMeetingModalMode, setConvMeetingModalMode] = useState<"meet_now" | "schedule" | null>(null);
  const [callOnboardingOpen, setCallOnboardingOpen] = useState(false);
  const [callOnboardingState, setCallOnboardingState] = useState<{
    connectionState?: string;
    error?: string | null;
    pending?: Omit<PendingMeetAction, "savedAt"> | null;
  }>({});
  const [startingCallMode, setStartingCallMode] = useState<"audio" | "video" | null>(null);

  // Search / directory / vault / activity + paginated file history
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[] | null>(null);
  const [filesVault, setFilesVault] = useState<any[]>([]);
  const [filesVaultHasMore, setFilesVaultHasMore] = useState(false);
  const [filesVaultOffset, setFilesVaultOffset] = useState(0);
  const [convFiles, setConvFiles] = useState<any[]>([]);
  const [convFilesHasMore, setConvFilesHasMore] = useState(false);
  const [convFilesOffset, setConvFilesOffset] = useState(0);
  const [activityFeed, setActivityFeed] = useState<any[]>([]);

  // Modals
  const [newModalType, setNewModalType] = useState<"dm" | "group" | "channel" | null>(null);
  const [newConvName, setNewConvName] = useState("");
  const [newGroupCategory, setNewGroupCategory] = useState<"custom" | "project" | "department">("custom");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [manageMembersOpen, setManageMembersOpen] = useState(false);
  const [renameGroupVal, setRenameGroupVal] = useState("");
  const [previewFile, setPreviewFile] = useState<{ fileId: string; name: string; mimeType: string } | null>(null);
  const [structuredPreview, setStructuredPreview] = useState<any | null>(null);
  const [loadingStructuredPreview, setLoadingStructuredPreview] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<any | null>(null);
  const [forwardTargetConvId, setForwardTargetConvId] = useState<string>("");
  const [forwardNote, setForwardNote] = useState("");
  const [detailsModalData, setDetailsModalData] = useState<any | null>(null);
  const [reportMsgModal, setReportMsgModal] = useState<any | null>(null);
  const [reportReason, setReportReason] = useState("Policy violation / inappropriate content");

  const [presenceStatus, setPresenceStatus] = useState<"online" | "busy" | "dnd">("online");
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [requestAuditLogs, setRequestAuditLogs] = useState<{ requestId: string; logs: any[] } | null>(null);

  // Report Requests state
  const [reportRequests, setReportRequests] = useState<any[]>([]);
  const [newReqOpen, setNewReqOpen] = useState(false);
  const [reqTitle, setReqTitle] = useState("");
  const [reqModule, setReqModule] = useState<"finance" | "quotations" | "purchase_orders" | "expenses">("finance");
  const [reqType, setReqType] = useState("order_register");
  const [reqAssigneeId, setReqAssigneeId] = useState("");
  const [reqInstructions, setReqInstructions] = useState("");
  const [reqDueDate, setReqDueDate] = useState("");
  const [reqPriority, setReqPriority] = useState<"Low" | "Normal" | "High">("Normal");

  const listScrollRef = useRef<HTMLDivElement>(null);
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const savedListScrollTopRef = useRef<number>(0);
  const msgAbortRef = useRef<AbortController | null>(null);
  const filesAbortRef = useRef<AbortController | null>(null);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const loadSeqRef = useRef<number>(0);
  const filesSeqRef = useRef<number>(0);
  const convMsgCacheRef = useRef<Map<string, any[]>>(new Map());
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncIsoRef = useRef<string | null>(null);
  const resizingRef = useRef(false);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefsHydratedRef = useRef(false);

  const filteredConversations = useMemo(() => {
    let list = [...conversations];
    if (section === "announcements") list = list.filter((c) => c.conv_type === "announcement");
    else if (section === "channels") list = list.filter((c) => c.conv_type === "channel" || c.conv_type === "group");

    if (!showHiddenOrArchived) {
      list = list.filter((c) => !c.is_hidden && !c.is_archived);
    }

    if (quickFilter === "unread") {
      list = list.filter((c) => Number(c.unread_count || 0) > 0 || Boolean(c.marked_unread));
    } else if (quickFilter === "mentions") {
      list = list.filter((c) => Number(c.mention_unread_count || 0) > 0);
    } else if (quickFilter === "favorites") {
      list = list.filter((c) => Boolean(c.is_favorite));
    } else if (quickFilter === "groups") {
      list = list.filter((c) => c.conv_type === "group" || c.conv_type === "channel");
    } else if (quickFilter === "meetings") {
      list = list.filter((c) => Boolean(c.linked_meeting) || c.group_category === "meeting");
    }
    return list;
  }, [conversations, section, showHiddenOrArchived, quickFilter]);

  const categorizedGroups = useMemo(() => {
    const favs = filteredConversations.filter((c) => c.is_favorite && !c.is_hidden && !c.is_archived);
    const favIds = new Set(favs.map((c) => c.id));
    const rest = filteredConversations.filter((c) => !favIds.has(c.id) && !c.is_hidden && !c.is_archived);
    const hiddenArch = showHiddenOrArchived
      ? filteredConversations.filter((c) => c.is_hidden || c.is_archived)
      : [];

    const announcements = rest.filter((c) => c.conv_type === "announcement");
    const dms = rest.filter((c) => c.conv_type === "dm");
    const groups = rest.filter((c) => c.conv_type === "group");
    const channels = rest.filter((c) => c.conv_type === "channel");

    const sections: Array<{ key: string; title: string; items: any[] }> = [];
    if (favs.length) sections.push({ key: "fav", title: "Favourites", items: favs });
    if (announcements.length) sections.push({ key: "ann", title: "Announcements", items: announcements });
    if (dms.length) sections.push({ key: "dm", title: "Recent Chats", items: dms });
    if (groups.length) sections.push({ key: "grp", title: "Groups & Departments", items: groups });
    if (channels.length) sections.push({ key: "ch", title: "Channels", items: channels });
    if (hiddenArch.length) sections.push({ key: "hid", title: "Hidden & Archived", items: hiddenArch });
    return sections;
  }, [filteredConversations, showHiddenOrArchived]);

  const selectedConv = useMemo(
    () => filteredConversations.find((c) => c.id === selectedConvId) || null,
    [filteredConversations, selectedConvId]
  );

  const getConvTitle = useCallback(
    (c: any) => {
      if (!c) return "Conversation";
      if (c.conv_type === "dm") {
        const other = Array.isArray(c.participants)
          ? c.participants.find((p: any) => p.userId !== currentUser.id)
          : null;
        return other?.name || c.name || "Direct Message";
      }
      return c.name || "Group";
    },
    [currentUser.id]
  );

  const loadConversationsAndDirectory = useCallback(async () => {
    try {
      const qs = showHiddenOrArchived ? "?archived=1" : "";
      const [cRes, dRes] = await Promise.all([
        fetch(`/api/connect/conversations${qs}`, { cache: "no-store" }),
        fetch("/api/connect/conversations?mode=directory", { cache: "no-store" }),
      ]);
      if (cRes.ok) {
        const j = await cRes.json();
        const rows = Array.isArray(j.conversations) ? j.conversations : [];
        setConversations(rows);
        if (j.myPresence?.presence_status) setPresenceStatus(j.myPresence.presence_status);
        if (!prefsHydratedRef.current && j.layoutPrefs) {
          prefsHydratedRef.current = true;
          if (typeof j.layoutPrefs.connectPanelWidth === "number") {
            setListWidth(j.layoutPrefs.connectPanelWidth);
          }
          // Keep Conversation Details collapsed by default unless explicitly toggled open during session
          setDetailsOpen(false);
        }
      }
      if (dRes.ok) {
        const dj = await dRes.json();
        setDirectoryUsers(Array.isArray(dj.users) ? dj.users : []);
      }
    } catch {}
  }, [showHiddenOrArchived]);

  const scrollToBottomSmooth = useCallback((instant = false) => {
    const el = feedScrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: instant ? "auto" : "smooth" });
    });
  }, []);

  const loadMessages = useCallback(
    async (convId: string, opts?: { incremental?: boolean; cursor?: string }) => {
      if (!convId) return;
      const reqSeq = ++loadSeqRef.current;
      if (!opts?.incremental) {
        msgAbortRef.current?.abort();
        // Instant cached-first render for recently viewed threads
        if (!opts?.cursor) {
          const cached = convMsgCacheRef.current.get(convId);
          if (cached && cached.length > 0 && msgFilter === "all" && section !== "saved") {
            setMessages(cached);
          }
        }
      }
      const ctrl = new AbortController();
      if (!opts?.incremental) msgAbortRef.current = ctrl;

      const qs = new URLSearchParams({
        conversationId: convId,
        limit: "35",
        filter: section === "saved" ? "saved" : msgFilter,
      });
      if (opts?.incremental && lastSyncIsoRef.current) {
        qs.set("since", lastSyncIsoRef.current);
      } else if (opts?.cursor) {
        qs.set("cursor", opts.cursor);
      }

      const feedEl = feedScrollRef.current;
      const prevHeight = feedEl ? feedEl.scrollHeight : 0;
      const prevScrollTop = feedEl ? feedEl.scrollTop : 0;
      const wasNearBottom = feedEl ? feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 90 : true;

      try {
        const res = await fetch(`/api/connect/messages?${qs.toString()}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!res.ok || ctrl.signal.aborted) return;
        if (!opts?.incremental && reqSeq !== loadSeqRef.current) return;
        const json = await res.json();
        if (!opts?.incremental && reqSeq !== loadSeqRef.current) return;
        const fetched = Array.isArray(json.messages) ? json.messages : [];
        if (json.syncTimestamp) lastSyncIsoRef.current = json.syncTimestamp;

        if (opts?.incremental) {
          if (fetched.length > 0) {
            setMessages((prev) => {
              const map = new Map(prev.map((m) => [m.id, m]));
              for (const m of fetched) map.set(m.id, m);
              const next = Array.from(map.values()).sort(
                (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
              );
              if (msgFilter === "all" && section !== "saved") {
                convMsgCacheRef.current.set(convId, next.slice(-60));
                if (convMsgCacheRef.current.size > 20) {
                  const firstKey = convMsgCacheRef.current.keys().next().value;
                  if (firstKey) convMsgCacheRef.current.delete(firstKey);
                }
              }
              return next;
            });
            if (wasNearBottom) scrollToBottomSmooth();
          }
        } else if (opts?.cursor) {
          setMessages((prev) => {
            const existingIds = new Set(prev.map((x) => x.id));
            const uniqueOlder = fetched.filter((x: any) => !existingIds.has(x.id));
            return [...uniqueOlder, ...prev];
          });
          setHasMoreHistory(Boolean(json.hasMore));
          setOldestCursor(json.oldestCursor || null);
          // Preserve exact scroll position after older messages prepend and React commits DOM
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (feedScrollRef.current) {
                const newHeight = feedScrollRef.current.scrollHeight;
                feedScrollRef.current.scrollTop = Math.max(0, prevScrollTop + (newHeight - prevHeight));
              }
            });
          });
        } else {
          setMessages(fetched);
          if (msgFilter === "all" && section !== "saved") {
            convMsgCacheRef.current.set(convId, fetched.slice(-60));
            if (convMsgCacheRef.current.size > 20) {
              const firstKey = convMsgCacheRef.current.keys().next().value;
              if (firstKey) convMsgCacheRef.current.delete(firstKey);
            }
          }
          setHasMoreHistory(Boolean(json.hasMore));
          setOldestCursor(json.oldestCursor || null);
          scrollToBottomSmooth(true);
          const lastId = fetched[fetched.length - 1]?.id;
          void fetch("/api/connect/messages", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_read", conversationId: convId, lastMessageId: lastId }),
          }).then(() => {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId ? { ...c, unread_count: 0, marked_unread: false, mention_unread_count: 0 } : c
              )
            );
          });
        }
      } catch {}
    },
    [msgFilter, section, scrollToBottomSmooth]
  );

  const loadConvFiles = useCallback(async (convId: string, reset = true) => {
    if (!convId) {
      setConvFiles([]);
      setConvFilesHasMore(false);
      setConvFilesOffset(0);
      return;
    }
    const seq = ++filesSeqRef.current;
    if (reset) filesAbortRef.current?.abort();
    const ctrl = new AbortController();
    if (reset) filesAbortRef.current = ctrl;
    const offset = reset ? 0 : convFilesOffset;
    try {
      const r = await fetch(
        `/api/connect/conversations?mode=files&conversationId=${encodeURIComponent(convId)}&limit=24&offset=${offset}`,
        { cache: "no-store", signal: ctrl.signal }
      );
      if (!r.ok || ctrl.signal.aborted || seq !== filesSeqRef.current) return;
      const j = await r.json();
      if (seq !== filesSeqRef.current) return;
      const rows = Array.isArray(j.files) ? j.files : [];
      setConvFiles((prev) => (reset ? rows : [...prev, ...rows.filter((x: any) => !prev.some((p) => p.id === x.id))]));
      setConvFilesHasMore(Boolean(j.hasMore));
      setConvFilesOffset(Number(j.nextOffset || 0));
    } catch {}
  }, [convFilesOffset]);

  const handleInitiateCall = async (callMode: "audio" | "video", convOverride?: any) => {
    const conv = convOverride || conversations.find((c) => c.id === selectedConvId);
    if (!conv?.id || startingCallMode) return;
    setStartingCallMode(callMode);
    void unlockCallAudio();
    try {
      const titleLabel = `${callMode === "audio" ? "Audio Call" : "Video Call"} — ${getConvTitle(conv)}`;
      const res = await fetch("/api/connect/calls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conv.id,
          callMode,
          title: titleLabel,
          idempotencyKey: `call_${currentUser.id}_${conv.id}_${callMode}_${Math.floor(Date.now() / 5000)}`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          json.code === "GOOGLE_EMPLOYEE_NOT_CONNECTED" ||
          json.code === "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
        ) {
          setCallOnboardingState({
            connectionState: json.connectionState || "not_connected",
            error: json.error || null,
            pending: {
              returnView: "connect",
              kind: callMode === "audio" ? "call_audio" : "call_video",
              conversationId: conv.id,
              conversationTitle: getConvTitle(conv),
              title: titleLabel,
            },
          });
          setCallOnboardingOpen(true);
          return;
        }
        notify.error(json.error || "Unable to initiate call.");
        return;
      }
      window.dispatchEvent(new Event("aven:calls-refresh"));
      await Promise.all([loadMessages(conv.id), loadConversationsAndDirectory()]);
      notify.success(
        callMode === "audio"
          ? "Ringing participants (Audio Google Meet)."
          : "Ringing participants (Video Google Meet)."
      );
    } finally {
      setStartingCallMode(null);
    }
  };

  useEffect(() => {
    const restored = peekPendingMeetAction(currentUser.id);
    if (!restored) return;
    if (restored.returnView === "calendar") {
      setSection(restored.kind === "schedule" || restored.kind === "meet_now" ? "meetings" : "calendar");
      return;
    }
    if (restored.returnView !== "connect" || conversations.length === 0) return;
    const conv = conversations.find((c) => c.id === restored.conversationId);
    if (!conv) return;
    setSelectedConvId(conv.id);
    if (restored.kind === "meet_now" || restored.kind === "schedule") {
      setConvMeetingModalMode(restored.kind);
    } else if (restored.kind === "call_audio" || restored.kind === "call_video") {
      clearPendingMeetAction(currentUser.id);
      notify.info("Google Meet connected — click Audio or Video Call to ring.");
    }
  }, [currentUser.id, conversations]);

  // Ensure section transitions clear stale selections, cancel obsolete fetches, and never expose unrelated threads
  useEffect(() => {
    const isChatSec = section === "messages" || section === "channels" || section === "announcements" || section === "saved";
    if (!isChatSec) return;
    if (selectedConvId && filteredConversations.some((c) => c.id === selectedConvId)) return;

    msgAbortRef.current?.abort();
    filesAbortRef.current?.abort();
    setMessages([]);
    setConvFiles([]);
    setConvFilesHasMore(false);
    setStagedAttachments([]);
    setStagedErpRefs([]);
    setReplyTo(null);
    setEditingMsgId(null);
    setThreadSearchOpen(false);
    setThreadSearchQ("");

    const nextId = filteredConversations[0]?.id || "";
    setSelectedConvId(nextId);
    if (!nextId) setMobileShowThread(false);
  }, [section, filteredConversations, selectedConvId]);

  useEffect(() => {
    void loadConversationsAndDirectory();
  }, [loadConversationsAndDirectory]);

  useEffect(() => {
    if (!selectedConvId) return;
    if (!filteredConversations.some((c) => c.id === selectedConvId)) return;
    lastSyncIsoRef.current = null;
    const conv = filteredConversations.find((c) => c.id === selectedConvId);
    setUnreadWatermarkCount(Number(conv?.unread_count || 0));
    setThreadSubTab("chat");
    setThreadSearchOpen(false);
    setThreadSearchQ("");
    void loadMessages(selectedConvId);
    void loadConvFiles(selectedConvId, true);
  }, [selectedConvId, msgFilter, section, loadMessages]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close menus on outside click
  useEffect(() => {
    if (!convMenuId && !newMenuOpen && !threadHeaderMenuOpen && !filterPopoverOpen && !headerMoreOpen && !emojiPickerOpen) return;
    const h = () => {
      setConvMenuId(null);
      setNewMenuOpen(false);
      setThreadHeaderMenuOpen(false);
      setFilterPopoverOpen(false);
      setHeaderMoreOpen(false);
      setEmojiPickerOpen(false);
    };
    window.addEventListener("click", h);
    return () => window.removeEventListener("click", h);
  }, [convMenuId, newMenuOpen, threadHeaderMenuOpen, filterPopoverOpen, headerMoreOpen, emojiPickerOpen]);

  // Restore server/session draft when changing conversations
  useEffect(() => {
    if (!selectedConvId || typeof window === "undefined") return;
    const convDraft = conversations.find((c) => c.id === selectedConvId)?.draft_text || "";
    const localDraft = sessionStorage.getItem(`aven_connect_draft_${selectedConvId}`) || "";
    setComposerText(localDraft || convDraft);
  }, [selectedConvId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-size multiline composer textarea capped at 112px (max-h-28); keep single compact row when empty
  useEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    if (!composerText) {
      el.style.height = "34px";
      return;
    }
    el.style.height = "auto";
    const nextH = Math.min(Math.max(el.scrollHeight, 34), 112);
    el.style.height = `${nextH}px`;
  }, [composerText, selectedConvId, threadSubTab]);

  // Persist composer draft to sessionStorage & debounced backend
  useEffect(() => {
    if (!selectedConvId || typeof window === "undefined") return;
    sessionStorage.setItem(`aven_connect_draft_${selectedConvId}`, composerText);
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      void fetch("/api/connect/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_draft", conversationId: selectedConvId, draftText: composerText }),
      }).catch(() => {});
    }, 1100);
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, [composerText, selectedConvId]);

  // Resizable panel pointer drag handlers
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(440, Math.max(220, listWidth + e.movementX));
      setListWidth(next);
    };
    const onUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      document.body.style.userSelect = "";
      void fetch("/api/connect/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_layout_prefs", connectPanelWidth: listWidth, connectDetailsOpen: detailsOpen }),
      }).catch(() => {});
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [listWidth, detailsOpen]);

  // Adaptive visibility-aware polling (4s visible -> paused hidden)
  useEffect(() => {
    if (section !== "messages" && section !== "channels" && section !== "announcements" && section !== "saved") return;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (selectedConvId) {
        void loadMessages(selectedConvId, { incremental: true });
      }
      void loadConversationsAndDirectory();
    }, 4500);
    return () => clearInterval(interval);
  }, [section, selectedConvId, loadMessages, loadConversationsAndDirectory]);

  useEffect(() => {
    if (section === "files") {
      fetch("/api/connect/conversations?mode=files&limit=24&offset=0", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.files) {
            setFilesVault(j.files);
            setFilesVaultHasMore(Boolean(j.hasMore));
            setFilesVaultOffset(Number(j.nextOffset || 0));
          }
        })
        .catch(() => {});
    }
    if (section === "activity") {
      fetch("/api/connect/conversations?mode=activity", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.activities) setActivityFeed(j.activities);
        })
        .catch(() => {});
    }
    if (section === "requests") {
      fetch("/api/reports/requests", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.requests) setReportRequests(j.requests);
        })
        .catch(() => {});
    }
  }, [section]);

  async function sendMessageWithId(
    clientMsgId: string,
    textVal: string,
    attachVal: any[],
    mentionIds: string[] = [],
    erpRefsVal: any[] = [],
    parentId?: string
  ) {
    if (!selectedConvId) return;
    try {
      const res = await fetch("/api/connect/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: selectedConvId,
          clientMsgId,
          bodyText: textVal,
          parentMessageId: parentId || undefined,
          attachments: attachVal,
          mentions: mentionIds,
          erpRefs: erpRefsVal,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setQueuedMsgs((prev) =>
          prev.map((q) => (q.clientMsgId === clientMsgId ? { ...q, status: "failed", error: json.error || "Send failed" } : q))
        );
        return;
      }
      setQueuedMsgs((prev) => prev.filter((q) => q.clientMsgId !== clientMsgId));
      if (json.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === json.message.id)) return prev;
          return [...prev, json.message];
        });
        scrollToBottomSmooth();
      }
    } catch {
      setQueuedMsgs((prev) =>
        prev.map((q) => (q.clientMsgId === clientMsgId ? { ...q, status: "failed", error: "Network error" } : q))
      );
    }
  }

  async function submitComposer() {
    const txt = composerText.trim();
    if ((!txt && stagedAttachments.length === 0 && stagedErpRefs.length === 0) || !selectedConvId) return;

    const clientMsgId = `cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const attachCopy = [...stagedAttachments];
    const mentionCopy = [...stagedMentions];
    const erpCopy = [...stagedErpRefs];
    const parentIdCopy = replyTo?.id;

    setQueuedMsgs((prev) => [
      ...prev,
      { clientMsgId, bodyText: txt || erpCopy[0]?.title || attachCopy[0]?.name || "Shared file", attachments: attachCopy, status: "sending" },
    ]);
    setComposerText("");
    setStagedAttachments([]);
    setStagedMentions([]);
    setStagedErpRefs([]);
    setReplyTo(null);
    setUnreadWatermarkCount(0);
    if (typeof window !== "undefined") sessionStorage.removeItem(`aven_connect_draft_${selectedConvId}`);
    await sendMessageWithId(clientMsgId, txt, attachCopy, mentionCopy, erpCopy, parentIdCopy);
  }

  async function handleUploadAttachment(file: File) {
    setUploadingFile(true);
    setUploadProgress(0);
    setFailedUploadFile(null);
    setUploadErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("sourceModule", "connect");

      const json = await new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        uploadXhrRef.current = xhr;
        xhr.open("POST", "/api/connect/files");
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => {
          let parsed: any = {};
          try {
            parsed = JSON.parse(xhr.responseText || "{}");
          } catch {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
          else reject(new Error(parsed.error || `Upload failed (HTTP ${xhr.status}).`));
        };
        xhr.onabort = () => reject(new Error("Upload cancelled."));
        xhr.onerror = () => reject(new Error("Network error during upload."));
        xhr.send(fd);
      });

      setStagedAttachments((prev) => [
        ...prev,
        {
          fileId: json.file.id,
          name: json.file.name,
          mimeType: json.file.mimeType,
          sizeBytes: json.file.sizeBytes,
        },
      ]);
      notify.success(`Attached "${json.file.name}".`);
    } catch (err: any) {
      const msg = err?.message || "Upload failed.";
      if (msg !== "Upload cancelled.") {
        setFailedUploadFile(file);
        setUploadErrorMsg(msg);
      }
      notify.error(msg);
    } finally {
      uploadXhrRef.current = null;
      setUploadingFile(false);
      setUploadProgress(0);
    }
  }

  function openFilePreview(file: { fileId: string; name: string; mimeType: string }) {
    setPreviewFile(file);
    setStructuredPreview(null);
    const ext = file.name.toLowerCase();
    if (
      ext.endsWith(".xlsx") ||
      ext.endsWith(".xls") ||
      ext.endsWith(".csv") ||
      ext.endsWith(".docx") ||
      file.mimeType.includes("spreadsheet") ||
      file.mimeType.includes("csv") ||
      file.mimeType.includes("wordprocessingml")
    ) {
      setLoadingStructuredPreview(true);
      fetch(`/api/connect/files/${encodeURIComponent(file.fileId)}?mode=preview_json`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => setStructuredPreview(j))
        .catch(() => {})
        .finally(() => setLoadingStructuredPreview(false));
    }
  }

  async function handleConvPostAction(action: string, payload: Record<string, any>) {
    const res = await fetch("/api/connect/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error(j.error || "Action failed.");
      return null;
    }
    await loadConversationsAndDirectory();
    return j;
  }

  async function handleStartConversation(e: React.FormEvent) {
    e.preventDefault();
    if (!newModalType) return;
    if (newModalType === "dm") {
      const uid = selectedMemberIds[0];
      if (!uid) return;
      const j = await handleConvPostAction("create_dm", { targetUserId: uid });
      if (j?.conversation?.id) {
        setNewModalType(null);
        setSelectedMemberIds([]);
        setSelectedConvId(j.conversation.id);
        setMobileShowThread(true);
      }
      return;
    }
    const j = await handleConvPostAction(newModalType === "channel" ? "create_channel" : "create_group", {
      name: newConvName.trim(),
      memberIds: selectedMemberIds,
      category: newModalType === "channel" ? "channel" : newGroupCategory,
    });
    if (j?.conversation?.id) {
      setNewModalType(null);
      setNewConvName("");
      setSelectedMemberIds([]);
      setSelectedConvId(j.conversation.id);
      setMobileShowThread(true);
    }
  }

  async function handleMsgAction(
    msgId: string,
    action: "pin" | "unpin" | "save" | "unsave" | "delete" | "react" | "edit" | "details" | "report",
    extra?: any
  ) {
    const res = await fetch("/api/connect/messages", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, messageId: msgId, ...extra }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error(j.error || "Unable to update message.");
      return;
    }
    if (action === "details") {
      setDetailsModalData(j.details);
      return;
    }
    if (action === "report") {
      setReportMsgModal(null);
      notify.success("Message reported to Security Administrators.");
      return;
    }
    if (selectedConvId) {
      if (action === "edit") {
        setEditingMsgId(null);
        setEditingText("");
      }
      await loadMessages(selectedConvId);
    }
  }

  async function handleForwardSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!forwardMsg || !forwardTargetConvId) return;
    const res = await fetch("/api/connect/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: forwardTargetConvId,
        clientMsgId: `fwd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        bodyText: forwardNote.trim(),
        forwardedFromId: forwardMsg.id,
      }),
    });
    if (res.ok) {
      notify.success("Message forwarded.");
      setForwardMsg(null);
      setForwardNote("");
      setSelectedConvId(forwardTargetConvId);
      setMobileShowThread(true);
      await loadConversationsAndDirectory();
    } else {
      const j = await res.json().catch(() => ({}));
      notify.error(j.error || "Could not forward message.");
    }
  }

  async function handleCreateReportRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!reqTitle.trim() || !reqAssigneeId) return;
    const res = await fetch("/api/reports/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: reqTitle.trim(),
        module: reqModule,
        reportType: reqType,
        assigneeId: reqAssigneeId,
        instructions: reqInstructions.trim(),
        dueDate: reqDueDate || undefined,
        priority: reqPriority,
      }),
    });
    if (res.ok) {
      setNewReqOpen(false);
      setReqTitle("");
      setReqInstructions("");
      const r = await fetch("/api/reports/requests", { cache: "no-store" });
      if (r.ok) setReportRequests((await r.json()).requests || []);
    }
  }

  async function handleRequestDecision(id: string, action: "accept_work" | "complete" | "request_changes" | "cancel") {
    const res = await fetch("/api/reports/requests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    if (res.ok) {
      const r = await fetch("/api/reports/requests", { cache: "no-store" });
      if (r.ok) setReportRequests((await r.json()).requests || []);
    }
  }

  const totalUnread = useMemo(
    () => conversations.reduce((s, c) => s + Number(c.unread_count || 0), 0),
    [conversations]
  );

  // Thread Files & Photos backed by SQL paginated history (never limited to just loaded messages)
  const threadFiles = useMemo(() => {
    if (convFiles.length > 0) {
      return convFiles.map((f: any) => ({
        fileId: f.id,
        name: f.safe_name || f.original_name,
        mimeType: f.mime_type,
        sizeBytes: f.size_bytes,
        sender_name: f.owner_name,
        created_at: f.created_at,
      }));
    }
    const out: any[] = [];
    for (const m of messages) {
      if (m.deleted_at) continue;
      if (Array.isArray(m.attachments)) {
        for (const a of m.attachments) out.push({ ...a, sender_name: m.sender_name, created_at: m.created_at });
      }
    }
    return out;
  }, [convFiles, messages]);

  const threadPhotos = useMemo(
    () => threadFiles.filter((f) => String(f.mimeType || "").startsWith("image/")),
    [threadFiles]
  );

  const displayedMessages = useMemo(() => {
    const q = threadSearchQ.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        !m.deleted_at &&
        (String(m.body_text || "").toLowerCase().includes(q) ||
          String(m.sender_name || "").toLowerCase().includes(q))
    );
  }, [messages, threadSearchQ]);

  const navItems: Array<{ id: ConnectSection; label: string; shortLabel: string; icon: any; badge?: number }> = [
    { id: "messages", label: "Chats", shortLabel: "Chats", icon: MessageSquare, badge: totalUnread },
    { id: "channels", label: "Channels & Groups", shortLabel: "Teams", icon: Users },
    ...(canViewCalendar
      ? [
          { id: "meetings" as ConnectSection, label: "Meetings", shortLabel: "Meetings", icon: Video },
          { id: "calendar" as ConnectSection, label: "Calendar", shortLabel: "Calendar", icon: Calendar },
        ]
      : []),
    { id: "activity", label: "Activity & Mentions", shortLabel: "Activity", icon: Bell },
  ];

  const sectionHeadingMap: Record<ConnectSection, string> = {
    messages: "Chats",
    channels: "Teams",
    meetings: "Meetings",
    calendar: "Calendar",
    activity: "Activity",
    files: "Files Vault",
    saved: "Saved Messages",
    announcements: "Announcements",
    requests: "Report Requests",
  };

  const quickFilterOptions: Array<{ id: ConvQuickFilter; label: string }> = [
    { id: "all", label: "All Conversations" },
    { id: "unread", label: "Unread" },
    { id: "favorites", label: "Favourites" },
    { id: "groups", label: "Groups & Teams" },
    { id: "mentions", label: "Mentions (@)" },
    { id: "meetings", label: "Meetings" },
  ];

  const renderFilterPopover = (alignClass = "right-0") => (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`absolute ${alignClass} mt-1.5 z-50 w-52 border rounded-[12px] py-1.5 text-[11.5px] ${popoverCls}`}
    >
      <div className={`px-3 py-1 text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
        Filter Chats
      </div>
      {quickFilterOptions.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={() => {
            setQuickFilter(f.id);
            setFilterPopoverOpen(false);
          }}
          className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <span>{f.label}</span>
          {quickFilter === f.id && <Check className="w-3.5 h-3.5" />}
        </button>
      ))}
      <div className="my-1 border-t border-black/10 dark:border-white/10" />
      <button
        type="button"
        onClick={() => {
          setShowHiddenOrArchived((v) => !v);
          setFilterPopoverOpen(false);
        }}
        className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
      >
        <span>Show Hidden / Archived</span>
        {showHiddenOrArchived && <Check className="w-3.5 h-3.5" />}
      </button>
    </div>
  );

  const renderMoreMenu = (alignClass = "right-0") => (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`absolute ${alignClass} mt-1.5 z-50 w-56 border rounded-[12px] py-1.5 text-[11.5px] ${popoverCls}`}
    >
      <div className={`px-3 py-1 text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
        Availability
      </div>
      {(
        [
          { id: "online", label: "Available", dot: "bg-emerald-500" },
          { id: "busy", label: "Busy", dot: "bg-rose-500" },
          { id: "dnd", label: "Do Not Disturb", dot: "bg-rose-500" },
        ] as const
      ).map((st) => (
        <button
          key={st.id}
          type="button"
          onClick={() => {
            setPresenceStatus(st.id);
            setHeaderMoreOpen(false);
            void handleConvPostAction("heartbeat_presence", { status: st.id });
          }}
          className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${st.dot}`} />
            {st.label}
          </span>
          {presenceStatus === st.id && <Check className="w-3.5 h-3.5" />}
        </button>
      ))}

      <div className="my-1 border-t border-black/10 dark:border-white/10" />
      <div className={`px-3 py-1 text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
        More Spaces
      </div>
      {(
        [
          { id: "files", label: "Files Vault", icon: FolderOpen },
          { id: "saved", label: "Saved Messages", icon: Bookmark },
          { id: "announcements", label: "Announcements", icon: Megaphone },
          { id: "requests", label: "Report Requests", icon: ClipboardList },
        ] as const
      ).map((item) => {
        const ItemIcon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`aconnect-tab-${item.id}`}
            onClick={() => {
              setSection(item.id);
              setMobileShowThread(false);
              setHeaderMoreOpen(false);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ItemIcon className="w-3.5 h-3.5" />
              {item.label}
            </span>
            {section === item.id && <Check className="w-3.5 h-3.5" />}
          </button>
        );
      })}

      <div className="my-1 border-t border-black/10 dark:border-white/10" />
      {canSyncOrg && (
        <button
          type="button"
          onClick={() => {
            setHeaderMoreOpen(false);
            void handleConvPostAction("sync_org_groups", {}).then((j) => {
              if (j?.success) notify.success(`Synced ${j.syncedDepartments || 0} org groups.`);
            });
          }}
          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Sync Org Groups
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setHeaderMoreOpen(false);
          setHelpSheetOpen(true);
        }}
        className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
      >
        <HelpCircle className="w-3.5 h-3.5" /> aConnect Quick Guide
      </button>
    </div>
  );

  const isChatWorkspace = section === "messages" || section === "channels" || section === "announcements" || section === "saved";

  const presenceDot = (status?: string) => {
    if (status === "online") return "bg-emerald-500";
    if (status === "busy" || status === "dnd") return "bg-rose-500";
    if (status === "away") return "bg-amber-400";
    return "bg-neutral-400";
  };

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col w-full min-w-0 overflow-hidden relative">
      {/* Compact Desktop Utility Strip + Clean Mobile Native Header */}
      <div className={`relative z-30 px-2.5 sm:px-4 py-1.5 min-h-[38px] border-b items-center justify-between gap-2 shrink-0 ${cardCls} ${mobileShowThread && isChatWorkspace ? "hidden md:flex" : "flex"}`}>
        {/* Desktop Brand / Mobile Dynamic Section Heading */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <div className="hidden md:flex w-6 h-6 rounded-[6px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] items-center justify-center text-[11px] font-bold tracking-tight shrink-0">
            A
          </div>
          <span className="hidden md:inline text-[13px] font-semibold tracking-tight whitespace-nowrap">aConnect</span>
          <span className={`hidden md:inline-flex items-center px-2 py-0.5 rounded-[5px] text-[10.5px] font-medium border ${subCls}`}>
            {sectionHeadingMap[section]}
          </span>
          <span className="md:hidden text-[15px] font-semibold tracking-tight whitespace-nowrap">
            {sectionHeadingMap[section]}
          </span>
        </div>

        {/* Mobile Compact Actions: Search icon + Filter icon + Three-dot overflow */}
        <div className="flex md:hidden items-center gap-1.5 shrink-0">
          {isChatWorkspace && (
            <>
              <button
                type="button"
                onClick={() => setListSearchOpen((v) => !v)}
                className={`h-8 w-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                  listSearchOpen || searchQuery ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-transparent" : subCls
                }`}
                aria-label="Search conversations"
                title="Search conversations"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
              <div className="relative" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setHeaderMoreOpen(false);
                    setFilterPopoverOpen((v) => !v);
                  }}
                  className={`relative h-8 w-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                    quickFilter !== "all" || showHiddenOrArchived ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-transparent" : subCls
                  }`}
                  aria-label="Filter conversations"
                  title="Filter conversations"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
                {filterPopoverOpen && renderFilterPopover("right-0")}
              </div>
            </>
          )}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setFilterPopoverOpen(false);
                setHeaderMoreOpen((v) => !v);
              }}
              className={`relative h-8 w-8 rounded-full border inline-flex items-center justify-center cursor-pointer ${subCls}`}
              aria-label="More aConnect options"
              title="More options & status"
            >
              <MoreHorizontal className="w-4 h-4" />
              <span className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${presenceDot(presenceStatus)}`} />
            </button>
            {headerMoreOpen && renderMoreMenu("right-0")}
          </div>
        </div>

        {/* Desktop Compact Actions: Single + New + Overflow (...) */}
        <div className="hidden md:flex items-center gap-1.5 shrink-0">
          {canMessage && (
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  setHeaderMoreOpen(false);
                  setNewMenuOpen((v) => !v);
                }}
                className="h-[30px] px-3 rounded-[9px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
                title="Start chat, group, or channel"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
                <ChevronDown className="w-3 h-3 opacity-80" />
              </button>
              {newMenuOpen && (
                <div className={`absolute right-0 mt-1.5 z-50 w-48 border rounded-[12px] py-1 text-[11.5px] ${popoverCls}`}>
                  <button
                    type="button"
                    onClick={() => { setNewMenuOpen(false); setNewModalType("dm"); }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> New Direct Message
                  </button>
                  <button
                    type="button"
                    onClick={() => { setNewMenuOpen(false); setNewModalType("group"); }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" /> Create Group
                  </button>
                  {canCreateChannels && (
                    <button
                      type="button"
                      onClick={() => { setNewMenuOpen(false); setNewModalType("channel"); }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <Hash className="w-3.5 h-3.5" /> Create Channel
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                setHeaderMoreOpen((v) => !v);
              }}
              className={`relative h-[30px] px-2.5 rounded-[9px] border inline-flex items-center gap-1.5 cursor-pointer text-[11.5px] font-medium ${subCls}`}
              title="Status, secondary spaces & settings"
              aria-label="More aConnect options"
            >
              <span className={`w-2 h-2 rounded-full ${presenceDot(presenceStatus)}`} />
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
            {headerMoreOpen && renderMoreMenu("right-0")}
          </div>
        </div>
      </div>

      {/* Main 5-Zone Workspace Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Zone 2: Desktop Vertical Internal Rail */}
        <nav
          aria-label="aConnect navigation"
          className={`hidden md:flex flex-col items-center w-[68px] shrink-0 border-r py-2 px-1 gap-1 overflow-y-auto ${cardCls}`}
        >
          {navItems.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`aconnect-tab-${tab.id}`}
                onClick={() => {
                  setSection(tab.id);
                  setMobileShowThread(false);
                }}
                title={tab.label}
                className={`relative w-full py-2 px-1 rounded-[6px] flex flex-col items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                    : `${mutedCls} hover:bg-black/[0.04] dark:hover:bg-white/[0.05]`
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate w-full text-center leading-tight">{tab.shortLabel}</span>
                {Number(tab.badge || 0) > 0 && (
                  <span className="absolute top-1 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border border-white/20 dark:border-black/20 text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Meetings & Calendar Workspaces */}
        {(section === "calendar" || section === "meetings") && canViewCalendar && (
          <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden md:flex md:flex-col px-2.5 py-2.5 sm:p-3.5 pb-[calc(76px+env(safe-area-inset-bottom,0px))] md:pb-3 min-w-0">
            <LazyCalendarWorkspace
              theme={theme}
              workspaceMode={section === "meetings" ? "meetings" : "calendar"}
              currentUser={currentUser}
              directoryUsers={directoryUsers}
              onEmailReport={onEmailReport}
              onNavigateModule={onNavigateModule}
            />
          </div>
        )}

        {/* Files Vault View */}
        {section === "files" && (
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 min-w-0">
            <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold">Authorized Shared Files</h3>
                <span className={`text-[11px] ${mutedCls}`}>Private per-conversation storage (no public CDN exposure)</span>
              </div>
              {filesVault.length === 0 ? (
                <p className={`text-[12px] ${mutedCls}`}>No shared files in your conversations yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className={subCls}>
                      <tr>
                        <th className="text-left p-2 font-medium">Filename</th>
                        <th className="text-left p-2 font-medium">Conversation</th>
                        <th className="text-left p-2 font-medium">Owner</th>
                        <th className="text-right p-2 font-medium">Size</th>
                        <th className="text-right p-2 font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filesVault.map((f) => (
                        <tr key={f.id} className="border-t border-[#DADADA] dark:border-[#363636]">
                          <td className="p-2 font-medium">{f.safe_name}</td>
                          <td className={`p-2 ${mutedCls}`}>{f.conversation_name || "Direct Upload"}</td>
                          <td className={`p-2 ${mutedCls}`}>{f.owner_name}</td>
                          <td className="p-2 text-right tabular-nums">{Math.max(1, Math.round(Number(f.size_bytes) / 1024))} KB</td>
                          <td className="p-2 text-right space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openFilePreview({ fileId: f.id, name: f.safe_name, mimeType: f.mime_type })}
                              className={`h-[26px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
                            >
                              <Eye className="w-3 h-3" /> Preview
                            </button>
                            <a
                              href={`/api/connect/files/${encodeURIComponent(f.id)}`}
                              className={`h-[26px] px-2 rounded border text-[11px] inline-flex items-center gap-1 ${subCls}`}
                            >
                              <Download className="w-3 h-3" /> Download
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filesVaultHasMore && (
                    <div className="pt-3 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          fetch(`/api/connect/conversations?mode=files&limit=24&offset=${filesVaultOffset}`, { cache: "no-store" })
                            .then((r) => (r.ok ? r.json() : null))
                            .then((j) => {
                              if (j?.files) {
                                setFilesVault((prev) => [...prev, ...j.files.filter((x: any) => !prev.some((p) => p.id === x.id))]);
                                setFilesVaultHasMore(Boolean(j.hasMore));
                                setFilesVaultOffset(Number(j.nextOffset || 0));
                              }
                            })
                            .catch(() => {});
                        }}
                        className={`h-8 px-3 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
                      >
                        Load More Files
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Activity & Mentions Feed */}
        {section === "activity" && (
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 min-w-0">
            <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-semibold">Activity, Mentions &amp; Announcements</h3>
                <button
                  type="button"
                  onClick={() => {
                    fetch("/api/connect/conversations?mode=activity", { cache: "no-store" })
                      .then((r) => (r.ok ? r.json() : null))
                      .then((j) => {
                        if (j?.activities) setActivityFeed(j.activities);
                      });
                  }}
                  className={`h-[26px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
                >
                  <RefreshCw className="w-3 h-3" /> Refresh
                </button>
              </div>
              {activityFeed.length === 0 ? (
                <p className={`text-[12px] ${mutedCls}`}>All caught up. Mentions and announcements appear here.</p>
              ) : (
                <div className="space-y-2">
                  {activityFeed.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        setSection("messages");
                        setSelectedConvId(a.conversation_id);
                        setMobileShowThread(true);
                      }}
                      className={`w-full text-left p-2.5 rounded-[6px] border flex items-center justify-between gap-2 cursor-pointer ${subCls}`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold truncate">
                          {a.sender_name} · {a.conversation_name}
                        </div>
                        <p className={`text-[11px] truncate ${mutedCls}`}>{a.body_text}</p>
                      </div>
                      <span className={`text-[10px] shrink-0 ${mutedCls}`}>
                        {new Date(a.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Report Requests Workflow */}
        {section === "requests" && (
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 min-w-0">
            <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold">Management Report Requests</h3>
                  <p className={`text-[11px] ${mutedCls}`}>
                    Request module reports from assigned employees without granting elevated permissions.
                  </p>
                </div>
                {canRequestReports && (
                  <button
                    type="button"
                    data-testid="new-report-request-btn"
                    onClick={() => setNewReqOpen((v) => !v)}
                    className="h-[30px] px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Request Report
                  </button>
                )}
              </div>

              {newReqOpen && canRequestReports && (
                <form onSubmit={handleCreateReportRequest} className={`p-3 rounded-[6px] border space-y-2.5 ${subCls}`}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[12px]">
                    <input type="text" required value={reqTitle} onChange={(e) => setReqTitle(e.target.value)} placeholder="Report Request Title *" className={`h-8 px-2.5 rounded border ${inputCls}`} />
                    <select value={reqModule} onChange={(e) => setReqModule(e.target.value as any)} className={`h-8 px-2 rounded border ${inputCls}`}>
                      <option value="finance">aFinance</option>
                      <option value="quotations">aQuote</option>
                      <option value="purchase_orders">aPurchase</option>
                      <option value="expenses">aExpense</option>
                    </select>
                    <select value={reqAssigneeId} onChange={(e) => setReqAssigneeId(e.target.value)} required className={`h-8 px-2 rounded border ${inputCls}`}>
                      <option value="">Assign Employee *</option>
                      {directoryUsers.map((u) => (
                        <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
                      ))}
                    </select>
                    <input type="date" value={reqDueDate} onChange={(e) => setReqDueDate(e.target.value)} className={`h-8 px-2 rounded border ${inputCls}`} />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input type="text" value={reqType} onChange={(e) => setReqType(e.target.value)} placeholder="Report Type (e.g. order_register)" className={`sm:w-56 h-8 px-2.5 rounded border text-[12px] ${inputCls}`} />
                    <input type="text" value={reqInstructions} onChange={(e) => setReqInstructions(e.target.value)} placeholder="Instructions & period..." className={`flex-1 h-8 px-2.5 rounded border text-[12px] ${inputCls}`} />
                    <select value={reqPriority} onChange={(e) => setReqPriority(e.target.value as any)} className={`h-8 px-2 rounded border text-[12px] ${inputCls}`}>
                      <option value="Normal">Normal</option>
                      <option value="High">High</option>
                      <option value="Low">Low</option>
                    </select>
                    <button type="submit" className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer">
                      Assign
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                {reportRequests.length === 0 ? (
                  <p className={`text-[12px] ${mutedCls}`}>No report requests assigned or created.</p>
                ) : (
                  reportRequests.map((rq) => (
                    <div key={rq.id} className={`p-3 rounded-[6px] border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${subCls}`}>
                      <div className="min-w-0 text-[12px]">
                        <div className="flex items-center gap-2 font-semibold">
                          <span>{rq.title}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${cardCls}`}>{rq.status}</span>
                          <span className={`text-[10px] ${mutedCls}`}>{rq.module} · {rq.report_type}</span>
                        </div>
                        <div className={`text-[11px] ${mutedCls}`}>
                          Requested by {rq.requester_name} · Assigned to {rq.assignee_name}
                          {rq.due_date ? ` · Due ${String(rq.due_date).slice(0, 10)}` : ""}
                        </div>
                        {rq.instructions && <p className="text-[11px] mt-1">{rq.instructions}</p>}
                        {rq.status === "Changes Requested" && rq.review_notes && (
                          <p className="text-[11px] mt-1 text-amber-500">Review Notes: {rq.review_notes}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {onNavigateModule && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateModule(
                                rq.module === "finance"
                                  ? "finance"
                                  : rq.module === "quotations"
                                  ? "quotation"
                                  : rq.module === "purchase_orders"
                                  ? "purchase_orders"
                                  : "staff_portal"
                              )
                            }
                            className={`h-[28px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${cardCls}`}
                          >
                            <ExternalLink className="w-3 h-3" /> Open Module
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await fetch(`/api/reports/requests?mode=audit&requestId=${encodeURIComponent(rq.id)}`, { cache: "no-store" });
                            const j = await r.json().catch(() => ({}));
                            if (r.ok) setRequestAuditLogs({ requestId: rq.id, logs: j.logs || [] });
                          }}
                          className={`h-[28px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${cardCls}`}
                        >
                          <History className="w-3 h-3" /> History
                        </button>
                        {rq.assignee_id === currentUser.id && rq.status === "Assigned" && (
                          <button
                            type="button"
                            onClick={() => void handleRequestDecision(rq.id, "accept_work")}
                            className="h-[28px] px-2.5 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] cursor-pointer"
                          >
                            Start Work
                          </button>
                        )}
                        {rq.requester_id === currentUser.id && rq.status === "Submitted" && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleRequestDecision(rq.id, "complete")}
                              className="h-[28px] px-2.5 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] cursor-pointer"
                            >
                              Accept Complete
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRequestDecision(rq.id, "request_changes")}
                              className={`h-[28px] px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}
                            >
                              Return
                            </button>
                          </>
                        )}
                        {(rq.requester_id === currentUser.id || canRequestReports) && !["Completed", "Cancelled"].includes(rq.status) && (
                          <button
                            type="button"
                            onClick={() => void handleRequestDecision(rq.id, "cancel")}
                            className="h-[28px] px-2 rounded border border-rose-500/40 text-rose-500 text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {requestAuditLogs && (
                <div className={`p-3 rounded border space-y-1.5 text-[11px] ${subCls}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">Request Audit History ({requestAuditLogs.requestId})</span>
                    <button type="button" onClick={() => setRequestAuditLogs(null)} className="underline cursor-pointer">Close</button>
                  </div>
                  {requestAuditLogs.logs.length === 0 ? (
                    <p className={mutedCls}>No audit entries yet.</p>
                  ) : (
                    requestAuditLogs.logs.map((l) => (
                      <div key={l.id} className="flex justify-between gap-2">
                        <span>{l.action} · {l.actor_name}</span>
                        <span className={mutedCls}>{new Date(l.created_at).toLocaleString("en-IN")}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Zone 3 + Zone 4 + Zone 5: Teams-Style Resizable Conversation List + Active Thread + Details */}
        {isChatWorkspace && (
          <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
            {/* Zone 3: Conversation List Pane */}
            {!listCollapsed && (
              <div
                data-testid="connect-conversation-pane"
                style={{ ["--aven-list-w" as any]: `${listWidth}px` }}
                className={`${mobileShowThread ? "hidden md:flex" : "flex w-full"} md:w-[var(--aven-list-w)] md:max-w-[34%] md:shrink-0 flex-col md:border-r border-[#DADADA] dark:border-[#363636] min-h-0 overflow-hidden ${cardCls}`}
              >
                {/* Desktop List Toolbar + Shared Collapsible Search */}
                <div className={`relative z-20 border-b border-black/8 dark:border-white/10 shrink-0 ${listSearchOpen ? "p-2.5 space-y-2" : "hidden md:block p-2.5"}`}>
                  <div className="hidden md:flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold tracking-tight px-1 truncate">
                      {sectionHeadingMap[section]}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setListSearchOpen((v) => !v)}
                        className={`h-7 w-7 rounded-[8px] border inline-flex items-center justify-center cursor-pointer transition-colors ${
                          listSearchOpen || searchQuery ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-transparent" : subCls
                        }`}
                        title="Search chats & messages"
                        aria-label="Search chats & messages"
                      >
                        <Search className="w-3.5 h-3.5" />
                      </button>
                      <div className="relative" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMoreOpen(false);
                            setFilterPopoverOpen((v) => !v);
                          }}
                          className={`relative h-7 w-7 rounded-[8px] border inline-flex items-center justify-center cursor-pointer transition-colors ${
                            quickFilter !== "all" || showHiddenOrArchived ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-transparent" : subCls
                          }`}
                          title="Filter chats"
                          aria-label="Filter chats"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        {filterPopoverOpen && renderFilterPopover("right-0")}
                      </div>
                      <button
                        type="button"
                        onClick={() => setListCollapsed(true)}
                        className={`h-7 w-7 rounded-[8px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                        title="Collapse conversation list"
                        aria-label="Collapse conversation list"
                      >
                        <PanelLeftClose className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {listSearchOpen && (
                    <div className="relative">
                      <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2.5 ${mutedCls}`} />
                      <input
                        type="text"
                        autoFocus
                        value={searchQuery}
                        onChange={(e) => {
                          const q = e.target.value;
                          setSearchQuery(q);
                          if (q.trim().length >= 2) {
                            fetch(`/api/connect/conversations?mode=search&q=${encodeURIComponent(q.trim())}`)
                              .then((r) => (r.ok ? r.json() : null))
                              .then((j) => setSearchResults(j?.results || []))
                              .catch(() => {});
                          } else {
                            setSearchResults(null);
                          }
                        }}
                        placeholder="Search chats & messages..."
                        className={`w-full h-8 pl-8 pr-8 rounded-[10px] border text-[12px] ${inputCls}`}
                      />
                      <button
                        type="button"
                        onClick={() => { setSearchQuery(""); setSearchResults(null); setListSearchOpen(false); }}
                        className={`absolute right-2 top-2 p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${mutedCls}`}
                        aria-label="Close search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Conversation Scroll Feed */}
                <div ref={listScrollRef} data-testid="connect-conversation-list" className="flex-1 overflow-y-auto overscroll-y-contain p-1.5 pb-4 md:pb-2 space-y-2.5 min-h-0">
                  {searchResults ? (
                    <div className="p-1.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={mutedCls}>Search Results ({searchResults.length})</span>
                        <button type="button" onClick={() => { setSearchQuery(""); setSearchResults(null); }} className="underline cursor-pointer">Clear</button>
                      </div>
                      {searchResults.map((sr) => (
                        <button
                          key={sr.id}
                          type="button"
                          onClick={() => {
                            setSelectedConvId(sr.conversation_id);
                            setMobileShowThread(true);
                            setSearchResults(null);
                          }}
                          className={`w-full text-left p-2 rounded border text-[12px] cursor-pointer ${subCls}`}
                        >
                          <div className="font-semibold text-[11px]">{sr.conversation_name} · {sr.sender_name}</div>
                          <p className={`text-[11px] truncate ${mutedCls}`}>{sr.body_text}</p>
                        </button>
                      ))}
                    </div>
                  ) : categorizedGroups.length === 0 ? (
                    <div className="p-6 text-center space-y-2">
                      <p className={`text-[12px] ${mutedCls}`}>
                        {section === "channels"
                          ? "No Teams, Groups, or Channels yet."
                          : section === "announcements"
                          ? "No Announcements available."
                          : "No conversations match the selected filter."}
                      </p>
                      {quickFilter !== "all" && (
                        <button
                          type="button"
                          onClick={() => setQuickFilter("all")}
                          className={`h-7 px-2.5 rounded border text-[11px] cursor-pointer ${subCls}`}
                        >
                          Clear Filter
                        </button>
                      )}
                    </div>
                  ) : (
                    categorizedGroups.map((grp) => {
                      const isGrpCollapsed = Boolean(collapsedSections[grp.key]);
                      return (
                      <div key={grp.key} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setCollapsedSections((p) => ({ ...p, [grp.key]: !p[grp.key] }))}
                          className={`w-full px-2 py-1 text-[10px] font-semibold uppercase tracking-wider flex items-center justify-between cursor-pointer hover:opacity-100 opacity-80 ${mutedCls}`}
                        >
                          <span>{grp.title} ({grp.items.length})</span>
                          {isGrpCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                        {!isGrpCollapsed && grp.items.map((c) => {
                          const active = c.id === selectedConvId;
                          const title = getConvTitle(c);
                          const otherPart =
                            c.conv_type === "dm" && Array.isArray(c.participants)
                              ? c.participants.find((p: any) => p.userId !== currentUser.id)
                              : null;
                          const unreadNum = Number(c.unread_count || 0);
                          const hasUnread = unreadNum > 0 || Boolean(c.marked_unread);
                          const hasMention = Number(c.mention_unread_count || 0) > 0;
                          const localDraft =
                            typeof window !== "undefined" ? sessionStorage.getItem(`aven_connect_draft_${c.id}`) || c.draft_text || "" : "";

                          return (
                            <div
                              key={c.id}
                              className={`relative group flex items-center gap-2 px-2 py-2 rounded-[6px] min-h-[52px] transition-colors ${
                                active
                                  ? "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]"
                                  : "hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                              }`}
                            >
                              <button
                                type="button"
                                data-testid={`connect-conv-${c.id}`}
                                onClick={() => {
                                  if (listScrollRef.current) savedListScrollTopRef.current = listScrollRef.current.scrollTop;
                                  setSelectedConvId(c.id);
                                  setMobileShowThread(true);
                                }}
                                className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                              >
                                <div className="relative shrink-0">
                                  <div
                                    className={`w-8 h-8 rounded-full border flex items-center justify-center text-[11px] font-semibold ${
                                      active
                                        ? "border-white/30 bg-white/15 dark:border-black/30 dark:bg-black/10"
                                        : "border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818]"
                                    }`}
                                  >
                                    {c.conv_type === "announcement" ? (
                                      <Megaphone className="w-3.5 h-3.5" />
                                    ) : c.conv_type === "channel" ? (
                                      <Hash className="w-3.5 h-3.5" />
                                    ) : (
                                      getInitials(title)
                                    )}
                                  </div>
                                  {otherPart && (
                                    <span
                                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 ${
                                        active ? "border-[#080808] dark:border-[#FFFFFF]" : "border-[#FFFFFF] dark:border-[#101010]"
                                      } ${presenceDot(otherPart.presenceStatus)}`}
                                    />
                                  )}
                                </div>

                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1 min-w-0">
                                      {c.is_favorite && <Star className="w-3 h-3 shrink-0 fill-current opacity-80" />}
                                      <span className={`text-[12px] truncate ${hasUnread ? "font-bold" : "font-medium"}`}>
                                        {title}
                                      </span>
                                      {c.is_org_managed && (
                                        <span className="text-[9px] px-1 rounded border border-current/25 opacity-75 shrink-0">
                                          Org
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink min-w-0 max-w-[65%] overflow-x-auto no-scrollbar">
                                      {c.muted_until && <BellOff className="w-3 h-3 opacity-60" />}
                                      {hasMention && (
                                        <span className="px-1 rounded bg-rose-500 text-white text-[9px] font-bold">@</span>
                                      )}
                                      {hasUnread && (
                                        <span
                                          className={`min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ${
                                            active
                                              ? "bg-[#FFFFFF] text-[#080808] dark:bg-[#080808] dark:text-[#FFFFFF]"
                                              : "bg-[#080808] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#080808]"
                                          }`}
                                        >
                                          {unreadNum > 0 ? unreadNum : "•"}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <p
                                    className={`text-[11px] truncate mt-0.5 ${
                                      active ? "opacity-80" : mutedCls
                                    }`}
                                  >
                                    {localDraft
                                      ? `Draft: ${localDraft}`
                                      : c.last_message_preview || (c.conv_type === "announcement" ? "Company Announcements" : "Start a conversation")}
                                  </p>
                                </div>
                              </button>

                              {/* Three-dot Context Menu Trigger */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConvMenuId((prev) => (prev === c.id ? null : c.id));
                                }}
                                className={`p-1 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0 ${
                                  active ? "hover:bg-white/15 dark:hover:bg-black/15" : "hover:bg-black/10 dark:hover:bg-white/10"
                                }`}
                                aria-label={`Conversation options for ${title}`}
                              >
                                <MoreVertical className="w-3.5 h-3.5" />
                              </button>

                              {convMenuId === c.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className={`absolute right-2 top-11 z-40 w-44 border rounded-[6px] shadow-lg py-1 text-[11px] ${cardCls}`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      void handleConvPostAction("toggle_favorite", { conversationId: c.id, favorite: !c.is_favorite });
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <Star className="w-3.5 h-3.5" />
                                    {c.is_favorite ? "Unpin Favourite" : "Pin to Favourites"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      if (hasUnread) {
                                        void fetch("/api/connect/messages", {
                                          method: "PATCH",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({ action: "mark_read", conversationId: c.id }),
                                        }).then(loadConversationsAndDirectory);
                                      } else {
                                        void handleConvPostAction("mark_unread", { conversationId: c.id });
                                      }
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <MailCheck className="w-3.5 h-3.5" />
                                    {hasUnread ? "Mark as Read" : "Mark as Unread"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      void handleConvPostAction("mute_conversation", { conversationId: c.id, muted: !c.muted_until });
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <BellOff className="w-3.5 h-3.5" />
                                    {c.muted_until ? "Unmute" : "Mute Notifications"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      setSelectedConvId(c.id);
                                      setMobileShowThread(true);
                                      setThreadSearchOpen(true);
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <Search className="w-3.5 h-3.5" />
                                    Search in Chat
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      setSelectedConvId(c.id);
                                      setMobileShowThread(true);
                                      setDetailsOpen(true);
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <Info className="w-3.5 h-3.5" />
                                    View Details
                                  </button>
                                  {(c.conv_type === "group" || c.conv_type === "channel") && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConvMenuId(null);
                                        setSelectedConvId(c.id);
                                        setRenameGroupVal(c.name || "");
                                        setManageMembersOpen(true);
                                      }}
                                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                    >
                                      <UserPlus className="w-3.5 h-3.5" />
                                      Manage Members
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      const link = `${typeof window !== "undefined" ? window.location.origin : ""}/?view=connect&conv=${encodeURIComponent(c.id)}`;
                                      void navigator.clipboard?.writeText(link);
                                      notify.success("Authenticated conversation link copied.");
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                    Copy Link
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConvMenuId(null);
                                      void handleConvPostAction("toggle_hide", { conversationId: c.id, hidden: !c.is_hidden });
                                    }}
                                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <EyeOff className="w-3.5 h-3.5" />
                                    {c.is_hidden ? "Unhide Chat" : "Hide Chat"}
                                  </button>
                                  {c.conv_type !== "dm" && c.id !== "conv_company_announcements" && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConvMenuId(null);
                                        void handleConvPostAction("leave_conversation", { conversationId: c.id });
                                      }}
                                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                    >
                                      <LogOut className="w-3.5 h-3.5" /> Leave Group
                                    </button>
                                  )}
                                  {c.conv_type !== "dm" && c.id !== "conv_company_announcements" && (c.participant_role === "owner" || canSyncOrg) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConvMenuId(null);
                                        void handleConvPostAction("archive_conversation", { conversationId: c.id, archived: !c.is_archived });
                                      }}
                                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                    >
                                      <Archive className="w-3.5 h-3.5" /> {c.is_archived ? "Restore Group" : "Archive Group"}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })
                  )}
                </div>

                {/* Mobile Floating Circular Compose FAB (hidden inside opened thread) */}
                {canMessage && !mobileShowThread && isChatWorkspace && (
                  <button
                    type="button"
                    onClick={() => setNewModalType("dm")}
                    className="md:hidden fixed right-4 bottom-[calc(4.9rem+env(safe-area-inset-bottom))] z-30 w-12 h-12 rounded-full bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] shadow-[0_12px_28px_rgba(0,0,0,0.28)] ring-1 ring-black/10 dark:ring-white/25 flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                    aria-label="New Chat"
                    title="Start New Chat"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                )}
              </div>
            )}

            {/* Desktop Resizer Handle */}
            {!listCollapsed && (
              <div
                onPointerDown={() => {
                  resizingRef.current = true;
                  document.body.style.userSelect = "none";
                }}
                className="hidden md:block w-1 cursor-col-resize hover:bg-[#080808]/20 dark:hover:bg-[#FFFFFF]/25 transition-colors shrink-0"
                title="Drag to resize conversation list"
              />
            )}

            {/* Zone 4: Main Conversation Workspace */}
            <div
              data-testid="connect-thread-panel"
              className={`${
                selectedConv
                  ? `${mobileShowThread ? "grid" : "hidden md:grid"} grid-cols-[minmax(0,1fr)] ${
                      (selectedConv.conv_type !== "announcement" || canAnnouncements) && canMessage && threadSubTab === "chat"
                        ? "grid-rows-[auto_minmax(0,1fr)_auto]"
                        : "grid-rows-[auto_minmax(0,1fr)]"
                    }`
                  : `${mobileShowThread ? "flex" : "hidden md:flex"} flex-col`
              } flex-1 min-w-0 min-h-0 h-full overflow-hidden ${cardCls}`}
            >
              {selectedConv ? (
                <>
                  {/* Premium Signature Thread Header */}
                  <div className="relative z-20 px-3 py-1.5 border-b border-[#DADADA] dark:border-[#363636] space-y-1 shrink-0 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {listCollapsed && (
                          <button
                            type="button"
                            onClick={() => setListCollapsed(false)}
                            className={`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-[6px] border cursor-pointer shrink-0 ${subCls}`}
                            title="Expand conversation list"
                          >
                            <PanelLeftOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMobileShowThread(false);
                            setTimeout(() => {
                              if (listScrollRef.current) listScrollRef.current.scrollTop = savedListScrollTopRef.current;
                            }, 20);
                          }}
                          className="md:hidden min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
                          aria-label="Back to conversations"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        {(() => {
                          const otherDm =
                            selectedConv.conv_type === "dm" && Array.isArray(selectedConv.participants)
                              ? selectedConv.participants.find((p: any) => p.userId !== currentUser.id)
                              : null;
                          const title = getConvTitle(selectedConv);
                          return (
                            <>
                              <div className="relative shrink-0">
                                <div className={`w-8 h-8 rounded-full border flex items-center justify-center text-[11px] font-semibold ${subCls}`}>
                                  {selectedConv.conv_type === "announcement" ? (
                                    <Megaphone className="w-3.5 h-3.5" />
                                  ) : selectedConv.conv_type === "channel" ? (
                                    <Hash className="w-3.5 h-3.5" />
                                  ) : (
                                    getInitials(title)
                                  )}
                                </div>
                                {otherDm && (
                                  <span
                                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#FFFFFF] dark:border-[#101010] ${presenceDot(otherDm.presenceStatus)}`}
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <h3 className="text-[13.5px] font-semibold truncate">{title}</h3>
                                  {selectedConv.is_org_managed && (
                                    <span className={`px-1.5 py-0.5 rounded border text-[9px] inline-flex items-center gap-0.5 shrink-0 ${subCls}`}>
                                      <Shield className="w-2.5 h-2.5" /> Org
                                    </span>
                                  )}
                                </div>
                                <p className={`text-[11px] truncate ${mutedCls}`}>
                                  {otherDm
                                    ? `${otherDm.role || "Employee"} · ${otherDm.presenceStatus === "online" ? "Available" : otherDm.presenceStatus || "Offline"}`
                                    : selectedConv.conv_type === "announcement"
                                    ? "Company-wide announcements"
                                    : `${selectedConv.participants?.length || 1} participant(s)`}
                                </p>
                              </div>
                            </>
                          );
                        })()}
                      </div>

                      <div className="flex items-center gap-1 shrink min-w-0 max-w-[65%] overflow-x-auto no-scrollbar">
                        {/* Clean Sub-View Segmented Control: Chat | Files | Photos */}
                        <div className={`hidden sm:inline-flex items-center p-0.5 rounded-[6px] border ${subCls}`}>
                          {(["chat", "files", "photos"] as const).map((tab) => (
                            <button
                              key={tab}
                              type="button"
                              onClick={() => setThreadSubTab(tab)}
                              className={`h-[24px] px-2.5 rounded-[4px] text-[11px] capitalize cursor-pointer transition-colors ${
                                threadSubTab === tab
                                  ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] font-medium"
                                  : mutedCls
                              }`}
                            >
                              {tab}
                            </button>
                          ))}
                        </div>

                        {canViewCalendar &&
                          hasPermission(currentUser, "calendar.create") &&
                          (selectedConv.conv_type !== "announcement" || canAnnouncements) && (
                            <>
                              {selectedConv.conv_type !== "announcement" && (
                                <>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        data-testid="connect-audio-call-btn"
                                        disabled={startingCallMode !== null}
                                        onClick={() => void handleInitiateCall("audio", selectedConv)}
                                        className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer disabled:opacity-50 ${subCls}`}
                                        aria-label="Audio Call"
                                      >
                                        <Phone className="w-3.5 h-3.5" />
                                      </button>
                                    </TooltipTrigger>
                                    <TooltipContent>Audio Call (Google Meet Voice)</TooltipContent>
                                  </Tooltip>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        data-testid="connect-video-call-btn"
                                        disabled={startingCallMode !== null}
                                        onClick={() => void handleInitiateCall("video", selectedConv)}
                                        className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer disabled:opacity-50 ${subCls}`}
                                        aria-label="Video Call"
                                      >
                                        <PhoneCall className="w-3.5 h-3.5" />
                                      </button>
                                    </TooltipTrigger>
                                    <TooltipContent>Video Call (Ring &amp; Google Meet)</TooltipContent>
                                  </Tooltip>
                                </>
                              )}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    data-testid="connect-meet-now-btn"
                                    onClick={() => setConvMeetingModalMode("meet_now")}
                                    className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                                    aria-label="Meet Now"
                                  >
                                    <Video className="w-4 h-4" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Meet Now (Select Participants)</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    data-testid="connect-schedule-meet-btn"
                                    onClick={() => setConvMeetingModalMode("schedule")}
                                    className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                                    aria-label="Schedule Meeting"
                                  >
                                    <CalendarPlus className="w-4 h-4" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Schedule Meeting</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    onClick={() => setSection("calendar")}
                                    className={`hidden md:inline-flex h-[30px] w-[30px] rounded-[7px] border items-center justify-center cursor-pointer ${subCls}`}
                                    aria-label="Open aCalendar"
                                  >
                                    <CalendarDays className="w-4 h-4" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent>Open aCalendar &amp; Meetings</TooltipContent>
                              </Tooltip>
                            </>
                          )}

                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              onClick={() => setThreadSearchOpen((v) => !v)}
                              className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${
                                threadSearchOpen ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls
                              }`}
                              aria-label="Search within conversation"
                            >
                              <Search className="w-4 h-4" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Search Messages</TooltipContent>
                        </Tooltip>

                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              onClick={() => {
                                const next = !detailsOpen;
                                setDetailsOpen(next);
                                void handleConvPostAction("save_layout_prefs", { connectPanelWidth: listWidth, connectDetailsOpen: next });
                              }}
                              className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${
                                detailsOpen ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls
                              }`}
                              aria-label="Participants & Conversation Details"
                            >
                              <UsersRound className="w-4 h-4" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>Participants &amp; Details</TooltipContent>
                        </Tooltip>

                        {/* More Header Menu (Message Filters, Mute, Group Members) */}
                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => setThreadHeaderMenuOpen((v) => !v)}
                                className={`h-9 w-9 sm:h-[30px] sm:w-[30px] rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                                aria-label="More Actions"
                              >
                                <Ellipsis className="w-4 h-4" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>More Actions</TooltipContent>
                          </Tooltip>
                          {threadHeaderMenuOpen && (
                            <div className={`absolute right-0 mt-1 z-40 w-44 border rounded-[6px] shadow-lg py-1 text-[11px] ${cardCls}`}>
                              <div className={`px-2.5 py-1 text-[10px] font-semibold uppercase ${mutedCls}`}>Filter Messages</div>
                              {(["all", "pinned", "saved"] as const).map((f) => (
                                <button
                                  key={f}
                                  type="button"
                                  onClick={() => {
                                    setMsgFilter(f);
                                    setThreadSubTab("chat");
                                    setThreadHeaderMenuOpen(false);
                                  }}
                                  className="w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/10 capitalize cursor-pointer"
                                >
                                  <span>{f} Messages</span>
                                  {msgFilter === f && <Check className="w-3 h-3" />}
                                </button>
                              ))}
                              <div className="sm:hidden border-t border-[#DADADA] dark:border-[#363636] mt-1 pt-1">
                                {(["chat", "files", "photos"] as const).map((tab) => (
                                  <button
                                    key={tab}
                                    type="button"
                                    onClick={() => { setThreadSubTab(tab); setThreadHeaderMenuOpen(false); }}
                                    className="w-full px-2.5 py-1.5 text-left capitalize hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    View {tab}
                                  </button>
                                ))}
                              </div>
                              {(selectedConv.conv_type === "group" || selectedConv.conv_type === "channel") && (
                                <button
                                  type="button"
                                  data-testid="group-members-btn"
                                  onClick={() => {
                                    setThreadHeaderMenuOpen(false);
                                    setRenameGroupVal(selectedConv.name || "");
                                    setManageMembersOpen(true);
                                  }}
                                  className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 border-t border-[#DADADA] dark:border-[#363636] mt-1 pt-1.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                                >
                                  <UserPlus className="w-3.5 h-3.5" /> Manage Members
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setThreadHeaderMenuOpen(false);
                                  void handleConvPostAction("mute_conversation", { conversationId: selectedConv.id, muted: !selectedConv.muted_until });
                                }}
                                className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                              >
                                <BellOff className="w-3.5 h-3.5" /> {selectedConv.muted_until ? "Unmute" : "Mute Notifications"}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {threadSearchOpen && (
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2 ${mutedCls}`} />
                          <input
                            type="text"
                            value={threadSearchQ}
                            onChange={(e) => setThreadSearchQ(e.target.value)}
                            placeholder="Filter loaded messages or sender..."
                            className={`w-full h-7 pl-8 pr-2.5 rounded border text-[11px] ${inputCls}`}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => { setThreadSearchOpen(false); setThreadSearchQ(""); }}
                          className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${subCls}`}
                        >
                          Close
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Thread Sub-Tab: Files */}
                  {threadSubTab === "files" && (
                    <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
                      {threadFiles.length === 0 ? (
                        <p className={`text-[12px] ${mutedCls}`}>No files shared in this conversation yet.</p>
                      ) : (
                        <>
                          {threadFiles.map((f: any, idx: number) => (
                            <div key={`${f.fileId}_${idx}`} className={`p-2.5 rounded-[6px] border flex items-center justify-between gap-2 text-[12px] ${subCls}`}>
                              <div className="min-w-0">
                                <div className="font-medium truncate">{f.name}</div>
                                <div className={`text-[10px] ${mutedCls}`}>
                                  Shared by {f.sender_name} · {Math.max(1, Math.round(Number(f.sizeBytes || 1024) / 1024))} KB
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openFilePreview({ fileId: f.fileId, name: f.name, mimeType: f.mimeType })}
                                  className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}
                                >
                                  Preview
                                </button>
                                <a href={`/api/connect/files/${encodeURIComponent(f.fileId)}`} className={`h-7 px-2 rounded border text-[11px] inline-flex items-center ${cardCls}`}>
                                  Download
                                </a>
                              </div>
                            </div>
                          ))}
                          {convFilesHasMore && (
                            <div className="pt-1 text-center">
                              <button
                                type="button"
                                onClick={() => void loadConvFiles(selectedConv.id, false)}
                                className={`h-7 px-3 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
                              >
                                Load More Files
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Thread Sub-Tab: Photos */}
                  {threadSubTab === "photos" && (
                    <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
                      {threadPhotos.length === 0 ? (
                        <p className={`text-[12px] ${mutedCls}`}>No images shared in this conversation yet.</p>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                            {threadPhotos.map((p: any, idx: number) => (
                              <button
                                key={`${p.fileId}_${idx}`}
                                type="button"
                                onClick={() => openFilePreview({ fileId: p.fileId, name: p.name, mimeType: p.mimeType })}
                                className={`border rounded-[6px] overflow-hidden text-left cursor-pointer ${subCls}`}
                              >
                                <img
                                  src={`/api/connect/files/${encodeURIComponent(p.fileId)}?disposition=inline`}
                                  alt={p.name}
                                  loading="lazy"
                                  className="w-full h-28 object-cover"
                                />
                                <div className="p-1.5 text-[10px] truncate">{p.name}</div>
                              </button>
                            ))}
                          </div>
                          {convFilesHasMore && (
                            <div className="text-center">
                              <button
                                type="button"
                                onClick={() => void loadConvFiles(selectedConv.id, false)}
                                className={`h-7 px-3 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
                              >
                                Load Older Photos
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Thread Sub-Tab: Chat Feed */}
                  {threadSubTab === "chat" && (
                    <div ref={feedScrollRef} data-testid="connect-message-feed" className="min-h-0 h-full overflow-y-auto overscroll-y-contain p-3 sm:p-4 space-y-1.5">
                      {hasMoreHistory && oldestCursor && (
                        <div className="text-center pb-2">
                          <button
                            type="button"
                            onClick={() => void loadMessages(selectedConv.id, { cursor: oldestCursor })}
                            className={`h-[28px] px-3 rounded-full border text-[11px] cursor-pointer ${subCls}`}
                          >
                            Load Older Messages
                          </button>
                        </div>
                      )}

                      {displayedMessages.length === 0 && queuedMsgs.length === 0 && (
                        <div className={`py-10 text-center text-[12px] ${mutedCls}`} data-testid="connect-empty-thread">
                          No messages yet. Write a message below to start the conversation.
                        </div>
                      )}

                      {displayedMessages.map((m, idx) => {
                        const isMine = m.sender_id === currentUser.id;
                        const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
                        const dateLabel = formatDateLabelIST(m.created_at);
                        const prevDateLabel = prevMsg ? formatDateLabelIST(prevMsg.created_at) : null;
                        const showDateSep = dateLabel !== prevDateLabel;
                        const unreadDividerIdx =
                          unreadWatermarkCount > 0 && idx === Math.max(0, displayedMessages.length - unreadWatermarkCount);

                        const groupedWithPrev =
                          !showDateSep &&
                          !unreadDividerIdx &&
                          prevMsg &&
                          prevMsg.sender_id === m.sender_id &&
                          !m.deleted_at &&
                          !prevMsg.deleted_at &&
                          new Date(m.created_at).getTime() - new Date(prevMsg.created_at).getTime() < 5 * 60 * 1000;

                        const parentPreview =
                          !m.deleted_at &&
                          (m.parent_preview ||
                            (m.parent_message_id ? messages.find((x) => x.id === m.parent_message_id) : null));

                        return (
                          <React.Fragment key={m.id}>
                            {showDateSep && (
                              <div className="flex items-center justify-center my-2.5">
                                <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-medium ${subCls} ${mutedCls}`}>
                                  {dateLabel}
                                </span>
                              </div>
                            )}
                            {unreadDividerIdx && (
                              <div className="flex items-center gap-2 my-2">
                                <div className="flex-1 h-px bg-[#080808]/30 dark:bg-[#FFFFFF]/30" />
                                <span className="text-[10px] font-semibold uppercase tracking-wide">Unread Messages</span>
                                <div className="flex-1 h-px bg-[#080808]/30 dark:bg-[#FFFFFF]/30" />
                              </div>
                            )}

                            <div className={`flex ${isMine ? "justify-end" : "justify-start"} ${groupedWithPrev ? "mt-0.5" : "mt-2"}`}>
                              <div className={`group relative max-w-[88%] sm:max-w-[72%] flex gap-2 ${isMine ? "flex-row-reverse" : "flex-row"}`}>
                                {!isMine && !groupedWithPrev && (
                                  <div className={`w-7 h-7 rounded-full border flex items-center justify-center text-[10px] font-semibold shrink-0 mt-1 ${subCls}`}>
                                    {getInitials(m.sender_name)}
                                  </div>
                                )}
                                {!isMine && groupedWithPrev && <div className="w-7 shrink-0" />}

                                <div
                                  onClick={() => {
                                    if (!m.deleted_at) setActiveMobileMsgMenuId((cur) => (cur === m.id ? null : m.id));
                                  }}
                                  onTouchStart={() => {
                                    if (m.deleted_at) return;
                                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                                    longPressTimerRef.current = setTimeout(() => setActiveMobileMsgMenuId(m.id), 450);
                                  }}
                                  onTouchEnd={() => {
                                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                                  }}
                                  className={`px-3.5 py-2 space-y-1 transition-colors ${
                                    groupedWithPrev
                                      ? isMine
                                        ? "rounded-[18px] rounded-tr-[6px]"
                                        : "rounded-[18px] rounded-tl-[6px]"
                                      : "rounded-[18px]"
                                  } ${
                                    m.deleted_at
                                      ? `border border-dashed ${subCls} opacity-65 italic`
                                      : m.is_pinned
                                      ? `border-2 border-[#080808] dark:border-[#FFFFFF] ${isMine ? "bg-[rgba(14,14,18,0.92)] text-[#FFFFFF] dark:bg-[rgba(244,244,248,0.94)] dark:text-[#080808]" : "bg-[rgba(255,255,255,0.84)] dark:bg-[rgba(30,30,36,0.86)]"}`
                                      : isMine
                                      ? "bg-[rgba(14,14,18,0.92)] text-[#FFFFFF] dark:bg-[rgba(244,244,248,0.94)] dark:text-[#080808] shadow-[0_6px_18px_rgba(0,0,0,0.08)]"
                                      : "bg-[rgba(255,255,255,0.82)] text-[#080808] dark:bg-[rgba(30,30,36,0.84)] dark:text-[#FFFFFF] border border-white/80 dark:border-[#32323A] shadow-[0_4px_14px_rgba(15,23,42,0.05)]"
                                  }`}
                                >
                                  {!groupedWithPrev && (
                                    <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                                      <span className="font-semibold text-[11px]">{isMine ? "You" : m.sender_name}</span>
                                      <span className="inline-flex items-center gap-1 tabular-nums">
                                        {new Date(m.created_at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}
                                        {!m.deleted_at && m.edited_at ? " · edited" : ""}
                                        {!m.deleted_at && m.is_pinned && <Pin className="w-3 h-3" />}
                                        {!m.deleted_at && isMine && <CheckCheck className="w-3 h-3 opacity-80" />}
                                      </span>
                                    </div>
                                  )}

                                  {m.deleted_at ? (
                                    <p className="text-[12px]">This message was deleted.</p>
                                  ) : (
                                    <>

                                  {parentPreview && (
                                    <div className="px-2 py-1 rounded border-l-2 border-current/50 bg-black/5 dark:bg-white/10 text-[11px] truncate opacity-85">
                                      Reply to {parentPreview.senderName || parentPreview.sender_name}: {parentPreview.bodyText || parentPreview.body_text}
                                    </div>
                                  )}

                                  {m.forwarded_preview && (
                                    <div className="px-2 py-1 rounded border border-current/20 bg-black/5 dark:bg-white/10 text-[11px] space-y-0.5 opacity-90">
                                      <div className="text-[10px] font-semibold inline-flex items-center gap-1">
                                        <Forward className="w-3 h-3" /> Forwarded from {m.forwarded_preview.senderName} ({m.forwarded_preview.conversationName})
                                      </div>
                                      <p className="line-clamp-2 opacity-80">{m.forwarded_preview.bodyPreview}</p>
                                    </div>
                                  )}

                                  {editingMsgId === m.id ? (
                                    <div className="flex items-center gap-1.5 pt-1">
                                      <input
                                        type="text"
                                        value={editingText}
                                        onChange={(e) => setEditingText(e.target.value)}
                                        className={`flex-1 h-7 px-2 rounded border text-[12px] ${inputCls}`}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => void handleMsgAction(m.id, "edit", { bodyText: editingText })}
                                        className="h-7 px-2 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] cursor-pointer"
                                      >
                                        Save
                                      </button>
                                      <button type="button" onClick={() => setEditingMsgId(null)} className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}>
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">{m.body_text}</p>
                                  )}

                                  {/* Attachments (inline image thumbnails + file cards) */}
                                  {Array.isArray(m.attachments) && m.attachments.length > 0 && !m.deleted_at && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                      {m.attachments.map((att: any) =>
                                        String(att.mimeType || "").startsWith("image/") ? (
                                          <button
                                            key={att.fileId}
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              openFilePreview({ fileId: att.fileId, name: att.name, mimeType: att.mimeType });
                                            }}
                                            className="rounded border border-current/25 overflow-hidden text-left cursor-pointer max-w-[200px]"
                                          >
                                            <img
                                              src={`/api/connect/files/${encodeURIComponent(att.fileId)}?disposition=inline`}
                                              alt={att.name}
                                              className="w-full max-h-36 object-cover"
                                            />
                                            <div className="px-1.5 py-0.5 text-[10px] truncate">{att.name}</div>
                                          </button>
                                        ) : (
                                          <div key={att.fileId} className={`px-2 py-1 rounded border text-[11px] flex items-center gap-1.5 ${cardCls}`}>
                                            <FileText className="w-3.5 h-3.5 shrink-0" />
                                            <span className="truncate max-w-[160px]">{att.name}</span>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                openFilePreview({ fileId: att.fileId, name: att.name, mimeType: att.mimeType });
                                              }}
                                              className="underline cursor-pointer"
                                            >
                                              Preview
                                            </button>
                                            <a
                                              href={`/api/connect/files/${encodeURIComponent(att.fileId)}`}
                                              onClick={(e) => e.stopPropagation()}
                                              className="underline"
                                            >
                                              Download
                                            </a>
                                          </div>
                                        )
                                      )}
                                    </div>
                                  )}

                                  {/* Shared ERP Report/Record & Google Meet Cards */}
                                  {Array.isArray(m.erp_refs) && m.erp_refs.length > 0 && !m.deleted_at && (
                                    <div className="flex flex-col gap-1.5 pt-1">
                                      {m.erp_refs.map((ref: any, rIdx: number) =>
                                        ref.type === "google_meet" ? (
                                          <div
                                            key={rIdx}
                                            data-testid="connect-meet-card"
                                            className={`p-3 rounded-[12px] border text-[11.5px] space-y-2 max-w-[340px] ${cardCls}`}
                                          >
                                            <div className="flex items-start justify-between gap-2">
                                              <div className="min-w-0">
                                                <div className="font-semibold inline-flex items-center gap-1.5 max-w-full">
                                                  <Video className="w-3.5 h-3.5 shrink-0" />
                                                  <span className="truncate">{ref.title || "Google Meet"}</span>
                                                </div>
                                                {ref.organizerName && (
                                                  <div className={`text-[10.5px] mt-0.5 truncate ${mutedCls}`}>
                                                    Organizer: {ref.organizerName}
                                                  </div>
                                                )}
                                              </div>
                                              <span className={`text-[9.5px] px-1.5 py-0.5 rounded border uppercase shrink-0 ${subCls}`}>
                                                {ref.callStatus
                                                  ? `${ref.callMode === "audio" ? "Audio" : "Video"} · ${ref.callStatus}`
                                                  : ref.status === "cancelled"
                                                  ? "Cancelled"
                                                  : ref.meetingCode
                                                  ? "Meet"
                                                  : "Scheduled"}
                                              </span>
                                            </div>
                                            {ref.startAt && (
                                              <div className={`text-[10.5px] ${mutedCls}`}>
                                                {new Date(ref.startAt).toLocaleString("en-IN", {
                                                  timeZone: ref.timezone || "Asia/Kolkata",
                                                  day: "2-digit",
                                                  month: "short",
                                                  hour: "2-digit",
                                                  minute: "2-digit",
                                                })}{" "}
                                                IST
                                                {ref.durationMinutes ? ` · ${ref.durationMinutes}m` : ""}
                                                {ref.meetingCode ? ` · ${ref.meetingCode}` : ""}
                                              </div>
                                            )}
                                            <div className="flex items-center gap-1.5 pt-0.5">
                                              {ref.meetLink && (
                                                <a
                                                  href={ref.meetLink}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  onClick={(e) => e.stopPropagation()}
                                                  className="h-8 px-3 rounded-[7px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium inline-flex items-center gap-1.5"
                                                >
                                                  <Video className="w-3.5 h-3.5" /> Join
                                                </a>
                                              )}
                                              {ref.meetLink && (
                                                <Tooltip>
                                                  <TooltipTrigger asChild>
                                                    <button
                                                      type="button"
                                                      aria-label="Copy meeting link"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (typeof navigator !== "undefined" && navigator.clipboard) {
                                                          void navigator.clipboard.writeText(ref.meetLink);
                                                          notify.success("Meeting link copied.");
                                                        }
                                                      }}
                                                      className={`h-8 w-8 rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                                                    >
                                                      <LinkIcon className="w-3.5 h-3.5" />
                                                    </button>
                                                  </TooltipTrigger>
                                                  <TooltipContent>Copy Meeting Link</TooltipContent>
                                                </Tooltip>
                                              )}
                                              {canViewCalendar && (
                                                <Tooltip>
                                                  <TooltipTrigger asChild>
                                                    <button
                                                      type="button"
                                                      aria-label="View in Calendar"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        setSection("calendar");
                                                      }}
                                                      className={`h-8 w-8 rounded-[7px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                                                    >
                                                      <CalendarDays className="w-3.5 h-3.5" />
                                                    </button>
                                                  </TooltipTrigger>
                                                  <TooltipContent>Open in aCalendar</TooltipContent>
                                                </Tooltip>
                                              )}
                                            </div>
                                          </div>
                                        ) : (
                                          <div key={rIdx} className={`px-2.5 py-1.5 rounded border text-[11px] flex items-center gap-2 ${cardCls}`}>
                                            <Lock className="w-3 h-3 shrink-0" />
                                            <span>
                                              <strong>{ref.title || ref.module}</strong>
                                              {ref.subtitle ? ` · ${ref.subtitle}` : ""}
                                              {ref.confidentiality ? ` (${ref.confidentiality})` : ""}
                                            </span>
                                            {ref.fileId && (
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openFilePreview({ fileId: ref.fileId, name: `${ref.reportRef || "report"}.pdf`, mimeType: "application/pdf" });
                                                }}
                                                className="underline cursor-pointer font-medium"
                                              >
                                                Open PDF
                                              </button>
                                            )}
                                            {!ref.fileId && ref.module && onNavigateModule && (
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  onNavigateModule(ref.module);
                                                }}
                                                className="underline cursor-pointer font-medium"
                                              >
                                                Open Record
                                              </button>
                                            )}
                                          </div>
                                        )
                                      )}
                                    </div>
                                  )}

                                  {/* Emoji Reactions (NEVER shown on deleted messages) */}
                                  {m.reactions && Object.keys(m.reactions).length > 0 && !m.deleted_at && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {Object.entries(m.reactions).map(([em, users]: [string, any]) => (
                                        <button
                                          key={em}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleMsgAction(m.id, "react", { emoji: em });
                                          }}
                                          className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${cardCls}`}
                                        >
                                          {em} {Array.isArray(users) ? users.length : 1}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {/* Message Actions Bar (Hover on Desktop + Tap/Long-Press on Mobile) */}
                                  {!m.deleted_at && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className={`flex flex-wrap items-center gap-1 pt-1 text-[10px] ${
                                        activeMobileMsgMenuId === m.id
                                          ? "flex"
                                          : "hidden md:group-hover:flex"
                                      }`}
                                    >
                                      <button type="button" onClick={() => setReplyTo(m)} className="px-1.5 py-0.5 rounded border border-current/20 hover:bg-black/10 cursor-pointer inline-flex items-center gap-0.5" title="Reply">
                                        <Reply className="w-3 h-3" /> Reply
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setForwardMsg(m);
                                          setForwardTargetConvId(conversations.find((c) => c.id !== selectedConvId)?.id || "");
                                        }}
                                        className="px-1.5 py-0.5 rounded border border-current/20 hover:bg-black/10 cursor-pointer inline-flex items-center gap-0.5"
                                        title="Forward"
                                      >
                                        <Forward className="w-3 h-3" /> Forward
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void navigator.clipboard?.writeText(m.body_text || "");
                                          notify.info("Copied message.");
                                        }}
                                        className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer"
                                        title="Copy"
                                      >
                                        <Copy className="w-3 h-3" />
                                      </button>
                                      <button type="button" onClick={() => void handleMsgAction(m.id, m.is_pinned ? "unpin" : "pin")} className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer" title="Pin">
                                        <Pin className="w-3 h-3" />
                                      </button>
                                      <button type="button" onClick={() => void handleMsgAction(m.id, m.is_saved ? "unsave" : "save")} className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer" title="Save">
                                        <Star className={`w-3 h-3 ${m.is_saved ? "fill-current" : ""}`} />
                                      </button>
                                      {["👍", "✅", "👀", "⚡"].map((emo) => (
                                        <button key={emo} type="button" onClick={() => void handleMsgAction(m.id, "react", { emoji: emo })} className="px-1 cursor-pointer">
                                          {emo}
                                        </button>
                                      ))}
                                      <button type="button" onClick={() => void handleMsgAction(m.id, "details")} className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer" title="Message Info / Read Receipts">
                                        <Info className="w-3 h-3" />
                                      </button>
                                      {isMine && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingMsgId(m.id);
                                            setEditingText(m.body_text || "");
                                          }}
                                          className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer"
                                          title="Edit"
                                        >
                                          <Edit2 className="w-3 h-3" />
                                        </button>
                                      )}
                                      {!isMine && (
                                        <button type="button" onClick={() => setReportMsgModal(m)} className="p-1 rounded border border-current/20 hover:bg-black/10 cursor-pointer" title="Report message">
                                          <Flag className="w-3 h-3" />
                                        </button>
                                      )}
                                      {isMine && (
                                        <button type="button" onClick={() => void handleMsgAction(m.id, "delete")} className="p-1 text-rose-400 cursor-pointer" title="Delete">
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </React.Fragment>
                        );
                      })}

                      {/* Optimistic & Failed Retries */}
                      {queuedMsgs.map((q) => (
                        <div key={q.clientMsgId} className={`p-2 rounded border text-[12px] flex items-center justify-between gap-2 ${subCls}`}>
                          <span className="truncate">{q.bodyText}</span>
                          {q.status === "sending" ? (
                            <span className={`text-[11px] inline-flex items-center gap-1 ${mutedCls}`}><Loader2 className="w-3 h-3 animate-spin" /> Sending</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setQueuedMsgs((prev) => prev.map((x) => (x.clientMsgId === q.clientMsgId ? { ...x, status: "sending" } : x)));
                                void sendMessageWithId(q.clientMsgId, q.bodyText, q.attachments);
                              }}
                              className="text-[11px] text-rose-500 underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" /> Retry
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Bottom Composer (pinned grid row, Drag-Drop + Clipboard Paste + Enter/Shift+Enter) */}
                  {(selectedConv.conv_type !== "announcement" || canAnnouncements) && canMessage && threadSubTab === "chat" && (
                    <form
                      data-testid="connect-composer"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitComposer();
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragOver(true);
                      }}
                      onDragLeave={() => setIsDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDragOver(false);
                        const f = e.dataTransfer?.files?.[0];
                        if (f) void handleUploadAttachment(f);
                      }}
                      className={`relative z-20 p-2.5 border-t border-[#DADADA] dark:border-[#363636] space-y-2 shrink-0 transition-colors ${
                        isDragOver
                          ? "bg-[#080808]/5 dark:bg-[#FFFFFF]/10"
                          : isDark
                          ? "bg-[#1B2026]"
                          : "bg-[#FFFFFF]"
                      }`}
                    >
                      {replyTo && (
                        <div className={`px-2 py-1 rounded border text-[11px] flex items-center justify-between ${subCls}`}>
                          <span className="truncate">Replying to {replyTo.sender_name}: {replyTo.body_text}</span>
                          <button type="button" onClick={() => setReplyTo(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {mentionPickerOpen && (
                        <div className={`p-1.5 rounded border flex flex-wrap gap-1 ${subCls}`}>
                          {(selectedConv.participants?.length ? selectedConv.participants : directoryUsers)
                            .filter((u: any) => (u.userId || u.id) !== currentUser.id)
                            .map((u: any) => {
                              const uid = u.userId || u.id;
                              return (
                                <button
                                  key={uid}
                                  type="button"
                                  onClick={() => {
                                    setComposerText((p) => `${p ? `${p} ` : ""}@${u.name} `);
                                    setStagedMentions((p) => Array.from(new Set([...p, uid])));
                                    setMentionPickerOpen(false);
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${cardCls}`}
                                >
                                  @{u.name}
                                </button>
                              );
                            })}
                        </div>
                      )}
                      {erpPickerOpen && (
                        <div className={`p-2 rounded border space-y-1.5 ${subCls}`}>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={erpSearchQ}
                              onChange={(e) => {
                                const q = e.target.value;
                                setErpSearchQ(q);
                                fetch(`/api/connect/conversations?mode=erp_records&q=${encodeURIComponent(q)}`, { cache: "no-store" })
                                  .then((r) => (r.ok ? r.json() : null))
                                  .then((j) => setErpRecordResults(j?.records || []))
                                  .catch(() => {});
                              }}
                              placeholder="Filter authorized Quote, PO, or Order..."
                              className={`flex-1 h-7 px-2 rounded border text-[11px] ${inputCls}`}
                            />
                            <button type="button" onClick={() => setErpPickerOpen(false)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                          </div>
                          <div className="max-h-28 overflow-y-auto space-y-1">
                            {erpRecordResults.map((rec) => (
                              <button
                                key={`${rec.recordType}:${rec.recordId}`}
                                type="button"
                                onClick={() => {
                                  setStagedErpRefs((p) => [...p, rec]);
                                  setErpPickerOpen(false);
                                }}
                                className={`w-full text-left px-2 py-1 rounded border text-[11px] flex justify-between cursor-pointer ${cardCls}`}
                              >
                                <span className="font-medium">{rec.title}</span>
                                <span className={mutedCls}>{rec.subtitle}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {uploadingFile && (
                        <div className={`px-2.5 py-1.5 rounded border text-[11px] flex items-center justify-between gap-2 ${subCls}`}>
                          <span className="flex items-center gap-2">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Uploading private file ({uploadProgress}%)…</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => uploadXhrRef.current?.abort()}
                            className="text-rose-500 underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                      {failedUploadFile && !uploadingFile && (
                        <div className={`px-2.5 py-1.5 rounded border border-rose-500/40 text-[11px] flex items-center justify-between gap-2 ${subCls}`}>
                          <span className="text-rose-500 truncate">{uploadErrorMsg || `Failed to upload ${failedUploadFile.name}`}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleUploadAttachment(failedUploadFile)}
                              className="underline font-medium cursor-pointer"
                            >
                              Retry
                            </button>
                            <button
                              type="button"
                              onClick={() => { setFailedUploadFile(null); setUploadErrorMsg(""); }}
                              className="opacity-70 cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      )}
                      {emojiPickerOpen && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`p-2 rounded-[6px] border flex flex-wrap gap-1.5 ${subCls}`}
                        >
                          {["👍", "❤️", "✅", "🎯", "👏", "⚡", "🔥", "🚀", "📌", "💡", "🙏", "😄", "🤝", "📄"].map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                setComposerText((prev) => `${prev}${em}`);
                                setEmojiPickerOpen(false);
                              }}
                              className="w-7 h-7 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[15px] flex items-center justify-center cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      )}
                      {(stagedAttachments.length > 0 || stagedErpRefs.length > 0) && (
                        <div className="flex flex-wrap gap-1.5">
                          {stagedAttachments.map((a) => (
                            <span key={a.fileId} className={`px-2 py-0.5 rounded border text-[11px] inline-flex items-center gap-1 ${subCls}`}>
                              {a.name}
                              <button
                                type="button"
                                onClick={() => {
                                  setStagedAttachments((p) => p.filter((x) => x.fileId !== a.fileId));
                                  void fetch(`/api/connect/files/${encodeURIComponent(a.fileId)}`, { method: "DELETE" }).catch(() => {});
                                }}
                                className="cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                          {stagedErpRefs.map((r, i) => (
                            <span key={i} className={`px-2 py-0.5 rounded border text-[11px] inline-flex items-center gap-1 ${subCls}`}>
                              <Lock className="w-3 h-3" /> {r.title}
                              <button type="button" onClick={() => setStagedErpRefs((p) => p.filter((_, idx) => idx !== i))} className="cursor-pointer">
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-end gap-1 sm:gap-1.5 min-w-0 pb-[env(safe-area-inset-bottom)] md:pb-0">
                        <label className={`w-8 h-8 sm:min-w-[36px] sm:min-h-[36px] md:w-8 md:h-8 rounded-[9px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${subCls}`} title="Attach private file or drag & drop">
                          {uploadingFile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
                          <input
                            type="file"
                            className="hidden"
                            accept=".pdf,.xlsx,.xls,.csv,.doc,.docx,.png,.jpg,.jpeg,.webp"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleUploadAttachment(f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        {isCapacitorNative() && (
                          <button
                            type="button"
                            disabled={uploadingFile}
                            onClick={() => {
                              void captureOrPickNativeMedia("camera").then((f) => {
                                if (f) void handleUploadAttachment(f);
                              });
                            }}
                            className={`w-8 h-8 sm:min-w-[36px] sm:min-h-[36px] md:w-8 md:h-8 rounded-[9px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${subCls}`}
                            title="Capture photo with camera"
                            aria-label="Capture photo with camera"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEmojiPickerOpen((v) => !v);
                          }}
                          className={`w-8 h-8 sm:min-w-[36px] sm:min-h-[36px] md:w-8 md:h-8 rounded-[9px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${subCls}`}
                          title="Insert Emoji"
                          aria-label="Insert Emoji"
                        >
                          <Smile className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMentionPickerOpen((v) => !v)}
                          className={`w-8 h-8 sm:min-w-[36px] sm:min-h-[36px] md:w-8 md:h-8 rounded-[9px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${subCls}`}
                          title="Mention teammate (@)"
                        >
                          <AtSign className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErpPickerOpen((v) => !v);
                            fetch(`/api/connect/conversations?mode=erp_records`, { cache: "no-store" })
                              .then((r) => (r.ok ? r.json() : null))
                              .then((j) => setErpRecordResults(j?.records || []))
                              .catch(() => {});
                          }}
                          className={`w-8 h-8 sm:min-w-[36px] sm:min-h-[36px] md:w-8 md:h-8 rounded-[9px] border inline-flex items-center justify-center cursor-pointer shrink-0 ${subCls}`}
                          title="Share authorized ERP record"
                        >
                          <Briefcase className="w-3.5 h-3.5" />
                        </button>
                        <LazyAiAssistControl
                          theme={theme}
                          contextType={
                            selectedConv.conv_type === "announcement"
                              ? "connect_announcement"
                              : selectedConv.conv_type === "group" || selectedConv.conv_type === "channel"
                              ? "connect_group"
                              : "connect_dm"
                          }
                          draftText={composerText}
                          onApply={(next, kind) =>
                            setComposerText((prev) => (kind === "insert" && prev.trim() ? `${prev} ${next}` : next))
                          }
                          contextData={{
                            conversationType: selectedConv.conv_type,
                            companyName: selectedConv.name || undefined,
                            replySnippet: replyTo?.body ? String(replyTo.body).slice(0, 800) : undefined,
                          }}
                          size="md"
                          testId="connect-composer-ai-btn"
                        />
                        <textarea
                          ref={composerInputRef}
                          data-testid="connect-composer-input"
                          rows={1}
                          value={composerText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setComposerText(val);
                            if (val.endsWith("@")) setMentionPickerOpen(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void submitComposer();
                            }
                          }}
                          onPaste={(e) => {
                            const files = e.clipboardData?.files;
                            if (files && files.length > 0) {
                              e.preventDefault();
                              void handleUploadAttachment(files[0]);
                            }
                          }}
                          placeholder="Write a message..."
                          className={`flex-1 min-w-[120px] min-h-[34px] max-h-28 overflow-y-auto py-1.5 px-3 rounded-[10px] border text-[13px] resize-none leading-snug ${inputCls}`}
                        />
                        <button
                          type="submit"
                          data-testid="connect-composer-send-btn"
                          disabled={!composerText.trim() && stagedAttachments.length === 0 && stagedErpRefs.length === 0}
                          className="min-h-[36px] px-3.5 rounded-full bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 shrink-0 shadow-sm"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Send</span>
                        </button>
                      </div>
                    </form>
                  )}
                </>
              ) : (
                <div className={`flex-1 flex items-center justify-center p-6 text-[12px] ${mutedCls}`}>
                  Select a conversation or start a new chat.
                </div>
              )}
            </div>

            {/* Zone 5: Collapsible Conversation Details Panel */}
            {detailsOpen && selectedConv && (
              <div className="fixed inset-0 z-40 bg-black/40 md:static md:inset-auto md:bg-transparent md:z-auto flex justify-end">
                <ConnectDetailsPanel
                  theme={theme}
                  conversation={selectedConv}
                  messages={messages}
                  sharedFiles={convFiles}
                  hasMoreFiles={convFilesHasMore}
                  onLoadMoreFiles={() => void loadConvFiles(selectedConv.id, false)}
                  currentUserId={currentUser.id}
                  canManageConv={selectedConv.participant_role === "owner" || canSyncOrg}
                  onClose={() => {
                    setDetailsOpen(false);
                    void handleConvPostAction("save_layout_prefs", { connectPanelWidth: listWidth, connectDetailsOpen: false });
                  }}
                  onMuteToggle={() =>
                    void handleConvPostAction("mute_conversation", { conversationId: selectedConv.id, muted: !selectedConv.muted_until })
                  }
                  onOpenMembers={() => {
                    setRenameGroupVal(selectedConv.name || "");
                    setManageMembersOpen(true);
                  }}
                  onLeave={() => void handleConvPostAction("leave_conversation", { conversationId: selectedConv.id })}
                  onArchive={() => void handleConvPostAction("archive_conversation", { conversationId: selectedConv.id, archived: true })}
                  onOpenCalendar={canViewCalendar ? () => setSection("calendar") : undefined}
                  onPreviewFile={openFilePreview}
                  onUnpinMessage={(msgId) => void handleMsgAction(msgId, "unpin")}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Mobile Capsule (hidden inside active full-screen thread) */}
      {!(mobileShowThread && isChatWorkspace) && (
        <nav
          aria-label="aConnect mobile navigation"
          className={`md:hidden fixed bottom-[max(0.5rem,env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.25rem)] max-w-[392px] rounded-full px-1.5 py-1 flex items-center justify-around gap-0.5 ${
            isDark ? "aven-glass-capsule-dark" : "aven-glass-capsule-light"
          }`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mobile-aconnect-tab-${item.id}`}
                onClick={() => {
                  setSection(item.id);
                  setMobileShowThread(false);
                }}
                className={`relative flex-1 min-w-0 py-1.5 px-1 rounded-full flex flex-col items-center gap-0.5 text-[9.5px] transition-all cursor-pointer ${
                  active
                    ? isDark
                      ? "bg-[#FFFFFF]/16 text-[#FFFFFF] font-semibold"
                      : "bg-[#080808] text-[#FFFFFF] font-semibold shadow-sm"
                    : mutedCls
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-full leading-none">{item.shortLabel}</span>
                {Number(item.badge || 0) > 0 && (
                  <span
                    className={`absolute top-0.5 right-2 min-w-[14px] h-[14px] px-1 rounded-full text-[8.5px] font-bold flex items-center justify-center tabular-nums ${
                      active
                        ? "bg-[#FFFFFF] text-[#080808]"
                        : "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* Contextual aConnect Quick Guide Drawer/Modal */}
      {helpSheetOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className={`w-full max-w-md border rounded-[8px] p-4 space-y-3 text-[12px] ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold flex items-center gap-2">
                <HelpCircle className="w-4 h-4" /> aConnect Quick Guide
              </h4>
              <button type="button" onClick={() => setHelpSheetOpen(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <ul className={`space-y-1.5 text-[12px] ${mutedCls}`}>
              <li><strong className={isDark ? "text-white" : "text-black"}>Start a Chat or Group:</strong> Click <strong>New</strong> in the top bar (or the floating <strong>+</strong> button on mobile).</li>
              <li><strong className={isDark ? "text-white" : "text-black"}>Send Files &amp; Images:</strong> Click the paperclip icon, paste a screenshot with <kbd className="px-1 border rounded">Ctrl+V</kbd>, or drag and drop a file onto the composer.</li>
              <li><strong className={isDark ? "text-white" : "text-black"}>Share ERP Records:</strong> Click the briefcase icon in the composer to link an authorized Quotation, PO, or Order.</li>
              <li><strong className={isDark ? "text-white" : "text-black"}>Actions:</strong> Hover any message on desktop (or tap/long-press on mobile) to Reply, Forward, Pin, Star, Edit, or view Read Info.</li>
            </ul>
            <div className="flex justify-end gap-2 pt-1">
              {onOpenHelpGuide && (
                <button
                  type="button"
                  onClick={() => { setHelpSheetOpen(false); onOpenHelpGuide("aconnect"); }}
                  className={`h-8 px-3 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
                >
                  Open Full aHelp Guides
                </button>
              )}
              <button
                type="button"
                onClick={() => setHelpSheetOpen(false)}
                className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Chat / Group / Channel Modal */}
      {newModalType && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleStartConversation} className={`w-full max-w-md border rounded-[8px] p-4 space-y-3 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold">
                {newModalType === "dm" ? "Start Direct Message" : newModalType === "channel" ? "Create Department Channel" : "Create Private Group"}
              </h4>
              <button type="button" onClick={() => setNewModalType(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {newModalType !== "dm" && (
              <>
                <input
                  type="text"
                  required
                  value={newConvName}
                  onChange={(e) => setNewConvName(e.target.value)}
                  placeholder={newModalType === "channel" ? "#sales-pipeline" : "Project team name"}
                  className={`w-full h-9 px-2.5 rounded border text-[13px] ${inputCls}`}
                />
                {newModalType === "group" && (
                  <select
                    value={newGroupCategory}
                    onChange={(e) => setNewGroupCategory(e.target.value as any)}
                    className={`w-full h-8 px-2 rounded border text-[12px] ${inputCls}`}
                  >
                    <option value="custom">Category: Custom Collaboration Group</option>
                    <option value="project">Category: Project Team</option>
                    <option value="department">Category: Department Group</option>
                  </select>
                )}
              </>
            )}
            <div className="max-h-56 overflow-y-auto space-y-1 border rounded p-2 border-[#DADADA] dark:border-[#363636]">
              {directoryUsers
                .filter((u) => u.id !== currentUser.id)
                .map((u) => {
                  const sel = selectedMemberIds.includes(u.id);
                  return (
                    <label key={u.id} className="flex items-center justify-between gap-2 p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer text-[12px]">
                      <div className="flex items-center gap-2">
                        <input
                          type={newModalType === "dm" ? "radio" : "checkbox"}
                          checked={sel}
                          onChange={() =>
                            setSelectedMemberIds((prev) =>
                              newModalType === "dm"
                                ? [u.id]
                                : prev.includes(u.id)
                                ? prev.filter((x) => x !== u.id)
                                : [...prev, u.id]
                            )
                          }
                        />
                        <span>{u.name}</span>
                      </div>
                      <span className={`text-[11px] ${mutedCls}`}>{u.role}</span>
                    </label>
                  );
                })}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewModalType(null)} className={`h-8 px-3 rounded border text-[12px] cursor-pointer ${subCls}`}>Cancel</button>
              <button type="submit" className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer">
                Continue
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleForwardSubmit} className={`w-full max-w-md border rounded-[8px] p-4 space-y-3 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold">Forward Message</h4>
              <button type="button" onClick={() => setForwardMsg(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className={`p-2 rounded border text-[11px] line-clamp-3 ${subCls}`}>
              <strong>{forwardMsg.sender_name}:</strong> {forwardMsg.body_text}
            </div>
            <select
              required
              value={forwardTargetConvId}
              onChange={(e) => setForwardTargetConvId(e.target.value)}
              className={`w-full h-9 px-2 rounded border text-[12px] ${inputCls}`}
            >
              <option value="">Select destination conversation...</option>
              {conversations
                .filter((c) => !c.is_archived && (c.conv_type !== "announcement" || canAnnouncements))
                .map((c) => (
                  <option key={c.id} value={c.id}>{getConvTitle(c)}</option>
                ))}
            </select>
            <input
              type="text"
              value={forwardNote}
              onChange={(e) => setForwardNote(e.target.value)}
              placeholder="Optional note..."
              className={`w-full h-9 px-2.5 rounded border text-[12px] ${inputCls}`}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setForwardMsg(null)} className={`h-8 px-3 rounded border text-[12px] cursor-pointer ${subCls}`}>Cancel</button>
              <button type="submit" className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer">Forward</button>
            </div>
          </form>
        </div>
      )}

      {/* Message Details / Read Receipts Modal */}
      {detailsModalData && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className={`w-full max-w-sm border rounded-[8px] p-4 space-y-3 text-[12px] ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold">Message Delivery &amp; Read Info</h4>
              <button type="button" onClick={() => setDetailsModalData(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className={`text-[11px] ${mutedCls}`}>
              Sent: {new Date(detailsModalData.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
              {detailsModalData.editedAt && ` · Edited ${new Date(detailsModalData.editedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}`}
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {(detailsModalData.readers || []).map((r: any) => (
                <div key={r.userId} className={`p-2 rounded border flex items-center justify-between ${subCls}`}>
                  <div>
                    <div className="font-medium">{r.name}</div>
                    <div className={`text-[10px] ${mutedCls}`}>{r.role}</div>
                  </div>
                  <span className={`text-[10px] inline-flex items-center gap-1 ${r.hasRead ? "font-semibold" : mutedCls}`}>
                    {r.hasRead ? <CheckCheck className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                    {r.hasRead ? "Read" : "Delivered"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Report Inappropriate Message Modal */}
      {reportMsgModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleMsgAction(reportMsgModal.id, "report", { reason: reportReason });
            }}
            className={`w-full max-w-sm border rounded-[8px] p-4 space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold">Report Message to Security</h4>
              <button type="button" onClick={() => setReportMsgModal(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <input
              type="text"
              required
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className={`w-full h-9 px-2.5 rounded border text-[12px] ${inputCls}`}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportMsgModal(null)} className={`h-8 px-3 rounded border text-[12px] cursor-pointer ${subCls}`}>Cancel</button>
              <button type="submit" className="h-8 px-3 rounded bg-rose-600 text-white text-[12px] font-medium cursor-pointer">Submit Report</button>
            </div>
          </form>
        </div>
      )}

      {/* Private File Inline Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-6">
          <div className={`w-full max-w-4xl h-[85dvh] border rounded-[8px] flex flex-col overflow-hidden ${cardCls}`}>
            <div className="px-3.5 py-2.5 border-b border-[#DADADA] dark:border-[#363636] flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold truncate">{previewFile.name}</span>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/connect/files/${encodeURIComponent(previewFile.fileId)}`}
                  className={`h-[28px] px-2.5 rounded border text-[11px] inline-flex items-center gap-1 ${subCls}`}
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button type="button" onClick={() => setPreviewFile(null)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="flex-1 bg-black/5 dark:bg-black/40 flex items-center justify-center overflow-auto p-3">
              {previewFile.mimeType.startsWith("image/") ? (
                <img
                  src={`/api/connect/files/${encodeURIComponent(previewFile.fileId)}?disposition=inline`}
                  alt={previewFile.name}
                  className="max-w-full max-h-full object-contain"
                />
              ) : previewFile.mimeType === "application/pdf" ? (
                <iframe
                  src={`/api/connect/files/${encodeURIComponent(previewFile.fileId)}?disposition=inline`}
                  title={previewFile.name}
                  className="w-full h-full border-0 bg-white"
                />
              ) : loadingStructuredPreview ? (
                <div className={`text-[12px] flex items-center gap-2 ${mutedCls}`}>
                  <Loader2 className="w-4 h-4 animate-spin" /> Rendering structured preview…
                </div>
              ) : structuredPreview?.kind === "table" ? (
                <div className="w-full h-full overflow-auto bg-[#FFFFFF] dark:bg-[#101010] border border-[#DADADA] dark:border-[#363636] rounded p-3">
                  <div className={`text-[11px] font-semibold mb-2 ${mutedCls}`}>Sheet: {structuredPreview.sheetName}</div>
                  <table className="w-full text-[11px] border-collapse">
                    <tbody>
                      {(structuredPreview.rows || []).map((row: string[], rIdx: number) => (
                        <tr key={rIdx} className={rIdx === 0 ? "font-semibold bg-[#F5F5F5] dark:bg-[#181818]" : "border-t border-[#DADADA] dark:border-[#363636]"}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="p-1.5 border border-[#DADADA]/60 dark:border-[#363636]/60">{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : structuredPreview?.kind === "document" ? (
                <div className="w-full h-full overflow-auto bg-[#FFFFFF] dark:bg-[#101010] border border-[#DADADA] dark:border-[#363636] rounded p-5 space-y-2 text-[13px] leading-relaxed">
                  {(structuredPreview.paragraphs || []).length === 0 ? (
                    <p className={mutedCls}>Document contains no readable text paragraphs.</p>
                  ) : (
                    structuredPreview.paragraphs.map((para: string, idx: number) => (
                      <p key={idx}>{para}</p>
                    ))
                  )}
                </div>
              ) : (
                <div className="text-center space-y-2">
                  <p className="text-[13px]">Inline preview unavailable for {previewFile.mimeType}.</p>
                  <a
                    href={`/api/connect/files/${encodeURIComponent(previewFile.fileId)}`}
                    className="h-8 px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Download File
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Group / Channel Member Administration Modal */}
      {manageMembersOpen && selectedConv && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className={`w-full max-w-md border rounded-[8px] p-4 space-y-3 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h4 className="text-[14px] font-semibold">Manage Members — {getConvTitle(selectedConv)}</h4>
              <button type="button" onClick={() => setManageMembersOpen(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={renameGroupVal}
                onChange={(e) => setRenameGroupVal(e.target.value)}
                placeholder="Rename group/channel..."
                className={`flex-1 h-8 px-2.5 rounded border text-[12px] ${inputCls}`}
              />
              <button
                type="button"
                onClick={async () => {
                  const j = await handleConvPostAction("manage_members", { conversationId: selectedConv.id, renameTo: renameGroupVal });
                  if (j) notify.success("Updated conversation title.");
                }}
                className="h-8 px-2.5 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
              >
                Rename
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto border rounded p-2 border-[#DADADA] dark:border-[#363636]">
              {(selectedConv.participants || []).map((p: any) => (
                <div key={p.userId} className="flex items-center justify-between text-[12px]">
                  <span>{p.name} ({p.participantRole})</span>
                  {p.userId !== selectedConv.created_by && (
                    <button
                      type="button"
                      onClick={() => void handleConvPostAction("manage_members", { conversationId: selectedConv.id, removeUserId: p.userId })}
                      className="text-[11px] text-rose-500 underline cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <p className={`text-[11px] ${mutedCls}`}>Add Active Member</p>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {directoryUsers
                  .filter((u) => !(selectedConv.participants || []).some((p: any) => p.userId === u.id))
                  .map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => void handleConvPostAction("manage_members", { conversationId: selectedConv.id, addUserId: u.id })}
                      className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${subCls}`}
                    >
                      + {u.name}
                    </button>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {convMeetingModalMode && selectedConv && (
        <LazyConnectMeetingModal
          isOpen={Boolean(convMeetingModalMode)}
          mode={convMeetingModalMode}
          onClose={() => setConvMeetingModalMode(null)}
          theme={theme}
          conversationId={selectedConv.id}
          conversationTitle={getConvTitle(selectedConv)}
          conversationType={selectedConv.conv_type}
          canPublishAnnouncements={canAnnouncements}
          currentUserId={currentUser.id}
          currentUserEmail={currentUser.email}
          defaultParticipants={(selectedConv.participants || []).map((p: any) => ({
            userId: p.userId || p.id,
            name: p.name || p.email || "Member",
            email: p.email || "",
          }))}
          onMeetingCreated={async () => {
            setMsgFilter("all");
            await Promise.all([
              loadMessages(selectedConv.id),
              loadConversationsAndDirectory(),
            ]);
          }}
        />
      )}

      {reportDialogOpen && (
        <LazyReportDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="connect"
          reportOptions={[
            { value: "meetings_schedule", label: "Meetings & Collaboration Schedule Report" },
          ]}
          defaultReportType="meetings_schedule"
          onEmailReport={onEmailReport}
        />
      )}

      <GoogleMeetOnboardingModal
        isOpen={callOnboardingOpen}
        onClose={() => setCallOnboardingOpen(false)}
        theme={theme}
        officialEmail={currentUser.email}
        userId={currentUser.id}
        connectionState={callOnboardingState.connectionState}
        errorMessage={callOnboardingState.error}
        pendingAction={callOnboardingState.pending || null}
      />
    </div>
  );
}
