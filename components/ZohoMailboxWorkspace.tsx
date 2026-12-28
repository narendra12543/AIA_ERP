"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Forward,
  Image as ImageIcon,
  Inbox,
  Link2,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  ReplyAll,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import { useSystemRefresh } from "../contexts/SystemRefreshContext";
import {
  decodeEmailMetadataText,
  getInitials,
  normalizeSender,
  parseEmailParticipants,
} from "../lib/email-metadata";
import { sanitizeEmailHtml } from "../lib/email-sanitizer";

function getTabHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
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

interface ZohoMailboxWorkspaceProps {
  theme: "dark" | "light";
  isAdmin: boolean;
  canManageAccounts?: boolean;
  accountsLoaded?: boolean;
  mailboxes: any[];
  activeMailbox: any | null;
  folders: any[];
  activeFolderId: string;
  loadingFolders: boolean;
  searchQuery: string;
  clientMode: boolean;
  refreshNonce: number;
  erpSentHistory?: any[];
  listWidth?: number | null;
  onChangeListWidth?: (w: number) => void;
  onRefreshFolders: () => void;
  onOpenAdminSettings?: () => void;
  onComposeAction: (opts: {
    mode: "new" | "reply" | "replyAll" | "forward";
    to?: string;
    cc?: string;
    subject?: string;
    bodyHtml?: string;
    originalMessageId?: string;
    inReplyTo?: string;
  }) => void;
}

const MemoizedEmailBody = React.memo(
  React.forwardRef<HTMLDivElement, { html: string }>(function MemoizedEmailBody({ html }, ref) {
    const markup = React.useMemo(() => ({ __html: sanitizeEmailHtml(html) }), [html]);
    return (
      <div
        ref={ref}
        className="aven-email-content prose prose-sm max-w-full min-w-0 break-words overflow-x-auto overscroll-x-contain"
        dangerouslySetInnerHTML={markup}
      />
    );
  })
);

export default function ZohoMailboxWorkspace({
  theme,
  isAdmin,
  canManageAccounts = false,
  accountsLoaded = true,
  mailboxes,
  activeMailbox,
  folders,
  activeFolderId,
  loadingFolders,
  searchQuery,
  clientMode,
  refreshNonce,
  erpSentHistory = [],
  listWidth = null,
  onChangeListWidth,
  onRefreshFolders,
  onOpenAdminSettings,
  onComposeAction,
}: ZohoMailboxWorkspaceProps) {
  const isDark = theme === "dark";
  const [messages, setMessages] = useState<any[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeMessage, setActiveMessage] = useState<any | null>(null);
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [trustBusy, setTrustBusy] = useState(false);

  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "stale">("idle");
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [loadingBody, setLoadingBody] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [attachmentPreview, setAttachmentPreview] = useState<{
    filename: string;
    contentType: string;
    attachmentSize: number;
    attachmentId?: string;
    inlineContentId?: string;
    kind: "image" | "pdf" | "spreadsheet" | "office" | "other";
    loading: boolean;
    error: string | null;
    blobUrl: string | null;
    iframeUrl: string | null;
    textPreview: string | null;
    sheets: Array<{ name: string; rows: string[][] }>;
    activeSheetIdx: number;
    zoom: number;
  } | null>(null);
  const emailBodyRef = useRef<HTMLDivElement | null>(null);
  const savedWsScrollTopRef = useRef<number>(0);

  // Client Email History integration
  const [clientEmailInput, setClientEmailInput] = useState("");
  const [clientEmails, setClientEmails] = useState<{ incoming: any[]; outgoing: any[] }>({
    incoming: [],
    outgoing: [],
  });

  // Mailbox-scoped caches, request sequence & AbortController for race-free switching
  const messageCacheRef = useRef<Map<string, any[]>>(new Map());
  const bodyCacheRef = useRef<Map<string, any>>(new Map());
  const inFlightListRef = useRef<Map<string, { ctrl: AbortController; promise: Promise<void> }>>(new Map());
  const listReqSeqRef = useRef<number>(0);
  const sysRefresh = useSystemRefresh();
  useEffect(() => {
    if (!sysRefresh) return;
    return sysRefresh.registerCacheInvalidator("mail_messages", () => {
      messageCacheRef.current.clear();
      bodyCacheRef.current.clear();
    });
  }, [sysRefresh]);
  const listAbortRef = useRef<AbortController | null>(null);
  const bodyAbortRef = useRef<AbortController | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Reset selected message, list rows & selections immediately when switching mailbox or folder
  useEffect(() => {
    setMessages([]);
    setActiveMessage(null);
    setSelectedIds(new Set());
    setErrorMsg(null);
    setSyncNotice(null);
    setPage(0);
    savedScrollTopRef.current = 0;
  }, [activeMailbox?.id, activeFolderId]);

  useEffect(() => {
    if (mailboxes.length === 0) {
      messageCacheRef.current.clear();
      bodyCacheRef.current.clear();
      setMessages([]);
      setActiveMessage(null);
    }
  }, [mailboxes.length]);

  const loadMessages = useCallback(async (forceSync = false) => {
    if (!activeMailbox?.id || !activeFolderId) return;
    const targetMailboxId = activeMailbox.id;
    const targetFolderId = activeFolderId;
    const cacheKey = `${targetMailboxId}:${targetFolderId}:${page}:${debouncedSearch}`;

    const existingInFlight = !forceSync ? inFlightListRef.current.get(cacheKey) : undefined;
    if (existingInFlight && !existingInFlight.ctrl.signal.aborted) {
      return existingInFlight.promise;
    }

    listAbortRef.current?.abort();
    const ctrl = new AbortController();
    listAbortRef.current = ctrl;
    const reqSeq = ++listReqSeqRef.current;

    const memCached = messageCacheRef.current.get(cacheKey);
    if (memCached) {
      setMessages(memCached);
      setLoadingMessages(false);
    } else {
      setMessages([]);
      setLoadingMessages(true);
    }
    setErrorMsg(null);
    setSyncNotice(null);
    setSyncStatus("syncing");

    const baseQs = {
      mailboxId: targetMailboxId,
      folderId: targetFolderId,
      start: String(page * 25),
      limit: "25",
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
    };

    const runPromise = (async () => {
      let liveCompleted = false;
      let showedCache = Boolean(memCached && memCached.length > 0);
      try {
        const cacheTask =
          !memCached && page === 0 && !debouncedSearch
            ? fetch(`/api/mail/messages?${new URLSearchParams({ ...baseQs, cached: "1" }).toString()}`, {
                signal: ctrl.signal,
                cache: "no-store",
                headers: getTabHeaders(),
              })
                .then((r) => (r.ok ? r.json().catch(() => null) : null))
                .then((cJson) => {
                  if (ctrl.signal.aborted || liveCompleted || listReqSeqRef.current !== reqSeq) return;
                  const cList = Array.isArray(cJson?.messages) ? cJson.messages : [];
                  if (cList.length > 0) {
                    showedCache = true;
                    messageCacheRef.current.set(cacheKey, cList);
                    setMessages(cList);
                    setLoadingMessages(false);
                  }
                })
                .catch(() => {})
            : Promise.resolve();

        const liveTask = fetch(`/api/mail/messages?${new URLSearchParams(baseQs).toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
          headers: getTabHeaders(),
        })
          .then(async (res) => {
            const json = await res.json().catch(() => ({}));
            return { ok: res.ok, json };
          })
          .then(({ ok, json }) => {
            liveCompleted = true;
            if (ctrl.signal.aborted || listReqSeqRef.current !== reqSeq) return;
            if (!ok) {
              if (showedCache) {
                setSyncStatus("stale");
                setSyncNotice(json?.error || "Showing cached emails (live Zoho sync delayed).");
              } else {
                setErrorMsg(json?.error || "Failed to load messages.");
                setSyncStatus("idle");
              }
              return;
            }
            const list = Array.isArray(json.messages) ? json.messages : [];
            messageCacheRef.current.set(cacheKey, list);
            setMessages(list);
            if (json?.stale) {
              setSyncStatus("stale");
              setSyncNotice(json.syncError || "Showing cached emails (Zoho upstream delayed).");
            } else {
              setSyncStatus("idle");
              setSyncNotice(null);
            }
          });

        await Promise.allSettled([cacheTask, liveTask]);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          if (showedCache) {
            setSyncStatus("stale");
            setSyncNotice("Showing cached emails (network error refreshing live mailbox).");
          } else {
            setErrorMsg("Failed to fetch messages.");
            setSyncStatus("idle");
          }
        }
      } finally {
        if (inFlightListRef.current.get(cacheKey)?.ctrl === ctrl) {
          inFlightListRef.current.delete(cacheKey);
        }
        if (!ctrl.signal.aborted && listReqSeqRef.current === reqSeq) {
          setLoadingMessages(false);
        }
      }
    })();

    inFlightListRef.current.set(cacheKey, { ctrl, promise: runPromise });
    return runPromise;
  }, [activeMailbox?.id, activeFolderId, page, debouncedSearch]);

  const lastHandledRefreshRef = useRef<number>(refreshNonce);
  useEffect(() => {
    const isManualRefresh = refreshNonce !== lastHandledRefreshRef.current;
    lastHandledRefreshRef.current = refreshNonce;
    void loadMessages(isManualRefresh);
    return () => listAbortRef.current?.abort();
  }, [loadMessages, refreshNonce]);

  const openMessage = async (msg: any, remoteImgs: boolean = false) => {
    if (!activeMailbox?.id) return;
    if (listScrollRef.current) {
      savedScrollTopRef.current = listScrollRef.current.scrollTop;
    }
    if (typeof document !== "undefined") {
      const ws = document.querySelector('[data-testid="workspace-scroll-container"]') as HTMLElement | null;
      if (ws) savedWsScrollTopRef.current = ws.scrollTop;
    }
    bodyAbortRef.current?.abort();
    const ctrl = new AbortController();
    bodyAbortRef.current = ctrl;

    const targetFolder = String(msg.folderId || activeFolderId);
    const bodyKey = `${activeMailbox.id}:${targetFolder}:${msg.messageId}:${remoteImgs ? "1" : "0"}`;
    const cachedDetail = bodyCacheRef.current.get(bodyKey);

    setDetailsExpanded(false);
    setAllowRemoteImages(remoteImgs);
    if (cachedDetail) {
      setActiveMessage(cachedDetail);
      setLoadingBody(false);
      return;
    }

    setLoadingBody(true);
    setActiveMessage((prev: any) =>
      prev?.messageId === msg.messageId ? prev : { ...msg, htmlContent: "" }
    );
    try {
      const qs = new URLSearchParams({
        mailboxId: activeMailbox.id,
        folderId: targetFolder,
        messageId: String(msg.messageId),
        allowRemoteImages: remoteImgs ? "1" : "0",
      });
      const res = await fetch(`/api/mail/messages?${qs.toString()}`, {
        signal: ctrl.signal,
        cache: "no-store",
        headers: getTabHeaders(),
      });
      const json = await res.json();
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to load email content.");
        return;
      }
      if (json.message) {
        bodyCacheRef.current.set(bodyKey, json.message);
        setActiveMessage(json.message);
      }
      if (!msg.isRead) {
        setMessages((prev) =>
          prev.map((m) => (m.messageId === msg.messageId ? { ...m, isRead: true } : m))
        );
        void fetch("/api/mail/messages", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...getTabHeaders() },
          body: JSON.stringify({
            mailboxId: activeMailbox.id,
            folderId: msg.folderId || activeFolderId,
            messageIds: [String(msg.messageId)],
            operation: "markRead",
          }),
        }).catch(() => {});
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setErrorMsg("Failed to read message.");
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setLoadingBody(false);
      }
    }
  };

  const handleToggleSenderTrust = async (trust: boolean) => {
    if (!activeMailbox?.id || !activeMessage || trustBusy) return;
    const senderParsed = parseEmailParticipants(activeMessage.fromAddress || "")[0];
    const targetEmail = String(activeMessage.senderEmail || senderParsed?.email || "").trim().toLowerCase();
    if (!targetEmail) return;
    setTrustBusy(true);
    try {
      const res = await fetch("/api/mail/messages", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...getTabHeaders() },
        body: JSON.stringify({
          mailboxId: activeMailbox.id,
          operation: trust ? "trustSender" : "untrustSender",
          senderEmail: targetEmail,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to update sender trust preference.");
        return;
      }
      // Invalidate cached bodies for this mailbox so updated trust rules re-evaluate cleanly
      for (const k of Array.from(bodyCacheRef.current.keys())) {
        if (k.startsWith(`${activeMailbox.id}:`)) {
          bodyCacheRef.current.delete(k);
        }
      }
      await openMessage(activeMessage, trust);
    } catch {
      setErrorMsg("Network error updating sender trust preference.");
    } finally {
      setTrustBusy(false);
    }
  };

  const handleBackToList = () => {
    setActiveMessage(null);
    setDetailsExpanded(false);
    requestAnimationFrame(() => {
      if (listScrollRef.current) {
        listScrollRef.current.scrollTop = savedScrollTopRef.current;
      }
      if (typeof document !== "undefined") {
        const ws = document.querySelector('[data-testid="workspace-scroll-container"]') as HTMLElement | null;
        if (ws) ws.scrollTop = savedWsScrollTopRef.current;
      }
    });
  };

  // Resolve inline email images through authenticated fetch (supports both cookies and x-tab-session) + loading/error state + click-to-zoom
  useEffect(() => {
    const container = emailBodyRef.current;
    if (!container || loadingBody || !activeMessage?.htmlContent) return;

    const createdUrls: string[] = [];
    const cleanups: Array<() => void> = [];
    let cancelled = false;

    const imgs = Array.from(container.querySelectorAll("img")) as HTMLImageElement[];
    imgs.forEach((img) => {
      const rawSrc = img.getAttribute("src") || "";
      if (!rawSrc) return;

      const openZoom = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        const currentSrc = img.getAttribute("src") || "";
        if (!currentSrc) return;
        const altName = img.getAttribute("alt") || "Embedded Image";
        setAttachmentPreview({
          filename: altName && altName !== "[Remote image blocked for privacy]" ? altName : "embedded-image.png",
          contentType: "image/png",
          attachmentSize: 0,
          inlineContentId: img.dataset.inlineCid || undefined,
          kind: "image",
          loading: false,
          error: null,
          blobUrl: currentSrc,
          iframeUrl: null,
          textPreview: null,
          sheets: [],
          activeSheetIdx: 0,
          zoom: 1,
        });
      };

      const fetchAndBindInline = async () => {
        const proxySrc = img.dataset.originalSrc || rawSrc;
        if (!proxySrc.startsWith("/api/mail/messages?")) return;
        img.dataset.originalSrc = proxySrc;
        img.dataset.inlineStatus = "loading";
        img.style.opacity = "0.55";
        try {
          const res = await fetch(proxySrc, {
            credentials: "same-origin",
            cache: "no-store",
            headers: getTabHeaders(),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          if (cancelled) return;
          const blobUrl = URL.createObjectURL(blob);
          createdUrls.push(blobUrl);
          img.src = blobUrl;
          img.dataset.inlineStatus = "loaded";
          img.style.opacity = "1";
          img.style.cursor = "zoom-in";
        } catch {
          if (cancelled) return;
          img.dataset.inlineStatus = "error";
          img.style.opacity = "1";
          if (!img.nextElementSibling || !img.nextElementSibling.hasAttribute("data-inline-img-fallback")) {
            const pill = document.createElement("span");
            pill.setAttribute("data-inline-img-fallback", "1");
            pill.className = "inline-flex items-center gap-1.5 px-2 py-1 my-1 rounded border border-zinc-300 bg-zinc-100 text-zinc-700 text-[11px] font-medium";
            const label = document.createElement("span");
            label.textContent = img.getAttribute("alt")
              ? `Image unavailable (${img.getAttribute("alt")})`
              : "Embedded image unavailable";
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.textContent = "Retry";
            retryBtn.className = "underline font-semibold cursor-pointer";
            retryBtn.onclick = (ev) => {
              ev.preventDefault();
              pill.remove();
              img.style.display = "";
              void fetchAndBindInline();
            };
            pill.appendChild(label);
            pill.appendChild(retryBtn);
            img.style.display = "none";
            img.insertAdjacentElement("afterend", pill);
          }
        }
      };

      if (rawSrc.startsWith("/api/mail/messages?")) {
        void fetchAndBindInline();
      } else if (!img.getAttribute("data-blocked-src")) {
        img.style.cursor = "zoom-in";
      }

      if (!img.getAttribute("data-blocked-src")) {
        img.addEventListener("click", openZoom);
        cleanups.push(() => img.removeEventListener("click", openZoom));
      }
    });

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activeMessage?.messageId, activeMessage?.htmlContent, loadingBody]);

  const closeAttachmentPreview = () => {
    setAttachmentPreview((prev) => {
      if (prev?.blobUrl && prev.blobUrl.startsWith("blob:") && prev.attachmentId) {
        URL.revokeObjectURL(prev.blobUrl);
      }
      return null;
    });
  };

  const getAttachmentKind = (name: string, mime?: string): "image" | "pdf" | "spreadsheet" | "office" | "other" => {
    const ext = (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "");
    const m = String(mime || "").toLowerCase();
    if (["png", "jpg", "jpeg", "gif", "webp", "bmp"].includes(ext) || m.startsWith("image/")) return "image";
    if (ext === "pdf" || m === "application/pdf") return "pdf";
    if (["xlsx", "csv"].includes(ext)) return "spreadsheet";
    if (["doc", "docx", "xls", "ppt", "pptx"].includes(ext)) return "office";
    return "other";
  };

  const formatAttachSize = (bytes: number) => {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const buildAttachmentUrl = (att: any, extra?: Record<string, string>) => {
    const qs = new URLSearchParams({
      mailboxId: String(activeMailbox?.id || ""),
      folderId: String(activeMessage?.folderId || activeFolderId || ""),
      messageId: String(activeMessage?.messageId || ""),
      attachmentId: String(att.attachmentId || ""),
      name: String(att.attachmentName || "attachment"),
      ...(extra || {}),
    });
    return `/api/mail/messages?${qs.toString()}`;
  };

  const handleDownloadAttachment = async (att: any) => {
    const url = buildAttachmentUrl(att);
    try {
      const res = await fetch(url, { credentials: "same-origin", headers: getTabHeaders() });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setErrorMsg(err.error || `Failed to download ${att.attachmentName} (${res.status})`);
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = decodeEmailMetadataText(att.attachmentName) || "attachment";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch {
      setErrorMsg(`Failed to download ${att.attachmentName}.`);
    }
  };

  const handleOpenAttachmentPreview = async (att: any) => {
    const cleanName = decodeEmailMetadataText(att.attachmentName) || "attachment";
    const kind = getAttachmentKind(cleanName, att.contentType);
    closeAttachmentPreview();
    setAttachmentPreview({
      filename: cleanName,
      contentType: att.contentType || "application/octet-stream",
      attachmentSize: Number(att.attachmentSize || 0),
      attachmentId: String(att.attachmentId),
      kind,
      loading: kind === "image" || kind === "pdf" || kind === "spreadsheet",
      error: null,
      blobUrl: null,
      iframeUrl: null,
      textPreview: null,
      sheets: [],
      activeSheetIdx: 0,
      zoom: 1,
    });

    if (kind === "office" || kind === "other") {
      const ext = cleanName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
      if (ext === "txt" || ext === "log") {
        try {
          const res = await fetch(buildAttachmentUrl(att, { preview: "1" }), {
            credentials: "same-origin",
            headers: getTabHeaders(),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const txt = await res.text();
          setAttachmentPreview((p) => (p ? { ...p, loading: false, textPreview: txt.slice(0, 20000) } : p));
        } catch (err: any) {
          setAttachmentPreview((p) => (p ? { ...p, loading: false, error: err?.message || "Failed to load file." } : p));
        }
      }
      return;
    }

    if (kind === "spreadsheet") {
      try {
        const res = await fetch(buildAttachmentUrl(att, { previewMode: "spreadsheet" }), {
          credentials: "same-origin",
          headers: getTabHeaders(),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setAttachmentPreview((p) =>
          p ? { ...p, loading: false, sheets: Array.isArray(json.sheets) ? json.sheets : [] } : p
        );
      } catch (err: any) {
        setAttachmentPreview((p) =>
          p ? { ...p, loading: false, error: err?.message || "Could not preview spreadsheet." } : p
        );
      }
      return;
    }

    // Image or PDF binary fetch -> Object URL (+ same-origin URL for PDF iframe under strict CSP)
    try {
      const previewUrl = buildAttachmentUrl(att, { preview: "1" });
      const res = await fetch(previewUrl, {
        credentials: "same-origin",
        headers: getTabHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Preview failed (${res.status})`);
      }
      const blob = await res.blob();
      const typedBlob =
        kind === "pdf" && blob.type !== "application/pdf"
          ? new Blob([blob], { type: "application/pdf" })
          : blob;
      const objUrl = URL.createObjectURL(typedBlob);
      setAttachmentPreview((p) =>
        p ? { ...p, loading: false, blobUrl: objUrl, iframeUrl: kind === "pdf" ? previewUrl : null } : p
      );
    } catch (err: any) {
      setAttachmentPreview((p) =>
        p ? { ...p, loading: false, error: err?.message || "Preview unavailable." } : p
      );
    }
  };

  const runOperation = async (operation: string, ids: string[]) => {
    if (!activeMailbox?.id || ids.length === 0) return;
    if (operation === "trash" && !window.confirm(`Move ${ids.length} message(s) to Trash?`)) return;
    setErrorMsg(null);
    const destFolder =
      operation === "archive"
        ? folders.find((f) => String(f.folderType || f.folderName).toLowerCase() === "archive")?.folderId
        : operation === "trash"
        ? folders.find((f) => String(f.folderType || f.folderName).toLowerCase() === "trash")?.folderId
        : undefined;

    const res = await fetch("/api/mail/messages", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...getTabHeaders() },
      body: JSON.stringify({
        mailboxId: activeMailbox.id,
        folderId: activeFolderId,
        messageIds: ids,
        operation,
        destFolderId: destFolder,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || `Operation ${operation} failed.`);
      return;
    }
    if (activeMessage && ids.includes(String(activeMessage.messageId)) && ["trash", "archive"].includes(operation)) {
      setActiveMessage(null);
    }
    setSelectedIds(new Set());
    await loadMessages();
    onRefreshFolders();
  };

  const handleLoadClientEmails = async () => {
    if (!clientEmailInput.trim()) return;
    const res = await fetch(
      `/api/mail/client-history?clientEmail=${encodeURIComponent(clientEmailInput.trim())}`,
      { headers: getTabHeaders() }
    );
    if (res.ok) {
      const json = await res.json();
      setClientEmails({ incoming: json.incoming || [], outgoing: json.outgoing || [] });
    }
  };

  const activeFolderObj = folders.find((f) => f.folderId === activeFolderId);
  const activeFolderName = activeFolderObj?.folderName || "Inbox";
  const isSentFolder = (() => {
    const k = String(activeFolderObj?.folderType || activeFolderObj?.folderName || "").toLowerCase().trim();
    return k === "sent" || k === "sent mail" || k === "sent items";
  })();

  // Deduplicate Zoho Sent + authorized ERP Sent History strictly by verified provider message IDs (never subject alone)
  const unifiedErpSentExtras = React.useMemo(() => {
    if (!isSentFolder || !Array.isArray(erpSentHistory) || erpSentHistory.length === 0) return [];
    const normId = (v: any) =>
      String(v || "")
        .trim()
        .replace(/^<|>$/g, "")
        .toLowerCase();
    const seenZohoIds = new Set<string>();
    for (const m of messages) {
      for (const candidate of [m?.messageId, m?.providerMessageId, m?.message_id, m?.internetMessageId]) {
        const nid = normId(candidate);
        if (nid) seenZohoIds.add(nid);
      }
    }
    const q = debouncedSearch.trim().toLowerCase();
    const activeMbxId = activeMailbox?.id ? String(activeMailbox.id) : null;
    const extras: any[] = [];
    const seenErpIds = new Set<string>();
    for (const h of erpSentHistory) {
      if (!h) continue;
      if (activeMbxId && h.mailbox_id && String(h.mailbox_id) !== activeMbxId) continue;
      const verifiedMid = normId(h.provider_message_id || h.message_id);
      if (verifiedMid && seenZohoIds.has(verifiedMid)) continue;
      const rowKey = verifiedMid ? `mid:${verifiedMid}` : `id:${String(h.id || "")}`;
      if (seenErpIds.has(rowKey)) continue;
      seenErpIds.add(rowKey);
      if (q) {
        const hay = `${h.to_emails || ""} ${h.subject || ""} ${h.quotation_no || ""} ${h.document_type || ""} ${h.sent_by || ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      extras.push({
        messageId: `erp_hist_${h.id}`,
        _isErpAudit: true,
        _erpRow: h,
        subject: h.subject || "(No Subject)",
        fromName: h.sent_by || h.from_email || "ERP Mail",
        fromAddress: h.from_email || "",
        toAddress: h.to_emails || "",
        ccAddress: h.cc_emails || "",
        receivedTime: h.sent_at || null,
        summary: [
          h.status === "failed" ? "Delivery failed" : "ERP audit record",
          h.quotation_no || h.document_type || "",
          h.to_emails ? `To: ${h.to_emails}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        isRead: true,
        hasAttachment: false,
      });
    }
    return extras;
  }, [isSentFolder, erpSentHistory, messages, debouncedSearch, activeMailbox?.id]);

  const cardCls = isDark
    ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const subCls = isDark
    ? "bg-[#232A31] border-[#373F48] text-[#F1F3F5]"
    : "bg-[#F4F6F8] border-[#AAB1BA] text-[#17191C]";
  const inputCls = isDark
    ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder:text-[#AAB5C1]"
    : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder:text-[#62676D]";
  const mutedCls = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";
  const dividerCls = isDark ? "divide-[#373F48]" : "divide-[#AAB1BA]";

  if (!accountsLoaded && mailboxes.length === 0) {
    return (
      <div className={`p-8 rounded-lg border text-center space-y-2 ${cardCls}`}>
        <Loader2 className={`w-6 h-6 mx-auto animate-spin ${mutedCls}`} />
        <p className={`text-xs ${mutedCls}`}>Loading authorized mailboxes...</p>
      </div>
    );
  }

  if (mailboxes.length === 0) {
    return (
      <div data-testid="amail-no-mailbox-state" className={`p-8 rounded-lg border text-center space-y-3 ${cardCls}`}>
        <Mail className="w-8 h-8 mx-auto text-zinc-500" />
        <h3 className="text-sm font-semibold">
          {isAdmin ? "No Mailbox Configured" : "No Mailbox Assigned"}
        </h3>
        <p className={`text-xs max-w-md mx-auto ${mutedCls}`}>
          {isAdmin
            ? "Add or connect a Zoho Mail account in aAdmin to synchronize folders, messages, and drafts."
            : "No mailbox has been assigned to your account. Please contact your administrator."}
        </p>
        {canManageAccounts && onOpenAdminSettings && (
          <button
            type="button"
            onClick={onOpenAdminSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-xs font-semibold cursor-pointer"
          >
            Open Mail Accounts Settings
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-w-0 min-h-0 space-y-2">
      {errorMsg && (
        <div className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {clientMode && (
        <div className={`p-3 rounded-lg border space-y-2.5 ${cardCls}`}>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={clientEmailInput}
              onChange={(e) => setClientEmailInput(e.target.value)}
              placeholder="Enter exact client email (e.g. sales@client.com)..."
              className={`flex-1 px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
            />
            <button
              type="button"
              onClick={handleLoadClientEmails}
              className="px-3.5 py-1.5 rounded-lg bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-xs font-semibold cursor-pointer"
            >
              Find Client Correspondence
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            <div className={`p-2.5 rounded-lg border ${subCls}`}>
              <div className="font-semibold mb-1.5">Incoming ({clientEmails.incoming.length})</div>
              {clientEmails.incoming.map((e, i) => (
                <div key={i} className="py-1 border-b border-zinc-800/40 last:border-0">
                  <div className="font-medium truncate">{e.subject}</div>
                  <div className={`text-[10px] ${mutedCls}`}>{e.from_address} &bull; {e.mailbox_id}</div>
                </div>
              ))}
            </div>
            <div className={`p-2.5 rounded-lg border ${subCls}`}>
              <div className="font-semibold mb-1.5">Outgoing ({clientEmails.outgoing.length})</div>
              {clientEmails.outgoing.map((e, i) => (
                <div key={i} className="py-1 border-b border-zinc-800/40 last:border-0">
                  <div className="font-medium truncate">{e.subject}</div>
                  <div className={`text-[10px] ${mutedCls}`}>{e.from_email} &rarr; {e.to_emails}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Disconnected State */}
      {activeMailbox && activeMailbox.connection_status !== "Connected" ? (
        <div className={`p-8 rounded-lg border text-center space-y-3 ${cardCls}`}>
          <Link2 className="w-8 h-8 mx-auto text-[#52525B] dark:text-[#A1A1AA]" />
          <h3 className="text-sm font-semibold">{activeMailbox.email_address} is {activeMailbox.connection_status}</h3>
          <p className={`text-xs max-w-md mx-auto ${mutedCls}`}>
            {canManageAccounts
              ? "Connect this Zoho Mail account via OAuth 2.0 in aAdmin to synchronize folders, messages, and drafts."
              : "This mailbox is not connected to Zoho yet. Ask your Administrator to authorize the connection."}
          </p>
          {canManageAccounts && onOpenAdminSettings && (
            <button
              type="button"
              onClick={onOpenAdminSettings}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] border border-[#D4D4D8] dark:border-[#38383D] text-xs font-semibold cursor-pointer"
            >
              Open Mail Accounts Settings
            </button>
          )}
        </div>
      ) : (
        /* Split Workspace: Email List (30-35% or user-resized) | Larger Email Reading Panel */
        <div className={`flex flex-1 min-h-[540px] lg:min-h-0 lg:h-full rounded-lg border overflow-hidden ${cardCls}`}>
          {/* Panel 1: Email Message List */}
          <div
            data-testid="mail-list-panel"
            style={listWidth ? ({ "--mail-list-w": `${listWidth}px` } as React.CSSProperties) : undefined}
            className={`${
              activeMessage ? "hidden lg:flex" : "flex"
            } w-full ${
              listWidth
                ? "lg:w-[var(--mail-list-w)]"
                : "lg:w-[32%] lg:min-w-[260px] lg:max-w-[380px] xl:w-[32%] xl:max-w-[400px]"
            } shrink-0 flex-col min-h-0 border-r ${
              isDark ? "border-[#363636]" : "border-[#DADADA]"
            }`}
          >
            {/* List Top Bar */}
            <div className={`px-3 py-2 border-b flex items-center justify-between gap-2 text-xs ${subCls}`}>
              <div className="flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  aria-label="Select all messages"
                  checked={messages.length > 0 && selectedIds.size === messages.length}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedIds(new Set(messages.map((m) => String(m.messageId))));
                    else setSelectedIds(new Set());
                  }}
                />
                <span className="font-semibold truncate">{activeFolderName}</span>
                <span className={`text-[11px] shrink-0 ${mutedCls}`}>
                  {selectedIds.size > 0 ? `(${selectedIds.size} sel)` : `(${messages.length})`}
                </span>
                {syncStatus === "syncing" && (
                  <span data-testid="mail-sync-indicator" className={`inline-flex items-center gap-1 text-[10px] ${mutedCls}`}>
                    <Loader2 className="w-3 h-3 animate-spin" /> Syncing
                  </span>
                )}
              </div>
              {syncStatus === "stale" && (
                <button
                  type="button"
                  data-testid="mail-stale-retry-btn"
                  onClick={() => void loadMessages(true)}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 cursor-pointer shrink-0"
                  title={syncNotice || "Showing cached emails; click to retry live Zoho sync"}
                >
                  Cached · Retry
                </button>
              )}
              {selectedIds.size > 0 && (
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => runOperation("markRead", Array.from(selectedIds))} className="p-1 rounded hover:bg-zinc-800/50 cursor-pointer" title="Mark Read"><MailOpen className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => runOperation("archive", Array.from(selectedIds))} className="p-1 rounded hover:bg-zinc-800/50 cursor-pointer" title="Archive"><Archive className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => runOperation("trash", Array.from(selectedIds))} className="p-1 rounded hover:bg-zinc-800/50 text-rose-400 cursor-pointer" title="Trash"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              )}
            </div>

            {/* Scrollable Message Rows */}
            <div ref={listScrollRef} data-testid="mail-list-scroll" className={`flex-1 overflow-y-auto min-h-0 overscroll-contain divide-y ${dividerCls}`}>
              {messages.length === 0 && unifiedErpSentExtras.length === 0 ? (
                <div className={`p-8 text-center text-xs space-y-2 ${mutedCls}`}>
                  <div>
                    {loadingFolders || loadingMessages
                      ? "Loading emails..."
                      : searchQuery
                      ? `No emails matching "${searchQuery}" in ${activeFolderName}.`
                      : `No messages in ${activeFolderName} yet.`}
                  </div>
                  {!loadingFolders && !loadingMessages && (
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onComposeAction({ mode: "new" })}
                        className="px-2.5 py-1 rounded-md border border-[#DADADA] dark:border-[#363636] text-[11px] font-medium cursor-pointer"
                      >
                        Compose New Email
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                {messages.map((m) => {
                  const preview = decodeEmailMetadataText(m.summary);
                  const senderInfo = normalizeSender(m.fromName, m.fromAddress);
                  const subjectText = decodeEmailMetadataText(m.subject) || "(No Subject)";
                  const isActive = activeMessage?.messageId === m.messageId;
                  return (
                    <div
                      key={m.messageId}
                      onClick={() => openMessage(m)}
                      className={`px-3 py-2.5 cursor-pointer flex items-start gap-2.5 transition-colors border-l-[3px] ${
                        isActive
                          ? isDark
                            ? "bg-[#181818] border-l-[#FFFFFF]"
                            : "bg-[#F5F5F5] border-l-[#080808]"
                          : isDark
                          ? "border-l-transparent hover:bg-[#181818]/70"
                          : "border-l-transparent hover:bg-[#F5F5F5]/80"
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${m.subject || "message"}`}
                        checked={selectedIds.has(String(m.messageId))}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const next = new Set(selectedIds);
                          if (e.target.checked) next.add(String(m.messageId));
                          else next.delete(String(m.messageId));
                          setSelectedIds(next);
                        }}
                        className="mt-1 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {!m.isRead && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isDark ? "bg-[#FFFFFF]" : "bg-[#080808]"
                                }`}
                              />
                            )}
                            <span
                              className={`text-xs truncate ${
                                !m.isRead
                                  ? "font-semibold"
                                  : isDark
                                  ? "font-medium text-[#B5B5B5]"
                                  : "font-medium text-[#525252]"
                              }`}
                            >
                              {senderInfo.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {m.hasAttachment && <Paperclip className={`w-3 h-3 ${mutedCls}`} />}
                            {m.isStarred && <Star className={`w-3 h-3 ${mutedCls}`} />}
                            <span className={`text-[10px] ${mutedCls}`}>
                              {m.receivedTime
                                ? new Date(m.receivedTime).toLocaleDateString(undefined, {
                                    month: "short",
                                    day: "numeric",
                                  })
                                : ""}
                            </span>
                          </div>
                        </div>
                        <div
                          className={`text-xs truncate mt-0.5 ${
                            !m.isRead ? "font-semibold" : "font-normal"
                          }`}
                        >
                          {subjectText}
                        </div>
                        {preview && (
                          <div className={`text-[11px] truncate mt-0.5 ${mutedCls}`}>{preview}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {isSentFolder &&
                  unifiedErpSentExtras.map((m) => {
                    const h = m._erpRow;
                    const isActive = activeMessage?.messageId === m.messageId;
                    const isFailed = h?.status === "failed";
                    return (
                      <div
                        key={m.messageId}
                        data-testid="erp-sent-audit-row"
                        onClick={() => setActiveMessage(m)}
                        className={`px-3 py-2.5 cursor-pointer flex items-start gap-2.5 transition-colors border-l-[3px] ${
                          isActive
                            ? isDark
                              ? "bg-[#181818] border-l-[#FFFFFF]"
                              : "bg-[#F5F5F5] border-l-[#080808]"
                            : isDark
                            ? "border-l-transparent hover:bg-[#181818]/70"
                            : "border-l-transparent hover:bg-[#F5F5F5]/80"
                        }`}
                      >
                        <div className="w-3.5 mt-1 shrink-0" aria-hidden="true" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${
                                  isFailed
                                    ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                                    : isDark
                                    ? "border-[#373F48] bg-[#232A31] text-[#D1D5DB]"
                                    : "border-[#AAB1BA] bg-[#F4F6F8] text-[#17191C]"
                                }`}
                              >
                                {isFailed ? "Failed" : "ERP Audit"}
                              </span>
                              <span className="text-xs font-medium truncate">{h?.to_emails || "Unspecified"}</span>
                            </div>
                            <span className={`text-[10px] shrink-0 ${mutedCls}`}>
                              {h?.sent_at
                                ? new Date(h.sent_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
                                : ""}
                            </span>
                          </div>
                          <div className="text-xs font-medium truncate mt-0.5">{m.subject}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>{m.summary}</div>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {/* Pagination Footer */}
            <div className={`px-3 py-1.5 border-t flex items-center justify-between text-xs ${subCls}`}>
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="p-1 disabled:opacity-40 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className={`text-[11px] ${mutedCls}`}>Page {page + 1}</span>
              <button
                type="button"
                disabled={messages.length < 25}
                onClick={() => setPage((p) => p + 1)}
                className="p-1 disabled:opacity-40 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Desktop Resize Handle between Email List & Email Reading Panel */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Email List"
            data-testid="resize-mail-list"
            tabIndex={0}
            onMouseDown={(e) => {
              if (!onChangeListWidth) return;
              e.preventDefault();
              const startX = e.clientX;
              const listRect = (e.currentTarget.previousElementSibling as HTMLElement | null)?.getBoundingClientRect();
              const startW = listWidth || Math.round(listRect?.width || 320);
              let latestW = startW;
              const onMove = (mv: MouseEvent) => {
                latestW = Math.min(480, Math.max(240, startW + (mv.clientX - startX)));
                onChangeListWidth(latestW);
              };
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
            onKeyDown={(e) => {
              if (!onChangeListWidth) return;
              const base = listWidth || 320;
              if (e.key === "ArrowLeft") onChangeListWidth(Math.max(240, base - 16));
              if (e.key === "ArrowRight") onChangeListWidth(Math.min(480, base + 16));
            }}
            className={`hidden lg:flex w-1.5 cursor-col-resize transition-colors shrink-0 select-none ${
              isDark ? "hover:bg-white/25 active:bg-white/40" : "hover:bg-black/20 active:bg-black/35"
            }`}
            title="Drag to resize Email List"
          />

          {/* Panel 2: Email Reading Panel */}
          <div
            data-testid="mail-reader-panel"
            className={`${activeMessage ? "flex" : "hidden lg:flex"} flex-1 min-w-0 min-h-0 flex-col`}
          >
            {!activeMessage ? (
              <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center text-xs space-y-2 ${mutedCls}`}>
                <Inbox className="w-8 h-8 mb-1 opacity-50" />
                <p className="max-w-xs">
                  Select an email from the list to read, reply, forward, or preview PDF, Office, and image attachments.
                </p>
              </div>
            ) : activeMessage._isErpAudit ? (() => {
              const h = activeMessage._erpRow || {};
              return (
                <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
                  <div className={`sticky top-0 z-10 px-3 py-2 border-b flex items-center justify-between gap-2 ${subCls}`}>
                    <button
                      type="button"
                      onClick={handleBackToList}
                      className="lg:hidden inline-flex items-center gap-1 h-[30px] px-2 rounded-[6px] border border-[#DADADA] dark:border-[#363636] text-xs font-medium cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${isDark ? "border-[#373F48] bg-[#1B2026]" : "border-[#AAB1BA] bg-[#FFFFFF]"}`}>
                      {h.status === "failed" ? "ERP Send Failed (Audit Record)" : "ERP Sent Audit Record (Read-Only)"}
                    </span>
                  </div>
                  <div className="p-4 sm:p-5 space-y-3 text-xs">
                    <h3 className="text-base font-semibold break-words">{h.subject || "(No Subject)"}</h3>
                    <div className={`p-3 rounded-lg border space-y-1.5 ${subCls}`}>
                      <div><span className={mutedCls}>To: </span><span className="font-medium break-all">{h.to_emails || "-"}</span></div>
                      {h.cc_emails && <div><span className={mutedCls}>CC: </span><span className="break-all">{h.cc_emails}</span></div>}
                      <div><span className={mutedCls}>From: </span><span>{h.from_email || "-"}</span></div>
                      <div><span className={mutedCls}>Sent By: </span><span>{h.sent_by || "-"}</span></div>
                      <div><span className={mutedCls}>Document: </span><span>{h.quotation_no || h.document_type || "-"}</span></div>
                      <div><span className={mutedCls}>Timestamp: </span><span>{h.sent_at ? new Date(h.sent_at).toLocaleString() : "-"}</span></div>
                      {(h.provider_message_id || h.message_id) && (
                        <div><span className={mutedCls}>Provider Message ID: </span><span className="font-mono text-[11px] break-all">{h.provider_message_id || h.message_id}</span></div>
                      )}
                      {h.error_message && (
                        <div className="text-rose-500 pt-1"><span className="font-medium">Error: </span>{h.error_message}</div>
                      )}
                    </div>
                    <p className={`text-[11px] ${mutedCls}`}>
                      This audit record is retained permanently for ERP compliance and is never deleted when mailbox messages are removed.
                    </p>
                  </div>
                </div>
              );
            })() : (() => {
              const sender = normalizeSender(activeMessage.fromName, activeMessage.fromAddress);
              const toList = parseEmailParticipants(activeMessage.toAddress);
              const ccList = parseEmailParticipants(activeMessage.ccAddress);
              const bccList = parseEmailParticipants(activeMessage.bccAddress);
              const replyToList = parseEmailParticipants(activeMessage.replyTo);
              const formattedDate = activeMessage.receivedTime
                ? new Date(activeMessage.receivedTime).toLocaleString(undefined, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })
                : "";
              const renderParticipantList = (list: ReturnType<typeof parseEmailParticipants>) => (
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 min-w-0">
                  {list.map((p, idx) => (
                    <span key={`${p.email || p.name}_${idx}`} className="inline-flex flex-wrap items-baseline gap-1 min-w-0 break-all">
                      <span className="font-medium">{p.name}</span>
                      {p.email && p.name.toLowerCase() !== p.email.toLowerCase() && (
                        <span className={mutedCls}>&lt;{p.email}&gt;</span>
                      )}
                      {idx < list.length - 1 && <span className={mutedCls}>,</span>}
                    </span>
                  ))}
                </div>
              );

              const cleanSubject = decodeEmailMetadataText(activeMessage.subject) || "(No Subject)";
              const buildQuotedHtml = (heading: string) => {
                const esc = (v: string) =>
                  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                const toDisp = toList.map((p) => p.display).join(", ");
                const ccDisp = ccList.map((p) => p.display).join(", ");
                return [
                  `<p style="font-family: Verdana, sans-serif; font-size: 10pt;">Dear ${esc(sender.name || "Sir/Madam")},</p>`,
                  `<p style="font-family: Verdana, sans-serif; font-size: 10pt;"></p>`,
                  `<div data-aven-quoted="1">`,
                  `<hr style="border:none;border-top:1px solid #cbd5e1;margin:14px 0 10px 0;" />`,
                  `<p style="font-family: Verdana, sans-serif; font-size: 9pt; color: #555555; margin: 0 0 8px 0;">`,
                  `<strong>${esc(heading)}</strong><br/>`,
                  `<strong>From:</strong> ${esc(sender.display)}<br/>`,
                  formattedDate ? `<strong>Sent:</strong> ${esc(formattedDate)}<br/>` : "",
                  toDisp ? `<strong>To:</strong> ${esc(toDisp)}<br/>` : "",
                  ccDisp ? `<strong>Cc:</strong> ${esc(ccDisp)}<br/>` : "",
                  `<strong>Subject:</strong> ${esc(cleanSubject)}`,
                  `</p>`,
                  `<blockquote style="border-left:2px solid #cbd5e1;padding-left:10px;color:#475569;margin:0;">${activeMessage.htmlContent || ""}</blockquote>`,
                  `</div>`,
                ].join("");
              };

              return (
              <div data-testid="mail-reader-scroll" className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col">
                {/* Sticky Action Toolbar (Compact monochrome buttons; concise mobile Back) */}
                <div className={`sticky top-0 z-10 px-2.5 sm:px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${subCls}`}>
                  <button
                    type="button"
                    data-testid="mail-back-to-list-btn"
                    onClick={handleBackToList}
                    className="lg:hidden inline-flex items-center gap-1 h-[30px] px-2 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[12px] font-medium text-[#080808] dark:text-[#FFFFFF] cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Back</span>
                    <span className="hidden sm:inline">Back to {activeFolderName}</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onComposeAction({
                          mode: "reply",
                          to: sender.email || activeMessage.fromAddress,
                          subject: cleanSubject,
                          bodyHtml: buildQuotedHtml("Original Message"),
                          originalMessageId: activeMessage.messageId,
                        })
                      }
                      className={`inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${cardCls}`}
                      title="Reply to sender"
                    >
                      <Reply className="w-3.5 h-3.5 shrink-0" /> <span>Reply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const selfAddr = (activeMailbox?.email_address || "").toLowerCase();
                        const allTo = [
                          sender.email || activeMessage.fromAddress,
                          ...toList.map((p) => p.email).filter(Boolean),
                        ].filter((e) => e && e.toLowerCase() !== selfAddr);
                        const allCc = ccList
                          .map((c) => c.email)
                          .filter((e) => e && e.toLowerCase() !== selfAddr);
                        onComposeAction({
                          mode: "replyAll",
                          to: Array.from(new Set(allTo)).join(", "),
                          cc: Array.from(new Set(allCc)).join(", "),
                          subject: cleanSubject,
                          bodyHtml: buildQuotedHtml("Original Message"),
                          originalMessageId: activeMessage.messageId,
                        });
                      }}
                      className={`inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${cardCls}`}
                      title="Reply to all recipients"
                    >
                      <ReplyAll className="w-3.5 h-3.5 shrink-0" /> <span>Reply All</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onComposeAction({
                          mode: "forward",
                          subject: cleanSubject,
                          bodyHtml: buildQuotedHtml("Forwarded Message"),
                          originalMessageId: activeMessage.messageId,
                        })
                      }
                      className={`inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium cursor-pointer ${cardCls}`}
                      title="Forward message to another recipient"
                    >
                      <Forward className="w-3.5 h-3.5 shrink-0" /> <span>Forward</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => runOperation("archive", [String(activeMessage.messageId)])}
                      className={`inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border cursor-pointer ${cardCls}`}
                      title="Archive"
                      aria-label="Archive email"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => runOperation("trash", [String(activeMessage.messageId)])}
                      className={`inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border text-rose-400 cursor-pointer ${cardCls}`}
                      title="Trash"
                      aria-label="Delete email"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="close-email-btn"
                    aria-label="Close Email"
                    title="Close Email"
                    onClick={() => {
                      bodyAbortRef.current?.abort();
                      setLoadingBody(false);
                      handleBackToList();
                    }}
                    className={`hidden lg:inline-flex p-1.5 rounded border cursor-pointer ${cardCls} hover:border-[#D4D4D8] dark:border-[#38383D]`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Professional Email Header: Subject, Compact Sender + Mobile Expandable From/To/Cc Details */}
                <div className={`px-3 sm:px-4 py-3 border-b space-y-2.5 ${subCls}`}>
                  <h3 className="text-[15px] sm:text-base font-semibold leading-snug break-words">
                    {decodeEmailMetadataText(activeMessage.subject) || "(No Subject)"}
                  </h3>

                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#FFFFFF] dark:bg-[#101010] border border-[#DADADA] dark:border-[#363636] text-[#080808] dark:text-[#FFFFFF] flex items-center justify-center text-[12px] font-semibold shrink-0">
                        {getInitials(sender.name || sender.email)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                          <span className="text-[13px] sm:text-sm font-semibold break-words">{sender.name}</span>
                          {sender.email && (
                            <span className={`hidden sm:inline text-xs break-all ${mutedCls}`}>&lt;{sender.email}&gt;</span>
                          )}
                        </div>
                        <div className={`text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 ${mutedCls}`}>
                          {formattedDate && <span>{formattedDate}</span>}
                          <span className="sm:hidden truncate max-w-[190px]">
                            to {toList[0]?.name || toList[0]?.email || activeMailbox?.email_address || "me"}
                            {toList.length > 1 ? ` +${toList.length - 1}` : ""}
                          </span>
                          <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-[#FFFFFF] dark:bg-[#101010] border border-[#DADADA] dark:border-[#363636] text-[10px] font-medium">
                            {activeFolderName}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      data-testid="mail-toggle-details-btn"
                      onClick={() => setDetailsExpanded((v) => !v)}
                      aria-expanded={detailsExpanded}
                      className="sm:hidden shrink-0 inline-flex items-center gap-1 h-[30px] px-2 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] text-[12px] font-medium cursor-pointer"
                    >
                      <span>{detailsExpanded ? "Hide" : "Details"}</span>
                      {detailsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <div
                    className={`${detailsExpanded ? "block" : "hidden sm:block"} space-y-1 text-xs pt-2 border-t border-zinc-500/15`}
                    data-testid="mail-metadata-rows"
                  >
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className={`w-14 shrink-0 font-medium ${mutedCls}`}>From</span>
                      <div className="min-w-0 flex-1 break-all">
                        <span className="font-medium">{sender.name}</span>
                        {sender.email && sender.name.toLowerCase() !== sender.email.toLowerCase() && (
                          <span className={`ml-1 ${mutedCls}`}>&lt;{sender.email}&gt;</span>
                        )}
                      </div>
                    </div>
                    {toList.length > 0 && (
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className={`w-14 shrink-0 font-medium ${mutedCls}`}>To</span>
                        <div className="min-w-0 flex-1">{renderParticipantList(toList)}</div>
                      </div>
                    )}
                    {ccList.length > 0 && (
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className={`w-14 shrink-0 font-medium ${mutedCls}`}>Cc</span>
                        <div className="min-w-0 flex-1">{renderParticipantList(ccList)}</div>
                      </div>
                    )}
                    {bccList.length > 0 && (
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className={`w-14 shrink-0 font-medium ${mutedCls}`}>Bcc</span>
                        <div className="min-w-0 flex-1">{renderParticipantList(bccList)}</div>
                      </div>
                    )}
                    {replyToList.length > 0 && (
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className={`w-14 shrink-0 font-medium ${mutedCls}`}>Reply-To</span>
                        <div className="min-w-0 flex-1">{renderParticipantList(replyToList)}</div>
                      </div>
                    )}
                  </div>

                  {((activeMessage.hasBlockedRemoteImages && !allowRemoteImages) ||
                    (activeMessage.senderTrusted && activeMessage.hasRemoteImages)) && (
                    <TooltipProvider delayDuration={180}>
                      <div
                        data-testid="mail-remote-image-controls"
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#FFFFFF] dark:bg-[#101010] border border-[#DADADA] dark:border-[#363636] text-[#525252] dark:text-[#B5B5B5] text-[11px]"
                      >
                        <span>
                          {activeMessage.senderTrusted
                            ? "Images shown (trusted sender for this mailbox)."
                            : "Remote images blocked for privacy."}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {activeMessage.hasBlockedRemoteImages && !allowRemoteImages && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  data-testid="mail-show-images-btn"
                                  aria-label="Show Images"
                                  disabled={trustBusy || loadingBody}
                                  onClick={() => openMessage(activeMessage, true)}
                                  className="inline-flex items-center justify-center h-7 w-7 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer disabled:opacity-50"
                                >
                                  <ImageIcon className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Show Images</TooltipContent>
                            </Tooltip>
                          )}
                          {(activeMessage.senderEmail || activeMessage.fromAddress) && !activeMessage.senderTrusted && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  data-testid="mail-trust-sender-btn"
                                  aria-label="Always Trust Sender"
                                  disabled={trustBusy || loadingBody}
                                  onClick={() => handleToggleSenderTrust(true)}
                                  className="inline-flex items-center justify-center h-7 w-7 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Always Trust Sender</TooltipContent>
                            </Tooltip>
                          )}
                          {activeMessage.senderTrusted && (activeMessage.senderEmail || activeMessage.fromAddress) && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  data-testid="mail-untrust-sender-btn"
                                  aria-label="Remove Sender Trust"
                                  disabled={trustBusy || loadingBody}
                                  onClick={() => handleToggleSenderTrust(false)}
                                  className="inline-flex items-center justify-center h-7 w-7 rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldOff className="w-3.5 h-3.5" />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>Remove Sender Trust</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    </TooltipProvider>
                  )}
                </div>

                {/* Email Body (Original formatting & sanitization preserved; wide content contained) */}
                <div className="flex-1 min-w-0 p-3 sm:p-4 bg-white text-zinc-900">
                  {loadingBody ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-500 py-4">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading message body...</span>
                    </div>
                  ) : (
                    <MemoizedEmailBody
                      ref={emailBodyRef}
                      html={activeMessage.htmlContent || ""}
                    />
                  )}
                </div>

                {/* Attachments at Bottom of Reading Panel (Preview + Download) */}
                {(() => {
                  const allAtts = Array.isArray(activeMessage.attachments) ? activeMessage.attachments : [];
                  const htmlStr = String(activeMessage.htmlContent || "");
                  const displayAtts = allAtts.filter((att: any) => {
                    if (!att.isInline) return true;
                    const cid = normalizeCidClient(att.contentId);
                    const idStr = String(att.attachmentId || "").trim();
                    const renderedInBody =
                      (cid && htmlStr.includes(encodeURIComponent(cid))) ||
                      (idStr && htmlStr.includes(encodeURIComponent(idStr)));
                    return !renderedInBody;
                  });
                  if (displayAtts.length === 0) return null;
                  return (
                    <div className={`p-3 border-t space-y-2 ${subCls}`} data-testid="mail-attachments-list">
                      <div className={`text-[11px] font-medium flex items-center gap-1.5 ${mutedCls}`}>
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>Attachments ({displayAtts.length})</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {displayAtts.map((att: any) => {
                          const cleanName = decodeEmailMetadataText(att.attachmentName) || "file";
                          const kind = getAttachmentKind(cleanName, att.contentType);
                          const sizeLabel = formatAttachSize(Number(att.attachmentSize || 0));
                          const TypeIcon =
                            kind === "image" ? ImageIcon : kind === "spreadsheet" ? FileSpreadsheet : FileText;
                          return (
                            <div
                              key={att.attachmentId || cleanName}
                              className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] border min-w-0 ${cardCls}`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <TypeIcon className={`w-4 h-4 shrink-0 ${mutedCls}`} />
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12px] font-medium truncate" title={cleanName}>
                                    {cleanName}
                                  </div>
                                  <div className={`text-[10px] ${mutedCls}`}>
                                    {kind === "image"
                                      ? "Image"
                                      : kind === "pdf"
                                      ? "PDF"
                                      : kind === "spreadsheet"
                                      ? "Spreadsheet"
                                      : kind === "office"
                                      ? "Document"
                                      : "File"}
                                    {sizeLabel ? ` · ${sizeLabel}` : ""}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenAttachmentPreview(att)}
                                  aria-label={`Preview ${cleanName}`}
                                  title={`Preview ${cleanName}`}
                                  className="inline-flex items-center justify-center gap-1 h-[30px] px-2 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[12px] font-medium cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Preview</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadAttachment(att)}
                                  aria-label={`Download ${cleanName}`}
                                  title={`Download ${cleanName}`}
                                  className="inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Full-Screen Attachment & Inline Image Preview Modal (Image Zoom, PDF, Spreadsheet, Word/Office Info) */}
      {attachmentPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${attachmentPreview.filename}`}
          data-testid="mail-attachment-preview-modal"
          className="fixed inset-0 z-50 bg-black/80 flex flex-col"
          onClick={closeAttachmentPreview}
        >
          <div
            className="flex flex-col w-full h-full max-w-5xl mx-auto p-2 sm:p-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className={`px-3 py-2.5 rounded-t-[8px] border border-b-0 flex flex-wrap items-center justify-between gap-2 ${cardCls}`}>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold truncate">{attachmentPreview.filename}</div>
                {attachmentPreview.attachmentSize > 0 && (
                  <div className={`text-[11px] ${mutedCls}`}>{formatAttachSize(attachmentPreview.attachmentSize)}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {attachmentPreview.kind === "image" && !attachmentPreview.loading && !attachmentPreview.error && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAttachmentPreview((p) => (p ? { ...p, zoom: Math.max(0.5, Number((p.zoom - 0.25).toFixed(2))) } : p))}
                      aria-label="Zoom out"
                      title="Zoom out"
                      className="inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono w-10 text-center tabular-nums">
                      {Math.round(attachmentPreview.zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachmentPreview((p) => (p ? { ...p, zoom: Math.min(3, Number((p.zoom + 0.25).toFixed(2))) } : p))}
                      aria-label="Zoom in"
                      title="Zoom in"
                      className="inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAttachmentPreview((p) => (p ? { ...p, zoom: 1 } : p))}
                      aria-label="Reset zoom"
                      title="Reset zoom"
                      className="inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {attachmentPreview.kind === "pdf" && (attachmentPreview.iframeUrl || attachmentPreview.blobUrl) && (
                  <a
                    href={attachmentPreview.iframeUrl || attachmentPreview.blobUrl || "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] text-[12px] font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Open</span>
                  </a>
                )}
                {attachmentPreview.attachmentId ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadAttachment({
                        attachmentId: attachmentPreview.attachmentId,
                        attachmentName: attachmentPreview.filename,
                      })
                    }
                    className="inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[12px] font-medium cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>
                ) : attachmentPreview.blobUrl ? (
                  <a
                    href={attachmentPreview.blobUrl}
                    download={attachmentPreview.filename}
                    className="inline-flex items-center gap-1 h-[30px] px-2.5 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-[12px] font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={closeAttachmentPreview}
                  aria-label="Close preview"
                  className="inline-flex items-center justify-center h-[30px] w-[30px] rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Content Body */}
            <div className={`flex-1 min-h-0 rounded-b-[8px] border overflow-auto p-3 flex flex-col ${cardCls}`}>
              {attachmentPreview.loading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs py-12">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Loading secure preview...</span>
                </div>
              ) : attachmentPreview.error ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center py-12 max-w-md mx-auto">
                  <AlertTriangle className="w-6 h-6 text-rose-400" />
                  <p className="text-xs text-rose-400">{attachmentPreview.error}</p>
                  {attachmentPreview.attachmentId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadAttachment({
                          attachmentId: attachmentPreview.attachmentId,
                          attachmentName: attachmentPreview.filename,
                        })
                      }
                      className="inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[12px] font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Download File Instead
                    </button>
                  )}
                </div>
              ) : attachmentPreview.kind === "image" && attachmentPreview.blobUrl ? (
                <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center bg-black/20 rounded p-2">
                  <img
                    src={attachmentPreview.blobUrl}
                    alt={attachmentPreview.filename}
                    style={{
                      transform: `scale(${attachmentPreview.zoom})`,
                      transformOrigin: "center center",
                    }}
                    className="max-w-full max-h-full object-contain transition-transform duration-150"
                  />
                </div>
              ) : attachmentPreview.kind === "pdf" && (attachmentPreview.blobUrl || attachmentPreview.iframeUrl) ? (
                <iframe
                  title={attachmentPreview.filename}
                  src={attachmentPreview.blobUrl || attachmentPreview.iframeUrl || undefined}
                  className="w-full flex-1 min-h-[65dvh] rounded border border-[#E4E4E7] dark:border-[#303036] bg-white"
                />
              ) : attachmentPreview.kind === "spreadsheet" ? (
                <div className="flex-1 min-h-0 flex flex-col gap-2">
                  {attachmentPreview.sheets.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                      {attachmentPreview.sheets.map((s, idx) => (
                        <button
                          key={s.name}
                          type="button"
                          onClick={() => setAttachmentPreview((p) => (p ? { ...p, activeSheetIdx: idx } : p))}
                          className={`h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium whitespace-nowrap cursor-pointer ${
                            idx === attachmentPreview.activeSheetIdx
                              ? "bg-[#EDEDF0] dark:bg-[#27272A] border-[#D4D4D8] dark:border-[#38383D]"
                              : subCls
                          }`}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex-1 min-h-0 overflow-auto border border-[#E4E4E7] dark:border-[#303036] rounded-[6px]">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <tbody>
                        {(attachmentPreview.sheets[attachmentPreview.activeSheetIdx]?.rows || []).map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={rIdx === 0 ? `font-semibold ${subCls}` : `border-t border-[#E4E4E7] dark:border-[#303036]`}
                          >
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2.5 py-1.5 border-r last:border-r-0 border-[#E4E4E7] dark:border-[#303036] whitespace-nowrap">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : attachmentPreview.textPreview !== null ? (
                <pre className="flex-1 min-h-0 overflow-auto p-3 rounded-[6px] bg-black/10 text-[12px] font-mono whitespace-pre-wrap break-words">
                  {attachmentPreview.textPreview}
                </pre>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center py-10 max-w-md mx-auto">
                  <FileText className={`w-10 h-10 ${mutedCls}`} />
                  <div className="text-[13px] font-medium">{attachmentPreview.filename}</div>
                  <p className={`text-[12px] ${mutedCls}`}>
                    Office documents (.doc, .docx, .xls) are kept inside your authorized session without forwarding confidential files to external viewers. Download to open in your device viewer.
                  </p>
                  {attachmentPreview.attachmentId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadAttachment({
                          attachmentId: attachmentPreview.attachmentId,
                          attachmentName: attachmentPreview.filename,
                        })
                      }
                      className="inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[12px] font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Download Document
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function normalizeCidClient(val: unknown): string {
  return String(val || "").trim().replace(/^cid:/i, "").replace(/^<+|>+$/g, "").trim();
}
