"use client";

import React from "react";
import {
  BellOff,
  Calendar,
  FileText,
  Info,
  LogOut,
  Pin,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";

interface ConnectDetailsPanelProps {
  theme: "dark" | "light";
  conversation: any;
  messages: any[];
  sharedFiles?: any[];
  hasMoreFiles?: boolean;
  onLoadMoreFiles?: () => void;
  currentUserId: string;
  canManageConv: boolean;
  onClose: () => void;
  onMuteToggle: () => void;
  onOpenMembers: () => void;
  onLeave: () => void;
  onArchive: () => void;
  onOpenCalendar?: () => void;
  onPreviewFile: (file: { fileId: string; name: string; mimeType: string }) => void;
  onUnpinMessage: (msgId: string) => void;
}

export default function ConnectDetailsPanel({
  theme,
  conversation,
  messages,
  sharedFiles,
  hasMoreFiles = false,
  onLoadMoreFiles,
  currentUserId,
  canManageConv,
  onClose,
  onMuteToggle,
  onOpenMembers,
  onLeave,
  onArchive,
  onOpenCalendar,
  onPreviewFile,
  onUnpinMessage,
}: ConnectDetailsPanelProps) {
  if (!conversation) return null;
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[rgba(18,18,22,0.82)] backdrop-blur-xl border-[#2C2C32] text-[#FFFFFF]"
    : "bg-[rgba(255,255,255,0.82)] backdrop-blur-xl border-[#E2E4EA] text-[#080808]";
  const subCls = isDark
    ? "bg-[rgba(28,28,34,0.84)] border-[#34343C] text-[#E4E4E7]"
    : "bg-[rgba(244,245,248,0.88)] border-[#E2E4EA] text-[#18181B]";
  const mutedCls = isDark ? "text-[#A1A1AA]" : "text-[#52525B]";

  const participants: any[] = Array.isArray(conversation.participants) ? conversation.participants : [];
  const pinnedMsgs = messages.filter((m) => Boolean(m.is_pinned) && !m.deleted_at);
  const loadedAttachments: any[] = [];
  for (const m of messages) {
    if (Array.isArray(m.attachments) && !m.deleted_at) {
      for (const a of m.attachments) loadedAttachments.push({ ...a, msgCreatedAt: m.created_at });
    }
  }
  const sharedAttachments =
    Array.isArray(sharedFiles) && sharedFiles.length > 0
      ? sharedFiles.map((f) => ({
          fileId: f.id || f.fileId,
          name: f.safe_name || f.name,
          mimeType: f.mime_type || f.mimeType || "application/octet-stream",
          sizeBytes: f.size_bytes ?? f.sizeBytes ?? 1024,
        }))
      : loadedAttachments;

  const presenceDot = (status?: string) => {
    if (status === "online") return "bg-emerald-500";
    if (status === "busy" || status === "dnd") return "bg-rose-500";
    if (status === "away") return "bg-amber-400";
    return "bg-neutral-400";
  };

  return (
    <aside className={`w-full md:w-[272px] shrink-0 border-l border-[#DADADA] dark:border-[#363636] flex flex-col min-h-0 h-full overflow-y-auto ${cardCls}`}>
      <div className="px-3 py-2.5 border-b border-[#DADADA] dark:border-[#363636] flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <Info className="w-3.5 h-3.5" />
          <span>Conversation Details</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          aria-label="Close details panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3 space-y-4 text-[12px]">
        {/* Header Summary */}
        <div className={`p-2.5 rounded-[6px] border space-y-1.5 ${subCls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{conversation.name || "Conversation"}</span>
            {conversation.is_org_managed && (
              <span className={`px-1.5 py-0.5 rounded border text-[10px] inline-flex items-center gap-1 shrink-0 ${cardCls}`}>
                <Shield className="w-2.5 h-2.5" /> Org
              </span>
            )}
          </div>
          {conversation.description && <p className={`text-[11px] ${mutedCls}`}>{conversation.description}</p>}
          <div className={`text-[10px] ${mutedCls}`}>
            Type: {String(conversation.group_category || conversation.conv_type || "chat").toUpperCase()} · {participants.length} member(s)
          </div>
        </div>

        {/* Linked Meeting */}
        {conversation.linked_meeting && (
          <div className={`p-2.5 rounded-[6px] border space-y-1 ${subCls}`}>
            <div className="flex items-center gap-1.5 font-medium text-[11px]">
              <Calendar className="w-3.5 h-3.5" />
              <span className="truncate">{conversation.linked_meeting.title}</span>
            </div>
            <p className={`text-[10px] ${mutedCls}`}>
              {new Date(conversation.linked_meeting.startTime).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                dateStyle: "medium",
                timeStyle: "short",
              })}{" "}
              IST
            </p>
            {onOpenCalendar && (
              <button type="button" onClick={onOpenCalendar} className="text-[11px] underline cursor-pointer">
                Open in aCalendar
              </button>
            )}
          </div>
        )}

        {/* Quick Notification / Group Controls */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onMuteToggle}
            className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
          >
            <BellOff className="w-3 h-3" />
            {conversation.muted_until ? "Unmute" : "Mute"}
          </button>
          {(conversation.conv_type === "group" || conversation.conv_type === "channel") && (
            <button
              type="button"
              onClick={onOpenMembers}
              className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
            >
              <UserPlus className="w-3 h-3" /> Members
            </button>
          )}
          {conversation.conv_type !== "dm" && conversation.id !== "conv_company_announcements" && (
            <button
              type="button"
              onClick={onLeave}
              className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
            >
              <LogOut className="w-3 h-3" /> Leave
            </button>
          )}
          {canManageConv && conversation.id !== "conv_company_announcements" && conversation.conv_type !== "dm" && (
            <button
              type="button"
              onClick={onArchive}
              className="h-7 px-2 rounded border border-rose-500/40 text-rose-500 text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Archive
            </button>
          )}
        </div>

        {/* Participants */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold inline-flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> Participants ({participants.length})
            </span>
          </div>
          <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
            {participants.map((p: any) => (
              <div key={p.userId} className={`px-2 py-1.5 rounded border flex items-center justify-between gap-2 ${subCls}`}>
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${presenceDot(p.presenceStatus)}`} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium truncate">
                      {p.name}
                      {p.userId === currentUserId ? " (You)" : ""}
                    </div>
                    <div className={`text-[10px] truncate ${mutedCls}`}>{p.role}</div>
                  </div>
                </div>
                {p.participantRole === "owner" && (
                  <span className={`text-[9px] px-1 py-0.5 rounded border ${cardCls}`}>Owner</span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Pinned Messages */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold inline-flex items-center gap-1">
            <Pin className="w-3.5 h-3.5" /> Pinned Messages ({pinnedMsgs.length})
          </div>
          {pinnedMsgs.length === 0 ? (
            <p className={`text-[11px] ${mutedCls}`}>No pinned items yet.</p>
          ) : (
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {pinnedMsgs.slice(0, 8).map((pm) => (
                <div key={pm.id} className={`p-2 rounded border space-y-1 ${subCls}`}>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold">{pm.sender_name}</span>
                    <button type="button" onClick={() => onUnpinMessage(pm.id)} className="underline cursor-pointer">
                      Unpin
                    </button>
                  </div>
                  <p className={`text-[11px] line-clamp-2 ${mutedCls}`}>{pm.body_text}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shared Files */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold inline-flex items-center gap-1">
            <FileText className="w-3.5 h-3.5" /> Shared Files ({sharedAttachments.length})
          </div>
          {sharedAttachments.length === 0 ? (
            <p className={`text-[11px] ${mutedCls}`}>No files shared in this conversation yet.</p>
          ) : (
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {sharedAttachments.map((a: any, idx: number) => (
                <button
                  key={`${a.fileId}_${idx}`}
                  type="button"
                  onClick={() => onPreviewFile({ fileId: a.fileId, name: a.name, mimeType: a.mimeType })}
                  className={`w-full text-left px-2 py-1.5 rounded border flex items-center justify-between gap-2 cursor-pointer ${subCls}`}
                >
                  <span className="text-[11px] truncate">{a.name}</span>
                  <span className={`text-[10px] shrink-0 ${mutedCls}`}>
                    {Math.max(1, Math.round(Number(a.sizeBytes || 1024) / 1024))} KB
                  </span>
                </button>
              ))}
              {hasMoreFiles && onLoadMoreFiles && (
                <button
                  type="button"
                  onClick={onLoadMoreFiles}
                  className={`w-full h-7 rounded border text-[11px] font-medium cursor-pointer ${subCls}`}
                >
                  Load Older Files
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
