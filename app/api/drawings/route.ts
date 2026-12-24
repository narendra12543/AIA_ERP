import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, recordEntityTimeline } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "drawings.manage") &&
    !hasPermission(auth.user, "projects.view") &&
    !hasPermission(auth.user, "manufacture.view")
  ) {
    return NextResponse.json({ error: "Forbidden: Drawing view permission required." }, { status: 403 });
  }

  const projectId = String(req.nextUrl.searchParams.get("projectId") || "").trim();
  const [drwRes, revRes] = await Promise.all([
    query(
      projectId
        ? `SELECT * FROM project_drawings WHERE project_id = $1 ORDER BY updated_at DESC`
        : `SELECT * FROM project_drawings ORDER BY updated_at DESC LIMIT 200`,
      projectId ? [projectId] : []
    ).catch(() => null),
    query(`SELECT * FROM project_drawing_revisions ORDER BY created_at DESC LIMIT 300`, []).catch(() => null),
  ]);

  return NextResponse.json({
    drawings: drwRes?.rows || [],
    revisions: revRes?.rows || [],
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
  const companyId = String(body.companyId || "primary").trim() || "primary";

  if (action === "create_drawing") {
    if (!isAdmin && !hasPermission(auth.user, "drawings.manage") && !hasPermission(auth.user, "projects.manage")) {
      return NextResponse.json({ error: "Forbidden: drawings.manage required." }, { status: 403 });
    }
    const title = String(body.title || "").trim();
    if (!title) return NextResponse.json({ error: "Drawing title required." }, { status: 400 });
    const { number: drawingNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "drawing",
      prefix: "DRW",
    });
    const id = `drw_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO project_drawings (
         id, workspace_id, company_id, project_id, drawing_no, title, category,
         current_revision, approval_status, file_url, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'R0','Draft',$8,$9) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        body.projectId || null,
        drawingNo,
        title,
        String(body.category || "GA / Mechanical"),
        String(body.fileUrl || ""),
        auth.user.email,
      ]
    );
    await query(
      `INSERT INTO project_drawing_revisions (id, drawing_id, revision_code, file_url, change_notes, created_by)
       VALUES ($1,$2,'R0',$3,'Initial revision',$4)`,
      [`drev_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, id, String(body.fileUrl || ""), auth.user.email]
    );
    await logAudit(auth.user.userId, "DRAWING_CREATED", { id, drawingNo, title }, { actorName: auth.user.name, module: "drawings", recordRef: drawingNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, drawing: res?.rows[0] });
  }

  if (action === "add_revision") {
    if (!isAdmin && !hasPermission(auth.user, "drawings.manage")) {
      return NextResponse.json({ error: "Forbidden: drawings.manage required." }, { status: 403 });
    }
    const drawingId = String(body.drawingId || "").trim();
    const curRes = await query(`SELECT * FROM project_drawings WHERE id = $1 LIMIT 1`, [drawingId]);
    const drw = curRes?.rows[0];
    if (!drw) return NextResponse.json({ error: "Drawing not found." }, { status: 404 });
    const num = Number(String(drw.current_revision || "R0").replace(/\D/g, "") || 0) + 1;
    const nextRev = `R${num}`;

    await query(
      `INSERT INTO project_drawing_revisions (id, drawing_id, revision_code, file_url, change_notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        `drev_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        drawingId,
        nextRev,
        String(body.fileUrl || drw.file_url || ""),
        String(body.changeNotes || `Revision ${nextRev}`),
        auth.user.email,
      ]
    );
    const updRes = await query(
      `UPDATE project_drawings
       SET current_revision = $1, approval_status = 'Draft', locked_for_production = false,
           file_url = COALESCE(NULLIF($2, ''), file_url), updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [nextRev, String(body.fileUrl || ""), drawingId]
    );
    return NextResponse.json({ success: true, drawing: updRes?.rows[0] });
  }

  if (action === "submit_approval") {
    const drawingId = String(body.drawingId || "").trim();
    const upd = await query(
      `UPDATE project_drawings SET approval_status = 'Pending Approval', updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
      [drawingId]
    );
    const drw = upd?.rows[0];
    if (!drw) return NextResponse.json({ error: "Drawing not found." }, { status: 404 });
    await query(
      `INSERT INTO central_approval_requests (
         id, workspace_id, company_id, approval_kind, entity_type, entity_id, entity_ref,
         title, requested_by_user_id, requested_by_name, remarks, status
       ) VALUES ($1,$2,$3,'drawing','drawing',$4,$5,$6,$7,$8,$9,'Pending')`,
      [
        `car_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        DEFAULT_WORKSPACE_ID,
        companyId,
        drawingId,
        `${drw.drawing_no}-${drw.current_revision}`,
        `Drawing Approval: ${drw.title} (${drw.current_revision})`,
        auth.user.userId,
        auth.user.name || auth.user.email,
        `Revision ${drw.current_revision} submitted for production lock approval.`,
      ]
    );
    return NextResponse.json({ success: true, drawing: drw });
  }

  if (action === "approve_for_production") {
    if (!isAdmin && !hasPermission(auth.user, "drawings.approve")) {
      return NextResponse.json({ error: "Forbidden: drawings.approve permission required." }, { status: 403 });
    }
    const drawingId = String(body.drawingId || "").trim();
    const res = await query(
      `UPDATE project_drawings
       SET approval_status = 'Approved', locked_for_production = true,
           approved_by = $1, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 RETURNING *`,
      [auth.user.email, drawingId]
    );
    if (!res?.rows[0]) return NextResponse.json({ error: "Drawing not found." }, { status: 404 });
    await recordEntityTimeline({
      companyId,
      entityType: "project",
      entityId: res.rows[0].project_id || drawingId,
      eventType: "DRAWING_APPROVED_LOCKED",
      summary: `Drawing ${res.rows[0].drawing_no} (${res.rows[0].current_revision}) approved & locked for production`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await triggerDomainAutomationEvent({
      event: "drawing.approved",
      companyId,
      entityType: "drawing",
      entityId: drawingId,
      entityRef: `${res.rows[0].drawing_no}-${res.rows[0].current_revision}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    }).catch(() => {});
    return NextResponse.json({ success: true, drawing: res.rows[0] });
  }

  return NextResponse.json({ error: "Unsupported drawing action." }, { status: 400 });
}
