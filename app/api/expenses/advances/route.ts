import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logFinancialAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import { allocateEntityNumber, assertUserPermittedForCompany } from "@/lib/erp-core";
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

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canAll =
    isAdmin ||
    hasPermission(auth.user, "advances.manage") ||
    hasPermission(auth.user, "expenses.view") ||
    hasPermission(auth.user, "expenses.reimburse");
  const canOwn =
    hasPermission(auth.user, "advances.view") ||
    hasPermission(auth.user, "expenses.view_own") ||
    hasPermission(auth.user, "expenses.submit");
  if (!canAll && !canOwn) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='employee_advances' LIMIT 1`,
      []
    );
    if (!tbl?.rows?.length) {
      return NextResponse.json({ items: [], settlements: [], summary: {}, tableMissing: true });
    }

    const sp = req.nextUrl.searchParams;
    const scope = sp.get("scope") || (canAll ? "all" : "own");
    const targetUserId = sp.get("userId") ? String(sp.get("userId")).trim() : "";
    const fyNorm = normalizeFYCode(sp.get("fy") || "ALL");

    const where: string[] = [];
    const params: any[] = [];
    if (!canAll || scope === "own") {
      params.push(auth.user.userId);
      where.push(`ea.user_id = $${params.length}`);
    } else if (targetUserId) {
      params.push(targetUserId);
      where.push(`ea.user_id = $${params.length}`);
    }
    if (fyNorm && fyNorm !== "ALL") {
      params.push(fyNorm);
      where.push(`ea.fy_code = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const advRes = await query(
      `SELECT ea.*, fa.name AS account_name, ep.employee_id AS emp_code
       FROM employee_advances ea
       LEFT JOIN finance_accounts fa ON fa.id = ea.account_id
       LEFT JOIN employee_profiles ep ON ep.id = ea.employee_profile_id
       ${whereSql}
       ORDER BY ea.advance_date DESC, ea.created_at DESC
       LIMIT 300`,
      params
    );
    const items = advRes?.rows || [];
    const advIds = items.map((r: any) => String(r.id));
    const setRes = advIds.length
      ? await query(
          `SELECT s.*, ec.claim_no, fa.name AS account_name
           FROM employee_advance_settlements s
           LEFT JOIN expense_claims ec ON ec.id = s.claim_id
           LEFT JOIN finance_accounts fa ON fa.id = s.account_id
           WHERE s.advance_id = ANY($1::text[])
           ORDER BY s.settlement_date DESC, s.created_at DESC`,
          [advIds]
        ).catch(() => ({ rows: [] }))
      : { rows: [] };

    const active = items.filter((r: any) => r.status !== "Reversed");
    const totalGiven = roundMoney(active.reduce((s: number, r: any) => s + Number(r.amount || 0), 0));
    const totalAdjusted = roundMoney(active.reduce((s: number, r: any) => s + Number(r.adjusted_amount || 0), 0));
    const totalReturned = roundMoney(active.reduce((s: number, r: any) => s + Number(r.returned_amount || 0), 0));
    const totalBalance = roundMoney(active.reduce((s: number, r: any) => s + Number(r.balance_amount || 0), 0));

    return NextResponse.json({
      items,
      settlements: setRes?.rows || [],
      summary: { totalGiven, totalAdjusted, totalReturned, totalBalance, count: active.length },
      tableMissing: false,
    });
  } catch (err) {
    console.error("Failed to fetch employee advances:", err);
    return NextResponse.json({ error: "Failed to load employee advances." }, { status: 500 });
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

  const action = String(body.action || "issue").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canManage =
    isAdmin ||
    hasPermission(auth.user, "advances.manage") ||
    hasPermission(auth.user, "expenses.reimburse") ||
    hasPermission(auth.user, "finance.payments");

  if (!canManage) {
    return NextResponse.json({ error: "Forbidden: advances.manage permission required." }, { status: 403 });
  }

  const companyId = String(body.company_id || body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }

  const idempotencyKey =
    String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

  try {
    const result = await withTransaction(async (client) => {
      const idem = await checkIdempotency(client, idempotencyKey, `employee_adv_${action}`, auth.user.userId, body);
      if (idem.replay) {
        return { status: idem.status, body: idem.body };
      }

      if (action === "issue") {
        const targetUserId = String(body.user_id || body.userId || "").trim();
        const amount = roundMoney(body.amount);
        const advDate = toIsoDate(body.advance_date || body.issue_date || body.date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(advDate);
        const accountId = String(body.account_id || body.accountId || "acc_bank_main").trim();
        const paymentMode = String(body.payment_mode || "Bank Transfer").trim();
        const purpose = String(body.purpose || "").trim();
        const referenceNo = body.reference_no ? String(body.reference_no).trim() : null;

        if (!targetUserId || !purpose || amount <= 0) {
          return { status: 400, body: { error: "Employee, purpose, and positive advance amount are required." } };
        }

        await assertPeriodOpen(client, fyCode, advDate);

        const empRes = await client.query(
          `SELECT u.id AS user_id, u.name AS user_name, ep.id AS emp_profile_id, ep.full_name
           FROM users u
           LEFT JOIN employee_profiles ep ON ep.user_id = u.id
           WHERE u.id = $1 LIMIT 1`,
          [targetUserId]
        );
        const emp = empRes.rows[0];
        if (!emp) {
          return { status: 404, body: { error: "Employee user not found." } };
        }
        const empName = String(emp.full_name || emp.user_name || targetUserId);

        const accCheck = await client.query(`SELECT id, is_active FROM finance_accounts WHERE id = $1 LIMIT 1`, [accountId]);
        if (!accCheck.rows[0] || !accCheck.rows[0].is_active) {
          return { status: 400, body: { error: "Valid active paying account is required." } };
        }

        const { number: advanceNo } = await allocateEntityNumber(client, {
          companyId,
          entityType: "employee_advance",
          prefix: "ADV",
          dateStr: advDate,
          padWidth: 4,
        });
        const id = `adv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

        const bankCoa = await resolveAccountCoaId(client, accountId);
        const voucher = await postBalancedVoucher(client, {
          companyId,
          entryDate: advDate,
          fyCode,
          voucherType: "Payment",
          voucherPrefix: "ADV",
          referenceType: "employee_advance",
          referenceId: id,
          narration: `Employee advance ${advanceNo} to ${empName}: ${purpose}`,
          createdBy: auth.user.email,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:je` : null,
          lines: [
            {
              accountId: "coa_1160",
              debit: amount,
              partyType: "Employee",
              partyId: targetUserId,
              partyName: empName,
              lineNarration: `Advance given (${advanceNo})`,
            },
            {
              accountId: bankCoa,
              credit: amount,
              lineNarration: `Paid via ${paymentMode}`,
            },
          ],
        });

        await client.query(
          `INSERT INTO employee_advances (
             id, advance_no, company_id, fy_code, employee_profile_id, user_id, employee_name,
             advance_date, amount, adjusted_amount, returned_amount, balance_amount,
             account_id, payment_mode, reference_no, purpose, related_order_id, project_id,
             status, journal_id, notes, idempotency_key, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$9,$10,$11,$12,$13,$14,$15,'Active',$16,$17,$18,$19)`,
          [
            id,
            advanceNo,
            companyId,
            fyCode,
            emp.emp_profile_id || null,
            targetUserId,
            empName,
            advDate,
            amount,
            accountId,
            paymentMode,
            referenceNo,
            purpose,
            body.related_order_id ? String(body.related_order_id).trim() : null,
            body.project_id ? String(body.project_id).trim() : null,
            voucher.journalId || null,
            body.notes ? String(body.notes).trim() : null,
            idempotencyKey,
            auth.user.email,
          ]
        );

        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, payment_mode, reference_no, source_type, source_record_id, related_order_id, related_employee_id, created_by, idempotency_key
           ) VALUES ($1,$2,$3,$4,'Employee Advance','Employee Advance',$5,$6,$7,$8,$9,$10,'employee_advance',$11,$12,$13,$14,$15)`,
          [
            `ftx_adv_${id}`,
            `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            advDate,
            fyCode,
            empName,
            `${advanceNo} — ${purpose}`,
            amount,
            accountId,
            paymentMode,
            referenceNo,
            id,
            body.related_order_id ? String(body.related_order_id).trim() : null,
            emp.emp_profile_id || null,
            auth.user.email,
            idempotencyKey ? `${idempotencyKey}:tx` : null,
          ]
        );

        await client.query(
          `INSERT INTO erp_notifications (id, target_user_id, title, message, module, record_ref)
           VALUES ($1,$2,'Employee Advance Issued',$3,'expenses',$4)`,
          [
            `notif_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            targetUserId,
            `Advance ${advanceNo} of ₹${amount.toFixed(2)} recorded (${purpose}).`,
            id,
          ]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "EMPLOYEE_ADVANCE_ISSUED",
          module: "employee_advances",
          recordRef: advanceNo,
          afterData: { id, advanceNo, userId: targetUserId, amount, accountId, advDate },
          details: { journalId: voucher.journalId || null, voucherNo: voucher.voucherNo || null },
        });

        const resp = { success: true, id, advance_no: advanceNo, balance_amount: amount, journal_id: voucher.journalId || null };
        await saveIdempotencyResult(client, { key: idempotencyKey, scope: `employee_adv_${action}`, userId: auth.user.userId, requestHash: idem.requestHash, status: 200, body: resp });
        return { status: 200, body: resp };
      }

      if (action === "adjust_expense") {
        const advanceId = String(body.advance_id || body.advanceId || "").trim();
        const claimId = String(body.claim_id || body.claimId || "").trim();
        const settleDate = toIsoDate(body.settlement_date || body.date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(settleDate);
        if (!advanceId || !claimId) {
          return { status: 400, body: { error: "advance_id and claim_id are required." } };
        }
        await assertPeriodOpen(client, fyCode, settleDate);

        const advRes = await client.query(`SELECT * FROM employee_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
        const adv = advRes.rows[0];
        if (!adv || adv.status === "Reversed") {
          return { status: 404, body: { error: "Active employee advance not found." } };
        }

        const cRes = await client.query(`SELECT * FROM expense_claims WHERE id = $1 FOR UPDATE`, [claimId]);
        const claim = cRes.rows[0];
        if (!claim) {
          return { status: 404, body: { error: "Expense claim not found." } };
        }
        if (claim.user_id !== adv.user_id) {
          return { status: 400, body: { error: "Cross-employee error: Expense claim belongs to a different employee." } };
        }
        if (claim.status !== "Approved" || claim.paid_by !== "Self") {
          return { status: 400, body: { error: "Only Approved personal-paid claims can be adjusted against an employee advance." } };
        }

        const approvedP = toPaise(claim.approved_amount ?? claim.amount);
        const alreadySettledP = toPaise(claim.reimbursed_amount || 0) + toPaise(claim.advance_adjusted_amount || 0);
        const claimRemainingP = Math.max(0, approvedP - alreadySettledP);
        const advBalP = Math.max(0, toPaise(adv.balance_amount));
        const reqAmtP = body.amount !== undefined && body.amount !== null ? toPaise(body.amount) : Math.min(claimRemainingP, advBalP);

        if (reqAmtP <= 0) {
          return { status: 400, body: { error: "Nothing remaining to adjust on this claim or advance." } };
        }
        if (reqAmtP > claimRemainingP) {
          return { status: 400, body: { error: `Adjustment ₹${fromPaise(reqAmtP)} exceeds unpaid claim balance ₹${fromPaise(claimRemainingP)}.` } };
        }
        if (reqAmtP > advBalP) {
          return { status: 400, body: { error: `Adjustment ₹${fromPaise(reqAmtP)} exceeds recoverable advance balance ₹${fromPaise(advBalP)}.` } };
        }

        const adjAmt = fromPaise(reqAmtP);
        const settleId = `advs_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

        const voucher = await postBalancedVoucher(client, {
          companyId: adv.company_id || companyId,
          entryDate: settleDate,
          fyCode,
          voucherType: "Journal",
          voucherPrefix: "ADVA",
          referenceType: "employee_advance_adjustment",
          referenceId: settleId,
          narration: `Adjust ${claim.claim_no} against ${adv.advance_no} (${adv.employee_name})`,
          createdBy: auth.user.email,
          lines: [
            {
              accountId: "coa_2150",
              debit: adjAmt,
              partyType: "Employee",
              partyId: adv.user_id,
              partyName: adv.employee_name,
              lineNarration: `Clear employee payable for ${claim.claim_no}`,
            },
            {
              accountId: "coa_1160",
              credit: adjAmt,
              partyType: "Employee",
              partyId: adv.user_id,
              partyName: adv.employee_name,
              lineNarration: `Adjust advance ${adv.advance_no}`,
            },
          ],
        });

        await client.query(
          `INSERT INTO employee_advance_settlements (
             id, advance_id, settlement_type, claim_id, settlement_date, fy_code, amount, reference_no, journal_id, notes, created_by
           ) VALUES ($1,$2,'Expense Adjustment',$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            settleId,
            advanceId,
            claimId,
            settleDate,
            fyCode,
            adjAmt,
            claim.claim_no,
            voucher.journalId || null,
            body.notes ? String(body.notes).trim() : null,
            auth.user.email,
          ]
        );

        const newAdvAdj = fromPaise(toPaise(adv.adjusted_amount) + reqAmtP);
        const newAdvBal = fromPaise(advBalP - reqAmtP);
        const newAdvStatus = newAdvBal <= 0 ? "Settled" : "Partially Settled";
        await client.query(
          `UPDATE employee_advances
           SET adjusted_amount = $1, balance_amount = $2, status = $3, updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [newAdvAdj, newAdvBal, newAdvStatus, advanceId]
        );

        const newClaimAdj = fromPaise(toPaise(claim.advance_adjusted_amount || 0) + reqAmtP);
        const totalClaimSettled = toPaise(claim.reimbursed_amount || 0) + toPaise(newClaimAdj);
        const newReimbStatus = totalClaimSettled >= approvedP ? "Reimbursed" : "Partially Reimbursed";
        await client.query(
          `UPDATE expense_claims
           SET advance_id = $1, advance_adjusted_amount = $2, reimbursement_status = $3, updated_at = CURRENT_TIMESTAMP, version = COALESCE(version, 1) + 1
           WHERE id = $4`,
          [advanceId, newClaimAdj, newReimbStatus, claimId]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "EMPLOYEE_ADVANCE_ADJUSTED",
          module: "employee_advances",
          recordRef: adv.advance_no,
          beforeData: { advance_balance: Number(adv.balance_amount), claim_adjusted: Number(claim.advance_adjusted_amount || 0) },
          afterData: { advance_balance: newAdvBal, claim_adjusted: newClaimAdj, claim_status: newReimbStatus, claim_no: claim.claim_no },
        });

        const resp = {
          success: true,
          settlement_id: settleId,
          adjusted_amount: adjAmt,
          advance_balance: newAdvBal,
          advance_status: newAdvStatus,
          claim_reimbursement_status: newReimbStatus,
          remaining_payable_after_advance: fromPaise(Math.max(0, approvedP - totalClaimSettled)),
        };
        await saveIdempotencyResult(client, { key: idempotencyKey, scope: `employee_adv_${action}`, userId: auth.user.userId, requestHash: idem.requestHash, status: 200, body: resp });
        return { status: 200, body: resp };
      }

      if (action === "return_advance") {
        const advanceId = String(body.advance_id || body.advanceId || "").trim();
        const returnDate = toIsoDate(body.return_date || body.date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(returnDate);
        const accountId = String(body.account_id || body.accountId || "acc_bank_main").trim();
        const paymentMode = String(body.payment_mode || "Bank Transfer").trim();
        const referenceNo = body.reference_no ? String(body.reference_no).trim() : null;
        if (!advanceId) {
          return { status: 400, body: { error: "advance_id is required." } };
        }
        await assertPeriodOpen(client, fyCode, returnDate);

        const advRes = await client.query(`SELECT * FROM employee_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
        const adv = advRes.rows[0];
        if (!adv || adv.status === "Reversed") {
          return { status: 404, body: { error: "Active employee advance not found." } };
        }

        const advBalP = Math.max(0, toPaise(adv.balance_amount));
        const retP = body.amount !== undefined && body.amount !== null ? toPaise(body.amount) : advBalP;
        if (retP <= 0 || retP > advBalP) {
          return { status: 400, body: { error: `Return amount must be between ₹0.01 and recoverable balance ₹${fromPaise(advBalP)}.` } };
        }

        const retAmt = fromPaise(retP);
        const settleId = `advr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const bankCoa = await resolveAccountCoaId(client, accountId);

        const voucher = await postBalancedVoucher(client, {
          companyId: adv.company_id || companyId,
          entryDate: returnDate,
          fyCode,
          voucherType: "Receipt",
          voucherPrefix: "ADVR",
          referenceType: "employee_advance_return",
          referenceId: settleId,
          narration: `Unused advance return from ${adv.employee_name} (${adv.advance_no})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: bankCoa, debit: retAmt, lineNarration: `Advance returned via ${paymentMode}` },
            {
              accountId: "coa_1160",
              credit: retAmt,
              partyType: "Employee",
              partyId: adv.user_id,
              partyName: adv.employee_name,
              lineNarration: `Return of ${adv.advance_no}`,
            },
          ],
        });

        await client.query(
          `INSERT INTO employee_advance_settlements (
             id, advance_id, settlement_type, account_id, settlement_date, fy_code, amount, reference_no, journal_id, notes, created_by
           ) VALUES ($1,$2,'Cash Return',$3,$4,$5,$6,$7,$8,$9,$10)`,
          [settleId, advanceId, accountId, returnDate, fyCode, retAmt, referenceNo, voucher.journalId || null, body.notes || null, auth.user.email]
        );

        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, payment_mode, reference_no, source_type, source_record_id, related_employee_id, created_by
           ) VALUES ($1,$2,$3,$4,'Advance Return','Employee Advance Return',$5,$6,$7,$8,$9,$10,'employee_advance_return',$11,$12,$13)`,
          [
            `ftx_advr_${settleId}`,
            `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            returnDate,
            fyCode,
            adv.employee_name,
            `Return against ${adv.advance_no}`,
            retAmt,
            accountId,
            paymentMode,
            referenceNo,
            settleId,
            adv.employee_profile_id || null,
            auth.user.email,
          ]
        );

        const newRet = fromPaise(toPaise(adv.returned_amount) + retP);
        const newBal = fromPaise(advBalP - retP);
        const newStatus = newBal <= 0 ? "Settled" : "Partially Settled";
        await client.query(
          `UPDATE employee_advances SET returned_amount = $1, balance_amount = $2, status = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
          [newRet, newBal, newStatus, advanceId]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "EMPLOYEE_ADVANCE_RETURNED",
          module: "employee_advances",
          recordRef: adv.advance_no,
          beforeData: { balance_amount: Number(adv.balance_amount) },
          afterData: { returned_amount: newRet, balance_amount: newBal, status: newStatus },
        });

        const resp = { success: true, settlement_id: settleId, returned_amount: retAmt, balance_amount: newBal, status: newStatus };
        await saveIdempotencyResult(client, { key: idempotencyKey, scope: `employee_adv_${action}`, userId: auth.user.userId, requestHash: idem.requestHash, status: 200, body: resp });
        return { status: 200, body: resp };
      }

      if (action === "reverse") {
        const advanceId = String(body.advance_id || body.advanceId || "").trim();
        const reason = String(body.reason || "").trim();
        if (!advanceId || !reason) {
          return { status: 400, body: { error: "advance_id and reversal reason are required." } };
        }
        const advRes = await client.query(`SELECT * FROM employee_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
        const adv = advRes.rows[0];
        if (!adv) return { status: 404, body: { error: "Advance not found." } };
        if (adv.status === "Reversed") return { status: 409, body: { error: "Advance is already reversed." } };
        if (Number(adv.adjusted_amount || 0) > 0 || Number(adv.returned_amount || 0) > 0) {
          return { status: 400, body: { error: "Cannot reverse an advance with existing expense adjustments or returns." } };
        }

        const today = getCurrentBusinessDate();
        await assertPeriodOpen(client, adv.fy_code, adv.advance_date);
        await assertPeriodOpen(client, getFYFromDate(today), today);

        const bankCoa = await resolveAccountCoaId(client, adv.account_id);
        const amt = roundMoney(adv.amount);
        const revVoucher = await postBalancedVoucher(client, {
          companyId: adv.company_id || companyId,
          entryDate: today,
          fyCode: getFYFromDate(today),
          voucherType: "Journal",
          voucherPrefix: "REV",
          referenceType: "employee_advance_reversal",
          referenceId: advanceId,
          narration: `Reversal of ${adv.advance_no}: ${reason}`,
          createdBy: auth.user.email,
          lines: [
            { accountId: bankCoa, debit: amt, lineNarration: `Reverse advance outflow (${adv.advance_no})` },
            { accountId: "coa_1160", credit: amt, partyType: "Employee", partyId: adv.user_id, partyName: adv.employee_name },
          ],
        });

        await client.query(
          `UPDATE employee_advances SET status = 'Reversed', balance_amount = 0, notes = COALESCE(notes || ' | ', '') || $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [`Reversed: ${reason}`, advanceId]
        );
        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, source_type, source_record_id, related_employee_id, posting_status, reversal_of_id, created_by
           ) VALUES ($1,$2,$3,$4,'Reversal','Employee Advance Reversal',$5,$6,$7,$8,'employee_advance_reversal',$9,$10,'Reversed',$11,$12)`,
          [
            `ftx_advrev_${advanceId}`,
            `TX-${getFYFromDate(today)}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            today,
            getFYFromDate(today),
            adv.employee_name,
            `Reversal of ${adv.advance_no}: ${reason}`,
            -amt,
            adv.account_id,
            advanceId,
            adv.employee_profile_id || null,
            `ftx_adv_${advanceId}`,
            auth.user.email,
          ]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "EMPLOYEE_ADVANCE_REVERSED",
          module: "employee_advances",
          recordRef: adv.advance_no,
          reason,
          beforeData: { status: adv.status, balance_amount: Number(adv.balance_amount) },
          afterData: { status: "Reversed", balance_amount: 0, journalId: revVoucher.journalId || null },
        });
        return { status: 200, body: { success: true, status: "Reversed" } };
      }

      return { status: 400, body: { error: `Unknown action "${action}".` } };
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Employee advance operation failed.");
    if (msg.startsWith("PERIOD_LOCKED:")) {
      return NextResponse.json({ error: msg }, { status: 423 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
