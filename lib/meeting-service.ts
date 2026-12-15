import crypto from "crypto";
import { query } from "./db";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import { verifyWorkspaceMembershipForUsers } from "./workspace";
import {
  getEmployeeGoogleIdentityStatus,
  syncMeetingWithGoogleCalendar,
} from "./google-calendar";
import {
  createGoogleMeetSpace,
  extractMeetCodeFromUrl,
  isValidGoogleMeetUrl,
} from "./google-meet";
import { createCentralNotification } from "./notifications";
import { enqueueJob } from "./job-queue";
import { inspectUserMailboxes } from "./mail-auth";
import { isZohoMockEnabled, zohoFetch } from "./zoho-mail";
import { isPreviewLiveMailBlocked } from "./app-origin";
import { prepareOutgoingInlineImages } from "./mail-inline-images";
import { resolveSignaturePlaceholders } from "./signature-templates";
import { writeSettingJson } from "./settings-store";
import type { SessionData } from "./auth";

function escHtml(v: string): string {
  return String(v || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function resolveZohoSendMailbox(user: SessionData) {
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
        !/@(gmail|googlemail)\.com$/i.test(String(m.emailAddress || "").trim()) &&
        (String(m.connectionStatus || "").toLowerCase() === "connected" || isZohoMockEnabled())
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

async function resolveOrganizerEmailSignatureHtml(params: {
  mailboxId: string;
  organizerEmail: string;
  organizerName: string;
}): Promise<string> {
  try {
    const sigRes = await query(
      `SELECT html_content, mailbox_id, assigned_mailbox_ids, user_email, is_default
       FROM email_signatures
       WHERE COALESCE(is_disabled, false) = false
       ORDER BY is_default DESC, updated_at DESC
       LIMIT 20`,
      []
    ).catch(() => null);
    const rows = sigRes?.rows || [];
    const mbxSpecific = rows.find(
      (r: any) =>
        r.mailbox_id === params.mailboxId ||
        (Array.isArray(r.assigned_mailbox_ids) && r.assigned_mailbox_ids.includes(params.mailboxId))
    );
    const userSpecific = rows.find(
      (r: any) => r.user_email && String(r.user_email).toLowerCase() === params.organizerEmail.toLowerCase()
    );
    const defSig = rows.find((r: any) => r.is_default) || rows[0];
    const picked = mbxSpecific || userSpecific || defSig;
    if (picked?.html_content) {
      return resolveSignaturePlaceholders(String(picked.html_content), {
        email: params.organizerEmail,
        name: params.organizerName,
        companyName: "Aven Industrial Automation",
      });
    }
  } catch {}
  return `<div data-aven-signature="1" style="font-family:Verdana,sans-serif;font-size:10pt;color:#18181b;"><p style="margin:0 0 4px 0;">Regards,</p><p style="margin:0 0 6px 0;"><strong>${escHtml(params.organizerName)}</strong><br/>Aven Industrial Automation</p><img src="/assets/logo.png" alt="AVEN360" style="height:42px;width:auto;display:block;" /></div>`;
}

export async function sendOfficialMeetingZohoInvitations(params: {
  user: SessionData;
  meetingId: string;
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
  updateKind?: "invite" | "reschedule" | "cancelled";
}): Promise<{
  attempted: number;
  sentCount: number;
  failedCount: number;
  failedRecipients: string[];
  senderEmail: string;
  skippedReason?: string;
}> {
  const selfEmails = new Set([
    params.organizerEmail.trim().toLowerCase(),
    params.fromAddress.trim().toLowerCase(),
  ]);
  const uniqueRecipients = Array.from(
    new Set(
      params.recipients
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && !selfEmails.has(e))
    )
  ).slice(0, 50);

  if (uniqueRecipients.length === 0) {
    return {
      attempted: 0,
      sentCount: 0,
      failedCount: 0,
      failedRecipients: [],
      senderEmail: params.fromAddress,
    };
  }
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    return {
      attempted: uniqueRecipients.length,
      sentCount: 0,
      failedCount: 0,
      failedRecipients: [],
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

  const kindLabel =
    params.updateKind === "reschedule"
      ? "Rescheduled Meeting"
      : params.updateKind === "cancelled"
      ? "Meeting Cancelled"
      : "Meeting Invitation";

  const subject = `${kindLabel}: ${params.title}`;
  const sigHtml = await resolveOrganizerEmailSignatureHtml({
    mailboxId: params.mailboxId,
    organizerEmail: params.fromAddress,
    organizerName: params.organizerName,
  });

  const rawHtml = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;background:#ffffff;color:#09090b;">
      <div style="background:#09090b;color:#ffffff;padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#a1a1aa;">AVEN360 · ${escHtml(kindLabel)}</div>
          <div style="font-size:16px;font-weight:700;margin-top:4px;">${escHtml(params.title)}</div>
        </div>
        <img src="/assets/logo.png" alt="AVEN360" style="height:28px;width:auto;background:#ffffff;border-radius:6px;padding:3px 6px;" />
      </div>
      <div style="padding:18px 20px;font-size:13.5px;line-height:1.55;">
        <p style="margin:0 0 8px 0;"><strong>Organizer:</strong> ${escHtml(params.organizerName)} (${escHtml(params.fromAddress)})</p>
        ${params.googleOrganizerEmail ? `<p style="margin:0 0 12px 0;font-size:12px;color:#52525b;"><strong>Google Meet Host:</strong> ${escHtml(params.googleOrganizerEmail)}</p>` : ""}
        <p style="margin:0 0 12px 0;"><strong>Schedule:</strong> ${escHtml(whenLabel)}</p>
        ${params.location ? `<p style="margin:0 0 12px 0;"><strong>Location:</strong> ${escHtml(params.location)}</p>` : ""}
        ${params.agenda ? `<p style="margin:0 0 14px 0;"><strong>Agenda:</strong><br/>${escHtml(params.agenda).replace(/\n/g, "<br/>")}</p>` : ""}
        ${
          params.meetLink && params.updateKind !== "cancelled"
            ? `<div style="margin:16px 0;"><a href="${escHtml(params.meetLink)}" style="display:inline-block;padding:10px 16px;background:#09090b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;">Join Google Meet</a><div style="font-size:11px;color:#52525b;margin-top:6px;">${escHtml(params.meetLink)}</div></div>`
            : ""
        }
        <div style="margin-top:18px;padding-top:14px;border-top:1px solid #e4e4e7;">${sigHtml}</div>
      </div>
    </div>
  `.trim();

  // Embed signature & company logos as real inline CID attachments once for all recipients in this batch
  const inlinePrepared = await prepareOutgoingInlineImages({
    html: rawHtml,
    mailboxId: params.mailboxId,
    user: params.user,
    mockMode: isZohoMockEnabled(),
  });
  const finalHtml = inlinePrepared.html || rawHtml;

  let sentCount = 0;
  let failedCount = 0;
  const failedRecipients: string[] = [];
  const deliveryMap: Record<string, "sent" | "failed"> = {};

  for (const toAddress of uniqueRecipients) {
    try {
      if (!isZohoMockEnabled()) {
        const zPayload: Record<string, any> = {
          fromAddress: params.fromAddress,
          toAddress,
          subject,
          content: finalHtml,
          mailFormat: "html",
          askReceipt: "no",
        };
        if (inlinePrepared.inlineAttachments.length > 0) {
          zPayload.attachments = inlinePrepared.inlineAttachments;
        }
        await zohoFetch(params.mailboxId, "/messages", {
          method: "POST",
          body: zPayload,
        });
      }
      sentCount++;
      deliveryMap[toAddress] = "sent";
    } catch {
      failedCount++;
      failedRecipients.push(toAddress);
      deliveryMap[toAddress] = "failed";
    }
  }

  // Persist per-recipient invite status keyed to meetingId so retry only resends failed recipients
  await writeSettingJson(
    `mtg_invite_delivery:${params.meetingId}`,
    {
      meetingId: params.meetingId,
      senderEmail: params.fromAddress,
      delivery: deliveryMap,
      failedRecipients,
      updatedAt: new Date().toISOString(),
    },
    params.organizerEmail
  ).catch(() => {});

  return {
    attempted: uniqueRecipients.length,
    sentCount,
    failedCount,
    failedRecipients,
    senderEmail: params.fromAddress,
  };
}

export async function postMeetingCardToConversation(params: {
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

export async function updateConversationMeetingCards(params: {
  meetingId: string;
  bodyText: string;
  status: string;
  startAt?: string;
  endAt?: string;
  title?: string;
}) {
  try {
    const res = await query(
      `SELECT id, erp_refs FROM connect_messages WHERE client_msg_id = $1 LIMIT 10`,
      [`meet_card_${params.meetingId}`.slice(0, 115)]
    );
    for (const row of res?.rows || []) {
      const refs = Array.isArray(row.erp_refs) ? row.erp_refs : [];
      const nextRefs = refs.map((r: any) =>
        r?.type === "google_meet" && r?.meetingId === params.meetingId
          ? {
              ...r,
              status: params.status,
              ...(params.startAt ? { startAt: params.startAt } : {}),
              ...(params.endAt ? { endAt: params.endAt } : {}),
              ...(params.title ? { title: params.title } : {}),
            }
          : r
      );
      await query(
        `UPDATE connect_messages SET body_text = $1, erp_refs = $2::jsonb WHERE id = $3`,
        [params.bodyText.slice(0, 240), JSON.stringify(nextRefs), row.id]
      );
    }
  } catch {}
}

export async function createCanonicalMeeting(params: {
  user: SessionData;
  workspaceId: string;
  action: "meet_now" | "schedule" | "join_existing_link" | "instant_call";
  callMode?: "audio" | "video";
  title: string;
  description?: string;
  agenda?: string;
  meetingType?: "online" | "physical" | "hybrid";
  location?: string;
  startAt: string;
  endAt: string;
  timezone?: string;
  recurrenceRule?: string;
  durationMinutes?: number;
  conversationId?: string | null;
  participantUserIds?: string[];
  inviteDepartmentIds?: string[];
  inviteGroupIds?: string[];
  inviteRoles?: string[];
  inviteAllEmployees?: boolean;
  externalInvites?: string[];
  manualMeetLink?: string;
  useGoogleMeet?: boolean;
  addAttendeesToGoogleCalendar?: boolean;
  sendZohoInvite?: boolean;
  pinAnnouncement?: boolean;
  reminderMinutes?: number[];
  accessType?: "OPEN" | "TRUSTED";
  moderation?: "ON" | "OFF";
  departmentId?: string | null;
  idempotencyKey?: string;
  suppressMeetCard?: boolean;
}): Promise<
  | {
      ok: true;
      deduplicated?: boolean;
      meeting: any;
      sync: {
        synced: boolean;
        status: "synced" | "local_only" | "sync_failed";
        meetLink?: string | null;
        googleEventId?: string | null;
        googleConferenceId?: string | null;
        error?: string;
        meetSpaceName?: string;
        accessType?: string;
      };
      connectMessageId: string | null;
      zohoInvite: any;
      invitedUserIds: string[];
      googleIdentityEmail: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code: string;
      connectionState?: string;
    }
> {
  const { user, workspaceId, action } = params;
  const isMeetNow = action === "meet_now" || action === "instant_call";
  const isJoinExisting = action === "join_existing_link";

  const startDate = new Date(params.startAt);
  const endDate = new Date(params.endAt);
  if (!params.title.trim() || Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return { ok: false, status: 400, error: "Title, valid start time, and end time are required.", code: "INVALID_INPUT" };
  }
  if (!isMeetNow && !isJoinExisting && startDate.getTime() < Date.now() - 120_000) {
    return {
      ok: false,
      status: 400,
      error: "Cannot schedule a meeting in the past. Select an upcoming IST date and time.",
      code: "PAST_MEETING_FORBIDDEN",
    };
  }

  const meetingId = `mtg_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const idemKey = String(params.idempotencyKey || `${user.userId}:${meetingId}`).slice(0, 115);

  const dup = await query(`SELECT * FROM calendar_meetings WHERE idempotency_key = $1 LIMIT 1`, [idemKey]);
  if (dup && dup.rows.length > 0) {
    const existing = dup.rows[0];
    return {
      ok: true,
      deduplicated: true,
      meeting: existing,
      sync: {
        synced: existing.google_sync_status === "synced",
        status: existing.google_sync_status || "local_only",
        meetLink: existing.meet_link || null,
        googleEventId: existing.google_event_id || null,
        googleConferenceId: existing.google_conference_id || null,
      },
      connectMessageId: null,
      zohoInvite: null,
      invitedUserIds: [],
      googleIdentityEmail: "",
    };
  }

  let participantIds: string[] = Array.isArray(params.participantUserIds)
    ? params.participantUserIds.map((x) => String(x)).filter(Boolean)
    : [];
  const conversationId = params.conversationId?.trim() ? params.conversationId.trim() : null;

  const canPublishAnnouncements =
    isCanonicalAdminSubject(user) || hasPermission(user, "connect.announcements");

  if (params.inviteAllEmployees === true && (canPublishAnnouncements || hasPermission(user, "calendar.manage"))) {
    const allEmpRes = await query(
      `SELECT u.id FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE LOWER(COALESCE(u.status, 'active')) = 'active'
         AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
       LIMIT 250`,
      [workspaceId]
    ).catch(() => null);
    for (const r of allEmpRes?.rows || []) participantIds.push(String(r.id));
  }

  const deptIds = Array.from(new Set((params.inviteDepartmentIds || []).map(String).filter(Boolean)));
  if (deptIds.length > 0) {
    const dUsers = await query(
      `SELECT u.id FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE u.department_id = ANY($2::text[]) AND LOWER(COALESCE(u.status, 'active')) = 'active' AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
       LIMIT 200`,
      [workspaceId, deptIds]
    ).catch(() => null);
    for (const r of dUsers?.rows || []) participantIds.push(String(r.id));
  }

  const roleList = Array.from(
    new Set((params.inviteRoles || []).map((r) => String(r).trim().toLowerCase()).filter(Boolean))
  );
  if (roleList.length > 0) {
    const rUsers = await query(
      `SELECT u.id FROM users u
       LEFT JOIN custom_roles cr ON cr.id = u.custom_role_id
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       WHERE (LOWER(COALESCE(u.role, '')) = ANY($2::text[]) OR LOWER(COALESCE(cr.slug, '')) = ANY($2::text[]))
         AND LOWER(COALESCE(u.status, 'active')) = 'active' AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
       LIMIT 200`,
      [workspaceId, roleList]
    ).catch(() => null);
    for (const r of rUsers?.rows || []) participantIds.push(String(r.id));
  }

  const groupIds = Array.from(new Set((params.inviteGroupIds || []).map(String).filter(Boolean)));
  if (groupIds.length > 0) {
    const gUsers = await query(
      `SELECT cp.user_id
       FROM connect_participants cp
       JOIN connect_conversations c ON c.id = cp.conversation_id
       WHERE cp.conversation_id = ANY($1::text[]) AND c.workspace_id = $2 AND cp.is_active = true
       LIMIT 200`,
      [groupIds, workspaceId]
    ).catch(() => null);
    for (const r of gUsers?.rows || []) participantIds.push(String(r.user_id));
  }

  if (
    conversationId &&
    !isMeetNow &&
    participantIds.length === 0 &&
    deptIds.length === 0 &&
    roleList.length === 0 &&
    groupIds.length === 0 &&
    params.inviteAllEmployees !== true
  ) {
    const cUsers = await query(
      `SELECT cp.user_id
       FROM connect_participants cp
       JOIN connect_conversations c ON c.id = cp.conversation_id
       WHERE cp.conversation_id = $1 AND c.workspace_id = $2 AND c.conv_type <> 'announcement' AND cp.is_active = true
         AND EXISTS (SELECT 1 FROM connect_participants me WHERE me.conversation_id = c.id AND me.user_id = $3 AND me.is_active = true)
       LIMIT 100`,
      [conversationId, workspaceId, user.userId]
    ).catch(() => null);
    for (const r of cUsers?.rows || []) participantIds.push(String(r.user_id));
  }

  participantIds = Array.from(new Set(participantIds.filter(Boolean)));
  const memCheck = await verifyWorkspaceMembershipForUsers(workspaceId, participantIds);
  if (!memCheck.valid) {
    return {
      ok: false,
      status: 403,
      error: "All invited employees must be active workspace members.",
      code: "UNAUTHORIZED_PARTICIPANTS",
    };
  }

  const allParticipants = Array.from(new Set([user.userId, ...participantIds]));
  const invitedEmployeesOnly = allParticipants.filter((uid) => uid !== user.userId);
  const meetingType: "online" | "physical" | "hybrid" =
    params.meetingType === "physical" || params.meetingType === "hybrid" ? params.meetingType : "online";
  const externalInvites: string[] = Array.isArray(params.externalInvites)
    ? params.externalInvites
        .map((x) => String(x).trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e))
        .slice(0, 30)
    : [];

  const attendeeEmailRes = invitedEmployeesOnly.length
    ? await query(`SELECT email FROM users WHERE id = ANY($1::text[])`, [invitedEmployeesOnly])
    : null;
  const attendeeEmails = Array.from(
    new Set(
      [...(attendeeEmailRes?.rows || []).map((r: any) => r.email), ...externalInvites]
        .map((e) => String(e || "").trim())
        .filter((e) => e && e.toLowerCase() !== String(user.email || "").trim().toLowerCase())
    )
  );

  const googleIdentity = await getEmployeeGoogleIdentityStatus(user.userId, user.email).catch(() => null);
  const wantsGoogleRoom = !isJoinExisting && meetingType !== "physical" && params.useGoogleMeet !== false;

  // Enforce per-employee Google authorization before attempting Google Meet space creation
  if (wantsGoogleRoom && isMeetNow && (!googleIdentity?.connected || googleIdentity?.identityMismatch)) {
    const isMockBypass =
      process.env.GOOGLE_MOCK_MODE === "true" &&
      process.env.VERCEL_ENV !== "production" &&
      process.env.GOOGLE_ENFORCE_CONNECTION_IN_MOCK !== "true" &&
      !googleIdentity?.identityMismatch;
    if (!isMockBypass) {
      return {
        ok: false,
        status: 400,
        code: googleIdentity?.identityMismatch
          ? "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
          : "GOOGLE_EMPLOYEE_NOT_CONNECTED",
        connectionState: googleIdentity?.connectionState || "not_connected",
        error:
          googleIdentity?.mismatchReason ||
          "Connect your official Google Account once before hosting Google Meet.",
      };
    }
  }

  let manualMeetLink = String(params.manualMeetLink || "").trim();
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
      return {
        ok: false,
        status: 400,
        error: "Please enter a valid Google Meet link (https://meet.google.com/...).",
        code: "INVALID_MEET_LINK",
      };
    }
    syncRes = {
      synced: false,
      status: "local_only",
      meetLink: manualMeetLink,
      googleConferenceId: extractMeetCodeFromUrl(manualMeetLink),
    };
  } else if (isMeetNow) {
    const spaceRes = await createGoogleMeetSpace({
      actorEmail: user.email,
      actorUserId: user.userId,
      accessType: externalInvites.length > 0 || params.accessType === "OPEN" ? "OPEN" : "TRUSTED",
      moderation: params.moderation === "ON" ? "ON" : undefined,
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
      const calFallback = await syncMeetingWithGoogleCalendar({
        action: "upsert",
        meeting: {
          id: meetingId,
          title: params.title.trim(),
          description: String(params.description || ""),
          agenda: String(params.agenda || ""),
          location: String(params.location || ""),
          meetingType: "online",
          startAt: startDate.toISOString(),
          endAt: endDate.toISOString(),
          timezone: String(params.timezone || "Asia/Kolkata"),
          attendeeEmails: params.addAttendeesToGoogleCalendar === true ? attendeeEmails : [],
        },
        actorEmail: user.email,
        actorUserId: user.userId,
        sendUpdates: "none",
      });
      if (calFallback.synced && calFallback.meetLink) {
        syncRes = calFallback;
      } else {
        return {
          ok: false,
          status: 400,
          error: spaceRes.error || calFallback.error || "Unable to create Google Meet space.",
          code: "GOOGLE_MEET_FAILED",
        };
      }
    } else {
      return {
        ok: false,
        status: 400,
        error: spaceRes.error || "Google Meet space creation failed. Connect your official Google account first.",
        code: spaceRes.authRequired ? "GOOGLE_EMPLOYEE_NOT_CONNECTED" : "GOOGLE_MEET_FAILED",
      };
    }
  } else if (wantsGoogleRoom) {
    // Scheduled meeting: require valid employee Google authorization (never fall back to personal Gmail)
    if (
      !googleIdentity?.connected &&
      !(process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production" && process.env.GOOGLE_ENFORCE_CONNECTION_IN_MOCK !== "true")
    ) {
      return {
        ok: false,
        status: 400,
        code: googleIdentity?.identityMismatch
          ? "GOOGLE_IDENTITY_VERIFICATION_REQUIRED"
          : "GOOGLE_EMPLOYEE_NOT_CONNECTED",
        connectionState: googleIdentity?.connectionState || "not_connected",
        error:
          googleIdentity?.mismatchReason ||
          "Connect your official Google Account once before scheduling a Google Meet.",
      };
    }

    syncRes = await syncMeetingWithGoogleCalendar({
      action: "upsert",
      meeting: {
        id: meetingId,
        title: params.title.trim(),
        description: String(params.description || ""),
        agenda: String(params.agenda || ""),
        location: String(params.location || ""),
        meetingType,
        startAt: startDate.toISOString(),
        endAt: endDate.toISOString(),
        timezone: String(params.timezone || "Asia/Kolkata"),
        attendeeEmails: params.addAttendeesToGoogleCalendar === true ? attendeeEmails : [],
      },
      actorEmail: user.email,
      actorUserId: user.userId,
      sendUpdates: "none",
    });

    // If Calendar API lacks Meet conference link or fails, try direct Google Meet REST v2 space creation cleanly
    if ((!syncRes.synced || !syncRes.meetLink) && googleIdentity?.hasMeetCreateScope) {
      const spaceRes = await createGoogleMeetSpace({
        actorEmail: user.email,
        actorUserId: user.userId,
        accessType: externalInvites.length > 0 || params.accessType === "OPEN" ? "OPEN" : "TRUSTED",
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
      }
    }
  }

  const effectiveMeetLink = syncRes.meetLink || manualMeetLink || "";
  const defaultReminders =
    Array.isArray(params.reminderMinutes) && params.reminderMinutes.length > 0
      ? Array.from(new Set(params.reminderMinutes.map((x) => Math.max(5, Math.min(1440, Number(x) || 15))))).sort((a, b) => b - a)
      : [15, 5];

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
      workspaceId,
      params.title.trim().slice(0, 240),
      String(params.description || "").slice(0, 2000),
      String(params.agenda || "").slice(0, 2000),
      meetingType,
      String(params.location || "").slice(0, 240),
      startDate.toISOString(),
      endDate.toISOString(),
      String(params.timezone || "Asia/Kolkata"),
      String(params.recurrenceRule || "").slice(0, 100),
      effectiveMeetLink,
      manualMeetLink,
      syncRes.googleEventId || null,
      syncRes.googleConferenceId || null,
      syncRes.status,
      syncRes.error || null,
      JSON.stringify(defaultReminders),
      JSON.stringify(externalInvites),
      user.userId,
      params.departmentId || user.departmentId || null,
      conversationId,
      idemKey,
    ]
  );

  for (const uid of allParticipants) {
    await query(
      `INSERT INTO calendar_participants (meeting_id, user_id, rsvp_status)
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [meetingId, uid, uid === user.userId ? "accepted" : "pending"]
    );
    if (uid !== user.userId && action !== "instant_call") {
      await createCentralNotification({
        workspaceId,
        targetUserId: uid,
        title: isMeetNow ? `Instant Google Meet: ${params.title.trim()}` : `Meeting Invite: ${params.title.trim()}`,
        message: `${user.name} invited you on ${startDate.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
        module: "calendar",
        category: "meeting_invite",
        recordRef: meetingId,
        linkView: "connect",
        linkRef: `meeting:${meetingId}`,
        createdByUserId: user.userId,
      });
    }
  }

  let connectMessageId: string | null = null;
  if (
    !params.suppressMeetCard &&
    conversationId &&
    (isCanonicalAdminSubject(user) || hasPermission(user, "connect.message") || canPublishAnnouncements)
  ) {
    const computedDurMins = Math.max(5, Math.round((endDate.getTime() - startDate.getTime()) / 60000));
    connectMessageId = await postMeetingCardToConversation({
      workspaceId,
      conversationId,
      senderId: user.userId,
      bodyText: `${isMeetNow ? "Started Google Meet" : "Scheduled Meeting"}: ${params.title.trim()}`,
      allowAnnouncementPublisher: canPublishAnnouncements,
      isPinned: Boolean(params.pinAnnouncement),
      meetingCardRef: {
        type: "google_meet",
        meetingId,
        title: params.title.trim(),
        callMode: params.callMode || "video",
        meetLink: effectiveMeetLink,
        meetingCode: effectiveMeetLink ? extractMeetCodeFromUrl(effectiveMeetLink) || "" : "",
        spaceName: syncRes.meetSpaceName || syncRes.googleConferenceId || "",
        location: String(params.location || ""),
        meetingType,
        status: "scheduled",
        startAt: startDate.toISOString(),
        endAt: endDate.toISOString(),
        durationMinutes: computedDurMins,
        timezone: String(params.timezone || "Asia/Kolkata"),
        organizerName: user.name,
        organizerEmail: user.email,
        organizerUserId: user.userId,
        organizerGoogleEmail: googleIdentity?.googleEmail || "",
        accessType: syncRes.accessType || "TRUSTED",
      },
      idempotencySeed: meetingId,
    });
  }

  if (!isMeetNow && !isJoinExisting) {
    for (const offsetMins of defaultReminders) {
      const reminderTime = new Date(Math.max(Date.now(), startDate.getTime() - offsetMins * 60 * 1000));
      await enqueueJob({
        workspaceId,
        jobType: "calendar_reminder_dispatch",
        idempotencyKey: `mtg_rem:${meetingId}:${offsetMins}`,
        payload: { meetingId, offsetMins },
        runAfter: reminderTime,
        createdBy: user.userId,
      }).catch(() => {});
    }
  }

  const sendZohoInviteRequested = !isMeetNow && !isJoinExisting ? params.sendZohoInvite === true : false;
  let zohoInvite: any = null;
  if (sendZohoInviteRequested && attendeeEmails.length > 0) {
    const zohoMailbox = await resolveZohoSendMailbox(user);
    if (zohoMailbox) {
      zohoInvite = await sendOfficialMeetingZohoInvitations({
        user,
        meetingId,
        mailboxId: zohoMailbox.mailboxId,
        fromAddress: zohoMailbox.emailAddress,
        organizerName: user.name,
        organizerEmail: user.email,
        googleOrganizerEmail: googleIdentity?.googleEmail || undefined,
        title: params.title.trim(),
        startAtIso: startDate.toISOString(),
        endAtIso: endDate.toISOString(),
        timezone: String(params.timezone || "Asia/Kolkata"),
        agenda: String(params.agenda || ""),
        location: String(params.location || ""),
        meetLink: effectiveMeetLink,
        recipients: attendeeEmails,
      });
    } else {
      zohoInvite = {
        attempted: attendeeEmails.length,
        sentCount: 0,
        failedCount: 0,
        failedRecipients: attendeeEmails,
        skippedReason: "No authorized connected Zoho Mail sender mailbox available for your account.",
      };
    }
  }

  return {
    ok: true,
    meeting: ins?.rows[0],
    sync: syncRes,
    connectMessageId,
    zohoInvite,
    invitedUserIds: invitedEmployeesOnly,
    googleIdentityEmail: googleIdentity?.googleEmail || "",
  };
}
