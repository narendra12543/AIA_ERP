import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { withTransaction } from "@/lib/db-integrity";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { getFYDateRange, getFYFromDate, normalizeFYCode } from "@/lib/financial-year";
import { assertPeriodOpen, fromPaise, postBalancedVoucher, roundMoney, toPaise } from "@/lib/accounting-engine";

export const dynamic = "force-dynamic";

function canViewAccounting(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "finance.accounts") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "finance.ledger_post")
  );
}

function escapeXml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewAccounting(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Accounting/Finance access required." }, { status: 403 });
  }

  const format = req.nextUrl.searchParams.get("format");
  const fyParam = String(req.nextUrl.searchParams.get("fy") || "ALL").trim();
  const fyNorm = normalizeFYCode(fyParam);
  const fyRange = fyNorm && fyNorm !== "ALL" ? getFYDateRange(fyNorm) : null;

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

  const coaParams: any[] = [];
  const coaWhere = ["is_active = true"];
  if (permittedCompanies) {
    coaParams.push(permittedCompanies);
    coaWhere.push(`company_id = ANY($${coaParams.length}::text[])`);
  }

  const jeParams: any[] = [];
  const jeWhere: string[] = [];
  if (permittedCompanies) {
    jeParams.push(permittedCompanies);
    jeWhere.push(`company_id = ANY($${jeParams.length}::text[])`);
  }
  if (fyRange) {
    jeParams.push(fyRange.startDate, fyRange.endDate);
    jeWhere.push(`entry_date >= $${jeParams.length - 1} AND entry_date <= $${jeParams.length}`);
  }
  const jeWhereSql = jeWhere.length ? `WHERE ${jeWhere.join(" AND ")}` : "";

  const tbParams: any[] = [];
  const tbCoaWhere = ["coa.is_active = true"];
  if (permittedCompanies) {
    tbParams.push(permittedCompanies);
    tbCoaWhere.push(`coa.company_id = ANY($${tbParams.length}::text[])`);
  }
  let jeJoinFilter = `je.id = jl.journal_id AND je.status = 'Posted'`;
  if (permittedCompanies) {
    jeJoinFilter += ` AND je.company_id = ANY($1::text[])`;
  }
  if (fyRange) {
    tbParams.push(fyRange.startDate, fyRange.endDate);
    jeJoinFilter += ` AND je.entry_date >= $${tbParams.length - 1} AND je.entry_date <= $${tbParams.length}`;
  }

  const jlParams: any[] = [];
  const jlWhere = ["je.status = 'Posted'"];
  if (permittedCompanies) {
    jlParams.push(permittedCompanies);
    jlWhere.push(`je.company_id = ANY($${jlParams.length}::text[])`);
  }
  if (fyRange) {
    jlParams.push(fyRange.startDate, fyRange.endDate);
    jlWhere.push(`je.entry_date >= $${jlParams.length - 1} AND je.entry_date <= $${jlParams.length}`);
  }

  const obParams: any[] = [];
  const obWhere: string[] = [];
  if (permittedCompanies) {
    obParams.push(permittedCompanies);
    obWhere.push(`company_id = ANY($${obParams.length}::text[])`);
  }
  if (fyNorm && fyNorm !== "ALL") {
    obParams.push(fyNorm);
    obWhere.push(`fy_code = $${obParams.length}`);
  }

  const [actRes, coaRes, jeRes, jlRes, tbRes, prjRes, obRes, locksRes] = await Promise.all([
    query(`SELECT * FROM accounting_activation_state WHERE id = 'default' LIMIT 1`, []).catch(() => null),
    query(`SELECT * FROM chart_of_accounts WHERE ${coaWhere.join(" AND ")} ORDER BY code ASC`, coaParams).catch(() => null),
    query(`SELECT * FROM journal_entries ${jeWhereSql} ORDER BY entry_date DESC, created_at DESC LIMIT 200`, jeParams).catch(() => null),
    query(
      `SELECT jl.*, coa.code AS account_code, coa.name AS account_name, coa.account_type, je.entry_date, je.voucher_no
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_id
       JOIN chart_of_accounts coa ON coa.id = jl.account_id
       WHERE ${jlWhere.join(" AND ")}
       ORDER BY je.entry_date DESC, jl.id DESC
       LIMIT ${format === "tally_xml" ? 2500 : 500}`,
      jlParams
    ).catch(() => null),
    query(
      `SELECT coa.id, coa.code, coa.name, coa.account_type, coa.opening_balance,
              COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit ELSE 0 END), 0) AS total_debit,
              COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.credit ELSE 0 END), 0) AS total_credit
       FROM chart_of_accounts coa
       LEFT JOIN journal_lines jl ON jl.account_id = coa.id
       LEFT JOIN journal_entries je ON ${jeJoinFilter}
       WHERE ${tbCoaWhere.join(" AND ")}
       GROUP BY coa.id, coa.code, coa.name, coa.account_type, coa.opening_balance
       ORDER BY coa.code ASC`,
      tbParams
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT id, project_no, title, client_name, budget_amount, actual_cost, status FROM erp_projects WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 100`
        : `SELECT id, project_no, title, client_name, budget_amount, actual_cost, status FROM erp_projects ORDER BY updated_at DESC LIMIT 100`,
      permittedCompanies ? [permittedCompanies] : []
    ).catch(() => null),
    query(
      `SELECT * FROM opening_balance_entries ${obWhere.length ? `WHERE ${obWhere.join(" AND ")}` : ""} ORDER BY entity_type ASC, entity_name ASC`,
      obParams
    ).catch(() => null),
    query(`SELECT * FROM finance_period_locks ORDER BY fy_code DESC`, []).catch(() => null),
  ]);

  const trialBalance = (tbRes?.rows || []).map((r: any) => {
    const opening = roundMoney(r.opening_balance || 0);
    const debit = roundMoney(r.total_debit || 0);
    const credit = roundMoney(r.total_credit || 0);
    const isDebitNormal = r.account_type === "Asset" || r.account_type === "Expense";
    const net = roundMoney(isDebitNormal ? opening + debit - credit : opening + credit - debit);
    return {
      ...r,
      opening_balance: opening,
      total_debit: debit,
      total_credit: credit,
      net_balance: net,
    };
  });

  if (format === "tally_xml") {
    const journals = (jeRes?.rows || []).filter((j: any) => j.status === "Posted");
    const lines = jlRes?.rows || [];
    const voucherXml = journals
      .map((j: any) => {
        const jLines = lines.filter((l: any) => l.journal_id === j.id);
        const ledgerEntries = jLines
          .map(
            (l: any) => `<ALLLEDGERENTRIES.LIST>
  <LEDGERNAME>${escapeXml(l.account_name || "")}</LEDGERNAME>
  <ISDEEMEDPOSITIVE>${Number(l.debit) > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
  <AMOUNT>${Number(l.debit) > 0 ? `-${Number(l.debit).toFixed(2)}` : Number(l.credit).toFixed(2)}</AMOUNT>
</ALLLEDGERENTRIES.LIST>`
          )
          .join("\n");
        return `<TALLYMESSAGE><VOUCHER VCHTYPE="${escapeXml(j.voucher_type || "Journal")}" ACTION="Create">
  <DATE>${escapeXml(String(j.entry_date || "").replace(/-/g, ""))}</DATE>
  <VOUCHERNUMBER>${escapeXml(j.voucher_no || "")}</VOUCHERNUMBER>
  <NARRATION>${escapeXml(j.narration || "")}</NARRATION>
  ${ledgerEntries}
</VOUCHER></TALLYMESSAGE>`;
      })
      .join("\n");
    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${voucherXml}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="aven360_tally_vouchers.xml"`,
      },
    });
  }

  let totalIncome = 0;
  let totalExpense = 0;
  let totalAsset = 0;
  let totalLiability = 0;
  let totalEquity = 0;

  for (const row of trialBalance) {
    if (row.account_type === "Income") totalIncome += row.net_balance;
    else if (row.account_type === "Expense") totalExpense += row.net_balance;
    else if (row.account_type === "Asset") totalAsset += row.net_balance;
    else if (row.account_type === "Liability") totalLiability += row.net_balance;
    else if (row.account_type === "Equity") totalEquity += row.net_balance;
  }

  const openingEntries = obRes?.rows || [];
  const obDr = roundMoney(openingEntries.reduce((s: number, e: any) => s + Number(e.debit_amount || 0), 0));
  const obCr = roundMoney(openingEntries.reduce((s: number, e: any) => s + Number(e.credit_amount || 0), 0));
  const actState = actRes?.rows[0] || { double_entry_enabled: false, opening_balances_verified: false };
  const hasJournals = (jeRes?.rows || []).length > 0;
  const isProvisional = !actState.double_entry_enabled || !actState.opening_balances_verified || !hasJournals;

  return NextResponse.json({
    activationState: actState,
    accounts: coaRes?.rows || [],
    journals: jeRes?.rows || [],
    journalLines: jlRes?.rows || [],
    trialBalance,
    openingBalances: openingEntries,
    openingBalanceSummary: { totalDebit: obDr, totalCredit: obCr, difference: roundMoney(obDr - obCr) },
    periodLocks: locksRes?.rows || [],
    isProvisional,
    statements: {
      profitAndLoss: {
        income: roundMoney(totalIncome),
        expense: roundMoney(totalExpense),
        netProfit: roundMoney(totalIncome - totalExpense),
        provisional: isProvisional,
      },
      balanceSheet: {
        assets: roundMoney(totalAsset),
        liabilities: roundMoney(totalLiability),
        equity: roundMoney(totalEquity + (totalIncome - totalExpense)),
        provisional: isProvisional,
      },
    },
    projectCosting: prjRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "finance.ledger_post") && !hasPermission(auth.user, "finance.accounts")) {
    return NextResponse.json({ error: "Forbidden: finance.ledger_post permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const companyId = String(body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }

  if (action === "toggle_activation") {
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden: Only canonical Admin may activate double-entry posting." }, { status: 403 });
    }
    const enable = Boolean(body.doubleEntryEnabled);
    const verified = Boolean(body.openingBalancesVerified ?? enable);
    if (verified) {
      const tbRes = await query(
        `SELECT account_type, COALESCE(SUM(opening_balance), 0)::numeric AS ob
         FROM chart_of_accounts WHERE is_active = true AND company_id = $1 GROUP BY account_type`,
        [companyId]
      ).catch(() => null);
      let dr = 0;
      let cr = 0;
      for (const r of tbRes?.rows || []) {
        const val = Number(r.ob || 0);
        if (r.account_type === "Asset" || r.account_type === "Expense") dr += val;
        else cr += val;
      }
      if (Math.abs(dr - cr) > 0.05) {
        return NextResponse.json(
          { error: `Cannot mark Opening Balances verified: Assets/Dr (₹${dr.toFixed(2)}) != Liabilities+Equity/Cr (₹${cr.toFixed(2)}). Balance difference: ₹${(dr - cr).toFixed(2)}.` },
          { status: 400 }
        );
      }
    }
    const res = await query(
      `UPDATE accounting_activation_state
       SET double_entry_enabled = $1,
           opening_balances_verified = $2,
           activated_by = $3,
           activated_at = CASE WHEN $1 THEN CURRENT_TIMESTAMP ELSE activated_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 'default' RETURNING *`,
      [enable, verified, auth.user.email]
    );
    await logAudit(auth.user.email, "ACCOUNTING_ACTIVATION_UPDATED", { enable, verified }, { actorName: auth.user.name, module: "accounting" });
    return NextResponse.json({ success: true, activationState: res?.rows[0] });
  }

  if (action === "create_account") {
    const code = String(body.code || "").trim();
    const name = String(body.name || "").trim();
    const accountType = String(body.accountType || "Expense").trim();
    const subGroup = String(body.subGroup || "").trim();
    if (!code || !name || !["Asset", "Liability", "Equity", "Income", "Expense"].includes(accountType)) {
      return NextResponse.json({ error: "Valid code, name, and accountType required." }, { status: 400 });
    }
    const id = `coa_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, sub_group, opening_balance)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [id, DEFAULT_WORKSPACE_ID, companyId, code, name, accountType, subGroup, roundMoney(body.openingBalance || 0)]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Account code ${code} already exists.` }, { status: 409 });
    }
    return NextResponse.json({ success: true, account: (res as any)?.rows?.[0] });
  }

  if (action === "upsert_opening_balance") {
    const entityType = String(body.entityType || "GL").trim();
    const entityId = String(body.entityId || "").trim();
    const entityName = String(body.entityName || "").trim();
    const accountId = String(body.accountId || "").trim() || null;
    const debitAmount = roundMoney(Math.max(0, Number(body.debitAmount || 0)));
    const creditAmount = roundMoney(Math.max(0, Number(body.creditAmount || 0)));
    const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.asOfDate || ""))
      ? String(body.asOfDate)
      : `${getFYFromDate(new Date().toISOString().slice(0, 10)).slice(0, 4)}-04-01`;
    const fyCode = normalizeFYCode(body.fyCode || getFYFromDate(asOfDate));
    if (!entityName || (debitAmount === 0 && creditAmount === 0) || (debitAmount > 0 && creditAmount > 0)) {
      return NextResponse.json({ error: "Entity name and either Debit OR Credit > 0 are required." }, { status: 400 });
    }
    try {
      await assertPeriodOpen(null, fyCode, asOfDate);
    } catch (e: any) {
      return NextResponse.json({ error: e.message }, { status: 423 });
    }
    const id = String(body.id || `ob_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`);
    const out = await withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO opening_balance_entries (
           id, company_id, fy_code, entity_type, entity_id, entity_name, account_id,
           debit_amount, credit_amount, as_of_date, notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           debit_amount = EXCLUDED.debit_amount,
           credit_amount = EXCLUDED.credit_amount,
           as_of_date = EXCLUDED.as_of_date,
           notes = EXCLUDED.notes,
           verified = false,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [id, companyId, fyCode, entityType, entityId, entityName, accountId, debitAmount, creditAmount, asOfDate, String(body.notes || ""), auth.user.email]
      );
      if (accountId) {
        const netAccRes = await client.query(
          `SELECT coa.account_type,
                  COALESCE(SUM(ob.debit_amount), 0)::numeric AS dr,
                  COALESCE(SUM(ob.credit_amount), 0)::numeric AS cr
           FROM chart_of_accounts coa
           LEFT JOIN opening_balance_entries ob ON ob.account_id = coa.id AND ob.company_id = $2
           WHERE coa.id = $1
           GROUP BY coa.account_type`,
          [accountId, companyId]
        );
        const r = netAccRes.rows[0];
        if (r) {
          const isDebitNormal = r.account_type === "Asset" || r.account_type === "Expense";
          const obVal = roundMoney(isDebitNormal ? Number(r.dr) - Number(r.cr) : Number(r.cr) - Number(r.dr));
          await client.query(`UPDATE chart_of_accounts SET opening_balance = $1 WHERE id = $2`, [obVal, accountId]);
        }
      }
      if ((entityType === "Bank" || entityType === "Cash") && entityId) {
        const netBankRes = await client.query(
          `SELECT COALESCE(SUM(debit_amount - credit_amount), 0)::numeric AS bal
           FROM opening_balance_entries WHERE entity_id = $1 AND entity_type IN ('Bank','Cash')`,
          [entityId]
        );
        await client.query(`UPDATE finance_accounts SET opening_balance = $1 WHERE id = $2`, [
          roundMoney(netBankRes.rows[0]?.bal || 0),
          entityId,
        ]).catch(() => {});
      }
      return res.rows[0];
    });
    await logAudit(auth.user.userId, "OPENING_BALANCE_SAVED", { id, entityType, entityName, debitAmount, creditAmount }, { actorName: auth.user.name, module: "accounting", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, entry: out });
  }

  if (action === "reverse_journal") {
    const journalId = String(body.journalId || "").trim();
    const reason = String(body.reason || "Authorized reversal").trim();
    if (!journalId) {
      return NextResponse.json({ error: "journalId is required." }, { status: 400 });
    }
    try {
      const rev = await withTransaction(async (client) => {
        const jRes = await client.query(`SELECT * FROM journal_entries WHERE id = $1 FOR UPDATE`, [journalId]);
        const orig = jRes.rows[0];
        if (!orig) return { status: 404 as const, body: { error: "Journal voucher not found." } };
        if (orig.status !== "Posted") return { status: 400 as const, body: { error: `Journal is already ${orig.status}.` } };
        await assertPeriodOpen(client, orig.fy_code, orig.entry_date);

        const linesRes = await client.query(`SELECT * FROM journal_lines WHERE journal_id = $1`, [journalId]);
        const revDate = String(body.reversalDate || new Date().toISOString().slice(0, 10));
        await assertPeriodOpen(client, getFYFromDate(revDate), revDate);

        const posted = await postBalancedVoucher(client, {
          companyId: orig.company_id || "primary",
          entryDate: revDate,
          fyCode: getFYFromDate(revDate),
          voucherType: "Reversal",
          voucherPrefix: "JVR",
          referenceType: "journal_reversal",
          referenceId: journalId,
          narration: `Reversal of ${orig.voucher_no}: ${reason}`,
          createdBy: auth.user.email,
          force: true,
          lines: linesRes.rows.map((l: any) => ({
            accountId: l.account_id,
            debit: Number(l.credit || 0),
            credit: Number(l.debit || 0),
            partyType: l.party_type,
            partyId: l.party_id,
            partyName: l.party_name,
            lineNarration: `Reversal: ${l.line_narration || orig.voucher_no}`,
          })),
        });

        await client.query(
          `UPDATE journal_entries SET status = 'Reversed', reversed_by = $1, reversed_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [auth.user.email, journalId]
        );
        return { status: 200 as const, body: { success: true, reversalJournalId: posted.journalId, reversalVoucherNo: posted.voucherNo } };
      });
      if (rev.status !== 200) return NextResponse.json(rev.body, { status: rev.status });
      await logAudit(auth.user.userId, "JOURNAL_REVERSED", { journalId, reason }, { actorName: auth.user.name, module: "accounting", recordRef: journalId, outcome: "SUCCESS" });
      return NextResponse.json(rev.body);
    } catch (err: any) {
      const msg = String(err?.message || "Failed to reverse journal.");
      return NextResponse.json({ error: msg }, { status: msg.startsWith("PERIOD_LOCKED") ? 423 : 500 });
    }
  }

  if (action === "toggle_period_lock") {
    if (!isAdmin) return NextResponse.json({ error: "Forbidden: Only Admin may lock/reopen financial periods." }, { status: 403 });
    const rawFyInput = String(body.fyCode || body.fy_code || "").trim();
    if (!rawFyInput) return NextResponse.json({ error: "Valid FY code is required." }, { status: 400 });
    const fyCode = normalizeFYCode(rawFyInput);
    if (!fyCode || fyCode === "ALL") return NextResponse.json({ error: "Valid FY code is required." }, { status: 400 });
    const lock = Boolean(body.lock);
    const notes = String(body.notes || "").trim();
    const res = await query(
      `INSERT INTO finance_period_locks (fy_code, is_locked, locked_by, locked_at, notes)
       VALUES ($1, $2, $3, CASE WHEN $2 THEN CURRENT_TIMESTAMP ELSE NULL END, $4)
       ON CONFLICT (fy_code) DO UPDATE SET
         is_locked = EXCLUDED.is_locked,
         locked_by = CASE WHEN EXCLUDED.is_locked THEN EXCLUDED.locked_by ELSE finance_period_locks.locked_by END,
         locked_at = CASE WHEN EXCLUDED.is_locked THEN CURRENT_TIMESTAMP ELSE finance_period_locks.locked_at END,
         reopened_by = CASE WHEN NOT EXCLUDED.is_locked THEN $3 ELSE finance_period_locks.reopened_by END,
         reopened_at = CASE WHEN NOT EXCLUDED.is_locked THEN CURRENT_TIMESTAMP ELSE finance_period_locks.reopened_at END,
         reopen_reason = CASE WHEN NOT EXCLUDED.is_locked THEN $4 ELSE finance_period_locks.reopen_reason END,
         notes = EXCLUDED.notes
       RETURNING *`,
      [fyCode, lock, auth.user.email, notes]
    );
    await logAudit(auth.user.userId, lock ? "PERIOD_LOCKED" : "PERIOD_REOPENED", { fyCode, notes }, { actorName: auth.user.name, module: "accounting", recordRef: fyCode, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, lock: res?.rows?.[0] });
  }

  if (action === "post_journal") {
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const narration = String(body.narration || "").trim();
    if (lines.length < 2 || !narration) {
      return NextResponse.json({ error: "At least 2 balanced journal lines and narration are required." }, { status: 400 });
    }

    let debitPaise = 0;
    let creditPaise = 0;
    for (const l of lines) {
      const d = Math.max(0, toPaise(l.debit || 0));
      const c = Math.max(0, toPaise(l.credit || 0));
      if (!l.accountId || (d === 0 && c === 0) || (d > 0 && c > 0)) {
        return NextResponse.json({ error: "Each journal line must specify an accountId and either Debit OR Credit > 0." }, { status: 400 });
      }
      debitPaise += d;
      creditPaise += c;
    }
    if (debitPaise <= 0 || debitPaise !== creditPaise) {
      return NextResponse.json(
        {
          error: `Unbalanced journal entry: Total Debit ₹${fromPaise(debitPaise).toFixed(2)} != Total Credit ₹${fromPaise(creditPaise).toFixed(2)}.`,
          code: "UNBALANCED_JOURNAL",
        },
        { status: 400 }
      );
    }

    const entryDate = String(body.entryDate || new Date().toISOString().slice(0, 10));
    const fyCode = normalizeFYCode(body.fyCode || getFYFromDate(entryDate));
    const idempotencyKey = String(req.headers.get("idempotency-key") || body.idempotencyKey || "").trim() || null;

    try {
      const posted = await withTransaction(async (client) => {
        await assertPeriodOpen(client, fyCode, entryDate);
        return postBalancedVoucher(client, {
          companyId,
          entryDate,
          fyCode,
          voucherType: String(body.voucherType || "Journal"),
          voucherPrefix: "JV",
          referenceType: String(body.referenceType || "manual_journal"),
          referenceId: String(body.referenceId || idempotencyKey || `man_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`),
          narration,
          createdBy: auth.user.email,
          idempotencyKey,
          lines,
          force: true,
        });
      });
      await logAudit(auth.user.userId, "JOURNAL_POSTED", { journalId: posted.journalId, voucherNo: posted.voucherNo, totalAmount: fromPaise(debitPaise) }, { actorName: auth.user.name, module: "accounting" });
      return NextResponse.json({ success: true, journalId: posted.journalId, voucherNo: posted.voucherNo });
    } catch (err: any) {
      const msg = String(err?.message || "Failed to post journal.");
      return NextResponse.json({ error: msg }, { status: msg.startsWith("PERIOD_LOCKED") ? 423 : 500 });
    }
  }

  return NextResponse.json({ error: "Unsupported accounting action." }, { status: 400 });
}
