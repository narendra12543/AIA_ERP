import crypto from "crypto";
import { query } from "./db";
import { getCurrentBusinessDate, getFYFromDate, toIsoDate } from "./financial-year";
import { DEFAULT_WORKSPACE_ID } from "./workspace";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import { isProfilePermittedForUser } from "./company-profiles";
import { getCompanyProfileByIdServer, listCompanyProfilesServer } from "./company-profiles-server";
import type { User } from "./types";

export interface QueryRunner {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
}

/**
 * Concurrency-safe FY + company counter allocator for V3 ERP modules.
 */
export async function allocateEntityNumber(
  runner: QueryRunner | null,
  params: {
    companyId?: string;
    entityType: string;
    prefix: string;
    dateStr?: string;
    padWidth?: number;
  }
): Promise<{ number: string; sequence: number; fy: string }> {
  const exec = runner || {
    query: async (sql: string, p?: any[]) => (await query(sql, p)) || { rows: [] },
  };
  const companyId = String(params.companyId || "primary").trim() || "primary";
  const refIso = toIsoDate(params.dateStr) || getCurrentBusinessDate();
  const fy = getFYFromDate(refIso);
  const res = await exec.query(
    `INSERT INTO erp_entity_counters (company_id, entity_type, financial_year, last_number, updated_at)
     VALUES ($1, $2, $3, 1, CURRENT_TIMESTAMP)
     ON CONFLICT (company_id, entity_type, financial_year)
     DO UPDATE SET last_number = erp_entity_counters.last_number + 1,
                   updated_at = CURRENT_TIMESTAMP
     RETURNING last_number`,
    [companyId, params.entityType, fy]
  );
  const seq = Number(res.rows[0]?.last_number || 1);
  const pad = String(seq).padStart(params.padWidth || 4, "0");
  let compTag = "";
  if (companyId !== "primary") {
    const profRes = await exec
      .query(`SELECT profile_code FROM company_profiles WHERE id = $1 LIMIT 1`, [companyId])
      .catch(() => ({ rows: [] }));
    const rawCode = String(profRes.rows[0]?.profile_code || companyId)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8);
    if (rawCode) compTag = `${rawCode}-`;
  }
  return {
    number: `${params.prefix}-${compTag}${fy.replace("-", "")}-${pad}`,
    sequence: seq,
    fy,
  };
}

export async function linkErpRecords(params: {
  companyId?: string;
  sourceType: string;
  sourceId: string;
  sourceRef?: string;
  targetType: string;
  targetId: string;
  targetRef?: string;
  relationshipType?: string;
  notes?: string;
  actorUserId?: string;
  actorName?: string;
}): Promise<void> {
  const id = `lnk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  await query(
    `INSERT INTO erp_record_links (
       id, workspace_id, company_id, source_type, source_id, source_ref,
       target_type, target_id, target_ref, relationship_type, notes,
       created_by_user_id, created_by_name
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (source_type, source_id, target_type, target_id, relationship_type) DO NOTHING`,
    [
      id,
      DEFAULT_WORKSPACE_ID,
      params.companyId || "primary",
      params.sourceType,
      params.sourceId,
      params.sourceRef || "",
      params.targetType,
      params.targetId,
      params.targetRef || "",
      params.relationshipType || "linked",
      params.notes || "",
      params.actorUserId || null,
      params.actorName || null,
    ]
  ).catch(() => {});
}

export function isUserAuthorizedForEntityType(
  rawUser: (Partial<User> & Record<string, any>) | null | undefined,
  entityType: string
): boolean {
  if (!rawUser || !rawUser.role) return false;
  const user: Pick<User, "role" | "permissions"> & Record<string, any> = {
    ...rawUser,
    role: rawUser.role,
    permissions: rawUser.permissions,
  };
  if (isCanonicalAdminSubject(user)) return true;
  switch (entityType) {
    case "customer":
    case "client":
      return hasPermission(user, "clients.view") || hasPermission(user, "crm.view");
    case "lead":
    case "enquiry":
      return hasPermission(user, "crm.view") || hasPermission(user, "crm.manage");
    case "quotation":
      return hasPermission(user, "quotations.view_all") || hasPermission(user, "quotations.view_own");
    case "purchase_order":
    case "rfq":
    case "grn":
    case "requisition":
      return (
        hasPermission(user, "purchase_order.view_all") ||
        hasPermission(user, "purchase_order.view_own") ||
        hasPermission(user, "store.view")
      );
    case "vendor":
      return hasPermission(user, "vendors.view");
    case "project":
    case "drawing":
      return hasPermission(user, "projects.view") || hasPermission(user, "projects.manage");
    case "item":
    case "stock":
      return hasPermission(user, "store.view");
    case "work_order":
    case "bom":
    case "dispatch":
      return hasPermission(user, "manufacture.view") || hasPermission(user, "dispatch.manage");
    case "finance_order":
    case "invoice":
    case "payment":
      return hasPermission(user, "finance.dashboard") || hasPermission(user, "finance.orders");
    case "service_ticket":
    case "equipment":
    case "amc":
      return hasPermission(user, "service.view") || hasPermission(user, "amc.manage");
    case "employee":
      return hasPermission(user, "employees.manage");
    case "task":
      return hasPermission(user, "tasks.view") || hasPermission(user, "tasks.manage");
    default:
      return false;
  }
}

export async function recordEntityTimeline(params: {
  companyId?: string;
  entityType: string;
  entityId: string;
  entityRef?: string;
  eventType: string;
  summary: string;
  metadata?: Record<string, unknown>;
  actorUserId?: string;
  actorName?: string;
}): Promise<void> {
  const id = `tl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  await query(
    `INSERT INTO erp_activity_timeline (
       id, workspace_id, company_id, entity_type, entity_id, entity_ref,
       event_type, summary, metadata, actor_user_id, actor_name
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
    [
      id,
      DEFAULT_WORKSPACE_ID,
      params.companyId || "primary",
      params.entityType,
      params.entityId,
      params.entityRef || "",
      params.eventType,
      params.summary.slice(0, 500),
      JSON.stringify(params.metadata || {}),
      params.actorUserId || null,
      params.actorName || null,
    ]
  ).catch(() => {});
}

export interface ErpActorSubject {
  role?: string;
  permissions?: string[] | null;
  rolePermissions?: string[] | null;
  roleSlug?: string | null;
  [key: string]: any;
}

/**
 * Returns `null` when the user has unrestricted multi-company access (Admin),
 * or the exact array of permitted active issuing company IDs for non-Admin users.
 */
export async function getPermittedCompanyIdsForUser(
  user: ErpActorSubject | null | undefined
): Promise<string[] | null> {
  if (!user || !user.role) return [];
  const subj = {
    role: user.role,
    permissions: Array.isArray(user.permissions) ? user.permissions : undefined,
    rolePermissions: Array.isArray(user.rolePermissions) ? user.rolePermissions : undefined,
    roleSlug: user.roleSlug || undefined,
  };
  if (isCanonicalAdminSubject(subj)) return null;
  try {
    const permitted = await listCompanyProfilesServer({
      includeInactive: false,
      userRole: user.role,
      isAdmin: false,
    });
    const ids = permitted.map((p) => p.id).filter(Boolean);
    return ids.length > 0 ? ids : ["primary"];
  } catch {
    return ["primary"];
  }
}

/**
 * Validates that a non-Admin user is permitted to access or create records under `companyId`.
 */
export async function assertUserPermittedForCompany(
  user: ErpActorSubject | null | undefined,
  companyId?: string | null
): Promise<{ ok: true; error?: undefined } | { ok: false; error: string }> {
  if (!user || !user.role) {
    return { ok: false, error: "Forbidden: Unauthenticated subject." };
  }
  const subj = {
    role: user.role,
    permissions: Array.isArray(user.permissions) ? user.permissions : undefined,
    rolePermissions: Array.isArray(user.rolePermissions) ? user.rolePermissions : undefined,
    roleSlug: user.roleSlug || undefined,
  };
  if (isCanonicalAdminSubject(subj)) return { ok: true };
  const targetId = String(companyId || "primary").trim() || "primary";
  try {
    const profile = await getCompanyProfileByIdServer(targetId);
    if (!profile) {
      if (targetId === "primary") return { ok: true };
      return { ok: false, error: "Forbidden: Unknown or inaccessible issuing company profile." };
    }
    if (!isProfilePermittedForUser(profile, user.role)) {
      return { ok: false, error: `Forbidden: Role ${user.role} is not permitted to access issuing company ${profile.name}.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Forbidden: Unable to verify company profile access." };
  }
}

/**
 * Evaluates active `workflow_automation_rules` for a given trigger event and writes
 * durable execution records into `workflow_execution_logs` + optional ERP tasks.
 */
export async function executeWorkflowTrigger(params: {
  triggerEvent: string;
  companyId?: string;
  entityType?: string;
  entityId?: string;
  entityRef?: string;
  payload?: Record<string, unknown>;
  actorUserId?: string;
  actorName?: string;
}): Promise<{ executed: number; ruleIds: string[] }> {
  const trigger = String(params.triggerEvent || "").trim();
  if (!trigger) return { executed: 0, ruleIds: [] };

  const rulesRes = await query(
    `SELECT * FROM workflow_automation_rules WHERE is_enabled = true AND trigger_event = $1`,
    [trigger]
  ).catch(() => null);

  const rules = rulesRes?.rows || [];
  if (rules.length === 0) return { executed: 0, ruleIds: [] };

  const ruleIds: string[] = [];
  for (const rule of rules) {
    const logId = `wfl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    let status = "success";
    let resultSummary = "";

    try {
      const cfg = (rule.config && typeof rule.config === "object" ? rule.config : {}) as Record<string, any>;
      if (rule.action_type === "create_task") {
        const dedupeKey = `wf_rule:${rule.id}:${trigger}:${params.entityType || "global"}:${params.entityId || "none"}`;
        const existingTask = await query(
          `SELECT task_no FROM erp_tasks WHERE dedupe_key = $1 AND status NOT IN ('Cancelled') LIMIT 1`,
          [dedupeKey]
        ).catch(() => null);
        if (existingTask?.rows?.[0]?.task_no) {
          resultSummary = `Reused existing task ${existingTask.rows[0].task_no} (deduplicated)`;
        } else {
          const taskId = `tsk_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
          const alloc = await allocateEntityNumber(null, {
            companyId: params.companyId || "primary",
            entityType: "task",
            prefix: "TSK",
          });
          const title = String(cfg.taskTitle || `${rule.name}${params.entityRef ? `: ${params.entityRef}` : ""}`).slice(0, 200);
          const assigneeId = cfg.assignedToUserId ? String(cfg.assignedToUserId) : null;
          let assigneeName: string | null = null;
          if (assigneeId) {
            const uR = await query(`SELECT name FROM users WHERE id = $1 LIMIT 1`, [assigneeId]).catch(() => null);
            assigneeName = uR?.rows?.[0]?.name || null;
          }
          await query(
            `INSERT INTO erp_tasks (
               id, workspace_id, company_id, task_no, title, description, task_type, priority, status,
               entity_type, entity_id, entity_ref, assigned_to_user_id, assigned_to_name,
               created_by_user_id, created_by_name, dedupe_key, is_auto_generated, source_event
             ) VALUES ($1,$2,$3,$4,$5,$6,'workflow',$7,'Open',$8,$9,$10,$11,$12,$13,$14,$15,true,$16)
             ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND status NOT IN ('Cancelled') DO NOTHING`,
            [
              taskId,
              DEFAULT_WORKSPACE_ID,
              params.companyId || "primary",
              alloc.number,
              title,
              String(cfg.taskDescription || `Automated task triggered by ${trigger}`).slice(0, 500),
              String(cfg.priority || "Normal"),
              params.entityType || null,
              params.entityId || null,
              params.entityRef || null,
              assigneeId,
              assigneeName,
              params.actorUserId || "system",
              params.actorName || "Workflow Automation",
              dedupeKey,
              trigger,
            ]
          );
          resultSummary = `Created task ${alloc.number} (${title})`;
        }
      } else if (rule.action_type === "record_timeline" && params.entityType && params.entityId) {
        await recordEntityTimeline({
          companyId: params.companyId || "primary",
          entityType: params.entityType,
          entityId: params.entityId,
          entityRef: params.entityRef || "",
          eventType: `workflow.${trigger}`,
          summary: String(cfg.summary || `Workflow "${rule.name}" executed for ${trigger}`),
          metadata: params.payload || {},
          actorUserId: params.actorUserId,
          actorName: params.actorName || "Workflow Automation",
        });
        resultSummary = `Recorded timeline event on ${params.entityType}:${params.entityId}`;
      } else {
        resultSummary = `Evaluated rule action ${rule.action_type} cleanly`;
      }
    } catch (err: any) {
      status = "Failed";
      resultSummary = String(err?.message || "Execution failure").slice(0, 300);
    }

    await query(
      `INSERT INTO workflow_execution_logs (id, rule_id, trigger_event, entity_id, status, details)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        logId,
        rule.id,
        trigger,
        params.entityId || "",
        status === "success" ? "Executed" : status,
        resultSummary,
      ]
    ).catch(() => {});
    ruleIds.push(rule.id);
  }

  return { executed: ruleIds.length, ruleIds };
}
