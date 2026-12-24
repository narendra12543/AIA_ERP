import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  checkHolidayOrWeeklyOffWarnings,
  getHolidaysAndWeeklyOffs,
  toIsoDate,
} from "@/lib/business-calendar";

export const dynamic = "force-dynamic";

function canManageHolidays(user: any): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "hr.attendance_manage") ||
    hasPermission(user, "employees.manage") ||
    hasPermission(user, "hr.employees_manage")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const companyId = String(req.nextUrl.searchParams.get("companyId") || "primary").trim() || "primary";
  const checkDatesParam = String(req.nextUrl.searchParams.get("checkDates") || "").trim();
  const data = await getHolidaysAndWeeklyOffs(companyId);
  const warnings = checkDatesParam
    ? await checkHolidayOrWeeklyOffWarnings(checkDatesParam.split(","), companyId)
    : [];

  return NextResponse.json({
    ...data,
    canManage: canManageHolidays(auth.user),
    warnings,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canManageHolidays(auth.user)) {
    return NextResponse.json(
      { error: "Forbidden: Admin or HR attendance/holiday permission required." },
      { status: 403 }
    );
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const companyId = String(body.companyId || "primary").trim() || "primary";
  await getHolidaysAndWeeklyOffs(companyId);
  const action = String(body.action || "add_holiday").trim();

  if (action === "add_holiday") {
    const holidayDate = toIsoDate(body.holidayDate || body.date);
    const name = String(body.name || "").trim().slice(0, 150);
    if (!holidayDate || !name) {
      return NextResponse.json({ error: "Holiday date and name are required." }, { status: 400 });
    }
    const holidayType = String(body.holidayType || "Company Holiday").trim().slice(0, 40);
    const isWorkingException = Boolean(body.isWorkingException);
    const isOptional = Boolean(body.isOptional);
    const notes = String(body.notes || "").trim().slice(0, 400);
    const id = `hol_${holidayDate}_${crypto.randomBytes(3).toString("hex")}`;

    const ins = await query(
      `INSERT INTO company_holidays (id, company_id, holiday_date, name, holiday_type, is_optional, is_working_exception, notes, created_by)
       VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (company_id, holiday_date, name)
       DO UPDATE SET holiday_type = EXCLUDED.holiday_type,
                     is_optional = EXCLUDED.is_optional,
                     is_working_exception = EXCLUDED.is_working_exception,
                     notes = EXCLUDED.notes,
                     updated_at = CURRENT_TIMESTAMP
       RETURNING id, holiday_date::text AS holiday_date, name, holiday_type, is_optional, is_working_exception, notes`,
      [id, companyId, holidayDate, name, holidayType, isOptional, isWorkingException, notes, auth.user.email]
    );

    await logAudit(
      auth.user.userId,
      isWorkingException ? "WORKING_DAY_EXCEPTION_SET" : "COMPANY_HOLIDAY_SAVED",
      { holidayDate, name, holidayType, isWorkingException },
      { actorName: auth.user.name, module: "hr", recordRef: holidayDate, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, holiday: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "delete_holiday") {
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Holiday id required." }, { status: 400 });
    await query(`DELETE FROM company_holidays WHERE id = $1 AND company_id = $2`, [id, companyId]);
    await logAudit(
      auth.user.userId,
      "COMPANY_HOLIDAY_DELETED",
      { id },
      { actorName: auth.user.name, module: "hr", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  }

  if (action === "set_weekly_offs") {
    const weeklyOffs = Array.isArray(body.weeklyOffs)
      ? Array.from(new Set(body.weeklyOffs.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6)))
      : [0];
    const workDayStart = /^\d{2}:\d{2}$/.test(String(body.workDayStart || "")) ? String(body.workDayStart) : "09:30";
    const workDayEnd = /^\d{2}:\d{2}$/.test(String(body.workDayEnd || "")) ? String(body.workDayEnd) : "18:30";

    await query(
      `INSERT INTO company_calendar_rules (company_id, weekly_offs_json, work_day_start, work_day_end, updated_by, updated_at)
       VALUES ($1,$2::jsonb,$3,$4,$5,CURRENT_TIMESTAMP)
       ON CONFLICT (company_id)
       DO UPDATE SET weekly_offs_json = EXCLUDED.weekly_offs_json,
                     work_day_start = EXCLUDED.work_day_start,
                     work_day_end = EXCLUDED.work_day_end,
                     updated_by = EXCLUDED.updated_by,
                     updated_at = CURRENT_TIMESTAMP`,
      [companyId, JSON.stringify(weeklyOffs), workDayStart, workDayEnd, auth.user.email]
    );
    await logAudit(
      auth.user.userId,
      "WEEKLY_OFF_RULES_UPDATED",
      { weeklyOffs, workDayStart, workDayEnd },
      { actorName: auth.user.name, module: "hr", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, weeklyOffs, workDayStart, workDayEnd });
  }

  return NextResponse.json({ error: "Unsupported holiday action." }, { status: 400 });
}
