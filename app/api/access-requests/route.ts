import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import {
  DEFAULT_PASSWORD_EXPIRY_DAYS,
  authenticateRequest,
  checkOriginCsrf,
  hashPassword,
  logAudit,
} from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject, normalizeRole } from "@/lib/permissions";
import { createCentralNotification } from "@/lib/notifications";
import { syncOrgHierarchyGroups } from "@/lib/org-connect-sync";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canHrOrAdmin =
    isAdmin ||
    hasPermission(auth.user, "users.manage") ||
    hasPermission(auth.user, "hr.onboarding_propose") ||
    hasPermission(auth.user, "hr.employees_view") ||
    hasPermission(auth.user, "employees.manage");

  const sql = canHrOrAdmin
    ? `SELECT ar.*, ep.full_name AS target_employee_name, ep.employee_id AS target_employee_code, ep.work_email AS target_work_email,
              u.email AS target_user_email, u.name AS target_user_name, r.name AS proposed_role_name
       FROM access_requests ar
       LEFT JOIN employee_profiles ep ON ep.id = ar.target_employee_id
       LEFT JOIN users u ON u.id = ar.target_user_id
       LEFT JOIN roles r ON r.id = ar.proposed_role_id
       ORDER BY CASE ar.status WHEN 'Pending' THEN 1 ELSE 2 END, ar.created_at DESC
       LIMIT 150`
    : `SELECT ar.*, ep.full_name AS target_employee_name, ep.employee_id AS target_employee_code, ep.work_email AS target_work_email,
              u.email AS target_user_email, u.name AS target_user_name, r.name AS proposed_role_name
       FROM access_requests ar
       LEFT JOIN employee_profiles ep ON ep.id = ar.target_employee_id
       LEFT JOIN users u ON u.id = ar.target_user_id
       LEFT JOIN roles r ON r.id = ar.proposed_role_id
       WHERE ar.requester_user_id = $1 OR ar.target_user_id = $1
       ORDER BY ar.created_at DESC
       LIMIT 100`;

  const res = await query(sql, canHrOrAdmin ? [] : [auth.user.userId]).catch(() => ({ rows: [] }));
  return NextResponse.json({ requests: res?.rows || [] });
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

  const action = String(body.action || "create_request").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);

  if (action === "create_request") {
    const requestType = String(body.requestType || "temporary_access").trim();
    if (!["onboarding_activation", "temporary_access", "role_change"].includes(requestType)) {
      return NextResponse.json({ error: "Invalid requestType." }, { status: 400 });
    }
    if (
      requestType === "onboarding_activation" &&
      !isAdmin &&
      !hasPermission(auth.user, "hr.onboarding_propose") &&
      !hasPermission(auth.user, "hr.employees_manage") &&
      !hasPermission(auth.user, "employees.manage")
    ) {
      return NextResponse.json({ error: "Forbidden: hr.onboarding_propose or Admin permission required." }, { status: 403 });
    }

    const durationDays =
      requestType === "temporary_access"
        ? Math.max(1, Math.min(90, Number(body.durationDays || 7)))
        : null;
    const requestedPerms = Array.isArray(body.requestedPermissions)
      ? body.requestedPermissions.map((p: any) => String(p).trim()).filter(Boolean)
      : [];
    const targetEmployeeId = body.targetEmployeeId ? String(body.targetEmployeeId).trim() : null;
    const targetUserId = body.targetUserId ? String(body.targetUserId).trim() : auth.user.userId;

    const reqId = `acr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const cenId = `car_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

    const ins = await query(
      `INSERT INTO access_requests (
         id, company_id, request_type, requester_user_id, requester_name,
         target_employee_id, target_user_id, proposed_role_id,
         requested_permissions_json, requested_scopes_json, department_id,
         duration_days, justification, status, central_approval_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,'Pending',$14)
       RETURNING *`,
      [
        reqId,
        String(body.companyId || "primary"),
        requestType,
        auth.user.userId,
        auth.user.name,
        targetEmployeeId,
        targetUserId,
        body.proposedRoleId ? String(body.proposedRoleId).trim() : null,
        JSON.stringify(requestedPerms),
        JSON.stringify(body.requestedScopes || {}),
        body.departmentId ? String(body.departmentId).trim() : null,
        durationDays,
        String(body.justification || "").slice(0, 800),
        cenId,
      ]
    );

    if (targetEmployeeId && requestType === "onboarding_activation") {
      await query(
        `UPDATE employee_profiles SET erp_access_status = 'Pending Admin Approval', has_erp_login = true, proposed_role_id = COALESCE($1, proposed_role_id) WHERE id = $2`,
        [body.proposedRoleId || null, targetEmployeeId]
      ).catch(() => {});
    }

    await query(
      `INSERT INTO central_approval_requests (
         id, company_id, approval_kind, entity_type, entity_id, entity_ref, title,
         department_id, requested_by_user_id, requested_by_name, amount, status, remarks
       ) VALUES ($1,$2,'access_request','access_request',$3,$4,$5,$6,$7,$8,0,'Pending',$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        cenId,
        String(body.companyId || "primary"),
        reqId,
        reqId,
        `${requestType.replace(/_/g, " ").toUpperCase()} · ${body.justification ? String(body.justification).slice(0, 80) : reqId}`,
        body.departmentId ? String(body.departmentId).trim() : null,
        auth.user.userId,
        auth.user.name,
        String(body.justification || "Governance approval required").slice(0, 500),
      ]
    ).catch(() => {});

    await createCentralNotification({
      targetRole: "ADMIN",
      title: `Access Governance Request (${requestType.replace(/_/g, " ")})`,
      message: `${auth.user.name} submitted an access request for Administrator review.`,
      module: "security",
      category: "approval",
      recordRef: reqId,
      linkView: "approvals",
      createdByUserId: auth.user.userId,
    }).catch(() => {});

    await logAudit(
      auth.user.userId,
      "ACCESS_REQUEST_CREATED",
      { id: reqId, requestType, targetEmployeeId, targetUserId },
      { actorName: auth.user.name, module: "security", recordRef: reqId, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, request: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "manager_recommend") {
    const id = String(body.id || "").trim();
    const rec = String(body.recommendation || "").trim();
    if (!id || !["Recommended", "Not Recommended"].includes(rec)) {
      return NextResponse.json({ error: "id and valid recommendation (Recommended|Not Recommended) required." }, { status: 400 });
    }
    const upd = await query(
      `UPDATE access_requests
       SET manager_recommendation = $1, manager_recommended_by = $2, manager_note = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND status = 'Pending' RETURNING *`,
      [rec, auth.user.userId, String(body.note || "").slice(0, 500), id]
    );
    if (!upd || upd.rows.length === 0) {
      return NextResponse.json({ error: "Pending request not found." }, { status: 404 });
    }
    return NextResponse.json({ success: true, request: upd.rows[0] });
  }

  if (action === "admin_decide") {
    // STRICT SECURITY SEPARATION: HR CANNOT activate ERP users or self-approve elevated access!
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only Canonical Administrator can approve/activate access or ERP accounts.", code: "ADMIN_REQUIRED" },
        { status: 403 }
      );
    }
    const id = String(body.id || "").trim();
    const decision = String(body.decision || "").trim().toLowerCase();
    if (!id || !["approve", "reject"].includes(decision)) {
      return NextResponse.json({ error: "id and decision (approve|reject) required." }, { status: 400 });
    }

    const reqRes = await query(`SELECT * FROM access_requests WHERE id = $1 AND status = 'Pending' LIMIT 1`, [id]);
    const reqRow = reqRes?.rows?.[0];
    if (!reqRow) {
      return NextResponse.json({ error: "Pending access request not found." }, { status: 404 });
    }

    if (decision === "reject") {
      await query(
        `UPDATE access_requests SET status = 'Rejected', decided_by_user_id = $1, decided_by_name = $2, decided_at = CURRENT_TIMESTAMP, decision_note = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
        [auth.user.userId, auth.user.name, String(body.note || "").slice(0, 500), id]
      );
      if (reqRow.central_approval_id) {
        await query(
          `UPDATE central_approval_requests SET status = 'Rejected', decided_by_user_id = $1, decided_by_name = $2, decided_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [auth.user.userId, auth.user.name, reqRow.central_approval_id]
        ).catch(() => {});
      }
      if (reqRow.target_employee_id && reqRow.request_type === "onboarding_activation") {
        await query(
          `UPDATE employee_profiles SET erp_access_status = 'Rejected' WHERE id = $1 AND user_id IS NULL`,
          [reqRow.target_employee_id]
        ).catch(() => {});
      }
      await logAudit(auth.user.userId, "ACCESS_REQUEST_REJECTED", { id, requestType: reqRow.request_type }, { actorName: auth.user.name, module: "security", recordRef: id, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, status: "Rejected" });
    }

    // Approve transition
    let expiresAt: string | null = null;
    if (reqRow.request_type === "temporary_access") {
      const days = Math.max(1, Math.min(90, Number(body.durationDays || reqRow.duration_days || 7)));
      expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    }

    let createdUserId: string | null = reqRow.target_user_id || null;
    if (reqRow.request_type === "onboarding_activation" && reqRow.target_employee_id) {
      const epRes = await query(`SELECT * FROM employee_profiles WHERE id = $1 LIMIT 1`, [reqRow.target_employee_id]);
      const ep = epRes?.rows?.[0];
      if (!ep) return NextResponse.json({ error: "Target employee profile not found." }, { status: 404 });

      const roleId = String(body.roleId || reqRow.proposed_role_id || ep.proposed_role_id || "role_staff");
      const rRes = await query(`SELECT id, slug, name FROM roles WHERE id = $1 LIMIT 1`, [roleId]).catch(() => null);
      const roleRow = rRes?.rows?.[0];
      const canonicalRole = normalizeRole(roleRow?.slug || roleRow?.name || ep.role || "Staff");

      if (!ep.user_id) {
        const email = String(body.email || ep.work_email || ep.email || "").trim().toLowerCase();
        if (!email || !email.includes("@")) {
          return NextResponse.json({ error: "Valid work email is required to provision ERP login." }, { status: 400 });
        }
        const newUserId = `usr_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
        const tempPass = crypto.randomBytes(14).toString("base64url") + "!A1";
        const nowIso = new Date().toISOString();
        const expIso = new Date(Date.now() + DEFAULT_PASSWORD_EXPIRY_DAYS * 86400000).toISOString();
        await query(
          `INSERT INTO users (
             id, email, name, role, role_id, department_id, designation_id, reporting_manager_id,
             password, status, approval_status, approved_by, approved_at, created_by,
             password_changed_at, password_expires_at, must_change_password, onboarding_required, onboarding_status, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active','Approved',$10,NOW(),$10,$11,$12,true,true,'Onboarding Pending',$13)`,
          [
            newUserId,
            email,
            ep.full_name,
            canonicalRole,
            roleId,
            ep.department_id || reqRow.department_id || null,
            ep.designation_id || null,
            ep.reporting_manager_id || null,
            hashPassword(tempPass),
            auth.user.email,
            nowIso,
            expIso,
            nowIso.slice(0, 10),
          ]
        );
        createdUserId = newUserId;
        await query(
          `UPDATE employee_profiles SET user_id = $1, email = $2, has_erp_login = true, erp_access_status = 'Active', updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [newUserId, email, ep.id]
        );
      } else {
        await query(
          `UPDATE users SET status = 'active', approval_status = 'Approved', approved_by = $1, approved_at = NOW(), role_id = COALESCE($2, role_id), role = $3, updated_at = NOW() WHERE id = $4`,
          [auth.user.email, roleId, canonicalRole, ep.user_id]
        );
        await query(
          `UPDATE employee_profiles SET has_erp_login = true, erp_access_status = 'Active', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [ep.id]
        );
      }
      await syncOrgHierarchyGroups().catch(() => {});
    } else if (reqRow.request_type === "role_change" && reqRow.target_user_id && reqRow.proposed_role_id) {
      const rRes = await query(`SELECT id, slug, name FROM roles WHERE id = $1 LIMIT 1`, [reqRow.proposed_role_id]).catch(() => null);
      const roleRow = rRes?.rows?.[0];
      const canonicalRole = normalizeRole(roleRow?.slug || roleRow?.name || "Staff");
      await query(
        `UPDATE users SET role_id = $1, role = $2, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $3`,
        [reqRow.proposed_role_id, canonicalRole, reqRow.target_user_id]
      );
      await syncOrgHierarchyGroups().catch(() => {});
    }

    await query(
      `UPDATE access_requests
       SET status = 'Approved', target_user_id = COALESCE($1, target_user_id), expires_at = COALESCE($2::timestamptz, expires_at),
           decided_by_user_id = $3, decided_by_name = $4, decided_at = CURRENT_TIMESTAMP, decision_note = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [createdUserId, expiresAt, auth.user.userId, auth.user.name, String(body.note || "").slice(0, 500), id]
    );
    if (reqRow.central_approval_id) {
      await query(
        `UPDATE central_approval_requests SET status = 'Approved', decided_by_user_id = $1, decided_by_name = $2, decided_at = CURRENT_TIMESTAMP WHERE id = $3`,
        [auth.user.userId, auth.user.name, reqRow.central_approval_id]
      ).catch(() => {});
    }

    await logAudit(
      auth.user.userId,
      "ACCESS_REQUEST_APPROVED",
      { id, requestType: reqRow.request_type, targetUserId: createdUserId, expiresAt },
      { actorName: auth.user.name, module: "security", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, status: "Approved", userId: createdUserId, expiresAt });
  }

  return NextResponse.json({ error: "Unsupported access request action." }, { status: 400 });
}
