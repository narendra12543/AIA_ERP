"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckSquare, Plus, Loader2, Circle, CheckCircle2, Clock, ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import ContextualReportMenu from "./ContextualReportMenu";

interface ErpTaskRow {
  id: string;
  task_no?: string;
  title: string;
  description?: string | null;
  task_type: string;
  priority: string;
  status: string;
  department?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_ref?: string | null;
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  work_notes?: string | null;
  completion_evidence?: string | null;
  review_status?: string | null;
  previous_owners_json?: Array<{ name?: string; changedAt?: string; changedBy?: string; reason?: string }>;
  checklist_json?: Array<{ label: string; done?: boolean }>;
  is_auto_generated?: boolean;
  due_at?: string | null;
  created_at: string;
}

interface SharedTasksPanelProps {
  isDark?: boolean;
  entityType?: string;
  entityId?: string;
  entityRef?: string;
  compact?: boolean;
}

export default function SharedTasksPanel({
  isDark = false,
  entityType,
  entityId,
  entityRef,
  compact = false,
}: SharedTasksPanelProps) {
  const [tasks, setTasks] = useState<ErpTaskRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [teamUsers, setTeamUsers] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [summary, setSummary] = useState({ todayCount: 0, upcomingCount: 0, overdueCount: 0, pendingReviewCount: 0 });
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dueWindow, setDueWindow] = useState("ALL");
  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("Normal");
  const [dueAt, setDueAt] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [noteEdits, setNoteEdits] = useState<Record<string, { workNotes: string; completionEvidence: string }>>({});

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (entityType && entityId) {
        qs.set("entityType", entityType);
        qs.set("entityId", entityId);
      }
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (dueWindow !== "ALL") qs.set("dueWindow", dueWindow);
      const res = await fetch(`/api/tasks?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setTasks(Array.isArray(data.tasks) ? data.tasks : []);
        setCanManage(Boolean(data.canManageTeamTasks));
        if (data.summary) setSummary(data.summary);
      }
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, statusFilter, dueWindow]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (!canManage || teamUsers.length > 0) return;
    void fetch("/api/people", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.employees)) {
          setTeamUsers(d.employees.filter((e: any) => e.is_active !== false));
        }
      })
      .catch(() => {});
  }, [canManage, teamUsers.length]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Task title is required.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          priority,
          dueAt: dueAt || undefined,
          assignedToUserId: assigneeId || undefined,
          entityType: entityType || undefined,
          entityId: entityId || undefined,
          entityRef: entityRef || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Unable to create task.");
        return;
      }
      toast.success(data.deduplicated ? "Task already exists." : "Task added.");
      setTitle("");
      setDueAt("");
      setAssigneeId("");
      setShowNew(false);
      await loadTasks();
    } finally {
      setSaving(false);
    }
  };

  const patchTask = async (taskId: string, body: Record<string, unknown>, okMsg?: string) => {
    const res = await fetch("/api/tasks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: taskId, ...body }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(j.error || "Unable to update task.");
      return;
    }
    if (okMsg) toast.success(okMsg);
    await loadTasks();
  };

  const inputCls = `h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
    isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  return (
    <div
      className={`rounded-[8px] border ${compact ? "p-3" : "p-3.5 sm:p-4"} space-y-2.5 ${
        isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <CheckSquare className="w-4 h-4 opacity-80" />
          <h3 className="text-[14px] font-semibold tracking-tight">
            {entityId ? "Follow-ups & Tasks" : "Enterprise Tasks & Work Accountability"}
          </h3>
          {!compact && (
            <span className="text-[11px] opacity-65">
              Today: {summary.todayCount} · Overdue: {summary.overdueCount} · Upcoming: {summary.upcomingCount}
            </span>
          )}
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" />}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {!compact && (
            <>
              <select value={dueWindow} onChange={(e) => setDueWindow(e.target.value)} className={inputCls}>
                <option value="ALL">All Due Windows</option>
                <option value="today">Due Today</option>
                <option value="overdue">Overdue</option>
                <option value="upcoming">Upcoming</option>
              </select>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputCls}>
                <option value="ALL">All Status</option>
                <option value="Open">Open</option>
                <option value="In Progress">In Progress</option>
                <option value="Blocked">Blocked</option>
                <option value="On Hold">On Hold</option>
                <option value="Completed">Completed</option>
              </select>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowNew((p) => !p)}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-[12px] font-medium cursor-pointer ${
              isDark ? "bg-[#E7EDF2] text-[#111418]" : "bg-[#080808] text-[#FFFFFF]"
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            New Task
          </button>
          {!compact && (
            <ContextualReportMenu
              reportType="employee_accountability_updates"
              isDark={isDark}
              testId="tasks-report-menu"
              label="Tasks report actions"
            />
          )}
        </div>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className={`grid grid-cols-1 sm:grid-cols-5 gap-2 p-3 rounded-[10px] border ${
            isDark ? "bg-white/[0.02] border-white/10" : "bg-black/[0.02] border-black/10"
          }`}
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Follow-up or action title..."
            className={`${canManage ? "sm:col-span-2" : "sm:col-span-2"} ${inputCls}`}
          />
          {canManage && (
            <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className={inputCls}>
              <option value="">Assign to Myself</option>
              {teamUsers.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
              ))}
            </select>
          )}
          <select value={priority} onChange={(e) => setPriority(e.target.value)} className={inputCls}>
            <option value="Low">Low</option>
            <option value="Normal">Normal</option>
            <option value="High">High</option>
            <option value="Urgent">Urgent</option>
          </select>
          <div className="flex gap-1.5">
            <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className={`flex-1 min-w-0 ${inputCls}`} />
            <button
              type="submit"
              disabled={saving}
              className={`h-8 px-3 rounded-[7px] text-[12px] font-medium shrink-0 cursor-pointer ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {saving ? "..." : "Save"}
            </button>
          </div>
        </form>
      )}

      {tasks.length === 0 && !loading ? (
        <div className="py-5 text-center text-[12.5px] opacity-60">No tasks found for this filter.</div>
      ) : (
        <div className="space-y-1.5">
          {tasks.map((t) => {
            const done = t.status === "Completed";
            const isExp = expandedId === t.id;
            const draftNote = noteEdits[t.id] || {
              workNotes: t.work_notes || "",
              completionEvidence: t.completion_evidence || "",
            };
            return (
              <div
                key={t.id}
                className={`rounded-[10px] border transition-colors ${
                  isDark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-white/75"
                }`}
              >
                <div className="flex items-start justify-between gap-2 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => void patchTask(t.id, { status: done ? "Open" : "Completed" }, done ? "Task reopened." : "Task completed.")}
                    className="mt-0.5 shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
                    title={done ? "Reopen task" : "Mark completed"}
                  >
                    {done ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className={`text-[12.5px] font-medium ${done ? "line-through opacity-55" : ""}`}>
                      {t.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] opacity-65 mt-0.5">
                      {t.task_no && <span className="font-mono">{t.task_no}</span>}
                      <span>{t.priority}</span>
                      {t.assigned_to_name && <span>· Owner: {t.assigned_to_name}</span>}
                      {t.department && <span>· {t.department}</span>}
                      {t.entity_ref && <span>· {t.entity_ref}</span>}
                      {t.is_auto_generated && <span className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-[10px]">Auto</span>}
                      {t.review_status && t.review_status !== "Not Required" && (
                        <span className="px-1.5 py-0.5 rounded border border-current/20 text-[10px]">{t.review_status}</span>
                      )}
                      {t.due_at && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(t.due_at).toLocaleDateString("en-IN")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      aria-label={`Status for ${t.title}`}
                      value={t.status}
                      onChange={(e) => void patchTask(t.id, { status: e.target.value }, `Task marked ${e.target.value}.`)}
                      className={`h-7 px-2 rounded-[6px] text-[11px] border ${
                        isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
                      }`}
                    >
                      <option value="Open">Open</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Blocked">Blocked</option>
                      <option value="On Hold">On Hold</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExp ? null : t.id)}
                      className="h-7 w-7 rounded-[6px] border border-black/10 dark:border-white/15 inline-flex items-center justify-center cursor-pointer"
                      title="Work notes, evidence & reassignment"
                    >
                      {isExp ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {isExp && (
                  <div className="px-3 pb-3 pt-2 border-t border-black/10 dark:border-white/10 space-y-2 text-[11.5px]">
                    {t.description && <p className="opacity-75">{t.description}</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        placeholder="Work notes / blocker details..."
                        value={draftNote.workNotes}
                        onChange={(e) =>
                          setNoteEdits({ ...noteEdits, [t.id]: { ...draftNote, workNotes: e.target.value } })
                        }
                        className={inputCls}
                      />
                      <div className="flex gap-1.5">
                        <input
                          placeholder="Completion evidence / ref URL..."
                          value={draftNote.completionEvidence}
                          onChange={(e) =>
                            setNoteEdits({ ...noteEdits, [t.id]: { ...draftNote, completionEvidence: e.target.value } })
                          }
                          className={`flex-1 ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void patchTask(t.id, {
                              workNotes: draftNote.workNotes,
                              completionEvidence: draftNote.completionEvidence,
                            }, "Work notes & evidence saved.")
                          }
                          className={`h-8 px-2.5 rounded-[7px] text-[11px] font-medium cursor-pointer ${
                            isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                          }`}
                        >
                          Save Notes
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {canManage && teamUsers.length > 0 && (
                        <select
                          aria-label={`Reassign ${t.title}`}
                          defaultValue=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            void patchTask(t.id, { reassignToUserId: e.target.value }, "Task reassigned with history preserved.");
                          }}
                          className={inputCls}
                        >
                          <option value="">Reassign task (keeps prior owner trail)...</option>
                          {teamUsers.map((u) => (
                            <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
                          ))}
                        </select>
                      )}
                      {canManage && t.review_status === "Pending Review" && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void patchTask(t.id, { reviewDecision: "Approved" }, "Task review approved.")}
                            className={`h-7 px-2.5 rounded-[6px] text-[11px] font-medium cursor-pointer ${
                              isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3 inline mr-1" /> Approve Review
                          </button>
                          <button
                            type="button"
                            onClick={() => void patchTask(t.id, { reviewDecision: "Changes Requested" }, "Reopened for changes.")}
                            className="h-7 px-2.5 rounded-[6px] text-[11px] border border-amber-500/40 text-amber-600 dark:text-amber-400 cursor-pointer"
                          >
                            Request Changes
                          </button>
                        </div>
                      )}
                    </div>
                    {Array.isArray(t.previous_owners_json) && t.previous_owners_json.length > 0 && (
                      <div className="text-[10.5px] opacity-60">
                        Prior Owners: {t.previous_owners_json.map((o) => `${o.name || "User"} (${String(o.changedAt || "").slice(0, 10)})`).join(" -> ")}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
