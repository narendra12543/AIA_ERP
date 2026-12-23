import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logFinancialAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { allocateEntityNumber } from "@/lib/erp-core";
import { getDefaultCompanyProfileServer } from "@/lib/company-profiles-server";
import { toCompanySnapshot } from "@/lib/company-profiles";
import {
  IdempotencyConflictError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import {
  assertPeriodOpen,
  fromPaise,
  postBalancedVoucher,
  resolveAccountCoaId,
  roundMoney,
  toPaise,
} from "@/lib/accounting-engine";
import { generateReimbursementVoucherPdf } from "@/lib/reimbursement-voucher";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canAll =
    isAdmin ||
    hasPermission(auth.user, "expenses.reimburse") ||
    hasPermission(auth.user, "expenses.view") ||
    hasPermission(auth.user, "audit_logs.view");
  const canOwn =
    hasPermission(auth.user, "expenses.view_own") ||
    hasPermission(auth.user, "expenses.submit");
  if (!canAll && !canOwn) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const sp = req.nextUrl.searchParams;
    const action = String(sp.get("action") || "").trim();

    if (action === "voucher_pdf") {
      const idOrVoucher = String(sp.get("id") || sp.get("voucher_no") || sp.get("voucherNo") || "").trim();
      if (!idOrVoucher) {
        return NextResponse.json({ error: "Reimbursement id or voucher_no is required." }, { status: 400 });
      }
      const headRes = await query(
        `SELECT er.*, ec.claim_no, ec.user_id AS owner_user_id, ec.expense_date, ec.category_name, ec.description,
                ec.approved_amount, ec.amount AS claim_amount, ec.reimbursement_status,
                ep.employee_id AS emp_code, ep.full_name AS emp_name, ep.department AS emp_dept,
                fa.name AS account_name
         FROM expense_reimbursements er
         JOIN expense_claims ec ON ec.id = er.claim_id
         LEFT JOIN employee_profiles ep ON ep.id = er.employee_profile_id
         LEFT JOIN finance_accounts fa ON fa.id = er.account_id
         WHERE er.id = $1 OR er.voucher_no = $1 OR er.batch_id = $1
         ORDER BY ec.expense_date ASC, er.created_at ASC`,
        [idOrVoucher]
      );
      const rows = headRes?.rows || [];
      if (rows.length === 0) {
        return NextResponse.json({ error: "Reimbursement voucher not found." }, { status: 404 });
      }
      const head = rows[0];
      if (!canAll && head.owner_user_id !== auth.user.userId) {
        return NextResponse.json({ error: "Forbidden: You can only download your own reimbursement vouchers." }, { status: 403 });
      }
      // If single row was part of a multi-claim batch, load all rows sharing the batch_id
      let batchRows = rows;
      if (head.batch_id && rows.length === 1) {
        const allBatch = await query(
          `SELECT er.*, ec.claim_no, ec.user_id AS owner_user_id, ec.expense_date, ec.category_name, ec.description,
                  ec.approved_amount, ec.amount AS claim_amount, ec.reimbursement_status,
                  ep.employee_id AS emp_code, ep.full_name AS emp_name, ep.department AS emp_dept,
                  fa.name AS account_name
           FROM expense_reimbursements er
           JOIN expense_claims ec ON ec.id = er.claim_id
           LEFT JOIN employee_profiles ep ON ep.id = er.employee_profile_id
           LEFT JOIN finance_accounts fa ON fa.id = er.account_id
           WHERE er.batch_id = $1
           ORDER BY ec.expense_date ASC, er.created_at ASC`,
          [head.batch_id]
        );
        if (allBatch?.rows?.length) batchRows = allBatch.rows;
      }

      const defaultComp = head.company_snapshot || (await getDefaultCompanyProfileServer().catch(() => null)) || {};
      const totalAmount = roundMoney(batchRows.reduce((s: number, r: any) => s + Number(r.amount || 0), 0));
      const pdfBuf = await generateReimbursementVoucherPdf({
        company: defaultComp,
        voucherNo: head.voucher_no || head.id,
        paymentDate: String(head.payment_date || "").slice(0, 10),
        fyCode: head.fy_code || getFYFromDate(String(head.payment_date || getCurrentBusinessDate())),
        employeeName: head.emp_name || "Employee",
        employeeCode: head.emp_code || "",
        department: head.emp_dept || "",
        payingAccountName: head.account_name || head.account_id || "Bank Account",
        paymentMode: head.payment_mode || "UPI",
        referenceNo: head.reference_no || null,
        settlementStatus: batchRows.every((r: any) => r.reimbursement_status === "Reimbursed")
          ? "Settled"
          : "Partially Reimbursed",
        voucherStatus: head.status || "Posted",
        recordedBy: head.recorded_by || "Accounts",
        acknowledgedByEmployee: Boolean(head.acknowledged_by_employee),
        acknowledgedAt: head.acknowledged_at || null,
        acknowledgmentNote: head.acknowledgment_note || null,
        notes: head.notes || null,
        items: batchRows.map((r: any) => ({
          claimNo: r.claim_no,
          expenseDate: String(r.expense_date || "").slice(0, 10),
          category: r.category_name || "Expense",
          description: r.description || "",
          approvedAmount: roundMoney(r.approved_amount ?? r.claim_amount),
          allocatedAmount: roundMoney(r.amount),
        })),
        totalAmount,
      });

      const fileName = `${String(head.voucher_no || head.id).replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='expense_reimbursements'`,
      []
    );
    if (!tbl || tbl.rows.length === 0) return NextResponse.json({ items: [], tableMissing: true });

    const scope = sp.get("scope") || (canAll ? "all" : "own");
    const where = !canAll || scope === "own" ? `WHERE ec.user_id = $1` : "";
    const params = !canAll || scope === "own" ? [auth.user.userId] : [];
    const res = await query(
      `SELECT er.*, ec.claim_no, ec.user_id AS owner_user_id, ec.category_name, ec.paid_to, ec.reimbursement_status,
              ep.employee_id AS emp_code, ep.full_name AS emp_name, fa.name AS account_name
       FROM expense_reimbursements er
       JOIN expense_claims ec ON ec.id = er.claim_id
       LEFT JOIN employee_profiles ep ON ep.id = er.employee_profile_id
       LEFT JOIN finance_accounts fa ON fa.id = er.account_id
       ${where}
       ORDER BY er.payment_date DESC, er.created_at DESC
       LIMIT 300`,
      params
    );
    const rows = res?.rows || [];
    return NextResponse.json({ items: rows, reimbursements: rows, tableMissing: false });
  } catch (err) {
    console.error("Failed to load reimbursements:", err);
    return NextResponse.json({ error: "Failed to load reimbursements." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const action = String(body.action || "pay").trim();

  // Reversal action
  if (action === "reverse") {
    if (!isAdmin && !hasPermission(auth.user, "reimbursements.reverse") && !hasPermission(auth.user, "expenses.reimburse")) {
      return NextResponse.json({ error: "Forbidden: reimbursements.reverse permission required." }, { status: 403 });
    }
    const reimbId = String(body.id || body.reimbursement_id || "").trim();
    const reason = String(body.reason || "").trim();
    if (!reimbId || !reason) {
      return NextResponse.json({ error: "Reimbursement id and reversal reason are required." }, { status: 400 });
    }

    try {
      const out = await withTransaction(async (client) => {
        const rRes = await client.query(`SELECT * FROM expense_reimbursements WHERE id = $1 FOR UPDATE`, [reimbId]);
        const orig = rRes.rows[0];
        if (!orig) return { status: 404, body: { error: "Reimbursement record not found." } };
        if (orig.status === "Reversed" || orig.reversal_of_id || Number(orig.amount || 0) < 0) {
          return { status: 409, body: { error: "Reimbursement is already reversed or is a reversal entry." } };
        }
        const alreadyRev = await client.query(
          `SELECT id FROM expense_reimbursements WHERE reversal_of_id = $1 LIMIT 1`,
          [reimbId]
        );
        if (alreadyRev.rows.length > 0) {
          return { status: 409, body: { error: "A reversal already exists for this reimbursement." } };
        }

        const cRes = await client.query(`SELECT * FROM expense_claims WHERE id = $1 FOR UPDATE`, [orig.claim_id]);
        const claim = cRes.rows[0];
        if (!claim) return { status: 404, body: { error: "Linked expense claim not found." } };

        const revDate = getCurrentBusinessDate();
        const revFy = getFYFromDate(revDate);
        await assertPeriodOpen(client, orig.fy_code, String(orig.payment_date));
        await assertPeriodOpen(client, revFy, revDate);

        const amt = roundMoney(orig.amount);
        const revId = `reimbrev_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const bankCoa = await resolveAccountCoaId(client, orig.account_id);

        await client.query(
          `UPDATE expense_reimbursements
           SET status = 'Reversed', reversal_reason = $1, reversed_by = $2, reversed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [reason, auth.user.email, reimbId]
        );
        await client.query(
          `INSERT INTO expense_reimbursements (
             id, claim_id, employee_profile_id, payment_date, fy_code, amount, payment_mode, account_id,
             reference_no, notes, recorded_by, status, reversal_of_id, reversal_reason
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Reversed',$12,$13)`,
          [
            revId,
            orig.claim_id,
            orig.employee_profile_id,
            revDate,
            revFy,
            amt,
            orig.payment_mode,
            orig.account_id,
            orig.voucher_no || orig.reference_no || null,
            `Reversal of ${orig.voucher_no || reimbId}: ${reason}`,
            auth.user.email,
            reimbId,
            reason,
          ]
        );

        const newPaid = Math.max(0, fromPaise(toPaise(claim.reimbursed_amount || 0) - toPaise(amt)));
        const approvedP = toPaise(claim.approved_amount ?? claim.amount);
        const totalSettledP = toPaise(newPaid) + toPaise(claim.advance_adjusted_amount || 0);
        const nextStatus =
          totalSettledP >= approvedP ? "Reimbursed" : totalSettledP > 0 ? "Partially Reimbursed" : "Pending";
        await client.query(
          `UPDATE expense_claims SET reimbursed_amount = $1, reimbursement_status = $2, updated_at = NOW(), version = COALESCE(version, 1) + 1 WHERE id = $3`,
          [newPaid, nextStatus, orig.claim_id]
        );

        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, payment_mode, reference_no, source_type, source_record_id, related_employee_id, posting_status, reversal_of_id, created_by
           ) VALUES ($1,$2,$3,$4,'Reversal','Reimbursement Reversal',$5,$6,$7,$8,$9,$10,'reimbursement_reversal',$11,$12,'Posted',$13,$14)`,
          [
            `ftx_rrev_${revId}`,
            `TX-${revFy}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            revDate,
            revFy,
            claim.paid_to,
            `Reversal of reimbursement ${orig.voucher_no || reimbId} (${claim.claim_no}): ${reason}`,
            amt,
            orig.account_id,
            orig.payment_mode,
            orig.voucher_no || null,
            revId,
            orig.employee_profile_id,
            `ftx_reimb_${reimbId}`,
            auth.user.email,
          ]
        );

        await postBalancedVoucher(client, {
          companyId: "primary",
          entryDate: revDate,
          fyCode: revFy,
          voucherType: "Journal",
          voucherPrefix: "RVR",
          referenceType: "reimbursement_reversal",
          referenceId: revId,
          narration: `Reverse reimbursement ${orig.voucher_no || reimbId} (${claim.claim_no}): ${reason}`,
          createdBy: auth.user.email,
          lines: [
            { accountId: bankCoa, debit: amt, lineNarration: `Restore cash/bank (${orig.voucher_no || reimbId})` },
            {
              accountId: "coa_2150",
              credit: amt,
              partyType: "Employee",
              partyId: claim.user_id || "",
              partyName: claim.paid_to || "",
              lineNarration: `Restore employee payable (${claim.claim_no})`,
            },
          ],
        });

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "REIMBURSEMENT_REVERSED",
          module: "expenses",
          recordRef: orig.voucher_no || claim.claim_no,
          reason,
          beforeData: { status: orig.status, reimbursed_amount: Number(claim.reimbursed_amount || 0), reimbursement_status: claim.reimbursement_status },
          afterData: { status: "Reversed", reimbursed_amount: newPaid, reimbursement_status: nextStatus },
        });
        return { status: 200, body: { success: true, reversal_id: revId, reimbursement_status: nextStatus, reimbursed_amount: newPaid } };
      });
      return NextResponse.json(out.body, { status: out.status });
    } catch (err: any) {
      const msg = String(err?.message || "Reimbursement reversal failed.");
      if (msg.startsWith("PERIOD_LOCKED:")) return NextResponse.json({ error: msg }, { status: 423 });
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  // Standard single or multi-expense batch payout
  if (!isAdmin && !hasPermission(auth.user, "expenses.reimburse")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const allocationsInput: Array<{ claim_id: string; amount?: number }> = Array.isArray(body.allocations) && body.allocations.length > 0
      ? body.allocations.map((a: any) => ({
          claim_id: String(a.claim_id || a.claimId || "").trim(),
          amount: a.amount !== undefined && a.amount !== null ? Number(a.amount) : undefined,
        }))
      : body.claim_id || body.claimId
      ? [{ claim_id: String(body.claim_id || body.claimId).trim(), amount: body.amount !== undefined && body.amount !== null ? Number(body.amount) : undefined }]
      : [];

    if (allocationsInput.length === 0 || allocationsInput.some((a) => !a.claim_id)) {
      return NextResponse.json({ error: "Valid claim_id or allocations array is required." }, { status: 400 });
    }
    const uniqueClaimIds = Array.from(new Set(allocationsInput.map((a) => a.claim_id)));
    if (uniqueClaimIds.length !== allocationsInput.length) {
      return NextResponse.json({ error: "Duplicate claim_id in batch allocation is not allowed." }, { status: 400 });
    }

    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    const rawDate = body.payment_date || body.paidDate;
    const paymentDate =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(String(rawDate))
        ? String(rawDate)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(paymentDate);
    const payMode = String(body.payment_mode || body.paymentMode || "UPI").trim();
    const accountId = String(body.account_id || body.accountId || "acc_bank_main").trim();
    const referenceNo = body.reference_no || body.referenceNo || null;
    const notes = body.notes ? String(body.notes).trim() : null;

    const txResult = await withTransaction(async (client) => {
      const idem = await checkIdempotency(client, idempotencyKey, "expense_reimbursement", auth.user.userId, {
        allocations: allocationsInput,
        paymentDate,
        payMode,
        accountId,
        referenceNo: referenceNo ? String(referenceNo).trim() : null,
        notes,
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      await assertPeriodOpen(client, fyCode, paymentDate);

      // Lock all claim rows in deterministic order to prevent deadlocks and concurrent double-payouts
      const sortedIds = [...uniqueClaimIds].sort();
      const claimsById = new Map<string, any>();
      for (const cid of sortedIds) {
        const cRes = await client.query(`SELECT * FROM expense_claims WHERE id = $1 FOR UPDATE`, [cid]);
        if (!cRes.rows[0]) {
          return { status: 404, body: { error: `Expense claim ${cid} not found.` } };
        }
        claimsById.set(cid, cRes.rows[0]);
      }

      const firstClaim = claimsById.get(allocationsInput[0].claim_id);
      const ownerUserId = firstClaim.user_id;
      const empProfileId = firstClaim.employee_profile_id;

      let totalPayP = 0;
      const resolvedItems: Array<{ claim: any; payAmt: number; payP: number; newPaid: number; newStatus: string }> = [];

      for (const alloc of allocationsInput) {
        const claim = claimsById.get(alloc.claim_id);
        if (claim.user_id !== ownerUserId) {
          return { status: 400, body: { error: "Cross-employee allocation error: All claims in one voucher must belong to the same employee." } };
        }
        if (claim.status !== "Approved" || claim.paid_by !== "Self") {
          return { status: 400, body: { error: `Claim ${claim.claim_no} is not Approved & Personal-paid.` } };
        }

        const approvedP = toPaise(claim.approved_amount ?? claim.amount);
        const alreadySettledP = toPaise(claim.reimbursed_amount || 0) + toPaise(claim.advance_adjusted_amount || 0);
        const remainingP = Math.max(0, approvedP - alreadySettledP);
        if (remainingP <= 0) {
          return { status: 400, body: { error: `Claim ${claim.claim_no} is already fully settled.` } };
        }
        const reqP = alloc.amount !== undefined ? toPaise(alloc.amount) : remainingP;
        if (reqP <= 0) {
          return { status: 400, body: { error: `Positive reimbursement amount required for ${claim.claim_no}.` } };
        }
        if (reqP > remainingP) {
          return { status: 400, body: { error: `Reimbursement ₹${fromPaise(reqP)} exceeds remaining payable ₹${fromPaise(remainingP)} on ${claim.claim_no}.` } };
        }

        const newPaidP = toPaise(claim.reimbursed_amount || 0) + reqP;
        const newTotalSettledP = newPaidP + toPaise(claim.advance_adjusted_amount || 0);
        const newStatus = newTotalSettledP >= approvedP ? "Reimbursed" : "Partially Reimbursed";
        totalPayP += reqP;
        resolvedItems.push({ claim, payAmt: fromPaise(reqP), payP: reqP, newPaid: fromPaise(newPaidP), newStatus });
      }

      const defaultComp = await getDefaultCompanyProfileServer().catch(() => null);
      const compCode = String(defaultComp?.profile_code || "AIA").toUpperCase().replace(/[^A-Z0-9]/g, "") || "AIA";
      const compSnap = defaultComp ? toCompanySnapshot(defaultComp) : null;

      const { sequence: rvSeq } = await allocateEntityNumber(client, {
        companyId: "primary",
        entityType: "reimbursement_voucher",
        prefix: "RV",
        dateStr: paymentDate,
        padWidth: 3,
      });
      const voucherNo = `${fyCode}/${compCode}/RV/${String(rvSeq).padStart(3, "0")}`;
      const batchId = `rvb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const totalAmt = fromPaise(totalPayP);
      const insertedIds: string[] = [];

      for (const item of resolvedItems) {
        const reimbId = `reimb_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
        insertedIds.push(reimbId);

        await client.query(
          `INSERT INTO expense_reimbursements (
             id, claim_id, employee_profile_id, payment_date, fy_code, amount, payment_mode, account_id,
             reference_no, notes, recorded_by, idempotency_key, voucher_no, batch_id, status, company_snapshot
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Posted',$15)`,
          [
            reimbId,
            item.claim.id,
            item.claim.employee_profile_id,
            paymentDate,
            fyCode,
            item.payAmt,
            payMode,
            accountId,
            referenceNo ? String(referenceNo).trim() : null,
            notes,
            auth.user.email,
            idempotencyKey ? `${idempotencyKey}:${item.claim.id}` : null,
            voucherNo,
            batchId,
            compSnap ? JSON.stringify(compSnap) : null,
          ]
        );

        await client.query(
          `UPDATE expense_claims SET reimbursed_amount = $1, reimbursement_status = $2, updated_at = NOW(), version = COALESCE(version, 1) + 1 WHERE id = $3`,
          [item.newPaid, item.newStatus, item.claim.id]
        );
      }

      // Single consolidated Cash/Bank outflow + single balanced GL voucher for the payout batch
      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
      const claimListLabel = resolvedItems.map((x) => x.claim.claim_no).join(", ");
      await client.query(
        `INSERT INTO finance_transactions (
          id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
          account_id, payment_mode, reference_no, source_type, source_record_id, related_employee_id, created_by, idempotency_key
        ) VALUES ($1,$2,$3,$4,'Reimbursement','Employee Reimbursement',$5,$6,$7,$8,$9,$10,'reimbursement',$11,$12,$13,$14)`,
        [
          `ftx_reimb_${insertedIds[0]}`,
          `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
          paymentDate,
          fyCode,
          firstClaim.paid_to || "Employee",
          `Reimbursement ${voucherNo} (${claimListLabel})`,
          totalAmt,
          accountId,
          payMode,
          referenceNo ? String(referenceNo).trim() : voucherNo,
          insertedIds[0],
          empProfileId,
          auth.user.email,
          idempotencyKey ? `${idempotencyKey}:tx` : null,
        ]
      );

      const payingCoa = await resolveAccountCoaId(client, accountId);
      const voucher = await postBalancedVoucher(client, {
        companyId: "primary",
        entryDate: paymentDate,
        fyCode,
        voucherType: "Payment",
        voucherPrefix: "RV",
        referenceType: "expense_reimbursement",
        referenceId: insertedIds[0],
        narration: `Reimbursement ${voucherNo} for ${claimListLabel}`,
        createdBy: auth.user.email,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:je` : null,
        lines: [
          {
            accountId: "coa_2150",
            debit: totalAmt,
            partyType: "Employee",
            partyId: ownerUserId || "",
            partyName: firstClaim.paid_to || "",
            lineNarration: `Settle employee payable (${voucherNo})`,
          },
          {
            accountId: payingCoa,
            credit: totalAmt,
            lineNarration: `Paid via ${payMode}${referenceNo ? ` (${referenceNo})` : ""}`,
          },
        ],
      });

      if (ownerUserId) {
        await client.query(
          `INSERT INTO erp_notifications (id, target_user_id, title, message, module, record_ref)
           VALUES ($1,$2,'Reimbursement Recorded',$3,'expenses',$4)`,
          [
            `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            ownerUserId,
            `₹${totalAmt.toFixed(2)} reimbursed (${voucherNo}) for ${claimListLabel}.`,
            insertedIds[0],
          ]
        );
      }

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: "EXPENSE_REIMBURSED",
        module: "expenses",
        recordRef: voucherNo,
        afterData: {
          voucherNo,
          batchId,
          totalAmount: totalAmt,
          accountId,
          paymentDate,
          claims: resolvedItems.map((i) => ({ claimId: i.claim.id, claimNo: i.claim.claim_no, paid: i.payAmt, status: i.newStatus })),
          journalId: voucher.journalId || null,
        },
      });

      const respBody = {
        success: true,
        id: insertedIds[0],
        ids: insertedIds,
        voucher_no: voucherNo,
        batch_id: batchId,
        total_amount: totalAmt,
        reimbursement_status: resolvedItems[resolvedItems.length - 1].newStatus,
        reimbursed_amount: resolvedItems[resolvedItems.length - 1].newPaid,
        journal_id: voucher.journalId || null,
      };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "expense_reimbursement",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });

      return { status: 200, body: respBody, replayed: false };
    });

    return NextResponse.json(txResult.body, { status: txResult.status });
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Failed to record reimbursement.");
    if (msg.startsWith("PERIOD_LOCKED:")) return NextResponse.json({ error: msg }, { status: 423 });
    console.error("Failed to record reimbursement:", err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "acknowledge").trim();
  if (action !== "acknowledge") {
    return NextResponse.json({ error: `Unsupported action "${action}".` }, { status: 400 });
  }
  const idOrBatch = String(body.id || body.batch_id || "").trim();
  if (!idOrBatch) {
    return NextResponse.json({ error: "Reimbursement id or batch_id is required." }, { status: 400 });
  }

  try {
    const out = await withTransaction(async (client) => {
      const rRes = await client.query(
        `SELECT er.*, ec.user_id AS owner_user_id, ec.claim_no
         FROM expense_reimbursements er
         JOIN expense_claims ec ON ec.id = er.claim_id
         WHERE er.id = $1 OR er.batch_id = $1 OR er.voucher_no = $1
         FOR UPDATE`,
        [idOrBatch]
      );
      if (rRes.rows.length === 0) {
        return { status: 404, body: { error: "Reimbursement voucher not found." } };
      }
      const isOwner = rRes.rows.every((r: any) => r.owner_user_id === auth.user.userId);
      if (!isOwner && !isCanonicalAdminSubject(auth.user)) {
        return { status: 403, body: { error: "Only the receiving employee may acknowledge reimbursement receipt." } };
      }
      if (rRes.rows.some((r: any) => r.status === "Reversed")) {
        return { status: 400, body: { error: "Cannot acknowledge a reversed reimbursement." } };
      }
      const note = body.note ? String(body.note).trim() : null;
      const targetFilter = rRes.rows[0].batch_id ? `batch_id = $2` : `id = $2`;
      const targetVal = rRes.rows[0].batch_id || rRes.rows[0].id;
      const upd = await client.query(
        `UPDATE expense_reimbursements
         SET acknowledged_by_employee = true,
             acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
             acknowledgment_note = COALESCE($1, acknowledgment_note),
             updated_at = CURRENT_TIMESTAMP
         WHERE ${targetFilter}
         RETURNING id, voucher_no, acknowledged_by_employee, acknowledged_at`,
        [note, targetVal]
      );

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: "REIMBURSEMENT_ACKNOWLEDGED",
        module: "expenses",
        recordRef: rRes.rows[0].voucher_no || rRes.rows[0].claim_no,
        afterData: { acknowledged_by_employee: true, acknowledged_at: upd.rows[0]?.acknowledged_at, note },
      });

      return { status: 200, body: { success: true, items: upd.rows, acknowledged_at: upd.rows[0]?.acknowledged_at } };
    });
    return NextResponse.json(out.body, { status: out.status });
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || "Failed to acknowledge reimbursement.") }, { status: 400 });
  }
}
