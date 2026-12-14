import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, recordEntityTimeline } from "@/lib/erp-core";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canViewAll = isAdmin || hasPermission(auth.user, "tasks.manage");
  const entityType = req.nextUrl.searchParams.get("entityType");
  const entityId = req.nextUrl.searchParams.get("entityId");
  const status = req.nextUrl.searchParams.get("status");
  const onlyMine = req.nextUrl.searchParams.get("mine") === "1";

  const where: string[] = ["1=1"];
  const params: any[] = [];

  if (!canViewAll || onlyMine) {
    params.push(auth.user.userId);
    where.push(`(assigned_to_user_id = $${params.length} OR created_by_user_id = $${params.length})`);
  }
  if (entityType && entityId) {
    params.push(entityType, entityId);
    where.push(`entity_type = $${params.length - 1} AND entity_id = $${params.length}`);
  }
  if (status && status !== "ALL") {
    params.push(status);
    where.push(`status = $${params.length}`);
  }

  const res = await query(
    `SELECT * FROM erp_tasks
     WHERE ${where.join(" AND ")}
     ORDER BY CASE status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Blocked' THEN 3 WHEN 'Completed' THEN 4 ELSE 5 END,
              due_at ASC NULLS LAST,
              created_at DESC
     LIMIT 200`,
    params
  ).catch(() => null);

  return NextResponse.json({ tasks: res?.rows || [] });
}

export async function POST(req: NextRequest) {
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

  const title = String(body.title || "").trim();
  if (!title) {
    return NextResponse.json({ error: "Task title is required." }, { status: 400 });
  }

  const companyId = String(body.companyId || "primary").trim() || "primary";
  const assignedToUserId = body.assignedToUserId ? String(body.assignedToUserId).trim() : auth.user.userId;
  const isAssigningOther = assignedToUserId !== auth.user.userId;
  if (
    isAssigningOther &&
    !isCanonicalAdminSubject(auth.user) &&
    !hasPermission(auth.user, "tasks.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: Task management permission required to assign other users." }, { status: 403 });
  }

  let assignedToName = auth.user.name;
  if (assignedToUserId) {
    const uRes = await query(`SELECT name FROM users WHERE id = $1 LIMIT 1`, [assignedToUserId]).catch(() => null);
    if (uRes?.rows[0]?.name) assignedToName = uRes.rows[0].name;
  }

  const alloc = await allocateEntityNumber(null, { companyId, entityType: "task", prefix: "TSK" });
  const id = `tsk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const insertRes = await query(
    `INSERT INTO erp_tasks (
       id, company_id, task_no, title, description, task_type, priority, status,
       entity_type, entity_id, entity_ref, assigned_to_user_id, assigned_to_name,
       created_by_user_id, created_by_name, due_at, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Open',$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
     RETURNING *`,
    [
      id,
      companyId,
      alloc.number,
      title.slice(0, 235),
      String(body.description || "").slice(0, 2000),
      String(body.taskType || "general").slice(0, 48),
      String(body.priority || "Normal").slice(0, 20),
      body.entityType ? String(body.entityType) : null,
      body.entityId ? String(body.entityId) : null,
      body.entityRef ? String(body.entityRef) : null,
      assignedToUserId,
      assignedToName,
      auth.user.userId,
      auth.user.name,
      body.dueAt ? new Date(body.dueAt).toISOString() : null,
      JSON.stringify(body.metadata || {}),
    ]
  );

  if (body.entityType && body.entityId) {
    await recordEntityTimeline({
      companyId,
      entityType: String(body.entityType),
      entityId: String(body.entityId),
      entityRef: String(body.entityRef || ""),
      eventType: "task_created",
      summary: `Created task ${alloc.number}: ${title} (Assigned: ${assignedToName})`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
  }

  if (assignedToUserId && assignedToUserId !== auth.user.userId) {
    await createCentralNotification({
      targetUserId: assignedToUserId,
      title: `Task Assigned: ${alloc.number}`,
      message: `${auth.user.name} assigned "${title}" to you.`,
      module: "tasks",
      category: "system",
      recordRef: alloc.number,
      linkView: "tasks",
      linkRef: id,
      createdByUserId: auth.user.userId,
    });
  }

  return NextResponse.json({ success: true, task: insertRes?.rows[0] || { id, task_no: alloc.number } }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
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

  if (body.action === "handover_user") {
    if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "users.manage")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const fromUserId = String(body.fromUserId || "").trim();
    const toUserId = String(body.toUserId || "").trim();
    if (!fromUserId || !toUserId) {
      return NextResponse.json({ error: "fromUserId and toUserId required." }, { status: 400 });
    }
    const targetUser = await query(`SELECT name FROM users WHERE id = $1 LIMIT 1`, [toUserId]).catch(() => null);
    const toName = targetUser?.rows[0]?.name || "Reassigned User";
    const upd = await query(
      `UPDATE erp_tasks
       SET assigned_to_user_id = $1, assigned_to_name = $2, updated_at = CURRENT_TIMESTAMP
       WHERE assigned_to_user_id = $3 AND status IN ('Open', 'In Progress', 'Blocked')
       RETURNING id`,
      [toUserId, toName, fromUserId]
    );
    await logAudit(auth.user.userId, "TASKS_HANDOVER", { fromUserId, toUserId, count: upd?.rows.length || 0 }, { actorName: auth.user.name, module: "tasks", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, reassignedCount: upd?.rows.length || 0 });
  }

  const taskId = String(body.id || "").trim();
  if (!taskId) {
    return NextResponse.json({ error: "Task id required." }, { status: 400 });
  }

  const curRes = await query(`SELECT * FROM erp_tasks WHERE id = $1 LIMIT 1`, [taskId]).catch(() => null);
  const task = curRes?.rows[0];
  if (!task) {
    return NextResponse.json({ error: "Task not found." }, { status: 404 });
  }

  const isMine = task.assigned_to_user_id === auth.user.userId || task.created_by_user_id === auth.user.userId;
  if (!isMine && !isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "tasks.manage")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const nextStatus = body.status ? String(body.status) : task.status;
  const completedAt = nextStatus === "Completed" ? new Date().toISOString() : task.completed_at;
  const completedBy = nextStatus === "Completed" ? auth.user.userId : task.completed_by_user_id;

  const upd = await query(
    `UPDATE erp_tasks
     SET status = $1,
         priority = $2,
         due_at = $3,
         completed_at = $4,
         completed_by_user_id = $5,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $6
     RETURNING *`,
    [
      nextStatus,
      body.priority ? String(body.priority) : task.priority,
      body.dueAt !== undefined ? (body.dueAt ? new Date(body.dueAt).toISOString() : null) : task.due_at,
      completedAt,
      completedBy,
      taskId,
    ]
  );

  return NextResponse.json({ success: true, task: upd?.rows[0] });
}
