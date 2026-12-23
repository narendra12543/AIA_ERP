import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logFinancialAudit } from "@/lib/auth";
import { getCurrentBusinessDate, getFYDateRange, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import {
  IdempotencyConflictError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import {
  assertPeriodOpen,
  postBalancedVoucher,
  resolveAccountCoaId,
  roundMoney,
} from "@/lib/accounting-engine";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function maskAccountNo(raw: unknown): string {
  const s = String(raw || "").replace(/\s+/g, "").trim();
  if (!s) return "";
  if (s.length <= 4) return s;
  return `${"*".repeat(Math.min(10, s.length - 4))}${s.slice(-4)}`;
}

const TX_CLASSIFICATION_COA: Record<string, { direction: "in" | "out"; coaId: string; voucherType: string; prefix: string }> = {
  "Customer Receipt": { direction: "in", coaId: "coa_1100", voucherType: "Receipt", prefix: "RCPT" },
  "Supplier Refund": { direction: "in", coaId: "coa_1150", voucherType: "Receipt", prefix: "SRFD" },
  "Capital Introduced": { direction: "in", coaId: "coa_3000", voucherType: "Receipt", prefix: "CAP" },
  "Loan Received": { direction: "in", coaId: "coa_2400", voucherType: "Receipt", prefix: "LOAN" },
  "Bank Interest": { direction: "in", coaId: "coa_4200", voucherType: "Receipt", prefix: "INT" },
  "Tax Refund": { direction: "in", coaId: "coa_2110", voucherType: "Receipt", prefix: "TXRF" },
  "Deposit Received": { direction: "in", coaId: "coa_2400", voucherType: "Receipt", prefix: "DEP" },
  "Asset Disposal": { direction: "in", coaId: "coa_1400", voucherType: "Receipt", prefix: "ADSP" },
  "Advance Return": { direction: "in", coaId: "coa_1160", voucherType: "Receipt", prefix: "ADVR" },
  "Other Income": { direction: "in", coaId: "coa_4200", voucherType: "Receipt", prefix: "OINC" },
  "Opening Balance": { direction: "in", coaId: "coa_3000", voucherType: "Journal", prefix: "OB" },
  "Transfer In": { direction: "in", coaId: "coa_1020", voucherType: "Contra", prefix: "CNT" },
  "Expense": { direction: "out", coaId: "coa_5100", voucherType: "Payment", prefix: "EXP" },
  "Supplier Payment": { direction: "out", coaId: "coa_2000", voucherType: "Payment", prefix: "SP" },
  "Reimbursement": { direction: "out", coaId: "coa_2150", voucherType: "Payment", prefix: "RV" },
  "Employee Advance": { direction: "out", coaId: "coa_1160", voucherType: "Payment", prefix: "ADV" },
  "Salary": { direction: "out", coaId: "coa_5100", voucherType: "Payment", prefix: "SAL" },
  "Rent & Utilities": { direction: "out", coaId: "coa_5100", voucherType: "Payment", prefix: "RENT" },
  "Bank Charges": { direction: "out", coaId: "coa_5300", voucherType: "Payment", prefix: "BCHG" },
  "Tax Payment": { direction: "out", coaId: "coa_2100", voucherType: "Payment", prefix: "TAXP" },
  "Loan Repayment": { direction: "out", coaId: "coa_2400", voucherType: "Payment", prefix: "LREP" },
  "Customer Refund": { direction: "out", coaId: "coa_2200", voucherType: "Payment", prefix: "CRFD" },
  "Asset Purchase": { direction: "out", coaId: "coa_1400", voucherType: "Payment", prefix: "AST" },
  "Transfer Out": { direction: "out", coaId: "coa_1020", voucherType: "Contra", prefix: "CNT" },
};

const INFLOW_TYPES_SQL = `'Customer Receipt', 'Transfer In', 'Opening Balance', 'Capital Introduced', 'Loan Received', 'Bank Interest', 'Tax Refund', 'Supplier Refund', 'Deposit Received', 'Asset Disposal', 'Advance Return', 'Other Income'`;
const OUTFLOW_TYPES_SQL = `'Expense', 'Reimbursement', 'Supplier Payment', 'Transfer Out', 'Employee Advance', 'Salary', 'Rent & Utilities', 'Bank Charges', 'Tax Payment', 'Loan Repayment', 'Customer Refund', 'Asset Purchase'`;

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "finance.accounts") ||
    hasPermission(auth.user, "finance.balances_view");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const tbl = await query(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='finance_transactions'`, []);
    if (!tbl || tbl.rows.length === 0) return NextResponse.json({ items: [], accounts: [], tableMissing: true });

    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
    const sp = req.nextUrl.searchParams;
    const fy = sp.get("fy") || "ALL";
    const accountId = String(sp.get("accountId") || "").trim();
    const txTypeFilter = String(sp.get("txType") || "").trim();
    const search = String(sp.get("q") || "").trim().toLowerCase();
    const fromDate = toIsoDate(sp.get("fromDate"));
    const toDate = toIsoDate(sp.get("toDate"));
    const range = fromDate && toDate
      ? { startDate: fromDate, endDate: toDate }
      : fy === "ALL"
      ? null
      : getFYDateRange(normalizeFYCode(fy));

    const params: any[] = [];
    const where: string[] = [`COALESCE(ft.posting_status, 'Posted') <> 'Voided'`];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`COALESCE(fa.company_id, 'primary') = ANY($${params.length}::text[])`);
    }
    if (range) {
      params.push(range.startDate, range.endDate);
      where.push(`ft.tx_date >= $${params.length - 1} AND ft.tx_date <= $${params.length}`);
    }
    if (accountId) {
      params.push(accountId);
      where.push(`ft.account_id = $${params.length}`);
    }
    if (txTypeFilter) {
      params.push(txTypeFilter);
      where.push(`ft.tx_type = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(LOWER(COALESCE(ft.tx_no,'')) LIKE $${params.length} OR LOWER(COALESCE(ft.party,'')) LIKE $${params.length} OR LOWER(COALESCE(ft.description,'')) LIKE $${params.length} OR LOWER(COALESCE(ft.reference_no,'')) LIKE $${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const txRes = await query(
      `SELECT ft.*, fa.name AS account_name, fa.account_type
       FROM finance_transactions ft
       LEFT JOIN finance_accounts fa ON fa.id = ft.account_id
       ${whereSql}
       ORDER BY ft.tx_date DESC, ft.posted_at DESC, ft.id DESC
       LIMIT 500`,
      params
    );

    const accParams: any[] = [];
    const accWhere: string[] = [];
    if (permittedCompanies) {
      accParams.push(permittedCompanies);
      accWhere.push(`COALESCE(fa.company_id, 'primary') = ANY($${accParams.length}::text[])`);
    }
    if (range) {
      accParams.push(range.startDate, range.endDate);
    }
    const dateIdxStart = permittedCompanies ? 2 : 1;
    const periodCond = range ? `AND ft.tx_date >= $${dateIdxStart} AND ft.tx_date <= $${dateIdxStart + 1}` : "";
    const prePeriodCond = range ? `AND ft.tx_date < $${dateIdxStart}` : "AND FALSE";

    const accRes = await query(
      `SELECT fa.*,
              COALESCE((
                SELECT SUM(CASE WHEN ft.tx_type IN (${INFLOW_TYPES_SQL}) THEN ABS(ft.amount) WHEN ft.tx_type = 'Reversal' THEN ft.amount WHEN ft.tx_type IN (${OUTFLOW_TYPES_SQL}) THEN -ABS(ft.amount) ELSE 0 END)
                FROM finance_transactions ft WHERE ft.account_id = fa.id ${prePeriodCond} AND COALESCE(ft.posting_status,'Posted') <> 'Voided'
              ), 0)::numeric AS prior_net,
              COALESCE((
                SELECT SUM(CASE WHEN ft.tx_type IN (${INFLOW_TYPES_SQL}) THEN ABS(ft.amount) WHEN ft.tx_type = 'Reversal' AND ft.amount > 0 THEN ft.amount ELSE 0 END)
                FROM finance_transactions ft WHERE ft.account_id = fa.id ${periodCond} AND COALESCE(ft.posting_status,'Posted') <> 'Voided'
              ), 0)::numeric AS money_in,
              COALESCE((
                SELECT SUM(CASE WHEN ft.tx_type IN (${OUTFLOW_TYPES_SQL}) THEN ABS(ft.amount) WHEN ft.tx_type = 'Reversal' AND ft.amount < 0 THEN ABS(ft.amount) ELSE 0 END)
                FROM finance_transactions ft WHERE ft.account_id = fa.id ${periodCond} AND COALESCE(ft.posting_status,'Posted') <> 'Voided'
              ), 0)::numeric AS money_out,
              COALESCE((
                SELECT COUNT(*) FROM finance_transactions ft WHERE ft.account_id = fa.id ${periodCond} AND COALESCE(ft.posting_status,'Posted') <> 'Voided'
                  AND (ft.tx_type IN (${INFLOW_TYPES_SQL}) OR (ft.tx_type = 'Reversal' AND ft.amount > 0))
              ), 0)::int AS credit_count,
              COALESCE((
                SELECT COUNT(*) FROM finance_transactions ft WHERE ft.account_id = fa.id ${periodCond} AND COALESCE(ft.posting_status,'Posted') <> 'Voided'
                  AND (ft.tx_type IN (${OUTFLOW_TYPES_SQL}) OR (ft.tx_type = 'Reversal' AND ft.amount < 0))
              ), 0)::int AS debit_count
       FROM finance_accounts fa
       ${accWhere.length ? `WHERE ${accWhere.join(" AND ")}` : ""}
       ORDER BY fa.name ASC`,
      accParams
    );

    const accounts = (accRes?.rows || []).map((a: any) => {
      const baseOb = Number(a.opening_balance || 0);
      const periodOpening = roundMoney(baseOb + Number(a.prior_net || 0));
      const moneyIn = roundMoney(a.money_in || 0);
      const moneyOut = roundMoney(a.money_out || 0);
      const netMovement = roundMoney(moneyIn - moneyOut);
      const closingBalance = roundMoney(periodOpening + netMovement);
      return {
        ...a,
        period_opening_balance: periodOpening,
        money_in: moneyIn,
        money_out: moneyOut,
        net_movement: netMovement,
        closing_balance: closingBalance,
        total_count: Number(a.credit_count || 0) + Number(a.debit_count || 0),
      };
    });

    return NextResponse.json({ items: txRes?.rows || [], accounts, tableMissing: false });
  } catch (err) {
    console.error("Failed to load accounts register:", err);
    return NextResponse.json({ error: "Failed to load accounts register." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "finance.accounts" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "").trim();
    const companyId = String(body.company_id || body.companyId || "primary").trim() || "primary";
    const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
    if (!compCheck.ok) {
      return NextResponse.json({ error: compCheck.error }, { status: 403 });
    }

    if (action === "create_account") {
      const name = String(body.name || "").trim();
      const accountType = String(body.account_type || "Bank").trim();
      const openingBalance = roundMoney(body.opening_balance || 0);
      const obDate = toIsoDate(body.opening_balance_date) || null;
      if (!name || !["Bank", "Cash", "OD", "CC"].includes(accountType)) {
        return NextResponse.json({ error: "Valid account name and account_type (Bank/Cash) required." }, { status: 400 });
      }
      const id = `acc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const coaAccountId = String(body.coa_account_id || (accountType === "Cash" ? "coa_1000" : "coa_1010")).trim();
      const maskedNo = maskAccountNo(body.account_no || body.account_no_masked || "");
      const res = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO finance_accounts (
             id, name, account_type, opening_balance, is_active,
             company_id, coa_account_id, bank_name, account_no_masked, ifsc, opening_balance_date
           ) VALUES ($1,$2,$3,$4,true,$5,$6,$7,$8,$9,$10::date) RETURNING *`,
          [
            id,
            name,
            accountType,
            openingBalance,
            companyId,
            coaAccountId,
            String(body.bank_name || "").trim(),
            maskedNo,
            String(body.ifsc || "").trim().toUpperCase(),
            obDate,
          ]
        );
        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "FINANCE_ACCOUNT_CREATED",
          module: "finance_accounts",
          recordRef: id,
          afterData: { id, name, accountType, openingBalance, maskedNo, ifsc: body.ifsc || "" },
        });
        return ins.rows[0];
      });
      return NextResponse.json({ success: true, account: res }, { status: 201 });
    }

    const txType = String(body.tx_type || "").trim();
    const amount = roundMoney(body.amount);
    const category = String(body.category || txType).trim();
    if (!txType || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Valid transaction type and positive amount are required." }, { status: 400 });
    }

    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    const txDate =
      body.tx_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.tx_date))
        ? String(body.tx_date)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(txDate);
    const party = body.party ? String(body.party).trim() : null;
    const description = body.description ? String(body.description).trim() : null;
    const accountId = String(body.account_id || "acc_bank_main").trim();
    const paymentMode = String(body.payment_mode || "Bank Transfer").trim();
    const referenceNo = body.reference_no ? String(body.reference_no).trim() : null;
    const notes = body.notes ? String(body.notes).trim() : null;

    const txResult = await withTransaction(async (client) => {
      const idem = await checkIdempotency(client, idempotencyKey, "finance_tx", auth.user.userId, {
        txType,
        amount,
        category,
        txDate,
        party,
        description,
        accountId,
        paymentMode,
        referenceNo,
        notes,
      });
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      await assertPeriodOpen(client, fyCode, txDate);

      const accRes = await client.query(`SELECT id, is_active FROM finance_accounts WHERE id = $1 LIMIT 1`, [accountId]);
      if (!accRes.rows[0] || !accRes.rows[0].is_active) {
        return { status: 400, body: { error: "Selected Cash/Bank account is missing or inactive." } };
      }

      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
      const txNo = `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`;
      const id = `ftx_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

      await client.query(
        `INSERT INTO finance_transactions (
          id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
          account_id, payment_mode, reference_no, source_type, notes, created_by, idempotency_key
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'manual',$13,$14,$15)`,
        [
          id,
          txNo,
          txDate,
          fyCode,
          txType,
          category,
          party,
          description,
          amount,
          accountId,
          paymentMode,
          referenceNo,
          notes,
          auth.user.email,
          idempotencyKey,
        ]
      );

      const rule = TX_CLASSIFICATION_COA[txType] || { direction: "out", coaId: "coa_5100", voucherType: "Payment", prefix: "TX" };
      const bankCoa = await resolveAccountCoaId(client, accountId);
      const offsetCoa = body.coa_account_id ? String(body.coa_account_id).trim() : rule.coaId;
      const lines =
        rule.direction === "in"
          ? [
              { accountId: bankCoa, debit: amount, lineNarration: `${txNo}: ${description || txType}` },
              { accountId: offsetCoa, credit: amount, partyName: party || "", lineNarration: description || txType },
            ]
          : [
              { accountId: offsetCoa, debit: amount, partyName: party || "", lineNarration: description || txType },
              { accountId: bankCoa, credit: amount, lineNarration: `${txNo}: ${description || txType}` },
            ];

      const voucher = await postBalancedVoucher(client, {
        companyId,
        entryDate: txDate,
        fyCode,
        voucherType: rule.voucherType,
        voucherPrefix: rule.prefix,
        referenceType: "manual_finance_tx",
        referenceId: id,
        narration: `${txType} (${txNo})${party ? ` — ${party}` : ""}${description ? `: ${description}` : ""}`,
        createdBy: auth.user.email,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:je` : null,
        lines,
      });

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: "FINANCE_TX_CREATED",
        module: "finance_accounts",
        recordRef: txNo,
        afterData: { id, txNo, txType, amount, accountId, txDate, offsetCoa, journalId: voucher.journalId || null },
      });

      const respBody = { success: true, id, tx_no: txNo, journal_id: voucher.journalId || null };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "finance_tx",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });

      return { status: 200, body: respBody, replayed: false, txNo };
    });

    return NextResponse.json(txResult.body, { status: txResult.status });
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Failed to record transaction.");
    if (msg.startsWith("PERIOD_LOCKED:")) return NextResponse.json({ error: msg }, { status: 423 });
    if (err?.code === "23505") return NextResponse.json({ error: "Account name already exists." }, { status: 409 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
