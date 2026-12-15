"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, Calendar, CheckCircle2, Laptop, Loader2, Phone, RefreshCw, Users, Video } from "lucide-react";
import { toast } from "sonner";
import type { User } from "../lib/types";
import { hasPermission, isCanonicalAdminSubject } from "../lib/permissions";
import { unlockCallAudio } from "../lib/call-sounds";
import GoogleMeetOnboardingModal from "./GoogleMeetOnboardingModal";

interface PeopleWorkspaceProps {
  theme: "dark" | "light";
  currentUser: User;
}

export default function PeopleWorkspace({ theme, currentUser }: PeopleWorkspaceProps) {
  const isDark = theme === "dark";
  const isAdmin = isCanonicalAdminSubject(currentUser);
  const canApproveLeave = isAdmin || hasPermission(currentUser, "people.leave_approve");
  const canManageEmp = isAdmin || hasPermission(currentUser, "employees.manage");

  const [tab, setTab] = useState<"leave" | "directory" | "assets" | "holidays" | "handover">("leave");
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<any[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any[]>([]);

  const [leaveForm, setLeaveForm] = useState({ leaveType: "Casual", startDate: "", endDate: "", reason: "" });
  const [assetForm, setAssetForm] = useState({ assetTag: "", assetName: "", assignedToUserId: "" });
  const [handoverForm, setHandoverForm] = useState({ fromUserId: "", toUserId: "" });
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

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/people", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setEmployees(d.employees || []);
        setLeaveRequests(d.leaveRequests || []);
        setAssets(d.assets || []);
        setHolidays(d.holidays || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const surfaceCls = `aven-liquid-glass rounded-[14px] border p-4 space-y-3 ${
    isDark ? "border-white/12 text-[#F5F5F5]" : "border-black/10 text-[#0A0A0A]"
  }`;
  const inputCls = `h-8 px-2.5 rounded-[8px] text-[12px] border outline-none ${
    isDark ? "bg-[#16161A] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
  }`;

  return (
    <div className="p-3 sm:p-4 md:p-6 max-w-7xl mx-auto space-y-4">
      <div className={`${surfaceCls} flex flex-col sm:flex-row sm:items-center justify-between gap-3 space-y-0`}>
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5" />
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
              aPeople — Employees, Leave, Assets & Handovers
            </h2>
          </div>
          <p className="text-[12px] opacity-65 mt-0.5">
            Self-service leave requests, company asset tracking, holiday calendar, and safe offboarding handovers preserving business history.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 h-8 px-3 rounded-[8px] border text-[12px] font-medium self-start sm:self-auto cursor-pointer ${
            isDark ? "border-white/15 hover:bg-white/10" : "border-black/15 hover:bg-black/5"
          }`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto">
        {(
          [
            { id: "leave", label: `Leave (${leaveRequests.length})` },
            { id: "assets", label: `Assets (${assets.length})` },
            { id: "holidays", label: "Holidays" },
            { id: "directory", label: `Directory (${employees.length})` },
            ...(canManageEmp ? [{ id: "handover", label: "Offboarding Handover" }] : []),
          ] as Array<{ id: any; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`h-8 px-3 rounded-[8px] text-[12px] font-medium whitespace-nowrap border ${
              tab === t.id
                ? isDark ? "bg-white text-[#080808] border-white" : "bg-[#080808] text-white border-[#080808]"
                : isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && employees.length === 0 && leaveRequests.length === 0 ? (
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
                toast.success("Leave request submitted.");
                setLeaveForm({ leaveType: "Casual", startDate: "", endDate: "", reason: "" });
                await loadData();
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
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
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
                      className={`h-7 px-2.5 rounded-[7px] text-[11px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}
                    >
                      <CheckCircle2 className="w-3 h-3 inline mr-1" />
                      Approve
                    </button>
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
                if (res.ok) {
                  toast.success("Asset assigned.");
                  setAssetForm({ assetTag: "", assetName: "", assignedToUserId: "" });
                  await loadData();
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input required placeholder="Asset Tag (e.g. AIA-LTP-04)" value={assetForm.assetTag} onChange={(e) => setAssetForm({ ...assetForm, assetTag: e.target.value })} className={inputCls} />
              <input required placeholder="Laptop / Instrument / Vehicle" value={assetForm.assetName} onChange={(e) => setAssetForm({ ...assetForm, assetName: e.target.value })} className={inputCls} />
              <select value={assetForm.assignedToUserId} onChange={(e) => setAssetForm({ ...assetForm, assignedToUserId: e.target.value })} className={inputCls}>
                <option value="">Assign to Employee...</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.role})</option>)}
              </select>
              <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
                <Laptop className="w-3.5 h-3.5 inline mr-1" />
                Assign Asset
              </button>
            </form>
          )}
          {assets.map((a) => (
            <div key={a.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex justify-between">
              <span><strong>{a.asset_tag}</strong> · {a.asset_name}</span>
              <span>{a.assigned_to_email || a.status}</span>
            </div>
          ))}
        </div>
      ) : tab === "holidays" ? (
        <div className={surfaceCls}>
          {holidays.map((h) => (
            <div key={h.date} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex items-center justify-between">
              <span className="flex items-center gap-2 font-medium"><Calendar className="w-3.5 h-3.5" /> {h.name}</span>
              <span className="font-mono">{h.date}</span>
            </div>
          ))}
        </div>
      ) : tab === "directory" ? (
        <div className={surfaceCls}>
          {employees.map((emp) => (
            <div key={emp.id} className="p-2.5 rounded-[9px] border border-black/10 dark:border-white/10 text-[12px] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div><strong>{emp.name}</strong> ({emp.employee_id || "-"}) · {emp.email}</div>
                <div className="text-[11px] opacity-65">{emp.role} · {emp.department || "General"}</div>
              </div>
              {emp.id !== currentUser.id && hasPermission(currentUser, "connect.message") && (
                <div className="flex items-center gap-1.5 shrink-0">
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
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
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
            Employee Task & Lead Handover (Preserves Historical Documents & Audits)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select required value={handoverForm.fromUserId} onChange={(e) => setHandoverForm({ ...handoverForm, fromUserId: e.target.value })} className={inputCls}>
              <option value="">Outgoing Employee...</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.email})</option>)}
            </select>
            <select required value={handoverForm.toUserId} onChange={(e) => setHandoverForm({ ...handoverForm, toUserId: e.target.value })} className={inputCls}>
              <option value="">Receiving Replacement Employee...</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.email})</option>)}
            </select>
            <button type="submit" className={`h-8 px-3 rounded-[8px] text-[12px] font-medium ${isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"}`}>
              Execute Safe Handover
            </button>
          </div>
        </form>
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
