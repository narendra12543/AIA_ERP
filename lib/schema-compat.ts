import { query } from "./db";

export interface Schema017Capabilities {
  connect017: boolean;
  session017: boolean;
  shareLinks017: boolean;
  prefs017: boolean;
}

let cachedCaps: Schema017Capabilities | null = null;
let cachedAtMs = 0;

/**
 * Inspect whether Migration 017 tables/columns exist in the connected PostgreSQL database.
 * Uses a short TTL cache so code works cleanly on both 016 production schemas and 017 upgraded schemas
 * without masking real SQL bugs inside catch blocks.
 */
export async function getSchema017Capabilities(forceRefresh = false): Promise<Schema017Capabilities> {
  const now = Date.now();
  if (!forceRefresh && cachedCaps && now - cachedAtMs < 4000) {
    return cachedCaps;
  }

  try {
    const res = await query(
      `SELECT
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'connect_participants' AND column_name = 'is_favorite') AS connect017,
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sessions' AND column_name = 'comm_expires_at') AS session017,
         EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'enterprise_share_links') AS shareLinks017,
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'user_notification_preferences' AND column_name = 'connect_panel_width') AS prefs017`,
      []
    );
    const row = res?.rows[0];
    cachedCaps = {
      connect017: Boolean(row?.connect017),
      session017: Boolean(row?.session017),
      shareLinks017: Boolean(row?.sharelinks017 ?? row?.shareLinks017),
      prefs017: Boolean(row?.prefs017),
    };
    cachedAtMs = now;
    return cachedCaps;
  } catch {
    return {
      connect017: false,
      session017: false,
      shareLinks017: false,
      prefs017: false,
    };
  }
}

export function resetSchemaCompatCache(): void {
  cachedCaps = null;
  cachedAtMs = 0;
}
