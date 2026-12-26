import { query } from "./db";
import type { SessionData } from "./auth";

export const DEFAULT_WORKSPACE_ID = "ws_aven_default";

export interface AuthorizedWorkspaceContext {
  workspaceId: string;
  workspaceName: string;
  isDefault: boolean;
}

/**
 * Server-side workspace context resolver.
 * Never trusts client-supplied workspace identifiers without verifying membership in PostgreSQL.
 */
export async function resolveAuthorizedWorkspace(
  session: Pick<SessionData, "userId" | "role" | "roleSlug" | "permissions">,
  requestedWorkspaceId?: string | null
): Promise<AuthorizedWorkspaceContext | null> {
  const targetId = String(requestedWorkspaceId || DEFAULT_WORKSPACE_ID).trim() || DEFAULT_WORKSPACE_ID;

  try {
    // Verify workspace active status & user membership in a single SQL round-trip
    const wsRes = await query(
      `SELECT w.id, w.name, w.is_default, w.is_active, wm.member_status
       FROM workspaces w
       LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $2
       WHERE w.id = $1
       LIMIT 1`,
      [targetId, session.userId]
    ).catch(() => null);

    if (!wsRes || wsRes.rows.length === 0) {
      if (targetId === DEFAULT_WORKSPACE_ID) {
        return {
          workspaceId: DEFAULT_WORKSPACE_ID,
          workspaceName: "AVEN Industrial Automation",
          isDefault: true,
        };
      }
      return null;
    }

    const ws = wsRes.rows[0];
    if (!ws.is_active) return null;

    if (ws.member_status) {
      if (ws.member_status !== "active") {
        return null;
      }
      return {
        workspaceId: ws.id,
        workspaceName: ws.name,
        isDefault: Boolean(ws.is_default),
      };
    }

    // Auto-enroll active ERP users into ONLY the default single operational workspace if membership row was not yet materialized
    if (ws.is_default) {
      void query(
        `INSERT INTO workspace_members (workspace_id, user_id, member_status)
         VALUES ($1, $2, 'active')
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [ws.id, session.userId]
      ).catch(() => {});
      return {
        workspaceId: ws.id,
        workspaceName: ws.name,
        isDefault: true,
      };
    }

    return null;
  } catch {
    if (targetId === DEFAULT_WORKSPACE_ID) {
      return {
        workspaceId: DEFAULT_WORKSPACE_ID,
        workspaceName: "AVEN Industrial Automation",
        isDefault: true,
      };
    }
    return null;
  }
}

export async function verifyWorkspaceMembershipForUsers(
  workspaceId: string,
  userIds: string[]
): Promise<{ valid: boolean; unauthorizedUserIds: string[] }> {
  const uniqueIds = Array.from(new Set(userIds.map((u) => String(u).trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return { valid: true, unauthorizedUserIds: [] };

  try {
    const res = await query(
      `SELECT u.id, wm.member_status
       FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE u.id = ANY($2::text[])
         AND u.status = 'active'
         AND u.offboarded_at IS NULL`,
      [workspaceId, uniqueIds]
    );
    const activeSet = new Set<string>();
    for (const row of res?.rows || []) {
      if (row.member_status === "active" || (!row.member_status && workspaceId === DEFAULT_WORKSPACE_ID)) {
        activeSet.add(row.id);
      }
    }
    const unauthorized = uniqueIds.filter((id) => !activeSet.has(id));
    return { valid: unauthorized.length === 0, unauthorizedUserIds: unauthorized };
  } catch {
    return { valid: false, unauthorizedUserIds: uniqueIds };
  }
}
