"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  ContactRound,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  UserRoundPlus,
  UsersRound,
  X,
} from "lucide-react";
import { notify } from "../lib/notify";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export interface PickedUnifiedContact {
  id: string;
  source: "google" | "manual" | "client" | "vendor" | "employee";
  displayName: string;
  organization: string;
  phone: string;
  phoneE164: string;
  email: string;
  isFavourite: boolean;
  isPrivate: boolean;
  marketingOptIn: boolean;
  lastUsedAt: string | null;
  isInternalEmployee?: boolean;
  department?: string;
  designation?: string;
}

interface UnifiedContactPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  mode?: "email" | "phone" | "both";
  title?: string;
  suggestedQuery?: string;
  multiSelect?: boolean;
  onSelect: (contact: PickedUnifiedContact) => void;
  onSelectMultiple?: (contacts: PickedUnifiedContact[]) => void;
}

export default function UnifiedContactPickerModal({
  isOpen,
  onClose,
  theme,
  mode = "both",
  title = "Unified Contact Directory",
  suggestedQuery = "",
  multiSelect = false,
  onSelect,
  onSelectMultiple,
}: UnifiedContactPickerModalProps) {
  const isDark = theme === "dark";
  const [tab, setTab] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>("");
  const [syncing, setSyncing] = useState(false);
  const [backgroundRefreshing, setBackgroundRefreshing] = useState(false);
  const [contacts, setContacts] = useState<PickedUnifiedContact[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 50,
    totalCount: 0,
    totalPages: 1,
    hasMore: false,
  });
  const [sourceCounts, setSourceCounts] = useState<Record<string, number>>({});
  const [googleConnected, setGoogleConnected] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncedTotalCount, setSyncedTotalCount] = useState<number>(0);
  const [selectedMap, setSelectedMap] = useState<Record<string, PickedUnifiedContact>>({});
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
  const reqSeqRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const searchRef = useRef(debouncedSearch);
  searchRef.current = debouncedSearch;
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 220);
    return () => clearTimeout(t);
  }, [search]);

  const loadDirectory = useCallback(
    async (opts?: { silent?: boolean; checkStaleOnOpen?: boolean; pageOverride?: number; qOverride?: string }) => {
      const seq = ++reqSeqRef.current;
      if (!opts?.silent) setLoading(true);
      setLoadError("");
      try {
        const shouldRequestStaleRefresh =
          Boolean(opts?.checkStaleOnOpen) && !pickerOpenRefreshClaimedRef.current;
        if (shouldRequestStaleRefresh) {
          pickerOpenRefreshClaimedRef.current = true;
        }
        const effectivePage = opts?.pageOverride ?? page;
        const effectiveQ = opts?.qOverride !== undefined ? opts.qOverride : debouncedSearch;
        const qs = new URLSearchParams({
          view: "directory",
          tab,
          mode,
          q: effectiveQ,
          page: String(effectivePage),
          pageSize: String(pageSize),
        });
        if (shouldRequestStaleRefresh) {
          qs.set("refreshIfStale", "1");
        }
        const res = await fetch(`/api/integrations/google/contacts?${qs.toString()}`, {
          cache: "no-store",
        });
        if (seq !== reqSeqRef.current) return;
        if (res.ok) {
          const d = await res.json();
          setContacts(Array.isArray(d.contacts) ? d.contacts : []);
          if (d.pagination) setPagination(d.pagination);
          if (d.sourceCounts) setSourceCounts(d.sourceCounts);
          setGoogleConnected(Boolean(d.connection?.connected));
          setLastSyncAt(d.connection?.lastSyncAt || null);
          setSyncedTotalCount(Number(d.connection?.contactCount || 0));
          if (d.staleRefreshTriggered) {
            setBackgroundRefreshing(true);
            if (bgRefreshTimerRef.current) clearTimeout(bgRefreshTimerRef.current);
            bgRefreshTimerRef.current = setTimeout(() => {
              bgRefreshTimerRef.current = null;
              if (!isOpenRef.current) return;
              const refreshQs = new URLSearchParams({
                view: "directory",
                tab: tabRef.current,
                mode,
                q: searchRef.current,
                page: String(pageRef.current),
                pageSize: String(pageSize),
              });
              void fetch(`/api/integrations/google/contacts?${refreshQs.toString()}`, {
                cache: "no-store",
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((updated) => {
                  if (updated && isOpenRef.current) {
                    setContacts(Array.isArray(updated.contacts) ? updated.contacts : []);
                    if (updated.pagination) setPagination(updated.pagination);
                    if (updated.sourceCounts) setSourceCounts(updated.sourceCounts);
                    setLastSyncAt(updated.connection?.lastSyncAt || null);
                    setSyncedTotalCount(Number(updated.connection?.contactCount || 0));
                  }
                })
                .catch(() => {})
                .finally(() => {
                  if (isOpenRef.current) setBackgroundRefreshing(false);
                });
            }, 2200);
          }
        } else {
          const errJson = await res.json().catch(() => ({}));
          setLoadError(errJson?.error || "Unable to load contact directory.");
        }
      } catch {
        if (seq === reqSeqRef.current) {
          setLoadError("Network error while loading contacts.");
        }
      } finally {
        if (!opts?.silent && seq === reqSeqRef.current) setLoading(false);
      }
    },
    [tab, mode, debouncedSearch, page]
  );

  useEffect(() => {
    if (!isOpen) {
      pickerOpenRefreshClaimedRef.current = false;
      initialQueryAppliedRef.current = false;
      setBackgroundRefreshing(false);
      setSelectedMap({});
      setPage(1);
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
        setDebouncedSearch(suggestedQuery.trim());
        return;
      }
    }
    void loadDirectory({ checkStaleOnOpen: !pickerOpenRefreshClaimedRef.current });
  }, [isOpen, suggestedQuery, debouncedSearch, tab, page, loadDirectory]);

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
    if (multiSelect) {
      setSelectedMap((prev) => {
        const next = { ...prev };
        if (next[c.id]) delete next[c.id];
        else next[c.id] = c;
        return next;
      });
      return;
    }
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

  const handleConfirmMultiSelect = () => {
    const picked = Object.values(selectedMap);
    if (picked.length === 0) return;
    if (onSelectMultiple) {
      onSelectMultiple(picked);
    } else {
      picked.forEach((p) => onSelect(p));
    }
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
      notify.error(d.error || "Could not save contact.");
      return;
    }
    notify.success("Contact saved to unified directory.");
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
        notify.success("Google Contacts synchronized.");
        await loadDirectory({ pageOverride: 1 });
      } else {
        const d = await res.json().catch(() => ({}));
        notify.error(d.error || "Sync unavailable.");
      }
    } finally {
      setSyncing(false);
    }
  };

  const overlayCls = "fixed inset-0 z-[140] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3";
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
            <ContactRound className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold truncate">{title}</h3>
              {googleConnected && (
                <p className="text-[10.5px] opacity-65 truncate">
                  {syncedTotalCount} Google synced
                  {lastSyncAt ? ` · Last sync ${new Date(lastSyncAt).toLocaleString()}` : ""}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {googleConnected && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Sync Google Contacts"
                    onClick={() => void handleQuickSync()}
                    disabled={syncing}
                    className="h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${syncing || backgroundRefreshing ? "animate-spin" : ""}`}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {backgroundRefreshing ? "Refreshing Google Contacts in background..." : "Sync Google Contacts"}
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Add Manual Contact"
                  onClick={() => setShowAddManual((v) => !v)}
                  className="h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <UserRoundPlus className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Add Manual Contact</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Close contact picker"
                  onClick={onClose}
                  className="h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Close</TooltipContent>
            </Tooltip>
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
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, company, phone or email across all synced contacts..."
              className={`${inputCls} w-full pl-8 pr-7`}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px]">
            {[
              { id: "all", label: "All" },
              { id: "google", label: "Google" },
              { id: "clients", label: "Customers" },
              { id: "vendors", label: "Vendors" },
              { id: "employees", label: "Employees" },
              { id: "favourites", label: "Favourites" },
              { id: "recent", label: "Recent" },
              { id: "manual", label: "Manual" },
            ].map((t) => {
              const cnt = sourceCounts[t.id];
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setPage(1);
                  }}
                  className={`h-7 px-2.5 rounded-[7px] border whitespace-nowrap font-medium cursor-pointer inline-flex items-center gap-1 ${
                    tab === t.id
                      ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                      : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                  }`}
                >
                  <span>{t.label}</span>
                  {typeof cnt === "number" && (
                    <span className="opacity-65 text-[10px]">({cnt})</span>
                  )}
                </button>
              );
            })}
          </div>

          {tab === "google" && (
            <div className="text-[10.5px] opacity-65">
              Personal Google Contacts are read-only synced per user and are never automatically treated as marketing opt-in consent.
            </div>
          )}
        </div>

        {/* Contact List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {loadError ? (
            <div className="py-8 px-4 text-center space-y-2">
              <div className="text-[12px] text-rose-500">{loadError}</div>
              <button
                type="button"
                onClick={() => void loadDirectory()}
                className="h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[11.5px] font-medium cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-2 py-2" data-testid="contact-picker-skeleton">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className={`h-14 rounded-[10px] border animate-pulse ${
                    isDark ? "border-white/10 bg-white/[0.04]" : "border-black/10 bg-black/[0.04]"
                  }`}
                />
              ))}
            </div>
          ) : visibleContacts.length === 0 ? (
            <div className="py-10 text-center text-[12px] opacity-65">
              No matching contacts found for this filter.
            </div>
          ) : (
            visibleContacts.map((c) => {
              const isSelected = Boolean(selectedMap[c.id]);
              return (
                <div
                  key={c.id}
                  onClick={() => void handleSelectContact(c)}
                  className={`p-2.5 rounded-[10px] border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    isSelected
                      ? isDark
                        ? "border-white bg-white/10"
                        : "border-[#080808] bg-black/[0.06]"
                      : isDark
                      ? "border-white/10 hover:bg-white/[0.06]"
                      : "border-black/10 hover:bg-black/[0.03]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[12.5px] truncate">{c.displayName}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-black/15 dark:border-white/15 uppercase font-medium opacity-75 inline-flex items-center gap-1">
                        {c.isInternalEmployee ? (
                          <>
                            <ShieldCheck className="w-2.5 h-2.5" />
                            Internal
                          </>
                        ) : (
                          c.source
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] opacity-70 mt-0.5">
                      {(c.organization || c.department) && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <Building2 className="w-3 h-3" /> {c.organization || c.department}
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
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={c.isFavourite ? "Remove favourite" : "Favourite contact"}
                            onClick={(e) => void handleToggleFav(e, c)}
                            className="h-8 w-8 rounded-[7px] border border-black/10 dark:border-white/10 flex items-center justify-center cursor-pointer"
                          >
                            <Star className={`w-3.5 h-3.5 ${c.isFavourite ? "fill-amber-400 text-amber-400" : "opacity-45"}`} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{c.isFavourite ? "Remove favourite" : "Favourite contact"}</TooltipContent>
                      </Tooltip>
                    )}
                    <span className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 inline-flex items-center gap-1 text-[11px] font-medium">
                      <Check className="w-3 h-3" /> {multiSelect ? (isSelected ? "Selected" : "Select") : "Use"}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Pagination & Multi-select Confirm */}
        <div className="px-4 py-2.5 border-t border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="opacity-70">
            {pagination.totalCount > 0
              ? `Showing ${(pagination.page - 1) * pagination.pageSize + 1}–${Math.min(
                  pagination.page * pagination.pageSize,
                  pagination.totalCount
                )} of ${pagination.totalCount} contacts`
              : "0 contacts"}
          </div>
          <div className="flex items-center gap-1.5">
            {pagination.totalPages > 1 && (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Previous contacts page"
                      disabled={pagination.page <= 1 || loading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Previous page</TooltipContent>
                </Tooltip>
                <span className="px-2 font-medium">
                  Page {pagination.page} / {pagination.totalPages}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Next contacts page"
                      disabled={!pagination.hasMore || loading}
                      onClick={() => setPage((p) => p + 1)}
                      className="h-8 w-8 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Next page</TooltipContent>
                </Tooltip>
              </>
            )}
            {multiSelect && Object.keys(selectedMap).length > 0 && (
              <button
                type="button"
                onClick={handleConfirmMultiSelect}
                className={`h-8 px-3 rounded-[8px] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                Add {Object.keys(selectedMap).length}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
