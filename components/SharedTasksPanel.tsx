"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckSquare, Plus, Loader2, Circle, CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";

interface ErpTaskRow {
  id: string;
  task_no?: string;
  title: string;
  description?: string | null;
  task_type: string;
  priority: string;
  status: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_ref?: string | null;
  assigned_to_email?: string | null;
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
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("Normal");
  const [dueAt, setDueAt] = useState("");
  const [saving, setSaving] = useState(false);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (entityType && entityId) {
        qs.set("entityType", entityType);
        qs.set("entityId", entityId);
      }
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      const res = await fetch(`/api/tasks?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setTasks(Array.isArray(data.tasks) ? data.tasks : []);
      }
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, statusFilter]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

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
      toast.success("Task added.");
      setTitle("");
      setDueAt("");
      setShowNew(false);
      await loadTasks();
    } finally {
      setSaving(false);
    }
  };

  const toggleDone = async (task: ErpTaskRow) => {
    const nextStatus = task.status === "Completed" ? "Open" : "Completed";
    const res = await fetch("/api/tasks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: task.id, status: nextStatus }),
    });
    if (res.ok) {
      toast.success(nextStatus === "Completed" ? "Task completed." : "Task reopened.");
      await loadTasks();
    }
  };

  return (
    <div
      className={`aven-liquid-glass rounded-[14px] border ${compact ? "p-3.5" : "p-4 sm:p-5"} space-y-3 ${
        isDark ? "border-white/12 text-[#F5F5F5]" : "border-black/10 text-[#0A0A0A]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-4 h-4 opacity-80" />
          <h3 className="text-[14px] font-semibold tracking-tight">
            {entityId ? "Follow-ups & Tasks" : "Enterprise Tasks & Follow-ups"}
          </h3>
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" />}
        </div>
        <div className="flex items-center gap-1.5">
          {!compact && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`h-8 px-2.5 rounded-[8px] text-[11.5px] border outline-none ${
                isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
              }`}
            >
              <option value="ALL">All Status</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          )}
          <button
            type="button"
            onClick={() => setShowNew((p) => !p)}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] text-[12px] font-medium ${
              isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            New Task
          </button>
        </div>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className={`grid grid-cols-1 sm:grid-cols-4 gap-2 p-3 rounded-[10px] border ${
            isDark ? "bg-white/[0.02] border-white/10" : "bg-black/[0.02] border-black/10"
          }`}
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Follow-up or action title..."
            className={`sm:col-span-2 h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
              isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
            }`}
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className={`h-8 px-2.5 rounded-[7px] text-[12px] border outline-none ${
              isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
            }`}
          >
            <option value="Low">Low</option>
            <option value="Normal">Normal</option>
            <option value="High">High</option>
            <option value="Urgent">Urgent</option>
          </select>
          <div className="flex gap-1.5">
            <input
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className={`flex-1 min-w-0 h-8 px-2 rounded-[7px] text-[12px] border outline-none ${
                isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"
              }`}
            />
            <button
              type="submit"
              disabled={saving}
              className={`h-8 px-3 rounded-[7px] text-[12px] font-medium shrink-0 ${
                isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
              }`}
            >
              {saving ? "..." : "Save"}
            </button>
          </div>
        </form>
      )}

      {tasks.length === 0 && !loading ? (
        <div className="py-5 text-center text-[12.5px] opacity-60">
          No tasks found for this filter.
        </div>
      ) : (
        <div className="space-y-1.5">
          {tasks.map((t) => {
            const done = t.status === "Completed";
            return (
              <div
                key={t.id}
                className={`flex items-start justify-between gap-3 px-3 py-2.5 rounded-[10px] border transition-colors ${
                  isDark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-white/75"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleDone(t)}
                  className="mt-0.5 shrink-0 opacity-80 hover:opacity-100"
                  title={done ? "Reopen task" : "Mark completed"}
                >
                  {done ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Circle className="w-4 h-4" />
                  )}
                </button>
                <div className="flex-1 min-w-0">
                  <div className={`text-[12.5px] font-medium ${done ? "line-through opacity-55" : ""}`}>
                    {t.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] opacity-60 mt-0.5">
                    {t.task_no && <span>{t.task_no}</span>}
                    <span>{t.priority}</span>
                    {t.entity_ref && <span>· {t.entity_ref}</span>}
                    {t.due_at && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(t.due_at).toLocaleDateString("en-IN")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
