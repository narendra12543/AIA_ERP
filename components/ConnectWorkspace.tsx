"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  ArrowLeft,
  AtSign,
  BellOff,
  Briefcase,
  Calendar,
  Check,
  ClipboardList,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Hash,
  History,
  Loader2,
  Lock,
  Megaphone,
  MessageSquare,
  Paperclip,
  Pin,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Send,
  Share2,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission } from "../lib/permissions";

const LazyCalendarWorkspace = dynamic(() => import("./CalendarWorkspace"), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-[#525252] dark:text-[#B5B5B5]">Loading aCalendar...</div>,
});

const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

interface ConnectWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
  enableCalendar?: boolean;
  onNavigateModule?: (view: string) => void;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
}

type ConnectSection = "messages" | "channels" | "announcements" | "calendar" | "files" | "requests";

interface LocalQueuedMsg {
  clientMsgId: string;
  bodyText: string;
  attachments: any[];
  status: "sending" | "failed";
  error?: string;
}

export default function ConnectWorkspace({
  theme,
  currentUser,
  enableCalendar = true,
  onNavigateModule,
  onEmailReport,
}: ConnectWorkspaceProps) {
  const isDark = theme === "dark";
  const cardCls = isDark ? "bg-[#101010] border-[#363636] text-[#FFFFFF]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark ? "bg-[#181818] border-[#363636]" : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#B5B5B5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#525252]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const canMessage = hasPermission(currentUser, "connect.message");
  const canAnnouncements = hasPermission(currentUser, "connect.announcements");
  const canCreateChannels = hasPermission(currentUser, "connect.channels_manage") || hasPermission(currentUser, "connect.manage");
  const canViewCalendar = enableCalendar && hasPermission(currentUser, "calendar.view");
  const canRequestReports = hasPermission(currentUser, "reports.request");

  const [section, setSection] = useState<ConnectSection>("messages");
  const [conversations, setConversations] = useState<any[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<any[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>("");
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [messages, setMessages] = useState<any[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<string | null>(null);
  const [msgFilter, setMsgFilter] = useState<"all" | "pinned" | "saved">("all");
  const [queuedMsgs, setQueuedMsgs] = useState<LocalQueuedMsg[]>([]);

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
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[] | null>(null);

  const [newModalType, setNewModalType] = useState<"dm" | "group" | "channel" | null>(null);
  const [newConvName, setNewConvName] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [manageMembersOpen, setManageMembersOpen] = useState(false);
  const [renameGroupVal, setRenameGroupVal] = useState("");
  const [filesVault, setFilesVault] = useState<any[]>([]);
  const [previewFile, setPreviewFile] = useState<{ fileId: string; name: string; mimeType: string } | null>(null);
  const [structuredPreview, setStructuredPreview] = useState<any | null>(null);
  const [loadingStructuredPreview, setLoadingStructuredPreview] = useState(false);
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
  const savedListScrollTopRef = useRef<number>(0);
  const msgAbortRef = useRef<AbortController | null>(null);
  const lastSyncIsoRef = useRef<string | null>(null);

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId]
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
      const [cRes, dRes] = await Promise.all([
        fetch("/api/connect/conversations", { cache: "no-store" }),
        fetch("/api/connect/conversations?mode=directory", { cache: "no-store" }),
      ]);
      if (cRes.ok) {
        const j = await cRes.json();
        const rows = Array.isArray(j.conversations) ? j.conversations : [];
        setConversations(rows);
        if (j.myPresence?.presence_status) setPresenceStatus(j.myPresence.presence_status);
        setSelectedConvId((prev) => prev || rows[0]?.id || "");
      }
      if (dRes.ok) {
        const dj = await dRes.json();
        setDirectoryUsers(Array.isArray(dj.users) ? dj.users : []);
      }
    } catch {}
  }, []);

  const loadMessages = useCallback(
    async (convId: string, opts?: { incremental?: boolean; cursor?: string }) => {
      if (!convId) return;
      if (!opts?.incremental) {
        msgAbortRef.current?.abort();
      }
      const ctrl = new AbortController();
      if (!opts?.incremental) msgAbortRef.current = ctrl;

      const qs = new URLSearchParams({ conversationId: convId, limit: "35", filter: msgFilter });
      if (opts?.incremental && lastSyncIsoRef.current) {
        qs.set("since", lastSyncIsoRef.current);
      } else if (opts?.cursor) {
        qs.set("cursor", opts.cursor);
      }

      try {
        const res = await fetch(`/api/connect/messages?${qs.toString()}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!res.ok || ctrl.signal.aborted) return;
        const json = await res.json();
        const fetched = Array.isArray(json.messages) ? json.messages : [];
        if (json.syncTimestamp) lastSyncIsoRef.current = json.syncTimestamp;

        if (opts?.incremental) {
          if (fetched.length > 0) {
            setMessages((prev) => {
              const map = new Map(prev.map((m) => [m.id, m]));
              for (const m of fetched) map.set(m.id, m);
              return Array.from(map.values()).sort(
                (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
              );
            });
          }
        } else if (opts?.cursor) {
          setMessages((prev) => [...fetched, ...prev]);
          setHasMoreHistory(Boolean(json.hasMore));
          setOldestCursor(json.oldestCursor || null);
        } else {
          setMessages(fetched);
          setHasMoreHistory(Boolean(json.hasMore));
          setOldestCursor(json.oldestCursor || null);
          const lastId = fetched[fetched.length - 1]?.id;
          void fetch("/api/connect/messages", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_read", conversationId: convId, lastMessageId: lastId }),
          }).then(() => {
            setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)));
          });
        }
      } catch {}
    },
    [msgFilter]
  );

  useEffect(() => {
    void loadConversationsAndDirectory();
  }, [loadConversationsAndDirectory]);

  useEffect(() => {
    if (!selectedConvId) return;
    lastSyncIsoRef.current = null;
    void loadMessages(selectedConvId);
  }, [selectedConvId, msgFilter, loadMessages]);

  // Draft recovery in sessionStorage per conversation
  useEffect(() => {
    if (!selectedConvId || typeof window === "undefined") return;
    const savedDraft = sessionStorage.getItem(`aven_connect_draft_${selectedConvId}`) || "";
    setComposerText(savedDraft);
  }, [selectedConvId]);

  useEffect(() => {
    if (!selectedConvId || typeof window === "undefined") return;
    sessionStorage.setItem(`aven_connect_draft_${selectedConvId}`, composerText);
  }, [composerText, selectedConvId]);

  // Visibility-aware single-flight incremental sync (every 4s while visible)
  useEffect(() => {
    if (section !== "messages" && section !== "channels" && section !== "announcements") return;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (selectedConvId) {
        void loadMessages(selectedConvId, { incremental: true });
      }
      void loadConversationsAndDirectory();
    }, 4000);
    return () => clearInterval(interval);
  }, [section, selectedConvId, loadMessages, loadConversationsAndDirectory]);

  useEffect(() => {
    if (section === "files") {
      fetch("/api/connect/conversations?mode=files", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.files) setFilesVault(j.files);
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
    erpRefsVal: any[] = []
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
          parentMessageId: replyTo?.id || undefined,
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
      }
    } catch {
      setQueuedMsgs((prev) =>
        prev.map((q) => (q.clientMsgId === clientMsgId ? { ...q, status: "failed", error: "Network error" } : q))
      );
    }
  }

  async function handleSendComposer(e: React.FormEvent) {
    e.preventDefault();
    const txt = composerText.trim();
    if ((!txt && stagedAttachments.length === 0 && stagedErpRefs.length === 0) || !selectedConvId) return;

    const clientMsgId = `cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const attachCopy = [...stagedAttachments];
    const mentionCopy = [...stagedMentions];
    const erpCopy = [...stagedErpRefs];
    setQueuedMsgs((prev) => [...prev, { clientMsgId, bodyText: txt || erpCopy[0]?.title || "Shared file", attachments: attachCopy, status: "sending" }]);
    setComposerText("");
    setStagedAttachments([]);
    setStagedMentions([]);
    setStagedErpRefs([]);
    setReplyTo(null);
    if (typeof window !== "undefined") sessionStorage.removeItem(`aven_connect_draft_${selectedConvId}`);
    await sendMessageWithId(clientMsgId, txt, attachCopy, mentionCopy, erpCopy);
  }

  async function handleUploadAttachment(file: File) {
    setUploadingFile(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("sourceModule", "connect");

      const json = await new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/connect/files");
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          let parsed: any = {};
          try {
            parsed = JSON.parse(xhr.responseText || "{}");
          } catch {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(parsed);
          else reject(new Error(parsed.error || `Upload failed (HTTP ${xhr.status}).`));
        };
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
      notify.success(`Attached "${json.file.name}" securely.`);
    } catch (err: any) {
      notify.error(err?.message || "Upload failed.");
    } finally {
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

  async function handleStartConversation(e: React.FormEvent) {
    e.preventDefault();
    if (!newModalType) return;
    if (newModalType === "dm") {
      const uid = selectedMemberIds[0];
      if (!uid) return;
      const res = await fetch("/api/connect/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_dm", targetUserId: uid }),
      });
      const j = await res.json();
      if (res.ok && j.conversation?.id) {
        setNewModalType(null);
        setSelectedMemberIds([]);
        await loadConversationsAndDirectory();
        setSelectedConvId(j.conversation.id);
        setMobileShowThread(true);
      }
      return;
    }

    const res = await fetch("/api/connect/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: newModalType === "channel" ? "create_channel" : "create_group",
        name: newConvName.trim(),
        memberIds: selectedMemberIds,
      }),
    });
    const j = await res.json();
    if (res.ok && j.conversation?.id) {
      setNewModalType(null);
      setNewConvName("");
      setSelectedMemberIds([]);
      await loadConversationsAndDirectory();
      setSelectedConvId(j.conversation.id);
      setMobileShowThread(true);
    } else {
      notify.error(j.error || "Could not create conversation.");
    }
  }

  async function handleMsgAction(msgId: string, action: "pin" | "unpin" | "save" | "unsave" | "delete" | "react" | "edit", extra?: any) {
    const res = await fetch("/api/connect/messages", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, messageId: msgId, ...extra }),
    });
    if (res.ok && selectedConvId) {
      if (action === "edit") {
        setEditingMsgId(null);
        setEditingText("");
      }
      await loadMessages(selectedConvId);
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

  const visibleConversations = useMemo(() => {
    if (section === "announcements") return conversations.filter((c) => c.conv_type === "announcement");
    if (section === "channels") return conversations.filter((c) => c.conv_type === "channel" || c.conv_type === "group");
    return conversations;
  }, [conversations, section]);

  const totalUnread = useMemo(
    () => conversations.reduce((s, c) => s + Number(c.unread_count || 0), 0),
    [conversations]
  );

  return (
    <div className="p-2.5 sm:p-4 md:p-5 max-w-[1440px] mx-auto w-full min-w-0 space-y-3">
      {/* Compact Header & Sub-Navigation */}
      <div className={`border rounded-[6px] p-2.5 sm:p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${cardCls}`}>
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
          {[
            { id: "messages", label: `Messages${totalUnread > 0 ? ` (${totalUnread})` : ""}`, icon: MessageSquare },
            { id: "channels", label: "Channels & Groups", icon: Hash },
            { id: "announcements", label: "Announcements", icon: Megaphone },
            ...(canViewCalendar ? [{ id: "calendar", label: "aCalendar & Meet", icon: Calendar }] : []),
            { id: "files", label: "Files", icon: FolderOpen },
            { id: "requests", label: "Report Requests", icon: ClipboardList },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`aconnect-tab-${tab.id}`}
                onClick={() => {
                  setSection(tab.id as ConnectSection);
                  setMobileShowThread(false);
                }}
                className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                  active
                    ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] border-[#080808] dark:border-[#FFFFFF]"
                    : `${subCls} ${mutedCls}`
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={presenceStatus}
            onChange={(e) => {
              const next = e.target.value as any;
              setPresenceStatus(next);
              void fetch("/api/connect/conversations", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "heartbeat_presence", status: next }),
              });
            }}
            className={`h-[30px] px-2 rounded-[5px] border text-[11px] ${inputCls}`}
            aria-label="Availability status"
          >
            <option value="online">Status: Online</option>
            <option value="busy">Status: Busy</option>
            <option value="dnd">Status: Do Not Disturb</option>
          </select>
          {canMessage && (
            <button
              type="button"
              onClick={() => setNewModalType("dm")}
              className="h-[30px] px-2.5 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> New Chat
            </button>
          )}
          {(hasPermission(currentUser, "reports.view") || hasPermission(currentUser, "reports.export")) && (
            <button
              type="button"
              onClick={() => setReportDialogOpen(true)}
              className={`h-[30px] px-2.5 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${subCls}`}
            >
              <Share2 className="w-3.5 h-3.5" /> Export &amp; Share
            </button>
          )}
        </div>
      </div>

      {/* Calendar View */}
      {section === "calendar" && canViewCalendar && (
        <LazyCalendarWorkspace theme={theme} currentUser={currentUser} directoryUsers={directoryUsers} />
      )}

      {/* Files Vault View */}
      {section === "files" && (
        <div className={`border rounded-[6px] p-3.5 space-y-3 ${cardCls}`}>
          <div className="flex items-center justify-between">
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
                    <th className="text-left p-2 font-medium">Owner</th>
                    <th className="text-right p-2 font-medium">Size</th>
                    <th className="text-right p-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filesVault.map((f) => (
                    <tr key={f.id} className="border-t border-[#DADADA] dark:border-[#363636]">
                      <td className="p-2 font-medium">{f.safe_name}</td>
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
            </div>
          )}
        </div>
      )}

      {/* Report Requests Workflow */}
      {section === "requests" && (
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
                <input type="text" value={reqType} onChange={(e) => setReqType(e.target.value)} placeholder="Report Type (e.g. order_register, quotation_register)" className={`sm:w-56 h-8 px-2.5 rounded border text-[12px] ${inputCls}`} />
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
      )}

      {/* Messaging / Channels / Announcements 2-Pane Split (Single-Pane Responsive on Mobile) */}
      {(section === "messages" || section === "channels" || section === "announcements") && (
        <div className={`border rounded-[6px] overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[520px] max-h-[calc(100dvh-210px)] ${cardCls}`}>
          {/* Conversation List Pane */}
          <div
            ref={listScrollRef}
            className={`${mobileShowThread ? "hidden md:flex" : "flex"} md:col-span-4 lg:col-span-3 flex-col border-r border-[#DADADA] dark:border-[#363636] min-h-0`}
          >
            <div className="p-2.5 border-b border-[#DADADA] dark:border-[#363636] space-y-2">
              <div className="relative">
                <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2.5 ${mutedCls}`} />
                <input
                  type="text"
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
                  placeholder="Search messages or people..."
                  className={`w-full h-8 pl-8 pr-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
                />
              </div>
              {canMessage && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewModalType("group")}
                    className={`flex-1 h-[28px] px-2 rounded border text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer ${subCls}`}
                  >
                    <Users className="w-3 h-3" /> New Group
                  </button>
                  {canCreateChannels && (
                    <button
                      type="button"
                      onClick={() => setNewModalType("channel")}
                      className={`flex-1 h-[28px] px-2 rounded border text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer ${subCls}`}
                    >
                      <Hash className="w-3 h-3" /> New Channel
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#DADADA]/60 dark:divide-[#363636]/60">
              {searchResults ? (
                <div className="p-2 space-y-1.5">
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
              ) : (
                visibleConversations.map((c) => {
                  const active = c.id === selectedConvId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      data-testid={`connect-conv-${c.id}`}
                      onClick={() => {
                        if (listScrollRef.current) savedListScrollTopRef.current = listScrollRef.current.scrollTop;
                        setSelectedConvId(c.id);
                        setMobileShowThread(true);
                      }}
                      className={`w-full text-left p-2.5 min-h-[54px] transition-colors cursor-pointer ${
                        active ? subCls : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium truncate">{getConvTitle(c)}</span>
                        {Number(c.unread_count || 0) > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[10px] font-semibold tabular-nums">
                            {c.unread_count}
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] truncate mt-0.5 ${mutedCls}`}>
                        {c.last_message_preview || (c.conv_type === "announcement" ? "Company Announcements" : "Start a conversation")}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Thread & Composer Pane */}
          <div className={`${mobileShowThread ? "flex" : "hidden md:flex"} md:col-span-8 lg:col-span-9 flex-col min-h-0`}>
            {selectedConv ? (
              <>
                {/* Thread Header */}
                <div className="px-3 py-2 border-b border-[#DADADA] dark:border-[#363636] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileShowThread(false);
                        setTimeout(() => {
                          if (listScrollRef.current) listScrollRef.current.scrollTop = savedListScrollTopRef.current;
                        }, 20);
                      }}
                      className="md:hidden min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded border border-[#DADADA] dark:border-[#363636] cursor-pointer"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <h3 className="text-[14px] font-semibold truncate">{getConvTitle(selectedConv)}</h3>
                      <p className={`text-[11px] truncate ${mutedCls}`}>
                        {selectedConv.conv_type === "announcement"
                          ? "Company-wide announcements"
                          : `${selectedConv.participants?.length || 1} participant(s)`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(["all", "pinned", "saved"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setMsgFilter(f)}
                        className={`h-[26px] px-2 rounded border text-[11px] capitalize cursor-pointer ${
                          msgFilter === f ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        void fetch("/api/connect/conversations", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "mute_conversation",
                            conversationId: selectedConv.id,
                            muted: !selectedConv.muted_until,
                          }),
                        }).then(loadConversationsAndDirectory)
                      }
                      className={`h-[26px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
                      title="Mute / Unmute"
                    >
                      <BellOff className="w-3 h-3" />
                    </button>
                    {(selectedConv.conv_type === "group" || selectedConv.conv_type === "channel") && (
                      <button
                        type="button"
                        data-testid="group-members-btn"
                        onClick={() => {
                          setRenameGroupVal(selectedConv.name || "");
                          setManageMembersOpen(true);
                        }}
                        className={`h-[26px] px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
                        title="Manage Group / Members"
                      >
                        <UserPlus className="w-3 h-3" /> Members
                      </button>
                    )}
                  </div>
                </div>

                {/* Messages Feed */}
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-0">
                  {hasMoreHistory && oldestCursor && (
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => void loadMessages(selectedConv.id, { cursor: oldestCursor })}
                        className={`h-[28px] px-3 rounded border text-[11px] cursor-pointer ${subCls}`}
                      >
                        Load Older Messages
                      </button>
                    </div>
                  )}

                  {messages.map((m) => {
                    const isMine = m.sender_id === currentUser.id;
                    const parentMsg = m.parent_message_id ? messages.find((x) => x.id === m.parent_message_id) : null;
                    return (
                      <div
                        key={m.id}
                        className={`p-2.5 rounded-[6px] border space-y-1 ${
                          m.is_pinned ? "border-[#080808] dark:border-[#FFFFFF]" : "border-[#DADADA] dark:border-[#363636]"
                        } ${isMine ? subCls : ""}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="font-semibold text-[12px]">{m.sender_name}</span>
                            <span className={mutedCls}>
                              {new Date(m.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                              {m.edited_at ? " · edited" : ""}
                            </span>
                            {m.is_pinned && <Pin className="w-3 h-3" />}
                          </div>
                          {!m.deleted_at && (
                            <div className="flex items-center gap-1 text-[11px]">
                              <button type="button" onClick={() => setReplyTo(m)} className={`p-1 hover:underline cursor-pointer ${mutedCls}`} title="Reply">
                                <Reply className="w-3 h-3" />
                              </button>
                              {isMine && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsgId(m.id);
                                    setEditingText(m.body_text || "");
                                  }}
                                  className={`p-1 cursor-pointer ${mutedCls}`}
                                  title="Edit"
                                >
                                  <Edit2 className="w-3 h-3" />
                                </button>
                              )}
                              <button type="button" onClick={() => void handleMsgAction(m.id, m.is_pinned ? "unpin" : "pin")} className={`p-1 cursor-pointer ${mutedCls}`} title="Pin">
                                <Pin className="w-3 h-3" />
                              </button>
                              <button type="button" onClick={() => void handleMsgAction(m.id, m.is_saved ? "unsave" : "save")} className={`p-1 cursor-pointer ${mutedCls}`} title="Save">
                                <Star className={`w-3 h-3 ${m.is_saved ? "fill-current" : ""}`} />
                              </button>
                              {["👍", "✅", "👀", "⚡"].map((emo) => (
                                <button key={emo} type="button" onClick={() => void handleMsgAction(m.id, "react", { emoji: emo })} className={`px-0.5 cursor-pointer ${mutedCls}`}>
                                  {emo}
                                </button>
                              ))}
                              {isMine && (
                                <button type="button" onClick={() => void handleMsgAction(m.id, "delete")} className="p-1 text-rose-500 cursor-pointer" title="Delete">
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {parentMsg && (
                          <div className={`px-2 py-1 rounded border-l-2 border-[#080808] dark:border-[#FFFFFF] text-[11px] truncate ${mutedCls}`}>
                            Reply to {parentMsg.sender_name}: {parentMsg.body_text}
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
                          <p className="text-[13px] whitespace-pre-wrap break-words">{m.body_text}</p>
                        )}

                        {/* Private Attachments */}
                        {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {m.attachments.map((att: any) => (
                              <div key={att.fileId} className={`px-2 py-1 rounded border text-[11px] flex items-center gap-1.5 ${cardCls}`}>
                                <FileText className="w-3.5 h-3.5" />
                                <span className="truncate max-w-[180px]">{att.name}</span>
                                <button
                                  type="button"
                                  onClick={() => openFilePreview({ fileId: att.fileId, name: att.name, mimeType: att.mimeType })}
                                  className="underline cursor-pointer"
                                >
                                  Preview
                                </button>
                                <a href={`/api/connect/files/${encodeURIComponent(att.fileId)}`} className="underline">
                                  Download
                                </a>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Shared ERP Report/Record Links */}
                        {Array.isArray(m.erp_refs) && m.erp_refs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {m.erp_refs.map((ref: any, idx: number) => (
                              <div key={idx} className={`px-2.5 py-1.5 rounded border text-[11px] flex items-center gap-2 ${cardCls}`}>
                                <Lock className="w-3 h-3" />
                                <span>
                                  <strong>{ref.title || ref.module}</strong>
                                  {ref.subtitle ? ` · ${ref.subtitle}` : ""}
                                  {ref.confidentiality ? ` (${ref.confidentiality})` : ""}
                                </span>
                                {ref.fileId && (
                                  <button
                                    type="button"
                                    onClick={() => openFilePreview({ fileId: ref.fileId, name: `${ref.reportRef || "report"}.pdf`, mimeType: "application/pdf" })}
                                    className="underline cursor-pointer font-medium"
                                  >
                                    Open PDF
                                  </button>
                                )}
                                {!ref.fileId && ref.module && onNavigateModule && (
                                  <button
                                    type="button"
                                    onClick={() => onNavigateModule(ref.module)}
                                    className="underline cursor-pointer font-medium"
                                  >
                                    Open Record
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Emoji Reactions */}
                        {m.reactions && Object.keys(m.reactions).length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {Object.entries(m.reactions).map(([em, users]: [string, any]) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => void handleMsgAction(m.id, "react", { emoji: em })}
                                className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${subCls}`}
                              >
                                {em} {Array.isArray(users) ? users.length : 1}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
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

                {/* Sticky Bottom Composer */}
                {(selectedConv.conv_type !== "announcement" || canAnnouncements) && canMessage && (
                  <form onSubmit={handleSendComposer} className="p-2.5 border-t border-[#DADADA] dark:border-[#363636] space-y-2 shrink-0">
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
                      <div className={`text-[11px] flex items-center gap-2 ${mutedCls}`}>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Uploading encrypted private file ({uploadProgress}%)…</span>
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
                    <div className="flex items-center gap-1.5">
                      <label className={`min-w-[36px] min-h-[36px] md:min-w-[32px] md:min-h-[32px] rounded-[5px] border inline-flex items-center justify-center cursor-pointer ${subCls}`} title="Attach private file">
                        {uploadingFile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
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
                      <button
                        type="button"
                        onClick={() => setMentionPickerOpen((v) => !v)}
                        className={`min-w-[36px] min-h-[36px] md:min-w-[32px] md:min-h-[32px] rounded-[5px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                        title="Mention teammate (@)"
                      >
                        <AtSign className="w-4 h-4" />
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
                        className={`min-w-[36px] min-h-[36px] md:min-w-[32px] md:min-h-[32px] rounded-[5px] border inline-flex items-center justify-center cursor-pointer ${subCls}`}
                        title="Share authorized ERP record"
                      >
                        <Briefcase className="w-4 h-4" />
                      </button>
                      <input
                        type="text"
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        placeholder={`Message ${getConvTitle(selectedConv)}...`}
                        className={`flex-1 min-h-[40px] md:min-h-[34px] px-3 rounded-[5px] border text-[16px] md:text-[13px] ${inputCls}`}
                      />
                      <button
                        type="submit"
                        disabled={!composerText.trim() && stagedAttachments.length === 0 && stagedErpRefs.length === 0}
                        className="min-h-[40px] md:min-h-[34px] px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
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
              <input
                type="text"
                required
                value={newConvName}
                onChange={(e) => setNewConvName(e.target.value)}
                placeholder={newModalType === "channel" ? "#sales-pipeline" : "Project team name"}
                className={`w-full h-9 px-2.5 rounded border text-[13px] ${inputCls}`}
              />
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
                  const res = await fetch("/api/connect/conversations", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "manage_members", conversationId: selectedConv.id, renameTo: renameGroupVal }),
                  });
                  if (res.ok) {
                    notify.success("Updated conversation title.");
                    await loadConversationsAndDirectory();
                  } else {
                    const j = await res.json().catch(() => ({}));
                    notify.error(j.error || "Unable to rename.");
                  }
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
                      onClick={async () => {
                        const res = await fetch("/api/connect/conversations", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "manage_members", conversationId: selectedConv.id, removeUserId: p.userId }),
                        });
                        if (res.ok) await loadConversationsAndDirectory();
                      }}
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
                      onClick={async () => {
                        const res = await fetch("/api/connect/conversations", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "manage_members", conversationId: selectedConv.id, addUserId: u.id }),
                        });
                        if (res.ok) await loadConversationsAndDirectory();
                      }}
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
    </div>
  );
}
