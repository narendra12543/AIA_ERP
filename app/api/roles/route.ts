import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit, revokeAllUserSessions, verifyStepUpAuthorization, verifyStepUpPassword } from "@/lib/auth";
import {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
  PermissionKey,
  isSystemRoleSlug,
  validateWorkspaceLabelInput,
} from "@/lib/permissions";
import { ORGANIZATION_ROLE_TEMPLATES } from "@/lib/role-templates";
import { withTransaction } from "@/lib/db-integrity";

export const dynamic = "force-dynamic";

const PRIVILEGED_PERMS = new Set<string>([
  "users.manage",
  "permissions.manage",
  "security.manage",
  "banking.manage",
  "company.manage",
  "mail.manage_accounts",
  "database.import",
  "database.export",
]);

function hasPrivilegedPerm(perms: string[]): boolean {
  return perms.some((p) => PRIVILEGED_PERMS.has(p));
}

function sanitizePermissions(raw: unknown): PermissionKey[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(ALL_PERMISSIONS);
  return Array.from(new Set(raw.map((x) => String(x)).filter((k) => allowed.has(k)))) as PermissionKey[];
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canManage =
    auth.user.role === "Admin" ||
    auth.user.permissions.includes("permissions.manage") ||
    auth.user.permissions.includes("users.manage");
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const rolesRes = await query(
      `SELECT r.*,
              COALESCE(uc.cnt, 0)::int AS assigned_users_count
       FROM roles r
       LEFT JOIN (
         SELECT role_id, COUNT(*) AS cnt FROM users WHERE role_id IS NOT NULL GROUP BY role_id
       ) uc ON uc.role_id = r.id
       ORDER BY r.is_system DESC, r.name ASC`,
      []
    );
    const auditRes = await query(
      `SELECT * FROM role_audit_logs ORDER BY created_at DESC LIMIT 50`,
      []
    ).catch(() => ({ rows: [] }));

    return NextResponse.json({
      roles: rolesRes?.rows || [],
      auditLogs: auditRes?.rows || [],
      permissionGroups: PERMISSION_GROUPS,
      roleTemplates: ORGANIZATION_ROLE_TEMPLATES,
    });
  } catch (err: any) {
    console.error("Failed to fetch roles:", err);
    return NextResponse.json({ error: "Failed to load roles." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "permissions.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const body = await req.json();
    const name = String(body.name || "").trim();
    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Role name (min 2 chars) is required." }, { status: 400 });
    }

    const rawSlug = String(body.slug || name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!rawSlug || isSystemRoleSlug(rawSlug)) {
      return NextResponse.json(
        { error: "Invalid or reserved system role identifier." },
        { status: 400 }
      );
    }

    const templateCode = body.templateCode ? String(body.templateCode).trim() : null;
    const matchedTemplate = templateCode
      ? ORGANIZATION_ROLE_TEMPLATES.find((t) => t.code === templateCode)
      : null;
    if (templateCode && !matchedTemplate) {
      return NextResponse.json({ error: "Unknown role template." }, { status: 400 });
    }

    let workspaceLabel: string | null = null;
    const rawLabelInput = body.workspace_label ?? matchedTemplate?.workspaceLabel ?? "";
    if (rawLabelInput) {
      const checkedLabel = validateWorkspaceLabelInput(String(rawLabelInput));
      if (!checkedLabel.valid) {
        return NextResponse.json({ error: checkedLabel.error || "Invalid workspace label." }, { status: 400 });
      }
      workspaceLabel = checkedLabel.label;
    }

    let permissions =
      Array.isArray(body.permissions)
        ? sanitizePermissions(body.permissions)
        : matchedTemplate
        ? sanitizePermissions(matchedTemplate.permissions)
        : [];
    let recordScopes =
      body.record_scopes && typeof body.record_scopes === "object"
        ? body.record_scopes
        : matchedTemplate?.recordScopes || {};
    let confidentialFields =
      body.confidential_fields && typeof body.confidential_fields === "object"
        ? body.confidential_fields
        : matchedTemplate?.confidentialFields || {};

    if (body.cloneFromRoleId) {
      const srcRes = await query(`SELECT * FROM roles WHERE id = $1 LIMIT 1`, [String(body.cloneFromRoleId)]);
      const src = srcRes?.rows[0];
      if (!src) {
        return NextResponse.json({ error: "Source role to clone not found." }, { status: 404 });
      }
      if (String(src.slug).toLowerCase() === "admin") {
        permissions = [...ALL_PERMISSIONS];
      } else if (!Array.isArray(body.permissions)) {
        permissions = sanitizePermissions(src.permissions);
      }
      if (!body.record_scopes && src.record_scopes) recordScopes = src.record_scopes;
      if (!body.confidential_fields && src.confidential_fields) confidentialFields = src.confidential_fields;
    }

    if (hasPrivilegedPerm(permissions)) {
      const okStepUp =
        (await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"])) ||
        (await verifyStepUpPassword(auth.user.userId, body.stepUpPassword));
      if (!okStepUp) {
        return NextResponse.json(
          { error: "Step-up verification required to create a role with administrative permissions.", code: "STEP_UP_REQUIRED" },
          { status: 403 }
        );
      }
    }

    const id = `role_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const created = await withTransaction(async (client) => {
      const dup = await client.query(`SELECT id FROM roles WHERE LOWER(slug) = LOWER($1) LIMIT 1`, [rawSlug]);
      if (dup.rows.length > 0) {
        throw new Error("DUPLICATE_ROLE_SLUG");
      }

      const ins = await client.query(
        `INSERT INTO roles (
           id, slug, name, description, workspace_label, template_code, is_system, is_active, permissions, record_scopes, confidential_fields, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,false,true,$7::jsonb,$8::jsonb,$9::jsonb,$10,$10)
         RETURNING *`,
        [
          id,
          rawSlug,
          name,
          String(body.description || matchedTemplate?.description || "").trim(),
          workspaceLabel,
          matchedTemplate?.code || null,
          JSON.stringify(permissions),
          JSON.stringify(recordScopes),
          JSON.stringify(confidentialFields),
          auth.user.email,
        ]
      ).catch(() =>
        client.query(
          `INSERT INTO roles (
             id, slug, name, description, is_system, is_active, permissions, record_scopes, confidential_fields, created_by, updated_by
           ) VALUES ($1,$2,$3,$4,false,true,$5::jsonb,$6::jsonb,$7::jsonb,$8,$8)
           RETURNING *`,
          [
            id,
            rawSlug,
            name,
            String(body.description || matchedTemplate?.description || "").trim(),
            JSON.stringify(permissions),
            JSON.stringify(recordScopes),
            JSON.stringify(confidentialFields),
            auth.user.email,
          ]
        )
      );

      await client.query(
        `INSERT INTO role_audit_logs (
           id, role_id, role_slug, action, actor_user_id, actor_email,
           previous_permissions, new_permissions, previous_scopes, new_scopes, note
         ) VALUES ($1,$2,$3,$4,$5,$6,'[]'::jsonb,$7::jsonb,'{}'::jsonb,$8::jsonb,$9)`,
        [
          `ral_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          id,
          rawSlug,
          body.cloneFromRoleId ? "ROLE_CLONED" : "ROLE_CREATED",
          auth.user.userId,
          auth.user.email,
          JSON.stringify(permissions),
          JSON.stringify(recordScopes),
          String(body.note || "").trim() || `Created custom role ${name}`,
        ]
      );

      return ins.rows[0];
    });

    await logAudit(
      auth.user.userId,
      body.cloneFromRoleId ? "CUSTOM_ROLE_CLONED" : "CUSTOM_ROLE_CREATED",
      { roleId: id, slug: rawSlug, permissionCount: permissions.length },
      { actorName: auth.user.name, module: "roles", recordRef: rawSlug, outcome: "SUCCESS" }
    );

    return NextResponse.json({ success: true, role: created }, { status: 201 });
  } catch (err: any) {
    if (err?.message === "DUPLICATE_ROLE_SLUG") {
      return NextResponse.json({ error: "A role with this identifier already exists." }, { status: 409 });
    }
    console.error("Failed to create role:", err);
    return NextResponse.json({ error: "Failed to create role." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "permissions.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const body = await req.json();
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json({ error: "Role id is required." }, { status: 400 });
    }

    const existingRes = await query(`SELECT * FROM roles WHERE id = $1 LIMIT 1`, [id]);
    const existing = existingRes?.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "Role not found." }, { status: 404 });
    }

    if (String(existing.slug).toLowerCase() === "admin") {
      return NextResponse.json(
        { error: "The canonical Admin system role cannot be restricted or deactivated." },
        { status: 400 }
      );
    }

    const nextPermissions =
      body.permissions !== undefined ? sanitizePermissions(body.permissions) : sanitizePermissions(existing.permissions);
    const prevPerms = sanitizePermissions(existing.permissions);
    const newlyAddedPrivileged = nextPermissions.some(
      (p) => PRIVILEGED_PERMS.has(p) && !prevPerms.includes(p)
    );

    if (newlyAddedPrivileged) {
      const okStepUp =
        (await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"])) ||
        (await verifyStepUpPassword(auth.user.userId, body.stepUpPassword));
      if (!okStepUp) {
        return NextResponse.json(
          { error: "Step-up verification required to grant administrative permissions.", code: "STEP_UP_REQUIRED" },
          { status: 403 }
        );
      }
    }

    const nextActive = body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active;
    const nextScopes =
      body.record_scopes && typeof body.record_scopes === "object" ? body.record_scopes : existing.record_scopes || {};
    const nextConf =
      body.confidential_fields && typeof body.confidential_fields === "object"
        ? body.confidential_fields
        : existing.confidential_fields || {};

    let nextWorkspaceLabel = existing.workspace_label ?? null;
    if (body.workspace_label !== undefined) {
      const checkedLabel = validateWorkspaceLabelInput(String(body.workspace_label || ""));
      if (!checkedLabel.valid) {
        return NextResponse.json({ error: checkedLabel.error || "Invalid workspace label." }, { status: 400 });
      }
      nextWorkspaceLabel = checkedLabel.label;
    }

    const updated = await withTransaction(async (client) => {
      const upd = await client.query(
        `UPDATE roles SET
           name = COALESCE($1, name),
           description = COALESCE($2, description),
           workspace_label = $3,
           is_active = $4,
           permissions = $5::jsonb,
           record_scopes = $6::jsonb,
           confidential_fields = $7::jsonb,
           permission_version = COALESCE(permission_version, 1) + 1,
           updated_by = $8,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $9
         RETURNING *`,
        [
          body.name ? String(body.name).trim() : null,
          body.description !== undefined ? String(body.description).trim() : null,
          nextWorkspaceLabel,
          nextActive,
          JSON.stringify(nextPermissions),
          JSON.stringify(nextScopes),
          JSON.stringify(nextConf),
          auth.user.email,
          id,
        ]
      );

      await client.query(
        `UPDATE users SET permission_version = COALESCE(permission_version, 1) + 1 WHERE role_id = $1`,
        [id]
      );

      await client.query(
        `INSERT INTO role_audit_logs (
           id, role_id, role_slug, action, actor_user_id, actor_email,
           previous_permissions, new_permissions, previous_scopes, new_scopes, note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11)`,
        [
          `ral_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          id,
          existing.slug,
          nextActive ? "ROLE_UPDATED" : "ROLE_DEACTIVATED",
          auth.user.userId,
          auth.user.email,
          JSON.stringify(existing.permissions || []),
          JSON.stringify(nextPermissions),
          JSON.stringify(existing.record_scopes || {}),
          JSON.stringify(nextScopes),
          String(body.note || "").trim() || `Updated role ${existing.name}`,
        ]
      );

      return upd.rows[0];
    });

    if (!nextActive) {
      const affected = await query(`SELECT id FROM users WHERE role_id = $1`, [id]);
      for (const u of affected?.rows || []) {
        await revokeAllUserSessions(u.id);
      }
    }

    await logAudit(
      auth.user.userId,
      "ROLE_PERMISSIONS_UPDATED",
      { roleId: id, slug: existing.slug, is_active: nextActive, permissionCount: nextPermissions.length },
      { actorName: auth.user.name, module: "roles", recordRef: existing.slug, outcome: "SUCCESS" }
    );

    return NextResponse.json({ success: true, role: updated });
  } catch (err: any) {
    console.error("Failed to update role:", err);
    return NextResponse.json({ error: "Failed to update role." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "permissions.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const id = req.nextUrl.searchParams.get("id") || "";
    const reassignTo = req.nextUrl.searchParams.get("reassignToRoleId") || "";
    if (!id) {
      return NextResponse.json({ error: "Role id is required." }, { status: 400 });
    }

    const roleRes = await query(`SELECT * FROM roles WHERE id = $1 LIMIT 1`, [id]);
    const role = roleRes?.rows[0];
    if (!role) {
      return NextResponse.json({ error: "Role not found." }, { status: 404 });
    }
    if (role.is_system || isSystemRoleSlug(role.slug)) {
      return NextResponse.json(
        { error: "Canonical system roles cannot be deleted." },
        { status: 400 }
      );
    }

    const assignedRes = await query(`SELECT id FROM users WHERE role_id = $1`, [id]);
    const assignedUsers = assignedRes?.rows || [];
    if (assignedUsers.length > 0 && !reassignTo) {
      return NextResponse.json(
        { error: `Role is assigned to ${assignedUsers.length} user(s). Provide reassignToRoleId before deleting.` },
        { status: 409 }
      );
    }

    await withTransaction(async (client) => {
      if (assignedUsers.length > 0 && reassignTo) {
        const targetRes = await client.query(`SELECT id, slug FROM roles WHERE id = $1 AND is_active = true LIMIT 1`, [reassignTo]);
        const target = targetRes.rows[0];
        if (!target || target.id === id) {
          throw new Error("INVALID_REASSIGN_ROLE");
        }
        await client.query(
          `UPDATE users SET role_id = $1, role = $2, permission_version = COALESCE(permission_version, 1) + 1 WHERE role_id = $3`,
          [target.id, isSystemRoleSlug(target.slug) ? target.slug : "Staff", id]
        );
      }
      await client.query(`DELETE FROM roles WHERE id = $1`, [id]);
      await client.query(
        `INSERT INTO role_audit_logs (id, role_id, role_slug, action, actor_user_id, actor_email, previous_permissions, note)
         VALUES ($1,$2,$3,'ROLE_DELETED',$4,$5,$6::jsonb,$7)`,
        [
          `ral_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          id,
          role.slug,
          auth.user.userId,
          auth.user.email,
          JSON.stringify(role.permissions || []),
          reassignTo ? `Deleted & reassigned ${assignedUsers.length} user(s) to ${reassignTo}` : "Deleted unused custom role",
        ]
      );
    });

    for (const u of assignedUsers) {
      await revokeAllUserSessions(u.id);
    }

    await logAudit(
      auth.user.userId,
      "CUSTOM_ROLE_DELETED",
      { roleId: id, slug: role.slug, reassignedCount: assignedUsers.length },
      { actorName: auth.user.name, module: "roles", recordRef: role.slug, outcome: "SUCCESS" }
    );

    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (err?.message === "INVALID_REASSIGN_ROLE") {
      return NextResponse.json({ error: "Invalid active replacement role." }, { status: 400 });
    }
    console.error("Failed to delete role:", err);
    return NextResponse.json({ error: "Failed to delete role." }, { status: 500 });
  }
}
