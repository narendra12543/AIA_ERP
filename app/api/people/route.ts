import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const DEFAULT_HOLIDAYS = [
  { date: "2026-01-26", name: "Republic Day" },
  { date: "2026-05-01", name: "Maharashtra Day / Labour Day" },
  { date: "2026-08-15", name: "Independence Day" },
  { date: "2026-10-02", name: "Gandhi Jayanti" },
  { date: "2026-11-08", name: "Diwali Holiday" },
];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canManageAll =
    isAdmin ||
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "people.leave_approve") ||
    hasPermission(auth.user, "users.manage");

  const [empRes, leaveRes, assetRes] = await Promise.all([
    canManageAll
      ? query(
          `SELECT u.id, ep.employee_id, COALESCE(ep.full_name, u.name) AS name, u.email, u.role,
                  COALESCE(ep.department, '') AS department, COALESCE(ep.designation, '') AS designation,
                  (u.status = 'active') AS is_active, u.created_at
           FROM users u
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
           ORDER BY COALESCE(ep.full_name, u.name) ASC LIMIT 300`,
          []
        ).catch(() => null)
      : query(
          `SELECT u.id, ep.employee_id, COALESCE(ep.full_name, u.name) AS name, u.email, u.role,
                  COALESCE(ep.department, '') AS department, COALESCE(ep.designation, '') AS designation,
                  (u.status = 'active') AS is_active, u.created_at
           FROM users u
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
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

  return NextResponse.json({
    canManageAll,
    employees: empRes?.rows || [],
    leaveRequests: leaveRes?.rows || [],
    assets: assetRes?.rows || [],
    holidays: DEFAULT_HOLIDAYS,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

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
    const res = await query(
      `INSERT INTO employee_leave_requests (
         id, workspace_id, user_id, user_email, user_name, department,
         leave_type, start_date, end_date, days_count, reason, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Pending') RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        auth.user.userId,
        auth.user.email,
        auth.user.name,
        String(body.department || auth.user.departmentId || "General"),
        String(body.leaveType || "Casual"),
        startDate,
        endDate,
        Math.max(0.5, Number(body.daysCount || 1)),
        String(body.reason || ""),
      ]
    );
    return NextResponse.json({ success: true, leaveRequest: res?.rows[0] });
  }

  if (action === "review_leave") {
    if (!isAdmin && !hasPermission(auth.user, "people.leave_approve")) {
      return NextResponse.json({ error: "Forbidden: people.leave_approve required." }, { status: 403 });
    }
    const id = String(body.id || "").trim();
    const decision = String(body.decision || "Approved");
    const existing = await query(`SELECT user_id FROM employee_leave_requests WHERE id = $1 LIMIT 1`, [id]);
    if (!existing?.rows[0]) return NextResponse.json({ error: "Leave request not found." }, { status: 404 });
    if (!isAdmin && existing.rows[0].user_id === auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Self-approval of leave requests is not permitted." }, { status: 403 });
    }
    const res = await query(
      `UPDATE employee_leave_requests
       SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [decision === "Rejected" ? "Rejected" : "Approved", auth.user.email, id]
    );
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
    const id = `ast_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO employee_assets (
         id, workspace_id, asset_tag, asset_name, category, assigned_to_user_id,
         assigned_to_email, assigned_date, condition, status, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Good','Assigned',$9) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        assetTag,
        assetName,
        String(body.category || "IT / Laptop"),
        body.assignedToUserId || null,
        String(body.assignedToEmail || ""),
        String(body.assignedDate || new Date().toISOString().slice(0, 10)),
        String(body.notes || ""),
      ]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Asset tag ${assetTag} already exists.` }, { status: 409 });
    }
    return NextResponse.json({ success: true, asset: (res as any)?.rows?.[0] });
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
         SET assigned_to_user_id = $1, assigned_to_name = $2, updated_at = CURRENT_TIMESTAMP
         WHERE assigned_to_user_id = $3 AND status != 'Completed'`,
        [toUserId, toName, fromUserId]
      );
      const leadsRes = await client.query(
        `UPDATE crm_leads
         SET assigned_to_user_id = $1, assigned_to_email = $2, updated_at = CURRENT_TIMESTAMP
         WHERE assigned_to_user_id = $3 AND stage NOT IN ('Won', 'Lost')`,
        [toUserId, toEmail, fromUserId]
      ).catch(() => ({ rowCount: 0 }));
      const assetsRes = await client.query(
        `UPDATE employee_assets
         SET status = 'Available', notes = COALESCE(notes, '') || ' [Returned on offboarding]'
         WHERE assigned_to_user_id = $1`,
        [fromUserId]
      );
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
