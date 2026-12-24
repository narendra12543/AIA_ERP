import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { ensureUnifiedPlanningCalendarSchema } from "@/lib/db-planning-calendar";
import { checkHolidayOrWeeklyOffWarnings } from "@/lib/business-calendar";
import { ensureAutoTask } from "@/lib/task-automation";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import {
  hasPermission,
  isCanonicalAdminSubject,
} from "@/lib/permissions";
import { allocateEntityNumber, recordEntityTimeline } from "@/lib/erp-core";
import {
  buildSmartOrderTracking,
  ensureOrderWorkflowStages,
  linkOrderToProject,
  normalizeWorkflowType,
} from "@/lib/order-tracking";
import { createCentralNotification } from "@/lib/notifications";

async function syncOrderStageToTask(params: {
  orderId: string;
  orderNo: string;
  companyId: string;
  stageRow: any;
  priority?: string;
  actorUserId: string;
  actorName: string;
}) {
  const st = params.stageRow;
  if (!st || !params.orderId) return;
  const dedupeKey = `ordstg:${params.orderId}:${st.stage_key}`;
  const dueDateStr = st.revised_target_date || st.planned_date || st.planned_start_date || null;
  const dueIso = dueDateStr ? `${String(dueDateStr).slice(0, 10)}T18:00:00+05:30` : null;
  const mappedTaskStatus =
    st.status === "Completed" || st.status === "Skipped"
      ? "Completed"
      : st.status === "In Progress"
      ? "In Progress"
      : st.status === "Blocked"
      ? "Blocked"
      : "Open";
  const mappedPrio = params.priority === "Critical" ? "Urgent" : (["Low", "Normal", "High", "Urgent"].includes(String(params.priority)) ? String(params.priority) : "Normal");

  const ex = await query(
    `SELECT id FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`,
    [dedupeKey]
  ).catch(() => null);

  if (ex?.rows?.[0]?.id) {
    await query(
      `UPDATE erp_tasks
       SET status = $1,
           priority = $2,
           assigned_to_user_id = COALESCE($3, assigned_to_user_id),
           assigned_to_name = COALESCE($4, assigned_to_name),
           department = COALESCE($5, department),
           due_at = COALESCE($6::timestamptz, due_at),
           completed_at = CASE WHEN $10::boolean THEN COALESCE(completed_at, CURRENT_TIMESTAMP) ELSE NULL END,
           work_notes = CASE WHEN $7 <> '' THEN $7 ELSE work_notes END,
           completion_evidence = CASE WHEN $8 <> '' THEN $8 ELSE completion_evidence END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $9`,
      [
        mappedTaskStatus,
        mappedPrio,
        st.assigned_user_id || null,
        st.assigned_user_name || null,
        st.assigned_department || null,
        dueIso,
        String(st.evidence_notes || ""),
        String(st.evidence_url || ""),
        ex.rows[0].id,
        mappedTaskStatus === "Completed",
      ]
    ).catch(() => {});
  } else if (st.assigned_user_id && mappedTaskStatus !== "Completed") {
    const res = await ensureAutoTask({
      dedupeKey,
      companyId: params.companyId || "primary",
      title: `${params.orderNo}: ${st.stage_label}`,
      description: `Execution stage "${st.stage_label}" for ${params.orderNo} (${st.assigned_department || "Operations"}).`,
      taskType: "order_stage",
      priority: mappedPrio as any,
      entityType: "order",
      entityId: params.orderId,
      entityRef: params.orderNo,
      assignedToUserId: st.assigned_user_id,
      department: st.assigned_department || "Operations",
      sourceEvent: "order.stage_scheduled",
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      linkView: "finance",
    });
    if (res.task?.id && dueIso) {
      await query(`UPDATE erp_tasks SET due_at = $1::timestamptz WHERE id = $2`, [dueIso, res.task.id]).catch(() => {});
    }
  }
}

export const dynamic = "force-dynamic";

function toIsoDateOnly(v: any): string {
  if (!v) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function canViewOrderTracking(user: any): boolean {
  if (isCanonicalAdminSubject(user)) return true;
  return (
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "projects.view") ||
    hasPermission(user, "projects.manage") ||
    hasPermission(user, "manufacture.view") ||
    hasPermission(user, "store.view") ||
    hasPermission(user, "service.view") ||
    hasPermission(user, "quotations.view_all") ||
    hasPermission(user, "quotations.view_own")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureEnterpriseConnectivitySchema();
  await ensureUnifiedPlanningCalendarSchema();

  const orderId = req.nextUrl.searchParams.get("orderId")?.trim();
  const trackerModule = req.nextUrl.searchParams.get("module")?.trim().toLowerCase();

  if (orderId) {
    if (!canViewOrderTracking(auth.user)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to view order tracking." }, { status: 403 });
    }
    const [tracking, usersRes] = await Promise.all([
      buildSmartOrderTracking(orderId, { confidentialPolicy: auth.user.confidentialFields }),
      query(`SELECT id, name, email, role FROM users WHERE status = 'active' AND offboarded_at IS NULL ORDER BY name ASC LIMIT 200`, []).catch(() => ({ rows: [] })),
    ]);
    if (!tracking) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }
    return NextResponse.json({ tracking, assignableUsers: usersRes?.rows || [] });
  }

  // Universal Tracker Mode across ERP modules
  const mod = trackerModule || "orders";
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const search = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

  if (mod === "orders") {
    if (!canViewOrderTracking(auth.user)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const res = await query(
      `SELECT o.id, o.order_no, o.client_name, o.project_name, o.order_status, o.execution_status,
              o.workflow_type, o.delivery_status, o.installation_status, o.payment_due_date, o.completion_date,
              o.total_order_value, o.quotation_no, o.project_id, o.is_historical,
              p.project_no, p.target_date, p.next_action, p.delay_reason
       FROM finance_orders o
       LEFT JOIN erp_projects p ON p.id = o.project_id OR p.finance_order_id = o.id
       ORDER BY o.created_at DESC LIMIT 120`
    ).catch(() => ({ rows: [] }));
    const today = new Date().toISOString().slice(0, 10);
    const items = (res?.rows || [])
      .filter((r: any) => !search || `${r.order_no} ${r.client_name} ${r.project_name} ${r.project_no || ""}`.toLowerCase().includes(search))
      .map((r: any) => {
        const td = toIsoDateOnly(r.payment_due_date || r.completion_date || r.target_date);
        const wf = r.workflow_type || "Unclassified";
        const isClosed =
          Boolean(r.is_historical) ||
          wf === "Unclassified" ||
          r.delivery_status === "Delivered" ||
          r.delivery_status === "Legacy / Delivered" ||
          r.execution_status === "Completed" ||
          r.order_status === "Completed" ||
          r.order_status === "Delivered" ||
          r.order_status === "Financially Closed" ||
          r.order_status === "Cancelled";
        const isDelayed = !isClosed && td && /^\d{4}-\d{2}-\d{2}$/.test(td) && td < today;
        return {
          id: r.id,
          refNo: r.order_no,
          title: `${r.client_name} · ${r.project_name}`,
          workflowType: wf,
          status: r.execution_status || r.order_status || "Confirmed",
          subStatus: `${r.delivery_status || (wf === "Unclassified" ? "Not Tracked" : "Pending")}${r.installation_status && r.installation_status !== "Not Required" ? ` · Install: ${r.installation_status}` : ""}`,
          projectNo: r.project_no || null,
          targetDate: td || null,
          isDelayed,
          delayReason: r.delay_reason || "",
          nextAction: r.next_action || (isClosed ? "Completed" : wf === "Unclassified" ? "Classify workflow if actively tracked" : "Monitor execution stage"),
          amount: Number(r.total_order_value || 0),
        };
      });
    return NextResponse.json({
      module: "orders",
      summary: {
        total: items.length,
        delayed: items.filter((i: any) => i.isDelayed).length,
        completed: items.filter((i: any) => i.status === "Completed").length,
      },
      items,
    });
  }

  if (mod === "po" || mod === "procurement") {
    if (!isAdmin && !hasPermission(auth.user, "purchase_order.view_all") && !hasPermission(auth.user, "purchase_order.view_own") && !hasPermission(auth.user, "store.view")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const res = await query(
      `SELECT id, po_number, vendor_name, po_date, total AS total_amount, approval_status, status, linked_quotation_no
       FROM purchase_orders ORDER BY created_at DESC LIMIT 120`
    ).catch(() => ({ rows: [] }));
    const items = (res?.rows || [])
      .filter((r: any) => !search || `${r.po_number} ${r.vendor_name} ${r.linked_quotation_no || ""}`.toLowerCase().includes(search))
      .map((r: any) => {
        const closed = r.status === "Received" || r.status === "Completed" || r.status === "Cancelled";
        return {
          id: r.id,
          refNo: r.po_number,
          title: r.vendor_name,
          status: r.approval_status || r.status || "Pending",
          subStatus: r.linked_quotation_no ? `Quote: ${r.linked_quotation_no}` : String(r.status || ""),
          targetDate: r.po_date || null,
          isDelayed: false,
          nextAction: r.approval_status === "Pending Approval" ? "Awaiting Admin Approval" : closed ? "Settled / Received" : "Track vendor delivery & GRN",
          amount: Number(r.total_amount || 0),
        };
      });
    return NextResponse.json({
      module: "po",
      summary: { total: items.length, delayed: items.filter((i: any) => i.isDelayed).length, pendingApproval: items.filter((i: any) => i.status === "Pending Approval").length },
      items,
    });
  }

  if (mod === "imports") {
    if (!isAdmin && !hasPermission(auth.user, "purchase_order.view_all") && !hasPermission(auth.user, "finance.orders")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const res = await query(
      `SELECT s.id, s.shipment_no, s.vendor_name, s.country_of_origin, s.port_name, s.expected_arrival_date,
              s.customs_status AS status, s.material_receipt_status,
              COALESCE(BOOL_OR(ilc.posted_at IS NOT NULL), false) AS landed_cost_posted,
              COALESCE(SUM(ilc.total_landed_cost), 0)::numeric AS inr_landed_total
       FROM import_shipments s
       LEFT JOIN import_landed_costs ilc ON ilc.shipment_id = s.id
       GROUP BY s.id
       ORDER BY s.created_at DESC LIMIT 100`
    ).catch(() => ({ rows: [] }));
    const items = (res?.rows || []).map((r: any) => ({
      id: r.id,
      refNo: r.shipment_no,
      title: `${r.vendor_name} (${r.country_of_origin || "Import"})`,
      status: r.status || "In Transit",
      subStatus: r.landed_cost_posted ? "Landed Cost Posted" : `Port: ${r.port_name || "TBD"}`,
      targetDate: r.expected_arrival_date || null,
      isDelayed: false,
      nextAction: r.landed_cost_posted ? "Store GRN / Dispatch" : "Customs clearance & landed costing",
      amount: Number(r.inr_landed_total || 0),
    }));
    return NextResponse.json({ module: "imports", summary: { total: items.length }, items });
  }

  if (mod === "tasks") {
    const canAll = isAdmin || hasPermission(auth.user, "tasks.manage");
    const res = canAll
      ? await query(`SELECT id, task_no, title, status, priority, department, assigned_to_name, due_at, entity_ref FROM erp_tasks ORDER BY created_at DESC LIMIT 120`).catch(() => ({ rows: [] }))
      : await query(`SELECT id, task_no, title, status, priority, department, assigned_to_name, due_at, entity_ref FROM erp_tasks WHERE assigned_to_user_id = $1 OR created_by_user_id = $1 ORDER BY created_at DESC LIMIT 120`, [auth.user.userId]).catch(() => ({ rows: [] }));
    const now = Date.now();
    const items = (res?.rows || []).map((t: any) => {
      const closed = t.status === "Completed" || t.status === "Cancelled";
      const dueMs = t.due_at ? new Date(t.due_at).getTime() : null;
      return {
        id: t.id,
        refNo: t.task_no,
        title: t.title,
        status: t.status,
        subStatus: `${t.assigned_to_name || "Unassigned"}${t.department ? ` · ${t.department}` : ""}`,
        targetDate: t.due_at ? String(t.due_at).slice(0, 10) : null,
        isDelayed: !closed && Boolean(dueMs && dueMs < now),
        nextAction: closed ? "Done" : `${t.priority} priority${t.entity_ref ? ` · ${t.entity_ref}` : ""}`,
      };
    });
    return NextResponse.json({
      module: "tasks",
      summary: { total: items.length, delayed: items.filter((i: any) => i.isDelayed).length, open: items.filter((i: any) => i.status !== "Completed" && i.status !== "Cancelled").length },
      items,
    });
  }

  if (mod === "service") {
    if (!isAdmin && !hasPermission(auth.user, "service.view") && !hasPermission(auth.user, "service.manage")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const res = await query(
      `SELECT id, ticket_no, client_name, subject, status, priority, assigned_engineer, is_warranty_covered, created_at
       FROM service_tickets ORDER BY created_at DESC LIMIT 100`
    ).catch(() => ({ rows: [] }));
    const items = (res?.rows || []).map((s: any) => ({
      id: s.id,
      refNo: s.ticket_no,
      title: `${s.client_name} · ${s.subject}`,
      status: s.status || "Open",
      subStatus: `${s.is_warranty_covered ? "Warranty" : "Chargeable"} · ${s.assigned_engineer || "Unassigned"}`,
      targetDate: null,
      isDelayed: false,
      nextAction: s.status === "Resolved" || s.status === "Closed" ? "Closed" : "Assign & resolve service visit",
    }));
    return NextResponse.json({ module: "service", summary: { total: items.length }, items });
  }

  // challans default fallback
  if (!isAdmin && !hasPermission(auth.user, "finance.orders") && !hasPermission(auth.user, "store.view") && !hasPermission(auth.user, "manufacture.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const cRes = await query(
    `SELECT id, challan_no, client_name, challan_date, status, dispatch_date
     FROM dispatch_challans ORDER BY created_at DESC LIMIT 100`
  ).catch(() => ({ rows: [] }));
  const challanItems = (cRes?.rows || []).map((c: any) => ({
    id: c.id,
    refNo: c.challan_no,
    title: String(c.client_name || c.challan_no),
    status: c.status || "Draft",
    subStatus: c.dispatch_date ? `Dispatched: ${c.dispatch_date}` : `Challan Date: ${c.challan_date || "—"}`,
    targetDate: c.dispatch_date || c.challan_date || null,
    isDelayed: false,
    nextAction: c.status === "Delivered" ? "Delivered & Signed" : "Confirm delivery / installation",
  }));
  return NextResponse.json({ module: "challans", summary: { total: challanItems.length }, items: challanItems });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureEnterpriseConnectivitySchema();
  await ensureUnifiedPlanningCalendarSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const action = String(body.action || "").trim();
  const canProposeVariation =
    action === "propose_variation" &&
    (isAdmin ||
      hasPermission(auth.user, "quotations.create") ||
      hasPermission(auth.user, "quotations.view_all") ||
      hasPermission(auth.user, "crm.manage") ||
      hasPermission(auth.user, "finance.orders"));
  const canOperate =
    canProposeVariation ||
    isAdmin ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "projects.manage") ||
    hasPermission(auth.user, "manufacture.manage") ||
    hasPermission(auth.user, "store.manage") ||
    hasPermission(auth.user, "service.manage");
  if (!canOperate) {
    return NextResponse.json({ error: "Forbidden: Operational execution permission required." }, { status: 403 });
  }

  if (action === "update_stage") {
    await ensureUnifiedPlanningCalendarSchema();
    const orderId = String(body.orderId || "").trim();
    const stageKey = String(body.stageKey || "").trim();
    if (!orderId || !stageKey) {
      return NextResponse.json({ error: "orderId and stageKey are required." }, { status: 400 });
    }
    const ordRes = await query(
      `SELECT id, order_no, issuing_company_id, project_id, workflow_type, priority FROM finance_orders WHERE id = $1 LIMIT 1`,
      [orderId]
    );
    const ord = ordRes?.rows?.[0];
    if (!ord) return NextResponse.json({ error: "Order not found." }, { status: 404 });

    await ensureOrderWorkflowStages(orderId, ord.workflow_type, ord.issuing_company_id || "primary", ord.project_id || null);

    const curStRes = await query(
      `SELECT * FROM erp_order_stage_logs WHERE finance_order_id = $1 AND stage_key = $2 LIMIT 1`,
      [orderId, stageKey]
    );
    const curSt = curStRes?.rows?.[0];
    if (!curSt) {
      return NextResponse.json({ error: "Stage key not found for this order." }, { status: 404 });
    }

    const status = body.status ? String(body.status).trim() : curSt.status || "In Progress";
    const depKey =
      body.dependsOnStageKey !== undefined
        ? (body.dependsOnStageKey ? String(body.dependsOnStageKey).trim() : null)
        : curSt.depends_on_stage_key || null;

    if (depKey && depKey !== stageKey && (status === "In Progress" || status === "Completed")) {
      const depRes = await query(
        `SELECT stage_label, status FROM erp_order_stage_logs WHERE finance_order_id = $1 AND stage_key = $2 LIMIT 1`,
        [orderId, depKey]
      );
      const depRow = depRes?.rows?.[0];
      if (depRow && depRow.status !== "Completed" && depRow.status !== "Skipped") {
        return NextResponse.json(
          { error: `Dependency check: "${depRow.stage_label}" must be Completed or Skipped before marking "${curSt.stage_label}" as ${status}.` },
          { status: 400 }
        );
      }
    }

    let assignedName = body.assignedUserName ? String(body.assignedUserName) : null;
    if (body.assignedUserId && !assignedName) {
      const uR = await query(`SELECT name FROM users WHERE id = $1 LIMIT 1`, [body.assignedUserId]).catch(() => null);
      assignedName = uR?.rows?.[0]?.name || null;
    }

    const toDateOrNull = (val: any) =>
      val && /^\d{4}-\d{2}-\d{2}$/.test(String(val)) ? String(val) : null;
    const effectivePlannedStart = toDateOrNull(body.plannedStartDate);
    const effectivePlannedDate = toDateOrNull(body.plannedDate);
    const effectiveRevisedDate = toDateOrNull(body.revisedTargetDate);
    const effectiveActualDate =
      toDateOrNull(body.actualDate) ||
      (status === "Completed" && !curSt.actual_date ? new Date().toISOString().slice(0, 10) : null);

    // Record target-date revision history when target/revised date changes after an existing date
    let nextRevHistory: any[] = Array.isArray(curSt.revision_history_json) ? [...curSt.revision_history_json] : [];
    const prevTarget = curSt.revised_target_date
      ? String(curSt.revised_target_date).slice(0, 10)
      : curSt.planned_date
      ? String(curSt.planned_date).slice(0, 10)
      : null;
    const newTarget = effectiveRevisedDate || effectivePlannedDate;
    if (newTarget && prevTarget && newTarget !== prevTarget) {
      nextRevHistory.push({
        previousDate: prevTarget,
        revisedDate: newTarget,
        reason: String(body.revisionReason || body.delayReason || "Schedule revised"),
        changedBy: auth.user.name,
        changedAt: new Date().toISOString(),
      });
    }

    const assignedTeamJson = Array.isArray(body.assignedTeam)
      ? JSON.stringify(Array.from(new Set(body.assignedTeam.map((x: any) => String(x || "").trim()).filter(Boolean))))
      : null;

    const actualStartAt =
      body.actualStartAt
        ? new Date(String(body.actualStartAt)).toISOString()
        : status === "In Progress" && !curSt.actual_start_at
        ? new Date().toISOString()
        : null;
    const actualCompletedAt =
      body.actualCompletedAt
        ? new Date(String(body.actualCompletedAt)).toISOString()
        : status === "Completed" && !curSt.actual_completed_at
        ? new Date().toISOString()
        : null;

    const upd = await query(
      `UPDATE erp_order_stage_logs
       SET status = $1,
           assigned_user_id = COALESCE($2, assigned_user_id),
           assigned_user_name = COALESCE($3, assigned_user_name),
           assigned_department = COALESCE($4, assigned_department),
           planned_start_date = COALESCE($5::date, planned_start_date),
           planned_date = COALESCE($6::date, planned_date),
           revised_target_date = COALESCE($7::date, revised_target_date),
           revision_history_json = $8::jsonb,
           actual_start_at = COALESCE($9::timestamptz, actual_start_at),
           actual_completed_at = COALESCE($10::timestamptz, actual_completed_at),
           actual_date = COALESCE($11::date, actual_date),
           depends_on_stage_key = $12,
           assigned_team_json = COALESCE($13::jsonb, assigned_team_json),
           delay_reason = COALESCE($14, delay_reason),
           next_action = COALESCE($15, next_action),
           evidence_url = COALESCE($16, evidence_url),
           evidence_notes = COALESCE($17, evidence_notes),
           updated_by = $18,
           updated_at = CURRENT_TIMESTAMP
       WHERE finance_order_id = $19 AND stage_key = $20
       RETURNING *`,
      [
        status,
        body.assignedUserId ? String(body.assignedUserId) : null,
        assignedName,
        body.assignedDepartment ? String(body.assignedDepartment) : null,
        effectivePlannedStart,
        effectivePlannedDate,
        effectiveRevisedDate,
        JSON.stringify(nextRevHistory),
        actualStartAt,
        actualCompletedAt,
        effectiveActualDate,
        depKey,
        assignedTeamJson,
        body.delayReason !== undefined ? String(body.delayReason) : null,
        body.nextAction !== undefined ? String(body.nextAction) : null,
        body.evidenceUrl !== undefined ? String(body.evidenceUrl) : null,
        body.evidenceNotes !== undefined ? String(body.evidenceNotes) : null,
        auth.user.name,
        orderId,
        stageKey,
      ]
    );
    const updatedStage = upd?.rows?.[0];
    if (!updatedStage) {
      return NextResponse.json({ error: "Stage key not found for this order." }, { status: 404 });
    }

    if (ord.project_id && (body.delayReason !== undefined || body.nextAction !== undefined || body.assignedUserId || assignedTeamJson)) {
      await query(
        `UPDATE erp_projects
         SET delay_reason = COALESCE($1, delay_reason),
             next_action = COALESCE($2, next_action),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [
          body.delayReason !== undefined ? String(body.delayReason) : null,
          body.nextAction !== undefined ? String(body.nextAction) : null,
          ord.project_id,
        ]
      ).catch(() => {});
    }

    await syncOrderStageToTask({
      orderId,
      orderNo: ord.order_no,
      companyId: ord.issuing_company_id || "primary",
      stageRow: updatedStage,
      priority: ord.priority || "Normal",
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });

    if (body.assignedUserId && String(body.assignedUserId) !== auth.user.userId && String(body.assignedUserId) !== curSt.assigned_user_id) {
      await createCentralNotification({
        targetUserId: String(body.assignedUserId),
        title: `Assigned Stage: ${updatedStage.stage_label} (${ord.order_no})`,
        message: `${auth.user.name} assigned you to "${updatedStage.stage_label}"${newTarget ? ` (Target: ${newTarget})` : ""}.`,
        module: "finance",
        category: "system",
        recordRef: ord.order_no,
        linkView: "finance",
        linkRef: `order:${orderId}`,
        createdByUserId: auth.user.userId,
      }).catch(() => {});
    }

    const holidayWarnings = await checkHolidayOrWeeklyOffWarnings(
      [effectivePlannedStart, effectivePlannedDate, effectiveRevisedDate],
      ord.issuing_company_id || "primary"
    );

    await recordEntityTimeline({
      companyId: ord.issuing_company_id || "primary",
      entityType: "order",
      entityId: orderId,
      entityRef: ord.order_no,
      eventType: "ORDER_STAGE_UPDATED",
      summary: `${auth.user.name} updated ${updatedStage.stage_label} -> ${status}${newTarget ? ` (Target: ${newTarget})` : ""}${body.delayReason ? ` · Delay: ${body.delayReason}` : ""}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, stage: updatedStage, holidayWarnings });
  }

  if (action === "update_schedule" || action === "update_plan") {
    await ensureUnifiedPlanningCalendarSchema();
    const orderId = String(body.orderId || "").trim();
    if (!orderId) return NextResponse.json({ error: "orderId required." }, { status: 400 });
    const ordRes = await query(`SELECT id, order_no, issuing_company_id, project_id, workflow_type FROM finance_orders WHERE id = $1 LIMIT 1`, [orderId]);
    const ord = ordRes?.rows?.[0];
    if (!ord) return NextResponse.json({ error: "Order not found." }, { status: 404 });

    const nextWf = body.workflowType ? normalizeWorkflowType(body.workflowType) : ord.workflow_type;
    let projId = ord.project_id ? String(ord.project_id) : "";
    if (!projId) {
      const linked = await linkOrderToProject({
        orderId,
        workflowType: nextWf || null,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
        autoCreateIfMissing: true,
      });
      projId = String(linked?.project?.id || "");
    } else if (body.workflowType) {
      await ensureOrderWorkflowStages(orderId, nextWf, ord.issuing_company_id || "primary", projId);
    }

    const toDate = (v: any) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null);
    const confirmedDate = toDate(body.confirmedDate);
    const committedDeliveryDate = toDate(body.committedDeliveryDate || body.targetDate);
    const plannedInstallStartDate = toDate(body.plannedInstallStartDate);
    const plannedInstallEndDate = toDate(body.plannedInstallEndDate);
    const plannedStartDate = toDate(body.plannedStartDate);
    const targetDate = toDate(body.targetDate || body.committedDeliveryDate);
    const actualCompletionDate = toDate(body.actualCompletionDate);
    const priority = ["Low", "Normal", "High", "Critical"].includes(String(body.priority || "")) ? String(body.priority) : null;

    await query(
      `UPDATE finance_orders
       SET confirmed_date = COALESCE($1::date, confirmed_date),
           committed_delivery_date = COALESCE($2::date, committed_delivery_date),
           planned_install_start_date = COALESCE($3::date, planned_install_start_date),
           planned_install_end_date = COALESCE($4::date, planned_install_end_date),
           priority = COALESCE($5, priority),
           workflow_type = COALESCE($6, workflow_type),
           completion_date = COALESCE($2::date, completion_date),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7`,
      [confirmedDate, committedDeliveryDate, plannedInstallStartDate, plannedInstallEndDate, priority, nextWf || null, orderId]
    );

    const assignedUserIds = Array.isArray(body.assignedUserIds)
      ? Array.from(new Set(body.assignedUserIds.map((x: any) => String(x || "").trim()).filter(Boolean)))
      : null;

    let prevAssigned: string[] = [];
    if (projId) {
      const curProj = await query(`SELECT assigned_user_ids FROM erp_projects WHERE id = $1 LIMIT 1`, [projId]).catch(() => null);
      if (Array.isArray(curProj?.rows?.[0]?.assigned_user_ids)) {
        prevAssigned = curProj.rows[0].assigned_user_ids.map((x: any) => String(x));
      }
      await query(
        `UPDATE erp_projects
         SET planned_start_date = COALESCE($1::date, planned_start_date),
             start_date = COALESCE($9, start_date),
             target_date = COALESCE($10, target_date),
             actual_completion_date = COALESCE($2::date, actual_completion_date),
             project_manager_email = COALESCE($3, project_manager_email),
             assigned_user_ids = COALESCE($4::jsonb, assigned_user_ids),
             workflow_type = COALESCE($5, workflow_type),
             next_action = COALESCE($6, next_action),
             delay_reason = COALESCE($7, delay_reason),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $8`,
        [
          plannedStartDate || confirmedDate,
          actualCompletionDate,
          body.projectManagerEmail !== undefined ? String(body.projectManagerEmail || "").trim() : null,
          assignedUserIds ? JSON.stringify(assignedUserIds) : null,
          nextWf || null,
          body.nextAction !== undefined ? String(body.nextAction) : null,
          body.delayReason !== undefined ? String(body.delayReason) : null,
          projId,
          plannedStartDate || confirmedDate || null,
          targetDate || null,
        ]
      );
    }

    if (assignedUserIds) {
      const newlyAdded = assignedUserIds
        .map((x: unknown) => String(x))
        .filter((uid) => uid && uid !== auth.user.userId && !prevAssigned.includes(uid));
      for (const uid of newlyAdded) {
        await createCentralNotification({
          targetUserId: uid,
          title: `Assigned to Order ${ord.order_no}`,
          message: `${auth.user.name} assigned you to execution tracking for ${ord.order_no}${targetDate ? ` (Target: ${targetDate})` : ""}.`,
          module: "projects",
          category: "system",
          recordRef: ord.order_no,
          linkView: "projects",
          linkRef: projId || orderId,
          createdByUserId: auth.user.userId,
        }).catch(() => {});
      }
    }

    const holidayWarnings = await checkHolidayOrWeeklyOffWarnings(
      [plannedStartDate, committedDeliveryDate, plannedInstallStartDate, plannedInstallEndDate],
      ord.issuing_company_id || "primary"
    );

    await recordEntityTimeline({
      companyId: ord.issuing_company_id || "primary",
      entityType: "order",
      entityId: orderId,
      entityRef: ord.order_no,
      eventType: "ORDER_SCHEDULE_UPDATED",
      summary: `${auth.user.name} updated order plan${priority ? ` [${priority}]` : ""}${targetDate ? ` (Delivery Target: ${targetDate})` : ""}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await logAudit(auth.user.userId, "ORDER_SCHEDULE_UPDATED", { orderId, projId, confirmedDate, committedDeliveryDate, plannedInstallStartDate, plannedInstallEndDate, priority, assignedUserIds }, { actorName: auth.user.name, module: "orders", recordRef: ord.order_no, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, projectId: projId, holidayWarnings });
  }

  if (action === "update_workflow") {
    const orderId = String(body.orderId || "").trim();
    if (!orderId) return NextResponse.json({ error: "orderId required." }, { status: 400 });
    const wf = normalizeWorkflowType(body.workflowType);
    const upd = await query(
      `UPDATE finance_orders
       SET workflow_type = $1,
           delivery_status = COALESCE($2, delivery_status),
           installation_status = COALESCE($3, installation_status),
           warranty_status = COALESCE($4, warranty_status),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 RETURNING *`,
      [wf, body.deliveryStatus || null, body.installationStatus || null, body.warrantyStatus || null, orderId]
    );
    if (!upd?.rows?.[0]) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    await ensureOrderWorkflowStages(orderId, wf, upd.rows[0].issuing_company_id || "primary", upd.rows[0].project_id || null);
    if (upd.rows[0].project_id) {
      await query(`UPDATE erp_projects SET workflow_type = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [wf, upd.rows[0].project_id]).catch(() => {});
    }
    return NextResponse.json({ success: true, order: upd.rows[0] });
  }

  if (action === "link_project") {
    const orderId = String(body.orderId || "").trim();
    if (!orderId) return NextResponse.json({ error: "orderId required." }, { status: 400 });
    const res = await linkOrderToProject({
      orderId,
      projectId: body.projectId ? String(body.projectId) : null,
      quotationId: body.quotationId ? String(body.quotationId) : null,
      workflowType: body.workflowType ? String(body.workflowType) : null,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
      autoCreateIfMissing: Boolean(body.autoCreateIfMissing),
    });
    return NextResponse.json({ success: true, ...res });
  }

  if (action === "propose_variation") {
    const orderId = String(body.orderId || "").trim();
    const title = String(body.title || "").trim();
    const requestedChange = String(body.requestedChange || "").trim();
    if (!orderId || !title || !requestedChange) {
      return NextResponse.json({ error: "orderId, title, and requestedChange are required." }, { status: 400 });
    }
    const ordRes = await query(`SELECT id, order_no, issuing_company_id, project_id FROM finance_orders WHERE id = $1 LIMIT 1`, [orderId]);
    const ord = ordRes?.rows?.[0];
    if (!ord) return NextResponse.json({ error: "Order not found." }, { status: 404 });

    const alloc = await allocateEntityNumber(null, { companyId: ord.issuing_company_id || "primary", entityType: "scope_variation", prefix: "VAR" });
    const id = `var_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const costImpact = Number(body.costImpact || 0);
    const revenueImpact = Number(body.revenueImpact || 0);
    const scheduleImpactDays = Number(body.scheduleImpactDays || 0);

    const ins = await query(
      `INSERT INTO order_scope_variations (
         id, company_id, variation_no, finance_order_id, project_id, title, variation_type,
         original_scope, requested_change, reason, evidence_url, cost_impact, revenue_impact,
         schedule_impact_days, is_recoverable, internal_status, customer_status, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'Pending Approval','Pending',$16)
       RETURNING *`,
      [
        id,
        ord.issuing_company_id || "primary",
        alloc.number,
        orderId,
        ord.project_id || null,
        title.slice(0, 210),
        String(body.variationType || "Customer Modification"),
        String(body.originalScope || "").slice(0, 2000),
        requestedChange.slice(0, 2000),
        String(body.reason || "").slice(0, 1000),
        String(body.evidenceUrl || "").slice(0, 500),
        Number.isFinite(costImpact) ? costImpact : 0,
        Number.isFinite(revenueImpact) ? revenueImpact : 0,
        Number.isFinite(scheduleImpactDays) ? scheduleImpactDays : 0,
        body.isRecoverable !== false,
        auth.user.name,
      ]
    );

    const carId = `car_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    await query(
      `INSERT INTO central_approval_requests (
         id, company_id, approval_kind, entity_type, entity_id, entity_ref, title,
         requested_by_user_id, requested_by_name, amount, status
       ) VALUES ($1,$2,'scope_variation','order_variation',$3,$4,$5,$6,$7,$8,'Pending')`,
      [carId, ord.issuing_company_id || "primary", id, alloc.number, `${ord.order_no}: ${title}`, auth.user.userId, auth.user.name, Math.abs(revenueImpact || costImpact)]
    ).catch(() => {});

    await createCentralNotification({
      targetRole: "Admin",
      title: `Scope Variation Proposed: ${alloc.number}`,
      message: `${auth.user.name} logged scope variation "${title}" on ${ord.order_no} (Rev impact ₹${revenueImpact}). Finalized invoices remain untouched.`,
      module: "finance",
      category: "approval",
      recordRef: alloc.number,
      linkView: "finance",
      linkRef: orderId,
      createdByUserId: auth.user.userId,
    });

    await recordEntityTimeline({
      companyId: ord.issuing_company_id || "primary",
      entityType: "order",
      entityId: orderId,
      entityRef: ord.order_no,
      eventType: "SCOPE_VARIATION_PROPOSED",
      summary: `${alloc.number}: ${title} proposed (Internal: Pending Approval, Customer: Pending)`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });

    return NextResponse.json({ success: true, variation: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "internal_approve_variation" || action === "internal_reject_variation") {
    const canApprove = isAdmin || hasPermission(auth.user, "projects.manage") || hasPermission(auth.user, "finance.orders");
    if (!canApprove) return NextResponse.json({ error: "Forbidden: Internal approval permission required." }, { status: 403 });
    const variationId = String(body.variationId || "").trim();
    if (!variationId) return NextResponse.json({ error: "variationId required." }, { status: 400 });

    const ex = await query(`SELECT * FROM order_scope_variations WHERE id = $1 LIMIT 1`, [variationId]);
    const v = ex?.rows?.[0];
    if (!v) return NextResponse.json({ error: "Scope variation not found." }, { status: 404 });
    if (!isAdmin && v.created_by === auth.user.name) {
      return NextResponse.json({ error: "Forbidden: Self-approval of internal scope variation is not allowed." }, { status: 403 });
    }
    const nextInt = action === "internal_approve_variation" ? "Approved" : "Rejected";
    const upd = await query(
      `UPDATE order_scope_variations
       SET internal_status = $1,
           approved_by = $2,
           approved_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [nextInt, auth.user.name, variationId]
    );
    await query(
      `UPDATE central_approval_requests SET status = $1, decided_by_user_id = $2, decided_by_name = $3, decided_at = CURRENT_TIMESTAMP WHERE entity_type = 'order_variation' AND entity_id = $4`,
      [nextInt, auth.user.userId, auth.user.name, variationId]
    ).catch(() => {});

    await recordEntityTimeline({
      companyId: v.company_id || "primary",
      entityType: "order",
      entityId: v.finance_order_id,
      entityRef: v.variation_no,
      eventType: `SCOPE_VARIATION_INTERNAL_${nextInt.toUpperCase()}`,
      summary: `${v.variation_no} internal review: ${nextInt} by ${auth.user.name} (Customer status remains ${v.customer_status})`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await logAudit(auth.user.userId, `VARIATION_INTERNAL_${nextInt.toUpperCase()}`, { variationId, variationNo: v.variation_no }, { actorName: auth.user.name, module: "finance", recordRef: v.variation_no, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, variation: upd?.rows?.[0] });
  }

  if (action === "customer_approve_variation" || action === "customer_reject_variation") {
    const variationId = String(body.variationId || "").trim();
    if (!variationId) return NextResponse.json({ error: "variationId required." }, { status: 400 });
    const ex = await query(`SELECT * FROM order_scope_variations WHERE id = $1 LIMIT 1`, [variationId]);
    const v = ex?.rows?.[0];
    if (!v) return NextResponse.json({ error: "Scope variation not found." }, { status: 404 });
    if (action === "customer_approve_variation" && v.internal_status !== "Approved") {
      return NextResponse.json({ error: "Internal approval is required before recording customer approval." }, { status: 400 });
    }
    const nextCust = action === "customer_approve_variation" ? "Approved" : "Rejected";
    const upd = await query(
      `UPDATE order_scope_variations
       SET customer_status = $1,
           linked_invoice_id = COALESCE($2, linked_invoice_id),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING *`,
      [nextCust, body.linkedInvoiceId ? String(body.linkedInvoiceId) : null, variationId]
    );
    await recordEntityTimeline({
      companyId: v.company_id || "primary",
      entityType: "order",
      entityId: v.finance_order_id,
      entityRef: v.variation_no,
      eventType: `SCOPE_VARIATION_CUSTOMER_${nextCust.toUpperCase()}`,
      summary: `${v.variation_no} customer confirmation marked ${nextCust} (Finalized invoices preserved unchanged)`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, variation: upd?.rows?.[0] });
  }

  return NextResponse.json({ error: "Unsupported order tracking action." }, { status: 400 });
}
