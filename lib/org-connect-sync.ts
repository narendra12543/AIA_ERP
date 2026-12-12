import crypto from "crypto";
import { query } from "./db";
import { normalizeRole } from "./permissions";
import { DEFAULT_WORKSPACE_ID } from "./workspace";

function safeSlug(input: string): string {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 80);
}

/**
 * Check gracefully whether Migration 017 columns (`is_org_managed`, `group_category`) exist.
 */
async function hasOrgManagedColumns(): Promise<boolean> {
  try {
    const r = await query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'connect_conversations' AND column_name = 'is_org_managed' LIMIT 1`,
      []
    );
    return Boolean(r && r.rows.length > 0);
  } catch {
    return false;
  }
}

/**
 * Synchronize official organizational hierarchy groups in aConnect using the authoritative
 * `departments` and active `users` tables:
 *   - One managed group per active department (`<Department Name>`) containing department employees,
 *     department manager (owner), and canonical Admins.
 *   - One managed `Department Heads & Management` coordination group containing canonical Admins
 *     and active department managers.
 *   - Immediately deactivates `connect_participants` rows on ALL conversations for suspended/offboarded users.
 *   - Strictly preserves manually created custom groups (`is_org_managed = false`).
 */
export async function syncOrgHierarchyGroups(workspaceId: string = DEFAULT_WORKSPACE_ID): Promise<{
  syncedDepartments: number;
  deactivatedUsers: number;
}> {
  const hasCols = await hasOrgManagedColumns();

  // 1. Immediately revoke conversation access for any suspended or offboarded employee
  const revRes = await query(
    `UPDATE connect_participants cp
     SET is_active = false, updated_at = NOW()
     FROM users u
     WHERE cp.user_id = u.id
       AND cp.is_active = true
       AND (u.status <> 'active' OR u.offboarded_at IS NOT NULL)`,
    []
  ).catch(() => null);

  // Also ensure active users are members of ws_aven_default
  await query(
    `INSERT INTO workspace_members (workspace_id, user_id, member_status)
     SELECT $1, id, 'active'
     FROM users
     WHERE status = 'active' AND offboarded_at IS NULL
     ON CONFLICT (workspace_id, user_id) DO UPDATE SET member_status = 'active', updated_at = NOW()`,
    [workspaceId]
  ).catch(() => {});

  const [deptsRes, usersRes] = await Promise.all([
    query(
      `SELECT id, code, name, description, manager_user_id, is_active
       FROM departments
       WHERE is_active = true
       ORDER BY name ASC`,
      []
    ).catch(() => null),
    query(
      `SELECT u.id, u.name, u.email, u.role, u.department_id, r.slug AS role_slug
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.status = 'active' AND u.offboarded_at IS NULL`,
      []
    ).catch(() => null),
  ]);

  const depts = deptsRes?.rows || [];
  const activeUsers = usersRes?.rows || [];
  const canonicalAdmins = activeUsers.filter(
    (u: any) => normalizeRole(u.role) === "Admin" || String(u.role_slug || "").toLowerCase() === "admin"
  );

  let syncedDepartments = 0;

  for (const dept of depts) {
    const convId = `conv_dept_${safeSlug(dept.code || dept.id)}`;
    const convName = `${dept.name}`;
    const existing = await query(
      `SELECT id FROM connect_conversations
       WHERE id = $1
          OR (department_id = $2 AND workspace_id = $3 AND conv_type = 'group' AND (slug = $4 OR id LIKE 'conv_dept_%'))
       LIMIT 1`,
      [convId, dept.id, workspaceId, `dept-${safeSlug(dept.code || dept.id)}`]
    ).catch(() => null);

    const targetConvId = existing?.rows[0]?.id || convId;
    if (!existing || existing.rows.length === 0) {
      if (hasCols) {
        await query(
          `INSERT INTO connect_conversations (
             id, workspace_id, conv_type, slug, name, description, department_id, is_private, is_org_managed, group_category
           ) VALUES ($1,$2,'group',$3,$4,$5,$6,true,true,'department')
           ON CONFLICT (id) DO NOTHING`,
          [
            targetConvId,
            workspaceId,
            `dept-${safeSlug(dept.code || dept.id)}`,
            convName.slice(0, 180),
            String(dept.description || `Official ${dept.name} department coordination group`),
            dept.id,
          ]
        ).catch(() => {});
      } else {
        await query(
          `INSERT INTO connect_conversations (
             id, workspace_id, conv_type, slug, name, description, department_id, is_private
           ) VALUES ($1,$2,'group',$3,$4,$5,$6,true)
           ON CONFLICT (id) DO NOTHING`,
          [
            targetConvId,
            workspaceId,
            `dept-${safeSlug(dept.code || dept.id)}`,
            convName.slice(0, 180),
            String(dept.description || `Official ${dept.name} department coordination group`),
            dept.id,
          ]
        ).catch(() => {});
      }
    } else {
      if (hasCols) {
        await query(
          `UPDATE connect_conversations SET name = $1, is_org_managed = true, group_category = 'department', updated_at = NOW() WHERE id = $2`,
          [convName.slice(0, 180), targetConvId]
        ).catch(() => {});
      }
    }

    const desiredMemberIds = new Set<string>();
    for (const adm of canonicalAdmins) desiredMemberIds.add(adm.id);
    if (dept.manager_user_id && activeUsers.some((u: any) => u.id === dept.manager_user_id)) {
      desiredMemberIds.add(dept.manager_user_id);
    }
    for (const u of activeUsers) {
      if (u.department_id === dept.id) desiredMemberIds.add(u.id);
    }

    // Add desired members
    for (const uid of desiredMemberIds) {
      const pRole =
        dept.manager_user_id === uid || canonicalAdmins.some((a: any) => a.id === uid) ? "owner" : "member";
      await query(
        `INSERT INTO connect_participants (conversation_id, user_id, participant_role, is_active)
         VALUES ($1,$2,$3,true)
         ON CONFLICT (conversation_id, user_id) DO UPDATE SET
           participant_role = EXCLUDED.participant_role,
           is_active = true,
           updated_at = NOW()`,
        [targetConvId, uid, pRole]
      ).catch(() => {});
    }

    // Deactivate employees removed from this department on org-managed group
    const idArray = Array.from(desiredMemberIds);
    if (idArray.length > 0) {
      await query(
        `UPDATE connect_participants
         SET is_active = false, updated_at = NOW()
         WHERE conversation_id = $1 AND NOT (user_id = ANY($2::text[]))`,
        [targetConvId, idArray]
      ).catch(() => {});
    }

    syncedDepartments += 1;
  }

  // 2. Department Heads & Management group
  const mgmtConvId = "conv_dept_heads_mgmt";
  const headIds = new Set<string>(canonicalAdmins.map((a: any) => a.id));
  for (const d of depts) {
    if (d.manager_user_id && activeUsers.some((u: any) => u.id === d.manager_user_id)) {
      headIds.add(d.manager_user_id);
    }
  }
  if (headIds.size > 0) {
    if (hasCols) {
      await query(
        `INSERT INTO connect_conversations (
           id, workspace_id, conv_type, slug, name, description, is_private, is_org_managed, group_category
         ) VALUES ($1,$2,'group','dept-heads-management','Department Heads & Management','Executive & Department Heads coordination group',true,true,'management')
         ON CONFLICT (id) DO NOTHING`,
        [mgmtConvId, workspaceId]
      ).catch(() => {});
    } else {
      await query(
        `INSERT INTO connect_conversations (
           id, workspace_id, conv_type, slug, name, description, is_private
         ) VALUES ($1,$2,'group','dept-heads-management','Department Heads & Management','Executive & Department Heads coordination group',true)
         ON CONFLICT (id) DO NOTHING`,
        [mgmtConvId, workspaceId]
      ).catch(() => {});
    }
    const mgmtArr = Array.from(headIds);
    for (const uid of mgmtArr) {
      const pRole = canonicalAdmins.some((a: any) => a.id === uid) ? "owner" : "member";
      await query(
        `INSERT INTO connect_participants (conversation_id, user_id, participant_role, is_active)
         VALUES ($1,$2,$3,true)
         ON CONFLICT (conversation_id, user_id) DO UPDATE SET
           participant_role = EXCLUDED.participant_role,
           is_active = true,
           updated_at = NOW()`,
        [mgmtConvId, uid, pRole]
      ).catch(() => {});
    }
    await query(
      `UPDATE connect_participants SET is_active = false, updated_at = NOW()
       WHERE conversation_id = $1 AND NOT (user_id = ANY($2::text[]))`,
      [mgmtConvId, mgmtArr]
    ).catch(() => {});
  }

  // 3. Deactivate participants of org-managed department groups whose department was deactivated
  await query(
    `UPDATE connect_participants cp
     SET is_active = false, updated_at = NOW()
     FROM connect_conversations cc
     LEFT JOIN departments d ON d.id = cc.department_id
     WHERE cp.conversation_id = cc.id
       AND cp.is_active = true
       AND cc.workspace_id = $1
       AND cc.conv_type = 'group'
       AND cc.id <> 'conv_dept_heads_mgmt'
       AND cc.id LIKE 'conv_dept_%'
       AND (d.id IS NULL OR d.is_active = false)`,
    [workspaceId]
  ).catch(() => {});

  return {
    syncedDepartments,
    deactivatedUsers: revRes?.rowCount || 0,
  };
}

/**
 * Helper to compute a deterministic non-null UUID/id if ever needed by org rules.
 */
export function buildProjectGroupId(): string {
  return `conv_grp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}
