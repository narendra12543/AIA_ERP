import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { createCentralNotification } from "@/lib/notifications";
import { getHolidaysAndWeeklyOffs } from "@/lib/business-calendar";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureEnterpriseConnectivitySchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canManageAll =
    isAdmin ||
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "hr.employees_view") ||
    hasPermission(auth.user, "hr.employees_manage") ||
    hasPermission(auth.user, "people.leave_approve") ||
    hasPermission(auth.user, "users.manage");
  const hidePersonal = !isAdmin && !hasPermission(auth.user, "hr.confidential_view") && Boolean(auth.user.confidentialFields?.hide_employee_personal);

  const [empRes, leaveRes, assetRes] = await Promise.all([
    canManageAll
      ? query(
          `SELECT COALESCE(u.id, ep.id) AS id, ep.id AS employee_profile_id, ep.user_id, ep.employee_id,
                  COALESCE(ep.full_name, u.name) AS name, COALESCE(NULLIF(ep.work_email,''), ep.email, u.email, '') AS email,
                  COALESCE(u.role, ep.role, 'STAFF') AS role,
                  COALESCE(d.name, ep.department, '') AS department, COALESCE(g.name, ep.designation, '') AS designation,
                  COALESCE(ep.mobile, '') AS mobile, ep.joining_date, ep.employment_type, ep.employment_status,
                  COALESCE(ep.has_erp_login, (u.id IS NOT NULL)) AS has_erp_login,
                  COALESCE(ep.erp_access_status, CASE WHEN u.id IS NOT NULL THEN 'Active' ELSE 'Not Required' END) AS erp_access_status,
                  CASE WHEN u.id IS NOT NULL THEN (u.status = 'active' AND u.offboarded_at IS NULL)
                       ELSE LOWER(COALESCE(ep.employment_status,'Active')) NOT IN ('exited','resigned','inactive','terminated') END AS is_active,
                  COALESCE(ep.created_at, u.created_at) AS created_at
           FROM employee_profiles ep
           FULL OUTER JOIN users u ON u.id = ep.user_id
           LEFT JOIN departments d ON d.id = COALESCE(ep.department_id, u.department_id)
           LEFT JOIN designations g ON g.id = COALESCE(ep.designation_id, u.designation_id)
           ORDER BY COALESCE(ep.full_name, u.name) ASC LIMIT 350`,
          []
        ).catch(() => null)
      : query(
          `SELECT u.id, ep.id AS employee_profile_id, ep.user_id, ep.employee_id, COALESCE(ep.full_name, u.name) AS name, u.email, u.role,
                  COALESCE(d.name, ep.department, '') AS department, COALESCE(g.name, ep.designation, '') AS designation,
                  COALESCE(ep.mobile, '') AS mobile, ep.joining_date, ep.employment_type, ep.employment_status,
                  true AS has_erp_login, COALESCE(ep.erp_access_status, 'Active') AS erp_access_status,
                  (u.status = 'active') AS is_active, u.created_at
           FROM users u
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
           LEFT JOIN departments d ON d.id = ep.department_id
           LEFT JOIN designations g ON g.id = ep.designation_id
           WHERE u.id = $1 LIMIT 1`,
          [auth.user.userId]
        ).catch(() => null),
    canManageAll
      ? query(`SELECT * FROM employee_leave_requests ORDER BY created_at DESC LIMIT 200`, []).catch(() => null)
      : query(
          `SELECT * FROM employee_leave_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
          [auth.user.userId]
        ).catch(() => null),
    canManageAll
      ? query(`SELECT * FROM employee_assets ORDER BY created_at DESC LIMIT 200`, []).catch(() => null)
      : query(
          `SELECT * FROM employee_assets WHERE assigned_to_user_id = $1 ORDER BY created_at DESC`,
          [auth.user.userId]
        ).catch(() => null),
  ]);

  const sanitizedEmployees = (empRes?.rows || []).map((e: any) => {
    if (!hidePersonal || e.user_id === auth.user.userId) return e;
    return { ...e, mobile: e.mobile ? "******" : "" };
  });

  const holidayInfo = await getHolidaysAndWeeklyOffs("primary").catch(() => ({
    holidays: [],
    weeklyOffs: [0],
    workDayStart: "09:30",
    workDayEnd: "18:30",
  }));

  return NextResponse.json({
    canManageAll,
    employees: sanitizedEmployees,
    leaveRequests: leaveRes?.rows || [],
    assets: assetRes?.rows || [],
    holidays: holidayInfo.holidays.map((h) => ({
      id: h.id,
      date: h.holiday_date,
      name: h.name,
      holiday_type: h.holiday_type,
      is_optional: h.is_optional,
      is_working_exception: h.is_working_exception,
    })),
    weeklyOffs: holidayInfo.weeklyOffs,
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

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const action = String(body.action || "").trim();

  if (action === "apply_leave") {
    const startDate = String(body.startDate || "").trim();
    const endDate = String(body.endDate || startDate).trim();
    if (!startDate) return NextResponse.json({ error: "Start date is required." }, { status: 400 });
    const id = `lv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const dept = String(body.department || auth.user.departmentId || "General");
    const leaveType = String(body.leaveType || "Casual");
    const daysCount = Math.max(0.5, Number(body.daysCount || 1));
    const reason = String(body.reason || "");

    const res = await query(
      `INSERT INTO employee_leave_requests (
         id, workspace_id, user_id, user_email, user_name, department,
         leave_type, start_date, end_date, days_count, reason, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Pending') RETURNING *`,
      [id, DEFAULT_WORKSPACE_ID, auth.user.userId, auth.user.email, auth.user.name, dept, leaveType, startDate, endDate, daysCount, reason]
    );

    // Sync into Central Approval Requests so Approval Centre surfaces leave requests immediately
    await query(
      `INSERT INTO central_approval_requests (
         id, workspace_id, company_id, approval_kind, entity_type, entity_id, entity_ref,
         title, department_id, requested_by_user_id, requested_by_name, amount, status, remarks
       ) VALUES ($1,$2,'primary','leave_request','leave_request',$3,$3,$4,$5,$6,$7,$8,'Pending',$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        `car_${id}`,
        DEFAULT_WORKSPACE_ID,
        id,
        `${leaveType} Leave (${startDate}${endDate !== startDate ? ` to ${endDate}` : ""}) - ${auth.user.name}`,
        dept,
        auth.user.userId,
        auth.user.name,
        daysCount,
        reason,
      ]
    ).catch(() => {});

    // Notify authorized leave approvers (Admin / people.leave_approve)
    const approvers = await query(
      `SELECT id FROM users WHERE status = 'active' AND id <> $1 AND (role = 'Admin' OR permissions::text LIKE '%people.leave_approve%') LIMIT 10`,
      [auth.user.userId]
    ).catch(() => ({ rows: [] }));
    for (const ap of approvers?.rows || []) {
      await createCentralNotification({
        targetUserId: String(ap.id),
        title: `Leave Request: ${auth.user.name}`,
        message: `${leaveType} leave from ${startDate} to ${endDate} (${daysCount}d).`,
        module: "approvals",
        category: "approval",
        recordRef: id,
        linkView: "approvals",
        linkRef: `car_${id}`,
        createdByUserId: auth.user.userId,
      });
    }

    return NextResponse.json({ success: true, leaveRequest: res?.rows[0] });
  }

  if (action === "review_leave") {
    if (!isAdmin && !hasPermission(auth.user, "people.leave_approve")) {
      return NextResponse.json({ error: "Forbidden: people.leave_approve required." }, { status: 403 });
    }
    const id = String(body.id || "").trim();
    const decision = String(body.decision || "Approved") === "Rejected" ? "Rejected" : "Approved";
    const existing = await query(`SELECT user_id, start_date, end_date, leave_type FROM employee_leave_requests WHERE id = $1 LIMIT 1`, [id]);
    if (!existing?.rows[0]) return NextResponse.json({ error: "Leave request not found." }, { status: 404 });
    if (!isAdmin && existing.rows[0].user_id === auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Self-approval of leave requests is not permitted." }, { status: 403 });
    }
    const res = await query(
      `UPDATE employee_leave_requests
       SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [decision, auth.user.email, id]
    );
    await query(
      `UPDATE central_approval_requests
       SET status = $1, decided_by_user_id = $2, decided_by_name = $3, decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE entity_type = 'leave_request' AND entity_id = $4 AND status = 'Pending'`,
      [decision, auth.user.userId, auth.user.name, id]
    ).catch(() => {});
    if (existing.rows[0].user_id && existing.rows[0].user_id !== auth.user.userId) {
      await createCentralNotification({
        targetUserId: String(existing.rows[0].user_id),
        title: `Leave Request ${decision}`,
        message: `Your ${existing.rows[0].leave_type} leave (${existing.rows[0].start_date}) was ${decision.toLowerCase()} by ${auth.user.name}.`,
        module: "people",
        category: "approval",
        recordRef: id,
        linkView: "people",
        linkRef: id,
        createdByUserId: auth.user.userId,
      });
    }
    return NextResponse.json({ success: true, leaveRequest: res?.rows[0] });
  }

  if (action === "assign_asset") {
    if (!isAdmin && !hasPermission(auth.user, "employees.manage")) {
      return NextResponse.json({ error: "Forbidden: employees.manage required." }, { status: 403 });
    }
    const assetTag = String(body.assetTag || "").trim().toUpperCase();
    const assetName = String(body.assetName || "").trim();
    if (!assetTag || !assetName) {
      return NextResponse.json({ error: "assetTag and assetName required." }, { status: 400 });
    }
    let resolvedEmail = String(body.assignedToEmail || "").trim();
    if (body.assignedToUserId && !resolvedEmail) {
      const uR = await query(`SELECT email FROM users WHERE id = $1 LIMIT 1`, [body.assignedToUserId]).catch(() => null);
      resolvedEmail = String(uR?.rows?.[0]?.email || "");
    }
    const id = `ast_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO employee_assets (
         id, workspace_id, asset_tag, asset_name, category, assigned_to_user_id,
         assigned_to_email, assigned_date, condition, status, notes, fixed_asset_id, project_id, condition_notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Good',$9,$10,$11,$12,$13) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        assetTag,
        assetName,
        String(body.category || "IT / Laptop"),
        body.assignedToUserId || null,
        resolvedEmail,
        String(body.assignedDate || new Date().toISOString().slice(0, 10)),
        body.assignedToUserId ? "Assigned" : body.projectId ? "Assigned to Project" : "Available",
        String(body.notes || ""),
        body.fixedAssetId ? String(body.fixedAssetId) : null,
        body.projectId ? String(body.projectId) : null,
        String(body.conditionNotes || ""),
      ]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Asset tag ${assetTag} already exists.` }, { status: 409 });
    }
    await logAudit(auth.user.userId, "EMPLOYEE_ASSET_CREATED", { assetTag, assetName, assignedToUserId: body.assignedToUserId || null }, { actorName: auth.user.name, module: "people", recordRef: assetTag, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, asset: (res as any)?.rows?.[0] });
  }

  if (action === "return_asset" || action === "reassign_asset" || action === "update_asset_condition") {
    if (!isAdmin && !hasPermission(auth.user, "employees.manage")) {
      return NextResponse.json({ error: "Forbidden: employees.manage required." }, { status: 403 });
    }
    const assetId = String(body.id || "").trim();
    if (!assetId) return NextResponse.json({ error: "Asset id is required." }, { status: 400 });
    const curRes = await query(`SELECT * FROM employee_assets WHERE id = $1 LIMIT 1`, [assetId]);
    const cur = curRes?.rows?.[0];
    if (!cur) return NextResponse.json({ error: "Asset record not found." }, { status: 404 });

    if (action === "return_asset") {
      const returnCondition = String(body.condition || "Good");
      const condNotes = String(body.conditionNotes || "").trim();
      const stampedNote = `${String(cur.notes || "").trim()} [Returned ${new Date().toISOString().slice(0, 10)}]`.trim();
      const upd = await query(
        `UPDATE employee_assets
         SET status = 'Available',
             assigned_to_user_id = NULL,
             assigned_to_email = '',
             project_id = NULL,
             condition = $1,
             return_condition = $2,
             condition_notes = $3,
             returned_by = $4,
             notes = $5
         WHERE id = $6 RETURNING *`,
        [returnCondition, returnCondition, condNotes, auth.user.name, stampedNote, assetId]
      );
      await logAudit(auth.user.userId, "EMPLOYEE_ASSET_RETURNED", { assetId, assetTag: cur.asset_tag, returnCondition }, { actorName: auth.user.name, module: "people", recordRef: cur.asset_tag, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, asset: upd?.rows?.[0] });
    }

    if (action === "reassign_asset") {
      const toUserId = body.assignedToUserId ? String(body.assignedToUserId).trim() : null;
      const toProjectId = body.projectId ? String(body.projectId).trim() : null;
      let toEmail = "";
      if (toUserId) {
        const uR = await query(`SELECT email FROM users WHERE id = $1 LIMIT 1`, [toUserId]).catch(() => null);
        toEmail = String(uR?.rows?.[0]?.email || "");
      }
      const upd = await query(
        `UPDATE employee_assets
         SET assigned_to_user_id = $1,
             assigned_to_email = $2,
             project_id = $3,
             assigned_date = CURRENT_DATE::text,
             status = $4,
             condition = COALESCE($5, condition),
             condition_notes = COALESCE($6, condition_notes)
         WHERE id = $7 RETURNING *`,
        [toUserId, toEmail, toProjectId, toUserId ? "Assigned" : toProjectId ? "Assigned to Project" : "Available", body.condition || null, body.conditionNotes || null, assetId]
      );
      await logAudit(auth.user.userId, "EMPLOYEE_ASSET_REASSIGNED", { assetId, toUserId, toProjectId }, { actorName: auth.user.name, module: "people", recordRef: cur.asset_tag, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, asset: upd?.rows?.[0] });
    }

    // update_asset_condition
    const upd = await query(
      `UPDATE employee_assets
       SET condition = COALESCE($1, condition),
           status = COALESCE($2, status),
           condition_notes = COALESCE($3, condition_notes)
       WHERE id = $4 RETURNING *`,
      [body.condition || null, body.status || null, body.conditionNotes || null, assetId]
    );
    await logAudit(auth.user.userId, "EMPLOYEE_ASSET_CONDITION_UPDATED", { assetId, condition: body.condition, status: body.status }, { actorName: auth.user.name, module: "people", recordRef: cur.asset_tag, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, asset: upd?.rows?.[0] });
  }

  if (action === "handover_offboarding") {
    if (!isAdmin && !hasPermission(auth.user, "employees.manage") && !hasPermission(auth.user, "users.manage")) {
      return NextResponse.json({ error: "Forbidden: employees.manage or Admin required." }, { status: 403 });
    }
    const fromUserId = String(body.fromUserId || "").trim();
    const toUserId = String(body.toUserId || "").trim();
    if (!fromUserId || !toUserId || fromUserId === toUserId) {
      return NextResponse.json({ error: "Valid distinct fromUserId and toUserId required." }, { status: 400 });
    }

    const toUserRes = await query(`SELECT email, name FROM users WHERE id = $1 LIMIT 1`, [toUserId]);
    const toEmail = toUserRes?.rows[0]?.email || "";
    const toName = toUserRes?.rows[0]?.name || "";
    if (!toEmail) return NextResponse.json({ error: "Target handover user not found." }, { status: 404 });

    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tasksRes = await client.query(
        `UPDATE erp_tasks
         SET previous_owners_json = COALESCE(previous_owners_json, '[]'::jsonb) || jsonb_build_object('userId', assigned_to_user_id, 'name', assigned_to_name, 'changedAt', CURRENT_TIMESTAMP, 'changedBy', $4::text),
             assigned_to_user_id = $1,
             assigned_to_name = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE assigned_to_user_id = $3 AND status NOT IN ('Completed', 'Cancelled')`,
        [toUserId, toName, fromUserId, auth.user.name]
      );
      const leadsRes = await client.query(
        `UPDATE crm_leads
         SET assigned_to_user_id = $1, assigned_to_email = $2, updated_at = CURRENT_TIMESTAMP
         WHERE assigned_to_user_id = $3 AND stage NOT IN ('Won', 'Lost')`,
        [toUserId, toEmail, fromUserId]
      ).catch(() => ({ rowCount: 0 }));
      const assetsRes = await client.query(
        `UPDATE employee_assets
         SET status = 'Available', assigned_to_user_id = NULL, assigned_to_email = '', returned_by = $2, notes = COALESCE(notes, '') || ' [Returned on offboarding]'
         WHERE assigned_to_user_id = $1`,
        [fromUserId, auth.user.name]
      );
      await client.query(
        `UPDATE delegated_authorities SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP WHERE (delegator_user_id = $2 OR delegate_user_id = $2) AND status = 'Active'`,
        [auth.user.email, fromUserId]
      ).catch(() => {});
      await client.query(
        `UPDATE access_requests SET status = 'Revoked', updated_at = CURRENT_TIMESTAMP WHERE target_user_id = $1 AND status IN ('Pending','Approved')`,
        [fromUserId]
      ).catch(() => {});
      await client.query("COMMIT");
      await logAudit(
        auth.user.userId,
        "EMPLOYEE_HANDOVER_COMPLETED",
        { fromUserId, toUserId, tasksTransferred: tasksRes.rowCount, leadsTransferred: leadsRes.rowCount, assetsReturned: assetsRes.rowCount },
        { actorName: auth.user.name, module: "people", recordRef: fromUserId, outcome: "SUCCESS" }
      );
      return NextResponse.json({
        success: true,
        tasksTransferred: tasksRes.rowCount || 0,
        leadsTransferred: leadsRes.rowCount || 0,
        assetsReturned: assetsRes.rowCount || 0,
      });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Offboarding handover failed." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  return NextResponse.json({ error: "Unsupported people action." }, { status: 400 });
}
