import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { getRecordScopeForModule, hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace, verifyWorkspaceMembershipForUsers } from "@/lib/workspace";
import { createCentralNotification } from "@/lib/notifications";
import { getSchema017Capabilities } from "@/lib/schema-compat";
import { syncOrgHierarchyGroups } from "@/lib/org-connect-sync";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "aConnect is disabled by feature flag." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot access aConnect." }, { status: 403 });
  }
  if (!hasPermission(auth.user, "connect.view")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace access." }, { status: 403 });

  const mode = (req.nextUrl.searchParams.get("mode") || "list").toLowerCase();

  if (mode === "directory") {
    const q = String(req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const res = await query(
      `SELECT u.id, u.name, u.email, u.role, d.name AS department_name, ds.name AS designation_name,
              COALESCE(pr.presence_status, 'offline') AS presence_status,
              pr.custom_status, pr.last_seen_at
       FROM users u
       LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN designations ds ON ds.id = u.designation_id
       LEFT JOIN connect_user_presence pr ON pr.user_id = u.id
       WHERE u.status = 'active'
         AND u.offboarded_at IS NULL
         AND (wm.member_status = 'active' OR (wm.user_id IS NULL AND $1 = 'ws_aven_default'))
         AND ($2 = '' OR LOWER(u.name) LIKE $3 OR LOWER(u.email) LIKE $3)
       ORDER BY u.name ASC
       LIMIT 100`,
      [ws.workspaceId, q, `%${q}%`]
    );
    return NextResponse.json({ users: res?.rows || [] });
  }

  if (mode === "erp_records") {
    if ((auth.user as any).coreExpired) {
      return NextResponse.json(
        { error: "Core ERP session locked. Unlock with Passkey or sign in again.", code: "CORE_SESSION_EXPIRED" },
        { status: 401 }
      );
    }
    const q = String(req.nextUrl.searchParams.get("q") || "").trim();
    const likeQ = `%${q}%`;
    const records: Array<{ recordType: string; recordId: string; title: string; subtitle: string; module: string }> = [];

    if (hasPermission(auth.user, "quotations.view_all") || hasPermission(auth.user, "quotations.view_own")) {
      const qScope = getRecordScopeForModule(auth.user, "quotations", "own");
      const qp: any[] = [likeQ];
      let scopeWhere = "";
      if (qScope !== "company") {
        qp.push(auth.user.userId, auth.user.name);
        scopeWhere = ` AND (created_by_user_id = $2 OR assigned_user_id = $2 OR LOWER(COALESCE(data->>'created_by','')) = LOWER($3))`;
      }
      const qr = await query(
        `SELECT id, quotation_no, client_name, total FROM quotes
         WHERE (quotation_no ILIKE $1 OR COALESCE(client_name,'') ILIKE $1) ${scopeWhere}
         ORDER BY updated_at DESC LIMIT 12`,
        qp
      ).catch(() => null);
      for (const r of qr?.rows || []) {
        records.push({
          recordType: "Quotation",
          recordId: r.id,
          title: `Quotation ${r.quotation_no}`,
          subtitle: `${r.client_name || "Client"} · ₹${Number(r.total || 0).toLocaleString("en-IN")}`,
          module: "quotation",
        });
      }
    }

    if (hasPermission(auth.user, "purchase_order.view_all") || hasPermission(auth.user, "purchase_order.view_own")) {
      const poScope = getRecordScopeForModule(auth.user, "purchase_orders", "own");
      const pp: any[] = [likeQ];
      let poWhere = "";
      if (poScope !== "company") {
        pp.push(auth.user.email, auth.user.userId);
        poWhere = ` AND (LOWER(COALESCE(created_by,'')) = LOWER($2) OR created_by = $3)`;
      }
      const pr = await query(
        `SELECT id, po_number, vendor_name, total FROM purchase_orders
         WHERE (po_number ILIKE $1 OR COALESCE(vendor_name,'') ILIKE $1) ${poWhere}
         ORDER BY created_at DESC LIMIT 10`,
        pp
      ).catch(() => null);
      for (const r of pr?.rows || []) {
        records.push({
          recordType: "Purchase Order",
          recordId: r.id,
          title: `PO ${r.po_number}`,
          subtitle: `${r.vendor_name || "Vendor"} · ₹${Number(r.total || 0).toLocaleString("en-IN")}`,
          module: "purchase_orders",
        });
      }
    }

    if (hasPermission(auth.user, "finance.orders") || hasPermission(auth.user, "finance.dashboard")) {
      const fr = await query(
        `SELECT id, order_no, client_name, total_order_value FROM finance_orders
         WHERE order_no ILIKE $1 OR COALESCE(client_name,'') ILIKE $1
         ORDER BY order_date DESC LIMIT 10`,
        [likeQ]
      ).catch(() => null);
      for (const r of fr?.rows || []) {
        records.push({
          recordType: "Finance Order",
          recordId: r.id,
          title: `Order ${r.order_no}`,
          subtitle: `${r.client_name || "Client"} · ₹${Number(r.total_order_value || 0).toLocaleString("en-IN")}`,
          module: "finance",
        });
      }
    }

    if (hasPermission(auth.user, "clients.view") || hasPermission(auth.user, "quotations.view_all")) {
      const cr = await query(
        `SELECT id, name, city, email FROM clients WHERE name ILIKE $1 OR COALESCE(email,'') ILIKE $1 ORDER BY name ASC LIMIT 8`,
        [likeQ]
      ).catch(() => null);
      for (const r of cr?.rows || []) {
        records.push({
          recordType: "Client",
          recordId: r.id,
          title: r.name,
          subtitle: r.city || r.email || "Client Master",
          module: "crm",
        });
      }
    }

    if (hasPermission(auth.user, "vendors.view") || hasPermission(auth.user, "purchase_order.view_all")) {
      const vr = await query(
        `SELECT id, name, city, email FROM vendors WHERE name ILIKE $1 OR COALESCE(email,'') ILIKE $1 ORDER BY name ASC LIMIT 8`,
        [likeQ]
      ).catch(() => null);
      for (const r of vr?.rows || []) {
        records.push({
          recordType: "Vendor",
          recordId: r.id,
          title: r.name,
          subtitle: r.city || r.email || "Vendor Master",
          module: "purchase_orders",
        });
      }
    }

    if (hasPermission(auth.user, "projects.view") || hasPermission(auth.user, "projects.manage")) {
      const prj = await query(
        `SELECT id, project_no, title, client_name, status FROM erp_projects
         WHERE project_no ILIKE $1 OR title ILIKE $1 OR COALESCE(client_name,'') ILIKE $1
         ORDER BY updated_at DESC LIMIT 8`,
        [likeQ]
      ).catch(() => null);
      for (const r of prj?.rows || []) {
        records.push({
          recordType: "Project",
          recordId: r.id,
          title: `${r.project_no} · ${r.title}`,
          subtitle: `${r.client_name || "Internal"} · ${r.status}`,
          module: "projects",
        });
      }
    }

    if (hasPermission(auth.user, "service.view") || hasPermission(auth.user, "service.manage")) {
      const tr = await query(
        `SELECT id, ticket_no, subject, client_name, status FROM service_tickets
         WHERE ticket_no ILIKE $1 OR subject ILIKE $1 OR COALESCE(client_name,'') ILIKE $1
         ORDER BY created_at DESC LIMIT 8`,
        [likeQ]
      ).catch(() => null);
      for (const r of tr?.rows || []) {
        records.push({
          recordType: "Service Ticket",
          recordId: r.id,
          title: `${r.ticket_no} · ${r.subject}`,
          subtitle: `${r.client_name || "Client"} · ${r.status}`,
          module: "service",
        });
      }
    }

    if (hasPermission(auth.user, "crm.view") || hasPermission(auth.user, "crm.manage")) {
      const lr = await query(
        `SELECT id, lead_no, company_name, stage FROM crm_leads
         WHERE lead_no ILIKE $1 OR company_name ILIKE $1
         ORDER BY updated_at DESC LIMIT 8`,
        [likeQ]
      ).catch(() => null);
      for (const r of lr?.rows || []) {
        records.push({
          recordType: "CRM Lead",
          recordId: r.id,
          title: `${r.lead_no} · ${r.company_name}`,
          subtitle: r.stage,
          module: "crm",
        });
      }
    }

    const canAllTasks = hasPermission(auth.user, "tasks.manage");
    const tskRes = await query(
      canAllTasks
        ? `SELECT id, task_no, title, status FROM erp_tasks WHERE task_no ILIKE $1 OR title ILIKE $1 ORDER BY created_at DESC LIMIT 8`
        : `SELECT id, task_no, title, status FROM erp_tasks WHERE (assigned_to_user_id = $2 OR created_by_user_id = $2) AND (task_no ILIKE $1 OR title ILIKE $1) ORDER BY created_at DESC LIMIT 8`,
      canAllTasks ? [likeQ] : [likeQ, auth.user.userId]
    ).catch(() => null);
    for (const r of tskRes?.rows || []) {
      records.push({
        recordType: "Task",
        recordId: r.id,
        title: `${r.task_no} · ${r.title}`,
        subtitle: r.status,
        module: "tasks",
      });
    }

    return NextResponse.json({ records });
  }

  if (mode === "search") {
    const q = String(req.nextUrl.searchParams.get("q") || "").trim();
    if (q.length < 2) return NextResponse.json({ results: [] });
    const res = await query(
      `SELECT m.id, m.conversation_id, m.body_text, m.created_at, u.name AS sender_name,
              c.name AS conversation_name, c.conv_type
       FROM connect_messages m
       JOIN connect_conversations c ON c.id = m.conversation_id
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
       WHERE m.workspace_id = $2
         AND m.deleted_at IS NULL
         AND (c.conv_type = 'announcement' OR p.user_id IS NOT NULL)
         AND m.body_text ILIKE $3
       ORDER BY m.created_at DESC
       LIMIT 40`,
      [auth.user.userId, ws.workspaceId, `%${q}%`]
    );
    return NextResponse.json({ results: res?.rows || [] });
  }

  if (mode === "files") {
    // Authorized paginated file history (supports optional conversationId, kind='all'|'files'|'photos', offset, limit)
    const convFilter = String(req.nextUrl.searchParams.get("conversationId") || "").trim();
    const kind = String(req.nextUrl.searchParams.get("kind") || "all").toLowerCase();
    const limit = Math.min(60, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 24)));
    const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") || 0));
    const kindClause =
      kind === "photos"
        ? `AND f.mime_type LIKE 'image/%'`
        : kind === "files"
        ? `AND f.mime_type NOT LIKE 'image/%'`
        : "";
    const convClause = convFilter ? `AND m.conversation_id = $3` : "";

    const baseParams: any[] = [ws.workspaceId, auth.user.userId];
    if (convFilter) baseParams.push(convFilter);
    const limitIdx = baseParams.length + 1;
    const offsetIdx = baseParams.length + 2;

    const res = await query(
      `SELECT f.id, f.original_name, f.safe_name, f.mime_type, f.file_ext, f.size_bytes,
              f.source_module, f.malware_scan_status, f.created_at, u.name AS owner_name,
              (
                SELECT c.name FROM connect_messages m
                JOIN connect_conversations c ON c.id = m.conversation_id
                WHERE m.workspace_id = $1 AND m.deleted_at IS NULL
                  AND m.attachments @> jsonb_build_array(jsonb_build_object('fileId', f.id))
                ORDER BY m.created_at DESC LIMIT 1
              ) AS conversation_name,
              (
                SELECT m.conversation_id FROM connect_messages m
                WHERE m.workspace_id = $1 AND m.deleted_at IS NULL
                  AND m.attachments @> jsonb_build_array(jsonb_build_object('fileId', f.id))
                ORDER BY m.created_at DESC LIMIT 1
              ) AS conversation_id
       FROM connect_files f
       JOIN users u ON u.id = f.owner_user_id
       WHERE f.workspace_id = $1
         ${kindClause}
         AND (
           (${convFilter ? "false" : "f.owner_user_id = $2"})
           OR EXISTS (
             SELECT 1
             FROM connect_messages m
             JOIN connect_conversations c ON c.id = m.conversation_id
             LEFT JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $2 AND p.is_active = true
             WHERE m.workspace_id = $1 AND m.deleted_at IS NULL
               ${convClause}
               AND m.attachments @> jsonb_build_array(jsonb_build_object('fileId', f.id))
               AND (c.conv_type = 'announcement' OR p.user_id IS NOT NULL)
           )
         )
       ORDER BY f.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...baseParams, limit + 1, offset]
    );
    const rows = res?.rows || [];
    const hasMore = rows.length > limit;
    const files = hasMore ? rows.slice(0, limit) : rows;
    return NextResponse.json({
      files,
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
    });
  }

  if (mode === "activity") {
    const res = await query(
      `SELECT m.id, m.conversation_id, m.body_text, m.mentions, m.created_at,
              u.name AS sender_name, c.name AS conversation_name, c.conv_type
       FROM connect_messages m
       JOIN connect_conversations c ON c.id = m.conversation_id
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
       WHERE m.workspace_id = $2
         AND m.deleted_at IS NULL
         AND m.sender_id <> $1
         AND (c.conv_type = 'announcement' OR p.user_id IS NOT NULL)
         AND (
           m.mentions @> $3::jsonb
           OR c.conv_type = 'announcement'
           OR (p.unread_count > 0 AND m.created_at > COALESCE(p.last_read_at, '1970-01-01'::timestamptz))
         )
       ORDER BY m.created_at DESC
       LIMIT 50`,
      [auth.user.userId, ws.workspaceId, JSON.stringify([auth.user.userId])]
    );
    return NextResponse.json({ activities: res?.rows || [] });
  }

  const caps = await getSchema017Capabilities();
  const includeArchived = req.nextUrl.searchParams.get("archived") === "1";

  // Ensure user is enrolled in default company announcement channel if missing
  await query(
    `INSERT INTO connect_participants (conversation_id, user_id, participant_role, unread_count, is_active)
     SELECT 'conv_company_announcements', $1, 'member', 0, true
     WHERE EXISTS (SELECT 1 FROM connect_conversations WHERE id = 'conv_company_announcements' AND workspace_id = $2)
     ON CONFLICT (conversation_id, user_id) DO NOTHING`,
    [auth.user.userId, ws.workspaceId]
  ).catch(() => {});

  const convSelectExtra = caps.connect017
    ? `COALESCE(p.is_favorite, false) AS is_favorite,
       COALESCE(p.is_hidden, false) AS is_hidden,
       COALESCE(p.marked_unread, false) AS marked_unread,
       COALESCE(p.mention_unread_count, 0) AS mention_unread_count,
       COALESCE(p.draft_text, '') AS draft_text,
       COALESCE(c.is_org_managed, false) AS is_org_managed,
       COALESCE(c.group_category, CASE WHEN c.conv_type = 'announcement' THEN 'announcement' WHEN c.conv_type = 'dm' THEN 'dm' WHEN c.conv_type = 'channel' THEN 'channel' WHEN c.department_id IS NOT NULL THEN 'department' ELSE 'custom' END) AS group_category,`
    : `false AS is_favorite,
       false AS is_hidden,
       false AS marked_unread,
       0 AS mention_unread_count,
       '' AS draft_text,
       false AS is_org_managed,
       CASE WHEN c.conv_type = 'announcement' THEN 'announcement' WHEN c.conv_type = 'dm' THEN 'dm' WHEN c.conv_type = 'channel' THEN 'channel' WHEN c.department_id IS NOT NULL THEN 'department' ELSE 'custom' END AS group_category,`;

  const convRes = await query(
    `SELECT c.*, p.unread_count, p.muted_until, p.participant_role, p.last_read_at,
            ${convSelectExtra}
            (
              SELECT jsonb_build_object('id', ce.id, 'title', ce.title, 'startTime', ce.start_at, 'endTime', ce.end_at, 'meetLink', ce.meet_link)
              FROM calendar_meetings ce
              WHERE ce.workspace_id = c.workspace_id
                AND ce.status = 'scheduled'
                AND c.department_id IS NOT NULL
                AND ce.department_id = c.department_id
                AND ce.end_at >= NOW() - INTERVAL '2 hours'
              ORDER BY ce.start_at ASC LIMIT 1
            ) AS linked_meeting,
            (
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'userId', u2.id,
                'name', u2.name,
                'email', u2.email,
                'role', u2.role,
                'participantRole', p2.participant_role,
                'lastReadAt', p2.last_read_at,
                'presenceStatus', COALESCE(pr2.presence_status, 'offline')
              )), '[]'::jsonb)
              FROM connect_participants p2
              JOIN users u2 ON u2.id = p2.user_id
              LEFT JOIN connect_user_presence pr2 ON pr2.user_id = u2.id
              WHERE p2.conversation_id = c.id AND p2.is_active = true
            ) AS participants
     FROM connect_conversations c
     JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
     WHERE c.workspace_id = $2 ${includeArchived ? "" : "AND c.is_archived = false"}
     ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
     LIMIT 120`,
    [auth.user.userId, ws.workspaceId]
  );

  const myPres = await query(
    `SELECT presence_status, custom_status, dnd_enabled FROM connect_user_presence WHERE user_id = $1 LIMIT 1`,
    [auth.user.userId]
  ).catch(() => null);

  let layoutPrefs = { connectPanelWidth: 300, connectDetailsOpen: true };
  if (caps.prefs017) {
    const prefRes = await query(
      `SELECT connect_panel_width, connect_details_open FROM user_notification_preferences WHERE user_id = $1 AND workspace_id = $2 LIMIT 1`,
      [auth.user.userId, ws.workspaceId]
    ).catch(() => null);
    if (prefRes?.rows[0]) {
      layoutPrefs = {
        connectPanelWidth: Math.min(440, Math.max(220, Number(prefRes.rows[0].connect_panel_width || 300))),
        connectDetailsOpen: Boolean(prefRes.rows[0].connect_details_open),
      };
    }
  }

  return NextResponse.json({
    workspace: ws,
    conversations: convRes?.rows || [],
    myPresence: myPres?.rows[0] || { presence_status: "online", custom_status: "", dnd_enabled: false },
    layoutPrefs,
    caps,
  });
}

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "aConnect is disabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session." }, { status: 403 });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();
  if ((auth.user as any).coreExpired && ["manage_members", "sync_org_groups", "archive_conversation"].includes(action)) {
    return NextResponse.json({ error: "Core ERP session expired. Re-authenticate to modify group membership.", code: "CORE_SESSION_EXPIRED" }, { status: 401 });
  }

  if (action === "heartbeat_presence") {
    const statusVal = ["online", "busy", "dnd", "away"].includes(String(body.status || ""))
      ? String(body.status)
      : "online";
    await query(
      `INSERT INTO connect_user_presence (user_id, workspace_id, presence_status, custom_status, dnd_enabled, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         presence_status = EXCLUDED.presence_status,
         custom_status = COALESCE($4, connect_user_presence.custom_status),
         dnd_enabled = EXCLUDED.dnd_enabled,
         last_seen_at = NOW()`,
      [auth.user.userId, ws.workspaceId, statusVal, String(body.customStatus || "").slice(0, 120), statusVal === "dnd"]
    );
    return NextResponse.json({ success: true, status: statusVal });
  }

  if (action === "create_dm") {
    if (!hasPermission(auth.user, "connect.message")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const targetUserId = String(body.targetUserId || "").trim();
    if (!targetUserId || targetUserId === auth.user.userId) {
      return NextResponse.json({ error: "Valid recipient user is required." }, { status: 400 });
    }
    const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, [targetUserId]);
    if (!memCheck.valid) {
      return NextResponse.json({ error: "Target user does not belong to this active workspace." }, { status: 403 });
    }

    // Reuse existing 1:1 DM between this user pair
    const existingDm = await query(
      `SELECT c.*
       FROM connect_conversations c
       JOIN connect_participants p1 ON p1.conversation_id = c.id AND p1.user_id = $1 AND p1.is_active = true
       JOIN connect_participants p2 ON p2.conversation_id = c.id AND p2.user_id = $2 AND p2.is_active = true
       WHERE c.workspace_id = $3 AND c.conv_type = 'dm'
       LIMIT 1`,
      [auth.user.userId, targetUserId, ws.workspaceId]
    );
    if (existingDm && existingDm.rows.length > 0) {
      return NextResponse.json({ conversation: existingDm.rows[0], reused: true });
    }

    const convId = `conv_dm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const ins = await query(
      `INSERT INTO connect_conversations (id, workspace_id, conv_type, name, is_private, created_by)
       VALUES ($1,$2,'dm','Direct Message',true,$3)
       RETURNING *`,
      [convId, ws.workspaceId, auth.user.userId]
    );
    await query(
      `INSERT INTO connect_participants (conversation_id, user_id, participant_role, is_active)
       VALUES ($1,$2,'owner',true), ($1,$3,'member',true)`,
      [convId, auth.user.userId, targetUserId]
    );
    return NextResponse.json({ conversation: ins?.rows[0], reused: false }, { status: 201 });
  }

  if (action === "create_group" || action === "create_channel") {
    const isChannel = action === "create_channel";
    if (isChannel && !hasPermission(auth.user, "connect.channels_manage") && !hasPermission(auth.user, "connect.manage")) {
      return NextResponse.json({ error: "Channel management permission required." }, { status: 403 });
    }
    if (!isChannel && !hasPermission(auth.user, "connect.message")) {
      return NextResponse.json({ error: "Messaging permission required." }, { status: 403 });
    }
    const name = String(body.name || "").trim();
    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Name (min 2 chars) is required." }, { status: 400 });
    }
    const memberIds: string[] = Array.isArray(body.memberIds) ? body.memberIds.map((x: any) => String(x)) : [];
    const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, memberIds);
    if (!memCheck.valid) {
      return NextResponse.json({ error: "One or more selected members are not active in this workspace." }, { status: 403 });
    }
    const allMembers = Array.from(new Set([auth.user.userId, ...memberIds]));
    const convId = `conv_${isChannel ? "ch" : "grp"}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const caps = await getSchema017Capabilities();
    const categoryVal = isChannel
      ? "channel"
      : body.category === "department"
        ? "department"
        : body.category === "project"
          ? "project"
          : "custom";

    const ins = caps.connect017
      ? await query(
          `INSERT INTO connect_conversations (id, workspace_id, conv_type, name, description, department_id, is_private, is_org_managed, group_category, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,false,$8,$9)
           RETURNING *`,
          [
            convId,
            ws.workspaceId,
            isChannel ? "channel" : "group",
            name.slice(0, 160),
            String(body.description || "").slice(0, 500),
            body.departmentId || null,
            body.isPrivate !== false,
            categoryVal,
            auth.user.userId,
          ]
        )
      : await query(
          `INSERT INTO connect_conversations (id, workspace_id, conv_type, name, description, department_id, is_private, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING *`,
          [
            convId,
            ws.workspaceId,
            isChannel ? "channel" : "group",
            name.slice(0, 160),
            String(body.description || "").slice(0, 500),
            body.departmentId || null,
            body.isPrivate !== false,
            auth.user.userId,
          ]
        );

    for (const uid of allMembers) {
      await query(
        `INSERT INTO connect_participants (conversation_id, user_id, participant_role, is_active)
         VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING`,
        [convId, uid, uid === auth.user.userId ? "owner" : "member"]
      );
      if (uid !== auth.user.userId) {
        await createCentralNotification({
          workspaceId: ws.workspaceId,
          targetUserId: uid,
          title: `Added to ${isChannel ? "Channel" : "Group"}: ${name}`,
          message: `${auth.user.name} added you to "${name}".`,
          module: "connect",
          category: "group_invite",
          recordRef: convId,
          linkView: "connect",
          linkRef: `conv:${convId}`,
          createdByUserId: auth.user.userId,
        });
      }
    }

    await logAudit(auth.user.userId, "CONNECT_CONVERSATION_CREATED", { convId, type: isChannel ? "channel" : "group", name }, { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" });
    return NextResponse.json({ conversation: ins?.rows[0] }, { status: 201 });
  }

  if (action === "manage_members") {
    const convId = String(body.conversationId || "").trim();
    const convRes = await query(`SELECT * FROM connect_conversations WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [convId, ws.workspaceId]);
    const conv = convRes?.rows[0];
    if (!conv || conv.conv_type === "dm") {
      return NextResponse.json({ error: "Group or channel not found." }, { status: 404 });
    }
    const actorPart = await query(`SELECT participant_role FROM connect_participants WHERE conversation_id = $1 AND user_id = $2 AND is_active = true`, [convId, auth.user.userId]);
    const isOwner = actorPart?.rows[0]?.participant_role === "owner";
    if (!isOwner && !hasPermission(auth.user, "connect.channels_manage") && !hasPermission(auth.user, "connect.manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }

    const addUserId = body.addUserId ? String(body.addUserId).trim() : null;
    const removeUserId = body.removeUserId ? String(body.removeUserId).trim() : null;
    if (addUserId) {
      const memCheck = await verifyWorkspaceMembershipForUsers(ws.workspaceId, [addUserId]);
      if (!memCheck.valid) return NextResponse.json({ error: "User is not active in this workspace." }, { status: 403 });
      await query(
        `INSERT INTO connect_participants (conversation_id, user_id, participant_role, is_active)
         VALUES ($1,$2,'member',true)
         ON CONFLICT (conversation_id, user_id) DO UPDATE SET is_active = true, updated_at = NOW()`,
        [convId, addUserId]
      );
    }
    if (removeUserId && removeUserId !== conv.created_by) {
      await query(
        `UPDATE connect_participants SET is_active = false, updated_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
        [convId, removeUserId]
      );
    }
    if (body.renameTo && String(body.renameTo).trim().length >= 2) {
      const nextName = String(body.renameTo).trim().slice(0, 160);
      await query(`UPDATE connect_conversations SET name = $1, updated_at = NOW() WHERE id = $2`, [
        nextName,
        convId,
      ]);
      await logAudit(auth.user.userId, "CONNECT_CONVERSATION_RENAMED", { convId, name: nextName }, { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" });
    }
    return NextResponse.json({ success: true });
  }

  if (action === "mute_conversation") {
    const convId = String(body.conversationId || "").trim();
    const muted = Boolean(body.muted);
    const until = muted ? new Date(Date.now() + 7 * 86400 * 1000).toISOString() : null;
    await query(
      `UPDATE connect_participants SET muted_until = $1, updated_at = NOW() WHERE conversation_id = $2 AND user_id = $3`,
      [until, convId, auth.user.userId]
    );
    return NextResponse.json({ success: true, muted });
  }

  if (action === "toggle_favorite") {
    const caps = await getSchema017Capabilities();
    if (!caps.connect017) {
      return NextResponse.json({ success: true, favorite: false, schemaPending017: true });
    }
    const convId = String(body.conversationId || "").trim();
    const favorite = typeof body.favorite === "boolean" ? body.favorite : true;
    await query(
      `UPDATE connect_participants SET is_favorite = $1, updated_at = NOW() WHERE conversation_id = $2 AND user_id = $3`,
      [favorite, convId, auth.user.userId]
    );
    return NextResponse.json({ success: true, favorite });
  }

  if (action === "toggle_hide") {
    const caps = await getSchema017Capabilities();
    if (!caps.connect017) {
      return NextResponse.json({ success: true, hidden: false, schemaPending017: true });
    }
    const convId = String(body.conversationId || "").trim();
    const hidden = typeof body.hidden === "boolean" ? body.hidden : true;
    await query(
      `UPDATE connect_participants SET is_hidden = $1, updated_at = NOW() WHERE conversation_id = $2 AND user_id = $3`,
      [hidden, convId, auth.user.userId]
    );
    return NextResponse.json({ success: true, hidden });
  }

  if (action === "mark_unread") {
    const caps = await getSchema017Capabilities();
    const convId = String(body.conversationId || "").trim();
    if (caps.connect017) {
      await query(
        `UPDATE connect_participants SET marked_unread = true, unread_count = GREATEST(unread_count, 1), updated_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
        [convId, auth.user.userId]
      );
    } else {
      await query(
        `UPDATE connect_participants SET unread_count = GREATEST(unread_count, 1), updated_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
        [convId, auth.user.userId]
      );
    }
    return NextResponse.json({ success: true });
  }

  if (action === "leave_conversation") {
    const convId = String(body.conversationId || "").trim();
    const convRes = await query(`SELECT conv_type, id FROM connect_conversations WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [convId, ws.workspaceId]);
    const conv = convRes?.rows[0];
    if (!conv) return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    if (conv.id === "conv_company_announcements" || conv.conv_type === "dm") {
      return NextResponse.json({ error: "Cannot leave mandatory announcements or 1:1 chats." }, { status: 400 });
    }
    await query(
      `UPDATE connect_participants SET is_active = false, updated_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
      [convId, auth.user.userId]
    );
    await logAudit(auth.user.userId, "CONNECT_CONVERSATION_LEFT", { convId }, { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  }

  if (action === "archive_conversation") {
    const convId = String(body.conversationId || "").trim();
    const convRes = await query(`SELECT * FROM connect_conversations WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [convId, ws.workspaceId]);
    const conv = convRes?.rows[0];
    if (!conv || conv.id === "conv_company_announcements") {
      return NextResponse.json({ error: "Protected or missing conversation." }, { status: 400 });
    }
    const actorPart = await query(
      `SELECT participant_role FROM connect_participants WHERE conversation_id = $1 AND user_id = $2 AND is_active = true`,
      [convId, auth.user.userId]
    );
    const isOwner = actorPart?.rows[0]?.participant_role === "owner";
    if (!isOwner && !hasPermission(auth.user, "connect.manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const archived = body.archived !== false;
    await query(`UPDATE connect_conversations SET is_archived = $1, updated_at = NOW() WHERE id = $2`, [archived, convId]);
    await logAudit(auth.user.userId, archived ? "CONNECT_CONVERSATION_ARCHIVED" : "CONNECT_CONVERSATION_RESTORED", { convId, name: conv.name }, { actorName: auth.user.name, module: "connect", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, archived });
  }

  if (action === "save_draft") {
    const caps = await getSchema017Capabilities();
    if (!caps.connect017) return NextResponse.json({ success: true, schemaPending017: true });
    const convId = String(body.conversationId || "").trim();
    const draftText = String(body.draftText || "").slice(0, 4000);
    await query(
      `UPDATE connect_participants SET draft_text = $1, updated_at = NOW() WHERE conversation_id = $2 AND user_id = $3`,
      [draftText, convId, auth.user.userId]
    );
    return NextResponse.json({ success: true });
  }

  if (action === "save_layout_prefs") {
    const caps = await getSchema017Capabilities();
    if (!caps.prefs017) return NextResponse.json({ success: true, schemaPending017: true });
    const panelWidth = Math.min(440, Math.max(220, Number(body.connectPanelWidth || 300)));
    const detailsOpen = body.connectDetailsOpen !== false;
    await query(
      `INSERT INTO user_notification_preferences (user_id, workspace_id, connect_panel_width, connect_details_open, updated_at)
       VALUES ($1,$2,$3,$4,NOW())
       ON CONFLICT (user_id, workspace_id) DO UPDATE SET
         connect_panel_width = EXCLUDED.connect_panel_width,
         connect_details_open = EXCLUDED.connect_details_open,
         updated_at = NOW()`,
      [auth.user.userId, ws.workspaceId, panelWidth, detailsOpen]
    );
    return NextResponse.json({ success: true, connectPanelWidth: panelWidth, connectDetailsOpen: detailsOpen });
  }

  if (action === "sync_org_groups") {
    if (!hasPermission(auth.user, "connect.manage") && !hasPermission(auth.user, "users.manage")) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const syncRes = await syncOrgHierarchyGroups(ws.workspaceId);
    return NextResponse.json({ success: true, ...syncRes });
  }

  return NextResponse.json({ error: "Unsupported aConnect conversation action." }, { status: 400 });
}
