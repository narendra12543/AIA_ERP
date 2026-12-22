import { logAudit } from "@/lib/auth";
import { ConcurrencyConflictError, withTransaction } from "@/lib/db-integrity";
import { getFYFromDate } from "@/lib/financial-year";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import type { SessionData } from "@/lib/auth";

export interface ExpenseWorkflowParams {
  user: SessionData;
  id: string;
  action: string;
  expected_version?: number | null;
  approved_amount?: number;
  adjustment_reason?: string | null;
  reason?: string | null;
  note?: string | null;
  // Draft/resubmit editable fields
  amount?: number;
  expense_date?: string;
  category_name?: string;
  paid_to?: string;
  description?: string;
  payment_mode?: string;
  paid_by?: string;
  notes?: string;
}

export interface ExpenseWorkflowResult {
  status: number;
  body: Record<string, any>;
}

const APPROVABLE_EXPENSE_STATUSES = [
  "Submitted",
  "Under Review",
  "Changes Requested",
  "Pending Approval",
  "Pending",
];

const REVIEWABLE_EXPENSE_STATUSES = [
  "Submitted",
  "Under Review",
  "Pending Approval",
  "Pending",
];

/**
 * Canonical, single-source transactional expense workflow execution shared by
 * both `/api/expenses` (PUT) and `/api/approvals` (POST expense_claim).
 */
export async function executeExpenseWorkflowAction(
  params: ExpenseWorkflowParams
): Promise<ExpenseWorkflowResult> {
  const { user, id, action } = params;
  const isAdmin = isCanonicalAdminSubject(user);

  const txResult = await withTransaction(async (client) => {
    const cRes = await client.query(`SELECT * FROM expense_claims WHERE id = $1 FOR UPDATE`, [id]);
    const claim = cRes.rows[0];
    if (!claim) {
      return { status: 404 as const, body: { error: "Expense claim not found." } };
    }

    if (params.expected_version !== undefined && params.expected_version !== null) {
      const currentVersion = Number(claim.version ?? 1);
      if (Number(params.expected_version) !== currentVersion) {
        throw new ConcurrencyConflictError(
          "Expense claim was modified by another user. Please reload before saving.",
          currentVersion,
          { ...claim, version: currentVersion }
        );
      }
    }

    // Employee edit / resubmit / cancel on own Draft or Changes Requested
    if (action === "resubmit" || action === "edit_draft" || action === "cancel") {
      if (claim.user_id !== user.userId && !isAdmin) {
        return { status: 403 as const, body: { error: "Forbidden", code: "FORBIDDEN" } };
      }
      if (!["Draft", "Changes Requested", "Rejected", "Submitted"].includes(claim.status)) {
        return { status: 400 as const, body: { error: "Approved claims cannot be directly edited." } };
      }
      if (action === "cancel") {
        const upd = await client.query(
          `UPDATE expense_claims
           SET status = 'Cancelled', updated_at = NOW(), version = COALESCE(version, 1) + 1
           WHERE id = $1
           RETURNING *, COALESCE(version, 1) AS version`,
          [id]
        );
        await client.query(
          `INSERT INTO expense_approval_history (id, claim_id, action, actor_user_id, actor_email, actor_name, previous_status, new_status)
           VALUES ($1,$2,'CANCELLED',$3,$4,$5,$6,'Cancelled')`,
          [`eah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, id, user.userId, user.email, user.name, claim.status]
        );
        return {
          status: 200 as const,
          body: { success: true, status: "Cancelled", version: Number(upd.rows[0]?.version ?? 1), item: upd.rows[0] },
        };
      }

      const nextAmt = params.amount !== undefined ? Number(params.amount) : Number(claim.amount);
      if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
        return { status: 400 as const, body: { error: "Amount must be positive." } };
      }
      const nextDate = params.expense_date || claim.expense_date;
      const nextStatus = action === "resubmit" ? "Submitted" : "Draft";
      const upd = await client.query(
        `UPDATE expense_claims SET
           expense_date = $1, fy_code = $2, amount = $3, category_name = $4, paid_to = $5,
           description = $6, payment_mode = $7, paid_by = $8, notes = $9,
           status = $10, submitted_at = COALESCE(submitted_at, NOW()), updated_at = NOW(),
           version = COALESCE(version, 1) + 1
         WHERE id = $11
         RETURNING *, COALESCE(version, 1) AS version`,
        [
          nextDate,
          getFYFromDate(nextDate),
          nextAmt,
          params.category_name || claim.category_name,
          params.paid_to || claim.paid_to,
          params.description || claim.description,
          params.payment_mode || claim.payment_mode,
          params.paid_by === "Company" ? "Company" : "Self",
          params.notes !== undefined ? params.notes : claim.notes,
          nextStatus,
          id,
        ]
      );
      await client.query(
        `INSERT INTO expense_approval_history (id, claim_id, action, actor_user_id, actor_email, actor_name, note, previous_status, new_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          `eah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          id,
          action.toUpperCase(),
          user.userId,
          user.email,
          user.name,
          params.note || "Updated by employee",
          claim.status,
          nextStatus,
        ]
      );
      return {
        status: 200 as const,
        body: { success: true, status: nextStatus, version: Number(upd.rows[0]?.version ?? 1), item: upd.rows[0] },
      };
    }

    // Approval / Review / Reject / Request Changes
    const canApprove = isAdmin || hasPermission(user, "expenses.approve");
    const canReview = canApprove || hasPermission(user, "expenses.review");
    if (!canReview) {
      return { status: 403 as const, body: { error: "Forbidden", code: "FORBIDDEN" } };
    }

    if (action === "approve") {
      if (!canApprove) {
        return {
          status: 403 as const,
          body: { error: "Final expense approval requires Administrator permission.", code: "FORBIDDEN" },
        };
      }
      if (claim.user_id === user.userId && !isAdmin) {
        return { status: 403 as const, body: { error: "You cannot approve your own expense claim." } };
      }

      const approvedAmt =
        params.approved_amount !== undefined ? Number(params.approved_amount) : Number(claim.amount);
      if (!Number.isFinite(approvedAmt) || approvedAmt <= 0) {
        return { status: 400 as const, body: { error: "Approved amount must be positive." } };
      }
      if (approvedAmt !== Number(claim.amount) && !String(params.adjustment_reason || "").trim()) {
        return { status: 400 as const, body: { error: "Reason is required when adjusting the approved amount." } };
      }

      const upd = await client.query(
        `UPDATE expense_claims
         SET status = 'Approved',
             approved_amount = $1,
             adjustment_reason = $2,
             reimbursement_status = CASE WHEN paid_by = 'Self' THEN 'Pending' ELSE 'Not Required' END,
             approved_by = $3,
             approved_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP,
             version = COALESCE(version, 1) + 1
         WHERE id = $4 AND status = ANY($5::varchar[])
         RETURNING *, COALESCE(version, 1) AS version`,
        [approvedAmt, params.adjustment_reason || null, user.email, id, APPROVABLE_EXPENSE_STATUSES]
      );
      if (upd.rows.length === 0) {
        return {
          status: 409 as const,
          body: { error: "Expense claim is already approved or not in a submittable state." },
        };
      }

      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
      await client.query(
        `INSERT INTO finance_transactions (
          id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
          account_id, payment_mode, source_type, source_record_id, related_employee_id, created_by
        ) VALUES ($1,$2,$3,$4,'Expense',$5,$6,$7,$8,$9,$10,'expense_claim',$11,$12,$13)
        ON CONFLICT (id) DO NOTHING`,
        [
          `ftx_exp_${id}`,
          `TX-${claim.fy_code}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
          claim.expense_date,
          claim.fy_code,
          claim.category_name,
          claim.paid_to,
          claim.description,
          approvedAmt,
          claim.paid_by === "Company" ? "acc_bank_main" : null,
          claim.payment_mode,
          id,
          claim.employee_profile_id,
          user.email,
        ]
      );
      await client.query(
        `INSERT INTO expense_approval_history (id, claim_id, action, actor_user_id, actor_email, actor_name, note, previous_status, new_status)
         VALUES ($1,$2,'APPROVED',$3,$4,$5,$6,$7,'Approved')`,
        [
          `eah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          id,
          user.userId,
          user.email,
          user.name,
          params.adjustment_reason || params.note || "Approved",
          claim.status,
        ]
      );
      if (claim.user_id) {
        await client.query(
          `INSERT INTO erp_notifications (id, target_user_id, title, message, module, record_ref)
           VALUES ($1,$2,'Expense Approved',$3,'expenses',$4)`,
          [
            `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            claim.user_id,
            `Your claim ${claim.claim_no} for ₹${approvedAmt.toFixed(2)} has been approved.`,
            id,
          ]
        );
      }
      return {
        status: 200 as const,
        body: {
          success: true,
          status: "Approved",
          version: Number(upd.rows[0]?.version ?? 1),
          item: upd.rows[0],
        },
        audit: {
          action: "EXPENSE_APPROVED",
          details: { claimNo: claim.claim_no, approvedAmt },
          recordRef: claim.claim_no,
        },
      };
    }

    if (action === "reject" || action === "request_changes" || action === "under_review") {
      const reason = String(params.reason || "").trim();
      if ((action === "reject" || action === "request_changes") && !reason) {
        return { status: 400 as const, body: { error: "Reason is required." } };
      }
      const nextStatus =
        action === "reject" ? "Rejected" : action === "request_changes" ? "Changes Requested" : "Under Review";
      const upd = await client.query(
        `UPDATE expense_claims SET
           status = $1::varchar,
           rejection_reason = CASE WHEN $1::text = 'Rejected' THEN $2::text ELSE rejection_reason END,
           change_request_reason = CASE WHEN $1::text = 'Changes Requested' THEN $2::text ELSE change_request_reason END,
           reviewed_by = $3,
           reviewed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP,
           version = COALESCE(version, 1) + 1
         WHERE id = $4 AND status = ANY($5::varchar[])
         RETURNING *, COALESCE(version, 1) AS version`,
        [nextStatus, reason || null, user.email, id, REVIEWABLE_EXPENSE_STATUSES]
      );
      if (upd.rows.length === 0) {
        return {
          status: 409 as const,
          body: { error: "Expense claim is no longer in a reviewable state." },
        };
      }
      await client.query(
        `INSERT INTO expense_approval_history (id, claim_id, action, actor_user_id, actor_email, actor_name, note, previous_status, new_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          `eah_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          id,
          action.toUpperCase(),
          user.userId,
          user.email,
          user.name,
          reason || nextStatus,
          claim.status,
          nextStatus,
        ]
      );
      if (claim.user_id) {
        await client.query(
          `INSERT INTO erp_notifications (id, target_user_id, title, message, module, record_ref)
           VALUES ($1,$2,$3,$4,'expenses',$5)`,
          [
            `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            claim.user_id,
            `Expense ${nextStatus}`,
            `${claim.claim_no}: ${reason || nextStatus}`,
            id,
          ]
        );
      }
      return {
        status: 200 as const,
        body: {
          success: true,
          status: nextStatus,
          version: Number(upd.rows[0]?.version ?? 1),
          item: upd.rows[0],
        },
        audit: {
          action: `EXPENSE_${action.toUpperCase()}`,
          details: { claimNo: claim.claim_no, reason },
          recordRef: claim.claim_no,
        },
      };
    }

    return { status: 400 as const, body: { error: "Unknown action." } };
  });

  if (txResult.status === 200 && "audit" in txResult && txResult.audit) {
    await logAudit(user.userId, txResult.audit.action, txResult.audit.details, {
      actorName: user.name,
      module: "expenses",
      recordRef: txResult.audit.recordRef,
      outcome: "SUCCESS",
    });
  }

  return { status: txResult.status, body: txResult.body };
}
