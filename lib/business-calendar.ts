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

const holidaySeedPromises = new Map<string, Promise<void>>();

export async function ensureDefaultHolidaysAndRules(companyId = "primary") {
  const existing = holidaySeedPromises.get(companyId);
  if (existing) return existing;
  const p = (async () => {
    await Promise.all([ensureV32EnterpriseSchema(), ensureUnifiedPlanningCalendarSchema()]);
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
  })().catch(() => {
    holidaySeedPromises.delete(companyId);
  });
  holidaySeedPromises.set(companyId, p);
  return p;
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
  await Promise.all([
    ensureEnterpriseConnectivitySchema(),
    ensureUnifiedPlanningCalendarSchema(),
    ensureDefaultHolidaysAndRules("primary"),
  ]);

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
  const next6Iso = toIsoDate(new Date(Date.now() + 6 * 86400000));
  const startBound = toIsoDate(opts.startDate) || toIsoDate(new Date(Date.now() - 90 * 86400000));
  const endBound = toIsoDate(opts.endDate) || toIsoDate(new Date(Date.now() + 365 * 86400000));

  const [
    configBatch,
    opsBatchA,
    opsBatchB,
    opsBatchC,
  ] = await Promise.all([
    query(
      `SELECT
        (SELECT COALESCE(json_agg(row_to_json(ch) ORDER BY ch.holiday_date ASC), '[]'::json)
         FROM (
           SELECT id, holiday_date::text AS holiday_date, name, holiday_type, is_optional, COALESCE(is_working_exception, false) AS is_working_exception, notes
           FROM company_holidays WHERE company_id = 'primary'
         ) ch) AS holidays,
        (SELECT row_to_json(cr)
         FROM (
           SELECT weekly_offs_json, work_day_start, work_day_end FROM company_calendar_rules WHERE company_id = 'primary' LIMIT 1
         ) cr) AS rule,
        (SELECT COALESCE(json_agg(row_to_json(u)), '[]'::json)
         FROM (SELECT id, name, email, department_id FROM users) u) AS users`,
      []
    ).catch(() => null),
    query(
      `SELECT
        (SELECT COALESCE(json_agg(row_to_json(sv)), '[]'::json)
         FROM (
           SELECT id, visit_date, site_address, notes, follow_up_actions, assigned_user_id, engineer_email, project_id, finance_order_id
           FROM crm_site_visits
           WHERE visit_date <> ''
             AND ($1::boolean = true OR assigned_user_id = $2 OR LOWER(engineer_email) = LOWER($3))
         ) sv) AS visits,
        (CASE WHEN $4::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(d)), '[]'::json)
           FROM (
             SELECT pd.id, pd.drawing_no, pd.current_revision, pd.title, pd.approval_status, pd.locked_for_production,
                    pd.target_approval_date, pd.created_at, pd.created_by, pd.project_id, p.project_no, p.finance_order_id, p.department
             FROM project_drawings pd
             LEFT JOIN erp_projects p ON p.id = pd.project_id
             WHERE pd.target_approval_date IS NOT NULL OR pd.approval_status IN ('Draft','Pending Approval','Revision Required')
           ) d
         ) ELSE '[]'::json END) AS drawings,
        (CASE WHEN $5::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(po)), '[]'::json)
           FROM (
             SELECT id, po_number, vendor_name, po_date, expected_delivery_date, status, approval_status, created_by
             FROM purchase_orders
             WHERE status NOT IN ('Cancelled') AND (expected_delivery_date IS NOT NULL OR po_date IS NOT NULL)
           ) po
         ) ELSE '[]'::json END) AS pos,
        (CASE WHEN $5::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(imp)), '[]'::json)
           FROM (
             SELECT id, shipment_no, vendor_name, expected_arrival_date, actual_arrival_date,
                    COALESCE(material_receipt_status, customs_status, 'In Transit') AS status
             FROM import_shipments WHERE expected_arrival_date IS NOT NULL
           ) imp
         ) ELSE '[]'::json END) AS imports,
        (CASE WHEN $6::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(wo)), '[]'::json)
           FROM (
             SELECT pwo.id, pwo.wo_number, pwo.item_name, pwo.current_stage, pwo.status, pwo.completed_qty, pwo.planned_qty,
                    pwo.target_date, pwo.created_by, pwo.project_id, pwo.finance_order_id, p.project_no, p.department
             FROM production_work_orders pwo
             LEFT JOIN erp_projects p ON p.id = pwo.project_id
             WHERE COALESCE(pwo.target_date, '') <> ''
           ) wo
         ) ELSE '[]'::json END) AS wos,
        (CASE WHEN $6::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(qc)), '[]'::json)
           FROM (
             SELECT qi.id, qi.inspection_no, qi.entity_ref, qi.entity_type, qi.result, qi.inspected_at, qi.finance_order_id, pwo.project_id
             FROM quality_inspections qi
             LEFT JOIN production_work_orders pwo ON pwo.id = qi.entity_id AND qi.entity_type = 'WorkOrder'
             ORDER BY qi.inspected_at DESC LIMIT 120
           ) qc
         ) ELSE '[]'::json END) AS qcs,
        (CASE WHEN $7::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(dc)), '[]'::json)
           FROM (
             SELECT id, challan_no, finance_order_id, project_id, client_name,
                    challan_date::text AS challan_date,
                    COALESCE(challan_date, dispatched_at::date)::text AS dispatch_date,
                    status, created_by
             FROM dispatch_challans WHERE status <> 'Cancelled'
           ) dc
         ) ELSE '[]'::json END) AS challans`,
      [canCrm, user.userId, String(user.email || ""), canDrawings, canPo, canProd, canDispatch]
    ).catch(() => null),
    query(
      `SELECT
        (CASE WHEN $1::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(ih)), '[]'::json)
           FROM (
             SELECT ih.*, o.order_no, o.client_name AS order_client, o.planned_install_start_date, o.planned_install_end_date
             FROM installation_handovers ih
             LEFT JOIN finance_orders o ON o.id = ih.finance_order_id
           ) ih
         ) ELSE '[]'::json END) AS handovers,
        (SELECT COALESCE(json_agg(row_to_json(st)), '[]'::json)
         FROM (
           SELECT osl.id, osl.finance_order_id, osl.project_id, osl.stage_key, osl.stage_label, osl.status,
                  osl.planned_start_date, osl.planned_date, osl.revised_target_date, osl.assigned_user_id, osl.assigned_user_name,
                  osl.assigned_department, osl.assigned_team_json, osl.evidence_notes AS notes,
                  o.order_no, o.client_name, o.project_name, o.workflow_type, o.priority AS order_priority,
                  o.planned_install_start_date, o.planned_install_end_date,
                  p.project_no, p.department AS project_department
           FROM erp_order_stage_logs osl
           JOIN finance_orders o ON o.id = osl.finance_order_id
           LEFT JOIN erp_projects p ON p.id = COALESCE(osl.project_id, o.project_id)
           WHERE COALESCE(o.is_historical, false) = false
             AND LOWER(COALESCE(o.order_status, '')) <> 'cancelled'
             AND (osl.planned_date IS NOT NULL OR osl.revised_target_date IS NOT NULL OR osl.planned_start_date IS NOT NULL OR o.committed_delivery_date IS NOT NULL OR o.planned_install_start_date IS NOT NULL)
         ) st) AS stages,
        (CASE WHEN $2::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(prj)), '[]'::json)
           FROM (
             SELECT p.id, p.project_no, p.title, p.client_name, p.status, p.department, p.progress_percent,
                    p.planned_start_date, p.target_date, p.actual_completion_date, p.finance_order_id, p.project_manager_email, p.assigned_user_ids,
                    o.order_no, o.order_status, o.installation_status, o.delivery_status,
                    o.planned_install_start_date, o.planned_install_end_date,
                    COALESCE(ms.total_ms, 0)::int AS total_milestones,
                    COALESCE(ms.done_ms, 0)::int AS done_milestones
             FROM erp_projects p
             LEFT JOIN finance_orders o ON o.id = p.finance_order_id
             LEFT JOIN (
               SELECT project_id, COUNT(*) AS total_ms, COUNT(*) FILTER (WHERE status = 'Completed') AS done_ms
               FROM project_milestones GROUP BY project_id
             ) ms ON ms.project_id = p.id
             WHERE COALESCE(p.target_date, '') <> '' OR p.planned_start_date IS NOT NULL OR o.planned_install_start_date IS NOT NULL
           ) prj
         ) ELSE '[]'::json END) AS projects,
        (CASE WHEN $1::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(io)), '[]'::json)
           FROM (
             SELECT o.id, o.order_no, o.client_name, o.project_name, o.order_status, o.installation_status,
                    o.planned_install_start_date, o.planned_install_end_date, o.project_id, o.created_by,
                    p.project_no, p.project_manager_email, p.assigned_user_ids
             FROM finance_orders o
             LEFT JOIN erp_projects p ON p.id = o.project_id
             WHERE COALESCE(o.is_historical, false) = false
               AND LOWER(COALESCE(o.order_status, '')) <> 'cancelled'
               AND o.planned_install_start_date IS NOT NULL
           ) io
         ) ELSE '[]'::json END) AS install_orders`,
      [canOrders || canService || canDispatch, canOrders]
    ).catch(() => null),
    query(
      `SELECT
        (CASE WHEN $1::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(fu)), '[]'::json)
           FROM (
             SELECT pf.id, pf.client_name, pf.order_id, pf.invoice_no, pf.status, pf.next_followup_date, pf.promised_date, pf.due_date,
                    pf.responsible_user_id, pf.responsible_email, o.order_no
             FROM payment_followups pf
             LEFT JOIN finance_orders o ON o.id = pf.order_id
             WHERE pf.status NOT IN ('Cancelled')
           ) fu
         ) ELSE '[]'::json END) AS followups,
        (SELECT COALESCE(json_agg(row_to_json(tsk)), '[]'::json)
         FROM (
           SELECT id, task_no, title, dedupe_key, entity_type, entity_id, status, priority, due_at,
                  assigned_to_user_id, assigned_to_name, created_by_user_id, department
           FROM erp_tasks WHERE status NOT IN ('Cancelled') AND due_at IS NOT NULL ORDER BY due_at ASC LIMIT 300
         ) tsk) AS tasks,
        (SELECT COALESCE(json_agg(row_to_json(lv)), '[]'::json)
         FROM (
           SELECT id, user_id, user_name, leave_type, start_date, end_date, status, days_count, department
           FROM employee_leave_requests WHERE status = 'Approved' ORDER BY start_date DESC LIMIT 200
         ) lv) AS leaves,
        (CASE WHEN $2::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(st)), '[]'::json)
           FROM (
             SELECT id, ticket_no, subject, client_name, status, priority, scheduled_visit_date, created_at, assigned_engineer_email
             FROM service_tickets
             WHERE scheduled_visit_date IS NOT NULL OR status IN ('Open','In Progress','Scheduled')
           ) st
         ) ELSE '[]'::json END) AS tickets,
        (CASE WHEN $2::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(amc)), '[]'::json)
           FROM (
             SELECT id, amc_no, client_name, start_date, end_date, visit_frequency, status FROM amc_contracts WHERE status = 'Active'
           ) amc
         ) ELSE '[]'::json END) AS amcs,
        (CASE WHEN $2::boolean THEN (
           SELECT COALESCE(json_agg(row_to_json(eq)), '[]'::json)
           FROM (
             SELECT id, serial_no, equipment_name, client_name, project_id, finance_order_id, installation_date, warranty_end, status
             FROM installed_equipment WHERE COALESCE(warranty_end, '') <> ''
           ) eq
         ) ELSE '[]'::json END) AS equipment`,
      [canFollowup, canService]
    ).catch(() => null),
  ]);

  const cfg = configBatch?.rows?.[0] || {};
  const batchA = opsBatchA?.rows?.[0] || {};
  const batchB = opsBatchB?.rows?.[0] || {};
  const batchC = opsBatchC?.rows?.[0] || {};

  const holidaysRes = { rows: Array.isArray(cfg.holidays) ? cfg.holidays : [] };
  const rulesRes = { rows: cfg.rule ? [cfg.rule] : [] };
  const usersRes = { rows: Array.isArray(cfg.users) ? cfg.users : [] };
  const visitsRes = { rows: Array.isArray(batchA.visits) ? batchA.visits : [] };
  const drawingsRes = { rows: Array.isArray(batchA.drawings) ? batchA.drawings : [] };
  const poRes = { rows: Array.isArray(batchA.pos) ? batchA.pos : [] };
  const impRes = { rows: Array.isArray(batchA.imports) ? batchA.imports : [] };
  const woRes = { rows: Array.isArray(batchA.wos) ? batchA.wos : [] };
  const qcRes = { rows: Array.isArray(batchA.qcs) ? batchA.qcs : [] };
  const challanRes = { rows: Array.isArray(batchA.challans) ? batchA.challans : [] };
  const handoverRes = { rows: Array.isArray(batchB.handovers) ? batchB.handovers : [] };
  const stagesRes = { rows: Array.isArray(batchB.stages) ? batchB.stages : [] };
  const projectsRes = { rows: Array.isArray(batchB.projects) ? batchB.projects : [] };
  const installOrdersRes = { rows: Array.isArray(batchB.install_orders) ? batchB.install_orders : [] };
  const followupRes = { rows: Array.isArray(batchC.followups) ? batchC.followups : [] };
  const tasksRes = { rows: Array.isArray(batchC.tasks) ? batchC.tasks : [] };
  const leavesRes = { rows: Array.isArray(batchC.leaves) ? batchC.leaves : [] };
  const ticketsRes = { rows: Array.isArray(batchC.tickets) ? batchC.tickets : [] };
  const amcRes = { rows: Array.isArray(batchC.amcs) ? batchC.amcs : [] };
  const equipRes = { rows: Array.isArray(batchC.equipment) ? batchC.equipment : [] };

  const ruleRow = rulesRes?.rows?.[0];
  const holidayData = {
    holidays: (holidaysRes?.rows || []).map((r: any) => ({
      ...r,
      holiday_date: toIsoDate(r.holiday_date),
    })),
    weeklyOffs: Array.isArray(ruleRow?.weekly_offs_json)
      ? ruleRow.weekly_offs_json.map((n: any) => Number(n)).filter((n: number) => n >= 0 && n <= 6)
      : [0],
    workDayStart: String(ruleRow?.work_day_start || "09:30"),
    workDayEnd: String(ruleRow?.work_day_end || "18:30"),
  };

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
    const endDt = ev.endDate && /^\d{4}-\d{2}-\d{2}$/.test(ev.endDate) && ev.endDate >= ev.date ? ev.endDate : ev.date;
    ev.endDate = endDt;
    if (endDt < startBound || ev.date > endBound) return;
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
    const matchedUser = sv.engineer_email ? userByEmail.get(String(sv.engineer_email).toLowerCase()) : undefined;
    const uid = sv.assigned_user_id || matchedUser?.id || null;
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
      assigneeName: matchedUser?.name || sv.engineer_email || null,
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

  // 7. Installation Handovers & Order Installation Windows
  const installCoveredOrderIds = new Set<string>();
  for (const ih of handoverRes?.rows || []) {
    const startDt = toIsoDate(ih.planned_install_start_date || ih.installation_schedule_date || ih.commissioning_date);
    if (!startDt) continue;
    const endDt = toIsoDate(ih.planned_install_end_date) || startDt;
    const done = ih.status === "Completed" || ih.status === "Commissioned" || ih.installation_status === "Installed" || ih.installation_status === "Handed Over";
    const clientLabel = String(ih.client_name || ih.order_client || ih.equipment_name || "").trim();
    if (ih.finance_order_id) installCoveredOrderIds.add(String(ih.finance_order_id));
    pushEv({
      id: `inst_${ih.id}`,
      sourceTable: "installation_handovers",
      sourceId: ih.id,
      category: "installation",
      categoryLabel: "Installation",
      title: clientLabel ? `Installation — ${clientLabel}` : `Installation (${ih.handover_no})`,
      subtitle: `${ih.handover_no}${ih.order_no ? ` · ${ih.order_no}` : ""} · ${done ? "Commissioned" : ih.status || "Scheduled"}`,
      date: startDt,
      endDate: endDt >= startDt ? endDt : startDt,
      status: done ? "Commissioned" : ih.status || "Scheduled",
      isOverdue: Boolean(!done && (endDt >= startDt ? endDt : startDt) < todayIso),
      isCompleted: done,
      department: "Service",
      clientName: clientLabel || null,
      assigneeName: ih.engineer_name || ih.supervisor_name || null,
      teamNames: String(ih.team_names || "")
        .split(/[,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      projectId: ih.project_id || null,
      financeOrderId: ih.finance_order_id || null,
      orderNo: ih.order_no || null,
      linkView: ih.finance_order_id ? "finance" : "service",
      linkRef: ih.finance_order_id ? `order:${ih.finance_order_id}` : ih.id,
      canReschedule: isAdmin || hasPermission(user, "service.manage") || hasPermission(user, "finance.orders"),
    });
  }

  for (const ord of installOrdersRes?.rows || []) {
    if (installCoveredOrderIds.has(String(ord.id))) continue;
    const startDt = toIsoDate(ord.planned_install_start_date);
    if (!startDt) continue;
    const endDtRaw = toIsoDate(ord.planned_install_end_date) || startDt;
    const endDt = endDtRaw >= startDt ? endDtRaw : startDt;
    const done = ord.installation_status === "Installed" || ord.installation_status === "Handed Over" || ord.installation_status === "Commissioned";
    const teamIds: string[] = Array.isArray(ord.assigned_user_ids) ? ord.assigned_user_ids.map(String) : [];
    const mgr = userByEmail.get(String(ord.project_manager_email || "").toLowerCase());
    if (!isAdmin && !allowAllScope && mgr?.id !== user.userId && !teamIds.includes(user.userId)) continue;
    const teamNames = teamIds.map((tid) => userById.get(tid)?.name).filter(Boolean) as string[];
    const clientLabel = String(ord.client_name || ord.project_name || ord.order_no || "").trim();
    installCoveredOrderIds.add(String(ord.id));
    pushEv({
      id: `ordinst_${ord.id}`,
      sourceTable: "finance_orders",
      sourceId: ord.id,
      category: "installation",
      categoryLabel: "Installation",
      title: clientLabel ? `Installation — ${clientLabel}` : `Installation (${ord.order_no})`,
      subtitle: `${ord.order_no}${ord.project_no ? ` · ${ord.project_no}` : ""} · ${ord.installation_status || "Scheduled"}`,
      date: startDt,
      endDate: endDt,
      status: ord.installation_status || "Scheduled",
      isOverdue: Boolean(!done && endDt < todayIso),
      isCompleted: done,
      department: "Site / Installation",
      assigneeUserId: mgr?.id || null,
      assigneeName: mgr?.name || ord.created_by || null,
      teamNames,
      clientName: ord.client_name || null,
      projectId: ord.project_id || null,
      projectNo: ord.project_no || null,
      financeOrderId: ord.id,
      orderNo: ord.order_no || null,
      linkView: "finance",
      linkRef: `order:${ord.id}`,
      canReschedule: isAdmin || hasPermission(user, "finance.orders") || hasPermission(user, "service.manage"),
    });
  }

  // 8. Order Stage Schedules & Project Milestones (with canonical progress + deduplicated installation stages)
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
    const isInstStage = st.stage_key === "installation" || String(st.stage_label || "").toLowerCase().includes("installation");
    if (isInstStage && installCoveredOrderIds.has(String(st.finance_order_id))) continue;
    const startDt = isInstStage && st.planned_install_start_date ? toIsoDate(st.planned_install_start_date) : toIsoDate(st.planned_start_date) || targetDt;
    const endDt = isInstStage && st.planned_install_end_date ? toIsoDate(st.planned_install_end_date) : targetDt;
    const sFin = startDt && startDt <= targetDt ? startDt : targetDt;
    const eFin = endDt && endDt >= sFin ? endDt : sFin;
    const done = st.status === "Completed" || st.status === "Skipped";
    const teamNames = teamArr.map((tid) => userById.get(tid)?.name).filter(Boolean) as string[];
    pushEv({
      id: `stage_${st.id}`,
      sourceTable: "erp_order_stage_logs",
      sourceId: st.id,
      category: isInstStage ? "installation" : "order_stage",
      categoryLabel: isInstStage ? "Installation" : "Order Stage",
      title: st.client_name ? `${st.stage_label} — ${st.client_name}` : `${st.order_no} · ${st.stage_label}`,
      subtitle: `${st.order_no}${st.assigned_user_name ? ` · ${st.assigned_user_name}` : ""} · ${st.status}`,
      date: sFin,
      endDate: eFin,
      status: st.status,
      priority: st.order_priority || "Normal",
      isOverdue: Boolean(!done && eFin < todayIso),
      isCompleted: done,
      department: st.assigned_department || st.project_department || "Operations",
      assigneeUserId: st.assigned_user_id || null,
      assigneeName: st.assigned_user_name || null,
      teamNames,
      clientName: st.client_name || null,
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
    const isInstProj = Boolean(prj.planned_install_start_date) || prj.status === "Installing";
    const startDt = toIsoDate(prj.planned_install_start_date || prj.target_date || prj.planned_start_date);
    if (!startDt) continue;
    const endDtRaw = toIsoDate(prj.planned_install_end_date || prj.target_date) || startDt;
    const endDt = isInstProj && endDtRaw >= startDt ? endDtRaw : startDt;
    // Skip duplicate installation banner if order installation is already explicitly scheduled above
    if (isInstProj && prj.finance_order_id && installCoveredOrderIds.has(String(prj.finance_order_id))) continue;

    const done =
      prj.status === "Handed Over" ||
      prj.status === "Completed" ||
      prj.installation_status === "Handed Over" ||
      prj.installation_status === "Installed" ||
      Boolean(prj.actual_completion_date);
    const totalMs = Number(prj.total_milestones || 0);
    const doneMs = Number(prj.done_milestones || 0);
    const storedPct = Number(prj.progress_percent || 0);
    const effectivePct = done
      ? 100
      : totalMs > 0
      ? Math.max(storedPct, Math.round((doneMs / totalMs) * 100))
      : storedPct;
    const effectiveStatus = done && (prj.status === "Planning" || !prj.status) ? "Handed Over" : prj.status || "In Progress";
    const teamNames = teamIds.map((tid) => userById.get(tid)?.name).filter(Boolean) as string[];
    const phaseLabel = isInstProj ? "Installation" : effectiveStatus === "Manufacturing" ? "Production" : effectiveStatus;
    const displaySubject = prj.client_name ? `${phaseLabel} — ${prj.client_name}` : `${prj.title || prj.project_no}`;

    pushEv({
      id: `prj_${prj.id}`,
      sourceTable: "erp_projects",
      sourceId: prj.id,
      category: isInstProj ? "installation" : "order_stage",
      categoryLabel: isInstProj ? "Installation" : "Project",
      title: displaySubject,
      subtitle: `${prj.project_no}${prj.order_no ? ` · ${prj.order_no}` : ""} · ${effectiveStatus} (${effectivePct}%)`,
      date: startDt,
      endDate: endDt,
      status: `${effectiveStatus} (${effectivePct}%)`,
      isOverdue: Boolean(!done && endDt < todayIso),
      isCompleted: done,
      department: prj.department || "Projects",
      assigneeUserId: mgr?.id || null,
      assigneeName: mgr?.name || prj.project_manager_email || null,
      teamNames,
      clientName: prj.client_name || null,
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
      assigneeName: (pf.responsible_user_id ? userById.get(String(pf.responsible_user_id))?.name : null) || pf.responsible_email || null,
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
    const engUser = st.assigned_engineer_email ? userByEmail.get(String(st.assigned_engineer_email).toLowerCase()) : undefined;
    if (!canSeeAssignedRecord(engUser?.id || null, st.assigned_engineer_email, "Service")) continue;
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
      assigneeUserId: engUser?.id || null,
      assigneeName: engUser?.name || st.assigned_engineer_email || null,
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
      today: filtered.filter((e) => e.date <= todayIso && (e.endDate || e.date) >= todayIso && !e.isHoliday).length,
      upcoming7d: filtered.filter((e) => !e.isHoliday && !e.isCompleted && (e.endDate || e.date) >= todayIso && e.date <= next6Iso).length,
    },
  };
}
