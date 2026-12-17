import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { processDueCalendarRemindersJob } from "@/lib/calendar-reminders";
import { DEFAULT_WORKSPACE_ID, resolveAuthorizedWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

let notifTableExistsCached: boolean | null = null;
const lastReminderCheckByUser = new Map<string, number>();

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ items: [], notifications: [], unreadCount: 0, grouped: {} });
  }

  try {
    await initDb();
    const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
    const workspaceId = ws?.workspaceId || DEFAULT_WORKSPACE_ID;

    if (notifTableExistsCached === null) {
      const tbl = await query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_notifications'`,
        []
      );
      notifTableExistsCached = Boolean(tbl && tbl.rows.length > 0);
    }
    if (!notifTableExistsCached) {
      return NextResponse.json({ items: [], notifications: [], unreadCount: 0, grouped: {} });
    }

    // Throttle inline due-reminder checks per user (max once per 60s) to avoid polling waterfall latency
    const now = Date.now();
    const lastCheck = lastReminderCheckByUser.get(auth.user.userId) || 0;
    if (now - lastCheck >= 60_000) {
      lastReminderCheckByUser.set(auth.user.userId, now);
      void processDueCalendarRemindersJob({ targetUserId: auth.user.userId }).catch(() => null);
    }

    const since = req.nextUrl.searchParams.get("since");
    const roleUpper = auth.user.role.toUpperCase();
    const params: any[] = [auth.user.userId, roleUpper, workspaceId];
    const sinceSql = since ? ` AND created_at > $${params.push(since)}` : "";

    const [res, prefRes] = await Promise.all([
      query(
        `SELECT id, title, message, module, COALESCE(category, 'system') AS category,
                record_ref, link_view, link_ref, COALESCE(is_security_critical, false) AS is_security_critical,
                sender_name, is_read, created_at
         FROM erp_notifications
         WHERE (workspace_id IS NULL OR workspace_id = $3)
           AND (target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2))
           ${sinceSql}
         ORDER BY created_at DESC
         LIMIT 60`,
        params
      ).catch(() =>
        query(
          `SELECT id, title, message, module, record_ref, is_read, created_at
           FROM erp_notifications
           WHERE target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2)
           ORDER BY created_at DESC
           LIMIT 60`,
          [auth.user.userId, roleUpper]
        )
      ),
      query(
        `SELECT COALESCE(push_enabled, true) AS push_enabled,
                COALESCE(sound_enabled, true) AS sound_enabled,
                COALESCE(vibration_enabled, true) AS vibration_enabled,
                COALESCE(dnd_enabled, false) AS dnd_enabled,
                dnd_until,
                COALESCE(lockscreen_preview_mode, 'privacy_safe') AS lockscreen_preview_mode
         FROM user_notification_preferences
         WHERE user_id = $1 AND workspace_id = $2
         LIMIT 1`,
        [auth.user.userId, workspaceId]
      ).catch(() => null),
    ]);

    const items = res?.rows || [];
    const unreadCount = items.filter((n: any) => !n.is_read).length;
    const grouped: Record<string, { total: number; unread: number }> = {};
    for (const item of items) {
      const key = String(item.category || item.module || "system");
      if (!grouped[key]) grouped[key] = { total: 0, unread: 0 };
      grouped[key].total += 1;
      if (!item.is_read) grouped[key].unread += 1;
    }

    return NextResponse.json({
      items,
      notifications: items,
      unreadCount,
      grouped,
      preferences: prefRes?.rows?.[0] || {
        push_enabled: true,
        sound_enabled: true,
        vibration_enabled: true,
        dnd_enabled: false,
        lockscreen_preview_mode: "privacy_safe",
      },
      serverTime: new Date().toISOString(),
    });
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
    } else if (Array.isArray(body.ids) && body.ids.length > 0) {
      const ids = body.ids.map((x: any) => String(x)).slice(0, 100);
      await query(
        `UPDATE erp_notifications SET is_read = true WHERE id = ANY($1::text[]) AND (target_user_id = $2 OR (target_user_id IS NULL AND UPPER(target_role) = $3))`,
        [ids, auth.user.userId, roleUpper]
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
