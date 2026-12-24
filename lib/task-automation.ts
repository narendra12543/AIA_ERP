import crypto from "crypto";
import { query } from "./db";
import { ensureEnterpriseConnectivitySchema } from "./db-connectivity";
import { allocateEntityNumber, executeWorkflowTrigger, recordEntityTimeline } from "./erp-core";
import { createCentralNotification } from "./notifications";

export type AutomationEventName =
  | "order.confirmed"
  | "drawing.approved"
  | "material.shortage"
  | "po.issued"
  | "material.received"
  | "production.completed"
  | "qc.passed"
  | "dispatch.completed"
  | "installation.completed"
  | "expense.approved"
  | "leave.applied"
  | "report.requested";

export interface AutoTaskSpec {
  dedupeKey: string;
  companyId?: string;
  title: string;
  description?: string;
  taskType?: string;
  priority?: "Low" | "Normal" | "High" | "Urgent";
  entityType?: string;
  entityId?: string;
  entityRef?: string;
  assignedToUserId?: string | null;
  preferredRoles?: string[];
  department?: string;
  dueDays?: number;
  dependsOnTaskId?: string | null;
  checklist?: Array<{ label: string; done?: boolean }>;
  sourceEvent?: string;
  actorUserId?: string;
  actorName?: string;
  reviewRequired?: boolean;
  linkView?: string;
}

async function resolveAssigneeForAutomation(
  explicitUserId?: string | null,
  preferredRoles: string[] = ["Admin"]
): Promise<{ userId: string | null; name: string }> {
  if (explicitUserId) {
    const uRes = await query(`SELECT id, name FROM users WHERE id = $1 AND status = 'active' LIMIT 1`, [explicitUserId]).catch(() => null);
    if (uRes?.rows?.[0]?.id) {
      return { userId: String(uRes.rows[0].id), name: String(uRes.rows[0].name || "Employee") };
    }
  }
  for (const role of preferredRoles) {
    const rRes = await query(
      `SELECT id, name FROM users WHERE status = 'active' AND LOWER(role) = LOWER($1) ORDER BY created_at ASC LIMIT 1`,
      [role]
    ).catch(() => null);
    if (rRes?.rows?.[0]?.id) {
      return { userId: String(rRes.rows[0].id), name: String(rRes.rows[0].name || role) };
    }
  }
  const admRes = await query(
    `SELECT id, name FROM users WHERE status = 'active' AND role = 'Admin' ORDER BY created_at ASC LIMIT 1`,
    []
  ).catch(() => null);
  if (admRes?.rows?.[0]?.id) {
    return { userId: String(admRes.rows[0].id), name: String(admRes.rows[0].name || "Admin") };
  }
  return { userId: null, name: "Unassigned" };
}

/**
 * Idempotently creates a single operational ERP task keyed by `dedupeKey`.
 * Prevents duplicate tasks and repeated notifications even on concurrent retries or re-saves.
 */
export async function ensureAutoTask(spec: AutoTaskSpec): Promise<{ created: boolean; task: any | null }> {
  await ensureEnterpriseConnectivitySchema();
  const dedupeKey = String(spec.dedupeKey || "").trim();
  if (!dedupeKey) return { created: false, task: null };

  const existing = await query(
    `SELECT * FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`,
    [dedupeKey]
  ).catch(() => null);
  if (existing?.rows?.[0]) {
    return { created: false, task: existing.rows[0] };
  }

  const companyId = String(spec.companyId || "primary").trim() || "primary";
  const assignee = await resolveAssigneeForAutomation(spec.assignedToUserId, spec.preferredRoles || ["Admin"]);
  const alloc = await allocateEntityNumber(null, { companyId, entityType: "task", prefix: "TSK" });
  const id = `tsk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const dueAt = spec.dueDays !== undefined ? new Date(Date.now() + spec.dueDays * 86400000).toISOString() : null;
  const checklistJson = JSON.stringify((spec.checklist || []).map((c) => ({ label: String(c.label), done: Boolean(c.done) })));

  const ins = await query(
    `INSERT INTO erp_tasks (
       id, company_id, task_no, title, description, task_type, priority, status,
       entity_type, entity_id, entity_ref, assigned_to_user_id, assigned_to_name,
       created_by_user_id, created_by_name, due_at, dedupe_key, department,
       depends_on_task_id, checklist_json, review_status, is_auto_generated, source_event
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Open',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,true,$21)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status NOT IN ('Cancelled')
     DO NOTHING
     RETURNING *`,
    [
      id,
      companyId,
      alloc.number,
      spec.title.slice(0, 235),
      String(spec.description || "").slice(0, 2000),
      String(spec.taskType || "automation").slice(0, 48),
      spec.priority || "Normal",
      spec.entityType || null,
      spec.entityId || null,
      spec.entityRef || null,
      assignee.userId,
      assignee.name,
      spec.actorUserId || "system",
      spec.actorName || "AVEN360 Automation",
      dueAt,
      dedupeKey,
      spec.department || null,
      spec.dependsOnTaskId || null,
      checklistJson,
      spec.reviewRequired ? "Pending Review" : "Not Required",
      spec.sourceEvent || null,
    ]
  ).catch(() => null);

  const createdRow = ins?.rows?.[0];
  if (!createdRow) {
    const refetch = await query(`SELECT * FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`, [dedupeKey]).catch(() => null);
    return { created: false, task: refetch?.rows?.[0] || null };
  }

  if (spec.entityType && spec.entityId) {
    await recordEntityTimeline({
      companyId,
      entityType: spec.entityType,
      entityId: spec.entityId,
      entityRef: spec.entityRef || "",
      eventType: "auto_task_created",
      summary: `Auto-assigned ${alloc.number}: ${spec.title} → ${assignee.name}`,
      actorUserId: spec.actorUserId || "system",
      actorName: spec.actorName || "AVEN360 Automation",
    });
  }

  if (assignee.userId && assignee.userId !== spec.actorUserId) {
    await createCentralNotification({
      targetUserId: assignee.userId,
      title: `Action Required (${alloc.number})`,
      message: `${spec.title}${spec.entityRef ? ` · Ref: ${spec.entityRef}` : ""}`,
      module: spec.linkView || "tasks",
      category: "system",
      recordRef: spec.entityRef || alloc.number,
      linkView: spec.linkView || "tasks",
      linkRef: spec.entityId || id,
      createdByUserId: spec.actorUserId,
    });
  }

  return { created: true, task: createdRow };
}

/**
 * Triggers operational auto-tasks and any configured workflow automation rules
 * cleanly in a single deduplicated pass.
 */
export async function triggerDomainAutomationEvent(params: {
  event: AutomationEventName;
  companyId?: string;
  entityType: string;
  entityId: string;
  entityRef: string;
  actorUserId?: string;
  actorName?: string;
  assignedToUserId?: string | null;
  workflowType?: string;
  details?: Record<string, unknown>;
}): Promise<{ autoTasksCreated: number; ruleIds: string[] }> {
  await ensureEnterpriseConnectivitySchema();
  const companyId = String(params.companyId || "primary").trim() || "primary";
  const ev = params.event;
  let createdCount = 0;

  const taskTemplates: Partial<Record<AutomationEventName, Omit<AutoTaskSpec, "dedupeKey" | "companyId" | "entityType" | "entityId" | "entityRef" | "actorUserId" | "actorName">>> = {
    "order.confirmed": {
      title: `Initiate project & execution schedule for ${params.entityRef}`,
      description: `Confirmed order (${params.workflowType || "Standard"}). Assign owner, review commercial scope, and launch required stages.`,
      taskType: "project_initiation",
      priority: "High",
      preferredRoles: ["Sales", "Admin"],
      department: "Projects",
      dueDays: 2,
      sourceEvent: "order.confirmed",
      linkView: "projects",
      checklist: [
        { label: "Verify commercial order & PO terms", done: false },
        { label: "Assign project owner & planned dates", done: false },
      ],
    },
    "drawing.approved": {
      title: `Release BOM & material check for approved drawing ${params.entityRef}`,
      description: "Production drawing approved. Verify stock reservation and raise purchase requests for shortages.",
      taskType: "material_release",
      priority: "High",
      preferredRoles: ["Store", "Purchase", "Admin"],
      department: "Store & Engineering",
      dueDays: 2,
      sourceEvent: "drawing.approved",
      linkView: "store",
    },
    "material.shortage": {
      title: `Resolve material shortage / raise PO for ${params.entityRef}`,
      description: "Required stock unavailable for confirmed order/work order. Issue RFQ/PO to approved vendor.",
      taskType: "procurement",
      priority: "Urgent",
      preferredRoles: ["Purchase", "Admin"],
      department: "Purchase",
      dueDays: 2,
      sourceEvent: "material.shortage",
      linkView: "purchase_orders",
    },
    "po.issued": {
      title: `Track supplier delivery & GRN for PO ${params.entityRef}`,
      description: "Approved Purchase Order issued. Follow up with supplier for dispatch schedule and inward GRN.",
      taskType: "po_followup",
      priority: "Normal",
      preferredRoles: ["Purchase", "Store", "Admin"],
      department: "Purchase",
      dueDays: 5,
      sourceEvent: "po.issued",
      linkView: "purchase_orders",
    },
    "material.received": {
      title: `Confirm material readiness for ${params.entityRef}`,
      description: "GRN posted into stock. Issue allocated materials to production / order.",
      taskType: "production_readiness",
      priority: "Normal",
      preferredRoles: ["Store", "Admin"],
      department: "Production & Store",
      dueDays: 1,
      sourceEvent: "material.received",
      linkView: "manufacture",
    },
    "production.completed": {
      title: `Perform Quality Inspection (QC) for ${params.entityRef}`,
      description: "Production work order completed. Conduct QC inspection checklist and record Pass/Rework.",
      taskType: "quality_inspection",
      priority: "High",
      preferredRoles: ["Store", "Admin"],
      department: "Quality",
      dueDays: 1,
      sourceEvent: "production.completed",
      reviewRequired: true,
      linkView: "manufacture",
    },
    "qc.passed": {
      title: `Prepare Delivery Challan & dispatch for ${params.entityRef}`,
      description: "Quality inspection passed. Complete packing checklist and issue Delivery Challan.",
      taskType: "dispatch_readiness",
      priority: "High",
      preferredRoles: ["Store", "Sales", "Admin"],
      department: "Dispatch",
      dueDays: 2,
      sourceEvent: "qc.passed",
      linkView: "challans",
    },
    "dispatch.completed": {
      title: `Confirm delivery / installation readiness for ${params.entityRef}`,
      description: "Material dispatched. Confirm customer acknowledgment or schedule site installation.",
      taskType: "delivery_followup",
      priority: "Normal",
      preferredRoles: ["Sales", "Staff", "Admin"],
      department: "Installation & Service",
      dueDays: 3,
      sourceEvent: "dispatch.completed",
      linkView: "challans",
    },
    "installation.completed": {
      title: `Verify commissioning, punch-list & customer handover for ${params.entityRef}`,
      description: "Site installation completed. Verify commissioning report and activate equipment warranty.",
      taskType: "handover_verification",
      priority: "High",
      preferredRoles: ["Sales", "Admin"],
      department: "Service & Projects",
      dueDays: 2,
      sourceEvent: "installation.completed",
      reviewRequired: true,
      linkView: "service",
    },
    "expense.approved": {
      title: `Process reimbursement / settlement for ${params.entityRef}`,
      description: "Employee expense claim approved. Review advance adjustments and issue reimbursement.",
      taskType: "accounts_settlement",
      priority: "Normal",
      preferredRoles: ["Accounts", "Admin"],
      department: "Accounts",
      dueDays: 3,
      sourceEvent: "expense.approved",
      linkView: "finance",
    },
  };

  const tpl = taskTemplates[ev];
  if (tpl) {
    const res = await ensureAutoTask({
      ...tpl,
      dedupeKey: `auto:${ev}:${params.entityType}:${params.entityId}`,
      companyId,
      entityType: params.entityType,
      entityId: params.entityId,
      entityRef: params.entityRef,
      assignedToUserId: params.assignedToUserId,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
    });
    if (res.created) createdCount += 1;
  }

  const wf = await executeWorkflowTrigger({
    triggerEvent: ev,
    companyId,
    entityType: params.entityType,
    entityId: params.entityId,
    entityRef: params.entityRef,
    payload: params.details,
    actorUserId: params.actorUserId,
    actorName: params.actorName,
  });

  return { autoTasksCreated: createdCount, ruleIds: wf.ruleIds };
}
