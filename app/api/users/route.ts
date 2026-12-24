import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import {
  DEFAULT_PASSWORD_EXPIRY_DAYS,
  authenticateRequest,
  hashPassword,
  logAudit,
  revokeAllUserSessions,
  validatePasswordStrength,
} from "@/lib/auth";
import { DEFAULT_STAFF_PERMISSIONS, getDefaultPermissionsForRole, isSystemRoleSlug, normalizeRole } from "@/lib/permissions";
import { generateNextEmployeeId } from "@/lib/employee-id";
import { withTransaction } from "@/lib/db-integrity";
import { revokeAllUserPasskeys, isPrivilegedAccount } from "@/lib/webauthn";
import { syncOrgHierarchyGroups } from "@/lib/org-connect-sync";
import { ensureEmployeeDefaultMailboxMapping } from "@/lib/mail-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "DATABASE_UNAVAILABLE: Persistent PostgreSQL database is not configured or unreachable.", code: "DATABASE_UNAVAILABLE" },
      { status: 503 }
    );
  }

  try {
    await initDb();
    const res = await query(
      `SELECT u.id, u.email, u.name, u.role, u.role_id, u.department_id, u.designation_id,
              u.reporting_manager_id, u.record_scopes, u.confidential_fields, u.offboarded_at,
              u.status, u.permissions,
              u.approval_status, u.approved_by, u.approved_at, u.created_by,
              u.mfa_enabled, u.passkey_first_enabled,
              COALESCE(u.onboarding_required, false) AS onboarding_required,
              COALESCE(u.onboarding_status, 'Legacy_Exempt') AS onboarding_status,
              u.onboarding_started_at, u.onboarding_completed_at,
              u.onboarding_password_set_at, u.onboarding_recovery_acked_at,
              COALESCE(u.onboarding_device_pending, false) AS onboarding_device_pending,
              u.password_changed_at, u.password_expires_at, u.must_change_password,
              u.password_policy_days, u.last_login_at, u.created_at,
              r.name AS role_name, r.slug AS role_slug,
              d.name AS department_name, ds.name AS designation_name,
              ep.employee_id,
              la.locked_until,
              EXISTS (SELECT 1 FROM user_passkeys up WHERE up.user_id = u.id AND up.revoked_at IS NULL AND up.is_primary = true AND up.verified_at IS NOT NULL) AS primary_passkey_verified,
              EXISTS (SELECT 1 FROM user_passkeys up WHERE up.user_id = u.id AND up.revoked_at IS NULL AND up.is_backup = true AND up.verified_at IS NOT NULL) AS backup_passkey_verified,
              inv.id AS latest_invite_id,
              inv.status AS latest_invite_status,
              inv.expires_at AS latest_invite_expires_at,
              inv.delivery_status AS latest_invite_delivery_status,
              inv.delivery_attempts AS latest_invite_attempts,
              inv.sender_email AS latest_invite_sender_email,
              inv.last_sent_at AS latest_invite_last_sent_at,
              inv.last_delivery_error AS latest_invite_error
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       LEFT JOIN departments d ON u.department_id = d.id
       LEFT JOIN designations ds ON u.designation_id = ds.id
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id
       LEFT JOIN login_attempts la ON LOWER(u.email) = la.key
       LEFT JOIN LATERAL (
         SELECT id, status, expires_at, delivery_status, delivery_attempts, sender_email, last_sent_at, last_delivery_error
         FROM user_invitations ui
         WHERE ui.user_id = u.id
         ORDER BY ui.created_at DESC
         LIMIT 1
       ) inv ON true
       ORDER BY u.created_at ASC`
    ).catch(() =>
      query(
        `SELECT u.id, u.email, u.name, u.role, u.role_id, u.department_id, u.designation_id,
                u.reporting_manager_id, u.record_scopes, u.confidential_fields, u.offboarded_at,
                u.status, u.permissions,
                u.approval_status, u.approved_by, u.approved_at, u.created_by,
                u.mfa_enabled,
                u.password_changed_at, u.password_expires_at, u.must_change_password,
                u.password_policy_days, u.last_login_at, u.created_at,
                r.name AS role_name, r.slug AS role_slug,
                d.name AS department_name, ds.name AS designation_name,
                la.locked_until
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         LEFT JOIN departments d ON u.department_id = d.id
         LEFT JOIN designations ds ON u.designation_id = ds.id
         LEFT JOIN login_attempts la ON LOWER(u.email) = la.key
         ORDER BY u.created_at ASC`
      )
    );

    if (!res) {
      return NextResponse.json(
        { error: "DATABASE_UNAVAILABLE: Failed to read users from database.", code: "DATABASE_UNAVAILABLE" },
        { status: 503 }
      );
    }

    const sanitized = res.rows.map((r: any) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      role: normalizeRole(r.role),
      roleId: r.role_id || null,
      roleName: r.role_name || normalizeRole(r.role),
      roleSlug: r.role_slug || normalizeRole(r.role),
      departmentId: r.department_id || null,
      departmentName: r.department_name || null,
      designationId: r.designation_id || null,
      designationName: r.designation_name || null,
      employee_id: r.employee_id || null,
      reportingManagerId: r.reporting_manager_id || null,
      recordScopes: r.record_scopes || {},
      confidentialFields: r.confidential_fields || {},
      offboardedAt: r.offboarded_at || null,
      status: r.status || "active",
      approval_status: r.approval_status || "Pending Approval",
      approved_by: r.approved_by || null,
      approved_at: r.approved_at || null,
      created_by: r.created_by || null,
      mfa_enabled: Boolean(r.mfa_enabled),
      passkey_first_enabled: Boolean(r.passkey_first_enabled),
      onboarding_required: Boolean(r.onboarding_required),
      onboarding_status: r.onboarding_status || "Legacy_Exempt",
      onboarding_started_at: r.onboarding_started_at || null,
      onboarding_completed_at: r.onboarding_completed_at || null,
      onboarding_password_set: !r.must_change_password && Boolean(r.onboarding_password_set_at || r.password_changed_at),
      onboarding_recovery_acked: Boolean(r.onboarding_recovery_acked_at),
      onboarding_device_pending: Boolean(r.onboarding_device_pending),
      primary_passkey_verified: Boolean(r.primary_passkey_verified),
      backup_passkey_verified: Boolean(r.backup_passkey_verified),
      latest_invitation: r.latest_invite_id
        ? {
            id: r.latest_invite_id,
            status:
              r.latest_invite_status === "pending" &&
              r.latest_invite_expires_at &&
              new Date(r.latest_invite_expires_at).getTime() <= Date.now()
                ? "expired"
                : r.latest_invite_status,
            expiresAt: r.latest_invite_expires_at,
            deliveryStatus: r.latest_invite_delivery_status,
            deliveryAttempts: Number(r.latest_invite_attempts || 0),
            senderEmail: r.latest_invite_sender_email || null,
            lastSentAt: r.latest_invite_last_sent_at || null,
            lastDeliveryError: r.latest_invite_error || null,
          }
        : null,
      permissions: Array.isArray(r.permissions) ? r.permissions : undefined,
      password_changed_at: r.password_changed_at,
      password_expires_at: r.password_expires_at,
      must_change_password: Boolean(r.must_change_password),
      password_policy_days: Number(r.password_policy_days || DEFAULT_PASSWORD_EXPIRY_DAYS),
      last_login_at: r.last_login_at,
      locked_until: r.locked_until && Number(r.locked_until) > Date.now() ? Number(r.locked_until) : null,
      created_at: r.created_at,
    }));
    return NextResponse.json(sanitized);
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const admin = auth.user;

  try {
    const body = await req.json();
    const { name, email, password, role, permissions, mustChangePassword } = body;

    if (!name || !email || !password) {
      return NextResponse.json({ error: "Name, email and password are required" }, { status: 400 });
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return NextResponse.json({ error: strength.error }, { status: 400 });
    }

    await initDb();
    const id = "usr_" + Date.now();
    const hashedPassword = hashPassword(password);
    const canonicalRole = normalizeRole(role);
    const assignedPermissions =
      canonicalRole === "Admin"
        ? null
        : Array.isArray(permissions)
        ? permissions
        : body.roleId
        ? null
        : getDefaultPermissionsForRole(canonicalRole);
    const createdAt = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + DEFAULT_PASSWORD_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const requestedRoleId = body.roleId ? String(body.roleId).trim() : `role_${canonicalRole.toLowerCase()}`;
    const res = await query(
      `INSERT INTO users (id, email, name, role, role_id, department_id, designation_id, reporting_manager_id, password, status, approval_status, created_by, permissions, password_changed_at, password_expires_at, must_change_password, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'inactive', 'Pending Approval', $10, $11, $12, $13, true, $14)
       RETURNING id, email, name, role, role_id, status, approval_status, created_by, permissions, password_changed_at, password_expires_at, must_change_password, created_at`,
      [
        id,
        email.toLowerCase().trim(),
        name.trim(),
        canonicalRole,
        requestedRoleId,
        body.departmentId ? String(body.departmentId).trim() : null,
        body.designationId ? String(body.designationId).trim() : null,
        body.reportingManagerId ? String(body.reportingManagerId).trim() : null,
        hashedPassword,
        admin.email,
        assignedPermissions ? JSON.stringify(assignedPermissions) : null,
        nowIso,
        expiresIso,
        createdAt,
      ]
    );

    await logAudit(
      admin.userId,
      "USER_CREATED_PENDING_APPROVAL",
      { targetEmail: email.toLowerCase().trim(), role: canonicalRole },
      { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
    );

    let employeeId: string | null = null;
    if (canonicalRole !== "Admin" || body.createEmployeeProfile === true) {
      try {
        const epCheck = await query(
          `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='employee_profiles'`,
          []
        );
        if (epCheck && epCheck.rows.length > 0) {
          const gen = await generateNextEmployeeId(body.joiningDate || body.joining_date || null);
          employeeId = gen.employeeId;
          await query(
            `INSERT INTO employee_profiles (id, user_id, employee_id, full_name, email, mobile, designation, department, role, joining_date, employment_status, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Active',$11)
             ON CONFLICT (user_id) DO NOTHING`,
            [
              `emp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              id,
              employeeId,
              name.trim(),
              email.toLowerCase().trim(),
              body.mobile ? String(body.mobile).trim() : null,
              body.designation ? String(body.designation).trim() : null,
              body.department ? String(body.department).trim() : null,
              canonicalRole.toUpperCase(),
              gen.joiningDate,
              admin.email,
            ]
          );
        }
      } catch (e) {
        console.warn("Could not auto-create employee profile:", e);
      }
    }

    const mailboxMapping = await ensureEmployeeDefaultMailboxMapping({
      userId: id,
      email: email.toLowerCase().trim(),
      grantedBy: admin.email,
    }).catch(() => ({ mapped: false }));

    if (res && res.rows.length > 0) {
      return NextResponse.json({ ...res.rows[0], employee_id: employeeId, mailboxMapping });
    }
    return NextResponse.json({ id, email, name, role: canonicalRole, status: "active", created_at: createdAt, mailboxMapping });
  } catch (err: any) {
    if (err?.code === "23505") {
      return NextResponse.json({ error: "A user with this email already exists" }, { status: 409 });
    }
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const admin = auth.user;

  try {
    const body = await req.json();
    const {
      id,
      role,
      roleId,
      departmentId,
      designationId,
      reportingManagerId,
      recordScopes,
      confidentialFields,
      offboard,
      offboardReason,
      status,
      approvalAction,
      suspensionReason,
      password,
      permissions,
      forcePasswordChange,
      unlockAccount,
      revokeSessions,
    } = body;

    if (!id) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    await initDb();

    // Concurrent Last-Administrator Protection inside serialized transaction
    const isDisablingAdmin =
      status === "inactive" ||
      status === "suspended" ||
      offboard === true ||
      ["reject", "revoke", "suspend"].includes(String(approvalAction || "")) ||
      (role && normalizeRole(role) !== "Admin") ||
      (roleId && roleId !== "role_admin");

    const target = await withTransaction(async (client) => {
      const tRes = await client.query(
        `SELECT u.id, u.email, u.role, u.role_id, u.permissions, u.status, u.approval_status,
                r.slug AS role_slug, r.permissions AS role_permissions
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.id = $1 FOR UPDATE OF u`,
        [id]
      );
      if (tRes.rows.length === 0) {
        return null;
      }
      const t = tRes.rows[0];
      if (normalizeRole(t.role) === "Admin" && isDisablingAdmin) {
        const adminsRes = await client.query(
          `SELECT id FROM users WHERE LOWER(role) = 'admin' AND status = 'active' FOR UPDATE`
        );
        const remainingAdmins = adminsRes.rows.filter((a: any) => a.id !== id);
        if (remainingAdmins.length === 0) {
          throw new Error("LAST_ADMIN_PROTECTED");
        }
      }
      return t;
    });

    const wasPrivileged = target
      ? isPrivilegedAccount({
          role: target.role,
          roleSlug: target.role_slug,
          permissions: target.permissions,
          rolePermissions: target.role_permissions,
        })
      : false;

    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (password) {
      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        return NextResponse.json({ error: strength.error }, { status: 400 });
      }
      const hashedPassword = hashPassword(password);
      const expiresIso = new Date(Date.now() + DEFAULT_PASSWORD_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
      await query(
        `UPDATE users SET password = $1, password_changed_at = NOW(), password_expires_at = $2, must_change_password = true, updated_at = NOW() WHERE id = $3`,
        [hashedPassword, expiresIso, id]
      );
      await revokeAllUserSessions(id);
      await logAudit(
        admin.userId,
        "ADMIN_PASSWORD_RESET",
        { targetEmail: target.email },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (forcePasswordChange === true) {
      await query(`UPDATE users SET must_change_password = true, updated_at = NOW() WHERE id = $1`, [id]);
      await revokeAllUserSessions(id);
      await logAudit(
        admin.userId,
        "FORCE_PASSWORD_CHANGE",
        { targetEmail: target.email },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (roleId) {
      const rRes = await query(`SELECT id, slug, permissions, is_active FROM roles WHERE id = $1 LIMIT 1`, [String(roleId)]);
      const roleRow = rRes?.rows[0];
      if (!roleRow || roleRow.is_active === false) {
        return NextResponse.json({ error: "Selected role does not exist or is inactive." }, { status: 400 });
      }
      const nextCanonical = isSystemRoleSlug(roleRow.slug) ? normalizeRole(roleRow.slug) : "Staff";
      const willBePrivileged = isPrivilegedAccount({
        role: nextCanonical,
        roleSlug: roleRow.slug,
        rolePermissions: roleRow.permissions,
      });
      await query(
        `UPDATE users SET role_id = $1, role = $2, permissions = NULL, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $3`,
        [roleRow.id, nextCanonical, id]
      );
      if (wasPrivileged && !willBePrivileged) {
        await revokeAllUserPasskeys(id, admin.email, "Role downgraded from privileged access");
      }
      await revokeAllUserSessions(id);
      await logAudit(
        admin.userId,
        "ROLE_ASSIGNED",
        { targetEmail: target.email, roleId: roleRow.id, roleSlug: roleRow.slug },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    } else if (role) {
      const canonicalRole = normalizeRole(role);
      const mappedRoleId = `role_${canonicalRole.toLowerCase()}`;
      const willBePrivileged = isPrivilegedAccount({ role: canonicalRole, roleSlug: canonicalRole.toLowerCase() });
      await query(
        `UPDATE users SET role = $1, role_id = $2, permissions = NULL, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $3`,
        [canonicalRole, mappedRoleId, id]
      );
      if (wasPrivileged && !willBePrivileged) {
        await revokeAllUserPasskeys(id, admin.email, "Role downgraded from privileged access");
      }
      await revokeAllUserSessions(id);
      await logAudit(
        admin.userId,
        "ROLE_CHANGED",
        { targetEmail: target.email, newRole: canonicalRole },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (reportingManagerId !== undefined) {
      const mgrId = reportingManagerId ? String(reportingManagerId).trim() : null;
      if (mgrId === id) {
        return NextResponse.json({ error: "An employee cannot report to themselves." }, { status: 400 });
      }
      if (mgrId) {
        let cursor: string | null = mgrId;
        const visited = new Set<string>([id]);
        for (let hop = 0; hop < 15 && cursor; hop++) {
          if (visited.has(cursor)) {
            return NextResponse.json({ error: "Circular reporting hierarchy is not allowed." }, { status: 400 });
          }
          visited.add(cursor);
          const mRes = await query(`SELECT reporting_manager_id FROM users WHERE id = $1 LIMIT 1`, [cursor]);
          cursor = mRes?.rows[0]?.reporting_manager_id || null;
        }
      }
      await query(`UPDATE users SET reporting_manager_id = $1, updated_at = NOW() WHERE id = $2`, [mgrId, id]);
      await query(`UPDATE employee_profiles SET reporting_manager_id = $1 WHERE user_id = $2`, [mgrId, id]).catch(() => null);
    }

    if (departmentId !== undefined) {
      const deptVal = departmentId ? String(departmentId).trim() : null;
      await query(`UPDATE users SET department_id = $1, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $2`, [deptVal, id]);
      await query(`UPDATE employee_profiles SET department_id = $1 WHERE user_id = $2`, [deptVal, id]).catch(() => null);
    }

    if (designationId !== undefined) {
      const desigVal = designationId ? String(designationId).trim() : null;
      await query(`UPDATE users SET designation_id = $1, updated_at = NOW() WHERE id = $2`, [desigVal, id]);
      await query(`UPDATE employee_profiles SET designation_id = $1 WHERE user_id = $2`, [desigVal, id]).catch(() => null);
    }

    if (recordScopes && typeof recordScopes === "object") {
      await query(`UPDATE users SET record_scopes = $1::jsonb, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $2`, [
        JSON.stringify(recordScopes),
        id,
      ]);
    }

    if (confidentialFields && typeof confidentialFields === "object") {
      await query(`UPDATE users SET confidential_fields = $1::jsonb, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $2`, [
        JSON.stringify(confidentialFields),
        id,
      ]);
    }

    if (offboard === true) {
      const reason = String(offboardReason || "Offboarded by Administrator").trim();
      await query(
        `UPDATE users SET status = 'inactive', approval_status = 'Revoked', offboarded_at = NOW(), offboarded_by = $1, offboard_reason = $2, updated_at = NOW() WHERE id = $3`,
        [admin.email, reason, id]
      );
      await query(`UPDATE trusted_devices SET is_active = false WHERE user_id = $1`, [id]).catch(() => null);
      await query(
        `UPDATE user_device_credentials SET revoked_at = NOW(), revoked_by = $1 WHERE user_id = $2 AND revoked_at IS NULL`,
        [admin.email, id]
      ).catch(() => null);
      await revokeAllUserPasskeys(id, admin.email, reason);
      await revokeAllUserSessions(id);
      await query(
        `UPDATE delegated_authorities SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE (delegator_user_id = $2 OR delegate_user_id = $2) AND status = 'Active'`,
        [admin.email, id]
      ).catch(() => null);
      await query(
        `UPDATE access_requests SET status = 'Revoked', expires_at = NOW(), updated_at = CURRENT_TIMESTAMP
         WHERE target_user_id = $1 AND status IN ('Pending', 'Approved')`,
        [id]
      ).catch(() => null);
      await query(
        `UPDATE employee_profiles SET erp_access_status = 'Revoked', employment_status = 'Exited', exit_date = COALESCE(exit_date, CURRENT_DATE), exit_reason = COALESCE(NULLIF(exit_reason,''), $1) WHERE user_id = $2`,
        [reason, id]
      ).catch(() => null);
      await logAudit(admin.userId, "EMPLOYEE_OFFBOARDED", { targetEmail: target.email, reason }, { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" });
    }

    if (Array.isArray(permissions)) {
      const willBePrivileged = isPrivilegedAccount({
        role: target.role,
        roleSlug: target.role_slug,
        permissions,
      });
      await query(`UPDATE users SET permissions = $1, permission_version = COALESCE(permission_version, 1) + 1, updated_at = NOW() WHERE id = $2`, [
        JSON.stringify(permissions),
        id,
      ]);
      if (wasPrivileged && !willBePrivileged) {
        await revokeAllUserPasskeys(id, admin.email, "Permissions downgraded from privileged access");
        await revokeAllUserSessions(id);
      }
      await logAudit(
        admin.userId,
        "PERMISSIONS_UPDATED",
        { targetEmail: target.email, permissionCount: permissions.length },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (status) {
      await query(`UPDATE users SET status = $1, last_modified_by = $2, updated_at = NOW() WHERE id = $3`, [
        status,
        admin.email,
        id,
      ]);
      if (status !== "active") {
        await revokeAllUserPasskeys(id, admin.email, `User status set to ${status}`);
        await revokeAllUserSessions(id);
      }
      await logAudit(
        admin.userId,
        status === "active" ? "USER_ACTIVATED" : "USER_DEACTIVATED",
        { targetEmail: target.email, status },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (approvalAction) {
      const act = String(approvalAction);
      if (act === "approve") {
        await query(
          `UPDATE users SET approval_status = 'Approved', status = 'active', approved_by = $1, approved_at = NOW(), last_modified_by = $1, updated_at = NOW() WHERE id = $2`,
          [admin.email, id]
        );
        await logAudit(admin.userId, "USER_APPROVED", { targetEmail: target.email }, { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" });
      } else if (act === "reject") {
        await query(
          `UPDATE users SET approval_status = 'Rejected', status = 'inactive', rejected_by = $1, rejected_at = NOW(), last_modified_by = $1, updated_at = NOW() WHERE id = $2`,
          [admin.email, id]
        );
        await revokeAllUserPasskeys(id, admin.email, "User registration rejected");
        await revokeAllUserSessions(id);
        await logAudit(admin.userId, "USER_REJECTED", { targetEmail: target.email }, { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" });
      } else if (act === "revoke") {
        await query(
          `UPDATE users SET approval_status = 'Revoked', status = 'inactive', last_modified_by = $1, updated_at = NOW() WHERE id = $2`,
          [admin.email, id]
        );
        await revokeAllUserPasskeys(id, admin.email, "User access revoked by administrator");
        await revokeAllUserSessions(id);
        await logAudit(admin.userId, "USER_ACCESS_REVOKED", { targetEmail: target.email }, { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" });
      } else if (act === "suspend") {
        await query(
          `UPDATE users SET status = 'suspended', suspended_by = $1, suspension_reason = $2, last_modified_by = $1, updated_at = NOW() WHERE id = $3`,
          [admin.email, String(suspensionReason || "Suspended by Administrator"), id]
        );
        await revokeAllUserPasskeys(id, admin.email, String(suspensionReason || "Suspended by Administrator"));
        await revokeAllUserSessions(id);
        await logAudit(admin.userId, "USER_SUSPENDED", { targetEmail: target.email, reason: suspensionReason || "" }, { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" });
      }
    }

    if (unlockAccount === true) {
      await query(`DELETE FROM login_attempts WHERE key = $1`, [target.email.toLowerCase()]);
      await logAudit(
        admin.userId,
        "ACCOUNT_UNLOCKED",
        { targetEmail: target.email },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (revokeSessions === true) {
      await revokeAllUserSessions(id);
      await logAudit(
        admin.userId,
        "SESSIONS_REVOKED",
        { targetEmail: target.email },
        { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
      );
    }

    if (
      departmentId !== undefined ||
      role !== undefined ||
      roleId !== undefined ||
      status !== undefined ||
      approvalAction !== undefined ||
      offboard === true
    ) {
      await syncOrgHierarchyGroups().catch(() => {});
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err?.message === "LAST_ADMIN_PROTECTED") {
      return NextResponse.json(
        { error: "Cannot demote or deactivate the last active Administrator account." },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Failed to update user" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "users.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const admin = auth.user;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "User ID required" }, { status: 400 });
    }
    if (id === admin.userId) {
      return NextResponse.json({ error: "Cannot delete your own administrator account" }, { status: 400 });
    }

    await initDb();
    const targetRes = await query(`SELECT id, email, role FROM users WHERE id = $1`, [id]);
    if (targetRes && targetRes.rows.length > 0 && normalizeRole(targetRes.rows[0].role) === "Admin") {
      const adminCountRes = await query(`SELECT COUNT(*) AS cnt FROM users WHERE LOWER(role) = 'admin' AND status = 'active'`);
      if (Number(adminCountRes?.rows[0]?.cnt || 0) <= 1) {
        return NextResponse.json({ error: "Cannot delete the last active Administrator account." }, { status: 400 });
      }
    }

    await revokeAllUserSessions(id);
    await query(`DELETE FROM users WHERE id = $1`, [id]);
    await logAudit(
      admin.userId,
      "USER_DELETED",
      { targetId: id },
      { actorName: admin.name, module: "users", recordRef: id, outcome: "SUCCESS" }
    );
    await syncOrgHierarchyGroups().catch(() => {});

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to delete user" }, { status: 500 });
  }
}
