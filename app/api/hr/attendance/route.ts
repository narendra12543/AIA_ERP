import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

const DEFAULT_COMPANY_HOLIDAYS = [
  { id: "hol_def_1", holiday_date: "2026-01-26", name: "Republic Day", holiday_type: "National Holiday", is_optional: false },
  { id: "hol_def_2", holiday_date: "2026-05-01", name: "Maharashtra Day / Labour Day", holiday_type: "State Holiday", is_optional: false },
  { id: "hol_def_3", holiday_date: "2026-08-15", name: "Independence Day", holiday_type: "National Holiday", is_optional: false },
  { id: "hol_def_4", holiday_date: "2026-10-02", name: "Gandhi Jayanti", holiday_type: "National Holiday", is_optional: false },
  { id: "hol_def_5", holiday_date: "2026-11-08", name: "Diwali Holiday", holiday_type: "Festival Holiday", is_optional: false },
];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canManageAll =
    isAdmin ||
    hasPermission(auth.user, "hr.attendance_manage") ||
    hasPermission(auth.user, "hr.employees_view") ||
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "people.leave_approve");

  const sp = req.nextUrl.searchParams;
  const month = String(sp.get("month") || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const employeeProfileId = sp.get("employeeProfileId")?.trim() || "";
  const year = Number(month.slice(0, 4)) || new Date().getFullYear();

  const [recRes, regRes, holRes, balRes, selfEpRes] = await Promise.all([
    canManageAll
      ? query(
          `SELECT ar.*, ep.employee_id AS emp_code, ep.full_name, ep.department, ep.has_erp_login
           FROM attendance_records ar
           LEFT JOIN employee_profiles ep ON ep.id = ar.employee_profile_id
           WHERE TO_CHAR(ar.work_date, 'YYYY-MM') = $1
             ${employeeProfileId ? "AND ar.employee_profile_id = $2" : ""}
           ORDER BY ar.work_date DESC, ep.full_name ASC
           LIMIT 500`,
          employeeProfileId ? [month, employeeProfileId] : [month]
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT ar.*, ep.employee_id AS emp_code, ep.full_name, ep.department, ep.has_erp_login
           FROM attendance_records ar
           LEFT JOIN employee_profiles ep ON ep.id = ar.employee_profile_id
           WHERE ar.user_id = $1 AND TO_CHAR(ar.work_date, 'YYYY-MM') = $2
           ORDER BY ar.work_date DESC LIMIT 100`,
          [auth.user.userId, month]
        ).catch(() => ({ rows: [] })),
    canManageAll
      ? query(
          `SELECT reg.*, ep.employee_id AS emp_code, ep.full_name
           FROM attendance_regularizations reg
           LEFT JOIN employee_profiles ep ON ep.id = reg.employee_profile_id
           ORDER BY CASE reg.status WHEN 'Pending' THEN 1 ELSE 2 END, reg.created_at DESC LIMIT 120`,
          []
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT reg.*, ep.employee_id AS emp_code, ep.full_name
           FROM attendance_regularizations reg
           LEFT JOIN employee_profiles ep ON ep.id = reg.employee_profile_id
           WHERE reg.user_id = $1 ORDER BY reg.created_at DESC LIMIT 60`,
          [auth.user.userId]
        ).catch(() => ({ rows: [] })),
    query(`SELECT * FROM company_holidays ORDER BY holiday_date ASC LIMIT 100`, []).catch(() => ({ rows: [] })),
    canManageAll
      ? query(
          `SELECT b.*, ep.employee_id AS emp_code, ep.full_name
           FROM employee_leave_balances b
           LEFT JOIN employee_profiles ep ON ep.id = b.employee_profile_id
           WHERE b.year = $1
           ORDER BY ep.full_name ASC, b.leave_type ASC LIMIT 300`,
          [year]
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT b.*, ep.employee_id AS emp_code, ep.full_name
           FROM employee_leave_balances b
           LEFT JOIN employee_profiles ep ON ep.id = b.employee_profile_id
           WHERE b.user_id = $1 AND b.year = $2
           ORDER BY b.leave_type ASC`,
          [auth.user.userId, year]
        ).catch(() => ({ rows: [] })),
    query(`SELECT id, employee_id, full_name FROM employee_profiles WHERE user_id = $1 LIMIT 1`, [auth.user.userId]).catch(() => ({ rows: [] })),
  ]);

  const holidays = (holRes.rows || []).length > 0 ? holRes.rows : DEFAULT_COMPANY_HOLIDAYS;

  return NextResponse.json({
    canManageAll,
    month,
    selfEmployeeProfile: selfEpRes.rows?.[0] || null,
    records: recRes.rows || [],
    regularizations: regRes.rows || [],
    holidays,
    leaveBalances: balRes.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canManage = isAdmin || hasPermission(auth.user, "hr.attendance_manage") || hasPermission(auth.user, "employees.manage");

  if (action === "check_in" || action === "check_out") {
    const epRes = await query(`SELECT id FROM employee_profiles WHERE user_id = $1 LIMIT 1`, [auth.user.userId]);
    const empId = epRes?.rows?.[0]?.id || `ep_u_${auth.user.userId}`;
    const today = new Date().toISOString().slice(0, 10);
    const workMode = ["Office", "Factory", "Site Visit", "Remote"].includes(String(body.workMode || ""))
      ? String(body.workMode)
      : "Office";

    if (action === "check_in") {
      const id = `att_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const ins = await query(
        `INSERT INTO attendance_records (id, company_id, employee_profile_id, user_id, work_date, check_in_at, work_mode, status, remarks, source)
         VALUES ($1,'primary',$2,$3,$4,CURRENT_TIMESTAMP,$5,'Present',$6,'Self')
         ON CONFLICT (employee_profile_id, work_date) DO UPDATE SET
           check_in_at = COALESCE(attendance_records.check_in_at, CURRENT_TIMESTAMP),
           work_mode = EXCLUDED.work_mode,
           status = 'Present',
           remarks = COALESCE(NULLIF(EXCLUDED.remarks,''), attendance_records.remarks),
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [id, empId, auth.user.userId, today, workMode, String(body.remarks || "").slice(0, 400)]
      );
      await logAudit(auth.user.userId, "ATTENDANCE_CHECK_IN", { workDate: today, workMode }, { actorName: auth.user.name, module: "people", recordRef: today, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, record: ins?.rows?.[0] });
    }

    const upd = await query(
      `UPDATE attendance_records
       SET check_out_at = CURRENT_TIMESTAMP,
           hours_worked = CASE WHEN check_in_at IS NOT NULL THEN ROUND((EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - check_in_at)) / 3600.0)::numeric, 2) ELSE hours_worked END,
           remarks = COALESCE(NULLIF($1,''), remarks),
           updated_at = CURRENT_TIMESTAMP
       WHERE employee_profile_id = $2 AND work_date = $3
       RETURNING *`,
      [String(body.remarks || "").slice(0, 400), empId, today]
    );
    if (!upd || upd.rows.length === 0) {
      return NextResponse.json({ error: "Please check in first before checking out." }, { status: 400 });
    }
    await logAudit(auth.user.userId, "ATTENDANCE_CHECK_OUT", { workDate: today }, { actorName: auth.user.name, module: "people", recordRef: today, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, record: upd.rows[0] });
  }

  if (action === "mark_attendance") {
    if (!canManage) return NextResponse.json({ error: "Forbidden: hr.attendance_manage required." }, { status: 403 });
    const empId = String(body.employeeProfileId || "").trim();
    const workDate = String(body.workDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!empId) return NextResponse.json({ error: "employeeProfileId required." }, { status: 400 });
    const epRes = await query(`SELECT id, user_id FROM employee_profiles WHERE id = $1 LIMIT 1`, [empId]);
    const ep = epRes?.rows?.[0];
    if (!ep) return NextResponse.json({ error: "Employee profile not found." }, { status: 404 });

    const id = `att_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const hoursWorked = Math.max(0, Math.min(24, Number(body.hoursWorked ?? 8)));
    const status = String(body.status || "Present");
    const workMode = String(body.workMode || "Factory");
    const ins = await query(
      `INSERT INTO attendance_records (id, company_id, employee_profile_id, user_id, work_date, work_mode, status, hours_worked, remarks, source, approved_by)
       VALUES ($1,'primary',$2,$3,$4,$5,$6,$7,$8,'HR',$9)
       ON CONFLICT (employee_profile_id, work_date) DO UPDATE SET
         work_mode = EXCLUDED.work_mode, status = EXCLUDED.status, hours_worked = EXCLUDED.hours_worked,
         remarks = EXCLUDED.remarks, source = 'HR', approved_by = EXCLUDED.approved_by, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [id, empId, ep.user_id || null, workDate, workMode, status, hoursWorked, String(body.remarks || "").slice(0, 400), auth.user.email]
    );
    await logAudit(auth.user.userId, "ATTENDANCE_MARKED", { empId, workDate, status }, { actorName: auth.user.name, module: "people", recordRef: empId, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, record: ins?.rows?.[0] });
  }

  if (action === "request_regularization") {
    const workDate = String(body.workDate || "").slice(0, 10);
    const reason = String(body.reason || "").trim();
    if (!workDate || !reason) return NextResponse.json({ error: "workDate and reason are required." }, { status: 400 });
    const epRes = await query(`SELECT id FROM employee_profiles WHERE user_id = $1 LIMIT 1`, [auth.user.userId]);
    const empId = epRes?.rows?.[0]?.id || `ep_u_${auth.user.userId}`;
    const id = `areg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const ins = await query(
      `INSERT INTO attendance_regularizations (id, company_id, employee_profile_id, user_id, work_date, requested_mode, requested_status, reason, status)
       VALUES ($1,'primary',$2,$3,$4,$5,$6,$7,'Pending') RETURNING *`,
      [id, empId, auth.user.userId, workDate, String(body.requestedMode || "Site Visit"), String(body.requestedStatus || "Present"), reason.slice(0, 600)]
    );
    await createCentralNotification({
      targetRole: "ADMIN",
      title: `Attendance Regularization: ${auth.user.name}`,
      message: `${workDate} · ${reason.slice(0, 100)}`,
      module: "people",
      category: "approval",
      recordRef: id,
      linkView: "people",
      createdByUserId: auth.user.userId,
    }).catch(() => {});
    return NextResponse.json({ success: true, regularization: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "decide_regularization") {
    if (!canManage && !hasPermission(auth.user, "people.leave_approve")) {
      return NextResponse.json({ error: "Forbidden: hr.attendance_manage or people.leave_approve required." }, { status: 403 });
    }
    const id = String(body.id || "").trim();
    const decision = String(body.decision || "").toLowerCase();
    if (!id || !["approve", "reject"].includes(decision)) {
      return NextResponse.json({ error: "id and decision (approve|reject) required." }, { status: 400 });
    }
    const curRes = await query(`SELECT * FROM attendance_regularizations WHERE id = $1 AND status = 'Pending' LIMIT 1`, [id]);
    const cur = curRes?.rows?.[0];
    if (!cur) return NextResponse.json({ error: "Pending regularization not found." }, { status: 404 });
    if (!isAdmin && cur.user_id === auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Self-approval of attendance regularization is blocked." }, { status: 403 });
    }
    const nextStatus = decision === "approve" ? "Approved" : "Rejected";
    await query(
      `UPDATE attendance_regularizations SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP, review_note = $3 WHERE id = $4`,
      [nextStatus, auth.user.email, String(body.note || "").slice(0, 400), id]
    );
    if (decision === "approve") {
      const attId = `att_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      await query(
        `INSERT INTO attendance_records (id, company_id, employee_profile_id, user_id, work_date, work_mode, status, hours_worked, remarks, source, approved_by)
         VALUES ($1,'primary',$2,$3,$4,$5,$6,8,'Regularized','Regularization',$7)
         ON CONFLICT (employee_profile_id, work_date) DO UPDATE SET
           work_mode = EXCLUDED.work_mode, status = EXCLUDED.status, hours_worked = GREATEST(attendance_records.hours_worked, 8),
           approved_by = EXCLUDED.approved_by, updated_at = CURRENT_TIMESTAMP`,
        [attId, cur.employee_profile_id, cur.user_id, cur.work_date, cur.requested_mode, cur.requested_status, auth.user.email]
      );
    }
    return NextResponse.json({ success: true, status: nextStatus });
  }

  if (action === "upsert_holiday") {
    if (!canManage) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const holidayDate = String(body.holidayDate || "").slice(0, 10);
    const name = String(body.name || "").trim();
    if (!holidayDate || !name) return NextResponse.json({ error: "holidayDate and name required." }, { status: 400 });
    const id = `hol_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const ins = await query(
      `INSERT INTO company_holidays (id, company_id, holiday_date, name, holiday_type, is_optional, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (company_id, holiday_date, name) DO UPDATE SET holiday_type = EXCLUDED.holiday_type, is_optional = EXCLUDED.is_optional
       RETURNING *`,
      [id, String(body.companyId || "primary"), holidayDate, name.slice(0, 160), String(body.holidayType || "Public Holiday"), Boolean(body.isOptional), auth.user.email]
    );
    return NextResponse.json({ success: true, holiday: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "allocate_leave_balance") {
    if (!canManage) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const empId = String(body.employeeProfileId || "").trim();
    const year = Number(body.year || new Date().getFullYear());
    const leaveType = String(body.leaveType || "Casual").trim();
    const allocatedDays = Math.max(0, Number(body.allocatedDays ?? 12));
    if (!empId) return NextResponse.json({ error: "employeeProfileId required." }, { status: 400 });
    const ep = (await query(`SELECT user_id FROM employee_profiles WHERE id = $1 LIMIT 1`, [empId]))?.rows?.[0];
    if (!ep) return NextResponse.json({ error: "Employee profile not found." }, { status: 404 });
    const id = `lb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const ins = await query(
      `INSERT INTO employee_leave_balances (id, company_id, employee_profile_id, user_id, year, leave_type, allocated_days)
       VALUES ($1,'primary',$2,$3,$4,$5,$6)
       ON CONFLICT (employee_profile_id, year, leave_type) DO UPDATE SET
         allocated_days = EXCLUDED.allocated_days, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [id, empId, ep.user_id || null, year, leaveType, allocatedDays]
    );
    return NextResponse.json({ success: true, balance: ins?.rows?.[0] });
  }

  return NextResponse.json({ error: "Unsupported attendance action." }, { status: 400 });
}
