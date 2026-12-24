import { NextRequest, NextResponse } from "next/server";
import { executeExpenseWorkflowAction } from "@/lib/expense-approvals";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logFinancialAudit } from "@/lib/auth";
import { getCurrentBusinessDate, getFYDateRange, getFYFromDate, getMonthDateRange } from "@/lib/financial-year";
import { ConcurrencyConflictError, withTransaction } from "@/lib/db-integrity";
import { assertPeriodOpen, postBalancedVoucher, resolveAccountCoaId, roundMoney } from "@/lib/accounting-engine";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const canViewAll =
    auth.user.role === "Admin" ||
    auth.user.permissions.includes("expenses.view") ||
    auth.user.permissions.includes("expenses.review") ||
    auth.user.permissions.includes("expenses.approve");
  const canViewOwn = auth.user.permissions.includes("expenses.view_own") || auth.user.permissions.includes("expenses.submit");

  if (!canViewAll && !canViewOwn) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='expense_claims'`,
      []
    );
    if (!tbl || tbl.rows.length === 0) {
      return NextResponse.json({ items: [], summary: {}, tableMissing: true });
    }

    const fy = req.nextUrl.searchParams.get("fy") || "ALL";
    const month = req.nextUrl.searchParams.get("month") || "ALL";
    const scope = req.nextUrl.searchParams.get("scope") || (canViewAll ? "all" : "own");
    const statusFilter = req.nextUrl.searchParams.get("status") || "";
    const categoryFilter = req.nextUrl.searchParams.get("category") || "";
    const search = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

    const where: string[] = [];
    const params: any[] = [];

    // Strict IDOR protection: non-privileged users ONLY ever see their own claims
    if (!canViewAll || scope === "own") {
      params.push(auth.user.userId);
      where.push(`ec.user_id = $${params.length}`);
    }

    if (fy && fy.toUpperCase() !== "ALL") {
      const monthRange = month && month !== "ALL" ? getMonthDateRange(fy, month) : null;
      if (monthRange) {
        params.push(monthRange.startDate, monthRange.endDate);
        where.push(`ec.expense_date >= $${params.length - 1} AND ec.expense_date <= $${params.length}`);
      } else {
        const range = getFYDateRange(fy);
        params.push(range.startDate, range.endDate);
        where.push(`ec.expense_date >= $${params.length - 1} AND ec.expense_date <= $${params.length}`);
      }
    }
    if (statusFilter && statusFilter !== "ALL") {
      params.push(statusFilter);
      where.push(`ec.status = $${params.length}`);
    }
    if (categoryFilter && categoryFilter !== "ALL") {
      params.push(categoryFilter);
      where.push(`ec.category_name = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(LOWER(ec.paid_to) LIKE $${params.length} OR LOWER(ec.description) LIKE $${params.length} OR LOWER(ec.claim_no) LIKE $${params.length})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT ec.*, ep.employee_id AS emp_code, ep.full_name AS emp_name, ep.department AS emp_dept
       FROM expense_claims ec
       LEFT JOIN employee_profiles ep ON ep.id = ec.employee_profile_id
       ${whereSql}
       ORDER BY ec.expense_date DESC, ec.created_at DESC
       LIMIT 250`,
      params
    );

    const items = res?.rows || [];
    const summary = {
      totalCount: items.length,
      pendingApprovalCount: items.filter((r: any) => r.status === "Submitted" || r.status === "Under Review").length,
      pendingApprovalAmount: items
        .filter((r: any) => r.status === "Submitted" || r.status === "Under Review")
        .reduce((s: number, r: any) => s + Number(r.amount || 0), 0),
      approvedAmount: items
        .filter((r: any) => r.status === "Approved")
        .reduce((s: number, r: any) => s + Number(r.approved_amount ?? r.amount ?? 0), 0),
      rejectedCount: items.filter((r: any) => r.status === "Rejected").length,
      pendingReimbursementAmount: items
        .filter((r: any) => r.status === "Approved" && r.paid_by === "Self" && r.reimbursement_status !== "Reimbursed")
        .reduce((s: number, r: any) => s + Math.max(0, Number(r.approved_amount ?? r.amount ?? 0) - Number(r.reimbursed_amount || 0)), 0),
      reimbursedAmount: items.reduce((s: number, r: any) => s + Number(r.reimbursed_amount || 0), 0),
    };

    return NextResponse.json({ items, claims: items, summary, tableMissing: false });
  } catch (err: any) {
    console.error("Failed to fetch expenses:", err);
    return NextResponse.json({ error: "Failed to fetch expenses." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const canSubmit =
    auth.user.role === "Admin" ||
    auth.user.permissions.includes("expenses.submit") ||
    auth.user.permissions.includes("expenses.create");
  if (!canSubmit) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const body = await req.json();

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Expense amount must be greater than zero." }, { status: 400 });
    }
    const categoryName = String(body.category_name || body.categoryName || "Other").trim();
    const titleStr = String(body.title || "").trim();
    const paidTo = String(body.paid_to || body.vendorOrPayee || titleStr || "General").trim();
    const description = String(body.description || titleStr || "").trim();
    if (!categoryName || !description) {
      return NextResponse.json({ error: "Category and Short Description / Title are required." }, { status: 400 });
    }

    const rawDate = body.expense_date || body.expenseDate;
    const expenseDate =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(String(rawDate))
        ? String(rawDate)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(expenseDate);
    const paidBy =
      body.paid_by === "Company" || String(body.paymentMode || "").startsWith("Company")
        ? "Company"
        : "Self";
    const paymentMode = String(body.payment_mode || body.paymentMode || "UPI").trim();
    const isDraft = body.asDraft === true || body.action === "draft";
    const isOwnerDirect =
      (body.ownerDirectPost === true || body.isCompanyDirect === true) &&
      (isCanonicalAdminSubject(auth.user) ||
        hasPermission(auth.user, "expenses.approve") ||
        auth.user.role === "Accounts");

    try {
      await assertPeriodOpen(null, fyCode, expenseDate);
    } catch (e: any) {
      return NextResponse.json({ error: e.message }, { status: 423 });
    }

    const payingAccountId = String(
      body.account_id ||
        body.accountId ||
        (/cash/i.test(paymentMode) ? "acc_cash_petty" : "acc_bank_main")
    ).trim();

    const created = await withTransaction(async (client) => {
      const epRes = await client.query(`SELECT id FROM employee_profiles WHERE user_id = $1`, [auth.user.userId]);
      const empProfileId = epRes?.rows[0]?.id || null;

      const seqRes = await client.query(`SELECT nextval('expense_claim_seq')::bigint AS n`, []);
      const seqNum = seqRes?.rows[0]?.n || Date.now();
      const claimNo = `EXP-${fyCode}-${String(seqNum).padStart(5, "0")}`;
      const id = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const status = isOwnerDirect ? "Approved" : isDraft ? "Draft" : "Submitted";
      const reimbStatus = paidBy === "Self" ? (isOwnerDirect ? "Pending" : "Not Required") : "Not Required";

      await client.query(
        `INSERT INTO expense_claims (
          id, claim_no, employee_profile_id, user_id, expense_date, fy_code, amount, approved_amount,
          category_name, paid_to, description, payment_mode, paid_by, project_ref, client_id,
          merchant_address, transaction_ref, invoice_no, gstin, gst_amount, notes,
          receipt_url, receipt_mime, receipt_name, missing_receipt_reason,
          status, reimbursement_status, submitted_at, approved_by, approved_at, is_owner_entry
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31
        )`,
        [
          id,
          claimNo,
          empProfileId,
          auth.user.userId,
          expenseDate,
          fyCode,
          amount,
          isOwnerDirect ? amount : null,
          categoryName,
          paidTo,
          description,
          paymentMode,
          paidBy,
          body.project_ref ? String(body.project_ref).trim() : null,
          body.client_id ? String(body.client_id).trim() : null,
          body.merchant_address ? String(body.merchant_address).trim() : null,
          body.transaction_ref ? String(body.transaction_ref).trim() : null,
          body.invoice_no ? String(body.invoice_no).trim() : null,
          body.gstin ? String(body.gstin).trim() : null,
          Number(body.gst_amount) || 0,
          body.notes ? String(body.notes).trim() : null,
          body.receipt_url ? String(body.receipt_url) : null,
          body.receipt_mime ? String(body.receipt_mime) : null,
          body.receipt_name ? String(body.receipt_name) : null,
          body.missing_receipt_reason ? String(body.missing_receipt_reason).trim() : null,
          status,
          reimbStatus,
          isDraft ? null : new Date().toISOString(),
          isOwnerDirect ? auth.user.email : null,
          isOwnerDirect ? new Date().toISOString() : null,
          isOwnerDirect,
        ]
      );

      await client.query(
        `INSERT INTO expense_approval_history (id, claim_id, action, actor_user_id, actor_email, actor_name, note, previous_status, new_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8)`,
        [
          `eah_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          id,
          isOwnerDirect ? "OWNER_DIRECT_POST" : isDraft ? "DRAFT_SAVED" : "SUBMITTED",
          auth.user.userId,
          auth.user.email,
          auth.user.name,
          isOwnerDirect ? "Owner business expense posted directly" : "Expense claim created",
          status,
        ]
      );

      if (isOwnerDirect) {
        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
            id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
            account_id, payment_mode, source_type, source_record_id, related_employee_id, created_by
          ) VALUES ($1,$2,$3,$4,'Expense',$5,$6,$7,$8,$9,$10,'expense_claim',$11,$12,$13)`,
          [
            `ftx_exp_${id}`,
            `TX-${fyCode}-${String(txSeq?.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            expenseDate,
            fyCode,
            categoryName,
            paidTo,
            description,
            amount,
            paidBy === "Company" ? payingAccountId : null,
            paymentMode,
            id,
            empProfileId,
            auth.user.email,
          ]
        );
        const creditCoa =
          paidBy === "Company" ? await resolveAccountCoaId(client, payingAccountId) : "coa_2150";
        await postBalancedVoucher(client, {
          companyId: "primary",
          entryDate: expenseDate,
          fyCode,
          voucherType: paidBy === "Company" ? "Payment" : "Journal",
          voucherPrefix: "EXP",
          referenceType: "expense_claim",
          referenceId: id,
          narration: `Direct business expense ${claimNo} (${categoryName})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: "coa_5100", debit: roundMoney(amount), lineNarration: `${claimNo}: ${description}` },
            { accountId: creditCoa, credit: roundMoney(amount), lineNarration: paidBy === "Self" ? `Employee Payable (${claimNo})` : `Paid via ${paymentMode}` },
          ],
        });
      } else if (!isDraft) {
        await client.query(
          `INSERT INTO erp_notifications (id, target_role, title, message, module, record_ref)
           VALUES ($1, 'ADMIN', $2, $3, 'expenses', $4)`,
          [
            `notif_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            "New Expense Claim Submitted",
            `${auth.user.name} submitted ${claimNo} for ₹${amount.toFixed(2)} (${categoryName}).`,
            id,
          ]
        );
      }

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: isOwnerDirect ? "EXPENSE_DIRECT_POSTED" : isDraft ? "EXPENSE_DRAFT" : "EXPENSE_SUBMITTED",
        module: "expenses",
        recordRef: claimNo,
        afterData: { id, claimNo, amount, categoryName, paidBy, status, expenseDate },
      });

      return { id, claimNo, status };
    });

    return NextResponse.json(
      { success: true, id: created.id, claim_no: created.claimNo, status: created.status, claim: { id: created.id, claim_no: created.claimNo, status: created.status, amount } },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("Failed to submit expense:", err);
    return NextResponse.json({ error: "Failed to submit expense." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const id = String(body.id || "").trim();
    const action = String(body.action || "").trim();
    if (!id || !action) {
      return NextResponse.json({ error: "Expense id and action are required." }, { status: 400 });
    }

    const result = await executeExpenseWorkflowAction({
      user: auth.user,
      id,
      action,
      expected_version: body.expected_version,
      approved_amount: body.approved_amount,
      adjustment_reason: body.adjustment_reason,
      reason: body.reason,
      note: body.note,
      amount: body.amount,
      expense_date: body.expense_date,
      category_name: body.category_name,
      paid_to: body.paid_to,
      description: body.description,
      payment_mode: body.payment_mode,
      paid_by: body.paid_by,
      notes: body.notes,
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
  } catch (err: any) {
    if (err instanceof ConcurrencyConflictError) {
      return NextResponse.json(
        { error: err.message, code: err.code, serverRecord: err.serverRecord },
        { status: 409 }
      );
    }
    console.error("Failed to update expense:", err);
    return NextResponse.json({ error: "Failed to update expense." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const id = String(req.nextUrl.searchParams.get("id") || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Expense id is required." }, { status: 400 });
  }
  const result = await executeExpenseWorkflowAction({
    user: auth.user,
    id,
    action: "cancel",
  });
  return NextResponse.json(result.body, { status: result.status });
}
