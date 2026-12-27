"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notify } from "../lib/notify";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FolderKanban,
  Link2,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  Repeat,
  Send,
  Share2,
  Shield,
  Users,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import type { User } from "../lib/types";
import { hasPermission } from "../lib/permissions";
import { addMinutesToIstTime, getNextValidIstSlot, isPastIstDateTime } from "../lib/ist-time";
import AiAssistControl from "./AiAssistControl";
import CompactFilterPopover from "./CompactFilterPopover";
import ContextualReportMenu from "./ContextualReportMenu";
import UnifiedContactPickerModal, { PickedUnifiedContact } from "./UnifiedContactPickerModal";
import GoogleMeetOnboardingModal, {
  clearPendingMeetAction,
  peekPendingMeetAction,
} from "./GoogleMeetOnboardingModal";

const LazyReportDialog = dynamic(() => import("./ReportExportShareDialog"), { ssr: false });

interface FollowUpItem {
  id: string;
  task: string;
  assigneeName: string;
  dueDate: string;
  done: boolean;
}

interface CalendarWorkspaceProps {
  theme: "dark" | "light";
  workspaceMode?: "calendar" | "meetings" | "all";
  currentUser: User;
  directoryUsers: Array<{ id: string; name: string; email: string; role: string }>;
  onOpenConnectConv?: (convId: string) => void;
  onEmailReport?: (info: { title: string; reportRef: string; periodLabel: string; pdfAttachment?: any }) => void;
  onNavigateModule?: (view: string, ctx?: any) => void;
}

interface UnifiedOperationalEvent {
  id: string;
  sourceTable: string;
  sourceId: string;
  category: string;
  categoryLabel: string;
  title: string;
  subtitle: string;
  date: string;
  endDate: string;
  startAt?: string | null;
  endAt?: string | null;
  status: string;
  priority?: string;
  isOverdue: boolean;
  isCompleted: boolean;
  isHoliday?: boolean;
  holidayType?: string;
  department?: string | null;
  assigneeUserId?: string | null;
  assigneeName?: string | null;
  teamNames?: string[];
  clientName?: string | null;
  projectId?: string | null;
  projectNo?: string | null;
  financeOrderId?: string | null;
  orderNo?: string | null;
  linkView: string;
  linkRef: string;
  meetLink?: string | null;
  canReschedule: boolean;
  raw?: any;
}

interface CompanyHolidayItem {
  id?: string;
  holiday_date: string;
  name: string;
  holiday_type: string;
  is_optional?: boolean;
  is_working_exception?: boolean;
}

function getCatBadgeCls(category: string, isOverdue?: boolean): string {
  if (category === "holiday") return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35";
  if (isOverdue) return "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/40";
  switch (category) {
    case "meeting":
      return "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30";
    case "order_stage":
    case "installation":
      return "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30";
    case "procurement":
    case "production":
    case "drawing":
      return "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30";
    case "dispatch":
    case "service":
      return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
    default:
      return "bg-black/[0.05] dark:bg-white/[0.08] border-black/15 dark:border-white/15";
  }
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function getTodayIstIso(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function toIstDateIso(val: string | null | undefined): string {
  if (!val) return "";
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function getMonthBounds(iso: string): { start: string; end: string } {
  const ym = /^\d{4}-\d{2}/.test(iso) ? iso.slice(0, 7) : getTodayIstIso().slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${ym}-01`, end: `${ym}-${String(lastDay).padStart(2, "0")}` };
}

function shiftIsoMonth(iso: string, deltaMonths: number): string {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : getTodayIstIso();
  const [y, m, d] = safe.split("-").map(Number);
  const targetFirst = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth(), Math.min(d, lastDay))
  )
    .toISOString()
    .slice(0, 10);
}

function eventOccursOnDay(ev: Pick<UnifiedOperationalEvent, "date" | "endDate">, dayIso: string): boolean {
  const start = ev.date;
  const end = ev.endDate && ev.endDate >= start ? ev.endDate : start;
  return start <= dayIso && dayIso <= end;
}

function getMultiDaySpanLabel(ev: Pick<UnifiedOperationalEvent, "date" | "endDate">, dayIso?: string): string {
  const start = ev.date;
  const end = ev.endDate && ev.endDate >= start ? ev.endDate : start;
  if (end === start) return "";
  const sTime = new Date(`${start}T00:00:00Z`).getTime();
  const eTime = new Date(`${end}T00:00:00Z`).getTime();
  const totalDays = Math.max(1, Math.round((eTime - sTime) / 86400000) + 1);
  if (!dayIso) return `${start.slice(5)}..${end.slice(5)} (${totalDays}d)`;
  const curTime = new Date(`${dayIso}T00:00:00Z`).getTime();
  const curDay = Math.max(1, Math.min(totalDays, Math.round((curTime - sTime) / 86400000) + 1));
  return `D${curDay}/${totalDays}`;
}

function getCalendarTabHeaders(): Record<string, string> {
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

export default function CalendarWorkspace({
  theme,
  workspaceMode = "all",
  currentUser,
  directoryUsers,
  onEmailReport,
  onNavigateModule,
}: CalendarWorkspaceProps) {
  const isMeetingsMode = workspaceMode === "meetings";
  const isCalendarOnlyMode = workspaceMode === "calendar";
  const isDark = theme === "dark";
  const cardCls = isDark ? "bg-[#1B2026] border-[#373F48] text-[#F1F3F5]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C]";
  const subCls = isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]";
  const inputCls = isDark ? "bg-[#111418] border-[#373F48] text-[#F1F3F5] placeholder-[#AAB5C1]" : "bg-[#FFFFFF] border-[#AAB1BA] text-[#17191C] placeholder-[#62676D]";
  const mutedCls = isDark ? "text-[#AAB5C1]" : "text-[#62676D]";

  const canCreate = hasPermission(currentUser, "calendar.create");
  const canManageAll = hasPermission(currentUser, "calendar.manage");

  const [viewMode, setViewMode] = useState<"agenda" | "day" | "week" | "month">(() => {
    if (workspaceMode === "meetings") return "agenda";
    if (typeof window !== "undefined" && window.innerWidth < 640) return "agenda";
    return "month";
  });
  const [scope, setScope] = useState<"personal" | "department" | "company">("personal");
  const [anchorDate, setAnchorDate] = useState<string>(() => getTodayIstIso());
  const [meetings, setMeetings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const setBanner = (b: { type: "ok" | "err"; text: string } | null) => {
    if (!b) return;
    if (b.type === "ok") notify.success(b.text);
    else notify.error(b.text);
  };
  const [selectedMeeting, setSelectedMeeting] = useState<any | null>(null);
  const [operationalEvents, setOperationalEvents] = useState<UnifiedOperationalEvent[]>([]);
  const [holidays, setHolidays] = useState<CompanyHolidayItem[]>([]);
  const [weeklyOffs, setWeeklyOffs] = useState<number[]>([0]);
  const [operationalSummary, setOperationalSummary] = useState<{ total: number; overdue: number; upcoming7d: number; today: number }>({
    total: 0,
    overdue: 0,
    upcoming7d: 0,
    today: 0,
  });
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [employeeFilter, setEmployeeFilter] = useState<string>("all");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [overdueOnly, setOverdueOnly] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>("");
  const [selectedOpEvent, setSelectedOpEvent] = useState<UnifiedOperationalEvent | null>(null);
  const [reschedOpDate, setReschedOpDate] = useState<string>("");
  const [reschedOpEndDate, setReschedOpEndDate] = useState<string>("");
  const [reschedOpReason, setReschedOpReason] = useState<string>("");
  const [holidayConfirmErr, setHolidayConfirmErr] = useState<string>("");

  // Create form state (IST next valid slot defaults)
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [meetingType, setMeetingType] = useState<"online" | "physical" | "hybrid">("online");
  const [dateStr, setDateStr] = useState(() => getNextValidIstSlot(45, 15).dateStr);
  const [startTime, setStartTime] = useState(() => getNextValidIstSlot(45, 15).startTime);
  const [endTime, setEndTime] = useState(() => getNextValidIstSlot(45, 15).endTime);
  const [scheduleDurationMins, setScheduleDurationMins] = useState(45);
  const [sendZohoInvite, setSendZohoInvite] = useState(false);
  const [organizerGoogleEmail, setOrganizerGoogleEmail] = useState("");
  const [organizerGoogleConnected, setOrganizerGoogleConnected] = useState(false);
  const [zohoSenderEmail, setZohoSenderEmail] = useState("");
  const [zohoSenderAvailable, setZohoSenderAvailable] = useState(false);
  const [location, setLocation] = useState("");
  const [manualMeetLink, setManualMeetLink] = useState("");
  const [agenda, setAgenda] = useState("");
  const [recurrenceRule, setRecurrenceRule] = useState("");
  const [inviteDepartmentId, setInviteDepartmentId] = useState("");
  const [inviteRole, setInviteRole] = useState("");
  const [inviteGroupId, setInviteGroupId] = useState("");
  const [reminderMinutes, setReminderMinutes] = useState<number[]>([15, 5]);
  const [inviteTargets, setInviteTargets] = useState<{ departments: any[]; groups: any[]; roles: any[] }>({
    departments: [],
    groups: [],
    roles: [],
  });
  const [empSearch, setEmpSearch] = useState("");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingErr, setOnboardingErr] = useState<string | null>(null);
  const [pendingKind, setPendingKind] = useState<"meet_now" | "schedule">("schedule");
  const [externalEmails, setExternalEmails] = useState("");
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  // Notes, Decisions & Structured Follow-Ups on selected meeting
  const [notesDraft, setNotesDraft] = useState("");
  const [decisionsDraft, setDecisionsDraft] = useState("");
  const [followUpsDraft, setFollowUpsDraft] = useState<FollowUpItem[]>([]);
  const [newFollowUpTask, setNewFollowUpTask] = useState("");
  const [newFollowUpAssignee, setNewFollowUpAssignee] = useState("");
  const [newFollowUpDue, setNewFollowUpDue] = useState("");
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [reschedDate, setReschedDate] = useState("");
  const [reschedStart, setReschedStart] = useState("11:00");
  const [reschedEnd, setReschedEnd] = useState("11:45");
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [joinLinkOpen, setJoinLinkOpen] = useState(false);
  const [joinLinkInput, setJoinLinkInput] = useState("");
  const [joinTitleInput, setJoinTitleInput] = useState("");
  const [meetStatus, setMeetStatus] = useState<any | null>(null);
  const [meetStatusLoading, setMeetStatusLoading] = useState(false);

  const loadMeetings = useCallback(async (withGooglePull = false) => {
    setLoading(true);
    try {
      const hdrs = getCalendarTabHeaders();
      const [mRes, tRes] = await Promise.all([
        fetch(
          `/api/calendar?scope=${encodeURIComponent(scope)}&includeOperations=1${withGooglePull ? "&syncGoogle=1" : ""}`,
          { cache: "no-store", headers: hdrs }
        ),
        fetch(`/api/calendar?mode=invite_targets`, { cache: "no-store", headers: hdrs }),
      ]);
      if (mRes.ok) {
        const json = await mRes.json();
        setMeetings(Array.isArray(json.meetings) ? json.meetings : []);
        setOperationalEvents(Array.isArray(json.operationalEvents) ? json.operationalEvents : []);
        setHolidays(Array.isArray(json.holidays) ? json.holidays : []);
        if (Array.isArray(json.weeklyOffs)) setWeeklyOffs(json.weeklyOffs);
        if (json.operationalSummary) setOperationalSummary(json.operationalSummary);
        if (withGooglePull && json.googleSyncResult) {
          if (json.googleSyncResult.synced) {
            setBanner({
              type: "ok",
              text: `Google Calendar synced (${json.googleSyncResult.importedCount || 0} new event(s) imported).`,
            });
          } else {
            setBanner({ type: "err", text: json.googleSyncResult.error || "Google Calendar sync skipped." });
          }
        }
      }
      if (tRes.ok) {
        const tj = await tRes.json();
        setInviteTargets({
          departments: Array.isArray(tj.departments) ? tj.departments : [],
          groups: Array.isArray(tj.groups) ? tj.groups : [],
          roles: Array.isArray(tj.roles) ? tj.roles : [],
        });
      }
    } finally {
      setLoading(false);
    }
  }, [scope]);

  const loadMeetStatus = useCallback(async (meetingId: string) => {
    setMeetStatusLoading(true);
    try {
      const r = await fetch(`/api/calendar?mode=meet_status&meetingId=${encodeURIComponent(meetingId)}`, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        setMeetStatus(j.status || null);
      } else {
        setMeetStatus(null);
      }
    } finally {
      setMeetStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMeetings();
  }, [loadMeetings]);

  // Conflict check whenever date/time/participants change while creating
  useEffect(() => {
    if (!createOpen || selectedParticipantIds.length === 0 || !dateStr || !startTime || !endTime) {
      setConflicts([]);
      return;
    }
    const startIso = `${dateStr}T${startTime}:00+05:30`;
    const endIso = `${dateStr}T${endTime}:00+05:30`;
    const ctrl = new AbortController();
    fetch(
      `/api/calendar?mode=conflicts&startAt=${encodeURIComponent(startIso)}&endAt=${encodeURIComponent(endIso)}&userIds=${encodeURIComponent(selectedParticipantIds.join(","))}`,
      { signal: ctrl.signal }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.conflicts) setConflicts(j.conflicts);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [createOpen, selectedParticipantIds, dateStr, startTime, endTime]);

  const weekGridDays = useMemo(() => {
    const d = new Date(`${anchorDate}T00:00:00Z`);
    const dow = Number.isNaN(d.getTime()) ? 0 : d.getUTCDay();
    const start = shiftIsoDate(anchorDate, -dow);
    return Array.from({ length: 7 }, (_, i) => shiftIsoDate(start, i));
  }, [anchorDate]);

  const monthGridDays = useMemo(() => {
    const ym = anchorDate.slice(0, 7);
    const first = new Date(`${ym}-01T00:00:00Z`);
    if (Number.isNaN(first.getTime())) return [] as string[];
    const start = shiftIsoDate(`${ym}-01`, -first.getUTCDay());
    const nextMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const totalNeeded = first.getUTCDay() + nextMonth.getUTCDate() > 35 ? 42 : 35;
    return Array.from({ length: totalNeeded }, (_, i) => shiftIsoDate(start, i));
  }, [anchorDate]);

  const expandedMeetings = useMemo(() => {
    const expanded: any[] = [];
    for (const m of meetings) {
      expanded.push(m);
      if (m.status === "scheduled" && (m.recurrence_rule === "WEEKLY" || m.recurrence_rule === "MONTHLY")) {
        const origStart = new Date(m.start_at);
        const origEnd = new Date(m.end_at);
        const stepCount = m.recurrence_rule === "WEEKLY" ? 8 : 3;
        for (let k = 1; k <= stepCount; k++) {
          const ns = new Date(origStart);
          const ne = new Date(origEnd);
          if (m.recurrence_rule === "WEEKLY") {
            ns.setDate(ns.getDate() + k * 7);
            ne.setDate(ne.getDate() + k * 7);
          } else {
            ns.setMonth(ns.getMonth() + k);
            ne.setMonth(ne.getMonth() + k);
          }
          expanded.push({
            ...m,
            id: `${m.id}__occ_${k}`,
            parentMeetingId: m.id,
            start_at: ns.toISOString(),
            end_at: ne.toISOString(),
            isRecurrenceOccurrence: true,
          });
        }
      }
    }
    return expanded;
  }, [meetings]);

  const attributeMatchedMeetings = useMemo(() => {
    if (categoryFilter !== "all" && categoryFilter !== "meeting") return [];
    if (overdueOnly) return [];
    const q = searchText.trim().toLowerCase();
    return expandedMeetings.filter((m) => {
      if (employeeFilter !== "all") {
        const isOrg = m.organizer_user_id === employeeFilter;
        const isPart = Array.isArray(m.participants) && m.participants.some((p: any) => p.userId === employeeFilter);
        if (!isOrg && !isPart) return false;
      }
      if (q) {
        const hay = `${m.title || ""} ${m.agenda || ""} ${m.organizer_name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [expandedMeetings, categoryFilter, employeeFilter, overdueOnly, searchText]);

  const displayedMeetings = useMemo(() => {
    const { start: mStart, end: mEnd } = getMonthBounds(anchorDate);
    const wStart = weekGridDays[0] || anchorDate;
    const wEnd = weekGridDays[6] || anchorDate;
    return attributeMatchedMeetings
      .filter((m) => {
        const mStartIst = toIstDateIso(m.start_at);
        const mEndRaw = toIstDateIso(m.end_at || m.start_at);
        const mEndIst = mEndRaw >= mStartIst ? mEndRaw : mStartIst;
        if (!mStartIst) return false;
        if (viewMode === "day") {
          return mStartIst <= anchorDate && anchorDate <= mEndIst;
        }
        if (viewMode === "week") {
          return mEndIst >= wStart && mStartIst <= wEnd;
        }
        // Month and Agenda both strictly scope to the displayed calendar month [mStart, mEnd]
        return mEndIst >= mStart && mStartIst <= mEnd;
      })
      .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  }, [attributeMatchedMeetings, viewMode, anchorDate, weekGridDays]);

  const holidayByDate = useMemo(() => {
    const map = new Map<string, CompanyHolidayItem[]>();
    for (const h of holidays) {
      const k = String(h.holiday_date || "").slice(0, 10);
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(h);
    }
    return map;
  }, [holidays]);

  const createDateHolidayWarning = useMemo(() => {
    if (!dateStr) return "";
    const list = holidayByDate.get(dateStr) || [];
    const workingOverride = list.some((h) => h.is_working_exception);
    const activeHol = list.filter((h) => !h.is_working_exception);
    if (activeHol.length > 0) return `Company Holiday: ${activeHol.map((h) => h.name).join(", ")}`;
    const dt = new Date(`${dateStr}T00:00:00Z`);
    if (!workingOverride && !Number.isNaN(dt.getTime()) && weeklyOffs.includes(dt.getUTCDay())) {
      return "Selected date is a configured Weekly Off.";
    }
    return "";
  }, [dateStr, holidayByDate, weeklyOffs]);

  const availableDepartments = useMemo(() => {
    const s = new Set<string>();
    for (const ev of operationalEvents) {
      if (ev.department) s.add(String(ev.department));
    }
    return Array.from(s).sort();
  }, [operationalEvents]);

  const attributeFilteredOpEvents = useMemo(() => {
    if (isMeetingsMode) return [];
    const q = searchText.trim().toLowerCase();
    return operationalEvents.filter((ev) => {
      if (categoryFilter === "meeting") return false;
      if (categoryFilter !== "all" && ev.category !== categoryFilter) return false;
      if (employeeFilter !== "all" && ev.assigneeUserId !== employeeFilter) return false;
      if (departmentFilter !== "all" && String(ev.department || "") !== departmentFilter) return false;
      if (overdueOnly && !ev.isOverdue) return false;
      if (q) {
        const hay = `${ev.title} ${ev.subtitle} ${ev.clientName || ""} ${ev.assigneeName || ""} ${(ev.teamNames || []).join(" ")} ${ev.orderNo || ""} ${ev.projectNo || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [isMeetingsMode, operationalEvents, categoryFilter, employeeFilter, departmentFilter, overdueOnly, searchText]);

  const filteredOperationalEvents = useMemo(() => {
    const { start: mStart, end: mEnd } = getMonthBounds(anchorDate);
    const wStart = weekGridDays[0] || anchorDate;
    const wEnd = weekGridDays[6] || anchorDate;
    return attributeFilteredOpEvents
      .filter((ev) => {
        const evStart = toIstDateIso(ev.date);
        if (!evStart) return false;
        const evEndRaw = toIstDateIso(ev.endDate || ev.date);
        const evEnd = evEndRaw >= evStart ? evEndRaw : evStart;
        if (viewMode === "day") return evStart <= anchorDate && anchorDate <= evEnd;
        if (viewMode === "week") return evEnd >= wStart && evStart <= wEnd;
        // Month and Agenda both strictly scope to displayed month [mStart, mEnd]
        return evEnd >= mStart && evStart <= mEnd;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }, [attributeFilteredOpEvents, viewMode, anchorDate, weekGridDays]);

  async function handleRescheduleOperationalItem(ev: UnifiedOperationalEvent, confirmHolidayException = false) {
    if (!reschedOpDate) return;
    setBusy(true);
    setHolidayConfirmErr("");
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...getCalendarTabHeaders() },
        body: JSON.stringify({
          action: "reschedule_item",
          sourceTable: ev.sourceTable,
          sourceId: ev.sourceId,
          newDate: reschedOpDate,
          newEndDate: reschedOpEndDate && reschedOpEndDate >= reschedOpDate ? reschedOpEndDate : reschedOpDate,
          reason: reschedOpReason.trim(),
          confirmHolidayException,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 409 && j.code === "HOLIDAY_WARNING") {
        setHolidayConfirmErr(j.error || "Selected date falls on a holiday or weekly off.");
        return;
      }
      if (!res.ok) {
        setBanner({ type: "err", text: j.error || "Failed to reschedule item." });
        return;
      }
      setHolidayConfirmErr("");
      setBanner({ type: "ok", text: `Rescheduled "${ev.title}" to ${reschedOpDate}.` });
      const effEnd = reschedOpEndDate && reschedOpEndDate >= reschedOpDate ? reschedOpEndDate : reschedOpDate;
      setSelectedOpEvent((prev) => (prev ? { ...prev, date: reschedOpDate, endDate: effEnd } : prev));
      await loadMeetings();
    } finally {
      setBusy(false);
    }
  }

  const skipNextSlotResetRef = useRef(false);

  useEffect(() => {
    const restored = peekPendingMeetAction(currentUser.id);
    if (restored && restored.returnView === "calendar") {
      clearPendingMeetAction(currentUser.id);
      if (restored.kind === "schedule") {
        if (restored.title) setTitle(restored.title);
        if (restored.agenda) setAgenda(restored.agenda);
        if (restored.dateStr || restored.startTimeStr || restored.durationMinutes) {
          skipNextSlotResetRef.current = true;
        }
        if (restored.dateStr) setDateStr(restored.dateStr);
        if (restored.startTimeStr) setStartTime(restored.startTimeStr);
        if (restored.durationMinutes) setScheduleDurationMins(restored.durationMinutes);
        if (Array.isArray(restored.participantUserIds)) setSelectedParticipantIds(restored.participantUserIds);
        setCreateOpen(true);
      } else if (restored.kind === "meet_now") {
        setBanner({ type: "ok", text: "Google Meet connected — click Meet Now again to start your room." });
      }
    }
  }, [currentUser.id]);

  useEffect(() => {
    if (!createOpen) return;
    if (skipNextSlotResetRef.current) {
      skipNextSlotResetRef.current = false;
    } else {
      const slot = getNextValidIstSlot(45, 15);
      setDateStr(slot.dateStr);
      setStartTime(slot.startTime);
      setEndTime(slot.endTime);
      setScheduleDurationMins(45);
    }
    fetch("/api/integrations/google?action=status&scope=personal", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setOrganizerGoogleConnected(Boolean(d.personal?.connected));
          setOrganizerGoogleEmail(String(d.personal?.googleEmail || ""));
          setZohoSenderAvailable(Boolean(d.zohoSender?.available));
          setZohoSenderEmail(String(d.zohoSender?.email || ""));
        }
      })
      .catch(() => {});
  }, [createOpen]);

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    if (isPastIstDateTime(dateStr, startTime)) {
      setBanner({ type: "err", text: "Cannot schedule a meeting in the past. Pick an upcoming IST time slot." });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const startAt = `${dateStr}T${startTime}:00+05:30`;
      const endAt = `${dateStr}T${endTime}:00+05:30`;
      const extList = externalEmails
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s.toLowerCase() !== String(currentUser.email || "").toLowerCase());
      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          meetingType,
          startAt,
          endAt,
          timezone: "Asia/Kolkata",
          location: location.trim(),
          manualMeetLink: manualMeetLink.trim(),
          agenda: agenda.trim(),
          recurrenceRule,
          reminderMinutes,
          inviteDepartmentId: inviteDepartmentId || undefined,
          inviteRole: inviteRole || undefined,
          inviteGroupId: inviteGroupId || undefined,
          participantIds: selectedParticipantIds,
          externalInvites: extList,
          sendZohoInvite: Boolean(sendZohoInvite && zohoSenderAvailable),
          addAttendeesToGoogleCalendar: false,
          idempotencyKey: `ui_${currentUser.id}_${dateStr}_${startTime}_${title.trim().slice(0, 24)}`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (
          json.code === "GOOGLE_EMPLOYEE_NOT_CONNECTED" ||
          json.code === "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
        ) {
          setPendingKind("schedule");
          setOnboardingErr(json.error || null);
          setOnboardingOpen(true);
          return;
        }
        setBanner({ type: "err", text: json.error || "Failed to schedule meeting." });
        return;
      }
      setCreateOpen(false);
      setTitle("");
      setAgenda("");
      setManualMeetLink("");
      setLocation("");
      setInviteDepartmentId("");
      setInviteRole("");
      setInviteGroupId("");
      setReminderMinutes([15, 5]);
      setSelectedParticipantIds([]);
      setBanner({
        type: "ok",
        text:
          json.sync?.status === "synced"
            ? "Meeting scheduled and synchronized with Google Calendar."
            : json.sync?.status === "sync_failed"
            ? `Meeting scheduled locally (Google sync failed: ${json.sync?.error || "error"}; manual/location preserved).`
            : "Meeting scheduled in Asia/Kolkata (IST).",
      });
      await loadMeetings();
    } finally {
      setBusy(false);
    }
  }

  async function handleRsvp(meetingId: string, rsvpStatus: "accepted" | "declined" | "tentative") {
    const res = await fetch("/api/calendar", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "rsvp", meetingId, rsvpStatus }),
    });
    if (res.ok) {
      await loadMeetings();
    }
  }

  async function handleSaveNotes(meetingId: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_notes",
          meetingId,
          notesText: notesDraft,
          decisionsText: decisionsDraft,
          followUpActions: followUpsDraft,
        }),
      });
      if (res.ok) {
        setBanner({ type: "ok", text: "Meeting notes, decisions & follow-ups saved." });
        await loadMeetings();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRescheduleMeeting(meetingId: string) {
    if (!reschedDate || !reschedStart || !reschedEnd) return;
    setBusy(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reschedule",
          meetingId,
          startAt: `${reschedDate}T${reschedStart}:00+05:30`,
          endAt: `${reschedDate}T${reschedEnd}:00+05:30`,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setRescheduleOpen(false);
        setBanner({ type: "ok", text: "Meeting rescheduled and attendees notified." });
        await loadMeetings();
      } else {
        setBanner({ type: "err", text: j.error || "Failed to reschedule meeting." });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryGoogleSync(meetingId: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry_google_sync", meetingId }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.success) {
        setBanner({ type: "ok", text: "Synchronized with Google Calendar & Meet." });
      } else {
        setBanner({ type: "err", text: j.sync?.error || j.error || "Google Calendar sync still unavailable." });
      }
      await loadMeetings();
    } finally {
      setBusy(false);
    }
  }

  async function handleMeetNow() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "meet_now",
          title: `Instant Google Meet — ${currentUser.name}`,
          durationMinutes: 45,
          timezone: "Asia/Kolkata",
          idempotencyKey: `meet_now_${currentUser.id}_${Math.floor(Date.now() / 15000)}`,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          j.code === "GOOGLE_EMPLOYEE_NOT_CONNECTED" ||
          j.code === "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
        ) {
          setPendingKind("meet_now");
          setOnboardingErr(j.error || null);
          setOnboardingOpen(true);
          return;
        }
        setBanner({ type: "err", text: j.error || "Unable to create Google Meet space." });
        return;
      }
      if (j.meeting) {
        setSelectedMeeting(j.meeting);
        void loadMeetStatus(j.meeting.id);
      }
      setBanner({ type: "ok", text: "Google Meet space created and ready to join." });
      await loadMeetings();
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinExistingLink(e: React.FormEvent) {
    e.preventDefault();
    if (!joinLinkInput.trim()) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join_existing_link",
          title: joinTitleInput.trim() || "Joined Google Meet",
          manualMeetLink: joinLinkInput.trim(),
          idempotencyKey: `join_link_${currentUser.id}_${Math.floor(Date.now() / 15000)}`,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: "err", text: j.error || "Invalid Google Meet link." });
        return;
      }
      setJoinLinkOpen(false);
      setJoinLinkInput("");
      setJoinTitleInput("");
      if (j.meeting?.meet_link && typeof window !== "undefined") {
        window.open(j.meeting.meet_link, "_blank", "noopener,noreferrer");
      }
      await loadMeetings();
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateHostAccess(meetingId: string, accessType: "OPEN" | "TRUSTED" | "RESTRICTED") {
    setBusy(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "host_controls", meetingId, accessType }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({ type: "err", text: j.error || "Host access update unsupported or failed." });
      } else {
        setBanner({ type: "ok", text: `Room access updated to ${j.accessType}.` });
        void loadMeetStatus(meetingId);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelMeeting(meetingId: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", meetingId }),
      });
      if (res.ok) {
        setSelectedMeeting(null);
        await loadMeetings();
      }
    } finally {
      setBusy(false);
    }
  }

  const monthLabel = new Date(`${anchorDate.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const activeCalendarFilterCount =
    (scope !== "personal" ? 1 : 0) +
    (categoryFilter !== "all" ? 1 : 0) +
    (employeeFilter !== "all" ? 1 : 0) +
    (departmentFilter !== "all" ? 1 : 0) +
    (overdueOnly ? 1 : 0) +
    (searchText.trim() ? 1 : 0);

  const todayCompanyIso = getTodayIstIso();
  const upcomingWindowEndIso = shiftIsoDate(todayCompanyIso, 6);

  const upcomingNext7 = useMemo(() => {
    const todayIso = getTodayIstIso();
    const endIso = shiftIsoDate(todayIso, 6);
    const nowMs = Date.now();
    const items: Array<{
      id: string;
      kind: "meeting" | "op";
      dateIso: string;
      title: string;
      subtitle: string;
      badge: string;
      category: string;
      isOverdue?: boolean;
      raw: any;
    }> = [];
    for (const m of attributeMatchedMeetings) {
      if (m.status === "cancelled" || m.status === "completed") continue;
      const endMs = new Date(m.end_at || m.start_at).getTime();
      if (!Number.isNaN(endMs) && endMs < nowMs) continue; // Exclude expired meetings
      const mStartIst = toIstDateIso(m.start_at);
      const mEndRaw = toIstDateIso(m.end_at || m.start_at);
      const mEndIst = mEndRaw >= mStartIst ? mEndRaw : mStartIst;
      if (!mStartIst || mEndIst < todayIso || mStartIst > endIso) continue;
      items.push({
        id: `m_${m.id}`,
        kind: "meeting",
        dateIso: mStartIst < todayIso ? todayIso : mStartIst,
        title: m.title,
        subtitle: m.meet_link ? "Google Meet" : m.location || "Meeting",
        badge: "Scheduled",
        category: "meeting",
        raw: m,
      });
    }
    for (const ev of attributeFilteredOpEvents) {
      if (ev.isCompleted) continue; // Exclude completed/expired events
      const evStart = toIstDateIso(ev.date);
      if (!evStart) continue;
      const evEndRaw = toIstDateIso(ev.endDate || ev.date);
      const evEnd = evEndRaw >= evStart ? evEndRaw : evStart;
      if (evEnd < todayIso || evStart > endIso) continue;
      items.push({
        id: `op_${ev.id}`,
        kind: "op",
        dateIso: evStart < todayIso ? todayIso : evStart,
        title: ev.title,
        subtitle: ev.clientName ? `${ev.clientName}${ev.department ? ` · ${ev.department}` : ""}` : ev.department || ev.categoryLabel || "Operations",
        badge: ev.isHoliday ? "Holiday" : ev.status || "Scheduled",
        category: ev.category,
        isOverdue: false,
        raw: ev,
      });
    }
    items.sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.title.localeCompare(b.title));
    return items.slice(0, 200);
  }, [attributeMatchedMeetings, attributeFilteredOpEvents]);

  const periodHeadingLabel =
    viewMode === "day"
      ? `${anchorDate} (${monthLabel})`
      : viewMode === "week"
      ? `${weekGridDays[0]?.slice(5) || ""} – ${weekGridDays[6]?.slice(5) || ""} · ${monthLabel}`
      : monthLabel;

  const workspaceHeading = isMeetingsMode
    ? "Meetings"
    : isCalendarOnlyMode
    ? "Calendar"
    : "Calendar & Meetings";

  return (
    <div className="flex flex-col gap-2 min-w-0 md:flex-1 md:min-h-0 md:h-full">
      {/* Row 1: Compact Title + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[15px] sm:text-[16px] font-semibold tracking-tight truncate">{workspaceHeading}</h1>
          {isMeetingsMode && (
            <span className={`hidden sm:inline text-[11px] ${mutedCls}`}>
              Google Meet &amp; Official Invites
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canCreate && isMeetingsMode && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleMeetNow()}
              className={`h-[30px] px-2.5 rounded-[6px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${subCls}`}
            >
              <Video className="w-3.5 h-3.5" /> Meet Now
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              data-testid="calendar-new-meeting-btn"
              onClick={() => setCreateOpen((v) => !v)}
              className="h-[30px] px-2.5 sm:px-3 rounded-[6px] bg-[#080808] dark:bg-[#E7EDF2] text-[#FFFFFF] dark:text-[#111418] hover:opacity-92 text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> {isMeetingsMode ? "New Meeting" : "New Event"}
            </button>
          )}
          <ContextualReportMenu
            reportType="calendar_activities"
            filters={{
              department: departmentFilter !== "all" ? departmentFilter : undefined,
              search: searchText.trim() || undefined,
              fromDate: `${anchorDate.slice(0, 7)}-01`,
            }}
            isDark={isDark}
            testId="calendar-report-overflow"
            label="Calendar report & quick actions"
            extraItems={[
              {
                id: "cal_refresh",
                label: isMeetingsMode ? "Refresh Meetings" : "Refresh Calendar",
                icon: RefreshCw,
                onClick: () => void loadMeetings(false),
              },
              ...(canManageAll
                ? [
                    {
                      id: "cal_google_sync",
                      label: "Sync Google Calendar",
                      icon: CalendarIcon,
                      onClick: () => void loadMeetings(true),
                    },
                  ]
                : []),
              ...(canCreate
                ? [
                    {
                      id: "cal_meet_now",
                      label: "Meet Now (Instant Room)",
                      icon: Video,
                      testId: "calendar-meet-now-btn",
                      onClick: () => void handleMeetNow(),
                    },
                    {
                      id: "cal_join_link",
                      label: "Join via Meet Link",
                      icon: Link2,
                      onClick: () => setJoinLinkOpen((v) => !v),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </div>

      {/* Row 2: Ultra-Compact Responsive Toolbar (Zero Clipping on 320px/390px) */}
      <div className={`border rounded-[8px] px-2 py-1.5 flex flex-wrap items-center justify-between gap-1.5 shrink-0 ${cardCls}`}>
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            aria-label="Previous Period"
            onClick={() =>
              setAnchorDate((d) =>
                viewMode === "month" || viewMode === "agenda"
                  ? shiftIsoMonth(d, -1)
                  : shiftIsoDate(d, viewMode === "week" ? -7 : -1)
              )
            }
            className={`h-[28px] w-[28px] rounded-[6px] border inline-flex items-center justify-center shrink-0 cursor-pointer ${subCls}`}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[12.5px] sm:text-[13px] font-semibold px-1 truncate min-w-0 text-center" data-testid="calendar-period-label">
            {periodHeadingLabel}
          </span>
          <button
            type="button"
            aria-label="Next Period"
            onClick={() =>
              setAnchorDate((d) =>
                viewMode === "month" || viewMode === "agenda"
                  ? shiftIsoMonth(d, 1)
                  : shiftIsoDate(d, viewMode === "week" ? 7 : 1)
              )
            }
            className={`h-[28px] w-[28px] rounded-[6px] border inline-flex items-center justify-center shrink-0 cursor-pointer ${subCls}`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setAnchorDate(getTodayIstIso())}
            className={`h-[28px] px-2 rounded-[6px] border text-[11px] font-medium shrink-0 cursor-pointer ${subCls}`}
          >
            Today
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {(["day", "week", "month", "agenda"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setViewMode(m)}
              className={`h-[28px] px-2 rounded-[6px] border text-[11px] font-medium capitalize cursor-pointer ${
                viewMode === m
                  ? "bg-[#080808] dark:bg-[#E7EDF2] text-[#FFFFFF] dark:text-[#111418] border-[#080808] dark:border-[#E7EDF2]"
                  : `${subCls} ${mutedCls}`
              }`}
            >
              {m}
            </button>
          ))}
          <CompactFilterPopover
            title="Calendar Filters"
            activeCount={activeCalendarFilterCount}
            isDark={isDark}
            testIdPrefix="calendar-filter"
            onClear={() => {
              setScope("personal");
              setCategoryFilter("all");
              setEmployeeFilter("all");
              setDepartmentFilter("all");
              setOverdueOnly(false);
              setSearchText("");
            }}
          >
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Calendar Scope</span>
                <select value={scope} onChange={(e) => setScope(e.target.value as any)} className={`w-full h-8 px-2 rounded-[6px] border text-[12px] ${inputCls}`}>
                  <option value="personal">Personal Calendar</option>
                  <option value="department">Department Calendar</option>
                  {canManageAll && <option value="company">Company Calendar</option>}
                </select>
              </label>
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Category</span>
                <select aria-label="Filter Category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={`w-full h-8 px-2 rounded-[6px] border text-[12px] ${inputCls}`}>
                  <option value="all">All Modules &amp; Activities</option>
                  <option value="meeting">Meetings &amp; Google Meet</option>
                  <option value="order_stage">Order Schedule Stages</option>
                  <option value="task">Tasks &amp; Deadlines</option>
                  <option value="crm_visit">CRM Site Visits</option>
                  <option value="drawing">Design &amp; Drawings</option>
                  <option value="procurement">Procurement &amp; Imports</option>
                  <option value="production">Production &amp; QC</option>
                  <option value="dispatch">Dispatch &amp; Challans</option>
                  <option value="installation">Installation &amp; Handover</option>
                  <option value="service">Service &amp; AMC</option>
                  <option value="followup">Payment Follow-Ups</option>
                  <option value="leave">Approved Leave</option>
                  <option value="holiday">Company Holidays</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Employee</span>
                <select aria-label="Filter Employee" value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)} className={`w-full h-8 px-2 rounded-[6px] border text-[12px] ${inputCls}`}>
                  <option value="all">All Employees</option>
                  {directoryUsers.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </label>
              {availableDepartments.length > 0 && (
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${mutedCls}`}>Department</span>
                  <select aria-label="Filter Department" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)} className={`w-full h-8 px-2 rounded-[6px] border text-[12px] ${inputCls}`}>
                    <option value="all">All Departments</option>
                    {availableDepartments.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${mutedCls}`}>Search</span>
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Order, project, task, meeting..."
                  className={`w-full h-8 px-2 rounded-[6px] border text-[12px] ${inputCls}`}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 text-[11.5px] cursor-pointer">
                  <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
                  <span>Overdue only ({operationalSummary.overdue})</span>
                </label>
                {(canManageAll || hasPermission(currentUser, "hr.attendance_manage")) && onNavigateModule && (
                  <button
                    type="button"
                    onClick={() => onNavigateModule("people", { tab: "holidays" })}
                    className={`h-7 px-2 rounded-[6px] border text-[11px] font-medium cursor-pointer ${subCls}`}
                  >
                    Holidays ({holidays.filter((h) => !h.is_working_exception).length})
                  </button>
                )}
              </div>
            </div>
          </CompactFilterPopover>
        </div>
      </div>

      {joinLinkOpen && (
        <form onSubmit={handleJoinExistingLink} className={`border rounded-[6px] p-3 flex flex-wrap items-center gap-2 ${cardCls}`}>
          <input
            type="text"
            value={joinTitleInput}
            onChange={(e) => setJoinTitleInput(e.target.value)}
            placeholder="Meeting title (optional)"
            className={`h-8 px-2.5 rounded-[5px] border text-[12px] w-48 ${inputCls}`}
          />
          <input
            type="url"
            required
            value={joinLinkInput}
            onChange={(e) => setJoinLinkInput(e.target.value)}
            placeholder="https://meet.google.com/xxx-yyyy-zzz"
            className={`h-8 px-2.5 rounded-[5px] border text-[12px] flex-1 min-w-[220px] ${inputCls}`}
          />
          <button
            type="submit"
            disabled={busy || !joinLinkInput.trim()}
            className="h-8 px-3 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer"
          >
            Open &amp; Log Meet
          </button>
          <button type="button" onClick={() => setJoinLinkOpen(false)} className={`h-8 px-2.5 rounded-[5px] border text-[12px] cursor-pointer ${subCls}`}>
            Cancel
          </button>
        </form>
      )}

      {/* Schedule Form */}
      {createOpen && (
        <form onSubmit={handleCreateMeeting} className={`border rounded-[6px] p-3.5 space-y-3 shrink-0 md:max-h-[58vh] md:overflow-y-auto ${cardCls}`}>
          <div className="flex items-center justify-between">
            <h4 className="text-[13px] font-semibold flex items-center gap-1.5">
              <CalendarIcon className="w-4 h-4" /> New Meeting (IST · Asia/Kolkata)
            </h4>
            <button type="button" onClick={() => setCreateOpen(false)} className={`p-1 cursor-pointer ${mutedCls}`}>
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className={mutedCls}>Quick Presets:</span>
            {[
              "Quotation Technical Review",
              "Payment Milestone Follow-Up",
              "Dispatch & Store Inspection",
              "Weekly Management Review",
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTitle(preset)}
                className={`h-6 px-2 rounded border text-[10px] cursor-pointer ${subCls}`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[12px]">
            <label className="sm:col-span-2 space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Meeting Title *</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Weekly Operations & Dispatch Sync"
                className={`w-full h-8 px-2.5 rounded-[5px] border text-[12px] ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Format</span>
              <select
                value={meetingType}
                onChange={(e) => setMeetingType(e.target.value as any)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="online">Online (Google Meet / Link)</option>
                <option value="physical">Physical Location</option>
                <option value="hybrid">Hybrid (Room + Meet)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Recurrence</span>
              <select
                value={recurrenceRule}
                onChange={(e) => setRecurrenceRule(e.target.value)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="">One-time</option>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Date</span>
              <input
                type="date"
                min={getNextValidIstSlot(15, 15).dateStr}
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Start (IST)</span>
              <input
                type="time"
                value={startTime}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartTime(val);
                  if (val) setEndTime(addMinutesToIstTime(dateStr, val, scheduleDurationMins));
                }}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              />
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>End (IST)</span>
              <div className="flex items-center gap-1">
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={`flex-1 h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`} />
                <select
                  aria-label="Meeting duration preset"
                  value={scheduleDurationMins}
                  onChange={(e) => {
                    const dur = Number(e.target.value);
                    setScheduleDurationMins(dur);
                    setEndTime(addMinutesToIstTime(dateStr, startTime, dur));
                  }}
                  className={`h-8 px-1.5 rounded-[5px] border text-[11px] ${inputCls}`}
                >
                  <option value={15}>15m</option>
                  <option value={30}>30m</option>
                  <option value={45}>45m</option>
                  <option value={60}>60m</option>
                  <option value={90}>90m</option>
                </select>
              </div>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Location / Room</span>
              <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Conference Room / Client Site" className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`} />
            </label>
          </div>
          {createDateHolidayWarning && (
            <div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11.5px] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{createDateHolidayWarning} — You may still proceed if intentionally scheduling on an off day.</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Manual Google Meet Link Fallback (Optional)</span>
              <input type="url" value={manualMeetLink} onChange={(e) => setManualMeetLink(e.target.value)} placeholder="https://meet.google.com/..." className={`w-full h-8 px-2.5 rounded-[5px] border text-[12px] ${inputCls}`} />
            </label>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] ${mutedCls}`}>External Invitees (comma separated)</span>
                <button
                  type="button"
                  onClick={() => setContactPickerOpen(true)}
                  className={`text-[10.5px] inline-flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer ${subCls}`}
                >
                  <UsersRound className="w-3 h-3" /> Pick from Google / Directory
                </button>
              </div>
              <input type="text" value={externalEmails} onChange={(e) => setExternalEmails(e.target.value)} placeholder="client@example.com" className={`w-full h-8 px-2.5 rounded-[5px] border text-[12px] ${inputCls}`} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[12px]">
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Invite Department</span>
              <select
                value={inviteDepartmentId}
                onChange={(e) => setInviteDepartmentId(e.target.value)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="">None</option>
                {inviteTargets.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Invite Role</span>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="">None</option>
                {inviteTargets.roles.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className={`text-[11px] ${mutedCls}`}>Invite aConnect Group / Channel</span>
              <select
                value={inviteGroupId}
                onChange={(e) => setInviteGroupId(e.target.value)}
                className={`w-full h-8 px-2 rounded-[5px] border text-[12px] ${inputCls}`}
              >
                <option value="">None</option>
                {inviteTargets.groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </label>
            <div className="space-y-1">
              <span className={`text-[11px] block ${mutedCls}`}>Reminders (Before Start)</span>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {[5, 15, 30, 60].map((mins) => {
                  const active = reminderMinutes.includes(mins);
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() =>
                        setReminderMinutes((prev) =>
                          prev.includes(mins) ? prev.filter((x) => x !== mins) : [...prev, mins]
                        )
                      }
                      className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${
                        active ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]" : subCls
                      }`}
                    >
                      {mins}m
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`text-[11px] ${mutedCls}`}>Invite ERP Employees ({selectedParticipantIds.length} selected)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Search employee or role..."
                  className={`h-7 px-2 rounded border text-[11px] w-44 ${inputCls}`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setSelectedParticipantIds(
                      directoryUsers.filter((u) => u.id !== currentUser.id).map((u) => u.id)
                    )
                  }
                  className={`h-7 px-2 rounded border text-[10.5px] cursor-pointer ${subCls}`}
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedParticipantIds([])}
                  className={`h-7 px-2 rounded border text-[10.5px] cursor-pointer ${subCls}`}
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded border border-[#DADADA] dark:border-[#363636]">
              {directoryUsers
                .filter((u) => u.id !== currentUser.id)
                .filter((u) => {
                  const q = empSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    u.name.toLowerCase().includes(q) ||
                    u.email.toLowerCase().includes(q) ||
                    u.role.toLowerCase().includes(q)
                  );
                })
                .map((u) => {
                  const sel = selectedParticipantIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setSelectedParticipantIds((prev) =>
                          prev.includes(u.id) ? prev.filter((x) => x !== u.id) : [...prev, u.id]
                        )
                      }
                      className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                        sel
                          ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                          : `${subCls} ${mutedCls}`
                      }`}
                    >
                      {u.name}
                    </button>
                  );
                })}
            </div>
            {selectedParticipantIds.length >= 2 && (
              <div className={`text-[10.5px] ${mutedCls}`}>
                Note: Free Google Meet sessions with 3+ participants are subject to Google&apos;s 60-minute duration limit.
              </div>
            )}
          </div>

          {conflicts.length > 0 && (
            <div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-500">
              Scheduling Conflict Warning: {conflicts.map((c) => `${c.user_name} (${c.title})`).join(", ")}
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[11px] ${mutedCls}`}>Agenda / Notes</span>
              <AiAssistControl
                theme={theme}
                contextType="meeting_agenda"
                draftText={agenda}
                onApply={(next, kind) =>
                  setAgenda((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                }
                contextData={{ meetingTitle: title, meetingTime: `${dateStr} ${startTime} IST` }}
                testId="calendar-agenda-ai-btn"
              />
            </div>
            <textarea rows={2} value={agenda} onChange={(e) => setAgenda(e.target.value)} className={`w-full p-2 rounded-[5px] border text-[12px] ${inputCls}`} />
          </div>

          <div className="p-2 rounded border border-[#DADADA] dark:border-[#363636] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                <strong className="opacity-70">Google Host:</strong>{" "}
                {organizerGoogleConnected ? organizerGoogleEmail : "Not connected"}
              </span>
              <span>
                <strong className="opacity-70">Official Zoho Sender:</strong>{" "}
                {zohoSenderAvailable ? zohoSenderEmail : "Unavailable (Meet still works)"}
              </span>
            </div>
            <label className={`inline-flex items-center gap-1.5 ${zohoSenderAvailable ? "cursor-pointer" : "opacity-55"}`}>
              <input
                type="checkbox"
                disabled={!zohoSenderAvailable}
                checked={sendZohoInvite && zohoSenderAvailable}
                onChange={(e) => setSendZohoInvite(e.target.checked)}
              />
              <Mail className="w-3.5 h-3.5" />
              <span>Send official invites via Zoho Mail (suppress Google guest mail)</span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button type="submit" disabled={busy || !title.trim()} className="h-[30px] px-3.5 rounded-[5px] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[12px] font-medium cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5" />
              {busy ? "Scheduling..." : "Schedule Meeting"}
            </button>
          </div>
        </form>
      )}

      {/* Unified Calendar Grid + List + Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 md:flex-1 md:min-h-0">
        <div className="lg:col-span-8 space-y-2 min-w-0 md:min-h-0 md:overflow-y-auto md:pr-1" data-testid="calendar-main-content">
          {viewMode === "month" ? (
            <div className={`border rounded-[8px] overflow-hidden ${cardCls}`} data-testid="calendar-month-grid">
              <div className={`grid grid-cols-7 border-b text-[10.5px] text-center font-medium py-1 ${isDark ? "bg-[#232A31] border-[#373F48]" : "bg-[#F4F6F8] border-[#AAB1BA]"}`}>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, idx) => (
                  <div key={d} className={weeklyOffs.includes(idx) ? "text-rose-600 dark:text-rose-400" : mutedCls}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                {monthGridDays.map((dayIso) => {
                  const inMonth = dayIso.slice(0, 7) === anchorDate.slice(0, 7);
                  const dow = new Date(`${dayIso}T00:00:00Z`).getUTCDay();
                  const hols = (holidayByDate.get(dayIso) || []).filter((h) => !h.is_working_exception);
                  const isWorkingEx = (holidayByDate.get(dayIso) || []).some((h) => h.is_working_exception);
                  const isOffDay = !isWorkingEx && (hols.length > 0 || weeklyOffs.includes(dow));
                  const dayMtgs = displayedMeetings.filter(
                    (m) => new Date(new Date(m.start_at).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) === dayIso
                  );
                  const dayOps = filteredOperationalEvents.filter((ev) => ev.category !== "holiday" && eventOccursOnDay(ev, dayIso));
                  return (
                    <div
                      key={dayIso}
                      onClick={() => setAnchorDate(dayIso)}
                      className={`min-h-[54px] sm:min-h-[58px] p-1 text-[9.5px] space-y-0.5 cursor-pointer transition-colors overflow-hidden ${
                        dayIso === anchorDate
                          ? "ring-1 ring-inset ring-[#080808] dark:ring-[#E7EDF2]"
                          : isOffDay
                          ? "bg-rose-500/[0.06]"
                          : ""
                      } ${!inMonth ? "opacity-45" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-0.5">
                        <span className={`font-mono font-semibold ${hols.length > 0 || isOffDay ? "text-rose-600 dark:text-rose-400" : ""}`}>
                          {Number(dayIso.slice(8, 10))}
                        </span>
                        {hols.length > 0 && (
                          <span className="px-1 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[8.5px] truncate max-w-[54px]" title={hols[0].name}>
                            {hols[0].name}
                          </span>
                        )}
                      </div>
                      {hols.length === 0 && isOffDay && (
                        <div className="text-[8.5px] text-rose-600/90 dark:text-rose-400/90 leading-tight truncate">
                          Weekly off
                        </div>
                      )}
                      {dayMtgs.slice(0, 2).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOpEvent(null);
                            const realId = m.parentMeetingId || m.id;
                            const baseMtg = meetings.find((x) => x.id === realId) || m;
                            setSelectedMeeting(baseMtg);
                            setNotesDraft(baseMtg.notes_text || "");
                            setDecisionsDraft(baseMtg.decisions_text || "");
                            setFollowUpsDraft(Array.isArray(baseMtg.follow_up_actions) ? baseMtg.follow_up_actions : []);
                          }}
                          className={`w-full text-left px-1 py-0.5 rounded border truncate block cursor-pointer ${getCatBadgeCls("meeting")}`}
                        >
                          {m.title}
                        </button>
                      ))}
                      {dayOps.slice(0, 3).map((ev) => {
                        const spanTag = getMultiDaySpanLabel(ev, dayIso);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMeeting(null);
                              setSelectedOpEvent(ev);
                              setReschedOpDate(ev.date);
                              setReschedOpEndDate(ev.endDate || ev.date);
                              setHolidayConfirmErr("");
                            }}
                            title={`${ev.title}${ev.status ? ` · ${ev.status}` : ""}`}
                            className={`w-full text-left px-1 py-0.5 rounded border truncate block cursor-pointer ${getCatBadgeCls(ev.category, ev.isOverdue)}`}
                          >
                            {spanTag ? `[${spanTag}] ` : ""}{ev.title}
                          </button>
                        );
                      })}
                      {dayMtgs.length + dayOps.length > 5 && (
                        <div className="text-[8.5px] opacity-60">+{dayMtgs.length + dayOps.length - 5} more</div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className={`px-2.5 py-1 border-t border-[#AAB1BA] dark:border-[#373F48] text-[10px] flex items-center justify-between ${mutedCls}`}>
                <span>Red cells = Holidays / Weekly Offs</span>
                <span>Next 7 days: {operationalSummary.upcoming7d}</span>
              </div>
            </div>
          ) : viewMode === "week" ? (
            <div className="grid grid-cols-1 sm:grid-cols-7 gap-1.5" data-testid="calendar-week-grid">
              {weekGridDays.map((dayIso) => {
                const hols = (holidayByDate.get(dayIso) || []).filter((h) => !h.is_working_exception);
                const dow = new Date(`${dayIso}T00:00:00Z`).getUTCDay();
                const isOff = hols.length > 0 || weeklyOffs.includes(dow);
                const dayMtgs = displayedMeetings.filter(
                  (m) => new Date(new Date(m.start_at).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) === dayIso
                );
                const dayOps = filteredOperationalEvents.filter((ev) => ev.category !== "holiday" && eventOccursOnDay(ev, dayIso));
                return (
                  <div key={dayIso} className={`border rounded-[6px] p-2 space-y-1.5 min-h-[120px] min-w-0 ${isOff ? "border-rose-500/35 bg-rose-500/[0.04]" : cardCls}`}>
                    <div className="text-[11px] font-semibold flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-1">
                      <span className={isOff ? "text-rose-600 dark:text-rose-400" : ""}>{dayIso.slice(5)}</span>
                      {hols.length > 0 && <span className="text-[9px] text-rose-600 dark:text-rose-400 truncate max-w-[72px]">{hols[0].name}</span>}
                    </div>
                    {dayMtgs.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedOpEvent(null);
                          setSelectedMeeting(m);
                        }}
                        className={`w-full text-left p-1 rounded border text-[10px] cursor-pointer ${getCatBadgeCls("meeting")}`}
                      >
                        <div className="font-semibold truncate">{m.title}</div>
                      </button>
                    ))}
                    {dayOps.map((ev) => {
                      const spanTag = getMultiDaySpanLabel(ev, dayIso);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            setSelectedMeeting(null);
                            setSelectedOpEvent(ev);
                            setReschedOpDate(ev.date);
                            setReschedOpEndDate(ev.endDate || ev.date);
                            setHolidayConfirmErr("");
                          }}
                          className={`w-full text-left p-1 rounded border text-[10px] cursor-pointer ${getCatBadgeCls(ev.category, ev.isOverdue)}`}
                        >
                          <div className="font-semibold truncate">{ev.title}</div>
                          <div className="opacity-75 truncate">{spanTag ? `${spanTag} · ` : ""}{ev.categoryLabel}</div>
                        </button>
                      );
                    })}
                    {dayMtgs.length === 0 && dayOps.length === 0 && (
                      <div className="text-[10px] opacity-40">No events</div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2" data-testid={viewMode === "agenda" ? "calendar-agenda-list" : "calendar-day-list"}>
              {viewMode === "agenda" && (
                <div className={`px-2.5 py-1.5 rounded-[6px] border text-[11px] flex items-center justify-between ${subCls}`}>
                  <span className="font-semibold">Agenda · {monthLabel}</span>
                  <span className={mutedCls}>
                    {filteredOperationalEvents.length + displayedMeetings.length} item(s)
                  </span>
                </div>
              )}
              {viewMode === "day" && (holidayByDate.get(anchorDate) || []).filter((h) => !h.is_working_exception).length > 0 && (
                <div className="p-2.5 rounded-[6px] border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[12px] flex items-center justify-between">
                  <span className="font-semibold">
                    Holiday on {anchorDate}: {(holidayByDate.get(anchorDate) || []).map((h) => h.name).join(", ")}
                  </span>
                </div>
              )}

              {displayedMeetings.length === 0 && filteredOperationalEvents.length === 0 ? (
                <div className={`border rounded-[6px] p-6 text-center text-[12px] ${cardCls} ${mutedCls}`}>
                  No meetings or operational milestones found for this view and filter.
                </div>
              ) : (
                <>
                  {filteredOperationalEvents.map((ev) => (
                    <div
                      key={ev.id}
                      onClick={() => {
                        setSelectedMeeting(null);
                        setSelectedOpEvent(ev);
                        setReschedOpDate(ev.date);
                        setReschedOpEndDate(ev.endDate || ev.date);
                        setReschedOpReason("");
                        setHolidayConfirmErr("");
                      }}
                      className={`border rounded-[6px] p-2 cursor-pointer transition-colors ${
                        selectedOpEvent?.id === ev.id ? "border-[#080808] dark:border-white" : ""
                      } ${ev.isHoliday ? "border-rose-500/35 bg-rose-500/[0.05]" : cardCls}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${getCatBadgeCls(ev.category, ev.isOverdue)}`}>
                            {ev.categoryLabel}
                          </span>
                          <span className={`text-[12.5px] font-semibold truncate ${ev.isHoliday ? "text-rose-700 dark:text-rose-300" : ""}`}>
                            {ev.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[10.5px] shrink-0">
                          {ev.isOverdue && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold">Overdue</span>
                          )}
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${subCls}`}>{ev.status}</span>
                          <span className="font-mono">{ev.endDate && ev.endDate > ev.date ? `${ev.date} → ${ev.endDate}` : ev.date}</span>
                        </div>
                      </div>
                      <div className={`text-[11px] mt-1 flex flex-wrap gap-x-3 gap-y-0.5 ${mutedCls}`}>
                        {ev.clientName && <span>Customer: <strong>{ev.clientName}</strong></span>}
                        {ev.assigneeName && <span>Assigned: <strong>{ev.assigneeName}</strong></span>}
                        {ev.teamNames && ev.teamNames.length > 0 && <span>Team: {ev.teamNames.slice(0, 3).join(", ")}</span>}
                        {ev.orderNo && <span>Order: {ev.orderNo}</span>}
                        {ev.projectNo && <span>Project: {ev.projectNo}</span>}
                      </div>
                    </div>
                  ))}
                  {displayedMeetings.map((m) => {
              const myPart = Array.isArray(m.participants)
                ? m.participants.find((p: any) => p.userId === currentUser.id)
                : null;
              const startDisp = new Date(m.start_at).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              });
              const meetHref = m.meet_link || m.manual_meet_link;
              return (
                <div
                  key={m.id}
                  onClick={() => {
                    setSelectedOpEvent(null);
                    const realId = m.parentMeetingId || m.id;
                    const baseMtg = meetings.find((x) => x.id === realId) || m;
                    setSelectedMeeting(baseMtg);
                    setNotesDraft(baseMtg.notes_text || "");
                    setDecisionsDraft(baseMtg.decisions_text || "");
                    setFollowUpsDraft(Array.isArray(baseMtg.follow_up_actions) ? baseMtg.follow_up_actions : []);
                    setRescheduleOpen(false);
                    setReschedDate(new Date(baseMtg.start_at).toISOString().slice(0, 10));
                    if (baseMtg.meet_link || baseMtg.google_conference_id) {
                      void loadMeetStatus(baseMtg.id);
                    } else {
                      setMeetStatus(null);
                    }
                  }}
                  className={`border rounded-[6px] p-3 space-y-2 cursor-pointer transition-colors ${
                    selectedMeeting?.id === m.id ? "border-[#080808] dark:border-[#FFFFFF]" : ""
                  } ${cardCls}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold truncate">{m.title}</span>
                        {m.recurrence_rule && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border inline-flex items-center gap-0.5 ${subCls}`}>
                            <Repeat className="w-2.5 h-2.5" /> {m.recurrence_rule}
                          </span>
                        )}
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border uppercase ${subCls}`}>
                          {new Date(m.end_at).getTime() < Date.now() && m.status === "scheduled" ? "past" : m.status}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-0.5 flex flex-wrap items-center gap-3 ${mutedCls}`}>
                        <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> {startDisp} IST</span>
                        <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" /> {m.participants?.length || 1} attendees</span>
                        {m.location && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> {m.location}</span>}
                      </div>
                    </div>
                    {meetHref && m.status !== "cancelled" && (
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== "undefined" && navigator.clipboard) {
                              void navigator.clipboard.writeText(meetHref);
                              setBanner({ type: "ok", text: "Google Meet link copied." });
                            }
                          }}
                          className={`h-[28px] px-2 rounded-[5px] border text-[11px] inline-flex items-center gap-1 cursor-pointer ${subCls}`}
                          title="Copy Google Meet link"
                        >
                          <Copy className="w-3 h-3" /> Copy
                        </button>
                        <a
                          href={meetHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-[28px] px-2.5 rounded-[5px] border border-[#D4D4D8] dark:border-[#38383D] text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
                        >
                          <Video className="w-3 h-3" /> Join Meet <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>

                  {myPart && m.organizer_user_id !== currentUser.id && m.status === "scheduled" && (
                    <div className="flex items-center gap-1.5 pt-1" onClick={(e) => e.stopPropagation()}>
                      <span className={`text-[11px] mr-1 ${mutedCls}`}>RSVP ({myPart.rsvpStatus}):</span>
                      {(["accepted", "tentative", "declined"] as const).map((rv) => (
                        <button
                          key={rv}
                          type="button"
                          onClick={() => void handleRsvp(m.id, rv)}
                          className={`h-[26px] px-2 rounded border text-[11px] capitalize cursor-pointer ${
                            myPart.rsvpStatus === rv
                              ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                              : subCls
                          }`}
                        >
                          {rv}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
                </>
              )}
            </div>
          )}
        </div>

        {/* Right Panel: Selected Event Details OR Upcoming Next 7 Days */}
        <div className={`lg:col-span-4 border rounded-[8px] overflow-hidden flex flex-col h-fit md:max-h-full ${cardCls}`} data-testid="calendar-side-panel">
          {(selectedOpEvent || selectedMeeting) && (
            <div className="px-3 py-2 border-b border-[#AAB1BA] dark:border-[#373F48] flex items-center justify-between gap-2 shrink-0" data-testid="calendar-selected-detail-header">
              <span className="text-[12px] font-semibold tracking-tight">Selected Event Details</span>
              <button
                type="button"
                data-testid="calendar-back-to-upcoming-btn"
                onClick={() => {
                  setSelectedOpEvent(null);
                  setSelectedMeeting(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium opacity-80 hover:opacity-100 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Back to Upcoming
              </button>
            </div>
          )}
          <div className="p-3 space-y-3 flex-1 min-h-0 overflow-y-auto">
          {selectedOpEvent ? (
            <div className="space-y-2.5" data-testid="calendar-op-detail-panel">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${getCatBadgeCls(selectedOpEvent.category, selectedOpEvent.isOverdue)}`}>
                    {selectedOpEvent.categoryLabel}
                  </span>
                  <h4 className="text-[13px] font-semibold mt-1 break-words">{selectedOpEvent.title}</h4>
                  {selectedOpEvent.subtitle && (
                    <p className={`text-[11px] mt-0.5 ${mutedCls}`}>{selectedOpEvent.subtitle}</p>
                  )}
                </div>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${subCls}`}>{selectedOpEvent.status}</span>
              </div>

              <div className={`p-2 rounded border space-y-1 text-[11px] ${subCls}`}>
                <div>
                  <strong>{selectedOpEvent.endDate && selectedOpEvent.endDate > selectedOpEvent.date ? "Schedule Span:" : "Scheduled Date:"}</strong>{" "}
                  <span className="font-mono">
                    {selectedOpEvent.endDate && selectedOpEvent.endDate > selectedOpEvent.date
                      ? `${selectedOpEvent.date} → ${selectedOpEvent.endDate}`
                      : selectedOpEvent.date}
                  </span>
                </div>
                {selectedOpEvent.clientName && <div><strong>Customer:</strong> {selectedOpEvent.clientName}</div>}
                {selectedOpEvent.assigneeName && <div><strong>Assigned Employee:</strong> {selectedOpEvent.assigneeName}</div>}
                {selectedOpEvent.teamNames && selectedOpEvent.teamNames.length > 0 && (
                  <div><strong>Team:</strong> {selectedOpEvent.teamNames.join(", ")}</div>
                )}
                {selectedOpEvent.department && <div><strong>Department:</strong> {selectedOpEvent.department}</div>}
                {selectedOpEvent.orderNo && <div><strong>Linked Order:</strong> {selectedOpEvent.orderNo}</div>}
                {selectedOpEvent.projectNo && <div><strong>Linked Project:</strong> {selectedOpEvent.projectNo}</div>}
                {selectedOpEvent.priority && <div><strong>Priority:</strong> {selectedOpEvent.priority}</div>}
              </div>

              {onNavigateModule && selectedOpEvent.linkView && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigateModule(selectedOpEvent.linkView, {
                      linkRef: selectedOpEvent.linkRef,
                      financeOrderId: selectedOpEvent.financeOrderId,
                      projectId: selectedOpEvent.projectId,
                    })
                  }
                  className="w-full h-8 px-3 rounded-[6px] bg-[#080808] dark:bg-white text-white dark:text-[#080808] text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FolderKanban className="w-3.5 h-3.5" /> Open in {selectedOpEvent.linkView}
                </button>
              )}

              {selectedOpEvent.canReschedule && (
                <div className={`p-2 rounded border space-y-1.5 ${subCls}`}>
                  <div className="text-[11px] font-semibold">Reschedule Date (Synced to Module &amp; Tasks)</div>
                  <div className={`grid ${selectedOpEvent.category === "installation" || selectedOpEvent.endDate > selectedOpEvent.date ? "grid-cols-2" : "grid-cols-1"} gap-1.5`}>
                    <input
                      type="date"
                      aria-label="New Target Date"
                      value={reschedOpDate}
                      onChange={(e) => {
                        setReschedOpDate(e.target.value);
                        if (!reschedOpEndDate || reschedOpEndDate < e.target.value) setReschedOpEndDate(e.target.value);
                        setHolidayConfirmErr("");
                      }}
                      className={`w-full h-7 px-2 rounded border text-[11px] ${inputCls}`}
                    />
                    {(selectedOpEvent.category === "installation" || selectedOpEvent.endDate > selectedOpEvent.date) && (
                      <input
                        type="date"
                        aria-label="New End Date"
                        min={reschedOpDate}
                        value={reschedOpEndDate || reschedOpDate}
                        onChange={(e) => {
                          setReschedOpEndDate(e.target.value);
                          setHolidayConfirmErr("");
                        }}
                        className={`w-full h-7 px-2 rounded border text-[11px] ${inputCls}`}
                      />
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder="Reason for date change (saved in audit log)..."
                    value={reschedOpReason}
                    onChange={(e) => setReschedOpReason(e.target.value)}
                    className={`w-full h-7 px-2 rounded border text-[11.5px] ${inputCls}`}
                  />
                  {holidayConfirmErr && (
                    <div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] space-y-1.5">
                      <div>{holidayConfirmErr}</div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRescheduleOperationalItem(selectedOpEvent, true)}
                        className="h-6 px-2 rounded bg-amber-600 text-white text-[10.5px] font-medium cursor-pointer"
                      >
                        Confirm &amp; Reschedule Anyway
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy || !reschedOpDate}
                    onClick={() => void handleRescheduleOperationalItem(selectedOpEvent, false)}
                    className={`w-full h-7 rounded border text-[11.5px] font-medium cursor-pointer ${cardCls}`}
                  >
                    {busy ? "Saving..." : "Update Schedule Date"}
                  </button>
                </div>
              )}
            </div>
          ) : selectedMeeting ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[13px] font-semibold truncate">{selectedMeeting.title}</h4>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border ${subCls}`}>
                  {selectedMeeting.google_sync_status}
                </span>
              </div>
              {selectedMeeting.agenda && (
                <div className={`p-2 rounded border text-[11px] whitespace-pre-wrap ${subCls}`}>
                  <strong>Agenda:</strong> {selectedMeeting.agenda}
                </div>
              )}
              {(selectedMeeting.meet_link || selectedMeeting.manual_meet_link) && (
                <div className={`p-2.5 rounded border space-y-2 text-[11px] ${subCls}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold inline-flex items-center gap-1">
                      <Video className="w-3.5 h-3.5" /> Google Meet Conference
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadMeetStatus(selectedMeeting.id)}
                      disabled={meetStatusLoading}
                      className="underline cursor-pointer text-[10.5px]"
                    >
                      {meetStatusLoading ? "Checking..." : "Refresh Status"}
                    </button>
                  </div>
                  <div className="font-mono text-[10.5px] break-all opacity-80">
                    {selectedMeeting.meet_link || selectedMeeting.manual_meet_link}
                  </div>
                  {meetStatus && (
                    <div className="space-y-1 pt-1 border-t border-black/10 dark:border-white/10">
                      <div className="flex items-center justify-between">
                        <span>State: <strong>{meetStatus.active ? "Active Now" : "Ready / Ended"}</strong></span>
                        {meetStatus.accessType && <span>Access: {meetStatus.accessType}</span>}
                      </div>
                      <p className={`text-[10.5px] ${mutedCls}`}>{meetStatus.note}</p>
                      {Array.isArray(meetStatus.participants) && meetStatus.participants.length > 0 && (
                        <div className="space-y-0.5 pt-1">
                          <span className="font-semibold">Attendance ({meetStatus.participants.length}):</span>
                          {meetStatus.participants.slice(0, 8).map((p: any, i: number) => (
                            <div key={i} className="text-[10.5px] flex justify-between">
                              <span>{p.displayName}</span>
                              <span className={mutedCls}>{p.role}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {(selectedMeeting.organizer_user_id === currentUser.id || canManageAll) &&
                    selectedMeeting.google_conference_id && (
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        <span className={`text-[10px] inline-flex items-center gap-1 mr-1 ${mutedCls}`}>
                          <Shield className="w-3 h-3" /> Host Access:
                        </span>
                        {(["TRUSTED", "OPEN", "RESTRICTED"] as const).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateHostAccess(selectedMeeting.id, lvl)}
                            className={`h-6 px-2 rounded border text-[10px] cursor-pointer ${
                              meetStatus?.accessType === lvl
                                ? "bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808]"
                                : cardCls
                            }`}
                          >
                            {lvl}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[11px] ${mutedCls}`}>Meeting Notes</span>
                    <AiAssistControl
                      theme={theme}
                      contextType="meeting_agenda"
                      draftText={notesDraft}
                      onApply={(next, kind) =>
                        setNotesDraft((prev) => (kind === "insert" && prev.trim() ? `${prev}\n${next}` : next))
                      }
                      contextData={{ meetingTitle: selectedMeeting.title }}
                      testId="calendar-notes-ai-btn"
                    />
                  </div>
                  <textarea rows={3} value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} className={`w-full p-2 rounded border text-[12px] ${inputCls}`} />
                </div>
                <label className="block space-y-1">
                  <span className={`text-[11px] ${mutedCls}`}>Decisions</span>
                  <textarea rows={2} value={decisionsDraft} onChange={(e) => setDecisionsDraft(e.target.value)} className={`w-full p-2 rounded border text-[12px] ${inputCls}`} />
                </label>

                {/* Structured Assigned Follow-Up Actions */}
                <div className={`p-2 rounded border space-y-2 ${subCls}`}>
                  <span className={`text-[11px] font-semibold block ${mutedCls}`}>Assigned Follow-Up Actions ({followUpsDraft.length})</span>
                  {followUpsDraft.map((fu) => (
                    <div key={fu.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <label className="flex items-center gap-1.5 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={fu.done}
                          onChange={() =>
                            setFollowUpsDraft((prev) =>
                              prev.map((x) => (x.id === fu.id ? { ...x, done: !x.done } : x))
                            )
                          }
                        />
                        <span className={fu.done ? "line-through opacity-60 truncate" : "truncate"}>{fu.task}</span>
                      </label>
                      <span className={`text-[10px] shrink-0 ${mutedCls}`}>
                        {fu.assigneeName}{fu.dueDate ? ` · ${fu.dueDate}` : ""}
                      </span>
                    </div>
                  ))}
                  {(selectedMeeting.organizer_user_id === currentUser.id || canManageAll) && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1">
                      <input
                        type="text"
                        value={newFollowUpTask}
                        onChange={(e) => setNewFollowUpTask(e.target.value)}
                        placeholder="Follow-up action..."
                        className={`sm:col-span-3 h-7 px-2 rounded border text-[11px] ${inputCls}`}
                      />
                      <select
                        value={newFollowUpAssignee}
                        onChange={(e) => setNewFollowUpAssignee(e.target.value)}
                        className={`h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                      >
                        <option value="">Assignee</option>
                        {directoryUsers.map((u) => (
                          <option key={u.id} value={u.name}>{u.name}</option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={newFollowUpDue}
                        onChange={(e) => setNewFollowUpDue(e.target.value)}
                        className={`h-7 px-1.5 rounded border text-[11px] ${inputCls}`}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!newFollowUpTask.trim()) return;
                          setFollowUpsDraft((prev) => [
                            ...prev,
                            {
                              id: `fu_${Date.now()}`,
                              task: newFollowUpTask.trim(),
                              assigneeName: newFollowUpAssignee || currentUser.name,
                              dueDate: newFollowUpDue,
                              done: false,
                            },
                          ]);
                          setNewFollowUpTask("");
                        }}
                        className={`h-7 px-2 rounded border text-[11px] cursor-pointer ${cardCls}`}
                      >
                        + Add Action
                      </button>
                    </div>
                  )}
                </div>

                {(selectedMeeting.organizer_user_id === currentUser.id || canManageAll) && (
                  <div className="space-y-2 pt-1">
                    {rescheduleOpen && selectedMeeting.status !== "cancelled" && (
                      <div className={`p-2 rounded border space-y-1.5 ${subCls}`}>
                        <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                          <input type="date" value={reschedDate} onChange={(e) => setReschedDate(e.target.value)} className={`h-7 px-1 rounded border ${inputCls}`} />
                          <input type="time" value={reschedStart} onChange={(e) => setReschedStart(e.target.value)} className={`h-7 px-1 rounded border ${inputCls}`} />
                          <input type="time" value={reschedEnd} onChange={(e) => setReschedEnd(e.target.value)} className={`h-7 px-1 rounded border ${inputCls}`} />
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRescheduleMeeting(selectedMeeting.id)}
                          disabled={busy}
                          className="w-full h-7 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium cursor-pointer"
                        >
                          Apply Reschedule
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      {selectedMeeting.status !== "cancelled" && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleCancelMeeting(selectedMeeting.id)}
                            disabled={busy}
                            className="h-[28px] px-2 rounded border border-rose-500/40 text-rose-500 text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => setRescheduleOpen((v) => !v)}
                            className={`h-[28px] px-2 rounded border text-[11px] cursor-pointer ${subCls}`}
                          >
                            Reschedule
                          </button>
                        </>
                      )}
                      {selectedMeeting.google_sync_status === "sync_failed" && (
                        <button
                          type="button"
                          onClick={() => void handleRetryGoogleSync(selectedMeeting.id)}
                          disabled={busy}
                          className={`h-[28px] px-2 rounded border text-[11px] cursor-pointer ${subCls}`}
                        >
                          Retry Sync
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSaveNotes(selectedMeeting.id)}
                        disabled={busy}
                        className="h-[28px] px-3 rounded bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ml-auto"
                      >
                        <Check className="w-3 h-3" /> Save Notes
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-2" data-testid="calendar-upcoming-panel">
              <div className="flex items-center justify-between pb-1.5 border-b border-[#AAB1BA] dark:border-[#373F48]">
                <h3 className="text-[13.5px] font-semibold tracking-tight">Upcoming</h3>
                <span className={`text-[11px] font-medium ${mutedCls}`}>
                  Next 7 days ({todayCompanyIso.slice(5)} – {upcomingWindowEndIso.slice(5)})
                </span>
              </div>
              {upcomingNext7.length === 0 ? (
                <p className={`text-[12px] py-4 text-center ${mutedCls}`}>
                  No upcoming events scheduled in the next 7 days.
                </p>
              ) : (
                <div className="divide-y divide-[#AAB1BA] dark:divide-[#373F48]">
                  {upcomingNext7.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.kind === "meeting") {
                          setSelectedOpEvent(null);
                          setSelectedMeeting(item.raw);
                        } else {
                          setSelectedMeeting(null);
                          setSelectedOpEvent(item.raw);
                          setReschedOpDate(item.raw.date);
                          setReschedOpEndDate(item.raw.endDate || item.raw.date);
                          setHolidayConfirmErr("");
                        }
                      }}
                      className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-[#F4F6F8] dark:hover:bg-[#232A31] px-1.5 -mx-1.5 rounded-[6px] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-7 h-7 rounded-[6px] border flex items-center justify-center shrink-0 ${subCls}`}>
                          <CalendarIcon className="w-3.5 h-3.5 opacity-80" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{item.title}</div>
                          <div className={`text-[11px] truncate ${mutedCls}`}>
                            {item.dateIso.slice(5)} · {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-[5px] border text-[10px] font-medium whitespace-nowrap shrink-0 ${getCatBadgeCls(item.category, item.isOverdue)}`}>
                        {item.badge}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      {reportDialogOpen && (
        <LazyReportDialog
          isOpen={reportDialogOpen}
          onClose={() => setReportDialogOpen(false)}
          theme={theme}
          currentUser={currentUser}
          module="connect"
          reportOptions={[
            { value: "meetings_schedule", label: "Meetings & Collaboration Schedule Report" },
          ]}
          defaultReportType="meetings_schedule"
          onEmailReport={onEmailReport}
        />
      )}

      <UnifiedContactPickerModal
        isOpen={contactPickerOpen}
        onClose={() => setContactPickerOpen(false)}
        theme={theme}
        mode="email"
        multiSelect
        selectionPurpose="meeting_participants"
        excludeEmails={currentUser.email ? [currentUser.email] : []}
        title="Add Meeting Participants (Google Contacts & Directory)"
        onSelect={(c: PickedUnifiedContact) => {
          if (c.isInternalEmployee && c.id.startsWith("employee:")) {
            const uid = c.id.slice("employee:".length);
            if (uid && uid !== currentUser.id) {
              setSelectedParticipantIds((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
            }
            return;
          }
          if (!c.email) return;
          setExternalEmails((prev) => {
            const list = prev.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
            const em = c.email.trim().toLowerCase();
            if (!list.includes(em)) list.push(em);
            return list.join(", ");
          });
        }}
        onSelectMultiple={(pickedList) => {
          const nextIds = new Set(selectedParticipantIds);
          const extSet = new Set(
            externalEmails.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
          );
          const selfLower = String(currentUser.email || "").trim().toLowerCase();
          for (const c of pickedList) {
            if (c.isInternalEmployee && c.id.startsWith("employee:")) {
              const uid = c.id.slice("employee:".length);
              if (uid && uid !== currentUser.id) nextIds.add(uid);
            } else if (c.email) {
              const em = c.email.trim().toLowerCase();
              if (em !== selfLower) extSet.add(em);
            }
          }
          setSelectedParticipantIds(Array.from(nextIds));
          setExternalEmails(Array.from(extSet).join(", "));
        }}
      />

      <GoogleMeetOnboardingModal
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        theme={theme}
        officialEmail={currentUser.email}
        userId={currentUser.id}
        errorMessage={onboardingErr}
        pendingAction={{
          returnView: "calendar",
          kind: pendingKind,
          title,
          agenda,
          dateStr,
          startTimeStr: startTime,
          durationMinutes: scheduleDurationMins,
          participantUserIds: selectedParticipantIds,
        }}
      />
    </div>
  );
}
