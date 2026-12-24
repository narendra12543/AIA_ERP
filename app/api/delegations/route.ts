import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { validateCreateDelegation } from "@/lib/delegation";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canAudit = isAdmin || hasPermission(auth.user, "security.manage") || hasPermission(auth.user, "hr.employees_view");

  const [myDelRes, recDelRes, allDelRes, actingDeptRes] = await Promise.all([
    query(
      `SELECT * FROM delegated_authorities WHERE delegator_user_id = $1 ORDER BY created_at DESC LIMIT 80`,
      [auth.user.userId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT * FROM delegated_authorities WHERE delegate_user_id = $1 ORDER BY created_at DESC LIMIT 80`,
      [auth.user.userId]
    ).catch(() => ({ rows: [] })),
    canAudit
      ? query(`SELECT * FROM delegated_authorities ORDER BY created_at DESC LIMIT 150`, []).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT d.id, d.name, d.manager_user_id, d.acting_manager_user_id, d.acting_from, d.acting_until, d.acting_reason,
              m.name AS manager_name, am.name AS acting_manager_name
       FROM departments d
       LEFT JOIN users m ON m.id = d.manager_user_id
       LEFT JOIN users am ON am.id = d.acting_manager_user_id
       WHERE d.acting_manager_user_id IS NOT NULL
       ORDER BY d.name ASC`,
      []
    ).catch(() => ({ rows: [] })),
  ]);

  return NextResponse.json({
    myDelegations: myDelRes.rows || [],
    receivedDelegations: recDelRes.rows || [],
    allDelegations: canAudit ? allDelRes.rows || [] : [],
    actingManagers: actingDeptRes.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "create_delegation").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);

  if (action === "create_delegation") {
    const canDelegate =
      isAdmin ||
      hasPermission(auth.user, "delegation.manage") ||
      hasPermission(auth.user, "employees.manage") ||
      hasPermission(auth.user, "expenses.approve") ||
      hasPermission(auth.user, "drawings.approve") ||
      hasPermission(auth.user, "people.leave_approve");
    if (!canDelegate) {
      return NextResponse.json({ error: "Forbidden: Delegation permission or approver role required." }, { status: 403 });
    }

    const delegatorUserId = String(body.delegatorUserId || auth.user.userId).trim();
    const delegateUserId = String(body.delegateUserId || "").trim();
    const permissions = Array.isArray(body.permissions) ? body.permissions.map((x: any) => String(x).trim()).filter(Boolean) : [];
    const approvalKinds = Array.isArray(body.approvalKinds) ? body.approvalKinds.map((x: any) => String(x).trim()).filter(Boolean) : [];
    const expiresAtIso = String(body.expiresAt || "").trim();
    const maxLimit =
      body.maxMonetaryLimit !== undefined && body.maxMonetaryLimit !== null && body.maxMonetaryLimit !== ""
        ? Number(body.maxMonetaryLimit)
        : null;

    if (permissions.length === 0 && approvalKinds.length === 0) {
      return NextResponse.json({ error: "Specify at least one permission or approvalKind to delegate." }, { status: 400 });
    }

    const val = await validateCreateDelegation({
      actorUser: auth.user,
      delegatorUserId,
      delegateUserId,
      permissions,
      approvalKinds,
      expiresAtIso,
      maxMonetaryLimit: maxLimit,
    });
    if ("error" in val) {
      return NextResponse.json({ error: val.error }, { status: val.status });
    }

    const usersRes = await query(`SELECT id, name FROM users WHERE id IN ($1, $2)`, [delegatorUserId, delegateUserId]);
    const nameMap = new Map((usersRes?.rows || []).map((r: any) => [String(r.id), String(r.name)]));
    const id = `del_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

    const ins = await query(
      `INSERT INTO delegated_authorities (
         id, company_id, delegator_user_id, delegator_name, delegate_user_id, delegate_name,
         permissions_json, approval_kinds_json, department_id, max_monetary_limit,
         effective_from, expires_at, status, reason, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, COALESCE($11::timestamptz, CURRENT_TIMESTAMP), $12::timestamptz, 'Active', $13, $14)
       RETURNING *`,
      [
        id,
        String(body.companyId || "primary"),
        delegatorUserId,
        nameMap.get(delegatorUserId) || auth.user.name,
        delegateUserId,
        nameMap.get(delegateUserId) || "",
        JSON.stringify(permissions),
        JSON.stringify(approvalKinds),
        body.departmentId ? String(body.departmentId).trim() : null,
        maxLimit,
        body.effectiveFrom || null,
        val.expiresAt.toISOString(),
        String(body.reason || "Temporary acting authority").slice(0, 500),
        auth.user.userId,
      ]
    );

    await createCentralNotification({
      targetUserId: delegateUserId,
      title: `Authority Delegated by ${nameMap.get(delegatorUserId) || auth.user.name}`,
      message: `Temporary approval/module authority assigned until ${val.expiresAt.toISOString().slice(0, 10)}.`,
      module: "people",
      category: "approval",
      recordRef: id,
      linkView: "approvals",
      createdByUserId: auth.user.userId,
    }).catch(() => {});

    await logAudit(
      auth.user.userId,
      "DELEGATION_CREATED",
      { id, delegatorUserId, delegateUserId, permissions, approvalKinds, expiresAt: val.expiresAt.toISOString(), maxLimit },
      { actorName: auth.user.name, module: "security", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, delegation: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "revoke_delegation") {
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Delegation id required." }, { status: 400 });
    const existing = await query(`SELECT * FROM delegated_authorities WHERE id = $1 LIMIT 1`, [id]);
    const row = existing?.rows?.[0];
    if (!row) return NextResponse.json({ error: "Delegation not found." }, { status: 404 });
    if (!isAdmin && row.delegator_user_id !== auth.user.userId && !hasPermission(auth.user, "security.manage")) {
      return NextResponse.json({ error: "Forbidden: Only delegator or Admin may revoke this delegation." }, { status: 403 });
    }
    const upd = await query(
      `UPDATE delegated_authorities
       SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 RETURNING *`,
      [auth.user.email, id]
    );
    await logAudit(
      auth.user.userId,
      "DELEGATION_REVOKED",
      { id, delegateUserId: row.delegate_user_id },
      { actorName: auth.user.name, module: "security", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, delegation: upd?.rows?.[0] });
  }

  if (action === "set_acting_manager") {
    const departmentId = String(body.departmentId || "").trim();
    const actingManagerUserId = body.actingManagerUserId ? String(body.actingManagerUserId).trim() : null;
    if (!departmentId) return NextResponse.json({ error: "departmentId required." }, { status: 400 });

    const deptRes = await query(`SELECT * FROM departments WHERE id = $1 LIMIT 1`, [departmentId]);
    const dept = deptRes?.rows?.[0];
    if (!dept) return NextResponse.json({ error: "Department not found." }, { status: 404 });
    if (
      !isAdmin &&
      !hasPermission(auth.user, "hr.employees_manage") &&
      !hasPermission(auth.user, "employees.manage") &&
      dept.manager_user_id !== auth.user.userId
    ) {
      return NextResponse.json({ error: "Forbidden: Admin, HR, or Department Manager required." }, { status: 403 });
    }

    const upd = await query(
      `UPDATE departments
       SET acting_manager_user_id = $1,
           acting_from = $2,
           acting_until = $3,
           acting_reason = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 RETURNING *`,
      [
        actingManagerUserId,
        body.actingFrom || null,
        body.actingUntil || null,
        String(body.actingReason || "").slice(0, 300),
        departmentId,
      ]
    );
    await logAudit(
      auth.user.userId,
      "ACTING_MANAGER_UPDATED",
      { departmentId, actingManagerUserId, actingUntil: body.actingUntil || null },
      { actorName: auth.user.name, module: "departments", recordRef: departmentId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, department: upd?.rows?.[0] });
  }

  return NextResponse.json({ error: "Unsupported delegation action." }, { status: 400 });
}
