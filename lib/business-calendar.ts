import crypto from "crypto";
import { query } from "./db";
import type { SessionData } from "./auth";
import { ensureEnterpriseConnectivitySchema } from "./db-connectivity";
import { ensureV32EnterpriseSchema } from "./db-v32";
import { ensureUnifiedPlanningCalendarSchema } from "./db-planning-calendar";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";

export type CalendarActivityCategory =
  | "meeting"
  | "crm_visit"
  | "drawing"
  | "procurement"
  | "production"
  | "dispatch"
  | "installation"
  | "order_stage"
  | "followup"
  | "task"
  | "leave"
  | "service"
  | "holiday";

export interface UnifiedCalendarEvent {
  id: string;
  sourceTable: string;
  sourceId: string;
  category: CalendarActivityCategory;
  categoryLabel: string;
  title: string;
  subtitle: string;
  date: string; // YYYY-MM-DD (IST)
  endDate: string; // YYYY-MM-DD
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

export interface HolidayWarning {
  date: string;
  reason: string;
  type: "holiday" | "weekly_off";
}

const SEED_HOLIDAYS = [
  { holiday_date: "2026-01-26", name: "Republic Day", holiday_type: "Public Holiday" },
  { holiday_date: "2026-05-01", name: "Maharashtra Day / Labour Day", holiday_type: "Public Holiday" },
  { holiday_date: "2026-08-15", name: "Independence Day", holiday_type: "Public Holiday" },
  { holiday_date: "2026-10-02", name: "Gandhi Jayanti", holiday_type: "Public Holiday" },
  { holiday_date: "2026-11-08", name: "Diwali Holiday", holiday_type: "Public Holiday" },
];

export function toIsoDate(val: any): string {
  if (!val) return "";
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return "";
    // Normalize to IST YYYY-MM-DD so server timezone never shifts dates
    return new Date(val.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function ensureDefaultHolidaysAndRules(companyId = "primary") {
  await ensureV32EnterpriseSchema();
  await ensureUnifiedPlanningCalendarSchema();
  const cntRes = await query(
    `SELECT COUNT(*)::int AS cnt FROM company_holidays WHERE company_id = $1`,
    [companyId]
  ).catch(() => ({ rows: [{ cnt: 1 }] }));
  if (Number(cntRes?.rows?.[0]?.cnt || 0) === 0) {
    for (const h of SEED_HOLIDAYS) {
      const id = `hol_${h.holiday_date}_${crypto.randomBytes(2).toString("hex")}`;
      await query(
        `INSERT INTO company_holidays (id, company_id, holiday_date, name, holiday_type, is_optional, is_working_exception, created_by)
         VALUES ($1,$2,$3::date,$4,$5,false,false,'system')
         ON CONFLICT (company_id, holiday_date, name) DO NOTHING`,
        [id, companyId, h.holiday_date, h.name, h.holiday_type]
      ).catch(() => {});
    }
  }
}

export async function getHolidaysAndWeeklyOffs(companyId = "primary"): Promise<{
  holidays: Array<{
    id: string;
    holiday_date: string;
    name: string;
    holiday_type: string;
    is_optional: boolean;
    is_working_exception: boolean;
    notes?: string;
  }>;
  weeklyOffs: number[];
  workDayStart: string;
  workDayEnd: string;
}> {
  await ensureDefaultHolidaysAndRules(companyId);
  const [hRes, rRes] = await Promise.all([
    query(
      `SELECT id, holiday_date::text AS holiday_date, name, holiday_type, is_optional, COALESCE(is_working_exception, false) AS is_working_exception, notes
       FROM company_holidays
       WHERE company_id = $1
       ORDER BY holiday_date ASC`,
      [companyId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT weekly_offs_json, work_day_start, work_day_end FROM company_calendar_rules WHERE company_id = $1 LIMIT 1`,
      [companyId]
    ).catch(() => ({ rows: [] })),
  ]);
  const rule = rRes?.rows?.[0];
  const weeklyOffs = Array.isArray(rule?.weekly_offs_json)
    ? rule.weekly_offs_json.map((n: any) => Number(n)).filter((n: number) => n >= 0 && n <= 6)
    : [0];
  return {
    holidays: (hRes?.rows || []).map((r: any) => ({
      ...r,
      holiday_date: toIsoDate(r.holiday_date),
    })),
    weeklyOffs,
    workDayStart: String(rule?.work_day_start || "09:30"),
    workDayEnd: String(rule?.work_day_end || "18:30"),
  };
}

export async function checkHolidayOrWeeklyOffWarnings(
  dates: Array<string | null | undefined>,
  companyId = "primary"
): Promise<HolidayWarning[]> {
  const validDates = Array.from(
    new Set(dates.map((d) => toIsoDate(d)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  );
  if (validDates.length === 0) return [];
  const { holidays, weeklyOffs } = await getHolidaysAndWeeklyOffs(companyId);
  const warnings: HolidayWarning[] = [];
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  for (const dStr of validDates) {
    const matching = holidays.filter((h) => h.holiday_date === dStr);
    const hasWorkingException = matching.some((h) => h.is_working_exception);
    for (const h of matching) {
      if (!h.is_working_exception) {
        warnings.push({
          date: dStr,
          reason: `${h.name} (${h.holiday_type})`,
          type: "holiday",
        });
      }
    }
    if (!hasWorkingException && matching.length === 0) {
      const dow = new Date(`${dStr}T12:00:00Z`).getUTCDay();
      if (weeklyOffs.includes(dow)) {
        warnings.push({
          date: dStr,
          reason: `Weekly Off (${dayNames[dow]})`,
          type: "weekly_off",
        });
      }
    }
  }
  return warnings;
}

export async function getUnifiedCalendarFeed(
  user: SessionData,
  opts: {
    scope?: string;
    startDate?: string;
    endDate?: string;
    employeeUserId?: string;
    department?: string;
    projectId?: string;
    category?: string;
    overdueOnly?: boolean;
  } = {}
): Promise<{
  events: UnifiedCalendarEvent[];
  holidays: Awaited<ReturnType<typeof getHolidaysAndWeeklyOffs>>["holidays"];
  weeklyOffs: number[];
  summary: { total: number; overdue: number; upcoming7d: number; today: number };
}> {
  await ensureEnterpriseConnectivitySchema();
  await ensureUnifiedPlanningCalendarSchema();

  const isAdmin = isCanonicalAdminSubject(user);
  const isManager =
    isAdmin ||
    hasPermission(user, "calendar.manage") ||
    hasPermission(user, "projects.manage") ||
    hasPermission(user, "tasks.manage") ||
    hasPermission(user, "employees.manage");
  const isHr = hasPermission(user, "hr.employees_view") || hasPermission(user, "hr.attendance_manage");
  const scope = opts.scope || (isAdmin ? "company" : isManager ? "department" : "personal");
  const allowAllScope = isAdmin || (isManager && scope !== "personal");

  const canCrm = isAdmin || hasPermission(user, "crm.view") || hasPermission(user, "crm.manage") || hasPermission(user, "quotations.view_all");
  const canDrawings = isAdmin || hasPermission(user, "projects.view") || hasPermission(user, "projects.manage") || hasPermission(user, "drawings.approve");
  const canPo = isAdmin || hasPermission(user, "purchase_order.view_all") || hasPermission(user, "purchase_order.view_own") || hasPermission(user, "store.manage");
  const canProd = isAdmin || hasPermission(user, "manufacture.view") || hasPermission(user, "manufacture.manage") || hasPermission(user, "quality.inspect");
  const canDispatch = isAdmin || hasPermission(user, "dispatch.manage") || hasPermission(user, "store.view") || hasPermission(user, "finance.orders");
  const canOrders = isAdmin || hasPermission(user, "finance.orders") || hasPermission(user, "projects.view") || hasPermission(user, "projects.manage");
  const canFollowup = isAdmin || hasPermission(user, "finance.orders") || hasPermission(user, "finance.payments") || hasPermission(user, "quotations.view_all");
  const canService = isAdmin || hasPermission(user, "service.view") || hasPermission(user, "service.manage") || hasPermission(user, "amc.manage");

  const todayIso = toIsoDate(new Date());
  const next7Iso = toIsoDate(new Date(Date.now() + 7 * 86400000));
  const startBound = toIsoDate(opts.startDate) || toIsoDate(new Date(Date.now() - 90 * 86400000));
  const endBound = toIsoDate(opts.endDate) || toIsoDate(new Date(Date.now() + 365 * 86400000));

  const holidayData = await getHolidaysAndWeeklyOffs("primary");

  const [
    visitsRes,
    drawingsRes,
    poRes,
    impRes,
    woRes,
    qcRes,
    challanRes,
    handoverRes,
    stagesRes,
    projectsRes,
    followupRes,
    tasksRes,
    leavesRes,
    ticketsRes,
    amcRes,
    equipRes,
    usersRes,
  ] = await Promise.all([
    canCrm
      ? query(
          `SELECT sv.*, u.id AS assignee_uid, u.name AS assignee_name
           FROM crm_site_visits sv
           LEFT JOIN users u ON LOWER(u.email) = LOWER(sv.engineer_email)
           WHERE sv.visit_date <> ''`,
          []
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT sv.*, u.id AS assignee_uid, u.name AS assignee_name
           FROM crm_site_visits sv
           LEFT JOIN users u ON LOWER(u.email) = LOWER(sv.engineer_email)
           WHERE sv.visit_date <> '' AND (sv.assigned_user_id = $1 OR LOWER(sv.engineer_email) = LOWER($2))`,
          [user.userId, String(user.email || "")]
        ).catch(() => ({ rows: [] })),
    canDrawings
      ? query(
          `SELECT pd.*, p.project_no, p.finance_order_id, p.department
           FROM project_drawings pd
           LEFT JOIN erp_projects p ON p.id = pd.project_id
           WHERE pd.target_approval_date IS NOT NULL OR pd.approval_status IN ('Draft','Pending Approval','Revision Required')`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canPo
      ? query(
          `SELECT id, po_number, vendor_name, po_date, expected_delivery_date, status, approval_status, created_by
           FROM purchase_orders
           WHERE status NOT IN ('Cancelled') AND (expected_delivery_date IS NOT NULL OR po_date IS NOT NULL)`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canPo
      ? query(
          `SELECT id, shipment_no, vendor_name, expected_arrival_date, actual_arrival_date, status
           FROM import_shipments
           WHERE expected_arrival_date IS NOT NULL`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canProd
      ? query(
          `SELECT pwo.*, p.project_no, p.department
           FROM production_work_orders pwo
           LEFT JOIN erp_projects p ON p.id = pwo.project_id
           WHERE COALESCE(pwo.target_date, '') <> ''`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canProd
      ? query(
          `SELECT qi.*, pwo.project_id
           FROM quality_inspections qi
           LEFT JOIN production_work_orders pwo ON pwo.id = qi.entity_id AND qi.entity_type = 'WorkOrder'
           ORDER BY qi.inspected_at DESC LIMIT 120`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canDispatch
      ? query(
          `SELECT id, challan_no, finance_order_id, project_id, client_name, challan_date::text AS challan_date, dispatch_date::text AS dispatch_date, status, created_by
           FROM dispatch_challans
           WHERE status <> 'Cancelled'`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canDispatch || canService || canOrders
      ? query(
          `SELECT ih.*, o.order_no
           FROM installation_handovers ih
           LEFT JOIN finance_orders o ON o.id = ih.finance_order_id`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT osl.*, o.order_no, o.client_name, o.project_name, o.is_historical, o.workflow_type, o.priority AS order_priority,
              p.project_no, p.department AS project_department
       FROM erp_order_stage_logs osl
       JOIN finance_orders o ON o.id = osl.finance_order_id
       LEFT JOIN erp_projects p ON p.id = COALESCE(osl.project_id, o.project_id)
       WHERE COALESCE(o.is_historical, false) = false
         AND (osl.planned_date IS NOT NULL OR osl.revised_target_date IS NOT NULL OR osl.planned_start_date IS NOT NULL OR o.committed_delivery_date IS NOT NULL OR o.planned_install_start_date IS NOT NULL)`,
      []
    ).catch(() => ({ rows: [] })),
    canOrders
      ? query(
          `SELECT p.*, o.order_no
           FROM erp_projects p
           LEFT JOIN finance_orders o ON o.id = p.finance_order_id
           WHERE COALESCE(p.target_date, '') <> '' OR p.planned_start_date IS NOT NULL`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canFollowup
      ? query(
          `SELECT pf.*, o.order_no, u.name AS resp_name
           FROM payment_followups pf
           LEFT JOIN finance_orders o ON o.id = pf.order_id
           LEFT JOIN users u ON u.id = pf.responsible_user_id
           WHERE pf.status NOT IN ('Cancelled')`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT * FROM erp_tasks WHERE status NOT IN ('Cancelled') AND due_at IS NOT NULL ORDER BY due_at ASC LIMIT 300`,
      []
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT elr.* FROM employee_leave_requests elr WHERE elr.status = 'Approved' ORDER BY elr.start_date DESC LIMIT 200`,
      []
    ).catch(() => ({ rows: [] })),
    canService
      ? query(
          `SELECT st.*, u.id AS eng_uid, u.name AS eng_name
           FROM service_tickets st
           LEFT JOIN users u ON LOWER(u.email) = LOWER(st.assigned_engineer_email)
           WHERE st.scheduled_visit_date IS NOT NULL OR st.status IN ('Open','In Progress','Scheduled')`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canService
      ? query(
          `SELECT id, amc_no, client_name, start_date, end_date, visit_frequency, status FROM amc_contracts WHERE status = 'Active'`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canService
      ? query(
          `SELECT id, serial_no, equipment_name, client_name, project_id, finance_order_id, installation_date, warranty_end, status
           FROM installed_equipment WHERE COALESCE(warranty_end, '') <> ''`,
          []
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(`SELECT id, name, email, department_id FROM users`, []).catch(() => ({ rows: [] })),
  ]);

  const userByEmail = new Map<string, { id: string; name: string; department_id?: string | null }>();
  const userById = new Map<string, { id: string; name: string; email: string; department_id?: string | null }>();
  for (const u of usersRes?.rows || []) {
    userById.set(String(u.id), u);
    if (u.email) userByEmail.set(String(u.email).toLowerCase(), u);
  }

  const myEmail = String(user.email || "").toLowerCase();
  const canSeeAssignedRecord = (assignedUid?: string | null, assignedEmail?: string | null, dept?: string | null) => {
    if (isAdmin) return true;
    if (allowAllScope) {
      if (scope === "company" && isAdmin) return true;
      if (scope === "department" && user.departmentId && dept) {
        return String(dept).toLowerCase() === String(user.departmentId).toLowerCase() || assignedUid === user.userId;
      }
      return true;
    }
    if (assignedUid && assignedUid === user.userId) return true;
    if (assignedEmail && String(assignedEmail).toLowerCase() === myEmail) return true;
    return false;
  };

  const events: UnifiedCalendarEvent[] = [];
  const pushEv = (ev: UnifiedCalendarEvent) => {
    if (!ev.date || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) return;
    if (ev.date < startBound || ev.date > endBound) return;
    events.push(ev);
  };

  // 1. Holidays & Weekly Offs
  for (const h of holidayData.holidays) {
    pushEv({
      id: `hol_${h.id}`,
      sourceTable: "company_holidays",
      sourceId: h.id,
      category: "holiday",
      categoryLabel: h.is_working_exception ? "Working Day Exception" : h.holiday_type,
      title: h.is_working_exception ? `Working Exception: ${h.name}` : h.name,
      subtitle: h.is_working_exception ? "Exceptional Working Day" : `${h.holiday_type}${h.is_optional ? " · Optional" : ""}`,
      date: h.holiday_date,
      endDate: h.holiday_date,
      status: h.is_working_exception ? "Working" : "Holiday",
      isOverdue: false,
      isCompleted: false,
      isHoliday: !h.is_working_exception,
      holidayType: h.holiday_type,
      linkView: "people",
      linkRef: "holidays",
      canReschedule: false,
    });
  }

  // 2. CRM Site Visits
  for (const sv of visitsRes?.rows || []) {
    const uid = sv.assigned_user_id || sv.assignee_uid || null;
    if (!canSeeAssignedRecord(uid, sv.engineer_email, "Engineering")) continue;
    const dt = toIsoDate(sv.visit_date);
    pushEv({
      id: `visit_${sv.id}`,
      sourceTable: "crm_site_visits",
      sourceId: sv.id,
      category: "crm_visit",
      categoryLabel: "Site Visit",
      title: `Site Visit: ${sv.site_address || sv.client_name || "Customer Site"}`,
      subtitle: sv.notes || `Engineer: ${sv.engineer_email || "Assigned"}`,
      date: dt,
      endDate: dt,
      status: sv.follow_up_actions ? "Completed" : "Scheduled",
      isOverdue: Boolean(dt && dt < todayIso && !sv.follow_up_actions),
      isCompleted: Boolean(sv.follow_up_actions),
      department: "Engineering",
      assigneeUserId: uid,
      assigneeName: sv.assignee_name || sv.engineer_email || null,
      projectId: sv.project_id || null,
      financeOrderId: sv.finance_order_id || null,
      linkView: "crm",
      linkRef: sv.id,
      canReschedule: isAdmin || canCrm,
    });
  }

  // 3. Engineering Drawings
  for (const d of drawingsRes?.rows || []) {
    const creator = userByEmail.get(String(d.created_by || "").toLowerCase());
    if (!canSeeAssignedRecord(creator?.id, d.created_by, d.department || "Engineering")) continue;
    const dt = toIsoDate(d.target_approval_date || d.created_at);
    const done = d.approval_status === "Approved" && d.locked_for_production;
    pushEv({
      id: `drw_${d.id}`,
      sourceTable: "project_drawings",
      sourceId: d.id,
      category: "drawing",
      categoryLabel: "Engineering Drawing",
      title: `Drawing ${d.drawing_no} (${d.current_revision}): ${d.title}`,
      subtitle: `${d.approval_status}${d.project_no ? ` · ${d.project_no}` : ""}`,
      date: dt,
      endDate: dt,
      status: d.approval_status || "Draft",
      isOverdue: Boolean(!done && d.target_approval_date && dt < todayIso),
      isCompleted: Boolean(done),
      department: "Engineering",
      assigneeUserId: creator?.id || null,
      assigneeName: creator?.name || d.created_by || null,
      projectId: d.project_id || null,
      projectNo: d.project_no || null,
      financeOrderId: d.finance_order_id || null,
      linkView: "projects",
      linkRef: d.project_id || d.id,
      canReschedule: isAdmin || canDrawings,
    });
  }

  // 4. Purchase Orders & Direct Imports
  for (const po of poRes?.rows || []) {
    if (!isAdmin && !allowAllScope && po.created_by !== user.email && po.created_by !== user.name) continue;
    const dt = toIsoDate(po.expected_delivery_date || po.po_date);
    const done = po.status === "Received" || po.status === "Completed";
    pushEv({
      id: `po_${po.id}`,
      sourceTable: "purchase_orders",
      sourceId: po.id,
      category: "procurement",
      categoryLabel: "Supplier PO",
      title: `PO ${po.po_number}: ${po.vendor_name || "Supplier"}`,
      subtitle: po.expected_delivery_date ? `Expected Delivery · ${po.approval_status || po.status}` : `PO Date · ${po.approval_status || po.status}`,
      date: dt,
      endDate: dt,
      status: po.approval_status || po.status || "Pending",
      isOverdue: Boolean(!done && po.expected_delivery_date && dt < todayIso),
      isCompleted: done,
      department: "Purchase",
      linkView: "purchase_orders",
      linkRef: po.id,
      canReschedule: isAdmin || hasPermission(user, "purchase_order.create"),
    });
  }

  for (const imp of impRes?.rows || []) {
    if (!canPo) continue;
    const dt = toIsoDate(imp.expected_arrival_date);
    const done = Boolean(imp.actual_arrival_date) || imp.status === "Cleared" || imp.status === "Completed";
    pushEv({
      id: `imp_${imp.id}`,
      sourceTable: "import_shipments",
      sourceId: imp.id,
      category: "procurement",
      categoryLabel: "Import Arrival",
      title: `Import ${imp.shipment_no}: ${imp.vendor_name}`,
      subtitle: `ETA · ${imp.status}`,
      date: dt,
      endDate: dt,
      status: imp.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: "Purchase",
      linkView: "purchase_orders",
      linkRef: imp.id,
      canReschedule: isAdmin || hasPermission(user, "purchase_order.create"),
    });
  }

  // 5. Production Work Orders & QC Inspections
  for (const wo of woRes?.rows || []) {
    if (!canSeeAssignedRecord(null, wo.created_by, wo.department || "Production")) continue;
    const dt = toIsoDate(wo.target_date);
    const done = wo.status === "Completed";
    pushEv({
      id: `wo_${wo.id}`,
      sourceTable: "production_work_orders",
      sourceId: wo.id,
      category: "production",
      categoryLabel: "Production WO",
      title: `WO ${wo.wo_number}: ${wo.item_name}`,
      subtitle: `${wo.current_stage || wo.status} · Qty ${wo.completed_qty}/${wo.planned_qty}`,
      date: dt,
      endDate: dt,
      status: wo.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: "Production",
      projectId: wo.project_id || null,
      projectNo: wo.project_no || null,
      financeOrderId: wo.finance_order_id || null,
      linkView: "manufacture",
      linkRef: wo.id,
      canReschedule: isAdmin || hasPermission(user, "manufacture.manage"),
    });
  }

  for (const qc of qcRes?.rows || []) {
    const dt = toIsoDate(qc.inspected_at);
    pushEv({
      id: `qc_${qc.id}`,
      sourceTable: "quality_inspections",
      sourceId: qc.id,
      category: "production",
      categoryLabel: "QC Inspection",
      title: `QC ${qc.inspection_no}: ${qc.entity_ref || qc.entity_type}`,
      subtitle: `Result: ${qc.result}`,
      date: dt,
      endDate: dt,
      status: qc.result,
      isOverdue: false,
      isCompleted: qc.result === "Pass" || qc.result === "Passed",
      department: "Quality",
      projectId: qc.project_id || null,
      financeOrderId: qc.finance_order_id || null,
      linkView: "manufacture",
      linkRef: qc.id,
      canReschedule: false,
    });
  }

  // 6. Dispatch Challans
  for (const dc of challanRes?.rows || []) {
    if (!canSeeAssignedRecord(null, dc.created_by, "Dispatch")) continue;
    const dt = toIsoDate(dc.dispatch_date || dc.challan_date);
    const done = dc.status === "Delivered";
    pushEv({
      id: `dc_${dc.id}`,
      sourceTable: "dispatch_challans",
      sourceId: dc.id,
      category: "dispatch",
      categoryLabel: "Dispatch Challan",
      title: `Challan ${dc.challan_no}: ${dc.client_name}`,
      subtitle: `Status: ${dc.status}`,
      date: dt,
      endDate: dt,
      status: dc.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: "Store",
      projectId: dc.project_id || null,
      financeOrderId: dc.finance_order_id || null,
      linkView: "challans",
      linkRef: dc.id,
      canReschedule: isAdmin || hasPermission(user, "dispatch.manage"),
    });
  }

  // 7. Installation Handovers
  for (const ih of handoverRes?.rows || []) {
    const dt = toIsoDate(ih.installation_schedule_date || ih.commissioning_date);
    if (!dt) continue;
    const done = ih.status === "Completed" || ih.status === "Commissioned";
    pushEv({
      id: `inst_${ih.id}`,
      sourceTable: "installation_handovers",
      sourceId: ih.id,
      category: "installation",
      categoryLabel: "Installation",
      title: `Installation ${ih.handover_no}: ${ih.client_name || ih.equipment_name || "Site"}`,
      subtitle: `Status: ${ih.status}${ih.order_no ? ` · ${ih.order_no}` : ""}`,
      date: dt,
      endDate: dt,
      status: ih.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: "Service",
      projectId: ih.project_id || null,
      financeOrderId: ih.finance_order_id || null,
      orderNo: ih.order_no || null,
      linkView: ih.finance_order_id ? "finance" : "service",
      linkRef: ih.finance_order_id || ih.id,
      canReschedule: isAdmin || hasPermission(user, "service.manage"),
    });
  }

  // 8. Order Stage Schedules & Project Milestones
  const ordStageTaskKeys = new Set<string>();
  for (const st of stagesRes?.rows || []) {
    ordStageTaskKeys.add(`ordstg:${st.finance_order_id}:${st.stage_key}`);
    const teamArr: string[] = Array.isArray(st.assigned_team_json) ? st.assigned_team_json.map(String) : [];
    const visibleToUser =
      isAdmin ||
      canOrders ||
      st.assigned_user_id === user.userId ||
      teamArr.includes(user.userId);
    if (!visibleToUser) continue;
    const targetDt = toIsoDate(st.revised_target_date || st.planned_date || st.planned_start_date);
    if (!targetDt) continue;
    const done = st.status === "Completed" || st.status === "Skipped";
    pushEv({
      id: `stage_${st.id}`,
      sourceTable: "erp_order_stage_logs",
      sourceId: st.id,
      category: "order_stage",
      categoryLabel: "Order Stage",
      title: `${st.order_no} · ${st.stage_label}`,
      subtitle: `${st.client_name}${st.assigned_user_name ? ` · ${st.assigned_user_name}` : ""} · ${st.status}`,
      date: targetDt,
      endDate: targetDt,
      status: st.status,
      priority: st.order_priority || "Normal",
      isOverdue: Boolean(!done && targetDt < todayIso),
      isCompleted: done,
      department: st.assigned_department || st.project_department || "Operations",
      assigneeUserId: st.assigned_user_id || null,
      assigneeName: st.assigned_user_name || null,
      projectId: st.project_id || null,
      projectNo: st.project_no || null,
      financeOrderId: st.finance_order_id,
      orderNo: st.order_no,
      linkView: "finance",
      linkRef: `order:${st.finance_order_id}`,
      canReschedule: isAdmin || hasPermission(user, "finance.orders") || hasPermission(user, "projects.manage"),
    });
  }

  for (const prj of projectsRes?.rows || []) {
    const teamIds: string[] = Array.isArray(prj.assigned_user_ids) ? prj.assigned_user_ids.map(String) : [];
    const mgr = userByEmail.get(String(prj.project_manager_email || "").toLowerCase());
    if (!isAdmin && !allowAllScope && mgr?.id !== user.userId && !teamIds.includes(user.userId)) continue;
    const dt = toIsoDate(prj.target_date || prj.planned_start_date);
    if (!dt) continue;
    const done = prj.status === "Handed Over" || prj.status === "Completed" || Boolean(prj.actual_completion_date);
    pushEv({
      id: `prj_${prj.id}`,
      sourceTable: "erp_projects",
      sourceId: prj.id,
      category: "order_stage",
      categoryLabel: "Project Deadline",
      title: `${prj.project_no}: ${prj.title}`,
      subtitle: `${prj.client_name || "Internal"} · ${prj.status} (${prj.progress_percent || 0}%)`,
      date: dt,
      endDate: dt,
      status: prj.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: prj.department || "Projects",
      assigneeUserId: mgr?.id || null,
      assigneeName: mgr?.name || prj.project_manager_email || null,
      projectId: prj.id,
      projectNo: prj.project_no,
      financeOrderId: prj.finance_order_id || null,
      orderNo: prj.order_no || null,
      linkView: prj.finance_order_id ? "finance" : "projects",
      linkRef: prj.finance_order_id ? `order:${prj.finance_order_id}` : prj.id,
      canReschedule: isAdmin || hasPermission(user, "projects.manage"),
    });
  }

  // 9. Customer Payment Follow-Ups (never expose amounts unless Finance/Admin)
  const canSeeFinAmounts = isAdmin || hasPermission(user, "finance.orders") || hasPermission(user, "finance.payments");
  for (const pf of followupRes?.rows || []) {
    if (!canSeeAssignedRecord(pf.responsible_user_id, pf.responsible_email, "Accounts")) continue;
    const dt = toIsoDate(pf.next_followup_date || pf.promised_date || pf.due_date);
    const done = pf.status === "Completed" || pf.status === "Settled";
    pushEv({
      id: `fu_${pf.id}`,
      sourceTable: "payment_followups",
      sourceId: pf.id,
      category: "followup",
      categoryLabel: "Payment Follow-Up",
      title: `Payment Follow-Up: ${pf.client_name}${pf.order_no ? ` (${pf.order_no})` : ""}`,
      subtitle: canSeeFinAmounts
        ? `${pf.invoice_no || pf.order_no || ""} · ${pf.status}`
        : `Account Follow-Up · ${pf.status}`,
      date: dt,
      endDate: dt,
      status: pf.status,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: "Accounts",
      assigneeUserId: pf.responsible_user_id || null,
      assigneeName: pf.resp_name || pf.responsible_email || null,
      financeOrderId: pf.order_id,
      orderNo: pf.order_no || null,
      linkView: "finance",
      linkRef: pf.order_id ? `order:${pf.order_id}` : pf.id,
      canReschedule: isAdmin || hasPermission(user, "finance.payments") || hasPermission(user, "finance.orders"),
    });
  }

  // 10. Employee Tasks (skip ordstg: duplicates already rendered from erp_order_stage_logs)
  for (const t of tasksRes?.rows || []) {
    if (t.dedupe_key && ordStageTaskKeys.has(String(t.dedupe_key))) continue;
    if (!canSeeAssignedRecord(t.assigned_to_user_id, null, t.department)) continue;
    const dt = toIsoDate(t.due_at);
    const done = t.status === "Completed";
    pushEv({
      id: `tsk_${t.id}`,
      sourceTable: "erp_tasks",
      sourceId: t.id,
      category: "task",
      categoryLabel: "Task",
      title: `${t.task_no}: ${t.title}`,
      subtitle: `${t.assigned_to_name || "Assignee"} · ${t.priority || "Normal"}`,
      date: dt,
      endDate: dt,
      status: t.status,
      priority: t.priority,
      isOverdue: Boolean(!done && dt < todayIso),
      isCompleted: done,
      department: t.department || null,
      assigneeUserId: t.assigned_to_user_id || null,
      assigneeName: t.assigned_to_name || null,
      financeOrderId: t.entity_type === "order" ? t.entity_id : null,
      projectId: t.entity_type === "project" ? t.entity_id : null,
      linkView: t.entity_type === "order" ? "finance" : "tasks",
      linkRef: t.entity_type === "order" ? `order:${t.entity_id}` : t.id,
      canReschedule: isAdmin || isManager || t.assigned_to_user_id === user.userId,
    });
  }

  // 11. Approved Leaves (Admin, HR, Managers for team, Employee for own)
  for (const lv of leavesRes?.rows || []) {
    const canViewLeave =
      isAdmin ||
      isHr ||
      lv.user_id === user.userId ||
      (isManager && scope !== "personal");
    if (!canViewLeave) continue;
    const sDate = toIsoDate(lv.start_date);
    const eDate = toIsoDate(lv.end_date) || sDate;
    pushEv({
      id: `lv_${lv.id}`,
      sourceTable: "employee_leave_requests",
      sourceId: lv.id,
      category: "leave",
      categoryLabel: "Approved Leave",
      title: `Leave: ${lv.user_name} (${lv.leave_type})`,
      subtitle: `${sDate}${eDate !== sDate ? ` to ${eDate}` : ""} · ${lv.days_count}d`,
      date: sDate,
      endDate: eDate,
      status: lv.status,
      isOverdue: false,
      isCompleted: false,
      department: lv.department || null,
      assigneeUserId: lv.user_id || null,
      assigneeName: lv.user_name || null,
      linkView: "people",
      linkRef: "leave",
      canReschedule: false,
    });
  }

  // 12. Service Tickets, Warranty & AMC Schedules
  for (const st of ticketsRes?.rows || []) {
    if (!canSeeAssignedRecord(st.eng_uid, st.assigned_engineer_email, "Service")) continue;
    const dt = toIsoDate(st.scheduled_visit_date || st.created_at);
    const done = st.status === "Resolved" || st.status === "Closed";
    pushEv({
      id: `srv_${st.id}`,
      sourceTable: "service_tickets",
      sourceId: st.id,
      category: "service",
      categoryLabel: "Service Visit",
      title: `Service ${st.ticket_no}: ${st.subject}`,
      subtitle: `${st.client_name} · ${st.status}`,
      date: dt,
      endDate: dt,
      status: st.status,
      priority: st.priority,
      isOverdue: Boolean(!done && st.scheduled_visit_date && dt < todayIso),
      isCompleted: done,
      department: "Service",
      assigneeUserId: st.eng_uid || null,
      assigneeName: st.eng_name || st.assigned_engineer_email || null,
      linkView: "service",
      linkRef: st.id,
      canReschedule: isAdmin || hasPermission(user, "service.manage"),
    });
  }

  for (const amc of amcRes?.rows || []) {
    const dt = toIsoDate(amc.end_date || amc.start_date);
    pushEv({
      id: `amc_${amc.id}`,
      sourceTable: "amc_contracts",
      sourceId: amc.id,
      category: "service",
      categoryLabel: "AMC Schedule",
      title: `AMC ${amc.amc_no}: ${amc.client_name}`,
      subtitle: `${amc.visit_frequency} · Ends ${amc.end_date}`,
      date: dt,
      endDate: dt,
      status: amc.status,
      isOverdue: Boolean(dt < todayIso),
      isCompleted: false,
      department: "Service",
      linkView: "service",
      linkRef: amc.id,
      canReschedule: false,
    });
  }

  for (const eq of equipRes?.rows || []) {
    const dt = toIsoDate(eq.warranty_end);
    pushEv({
      id: `warr_${eq.id}`,
      sourceTable: "installed_equipment",
      sourceId: eq.id,
      category: "service",
      categoryLabel: "Warranty Expiry",
      title: `Warranty: ${eq.equipment_name} (${eq.serial_no})`,
      subtitle: `${eq.client_name} · Expires ${dt}`,
      date: dt,
      endDate: dt,
      status: eq.status,
      isOverdue: false,
      isCompleted: dt < todayIso,
      department: "Service",
      projectId: eq.project_id || null,
      financeOrderId: eq.finance_order_id || null,
      linkView: "service",
      linkRef: eq.id,
      canReschedule: false,
    });
  }

  // Apply explicit UI filters
  const filtered = events.filter((ev) => {
    if (opts.category && opts.category !== "all" && ev.category !== opts.category) return false;
    if (opts.employeeUserId && ev.assigneeUserId !== opts.employeeUserId) return false;
    if (opts.department && opts.department !== "ALL" && String(ev.department || "").toLowerCase() !== opts.department.toLowerCase()) return false;
    if (opts.projectId && ev.projectId !== opts.projectId && ev.financeOrderId !== opts.projectId) return false;
    if (opts.overdueOnly && !ev.isOverdue) return false;
    return true;
  });

  filtered.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

  return {
    events: filtered,
    holidays: holidayData.holidays,
    weeklyOffs: holidayData.weeklyOffs,
    summary: {
      total: filtered.length,
      overdue: filtered.filter((e) => e.isOverdue).length,
      today: filtered.filter((e) => e.date === todayIso && !e.isHoliday).length,
      upcoming7d: filtered.filter((e) => !e.isHoliday && e.date >= todayIso && e.date <= next7Iso).length,
    },
  };
}
