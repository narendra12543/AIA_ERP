import { query } from "./db";
import { createCentralNotification } from "./notifications";

/**
 * Process upcoming scheduled meetings and emit central reminders for un-reminded participants.
 */
export async function processDueCalendarRemindersJob() {
  const res = await query(
    `SELECT m.id, m.workspace_id, m.title, m.start_at, m.location, m.meet_link, m.manual_meet_link,
            p.user_id, m.reminder_minutes
     FROM calendar_meetings m
     JOIN calendar_participants p ON p.meeting_id = m.id
     WHERE m.status = 'scheduled'
       AND p.rsvp_status <> 'declined'
       AND p.reminded_at IS NULL
       AND m.start_at > NOW() - INTERVAL '5 minutes'
       AND m.start_at <= NOW() + INTERVAL '60 minutes'
     LIMIT 30`,
    []
  ).catch(() => null);

  let sentCount = 0;
  for (const row of res?.rows || []) {
    const minsArray = Array.isArray(row.reminder_minutes) ? row.reminder_minutes : [15];
    const maxWindowMins = Math.max(15, ...minsArray.map((n: any) => Number(n) || 15));
    const diffMins = (new Date(row.start_at).getTime() - Date.now()) / 60000;
    if (diffMins <= maxWindowMins) {
      const link = row.meet_link || row.manual_meet_link || row.location || "";
      await createCentralNotification({
        workspaceId: row.workspace_id,
        targetUserId: row.user_id,
        title: `Upcoming Meeting: ${row.title}`,
        message: link ? `Starts soon (${Math.max(0, Math.round(diffMins))} min). Link/Location: ${link}` : `Starts in ~${Math.max(0, Math.round(diffMins))} min.`,
        module: "calendar",
        category: "meeting_reminder",
        recordRef: row.id,
        linkView: "connect",
        linkRef: `meeting:${row.id}`,
      });
      await query(
        `UPDATE calendar_participants SET reminded_at = NOW(), updated_at = NOW()
         WHERE meeting_id = $1 AND user_id = $2`,
        [row.id, row.user_id]
      );
      sentCount++;
    }
  }

  return { remindersProcessed: sentCount };
}
