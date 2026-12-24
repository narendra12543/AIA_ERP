import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace, verifyWorkspaceMembershipForUsers } from "@/lib/workspace";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("managementReporting") && !isFeatureEnabled("aconnect")) {
    return NextResponse.json({ requests: [] });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const canSeeAll = hasPermission(auth.user, "security.manage");
  if (req.nextUrl.searchParams.get("mode") === "audit") {
    const requestId = String(req.nextUrl.searchParams.get("requestId") || "").trim();
    const rqCheck = await query(
      `SELECT id FROM report_requests WHERE id = $1 AND workspace_id = $2 AND ($3 = true OR requester_id = $4 OR assignee_id = $4) LIMIT 1`,
      [requestId, ws.workspaceId, canSeeAll, auth.user.userId]
    ).catch(() => null);
    if (!rqCheck || rqCheck.rows.length === 0) {
      return NextResponse.json({ error: "Forbidden or request not found." }, { status: 403 });
    }
    const logs = await query(
      `SELECT id, actor_name, action, details, created_at FROM audit_logs WHERE module = 'reports' AND record_ref = $1 ORDER BY created_at DESC LIMIT 30`,
      [requestId]
    ).catch(() => null);
    return NextResponse.json({ logs: logs?.rows || [] });
  }

  const res = await query(
    `SELECT rr.*,
            req_u.name AS requester_name,
            asg_u.name AS assignee_name
     FROM report_requests rr
     JOIN users req_u ON req_u.id = rr.requester_id
     JOIN users asg_u ON asg_u.id = rr.assignee_id
     WHERE rr.workspace_id = $1
       AND ($2 = true OR rr.requester_id = $3 OR rr.assignee_id = $3)
     ORDER BY rr.created_at DESC
     LIMIT 100`,
    [ws.workspaceId, canSeeAll, auth.user.userId]
  ).catch(() => null);

  return NextResponse.json({ requests: res?.rows || [] });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!hasPermission(auth.user, "reports.request")) {
    return NextResponse.json({ error: "Forbidden: reports.request permission required." }, { status: 403 });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const title = String(body.title || "").trim();
  const assigneeId = String(body.assigneeId || "").trim();
  const module = String(body.module || "finance").trim();
  const reportType = String(body.reportType || "order_register").trim();
  if (!title || !assigneeId) {
    return NextResponse.json({ error: "Title and assigned employee are required." }, { status: 400 });
  }

  const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, [assigneeId]);
  if (!memCheck.valid) {
    return NextResponse.json({ error: "Assigned user is not active in this workspace." }, { status: 403 });
  }

  const id = `rreq_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const ins = await query(
    `INSERT INTO report_requests (
       id, workspace_id, title, module, report_type, period_label, filters_json,
       instructions, due_date, priority, status, requester_id, assignee_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'Assigned',$11,$12)
     RETURNING *`,
    [
      id,
      ws.workspaceId,
      title.slice(0, 220),
      module.slice(0, 50),
      reportType.slice(0, 70),
      String(body.periodLabel || "").slice(0, 100),
      JSON.stringify(body.filters || {}),
      String(body.instructions || "").slice(0, 1000),
      body.dueDate || null,
      ["Low", "Normal", "High"].includes(String(body.priority || "")) ? String(body.priority) : "Normal",
      auth.user.userId,
      assigneeId,
    ]
  );

  await createCentralNotification({
    workspaceId: ws.workspaceId,
    targetUserId: assigneeId,
    title: `Report Requested: ${title}`,
    message: `${auth.user.name} requested ${module} (${reportType}).`,
    module: "reports",
    category: "report_request",
    recordRef: id,
    linkView: "connect",
    linkRef: `request:${id}`,
    createdByUserId: auth.user.userId,
  });

  await logAudit(auth.user.userId, "REPORT_REQUEST_CREATED", { requestId: id, assigneeId, module }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
  return NextResponse.json({ request: ins?.rows[0] }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  const action = String(body.action || "").toLowerCase();

  const res = await query(`SELECT * FROM report_requests WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [id, ws.workspaceId]);
  const rq = res?.rows[0];
  if (!rq) return NextResponse.json({ error: "Report request not found." }, { status: 404 });

  if (action === "accept_work") {
    if (rq.assignee_id !== auth.user.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    await query(`UPDATE report_requests SET status = 'In Progress', updated_at = NOW() WHERE id = $1`, [id]);
    await logAudit(auth.user.userId, "REPORT_REQUEST_STARTED", { requestId: id }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, status: "In Progress" });
  }

  if (action === "submit_from_hub") {
    if (rq.assignee_id !== auth.user.userId && rq.requester_id !== auth.user.userId && !hasPermission(auth.user, "reports.request")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const notes = String(body.summaryNotes || `Generated from aReports (${body.reportType || rq.report_type})`).slice(0, 600);
    await query(
      `UPDATE report_requests
       SET status = 'Submitted',
           review_notes = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [notes, id]
    );
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: rq.requester_id,
      title: `Report Submitted: ${rq.title}`,
      message: `${auth.user.name} submitted requested report (${body.reportType || rq.report_type}).`,
      module: "reports",
      category: "report_submission",
      recordRef: id,
      linkView: "reports",
      linkRef: `request:${id}`,
      createdByUserId: auth.user.userId,
    });
    await logAudit(auth.user.userId, "REPORT_REQUEST_SUBMITTED_FROM_HUB", { requestId: id, reportType: body.reportType || rq.report_type }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, status: "Submitted" });
  }

  if (rq.requester_id !== auth.user.userId && !hasPermission(auth.user, "reports.request")) {
    return NextResponse.json({ error: "Only requester or authorized manager can review or cancel." }, { status: 403 });
  }

  if (action === "complete") {
    await query(
      `UPDATE report_requests SET status = 'Completed', reviewed_by = $1, reviewed_at = NOW(), completed_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [auth.user.userId, id]
    );
    await logAudit(auth.user.userId, "REPORT_REQUEST_COMPLETED", { requestId: id }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, status: "Completed" });
  }
  if (action === "request_changes") {
    const notes = String(body.reviewNotes || "Please revise and resubmit.").slice(0, 500);
    await query(
      `UPDATE report_requests SET status = 'Changes Requested', review_notes = $1, reviewed_by = $2, reviewed_at = NOW(), updated_at = NOW() WHERE id = $3`,
      [notes, auth.user.userId, id]
    );
    await logAudit(auth.user.userId, "REPORT_REQUEST_CHANGES_REQUESTED", { requestId: id, notes }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: rq.assignee_id,
      title: `Changes Requested: ${rq.title}`,
      message: notes,
      module: "reports",
      category: "report_request",
      recordRef: id,
      linkView: "connect",
      linkRef: `request:${id}`,
    });
    return NextResponse.json({ success: true, status: "Changes Requested" });
  }
  if (action === "cancel") {
    await query(`UPDATE report_requests SET status = 'Cancelled', updated_at = NOW() WHERE id = $1`, [id]);
    await logAudit(auth.user.userId, "REPORT_REQUEST_CANCELLED", { requestId: id }, { actorName: auth.user.name, module: "reports", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, status: "Cancelled" });
  }

  return NextResponse.json({ error: "Unsupported report request action." }, { status: 400 });
}
