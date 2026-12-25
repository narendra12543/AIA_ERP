"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Link2, History, Plus, Loader2, ExternalLink } from "lucide-react";
import { toast } from "sonner";

interface RecordLinkRow {
  id: string;
  source_type: string;
  source_id: string;
  source_ref: string;
  target_type: string;
  target_id: string;
  target_ref: string;
  relationship_type: string;
  created_by: string;
  created_at: string;
}

interface TimelineRow {
  id: string;
  entity_type: string;
  entity_id: string;
  entity_ref?: string;
  action_type: string;
  summary: string;
  actor_name?: string;
  actor_email?: string;
  created_at: string;
}

interface RecordLinksTimelineProps {
  entityType: string;
  entityId: string;
  entityRef?: string;
  companyId?: string | null;
  isDark?: boolean;
  onOpenLinkedRecord?: (entityType: string, entityId: string, refNo?: string) => void;
}

export default function RecordLinksTimeline({
  entityType,
  entityId,
  entityRef,
  companyId,
  isDark = false,
  onOpenLinkedRecord,
}: RecordLinksTimelineProps) {
  const [links, setLinks] = useState<RecordLinkRow[]>([]);
  const [timeline, setTimeline] = useState<TimelineRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [targetType, setTargetType] = useState("project");
  const [targetId, setTargetId] = useState("");
  const [targetRef, setTargetRef] = useState("");
  const [relType, setRelType] = useState("linked_to");
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async () => {
    if (!entityType || !entityId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/record-links?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`
      );
      if (res.ok) {
        const data = await res.json();
        setLinks(Array.isArray(data.links) ? data.links : []);
        setTimeline(Array.isArray(data.timeline) ? data.timeline : []);
      }
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetId.trim()) {
      toast.error("Target record ID is required.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/record-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: entityType,
          sourceId: entityId,
          sourceRef: entityRef || entityId,
          targetType,
          targetId: targetId.trim(),
          targetRef: targetRef.trim() || targetId.trim(),
          relationshipType: relType,
          companyId: companyId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Unable to link record.");
        return;
      }
      toast.success("Record link added.");
      setTargetId("");
      setTargetRef("");
      setShowAdd(false);
      await fetchData();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`rounded-[8px] border p-3.5 space-y-3 ${
        isDark
          ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]"
          : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 opacity-75" />
          <h3 className="text-[13px] font-semibold tracking-tight">
            Connected Records & Activity
          </h3>
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" />}
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((p) => !p)}
          className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] text-[11.5px] font-medium border transition-colors ${
            isDark
              ? "border-white/15 hover:bg-white/10"
              : "border-black/15 hover:bg-black/5"
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          Link Record
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleCreateLink}
          className={`grid grid-cols-1 sm:grid-cols-4 gap-2 p-3 rounded-[10px] border ${
            isDark ? "bg-white/[0.02] border-white/10" : "bg-black/[0.02] border-black/10"
          }`}
        >
          <select
            value={targetType}
            onChange={(e) => setTargetType(e.target.value)}
            className={`h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
              isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
            }`}
          >
            <option value="quotation">Quotation</option>
            <option value="project">Project</option>
            <option value="purchase_order">Purchase Order</option>
            <option value="lead">CRM Lead</option>
            <option value="service_ticket">Service Ticket</option>
            <option value="work_order">Work Order</option>
          </select>
          <input
            type="text"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            placeholder="Target record ID"
            className={`h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
              isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
            }`}
          />
          <input
            type="text"
            value={targetRef}
            onChange={(e) => setTargetRef(e.target.value)}
            placeholder="Reference no. (optional)"
            className={`h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
              isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
            }`}
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              value={relType}
              onChange={(e) => setRelType(e.target.value)}
              placeholder="Relation"
              className={`flex-1 min-w-0 h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
                isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
              }`}
            />
            <button
              type="submit"
              disabled={saving}
              className={`h-8 px-3 rounded-[7px] text-[11.5px] font-medium shrink-0 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {saving ? "..." : "Link"}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] opacity-55">
            Linked Entities ({links.length})
          </div>
          {links.length === 0 ? (
            <div className="text-[12px] opacity-55 py-2">No linked ERP records yet.</div>
          ) : (
            <div className="space-y-1.5">
              {links.map((lk) => {
                const isSource = lk.source_type === entityType && lk.source_id === entityId;
                const peerType = isSource ? lk.target_type : lk.source_type;
                const peerId = isSource ? lk.target_id : lk.source_id;
                const peerRef = isSource ? lk.target_ref : lk.source_ref;
                return (
                  <div
                    key={lk.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[9px] border text-[12px] ${
                      isDark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-black/[0.02]"
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-medium uppercase text-[10px] opacity-60 mr-1.5">
                        {peerType.replace(/_/g, " ")}
                      </span>
                      <span className="font-medium truncate">{peerRef || peerId}</span>
                      <span className="ml-2 text-[10.5px] opacity-55">({lk.relationship_type})</span>
                    </div>
                    {onOpenLinkedRecord && (
                      <button
                        type="button"
                        onClick={() => onOpenLinkedRecord(peerType, peerId, peerRef)}
                        className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
                        title="Open linked record"
                      >
                        <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] opacity-55">
            <History className="w-3 h-3" />
            Timeline ({timeline.length})
          </div>
          {timeline.length === 0 ? (
            <div className="text-[12px] opacity-55 py-2">No recorded activity yet.</div>
          ) : (
            <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
              {timeline.map((ev) => (
                <div
                  key={ev.id}
                  className={`px-3 py-2 rounded-[9px] border text-[11.5px] ${
                    isDark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-black/[0.02]"
                  }`}
                >
                  <div className="font-medium">{ev.summary}</div>
                  <div className="text-[10.5px] opacity-55 mt-0.5">
                    {ev.actor_name || ev.actor_email || "System"} · {new Date(ev.created_at).toLocaleString("en-IN")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
