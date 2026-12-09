"use client";

import React, { useEffect, useMemo, useState } from "react";
import { notify } from "../lib/notify";
import {
  Shield,
  Plus,
  Copy,
  Building2,
  Check,
  Search,
  History,
  Trash2,
  Lock,
} from "lucide-react";

interface RoleRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  is_system: boolean;
  is_active: boolean;
  permissions: string[];
  workspace_label?: string | null;
  template_code?: string | null;
  record_scopes?: Record<string, string>;
  confidential_fields?: Record<string, boolean>;
  assigned_users_count?: number;
}

interface PermissionGroup {
  category: string;
  items: Array<{ key: string; label: string; description: string }>;
}

interface DepartmentRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  manager_user_id?: string | null;
  manager_name?: string | null;
  employee_count?: number;
  is_active: boolean;
}

interface DesignationRecord {
  id: string;
  name: string;
  department_id?: string | null;
  department_name?: string | null;
  is_active: boolean;
}

export default function AdminRolesAndOrgSection({
  theme = "dark",
  mode = "roles",
}: {
  theme?: "dark" | "light";
  mode?: "roles" | "departments";
}) {
  const isDark = theme === "dark";
  const cardCls = isDark
    ? "bg-[#101010] border-[#363636] text-[#FFFFFF]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]";
  const subCls = isDark
    ? "bg-[#181818] border-[#363636]"
    : "bg-[#F5F5F5] border-[#DADADA]";
  const inputCls = isDark
    ? "bg-[#080808] border-[#363636] text-[#FFFFFF] placeholder-[#B5B5B5]"
    : "bg-[#FFFFFF] border-[#DADADA] text-[#080808] placeholder-[#525252]";
  const mutedCls = isDark ? "text-[#B5B5B5]" : "text-[#525252]";

  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [permGroups, setPermGroups] = useState<PermissionGroup[]>([]);
  const [roleLogs, setRoleLogs] = useState<any[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [designations, setDesignations] = useState<DesignationRecord[]>([]);
  const [orgEmployees, setOrgEmployees] = useState<
    Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      role_name?: string | null;
      status: string;
      department_id?: string | null;
      designation_id?: string | null;
      reporting_manager_id?: string | null;
      department_name?: string | null;
      designation_name?: string | null;
      manager_name?: string | null;
    }>
  >([]);
  const [templates, setTemplates] = useState<Array<{ code: string; name: string; description: string }>>([]);

  const [roleSearch, setRoleSearch] = useState("");
  const [roleTemplates, setRoleTemplates] = useState<Array<{ code: string; category: string; name: string; workspaceLabel: string; description: string; permissions: string[] }>>([]);
  const [selectedTemplateCode, setSelectedTemplateCode] = useState("");
  const [showTemplatesCatalog, setShowTemplatesCatalog] = useState(false);
  const [selectedRole, setSelectedRole] = useState<RoleRecord | null>(null);
  const [draftPerms, setDraftPerms] = useState<string[]>([]);
  const [draftWorkspaceLabel, setDraftWorkspaceLabel] = useState("");
  const [draftScopes, setDraftScopes] = useState<Record<string, string>>({});
  const [draftConf, setDraftConf] = useState<Record<string, boolean>>({});
  const [stepUpPw, setStepUpPw] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [newWorkspaceLabel, setNewWorkspaceLabel] = useState("");
  const [cloneSourceId, setCloneSourceId] = useState("");

  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptCode, setNewDeptCode] = useState("");
  const [newDesigName, setNewDesigName] = useState("");
  const [newDesigDeptId, setNewDesigDeptId] = useState("");

  const setStatusMsg = (m: { type: "ok" | "err"; text: string } | null) => {
    if (!m) return;
    if (m.type === "ok") notify.success(m.text);
    else notify.error(m.text);
  };
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    try {
      if (mode === "roles") {
        const res = await fetch("/api/roles");
        if (res.ok) {
          const data = await res.json();
          setRoles(data.roles || []);
          setPermGroups(data.permissionGroups || []);
          setRoleLogs(data.auditLogs || []);
          setRoleTemplates(data.roleTemplates || []);
        }
      } else {
        const res = await fetch("/api/departments");
        if (res.ok) {
          const data = await res.json();
          setDepartments(data.departments || []);
          setDesignations(data.designations || []);
          setOrgEmployees(data.employees || []);
          setTemplates(data.templates || []);
        }
      }
    } catch {}
  }

  useEffect(() => {
    loadAll();
  }, [mode]);

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q)
    );
  }, [roles, roleSearch]);

  function openRoleEditor(r: RoleRecord) {
    setSelectedRole(r);
    setDraftPerms(Array.isArray(r.permissions) ? r.permissions : []);
    setDraftWorkspaceLabel(r.workspace_label || "");
    setDraftScopes(r.record_scopes || {});
    setDraftConf(r.confidential_fields || {});
    setStepUpPw("");
    setStatusMsg(null);
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newRoleName.trim(),
          workspace_label: newWorkspaceLabel.trim() || undefined,
          templateCode: selectedTemplateCode || undefined,
          cloneFromRoleId: cloneSourceId || undefined,
          stepUpPassword: stepUpPw || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Failed to create role." });
        return;
      }
      setNewRoleName("");
      setNewWorkspaceLabel("");
      setSelectedTemplateCode("");
      setCloneSourceId("");
      setStepUpPw("");
      setStatusMsg({ type: "ok", text: `Custom role "${json.role?.name}" created.` });
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRolePermissions() {
    if (!selectedRole) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/roles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: selectedRole.id,
          workspace_label: selectedRole.is_system ? undefined : draftWorkspaceLabel.trim(),
          permissions: draftPerms,
          record_scopes: draftScopes,
          confidential_fields: draftConf,
          stepUpPassword: stepUpPw || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Failed to save role." });
        return;
      }
      setStatusMsg({ type: "ok", text: `Saved permissions for ${selectedRole.name}.` });
      setStepUpPw("");
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRole(r: RoleRecord) {
    if (r.is_system) return;
    if (typeof window !== "undefined" && !window.confirm(`Delete custom role "${r.name}"?`)) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/roles?id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Failed to delete role." });
        return;
      }
      if (selectedRole?.id === r.id) setSelectedRole(null);
      setStatusMsg({ type: "ok", text: `Role "${r.name}" deleted.` });
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDept(e: React.FormEvent) {
    e.preventDefault();
    if (!newDeptName.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "department",
          name: newDeptName.trim(),
          code: newDeptCode.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Failed to create department." });
        return;
      }
      setNewDeptName("");
      setNewDeptCode("");
      setStatusMsg({ type: "ok", text: `Department "${json.department?.name}" created.` });
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDesig(e: React.FormEvent) {
    e.preventDefault();
    if (!newDesigName.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "designation",
          name: newDesigName.trim(),
          department_id: newDesigDeptId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "err", text: json.error || "Failed to create designation." });
        return;
      }
      setNewDesigName("");
      setStatusMsg({ type: "ok", text: `Designation "${json.designation?.name}" created.` });
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  if (mode === "departments") {
    return (
      <div className={`border rounded-lg p-4 space-y-4 ${cardCls}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#52525B] dark:text-[#A1A1AA]" />
              <span>Departments &amp; Designations</span>
            </h3>
            <p className={`text-xs ${mutedCls}`}>
              Organizational structure is independent of security roles and permissions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreateDept} className={`p-3 rounded-md border space-y-2.5 ${subCls}`}>
            <p className="text-xs font-semibold">Add Department</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="Department name (e.g. Engineering)"
                className={`flex-1 h-8 px-2.5 rounded border text-xs ${inputCls}`}
              />
              <input
                type="text"
                value={newDeptCode}
                onChange={(e) => setNewDeptCode(e.target.value)}
                placeholder="Code (optional)"
                className={`w-full sm:w-28 h-8 px-2.5 rounded border text-xs ${inputCls}`}
              />
              <button
                type="submit"
                disabled={busy}
                className="h-8 px-3 rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
            {templates.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {templates.slice(0, 6).map((t) => (
                  <button
                    key={t.code}
                    type="button"
                    onClick={() => {
                      setNewDeptName(t.name);
                      setNewDeptCode(t.code);
                    }}
                    className={`text-[10px] px-2 py-0.5 rounded border cursor-pointer ${subCls} ${mutedCls}`}
                  >
                    + {t.name}
                  </button>
                ))}
              </div>
            )}
          </form>

          <form onSubmit={handleCreateDesig} className={`p-3 rounded-md border space-y-2.5 ${subCls}`}>
            <p className="text-xs font-semibold">Add Designation</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newDesigName}
                onChange={(e) => setNewDesigName(e.target.value)}
                placeholder="Designation (e.g. Project Engineer)"
                className={`flex-1 h-8 px-2.5 rounded border text-xs ${inputCls}`}
              />
              <select
                value={newDesigDeptId}
                onChange={(e) => setNewDesigDeptId(e.target.value)}
                className={`h-8 px-2 rounded border text-xs ${inputCls}`}
              >
                <option value="">Any Department</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="h-8 px-3 rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
          </form>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="overflow-x-auto border rounded-md border-zinc-800/70">
            <table className="w-full text-xs">
              <thead className={subCls}>
                <tr>
                  <th className="text-left p-2 font-medium">Department</th>
                  <th className="text-left p-2 font-medium">Code</th>
                  <th className="text-left p-2 font-medium">Dept Manager</th>
                  <th className="text-right p-2 font-medium">Staff</th>
                </tr>
              </thead>
              <tbody>
                {departments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className={`p-3 text-center ${mutedCls}`}>
                      No departments created yet.
                    </td>
                  </tr>
                ) : (
                  departments.map((d) => (
                    <tr key={d.id} className="border-t border-zinc-800/50">
                      <td className="p-2 font-medium">{d.name}</td>
                      <td className={`p-2 ${mutedCls}`}>{d.code}</td>
                      <td className="p-2">
                        <select
                          aria-label={`Manager for ${d.name}`}
                          value={d.manager_user_id || ""}
                          onChange={async (e) => {
                            const r = await fetch("/api/departments", {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                type: "department",
                                id: d.id,
                                manager_user_id: e.target.value || null,
                              }),
                            });
                            if (r.ok) {
                              setStatusMsg({ type: "ok", text: `Updated manager for ${d.name}.` });
                              await loadAll();
                            } else {
                              setStatusMsg({ type: "err", text: "Failed to update department manager." });
                            }
                          }}
                          className={`h-7 px-1.5 rounded border text-[11px] max-w-[160px] ${inputCls}`}
                        >
                          <option value="">Unassigned</option>
                          {orgEmployees.map((u) => (
                            <option key={u.id} value={u.id}>{u.name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 text-right tabular-nums">{d.employee_count ?? 0}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto border rounded-md border-zinc-800/70">
            <table className="w-full text-xs">
              <thead className={subCls}>
                <tr>
                  <th className="text-left p-2 font-medium">Designation</th>
                  <th className="text-left p-2 font-medium">Department</th>
                </tr>
              </thead>
              <tbody>
                {designations.length === 0 ? (
                  <tr>
                    <td colSpan={2} className={`p-3 text-center ${mutedCls}`}>
                      No designations created yet.
                    </td>
                  </tr>
                ) : (
                  designations.map((ds) => (
                    <tr key={ds.id} className="border-t border-zinc-800/50">
                      <td className="p-2 font-medium">{ds.name}</td>
                      <td className={`p-2 ${mutedCls}`}>{ds.department_name || "General"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Reporting Hierarchy & Employee Org Assignments */}
        <div className={`border rounded-md p-3 space-y-2.5 ${subCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold">Organizational Reporting Hierarchy &amp; Offboarding</h4>
              <p className={`text-[11px] ${mutedCls}`}>
                Assign departments, designations, and reporting managers (organizational structure never grants admin privileges).
              </p>
            </div>
          </div>
          <div className="overflow-x-auto border rounded-md border-zinc-800/60">
            <table className="w-full text-xs">
              <thead className={cardCls}>
                <tr>
                  <th className="text-left p-2 font-medium">Employee</th>
                  <th className="text-left p-2 font-medium">Security Role</th>
                  <th className="text-left p-2 font-medium">Department</th>
                  <th className="text-left p-2 font-medium">Designation</th>
                  <th className="text-left p-2 font-medium">Reports To</th>
                  <th className="text-right p-2 font-medium">Lifecycle</th>
                </tr>
              </thead>
              <tbody>
                {orgEmployees.map((emp) => (
                  <tr key={emp.id} className="border-t border-zinc-800/40">
                    <td className="p-2">
                      <div className="font-medium">{emp.name}</div>
                      <div className={`text-[10px] ${mutedCls}`}>{emp.email}</div>
                    </td>
                    <td className={`p-2 ${mutedCls}`}>{emp.role_name || emp.role}</td>
                    <td className="p-2">
                      <select
                        value={emp.department_id || ""}
                        onChange={async (e) => {
                          const res = await fetch("/api/users", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: emp.id, departmentId: e.target.value || null }),
                          });
                          const j = await res.json().catch(() => ({}));
                          if (res.ok) {
                            setStatusMsg({ type: "ok", text: `Department updated for ${emp.name}.` });
                            await loadAll();
                          } else {
                            setStatusMsg({ type: "err", text: j.error || "Failed to update department." });
                          }
                        }}
                        className={`h-7 px-1.5 rounded border text-[11px] max-w-[140px] ${inputCls}`}
                      >
                        <option value="">None</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={emp.designation_id || ""}
                        onChange={async (e) => {
                          const res = await fetch("/api/users", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: emp.id, designationId: e.target.value || null }),
                          });
                          const j = await res.json().catch(() => ({}));
                          if (res.ok) {
                            setStatusMsg({ type: "ok", text: `Designation updated for ${emp.name}.` });
                            await loadAll();
                          } else {
                            setStatusMsg({ type: "err", text: j.error || "Failed to update designation." });
                          }
                        }}
                        className={`h-7 px-1.5 rounded border text-[11px] max-w-[140px] ${inputCls}`}
                      >
                        <option value="">None</option>
                        {designations.map((ds) => (
                          <option key={ds.id} value={ds.id}>{ds.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        aria-label={`Reporting manager for ${emp.name}`}
                        value={emp.reporting_manager_id || ""}
                        onChange={async (e) => {
                          const res = await fetch("/api/users", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: emp.id, reportingManagerId: e.target.value || null }),
                          });
                          const j = await res.json().catch(() => ({}));
                          if (res.ok) {
                            setStatusMsg({ type: "ok", text: `Reporting manager updated for ${emp.name}.` });
                            await loadAll();
                          } else {
                            setStatusMsg({ type: "err", text: j.error || "Reporting update rejected." });
                          }
                        }}
                        className={`h-7 px-1.5 rounded border text-[11px] max-w-[150px] ${inputCls}`}
                      >
                        <option value="">Top / No Manager</option>
                        {orgEmployees
                          .filter((cand) => cand.id !== emp.id)
                          .map((cand) => (
                            <option key={cand.id} value={cand.id}>{cand.name}</option>
                          ))}
                      </select>
                    </td>
                    <td className="p-2 text-right">
                      {emp.role !== "Admin" && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (typeof window !== "undefined" && !window.confirm(`Offboard ${emp.name}? All active sessions, Passkeys, and trusted devices will be revoked.`)) {
                              return;
                            }
                            const res = await fetch("/api/users", {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: emp.id, offboard: true, offboardReason: "Offboarded from Org Hierarchy" }),
                            });
                            const j = await res.json().catch(() => ({}));
                            if (res.ok) {
                              setStatusMsg({ type: "ok", text: `${emp.name} offboarded and sessions revoked.` });
                              await loadAll();
                            } else {
                              setStatusMsg({ type: "err", text: j.error || "Offboarding failed." });
                            }
                          }}
                          className="h-7 px-2 rounded border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 text-[11px] cursor-pointer"
                        >
                          Offboard
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`border rounded-lg p-4 space-y-4 ${cardCls}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#52525B] dark:text-[#A1A1AA]" />
            <span>Roles &amp; Granular Permissions</span>
          </h3>
          <p className={`text-xs ${mutedCls}`}>
            Manage canonical and custom roles, module permissions, record scopes, and confidential fields.
          </p>
        </div>
        <div className="relative w-full sm:w-56">
          <Search className={`w-3.5 h-3.5 absolute left-2.5 top-2.5 ${mutedCls}`} />
          <input
            type="text"
            value={roleSearch}
            onChange={(e) => setRoleSearch(e.target.value)}
            placeholder="Search roles..."
            className={`w-full h-8 pl-8 pr-2.5 rounded border text-xs ${inputCls}`}
          />
        </div>
      </div>

      {/* Create / Clone / Template Custom Role */}
      <form onSubmit={handleCreateRole} className={`p-3 rounded-md border space-y-2 ${subCls}`}>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={newRoleName}
            onChange={(e) => setNewRoleName(e.target.value)}
            placeholder="New custom role name (e.g. Project Manager)"
            className={`flex-1 h-8 px-2.5 rounded border text-xs ${inputCls}`}
          />
          <input
            type="text"
            value={newWorkspaceLabel}
            onChange={(e) => setNewWorkspaceLabel(e.target.value)}
            placeholder="Workspace label (e.g. aProjects)"
            className={`w-full sm:w-44 h-8 px-2.5 rounded border text-xs ${inputCls}`}
          />
          <select
            value={selectedTemplateCode ? `tpl:${selectedTemplateCode}` : cloneSourceId ? `role:${cloneSourceId}` : ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("tpl:")) {
                const code = v.slice(4);
                const tpl = roleTemplates.find((t) => t.code === code);
                setSelectedTemplateCode(code);
                setCloneSourceId("");
                if (tpl) {
                  if (!newRoleName.trim()) setNewRoleName(tpl.name);
                  setNewWorkspaceLabel(tpl.workspaceLabel);
                }
              } else if (v.startsWith("role:")) {
                setCloneSourceId(v.slice(5));
                setSelectedTemplateCode("");
              } else {
                setCloneSourceId("");
                setSelectedTemplateCode("");
              }
            }}
            className={`h-8 px-2 rounded border text-xs ${inputCls}`}
          >
            <option value="">Start Least-Privilege (Empty)</option>
            {roles.map((r) => (
              <option key={r.id} value={`role:${r.id}`}>
                Clone: {r.name}
              </option>
            ))}
            {roleTemplates.length > 0 && (
              <optgroup label="Industry Role Templates (Activate on Demand)">
                {roleTemplates.map((t) => (
                  <option key={t.code} value={`tpl:${t.code}`}>
                    Template [{t.category}]: {t.name} ({t.workspaceLabel})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button
            type="submit"
            disabled={busy || !newRoleName.trim()}
            className="h-8 px-3 rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {cloneSourceId ? <Copy className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{selectedTemplateCode ? "Activate Template" : cloneSourceId ? "Clone Role" : "Create Role"}</span>
          </button>
        </div>

        {roleTemplates.length > 0 && (
          <div className="flex items-center justify-between text-[11px]">
            <span className={mutedCls}>
              {roleTemplates.length} reusable industrial templates ready (not auto-activated until chosen).
            </span>
            <button
              type="button"
              onClick={() => setShowTemplatesCatalog((v) => !v)}
              className="underline font-medium cursor-pointer"
            >
              {showTemplatesCatalog ? "Hide Template Catalog" : "Browse Role Templates"}
            </button>
          </div>
        )}

        {showTemplatesCatalog && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 max-h-56 overflow-y-auto">
            {roleTemplates.map((t) => (
              <button
                key={t.code}
                type="button"
                onClick={() => {
                  setSelectedTemplateCode(t.code);
                  setCloneSourceId("");
                  setNewRoleName(t.name);
                  setNewWorkspaceLabel(t.workspaceLabel);
                }}
                className={`text-left p-2 rounded border transition-colors cursor-pointer ${
                  selectedTemplateCode === t.code ? "border-[#080808] dark:border-[#FFFFFF]" : ""
                } ${cardCls}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold truncate">{t.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">
                    {t.workspaceLabel}
                  </span>
                </div>
                <p className={`text-[10px] mt-0.5 line-clamp-2 ${mutedCls}`}>
                  {t.category} · {t.permissions.length} perms
                </p>
              </button>
            ))}
          </div>
        )}
      </form>

      {/* Roles Table */}
      <div className="overflow-x-auto border rounded-md border-zinc-800/70">
        <table className="w-full text-xs">
          <thead className={subCls}>
            <tr>
              <th className="text-left p-2 font-medium">Role</th>
              <th className="text-left p-2 font-medium">Type</th>
              <th className="text-right p-2 font-medium">Permissions</th>
              <th className="text-right p-2 font-medium">Users</th>
              <th className="text-right p-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRoles.map((r) => (
              <tr key={r.id} className="border-t border-zinc-800/50">
                <td className="p-2">
                  <div className="font-semibold">{r.name}</div>
                  <div className={`text-[11px] ${mutedCls}`}>
                    {r.slug}
                    {r.workspace_label ? ` · ${r.workspace_label}` : ""}
                  </div>
                </td>
                <td className="p-2">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${r.is_system ? "bg-[#EDEDF0] dark:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7]" : "bg-zinc-700/40 text-zinc-300"}`}>
                    {r.is_system ? "System" : "Custom"}
                  </span>
                </td>
                <td className="p-2 text-right tabular-nums">
                  {r.slug === "Admin" ? "All" : (r.permissions || []).length}
                </td>
                <td className="p-2 text-right tabular-nums">{r.assigned_users_count ?? 0}</td>
                <td className="p-2 text-right space-x-1.5">
                  <button
                    type="button"
                    onClick={() => openRoleEditor(r)}
                    className="px-2 py-1 rounded border border-zinc-700 hover:border-amber-500 text-[11px] cursor-pointer"
                  >
                    Configure
                  </button>
                  {!r.is_system && (
                    <button
                      type="button"
                      onClick={() => handleDeleteRole(r)}
                      className="p-1 rounded border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      title="Delete custom role"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Role Permission Matrix & Scope Editor */}
      {selectedRole && (
        <div className={`p-3.5 rounded-md border space-y-3 ${subCls}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold">
                Editing: {selectedRole.name} ({draftPerms.length} permissions selected)
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRole(null)}
              className={`text-xs ${mutedCls} hover:underline cursor-pointer`}
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            {!selectedRole.is_system && (
              <label className="text-[11px] space-y-1">
                <span className={mutedCls}>WORKSPACE LABEL</span>
                <input
                  type="text"
                  value={draftWorkspaceLabel}
                  onChange={(e) => setDraftWorkspaceLabel(e.target.value)}
                  placeholder="e.g. aProjects"
                  className={`w-full h-8 px-2 rounded border text-xs ${inputCls}`}
                />
              </label>
            )}
            {(["quotations", "purchase_orders", "finance"] as const).map((mod) => (
              <label key={mod} className="text-[11px] space-y-1">
                <span className={mutedCls}>{mod.replace("_", " ").toUpperCase()} Scope</span>
                <select
                  value={draftScopes[mod] || "company"}
                  onChange={(e) => setDraftScopes({ ...draftScopes, [mod]: e.target.value })}
                  className={`w-full h-8 px-2 rounded border text-xs ${inputCls}`}
                >
                  <option value="own">Own Records</option>
                  <option value="assigned">Assigned Records</option>
                  <option value="department">Department Records</option>
                  <option value="company">Company-Wide</option>
                </select>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            {[
              { k: "hide_manufacturing_cost", l: "Hide Manufacturing Costs" },
              { k: "hide_profit_margins", l: "Hide Profit Margins" },
              { k: "hide_vendor_bank", l: "Hide Vendor Bank Details" },
            ].map((cf) => (
              <label key={cf.k} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draftConf[cf.k])}
                  onChange={(e) => setDraftConf({ ...draftConf, [cf.k]: e.target.checked })}
                />
                <span>{cf.l}</span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
            {permGroups.map((g) => (
              <div key={g.category} className={`p-2.5 rounded border ${cardCls}`}>
                <p className="text-[11px] font-semibold mb-1.5 text-[#52525B] dark:text-[#A1A1AA]">{g.category}</p>
                <div className="space-y-1">
                  {g.items.map((item) => {
                    const checked = draftPerms.includes(item.key);
                    return (
                      <label key={item.key} className="flex items-start gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setDraftPerms((prev) =>
                              prev.includes(item.key) ? prev.filter((x) => x !== item.key) : [...prev, item.key]
                            )
                          }
                        />
                        <span>{item.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-zinc-800/60">
            <div className="flex items-center gap-2">
              <Lock className={`w-3.5 h-3.5 ${mutedCls}`} />
              <input
                type="password"
                value={stepUpPw}
                onChange={(e) => setStepUpPw(e.target.value)}
                placeholder="Admin password (required for privileged perms)"
                className={`h-8 px-2.5 rounded border text-xs w-64 ${inputCls}`}
              />
            </div>
            <button
              type="button"
              disabled={busy || selectedRole.slug === "Admin"}
              onClick={handleSaveRolePermissions}
              className="h-8 px-3.5 rounded border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Review &amp; Save Role</span>
            </button>
          </div>
        </div>
      )}

      {roleLogs.length > 0 && (
        <div className="text-[11px] space-y-1">
          <div className={`font-semibold flex items-center gap-1.5 ${mutedCls}`}>
            <History className="w-3.5 h-3.5" />
            <span>Recent Role Audit History</span>
          </div>
          {roleLogs.slice(0, 4).map((l: any) => (
            <div key={l.id} className={`flex justify-between gap-2 ${mutedCls}`}>
              <span>{l.action} — {l.role_slug} ({l.actor_email})</span>
              <span>{String(l.created_at || "").slice(0, 10)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
