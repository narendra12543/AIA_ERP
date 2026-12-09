import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission, normalizeRole, resolveEffectivePermissions } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import {
  canUserAccessReportModule,
  generateManagementReport,
  type ReportModuleId,
} from "@/lib/management-reports";
import { renderManagementReportPdf } from "@/lib/management-report-pdf";
import { storePrivateFile } from "@/lib/private-files";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("managementReporting") || !isFeatureEnabled("aconnect")) {
    return NextResponse.json({ error: "Direct reporting share requires Reporting and aConnect enabled." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!hasPermission(auth.user, "reports.share") && !hasPermission(auth.user, "reports.export")) {
    return NextResponse.json({ error: "Forbidden: reports.share permission required." }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  try {
    const body = await req.json().catch(() => ({}));
    const conversationId = String(body.conversationId || "").trim();
    const module = String(body.module || "finance").toLowerCase() as ReportModuleId;
    const note = String(body.note || "").trim();

    if (!conversationId) {
      return NextResponse.json({ error: "Target aConnect conversationId is required." }, { status: 400 });
    }

    // 1. Verify sender is an active participant of target conversation & block company announcements for confidential reports
    const convRes = await query(
      `SELECT c.id, c.conv_type, c.name,
              EXISTS (SELECT 1 FROM connect_participants p WHERE p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true) AS sender_member
       FROM connect_conversations c
       WHERE c.id = $2 AND c.workspace_id = $3 LIMIT 1`,
      [auth.user.userId, conversationId, ws.workspaceId]
    );
    const conv = convRes?.rows[0];
    if (!conv || !conv.sender_member) {
      return NextResponse.json({ error: "Forbidden: You are not an active member of the target conversation." }, { status: 403 });
    }

    // 2. Generate report using sender's own authoritative scope & permissions
    const report = await generateManagementReport(auth.user, ws.workspaceId, {
      module,
      reportType: String(body.reportType || "summary"),
      periodPreset: body.periodPreset,
      fyCode: body.fyCode,
      startDate: body.startDate,
      endDate: body.endDate,
      status: body.status,
      search: body.search,
      summaryMode: body.summaryMode,
      selectedIds: Array.isArray(body.selectedIds) ? body.selectedIds : undefined,
      orderId: body.orderId,
      companyId: body.companyId,
    });

    if (conv.conv_type === "announcement" && report.isConfidential) {
      return NextResponse.json(
        { error: "Blocked: Confidential reports cannot be broadcast to public Company Announcements." },
        { status: 403 }
      );
    }

    // 3. Revalidate EVERY active participant in the target conversation/group against module & confidentiality rules
    const membersRes = await query(
      `SELECT u.id, u.name, u.role, u.status, u.offboarded_at, u.permissions,
              r.slug AS role_slug, r.permissions AS role_permissions
       FROM connect_participants cp
       JOIN users u ON u.id = cp.user_id
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE cp.conversation_id = $1 AND cp.is_active = true`,
      [conversationId]
    );
    const members = membersRes?.rows || [];
    const unauthorizedRecipients: string[] = [];
    for (const m of members) {
      if (m.status !== "active" || m.offboarded_at) {
        unauthorizedRecipients.push(m.name);
        continue;
      }
      const canon = normalizeRole(m.role);
      const perms = Array.from(
        resolveEffectivePermissions({
          role: canon,
          roleSlug: m.role_slug,
          permissions: Array.isArray(m.permissions) ? m.permissions : undefined,
          rolePermissions: Array.isArray(m.role_permissions) ? m.role_permissions : undefined,
        })
      );
      const ok = canUserAccessReportModule(
        { role: canon, roleSlug: m.role_slug, permissions: perms },
        module,
        report.isConfidential
      );
      if (!ok) {
        unauthorizedRecipients.push(`${m.name} (${m.role})`);
      }
    }

    if (unauthorizedRecipients.length > 0) {
      await logAudit(
        auth.user.userId,
        "REPORT_SHARE_BLOCKED_UNAUTHORIZED_RECIPIENT",
        { conversationId, module, reportRef: report.reportRef, unauthorizedRecipients },
        { actorName: auth.user.name, module: "reports", recordRef: report.reportRef, outcome: "BLOCKED" }
      );
      return NextResponse.json(
        {
          error: `Sharing blocked: recipient(s) lack ${module}${report.isConfidential ? " / Confidential" : ""} report authorization: ${unauthorizedRecipients.join(", ")}.`,
          code: "RECIPIENT_UNAUTHORIZED",
        },
        { status: 403 }
      );
    }

    // 4. Render immutable PDF, store privately, persist management_reports snapshot, and post message to aConnect
    const pdfBuf = await renderManagementReportPdf(report);
    const storedFile = await storePrivateFile({
      workspaceId: ws.workspaceId,
      ownerUserId: auth.user.userId,
      sourceModule: "report",
      sourceRecordId: report.reportRef,
      fileName: `${report.reportRef}.pdf`,
      mimeType: "application/pdf",
      ext: ".pdf",
      buffer: pdfBuf,
    });

    const repId = `mrep_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    await query(
      `INSERT INTO management_reports (
         id, workspace_id, module, report_type, title, report_ref, fy_code,
         period_start, period_end, filters_json, confidentiality_level, row_count,
         summary_json, snapshot_data, file_id, generated_by, generated_by_name
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17)`,
      [
        repId,
        ws.workspaceId,
        report.module,
        report.reportType,
        report.title,
        report.reportRef,
        report.fyCode,
        report.periodStart,
        report.periodEnd,
        JSON.stringify({ applied: report.appliedFilters }),
        report.confidentialityLevel,
        report.rows.length,
        JSON.stringify(report.totals),
        JSON.stringify({ columns: report.columns, rows: report.rows.slice(0, 500) }),
        storedFile.id,
        auth.user.userId,
        auth.user.name,
      ]
    );

    const msgId = `cmsg_${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
    const clientMsgId = `share_${repId}`;
    const msgBody = `${note ? `${note}\n\n` : ""}Shared Management Report: ${report.title} (${report.reportRef}) · ${report.periodLabel} · [${report.confidentialityLevel}]`;
    const erpRefs = [
      {
        kind: "management_report",
        reportId: repId,
        reportRef: report.reportRef,
        title: report.title,
        module: report.module,
        period: report.periodLabel,
        confidentiality: report.confidentialityLevel,
        fileId: storedFile.id,
      },
    ];

    await query(
      `INSERT INTO connect_messages (
         id, conversation_id, workspace_id, sender_id, client_msg_id, body_text, attachments, erp_refs
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [
        msgId,
        conversationId,
        ws.workspaceId,
        auth.user.userId,
        clientMsgId,
        msgBody,
        JSON.stringify([
          {
            fileId: storedFile.id,
            name: `${report.reportRef}.pdf`,
            mimeType: "application/pdf",
            sizeBytes: storedFile.size_bytes,
          },
        ]),
        JSON.stringify(erpRefs),
      ]
    );

    await query(
      `UPDATE connect_conversations SET last_message_at = NOW(), last_message_preview = $1, updated_at = NOW() WHERE id = $2`,
      [`Shared report ${report.reportRef}`, conversationId]
    );
    await query(
      `UPDATE connect_participants SET unread_count = unread_count + 1, updated_at = NOW()
       WHERE conversation_id = $1 AND user_id <> $2 AND is_active = true`,
      [conversationId, auth.user.userId]
    );

    for (const m of members) {
      if (m.id !== auth.user.userId) {
        await createCentralNotification({
          workspaceId: ws.workspaceId,
          targetUserId: m.id,
          title: `Report Shared: ${report.title}`,
          message: `${auth.user.name} shared ${report.reportRef} in aConnect.`,
          module: "reports",
          category: "report_submission",
          recordRef: repId,
          linkView: "connect",
          linkRef: `conv:${conversationId}`,
          createdByUserId: auth.user.userId,
        });
      }
    }

    await logAudit(
      auth.user.userId,
      "MANAGEMENT_REPORT_SHARED",
      { reportId: repId, reportRef: report.reportRef, conversationId, module },
      { actorName: auth.user.name, module: "reports", recordRef: report.reportRef, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      success: true,
      reportId: repId,
      reportRef: report.reportRef,
      fileId: storedFile.id,
      messageId: msgId,
    });
  } catch (err: any) {
    if (String(err?.message || "").startsWith("FORBIDDEN:")) {
      return NextResponse.json({ error: err.message, code: "FORBIDDEN" }, { status: 403 });
    }
    console.error("Report share error:", err);
    return NextResponse.json({ error: err?.message || "Failed to share report." }, { status: 500 });
  }
}
