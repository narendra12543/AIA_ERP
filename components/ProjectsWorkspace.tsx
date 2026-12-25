"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  FileCode2,
  FolderKanban,
  Lock,
  Plus,
  RefreshCw,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import RecordLinksTimeline from "./RecordLinksTimeline";
import SharedTasksPanel from "./SharedTasksPanel";
import ContextualReportMenu from "./ContextualReportMenu";

interface ProjectsWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

const PROJECT_STATUSES = [
  "Planning",
  "Design & Drawings",
  "Procurement",
  "Manufacturing",
  "Quality Check",
  "Dispatched",
  "Installing",
  "Handed Over",
  "On Hold",
];

export default function ProjectsWorkspace({ theme, currentUser }: ProjectsWorkspaceProps) {
  const isDark = theme === "dark";
  const isAdmin = isCanonicalAdminSubject(currentUser);
  const canManage = isAdmin || hasPermission(currentUser, "projects.manage");
  const canApproveDrawings = isAdmin || hasPermission(currentUser, "drawings.approve");

  const [tab, setTab] = useState<"projects" | "drawings">("projects");
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<any[]>([]);
  const [milestones, setMilestones] = useState<any[]>([]);
  const [drawings, setDrawings] = useState<any[]>([]);
  const [employeesList, setEmployeesList] = useState<any[]>([]);
  const [selectedProject, setSelectedProject] = useState<any>(null);
  const [schedDraft, setSchedDraft] = useState<{
    plannedStartDate: string;
    targetDate: string;
    actualCompletionDate: string;
    progressPercent: string;
    projectManagerEmail: string;
    assignedUserIds: string[];
  }>({ plannedStartDate: "", targetDate: "", actualCompletionDate: "", progressPercent: "0", projectManagerEmail: "", assignedUserIds: [] });

  const [showNewPrj, setShowNewPrj] = useState(false);
  const [prjForm, setPrjForm] = useState({ title: "", clientName: "", budgetAmount: "", targetDate: "", financeOrderId: "", workflowType: "Custom Manufacturing" });
  const [ordersList, setOrdersList] = useState<any[]>([]);
  const [nextActionDraft, setNextActionDraft] = useState("");
  const [delayReasonDraft, setDelayReasonDraft] = useState("");
  const [msTitle, setMsTitle] = useState("");
  const [drwForm, setDrwForm] = useState({ title: "", projectId: "", category: "GA / Mechanical", fileUrl: "" });
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, dRes, oRes] = await Promise.all([
        fetch("/api/projects", { cache: "no-store" }),
        fetch("/api/drawings", { cache: "no-store" }),
        fetch("/api/orders/tracking?module=orders", { cache: "no-store" }).catch(() => null),
      ]);
      if (oRes && oRes.ok) {
        const od = await oRes.json().catch(() => null);
        setOrdersList(od?.items || []);
      }
      if (pRes.ok) {
        const pd = await pRes.json();
        const nextPrj = pd.projects || [];
        setProjects(nextPrj);
        setMilestones(pd.milestones || []);
        setEmployeesList(pd.employees || []);
        setSelectedProject((cur: any) => {
          if (!cur) return null;
          return nextPrj.find((x: any) => x.id === cur.id) || cur;
        });
      }
      if (dRes.ok) {
        const dd = await dRes.json();
        setDrawings(dd.drawings || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedProject) return;
    const rawAssigned = Array.isArray(selectedProject.assigned_user_ids) ? selectedProject.assigned_user_ids : [];
    setSchedDraft({
      plannedStartDate: selectedProject.planned_start_date ? String(selectedProject.planned_start_date).slice(0, 10) : selectedProject.start_date ? String(selectedProject.start_date).slice(0, 10) : "",
      targetDate: selectedProject.target_date ? String(selectedProject.target_date).slice(0, 10) : "",
      actualCompletionDate: selectedProject.actual_completion_date ? String(selectedProject.actual_completion_date).slice(0, 10) : "",
      progressPercent: String(selectedProject.progress_percent ?? 0),
      projectManagerEmail: selectedProject.project_manager_email || "",
      assignedUserIds: rawAssigned.map((x: any) => String(x)),
    });
  }, [selectedProject]);

  const surfaceCls = `rounded-[8px] border ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  return (
    <div className="p-2.5 sm:p-4 max-w-7xl mx-auto space-y-2.5">
      <div className={`${surfaceCls} p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}>
        <div>
          <div className="flex items-center gap-2">
            <FolderKanban className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aProject — Execution, Milestones & Engineering Drawings
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Track order-to-handover project milestones, budget vs actual cost, and revision-locked production drawings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ContextualReportMenu
            reportType="project_execution_tracker"
            isDark={isDark}
            testId="aproject-report-menu"
            label="Project report actions"
          />
          {canManage && (
            <button
              type="button"
              onClick={() => setShowNewPrj((p) => !p)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-[12px] font-medium cursor-pointer ${
                isDark ? "bg-[#E7EDF2] text-[#111418]" : "bg-[#080808] text-[#FFFFFF]"
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              New Project
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            className={`h-8 px-2.5 rounded-[8px] border ${
              isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {showNewPrj && canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              const res = await fetch("/api/projects", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_project",
                  ...prjForm,
                  budgetAmount: Number(prjForm.budgetAmount || 0),
                }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Project ${d.project?.project_no || ""} created.`);
                setPrjForm({ title: "", clientName: "", budgetAmount: "", targetDate: "", financeOrderId: "", workflowType: "Custom Manufacturing" });
                setShowNewPrj(false);
                await loadData();
              } else {
                toast.error(d.error || "Unable to create project.");
              }
            } finally {
              setSaving(false);
            }
          }}
          className={`${surfaceCls} p-4 grid grid-cols-1 sm:grid-cols-5 gap-2`}
        >
          <input required placeholder="Project Title *" value={prjForm.title} onChange={(e) => setPrjForm({ ...prjForm, title: e.target.value })} className={`${inputCls} sm:col-span-2`} />
          <input placeholder="Customer Name" value={prjForm.clientName} onChange={(e) => setPrjForm({ ...prjForm, clientName: e.target.value })} className={inputCls} />
          <select value={prjForm.financeOrderId} onChange={(e) => {
            const ord = ordersList.find((o) => o.id === e.target.value);
            setPrjForm({ ...prjForm, financeOrderId: e.target.value, clientName: prjForm.clientName || (ord?.title ? String(ord.title).split(" · ")[0] : "") });
          }} className={inputCls}>
            <option value="">Link Confirmed Order (Optional)...</option>
            {ordersList.map((o) => <option key={o.id} value={o.id}>{o.refNo} — {o.title}</option>)}
          </select>
          <select value={prjForm.workflowType} onChange={(e) => setPrjForm({ ...prjForm, workflowType: e.target.value })} className={inputCls}>
            {["Standard Supply", "Custom Manufacturing", "Project / Turnkey", "Direct Import + Supply", "Service / AMC", "Custom"].map((wf) => (
              <option key={wf} value={wf}>{wf}</option>
            ))}
          </select>
          <input type="number" placeholder="Budget ₹" value={prjForm.budgetAmount} onChange={(e) => setPrjForm({ ...prjForm, budgetAmount: e.target.value })} className={inputCls} />
          <div className="flex gap-2">
            <input type="date" value={prjForm.targetDate} onChange={(e) => setPrjForm({ ...prjForm, targetDate: e.target.value })} className={`${inputCls} flex-1 min-w-0`} />
            <button type="submit" disabled={saving} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium shrink-0 ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              Create
            </button>
          </div>
        </form>
      )}

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setTab("projects")}
          className={`h-8 px-3 rounded-[8px] text-[12px] font-medium border ${
            tab === "projects"
              ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
              : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
          }`}
        >
          Projects ({projects.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("drawings")}
          className={`h-8 px-3 rounded-[8px] text-[12px] font-medium border ${
            tab === "drawings"
              ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
              : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
          }`}
        >
          Engineering Drawings ({drawings.length})
        </button>
      </div>

      {loading && projects.length === 0 && drawings.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading project data...
        </div>
      ) : tab === "projects" ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className={`${surfaceCls} p-4 lg:col-span-2 space-y-2.5`}>
            {projects.length === 0 ? (
              <div className="py-8 text-center text-[13px] opacity-60">No active projects yet.</div>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelectedProject(p)}
                  className={`p-3 rounded-[10px] border cursor-pointer ${
                    selectedProject?.id === p.id
                      ? isDark ? "border-white/35 bg-white/[0.08]" : "border-black/30 bg-black/[0.05]"
                      : isDark ? "border-white/10 hover:bg-white/[0.04]" : "border-black/10 hover:bg-black/[0.02]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] opacity-65 mr-2">{p.project_no}</span>
                      <span className="font-semibold text-[13.5px]">{p.title}</span>
                      <div className="text-[11.5px] opacity-65">
                        {p.client_name || "Internal"} · Budget ₹{Number(p.budget_amount || 0).toLocaleString("en-IN")} · Target {p.target_date || "-"}
                      </div>
                    </div>
                    <select
                      value={p.status}
                      disabled={!canManage}
                      onClick={(e) => e.stopPropagation()}
                      onChange={async (e) => {
                        const status = e.target.value;
                        const res = await fetch("/api/projects", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "update_project", id: p.id, status }),
                        });
                        if (res.ok) {
                          toast.success(`Project status: ${status}`);
                          await loadData();
                        }
                      }}
                      className={`${inputCls} h-7 text-[11px]`}
                    >
                      {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-4">
            {selectedProject ? (
              <>
                <div className={`${surfaceCls} p-4 space-y-2.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-[13.5px]">Milestones — {selectedProject.project_no}</div>
                    <div className="text-[11px] opacity-70 flex flex-wrap gap-2">
                      {selectedProject.workflow_type && <span>Workflow: <b>{selectedProject.workflow_type}</b></span>}
                      {selectedProject.finance_order_id && <span>Order: <b>{ordersList.find((o) => o.id === selectedProject.finance_order_id)?.refNo || selectedProject.finance_order_id}</b></span>}
                    </div>
                  </div>
                  {canManage && (
                    <div className="space-y-2 pb-1.5 border-b border-black/10 dark:border-white/10">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
                        <label className="text-[10.5px] space-y-0.5">
                          <span className="opacity-65">Planned Start</span>
                          <input type="date" aria-label="Project Planned Start Date" value={schedDraft.plannedStartDate} onChange={(e) => setSchedDraft((s) => ({ ...s, plannedStartDate: e.target.value }))} className={`${inputCls} w-full`} />
                        </label>
                        <label className="text-[10.5px] space-y-0.5">
                          <span className="opacity-65">Target Date</span>
                          <input type="date" aria-label="Project Target Date" value={schedDraft.targetDate} onChange={(e) => setSchedDraft((s) => ({ ...s, targetDate: e.target.value }))} className={`${inputCls} w-full`} />
                        </label>
                        <label className="text-[10.5px] space-y-0.5">
                          <span className="opacity-65">Actual Completion</span>
                          <input type="date" aria-label="Project Actual Completion Date" value={schedDraft.actualCompletionDate} onChange={(e) => setSchedDraft((s) => ({ ...s, actualCompletionDate: e.target.value }))} className={`${inputCls} w-full`} />
                        </label>
                        <label className="text-[10.5px] space-y-0.5">
                          <span className="opacity-65">Progress %</span>
                          <input type="number" min={0} max={100} aria-label="Project Progress Percent" value={schedDraft.progressPercent} onChange={(e) => setSchedDraft((s) => ({ ...s, progressPercent: e.target.value }))} className={`${inputCls} w-full`} />
                        </label>
                      </div>
                      {employeesList.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="opacity-65">Assigned Team:</span>
                          {employeesList.map((emp) => {
                            const uid = String(emp.id);
                            const active = schedDraft.assignedUserIds.includes(uid);
                            return (
                              <button
                                key={uid}
                                type="button"
                                onClick={() =>
                                  setSchedDraft((s) => ({
                                    ...s,
                                    assignedUserIds: active ? s.assignedUserIds.filter((x) => x !== uid) : [...s.assignedUserIds, uid],
                                  }))
                                }
                                className={`px-2 py-0.5 rounded-full border cursor-pointer ${
                                  active
                                    ? isDark ? "bg-white text-[#080808] border-white font-medium" : "bg-[#080808] text-white border-[#080808] font-medium"
                                    : "border-current/20 opacity-75"
                                }`}
                              >
                                {emp.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        <input
                          placeholder={selectedProject.next_action || "Next Action..."}
                          value={nextActionDraft}
                          onChange={(e) => setNextActionDraft(e.target.value)}
                          className={inputCls}
                        />
                        <input
                          placeholder={selectedProject.delay_reason || "Delay Reason (if any)..."}
                          value={delayReasonDraft}
                          onChange={(e) => setDelayReasonDraft(e.target.value)}
                          className={inputCls}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await fetch("/api/projects", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "update_project",
                                id: selectedProject.id,
                                plannedStartDate: schedDraft.plannedStartDate || undefined,
                                targetDate: schedDraft.targetDate,
                                actualCompletionDate: schedDraft.actualCompletionDate || undefined,
                                progressPercent: Number(schedDraft.progressPercent || 0),
                                projectManagerEmail: schedDraft.projectManagerEmail || undefined,
                                assignedUserIds: schedDraft.assignedUserIds,
                                nextAction: nextActionDraft || selectedProject.next_action || "",
                                delayReason: delayReasonDraft || selectedProject.delay_reason || "",
                              }),
                            });
                            if (r.ok) {
                              toast.success("Project schedule, team & notes saved.");
                              setNextActionDraft("");
                              setDelayReasonDraft("");
                              await loadData();
                            } else {
                              const j = await r.json().catch(() => ({}));
                              toast.error(j.error || "Unable to update project.");
                            }
                          }}
                          className={`h-8 px-2.5 rounded-[8px] text-[11.5px] font-medium border border-black/15 dark:border-white/15 cursor-pointer`}
                        >
                          Save Schedule &amp; Notes
                        </button>
                      </div>
                    </div>
                  )}
                  {canManage && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const res = await fetch("/api/projects", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "add_milestone", projectId: selectedProject.id, title: msTitle }),
                        });
                        if (res.ok) {
                          setMsTitle("");
                          await loadData();
                        }
                      }}
                      className="flex gap-1.5"
                    >
                      <input required placeholder="New milestone..." value={msTitle} onChange={(e) => setMsTitle(e.target.value)} className={`${inputCls} flex-1`} />
                      <button type="submit" className={`h-8 px-2.5 rounded-[8px] text-[11.5px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Add</button>
                    </form>
                  )}
                  <div className="space-y-1.5">
                    {milestones.filter((m) => m.project_id === selectedProject.id).map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-[12px] p-2 rounded-[8px] border border-black/10 dark:border-white/10">
                        <span className={m.status === "Completed" ? "line-through opacity-60" : ""}>{m.title}</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch("/api/projects", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "toggle_milestone",
                                id: m.id,
                                status: m.status === "Completed" ? "Pending" : "Completed",
                              }),
                            });
                            await loadData();
                          }}
                          className="text-[11px] px-2 py-0.5 rounded border border-black/15 dark:border-white/15"
                        >
                          {m.status === "Completed" ? "Reopen" : "Done"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                <SharedTasksPanel isDark={isDark} compact entityType="project" entityId={selectedProject.id} entityRef={selectedProject.project_no} />
                <RecordLinksTimeline entityType="project" entityId={selectedProject.id} entityRef={selectedProject.project_no} isDark={isDark} />
              </>
            ) : (
              <div className={`${surfaceCls} p-6 text-center text-[12.5px] opacity-60`}>
                Select a project to manage milestones, tasks, and linked records.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={`${surfaceCls} p-4 space-y-3`}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/drawings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "create_drawing", ...drwForm }),
              });
              if (res.ok) {
                toast.success("Drawing registered (R0).");
                setDrwForm({ title: "", projectId: "", category: "GA / Mechanical", fileUrl: "" });
                await loadData();
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2"
          >
            <input required placeholder="Drawing Title (e.g. Conveyor Main Frame GA)" value={drwForm.title} onChange={(e) => setDrwForm({ ...drwForm, title: e.target.value })} className={inputCls} />
            <select value={drwForm.projectId} onChange={(e) => setDrwForm({ ...drwForm, projectId: e.target.value })} className={inputCls}>
              <option value="">Link Project...</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.project_no} — {p.title}</option>)}
            </select>
            <input placeholder="CAD / PDF URL (optional)" value={drwForm.fileUrl} onChange={(e) => setDrwForm({ ...drwForm, fileUrl: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              <FileCode2 className="w-3.5 h-3.5 inline mr-1" />
              Register Drawing (R0)
            </button>
          </form>

          <div className="space-y-2">
            {drawings.map((d) => (
              <div key={d.id} className="p-3 rounded-[10px] border border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <div>
                  <span className="font-mono text-[11px] opacity-65 mr-2">{d.drawing_no} ({d.current_revision})</span>
                  <span className="font-semibold">{d.title}</span>
                  <span className="ml-2 text-[11px] opacity-65">[{d.approval_status}]</span>
                  {d.locked_for_production && (
                    <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-medium">
                      <Lock className="w-3 h-3" />
                      Locked for Production
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch("/api/drawings", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "add_revision", drawingId: d.id, changeNotes: "Updated revision" }),
                      });
                      if (res.ok) {
                        toast.success("New drawing revision created.");
                        await loadData();
                      }
                    }}
                    className="h-7 px-2.5 rounded-[7px] text-[11px] border border-black/15 dark:border-white/15"
                  >
                    + New Rev
                  </button>
                  {canApproveDrawings && !d.locked_for_production && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch("/api/drawings", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "approve_for_production", drawingId: d.id }),
                        });
                        if (res.ok) {
                          toast.success("Drawing approved & locked for shop-floor.");
                          await loadData();
                        }
                      }}
                      className={`h-7 px-2.5 rounded-[7px] text-[11px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                    >
                      <CheckCircle2 className="w-3 h-3 inline mr-1" />
                      Approve & Lock
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
