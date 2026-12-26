import { query } from "./db";
import { ensureV32EnterpriseSchema } from "./db-v32";
import { PermissionKey, isCanonicalAdminSubject, resolveEffectivePermissions } from "./permissions";

/**
 * Security & Admin governance permissions that CANNOT be delegated by non-Admin users
 * and are excluded from generic authority delegation.
 */
export const SECURITY_RESTRICTED_PERMS = new Set<string>([
  "users.manage",
  "permissions.manage",
  "security.manage",
  "database.import",
  "database.export",
  "audit_logs.verify_integrity",
  "accounting.activate",
  "company.manage",
  "banking.manage",
  "purchase_order.approve",
  "hr.payroll_approve",
]);

export const UNDELEGATABLE_APPROVAL_KINDS = new Set<string>([
  "device_request",
  "access_request",
  "security",
  "purchase_order",
]);

export interface ActiveDelegationGrant {
  id: string;
  delegatorUserId: string;
  delegatorName: string;
  delegateUserId: string;
  permissions: string[];
  approvalKinds: string[];
  departmentId: string | null;
  maxMonetaryLimit: number | null;
  expiresAt: string;
  reason: string;
}

export interface ActiveTempAccessGrant {
  id: string;
  requestType: string;
  permissions: string[];
  departmentId: string | null;
  expiresAt: string;
}

export interface EffectiveDelegationContext {
  grantedPermissions: string[];
  activeDelegations: ActiveDelegationGrant[];
  tempAccessGrants: ActiveTempAccessGrant[];
}

const ALLOWED_HIERARCHY_TABLES = new Set(["departments", "users", "employee_profiles"]);
const ALLOWED_PARENT_COLUMNS = new Set([
  "parent_department_id",
  "reporting_manager_id",
  "reporting_manager_employee_id",
]);

/**
 * Full-graph cycle detection on organizational parent hierarchies (departments / reporting managers).
 * Rejects self-links (A -> A) and multi-hop loops (A -> B -> C -> A).
 */
export async function detectHierarchyCycle(opts: {
  table: "departments" | "users" | "employee_profiles";
  parentColumn: string;
  nodeId: string;
  proposedParentId: string | null;
}): Promise<{ hasCycle: boolean; reason?: string }> {
  if (!ALLOWED_HIERARCHY_TABLES.has(opts.table) || !ALLOWED_PARENT_COLUMNS.has(opts.parentColumn)) {
    throw new Error("Invalid hierarchy table or column identifier.");
  }
  const nodeId = String(opts.nodeId || "").trim();
  const parentId = String(opts.proposedParentId || "").trim();
  if (!parentId) return { hasCycle: false };
  if (nodeId && nodeId === parentId) {
    return { hasCycle: true, reason: "An entity cannot report to or have itself as parent." };
  }

  const visited = new Set<string>();
  if (nodeId) visited.add(nodeId);
  let cursor: string | null = parentId;

  for (let depth = 0; depth < 32 && cursor; depth++) {
    if (visited.has(cursor)) {
      return {
        hasCycle: true,
        reason: `Circular hierarchy detected involving '${cursor}'. Please select an acyclic parent.`,
      };
    }
    visited.add(cursor);
    const res = await query(
      `SELECT ${opts.parentColumn} AS next_parent FROM ${opts.table} WHERE id = $1 LIMIT 1`,
      [cursor]
    ).catch(() => null);
    const next = res?.rows?.[0]?.next_parent ? String(res.rows[0].next_parent).trim() : null;
    cursor = next || null;
  }

  return { hasCycle: false };
}

/**
 * Fetches active, non-expired delegated authorities and Admin-approved time-boxed access requests
 * for runtime session evaluation.
 */
export async function getActiveDelegationContextForUser(
  userId: string
): Promise<EffectiveDelegationContext> {
  if (!userId) {
    return { grantedPermissions: [], activeDelegations: [], tempAccessGrants: [] };
  }
  await ensureV32EnterpriseSchema().catch(() => {});

  const [delRes, reqRes] = await Promise.all([
    query(
      `SELECT da.id, da.delegator_user_id, da.delegator_name, da.delegate_user_id,
              da.permissions_json, da.approval_kinds_json, da.department_id,
              da.max_monetary_limit, da.expires_at, da.reason,
              u.role AS delegator_role, r.slug AS delegator_role_slug,
              u.permissions AS delegator_perms, r.permissions AS delegator_role_perms,
              u.status AS delegator_status, u.offboarded_at AS delegator_offboarded
       FROM delegated_authorities da
       JOIN users u ON u.id = da.delegator_user_id
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE da.delegate_user_id = $1
         AND da.status = 'Active'
         AND da.revoked_at IS NULL
         AND da.effective_from <= NOW()
         AND da.expires_at > NOW()
         AND u.status = 'active'
         AND u.offboarded_at IS NULL`,
      [userId]
    ).catch(() => null),
    query(
      `SELECT id, request_type, requested_permissions_json, department_id, expires_at
       FROM access_requests
       WHERE target_user_id = $1
         AND request_type IN ('temporary_access', 'role_change')
         AND status = 'Approved'
         AND expires_at IS NOT NULL
         AND expires_at > NOW()`,
      [userId]
    ).catch(() => null),
  ]);

  const granted = new Set<string>();
  const activeDelegations: ActiveDelegationGrant[] = [];
  const tempAccessGrants: ActiveTempAccessGrant[] = [];

  for (const row of delRes?.rows || []) {
    const delegatorIsAdmin =
      String(row.delegator_role || "").toLowerCase() === "admin" ||
      String(row.delegator_role_slug || "").toLowerCase() === "admin";
    const delegatorBasePerms = resolveEffectivePermissions({
      role: row.delegator_role,
      roleSlug: row.delegator_role_slug,
      permissions: row.delegator_perms,
      rolePermissions: row.delegator_role_perms,
    });
    const rawPerms: string[] = Array.isArray(row.permissions_json) ? row.permissions_json : [];
    const safePerms: string[] = [];
    for (const p of rawPerms) {
      if (SECURITY_RESTRICTED_PERMS.has(p)) continue; // Hard non-escalation guard on delegations
      if (delegatorIsAdmin || delegatorBasePerms.has(p as PermissionKey)) {
        safePerms.push(p);
        granted.add(p);
      }
    }
    const rawKinds: string[] = Array.isArray(row.approval_kinds_json) ? row.approval_kinds_json : [];
    const safeKinds = rawKinds.filter((k) => !UNDELEGATABLE_APPROVAL_KINDS.has(k));

    activeDelegations.push({
      id: String(row.id),
      delegatorUserId: String(row.delegator_user_id),
      delegatorName: String(row.delegator_name || ""),
      delegateUserId: String(row.delegate_user_id),
      permissions: safePerms,
      approvalKinds: safeKinds,
      departmentId: row.department_id ? String(row.department_id) : null,
      maxMonetaryLimit:
        row.max_monetary_limit !== null && row.max_monetary_limit !== undefined
          ? Number(row.max_monetary_limit)
          : null,
      expiresAt: new Date(row.expires_at).toISOString(),
      reason: String(row.reason || ""),
    });
  }

  for (const r of reqRes?.rows || []) {
    const rawPerms: string[] = Array.isArray(r.requested_permissions_json) ? r.requested_permissions_json : [];
    // Even approved temporary_access requests block dangerous system security escalation unless explicitly granted via Canonical role
    const safeTempPerms = rawPerms.filter(
      (p) => !new Set(["users.manage", "permissions.manage", "security.manage", "database.import", "accounting.activate"]).has(p)
    );
    for (const p of safeTempPerms) granted.add(p);
    tempAccessGrants.push({
      id: String(r.id),
      requestType: String(r.request_type),
      permissions: safeTempPerms,
      departmentId: r.department_id ? String(r.department_id) : null,
      expiresAt: new Date(r.expires_at).toISOString(),
    });
  }

  return {
    grantedPermissions: Array.from(granted),
    activeDelegations,
    tempAccessGrants,
  };
}

/**
 * Validates that a delegator is permitted to create a delegation:
 * - No self-delegation
 * - No sub-delegation (only base permissions of delegator may be delegated)
 * - No privilege escalation into security/admin permissions
 * - Future bounded expiry (max 90 days)
 */
export async function validateCreateDelegation(opts: {
  actorUser: any;
  delegatorUserId: string;
  delegateUserId: string;
  permissions: string[];
  approvalKinds: string[];
  expiresAtIso: string;
  maxMonetaryLimit?: number | null;
}): Promise<{ ok: true; expiresAt: Date } | { ok: false; error: string; status: number }> {
  if (!opts.delegatorUserId || !opts.delegateUserId) {
    return { ok: false, error: "Delegator and delegate user IDs are required.", status: 400 };
  }
  if (opts.delegatorUserId === opts.delegateUserId) {
    return { ok: false, error: "Self-delegation is not permitted.", status: 400 };
  }

  const exp = new Date(opts.expiresAtIso);
  if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
    return { ok: false, error: "Delegation expiry must be a valid future timestamp.", status: 400 };
  }
  const maxAllowed = Date.now() + 90 * 24 * 60 * 60 * 1000;
  if (exp.getTime() > maxAllowed) {
    return { ok: false, error: "Delegation duration cannot exceed 90 days.", status: 400 };
  }

  if (opts.maxMonetaryLimit !== undefined && opts.maxMonetaryLimit !== null) {
    if (!Number.isFinite(Number(opts.maxMonetaryLimit)) || Number(opts.maxMonetaryLimit) < 0) {
      return { ok: false, error: "maxMonetaryLimit must be a non-negative number.", status: 400 };
    }
  }

  const actorIsAdmin = isCanonicalAdminSubject(opts.actorUser);
  if (!actorIsAdmin && opts.actorUser.userId !== opts.delegatorUserId) {
    return { ok: false, error: "Only an Administrator can create a delegation on behalf of another employee.", status: 403 };
  }

  // Verify delegator exists & is active + fetch their BASE permissions (anti-sub-delegation)
  const delgRes = await query(
    `SELECT u.id, u.name, u.role, u.status, u.offboarded_at, u.permissions,
            r.slug AS role_slug, r.permissions AS role_permissions
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1 LIMIT 1`,
    [opts.delegatorUserId]
  );
  const delegatorRow = delgRes?.rows?.[0];
  if (!delegatorRow || delegatorRow.status !== "active" || delegatorRow.offboarded_at) {
    return { ok: false, error: "Delegator account must be active and not offboarded.", status: 400 };
  }

  const targetRes = await query(
    `SELECT id, name, status, offboarded_at FROM users WHERE id = $1 LIMIT 1`,
    [opts.delegateUserId]
  );
  const targetRow = targetRes?.rows?.[0];
  if (!targetRow || targetRow.status !== "active" || targetRow.offboarded_at) {
    return { ok: false, error: "Delegate user must have an active, non-offboarded ERP account.", status: 400 };
  }

  const delegatorIsAdmin =
    String(delegatorRow.role || "").toLowerCase() === "admin" ||
    String(delegatorRow.role_slug || "").toLowerCase() === "admin";
  const basePerms = resolveEffectivePermissions({
    role: delegatorRow.role,
    roleSlug: delegatorRow.role_slug,
    permissions: delegatorRow.permissions,
    rolePermissions: delegatorRow.role_permissions,
  });

  for (const p of opts.permissions) {
    if (SECURITY_RESTRICTED_PERMS.has(p)) {
      return { ok: false, error: `Security-critical permission '${p}' cannot be delegated.`, status: 403 };
    }
    if (!delegatorIsAdmin && !basePerms.has(p as PermissionKey)) {
      return {
        ok: false,
        error: `Delegator does not hold base permission '${p}' (privilege escalation & sub-delegation blocked).`,
        status: 403,
      };
    }
  }

  for (const k of opts.approvalKinds) {
    if (UNDELEGATABLE_APPROVAL_KINDS.has(k)) {
      return { ok: false, error: `Approval kind '${k}' requires primary/Admin authority and cannot be delegated.`, status: 403 };
    }
  }

  return { ok: true, expiresAt: exp };
}
