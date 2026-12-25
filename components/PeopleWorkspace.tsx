"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Laptop,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
  Video,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import { unlockCallAudio } from "../lib/call-sounds";
import GoogleMeetOnboardingModal from "./GoogleMeetOnboardingModal";
import ContextualReportMenu from "./ContextualReportMenu";

interface PeopleWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

function getTabHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

export default function PeopleWorkspace({ theme, currentUser }: PeopleWorkspaceProps) {
  const isDark = theme === "dark";
  const isAdmin = isCanonicalAdminSubject(currentUser);
  const canApproveLeave = isAdmin || hasPermission(currentUser, "people.leave_approve");
  const canManageEmp =
    isAdmin ||
    hasPermission(currentUser, "employees.manage") ||
    hasPermission(currentUser, "hr.employees_view") ||
    hasPermission(currentUser, "hr.employees_manage");
  const canWriteEmp = isAdmin || hasPermission(currentUser, "employees.manage") || hasPermission(currentUser, "hr.employees_manage");
  const canPayrollPrep = isAdmin || hasPermission(currentUser, "hr.payroll_prepare");
  const canPayrollApprove = isAdmin || hasPermission(currentUser, "hr.payroll_approve") || hasPermission(currentUser, "finance.payments");
  const canRecruit = isAdmin || hasPermission(currentUser, "hr.recruitment_manage") || canWriteEmp;
  const canOffboard = isAdmin || hasPermission(currentUser, "hr.offboarding_manage") || canWriteEmp;
  const canDelegate = isAdmin || hasPermission(currentUser, "delegation.manage") || canApproveLeave || hasPermission(currentUser, "expenses.approve");
  const canManageHolidays = isAdmin || hasPermission(currentUser, "hr.attendance_manage") || canWriteEmp;

  const [tab, setTab] = useState<
    "workspace" | "attendance" | "payroll" | "employees_master" | "recruitment" | "leave" | "assets" | "holidays" | "directory" | "handover" | "delegations"
  >("workspace");
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<any[]>([]);
  const [masterEmployees, setMasterEmployees] = useState<any[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any[]>([]);
  const [attData, setAttData] = useState<any>({ records: [], regularizations: [], leaveBalances: [], holidays: [] });
  const [payrollData, setPayrollData] = useState<any>({ structures: [], runs: [], entries: [], accounts: [] });
  const [candidates, setCandidates] = useState<any[]>([]);
  const [offboardings, setOffboardings] = useState<any[]>([]);
  const [delegationsData, setDelegationsData] = useState<any>({ myDelegations: [], receivedDelegations: [], actingManagers: [] });
  const [accessRequests, setAccessRequests] = useState<any[]>([]);

  const [attWorkMode, setAttWorkMode] = useState<"Office" | "Factory" | "Site Visit" | "Remote">("Office");
  const [regForm, setRegForm] = useState({ workDate: "", requestedMode: "Site Visit", reason: "" });
  const [newEmpForm, setNewEmpForm] = useState({
    full_name: "", work_email: "", mobile: "", department: "Production", designation: "",
    employment_type: "Permanent", proposeErpLogin: false, proposed_role_id: "role_staff",
  });
  const [salForm, setSalForm] = useState({
    employeeProfileId: "", basicPay: "25000", hra: "10000", conveyance: "1600", specialAllowance: "3400",
    pfRatePct: "0", esicRatePct: "0", ptAmount: "200", tdsAmount: "0", statutoryValidatedByCa: false,
  });
  const [payMonth, setPayMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [payRefByRun, setPayRefByRun] = useState<Record<string, { ref: string; accId: string }>>({});
  const [candForm, setCandForm] = useState({ fullName: "", email: "", phone: "", offerSalary: "", expectedJoiningDate: "" });
  const [delForm, setDelForm] = useState({ delegateUserId: "", approvalKind: "leave_request", maxMonetaryLimit: "", expiresAt: "", reason: "" });
  const [tempReqForm, setTempReqForm] = useState({ justification: "", durationDays: "7", perm: "projects.view" });
  const [offForm, setOffForm] = useState({ employeeProfileId: "", lastWorkingDate: new Date().toISOString().slice(0, 10), handoverToUserId: "", exitReason: "" });

  const [workspaceData, setWorkspaceData] = useState<any | null>(null);
  const [wsLoading, setWsLoading] = useState(true);
  const [selectedEmpUserId, setSelectedEmpUserId] = useState<string>(currentUser.id);
  const [workUpdateForm, setWorkUpdateForm] = useState({ summary: "", hoursSpent: "2", blockers: "", nextPlan: "", taskId: "", projectId: "" });
  const [savingUpdate, setSavingUpdate] = useState(false);

  const [leaveForm, setLeaveForm] = useState({ leaveType: "Casual", startDate: "", endDate: "", reason: "" });
  const [assetForm, setAssetForm] = useState({ assetTag: "", assetName: "", category: "IT / Laptop", assignedToUserId: "" });
  const [handoverForm, setHandoverForm] = useState({ fromUserId: "", toUserId: "" });
  const [weeklyOffs, setWeeklyOffs] = useState<number[]>([0]);
  const [holidayForm, setHolidayForm] = useState({
    holidayDate: "",
    name: "",
    holidayType: "Company Holiday",
    isWorkingException: false,
    notes: "",
  });
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [empEditForm, setEmpEditForm] = useState<{ department: string; designation: string; reportingManagerId: string; employmentStatus: string }>({
    department: "", designation: "", reportingManagerId: "", employmentStatus: "Active",
  });
  const [departmentsList, setDepartmentsList] = useState<any[]>([]);
  const [actingForm, setActingForm] = useState({ departmentId: "", actingManagerUserId: "", actingUntil: "", reason: "" });
  const [directoryMeetOnbOpen, setDirectoryMeetOnbOpen] = useState(false);
  const [directoryMeetErr, setDirectoryMeetErr] = useState<string | null>(null);
  const [callingEmpId, setCallingEmpId] = useState<string>("");

  async function handleCallEmployee(emp: any, callMode: "audio" | "video") {
    if (!emp?.id || callingEmpId) return;
    setCallingEmpId(emp.id);
    void unlockCallAudio();
    try {
      const res = await fetch("/api/connect/calls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callMode,
          participantUserIds: [emp.id],
          title: `${callMode === "audio" ? "Audio Call" : "Video Call"} with ${emp.name}`,
          idempotencyKey: `dir_call_${currentUser.id}_${emp.id}_${callMode}_${Math.floor(Date.now() / 5000)}`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          json.code === "GOOGLE_EMPLOYEE_NOT_CONNECTED" ||
          json.code === "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
        ) {
          setDirectoryMeetErr(json.error || null);
          setDirectoryMeetOnbOpen(true);
          return;
        }
        toast.error(json.error || "Unable to start call.");
        return;
      }
      window.dispatchEvent(new Event("aven:calls-refresh"));
      toast.success(`Calling ${emp.name} via Google Meet (${callMode}).`);
    } finally {
      setCallingEmpId("");
    }
  }

  const loadWorkspace = useCallback(async (uid?: string) => {
    setWsLoading(true);
    try {
      const targetUid = uid || selectedEmpUserId || currentUser.id;
      const qs = targetUid !== currentUser.id ? `?employeeUserId=${encodeURIComponent(targetUid)}` : "";
      const res = await fetch(`/api/people/workspace${qs}`, { cache: "no-store", headers: getTabHeaders() });
      if (res.ok) {
        setWorkspaceData(await res.json());
      }
    } finally {
      setWsLoading(false);
    }
  }, [currentUser.id, selectedEmpUserId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const hdrs = getTabHeaders();
      const [pRes, aRes, payRes, dRes, arRes, deptRes] = await Promise.all([
        fetch("/api/people", { cache: "no-store", headers: hdrs }),
        fetch("/api/hr/attendance", { cache: "no-store", headers: hdrs }).catch(() => null),
        fetch("/api/hr/payroll", { cache: "no-store", headers: hdrs }).catch(() => null),
        fetch("/api/delegations", { cache: "no-store", headers: hdrs }).catch(() => null),
        fetch("/api/access-requests", { cache: "no-store", headers: hdrs }).catch(() => null),
        fetch("/api/departments", { cache: "no-store", headers: hdrs }).catch(() => null),
      ]);
      if (pRes.ok) {
        const d = await pRes.json();
        setEmployees(d.employees || []);
        setLeaveRequests(d.leaveRequests || []);
        setAssets(d.assets || []);
        setHolidays(d.holidays || []);
        if (Array.isArray(d.weeklyOffs)) setWeeklyOffs(d.weeklyOffs);
      }
      if (aRes?.ok) setAttData(await aRes.json());
      if (payRes?.ok) setPayrollData(await payRes.json());
      if (dRes?.ok) setDelegationsData(await dRes.json());
      if (arRes?.ok) {
        const ard = await arRes.json();
        setAccessRequests(ard.requests || []);
      }
      if (deptRes?.ok) {
        const dd = await deptRes.json();
        setDepartmentsList(dd.departments || []);
      }
      if (canManageEmp) {
        const eRes = await fetch("/api/employees", { cache: "no-store", headers: hdrs }).catch(() => null);
        if (eRes?.ok) setMasterEmployees((await eRes.json()).employees || []);
      }
      if (canRecruit) {
        const rRes = await fetch("/api/hr/recruitment", { cache: "no-store", headers: hdrs }).catch(() => null);
        if (rRes?.ok) setCandidates((await rRes.json()).candidates || []);
      }
      if (canOffboard) {
        const oRes = await fetch("/api/hr/offboarding", { cache: "no-store", headers: hdrs }).catch(() => null);
        if (oRes?.ok) setOffboardings((await oRes.json()).offboardings || []);
      }
    } finally {
      setLoading(false);
    }
  }, [canManageEmp, canRecruit, canOffboard]);

  useEffect(() => {
    void loadData();
    void loadWorkspace();
  }, [loadData, loadWorkspace]);

  const surfaceCls = `rounded-[8px] border p-3 ${
    isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] shadow-[0_1px_2px_rgba(23,27,32,0.04)]"
  }`;
  const subBoxCls = `p-2.5 rounded-[6px] border ${
    isDark ? "border-[#373F48] bg-[#232A31]" : "border-[#AAB1BA] bg-[#F4F6F8]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[6px] text-[12px] border outline-none ${
    isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]"
  }`;

  const wsTasks = workspaceData?.tasks || { today: [], upcoming: [], overdue: [], completedRecent: [] };
  const acc = workspaceData?.accountability || { assignedCount: 0, openCount: 0, completedCount: 0, onTimeCompletedCount: 0, overdueCount: 0, hoursLoggedLast30d: 0 };

  return (
    <div className="p-2.5 sm:p-4 max-w-7xl mx-auto space-y-2.5">
      <div className={`${surfaceCls} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 space-y-0`}>
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aPeople — My Workspace, Employee 360, Leave &amp; Assets
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Daily work updates, assigned tasks &amp; projects, approvals, expenses, company assets, leave requests, and safe handovers.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <ContextualReportMenu
            reportType={tab === "payroll" ? "payroll_register" : tab === "attendance" ? "attendance_register" : "employee_register"}
            isDark={isDark}
            testId="apeople-report-menu"
            label="People & HR report actions"
          />
          {canManageEmp && employees.length > 0 && tab === "workspace" && (
            <select
              aria-label="Inspect Employee 360"
              value={selectedEmpUserId}
              onChange={(e) => {
                setSelectedEmpUserId(e.target.value);
                void loadWorkspace(e.target.value);
              }}
              className={inputCls}
            >
              <option value={currentUser.id}>My Workspace ({currentUser.name})</option>
              {employees
                .filter((e) => e.id !== currentUser.id)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    Employee 360: {e.name} ({e.department || e.role})
                  </option>
                ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              void loadData();
              void loadWorkspace();
            }}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 h-8 px-3 rounded-[8px] border text-[12px] font-medium cursor-pointer ${
              isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || wsLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {(
          [
            { id: "workspace", label: selectedEmpUserId === currentUser.id ? "My Workspace" : "Employee 360" },
            { id: "attendance", label: "Attendance" },
            { id: "payroll", label: canPayrollPrep || canPayrollApprove ? "Payroll" : "My Payslips" },
            ...(canManageEmp ? [{ id: "employees_master", label: `Employee Master (${masterEmployees.length || employees.length})` }] : []),
            ...(canRecruit ? [{ id: "recruitment", label: `Recruitment (${candidates.length})` }] : []),
            { id: "leave", label: `Leave (${leaveRequests.length})` },
            { id: "assets", label: `Assets (${assets.length})` },
            { id: "holidays", label: "Holidays" },
            { id: "directory", label: `Directory (${employees.length})` },
            { id: "delegations", label: "Delegation & Access" },
            ...(canOffboard ? [{ id: "handover", label: "Offboarding" }] : []),
          ] as Array<{ id: any; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border cursor-pointer ${
              tab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "attendance" ? (
        <div className="space-y-4">
          <div className={surfaceCls}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[13.5px] flex items-center gap-2"><Clock className="w-4 h-4" /> Daily Attendance Check-In / Out &amp; Mode</div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={attWorkMode} onChange={(e) => setAttWorkMode(e.target.value as any)} className={inputCls}>
                  <option value="Office">Office</option>
                  <option value="Factory">Factory</option>
                  <option value="Site Visit">Site Visit</option>
                  <option value="Remote">Remote</option>
                </select>
                <button type="button" onClick={async () => {
                  const r = await fetch("/api/hr/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check_in", workMode: attWorkMode }) });
                  const d = await r.json().catch(() => ({}));
                  if (r.ok) { toast.success("Checked in."); void loadData(); } else toast.error(d.error || "Check-in failed.");
                }} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                  Check In
                </button>
                <button type="button" onClick={async () => {
                  const r = await fetch("/api/hr/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check_out" }) });
                  const d = await r.json().catch(() => ({}));
                  if (r.ok) { toast.success("Checked out."); void loadData(); } else toast.error(d.error || "Check-out failed.");
                }} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium border cursor-pointer ${isDark ? "border-white/20" : "border-black/20"}`}>
                  Check Out
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2">
              {(attData.records || []).slice(0, 14).map((rec: any) => (
                <div key={rec.id} className={subBoxCls + " flex items-center justify-between text-[12px]"}>
                  <div>
                    <div className="font-medium">{rec.full_name || currentUser.name} · {String(rec.work_date || "").slice(0, 10)}</div>
                    <div className="text-[11px] opacity-65">{rec.work_mode} · {rec.status} · {Number(rec.hours_worked || 0)}h</div>
                  </div>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-black/5 dark:bg-white/10">{rec.source || "Self"}</span>
                </div>
              ))}
            </div>
          </div>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const r = await fetch("/api/hr/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "request_regularization", ...regForm }) });
            const d = await r.json().catch(() => ({}));
            if (r.ok) { toast.success("Regularization submitted."); setRegForm({ workDate: "", requestedMode: "Site Visit", reason: "" }); void loadData(); } else toast.error(d.error || "Failed.");
          }} className={surfaceCls}>
            <div className="font-semibold text-[13px]">Request Attendance Regularization</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input type="date" required value={regForm.workDate} onChange={(e) => setRegForm({ ...regForm, workDate: e.target.value })} className={inputCls} />
              <select value={regForm.requestedMode} onChange={(e) => setRegForm({ ...regForm, requestedMode: e.target.value })} className={inputCls}>
                <option value="Site Visit">Site Visit</option>
                <option value="Office">Office</option>
                <option value="Factory">Factory</option>
                <option value="Remote">Remote</option>
              </select>
              <input required placeholder="Reason (missed punch / site work)" value={regForm.reason} onChange={(e) => setRegForm({ ...regForm, reason: e.target.value })} className={inputCls} />
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Submit</button>
            </div>
            {(attData.regularizations || []).filter((x: any) => x.status === "Pending").map((reg: any) => (
              <div key={reg.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                <div>{reg.full_name || "Employee"} · {String(reg.work_date || "").slice(0, 10)} ({reg.requested_mode}) — {reg.reason}</div>
                {(canApproveLeave || canManageEmp) && reg.user_id !== currentUser.id && (
                  <div className="flex gap-1.5">
                    <button type="button" onClick={async () => { await fetch("/api/hr/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decide_regularization", id: reg.id, decision: "approve" }) }); void loadData(); }} className="h-7 px-2.5 rounded bg-emerald-600 text-white text-[11px] cursor-pointer">Approve</button>
                    <button type="button" onClick={async () => { await fetch("/api/hr/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decide_regularization", id: reg.id, decision: "reject" }) }); void loadData(); }} className="h-7 px-2.5 rounded bg-rose-600 text-white text-[11px] cursor-pointer">Reject</button>
                  </div>
                )}
              </div>
            ))}
          </form>
        </div>
      ) : tab === "payroll" ? (
        <div className="space-y-4">
          {canPayrollPrep && (
            <form onSubmit={async (e) => {
              e.preventDefault();
              const r = await fetch("/api/hr/payroll", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "upsert_salary_structure",
                  employeeProfileId: salForm.employeeProfileId,
                  basicPay: Number(salForm.basicPay), hra: Number(salForm.hra), conveyance: Number(salForm.conveyance),
                  specialAllowance: Number(salForm.specialAllowance), pfRatePct: Number(salForm.pfRatePct),
                  esicRatePct: Number(salForm.esicRatePct), ptAmount: Number(salForm.ptAmount), tdsAmount: Number(salForm.tdsAmount),
                  statutoryValidatedByCa: salForm.statutoryValidatedByCa,
                }),
              });
              const d = await r.json().catch(() => ({}));
              if (r.ok) { toast.success("Salary structure saved."); void loadData(); } else toast.error(d.error || "Failed.");
            }} className={surfaceCls}>
              <div className="font-semibold text-[13.5px]">Salary Structure (Configurable Rates · CA Validated Statutory)</div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <select required value={salForm.employeeProfileId} onChange={(e) => setSalForm({ ...salForm, employeeProfileId: e.target.value })} className={inputCls + " col-span-2 sm:col-span-1"}>
                  <option value="">Select Employee...</option>
                  {(masterEmployees.length ? masterEmployees : employees).map((e: any) => <option key={e.employee_profile_id || e.id} value={e.employee_profile_id || e.id}>{e.full_name || e.name} ({e.employee_id || "-"})</option>)}
                </select>
                <input type="number" placeholder="Basic" value={salForm.basicPay} onChange={(e) => setSalForm({ ...salForm, basicPay: e.target.value })} className={inputCls} />
                <input type="number" placeholder="HRA" value={salForm.hra} onChange={(e) => setSalForm({ ...salForm, hra: e.target.value })} className={inputCls} />
                <input type="number" placeholder="Special Allow." value={salForm.specialAllowance} onChange={(e) => setSalForm({ ...salForm, specialAllowance: e.target.value })} className={inputCls} />
                <input type="number" step="0.01" placeholder="PF %" value={salForm.pfRatePct} onChange={(e) => setSalForm({ ...salForm, pfRatePct: e.target.value })} className={inputCls} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <label className="flex items-center gap-2"><input type="checkbox" checked={salForm.statutoryValidatedByCa} onChange={(e) => setSalForm({ ...salForm, statutoryValidatedByCa: e.target.checked })} /> Statutory rates reviewed/validated by CA</label>
                <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Save Structure</button>
              </div>
            </form>
          )}
          {(canPayrollPrep || canPayrollApprove) && (
            <div className={surfaceCls}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[13.5px]">Monthly Payroll Runs</div>
                {canPayrollPrep && (
                  <div className="flex items-center gap-2">
                    <input type="month" value={payMonth} onChange={(e) => setPayMonth(e.target.value)} className={inputCls} />
                    <button type="button" onClick={async () => {
                      const r = await fetch("/api/hr/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prepare_run", payMonth }) });
                      const d = await r.json().catch(() => ({}));
                      if (r.ok) { toast.success(`Payroll run ${d.run?.run_no} prepared.`); void loadData(); } else toast.error(d.error || "Prepare failed.");
                    }} className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Prepare Run</button>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                {(payrollData.runs || []).map((run: any) => {
                  const pr = payRefByRun[run.id] || { ref: "", accId: payrollData.accounts?.[0]?.id || "acc_bank_main" };
                  return (
                    <div key={run.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                      <div>
                        <strong>{run.run_no}</strong> · {run.pay_month} · Gross ₹{Number(run.total_gross || 0).toLocaleString("en-IN")} · Net ₹{Number(run.total_net || 0).toLocaleString("en-IN")} · <span className="font-semibold">{run.status}</span>
                        {run.payment_ref ? ` · UTR: ${run.payment_ref}` : ""}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {run.status === "Draft" && canPayrollPrep && (
                          <button type="button" onClick={async () => { await fetch("/api/hr/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "submit_run", runId: run.id }) }); void loadData(); }} className="h-7 px-2.5 rounded border border-current text-[11px] cursor-pointer">Submit for Approval</button>
                        )}
                        {(run.status === "Draft" || run.status === "Pending Approval") && canPayrollApprove && (
                          <button type="button" onClick={async () => { const r = await fetch("/api/hr/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve_run", runId: run.id }) }); const d = await r.json().catch(() => ({})); if (r.ok) void loadData(); else toast.error(d.error || "Cannot approve"); }} className="h-7 px-2.5 rounded bg-emerald-600 text-white text-[11px] cursor-pointer">Approve</button>
                        )}
                        {run.status === "Approved" && canPayrollApprove && (
                          <>
                            <input placeholder="Bank UTR / Ref" value={pr.ref} onChange={(e) => setPayRefByRun({ ...payRefByRun, [run.id]: { ...pr, ref: e.target.value } })} className={inputCls + " h-7 w-32"} />
                            <button type="button" onClick={async () => { const r = await fetch("/api/hr/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "mark_paid", runId: run.id, paymentRef: pr.ref, paidAccountId: pr.accId }) }); const d = await r.json().catch(() => ({})); if (r.ok) { toast.success("Payroll marked Paid & Journal posted."); void loadData(); } else toast.error(d.error || "Payout failed"); }} className="h-7 px-2.5 rounded bg-blue-600 text-white text-[11px] cursor-pointer">Mark Paid</button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className={surfaceCls}>
            <div className="font-semibold text-[13.5px]">Payslips ({(payrollData.entries || []).length})</div>
            <div className="space-y-1.5">
              {(payrollData.entries || []).map((pe: any) => (
                <div key={pe.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                  <div><strong>{pe.employee_name}</strong> ({pe.emp_code || "-"}) · {pe.pay_month} · Net ₹{Number(pe.net_payable || 0).toLocaleString("en-IN")} · {pe.payment_status}</div>
                  <a href={`/api/hr/payroll?payslipEntryId=${encodeURIComponent(pe.id)}`} target="_blank" rel="noreferrer" className="h-7 px-2.5 rounded border border-current text-[11px] inline-flex items-center">Download PDF</a>
                </div>
              ))}
              {(payrollData.entries || []).length === 0 && <div className="text-[12px] opacity-60">No finalized payslips available yet.</div>}
            </div>
          </div>
        </div>
      ) : tab === "employees_master" ? (
        <div className="space-y-4">
          {canWriteEmp && (
            <form onSubmit={async (e) => {
              e.preventDefault();
              const r = await fetch("/api/employees", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newEmpForm) });
              const d = await r.json().catch(() => ({}));
              if (r.ok) { toast.success(`Employee ${d.employee_id} created (${d.erp_access_status}).`); setNewEmpForm({ full_name: "", work_email: "", mobile: "", department: "Production", designation: "", employment_type: "Permanent", proposeErpLogin: false, proposed_role_id: "role_staff" }); void loadData(); } else toast.error(d.error || "Failed.");
            }} className={surfaceCls}>
              <div className="font-semibold text-[13.5px]">Add Employee (ERP User Proposal OR Non-ERP Factory/Field Worker)</div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input required placeholder="Full Name" value={newEmpForm.full_name} onChange={(e) => setNewEmpForm({ ...newEmpForm, full_name: e.target.value })} className={inputCls} />
                <input placeholder="Work Email (optional for workers)" value={newEmpForm.work_email} onChange={(e) => setNewEmpForm({ ...newEmpForm, work_email: e.target.value })} className={inputCls} />
                <input placeholder="Mobile" value={newEmpForm.mobile} onChange={(e) => setNewEmpForm({ ...newEmpForm, mobile: e.target.value })} className={inputCls} />
                <select value={newEmpForm.employment_type} onChange={(e) => setNewEmpForm({ ...newEmpForm, employment_type: e.target.value })} className={inputCls}>
                  <option value="Permanent">Permanent</option>
                  <option value="Contract">Contract</option>
                  <option value="Trainee">Trainee</option>
                  <option value="Factory Worker">Factory Worker</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={newEmpForm.proposeErpLogin} onChange={(e) => setNewEmpForm({ ...newEmpForm, proposeErpLogin: e.target.checked })} />
                  Propose ERP Login Activation (queues to Administrator Approval; leave unchecked for Non-ERP Factory/Field staff)
                </label>
                <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Create Employee Record</button>
              </div>
            </form>
          )}
          <div className={surfaceCls}>
            <div className="font-semibold text-[13.5px]">Authoritative Employee Master ({masterEmployees.length})</div>
            <div className="space-y-1.5">
              {masterEmployees.map((emp: any) => (
                <div key={emp.id} className={subBoxCls + " space-y-2 text-[12px]"}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{emp.full_name}</strong> ({emp.employee_id}) · {emp.department_name || emp.department || "General"} · {emp.employment_type || "Permanent"}
                      <div className="text-[11px] opacity-65">Login: {emp.has_erp_login ? emp.erp_access_status : "Non-ERP Worker"} {emp.work_email ? `· ${emp.work_email}` : ""}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] px-2 py-0.5 rounded bg-black/5 dark:bg-white/10">{emp.employment_status}</span>
                      {canWriteEmp && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editingEmpId === emp.id) {
                              setEditingEmpId(null);
                            } else {
                              setEditingEmpId(emp.id);
                              setEmpEditForm({
                                department: emp.department || "",
                                designation: emp.designation || "",
                                reportingManagerId: emp.reporting_manager_employee_id || "",
                                employmentStatus: emp.employment_status || "Active",
                              });
                            }
                          }}
                          className="h-7 px-2 rounded border border-current/20 text-[11px] cursor-pointer"
                        >
                          {editingEmpId === emp.id ? "Close" : "Edit Org / Status"}
                        </button>
                      )}
                    </div>
                  </div>
                  {canWriteEmp && editingEmpId === emp.id && (
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5 pt-1 border-t border-current/10">
                      <input placeholder="Department" value={empEditForm.department} onChange={(e) => setEmpEditForm((f) => ({ ...f, department: e.target.value }))} className={inputCls} />
                      <input placeholder="Designation" value={empEditForm.designation} onChange={(e) => setEmpEditForm((f) => ({ ...f, designation: e.target.value }))} className={inputCls} />
                      <select value={empEditForm.reportingManagerId} onChange={(e) => setEmpEditForm((f) => ({ ...f, reportingManagerId: e.target.value }))} className={inputCls}>
                        <option value="">Reporting Manager...</option>
                        {masterEmployees.filter((m: any) => m.id !== emp.id).map((m: any) => (
                          <option key={m.id} value={m.id}>{m.full_name} ({m.employee_id})</option>
                        ))}
                      </select>
                      <select value={empEditForm.employmentStatus} onChange={(e) => setEmpEditForm((f) => ({ ...f, employmentStatus: e.target.value }))} className={inputCls}>
                        {["Active", "Probation", "Notice Period", "Inactive"].map((st) => <option key={st} value={st}>{st}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          const mgr = masterEmployees.find((m: any) => m.id === empEditForm.reportingManagerId);
                          const r = await fetch("/api/employees", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json", ...getTabHeaders() },
                            body: JSON.stringify({
                              id: emp.id,
                              department: empEditForm.department,
                              designation: empEditForm.designation,
                              reporting_manager_employee_id: empEditForm.reportingManagerId || null,
                              reporting_manager_id: mgr?.user_id || null,
                              reporting_manager: mgr?.full_name || null,
                              employment_status: empEditForm.employmentStatus,
                            }),
                          });
                          const d = await r.json().catch(() => ({}));
                          if (r.ok) {
                            toast.success("Employee org details updated.");
                            setEditingEmpId(null);
                            void loadData();
                          } else {
                            toast.error(d.error || "Update failed.");
                          }
                        }}
                        className={`h-8 px-2.5 rounded-[8px] text-[11.5px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                      >
                        Save
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : tab === "recruitment" ? (
        <div className="space-y-4">
          <form onSubmit={async (e) => {
            e.preventDefault();
            const r = await fetch("/api/hr/recruitment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create_candidate", ...candForm }) });
            const d = await r.json().catch(() => ({}));
            if (r.ok) { toast.success("Candidate added."); setCandForm({ fullName: "", email: "", phone: "", offerSalary: "", expectedJoiningDate: "" }); void loadData(); } else toast.error(d.error || "Failed.");
          }} className={surfaceCls}>
            <div className="font-semibold text-[13.5px]">Recruitment Pipeline</div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input required placeholder="Candidate Name" value={candForm.fullName} onChange={(e) => setCandForm({ ...candForm, fullName: e.target.value })} className={inputCls} />
              <input placeholder="Email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} className={inputCls} />
              <input placeholder="Phone" value={candForm.phone} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} className={inputCls} />
              <input type="number" placeholder="Offer CTC/Mo" value={candForm.offerSalary} onChange={(e) => setCandForm({ ...candForm, offerSalary: e.target.value })} className={inputCls} />
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Add Candidate</button>
            </div>
          </form>
          <div className={surfaceCls}>
            {candidates.map((c: any) => (
              <div key={c.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                <div><strong>{c.full_name}</strong> ({c.candidate_no}) · Stage: <span className="font-semibold">{c.stage}</span> · Offer ₹{Number(c.offer_salary || 0).toLocaleString("en-IN")}</div>
                <div className="flex gap-1.5">
                  {c.stage !== "Joined" && (
                    <>
                      <button type="button" onClick={async () => { await fetch("/api/hr/recruitment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update_stage", id: c.id, stage: c.stage === "Candidate" ? "Interviewed" : "Offered" }) }); void loadData(); }} className="h-7 px-2 rounded border border-current text-[11px] cursor-pointer">Advance Stage</button>
                      <button type="button" onClick={async () => { const r = await fetch("/api/hr/recruitment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "convert_to_employee", id: c.id, proposeErpLogin: Boolean(c.email) }) }); const d = await r.json().catch(() => ({})); if (r.ok) { toast.success(`Converted to Employee ${d.employee_id}`); void loadData(); } else toast.error(d.error || "Conversion failed"); }} className="h-7 px-2 rounded bg-emerald-600 text-white text-[11px] cursor-pointer">Convert to Employee</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === "delegations" ? (
        <div className="space-y-4">
          {canDelegate && (
            <form onSubmit={async (e) => {
              e.preventDefault();
              const r = await fetch("/api/delegations", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "create_delegation", delegateUserId: delForm.delegateUserId,
                  approvalKinds: [delForm.approvalKind], permissions: ["approvals.view"],
                  maxMonetaryLimit: delForm.maxMonetaryLimit ? Number(delForm.maxMonetaryLimit) : null,
                  expiresAt: delForm.expiresAt ? new Date(delForm.expiresAt).toISOString() : new Date(Date.now() + 3 * 86400000).toISOString(),
                  reason: delForm.reason || "Leave coverage",
                }),
              });
              const d = await r.json().catch(() => ({}));
              if (r.ok) { toast.success("Delegation created."); void loadData(); } else toast.error(d.error || "Failed.");
            }} className={surfaceCls}>
              <div className="font-semibold text-[13.5px] flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Delegate Scoped Approval Authority (Time-Boxed &amp; Revocable)</div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <select required value={delForm.delegateUserId} onChange={(e) => setDelForm({ ...delForm, delegateUserId: e.target.value })} className={inputCls}>
                  <option value="">Select Delegate User...</option>
                  {employees.filter((e) => e.user_id && e.user_id !== currentUser.id).map((e) => <option key={e.user_id} value={e.user_id}>{e.name}</option>)}
                </select>
                <select value={delForm.approvalKind} onChange={(e) => setDelForm({ ...delForm, approvalKind: e.target.value })} className={inputCls}>
                  <option value="leave_request">Leave Approvals</option>
                  <option value="expense_claim">Expense Claims</option>
                  <option value="drawing">Engineering Drawings</option>
                  <option value="stock_adjustment">Stock Adjustments</option>
                </select>
                <input type="number" placeholder="Max ₹ Limit (optional)" value={delForm.maxMonetaryLimit} onChange={(e) => setDelForm({ ...delForm, maxMonetaryLimit: e.target.value })} className={inputCls} />
                <input type="datetime-local" value={delForm.expiresAt} onChange={(e) => setDelForm({ ...delForm, expiresAt: e.target.value })} className={inputCls} />
                <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Grant Delegation</button>
              </div>
            </form>
          )}
          <div className={surfaceCls}>
            <div className="font-semibold text-[13px]">Active &amp; Recent Delegations ({(delegationsData.myDelegations || []).length + (delegationsData.receivedDelegations || []).length})</div>
            {[...(delegationsData.myDelegations || []), ...(delegationsData.receivedDelegations || [])].map((d: any) => (
              <div key={d.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                <div><strong>{d.delegator_name} → {d.delegate_name}</strong> · {(d.approval_kinds_json || []).join(", ")} {d.max_monetary_limit ? `· Limit ₹${d.max_monetary_limit}` : ""} · Expires {String(d.expires_at || "").slice(0, 10)} · <span className="font-semibold">{d.status}</span></div>
                {d.status === "Active" && (isAdmin || d.delegator_user_id === currentUser.id) && (
                  <button type="button" onClick={async () => { await fetch("/api/delegations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "revoke_delegation", id: d.id }) }); void loadData(); }} className="h-7 px-2.5 rounded bg-rose-600 text-white text-[11px] cursor-pointer">Revoke</button>
                )}
              </div>
            ))}
          </div>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const r = await fetch("/api/access-requests", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "create_request", requestType: "temporary_access", requestedPermissions: [tempReqForm.perm], durationDays: Number(tempReqForm.durationDays || 7), justification: tempReqForm.justification }),
            });
            const d = await r.json().catch(() => ({}));
            if (r.ok) { toast.success("Temporary access request submitted for Admin review."); setTempReqForm({ justification: "", durationDays: "7", perm: "projects.view" }); void loadData(); } else toast.error(d.error || "Failed.");
          }} className={surfaceCls}>
            <div className="font-semibold text-[13px]">Access &amp; ERP Onboarding Governance Requests ({accessRequests.length})</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select value={tempReqForm.perm} onChange={(e) => setTempReqForm({ ...tempReqForm, perm: e.target.value })} className={inputCls}>
                <option value="projects.view">Temporary aProject View</option>
                <option value="reports.view">Temporary aReports View</option>
                <option value="crm.view">Temporary aCRM View</option>
              </select>
              <input type="number" min={1} max={90} placeholder="Days" value={tempReqForm.durationDays} onChange={(e) => setTempReqForm({ ...tempReqForm, durationDays: e.target.value })} className={inputCls} />
              <input required placeholder="Business justification" value={tempReqForm.justification} onChange={(e) => setTempReqForm({ ...tempReqForm, justification: e.target.value })} className={inputCls} />
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Request Temp Access</button>
            </div>
            {accessRequests.map((ar: any) => (
              <div key={ar.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                <div><strong>{ar.request_type}</strong> · {ar.target_employee_name || ar.target_user_name || ar.requester_name} · {ar.justification} · <span className="font-semibold">{ar.status}</span></div>
                {ar.status === "Pending" && isAdmin && (
                  <div className="flex gap-1.5">
                    <button type="button" onClick={async () => { const r = await fetch("/api/access-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "admin_decide", id: ar.id, decision: "approve" }) }); const d = await r.json().catch(() => ({})); if (r.ok) { toast.success("Approved."); void loadData(); } else toast.error(d.error || "Failed."); }} className="h-7 px-2.5 rounded bg-emerald-600 text-white text-[11px] cursor-pointer">Admin Approve</button>
                    <button type="button" onClick={async () => { await fetch("/api/access-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "admin_decide", id: ar.id, decision: "reject" }) }); void loadData(); }} className="h-7 px-2.5 rounded bg-rose-600 text-white text-[11px] cursor-pointer">Reject</button>
                  </div>
                )}
              </div>
            ))}
          </form>
        </div>
      ) : tab === "workspace" ? (
        wsLoading && !workspaceData ? (
          <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading employee workspace...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Employee 360 Profile & Accountability Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className={subBoxCls}>
                <div className="text-[11px] opacity-60">Employee ID / Dept</div>
                <div className="text-[13px] font-semibold mt-0.5 truncate">
                  {workspaceData?.profile?.employee_id || "—"} · {workspaceData?.profile?.department || "General"}
                </div>
                <div className="text-[11px] opacity-65 truncate">{workspaceData?.profile?.designation || workspaceData?.profile?.role}</div>
              </div>
              <div className={subBoxCls}>
                <div className="text-[11px] opacity-60">Today / Overdue Tasks</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">
                  {wsTasks.today.length} <span className="text-[12px] font-normal opacity-65">/ {acc.overdueCount} overdue</span>
                </div>
              </div>
              <div className={subBoxCls}>
                <div className="text-[11px] opacity-60">Completed (On-Time)</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">
                  {acc.completedCount} <span className="text-[12px] font-normal opacity-65">({acc.onTimeCompletedCount} on-time)</span>
                </div>
              </div>
              <div className={subBoxCls}>
                <div className="text-[11px] opacity-60">Hours Logged (Recent)</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">{acc.hoursLoggedLast30d}h</div>
              </div>
              <div className={subBoxCls}>
                <div className="text-[11px] opacity-60">Pending Approvals</div>
                <div className="text-[16px] font-semibold tabular-nums mt-0.5">
                  {Number(workspaceData?.pendingApprovals?.purchaseOrders || 0) +
                    Number(workspaceData?.pendingApprovals?.expenses || 0) +
                    Number(workspaceData?.pendingApprovals?.central || 0)}
                </div>
              </div>
            </div>

            {/* Daily Work Update Form (self) + Work Lists */}
            {workspaceData?.isSelf && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!workUpdateForm.summary.trim()) return;
                  setSavingUpdate(true);
                  try {
                    const res = await fetch("/api/people/workspace", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(workUpdateForm),
                    });
                    const d = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      toast.error(d.error || "Unable to save daily work update.");
                      return;
                    }
                    toast.success("Daily work update saved.");
                    setWorkUpdateForm({ summary: "", hoursSpent: "2", blockers: "", nextPlan: "", taskId: "", projectId: "" });
                    await loadWorkspace();
                  } finally {
                    setSavingUpdate(false);
                  }
                }}
                className={surfaceCls}
              >
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <ClipboardList className="w-4 h-4" /> Log Daily Work Update
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                  <input
                    required
                    placeholder="What did you complete or progress today?"
                    value={workUpdateForm.summary}
                    onChange={(e) => setWorkUpdateForm({ ...workUpdateForm, summary: e.target.value })}
                    className={`sm:col-span-2 ${inputCls}`}
                  />
                  <select
                    value={workUpdateForm.taskId}
                    onChange={(e) => setWorkUpdateForm({ ...workUpdateForm, taskId: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">Link Task (optional)</option>
                    {[...wsTasks.overdue, ...wsTasks.today, ...wsTasks.upcoming].map((t: any) => (
                      <option key={t.id} value={t.id}>{t.task_no}: {t.title}</option>
                    ))}
                  </select>
                  <select
                    value={workUpdateForm.projectId}
                    onChange={(e) => setWorkUpdateForm({ ...workUpdateForm, projectId: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">Link Project (optional)</option>
                    {(workspaceData?.projects || []).map((p: any) => (
                      <option key={p.id} value={p.id}>{p.project_no}: {p.title}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    placeholder="Hours"
                    value={workUpdateForm.hoursSpent}
                    onChange={(e) => setWorkUpdateForm({ ...workUpdateForm, hoursSpent: e.target.value })}
                    className={inputCls}
                  />
                  <button
                    type="submit"
                    disabled={savingUpdate}
                    className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${
                      isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                    }`}
                  >
                    {savingUpdate ? "Saving..." : "Log Update"}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Today / Overdue / Upcoming Tasks */}
              <div className={surfaceCls}>
                <div className="text-[13px] font-semibold flex items-center justify-between">
                  <span>Assigned Work Queue</span>
                  <span className="text-[11px] opacity-65">{acc.openCount} open</span>
                </div>
                <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
                  {[...wsTasks.overdue.map((x: any) => ({ ...x, _bucket: "Overdue" })), ...wsTasks.today.map((x: any) => ({ ...x, _bucket: "Today" })), ...wsTasks.upcoming.map((x: any) => ({ ...x, _bucket: "Upcoming" }))].slice(0, 20).map((t: any) => (
                    <div key={t.id} className={`${subBoxCls} flex items-center justify-between gap-2 text-[12px]`}>
                      <div className="min-w-0">
                        <div className="font-medium truncate">{t.task_no ? `${t.task_no} · ` : ""}{t.title}</div>
                        <div className="text-[11px] opacity-65">
                          {t._bucket} · {t.priority} {t.entity_ref ? `· ${t.entity_ref}` : ""} {t.due_at ? `· Due ${String(t.due_at).slice(0, 10)}` : ""}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded border text-[10.5px] shrink-0 ${
                        t._bucket === "Overdue" ? "border-rose-500/40 text-rose-500" : "border-black/15 dark:border-white/15"
                      }`}>
                        {t.status}
                      </span>
                    </div>
                  ))}
                  {wsTasks.overdue.length + wsTasks.today.length + wsTasks.upcoming.length === 0 && (
                    <div className="text-[12px] opacity-60 py-4 text-center">No open assigned tasks.</div>
                  )}
                </div>
              </div>

              {/* Assigned Projects, Report Requests, Site Visits & Mailboxes */}
              <div className={surfaceCls}>
                <div className="text-[13px] font-semibold">Projects, Report Requests &amp; Official Mailbox</div>
                <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
                  {(workspaceData?.reportRequests || []).map((rr: any) => (
                    <div key={rr.id} className={`${subBoxCls} text-[12px] flex items-center justify-between gap-2`}>
                      <div className="min-w-0 truncate">
                        <strong>Report Request:</strong> {rr.title} ({rr.status})
                      </div>
                      <span className="text-[11px] opacity-65 shrink-0">{rr.due_date || "—"}</span>
                    </div>
                  ))}
                  {(workspaceData?.projects || []).slice(0, 8).map((p: any) => (
                    <div key={p.id} className={`${subBoxCls} text-[12px] flex items-center justify-between gap-2`}>
                      <div className="min-w-0 truncate">
                        <strong>{p.project_no}</strong> · {p.title} ({p.client_name || "Internal"})
                      </div>
                      <span className="text-[11px] opacity-65 shrink-0">{p.status}</span>
                    </div>
                  ))}
                  {(workspaceData?.meetings || []).slice(0, 4).map((m: any) => (
                    <div key={m.id} className={`${subBoxCls} text-[12px] flex items-center justify-between gap-2`}>
                      <div className="min-w-0 truncate">
                        <Clock className="w-3 h-3 inline mr-1" /> {m.title}
                      </div>
                      <span className="text-[11px] opacity-65 shrink-0">{String(m.start_time || "").slice(0, 16).replace("T", " ")}</span>
                    </div>
                  ))}
                  {(workspaceData?.mailboxes || []).map((m: any) => (
                    <div key={m.id} className={`${subBoxCls} text-[12px] flex items-center justify-between gap-2`}>
                      <span className="truncate"><Mail className="w-3.5 h-3.5 inline mr-1.5" />{m.email_address}</span>
                      <span className="text-[11px] opacity-70">{m.connection_status}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Daily Updates & Settlement Snapshot */}
              <div className={surfaceCls}>
                <div className="text-[13px] font-semibold">Recent Daily Work Updates</div>
                <div className="space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
                  {(workspaceData?.workUpdates || []).slice(0, 8).map((w: any) => (
                    <div key={w.id} className={`${subBoxCls} text-[12px]`}>
                      <div className="flex justify-between font-medium">
                        <span>{String(w.work_date || "").slice(0, 10)}</span>
                        <span className="tabular-nums opacity-70">{w.hours_spent}h</span>
                      </div>
                      <div className="opacity-85 mt-0.5">{w.summary}</div>
                    </div>
                  ))}
                  {(workspaceData?.workUpdates || []).length === 0 && (
                    <div className="text-[12px] opacity-60 py-3 text-center">No daily updates logged yet.</div>
                  )}
                </div>
              </div>

              <div className={surfaceCls}>
                <div className="text-[13px] font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" /> Expenses, Advances, Assets &amp; Devices
                </div>
                <div className="grid grid-cols-3 gap-2 text-[12px]">
                  <div className={subBoxCls}>
                    <div className="text-[10.5px] opacity-60">Claims</div>
                    <div className="font-semibold">{(workspaceData?.expenses || []).length}</div>
                  </div>
                  <div className={subBoxCls}>
                    <div className="text-[10.5px] opacity-60">Advances</div>
                    <div className="font-semibold">{(workspaceData?.advances || []).length}</div>
                  </div>
                  <div className={subBoxCls}>
                    <div className="text-[10.5px] opacity-60">Trusted Devices</div>
                    <div className="font-semibold">{(workspaceData?.devices || []).length}</div>
                  </div>
                </div>
                <div className="space-y-1 max-h-[120px] overflow-y-auto pr-1">
                  {(workspaceData?.assets || []).map((a: any) => (
                    <div key={a.id} className={`${subBoxCls} text-[11.5px] flex justify-between`}>
                      <span><strong>{a.asset_tag}</strong> · {a.asset_name}</span>
                      <span>{a.condition}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )
      ) : loading && employees.length === 0 && leaveRequests.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[13px] opacity-65">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading people workspace...
        </div>
      ) : tab === "leave" ? (
        <div className={surfaceCls}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/people", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "apply_leave", ...leaveForm }),
              });
              if (res.ok) {
                toast.success("Leave request submitted & sent to Approval Centre.");
                setLeaveForm({ leaveType: "Casual", startDate: "", endDate: "", reason: "" });
                await loadData();
              } else {
                const d = await res.json().catch(() => ({}));
                toast.error(d.error || "Unable to submit leave request.");
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className={inputCls}>
              <option value="Casual">Casual Leave</option>
              <option value="Sick">Sick Leave</option>
              <option value="Earned">Earned Leave</option>
              <option value="On-Duty">On-Duty Site Visit</option>
            </select>
            <input required type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className={inputCls} />
            <input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className={inputCls} />
            <input placeholder="Reason / Coverage note" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className={inputCls} />
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              Apply Leave
            </button>
          </form>

          <div className="space-y-1.5">
            {leaveRequests.map((lv) => (
              <div key={lv.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>{lv.user_name}</strong> ({lv.leave_type}) · {lv.start_date} to {lv.end_date} · {lv.reason || "-"}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded border border-black/15 dark:border-white/15">{lv.status}</span>
                  {canApproveLeave && lv.status === "Pending" && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch("/api/people", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "review_leave", id: lv.id, decision: "Approved" }),
                          });
                          if (res.ok) {
                            toast.success("Leave approved.");
                            await loadData();
                          } else {
                            const d = await res.json().catch(() => ({}));
                            toast.error(d.error || "Unable to approve leave.");
                          }
                        }}
                        className={`h-7 px-2.5 rounded-[7px] text-[11px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                      >
                        <CheckCircle2 className="w-3 h-3 inline mr-1" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch("/api/people", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "review_leave", id: lv.id, decision: "Rejected" }),
                          });
                          if (res.ok) {
                            toast.success("Leave rejected.");
                            await loadData();
                          } else {
                            const d = await res.json().catch(() => ({}));
                            toast.error(d.error || "Unable to reject leave.");
                          }
                        }}
                        className="h-7 px-2.5 rounded-[7px] text-[11px] font-medium border border-rose-500/40 text-rose-500 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3 inline mr-1" />
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === "assets" ? (
        <div className={surfaceCls}>
          {canManageEmp && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const emp = employees.find((x) => x.id === assetForm.assignedToUserId);
                const res = await fetch("/api/people", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "assign_asset", ...assetForm, assignedToEmail: emp?.email || "" }),
                });
                const d = await res.json().catch(() => ({}));
                if (res.ok) {
                  toast.success("Asset custody assigned.");
                  setAssetForm({ assetTag: "", assetName: "", category: "IT / Laptop", assignedToUserId: "" });
                  await loadData();
                } else {
                  toast.error(d.error || "Unable to assign asset.");
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-5 gap-2"
            >
              <input required placeholder="Asset Tag (e.g. AIA-LTP-04)" value={assetForm.assetTag} onChange={(e) => setAssetForm({ ...assetForm, assetTag: e.target.value })} className={inputCls} />
              <input required placeholder="Laptop / Installation Tool / Tester" value={assetForm.assetName} onChange={(e) => setAssetForm({ ...assetForm, assetName: e.target.value })} className={inputCls} />
              <select value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} className={inputCls}>
                <option value="IT / Laptop">IT / Laptop</option>
                <option value="Installation Tools">Installation Tools</option>
                <option value="Testing Equipment">Testing Equipment</option>
                <option value="Other Reusable">Other Reusable</option>
              </select>
              <select value={assetForm.assignedToUserId} onChange={(e) => setAssetForm({ ...assetForm, assignedToUserId: e.target.value })} className={inputCls}>
                <option value="">Unassigned (Available)</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.role})</option>)}
              </select>
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                <Laptop className="w-3.5 h-3.5 inline mr-1" />
                Assign Asset
              </button>
            </form>
          )}
          <div className="space-y-1.5">
            {assets.map((a) => (
              <div key={a.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>{a.asset_tag}</strong> · {a.asset_name} <span className="opacity-65">({a.category || "Asset"})</span>
                  <div className="text-[11px] opacity-65">
                    Custody: {a.assigned_to_email || a.status} · Condition: {a.condition || "Good"}
                  </div>
                </div>
                {canManageEmp && (
                  <div className="flex items-center gap-1.5">
                    {a.status !== "Available" && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch("/api/people", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "return_asset", id: a.id, condition: a.condition || "Good" }),
                          });
                          if (res.ok) {
                            toast.success(`Asset ${a.asset_tag} marked returned & available.`);
                            await loadData();
                          }
                        }}
                        className="h-7 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] cursor-pointer"
                      >
                        Mark Returned
                      </button>
                    )}
                    <select
                      aria-label={`Transfer ${a.asset_tag}`}
                      defaultValue=""
                      onChange={async (e) => {
                        const targetUid = e.target.value;
                        if (!targetUid) return;
                        const res = await fetch("/api/people", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "reassign_asset", id: a.id, assignedToUserId: targetUid }),
                        });
                        if (res.ok) {
                          toast.success(`Transferred ${a.asset_tag}.`);
                          await loadData();
                        }
                      }}
                      className={`h-7 px-2 rounded-[7px] text-[11px] border ${isDark ? "bg-[#16161A] border-white/15" : "bg-white border-black/15"}`}
                    >
                      <option value="">Transfer to...</option>
                      {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </select>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : tab === "holidays" ? (
        <div className="space-y-4">
          <div className={surfaceCls}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[14px] font-semibold flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-rose-500" /> Company Holidays &amp; Weekly Off Rules
                </h3>
                <p className="text-[11px] opacity-65">
                  Holidays appear in red across aCalendar and trigger scheduling warnings on tasks, order plans, and meetings.
                </p>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 font-medium">
                {holidays.filter((h) => !h.is_working_exception).length} Holidays · {weeklyOffs.length} Weekly Off(s)
              </span>
            </div>

            <div className={subBoxCls}>
              <div className="text-[11px] font-medium mb-1.5">Weekly Off Days</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, idx) => {
                  const active = weeklyOffs.includes(idx);
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={!canManageHolidays || holidayBusy}
                      onClick={async () => {
                        const next = active ? weeklyOffs.filter((d) => d !== idx) : [...weeklyOffs, idx].sort();
                        setHolidayBusy(true);
                        try {
                          const res = await fetch("/api/hr/holidays", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", ...getTabHeaders() },
                            body: JSON.stringify({ action: "set_weekly_offs", weeklyOffs: next }),
                          });
                          const d = await res.json();
                          if (!res.ok) return toast.error(d.error || "Failed to update weekly offs.");
                          setWeeklyOffs(next);
                          toast.success("Weekly off rules updated.");
                        } finally {
                          setHolidayBusy(false);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-[7px] text-[11px] border font-medium cursor-pointer disabled:opacity-60 ${
                        active
                          ? "bg-rose-600 text-white border-rose-600"
                          : isDark
                          ? "bg-[#16161A] border-white/15 text-white/80"
                          : "bg-white border-black/15 text-black/80"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {canManageHolidays && (
              <div className={`${subBoxCls} space-y-2`} data-testid="holiday-create-panel">
                <div className="text-[11.5px] font-medium">Add Company / Public Holiday or Exceptional Working Day</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <input
                    type="date"
                    aria-label="Holiday Date"
                    value={holidayForm.holidayDate}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, holidayDate: e.target.value }))}
                    className={inputCls}
                  />
                  <input
                    type="text"
                    aria-label="Holiday Name"
                    placeholder="Holiday name (e.g. Gudi Padwa)"
                    value={holidayForm.name}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))}
                    className={`lg:col-span-2 ${inputCls}`}
                  />
                  <select
                    aria-label="Holiday Type"
                    value={holidayForm.holidayType}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, holidayType: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="Public Holiday">Public Holiday</option>
                    <option value="Company Holiday">Company Holiday</option>
                    <option value="Optional Holiday">Optional Holiday</option>
                    <option value="Plant Shutdown">Plant Shutdown</option>
                  </select>
                  <label className="flex items-center gap-1.5 text-[11px] px-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={holidayForm.isWorkingException}
                      onChange={(e) => setHolidayForm((f) => ({ ...f, isWorkingException: e.target.checked }))}
                    />
                    Exceptional Working Day
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Optional notes (e.g. Factory & Office closed)"
                    value={holidayForm.notes}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, notes: e.target.value }))}
                    className={`flex-1 min-w-[200px] ${inputCls}`}
                  />
                  <button
                    type="button"
                    disabled={holidayBusy || !holidayForm.holidayDate || !holidayForm.name.trim()}
                    onClick={async () => {
                      setHolidayBusy(true);
                      try {
                        const res = await fetch("/api/hr/holidays", {
                          method: "POST",
                          headers: { "Content-Type": "application/json", ...getTabHeaders() },
                          body: JSON.stringify({
                            action: "add_holiday",
                            ...holidayForm,
                          }),
                        });
                        const d = await res.json();
                        if (!res.ok) return toast.error(d.error || "Failed to save holiday.");
                        toast.success(holidayForm.isWorkingException ? "Working-day exception saved." : "Holiday added.");
                        setHolidayForm({ holidayDate: "", name: "", holidayType: "Company Holiday", isWorkingException: false, notes: "" });
                        await loadData();
                      } finally {
                        setHolidayBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded-[8px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    Save Holiday Rule
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {holidays.map((h) => (
                <div
                  key={h.id || `${h.date}-${h.name}`}
                  className={`p-2.5 rounded-[9px] border text-[12px] flex flex-wrap items-center justify-between gap-2 ${
                    h.is_working_exception
                      ? "border-emerald-500/30 bg-emerald-500/5"
                      : "border-rose-500/25 bg-rose-500/[0.04]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Calendar className={`w-3.5 h-3.5 shrink-0 ${h.is_working_exception ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`} />
                    <span className={`font-semibold ${h.is_working_exception ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
                      {h.name}
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded border border-black/10 dark:border-white/10 opacity-75">
                      {h.is_working_exception ? "Working Exception" : h.holiday_type || "Holiday"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11.5px]">{h.date}</span>
                    {canManageHolidays && h.id && (
                      <button
                        type="button"
                        disabled={holidayBusy}
                        onClick={async () => {
                          setHolidayBusy(true);
                          try {
                            const res = await fetch("/api/hr/holidays", {
                              method: "POST",
                              headers: { "Content-Type": "application/json", ...getTabHeaders() },
                              body: JSON.stringify({ action: "delete_holiday", id: h.id }),
                            });
                            const d = await res.json();
                            if (!res.ok) return toast.error(d.error || "Failed to delete holiday.");
                            toast.success("Holiday rule removed.");
                            await loadData();
                          } finally {
                            setHolidayBusy(false);
                          }
                        }}
                        className="h-6 px-2 rounded border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[10.5px] cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : tab === "directory" ? (
        <div className={surfaceCls}>
          {employees.map((emp) => (
            <div key={emp.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div><strong>{emp.name}</strong> ({emp.employee_id || "-"}) · {emp.email}</div>
                <div className="text-[11px] opacity-65">{emp.role} · {emp.department || "General"} · {emp.designation || "Member"}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canManageEmp && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEmpUserId(emp.id);
                      setTab("workspace");
                      void loadWorkspace(emp.id);
                    }}
                    className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <UserCheck className="w-3 h-3" /> Employee 360
                  </button>
                )}
                {emp.id !== currentUser.id && hasPermission(currentUser, "connect.message") && (
                  <>
                    <button
                      type="button"
                      aria-label={`Audio call ${emp.name}`}
                      disabled={callingEmpId === emp.id}
                      onClick={() => void handleCallEmployee(emp, "audio")}
                      className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Phone className="w-3 h-3" /> Call
                    </button>
                    <button
                      type="button"
                      aria-label={`Video call ${emp.name}`}
                      disabled={callingEmpId === emp.id}
                      onClick={() => void handleCallEmployee(emp, "video")}
                      className="h-8 px-2.5 rounded-[7px] border border-black/15 dark:border-white/15 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Video className="w-3 h-3" /> Video Meet
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <div className={surfaceCls}>
            <div className="font-semibold text-[13px]">Department Acting Managers ({(delegationsData.actingManagers || []).length})</div>
            {canDelegate && departmentsList.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <select value={actingForm.departmentId} onChange={(e) => setActingForm((a) => ({ ...a, departmentId: e.target.value }))} className={inputCls}>
                  <option value="">Select Department...</option>
                  {departmentsList.map((dep: any) => <option key={dep.id} value={dep.id}>{dep.name}</option>)}
                </select>
                <select value={actingForm.actingManagerUserId} onChange={(e) => setActingForm((a) => ({ ...a, actingManagerUserId: e.target.value }))} className={inputCls}>
                  <option value="">Acting Manager User...</option>
                  {employees.filter((e) => e.user_id).map((e) => <option key={e.user_id} value={e.user_id}>{e.name}</option>)}
                </select>
                <input type="date" value={actingForm.actingUntil} onChange={(e) => setActingForm((a) => ({ ...a, actingUntil: e.target.value }))} className={inputCls} />
                <input placeholder="Reason" value={actingForm.reason} onChange={(e) => setActingForm((a) => ({ ...a, reason: e.target.value }))} className={inputCls} />
                <button
                  type="button"
                  onClick={async () => {
                    if (!actingForm.departmentId) return toast.error("Select a department.");
                    const r = await fetch("/api/delegations", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", ...getTabHeaders() },
                      body: JSON.stringify({
                        action: "set_acting_manager",
                        departmentId: actingForm.departmentId,
                        actingManagerUserId: actingForm.actingManagerUserId || null,
                        actingUntil: actingForm.actingUntil || null,
                        reason: actingForm.reason || "Acting department coverage",
                      }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) {
                      toast.success("Department acting manager updated.");
                      void loadData();
                    } else {
                      toast.error(d.error || "Unable to set acting manager.");
                    }
                  }}
                  className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                >
                  Save Acting Manager
                </button>
              </div>
            )}
            {(delegationsData.actingManagers || []).map((am: any) => (
              <div key={am.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                <div><strong>{am.name}</strong> · Acting: {am.acting_manager_name || "Assigned"} {am.acting_until ? `· Until ${String(am.acting_until).slice(0, 10)}` : ""}</div>
                <span className="text-[11px] opacity-65">{am.acting_reason || ""}</span>
              </div>
            ))}
          </div>

          <form onSubmit={async (e) => {
            e.preventDefault();
            const r = await fetch("/api/hr/offboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "initiate_offboarding", ...offForm }) });
            const d = await r.json().catch(() => ({}));
            if (r.ok) { toast.success("Controlled offboarding checklist initiated."); void loadData(); } else toast.error(d.error || "Failed.");
          }} className={surfaceCls}>
            <div className="font-semibold text-[13.5px]">Initiate Controlled Employee Offboarding</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select required value={offForm.employeeProfileId} onChange={(e) => setOffForm({ ...offForm, employeeProfileId: e.target.value })} className={inputCls}>
                <option value="">Outgoing Employee...</option>
                {(masterEmployees.length ? masterEmployees : employees).map((e: any) => <option key={e.employee_profile_id || e.id} value={e.employee_profile_id || e.id}>{e.full_name || e.name} ({e.employee_id || "-"})</option>)}
              </select>
              <input type="date" required value={offForm.lastWorkingDate} onChange={(e) => setOffForm({ ...offForm, lastWorkingDate: e.target.value })} className={inputCls} />
              <select value={offForm.handoverToUserId} onChange={(e) => setOffForm({ ...offForm, handoverToUserId: e.target.value })} className={inputCls}>
                <option value="">Handover To (optional)...</option>
                {employees.filter((e) => e.user_id).map((e) => <option key={e.user_id} value={e.user_id}>{e.name}</option>)}
              </select>
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>Start Offboarding</button>
            </div>
          </form>
          {offboardings.length > 0 && (
            <div className={surfaceCls}>
              <div className="font-semibold text-[13px]">Offboarding Workflows ({offboardings.length})</div>
              {offboardings.map((o: any) => (
                <div key={o.id} className={subBoxCls + " flex flex-wrap items-center justify-between gap-2 text-[12px]"}>
                  <div>
                    <strong>{o.full_name}</strong> ({o.emp_code}) · LWD: {String(o.last_working_date || "").slice(0, 10)} · Pending Adv: ₹{Number(o.pending_advances_amount || 0)} · Assets: {o.unreturned_assets_count} · <span className="font-semibold">{o.status}</span>
                  </div>
                  {o.status === "In Progress" && (
                    <button type="button" onClick={async () => { const r = await fetch("/api/hr/offboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "execute_exit", id: o.id, handoverToUserId: o.handover_to_user_id }) }); const d = await r.json().catch(() => ({})); if (r.ok) { toast.success("Exit completed & access revoked."); void loadData(); } else toast.error(d.error || "Failed."); }} className="h-7 px-2.5 rounded bg-rose-600 text-white text-[11px] cursor-pointer">Complete Exit &amp; Revoke</button>
                  )}
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/people", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "handover_offboarding", ...handoverForm }),
              });
              const d = await res.json().catch(() => ({}));
              if (res.ok) {
                toast.success(`Handover complete: ${d.tasksTransferred} tasks, ${d.leadsTransferred} leads, ${d.assetsReturned} assets.`);
                await loadData();
              } else {
                toast.error(d.error || "Handover failed.");
              }
            }}
            className={surfaceCls}
          >
            <div className="flex items-center gap-2 font-semibold text-[13.5px]">
              <ArrowRightLeft className="w-4 h-4" />
              Direct Task &amp; Lead Handover (Preserves Historical Documents &amp; Audits)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select required value={handoverForm.fromUserId} onChange={(e) => setHandoverForm({ ...handoverForm, fromUserId: e.target.value })} className={inputCls}>
                <option value="">Outgoing Employee...</option>
                {employees.filter((e) => e.user_id).map((e) => <option key={e.user_id} value={e.user_id}>{e.name} ({e.email})</option>)}
              </select>
              <select required value={handoverForm.toUserId} onChange={(e) => setHandoverForm({ ...handoverForm, toUserId: e.target.value })} className={inputCls}>
                <option value="">Receiving Replacement Employee...</option>
                {employees.filter((e) => e.user_id).map((e) => <option key={e.user_id} value={e.user_id}>{e.name} ({e.email})</option>)}
              </select>
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium cursor-pointer ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                Execute Safe Handover
              </button>
            </div>
          </form>
        </div>
      )}

      <GoogleMeetOnboardingModal
        isOpen={directoryMeetOnbOpen}
        onClose={() => setDirectoryMeetOnbOpen(false)}
        theme={theme}
        officialEmail={currentUser.email}
        userId={currentUser.id}
        errorMessage={directoryMeetErr}
        pendingAction={{ returnView: "people", kind: "call_video" }}
      />
    </div>
  );
}
