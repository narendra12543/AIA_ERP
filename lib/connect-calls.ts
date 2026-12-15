import { query } from "./db";
import { createCentralNotification } from "./notifications";

let schemaInitPromise: Promise<void> | null = null;

export async function ensureConnectCallsSchema(): Promise<void> {
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      await query(
        `CREATE TABLE IF NOT EXISTS connect_calls (
          id VARCHAR(100) PRIMARY KEY,
          workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
          conversation_id VARCHAR(100),
          meeting_id VARCHAR(100),
          caller_user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          caller_name VARCHAR(180) NOT NULL DEFAULT '',
          caller_email VARCHAR(255) NOT NULL DEFAULT '',
          caller_department VARCHAR(120) DEFAULT '',
          call_mode VARCHAR(20) NOT NULL DEFAULT 'video',
          call_scope VARCHAR(20) NOT NULL DEFAULT 'direct',
          title VARCHAR(240) NOT NULL DEFAULT 'Google Meet Call',
          meet_link TEXT NOT NULL DEFAULT '',
          google_organizer_email VARCHAR(255) DEFAULT '',
          status VARCHAR(30) NOT NULL DEFAULT 'ringing',
          timeout_seconds INT NOT NULL DEFAULT 45,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          idempotency_key VARCHAR(120) UNIQUE,
          ended_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`
      );
      await query(
        `CREATE INDEX IF NOT EXISTS idx_connect_calls_status_expires
         ON connect_calls(workspace_id, status, expires_at)`
      );
      await query(
        `CREATE TABLE IF NOT EXISTS connect_call_participants (
          call_id VARCHAR(100) NOT NULL REFERENCES connect_calls(id) ON DELETE CASCADE,
          user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          user_name VARCHAR(180) NOT NULL DEFAULT '',
          user_email VARCHAR(255) NOT NULL DEFAULT '',
          state VARCHAR(30) NOT NULL DEFAULT 'ringing',
          responded_at TIMESTAMP WITH TIME ZONE,
          joined_link_at TIMESTAMP WITH TIME ZONE,
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (call_id, user_id)
        )`
      );
      await query(
        `CREATE INDEX IF NOT EXISTS idx_connect_call_part_user_state
         ON connect_call_participants(user_id, state)`
      );
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  return schemaInitPromise;
}

export async function updateCallConversationCardStatus(params: {
  meetingId?: string | null;
  callId: string;
  callStatus: string;
  bodyText: string;
}) {
  if (!params.meetingId) return;
  try {
    const res = await query(
      `SELECT id, erp_refs FROM connect_messages WHERE client_msg_id = $1 LIMIT 10`,
      [`meet_card_${params.meetingId}`.slice(0, 115)]
    );
    for (const row of res?.rows || []) {
      const refs = Array.isArray(row.erp_refs) ? row.erp_refs : [];
      const nextRefs = refs.map((r: any) =>
        r?.type === "google_meet" && (r?.meetingId === params.meetingId || r?.callId === params.callId)
          ? { ...r, callStatus: params.callStatus }
          : r
      );
      await query(
        `UPDATE connect_messages SET body_text = $1, erp_refs = $2::jsonb WHERE id = $3`,
        [params.bodyText.slice(0, 240), JSON.stringify(nextRefs), row.id]
      );
    }
  } catch {}
}

export async function settleExpiredConnectCalls(workspaceId: string): Promise<void> {
  await ensureConnectCallsSchema();
  const expiredRes = await query(
    `UPDATE connect_calls
     SET status = CASE
           WHEN status = 'ringing' THEN 'missed'
           ELSE 'expired'
         END,
         ended_at = COALESCE(ended_at, NOW()),
         updated_at = NOW()
     WHERE workspace_id = $1
       AND status IN ('initiating', 'ringing')
       AND expires_at <= NOW()
     RETURNING id, meeting_id, caller_user_id, caller_name, title, conversation_id, call_mode`,
    [workspaceId]
  ).catch(() => null);

  for (const call of expiredRes?.rows || []) {
    const partRes = await query(
      `UPDATE connect_call_participants
       SET state = 'missed', updated_at = NOW()
       WHERE call_id = $1 AND state = 'ringing'
       RETURNING user_id`,
      [call.id]
    ).catch(() => null);

    await updateCallConversationCardStatus({
      meetingId: call.meeting_id,
      callId: call.id,
      callStatus: "missed",
      bodyText: `Missed ${call.call_mode === "audio" ? "Audio" : "Video"} Call: ${call.title}`,
    });

    for (const p of partRes?.rows || []) {
      await createCentralNotification({
        workspaceId,
        targetUserId: p.user_id,
        title: `Missed ${call.call_mode === "audio" ? "Audio" : "Video"} Call`,
        message: `${call.caller_name} tried calling you (${call.title}).`,
        module: "connect",
        category: "meeting_update",
        recordRef: call.id,
        linkView: "connect",
        linkRef: call.conversation_id ? `conv:${call.conversation_id}` : undefined,
        createdByUserId: call.caller_user_id,
      }).catch(() => {});
    }
  }
}
