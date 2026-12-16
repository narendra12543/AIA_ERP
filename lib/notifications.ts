import crypto from "crypto";
import { query } from "./db";
import { sendFcmPushToUser } from "./fcm-push";
import { DEFAULT_WORKSPACE_ID } from "./workspace";

export type NotificationCategory =
  | "message"
  | "mention"
  | "group_invite"
  | "announcement"
  | "meeting_invite"
  | "meeting_reminder"
  | "meeting_update"
  | "campaign_approval"
  | "report_request"
  | "report_submission"
  | "approval"
  | "security"
  | "system";

export async function createCentralNotification(params: {
  workspaceId?: string;
  targetUserId?: string | null;
  targetRole?: string | null;
  title: string;
  message: string;
  module: string;
  category?: NotificationCategory;
  recordRef?: string | null;
  linkView?: string | null;
  linkRef?: string | null;
  isSecurityCritical?: boolean;
  metadata?: Record<string, unknown>;
  createdByUserId?: string | null;
}): Promise<string | null> {
  const workspaceId = params.workspaceId || DEFAULT_WORKSPACE_ID;
  const category = params.category || "system";
  const isSecurityCritical = Boolean(params.isSecurityCritical || category === "security");

  // Respect user preferences / DND & muted channels ONLY for non-security notifications
  if (params.targetUserId && !isSecurityCritical) {
    try {
      const prefRes = await query(
        `SELECT dnd_enabled, dnd_until, muted_channels
         FROM user_notification_preferences
         WHERE user_id = $1 AND workspace_id = $2
         LIMIT 1`,
        [params.targetUserId, workspaceId]
      ).catch(() => null);
      const pref = prefRes?.rows[0];
      if (pref) {
        const dndActive =
          Boolean(pref.dnd_enabled) &&
          (!pref.dnd_until || new Date(pref.dnd_until).getTime() > Date.now());
        if (dndActive && (category === "message" || category === "mention")) {
          // Do not insert noisy chat popup notification during DND (unread counts remain in connect_participants)
          return null;
        }
        const muted: string[] = Array.isArray(pref.muted_channels) ? pref.muted_channels : [];
        if (params.linkRef && muted.includes(params.linkRef)) {
          return null;
        }
      }
    } catch {}
  }

  const id = `notif_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  try {
    await query(
      `INSERT INTO erp_notifications (
         id, workspace_id, target_user_id, target_role, title, message, module, category,
         record_ref, link_view, link_ref, is_security_critical, metadata, created_by_user_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)`,
      [
        id,
        workspaceId,
        params.targetUserId || null,
        params.targetRole || null,
        params.title.slice(0, 195),
        params.message.slice(0, 1000),
        params.module.slice(0, 55),
        category,
        params.recordRef || null,
        params.linkView || null,
        params.linkRef || null,
        isSecurityCritical,
        JSON.stringify(params.metadata || {}),
        params.createdByUserId || null,
      ]
    );
    if (params.targetUserId) {
      void sendFcmPushToUser({
        userId: params.targetUserId,
        title: params.title,
        module: params.module,
        category,
        linkView: params.linkView || undefined,
        linkRef: params.linkRef || undefined,
        recordRef: params.recordRef || undefined,
        notifId: id,
      }).catch(() => {});
    }
    return id;
  } catch {
    // Fallback for schemas before migration 016
    try {
      await query(
        `INSERT INTO erp_notifications (id, target_user_id, target_role, title, message, module, record_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          params.targetUserId || null,
          params.targetRole || null,
          params.title.slice(0, 195),
          params.message.slice(0, 1000),
          params.module.slice(0, 55),
          params.recordRef || null,
        ]
      );
      if (params.targetUserId) {
        void sendFcmPushToUser({
          userId: params.targetUserId,
          title: params.title,
          module: params.module,
          category,
          linkView: params.linkView || undefined,
          linkRef: params.linkRef || undefined,
          recordRef: params.recordRef || undefined,
          notifId: id,
        }).catch(() => {});
      }
      return id;
    } catch {
      return null;
    }
  }
}
