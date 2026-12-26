import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  allocateEntityNumber,
  assertUserPermittedForCompany,
  getPermittedCompanyIdsForUser,
  linkErpRecords,
  recordEntityTimeline,
} from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { linkOrderToProject, normalizeWorkflowType } from "@/lib/order-tracking";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

function canViewProjects(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "projects.view") ||
    hasPermission(user, "projects.manage") ||
    hasPermission(user, "drawings.manage") ||
    hasPermission(user, "manufacture.view")
  );
}

function canManageProjects(user: any) {
  return isCanonicalAdminSubject(user) || hasPermission(user, "projects.manage");
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewProjects(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Project access required." }, { status: 403 });
  }

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

  const projectId = String(req.nextUrl.searchParams.get("projectId") || "").trim();
  if (projectId) {
    const [pRes, mRes, dRes, woRes] = await Promise.all([
      query(`SELECT * FROM erp_projects WHERE id = $1 LIMIT 1`, [projectId]).catch(() => null),
      query(`SELECT * FROM project_milestones WHERE project_id = $1 ORDER BY due_date ASC, created_at ASC`, [projectId]).catch(() => null),
      query(`SELECT * FROM project_drawings WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]).catch(() => null),
      query(`SELECT * FROM production_work_orders WHERE project_id = $1 ORDER BY created_at DESC`, [projectId]).catch(() => null),
    ]);
    const proj = pRes?.rows[0] || null;
    if (proj && permittedCompanies && !permittedCompanies.includes(String(proj.company_id || "primary"))) {
      return NextResponse.json({ error: "Forbidden: Company restriction prevents viewing this project." }, { status: 403 });
    }
    return NextResponse.json({
      project: proj,
      milestones: mRes?.rows || [],
      drawings: dRes?.rows || [],
      workOrders: woRes?.rows || [],
    });
  }

  const [projectsRes, milestonesRes, empRes] = await Promise.all([
    query(
      permittedCompanies
        ? `SELECT * FROM erp_projects WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 200`
        : `SELECT * FROM erp_projects ORDER BY updated_at DESC LIMIT 200`,
      permittedCompanies ? [permittedCompanies] : []
    ).catch(() => null),
    query(`SELECT * FROM project_milestones ORDER BY due_date ASC LIMIT 300`, []).catch(() => null),
    query(`SELECT id, name, email, role FROM users WHERE status = 'active' AND offboarded_at IS NULL ORDER BY name ASC`, []).catch(() => ({ rows: [] })),
  ]);

  return NextResponse.json({
    projects: projectsRes?.rows || [],
    milestones: milestonesRes?.rows || [],
    employees: empRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canManageProjects(auth.user)) {
    return NextResponse.json({ error: "Forbidden: projects.manage permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const companyId = String(body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }

  if (action === "create_project") {
    await ensureEnterpriseConnectivitySchema();
    const title = String(body.title || "").trim();
    if (!title) return NextResponse.json({ error: "Project title is required." }, { status: 400 });
    const wf = normalizeWorkflowType(body.workflowType || body.workflow_type);
    let resolvedOrderNo = String(body.orderNo || "").trim();
    let resolvedClientName = String(body.clientName || "").trim();
    let resolvedClientId = body.clientId || null;
    if (body.financeOrderId) {
      const oR = await query(`SELECT order_no, client_name, client_id FROM finance_orders WHERE id = $1 LIMIT 1`, [body.financeOrderId]).catch(() => null);
      if (oR?.rows?.[0]) {
        resolvedOrderNo = resolvedOrderNo || String(oR.rows[0].order_no || "");
        resolvedClientName = resolvedClientName || String(oR.rows[0].client_name || "");
        resolvedClientId = resolvedClientId || oR.rows[0].client_id || null;
      }
    }
    const { number: projectNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "project",
      prefix: "PRJ",
    });
    const id = `prj_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO erp_projects (
         id, workspace_id, company_id, project_no, title, client_id, client_name,
         quotation_id, quotation_no, finance_order_id, status, progress_percent,
         start_date, target_date, budget_amount, project_manager_email, workflow_type,
         next_action, delay_reason, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        projectNo,
        title,
        resolvedClientId,
        resolvedClientName,
        body.quotationId || null,
        String(body.quotationNo || ""),
        body.financeOrderId || null,
        String(body.status || "Planning"),
        String(body.startDate || new Date().toISOString().slice(0, 10)),
        String(body.targetDate || ""),
        Number(body.budgetAmount || 0),
        String(body.projectManagerEmail || auth.user.email),
        wf,
        String(body.nextAction || ""),
        String(body.delayReason || ""),
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    if (body.financeOrderId) {
      await linkOrderToProject({
        orderId: String(body.financeOrderId),
        projectId: id,
        quotationId: body.quotationId ? String(body.quotationId) : null,
        workflowType: wf,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      }).catch(() => {});
    }
    if (body.quotationId) {
      await linkErpRecords({
        companyId,
        sourceType: "quotation",
        sourceId: body.quotationId,
        sourceRef: body.quotationNo || "",
        targetType: "project",
        targetId: id,
        targetRef: projectNo,
        relationshipType: "project_from_order",
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
    await recordEntityTimeline({
      companyId,
      entityType: "project",
      entityId: id,
      entityRef: projectNo,
      eventType: "PROJECT_CREATED",
      summary: `Project ${projectNo} (${title}) created`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await logAudit(auth.user.userId, "PROJECT_CREATED", { id, projectNo, title }, { actorName: auth.user.name, module: "projects", recordRef: projectNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, project: res?.rows[0] });
  }

  if (action === "update_project") {
    await ensureEnterpriseConnectivitySchema();
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Project id required." }, { status: 400 });
    const prevRes = await query(`SELECT project_no, assigned_user_ids FROM erp_projects WHERE id = $1 LIMIT 1`, [id]).catch(() => null);
    const prevAssigned: string[] = Array.isArray(prevRes?.rows?.[0]?.assigned_user_ids)
      ? prevRes.rows[0].assigned_user_ids.map((x: any) => String(x))
      : [];
    const plannedStartDate = body.plannedStartDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.plannedStartDate)) ? String(body.plannedStartDate) : null;
    const startDate = body.startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.startDate)) ? String(body.startDate) : plannedStartDate;
    const targetDate = body.targetDate !== undefined ? String(body.targetDate || "").trim() : null;
    const actualCompletionDate = body.actualCompletionDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.actualCompletionDate)) ? String(body.actualCompletionDate) : null;
    const assignedUserIds = Array.isArray(body.assignedUserIds)
      ? Array.from(new Set(body.assignedUserIds.map((x: any) => String(x || "").trim()).filter(Boolean)))
      : null;

    const res = await query(
      `UPDATE erp_projects
       SET status = COALESCE($1, status),
           progress_percent = CASE
             WHEN COALESCE($1, status) IN ('Handed Over', 'Completed') THEN 100
             ELSE COALESCE($2, progress_percent)
           END,
           actual_cost = COALESCE($3, actual_cost),
           workflow_type = COALESCE($4, workflow_type),
           next_action = COALESCE($5, next_action),
           delay_reason = COALESCE($6, delay_reason),
           finance_order_id = COALESCE($7, finance_order_id),
           planned_start_date = COALESCE($8::date, planned_start_date),
           start_date = COALESCE($9, start_date),
           target_date = COALESCE($10, target_date),
           actual_completion_date = COALESCE($11::date, actual_completion_date),
           project_manager_email = COALESCE($12, project_manager_email),
           assigned_user_ids = COALESCE($13::jsonb, assigned_user_ids),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $14 RETURNING *`,
      [
        body.status || null,
        body.progressPercent !== undefined ? Number(body.progressPercent) : null,
        body.actualCost !== undefined ? Number(body.actualCost) : null,
        body.workflowType ? normalizeWorkflowType(body.workflowType) : null,
        body.nextAction !== undefined ? String(body.nextAction) : null,
        body.delayReason !== undefined ? String(body.delayReason) : null,
        body.financeOrderId || null,
        plannedStartDate,
        startDate,
        targetDate,
        actualCompletionDate,
        body.projectManagerEmail !== undefined ? String(body.projectManagerEmail || "").trim() : null,
        assignedUserIds ? JSON.stringify(assignedUserIds) : null,
        id,
      ]
    );
    const updatedProj = res?.rows?.[0];
    if (body.financeOrderId && updatedProj) {
      await linkOrderToProject({
        orderId: String(body.financeOrderId),
        projectId: id,
        workflowType: updatedProj.workflow_type,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      }).catch(() => {});
    }
    if (assignedUserIds && updatedProj) {
      for (const uid of assignedUserIds
        .map((x: unknown) => String(x))
        .filter((u) => u && u !== auth.user.userId && !prevAssigned.includes(u))) {
        await createCentralNotification({
          targetUserId: uid,
          title: `Assigned to Project ${updatedProj.project_no}`,
          message: `${auth.user.name} assigned you to "${updatedProj.title}"${targetDate ? ` (Target: ${targetDate})` : ""}.`,
          module: "projects",
          category: "system",
          recordRef: updatedProj.project_no,
          linkView: "projects",
          linkRef: id,
          createdByUserId: auth.user.userId,
        }).catch(() => {});
      }
    }
    return NextResponse.json({ success: true, project: updatedProj });
  }

  if (action === "add_milestone") {
    const projectId = String(body.projectId || "").trim();
    const title = String(body.title || "").trim();
    if (!projectId || !title) {
      return NextResponse.json({ error: "projectId and milestone title required." }, { status: 400 });
    }
    const id = `ms_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO project_milestones (id, project_id, title, due_date, status, owner_email)
       VALUES ($1,$2,$3,$4,'Pending',$5) RETURNING *`,
      [id, projectId, title, String(body.dueDate || ""), String(body.ownerEmail || auth.user.email)]
    );
    return NextResponse.json({ success: true, milestone: res?.rows[0] });
  }

  if (action === "toggle_milestone") {
    const id = String(body.id || "").trim();
    const status = String(body.status || "Completed");
    const res = await query(
      `UPDATE project_milestones
       SET status = $1, completion_date = CASE WHEN $1 = 'Completed' THEN $2 ELSE '' END
       WHERE id = $3 RETURNING *`,
      [status, new Date().toISOString().slice(0, 10), id]
    );
    return NextResponse.json({ success: true, milestone: res?.rows[0] });
  }

  return NextResponse.json({ error: "Unsupported project action." }, { status: 400 });
}
