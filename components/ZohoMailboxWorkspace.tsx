"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ChevronLeft,
  ChevronRight,
  Download,
  Forward,
  Inbox,
  Link2,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  ReplyAll,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useSystemRefresh } from "../contexts/SystemRefreshContext";
import {
  decodeEmailMetadataText,
  getInitials,
  normalizeSender,
  parseEmailParticipants,
} from "../lib/email-metadata";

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
  mailboxes: any[];
  activeMailbox: any | null;
  folders: any[];
  activeFolderId: string;
  loadingFolders: boolean;
  searchQuery: string;
  clientMode: boolean;
  refreshNonce: number;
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

export default function ZohoMailboxWorkspace({
  theme,
  isAdmin,
  mailboxes,
  activeMailbox,
  folders,
  activeFolderId,
  loadingFolders,
  searchQuery,
  clientMode,
  refreshNonce,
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

  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingBody, setLoadingBody] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Client Email History integration
  const [clientEmailInput, setClientEmailInput] = useState("");
  const [clientEmails, setClientEmails] = useState<{ incoming: any[]; outgoing: any[] }>({
    incoming: [],
    outgoing: [],
  });

  // Mailbox-scoped cache & AbortController for race-free switching
  const messageCacheRef = useRef<Map<string, any[]>>(new Map());
  const sysRefresh = useSystemRefresh();
  useEffect(() => {
    if (!sysRefresh) return;
    return sysRefresh.registerCacheInvalidator("mail_messages", () => {
      messageCacheRef.current.clear();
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

  // Reset selected message & selections when switching mailbox or folder
  useEffect(() => {
    setActiveMessage(null);
    setSelectedIds(new Set());
    setErrorMsg(null);
    setPage(0);
    savedScrollTopRef.current = 0;
  }, [activeMailbox?.id, activeFolderId]);

  const loadMessages = useCallback(async () => {
    if (!activeMailbox?.id || !activeFolderId) return;
    listAbortRef.current?.abort();
    const ctrl = new AbortController();
    listAbortRef.current = ctrl;

    const targetMailboxId = activeMailbox.id;
    const targetFolderId = activeFolderId;
    const cacheKey = `${targetMailboxId}:${targetFolderId}:${page}:${debouncedSearch}`;
    const cached = messageCacheRef.current.get(cacheKey);
    if (cached) setMessages(cached);

    setLoadingMessages(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({
        mailboxId: targetMailboxId,
        folderId: targetFolderId,
        start: String(page * 25),
        limit: "25",
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      });
      const res = await fetch(`/api/mail/messages?${qs.toString()}`, {
        signal: ctrl.signal,
        cache: "no-store",
        headers: getTabHeaders(),
      });
      const json = await res.json();
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        setErrorMsg(json.error || "Failed to load messages.");
        return;
      }
      const list = Array.isArray(json.messages) ? json.messages : [];
      messageCacheRef.current.set(cacheKey, list);
      setMessages(list);
    } catch (err: any) {
      if (err?.name !== "AbortError") setErrorMsg("Failed to fetch messages.");
    } finally {
      if (!ctrl.signal.aborted) setLoadingMessages(false);
    }
  }, [activeMailbox?.id, activeFolderId, page, debouncedSearch]);

  useEffect(() => {
    loadMessages();
    return () => listAbortRef.current?.abort();
  }, [loadMessages, refreshNonce]);

  const openMessage = async (msg: any, remoteImgs: boolean = false) => {
    if (!activeMailbox?.id) return;
    if (listScrollRef.current) {
      savedScrollTopRef.current = listScrollRef.current.scrollTop;
    }
    bodyAbortRef.current?.abort();
    const ctrl = new AbortController();
    bodyAbortRef.current = ctrl;

    setLoadingBody(true);
    setAllowRemoteImages(remoteImgs);
    setActiveMessage((prev: any) =>
      prev?.messageId === msg.messageId ? prev : { ...msg, htmlContent: "" }
    );
    try {
      const qs = new URLSearchParams({
        mailboxId: activeMailbox.id,
        folderId: msg.folderId || activeFolderId,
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
      setActiveMessage(json.message);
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

  const handleBackToList = () => {
    setActiveMessage(null);
    setTimeout(() => {
      if (listScrollRef.current) {
        listScrollRef.current.scrollTop = savedScrollTopRef.current;
      }
    }, 0);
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

  const cardCls = isDark
    ? "bg-[#111113] border-[#27272A] text-[#F4F4F5]"
    : "bg-white border-slate-200 text-[#18181B]";
  const subCls = isDark
    ? "bg-[#18181B] border-[#27272A]"
    : "bg-slate-50 border-slate-200";
  const inputCls = isDark
    ? "bg-[#09090B] border-zinc-700 text-white"
    : "bg-white border-slate-300 text-zinc-900";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-slate-500";
  const dividerCls = isDark ? "divide-[#27272A]/70" : "divide-slate-200";

  if (mailboxes.length === 0) {
    return (
      <div className={`p-8 rounded-lg border text-center space-y-2 ${cardCls}`}>
        <Mail className="w-8 h-8 mx-auto text-zinc-500" />
        <h3 className="text-sm font-semibold">No Mailbox Assigned</h3>
        <p className={`text-xs max-w-md mx-auto ${mutedCls}`}>
          Your account currently has no assigned company mailboxes. Contact your Administrator to grant mailbox access.
        </p>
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
            {isAdmin
              ? "Connect this Zoho Mail account via OAuth 2.0 in aAdmin to synchronize folders, messages, and drafts."
              : "This mailbox is not connected to Zoho yet. Ask your Administrator to authorize the connection."}
          </p>
          {isAdmin && onOpenAdminSettings && (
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
              isDark ? "border-[#27272A]" : "border-slate-200"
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
              </div>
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
              {messages.length === 0 ? (
                <div className={`p-8 text-center text-xs ${mutedCls}`}>
                  {loadingFolders || loadingMessages ? "Loading emails..." : "No messages in this folder."}
                </div>
              ) : (
                messages.map((m) => {
                  const preview = decodeEmailMetadataText(m.summary);
                  const senderInfo = normalizeSender(m.fromName, m.fromAddress);
                  const subjectText = decodeEmailMetadataText(m.subject) || "(No Subject)";
                  const isActive = activeMessage?.messageId === m.messageId;
                  return (
                    <div
                      key={m.messageId}
                      onClick={() => openMessage(m)}
                      className={`px-3 py-2.5 cursor-pointer flex items-start gap-2.5 transition-colors ${
                        isActive
                          ? isDark
                            ? "bg-amber-500/12"
                            : "bg-amber-50"
                          : isDark
                          ? "hover:bg-zinc-900/70"
                          : "hover:bg-slate-50"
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
                            {!m.isRead && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />}
                            <span
                              className={`text-xs truncate ${
                                !m.isRead
                                  ? "font-semibold"
                                  : isDark
                                  ? "font-medium text-zinc-300"
                                  : "font-medium text-zinc-700"
                              }`}
                            >
                              {senderInfo.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {m.hasAttachment && <Paperclip className="w-3 h-3 text-zinc-400" />}
                            {m.isStarred && <Star className="w-3 h-3 text-[#52525B] dark:text-[#A1A1AA] fill-amber-400" />}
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
                })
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
            className="hidden lg:flex w-1.5 cursor-col-resize hover:bg-amber-500/40 active:bg-amber-500/60 transition-colors shrink-0 select-none"
            title="Drag to resize Email List"
          />

          {/* Panel 2: Email Reading Panel */}
          <div
            data-testid="mail-reader-panel"
            className={`${activeMessage ? "flex" : "hidden lg:flex"} flex-1 min-w-0 min-h-0 flex-col`}
          >
            {!activeMessage ? (
              <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center text-xs ${mutedCls}`}>
                <Inbox className="w-8 h-8 mb-2 opacity-50" />
                <p>Select an email to read, reply, or manage attachments.</p>
              </div>
            ) : (() => {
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
                {/* Sticky Action Toolbar */}
                <div className={`sticky top-0 z-10 px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${subCls}`}>
                  <button
                    type="button"
                    onClick={handleBackToList}
                    className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back to {activeFolderName}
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${cardCls}`}
                    >
                      <Reply className="w-3.5 h-3.5" /> Reply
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${cardCls}`}
                    >
                      <ReplyAll className="w-3.5 h-3.5" /> Reply All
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${cardCls}`}
                    >
                      <Forward className="w-3.5 h-3.5" /> Forward
                    </button>
                    <button
                      type="button"
                      onClick={() => runOperation("archive", [String(activeMessage.messageId)])}
                      className={`p-1.5 rounded border cursor-pointer ${cardCls}`}
                      title="Archive"
                      aria-label="Archive email"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => runOperation("trash", [String(activeMessage.messageId)])}
                      className={`p-1.5 rounded border text-rose-400 cursor-pointer ${cardCls}`}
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

                {/* Professional Email Header: Subject, Sender Card, Aligned From/To/Cc Rows */}
                <div className={`px-4 py-3 border-b space-y-3 ${subCls}`}>
                  <h3 className="text-sm sm:text-base font-semibold leading-snug break-words">
                    {decodeEmailMetadataText(activeMessage.subject) || "(No Subject)"}
                  </h3>

                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#F4F4F5] dark:bg-[#202023] border border-[#D4D4D8] dark:border-[#38383D] text-[#52525B] dark:text-[#A1A1AA] dark:text-[#52525B] dark:text-[#A1A1AA] flex items-center justify-center text-[12px] font-semibold shrink-0">
                        {getInitials(sender.name || sender.email)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-1.5 min-w-0">
                          <span className="text-xs sm:text-sm font-semibold break-words">{sender.name}</span>
                          {sender.email && (
                            <span className={`text-xs break-all ${mutedCls}`}>&lt;{sender.email}&gt;</span>
                          )}
                        </div>
                        <div className={`text-[11px] flex flex-wrap items-center gap-2 mt-0.5 ${mutedCls}`}>
                          {formattedDate && <span>{formattedDate}</span>}
                          <span className="px-1.5 py-0.5 rounded bg-zinc-500/10 border border-zinc-500/20 text-[10px] font-medium">
                            {activeFolderName}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs pt-1 border-t border-zinc-500/15" data-testid="mail-metadata-rows">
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

                  {activeMessage.hasBlockedRemoteImages && !allowRemoteImages && (
                    <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#F4F4F5] dark:bg-[#202023] border border-[#D4D4D8] dark:border-[#38383D] text-[#52525B] dark:text-[#A1A1AA] text-[11px]">
                      <span>Remote images blocked to protect privacy.</span>
                      <button
                        type="button"
                        onClick={() => openMessage(activeMessage, true)}
                        className="font-semibold underline cursor-pointer"
                      >
                        Load Remote Images
                      </button>
                    </div>
                  )}
                </div>

                {/* Email Body (Original formatting & sanitization preserved; wide content contained) */}
                <div className="flex-1 p-4 bg-white text-zinc-900">
                  {loadingBody ? (
                    <p className="text-xs text-zinc-500">Loading message body...</p>
                  ) : (
                    <div
                      className="aven-email-content prose prose-sm max-w-none break-words overflow-x-auto"
                      dangerouslySetInnerHTML={{ __html: activeMessage.htmlContent || "" }}
                    />
                  )}
                </div>

                {/* Attachments at Bottom of Reading Panel */}
                {Array.isArray(activeMessage.attachments) && activeMessage.attachments.length > 0 && (
                  <div className={`p-3 border-t flex flex-wrap gap-2 ${subCls}`}>
                    {activeMessage.attachments.map((att: any) => (
                      <a
                        key={att.attachmentId}
                        href={`/api/mail/messages?mailboxId=${encodeURIComponent(activeMailbox.id)}&folderId=${encodeURIComponent(activeMessage.folderId)}&messageId=${encodeURIComponent(activeMessage.messageId)}&attachmentId=${encodeURIComponent(att.attachmentId)}&name=${encodeURIComponent(att.attachmentName)}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs ${cardCls}`}
                      >
                        <Download className="w-3.5 h-3.5 text-[#52525B] dark:text-[#A1A1AA]" />
                        <span>{decodeEmailMetadataText(att.attachmentName)}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
