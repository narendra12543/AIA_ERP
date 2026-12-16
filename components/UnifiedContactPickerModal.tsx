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
import {
  pickMultipleNativeContacts,
  pickNativeContact,
  type NativeContactCandidate,
} from "../lib/native-bridge";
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
  isPhoneValid?: boolean;
  isEmailValid?: boolean;
  invalidReason?: string;
}

interface UnifiedContactPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  mode?: "email" | "phone" | "both";
  selectionPurpose?: "document_share" | "whatsapp_marketing" | "meeting_participants" | "general";
  excludeEmails?: string[];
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
  selectionPurpose = "general",
  excludeEmails,
  title = "Unified Contact Directory",
  suggestedQuery = "",
  multiSelect = false,
  onSelect,
  onSelectMultiple,
}: UnifiedContactPickerModalProps) {
  const isDark = theme === "dark";
  const excludeEmailsKey = useMemo(
    () => (Array.isArray(excludeEmails) ? excludeEmails.map((e) => e.trim().toLowerCase()).filter(Boolean).join(",") : ""),
    [excludeEmails]
  );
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
  const [eligibilitySummary, setEligibilitySummary] = useState<{
    totalDirectoryContacts: number;
    totalGoogleSynced: number;
    eligibleGoogleCount: number;
    ineligibleGoogleCount: number;
    eligibleTotalCount: number;
    marketingOptInCount: number;
  } | null>(null);
  const [selectingAllFiltered, setSelectingAllFiltered] = useState(false);
  const [showInvalidToggle, setShowInvalidToggle] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncedTotalCount, setSyncedTotalCount] = useState<number>(0);
  const [selectedMap, setSelectedMap] = useState<Record<string, PickedUnifiedContact>>({});
  const [showAddManual, setShowAddManual] = useState(false);
  const [phoneImportCandidates, setPhoneImportCandidates] = useState<NativeContactCandidate[] | null>(null);
  const [phoneImportSelected, setPhoneImportSelected] = useState<Record<string, boolean>>({});
  const [phoneImportFilter, setPhoneImportFilter] = useState("");
  const [importingPhoneBatch, setImportingPhoneBatch] = useState(false);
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
        if (showInvalidToggle && mode === "phone") {
          qs.set("includeInvalid", "1");
        }
        if (excludeEmailsKey) {
          qs.set("excludeEmails", excludeEmailsKey);
        }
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
          if (d.eligibilitySummary) setEligibilitySummary(d.eligibilitySummary);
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
    [tab, mode, debouncedSearch, page, showInvalidToggle, excludeEmailsKey]
  );

  useEffect(() => {
    if (!isOpen) {
      pickerOpenRefreshClaimedRef.current = false;
      initialQueryAppliedRef.current = false;
      setBackgroundRefreshing(false);
      setSelectedMap({});
      setShowInvalidToggle(false);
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

  const isContactEligible = useCallback(
    (c: PickedUnifiedContact): boolean => {
      if (mode === "phone") return c.isPhoneValid !== false && Boolean(c.phoneE164);
      if (mode === "email") return c.isEmailValid !== false && Boolean(c.email);
      return true;
    },
    [mode]
  );

  const getDedupeKey = useCallback(
    (c: PickedUnifiedContact): string => {
      if (mode === "phone") return (c.phoneE164 || c.phone || "").replace(/\D/g, "").slice(-10) || c.id;
      if (mode === "email") return (c.email || "").trim().toLowerCase() || c.id;
      return c.id;
    },
    [mode]
  );

  const visibleContacts = useMemo(() => {
    if (mode === "email") return contacts.filter((c) => Boolean(c.email));
    if (mode === "phone") {
      return showInvalidToggle
        ? contacts.filter((c) => Boolean(c.phoneE164 || c.phone))
        : contacts.filter((c) => isContactEligible(c));
    }
    return contacts;
  }, [contacts, mode, showInvalidToggle, isContactEligible]);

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
    if (!isContactEligible(c)) {
      notify.warning(c.invalidReason || "Recipient does not have a valid phone/email for this action.");
      return;
    }
    if (multiSelect) {
      const k = getDedupeKey(c);
      setSelectedMap((prev) => {
        const next = { ...prev };
        if (next[c.id]) {
          delete next[c.id];
          return next;
        }
        const dupId = Object.keys(next).find((id) => getDedupeKey(next[id]) === k);
        if (dupId) {
          notify.info("Duplicate phone/email skipped — recipient already selected.");
          return next;
        }
        next[c.id] = c;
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

  const handleSelectCurrentPage = () => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      const existingKeys = new Set(Object.values(next).map(getDedupeKey));
      for (const c of visibleContacts) {
        if (!isContactEligible(c)) continue;
        const k = getDedupeKey(c);
        if (existingKeys.has(k)) continue;
        existingKeys.add(k);
        next[c.id] = c;
      }
      return next;
    });
  };

  const handleSelectAllFiltered = async () => {
    if (selectingAllFiltered) return;
    setSelectingAllFiltered(true);
    try {
      const qs = new URLSearchParams({
        view: "directory",
        tab,
        mode,
        q: debouncedSearch,
        selectAll: "1",
      });
      if (excludeEmailsKey) {
        qs.set("excludeEmails", excludeEmailsKey);
      }
      const res = await fetch(`/api/integrations/google/contacts?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        notify.error("Could not fetch all filtered contacts.");
        return;
      }
      const d = await res.json();
      const allList: PickedUnifiedContact[] = Array.isArray(d.contacts) ? d.contacts : [];
      setSelectedMap((prev) => {
        const next = { ...prev };
        const existingKeys = new Set(Object.values(next).map(getDedupeKey));
        let added = 0;
        for (const c of allList) {
          if (!isContactEligible(c)) continue;
          const k = getDedupeKey(c);
          if (existingKeys.has(k)) continue;
          existingKeys.add(k);
          next[c.id] = c;
          added++;
        }
        notify.success(`Selected ${added} unique eligible contacts (${Object.keys(next).length} total).`);
        return next;
      });
    } finally {
      setSelectingAllFiltered(false);
    }
  };

  const handleClearSelection = () => {
    setSelectedMap({});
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
                  aria-label="Import Single Phone Contact"
                  data-testid="import-phone-contact-btn"
                  onClick={() => {
                    void pickNativeContact().then((picked) => {
                      if (picked.cancelled) return;
                      setManualForm({
                        displayName: picked.name || "",
                        organization: "",
                        phone: picked.phone || "",
                        email: picked.email || "",
                      });
                      setShowAddManual(true);
                      notify.info("Contact pre-filled from device picker — review and save.");
                    });
                  }}
                  className="h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <ContactRound className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Pick Single Device Contact</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Select Multiple Phone Contacts"
                  data-testid="import-multi-phone-contacts-btn"
                  onClick={() => {
                    void pickMultipleNativeContacts().then(async (res) => {
                      if (res.permissionDenied) {
                        notify.warning("Contacts permission is required only to choose contacts for import.");
                        return;
                      }
                      if (res.cancelled || !res.contacts || res.contacts.length === 0) {
                        notify.info("No phone contacts selected or supported on this browser.");
                        return;
                      }
                      if (res.nativeMultiUi) {
                        setImportingPhoneBatch(true);
                        try {
                          const r = await fetch("/api/integrations/google/contacts", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "save_manual_contacts_batch",
                              contacts: res.contacts.map((c) => ({
                                displayName: c.name,
                                phone: c.phone,
                                email: c.email,
                              })),
                            }),
                          });
                          const j = await r.json().catch(() => ({}));
                          if (r.ok) {
                            notify.success(`Imported ${j.importedCount || 0} selected contact(s).`);
                            await loadDirectory();
                          } else {
                            notify.error(j.error || "Failed to import selected contacts.");
                          }
                        } finally {
                          setImportingPhoneBatch(false);
                        }
                        return;
                      }
                      setPhoneImportCandidates(res.contacts);
                      setPhoneImportSelected({});
                      setPhoneImportFilter("");
                    });
                  }}
                  className="h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
                >
                  <UsersRound className="w-4 h-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Select Multiple Phone Contacts</TooltipContent>
            </Tooltip>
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

        {/* Multi-Contact Selective Review Drawer (never auto-uploads whole phonebook) */}
        {phoneImportCandidates && (
          <div className="p-3 border-b border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold">
                Select Phone Contacts to Import ({Object.values(phoneImportSelected).filter(Boolean).length} selected)
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  placeholder="Filter phone list..."
                  value={phoneImportFilter}
                  onChange={(e) => setPhoneImportFilter(e.target.value)}
                  className={`${inputCls} !h-7 w-40`}
                />
                <button
                  type="button"
                  disabled={importingPhoneBatch}
                  onClick={async () => {
                    const chosen = phoneImportCandidates.filter((c) => phoneImportSelected[c.id]);
                    if (chosen.length === 0) {
                      notify.warning("Select at least one contact checkbox first.");
                      return;
                    }
                    setImportingPhoneBatch(true);
                    try {
                      const r = await fetch("/api/integrations/google/contacts", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "save_manual_contacts_batch",
                          contacts: chosen.map((c) => ({
                            displayName: c.name,
                            phone: c.phone,
                            email: c.email,
                          })),
                        }),
                      });
                      const j = await r.json().catch(() => ({}));
                      if (r.ok) {
                        notify.success(`Imported ${j.importedCount || 0} selected contact(s).`);
                        setPhoneImportCandidates(null);
                        setPhoneImportSelected({});
                        await loadDirectory();
                      } else {
                        notify.error(j.error || "Import failed.");
                      }
                    } finally {
                      setImportingPhoneBatch(false);
                    }
                  }}
                  className={`h-7 px-2.5 rounded-[7px] text-[11px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                >
                  {importingPhoneBatch ? "Importing..." : "Import Selected"}
                </button>
                <button
                  type="button"
                  onClick={() => setPhoneImportCandidates(null)}
                  className="h-7 px-2 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-black/10 dark:divide-white/10 rounded-lg border border-black/10 dark:border-white/10">
              {phoneImportCandidates
                .filter((c) => {
                  const q = phoneImportFilter.trim().toLowerCase();
                  if (!q) return true;
                  return `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(q);
                })
                .map((c) => {
                  const checked = Boolean(phoneImportSelected[c.id]);
                  return (
                    <label key={c.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setPhoneImportSelected((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                      />
                      <span className="font-medium truncate">{c.name}</span>
                      <span className="text-[11px] opacity-65 ml-auto truncate">
                        {[c.phone, c.email].filter(Boolean).join(" · ")}
                      </span>
                    </label>
                  );
                })}
            </div>
          </div>
        )}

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

          <div className="flex flex-wrap items-center gap-1 text-[11px]">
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

          {googleConnected && mode === "phone" && eligibilitySummary && eligibilitySummary.totalGoogleSynced > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] border border-black/10 dark:border-white/10 bg-black/[0.025] dark:bg-white/[0.03] text-[10.5px]">
              <span>
                <strong>{eligibilitySummary.totalGoogleSynced}</strong> Google synced ·{" "}
                <strong>{eligibilitySummary.eligibleGoogleCount}</strong> valid WhatsApp recipients
                {eligibilitySummary.ineligibleGoogleCount > 0 && (
                  <span className="opacity-70">
                    {" "}
                    ({eligibilitySummary.ineligibleGoogleCount} missing or invalid phone numbers excluded)
                  </span>
                )}
              </span>
              {eligibilitySummary.ineligibleGoogleCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowInvalidToggle((v) => !v);
                    setPage(1);
                  }}
                  className="underline font-medium opacity-80 hover:opacity-100 cursor-pointer"
                >
                  {showInvalidToggle ? "Hide invalid" : "Show invalid"}
                </button>
              )}
            </div>
          )}

          {multiSelect && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="picker-select-page-btn"
                  disabled={loading || visibleContacts.length === 0}
                  onClick={handleSelectCurrentPage}
                  className="h-7 px-2 rounded-[6px] border border-black/15 dark:border-white/15 font-medium cursor-pointer disabled:opacity-40"
                >
                  Select Page ({visibleContacts.filter(isContactEligible).length})
                </button>
                <button
                  type="button"
                  data-testid="picker-select-all-filtered-btn"
                  disabled={loading || selectingAllFiltered || pagination.totalCount === 0}
                  onClick={() => void handleSelectAllFiltered()}
                  className="h-7 px-2 rounded-[6px] border border-black/15 dark:border-white/15 font-medium cursor-pointer disabled:opacity-40"
                >
                  {selectingAllFiltered ? "Selecting..." : `Select All Filtered (${pagination.totalCount})`}
                </button>
                {Object.keys(selectedMap).length > 0 && (
                  <button
                    type="button"
                    data-testid="picker-clear-selection-btn"
                    onClick={handleClearSelection}
                    className="h-7 px-2 rounded-[6px] border border-black/15 dark:border-white/15 opacity-75 hover:opacity-100 cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>
              <span className="font-semibold opacity-80" data-testid="picker-selected-count">
                {Object.keys(selectedMap).length} selected
              </span>
            </div>
          )}

          {(tab === "google" || selectionPurpose === "whatsapp_marketing") && (
            <div className="text-[10.5px] opacity-65">
              Personal Google Contacts are read-only synced per user and are never automatically treated as opted-in marketing recipients.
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
              const eligible = isContactEligible(c);
              return (
                <div
                  key={c.id}
                  onClick={() => void handleSelectContact(c)}
                  className={`p-2.5 rounded-[10px] border flex items-center justify-between gap-2 transition-colors ${
                    !eligible
                      ? "opacity-55 cursor-not-allowed border-rose-500/25 bg-rose-500/[0.03]"
                      : isSelected
                      ? isDark
                        ? "border-white bg-white/10 cursor-pointer"
                        : "border-[#080808] bg-black/[0.06] cursor-pointer"
                      : isDark
                      ? "border-white/10 hover:bg-white/[0.06] cursor-pointer"
                      : "border-black/10 hover:bg-black/[0.03] cursor-pointer"
                  }`}
                >
                  {multiSelect && (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={!eligible}
                      onChange={() => {}}
                      aria-label={`Select ${c.displayName}`}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-[#080808] dark:accent-white"
                    />
                  )}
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
                      {!eligible && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded border border-rose-500/35 text-rose-500 font-medium">
                          {mode === "phone" ? "Invalid Phone" : "No Email"}
                        </span>
                      )}
                      {selectionPurpose === "whatsapp_marketing" && eligible && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                            c.marketingOptIn
                              ? "border-emerald-500/35 text-emerald-600 dark:text-emerald-400"
                              : "border-amber-500/35 text-amber-600 dark:text-amber-400 opacity-85"
                          }`}
                        >
                          {c.marketingOptIn ? "Opted-in" : "Unverified consent"}
                        </span>
                      )}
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
                data-testid="picker-confirm-add-btn"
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
