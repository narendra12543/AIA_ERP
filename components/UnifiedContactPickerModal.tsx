"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Star,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";

export interface PickedUnifiedContact {
  id: string;
  source: "google" | "manual" | "client" | "vendor";
  displayName: string;
  organization: string;
  phone: string;
  phoneE164: string;
  email: string;
  isFavourite: boolean;
  isPrivate: boolean;
  marketingOptIn: boolean;
  lastUsedAt: string | null;
}

interface UnifiedContactPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  mode?: "email" | "phone" | "both";
  title?: string;
  suggestedQuery?: string;
  onSelect: (contact: PickedUnifiedContact) => void;
}

export default function UnifiedContactPickerModal({
  isOpen,
  onClose,
  theme,
  mode = "both",
  title = "Unified Contact Directory",
  suggestedQuery = "",
  onSelect,
}: UnifiedContactPickerModalProps) {
  const isDark = theme === "dark";
  const [tab, setTab] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backgroundRefreshing, setBackgroundRefreshing] = useState(false);
  const [contacts, setContacts] = useState<PickedUnifiedContact[]>([]);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [showAddManual, setShowAddManual] = useState(false);
  const [manualForm, setManualForm] = useState({
    displayName: "",
    organization: "",
    phone: "",
    email: "",
  });
  const pickerOpenRefreshClaimedRef = useRef(false);
  const initialQueryAppliedRef = useRef(false);
  const bgRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const searchRef = useRef(search);
  searchRef.current = search;

  const loadDirectory = useCallback(
    async (opts?: { silent?: boolean; checkStaleOnOpen?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const shouldRequestStaleRefresh =
          Boolean(opts?.checkStaleOnOpen) && !pickerOpenRefreshClaimedRef.current;
        if (shouldRequestStaleRefresh) {
          pickerOpenRefreshClaimedRef.current = true;
        }
        const qs = new URLSearchParams({
          view: "directory",
          tab,
          q: search.trim(),
        });
        if (shouldRequestStaleRefresh) {
          qs.set("refreshIfStale", "1");
        }
        const res = await fetch(`/api/integrations/google/contacts?${qs.toString()}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const d = await res.json();
          setContacts(Array.isArray(d.contacts) ? d.contacts : []);
          setGoogleConnected(Boolean(d.connection?.connected));
          if (d.staleRefreshTriggered) {
            setBackgroundRefreshing(true);
            if (bgRefreshTimerRef.current) clearTimeout(bgRefreshTimerRef.current);
            bgRefreshTimerRef.current = setTimeout(() => {
              bgRefreshTimerRef.current = null;
              if (!isOpenRef.current) return;
              const refreshQs = new URLSearchParams({
                view: "directory",
                tab: tabRef.current,
                q: searchRef.current.trim(),
              });
              void fetch(`/api/integrations/google/contacts?${refreshQs.toString()}`, {
                cache: "no-store",
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((updated) => {
                  if (updated && isOpenRef.current) {
                    setContacts(Array.isArray(updated.contacts) ? updated.contacts : []);
                  }
                })
                .catch(() => {})
                .finally(() => {
                  if (isOpenRef.current) setBackgroundRefreshing(false);
                });
            }, 2200);
          }
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [tab, search]
  );

  useEffect(() => {
    if (!isOpen) {
      pickerOpenRefreshClaimedRef.current = false;
      initialQueryAppliedRef.current = false;
      setBackgroundRefreshing(false);
      if (bgRefreshTimerRef.current) {
        clearTimeout(bgRefreshTimerRef.current);
        bgRefreshTimerRef.current = null;
      }
      return;
    }
    if (!initialQueryAppliedRef.current) {
      initialQueryAppliedRef.current = true;
      if (suggestedQuery && !search) {
        setSearch(suggestedQuery);
        return;
      }
    }
    void loadDirectory({ checkStaleOnOpen: !pickerOpenRefreshClaimedRef.current });
  }, [isOpen, suggestedQuery, search, loadDirectory]);

  const visibleContacts = useMemo(() => {
    if (mode === "email") return contacts.filter((c) => Boolean(c.email));
    if (mode === "phone") return contacts.filter((c) => Boolean(c.phoneE164 || c.phone));
    return contacts;
  }, [contacts, mode]);

  if (!isOpen) return null;

  const handleToggleFav = async (e: React.MouseEvent, c: PickedUnifiedContact) => {
    e.stopPropagation();
    if (c.source === "client" || c.source === "vendor") return;
    await fetch("/api/integrations/google/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_favourite", id: c.id }),
    });
    await loadDirectory();
  };

  const handleSelectContact = async (c: PickedUnifiedContact) => {
    if (c.source === "google" || c.source === "manual") {
      fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_recent", id: c.id }),
      }).catch(() => {});
    }
    onSelect(c);
    onClose();
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/integrations/google/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_manual_contact", ...manualForm }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(d.error || "Could not save contact.");
      return;
    }
    toast.success("Contact saved to unified directory.");
    setManualForm({ displayName: "", organization: "", phone: "", email: "" });
    setShowAddManual(false);
    await loadDirectory();
  };

  const handleQuickSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/integrations/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_now" }),
      });
      if (res.ok) {
        toast.success("Google Contacts refreshed.");
        await loadDirectory();
      } else {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error || "Sync unavailable.");
      }
    } finally {
      setSyncing(false);
    }
  };

  const overlayCls = "fixed inset-0 z-[120] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3";
  const panelCls = `aven-liquid-glass w-full max-w-2xl rounded-[16px] border shadow-2xl overflow-hidden flex flex-col max-h-[88vh] ${
    isDark ? "border-white/15 bg-[#121216]/95 text-[#F5F5F5]" : "border-black/15 bg-white/95 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  return (
    <div className={overlayCls} onClick={onClose} data-testid="unified-contact-picker-modal">
      <div className={panelCls} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <UsersRound className="w-4 h-4 shrink-0" />
            <h3 className="text-[14px] font-semibold truncate">{title}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            {googleConnected && (
              <button
                type="button"
                title={
                  backgroundRefreshing
                    ? "Refreshing Google Contacts in background..."
                    : "Sync Google Contacts"
                }
                aria-label="Sync Google Contacts"
                onClick={() => void handleQuickSync()}
                disabled={syncing}
                className="h-7 w-7 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncing || backgroundRefreshing ? "animate-spin" : ""}`}
                />
              </button>
            )}
            <button
              type="button"
              title="Add Manual Contact"
              aria-label="Add Manual Contact"
              onClick={() => setShowAddManual((v) => !v)}
              className="h-7 px-2 rounded-[7px] border border-black/15 dark:border-white/15 text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Manual</span>
            </button>
            <button
              type="button"
              aria-label="Close contact picker"
              onClick={onClose}
              className="h-7 w-7 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Manual Quick-Add Drawer */}
        {showAddManual && (
          <form onSubmit={handleManualSave} className="p-3 border-b border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input required placeholder="Name *" value={manualForm.displayName} onChange={(e) => setManualForm({ ...manualForm, displayName: e.target.value })} className={inputCls} />
            <input placeholder="Company" value={manualForm.organization} onChange={(e) => setManualForm({ ...manualForm, organization: e.target.value })} className={inputCls} />
            <input placeholder="Phone / WhatsApp" value={manualForm.phone} onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })} className={inputCls} />
            <input type="email" placeholder="Email" value={manualForm.email} onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <Plus className="w-3.5 h-3.5 inline mr-1" /> Save
            </button>
          </form>
        )}

        {/* Search & Source Tabs */}
        <div className="p-3 border-b border-black/10 dark:border-white/10 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, company, phone or email..."
              className={`${inputCls} w-full pl-8 pr-7`}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px]">
            {[
              { id: "all", label: "All" },
              { id: "favourites", label: "Favourites" },
              { id: "recent", label: "Recent" },
              { id: "clients", label: "Customers" },
              { id: "vendors", label: "Vendors" },
              { id: "google", label: "Google Contacts" },
              { id: "manual", label: "Saved Manual" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`h-7 px-2.5 rounded-[7px] border whitespace-nowrap font-medium cursor-pointer ${
                  tab === t.id
                    ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                    : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "google" && (
            <div className="text-[10.5px] opacity-65">
              Personal Google Contacts are read-only synced per user and are never automatically treated as marketing opt-in consent.
            </div>
          )}
        </div>

        {/* Contact List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[12px] opacity-65">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading contacts...
            </div>
          ) : visibleContacts.length === 0 ? (
            <div className="py-10 text-center text-[12px] opacity-65">
              No matching contacts found for this filter.
            </div>
          ) : (
            visibleContacts.slice(0, 120).map((c) => (
              <div
                key={c.id}
                onClick={() => void handleSelectContact(c)}
                className={`p-2.5 rounded-[10px] border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  isDark ? "border-white/10 hover:bg-white/[0.06]" : "border-black/10 hover:bg-black/[0.03]"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[12.5px] truncate">{c.displayName}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded border border-black/15 dark:border-white/15 uppercase font-medium opacity-75">
                      {c.source}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] opacity-70 mt-0.5">
                    {c.organization && (
                      <span className="inline-flex items-center gap-1 truncate">
                        <Building2 className="w-3 h-3" /> {c.organization}
                      </span>
                    )}
                    {(c.phoneE164 || c.phone) && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="w-3 h-3" /> {c.phoneE164 || c.phone}
                      </span>
                    )}
                    {c.email && (
                      <span className="inline-flex items-center gap-1 truncate">
                        <Mail className="w-3 h-3" /> {c.email}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {(c.source === "google" || c.source === "manual") && (
                    <button
                      type="button"
                      title={c.isFavourite ? "Remove favourite" : "Favourite contact"}
                      aria-label="Toggle favourite"
                      onClick={(e) => void handleToggleFav(e, c)}
                      className="h-7 w-7 rounded-[7px] border border-black/10 dark:border-white/10 flex items-center justify-center cursor-pointer"
                    >
                      <Star className={`w-3.5 h-3.5 ${c.isFavourite ? "fill-amber-400 text-amber-400" : "opacity-45"}`} />
                    </button>
                  )}
                  <span className="h-7 px-2 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center gap-1 text-[11px] font-medium">
                    <Check className="w-3 h-3" /> Use
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
