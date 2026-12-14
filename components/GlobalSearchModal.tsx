"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, X, ArrowRight, Loader2, Layers, Compass, ChevronRight } from "lucide-react";
import type { NavigableAppView } from "@/lib/permissions";
import type { NavRegistryItem } from "@/lib/navigation-registry";

export interface GlobalSearchResultItem {
  id: string;
  entityType: string;
  title: string;
  subtitle?: string;
  refNo?: string;
  view: NavigableAppView;
  badge?: string;
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  authorizedNavItems: NavRegistryItem[];
  onNavigateView: (view: NavigableAppView, recordContext?: { entityType?: string; id?: string; refNo?: string }) => void;
  currentViewLabel?: string;
  workspaceFilterTerm?: string;
  onWorkspaceFilterChange?: (val: string) => void;
}

const ENTITY_FILTER_TABS = [
  { id: "ALL", label: "All" },
  { id: "quotations", label: "Quotes" },
  { id: "customers", label: "Customers" },
  { id: "purchase_orders", label: "POs" },
  { id: "vendors", label: "Vendors" },
  { id: "projects", label: "Projects" },
  { id: "leads", label: "Leads" },
  { id: "items", label: "Items" },
  { id: "tasks", label: "Tasks" },
  { id: "service_tickets", label: "Service" },
];

export default function GlobalSearchModal({
  isOpen,
  onClose,
  isDark = false,
  authorizedNavItems,
  onNavigateView,
  currentViewLabel,
  workspaceFilterTerm = "",
  onWorkspaceFilterChange,
}: GlobalSearchModalProps) {
  const [queryText, setQueryText] = useState("");
  const [entityFilter, setEntityFilter] = useState("ALL");
  const [items, setItems] = useState<GlobalSearchResultItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      if (workspaceFilterTerm && !queryText) {
        setQueryText(workspaceFilterTerm);
      }
      setTimeout(() => inputRef.current?.focus(), 40);
      setSelectedIndex(0);
    } else {
      setQueryText("");
      setItems([]);
      setTotal(0);
      setHasMore(false);
      setOffset(0);
    }
  }, [isOpen, workspaceFilterTerm]);

  const matchingModules = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return authorizedNavItems.slice(0, 6);
    return authorizedNavItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.subtitle || "").toLowerCase().includes(q)
    );
  }, [authorizedNavItems, queryText]);

  useEffect(() => {
    if (!isOpen) return;
    const q = queryText.trim();
    if (q.length < 2) {
      setItems([]);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(entityFilter)}&limit=15&offset=0`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = await res.json();
          setItems(Array.isArray(data.items) ? data.items : []);
          setTotal(typeof data.total === "number" ? data.total : 0);
          setHasMore(Boolean(data.hasMore));
          setOffset(15);
          setSelectedIndex(0);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setItems([]);
        }
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, queryText, entityFilter]);

  const loadMore = async () => {
    const q = queryText.trim();
    if (!q || loading || !hasMore) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(entityFilter)}&limit=15&offset=${offset}`
      );
      if (res.ok) {
        const data = await res.json();
        const nextItems = Array.isArray(data.items) ? data.items : [];
        setItems((prev) => [...prev, ...nextItems]);
        setHasMore(Boolean(data.hasMore));
        setOffset((prev) => prev + 15);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const combinedCount = matchingModules.length + items.length;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (combinedCount > 0 ? (prev + 1) % combinedCount : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (combinedCount > 0 ? (prev - 1 + combinedCount) % combinedCount : 0));
      } else if (e.key === "Enter") {
        if (selectedIndex < matchingModules.length) {
          const mod = matchingModules[selectedIndex];
                          if (mod) {
            e.preventDefault();
            onNavigateView(mod.view);
            onClose();
          }
        } else {
          const rec = items[selectedIndex - matchingModules.length];
          if (rec) {
            e.preventDefault();
            onNavigateView(rec.view, { entityType: rec.entityType, id: rec.id, refNo: rec.refNo });
            onClose();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, matchingModules, items, selectedIndex, onNavigateView, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-start justify-center sm:pt-[10vh] bg-black/50 backdrop-blur-[4px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global ERP Search"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-[660px] max-h-[85vh] sm:max-h-[75vh] flex flex-col rounded-t-[20px] sm:rounded-[16px] border overflow-hidden shadow-2xl transition-all ${
          isDark
            ? "bg-[#111114]/95 border-white/15 text-[#F5F5F5]"
            : "bg-white/95 border-black/15 text-[#0A0A0A]"
        }`}
        style={{ backdropFilter: "blur(24px)" }}
      >
        <div
          className={`flex items-center gap-2.5 px-4 py-3 border-b ${
            isDark ? "border-white/10" : "border-black/10"
          }`}
        >
          <Search className={`w-4 h-4 shrink-0 ${isDark ? "text-[#A0A0A8]" : "text-[#555560]"}`} />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search modules, quotations, POs, customers, projects, items..."
            className="flex-1 bg-transparent text-[13.5px] outline-none placeholder:opacity-55"
          />
          {loading && <Loader2 className="w-4 h-4 animate-spin opacity-60 shrink-0" />}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close global search"
            className={`p-1.5 rounded-[8px] transition-colors ${
              isDark ? "hover:bg-white/10 text-[#A0A0A8]" : "hover:bg-black/5 text-[#555560]"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className={`flex items-center gap-1.5 px-3 py-2 overflow-x-auto border-b text-[11px] ${
            isDark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-black/[0.02]"
          }`}
        >
          {ENTITY_FILTER_TABS.map((tab) => {
            const active = entityFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setEntityFilter(tab.id)}
                className={`px-2.5 py-1 rounded-[7px] font-medium whitespace-nowrap transition-all ${
                  active
                    ? isDark
                      ? "bg-white text-[#080808]"
                      : "bg-[#080808] text-white"
                    : isDark
                    ? "text-[#B5B5BE] hover:bg-white/10"
                    : "text-[#555560] hover:bg-black/5"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {onWorkspaceFilterChange && (queryText.trim() || workspaceFilterTerm.trim()) && (
            <div
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] border text-[12px] ${
                isDark ? "border-white/15 bg-white/[0.04]" : "border-black/10 bg-black/[0.03]"
              }`}
            >
              <span className="truncate opacity-80">
                Current workspace ({currentViewLabel || "View"}):{" "}
                <strong className="opacity-100">
                  {queryText.trim() ? `Filter "${queryText.trim()}"` : "Clear active filter"}
                </strong>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {workspaceFilterTerm.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onWorkspaceFilterChange("");
                      setQueryText("");
                    }}
                    className={`h-7 px-2.5 rounded-[7px] border text-[11px] font-medium cursor-pointer ${
                      isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
                    }`}
                  >
                    Clear
                  </button>
                )}
                {queryText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onWorkspaceFilterChange(queryText.trim());
                      onClose();
                    }}
                    className={`h-7 px-2.5 rounded-[7px] text-[11px] font-medium cursor-pointer ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    Filter Records
                  </button>
                )}
              </div>
            </div>
          )}

          {matchingModules.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] opacity-55">
                <Compass className="w-3 h-3" />
                Workspaces &amp; Modules
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {matchingModules.map((mod, idx) => {
                  const selected = selectedIndex === idx;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => {
                        onNavigateView(mod.view);
                        onClose();
                      }}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] text-left border transition-all ${
                        selected
                          ? isDark
                            ? "bg-white/12 border-white/25"
                            : "bg-black/8 border-black/20"
                          : isDark
                          ? "bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.08]"
                          : "bg-black/[0.02] border-black/[0.06] hover:bg-black/[0.05]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium truncate">{mod.label}</div>
                        {mod.subtitle && (
                          <div className="text-[11px] opacity-60 truncate">{mod.subtitle}</div>
                        )}
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 opacity-50 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {queryText.trim().length >= 2 ? (
            <div>
              <div className="flex items-center justify-between px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] opacity-55">
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3 h-3" />
                  Matching Records
                </span>
                <span>{total > 0 ? `${items.length} of ${total}` : loading ? "Searching..." : "0 found"}</span>
              </div>
              {items.length === 0 && !loading ? (
                <div className="px-3 py-6 text-center text-[12.5px] opacity-60">
                  No authorized records matched "{queryText.trim()}".
                </div>
              ) : (
                <div className="space-y-1">
                  {items.map((item, idx) => {
                    const selected = selectedIndex === matchingModules.length + idx;
                    return (
                      <button
                        key={`${item.entityType}-${item.id}`}
                        type="button"
                        onClick={() => {
                          onNavigateView(item.view, {
                            entityType: item.entityType,
                            id: item.id,
                            refNo: item.refNo,
                          });
                          onClose();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] text-left border transition-all ${
                          selected
                            ? isDark
                              ? "bg-white/12 border-white/25"
                              : "bg-black/8 border-black/20"
                            : isDark
                            ? "border-transparent hover:bg-white/[0.06]"
                            : "border-transparent hover:bg-black/[0.04]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] font-medium truncate">{item.title}</span>
                            {item.badge && (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded-[5px] border shrink-0 ${
                                  isDark
                                    ? "bg-white/[0.06] border-white/15 text-[#D5D5DC]"
                                    : "bg-black/[0.04] border-black/10 text-[#33333A]"
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          {item.subtitle && (
                            <div className="text-[11px] opacity-60 truncate">{item.subtitle}</div>
                          )}
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 opacity-50 shrink-0" />
                      </button>
                    );
                  })}
                  {hasMore && (
                    <button
                      type="button"
                      onClick={loadMore}
                      disabled={loading}
                      className={`w-full py-2 mt-2 rounded-[9px] text-[12px] font-medium border transition-colors ${
                        isDark
                          ? "border-white/15 hover:bg-white/10"
                          : "border-black/15 hover:bg-black/5"
                      }`}
                    >
                      {loading ? "Loading..." : "Load more results"}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="px-2 py-2 text-[11.5px] opacity-55">
              Type at least 2 characters to search across your authorized ERP records.
            </div>
          )}
        </div>

        <div
          className={`hidden sm:flex items-center justify-between px-4 py-2 border-t text-[10.5px] opacity-55 ${
            isDark ? "border-white/10" : "border-black/10"
          }`}
        >
          <span>Up/Down to navigate · Enter to open · Esc to close</span>
          <span>Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  );
}
