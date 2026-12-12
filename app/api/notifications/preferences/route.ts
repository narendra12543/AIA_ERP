import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { query } from "@/lib/db";
import { DEFAULT_WORKSPACE_ID, resolveAuthorizedWorkspace } from "@/lib/workspace";
import { getSchema017Capabilities } from "@/lib/schema-compat";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  const workspaceId = ws?.workspaceId || DEFAULT_WORKSPACE_ID;
  const caps = await getSchema017Capabilities();

  const res = await query(
    caps.prefs017
      ? `SELECT dnd_enabled, dnd_until, muted_channels, COALESCE(quiet_categories, '[]'::jsonb) AS quiet_categories, browser_push_enabled, email_digest_enabled
         FROM user_notification_preferences
         WHERE user_id = $1 AND workspace_id = $2
         LIMIT 1`
      : `SELECT dnd_enabled, dnd_until, muted_channels, '[]'::jsonb AS quiet_categories, browser_push_enabled, email_digest_enabled
         FROM user_notification_preferences
         WHERE user_id = $1 AND workspace_id = $2
         LIMIT 1`,
    [auth.user.userId, workspaceId]
  ).catch(() => null);

  return NextResponse.json({
    preferences: res?.rows[0] || {
      dnd_enabled: false,
      dnd_until: null,
      muted_channels: [],
      quiet_categories: [],
      browser_push_enabled: false,
      email_digest_enabled: false,
    },
    securityPolicyNote: "Security-critical alerts cannot be silenced by notification preferences.",
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  const workspaceId = ws?.workspaceId || DEFAULT_WORKSPACE_ID;

  const body = await req.json().catch(() => ({}));
  const dndEnabled = Boolean(body.dnd_enabled);
  const browserPush = Boolean(body.browser_push_enabled);
  const emailDigest = Boolean(body.email_digest_enabled);
  const mutedChannels = Array.isArray(body.muted_channels)
    ? body.muted_channels.map((x: any) => String(x).slice(0, 100)).slice(0, 50)
    : [];
  const quietCategories = Array.isArray(body.quiet_categories)
    ? body.quiet_categories
        .map((x: any) => String(x).slice(0, 50))
        .filter((x: string) => x !== "security" && x !== "dlp")
        .slice(0, 20)
    : [];

  const caps = await getSchema017Capabilities();
  if (caps.prefs017) {
    await query(
      `INSERT INTO user_notification_preferences (user_id, workspace_id, dnd_enabled, dnd_until, muted_channels, quiet_categories, browser_push_enabled, email_digest_enabled, updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,NOW())
       ON CONFLICT (user_id, workspace_id) DO UPDATE SET
         dnd_enabled = EXCLUDED.dnd_enabled,
         dnd_until = EXCLUDED.dnd_until,
         muted_channels = EXCLUDED.muted_channels,
         quiet_categories = EXCLUDED.quiet_categories,
         browser_push_enabled = EXCLUDED.browser_push_enabled,
         email_digest_enabled = EXCLUDED.email_digest_enabled,
         updated_at = NOW()`,
      [
        auth.user.userId,
        workspaceId,
        dndEnabled,
        body.dnd_until || null,
        JSON.stringify(mutedChannels),
        JSON.stringify(quietCategories),
        browserPush,
        emailDigest,
      ]
    );
  } else {
    await query(
      `INSERT INTO user_notification_preferences (user_id, workspace_id, dnd_enabled, dnd_until, muted_channels, browser_push_enabled, email_digest_enabled, updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,NOW())
       ON CONFLICT (user_id, workspace_id) DO UPDATE SET
         dnd_enabled = EXCLUDED.dnd_enabled,
         dnd_until = EXCLUDED.dnd_until,
         muted_channels = EXCLUDED.muted_channels,
         browser_push_enabled = EXCLUDED.browser_push_enabled,
         email_digest_enabled = EXCLUDED.email_digest_enabled,
         updated_at = NOW()`,
      [
        auth.user.userId,
        workspaceId,
        dndEnabled,
        body.dnd_until || null,
        JSON.stringify(mutedChannels),
        browserPush,
        emailDigest,
      ]
    );
  }

  return NextResponse.json({ success: true });
}
