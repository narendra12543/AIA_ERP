import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace, verifyWorkspaceMembershipForUsers } from "@/lib/workspace";
import { getEmployeeGoogleIdentityStatus, listUpcomingGoogleCalendarEvents, syncMeetingWithGoogleCalendar } from "@/lib/google-calendar";
import {
  createGoogleMeetSpace,
  extractMeetCodeFromUrl,
  getGoogleMeetSpaceAndConferenceStatus,
  isValidGoogleMeetUrl,
  updateGoogleMeetHostControls,
} from "@/lib/google-meet";
import { createCentralNotification } from "@/lib/notifications";
import { enqueueJob } from "@/lib/job-queue";
import { inspectUserMailboxes } from "@/lib/mail-auth";
import { isZohoMockEnabled, zohoFetch } from "@/lib/zoho-mail";
import { isPreviewLiveMailBlocked } from "@/lib/app-origin";

export const dynamic = "force-dynamic";

function escHtml(v: string): string {
  return String(v || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function resolveZohoSendMailbox(user: any) {
  try {
    const inspected = await inspectUserMailboxes({
      userId: user.userId || user.id,
      id: user.id,
      email: user.email,
      role: user.role,
      roleSlug: user.roleSlug,
      roleId: user.roleId,
    });
    const sendable = inspected.filter(
      (m) =>
        m.authorized &&
        m.capabilities.send &&
        m.isEnabled &&
        (m.connectionStatus === "connected" || isZohoMockEnabled())
    );
    if (sendable.length === 0) return null;
    const exactMatch = sendable.find(
      (m) => m.emailAddress.toLowerCase() === String(user.email || "").trim().toLowerCase()
    );
    return exactMatch || sendable[0];
  } catch {
    return null;
  }
}

async function sendMeetingZohoInvitations(params: {
  mailboxId: string;
  fromAddress: string;
  organizerName: string;
  organizerEmail: string;
  googleOrganizerEmail?: string;
  title: string;
  startAtIso: string;
  endAtIso: string;
  timezone: string;
  agenda?: string;
  location?: string;
  meetLink?: string;
  recipients: string[];
}): Promise<{ attempted: number; sentCount: number; failedCount: number; senderEmail: string; skippedReason?: string }> {
  const selfEmails = new Set([
    params.organizerEmail.trim().toLowerCase(),
    params.fromAddress.trim().toLowerCase(),
  ]);
  const uniqueRecipients = Array.from(
    new Set(
      params.recipients
        .map((e) => String(e || "").trim())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && !selfEmails.has(e.toLowerCase()))
    )
  ).slice(0, 50);

  if (uniqueRecipients.length === 0) {
    return { attempted: 0, sentCount: 0, failedCount: 0, senderEmail: params.fromAddress };
  }
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    return {
      attempted: uniqueRecipients.length,
      sentCount: 0,
      failedCount: 0,
      senderEmail: params.fromAddress,
      skippedReason: "Live Zoho email delivery disabled in preview environment.",
    };
  }

  const whenLabel = `${new Date(params.startAtIso).toLocaleString("en-IN", {
    timeZone: params.timezone || "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })} – ${new Date(params.endAtIso).toLocaleTimeString("en-IN", {
    timeZone: params.timezone || "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })} (${params.timezone || "Asia/Kolkata"})`;

  const subject = `Meeting Invitation: ${params.title}`;
  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;background:#ffffff;color:#09090b;">
      <div style="background:#09090b;color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#a1a1aa;">AVEN360 Meeting Invitation</div>
        <div style="font-size:16px;font-weight:700;margin-top:4px;">${escHtml(params.title)}</div>
      </div>
      <div style="padding:18px 20px;font-size:13.5px;line-height:1.55;">
        <p style="margin:0 0 8px 0;"><strong>Official Sender (Zoho Mail):</strong> ${escHtml(params.organizerName)} (${escHtml(params.fromAddress)})</p>
        ${params.googleOrganizerEmail ? `<p style="margin:0 0 12px 0;font-size:12.5px;color:#52525b;"><strong>Google Meet Organizer:</strong> ${escHtml(params.googleOrganizerEmail)}</p>` : ""}
        <p style="margin:0 0 12px 0;"><strong>Schedule:</strong> ${escHtml(whenLabel)}</p>
        ${params.location ? `<p style="margin:0 0 12px 0;"><strong>Location:</strong> ${escHtml(params.location)}</p>` : ""}
        ${params.agenda ? `<p style="margin:0 0 14px 0;"><strong>Agenda:</strong><br/>${escHtml(params.agenda).replace(/\n/g, "<br/>")}</p>` : ""}
        ${
          params.meetLink
            ? `<div style="margin:16px 0;"><a href="${escHtml(params.meetLink)}" style="display:inline-block;padding:10px 16px;background:#09090b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;">Join Google Meet</a><div style="font-size:11px;color:#52525b;margin-top:6px;">${escHtml(params.meetLink)}</div></div>`
            : ""
        }
        <p style="margin:14px 0 0 0;font-size:11.5px;color:#71717a;">Official invitation sent via AVEN360 Zoho Mail.</p>
      </div>
    </div>
  `.trim();

  let sentCount = 0;
  let failedCount = 0;
  for (const toAddress of uniqueRecipients) {
    try {
      if (!isZohoMockEnabled()) {
        await zohoFetch(params.mailboxId, "/messages", {
          method: "POST",
          body: {
            fromAddress: params.fromAddress,
            toAddress,
            subject,
            content: html,
            mailFormat: "html",
            askReceipt: "no",
          },
        });
      }
      sentCount++;
    } catch {
      failedCount++;
    }
  }
  return { attempted: uniqueRecipients.length, sentCount, failedCount, senderEmail: params.fromAddress };
}

async function postMeetingCardToConversation(params: {
  workspaceId: string;
  conversationId: string;
  senderId: string;
  bodyText: string;
  meetingCardRef: Record<string, unknown>;
  idempotencySeed: string;
  allowAnnouncementPublisher?: boolean;
  isPinned?: boolean;
}) {
  const convRes = await query(
    `SELECT c.id, c.conv_type
     FROM connect_conversations c
     WHERE c.id = $1 AND c.workspace_id = $2
     LIMIT 1`,
    [params.conversationId, params.workspaceId]
  ).catch(() => null);
  const convRow = convRes?.rows[0];
  if (!convRow) return null;

  if (convRow.conv_type === "announcement") {
    if (!params.allowAnnouncementPublisher) return null;
  } else {
    const partRes = await query(
      `SELECT 1 FROM connect_participants p
       WHERE p.conversation_id = $1 AND p.user_id = $2 AND p.is_active = true
       LIMIT 1`,
      [params.conversationId, params.senderId]
    ).catch(() => null);
    if (!partRes || partRes.rows.length === 0) return null;
  }

  const msgId = `cmsg_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const clientMsgId = `meet_card_${params.idempotencySeed}`.slice(0, 115);
  const ins = await query(
    `INSERT INTO connect_messages (
       id, conversation_id, workspace_id, sender_id, client_msg_id,
       body_text, mentions, attachments, erp_refs, is_pinned
     ) VALUES ($1,$2,$3,$4,$5,$6,'[]'::jsonb,'[]'::jsonb,$7::jsonb,$8)
     ON CONFLICT (conversation_id, client_msg_id) DO NOTHING
     RETURNING id`,
    [
      msgId,
      params.conversationId,
      params.workspaceId,
      params.senderId,
      clientMsgId,
      params.bodyText,
      JSON.stringify([params.meetingCardRef]),
      Boolean(params.isPinned && convRow.conv_type === "announcement"),
    ]
  ).catch(() => null);

  if (ins && ins.rows.length > 0) {
    await query(
      `UPDATE connect_conversations
       SET last_message_at = NOW(), last_message_preview = $1, updated_at = NOW()
       WHERE id = $2`,
      [params.bodyText.slice(0, 160), params.conversationId]
    ).catch(() => {});
  }
  return ins?.rows[0]?.id || null;
}

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("acalendar")) {
    return NextResponse.json({ error: "aCalendar is disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session." }, { status: 403 });
  }
  if (!hasPermission(auth.user, "calendar.view")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const mode = (req.nextUrl.searchParams.get("mode") || "list").toLowerCase();

  if (mode === "meet_status") {
    const meetingId = String(req.nextUrl.searchParams.get("meetingId") || "").trim();
    if (!meetingId) {
      return NextResponse.json({ error: "meetingId is required." }, { status: 400 });
    }
    const mtgRes = await query(
      `SELECT m.* FROM calendar_meetings m
       WHERE m.id = $1 AND m.workspace_id = $2
         AND (
           m.organizer_user_id = $3
           OR EXISTS (SELECT 1 FROM calendar_participants p WHERE p.meeting_id = m.id AND p.user_id = $3)
           OR $4 = true
         )
       LIMIT 1`,
      [
        meetingId,
        ws.workspaceId,
        auth.user.userId,
        hasPermission(auth.user, "calendar.manage") || hasPermission(auth.user, "connect.manage"),
      ]
    );
    const mtg = mtgRes?.rows[0];
    if (!mtg) {
      return NextResponse.json({ error: "Meeting not found or unauthorized." }, { status: 404 });
    }
    const status = await getGoogleMeetSpaceAndConferenceStatus({
      actorEmail: auth.user.email,
      actorUserId: mtg.organizer_user_id || auth.user.userId,
      spaceNameOrCode: mtg.google_conference_id || null,
      meetUrl: mtg.meet_link || mtg.manual_meet_link || null,
    });
    return NextResponse.json({ status });
  }

  if (mode === "invite_targets") {
    const [deptRes, grpRes] = await Promise.all([
      query(`SELECT id, name FROM departments WHERE is_active = true ORDER BY name ASC LIMIT 50`, []).catch(() => null),
      query(
        `SELECT c.id, c.name, c.conv_type
         FROM connect_conversations c
         JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
         WHERE c.workspace_id = $2 AND c.conv_type IN ('group','channel') AND c.is_archived = false
         ORDER BY c.name ASC LIMIT 50`,
        [auth.user.userId, ws.workspaceId]
      ).catch(() => null),
    ]);
    return NextResponse.json({
      departments: deptRes?.rows || [],
      groups: grpRes?.rows || [],
    });
  }

  // Conflict detection endpoint
  if (mode === "conflicts") {
    const startAt = req.nextUrl.searchParams.get("startAt");
    const endAt = req.nextUrl.searchParams.get("endAt");
    const userIds = (req.nextUrl.searchParams.get("userIds") || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (!startAt || !endAt || userIds.length === 0) {
      return NextResponse.json({ conflicts: [] });
    }
    const cRes = await query(
      `SELECT DISTINCT cp.user_id, u.name AS user_name, m.id AS meeting_id, m.title, m.start_at, m.end_at
       FROM calendar_participants cp
       JOIN calendar_meetings m ON m.id = cp.meeting_id
       JOIN users u ON u.id = cp.user_id
       WHERE m.workspace_id = $1
         AND m.status = 'scheduled'
         AND cp.rsvp_status <> 'declined'
         AND cp.user_id = ANY($2::text[])
         AND m.start_at < $4::timestamptz
         AND m.end_at > $3::timestamptz`,
      [ws.workspaceId, userIds, startAt, endAt]
    );
    return NextResponse.json({ conflicts: cRes?.rows || [] });
  }

  const scope = (req.nextUrl.searchParams.get("scope") || "personal").toLowerCase();
  const canSeeCompany = hasPermission(auth.user, "calendar.manage") || hasPermission(auth.user, "connect.manage");
  const syncGoogle = req.nextUrl.searchParams.get("syncGoogle") === "1";

  let googleSyncResult: { synced: boolean; importedCount: number; error?: string } | null = null;
  if (syncGoogle && canSeeCompany) {
    const gEvents = await listUpcomingGoogleCalendarEvents({
      actorEmail: auth.user.email,
      actorUserId: auth.user.userId,
    });
    if (gEvents.synced) {
      let importedCount = 0;
      for (const ev of gEvents.events) {
        const existingRes = await query(
          `SELECT id FROM calendar_meetings WHERE workspace_id = $1 AND google_event_id = $2 LIMIT 1`,
          [ws.workspaceId, ev.googleEventId]
        ).catch(() => null);
        if (existingRes && existingRes.rows.length > 0) {
          await query(
            `UPDATE calendar_meetings
             SET title = $1,
                 location = CASE WHEN $2 <> '' THEN $2 ELSE location END,
                 start_at = $3,
                 end_at = $4,
                 status = $5,
                 meet_link = CASE WHEN $6 <> '' THEN $6 ELSE meet_link END,
                 google_conference_id = CASE WHEN $7 <> '' THEN $7 ELSE google_conference_id END,
                 google_sync_status = 'synced',
                 google_sync_error = NULL,
                 updated_at = NOW()
             WHERE id = $8`,
            [
              ev.title.slice(0, 240),
              ev.location.slice(0, 240),
              ev.startAt,
              ev.endAt,
              ev.status,
              ev.meetLink,
              ev.googleConferenceId,
              existingRes.rows[0].id,
            ]
          ).catch(() => {});
        } else if (ev.status !== "cancelled") {
          const mtgId = `mtg_gcal_${crypto.createHash("sha256").update(ev.googleEventId).digest("hex").slice(0, 14)}`;
          const insG = await query(
            `INSERT INTO calendar_meetings (
               id, workspace_id, title, description, agenda, meeting_type, location,
               start_at, end_at, timezone, status, meet_link, manual_meet_link,
               google_event_id, google_conference_id, google_sync_status,
               external_invites, organizer_user_id, idempotency_key
             ) VALUES ($1,$2,$3,$4,'',$5,$6,$7,$8,$9,'scheduled',$10,'',$11,$12,'synced',$13::jsonb,$14,$15)
             ON CONFLICT (id) DO NOTHING
             RETURNING id`,
            [
              mtgId,
              ws.workspaceId,
              ev.title.slice(0, 240),
              ev.description.slice(0, 2000),
              ev.meetLink ? "online" : "physical",
              ev.location.slice(0, 240),
              ev.startAt,
              ev.endAt,
              ev.timezone || "Asia/Kolkata",
              ev.meetLink,
              ev.googleEventId,
              ev.googleConferenceId || null,
              JSON.stringify(ev.attendeeEmails),
              auth.user.userId,
              `gcal_pull:${ev.googleEventId}`.slice(0, 115),
            ]
          ).catch(() => null);
          if (insG && insG.rows.length > 0) importedCount++;
        }
      }
      googleSyncResult = { synced: true, importedCount };
    } else {
      googleSyncResult = { synced: false, importedCount: 0, error: gEvents.error };
    }
  }

  let scopeSql = `(
    m.organizer_user_id = $2
    OR EXISTS (SELECT 1 FROM calendar_participants p WHERE p.meeting_id = m.id AND p.user_id = $2)
  )`;
  const params: any[] = [ws.workspaceId, auth.user.userId];
  if (scope === "department" && auth.user.departmentId) {
    params.push(auth.user.departmentId);
    scopeSql = `(m.department_id = $${params.length} OR ${scopeSql})`;
  } else if (scope === "company" && canSeeCompany) {
    scopeSql = `1=1`;
  }

  const startRange = req.nextUrl.searchParams.get("start");
  const endRange = req.nextUrl.searchParams.get("end");
  let dateCond = "";
  if (mode === "upcoming") {
    dateCond = `AND m.status = 'scheduled' AND m.end_at >= NOW()`;
  } else if (startRange && endRange) {
    params.push(startRange, endRange);
    dateCond = `AND m.end_at >= $${params.length - 1}::timestamptz AND m.start_at <= $${params.length}::timestamptz`;
  }

  const rowLimit = mode === "upcoming" ? Math.min(10, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 5))) : 150;
  params.push(rowLimit);

  const res = await query(
    `SELECT m.*,
            u.name AS organizer_name,
            u.email AS organizer_email,
            (
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'userId', cp.user_id,
                'name', pu.name,
                'email', pu.email,
                'rsvpStatus', cp.rsvp_status,
                'responseNote', cp.response_note
              )), '[]'::jsonb)
              FROM calendar_participants cp
              JOIN users pu ON pu.id = cp.user_id
              WHERE cp.meeting_id = m.id
            ) AS participants
     FROM calendar_meetings m
     JOIN users u ON u.id = m.organizer_user_id
     WHERE m.workspace_id = $1 AND ${scopeSql} ${dateCond}
     ORDER BY m.start_at ASC
     LIMIT $${params.length}`,
    params
  );

  return NextResponse.json({ meetings: res?.rows || [], googleSyncResult });
}

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("acalendar")) {
    return NextResponse.json({ error: "aCalendar disabled." }, { status: 403 });
  }
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!hasPermission(auth.user, "calendar.create")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "schedule").toLowerCase();
  const isMeetNow = action === "meet_now";
  const isJoinExisting = action === "join_existing_link";

  const now = new Date();
  const durationMins = Math.min(480, Math.max(15, Number(body.durationMinutes || 45)));
  const title = String(
    body.title || (isMeetNow ? `Instant Google Meet — ${auth.user.name}` : isJoinExisting ? "Joined Google Meet" : "")
  ).trim();
  const startAt = String(body.startAt || (isMeetNow || isJoinExisting ? now.toISOString() : "")).trim();
  const endAt = String(
    body.endAt ||
      (isMeetNow || isJoinExisting ? new Date(now.getTime() + durationMins * 60 * 1000).toISOString() : "")
  ).trim();

  if (!title || !startAt || !endAt) {
    return NextResponse.json({ error: "Title, start time, and end time are required." }, { status: 400 });
  }
  const startDate = new Date(startAt);
  const endDate = new Date(endAt);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return NextResponse.json({ error: "End time must be after start time." }, { status: 400 });
  }
  if (!isMeetNow && !isJoinExisting && startDate.getTime() < Date.now() - 120_000) {
    return NextResponse.json(
      { error: "Cannot schedule a meeting in the past. Select an upcoming IST date and time." },
      { status: 400 }
    );
  }

  const meetingId = `mtg_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const idemKey = String(body.idempotencyKey || `${auth.user.userId}:${meetingId}`).slice(0, 115);

  const dup = await query(`SELECT * FROM calendar_meetings WHERE idempotency_key = $1 LIMIT 1`, [idemKey]);
  if (dup && dup.rows.length > 0) {
    return NextResponse.json({ meeting: dup.rows[0], deduplicated: true });
  }

  const rawPartIds = Array.isArray(body.participantUserIds)
    ? body.participantUserIds
    : Array.isArray(body.participantIds)
    ? body.participantIds
    : [];
  let participantIds: string[] = rawPartIds.map((x: any) => String(x));
  const conversationId = typeof body.conversationId === "string" && body.conversationId.trim() ? body.conversationId.trim() : null;

  const canPublishAnnouncements =
    isCanonicalAdminSubject(auth.user) || hasPermission(auth.user, "connect.announcements");
  if (body.inviteAllEmployees === true && (canPublishAnnouncements || hasPermission(auth.user, "calendar.manage"))) {
    const allEmpRes = await query(
      `SELECT u.id FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE LOWER(COALESCE(u.status, 'active')) = 'active'
         AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
       LIMIT 250`,
      [ws.workspaceId]
    ).catch(() => null);
    for (const r of allEmpRes?.rows || []) participantIds.push(String(r.id));
  }

  const deptIdsToInvite = Array.from(
    new Set(
      [
        ...(body.inviteDepartmentId ? [String(body.inviteDepartmentId)] : []),
        ...(Array.isArray(body.inviteDepartmentIds) ? body.inviteDepartmentIds.map((x: any) => String(x)) : []),
      ].filter(Boolean)
    )
  );
  if (deptIdsToInvite.length > 0) {
    const dUsers = await query(
      `SELECT u.id FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE u.department_id = ANY($2::text[]) AND LOWER(COALESCE(u.status, 'active')) = 'active' AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
       LIMIT 200`,
      [ws.workspaceId, deptIdsToInvite]
    ).catch(() => null);
    for (const r of dUsers?.rows || []) participantIds.push(String(r.id));
  }

  const groupIdsToInvite = Array.from(
    new Set(
      [
        ...(body.inviteGroupId ? [String(body.inviteGroupId)] : []),
        ...(Array.isArray(body.inviteGroupIds) ? body.inviteGroupIds.map((x: any) => String(x)) : []),
      ].filter(Boolean)
    )
  );
  if (groupIdsToInvite.length > 0) {
    const gUsers = await query(
      `SELECT cp.user_id
       FROM connect_participants cp
       JOIN connect_conversations c ON c.id = cp.conversation_id
       WHERE cp.conversation_id = ANY($1::text[]) AND c.workspace_id = $2 AND cp.is_active = true
       LIMIT 200`,
      [groupIdsToInvite, ws.workspaceId]
    ).catch(() => null);
    for (const r of gUsers?.rows || []) participantIds.push(String(r.user_id));
  }

  // Auto-populate participants from non-announcement conversations when none explicitly narrowed,
  // preserving Meet Now minimal defaults when user left participant list empty.
  if (conversationId && !isMeetNow && participantIds.length === 0 && deptIdsToInvite.length === 0 && groupIdsToInvite.length === 0 && body.inviteAllEmployees !== true) {
    const cUsers = await query(
      `SELECT cp.user_id
       FROM connect_participants cp
       JOIN connect_conversations c ON c.id = cp.conversation_id
       WHERE cp.conversation_id = $1 AND c.workspace_id = $2 AND c.conv_type <> 'announcement' AND cp.is_active = true
         AND EXISTS (SELECT 1 FROM connect_participants me WHERE me.conversation_id = c.id AND me.user_id = $3 AND me.is_active = true)
       LIMIT 100`,
      [conversationId, ws.workspaceId, auth.user.userId]
    ).catch(() => null);
    for (const r of cUsers?.rows || []) participantIds.push(String(r.user_id));
  }

  participantIds = Array.from(new Set(participantIds.filter(Boolean)));
  const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, participantIds);
  if (!memCheck.valid) {
    return NextResponse.json({ error: "All invited employees must be active workspace members." }, { status: 403 });
  }
  const allParticipants = Array.from(new Set([auth.user.userId, ...participantIds]));
  const invitedEmployeesOnly = allParticipants.filter((uid) => uid !== auth.user.userId);
  const meetingType: "online" | "physical" | "hybrid" =
    body.meetingType === "physical" || body.meetingType === "hybrid" ? body.meetingType : "online";
  const externalInvites: string[] = Array.isArray(body.externalInvites)
    ? body.externalInvites.map((x: any) => String(x).trim()).filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)).slice(0, 30)
    : [];

  const attendeeEmailRes = invitedEmployeesOnly.length
    ? await query(`SELECT email FROM users WHERE id = ANY($1::text[])`, [invitedEmployeesOnly])
    : null;
  const attendeeEmails = Array.from(
    new Set(
      [...(attendeeEmailRes?.rows || []).map((r: any) => r.email), ...externalInvites]
        .map((e) => String(e || "").trim())
        .filter((e) => e && e.toLowerCase() !== String(auth.user.email || "").trim().toLowerCase())
    )
  );

  // Meet Now MUST NOT automatically send email invitations; Zoho invites require explicit confirmation.
  const sendZohoInviteRequested = !isMeetNow && !isJoinExisting ? body.sendZohoInvite === true : false;
  const zohoMailbox =
    sendZohoInviteRequested && attendeeEmails.length > 0
      ? await resolveZohoSendMailbox(auth.user)
      : null;
  const googleIdentity = await getEmployeeGoogleIdentityStatus(auth.user.userId, auth.user.email).catch(() => null);

  let manualMeetLink = String(body.manualMeetLink || "").trim();
  let syncRes: {
    synced: boolean;
    status: "synced" | "local_only" | "sync_failed";
    meetLink?: string | null;
    googleEventId?: string | null;
    googleConferenceId?: string | null;
    error?: string;
    meetSpaceName?: string;
    accessType?: string;
  } = { synced: false, status: "local_only", meetLink: null, googleEventId: null, googleConferenceId: null };

  if (isJoinExisting) {
    if (!isValidGoogleMeetUrl(manualMeetLink)) {
      return NextResponse.json(
        { error: "Please enter a valid Google Meet link (https://meet.google.com/...)." },
        { status: 400 }
      );
    }
    syncRes = {
      synced: false,
      status: "local_only",
      meetLink: manualMeetLink,
      googleConferenceId: extractMeetCodeFromUrl(manualMeetLink),
    };
  } else if (isMeetNow) {
    const spaceRes = await createGoogleMeetSpace({
      actorEmail: auth.user.email,
      actorUserId: auth.user.userId,
      accessType: externalInvites.length > 0 || body.accessType === "OPEN" ? "OPEN" : "TRUSTED",
      moderation: body.moderation === "ON" ? "ON" : undefined,
      referenceId: meetingId,
    });
    if (spaceRes.success && spaceRes.meetingUri) {
      syncRes = {
        synced: true,
        status: "synced",
        meetLink: spaceRes.meetingUri,
        googleConferenceId: spaceRes.spaceName || spaceRes.meetingCode || null,
        meetSpaceName: spaceRes.spaceName,
        accessType: spaceRes.accessType,
      };
    } else if (spaceRes.scopeMissing) {
      // If Organizer has Calendar scope but not direct Meet REST scope yet, try genuine Calendar conference creation
      const calFallback = await syncMeetingWithGoogleCalendar({
        action: "upsert",
        meeting: {
          id: meetingId,
          title,
          description: String(body.description || ""),
          agenda: String(body.agenda || ""),
          location: String(body.location || ""),
          meetingType: "online",
          startAt: startDate.toISOString(),
          endAt: endDate.toISOString(),
          timezone: String(body.timezone || "Asia/Kolkata"),
          attendeeEmails: body.addAttendeesToGoogleCalendar === true ? attendeeEmails : [],
        },
        actorEmail: auth.user.email,
        actorUserId: auth.user.userId,
        sendUpdates: "none",
      });
      if (calFallback.synced && calFallback.meetLink) {
        syncRes = calFallback;
      } else {
        return NextResponse.json(
          { error: spaceRes.error || calFallback.error || "Unable to create Google Meet space." },
          { status: 400 }
        );
      }
    } else {
      return NextResponse.json(
        {
          error: spaceRes.error || "Google Meet space creation failed. Connect your Google account first.",
          code: spaceRes.authRequired ? "GOOGLE_EMPLOYEE_NOT_CONNECTED" : "GOOGLE_MEET_FAILED",
        },
        { status: 400 }
      );
    }
  } else if (body.useGoogleMeet !== false && meetingType !== "physical") {
    syncRes = await syncMeetingWithGoogleCalendar({
      action: "upsert",
      meeting: {
        id: meetingId,
        title,
        description: String(body.description || ""),
        agenda: String(body.agenda || ""),
        location: String(body.location || ""),
        meetingType,
        startAt: startDate.toISOString(),
        endAt: endDate.toISOString(),
        timezone: String(body.timezone || "Asia/Kolkata"),
        attendeeEmails: body.addAttendeesToGoogleCalendar === true ? attendeeEmails : [],
      },
      actorEmail: auth.user.email,
      actorUserId: auth.user.userId,
      sendUpdates: "none",
    });
  }

  const effectiveMeetLink = syncRes.meetLink || manualMeetLink || "";

  const ins = await query(
    `INSERT INTO calendar_meetings (
       id, workspace_id, title, description, agenda, meeting_type, location,
       start_at, end_at, timezone, recurrence_rule, status,
       meet_link, manual_meet_link, google_event_id, google_conference_id, google_sync_status, google_sync_error,
       reminder_minutes, external_invites, organizer_user_id, department_id, conversation_id, idempotency_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'scheduled',$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20,$21,$22,$23)
     RETURNING *`,
    [
      meetingId,
      ws.workspaceId,
      title.slice(0, 240),
      String(body.description || "").slice(0, 2000),
      String(body.agenda || "").slice(0, 2000),
      meetingType,
      String(body.location || "").slice(0, 240),
      startDate.toISOString(),
      endDate.toISOString(),
      String(body.timezone || "Asia/Kolkata"),
      String(body.recurrenceRule || "").slice(0, 100),
      effectiveMeetLink,
      manualMeetLink,
      syncRes.googleEventId || null,
      syncRes.googleConferenceId || null,
      syncRes.status,
      syncRes.error || null,
      JSON.stringify(Array.isArray(body.reminderMinutes) ? body.reminderMinutes : [15]),
      JSON.stringify(externalInvites),
      auth.user.userId,
      body.departmentId || auth.user.departmentId || null,
      conversationId,
      idemKey,
    ]
  );

  for (const uid of allParticipants) {
    await query(
      `INSERT INTO calendar_participants (meeting_id, user_id, rsvp_status)
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [meetingId, uid, uid === auth.user.userId ? "accepted" : "pending"]
    );
    if (uid !== auth.user.userId) {
      await createCentralNotification({
        workspaceId: ws.workspaceId,
        targetUserId: uid,
        title: isMeetNow ? `Instant Google Meet: ${title}` : `Meeting Invite: ${title}`,
        message: `${auth.user.name} invited you on ${startDate.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
        module: "calendar",
        category: "meeting_invite",
        recordRef: meetingId,
        linkView: "connect",
        linkRef: `meeting:${meetingId}`,
        createdByUserId: auth.user.userId,
      });
    }
  }

  let connectMessageId: string | null = null;
  if (
    conversationId &&
    (isCanonicalAdminSubject(auth.user) || hasPermission(auth.user, "connect.message") || canPublishAnnouncements)
  ) {
    const computedDurMins = Math.max(5, Math.round((endDate.getTime() - startDate.getTime()) / 60000));
    connectMessageId = await postMeetingCardToConversation({
      workspaceId: ws.workspaceId,
      conversationId,
      senderId: auth.user.userId,
      bodyText: `${isMeetNow ? "Started Google Meet" : "Scheduled Meeting"}: ${title}`,
      allowAnnouncementPublisher: canPublishAnnouncements,
      isPinned: Boolean(body.pinAnnouncement),
      meetingCardRef: {
        type: "google_meet",
        meetingId,
        title,
        meetLink: effectiveMeetLink,
        meetingCode: effectiveMeetLink ? extractMeetCodeFromUrl(effectiveMeetLink) || "" : "",
        spaceName: syncRes.meetSpaceName || syncRes.googleConferenceId || "",
        location: String(body.location || ""),
        meetingType,
        startAt: startDate.toISOString(),
        endAt: endDate.toISOString(),
        durationMinutes: computedDurMins,
        timezone: String(body.timezone || "Asia/Kolkata"),
        organizerName: auth.user.name,
        organizerUserId: auth.user.userId,
        organizerGoogleEmail: googleIdentity?.googleEmail || "",
        accessType: syncRes.accessType || "TRUSTED",
      },
      idempotencySeed: meetingId,
    });
  }

  if (!isMeetNow && !isJoinExisting) {
    const reminderMinutesList: number[] =
      Array.isArray(body.reminderMinutes) && body.reminderMinutes.length > 0
        ? body.reminderMinutes.map((x: any) => Math.max(5, Math.min(1440, Number(x) || 15)))
        : [15];
    const maxRemOffset = Math.max(...reminderMinutesList);
    const reminderTime = new Date(Math.max(Date.now(), startDate.getTime() - maxRemOffset * 60 * 1000));
    await enqueueJob({
      workspaceId: ws.workspaceId,
      jobType: "calendar_reminder_dispatch",
      idempotencyKey: `mtg_rem:${meetingId}`,
      payload: { meetingId },
      runAfter: reminderTime,
      createdBy: auth.user.userId,
    }).catch(() => {});
  }

  let zohoInvite: { attempted: number; sentCount: number; failedCount: number; senderEmail?: string; skippedReason?: string } | null = null;
  if (sendZohoInviteRequested && zohoMailbox) {
    zohoInvite = await sendMeetingZohoInvitations({
      mailboxId: zohoMailbox.mailboxId,
      fromAddress: zohoMailbox.emailAddress,
      organizerName: auth.user.name,
      organizerEmail: auth.user.email,
      googleOrganizerEmail: googleIdentity?.googleEmail || undefined,
      title,
      startAtIso: startDate.toISOString(),
      endAtIso: endDate.toISOString(),
      timezone: String(body.timezone || "Asia/Kolkata"),
      agenda: String(body.agenda || ""),
      location: String(body.location || ""),
      meetLink: effectiveMeetLink,
      recipients: attendeeEmails,
    });
  } else if (sendZohoInviteRequested && attendeeEmails.length > 0) {
    zohoInvite = {
      attempted: 0,
      sentCount: 0,
      failedCount: 0,
      skippedReason: "No authorized connected Zoho Mail sender mailbox available for this user.",
    };
  }

  await logAudit(
    auth.user.userId,
    isMeetNow ? "GOOGLE_MEET_SPACE_CREATED" : "CALENDAR_MEETING_CREATED",
    { meetingId, title, googleSync: syncRes.status, conversationId, zohoSent: zohoInvite?.sentCount || 0 },
    { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" }
  );
  return NextResponse.json({ meeting: ins?.rows[0], sync: syncRes, connectMessageId, zohoInvite }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  if (!isFeatureEnabled("acalendar")) {
    return NextResponse.json({ error: "aCalendar disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const meetingId = String(body.meetingId || "").trim();
  const action = String(body.action || "").toLowerCase();

  const mtgRes = await query(`SELECT * FROM calendar_meetings WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [meetingId, ws.workspaceId]);
  const mtg = mtgRes?.rows[0];
  if (!mtg) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });

  if (action === "rsvp") {
    const partRes = await query(`SELECT 1 FROM calendar_participants WHERE meeting_id = $1 AND user_id = $2`, [meetingId, auth.user.userId]);
    if (!partRes || partRes.rows.length === 0) {
      return NextResponse.json({ error: "Only invited participants can RSVP." }, { status: 403 });
    }
    const rsvp = ["accepted", "declined", "tentative"].includes(String(body.rsvpStatus || ""))
      ? String(body.rsvpStatus)
      : "tentative";
    await query(
      `UPDATE calendar_participants SET rsvp_status = $1, response_note = $2, updated_at = NOW()
       WHERE meeting_id = $3 AND user_id = $4`,
      [rsvp, String(body.responseNote || "").slice(0, 240), meetingId, auth.user.userId]
    );
    return NextResponse.json({ success: true, rsvpStatus: rsvp });
  }

  const canManage = mtg.organizer_user_id === auth.user.userId || hasPermission(auth.user, "calendar.manage");
  if (!canManage) {
    return NextResponse.json({ error: "Only organizer or calendar manager can modify this meeting." }, { status: 403 });
  }

  if (action === "update_notes") {
    await query(
      `UPDATE calendar_meetings
       SET notes_text = COALESCE($1, notes_text),
           decisions_text = COALESCE($2, decisions_text),
           follow_up_actions = COALESCE($3::jsonb, follow_up_actions),
           updated_at = NOW()
       WHERE id = $4`,
      [
        body.notesText !== undefined ? String(body.notesText) : null,
        body.decisionsText !== undefined ? String(body.decisionsText) : null,
        body.followUpActions ? JSON.stringify(body.followUpActions) : null,
        meetingId,
      ]
    );
    return NextResponse.json({ success: true });
  }

  if (action === "reschedule") {
    const startAt = new Date(String(body.startAt || ""));
    const endAt = new Date(String(body.endAt || ""));
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) {
      return NextResponse.json({ error: "Valid start and end times required." }, { status: 400 });
    }
    let syncStatus = mtg.google_sync_status;
    let syncErr = mtg.google_sync_error;
    if (mtg.google_event_id) {
      const s = await syncMeetingWithGoogleCalendar({
        action: "upsert",
        meeting: {
          id: mtg.id,
          title: body.title ? String(body.title) : mtg.title,
          description: mtg.description || "",
          agenda: mtg.agenda || "",
          location: body.location !== undefined ? String(body.location) : mtg.location,
          meetingType: mtg.meeting_type,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          timezone: mtg.timezone,
          attendeeEmails: [],
          googleEventId: mtg.google_event_id,
        },
        actorEmail: auth.user.email,
        actorUserId: mtg.organizer_user_id || auth.user.userId,
        sendUpdates: "none",
      });
      syncStatus = s.status;
      syncErr = s.error || null;
    }
    await query(
      `UPDATE calendar_meetings
       SET start_at = $1, end_at = $2, manual_meet_link = COALESCE($3, manual_meet_link),
           meet_link = COALESCE($4, meet_link), google_sync_status = $5, google_sync_error = $6, updated_at = NOW()
       WHERE id = $7`,
      [
        startAt.toISOString(),
        endAt.toISOString(),
        body.manualMeetLink !== undefined ? String(body.manualMeetLink) : null,
        body.manualMeetLink ? String(body.manualMeetLink) : null,
        syncStatus,
        syncErr,
        meetingId,
      ]
    );
    const pRes = await query(`SELECT user_id FROM calendar_participants WHERE meeting_id = $1 AND user_id <> $2`, [meetingId, auth.user.userId]);
    for (const p of pRes?.rows || []) {
      await createCentralNotification({
        workspaceId: ws.workspaceId,
        targetUserId: p.user_id,
        title: `Meeting Rescheduled: ${mtg.title}`,
        message: `Moved to ${startAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
        module: "calendar",
        category: "meeting_update",
        recordRef: meetingId,
        linkView: "connect",
        linkRef: `meeting:${meetingId}`,
      });
    }
    return NextResponse.json({ success: true, googleSyncStatus: syncStatus });
  }

  if (action === "cancel") {
    if (mtg.google_event_id) {
      await syncMeetingWithGoogleCalendar({
        action: "cancel",
        meeting: {
          id: mtg.id,
          title: mtg.title,
          meetingType: mtg.meeting_type,
          startAt: mtg.start_at,
          endAt: mtg.end_at,
          timezone: mtg.timezone,
          attendeeEmails: [],
          googleEventId: mtg.google_event_id,
        },
        actorEmail: auth.user.email,
        actorUserId: mtg.organizer_user_id || auth.user.userId,
        sendUpdates: "none",
      });
    }
    await query(`UPDATE calendar_meetings SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [meetingId]);
    const pRes = await query(`SELECT user_id FROM calendar_participants WHERE meeting_id = $1 AND user_id <> $2`, [meetingId, auth.user.userId]);
    for (const p of pRes?.rows || []) {
      await createCentralNotification({
        workspaceId: ws.workspaceId,
        targetUserId: p.user_id,
        title: `Meeting Cancelled: ${mtg.title}`,
        message: `${auth.user.name} cancelled "${mtg.title}".`,
        module: "calendar",
        category: "meeting_update",
        recordRef: meetingId,
        linkView: "connect",
        linkRef: `meeting:${meetingId}`,
      });
    }
    return NextResponse.json({ success: true });
  }

  if (action === "retry_google_sync") {
    const pEmails = await query(
      `SELECT u.email FROM calendar_participants cp JOIN users u ON u.id = cp.user_id WHERE cp.meeting_id = $1`,
      [meetingId]
    ).catch(() => null);
    const s = await syncMeetingWithGoogleCalendar({
      action: "upsert",
      meeting: {
        id: mtg.id,
        title: mtg.title,
        description: mtg.description || "",
        agenda: mtg.agenda || "",
        location: mtg.location || "",
        meetingType: mtg.meeting_type,
        startAt: new Date(mtg.start_at).toISOString(),
        endAt: new Date(mtg.end_at).toISOString(),
        timezone: mtg.timezone || "Asia/Kolkata",
        attendeeEmails: body.addAttendeesToGoogleCalendar === true ? (pEmails?.rows || []).map((r: any) => r.email).filter(Boolean) : [],
        googleEventId: mtg.google_event_id || undefined,
      },
      actorEmail: auth.user.email,
      actorUserId: mtg.organizer_user_id || auth.user.userId,
      sendUpdates: "none",
    });
    await query(
      `UPDATE calendar_meetings
       SET google_sync_status = $1,
           google_sync_error = $2,
           google_event_id = COALESCE($3, google_event_id),
           google_conference_id = COALESCE($4, google_conference_id),
           meet_link = COALESCE($5, meet_link),
           updated_at = NOW()
       WHERE id = $6`,
      [s.status, s.error || null, s.googleEventId || null, s.googleConferenceId || null, s.meetLink || null, meetingId]
    );
    return NextResponse.json({ success: s.synced, sync: s });
  }

  if (action === "host_controls") {
    const spaceName = String(mtg.google_conference_id || extractMeetCodeFromUrl(mtg.meet_link) || "").trim();
    if (!spaceName) {
      return NextResponse.json(
        { error: "This meeting does not have a Google Meet space ID to update host access controls." },
        { status: 400 }
      );
    }
    const accessType: "OPEN" | "TRUSTED" | "RESTRICTED" =
      body.accessType === "OPEN" || body.accessType === "RESTRICTED" ? body.accessType : "TRUSTED";
    const ctrlRes = await updateGoogleMeetHostControls({
      actorEmail: auth.user.email,
      actorUserId: mtg.organizer_user_id || auth.user.userId,
      spaceName,
      accessType,
    });
    if (!ctrlRes.success) {
      return NextResponse.json({ error: ctrlRes.error || "Host control update failed." }, { status: 400 });
    }
    return NextResponse.json({ success: true, accessType: ctrlRes.accessType });
  }

  if (action === "send_invitations") {
    const newUserIds: string[] = Array.isArray(body.participantUserIds)
      ? body.participantUserIds.map((x: any) => String(x).trim()).filter(Boolean)
      : [];
    const newExtEmails: string[] = Array.isArray(body.externalInvites)
      ? body.externalInvites
          .map((x: any) => String(x).trim().toLowerCase())
          .filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e))
      : [];

    if (newUserIds.length > 0) {
      const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, newUserIds);
      if (!memCheck.valid) {
        return NextResponse.json({ error: "All invited employees must be active workspace members." }, { status: 403 });
      }
      for (const uid of newUserIds) {
        await query(
          `INSERT INTO calendar_participants (meeting_id, user_id, rsvp_status)
           VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
          [meetingId, uid, uid === auth.user.userId ? "accepted" : "pending"]
        );
        if (uid !== auth.user.userId) {
          await createCentralNotification({
            workspaceId: ws.workspaceId,
            targetUserId: uid,
            title: `Meeting Invite: ${mtg.title}`,
            message: `${auth.user.name} invited you on ${new Date(mtg.start_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
            module: "calendar",
            category: "meeting_invite",
            recordRef: meetingId,
            linkView: "connect",
            linkRef: `meeting:${meetingId}`,
            createdByUserId: auth.user.userId,
          });
        }
      }
    }

    const existingExt: string[] = Array.isArray(mtg.external_invites)
      ? mtg.external_invites.map((e: any) => String(e || "").trim().toLowerCase()).filter(Boolean)
      : [];
    const mergedExt = Array.from(new Set([...existingExt, ...newExtEmails])).slice(0, 50);
    if (newExtEmails.length > 0) {
      await query(
        `UPDATE calendar_meetings SET external_invites = $1::jsonb, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(mergedExt), meetingId]
      );
    }

    // Determine target emails cleanly without invoking Google Calendar guest mail or inviting organizer self
    const targetEmpRows =
      newUserIds.length > 0
        ? await query(`SELECT email FROM users WHERE id = ANY($1::text[]) AND id <> $2`, [newUserIds, auth.user.userId])
        : await query(
            `SELECT u.email FROM calendar_participants cp JOIN users u ON u.id = cp.user_id
             WHERE cp.meeting_id = $1 AND cp.user_id <> $2`,
            [meetingId, auth.user.userId]
          );
    const recipientEmails = Array.from(
      new Set([
        ...(targetEmpRows?.rows || []).map((r: any) => String(r.email || "").trim()),
        ...(newExtEmails.length > 0 ? newExtEmails : existingExt),
      ])
    ).filter((e) => e && e.toLowerCase() !== String(auth.user.email || "").trim().toLowerCase());

    if (recipientEmails.length === 0) {
      return NextResponse.json({ error: "Select at least one participant or guest email to invite." }, { status: 400 });
    }

    const zohoMailbox = await resolveZohoSendMailbox(auth.user);
    if (!zohoMailbox) {
      return NextResponse.json(
        {
          error: "Official Zoho Mail invitation unavailable: no authorized company Zoho mailbox is assigned to your account. Share the Meet link directly in aConnect.",
          code: "ZOHO_MAILBOX_UNAVAILABLE",
        },
        { status: 400 }
      );
    }

    const googleIdentity = await getEmployeeGoogleIdentityStatus(
      mtg.organizer_user_id || auth.user.userId,
      auth.user.email
    ).catch(() => null);
    const zohoInvite = await sendMeetingZohoInvitations({
      mailboxId: zohoMailbox.mailboxId,
      fromAddress: zohoMailbox.emailAddress,
      organizerName: auth.user.name,
      organizerEmail: auth.user.email,
      googleOrganizerEmail: googleIdentity?.googleEmail || undefined,
      title: mtg.title,
      startAtIso: new Date(mtg.start_at).toISOString(),
      endAtIso: new Date(mtg.end_at).toISOString(),
      timezone: mtg.timezone || "Asia/Kolkata",
      agenda: mtg.agenda || "",
      location: mtg.location || "",
      meetLink: mtg.meet_link || mtg.manual_meet_link || "",
      recipients: recipientEmails,
    });
    await logAudit(
      auth.user.userId,
      "CALENDAR_ZOHO_INVITATIONS_SENT",
      { meetingId, recipientCount: zohoInvite.sentCount, senderEmail: zohoMailbox.emailAddress },
      { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, zohoInvite });
  }

  return NextResponse.json({ error: "Unsupported calendar action." }, { status: 400 });
}
