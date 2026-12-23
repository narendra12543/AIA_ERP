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

  const [projectsRes, milestonesRes] = await Promise.all([
    query(
      permittedCompanies
        ? `SELECT * FROM erp_projects WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 200`
        : `SELECT * FROM erp_projects ORDER BY updated_at DESC LIMIT 200`,
      permittedCompanies ? [permittedCompanies] : []
    ).catch(() => null),
    query(`SELECT * FROM project_milestones ORDER BY due_date ASC LIMIT 300`, []).catch(() => null),
  ]);

  return NextResponse.json({
    projects: projectsRes?.rows || [],
    milestones: milestonesRes?.rows || [],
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
    const title = String(body.title || "").trim();
    if (!title) return NextResponse.json({ error: "Project title is required." }, { status: 400 });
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
         start_date, target_date, budget_amount, project_manager_email, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0,$12,$13,$14,$15,$16,$17)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        projectNo,
        title,
        body.clientId || null,
        String(body.clientName || ""),
        body.quotationId || null,
        String(body.quotationNo || ""),
        body.financeOrderId || null,
        String(body.status || "Planning"),
        String(body.startDate || new Date().toISOString().slice(0, 10)),
        String(body.targetDate || ""),
        Number(body.budgetAmount || 0),
        String(body.projectManagerEmail || auth.user.email),
        String(body.notes || ""),
        auth.user.email,
      ]
    );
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
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Project id required." }, { status: 400 });
    const res = await query(
      `UPDATE erp_projects
       SET status = COALESCE($1, status),
           progress_percent = COALESCE($2, progress_percent),
           actual_cost = COALESCE($3, actual_cost),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 RETURNING *`,
      [
        body.status || null,
        body.progressPercent !== undefined ? Number(body.progressPercent) : null,
        body.actualCost !== undefined ? Number(body.actualCost) : null,
        id,
      ]
    );
    return NextResponse.json({ success: true, project: res?.rows[0] });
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
