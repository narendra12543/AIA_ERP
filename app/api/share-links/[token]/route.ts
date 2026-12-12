import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hashShareToken, checkDlpAnomalyAndAlert } from "@/lib/dlp";
import { getSchema017Capabilities } from "@/lib/schema-compat";
import { generateManagementReport } from "@/lib/management-reports";
import { renderManagementReportPdf } from "@/lib/management-report-pdf";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!token || token.length < 20) {
    return NextResponse.json({ error: "Invalid share link token." }, { status: 400 });
  }

  const caps = await getSchema017Capabilities();
  if (!caps.shareLinks017) {
    return NextResponse.json({ error: "Share links feature requires Migration 017." }, { status: 503 });
  }

  const tokenHash = hashShareToken(token);
  const linkRes = await query(
    `SELECT * FROM enterprise_share_links WHERE token_hash = $1 LIMIT 1`,
    [tokenHash]
  );
  const link = linkRes?.rows[0];
  if (!link) {
    return NextResponse.json({ error: "Share link not found." }, { status: 404 });
  }
  if (link.revoked_at) {
    return NextResponse.json({ error: "This share link has been revoked." }, { status: 410 });
  }
  if (new Date(link.expires_at).getTime() <= Date.now()) {
    return NextResponse.json({ error: "This share link has expired." }, { status: 410 });
  }
  if (link.approval_status === "Pending_Approval") {
    return NextResponse.json({ error: "Share link is awaiting Administrator DLP approval." }, { status: 403 });
  }
  if (link.approval_status === "Rejected") {
    return NextResponse.json({ error: "Share link request was rejected by Administrator." }, { status: 403 });
  }
  if (link.max_downloads && Number(link.download_count || 0) >= Number(link.max_downloads)) {
    return NextResponse.json({ error: "Download limit reached for this share link." }, { status: 410 });
  }

  let actorId = link.created_by;
  let actorEmail = link.recipient_email || "external_recipient";
  let actorName = link.created_by_name || "External Recipient";

  if (link.require_auth) {
    const auth = await authenticateRequest(req);
    if ("error" in auth) {
      return NextResponse.json({ error: "Authentication required to access this protected share link.", code: auth.code }, { status: 401 });
    }
    if (link.recipient_email && auth.user.email.toLowerCase() !== String(link.recipient_email).toLowerCase()) {
      return NextResponse.json({ error: "Forbidden: Link is restricted to a different recipient email." }, { status: 403 });
    }
    actorId = auth.user.userId;
    actorEmail = auth.user.email;
    actorName = auth.user.name;
  }

  // Verify creator still has active account before servicing download
  const creatorRes = await query(
    `SELECT id, email, name, role, role_id, permissions, confidential_fields, status, offboarded_at
     FROM users WHERE id = $1 LIMIT 1`,
    [link.created_by]
  );
  const creator = creatorRes?.rows[0];
  if (!creator || creator.status !== "active" || creator.offboarded_at) {
    return NextResponse.json({ error: "Share link creator account is inactive." }, { status: 403 });
  }

  // Atomically increment download_count where max_downloads allows
  const upd = await query(
    `UPDATE enterprise_share_links
     SET download_count = download_count + 1, last_accessed_at = NOW()
     WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()
       AND (max_downloads IS NULL OR download_count < max_downloads)
     RETURNING download_count`,
    [link.id]
  );
  if (!upd || upd.rows.length === 0) {
    return NextResponse.json({ error: "Share link expired or download quota reached." }, { status: 410 });
  }

  await logAudit(
    actorId,
    "DLP_SHARE_LINK_ACCESSED",
    { linkId: link.id, resourceType: link.resource_type, resourceId: link.resource_id, classification: link.classification, actorEmail },
    { actorName, module: "dlp", recordRef: link.id, outcome: "SUCCESS" }
  );
  void checkDlpAnomalyAndAlert({
    userId: actorId,
    email: actorEmail,
    workspaceId: link.workspace_id,
    actionType: "export",
    detailRef: link.id,
  });

  // Render watermarked management report PDF if resourceType === 'management_report'
  const [modName, reportType] = String(link.resource_id || "overview:summary").split(":");
  const syntheticSession: any = {
    id: `share_${link.id}`,
    userId: creator.id,
    email: creator.email,
    name: `${creator.name} [Shared Link]`,
    role: creator.role,
    roleId: creator.role_id || null,
    permissions: Array.isArray(creator.permissions) ? creator.permissions : [],
    recordScopes: {},
    confidentialFields: creator.confidential_fields || {},
  };

  try {
    const report = await generateManagementReport(syntheticSession, link.workspace_id, {
      module: (modName || "overview") as any,
      reportType: reportType || "summary",
      periodPreset: "current_fy",
    });
    if (link.classification === "Restricted" || link.classification === "Confidential") {
      report.confidentialityLevel = link.classification;
    }
    const pdfBuf = await renderManagementReportPdf(report);
    const filename = `${(link.resource_ref || "AVEN360-Shared-Report").replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "no-store, private",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Unable to render shared document." }, { status: 403 });
  }
}
