import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { executeExpenseWorkflowAction } from "@/lib/expense-approvals";
import { ConcurrencyConflictError } from "@/lib/db-integrity";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { createCentralNotification } from "@/lib/notifications";
import { recordEntityTimeline } from "@/lib/erp-core";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";
import { UNDELEGATABLE_APPROVAL_KINDS } from "@/lib/delegation";

export const dynamic = "force-dynamic";

export interface UnifiedApprovalItem {
  id: string;
  approvalKind: string;
  entityType: string;
  entityId: string;
  entityRef: string;
  title: string;
  requestedBy: string;
  companyId: string;
  department: string;
  submittedAt: string;
  amount: number;
  version: number;
  status: string;
  viewTarget: string;
  summary: string;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const summaryOnly = req.nextUrl.searchParams.get("summary") === "1";

  const canPo = isAdmin; // Strict mandatory Admin-only PO approval
  const canExpense = isAdmin || hasPermission(auth.user, "expenses.approve");
  const canCampaign = isAdmin || hasPermission(auth.user, "mail.campaigns_approve") || hasPermission(auth.user, "marketing.approve");
  const canSecurity = isAdmin || hasPermission(auth.user, "security.manage");
  const canDlpShare = isAdmin || hasPermission(auth.user, "reports.confidential") || hasPermission(auth.user, "security.manage");
  const canStoreAdj = isAdmin || hasPermission(auth.user, "store.adjust_approve");
  const canDrawing = isAdmin || hasPermission(auth.user, "drawings.approve");
  const canLeave = isAdmin || hasPermission(auth.user, "people.leave_approve");
  const activeDelegations = Array.isArray(auth.user.activeDelegations) ? auth.user.activeDelegations : [];
  const delegatedKinds = new Set(activeDelegations.flatMap((d) => d.approvalKinds || []));
  const canPayrollApprove = isAdmin || hasPermission(auth.user, "hr.payroll_approve");
  const canAccessReq = isAdmin;

  if (!canPo && !canExpense && !canCampaign && !canSecurity && !canDlpShare && !canStoreAdj && !canDrawing && !canLeave && !canPayrollApprove && delegatedKinds.size === 0 && !hasPermission(auth.user, "approvals.view")) {
    return NextResponse.json({ items: [], pendingCount: 0 });
  }

  const items: UnifiedApprovalItem[] = [];

  if (summaryOnly) {
    const counts = await Promise.all([
      canPo
        ? query(`SELECT COUNT(*)::int AS cnt FROM purchase_orders WHERE approval_status IN ('Pending Approval', 'Submitted')`, []).catch(() => null)
        : Promise.resolve(null),
      canExpense || delegatedKinds.has("expense_claim")
        ? query(`SELECT COUNT(*)::int AS cnt FROM expense_claims WHERE status IN ('Submitted', 'Under Review', 'Pending Approval', 'Pending')`, []).catch(() => null)
        : Promise.resolve(null),
      canCampaign || delegatedKinds.has("campaign")
        ? query(`SELECT COUNT(*)::int AS cnt FROM mail_campaigns WHERE status = 'Pending Approval'`, []).catch(() => null)
        : Promise.resolve(null),
      canSecurity
        ? query(`SELECT COUNT(*)::int AS cnt FROM trusted_devices WHERE approval_status IN ('Pending', 'Pending Approval')`, []).catch(() => null)
        : Promise.resolve(null),
      canDlpShare
        ? query(`SELECT COUNT(*)::int AS cnt FROM enterprise_share_links WHERE approval_status IN ('Pending', 'Pending_Approval') AND revoked_at IS NULL`, []).catch(() => null)
        : Promise.resolve(null),
      query(`SELECT approval_kind FROM central_approval_requests WHERE status = 'Pending' LIMIT 100`, []).catch(() => null),
    ]);
    let total = 0;
    for (let i = 0; i < 5; i++) {
      total += Number(counts[i]?.rows?.[0]?.cnt || 0);
    }
    for (const r of counts[5]?.rows || []) {
      const kind = String(r.approval_kind || "");
      const allowed =
        isAdmin ||
        (kind === "stock_adjustment" && (canStoreAdj || delegatedKinds.has("stock_adjustment"))) ||
        (kind === "drawing" && (canDrawing || delegatedKinds.has("drawing"))) ||
        (kind === "leave_request" && (canLeave || delegatedKinds.has("leave_request"))) ||
        (kind === "whatsapp_campaign" && (canCampaign || delegatedKinds.has("whatsapp_campaign"))) ||
        (kind === "purchase_requisition" && hasPermission(auth.user, "purchase_order.approve")) ||
        (kind === "access_request" && canAccessReq) ||
        (kind === "payroll_run" && canPayrollApprove);
      if (allowed) total++;
    }
    return NextResponse.json({ pendingCount: total });
  }

  const [poRes, expRes, cmpRes, devRes, dlpRes, cenRes] = await Promise.all([
    canPo
      ? query(
          `SELECT id, po_number, vendor_name, total, submitted_by, created_by, submitted_at, updated_at, approval_status, current_version, issuing_company_id
           FROM purchase_orders
           WHERE approval_status IN ('Pending Approval', 'Submitted')
           ORDER BY submitted_at DESC NULLS LAST, updated_at DESC
           LIMIT 100`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    canExpense || delegatedKinds.has("expense_claim")
      ? query(
          `SELECT ec.id, ec.claim_no,
                  COALESCE(u.name, ep.full_name, u.email, ec.paid_to) AS employee_name,
                  COALESCE(u.email, '') AS employee_email,
                  ec.category_name AS category,
                  ec.amount AS total_amount,
                  ec.submitted_at,
                  ec.status,
                  COALESCE(ec.version, 1) AS version,
                  COALESCE(ep.department, 'General') AS department
           FROM expense_claims ec
           LEFT JOIN users u ON u.id = ec.user_id
           LEFT JOIN employee_profiles ep ON ep.id = ec.employee_profile_id
           WHERE ec.status IN ('Submitted', 'Under Review', 'Pending Approval', 'Pending')
           ORDER BY ec.submitted_at DESC NULLS LAST
           LIMIT 100`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    canCampaign || delegatedKinds.has("campaign")
      ? query(
          `SELECT id, name, subject, COALESCE(created_by_name, created_by, 'Marketing') AS created_by_email, total_recipients, updated_at, status
           FROM mail_campaigns
           WHERE status = 'Pending Approval'
           ORDER BY updated_at DESC LIMIT 50`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    canSecurity
      ? query(
          `SELECT td.id, COALESCE(u.email, td.user_id) AS user_email, td.device_name, td.first_login_at AS created_at, td.approval_status AS status
           FROM trusted_devices td
           LEFT JOIN users u ON u.id = td.user_id
           WHERE td.approval_status IN ('Pending', 'Pending Approval')
           ORDER BY td.first_login_at DESC LIMIT 50`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    canDlpShare
      ? query(
          `SELECT id, title, resource_ref, COALESCE(created_by_name, created_by, 'Employee') AS created_by_email, created_at, approval_status
           FROM enterprise_share_links
           WHERE approval_status IN ('Pending', 'Pending_Approval') AND revoked_at IS NULL
           ORDER BY created_at DESC LIMIT 50`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    query(`SELECT * FROM central_approval_requests WHERE status = 'Pending' ORDER BY created_at DESC LIMIT 100`, []).catch(() => null),
  ]);

  for (const r of poRes?.rows || []) {
    items.push({
      id: r.id,
      approvalKind: "purchase_order",
      entityType: "purchase_order",
      entityId: r.id,
      entityRef: r.po_number,
      title: `Purchase Order ${r.po_number} — ${r.vendor_name || "Vendor"}`,
      requestedBy: r.submitted_by || r.created_by || "Purchase Team",
      companyId: r.issuing_company_id || "primary",
      department: "Procurement",
      submittedAt: r.submitted_at || r.updated_at || new Date().toISOString(),
      amount: Number(r.total || 0),
      version: Number(r.current_version || 1),
      status: r.approval_status || "Pending Approval",
      viewTarget: "purchase_orders",
      summary: `Explicit Admin approval required before supplier dispatch or final PDF export (v${Number(r.current_version || 1)})`,
    });
  }

  for (const r of expRes?.rows || []) {
    items.push({
      id: r.id,
      approvalKind: "expense_claim",
      entityType: "expense_claim",
      entityId: r.id,
      entityRef: r.claim_no || r.id,
      title: `Expense Claim ${r.claim_no || r.id} — ${r.employee_name || r.employee_email}`,
      requestedBy: r.employee_name || r.employee_email || "Employee",
      companyId: "primary",
      department: r.department || "General",
      submittedAt: r.submitted_at || new Date().toISOString(),
      amount: Number(r.total_amount || 0),
      version: Number(r.version || 1),
      status: r.status,
      viewTarget: "finance",
      summary: r.category || "Expense claim approval",
    });
  }

  for (const r of cmpRes?.rows || []) {
    items.push({
      id: r.id,
      approvalKind: "campaign",
      entityType: "mail_campaign",
      entityId: r.id,
      entityRef: r.name,
      title: `Campaign Approval: ${r.name}`,
      requestedBy: r.created_by_email || "Marketing",
      companyId: "primary",
      department: "Sales & Marketing",
      submittedAt: r.updated_at || new Date().toISOString(),
      amount: 0,
      version: 1,
      status: r.status,
      viewTarget: "marketing",
      summary: `${r.subject || "Campaign"} · ${Number(r.total_recipients || 0)} consented recipients`,
    });
  }

  for (const r of devRes?.rows || []) {
    items.push({
      id: r.id,
      approvalKind: "device_request",
      entityType: "trusted_device",
      entityId: r.id,
      entityRef: r.user_email,
      title: `Device Approval: ${r.device_name || "Browser Device"}`,
      requestedBy: r.user_email,
      companyId: "primary",
      department: "Security",
      submittedAt: r.created_at || new Date().toISOString(),
      amount: 0,
      version: 1,
      status: r.status || "Pending",
      viewTarget: "settings",
      summary: `Login device authorization requested by ${r.user_email}`,
    });
  }

  for (const r of dlpRes?.rows || []) {
    items.push({
      id: r.id,
      approvalKind: "share_link",
      entityType: "share_link",
      entityId: r.id,
      entityRef: r.resource_ref || r.id,
      title: `DLP Share Approval: ${r.title}`,
      requestedBy: r.created_by_email || "Employee",
      companyId: "primary",
      department: "Governance",
      submittedAt: r.created_at || new Date().toISOString(),
      amount: 0,
      version: 1,
      status: "Pending",
      viewTarget: "settings",
      summary: `External restricted document link (${r.resource_ref || r.id})`,
    });
  }

  for (const r of cenRes?.rows || []) {
    const kind = String(r.approval_kind || "");
    const allowed =
      isAdmin ||
      (kind === "stock_adjustment" && (canStoreAdj || delegatedKinds.has("stock_adjustment"))) ||
      (kind === "drawing" && (canDrawing || delegatedKinds.has("drawing"))) ||
      (kind === "leave_request" && (canLeave || delegatedKinds.has("leave_request"))) ||
      (kind === "whatsapp_campaign" && (canCampaign || delegatedKinds.has("whatsapp_campaign"))) ||
      (kind === "purchase_requisition" && hasPermission(auth.user, "purchase_order.approve")) ||
      (kind === "access_request" && canAccessReq) ||
      (kind === "payroll_run" && canPayrollApprove);
    if (!allowed) continue;
    items.push({
      id: r.id,
      approvalKind: kind,
      entityType: r.entity_type,
      entityId: r.entity_id,
      entityRef: r.entity_ref || r.entity_id,
      title: r.title,
      requestedBy: r.requested_by_name || r.requested_by_user_id || "Employee",
      companyId: r.company_id || "primary",
      department: r.department_id || "Operations",
      submittedAt: r.created_at || new Date().toISOString(),
      amount: Number(r.amount || 0),
      version: Number(r.record_version || 1),
      status: r.status,
      viewTarget:
        kind === "stock_adjustment"
          ? "store"
          : kind === "drawing"
          ? "projects"
          : kind === "leave_request"
          ? "people"
          : kind === "whatsapp_campaign"
          ? "marketing"
          : "purchase_orders",
      summary: r.remarks || `${kind.replace(/_/g, " ")} approval`,
    });
  }

  items.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

  return NextResponse.json({ items, pendingCount: items.length });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const approvalKind = String(body.approvalKind || "").trim();
  const id = String(body.id || "").trim();
  const action = String(body.action || "").trim().toLowerCase();
  const remarks = String(body.remarks || "").trim();
  const expectedVersion = body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined;

  if (!approvalKind || !id || !["approve", "reject", "request_changes"].includes(action)) {
    return NextResponse.json({ error: "approvalKind, id, and valid action (approve|reject|request_changes) are required." }, { status: 400 });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);

  // 1. Purchase Order: Mandatory Admin-Only Explicit Approval with version binding
  if (approvalKind === "purchase_order") {
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Mandatory Admin approval is required for all Purchase Orders.", code: "ADMIN_ONLY_PO_APPROVAL" },
        { status: 403 }
      );
    }
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const rowRes = await client.query(
        `SELECT id, po_number, vendor_name, submitted_by, created_by, approval_status, current_version, approved_version, data
         FROM purchase_orders WHERE id = $1 OR po_number = $1 FOR UPDATE`,
        [id]
      );
      if (rowRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Purchase Order not found." }, { status: 404 });
      }
      const row = rowRes.rows[0];
      const curVer = Number(row.current_version || row.data?.current_version || 1);
      if (expectedVersion !== undefined && expectedVersion !== curVer) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: `Version mismatch: PO was modified (current v${curVer}, expected v${expectedVersion}). Refresh before approving.`, code: "VERSION_CONFLICT" },
          { status: 409 }
        );
      }
      if (action === "approve" && row.approval_status === "Approved" && Number(row.approved_version || 0) === curVer) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: `Purchase Order ${row.po_number} v${curVer} is already approved.` }, { status: 409 });
      }

      const nextStatus = action === "approve" ? "Approved" : action === "reject" ? "Rejected" : "Changes Requested";
      const nextApprovedVer = action === "approve" ? curVer : 0;
      const nowIso = new Date().toISOString();
      const updatedData = {
        ...(row.data || {}),
        approval_status: nextStatus,
        approved_by: action === "approve" ? auth.user.email : null,
        approved_at: action === "approve" ? nowIso : null,
        approved_version: nextApprovedVer,
        approval_remarks: remarks || null,
        current_version: curVer,
      };
      await client.query(
        `UPDATE purchase_orders
         SET approval_status = $1,
             approved_by = $2,
             approved_at = $3,
             approval_remarks = $4,
             approved_version = $5,
             data = $6,
             updated_by = $7,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $8`,
        [nextStatus, action === "approve" ? auth.user.email : null, action === "approve" ? nowIso : null, remarks || null, nextApprovedVer, JSON.stringify(updatedData), auth.user.email, row.id]
      );
      await client.query("COMMIT");

      await recordEntityTimeline({
        entityType: "purchase_order",
        entityId: row.id,
        entityRef: row.po_number,
        eventType: `po_${action}`,
        summary: `Admin ${nextStatus} PO ${row.po_number} (v${curVer})${remarks ? ` — ${remarks}` : ""}`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });

      const targetEmail = row.submitted_by || row.created_by;
      if (targetEmail) {
        const uRes = await query(`SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [targetEmail]).catch(() => null);
        await createCentralNotification({
          targetUserId: uRes?.rows[0]?.id || null,
          targetRole: uRes?.rows[0]?.id ? null : "Purchase",
          title: `PO ${row.po_number}: ${nextStatus}`,
          message: `Purchase Order ${row.po_number} (${row.vendor_name || "Vendor"}) marked ${nextStatus} by ${auth.user.name}.`,
          module: "purchase_order",
          category: "approval",
          recordRef: row.po_number,
          linkView: "purchase_orders",
          createdByUserId: auth.user.userId,
        });
      }

      await logAudit(auth.user.userId, `PO_${nextStatus.toUpperCase().replace(/\s+/g, "_")}`, { po_number: row.po_number, curVer, remarks }, { actorName: auth.user.name, module: "purchase_order", recordRef: row.po_number, outcome: "SUCCESS" });
      if (nextStatus === "Approved") {
        await triggerDomainAutomationEvent({
          event: "po.issued",
          companyId: row.issuing_company_id || "primary",
          entityType: "purchase_order",
          entityId: id,
          entityRef: row.po_number,
          actorUserId: auth.user.userId,
          actorName: auth.user.name,
        }).catch(() => {});
      }
      return NextResponse.json({ success: true, item: updatedData });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Failed to process PO approval:", e);
      return NextResponse.json({ error: "Failed to process Purchase Order approval. Please try again." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  // 2. Expense Claims — unified canonical transactional workflow shared with /api/expenses
  if (approvalKind === "expense_claim") {
    try {
      const result = await executeExpenseWorkflowAction({
        user: auth.user,
        id,
        action,
        expected_version: expectedVersion,
        approved_amount: body.approved_amount,
        adjustment_reason: body.adjustment_reason || remarks || null,
        reason: remarks || body.reason || null,
        note: remarks || body.note || null,
      });
      if (result.status === 200 && action === "approve" && result.body?.item?.paid_by === "Self") {
        await triggerDomainAutomationEvent({
          event: "expense.approved",
          entityType: "expense_claim",
          entityId: String(id),
          entityRef: String(result.body?.item?.claim_no || id),
          actorUserId: auth.user.userId,
          actorName: auth.user.name,
        }).catch(() => {});
      }
      return NextResponse.json(result.body, { status: result.status });
    } catch (e: any) {
      if (e instanceof ConcurrencyConflictError) {
        return NextResponse.json(
          { error: e.message, code: e.code, serverRecord: e.serverRecord },
          { status: 409 }
        );
      }
      console.error("Failed to process expense approval:", e);
      return NextResponse.json({ error: "Failed to process expense approval. Please try again." }, { status: 500 });
    }
  }

  // 3. Mail Campaigns
  if (approvalKind === "campaign") {
    if (!isAdmin && !hasPermission(auth.user, "mail.campaigns_approve") && !hasPermission(auth.user, "marketing.approve")) {
      return NextResponse.json({ error: "Forbidden: Campaign approval permission required." }, { status: 403 });
    }
    const nextStatus = action === "approve" ? "Approved" : action === "reject" ? "Rejected" : "Draft";
    const res = await query(
      `UPDATE mail_campaigns SET status = $1, approved_by = $2, approved_by_name = $3, approved_at = CURRENT_TIMESTAMP, rejection_reason = $4, updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 AND status = 'Pending Approval' RETURNING *`,
      [nextStatus, auth.user.userId, auth.user.name, action === "approve" ? null : (remarks || null), id]
    );
    if (!res || res.rows.length === 0) return NextResponse.json({ error: "Pending campaign not found." }, { status: 404 });
    await logAudit(auth.user.userId, `CAMPAIGN_${nextStatus.toUpperCase()}`, { id, remarks }, { actorName: auth.user.name, module: "marketing", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, item: res.rows[0] });
  }

  // 4. Trusted Device Approval
  if (approvalKind === "device_request") {
    if (!isAdmin && !hasPermission(auth.user, "security.manage")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (action === "request_changes") {
      return NextResponse.json({ error: "Device requests only support approve or reject." }, { status: 400 });
    }
    const nextStatus = action === "approve" ? "Approved" : "Rejected";
    const res = await query(
      `UPDATE trusted_devices SET approval_status = $1, approved_by = $2, approved_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND approval_status IN ('Pending', 'Pending Approval') RETURNING *`,
      [nextStatus, auth.user.userId, id]
    );
    if (!res || res.rows.length === 0) return NextResponse.json({ error: "Pending device request not found." }, { status: 404 });
    await logAudit(auth.user.userId, `DEVICE_${nextStatus.toUpperCase()}`, { id, remarks }, { actorName: auth.user.name, module: "security", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, item: res.rows[0] });
  }

  // 4b. DLP External Share Link Approval
  if (approvalKind === "share_link") {
    if (!isAdmin && !hasPermission(auth.user, "reports.confidential") && !hasPermission(auth.user, "security.manage")) {
      return NextResponse.json({ error: "Forbidden: DLP share link approval permission required." }, { status: 403 });
    }
    if (action === "request_changes") {
      return NextResponse.json({ error: "Share links only support approve or reject." }, { status: 400 });
    }
    const nextStatus = action === "approve" ? "Approved" : "Rejected";
    const res = await query(
      `UPDATE enterprise_share_links
       SET approval_status = $1::varchar,
           approved_by = $2,
           approved_at = CURRENT_TIMESTAMP,
           revoked_at = CASE WHEN $1::text = 'Rejected' THEN CURRENT_TIMESTAMP ELSE revoked_at END
       WHERE id = $3 AND approval_status IN ('Pending', 'Pending_Approval') AND revoked_at IS NULL
       RETURNING *`,
      [nextStatus, auth.user.userId, id]
    );
    if (!res || res.rows.length === 0) return NextResponse.json({ error: "Pending share link request not found." }, { status: 404 });
    await logAudit(auth.user.userId, `SHARE_LINK_${nextStatus.toUpperCase()}`, { id, remarks }, { actorName: auth.user.name, module: "security", recordRef: res.rows[0].resource_ref || id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, item: res.rows[0] });
  }

  // 5. Generic Central Approval Request (Drawings, Stock Adjustments, Leave, PR, WhatsApp)
  const existingCen = await query(`SELECT * FROM central_approval_requests WHERE id = $1 AND status = 'Pending' LIMIT 1`, [id]);
  if (!existingCen || existingCen.rows.length === 0) {
    return NextResponse.json({ error: "Pending approval request not found or already decided." }, { status: 404 });
  }
  const cenTargetRow = existingCen.rows[0];
  const cenKind = String(cenTargetRow.approval_kind || "");
  const activeDels = Array.isArray(auth.user.activeDelegations) ? auth.user.activeDelegations : [];
  const matchingDel = !UNDELEGATABLE_APPROVAL_KINDS.has(cenKind)
    ? activeDels.find((d) => (d.approvalKinds || []).includes(cenKind))
    : undefined;

  if (!isAdmin && matchingDel) {
    if (cenTargetRow.requested_by_user_id === auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Delegated approver cannot approve their own request." }, { status: 403 });
    }
    const reqAmt = Number(cenTargetRow.amount || 0);
    if (matchingDel.maxMonetaryLimit !== null && reqAmt > Number(matchingDel.maxMonetaryLimit)) {
      return NextResponse.json(
        { error: `Forbidden: Request amount (${reqAmt}) exceeds delegated limit (${matchingDel.maxMonetaryLimit}).` },
        { status: 403 }
      );
    }
  }

  const allowedCen =
    isAdmin ||
    Boolean(matchingDel) ||
    (cenKind === "stock_adjustment" && hasPermission(auth.user, "store.adjust_approve")) ||
    (cenKind === "drawing" && hasPermission(auth.user, "drawings.approve")) ||
    (cenKind === "leave_request" && hasPermission(auth.user, "people.leave_approve")) ||
    (cenKind === "whatsapp_campaign" && (hasPermission(auth.user, "marketing.approve") || hasPermission(auth.user, "mail.campaigns_approve"))) ||
    (cenKind === "purchase_requisition" && hasPermission(auth.user, "purchase_order.approve")) ||
    (cenKind === "scope_variation" && (hasPermission(auth.user, "projects.manage") || hasPermission(auth.user, "finance.orders"))) ||
    (cenKind === "payroll_run" && hasPermission(auth.user, "hr.payroll_approve"));
  if (!allowedCen) {
    return NextResponse.json({ error: `Forbidden: Missing approval permission for ${cenKind || "this request"}.` }, { status: 403 });
  }
  const nextCenStatus = action === "approve" ? "Approved" : action === "reject" ? "Rejected" : "Changes Requested";
  if (cenKind === "leave_request" && !isAdmin && existingCen.rows[0].requested_by_user_id === auth.user.userId) {
    return NextResponse.json({ error: "Forbidden: Self-approval of leave requests is not permitted." }, { status: 403 });
  }
  const cenRes = await query(
    `UPDATE central_approval_requests
     SET status = $1, remarks = $2, decided_by_user_id = $3, decided_by_name = $4, decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE id = $5 AND status = 'Pending'
     RETURNING *`,
    [nextCenStatus, remarks || null, auth.user.userId, auth.user.name, id]
  );
  if (!cenRes || cenRes.rows.length === 0) {
    return NextResponse.json({ error: "Pending approval request not found or already decided." }, { status: 404 });
  }
  const cenRow = cenRes.rows[0];

  // Execute domain state transitions for linked central approval kinds
  if (cenKind === "leave_request" && cenRow.entity_id) {
    await query(
      `UPDATE employee_leave_requests SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP WHERE id = $3`,
      [nextCenStatus === "Approved" ? "Approved" : "Rejected", auth.user.email, cenRow.entity_id]
    ).catch(() => {});
  } else if (cenKind === "drawing" && cenRow.entity_id) {
    const isAppr = nextCenStatus === "Approved";
    await query(
      `UPDATE project_drawings
       SET approval_status = $1,
           locked_for_production = $2,
           approved_by = CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at = CASE WHEN $2 THEN CURRENT_TIMESTAMP ELSE approved_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [isAppr ? "Approved" : nextCenStatus, isAppr, auth.user.email, cenRow.entity_id]
    ).catch(() => {});
    if (isAppr) {
      await triggerDomainAutomationEvent({
        event: "drawing.approved",
        companyId: cenRow.company_id || "primary",
        entityType: "drawing",
        entityId: cenRow.entity_id,
        entityRef: cenRow.entity_ref || cenRow.entity_id,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
  } else if (cenKind === "payroll_run" && cenRow.entity_id) {
    await query(
      `UPDATE payroll_runs SET status = $1, approved_by = CASE WHEN $1 = 'Approved' THEN $2 ELSE approved_by END, approved_at = CASE WHEN $1 = 'Approved' THEN CURRENT_TIMESTAMP ELSE approved_at END, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
      [nextCenStatus, auth.user.email, cenRow.entity_id]
    ).catch(() => {});
  } else if (cenKind === "scope_variation" && cenRow.entity_id) {
    await query(
      `UPDATE order_scope_variations
       SET internal_status = $1, approved_by = $2, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [nextCenStatus, auth.user.name, cenRow.entity_id]
    ).catch(() => {});
  } else if (cenKind === "stock_adjustment" && nextCenStatus === "Approved" && cenRow.entity_id) {
    const qtyMatch = String(cenRow.remarks || cenRow.title || "").match(/Qty\s*=\s*(-?\d+(?:\.\d+)?)/i) || String(cenRow.title || "").match(/\(([+-]?\d+(?:\.\d+)?)\)/);
    const costMatch = String(cenRow.remarks || "").match(/Cost\s*=\s*(\d+(?:\.\d+)?)/i);
    const adjQty = qtyMatch ? Number(qtyMatch[1]) : 0;
    const unitCost = costMatch ? Number(costMatch[1]) : 0;
    const whId = String(cenRow.entity_ref || "wh_main").trim() || "wh_main";
    if (Number.isFinite(adjQty) && adjQty !== 0) {
      const pool = getDbPool();
      if (pool) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const bRes = await client.query(`SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`, [whId, cenRow.entity_id]);
          const curBal = Number(bRes.rows[0]?.quantity_on_hand || 0);
          const nextBal = Number((curBal + adjQty).toFixed(3));
          if (nextBal >= 0) {
            const balId = bRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
            await client.query(
              `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, avg_unit_cost, updated_at)
               VALUES ($1,$2,$3,$4,$4,$5,CURRENT_TIMESTAMP)
               ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
                 quantity_on_hand = $4,
                 available_qty = $4 - stock_balances.reserved_qty,
                 updated_at = CURRENT_TIMESTAMP`,
              [balId, whId, cenRow.entity_id, nextBal, unitCost]
            );
            await client.query(
              `INSERT INTO stock_movements (id, company_id, warehouse_id, item_id, movement_type, qty_delta, unit_cost, reference_type, reference_id, notes, created_by)
               VALUES ($1,$2,$3,$4,'Adjustment',$5,$6,'central_approval',$7,$8,$9)`,
              [`sm_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, cenRow.company_id || "primary", whId, cenRow.entity_id, adjQty, unitCost, id, `Approved adjustment: ${cenRow.remarks || ""}`, auth.user.email]
            );
          }
          await client.query("COMMIT");
        } catch {
          await client.query("ROLLBACK").catch(() => {});
        } finally {
          client.release();
        }
      }
    }
  }
  if (cenRow.requested_by_user_id && cenRow.requested_by_user_id !== auth.user.userId) {
    await createCentralNotification({
      targetUserId: String(cenRow.requested_by_user_id),
      title: `${cenKind.replace(/_/g, " ")} ${nextCenStatus}`,
      message: `${cenRow.title} (${nextCenStatus})${remarks ? ` · ${remarks}` : ""}`,
      module: "approvals",
      category: "approval",
      recordRef: cenRow.entity_ref || id,
      linkView: cenKind === "leave_request" ? "people" : "approvals",
      linkRef: cenRow.entity_id || id,
      createdByUserId: auth.user.userId,
    });
  }
  await recordEntityTimeline({
    entityType: cenRow.entity_type,
    entityId: cenRow.entity_id,
    entityRef: cenRow.entity_ref,
    eventType: `approval_${action}`,
    summary: `${auth.user.name} marked ${cenRow.approval_kind.replace(/_/g, " ")} ${nextCenStatus}${remarks ? `: ${remarks}` : ""}`,
    actorUserId: auth.user.userId,
    actorName: auth.user.name,
  });
  await logAudit(auth.user.userId, `CENTRAL_APPROVAL_${nextCenStatus.toUpperCase()}`, { id, kind: cenRow.approval_kind, remarks }, { actorName: auth.user.name, module: "approvals", recordRef: cenRow.entity_ref || id, outcome: "SUCCESS" });
  return NextResponse.json({ success: true, item: cenRow });
}
