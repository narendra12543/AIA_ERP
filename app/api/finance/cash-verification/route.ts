import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logFinancialAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { withTransaction } from "@/lib/db-integrity";
import { assertPeriodOpen, postBalancedVoucher, roundMoney } from "@/lib/accounting-engine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canView =
    isAdmin ||
    hasPermission(auth.user, "finance.opening_balances") ||
    hasPermission(auth.user, "finance.accounts") ||
    hasPermission(auth.user, "finance.balances_view");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden: Cash verification access required." }, { status: 403 });
  }

  try {
    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='cash_verifications' LIMIT 1`,
      []
    );
    if (!tbl?.rows?.length) {
      return NextResponse.json({ cashAccounts: [], verifications: [], tableMissing: true });
    }

    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
    const fy = normalizeFYCode(req.nextUrl.searchParams.get("fy") || "ALL");

    const accWhere = ["LOWER(account_type) = 'cash'", "is_active = true"];
    const accParams: any[] = [];
    if (permittedCompanies) {
      accParams.push(permittedCompanies);
      accWhere.push(`COALESCE(company_id, 'primary') = ANY($${accParams.length}::text[])`);
    }

    const cashAccRes = await query(
      `SELECT fa.*,
              COALESCE((
                SELECT SUM(CASE
                  WHEN ft.tx_type IN ('Customer Receipt', 'Transfer In', 'Opening Balance', 'Capital Introduced', 'Loan Received', 'Bank Interest', 'Tax Refund', 'Supplier Refund', 'Advance Return', 'Asset Disposal', 'Other Income') THEN ABS(ft.amount)
                  WHEN ft.tx_type = 'Reversal' THEN ft.amount
                  WHEN ft.tx_type IN ('Expense', 'Reimbursement', 'Supplier Payment', 'Transfer Out', 'Employee Advance', 'Salary', 'Rent & Utilities', 'Bank Charges', 'Tax Payment', 'Loan Repayment', 'Customer Refund', 'Asset Purchase') THEN -ABS(ft.amount)
                  ELSE 0 END)
                FROM finance_transactions ft
                WHERE ft.account_id = fa.id AND COALESCE(ft.posting_status, 'Posted') <> 'Voided'
              ), 0)::numeric AS net_movement
       FROM finance_accounts fa
       WHERE ${accWhere.join(" AND ")}
       ORDER BY fa.name ASC`,
      accParams
    );

    const verWhere = fy && fy !== "ALL" ? `WHERE cv.fy_code = $1` : "";
    const verRes = await query(
      `SELECT cv.*, fa.name AS account_name
       FROM cash_verifications cv
       JOIN finance_accounts fa ON fa.id = cv.account_id
       ${verWhere}
       ORDER BY cv.verification_date DESC, cv.created_at DESC
       LIMIT 100`,
      fy && fy !== "ALL" ? [fy] : []
    );

    return NextResponse.json({
      cashAccounts: (cashAccRes?.rows || []).map((a: any) => ({
        ...a,
        erp_book_balance: roundMoney(Number(a.opening_balance || 0) + Number(a.net_movement || 0)),
      })),
      verifications: verRes?.rows || [],
      tableMissing: false,
    });
  } catch (err) {
    console.error("Cash verification load failed:", err);
    return NextResponse.json({ error: "Failed to load cash verifications." }, { status: 500 });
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
  const action = String(body.action || "record_count").trim();
  const canManage =
    isAdmin ||
    hasPermission(auth.user, "finance.opening_balances") ||
    hasPermission(auth.user, "finance.accounts");
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden: Cash verification permission required." }, { status: 403 });
  }

  const companyId = String(body.company_id || body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) return NextResponse.json({ error: compCheck.error }, { status: 403 });

  try {
    const out = await withTransaction(async (client) => {
      if (action === "record_count") {
        const accountId = String(body.account_id || "acc_cash_petty").trim();
        const verDate = toIsoDate(body.verification_date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(verDate);
        const countedCash = roundMoney(body.counted_cash);
        const remarks = String(body.remarks || "").trim();
        if (!Number.isFinite(countedCash) || countedCash < 0) {
          return { status: 400, body: { error: "Valid non-negative counted_cash is required." } };
        }

        const accRes = await client.query(
          `SELECT id, name, account_type, opening_balance,
                  COALESCE((
                    SELECT SUM(CASE
                      WHEN ft.tx_type IN ('Customer Receipt', 'Transfer In', 'Opening Balance', 'Capital Introduced', 'Loan Received', 'Bank Interest', 'Tax Refund', 'Supplier Refund', 'Advance Return', 'Asset Disposal', 'Other Income') THEN ABS(ft.amount)
                      WHEN ft.tx_type = 'Reversal' THEN ft.amount
                      WHEN ft.tx_type IN ('Expense', 'Reimbursement', 'Supplier Payment', 'Transfer Out', 'Employee Advance', 'Salary', 'Rent & Utilities', 'Bank Charges', 'Tax Payment', 'Loan Repayment', 'Customer Refund', 'Asset Purchase') THEN -ABS(ft.amount)
                      ELSE 0 END)
                    FROM finance_transactions ft
                    WHERE ft.account_id = fa.id AND ft.tx_date <= $2 AND COALESCE(ft.posting_status, 'Posted') <> 'Voided'
                  ), 0)::numeric AS net_movement
           FROM finance_accounts fa WHERE id = $1 LIMIT 1`,
          [accountId, verDate]
        );
        const acc = accRes.rows[0];
        if (!acc || String(acc.account_type || "").toLowerCase() !== "cash") {
          return { status: 400, body: { error: "Physical cash verification requires an active Cash account." } };
        }

        const erpBookBalance = roundMoney(Number(acc.opening_balance || 0) + Number(acc.net_movement || 0));
        const difference = roundMoney(countedCash - erpBookBalance);
        const status = Math.abs(difference) < 0.01 ? "Matched" : "Discrepancy";
        const id = `cver_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

        // Deliberately NEVER auto-create a balancing income/expense entry on discrepancy!
        await client.query(
          `INSERT INTO cash_verifications (
             id, company_id, account_id, verification_date, fy_code,
             erp_book_balance, counted_cash, difference, denominations_json,
             status, verified_by, verified_by_name, remarks
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            id,
            companyId,
            accountId,
            verDate,
            fyCode,
            erpBookBalance,
            countedCash,
            difference,
            JSON.stringify(body.denominations || {}),
            status,
            auth.user.userId,
            auth.user.name,
            remarks || null,
          ]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "PHYSICAL_CASH_VERIFIED",
          module: "cash_verification",
          recordRef: acc.name,
          afterData: { id, accountId, verDate, erpBookBalance, countedCash, difference, status },
          reason: remarks || undefined,
        });
        return { status: 201, body: { success: true, id, erp_book_balance: erpBookBalance, counted_cash: countedCash, difference, status } };
      }

      if (action === "post_adjustment") {
        if (!isAdmin && !hasPermission(auth.user, "finance.ledger_post")) {
          return { status: 403, body: { error: "Forbidden: finance.ledger_post required to post cash adjustment." } };
        }
        const verificationId = String(body.verification_id || "").trim();
        const offsetCoaId = String(body.offset_coa_id || "").trim();
        const reason = String(body.reason || "").trim();
        if (!verificationId || !offsetCoaId || !reason) {
          return { status: 400, body: { error: "verification_id, offset_coa_id, and explicit reason are required." } };
        }

        const vRes = await client.query(`SELECT * FROM cash_verifications WHERE id = $1 FOR UPDATE`, [verificationId]);
        const ver = vRes.rows[0];
        if (!ver || ver.status !== "Discrepancy") {
          return { status: 404, body: { error: "Unadjusted cash discrepancy record not found." } };
        }
        await assertPeriodOpen(client, ver.fy_code, ver.verification_date);

        const diff = roundMoney(ver.difference);
        const absDiff = Math.abs(diff);
        if (absDiff < 0.01) {
          return { status: 400, body: { error: "Verification has zero discrepancy." } };
        }

        const lines =
          diff > 0
            ? [
                { accountId: "coa_1000", debit: absDiff, lineNarration: `Authorized cash excess: ${reason}` },
                { accountId: offsetCoaId, credit: absDiff, lineNarration: reason },
              ]
            : [
                { accountId: offsetCoaId, debit: absDiff, lineNarration: reason },
                { accountId: "coa_1000", credit: absDiff, lineNarration: `Authorized cash shortage: ${reason}` },
              ];

        const voucher = await postBalancedVoucher(client, {
          companyId,
          entryDate: String(ver.verification_date),
          fyCode: ver.fy_code,
          voucherType: "Journal",
          voucherPrefix: "CSH",
          referenceType: "cash_verification_adjustment",
          referenceId: verificationId,
          narration: `Authorized cash verification adjustment: ${reason}`,
          createdBy: auth.user.email,
          lines,
        });

        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, description, amount,
             account_id, source_type, source_record_id, created_by, notes
           ) VALUES ($1,$2,$3,$4,$5,'Cash Verification Adjustment',$6,$7,$8,'cash_verification',$9,$10,$11)`,
          [
            `ftx_cver_${verificationId}`,
            `TX-${ver.fy_code}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            ver.verification_date,
            ver.fy_code,
            diff > 0 ? "Other Income" : "Expense",
            `Authorized cash count adjustment (${ver.account_id})`,
            absDiff,
            ver.account_id,
            verificationId,
            auth.user.email,
            reason,
          ]
        );

        await client.query(
          `UPDATE cash_verifications SET status = 'Adjusted', adjustment_journal_id = $1 WHERE id = $2`,
          [voucher.journalId || null, verificationId]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "CASH_DISCREPANCY_ADJUSTED",
          module: "cash_verification",
          recordRef: verificationId,
          reason,
          beforeData: { status: "Discrepancy", difference: diff },
          afterData: { status: "Adjusted", offsetCoaId, journalId: voucher.journalId || null },
        });
        return { status: 200, body: { success: true, status: "Adjusted", journal_id: voucher.journalId || null } };
      }

      return { status: 400, body: { error: `Unknown action "${action}".` } };
    });

    return NextResponse.json(out.body, { status: out.status });
  } catch (err: any) {
    const msg = String(err?.message || "Cash verification failed.");
    if (msg.startsWith("PERIOD_LOCKED:")) return NextResponse.json({ error: msg }, { status: 423 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
