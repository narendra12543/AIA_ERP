import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { processDueCalendarRemindersJob } from "@/lib/calendar-reminders";
import { DEFAULT_WORKSPACE_ID, resolveAuthorizedWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ items: [], notifications: [], unreadCount: 0 });
  }

  try {
    await initDb();
    const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
    const workspaceId = ws?.workspaceId || DEFAULT_WORKSPACE_ID;

    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_notifications'`,
      []
    );
    if (!tbl || tbl.rows.length === 0) {
      return NextResponse.json({ items: [], notifications: [], unreadCount: 0, grouped: {} });
    }

    // Serverless-safe reminder dispatch (idempotent per meeting+user+offsetMins, runs cleanly even without frequent cron)
    await processDueCalendarRemindersJob({ targetUserId: auth.user.userId }).catch(() => null);

    const roleUpper = auth.user.role.toUpperCase();
    const res = await query(
      `SELECT id, title, message, module, COALESCE(category, 'system') AS category,
              record_ref, link_view, link_ref, COALESCE(is_security_critical, false) AS is_security_critical,
              is_read, created_at
       FROM erp_notifications
       WHERE (workspace_id IS NULL OR workspace_id = $3)
         AND (target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2))
       ORDER BY created_at DESC
       LIMIT 50`,
      [auth.user.userId, roleUpper, workspaceId]
    ).catch(() =>
      query(
        `SELECT id, title, message, module, record_ref, is_read, created_at
         FROM erp_notifications
         WHERE target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2)
         ORDER BY created_at DESC
         LIMIT 50`,
        [auth.user.userId, roleUpper]
      )
    );

    const items = res?.rows || [];
    const unreadCount = items.filter((n: any) => !n.is_read).length;
    const grouped: Record<string, { total: number; unread: number }> = {};
    for (const item of items) {
      const key = String(item.category || item.module || "system");
      if (!grouped[key]) grouped[key] = { total: 0, unread: 0 };
      grouped[key].total += 1;
      if (!item.is_read) grouped[key].unread += 1;
    }

    return NextResponse.json({ items, notifications: items, unreadCount, grouped });
  } catch {
    return NextResponse.json({ items: [], notifications: [], unreadCount: 0, grouped: {} });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const roleUpper = auth.user.role.toUpperCase();
    if (body.markAllRead) {
      await query(
        `UPDATE erp_notifications SET is_read = true WHERE target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2)`,
        [auth.user.userId, roleUpper]
      );
    } else if (body.id) {
      await query(
        `UPDATE erp_notifications SET is_read = true WHERE id = $1 AND (target_user_id = $2 OR (target_user_id IS NULL AND UPPER(target_role) = $3))`,
        [String(body.id), auth.user.userId, roleUpper]
      );
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to update notifications." }, { status: 500 });
  }
}
