import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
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
  await ensureEnterpriseConnectivitySchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canViewAll = isAdmin || hasPermission(auth.user, "tasks.manage") || hasPermission(auth.user, "employees.manage");
  const entityType = req.nextUrl.searchParams.get("entityType");
  const entityId = req.nextUrl.searchParams.get("entityId");
  const status = req.nextUrl.searchParams.get("status");
  const assigneeUserId = req.nextUrl.searchParams.get("assigneeUserId");
  const department = req.nextUrl.searchParams.get("department");
  const dueWindow = req.nextUrl.searchParams.get("dueWindow"); // today | upcoming | overdue
  const onlyMine = req.nextUrl.searchParams.get("mine") === "1";

  const where: string[] = ["1=1"];
  const params: any[] = [];

  if (!canViewAll || onlyMine) {
    params.push(auth.user.userId);
    where.push(`(assigned_to_user_id = $${params.length} OR created_by_user_id = $${params.length})`);
  } else if (assigneeUserId) {
    params.push(assigneeUserId);
    where.push(`assigned_to_user_id = $${params.length}`);
  }
  if (entityType && entityId) {
    params.push(entityType, entityId);
    where.push(`entity_type = $${params.length - 1} AND entity_id = $${params.length}`);
  }
  if (status && status !== "ALL") {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (department && department !== "ALL") {
    params.push(department);
    where.push(`LOWER(COALESCE(department, '')) = LOWER($${params.length})`);
  }
  if (dueWindow === "overdue") {
    where.push(`due_at IS NOT NULL AND due_at < CURRENT_DATE AND status NOT IN ('Completed', 'Cancelled')`);
  } else if (dueWindow === "today") {
    where.push(`due_at IS NOT NULL AND due_at::date = CURRENT_DATE AND status NOT IN ('Completed', 'Cancelled')`);
  } else if (dueWindow === "upcoming") {
    where.push(`due_at IS NOT NULL AND due_at::date > CURRENT_DATE AND status NOT IN ('Completed', 'Cancelled')`);
  }

  const res = await query(
    `SELECT * FROM erp_tasks
     WHERE ${where.join(" AND ")}
     ORDER BY CASE status WHEN 'Open' THEN 1 WHEN 'In Progress' THEN 2 WHEN 'Blocked' THEN 3 WHEN 'On Hold' THEN 4 WHEN 'Completed' THEN 5 ELSE 6 END,
              due_at ASC NULLS LAST,
              created_at DESC
     LIMIT 300`,
    params
  ).catch(() => null);

  const rows = res?.rows || [];
  const todayStr = new Date().toISOString().slice(0, 10);
  let todayCount = 0;
  let upcomingCount = 0;
  let overdueCount = 0;
  let pendingReviewCount = 0;
  for (const t of rows) {
    const active = t.status !== "Completed" && t.status !== "Cancelled";
    if (active && t.due_at) {
      const dStr = new Date(t.due_at).toISOString().slice(0, 10);
      if (dStr < todayStr) overdueCount++;
      else if (dStr === todayStr) todayCount++;
      else upcomingCount++;
    }
    if (t.review_status === "Pending Review") pendingReviewCount++;
  }

  return NextResponse.json({
    tasks: rows,
    canManageTeamTasks: canViewAll,
    summary: { todayCount, upcomingCount, overdueCount, pendingReviewCount },
  });
}

export async function POST(req: NextRequest) {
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

  const title = String(body.title || "").trim();
  if (!title) {
    return NextResponse.json({ error: "Task title is required." }, { status: 400 });
  }

  const dedupeKey = body.dedupeKey ? String(body.dedupeKey).trim() : null;
  if (dedupeKey) {
    const ex = await query(
      `SELECT * FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`,
      [dedupeKey]
    ).catch(() => null);
    if (ex?.rows?.[0]) {
      return NextResponse.json({ success: true, deduplicated: true, task: ex.rows[0] }, { status: 200 });
    }
  }

  const companyId = String(body.companyId || "primary").trim() || "primary";
  const assignedToUserId = body.assignedToUserId ? String(body.assignedToUserId).trim() : auth.user.userId;
  const isAssigningOther = assignedToUserId !== auth.user.userId;
  if (
    isAssigningOther &&
    !isCanonicalAdminSubject(auth.user) &&
    !hasPermission(auth.user, "tasks.manage") &&
    !hasPermission(auth.user, "employees.manage")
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
  const checklistJson = JSON.stringify(Array.isArray(body.checklist) ? body.checklist : []);
  const attachmentsJson = JSON.stringify(Array.isArray(body.attachments) ? body.attachments : []);

  const insertRes = await query(
    `INSERT INTO erp_tasks (
       id, company_id, task_no, title, description, task_type, priority, status,
       entity_type, entity_id, entity_ref, assigned_to_user_id, assigned_to_name,
       created_by_user_id, created_by_name, due_at, metadata,
       dedupe_key, department, depends_on_task_id, checklist_json, attachments_json, review_status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Open',$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20::jsonb,$21::jsonb,$22)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status NOT IN ('Cancelled')
     DO NOTHING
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
      dedupeKey,
      body.department ? String(body.department).trim() : null,
      body.dependsOnTaskId ? String(body.dependsOnTaskId).trim() : null,
      checklistJson,
      attachmentsJson,
      body.reviewRequired ? "Pending Review" : "Not Required",
    ]
  );

  if (!insertRes?.rows?.[0] && dedupeKey) {
    const ex = await query(`SELECT * FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`, [dedupeKey]);
    return NextResponse.json({ success: true, deduplicated: true, task: ex?.rows?.[0] }, { status: 200 });
  }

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
  await ensureEnterpriseConnectivitySchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const isManager = isCanonicalAdminSubject(auth.user) || hasPermission(auth.user, "tasks.manage") || hasPermission(auth.user, "employees.manage");

  if (body.action === "handover_user") {
    if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "users.manage") && !hasPermission(auth.user, "employees.manage")) {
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
       SET previous_owners_json = COALESCE(previous_owners_json, '[]'::jsonb) || jsonb_build_object('userId', assigned_to_user_id, 'name', assigned_to_name, 'changedAt', CURRENT_TIMESTAMP, 'changedBy', $4),
           assigned_to_user_id = $1,
           assigned_to_name = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE assigned_to_user_id = $3 AND status IN ('Open', 'In Progress', 'Blocked', 'On Hold')
       RETURNING id`,
      [toUserId, toName, fromUserId, auth.user.name]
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
  if (!isMine && !isManager) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Dependency check when moving to In Progress or Completed
  const requestedStatus = body.status ? String(body.status) : task.status;
  if ((requestedStatus === "In Progress" || requestedStatus === "Completed") && task.depends_on_task_id) {
    const depRes = await query(`SELECT task_no, status FROM erp_tasks WHERE id = $1 LIMIT 1`, [task.depends_on_task_id]).catch(() => null);
    const dep = depRes?.rows?.[0];
    if (dep && dep.status !== "Completed") {
      return NextResponse.json(
        { error: `Cannot mark ${requestedStatus}: dependent task ${dep.task_no} is still ${dep.status}.` },
        { status: 400 }
      );
    }
  }

  // Reassignment preserving prior owner accountability
  let nextAssigneeId = task.assigned_to_user_id;
  let nextAssigneeName = task.assigned_to_name;
  let nextPrevOwners = Array.isArray(task.previous_owners_json) ? [...task.previous_owners_json] : [];
  if (body.reassignToUserId && String(body.reassignToUserId).trim() !== task.assigned_to_user_id) {
    if (!isManager) {
      return NextResponse.json({ error: "Forbidden: Only authorized managers can reassign tasks." }, { status: 403 });
    }
    const newUid = String(body.reassignToUserId).trim();
    const uRes = await query(`SELECT name FROM users WHERE id = $1 AND status = 'active' LIMIT 1`, [newUid]).catch(() => null);
    if (!uRes?.rows?.[0]) return NextResponse.json({ error: "Target employee not found or inactive." }, { status: 404 });
    nextPrevOwners.push({
      userId: task.assigned_to_user_id,
      name: task.assigned_to_name,
      changedAt: new Date().toISOString(),
      changedBy: auth.user.name,
      reason: String(body.reassignReason || "Manager reassignment"),
    });
    nextAssigneeId = newUid;
    nextAssigneeName = String(uRes.rows[0].name || "Employee");
  }

  // Manager review decision
  let nextStatus = requestedStatus;
  let nextReviewStatus = task.review_status || "Not Required";
  let nextReviewedBy = task.reviewed_by || null;
  let nextReviewedAt = task.reviewed_at || null;
  if (body.reviewDecision === "Approved" || body.reviewDecision === "Changes Requested") {
    if (!isManager && task.created_by_user_id !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Review permission required." }, { status: 403 });
    }
    nextReviewStatus = body.reviewDecision;
    nextReviewedBy = auth.user.name;
    nextReviewedAt = new Date().toISOString();
    if (body.reviewDecision === "Changes Requested") {
      nextStatus = "In Progress";
    }
  } else if (nextStatus === "Completed" && task.review_status === "Not Required" && body.requireReview) {
    nextReviewStatus = "Pending Review";
  }

  const completedAt = nextStatus === "Completed" ? new Date().toISOString() : nextStatus === "Open" || nextStatus === "In Progress" ? null : task.completed_at;
  const completedBy = nextStatus === "Completed" ? auth.user.userId : nextStatus === "Open" || nextStatus === "In Progress" ? null : task.completed_by_user_id;

  const upd = await query(
    `UPDATE erp_tasks
     SET status = $1,
         priority = $2,
         due_at = $3,
         completed_at = $4,
         completed_by_user_id = $5,
         assigned_to_user_id = $6,
         assigned_to_name = $7,
         previous_owners_json = $8::jsonb,
         work_notes = $9,
         completion_evidence = $10,
         checklist_json = $11::jsonb,
         attachments_json = $12::jsonb,
         department = $13,
         review_status = $14,
         reviewed_by = $15,
         reviewed_at = $16,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $17
     RETURNING *`,
    [
      nextStatus,
      body.priority ? String(body.priority) : task.priority,
      body.dueAt !== undefined ? (body.dueAt ? new Date(body.dueAt).toISOString() : null) : task.due_at,
      completedAt,
      completedBy,
      nextAssigneeId,
      nextAssigneeName,
      JSON.stringify(nextPrevOwners),
      body.workNotes !== undefined ? String(body.workNotes).slice(0, 2000) : task.work_notes || "",
      body.completionEvidence !== undefined ? String(body.completionEvidence).slice(0, 1000) : task.completion_evidence || "",
      JSON.stringify(Array.isArray(body.checklist) ? body.checklist : task.checklist_json || []),
      JSON.stringify(Array.isArray(body.attachments) ? body.attachments : task.attachments_json || []),
      body.department !== undefined ? (body.department ? String(body.department) : null) : task.department,
      nextReviewStatus,
      nextReviewedBy,
      nextReviewedAt,
      taskId,
    ]
  );

  if (nextAssigneeId && nextAssigneeId !== task.assigned_to_user_id && nextAssigneeId !== auth.user.userId) {
    await createCentralNotification({
      targetUserId: nextAssigneeId,
      title: `Task Reassigned: ${task.task_no}`,
      message: `${auth.user.name} assigned "${task.title}" to you.`,
      module: "tasks",
      category: "system",
      recordRef: task.task_no,
      linkView: "tasks",
      linkRef: taskId,
      createdByUserId: auth.user.userId,
    });
  }

  if (task.entity_type && task.entity_id && (nextStatus !== task.status || nextAssigneeId !== task.assigned_to_user_id || body.reviewDecision)) {
    await recordEntityTimeline({
      companyId: task.company_id || "primary",
      entityType: task.entity_type,
      entityId: task.entity_id,
      entityRef: task.entity_ref || task.task_no,
      eventType: "task_updated",
      summary: `Task ${task.task_no} (${task.title}): ${nextStatus}${nextAssigneeId !== task.assigned_to_user_id ? ` -> Reassigned to ${nextAssigneeName}` : ""}${body.reviewDecision ? ` · Review: ${body.reviewDecision}` : ""}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
  }

  if (task.dedupe_key && String(task.dedupe_key).startsWith("ordstg:")) {
    const [, ordId, stgKey] = String(task.dedupe_key).split(":");
    if (ordId && stgKey) {
      const mappedStageStatus =
        nextStatus === "Completed"
          ? "Completed"
          : nextStatus === "In Progress"
          ? "In Progress"
          : nextStatus === "Blocked"
          ? "Blocked"
          : "Pending";
      await query(
        `UPDATE erp_order_stage_logs
         SET status = $1,
             assigned_user_id = $2,
             assigned_user_name = $3,
             actual_start_at = CASE WHEN $9::boolean THEN COALESCE(actual_start_at, CURRENT_TIMESTAMP) ELSE actual_start_at END,
             actual_completed_at = CASE WHEN $10::boolean THEN COALESCE(actual_completed_at, CURRENT_TIMESTAMP) ELSE actual_completed_at END,
             actual_date = CASE WHEN $10::boolean THEN COALESCE(actual_date, CURRENT_DATE) ELSE actual_date END,
             evidence_notes = CASE WHEN $4 <> '' THEN $4 ELSE evidence_notes END,
             evidence_url = CASE WHEN $5 <> '' THEN $5 ELSE evidence_url END,
             updated_by = $6,
             updated_at = CURRENT_TIMESTAMP
         WHERE finance_order_id = $7 AND stage_key = $8`,
        [
          mappedStageStatus,
          nextAssigneeId,
          nextAssigneeName,
          String(body.workNotes ?? task.work_notes ?? ""),
          String(body.completionEvidence ?? task.completion_evidence ?? ""),
          auth.user.name,
          ordId,
          stgKey,
          mappedStageStatus === "In Progress",
          mappedStageStatus === "Completed",
        ]
      ).catch((e) => {
        console.error("[tasks/PATCH] stage sync error:", e?.message || e);
      });
    }
  }

  return NextResponse.json({ success: true, task: upd?.rows[0] });
}
