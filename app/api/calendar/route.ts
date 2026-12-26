import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace, verifyWorkspaceMembershipForUsers } from "@/lib/workspace";
import { getEmployeeGoogleIdentityStatus, listUpcomingGoogleCalendarEvents, syncMeetingWithGoogleCalendar } from "@/lib/google-calendar";
import { checkHolidayOrWeeklyOffWarnings, getUnifiedCalendarFeed, toIsoDate } from "@/lib/business-calendar";
import {
  extractMeetCodeFromUrl,
  getGoogleMeetSpaceAndConferenceStatus,
  updateGoogleMeetHostControls,
} from "@/lib/google-meet";
import { createCentralNotification } from "@/lib/notifications";
import { enqueueJob } from "@/lib/job-queue";
import { readSettingJson } from "@/lib/settings-store";
import {
  createCanonicalMeeting,
  resolveZohoSendMailbox,
  sendOfficialMeetingZohoInvitations,
  updateConversationMeetingCards,
} from "@/lib/meeting-service";

export const dynamic = "force-dynamic";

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

  if (mode === "invite_targets" || mode === "targets") {
    const [deptRes, grpRes, roleRes] = await Promise.all([
      query(`SELECT id, name FROM departments WHERE is_active = true ORDER BY name ASC LIMIT 50`, []).catch(() => null),
      query(
        `SELECT c.id, c.name, c.conv_type
         FROM connect_conversations c
         JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
         WHERE c.workspace_id = $2 AND c.conv_type IN ('group','channel') AND c.is_archived = false
         ORDER BY c.name ASC LIMIT 50`,
        [auth.user.userId, ws.workspaceId]
      ).catch(() => null),
      query(
        `SELECT DISTINCT COALESCE(NULLIF(TRIM(cr.slug), ''), LOWER(TRIM(u.role))) AS id,
                COALESCE(NULLIF(TRIM(cr.name), ''), TRIM(u.role)) AS name
         FROM users u
         LEFT JOIN custom_roles cr ON cr.id = u.custom_role_id
         WHERE LOWER(COALESCE(u.status, 'active')) = 'active'
           AND u.offboarded_at IS NULL
           AND TRIM(COALESCE(u.role, '')) <> ''
         ORDER BY 2 ASC
         LIMIT 50`,
        []
      ).catch(() => null),
    ]);
    return NextResponse.json({
      departments: deptRes?.rows || [],
      groups: grpRes?.rows || [],
      roles: roleRes?.rows || [],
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

  const params: any[] = [ws.workspaceId];
  let scopeSql = `1=1`;
  if (!(scope === "company" && canSeeCompany)) {
    params.push(auth.user.userId);
    const uidParam = `$${params.length}`;
    scopeSql = `(
      m.organizer_user_id = ${uidParam}
      OR EXISTS (SELECT 1 FROM calendar_participants p WHERE p.meeting_id = m.id AND p.user_id = ${uidParam})
    )`;
    if (scope === "department" && auth.user.departmentId) {
      params.push(auth.user.departmentId);
      scopeSql = `(m.department_id = $${params.length} OR ${scopeSql})`;
    }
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

  const includeOperations = req.nextUrl.searchParams.get("includeOperations") === "1" || mode === "unified";
  const [res, unifiedData] = await Promise.all([
    query(
      `WITH mtg AS (
         SELECT m.*
         FROM calendar_meetings m
         WHERE m.workspace_id = $1 AND ${scopeSql} ${dateCond}
         ORDER BY m.start_at ASC
         LIMIT $${params.length}
       ),
       parts AS (
         SELECT cp.meeting_id,
                COALESCE(jsonb_agg(jsonb_build_object(
                  'userId', cp.user_id,
                  'name', pu.name,
                  'email', pu.email,
                  'rsvpStatus', cp.rsvp_status,
                  'responseNote', cp.response_note
                )), '[]'::jsonb) AS participants
         FROM calendar_participants cp
         JOIN mtg ON mtg.id = cp.meeting_id
         JOIN users pu ON pu.id = cp.user_id
         GROUP BY cp.meeting_id
       )
       SELECT m.*,
              u.name AS organizer_name,
              u.email AS organizer_email,
              COALESCE(p.participants, '[]'::jsonb) AS participants
       FROM mtg m
       JOIN users u ON u.id = m.organizer_user_id
       LEFT JOIN parts p ON p.meeting_id = m.id
       ORDER BY m.start_at ASC`,
      params
    ),
    includeOperations
      ? getUnifiedCalendarFeed(auth.user, {
          scope,
          startDate: req.nextUrl.searchParams.get("start") || undefined,
          endDate: req.nextUrl.searchParams.get("end") || undefined,
          employeeUserId: req.nextUrl.searchParams.get("employeeUserId") || undefined,
          department: req.nextUrl.searchParams.get("department") || undefined,
          projectId: req.nextUrl.searchParams.get("projectId") || undefined,
          category: req.nextUrl.searchParams.get("category") || undefined,
          overdueOnly: req.nextUrl.searchParams.get("overdueOnly") === "1",
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  return NextResponse.json({
    meetings: res?.rows || [],
    googleSyncResult,
    operationalEvents: unifiedData?.events || [],
    holidays: unifiedData?.holidays || [],
    weeklyOffs: unifiedData?.weeklyOffs || [0],
    operationalSummary: unifiedData?.summary || { total: 0, overdue: 0, upcoming7d: 0, today: 0 },
  });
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
  const rawAction = String(body.action || "schedule").toLowerCase();
  const normalizedAction: "meet_now" | "schedule" | "join_existing_link" =
    rawAction === "meet_now" ? "meet_now" : rawAction === "join_existing_link" ? "join_existing_link" : "schedule";
  const isMeetNow = normalizedAction === "meet_now";
  const isJoinExisting = normalizedAction === "join_existing_link";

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

  const rawPartIds = Array.isArray(body.participantUserIds)
    ? body.participantUserIds
    : Array.isArray(body.participantIds)
    ? body.participantIds
    : [];
  const deptIdsToInvite = [
    ...(body.inviteDepartmentId ? [String(body.inviteDepartmentId)] : []),
    ...(Array.isArray(body.inviteDepartmentIds) ? body.inviteDepartmentIds.map((x: any) => String(x)) : []),
  ].filter(Boolean);
  const groupIdsToInvite = [
    ...(body.inviteGroupId ? [String(body.inviteGroupId)] : []),
    ...(Array.isArray(body.inviteGroupIds) ? body.inviteGroupIds.map((x: any) => String(x)) : []),
  ].filter(Boolean);
  const rolesToInvite = [
    ...(body.inviteRole ? [String(body.inviteRole)] : []),
    ...(Array.isArray(body.inviteRoles) ? body.inviteRoles.map((x: any) => String(x)) : []),
  ].filter(Boolean);

  const created = await createCanonicalMeeting({
    user: auth.user,
    workspaceId: ws.workspaceId,
    action: normalizedAction,
    title,
    description: String(body.description || ""),
    agenda: String(body.agenda || ""),
    meetingType: body.meetingType === "physical" || body.meetingType === "hybrid" ? body.meetingType : "online",
    location: String(body.location || ""),
    startAt,
    endAt,
    timezone: String(body.timezone || "Asia/Kolkata"),
    recurrenceRule: String(body.recurrenceRule || ""),
    durationMinutes: durationMins,
    conversationId: typeof body.conversationId === "string" ? body.conversationId : null,
    participantUserIds: rawPartIds.map((x: any) => String(x)),
    inviteDepartmentIds: deptIdsToInvite,
    inviteGroupIds: groupIdsToInvite,
    inviteRoles: rolesToInvite,
    inviteAllEmployees: body.inviteAllEmployees === true,
    externalInvites: Array.isArray(body.externalInvites) ? body.externalInvites : [],
    manualMeetLink: String(body.manualMeetLink || ""),
    useGoogleMeet: body.useGoogleMeet !== false,
    addAttendeesToGoogleCalendar: body.addAttendeesToGoogleCalendar === true,
    sendZohoInvite: body.sendZohoInvite === true,
    pinAnnouncement: Boolean(body.pinAnnouncement),
    reminderMinutes: Array.isArray(body.reminderMinutes) ? body.reminderMinutes : undefined,
    accessType: body.accessType === "OPEN" ? "OPEN" : "TRUSTED",
    moderation: body.moderation === "ON" ? "ON" : undefined,
    departmentId: body.departmentId || auth.user.departmentId || null,
    idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
  });

  if ("error" in created) {
    return NextResponse.json(
      { error: created.error, code: created.code, connectionState: created.connectionState },
      { status: created.status }
    );
  }
  const holidayWarnings = await checkHolidayOrWeeklyOffWarnings([startAt]).catch(() => []);
  if (created.deduplicated) {
    return NextResponse.json({ meeting: created.meeting, deduplicated: true, holidayWarnings });
  }

  await logAudit(
    auth.user.userId,
    isMeetNow ? "GOOGLE_MEET_SPACE_CREATED" : "CALENDAR_MEETING_CREATED",
    {
      meetingId: created.meeting.id,
      title,
      googleSync: created.sync.status,
      conversationId: created.meeting.conversation_id || null,
      zohoSent: created.zohoInvite?.sentCount || 0,
    },
    { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" }
  );
  return NextResponse.json(
    {
      meeting: created.meeting,
      sync: created.sync,
      connectMessageId: created.connectMessageId,
      zohoInvite: created.zohoInvite,
      holidayWarnings,
    },
    { status: 201 }
  );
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

  if (action === "reschedule_item") {
    if (!checkOriginCsrf(req)) {
      return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
    }
    const sourceTable = String(body.sourceTable || "").trim();
    const sourceId = String(body.sourceId || "").trim();
    const newDate = toIsoDate(body.newDate);
    if (!sourceTable || !sourceId || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      return NextResponse.json({ error: "Valid sourceTable, sourceId, and newDate required." }, { status: 400 });
    }
    const holidayWarnings = await checkHolidayOrWeeklyOffWarnings([newDate]).catch(() => []);
    if (holidayWarnings.length > 0 && body.confirmHolidayException !== true) {
      return NextResponse.json(
        {
          error: `Selected date ${newDate} falls on ${holidayWarnings.map((w) => w.reason).join(", ")}. Confirm exception to proceed.`,
          code: "HOLIDAY_WARNING",
          holidayWarnings,
        },
        { status: 409 }
      );
    }

    const canManage = hasPermission(auth.user, "calendar.manage") || hasPermission(auth.user, "projects.manage") || hasPermission(auth.user, "tasks.manage");
    const rawNewEnd = body.newEndDate ? toIsoDate(body.newEndDate) : "";
    const reasonStr = String(body.reason || "Rescheduled via aCalendar").slice(0, 300);

    if (sourceTable === "erp_tasks") {
      const tRes = await query(`SELECT id, task_no, title, assigned_to_user_id, created_by_user_id, dedupe_key FROM erp_tasks WHERE id = $1 LIMIT 1`, [sourceId]);
      const t = tRes?.rows?.[0];
      if (!t) return NextResponse.json({ error: "Task not found." }, { status: 404 });
      if (!canManage && t.assigned_to_user_id !== auth.user.userId && t.created_by_user_id !== auth.user.userId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      await query(`UPDATE erp_tasks SET due_at = $1::timestamptz, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [`${newDate}T18:00:00+05:30`, sourceId]);
      if (t.dedupe_key && String(t.dedupe_key).startsWith("ordstg:")) {
        const [, ordId, stgKey] = String(t.dedupe_key).split(":");
        await query(`UPDATE erp_order_stage_logs SET revised_target_date = $1::date, updated_by = $2, updated_at = CURRENT_TIMESTAMP WHERE finance_order_id = $3 AND stage_key = $4`, [newDate, auth.user.name, ordId, stgKey]).catch(() => {});
      }
      await logAudit(auth.user.userId, "CALENDAR_ITEM_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "erp_order_stage_logs") {
      if (!canManage && !hasPermission(auth.user, "finance.orders")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const sRes = await query(`SELECT finance_order_id, stage_key, revised_target_date, planned_date, revision_history_json FROM erp_order_stage_logs WHERE id = $1 LIMIT 1`, [sourceId]);
      const s = sRes?.rows?.[0];
      if (!s) return NextResponse.json({ error: "Stage not found." }, { status: 404 });
      const prev = toIsoDate(s.revised_target_date || s.planned_date);
      const revHist = Array.isArray(s.revision_history_json) ? [...s.revision_history_json] : [];
      if (prev && prev !== newDate) {
        revHist.push({ previousDate: prev, revisedDate: newDate, reason: reasonStr, changedBy: auth.user.name, changedAt: new Date().toISOString() });
      }
      await query(
        `UPDATE erp_order_stage_logs SET revised_target_date = $1::date, revision_history_json = $2::jsonb, updated_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
        [newDate, JSON.stringify(revHist), auth.user.name, sourceId]
      );
      await query(
        `UPDATE erp_tasks SET due_at = $1::timestamptz, updated_at = CURRENT_TIMESTAMP WHERE dedupe_key = $2 AND status NOT IN ('Cancelled')`,
        [`${newDate}T18:00:00+05:30`, `ordstg:${s.finance_order_id}:${s.stage_key}`]
      ).catch(() => {});
      if (s.stage_key === "installation") {
        await query(
          `UPDATE finance_orders SET planned_install_start_date = $1::date, planned_install_end_date = COALESCE(NULLIF($2,'')::date, $1::date), updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [newDate, rawNewEnd, s.finance_order_id]
        ).catch(() => {});
        await query(
          `UPDATE installation_handovers SET installation_schedule_date = $1 WHERE finance_order_id = $2`,
          [newDate, s.finance_order_id]
        ).catch(() => {});
      }
      await logAudit(auth.user.userId, "CALENDAR_STAGE_RESCHEDULED", { sourceTable, sourceId, orderId: s.finance_order_id, stageKey: s.stage_key, prevDate: prev, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "finance_orders" || sourceTable === "installation_handovers") {
      if (!canManage && !hasPermission(auth.user, "finance.orders") && !hasPermission(auth.user, "service.manage")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      let targetOrderId = sourceTable === "finance_orders" ? sourceId : null;
      if (sourceTable === "installation_handovers") {
        const ihRes = await query(`SELECT finance_order_id, installation_schedule_date FROM installation_handovers WHERE id = $1 LIMIT 1`, [sourceId]);
        if (!ihRes?.rows?.[0]) return NextResponse.json({ error: "Handover not found." }, { status: 404 });
        targetOrderId = ihRes.rows[0].finance_order_id || null;
        await query(`UPDATE installation_handovers SET installation_schedule_date = $1 WHERE id = $2`, [newDate, sourceId]);
      }
      if (targetOrderId) {
        const oRes = await query(`SELECT planned_install_start_date, planned_install_end_date FROM finance_orders WHERE id = $1 LIMIT 1`, [targetOrderId]);
        if (oRes?.rows?.[0]) {
          const o = oRes.rows[0];
          const oldStart = toIsoDate(o.planned_install_start_date);
          const oldEnd = toIsoDate(o.planned_install_end_date);
          let effEnd = rawNewEnd && rawNewEnd >= newDate ? rawNewEnd : newDate;
          if (!rawNewEnd && oldStart && oldEnd && oldEnd > oldStart) {
            const diffDays = Math.round((new Date(`${oldEnd}T00:00:00Z`).getTime() - new Date(`${oldStart}T00:00:00Z`).getTime()) / 86400000);
            const nd = new Date(`${newDate}T00:00:00Z`);
            nd.setUTCDate(nd.getUTCDate() + Math.max(0, Math.min(90, diffDays)));
            effEnd = nd.toISOString().slice(0, 10);
          }
          await query(
            `UPDATE finance_orders SET planned_install_start_date = $1::date, planned_install_end_date = $2::date, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [newDate, effEnd, targetOrderId]
          );
          await query(
            `UPDATE installation_handovers SET installation_schedule_date = $1 WHERE finance_order_id = $2`,
            [newDate, targetOrderId]
          ).catch(() => {});
          await query(
            `UPDATE erp_order_stage_logs SET revised_target_date = $1::date, planned_start_date = COALESCE(planned_start_date, $2::date), updated_by = $3, updated_at = CURRENT_TIMESTAMP
             WHERE finance_order_id = $4 AND stage_key = 'installation'`,
            [effEnd, newDate, auth.user.name, targetOrderId]
          ).catch(() => {});
          await query(
            `UPDATE erp_tasks SET due_at = $1::timestamptz, updated_at = CURRENT_TIMESTAMP WHERE dedupe_key = $2 AND status NOT IN ('Cancelled')`,
            [`${effEnd}T18:00:00+05:30`, `ordstg:${targetOrderId}:installation`]
          ).catch(() => {});
        }
      }
      await logAudit(auth.user.userId, "CALENDAR_INSTALLATION_RESCHEDULED", { sourceTable, sourceId, orderId: targetOrderId, newDate, newEndDate: rawNewEnd || newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "erp_projects") {
      if (!canManage) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE erp_projects SET target_date = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [rawNewEnd || newDate, sourceId]);
      await query(
        `UPDATE erp_tasks SET due_at = $1::timestamptz, updated_at = CURRENT_TIMESTAMP WHERE entity_type = 'project' AND entity_id = $2 AND status NOT IN ('Cancelled')`,
        [`${rawNewEnd || newDate}T18:00:00+05:30`, sourceId]
      ).catch(() => {});
      await logAudit(auth.user.userId, "CALENDAR_PROJECT_RESCHEDULED", { sourceTable, sourceId, newDate: rawNewEnd || newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate: rawNewEnd || newDate, holidayWarnings });
    }
    if (sourceTable === "purchase_orders") {
      if (!canManage && !hasPermission(auth.user, "purchase_order.create")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE purchase_orders SET expected_delivery_date = $1::date, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_PO_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "service_tickets") {
      if (!canManage && !hasPermission(auth.user, "service.manage")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE service_tickets SET scheduled_visit_date = $1::date WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_SERVICE_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "crm_site_visits") {
      if (!canManage && !hasPermission(auth.user, "crm.manage") && !hasPermission(auth.user, "crm.view")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE crm_site_visits SET visit_date = $1 WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_VISIT_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "project_drawings") {
      if (!canManage && !hasPermission(auth.user, "drawings.approve")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE project_drawings SET target_approval_date = $1 WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_DRAWING_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "production_work_orders") {
      if (!canManage && !hasPermission(auth.user, "manufacture.manage")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE production_work_orders SET target_date = $1 WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_WO_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    if (sourceTable === "dispatch_challans") {
      if (!canManage && !hasPermission(auth.user, "dispatch.manage")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      await query(`UPDATE dispatch_challans SET challan_date = $1::date, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [newDate, sourceId]);
      await logAudit(auth.user.userId, "CALENDAR_CHALLAN_RESCHEDULED", { sourceTable, sourceId, newDate, reason: reasonStr }, { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newDate, holidayWarnings });
    }
    return NextResponse.json({ error: "Rescheduling not supported for this record type." }, { status: 400 });
  }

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
    // Strict organizer boundary: only the organizer may modify their Google Calendar event (no admin impersonation)
    if (mtg.google_event_id && mtg.organizer_user_id === auth.user.userId) {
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
        actorUserId: auth.user.userId,
        sendUpdates: "none",
      });
      syncStatus = s.status;
      syncErr = s.error || null;
    }
    await query(
      `UPDATE calendar_meetings
       SET title = COALESCE($8, title),
           start_at = $1, end_at = $2, manual_meet_link = COALESCE($3, manual_meet_link),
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
        body.title ? String(body.title).slice(0, 240) : null,
      ]
    );
    // Cancel stale reminder jobs and reschedule for new times
    await query(
      `UPDATE background_jobs SET status = 'cancelled', updated_at = NOW()
       WHERE job_type = 'calendar_reminder_dispatch' AND idempotency_key LIKE $1 AND status IN ('pending','retry')`,
      [`mtg_rem:${meetingId}%`]
    ).catch(() => {});
    const remOffsets: number[] =
      Array.isArray(mtg.reminder_minutes) && mtg.reminder_minutes.length > 0
        ? mtg.reminder_minutes.map((x: any) => Math.max(5, Number(x) || 15))
        : [15, 5];
    for (const offsetMins of remOffsets) {
      await enqueueJob({
        workspaceId: ws.workspaceId,
        jobType: "calendar_reminder_dispatch",
        idempotencyKey: `mtg_rem:${meetingId}:${offsetMins}:${startAt.getTime()}`,
        payload: { meetingId, offsetMins },
        runAfter: new Date(Math.max(Date.now(), startAt.getTime() - offsetMins * 60_000)),
        createdBy: mtg.organizer_user_id || auth.user.userId,
      }).catch(() => {});
    }
    await updateConversationMeetingCards({
      meetingId,
      bodyText: `Rescheduled Meeting: ${body.title ? String(body.title) : mtg.title}`,
      status: "rescheduled",
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      title: body.title ? String(body.title) : undefined,
    });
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
    if (mtg.google_event_id && mtg.organizer_user_id === auth.user.userId) {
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
        actorUserId: auth.user.userId,
        sendUpdates: "none",
      });
    }
    await query(`UPDATE calendar_meetings SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [meetingId]);
    await query(
      `UPDATE background_jobs SET status = 'cancelled', updated_at = NOW()
       WHERE job_type = 'calendar_reminder_dispatch' AND idempotency_key LIKE $1 AND status IN ('pending','retry')`,
      [`mtg_rem:${meetingId}%`]
    ).catch(() => {});
    await updateConversationMeetingCards({
      meetingId,
      bodyText: `Cancelled Meeting: ${mtg.title}`,
      status: "cancelled",
    });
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

  if (action === "manage_participants") {
    const addUserIds: string[] = Array.isArray(body.addUserIds)
      ? body.addUserIds.map((x: any) => String(x).trim()).filter(Boolean)
      : [];
    const removeUserIds: string[] = Array.isArray(body.removeUserIds)
      ? body.removeUserIds.map((x: any) => String(x).trim()).filter((id: string) => id && id !== mtg.organizer_user_id)
      : [];

    if (addUserIds.length > 0) {
      const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, addUserIds);
      if (!memCheck.valid) {
        return NextResponse.json({ error: "All added participants must be active workspace members." }, { status: 403 });
      }
      for (const uid of addUserIds) {
        const insP = await query(
          `INSERT INTO calendar_participants (meeting_id, user_id, rsvp_status)
           VALUES ($1,$2,'pending') ON CONFLICT DO NOTHING RETURNING user_id`,
          [meetingId, uid]
        );
        if (insP && insP.rows.length > 0 && uid !== auth.user.userId) {
          await createCentralNotification({
            workspaceId: ws.workspaceId,
            targetUserId: uid,
            title: `Meeting Invite: ${mtg.title}`,
            message: `${auth.user.name} added you to "${mtg.title}" on ${new Date(mtg.start_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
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

    if (removeUserIds.length > 0) {
      await query(
        `DELETE FROM calendar_participants WHERE meeting_id = $1 AND user_id = ANY($2::text[])`,
        [meetingId, removeUserIds]
      );
      for (const uid of removeUserIds) {
        await createCentralNotification({
          workspaceId: ws.workspaceId,
          targetUserId: uid,
          title: `Meeting Access Updated: ${mtg.title}`,
          message: `You have been removed from AVEN360 calendar reminders for "${mtg.title}".`,
          module: "calendar",
          category: "meeting_update",
          recordRef: meetingId,
          linkView: "calendar",
          createdByUserId: auth.user.userId,
        });
      }
    }
    return NextResponse.json({
      success: true,
      addedCount: addUserIds.length,
      removedCount: removeUserIds.length,
      note:
        removeUserIds.length > 0
          ? "Removed participants no longer see this meeting in AVEN360; previously shared external Google Meet links are subject to Google Meet host controls."
          : undefined,
    });
  }

  if (action === "retry_google_sync") {
    if (mtg.organizer_user_id !== auth.user.userId) {
      return NextResponse.json(
        { error: "Only the meeting organizer can synchronize this event with their Google account." },
        { status: 403 }
      );
    }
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
    if (mtg.organizer_user_id !== auth.user.userId) {
      return NextResponse.json(
        { error: "Only the meeting organizer can modify Google Meet host controls." },
        { status: 403 }
      );
    }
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
      actorUserId: auth.user.userId,
      spaceName,
      accessType,
    });
    if (!ctrlRes.success) {
      return NextResponse.json({ error: ctrlRes.error || "Host control update failed." }, { status: 400 });
    }
    return NextResponse.json({ success: true, accessType: ctrlRes.accessType });
  }

  if (action === "send_invitations" || action === "retry_failed_invitations") {
    if (action === "retry_failed_invitations") {
      const prevDelivery = await readSettingJson<{ failedRecipients?: string[] }>(`mtg_invite_delivery:${meetingId}`);
      const failedList = Array.isArray(prevDelivery?.failedRecipients) ? prevDelivery.failedRecipients : [];
      if (failedList.length === 0) {
        return NextResponse.json({ success: true, zohoInvite: { attempted: 0, sentCount: 0, failedCount: 0, failedRecipients: [] } });
      }
      const zohoMailbox = await resolveZohoSendMailbox(auth.user);
      if (!zohoMailbox) {
        return NextResponse.json(
          {
            error: "Official Zoho Mail invitation unavailable: no authorized company Zoho mailbox is assigned to your account.",
            code: "ZOHO_MAILBOX_UNAVAILABLE",
          },
          { status: 400 }
        );
      }
      const googleIdentity = await getEmployeeGoogleIdentityStatus(
        mtg.organizer_user_id || auth.user.userId,
        auth.user.email
      ).catch(() => null);
      const zohoInvite = await sendOfficialMeetingZohoInvitations({
        user: auth.user,
        meetingId,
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
        recipients: failedList,
      });
      return NextResponse.json({ success: true, zohoInvite, retriedOnlyFailed: true });
    }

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
    const zohoInvite = await sendOfficialMeetingZohoInvitations({
      user: auth.user,
      meetingId,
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
