import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { isCanonicalAdminSubject, hasPermission } from "@/lib/permissions";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { resolveTrustedRequestOrigin } from "@/lib/app-origin";
import { getSchema017Capabilities } from "@/lib/schema-compat";
import {
  DataClassification,
  evaluateShareGovernance,
  getDlpPolicy,
  hashShareToken,
  saveDlpPolicy,
} from "@/lib/dlp";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const policy = await getDlpPolicy();
  const caps = await getSchema017Capabilities();
  if (!caps.shareLinks017) {
    return NextResponse.json({ links: [], policy, schemaPending017: true });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user) || hasPermission(auth.user, "users.manage");
  const linksRes = await query(
    isAdmin
      ? `SELECT id, resource_type, resource_id, resource_ref, title, classification,
                recipient_email, recipient_name, require_auth, requires_approval,
                approval_status, approved_by, approved_at, max_downloads, download_count,
                expires_at, revoked_at, last_accessed_at, notes, created_by, created_by_name, created_at
         FROM enterprise_share_links
         WHERE workspace_id = $1
         ORDER BY created_at DESC LIMIT 100`
      : `SELECT id, resource_type, resource_id, resource_ref, title, classification,
                recipient_email, recipient_name, require_auth, requires_approval,
                approval_status, approved_by, approved_at, max_downloads, download_count,
                expires_at, revoked_at, last_accessed_at, notes, created_by, created_by_name, created_at
         FROM enterprise_share_links
         WHERE workspace_id = $1 AND created_by = $2
         ORDER BY created_at DESC LIMIT 60`,
    isAdmin ? [ws.workspaceId] : [ws.workspaceId, auth.user.userId]
  ).catch(() => null);

  return NextResponse.json({
    links: linksRes?.rows || [],
    policy,
    schemaPending017: false,
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "update_policy") {
    if (!isCanonicalAdminSubject(auth.user)) {
      return NextResponse.json({ error: "Only Canonical Admin may update DLP policies." }, { status: 403 });
    }
    const nextPolicy = await saveDlpPolicy(body.policy || body, auth.user.email);
    await logAudit(auth.user.userId, "DLP_POLICY_UPDATED", nextPolicy, {
      actorName: auth.user.name,
      module: "dlp",
      outcome: "SUCCESS",
    });
    return NextResponse.json({ success: true, policy: nextPolicy });
  }

  const caps = await getSchema017Capabilities();
  if (!caps.shareLinks017) {
    return NextResponse.json(
      { error: "Migration 017 (`enterprise_share_links`) is not yet applied on this database." },
      { status: 503 }
    );
  }

  if (action === "create_link") {
    const resourceType = String(body.resourceType || "management_report").trim().slice(0, 50);
    if (resourceType !== "management_report") {
      return NextResponse.json({ error: `Unsupported share link resourceType: ${resourceType}` }, { status: 400 });
    }
    const resourceId = String(body.resourceId || "").trim().slice(0, 140);
    if (resourceId && !/^[a-z0-9_:-]{1,140}$/i.test(resourceId)) {
      return NextResponse.json({ error: "Invalid resourceId format for share link." }, { status: 400 });
    }
    const title = String(body.title || "Protected ERP Document").trim().slice(0, 240);
    const classification: DataClassification = ["Public", "Internal", "Confidential", "Restricted"].includes(
      String(body.classification)
    )
      ? (String(body.classification) as DataClassification)
      : "Confidential";
    const recipientEmail = String(body.recipientEmail || "").trim().toLowerCase().slice(0, 255);
    const companyDomRes = await query(`SELECT email FROM company_profiles WHERE COALESCE(email, '') <> ''`).catch(() => ({ rows: [] }));
    const internalDomains = new Set<string>(["avenautomation.in"]);
    for (const r of companyDomRes?.rows || []) {
      const dom = String(r.email || "").trim().toLowerCase().split("@").pop();
      if (dom && dom.includes(".")) internalDomains.add(dom);
    }
    const recDomain = recipientEmail.includes("@") ? recipientEmail.split("@").pop() || "" : "";
    // Security rule: anonymous links (no recipientEmail) are treated as external so Confidential/Restricted links never bypass approval
    const isExternal = !recipientEmail || !internalDomains.has(recDomain);
    const policy = await getDlpPolicy();

    const gov = evaluateShareGovernance(auth.user, classification, isExternal, policy);
    if (!gov.allowed) {
      return NextResponse.json({ error: gov.reason || "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    const requireAuth = Boolean(body.requireAuth || (!recipientEmail && classification !== "Internal"));
    const watermarkEnabled = Boolean(
      body.watermarkEnabled !== undefined
        ? body.watermarkEnabled
        : classification !== "Internal" || policy.watermarkInternalReports
    );

    const expiryHours = Math.min(
      policy.maxShareExpiryHours,
      Math.max(1, Number(body.expiryHours || policy.defaultShareExpiryHours || 24))
    );
    const expiresAt = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();
    const maxDownloads =
      body.maxDownloads !== undefined && body.maxDownloads !== null && Number(body.maxDownloads) > 0
        ? Math.min(500, Number(body.maxDownloads))
        : null;

    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashShareToken(rawToken);
    const id = `shl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const approvalStatus = gov.requiresApproval ? "Pending_Approval" : "Approved";

    const ins = await query(
      `INSERT INTO enterprise_share_links (
         id, workspace_id, token_hash, resource_type, resource_id, resource_ref, title, classification,
         recipient_email, recipient_name, require_auth, requires_approval, approval_status,
         approved_by, approved_at, max_downloads, expires_at, notes, watermark_enabled, created_by, created_by_name
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       RETURNING id, resource_type, resource_id, resource_ref, title, classification, recipient_email,
                 requires_approval, approval_status, max_downloads, download_count, watermark_enabled, expires_at, created_at`,
      [
        id,
        ws.workspaceId,
        tokenHash,
        resourceType,
        resourceId,
        String(body.resourceRef || "").slice(0, 160),
        title,
        classification,
        recipientEmail,
        String(body.recipientName || "").slice(0, 200),
        requireAuth,
        gov.requiresApproval,
        approvalStatus,
        gov.requiresApproval ? null : auth.user.userId,
        gov.requiresApproval ? null : new Date().toISOString(),
        maxDownloads,
        expiresAt,
        String(body.notes || "").slice(0, 500),
        watermarkEnabled,
        auth.user.userId,
        auth.user.name,
      ]
    );

    if (gov.requiresApproval) {
      await createCentralNotification({
        workspaceId: ws.workspaceId,
        targetRole: "ADMIN",
        title: `DLP Share Approval Needed: ${title}`,
        message: `${auth.user.name} requested a ${classification} share link for ${recipientEmail || "external access"}.`,
        module: "dlp",
        category: "approval",
        recordRef: id,
        linkView: "settings",
        createdByUserId: auth.user.userId,
      });
    }

    await logAudit(
      auth.user.userId,
      "DLP_SHARE_LINK_CREATED",
      { id, resourceType, resourceId, classification, approvalStatus, expiresAt },
      { actorName: auth.user.name, module: "dlp", recordRef: id, outcome: "SUCCESS" }
    );

    const origin = resolveTrustedRequestOrigin();
    return NextResponse.json(
      {
        link: ins?.rows[0],
        shareUrl: `${origin}/api/share-links/${rawToken}`,
        requiresApproval: gov.requiresApproval,
      },
      { status: 201 }
    );
  }

  const linkId = String(body.linkId || "").trim();
  if (!linkId) return NextResponse.json({ error: "linkId is required." }, { status: 400 });

  const exRes = await query(`SELECT * FROM enterprise_share_links WHERE id = $1 AND workspace_id = $2 LIMIT 1`, [
    linkId,
    ws.workspaceId,
  ]);
  const ex = exRes?.rows[0];
  if (!ex) return NextResponse.json({ error: "Share link not found." }, { status: 404 });

  if (action === "approve_link" || action === "reject_link") {
    if (!isCanonicalAdminSubject(auth.user)) {
      return NextResponse.json({ error: "Canonical Admin required to approve or reject DLP share links." }, { status: 403 });
    }
    const nextStatus = action === "approve_link" ? "Approved" : "Rejected";
    await query(
      `UPDATE enterprise_share_links SET approval_status = $1, approved_by = $2, approved_at = NOW() WHERE id = $3`,
      [nextStatus, auth.user.userId, linkId]
    );
    await logAudit(auth.user.userId, action === "approve_link" ? "DLP_SHARE_LINK_APPROVED" : "DLP_SHARE_LINK_REJECTED", { linkId }, {
      actorName: auth.user.name,
      module: "dlp",
      recordRef: linkId,
      outcome: "SUCCESS",
    });
    return NextResponse.json({ success: true, approvalStatus: nextStatus });
  }

  if (action === "revoke_link") {
    if (ex.created_by !== auth.user.userId && !isCanonicalAdminSubject(auth.user)) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    await query(`UPDATE enterprise_share_links SET revoked_at = NOW(), revoked_by = $1 WHERE id = $2`, [
      auth.user.userId,
      linkId,
    ]);
    await logAudit(auth.user.userId, "DLP_SHARE_LINK_REVOKED", { linkId }, {
      actorName: auth.user.name,
      module: "dlp",
      recordRef: linkId,
      outcome: "SUCCESS",
    });
    return NextResponse.json({ success: true, revoked: true });
  }

  return NextResponse.json({ error: "Unsupported share-link action." }, { status: 400 });
}
