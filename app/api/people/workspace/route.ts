import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getAuthorizedMailboxes } from "@/lib/mail-auth";
import { recordEntityTimeline } from "@/lib/erp-core";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canViewOthers =
    isAdmin ||
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "users.manage") ||
    hasPermission(auth.user, "tasks.manage");

  const requestedUserId = req.nextUrl.searchParams.get("employeeUserId")?.trim();
  if (requestedUserId && requestedUserId !== auth.user.userId && !canViewOthers) {
    return NextResponse.json({ error: "Forbidden: Manager or HR permission required to view another employee's 360 workspace." }, { status: 403 });
  }
  const targetUserId = requestedUserId || auth.user.userId;
  const isSelf = targetUserId === auth.user.userId;

  const [, userRes, rawMailboxes] = await Promise.all([
    ensureEnterpriseConnectivitySchema(),
    query(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at,
              ep.id AS employee_profile_id, ep.employee_id, ep.full_name, ep.mobile,
              COALESCE(d.name, ep.department, 'General') AS department,
              COALESCE(g.name, ep.designation, 'Employee') AS designation,
              ep.joining_date, ep.employment_status,
              rm.name AS reporting_manager_name
       FROM users u
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN designations g ON g.id = ep.designation_id
       LEFT JOIN users rm ON rm.id = ep.reporting_manager_id
       WHERE u.id = $1 LIMIT 1`,
      [targetUserId]
    ).catch(() => null),
    isSelf ? getAuthorizedMailboxes(auth.user).catch(() => []) : Promise.resolve([]),
  ]);
  const profile = userRes?.rows?.[0];
  if (!profile) {
    return NextResponse.json({ error: "Employee record not found." }, { status: 404 });
  }
  const hidePersonal = !isAdmin && targetUserId !== auth.user.userId && Boolean(auth.user.confidentialFields?.hide_employee_personal);
  if (hidePersonal && profile.mobile) {
    profile.mobile = "******";
  }

  const targetEmail = String(profile.email || "");
  const empProfileId = String(profile.employee_profile_id || "");
  const includeAudit = canViewOthers || isSelf;
  const canApproveExp = isAdmin || hasPermission(auth.user, "expenses.approve");
  const canApproveCen = isAdmin || hasPermission(auth.user, "people.leave_approve") || hasPermission(auth.user, "drawings.approve");

  const [qARes, qBRes, qCRes, qDRes] = await Promise.all([
    query(
      `SELECT
        COALESCE((
          SELECT json_agg(t) FROM (
            SELECT * FROM erp_tasks
            WHERE assigned_to_user_id = $1 OR created_by_user_id = $1
            ORDER BY CASE status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Blocked' THEN 3 WHEN 'Completed' THEN 4 ELSE 5 END,
                     due_at ASC NULLS LAST, created_at DESC
            LIMIT 150
          ) t
        ), '[]'::json) AS tasks,
        COALESCE((
          SELECT json_agg(p) FROM (
            SELECT id, project_no, title, client_name, status, workflow_type, target_date, next_action, delay_reason
            FROM erp_projects
            WHERE project_manager_email = $2 OR created_by = $2 OR assigned_user_ids::text LIKE $3
            ORDER BY updated_at DESC LIMIT 40
          ) p
        ), '[]'::json) AS projects,
        COALESCE((
          SELECT json_agg(c) FROM (
            SELECT id, claim_no, expense_date, COALESCE(NULLIF(description, ''), category_name, paid_to, claim_no) AS title, category_name, paid_to, description, amount, COALESCE(approved_amount, amount) AS approved_amount, status, reimbursement_status
            FROM expense_claims
            WHERE user_id = $1
            ORDER BY expense_date DESC, created_at DESC LIMIT 30
          ) c
        ), '[]'::json) AS claims,
        CASE WHEN $4::boolean THEN COALESCE((
          SELECT json_agg(al) FROM (
            SELECT id, action, module, record_ref, outcome, created_at
            FROM audit_logs
            WHERE user_id = $1
            ORDER BY created_at DESC LIMIT 25
          ) al
        ), '[]'::json) ELSE '[]'::json END AS audit_activity`,
      [targetUserId, targetEmail, `%${targetUserId}%`, includeAudit]
    ).catch(() => ({ rows: [{}] })),
    query(
      `SELECT
        COALESCE((
          SELECT json_agg(u) FROM (
            SELECT * FROM employee_work_updates WHERE user_id = $1 ORDER BY work_date DESC, created_at DESC LIMIT 40
          ) u
        ), '[]'::json) AS updates,
        COALESCE((
          SELECT json_agg(m) FROM (
            SELECT DISTINCT cm.id, cm.title, cm.start_at AS start_time, cm.end_at AS end_time, cm.meet_link, cm.status
            FROM calendar_meetings cm
            LEFT JOIN calendar_participants cp ON cp.meeting_id = cm.id
            WHERE (cm.organizer_user_id = $1 OR cp.user_id = $1)
              AND cm.start_at >= CURRENT_DATE - INTERVAL '1 day'
            ORDER BY cm.start_at ASC LIMIT 20
          ) m
        ), '[]'::json) AS meetings,
        COALESCE((
          SELECT json_agg(v) FROM (
            SELECT id, site_address, visit_date, engineer_email, notes, project_id, quotation_id
            FROM crm_site_visits
            WHERE assigned_user_id = $1 OR engineer_email = $2
            ORDER BY visit_date DESC LIMIT 25
          ) v
        ), '[]'::json) AS visits,
        COALESCE((
          SELECT json_agg(rr) FROM (
            SELECT id, title, report_type, due_date, status, instructions, requester_id
            FROM report_requests
            WHERE assignee_id = $1
            ORDER BY created_at DESC LIMIT 25
          ) rr
        ), '[]'::json) AS report_requests`,
      [targetUserId, targetEmail]
    ).catch(() => ({ rows: [{}] })),
    query(
      `SELECT
        COALESCE((
          SELECT json_agg(a) FROM (
            SELECT id, advance_no, advance_date, amount, adjusted_amount, returned_amount, balance_amount, status
            FROM employee_advances
            WHERE user_id = $1 OR ($2 <> '' AND employee_profile_id = $2)
            ORDER BY advance_date DESC LIMIT 20
          ) a
        ), '[]'::json) AS advances,
        COALESCE((
          SELECT json_agg(rb) FROM (
            SELECT er.id, er.voucher_no, er.payment_date, er.amount, er.payment_mode, er.reference_no, er.status, er.acknowledged_by_employee
            FROM expense_reimbursements er
            LEFT JOIN expense_claims ec ON ec.id = er.claim_id
            WHERE ec.user_id = $1 OR ($2 <> '' AND er.employee_profile_id = $2)
            ORDER BY er.payment_date DESC LIMIT 20
          ) rb
        ), '[]'::json) AS reimbursements,
        COALESCE((
          SELECT json_agg(ea) FROM (
            SELECT * FROM employee_assets WHERE assigned_to_user_id = $1 ORDER BY assigned_date DESC
          ) ea
        ), '[]'::json) AS assets`,
      [targetUserId, empProfileId]
    ).catch(() => ({ rows: [{}] })),
    query(
      `SELECT
        COALESCE((
          SELECT json_agg(tl) FROM (
            SELECT entity_type, entity_id, entity_ref, event_type, summary, created_at
            FROM erp_activity_timeline
            WHERE actor_user_id = $1
            ORDER BY created_at DESC LIMIT 30
          ) tl
        ), '[]'::json) AS timeline,
        COALESCE((
          SELECT json_agg(td) FROM (
            SELECT id, device_name, browser, os, approval_status, last_activity_at AS last_seen_at
            FROM trusted_devices
            WHERE user_id = $1
            ORDER BY last_activity_at DESC NULLS LAST LIMIT 10
          ) td
        ), '[]'::json) AS devices,
        CASE WHEN $2::boolean AND $3::boolean THEN (SELECT COUNT(*)::int FROM purchase_orders WHERE approval_status IN ('Pending Approval','Submitted')) ELSE 0 END AS po_cnt,
        CASE WHEN $2::boolean AND $4::boolean THEN (SELECT COUNT(*)::int FROM expense_claims WHERE status IN ('Submitted','Under Review','Pending Approval','Pending')) ELSE 0 END AS exp_cnt,
        CASE WHEN $2::boolean AND $5::boolean THEN (SELECT COUNT(*)::int FROM central_approval_requests WHERE status = 'Pending') ELSE 0 END AS cen_cnt`,
      [targetUserId, isSelf, isAdmin, canApproveExp, canApproveCen]
    ).catch(() => ({ rows: [{}] })),
  ]);

  const heavyRow = qARes?.rows?.[0] || {};
  const lightRow = {
    ...(qBRes?.rows?.[0] || {}),
    ...(qCRes?.rows?.[0] || {}),
    ...(qDRes?.rows?.[0] || {}),
  };
  const allTasks = Array.isArray(heavyRow.tasks) ? heavyRow.tasks : [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const assignedToTarget = allTasks.filter((t: any) => t.assigned_to_user_id === targetUserId);
  const todayTasks = assignedToTarget.filter(
    (t: any) =>
      t.status !== "Completed" &&
      t.status !== "Cancelled" &&
      (!t.due_at || new Date(t.due_at).toISOString().slice(0, 10) === todayIso)
  );
  const overdueTasks = assignedToTarget.filter(
    (t: any) =>
      t.status !== "Completed" &&
      t.status !== "Cancelled" &&
      t.due_at &&
      new Date(t.due_at).toISOString().slice(0, 10) < todayIso
  );
  const upcomingTasks = assignedToTarget.filter(
    (t: any) =>
      t.status !== "Completed" &&
      t.status !== "Cancelled" &&
      t.due_at &&
      new Date(t.due_at).toISOString().slice(0, 10) > todayIso
  );
  const completedTasks = assignedToTarget.filter((t: any) => t.status === "Completed");
  const onTimeCompletedCount = completedTasks.filter(
    (t: any) => !t.due_at || (t.completed_at && new Date(t.completed_at).getTime() <= new Date(t.due_at).getTime())
  ).length;
  const workUpdates = Array.isArray(lightRow.updates) ? lightRow.updates : [];
  const hoursLogged = workUpdates.reduce((s: number, u: any) => s + Number(u.hours_spent || 0), 0);

  // Authorized mailboxes (strictly status-only for own view or Admin)
  const mailboxes = isSelf
    ? rawMailboxes.map((m) => ({
        id: m.id,
        email_address: m.email_address,
        connection_status: String(m.connection_status || "Pending"),
        is_default: Boolean(m.is_default),
      }))
    : [];

  return NextResponse.json({
    isSelf,
    canManageAll: canViewOthers,
    profile,
    accountability: {
      assignedCount: assignedToTarget.length,
      openCount: assignedToTarget.filter((t: any) => t.status !== "Completed" && t.status !== "Cancelled").length,
      completedCount: completedTasks.length,
      onTimeCompletedCount,
      overdueCount: overdueTasks.length,
      hoursLoggedLast30d: Number(hoursLogged.toFixed(2)),
    },
    tasks: {
      today: todayTasks,
      upcoming: upcomingTasks,
      overdue: overdueTasks,
      completedRecent: completedTasks.slice(0, 20),
    },
    projects: Array.isArray(heavyRow.projects) ? heavyRow.projects : [],
    workUpdates,
    meetings: Array.isArray(lightRow.meetings) ? lightRow.meetings : [],
    siteVisits: Array.isArray(lightRow.visits) ? lightRow.visits : [],
    reportRequests: Array.isArray(lightRow.report_requests) ? lightRow.report_requests : [],
    expenses: Array.isArray(heavyRow.claims) ? heavyRow.claims : [],
    advances: Array.isArray(lightRow.advances) ? lightRow.advances : [],
    reimbursements: Array.isArray(lightRow.reimbursements) ? lightRow.reimbursements : [],
    assets: Array.isArray(lightRow.assets) ? lightRow.assets : [],
    recentRecords: Array.isArray(lightRow.timeline) ? lightRow.timeline : [],
    devices: Array.isArray(lightRow.devices) ? lightRow.devices : [],
    auditActivity: Array.isArray(heavyRow.audit_activity) ? heavyRow.audit_activity : [],
    mailboxes,
    pendingApprovals: {
      purchaseOrders: Number(lightRow.po_cnt || 0),
      expenses: Number(lightRow.exp_cnt || 0),
      central: Number(lightRow.cen_cnt || 0),
    },
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureEnterpriseConnectivitySchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const summary = String(body.summary || "").trim();
  if (!summary) {
    return NextResponse.json({ error: "Work update summary is required." }, { status: 400 });
  }
  const epRes = await query(`SELECT id FROM employee_profiles WHERE user_id = $1 LIMIT 1`, [auth.user.userId]).catch(() => null);
  const empProfileId = epRes?.rows?.[0]?.id || null;
  const id = `ewu_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const hoursSpent = Math.max(0, Math.min(24, Number(body.hoursSpent || 0)));
  const workDate = body.workDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.workDate)) ? String(body.workDate) : new Date().toISOString().slice(0, 10);

  const res = await query(
    `INSERT INTO employee_work_updates (
       id, company_id, user_id, employee_profile_id, work_date, task_id, project_id, finance_order_id,
       update_type, summary, hours_spent, blockers, next_plan
     ) VALUES ($1,'primary',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [
      id,
      auth.user.userId,
      empProfileId,
      workDate,
      body.taskId ? String(body.taskId) : null,
      body.projectId ? String(body.projectId) : null,
      body.financeOrderId ? String(body.financeOrderId) : null,
      String(body.updateType || "Daily Progress"),
      summary.slice(0, 1500),
      hoursSpent,
      String(body.blockers || "").slice(0, 600),
      String(body.nextPlan || "").slice(0, 600),
    ]
  );

  if (body.taskId) {
    await query(
      `UPDATE erp_tasks SET work_notes = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [summary.slice(0, 2000), String(body.taskId)]
    ).catch(() => {});
  }
  if (body.projectId) {
    await recordEntityTimeline({
      entityType: "project",
      entityId: String(body.projectId),
      eventType: "daily_work_update",
      summary: `${auth.user.name} logged ${hoursSpent}h: ${summary.slice(0, 140)}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
  }
  await logAudit(auth.user.userId, "EMPLOYEE_WORK_UPDATE_LOGGED", { id, workDate, hoursSpent }, { actorName: auth.user.name, module: "people", recordRef: id, outcome: "SUCCESS" });
  return NextResponse.json({ success: true, workUpdate: res?.rows?.[0] }, { status: 201 });
}
