import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

function canViewAccounting(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "finance.accounts") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "finance.ledger_post")
  );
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

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
  const compArgs = permittedCompanies ? [permittedCompanies] : [];

  const [actRes, coaRes, jeRes, jlRes, tbRes, prjRes] = await Promise.all([
    query(`SELECT * FROM accounting_activation_state WHERE id = 'default' LIMIT 1`, []).catch(() => null),
    query(`SELECT * FROM chart_of_accounts WHERE is_active = true ORDER BY code ASC`, []).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM journal_entries WHERE company_id = ANY($1::text[]) ORDER BY entry_date DESC, created_at DESC LIMIT 150`
        : `SELECT * FROM journal_entries ORDER BY entry_date DESC, created_at DESC LIMIT 150`,
      compArgs
    ).catch(() => null),
    query(
      `SELECT jl.*, coa.code AS account_code, coa.name AS account_name, coa.account_type
       FROM journal_lines jl
       JOIN chart_of_accounts coa ON coa.id = jl.account_id
       ORDER BY jl.id DESC LIMIT 400`,
      []
    ).catch(() => null),
    query(
      `SELECT coa.id, coa.code, coa.name, coa.account_type, coa.opening_balance,
              COALESCE(SUM(jl.debit), 0) AS total_debit,
              COALESCE(SUM(jl.credit), 0) AS total_credit
       FROM chart_of_accounts coa
       LEFT JOIN journal_lines jl ON jl.account_id = coa.id
       WHERE coa.is_active = true
       GROUP BY coa.id, coa.code, coa.name, coa.account_type, coa.opening_balance
       ORDER BY coa.code ASC`,
      []
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT id, project_no, title, client_name, budget_amount, actual_cost, status FROM erp_projects WHERE company_id = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 100`
        : `SELECT id, project_no, title, client_name, budget_amount, actual_cost, status FROM erp_projects ORDER BY updated_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
  ]);

  const trialBalance = (tbRes?.rows || []).map((r: any) => {
    const debit = Number(r.total_debit || 0);
    const credit = Number(r.total_credit || 0);
    const net = Number((debit - credit).toFixed(2));
    return { ...r, total_debit: debit, total_credit: credit, net_balance: net };
  });

  if (format === "tally_xml") {
    const journals = jeRes?.rows || [];
    const lines = jlRes?.rows || [];
    const voucherXml = journals
      .map((j: any) => {
        const jLines = lines.filter((l: any) => l.journal_id === j.id);
        const ledgerEntries = jLines
          .map(
            (l: any) => `<ALLLEDGERENTRIES.LIST>
  <LEDGERNAME>${String(l.account_name || "").replace(/[<>&]/g, "")}</LEDGERNAME>
  <ISDEEMEDPOSITIVE>${Number(l.debit) > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
  <AMOUNT>${Number(l.debit) > 0 ? `-${Number(l.debit).toFixed(2)}` : Number(l.credit).toFixed(2)}</AMOUNT>
</ALLLEDGERENTRIES.LIST>`
          )
          .join("\n");
        return `<TALLYMESSAGE><VOUCHER VCHTYPE="${String(j.voucher_type || "Journal")}" ACTION="Create">
  <DATE>${String(j.entry_date || "").replace(/-/g, "")}</DATE>
  <VOUCHERNUMBER>${String(j.voucher_no || "")}</VOUCHERNUMBER>
  <NARRATION>${String(j.narration || "").replace(/[<>&]/g, "")}</NARRATION>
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
    if (row.account_type === "Income") totalIncome += row.total_credit - row.total_debit;
    else if (row.account_type === "Expense") totalExpense += row.total_debit - row.total_credit;
    else if (row.account_type === "Asset") totalAsset += row.total_debit - row.total_credit;
    else if (row.account_type === "Liability") totalLiability += row.total_credit - row.total_debit;
    else if (row.account_type === "Equity") totalEquity += row.total_credit - row.total_debit;
  }

  return NextResponse.json({
    activationState: actRes?.rows[0] || { double_entry_enabled: false, opening_balances_verified: false },
    accounts: coaRes?.rows || [],
    journals: jeRes?.rows || [],
    journalLines: jlRes?.rows || [],
    trialBalance,
    statements: {
      profitAndLoss: {
        income: Number(totalIncome.toFixed(2)),
        expense: Number(totalExpense.toFixed(2)),
        netProfit: Number((totalIncome - totalExpense).toFixed(2)),
      },
      balanceSheet: {
        assets: Number(totalAsset.toFixed(2)),
        liabilities: Number(totalLiability.toFixed(2)),
        equity: Number((totalEquity + (totalIncome - totalExpense)).toFixed(2)),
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
    if (!code || !name || !["Asset", "Liability", "Equity", "Income", "Expense"].includes(accountType)) {
      return NextResponse.json({ error: "Valid code, name, and accountType required." }, { status: 400 });
    }
    const id = `coa_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, opening_balance)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, DEFAULT_WORKSPACE_ID, companyId, code, name, accountType, Number(body.openingBalance || 0)]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Account code ${code} already exists.` }, { status: 409 });
    }
    return NextResponse.json({ success: true, account: (res as any)?.rows?.[0] });
  }

  if (action === "post_journal") {
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const narration = String(body.narration || "").trim();
    if (lines.length < 2 || !narration) {
      return NextResponse.json({ error: "At least 2 balanced journal lines and narration are required." }, { status: 400 });
    }

    // Strict paise-level double-entry validation: Sum(Debit) === Sum(Credit)
    let debitPaise = 0;
    let creditPaise = 0;
    for (const l of lines) {
      const d = Math.round(Math.max(0, Number(l.debit || 0)) * 100);
      const c = Math.round(Math.max(0, Number(l.credit || 0)) * 100);
      if (!l.accountId || (d === 0 && c === 0) || (d > 0 && c > 0)) {
        return NextResponse.json({ error: "Each journal line must specify an accountId and either Debit OR Credit > 0." }, { status: 400 });
      }
      debitPaise += d;
      creditPaise += c;
    }
    if (debitPaise <= 0 || debitPaise !== creditPaise) {
      return NextResponse.json(
        {
          error: `Unbalanced journal entry: Total Debit ₹${(debitPaise / 100).toFixed(2)} != Total Credit ₹${(creditPaise / 100).toFixed(2)}.`,
          code: "UNBALANCED_JOURNAL",
        },
        { status: 400 }
      );
    }

    const totalAmount = Number((debitPaise / 100).toFixed(2));
    const entryDate = String(body.entryDate || new Date().toISOString().slice(0, 10));
    const { number: voucherNo } = await allocateEntityNumber(null, {
      companyId,
      entityType: "journal_voucher",
      prefix: "JV",
      dateStr: entryDate,
    });
    const jId = `je_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const jeRes = await client.query(
        `INSERT INTO journal_entries (
           id, workspace_id, company_id, voucher_no, entry_date, voucher_type,
           reference_type, reference_id, narration, total_debit, total_credit, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,'Posted',$11) RETURNING *`,
        [
          jId,
          DEFAULT_WORKSPACE_ID,
          companyId,
          voucherNo,
          entryDate,
          String(body.voucherType || "Journal"),
          String(body.referenceType || ""),
          String(body.referenceId || ""),
          narration,
          totalAmount,
          auth.user.email,
        ]
      );
      for (const l of lines) {
        await client.query(
          `INSERT INTO journal_lines (id, journal_id, account_id, party_type, party_id, party_name, debit, credit, line_narration)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            `jl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
            jId,
            String(l.accountId),
            String(l.partyType || ""),
            String(l.partyId || ""),
            String(l.partyName || ""),
            Number(Math.max(0, Number(l.debit || 0)).toFixed(2)),
            Number(Math.max(0, Number(l.credit || 0)).toFixed(2)),
            String(l.lineNarration || ""),
          ]
        );
      }
      await client.query("COMMIT");
      await logAudit(auth.user.email, "JOURNAL_POSTED", { jId, voucherNo, totalAmount }, { actorName: auth.user.name, module: "accounting" });
      return NextResponse.json({ success: true, journal: jeRes.rows[0] });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Failed to post journal." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  return NextResponse.json({ error: "Unsupported accounting action." }, { status: 400 });
}
