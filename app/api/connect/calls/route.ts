import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { createCentralNotification } from "@/lib/notifications";
import { createCanonicalMeeting, postMeetingCardToConversation } from "@/lib/meeting-service";
import { extractMeetCodeFromUrl } from "@/lib/google-meet";
import {
  ensureConnectCallsSchema,
  settleExpiredConnectCalls,
  updateCallConversationCardStatus,
} from "@/lib/connect-calls";

export const dynamic = "force-dynamic";

const DEFAULT_CALL_TIMEOUT_SECS = 45;

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ incomingCalls: [], outgoingCalls: [] });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  await ensureConnectCallsSchema();
  await settleExpiredConnectCalls(ws.workspaceId);

  const mode = (req.nextUrl.searchParams.get("mode") || "active").toLowerCase();

  if (mode === "history") {
    const convId = String(req.nextUrl.searchParams.get("conversationId") || "").trim();
    const res = await query(
      `SELECT c.*
       FROM connect_calls c
       WHERE c.workspace_id = $1
         AND ($2::text = '' OR c.conversation_id = $2)
         AND (
           c.caller_user_id = $3
           OR EXISTS (SELECT 1 FROM connect_call_participants p WHERE p.call_id = c.id AND p.user_id = $3)
         )
       ORDER BY c.created_at DESC
       LIMIT 30`,
      [ws.workspaceId, convId, auth.user.userId]
    ).catch(() => null);
    return NextResponse.json({ calls: res?.rows || [] });
  }

  // Incoming active/ringing calls strictly targeting this user
  const incRes = await query(
    `SELECT c.*,
            cp.state AS my_state,
            cp.responded_at AS my_responded_at,
            (
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'userId', allp.user_id,
                'name', allp.user_name,
                'email', allp.user_email,
                'state', allp.state,
                'respondedAt', allp.responded_at
              )), '[]'::jsonb)
              FROM connect_call_participants allp
              WHERE allp.call_id = c.id
            ) AS participants
     FROM connect_calls c
     JOIN connect_call_participants cp ON cp.call_id = c.id AND cp.user_id = $1
     WHERE c.workspace_id = $2
       AND c.caller_user_id <> $1
       AND cp.state = 'ringing'
       AND c.status IN ('initiating', 'ringing', 'accepted')
       AND c.expires_at > NOW()
     ORDER BY c.created_at DESC
     LIMIT 10`,
    [auth.user.userId, ws.workspaceId]
  ).catch(() => null);

  // Outgoing calls initiated by this user (active ringing or recently settled within last 15s for UI confirmation)
  const outRes = await query(
    `SELECT c.*,
            (
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'userId', allp.user_id,
                'name', allp.user_name,
                'email', allp.user_email,
                'state', allp.state,
                'respondedAt', allp.responded_at,
                'joinedLinkAt', allp.joined_link_at
              )), '[]'::jsonb)
              FROM connect_call_participants allp
              WHERE allp.call_id = c.id
            ) AS participants
     FROM connect_calls c
     WHERE c.workspace_id = $1
       AND c.caller_user_id = $2
       AND (
         (c.status IN ('initiating', 'ringing') AND c.expires_at > NOW())
         OR c.updated_at > NOW() - INTERVAL '15 seconds'
       )
     ORDER BY c.created_at DESC
     LIMIT 5`,
    [ws.workspaceId, auth.user.userId]
  ).catch(() => null);

  return NextResponse.json({
    incomingCalls: incRes?.rows || [],
    outgoingCalls: outRes?.rows || [],
    serverTimeMs: Date.now(),
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!hasPermission(auth.user, "connect.message") && !hasPermission(auth.user, "calendar.create")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  await ensureConnectCallsSchema();
  const body = await req.json().catch(() => ({}));
  const callMode: "audio" | "video" = body.callMode === "audio" ? "audio" : "video";
  const conversationId = typeof body.conversationId === "string" && body.conversationId.trim() ? body.conversationId.trim() : null;
  const timeoutSecs = Math.min(90, Math.max(20, Number(body.timeoutSeconds || DEFAULT_CALL_TIMEOUT_SECS)));

  let targetUserIds: string[] = Array.isArray(body.participantUserIds)
    ? body.participantUserIds.map((x: any) => String(x).trim()).filter((id: string) => id && id !== auth.user.userId)
    : [];

  // Auto-resolve conversation recipients when calling from a DM/Group without explicit overrides
  if (conversationId) {
    const convGate = await query(
      `SELECT c.conv_type
       FROM connect_conversations c
       JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $2 AND p.is_active = true
       WHERE c.id = $1 AND c.workspace_id = $3
       LIMIT 1`,
      [conversationId, auth.user.userId, ws.workspaceId]
    ).catch(() => null);
    if (!convGate || convGate.rows.length === 0) {
      return NextResponse.json({ error: "Forbidden conversation." }, { status: 403 });
    }
    if (targetUserIds.length === 0) {
      const members = await query(
        `SELECT user_id FROM connect_participants WHERE conversation_id = $1 AND user_id <> $2 AND is_active = true LIMIT 50`,
        [conversationId, auth.user.userId]
      );
      targetUserIds = (members?.rows || []).map((r: any) => String(r.user_id));
    }
  }

  targetUserIds = Array.from(new Set(targetUserIds));
  if (targetUserIds.length === 0) {
    return NextResponse.json({ error: "Select at least one recipient to call." }, { status: 400 });
  }

  const callId = `call_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const idemKey = String(body.idempotencyKey || `${auth.user.userId}:${callId}`).slice(0, 115);

  const dupCall = await query(`SELECT * FROM connect_calls WHERE idempotency_key = $1 LIMIT 1`, [idemKey]);
  if (dupCall && dupCall.rows.length > 0) {
    return NextResponse.json({ call: dupCall.rows[0], deduplicated: true });
  }

  const callTitle =
    String(body.title || "").trim() ||
    `${callMode === "audio" ? "Audio Call" : "Video Call"} — ${auth.user.name}`;
  const now = new Date();
  const endAt = new Date(now.getTime() + 45 * 60 * 1000);

  // Create canonical meeting + authentic organizer Google Meet space via centralized service
  const mtgRes = await createCanonicalMeeting({
    user: auth.user,
    workspaceId: ws.workspaceId,
    action: "instant_call",
    callMode,
    title: callTitle,
    startAt: now.toISOString(),
    endAt: endAt.toISOString(),
    durationMinutes: 45,
    conversationId,
    participantUserIds: targetUserIds,
    useGoogleMeet: true,
    idempotencyKey: `mtg_${idemKey}`,
    suppressMeetCard: true,
  });

  if ("error" in mtgRes) {
    return NextResponse.json(
      { error: mtgRes.error, code: mtgRes.code, connectionState: mtgRes.connectionState },
      { status: mtgRes.status }
    );
  }

  const meetLink = String(mtgRes.sync.meetLink || mtgRes.meeting?.meet_link || "");
  const callScope: "direct" | "group" = targetUserIds.length > 1 ? "group" : "direct";
  const expiresAt = new Date(Date.now() + timeoutSecs * 1000);

  const deptRow = auth.user.departmentId
    ? await query(`SELECT name FROM departments WHERE id = $1 LIMIT 1`, [auth.user.departmentId]).catch(() => null)
    : null;
  const callerDept = deptRow?.rows?.[0]?.name ? String(deptRow.rows[0].name) : "";

  const insCall = await query(
    `INSERT INTO connect_calls (
       id, workspace_id, conversation_id, meeting_id,
       caller_user_id, caller_name, caller_email, caller_department,
       call_mode, call_scope, title, meet_link, google_organizer_email,
       status, timeout_seconds, expires_at, idempotency_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ringing',$14,$15,$16)
     RETURNING *`,
    [
      callId,
      ws.workspaceId,
      conversationId,
      mtgRes.meeting.id,
      auth.user.userId,
      auth.user.name,
      auth.user.email,
      callerDept,
      callMode,
      callScope,
      callTitle.slice(0, 240),
      meetLink,
      mtgRes.googleIdentityEmail || auth.user.email,
      timeoutSecs,
      expiresAt.toISOString(),
      idemKey,
    ]
  );

  const targetUsers = await query(
    `SELECT id, name, email FROM users WHERE id = ANY($1::text[])`,
    [targetUserIds]
  );
  const participantRows: any[] = [];
  for (const u of targetUsers?.rows || []) {
    await query(
      `INSERT INTO connect_call_participants (call_id, user_id, user_name, user_email, state)
       VALUES ($1,$2,$3,$4,'ringing') ON CONFLICT DO NOTHING`,
      [callId, u.id, u.name || "", u.email || ""]
    );
    participantRows.push({ userId: u.id, name: u.name, email: u.email, state: "ringing" });
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: u.id,
      title: `Incoming ${callMode === "audio" ? "Audio" : "Video"} Call`,
      message: `${auth.user.name} (${auth.user.email}) is calling you via Google Meet.`,
      module: "connect",
      category: "meeting_invite",
      recordRef: callId,
      linkView: "connect",
      linkRef: conversationId ? `conv:${conversationId}` : undefined,
      createdByUserId: auth.user.userId,
    }).catch(() => {});
  }

  if (conversationId) {
    await postMeetingCardToConversation({
      workspaceId: ws.workspaceId,
      conversationId,
      senderId: auth.user.userId,
      bodyText: `${callMode === "audio" ? "Audio Call" : "Video Call"}: ${callTitle}`,
      meetingCardRef: {
        type: "google_meet",
        meetingId: mtgRes.meeting.id,
        callId,
        callMode,
        callStatus: "ringing",
        title: callTitle,
        meetLink,
        meetingCode: extractMeetCodeFromUrl(meetLink) || "",
        startAt: now.toISOString(),
        endAt: endAt.toISOString(),
        durationMinutes: 45,
        timezone: "Asia/Kolkata",
        organizerName: auth.user.name,
        organizerEmail: auth.user.email,
        organizerUserId: auth.user.userId,
        organizerGoogleEmail: mtgRes.googleIdentityEmail || "",
      },
      idempotencySeed: mtgRes.meeting.id,
    });
  }

  await logAudit(
    auth.user.userId,
    "CONNECT_CALL_INITIATED",
    { callId, callMode, callScope, recipientCount: participantRows.length, meetingId: mtgRes.meeting.id },
    { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" }
  );

  return NextResponse.json(
    {
      call: { ...insCall?.rows[0], participants: participantRows },
      meeting: mtgRes.meeting,
    },
    { status: 201 }
  );
}

export async function PATCH(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  await ensureConnectCallsSchema();
  await settleExpiredConnectCalls(ws.workspaceId);

  const body = await req.json().catch(() => ({}));
  const callId = String(body.callId || "").trim();
  const action = String(body.action || "").toLowerCase();
  if (!callId || !action) {
    return NextResponse.json({ error: "callId and action are required." }, { status: 400 });
  }

  const callRes = await query(
    `SELECT * FROM connect_calls WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
    [callId, ws.workspaceId]
  );
  const call = callRes?.rows[0];
  if (!call) return NextResponse.json({ error: "Call not found." }, { status: 404 });

  const isCaller = call.caller_user_id === auth.user.userId;

  if (action === "cancel") {
    if (!isCaller) {
      return NextResponse.json({ error: "Only caller can cancel this call." }, { status: 403 });
    }
    const upd = await query(
      `UPDATE connect_calls
       SET status = CASE WHEN status = 'accepted' THEN status ELSE 'cancelled' END,
           ended_at = COALESCE(ended_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [callId]
    );
    const updatedCall = upd?.rows[0] || call;
    if (updatedCall.status === "accepted") {
      return NextResponse.json({
        success: true,
        call: updatedCall,
        note: "Recipient already accepted the call. External Google Meet room cannot be forcibly closed remotely.",
      });
    }
    await query(
      `UPDATE connect_call_participants SET state = 'cancelled', updated_at = NOW() WHERE call_id = $1 AND state = 'ringing'`,
      [callId]
    );
    await updateCallConversationCardStatus({
      meetingId: call.meeting_id,
      callId,
      callStatus: "cancelled",
      bodyText: `Cancelled ${call.call_mode === "audio" ? "Audio" : "Video"} Call: ${call.title}`,
    });
    return NextResponse.json({ success: true, call: updatedCall });
  }

  // All other actions require participant or caller membership
  const partCheck = await query(
    `SELECT * FROM connect_call_participants WHERE call_id = $1 AND user_id = $2 LIMIT 1`,
    [callId, auth.user.userId]
  );
  const myPart = partCheck?.rows[0];
  if (!myPart && !isCaller) {
    return NextResponse.json({ error: "Forbidden call access." }, { status: 403 });
  }

  if (action === "accept") {
    if (!myPart) {
      return NextResponse.json({ error: "Caller cannot accept own incoming ring." }, { status: 400 });
    }
    if (["cancelled", "expired", "missed", "declined"].includes(call.status)) {
      return NextResponse.json({ error: `Call is already ${call.status}.`, code: "CALL_NO_LONGER_ACTIVE" }, { status: 409 });
    }
    if (myPart.state === "accepted" || myPart.state === "join_link_opened") {
      return NextResponse.json({ success: true, deduplicated: true, meetLink: call.meet_link, callStatus: call.status });
    }
    const updPart = await query(
      `UPDATE connect_call_participants
       SET state = 'accepted', responded_at = NOW(), updated_at = NOW()
       WHERE call_id = $1 AND user_id = $2 AND state = 'ringing'
       RETURNING state`,
      [callId, auth.user.userId]
    );
    if (!updPart || updPart.rows.length === 0) {
      return NextResponse.json({ error: "Call response already recorded." }, { status: 409 });
    }
    await query(
      `UPDATE connect_calls
       SET status = CASE WHEN status IN ('initiating','ringing') THEN 'accepted' ELSE status END,
           updated_at = NOW()
       WHERE id = $1`,
      [callId]
    );
    await updateCallConversationCardStatus({
      meetingId: call.meeting_id,
      callId,
      callStatus: "accepted",
      bodyText: `${call.call_mode === "audio" ? "Audio" : "Video"} Call Accepted: ${call.title}`,
    });
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: call.caller_user_id,
      title: `Call Accepted`,
      message: `${auth.user.name} accepted your ${call.call_mode} call (${call.title}).`,
      module: "connect",
      category: "meeting_update",
      recordRef: callId,
      linkView: "connect",
      linkRef: call.conversation_id ? `conv:${call.conversation_id}` : undefined,
    }).catch(() => {});

    return NextResponse.json({ success: true, callStatus: "accepted", meetLink: call.meet_link });
  }

  if (action === "decline") {
    if (!myPart) {
      return NextResponse.json({ error: "Only invited recipients can decline." }, { status: 400 });
    }
    await query(
      `UPDATE connect_call_participants
       SET state = 'declined', responded_at = NOW(), updated_at = NOW()
       WHERE call_id = $1 AND user_id = $2 AND state = 'ringing'`,
      [callId, auth.user.userId]
    );
    const remRes = await query(
      `SELECT COUNT(*)::int AS active_cnt
       FROM connect_call_participants
       WHERE call_id = $1 AND state IN ('ringing', 'accepted', 'join_link_opened')`,
      [callId]
    );
    const remaining = Number(remRes?.rows?.[0]?.active_cnt || 0);
    if (remaining === 0) {
      await query(
        `UPDATE connect_calls SET status = 'declined', ended_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [callId]
      );
      await updateCallConversationCardStatus({
        meetingId: call.meeting_id,
        callId,
        callStatus: "declined",
        bodyText: `Call Declined: ${call.title}`,
      });
    }
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: call.caller_user_id,
      title: `Call Declined`,
      message: `${auth.user.name} declined your ${call.call_mode} call.`,
      module: "connect",
      category: "meeting_update",
      recordRef: callId,
      linkView: "connect",
      linkRef: call.conversation_id ? `conv:${call.conversation_id}` : undefined,
    }).catch(() => {});

    return NextResponse.json({ success: true, callStatus: remaining === 0 ? "declined" : call.status });
  }

  if (action === "mark_join_opened") {
    if (myPart) {
      await query(
        `UPDATE connect_call_participants
         SET state = 'join_link_opened', joined_link_at = NOW(), updated_at = NOW()
         WHERE call_id = $1 AND user_id = $2`,
        [callId, auth.user.userId]
      );
    }
    return NextResponse.json({ success: true, state: "join_link_opened" });
  }

  return NextResponse.json({ error: "Unsupported call action." }, { status: 400 });
}
