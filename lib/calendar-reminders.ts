import { query } from "./db";
import { createCentralNotification } from "./notifications";

/**
 * Process upcoming scheduled meetings and emit idempotent central reminders
 * for configured lead-time offsets (default 15 minutes and 5 minutes) strictly to
 * assigned non-declined participants and organizer. Never routes to personal Gmail.
 */
export async function processDueCalendarRemindersJob(payload?: {
  meetingId?: string;
  offsetMins?: number;
  targetUserId?: string;
}) {
  const filterMtgId = payload?.meetingId ? String(payload.meetingId) : null;
  const filterUserId = payload?.targetUserId ? String(payload.targetUserId) : null;
  const res = await query(
    `SELECT m.id, m.workspace_id, m.title, m.start_at, m.location, m.meet_link, m.manual_meet_link,
            p.user_id, m.reminder_minutes
     FROM calendar_meetings m
     JOIN calendar_participants p ON p.meeting_id = m.id
     WHERE m.status = 'scheduled'
       AND p.rsvp_status <> 'declined'
       AND ($1::text IS NULL OR m.id = $1)
       AND ($2::text IS NULL OR p.user_id = $2)
       AND m.start_at > NOW() - INTERVAL '5 minutes'
       AND m.start_at <= NOW() + INTERVAL '90 minutes'
     LIMIT 60`,
    [filterMtgId, filterUserId]
  ).catch(() => null);

  let sentCount = 0;
  for (const row of res?.rows || []) {
    const minsArray: number[] =
      Array.isArray(row.reminder_minutes) && row.reminder_minutes.length > 0
        ? row.reminder_minutes.map((n: any) => Math.max(5, Number(n) || 15)).sort((a: number, b: number) => b - a)
        : [15, 5];
    const diffMins = (new Date(row.start_at).getTime() - Date.now()) / 60000;

    for (const offsetMins of minsArray) {
      if (diffMins > offsetMins) continue;

      // Ensure each (meeting, user, offsetMins) fires at most once across retries/cron ticks
      const alreadyRes = await query(
        `SELECT 1 FROM erp_notifications
         WHERE target_user_id = $1
           AND record_ref = $2
           AND category = 'meeting_reminder'
           AND (metadata->>'offsetMins') = $3
         LIMIT 1`,
        [row.user_id, row.id, String(offsetMins)]
      ).catch(() => null);
      if (alreadyRes && alreadyRes.rows.length > 0) continue;

      const link = row.meet_link || row.manual_meet_link || row.location || "";
      await createCentralNotification({
        workspaceId: row.workspace_id,
        targetUserId: row.user_id,
        title: `Upcoming Meeting: ${row.title}`,
        message: link
          ? `Starts in ~${Math.max(0, Math.round(diffMins))} min. Link/Location: ${link}`
          : `Starts in ~${Math.max(0, Math.round(diffMins))} min.`,
        module: "calendar",
        category: "meeting_reminder",
        recordRef: row.id,
        linkView: "connect",
        linkRef: `meeting:${row.id}`,
        metadata: { offsetMins },
      });
      sentCount++;
    }

    const smallestOffset = Math.min(...minsArray);
    if (diffMins <= smallestOffset) {
      await query(
        `UPDATE calendar_participants SET reminded_at = NOW(), updated_at = NOW()
         WHERE meeting_id = $1 AND user_id = $2`,
        [row.id, row.user_id]
      ).catch(() => {});
    }
  }

  return { remindersProcessed: sentCount };
}
