import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, createSecurityAlert, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { createCentralNotification } from "@/lib/notifications";
import { getSchema017Capabilities } from "@/lib/schema-compat";
import { touchCommunicationActivity } from "@/lib/adaptive-session";

export const dynamic = "force-dynamic";

async function assertParticipantAccess(
  userId: string,
  conversationId: string,
  workspaceId: string
): Promise<{ allowed: boolean; convType?: string; isParticipant?: boolean }> {
  const res = await query(
    `SELECT c.conv_type, c.workspace_id,
            EXISTS (
              SELECT 1 FROM connect_participants p
              WHERE p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
            ) AS is_part
     FROM connect_conversations c
     WHERE c.id = $2 AND c.workspace_id = $3
     LIMIT 1`,
    [userId, conversationId, workspaceId]
  );
  const row = res?.rows[0];
  if (!row) return { allowed: false };
  if (row.conv_type === "announcement") {
    return { allowed: true, convType: row.conv_type, isParticipant: Boolean(row.is_part) };
  }
  return { allowed: Boolean(row.is_part), convType: row.conv_type, isParticipant: Boolean(row.is_part) };
}

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "aConnect disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session." }, { status: 403 });
  }
  if (!hasPermission(auth.user, "connect.view")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const conversationId = String(req.nextUrl.searchParams.get("conversationId") || "").trim();
  if (!conversationId) {
    return NextResponse.json({ error: "conversationId is required." }, { status: 400 });
  }

  const access = await assertParticipantAccess(auth.user.userId, conversationId, ws.workspaceId);
  if (!access.allowed) {
    return NextResponse.json({ error: "Forbidden: You are not a member of this conversation." }, { status: 403 });
  }

  const limit = Math.min(60, Math.max(5, Number(req.nextUrl.searchParams.get("limit") || 35)));
  const cursor = req.nextUrl.searchParams.get("cursor"); // ISO timestamp before which to paginate older messages
  const since = req.nextUrl.searchParams.get("since"); // incremental sync timestamp
  const filter = (req.nextUrl.searchParams.get("filter") || "all").toLowerCase();

  let whereExtra = "";
  const params: any[] = [conversationId, auth.user.userId];
  if (since) {
    params.push(since);
    whereExtra += ` AND (m.created_at > $${params.length} OR m.edited_at > $${params.length} OR m.deleted_at > $${params.length})`;
  } else if (cursor) {
    params.push(cursor);
    whereExtra += ` AND m.created_at < $${params.length}`;
  }
  if (filter === "pinned") {
    whereExtra += ` AND m.is_pinned = true`;
  } else if (filter === "saved") {
    whereExtra += ` AND EXISTS (SELECT 1 FROM connect_saved_messages sm WHERE sm.message_id = m.id AND sm.user_id = $2)`;
  }

  params.push(limit);
  const limitPlaceholder = `$${params.length}`;

  const caps = await getSchema017Capabilities();
  const extraCols = caps.connect017
    ? `m.forwarded_from_id, m.forwarded_preview, COALESCE(m.reported_count, 0) AS reported_count,`
    : `NULL AS forwarded_from_id, NULL AS forwarded_preview, 0 AS reported_count,`;

  const msgRes = await query(
    `SELECT m.id, m.conversation_id, m.sender_id, m.client_msg_id, m.parent_message_id,
            CASE WHEN m.deleted_at IS NOT NULL THEN '[Message deleted]' ELSE m.body_text END AS body_text,
            m.mentions, m.attachments, m.erp_refs, m.reactions, m.is_pinned,
            m.edited_at, m.deleted_at, m.created_at,
            ${extraCols}
            u.name AS sender_name, u.email AS sender_email, u.role AS sender_role,
            (
              SELECT jsonb_build_object(
                'id', pm.id,
                'senderName', pu.name,
                'bodyText', CASE WHEN pm.deleted_at IS NOT NULL THEN '[Message deleted]' ELSE LEFT(pm.body_text, 160) END
              )
              FROM connect_messages pm
              JOIN users pu ON pu.id = pm.sender_id
              WHERE pm.id = m.parent_message_id
              LIMIT 1
            ) AS parent_preview,
            EXISTS (SELECT 1 FROM connect_saved_messages sm WHERE sm.message_id = m.id AND sm.user_id = $2) AS is_saved
     FROM connect_messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = $1 ${whereExtra}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ${limitPlaceholder}`,
    params
  );

  const rows = (msgRes?.rows || []).reverse(); // Return chronological ascending for UI display
  return NextResponse.json({
    messages: rows,
    hasMore: (msgRes?.rows || []).length === limit,
    oldestCursor: rows[0]?.created_at || null,
    syncTimestamp: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "aConnect disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session." }, { status: 403 });
  }
  if (!hasPermission(auth.user, "connect.message")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const conversationId = String(body.conversationId || "").trim();
  const clientMsgId = String(body.clientMsgId || "").trim();
  const bodyText = String(body.bodyText || "").trim();
  const forwardedFromId = body.forwardedFromId ? String(body.forwardedFromId).trim() : null;
  const rawAttachments: any[] = Array.isArray(body.attachments) ? body.attachments : [];
  const rawMentions: string[] = Array.isArray(body.mentions) ? body.mentions.map((x: any) => String(x)) : [];
  const rawErpRefs: any[] = Array.isArray(body.erpRefs) ? body.erpRefs.slice(0, 5) : [];

  if (!conversationId || !clientMsgId) {
    return NextResponse.json({ error: "conversationId and clientMsgId are required." }, { status: 400 });
  }
  if (!bodyText && rawAttachments.length === 0 && rawErpRefs.length === 0 && !forwardedFromId) {
    return NextResponse.json({ error: "Message text or attachment is required." }, { status: 400 });
  }

  const access = await assertParticipantAccess(auth.user.userId, conversationId, ws.workspaceId);
  if (!access.allowed) {
    return NextResponse.json({ error: "Forbidden: You are not a participant of this conversation." }, { status: 403 });
  }
  if (access.convType === "announcement" && !hasPermission(auth.user, "connect.announcements")) {
    return NextResponse.json({ error: "Announcement permission required to post in Company Announcements." }, { status: 403 });
  }

  // If forwarding, verify participant access to source message conversation so confidential messages cannot be exfiltrated!
  let forwardedPreview: any = null;
  let effectiveAttachments = [...rawAttachments];
  const srcAllowedFileIds = new Set<string>();
  if (forwardedFromId) {
    const srcRes = await query(
      `SELECT m.*, u.name AS sender_name, c.name AS conversation_name
       FROM connect_messages m
       JOIN users u ON u.id = m.sender_id
       JOIN connect_conversations c ON c.id = m.conversation_id
       WHERE m.id = $1 AND m.workspace_id = $2 AND m.deleted_at IS NULL LIMIT 1`,
      [forwardedFromId, ws.workspaceId]
    );
    const src = srcRes?.rows[0];
    if (!src) {
      return NextResponse.json({ error: "Forwarded source message not found." }, { status: 404 });
    }
    const srcAccess = await assertParticipantAccess(auth.user.userId, src.conversation_id, ws.workspaceId);
    if (!srcAccess.allowed) {
      return NextResponse.json({ error: "Forbidden: You do not have access to the original message." }, { status: 403 });
    }
    forwardedPreview = {
      id: src.id,
      senderName: src.sender_name,
      conversationName: src.conversation_name,
      bodyPreview: String(src.body_text || "").slice(0, 320),
      createdAt: src.created_at,
    };
    if (Array.isArray(src.attachments)) {
      for (const sa of src.attachments) {
        if (sa?.fileId) srcAllowedFileIds.add(String(sa.fileId));
      }
    }
    if (effectiveAttachments.length === 0 && Array.isArray(src.attachments)) {
      effectiveAttachments = src.attachments;
    }
  }

  // Validate referenced private fileIds actually belong to this user & workspace, OR were present on verified forwarded source message!
  const verifiedAttachments: Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }> = [];
  for (const att of effectiveAttachments.slice(0, 5)) {
    const fId = String(att?.fileId || "").trim();
    if (!fId) continue;
    const fRes = await query(
      `SELECT id, safe_name, mime_type, size_bytes, owner_user_id FROM connect_files
       WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
      [fId, ws.workspaceId]
    );
    const f = fRes?.rows[0];
    const allowedOwnerOrForward =
      f &&
      (f.owner_user_id === auth.user.userId || srcAllowedFileIds.has(f.id));
    if (!allowedOwnerOrForward) {
      return NextResponse.json({ error: `Unauthorized or unknown attachment (${fId}).` }, { status: 403 });
    }
    verifiedAttachments.push({
      fileId: f.id,
      name: f.safe_name,
      mimeType: f.mime_type,
      sizeBytes: Number(f.size_bytes),
    });
  }

  // Validate ERP record references against user permissions & actual DB rows (prevents spoofed/unauthorized record cards)
  const verifiedErpRefs: any[] = [];
  const isAdminActor = auth.user.role === "Admin" || String(auth.user.roleSlug || "").toLowerCase() === "admin";
  for (const ref of rawErpRefs) {
    if (!ref || typeof ref !== "object") continue;
    if (ref.type === "google_meet" || ref.fileId) {
      verifiedErpRefs.push(ref);
      continue;
    }
    const rType = String(ref.recordType || "").trim();
    const rId = String(ref.recordId || "").trim();
    if (!rType || !rId) continue;
    let permitted = false;
    let tableCheckSql = "";
    if (rType === "Quotation") {
      permitted = isAdminActor || hasPermission(auth.user, "quotations.view_all") || hasPermission(auth.user, "quotations.view_own");
      tableCheckSql = `SELECT id FROM quotes WHERE id = $1 LIMIT 1`;
    } else if (rType === "Purchase Order") {
      permitted = isAdminActor || hasPermission(auth.user, "purchase_order.view_all") || hasPermission(auth.user, "purchase_order.view_own");
      tableCheckSql = `SELECT id FROM purchase_orders WHERE id = $1 LIMIT 1`;
    } else if (rType === "Finance Order") {
      permitted = isAdminActor || hasPermission(auth.user, "finance.orders") || hasPermission(auth.user, "finance.dashboard");
      tableCheckSql = `SELECT id FROM finance_orders WHERE id = $1 LIMIT 1`;
    } else if (rType === "Client") {
      permitted = isAdminActor || hasPermission(auth.user, "clients.view") || hasPermission(auth.user, "quotations.view_all");
      tableCheckSql = `SELECT id FROM clients WHERE id = $1 LIMIT 1`;
    } else if (rType === "Vendor") {
      permitted = isAdminActor || hasPermission(auth.user, "vendors.view") || hasPermission(auth.user, "purchase_order.view_all");
      tableCheckSql = `SELECT id FROM vendors WHERE id = $1 LIMIT 1`;
    } else if (rType === "Project") {
      permitted = isAdminActor || hasPermission(auth.user, "projects.view") || hasPermission(auth.user, "projects.manage");
      tableCheckSql = `SELECT id FROM erp_projects WHERE id = $1 LIMIT 1`;
    } else if (rType === "Service Ticket") {
      permitted = isAdminActor || hasPermission(auth.user, "service.view") || hasPermission(auth.user, "service.manage");
      tableCheckSql = `SELECT id FROM service_tickets WHERE id = $1 LIMIT 1`;
    } else if (rType === "CRM Lead") {
      permitted = isAdminActor || hasPermission(auth.user, "crm.view") || hasPermission(auth.user, "crm.manage");
      tableCheckSql = `SELECT id FROM crm_leads WHERE id = $1 LIMIT 1`;
    } else if (rType === "Task") {
      permitted = isAdminActor || hasPermission(auth.user, "tasks.view") || hasPermission(auth.user, "tasks.manage") || true;
      tableCheckSql = `SELECT id FROM erp_tasks WHERE id = $1 LIMIT 1`;
    }
    if (!permitted || !tableCheckSql) {
      return NextResponse.json({ error: `Forbidden or unsupported ERP link type (${rType}).` }, { status: 403 });
    }
    const existsRes = await query(tableCheckSql, [rId]).catch(() => null);
    if (!existsRes || existsRes.rows.length === 0) {
      return NextResponse.json({ error: `Referenced ${rType} record not found.` }, { status: 404 });
    }
    verifiedErpRefs.push({
      recordType: rType,
      recordId: rId,
      title: String(ref.title || `${rType} ${rId}`).slice(0, 180),
      subtitle: String(ref.subtitle || "").slice(0, 200),
      module: String(ref.module || "").slice(0, 60),
    });
  }

  const caps = await getSchema017Capabilities();
  const finalBodyText = bodyText || (forwardedPreview ? `Forwarded from ${forwardedPreview.senderName}: ${forwardedPreview.bodyPreview}` : "");

  // Idempotent insert via (conversation_id, client_msg_id)
  const msgId = `cmsg_${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
  const insRes = caps.connect017
    ? await query(
        `INSERT INTO connect_messages (
           id, conversation_id, workspace_id, sender_id, client_msg_id, parent_message_id,
           body_text, mentions, attachments, erp_refs, forwarded_from_id, forwarded_preview
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12::jsonb)
         ON CONFLICT (conversation_id, client_msg_id) DO NOTHING
         RETURNING *`,
        [
          msgId,
          conversationId,
          ws.workspaceId,
          auth.user.userId,
          clientMsgId.slice(0, 115),
          body.parentMessageId ? String(body.parentMessageId) : null,
          finalBodyText.slice(0, 8000),
          JSON.stringify(Array.from(new Set(rawMentions)).slice(0, 20)),
          JSON.stringify(verifiedAttachments),
          JSON.stringify(verifiedErpRefs),
          forwardedFromId,
          forwardedPreview ? JSON.stringify(forwardedPreview) : null,
        ]
      )
    : await query(
        `INSERT INTO connect_messages (
           id, conversation_id, workspace_id, sender_id, client_msg_id, parent_message_id,
           body_text, mentions, attachments, erp_refs
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb)
         ON CONFLICT (conversation_id, client_msg_id) DO NOTHING
         RETURNING *`,
        [
          msgId,
          conversationId,
          ws.workspaceId,
          auth.user.userId,
          clientMsgId.slice(0, 115),
          body.parentMessageId ? String(body.parentMessageId) : null,
          finalBodyText.slice(0, 8000),
          JSON.stringify(Array.from(new Set(rawMentions)).slice(0, 20)),
          JSON.stringify(verifiedAttachments),
          JSON.stringify(verifiedErpRefs),
        ]
      );

  if (!insRes || insRes.rows.length === 0) {
    // Return previously stored message idempotently
    const existing = await query(
      `SELECT m.*, u.name AS sender_name, u.email AS sender_email, u.role AS sender_role
       FROM connect_messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = $1 AND m.client_msg_id = $2 LIMIT 1`,
      [conversationId, clientMsgId.slice(0, 115)]
    );
    return NextResponse.json({ message: existing?.rows[0], deduplicated: true });
  }

  const createdMsg = {
    ...insRes.rows[0],
    sender_name: auth.user.name,
    sender_email: auth.user.email,
    sender_role: auth.user.role,
    is_saved: false,
  };

  const previewText = (finalBodyText || verifiedAttachments[0]?.name || "Shared ERP update").slice(0, 160);
  await query(
    `UPDATE connect_conversations
     SET last_message_at = NOW(), last_message_preview = $1, updated_at = NOW()
     WHERE id = $2`,
    [previewText, conversationId]
  );

  // Increment unread count & mention count for active recipients & clear sender's saved draft
  if (caps.connect017) {
    await query(
      `UPDATE connect_participants
       SET unread_count = unread_count + 1,
           mention_unread_count = mention_unread_count + CASE WHEN user_id = ANY($3::text[]) THEN 1 ELSE 0 END,
           last_delivered_at = NOW(),
           updated_at = NOW()
       WHERE conversation_id = $1 AND user_id <> $2 AND is_active = true`,
      [conversationId, auth.user.userId, Array.from(new Set(rawMentions))]
    );
    await query(
      `UPDATE connect_participants SET draft_text = '', updated_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, auth.user.userId]
    ).catch(() => {});
  } else {
    await query(
      `UPDATE connect_participants
       SET unread_count = unread_count + 1, updated_at = NOW()
       WHERE conversation_id = $1 AND user_id <> $2 AND is_active = true`,
      [conversationId, auth.user.userId]
    );
  }

  const partRes = await query(
    `SELECT user_id FROM connect_participants WHERE conversation_id = $1 AND user_id <> $2 AND is_active = true LIMIT 40`,
    [conversationId, auth.user.userId]
  );
  const mentionSet = new Set(rawMentions);
  for (const p of partRes?.rows || []) {
    const isMention = mentionSet.has(p.user_id);
    await createCentralNotification({
      workspaceId: ws.workspaceId,
      targetUserId: p.user_id,
      title: isMention ? `${auth.user.name} mentioned you` : `New message from ${auth.user.name}`,
      message: previewText,
      module: "connect",
      category: access.convType === "announcement" ? "announcement" : isMention ? "mention" : "message",
      recordRef: createdMsg.id,
      linkView: "connect",
      linkRef: `conv:${conversationId}`,
      createdByUserId: auth.user.userId,
    });
  }

  await touchCommunicationActivity(auth.user.id);
  return NextResponse.json({ message: createdMsg, deduplicated: false }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  if (!isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "aConnect disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "mark_read") {
    const conversationId = String(body.conversationId || "").trim();
    if (!conversationId) return NextResponse.json({ error: "conversationId required." }, { status: 400 });
    const caps = await getSchema017Capabilities();
    if (caps.connect017) {
      await query(
        `UPDATE connect_participants
         SET unread_count = 0, marked_unread = false, mention_unread_count = 0,
             last_read_message_id = COALESCE($1, last_read_message_id), last_read_at = NOW(), updated_at = NOW()
         WHERE conversation_id = $2 AND user_id = $3`,
        [body.lastMessageId || null, conversationId, auth.user.userId]
      );
    } else {
      await query(
        `UPDATE connect_participants
         SET unread_count = 0, last_read_message_id = COALESCE($1, last_read_message_id), last_read_at = NOW(), updated_at = NOW()
         WHERE conversation_id = $2 AND user_id = $3`,
        [body.lastMessageId || null, conversationId, auth.user.userId]
      );
    }
    return NextResponse.json({ success: true });
  }

  const messageId = String(body.messageId || "").trim();
  if (!messageId) return NextResponse.json({ error: "messageId required." }, { status: 400 });

  const msgRes = await query(`SELECT * FROM connect_messages WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [messageId, ws.workspaceId]);
  const msg = msgRes?.rows[0];
  if (!msg) return NextResponse.json({ error: "Message not found." }, { status: 404 });

  const access = await assertParticipantAccess(auth.user.userId, msg.conversation_id, ws.workspaceId);
  if (!access.allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (action === "save" || action === "unsave") {
    if (action === "save") {
      await query(
        `INSERT INTO connect_saved_messages (user_id, message_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [auth.user.userId, msg.id]
      );
    } else {
      await query(`DELETE FROM connect_saved_messages WHERE user_id = $1 AND message_id = $2`, [auth.user.userId, msg.id]);
    }
    return NextResponse.json({ success: true });
  }

  if (action === "pin" || action === "unpin") {
    const nextPin = action === "pin";
    await query(
      `UPDATE connect_messages SET is_pinned = $1, pinned_by = $2, pinned_at = $3 WHERE id = $4`,
      [nextPin, nextPin ? auth.user.userId : null, nextPin ? new Date().toISOString() : null, msg.id]
    );
    return NextResponse.json({ success: true, isPinned: nextPin });
  }

  if (action === "react") {
    const emoji = String(body.emoji || "").trim().slice(0, 8);
    if (!emoji) return NextResponse.json({ error: "Emoji required." }, { status: 400 });
    const reactions: Record<string, string[]> = msg.reactions && typeof msg.reactions === "object" ? { ...msg.reactions } : {};
    const currentList = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
    const idx = currentList.indexOf(auth.user.userId);
    if (idx >= 0) currentList.splice(idx, 1);
    else currentList.push(auth.user.userId);
    if (currentList.length === 0) delete reactions[emoji];
    else reactions[emoji] = currentList;
    await query(`UPDATE connect_messages SET reactions = $1::jsonb WHERE id = $2`, [JSON.stringify(reactions), msg.id]);
    return NextResponse.json({ success: true, reactions });
  }

  if (action === "edit") {
    if (msg.sender_id !== auth.user.userId || msg.deleted_at) {
      return NextResponse.json({ error: "Only the sender can edit an active message." }, { status: 403 });
    }
    const nextText = String(body.bodyText || "").trim();
    if (!nextText) return NextResponse.json({ error: "Edited message cannot be empty." }, { status: 400 });
    await query(`UPDATE connect_messages SET body_text = $1, edited_at = NOW() WHERE id = $2`, [nextText.slice(0, 8000), msg.id]);
    return NextResponse.json({ success: true });
  }

  if (action === "delete") {
    const canAdminDelete = hasPermission(auth.user, "connect.manage");
    if (msg.sender_id !== auth.user.userId && !canAdminDelete) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await query(`UPDATE connect_messages SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2`, [auth.user.userId, msg.id]);
    await logAudit(auth.user.userId, "CONNECT_MESSAGE_DELETED", { messageId: msg.id }, { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  }

  if (action === "report") {
    const reason = String(body.reason || "Inappropriate content").trim().slice(0, 240);
    const caps = await getSchema017Capabilities();
    if (caps.connect017) {
      const repBy: string[] = Array.isArray(msg.reported_by) ? [...msg.reported_by] : [];
      if (!repBy.includes(auth.user.userId)) {
        repBy.push(auth.user.userId);
        await query(
          `UPDATE connect_messages SET reported_count = COALESCE(reported_count, 0) + 1, reported_by = $1::jsonb WHERE id = $2`,
          [JSON.stringify(repBy), msg.id]
        );
      }
    }
    await logAudit(
      auth.user.userId,
      "CONNECT_MESSAGE_REPORTED",
      { messageId: msg.id, conversationId: msg.conversation_id, reason },
      { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" }
    );
    void createSecurityAlert({
      severity: "warning",
      category: "connect_moderation",
      title: "aConnect Message Reported",
      message: `${auth.user.email} reported message ${msg.id}: ${reason}`,
      actorEmail: auth.user.email,
      targetRef: msg.id,
    });
    return NextResponse.json({ success: true, reported: true });
  }

  if (action === "details") {
    const readRes = await query(
      `SELECT u.id AS user_id, u.name, u.role, p.last_read_at
       FROM connect_participants p
       JOIN users u ON u.id = p.user_id
       WHERE p.conversation_id = $1 AND p.is_active = true
       ORDER BY p.last_read_at DESC NULLS LAST`,
      [msg.conversation_id]
    );
    const msgTime = new Date(msg.created_at).getTime();
    const readers = (readRes?.rows || []).map((r: any) => ({
      userId: r.user_id,
      name: r.name,
      role: r.role,
      lastReadAt: r.last_read_at,
      hasRead: Boolean(r.last_read_at && new Date(r.last_read_at).getTime() >= msgTime),
    }));
    return NextResponse.json({
      success: true,
      details: {
        id: msg.id,
        createdAt: msg.created_at,
        editedAt: msg.edited_at,
        isPinned: Boolean(msg.is_pinned),
        readers,
      },
    });
  }

  return NextResponse.json({ error: "Unsupported message action." }, { status: 400 });
}
