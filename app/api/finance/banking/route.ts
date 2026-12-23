import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { IdempotencyConflictError, checkIdempotency, saveIdempotencyResult, withTransaction } from "@/lib/db-integrity";
import { getCurrentBusinessDate, getFYDateRange, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import { assertPeriodOpen, postBalancedVoucher, resolveAccountCoaId, roundMoney } from "@/lib/accounting-engine";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";

export const dynamic = "force-dynamic";

const INFLOW_TX_TYPES = new Set(["Customer Receipt", "Income", "Credit", "Transfer In", "Opening Balance", "Interest Income", "Loan / Capital", "Vendor Refund"]);
const OUTFLOW_TX_TYPES = new Set(["Expense", "Reimbursement", "Supplier Payment", "Refund", "Debit", "Bank Charges", "Transfer Out", "Supplier Advance", "Loan Repayment"]);

const LINE_CREATE_CLASSIFICATION_MAP: Record<string, { direction: "credit" | "debit"; txType: string; coaId: string }> = {
  "Customer Receipt": { direction: "credit", txType: "Customer Receipt", coaId: "coa_1100" },
  "Customer Advance": { direction: "credit", txType: "Customer Receipt", coaId: "coa_2200" },
  "Interest Income": { direction: "credit", txType: "Interest Income", coaId: "coa_4200" },
  "Other Income": { direction: "credit", txType: "Income", coaId: "coa_4200" },
  "Loan / Capital": { direction: "credit", txType: "Loan / Capital", coaId: "coa_2400" },
  "Vendor Refund": { direction: "credit", txType: "Vendor Refund", coaId: "coa_2000" },
  "Bank Charges": { direction: "debit", txType: "Bank Charges", coaId: "coa_5300" },
  "Direct Expense": { direction: "debit", txType: "Expense", coaId: "coa_5100" },
  "Supplier Advance": { direction: "debit", txType: "Supplier Advance", coaId: "coa_1150" },
  "Loan Repayment": { direction: "debit", txType: "Loan Repayment", coaId: "coa_2400" },
};

function canViewBanking(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "banking.manage") ||
    hasPermission(user, "finance.accounts") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "finance.dashboard") ||
    hasPermission(user, "finance.payments")
  );
}

function canWriteBanking(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "banking.manage") ||
    hasPermission(user, "finance.accounts")
  );
}

function formatPgDate(d: unknown): string {
  return toIsoDate(d as any);
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewBanking(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Banking read access required." }, { status: 403 });
  }

  try {
    await initDb();
    const { searchParams } = req.nextUrl;
    const accountId = (searchParams.get("accountId") || searchParams.get("account_id") || "").trim();
    const fy = normalizeFYCode((searchParams.get("fy") || "ALL").trim());
    const fromDate = (searchParams.get("fromDate") || "").trim();
    const toDate = (searchParams.get("toDate") || "").trim();
    const range =
      /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate)
        ? { startDate: fromDate, endDate: toDate }
        : fy === "ALL"
        ? null
        : getFYDateRange(fy);

    const txWhere: string[] = [];
    const txParams: any[] = [];
    if (accountId) {
      txParams.push(accountId);
      txWhere.push(`ft.account_id = $${txParams.length}`);
    }
    if (range) {
      txParams.push(range.startDate, range.endDate);
      txWhere.push(`ft.tx_date >= $${txParams.length - 1}::date AND ft.tx_date <= $${txParams.length}::date`);
    }

    const stmtWhere: string[] = [];
    const stmtParams: any[] = [];
    if (accountId) {
      stmtParams.push(accountId);
      stmtWhere.push(`bs.account_id = $${stmtParams.length}`);
    }
    if (range) {
      stmtParams.push(range.startDate, range.endDate);
      stmtWhere.push(`(bs.statement_to IS NULL OR bs.statement_to >= $${stmtParams.length - 1}::date) AND (bs.statement_from IS NULL OR bs.statement_from <= $${stmtParams.length}::date)`);
    }

    const lineWhere: string[] = [];
    const lineParams: any[] = [];
    if (accountId) {
      lineParams.push(accountId);
      lineWhere.push(`bsl.account_id = $${lineParams.length}`);
    }
    if (range) {
      lineParams.push(range.startDate, range.endDate);
      lineWhere.push(`bsl.tx_date >= $${lineParams.length - 1}::date AND bsl.tx_date <= $${lineParams.length}::date`);
    }

    const accJoinRange = range ? `AND ft.tx_date >= $1::date AND ft.tx_date <= $2::date` : "";
    const accParams: any[] = range ? [range.startDate, range.endDate] : [];
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
    if (permittedCompanies) {
      accParams.push(permittedCompanies);
      txParams.push(permittedCompanies);
      txWhere.push(`COALESCE(ft.company_id, 'primary') = ANY($${txParams.length}::text[])`);
    }
    const accCompWhere = permittedCompanies ? `AND COALESCE(fa.company_id, 'primary') = ANY($${accParams.length}::text[])` : "";

    const [accRes, txRes, stmtRes, linesRes] = await Promise.all([
      query(
        `SELECT fa.*,
                COALESCE(SUM(CASE WHEN COALESCE(ft.posting_status,'Posted')='Posted' ${accJoinRange} AND (ft.tx_type IN ('Customer Receipt','Income','Credit','Opening Balance','Transfer In','Interest Income','Loan / Capital','Vendor Refund','Deposit Received','Bank Interest','Capital Introduced','Loan Received','Tax Refund','Supplier Refund','Advance Return','Asset Disposal','Other Income') OR (ft.tx_type = 'Reversal' AND ft.amount > 0)) THEN ABS(ft.amount) ELSE 0 END), 0)::numeric(15,2) AS credits,
                COALESCE(SUM(CASE WHEN COALESCE(ft.posting_status,'Posted')='Posted' ${accJoinRange} AND (ft.tx_type IN ('Expense','Reimbursement','Supplier Payment','Refund','Debit','Bank Charges','Transfer Out','Supplier Advance','Loan Repayment','Employee Advance','Salary','Rent & Utilities','Tax Payment','Customer Refund','Asset Purchase') OR (ft.tx_type = 'Reversal' AND ft.amount < 0)) THEN ABS(ft.amount) ELSE 0 END), 0)::numeric(15,2) AS debits
         FROM finance_accounts fa
         LEFT JOIN finance_transactions ft ON ft.account_id = fa.id
         WHERE fa.is_active = true ${accCompWhere}
         GROUP BY fa.id
         ORDER BY fa.name ASC`,
        accParams
      ),
      query(
        `SELECT ft.*, fa.name AS account_name
         FROM finance_transactions ft
         LEFT JOIN finance_accounts fa ON fa.id = ft.account_id
         ${txWhere.length ? `WHERE ${txWhere.join(" AND ")}` : ""}
         ORDER BY ft.tx_date DESC, ft.posted_at DESC`,
        txParams
      ),
      query(
        `SELECT bs.*, fa.name AS account_name
         FROM bank_statements bs
         JOIN finance_accounts fa ON fa.id = bs.account_id
         ${stmtWhere.length ? `WHERE ${stmtWhere.join(" AND ")}` : ""}
         ORDER BY bs.created_at DESC`,
        stmtParams
      ),
      query(
        `SELECT bsl.*
         FROM bank_statement_lines bsl
         ${lineWhere.length ? `WHERE ${lineWhere.join(" AND ")}` : ""}
         ORDER BY bsl.tx_date DESC, bsl.id DESC`,
        lineParams
      ),
    ]);

    if (!accRes || !txRes || !stmtRes || !linesRes) {
      return NextResponse.json({ error: "Database unavailable while loading banking data." }, { status: 500 });
    }

    const accounts = accRes.rows.map((a: any) => ({
      ...a,
      opening_balance: roundMoney(a.opening_balance),
      credits: roundMoney(a.credits),
      debits: roundMoney(a.debits),
      closing_balance: roundMoney(Number(a.opening_balance || 0) + Number(a.credits || 0) - Number(a.debits || 0)),
    }));

    const txs = txRes.rows;
    const matchedTxIds = new Set<string>(
      linesRes.rows.map((l: any) => String(l.matched_tx_id || "")).filter(Boolean)
    );
    const unmatchedTxs = txs.filter(
      (t: any) =>
        (t.posting_status || "Posted") === "Posted" &&
        Number(t.amount || 0) > 0 &&
        !matchedTxIds.has(String(t.id))
    );

    const linesWithSuggestions = linesRes.rows.map((line: any) => {
      if (line.match_status === "Matched" || line.match_status === "CreatedTx" || line.match_status === "Ignored") {
        return { ...line, suggestions: [] };
      }
      const lineAmt = Number(line.credit || 0) > 0 ? Number(line.credit) : Number(line.debit || 0);
      const expectCredit = Number(line.credit || 0) > 0;
      const lineTime = new Date(line.tx_date).getTime();
      const lineDesc = String(line.description || "").toLowerCase();
      const lineRef = String(line.reference_no || "").toLowerCase();

      const suggestions = unmatchedTxs
        .filter((t: any) => {
          if (String(t.account_id || "") !== String(line.account_id || "")) return false;
          const tIsCredit = INFLOW_TX_TYPES.has(String(t.tx_type || ""));
          if (tIsCredit !== expectCredit) return false;
          if (Math.abs(Math.abs(Number(t.amount || 0)) - lineAmt) > 0.01) return false;
          const tTime = new Date(t.tx_date).getTime();
          return Math.abs(tTime - lineTime) <= 14 * 86400000;
        })
        .map((t: any) => {
          let score = 50;
          const ref = String(t.reference_no || "").toLowerCase();
          const party = String(t.party || "").toLowerCase();
          if (ref && (lineRef.includes(ref) || lineDesc.includes(ref))) score += 35;
          if (party && lineDesc.includes(party.slice(0, 8))) score += 15;
          return {
            tx_id: t.id,
            tx_no: t.tx_no,
            tx_date: t.tx_date,
            tx_type: t.tx_type,
            party: t.party,
            reference_no: t.reference_no,
            amount: Number(t.amount),
            score: Math.min(100, score),
          };
        })
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, 3);

      return { ...line, suggestions };
    });

    return NextResponse.json({
      fy,
      accounts,
      transactions: txs,
      statements: stmtRes.rows,
      statementLines: linesWithSuggestions,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load banking workspace." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canWriteBanking(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Banking write permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const companyId = String(body.companyId || body.company_id || "primary").trim() || "primary";
  const compErr = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compErr.ok) return NextResponse.json({ error: compErr.error }, { status: 403 });
  const idempotencyKey = String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

  try {
    if (action === "create_account") {
      const name = String(body.name || "").trim();
      const accountType = ["Bank", "Cash"].includes(String(body.account_type || "")) ? String(body.account_type) : "Bank";
      const openBal = roundMoney(body.opening_balance || 0);
      if (!name || !Number.isFinite(openBal) || openBal < 0) {
        return NextResponse.json({ error: "Valid account name and non-negative opening balance are required." }, { status: 400 });
      }
      const id = `acc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const res = await query(
        `INSERT INTO finance_accounts (id, name, account_type, opening_balance, is_active) VALUES ($1,$2,$3,$4,true) RETURNING *`,
        [id, name, accountType, openBal]
      );
      await logAudit(auth.user.userId, "FINANCE_ACCOUNT_CREATED", { id, name, accountType }, { actorName: auth.user.name, module: "banking", recordRef: id, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, account: res?.rows?.[0] });
    }

    if (action === "bank_transfer") {
      const fromAcc = String(body.from_account_id || "").trim();
      const toAcc = String(body.to_account_id || "").trim();
      const amount = roundMoney(body.amount || 0);
      const txDate = body.tx_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.tx_date)) ? String(body.tx_date) : getCurrentBusinessDate();
      const fyCode = getFYFromDate(txDate);
      if (!fromAcc || !toAcc || fromAcc === toAcc || !Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: "Distinct source/destination accounts and positive transfer amount are required." }, { status: 400 });
      }
      const out = await withTransaction(async (client) => {
        await assertPeriodOpen(client, fyCode, txDate);
        const idem = await checkIdempotency(client, idempotencyKey, "bank_contra_transfer", auth.user.userId, { fromAcc, toAcc, amount, txDate, ref: body.reference_no || "" });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        const accRes = await client.query(
          `SELECT id, name, account_type FROM finance_accounts WHERE id = ANY($1::text[]) AND is_active = true FOR UPDATE`,
          [[fromAcc, toAcc]]
        );
        if (accRes.rows.length < 2) return { status: 400 as const, body: { error: "Both source and destination accounts must exist and be active." } };
        const fromRow = accRes.rows.find((a: any) => a.id === fromAcc);
        const toRow = accRes.rows.find((a: any) => a.id === toAcc);
        const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
        const baseSeq = String(seqRes.rows[0]?.n || Date.now()).padStart(6, "0");
        const outId = `ftx_trf_out_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
        const inId = `ftx_trf_in_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;

        await client.query(
          `INSERT INTO finance_transactions (id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount, account_id, payment_mode, reference_no, source_type, source_record_id, created_by)
           VALUES ($1,$2,$3::date,$4,'Transfer Out','Contra Transfer',$5,$6,$7,$8,'Contra',$9,'contra_transfer',$10,$11)`,
          [outId, `TX-TRF-O-${baseSeq}`, txDate, fyCode, toRow.name, String(body.description || `Transfer to ${toRow.name}`), amount, fromAcc, String(body.reference_no || ""), inId, auth.user.email]
        );
        await client.query(
          `INSERT INTO finance_transactions (id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount, account_id, payment_mode, reference_no, source_type, source_record_id, created_by)
           VALUES ($1,$2,$3::date,$4,'Transfer In','Contra Transfer',$5,$6,$7,$8,'Contra',$9,'contra_transfer',$10,$11)`,
          [inId, `TX-TRF-I-${baseSeq}`, txDate, fyCode, fromRow.name, String(body.description || `Transfer from ${fromRow.name}`), amount, toAcc, String(body.reference_no || ""), outId, auth.user.email]
        );

        await postBalancedVoucher(client, {
          companyId,
          entryDate: txDate,
          fyCode,
          voucherType: "Contra",
          voucherPrefix: "CNT",
          referenceType: "contra_transfer",
          referenceId: outId,
          narration: `Contra Transfer: ${fromRow.name} -> ${toRow.name}`,
          createdBy: auth.user.email,
          lines: [
            { accountId: toRow.account_type === "Cash" ? "coa_1000" : "coa_1010", debit: amount, lineNarration: `Into ${toRow.name}` },
            { accountId: fromRow.account_type === "Cash" ? "coa_1000" : "coa_1010", credit: amount, lineNarration: `From ${fromRow.name}` },
          ],
        });

        const respBody = { success: true, outId, inId };
        await saveIdempotencyResult(client, {
          key: idempotencyKey,
          scope: "bank_contra_transfer",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: respBody,
        });
        return { status: 200 as const, body: respBody, replayed: false };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      if (!out.replayed) {
        await logAudit(auth.user.userId, "BANK_CONTRA_TRANSFER", { fromAcc, toAcc, amount }, { actorName: auth.user.name, module: "banking", recordRef: out.body.outId, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body);
    }

    if (action === "import_statement") {
      const accountId = String(body.account_id || "").trim();
      const fileName = String(body.file_name || "bank_statement.csv").trim();
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!accountId || rows.length === 0) {
        return NextResponse.json({ error: "Account and non-empty parsed statement rows are required." }, { status: 400 });
      }
      const fileHash = crypto.createHash("sha256").update(JSON.stringify({ accountId, rows })).digest("hex");

      const out = await withTransaction(async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`bank_stmt:${accountId}`]);
        const accRes = await client.query(`SELECT id FROM finance_accounts WHERE id = $1 AND is_active = true FOR UPDATE`, [accountId]);
        if (accRes.rows.length === 0) {
          return { status: 404 as const, body: { error: "Bank / Cash account not found or inactive." } };
        }

        const dupStmt = await client.query(
          `SELECT id, file_name FROM bank_statements WHERE account_id = $1 AND file_sha256 = $2 LIMIT 1`,
          [accountId, fileHash]
        );
        if (dupStmt.rows.length > 0) {
          return { status: 409 as const, body: { error: `This exact statement (${dupStmt.rows[0].file_name}) has already been imported.` } };
        }

        const occurrenceCounter = new Map<string, number>();
        const validatedRows: any[] = [];
        let minDate: string | null = null;
        let maxDate: string | null = null;

        for (let idx = 0; idx < rows.length; idx++) {
          const r = rows[idx];
          const txDate = String(r.tx_date || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate) || Number.isNaN(new Date(txDate).getTime())) {
            return { status: 400 as const, body: { error: `Row ${idx + 1}: Invalid date "${r.tx_date}". Expected YYYY-MM-DD.` } };
          }
          const rawDebit = Number(r.debit ?? 0);
          const rawCredit = Number(r.credit ?? 0);
          if (!Number.isFinite(rawDebit) || !Number.isFinite(rawCredit) || rawDebit < 0 || rawCredit < 0) {
            return { status: 400 as const, body: { error: `Row ${idx + 1}: Negative or invalid debit/credit amount.` } };
          }
          const debit = roundMoney(rawDebit);
          const credit = roundMoney(rawCredit);
          if (debit > 0 && credit > 0) {
            return { status: 400 as const, body: { error: `Row ${idx + 1}: Ambiguous bank line with both debit (₹${debit}) and credit (₹${credit}) > 0.` } };
          }
          if (debit === 0 && credit === 0) {
            return { status: 400 as const, body: { error: `Row ${idx + 1}: Statement row must have positive debit or credit amount.` } };
          }
          const desc = String(r.description || "").trim();
          const ref = String(r.reference_no || "").trim();
          const bal = r.balance !== undefined && r.balance !== null && r.balance !== "" ? roundMoney(r.balance) : null;

          const baseSig = `${accountId}|${txDate}|${debit}|${credit}|${ref}|${desc}`;
          const occIdx = occurrenceCounter.get(baseSig) || 0;
          occurrenceCounter.set(baseSig, occIdx + 1);

          const rHash = crypto.createHash("sha256").update(`${baseSig}|occ:${occIdx}`).digest("hex");
          if (!minDate || txDate < minDate) minDate = txDate;
          if (!maxDate || txDate > maxDate) maxDate = txDate;
          validatedRows.push({ txDate, desc, ref, debit, credit, bal, occIdx, rHash });
        }

        const existingHashesRes = await client.query(
          `SELECT row_hash FROM bank_statement_lines WHERE account_id = $1 AND tx_date >= $2::date AND tx_date <= $3::date`,
          [accountId, minDate, maxDate]
        );
        const existingHashes = new Set<string>(existingHashesRes.rows.map((r: any) => String(r.row_hash)));
        const duplicateHits = validatedRows.filter((vr) => existingHashes.has(vr.rHash));

        if (duplicateHits.length > 0 && !body.skip_duplicates) {
          return {
            status: 409 as const,
            body: {
              error: `Overlapping bank statement import detected: ${duplicateHits.length} transaction(s) in ${minDate} to ${maxDate} already exist on this account.`,
              overlappingCount: duplicateHits.length,
            },
          };
        }

        const toInsert = validatedRows.filter((vr) => !existingHashes.has(vr.rHash));
        if (toInsert.length === 0) {
          return { status: 409 as const, body: { error: "All statement lines in this overlapping period were already imported." } };
        }

        const stmtId = `bstmt_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        await client.query(
          `INSERT INTO bank_statements (id, company_id, account_id, file_name, file_sha256, statement_from, statement_to, row_count, matched_count, imported_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9)`,
          [stmtId, companyId, accountId, fileName, fileHash, minDate, maxDate, toInsert.length, auth.user.email]
        );

        let inserted = 0;
        for (const vr of toInsert) {
          await client.query(
            `INSERT INTO bank_statement_lines (id, statement_id, account_id, tx_date, description, reference_no, debit, credit, balance, row_hash, occurrence_index, match_status)
             VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11,'Unmatched')`,
            [`bsl_${Date.now()}_${inserted}_${crypto.randomBytes(2).toString("hex")}`, stmtId, accountId, vr.txDate, vr.desc, vr.ref, vr.debit, vr.credit, vr.bal, vr.rHash, vr.occIdx]
          );
          inserted++;
        }

        return { status: 200 as const, body: { success: true, statementId: stmtId, inserted, skippedDuplicates: validatedRows.length - toInsert.length } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "BANK_STATEMENT_IMPORTED", { accountId, fileName, inserted: out.body.inserted, skippedDuplicates: out.body.skippedDuplicates }, { actorName: auth.user.name, module: "banking", recordRef: out.body.statementId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "match_line") {
      const lineId = String(body.line_id || "").trim();
      const txId = String(body.tx_id || "").trim();
      if (!lineId || !txId) return NextResponse.json({ error: "line_id and tx_id are required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const lRes = await client.query(`SELECT * FROM bank_statement_lines WHERE id = $1 FOR UPDATE`, [lineId]);
        const txRes = await client.query(`SELECT * FROM finance_transactions WHERE id = $1 FOR UPDATE`, [txId]);
        if (lRes.rows.length === 0 || txRes.rows.length === 0) {
          return { status: 404 as const, body: { error: "Statement line or transaction not found." } };
        }
        const line = lRes.rows[0];
        const tx = txRes.rows[0];

        if (line.match_status !== "Unmatched") {
          return { status: 409 as const, body: { error: `Statement line is already "${line.match_status}".` } };
        }
        if (String(tx.account_id || "") !== String(line.account_id || "")) {
          return { status: 400 as const, body: { error: "Cross-account matching blocked: transaction belongs to a different Bank/Cash account." } };
        }
        if ((tx.posting_status || "Posted") !== "Posted" || Number(tx.amount || 0) <= 0) {
          return { status: 400 as const, body: { error: "Only active Posted positive ledger transactions can be matched." } };
        }
        const isLineCredit = Number(line.credit || 0) > 0;
        const isTxInflow = INFLOW_TX_TYPES.has(String(tx.tx_type || ""));
        const isTxOutflow = OUTFLOW_TX_TYPES.has(String(tx.tx_type || ""));
        if ((isLineCredit && !isTxInflow) || (!isLineCredit && !isTxOutflow)) {
          return { status: 400 as const, body: { error: `Direction mismatch: cannot match bank ${isLineCredit ? "credit" : "debit"} against ${tx.tx_type}.` } };
        }
        const lineAmt = isLineCredit ? Number(line.credit) : Number(line.debit);
        if (Math.abs(Math.abs(Number(tx.amount || 0)) - lineAmt) > 0.01) {
          return { status: 400 as const, body: { error: `Amount mismatch: statement ₹${lineAmt.toFixed(2)} != transaction ₹${Number(tx.amount).toFixed(2)}.` } };
        }
        const dupMatch = await client.query(
          `SELECT id FROM bank_statement_lines WHERE matched_tx_id = $1 AND id <> $2 LIMIT 1`,
          [txId, lineId]
        );
        if (dupMatch.rows.length > 0) {
          return { status: 409 as const, body: { error: "This ledger transaction is already matched to another bank statement line." } };
        }

        await client.query(
          `UPDATE bank_statement_lines
           SET match_status = 'Matched', matched_tx_id = $1, matched_record_type = $2, matched_record_id = $3,
               matched_by = $4, matched_at = CURRENT_TIMESTAMP
           WHERE id = $5`,
          [txId, tx.source_type || "manual", tx.source_record_id || txId, auth.user.email, lineId]
        );
        await client.query(
          `UPDATE bank_statements SET matched_count = (SELECT COUNT(*)::int FROM bank_statement_lines WHERE statement_id = $1 AND match_status IN ('Matched','CreatedTx')) WHERE id = $1`,
          [line.statement_id]
        );
        return { status: 200 as const, body: { success: true } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "BANK_LINE_MATCHED", { lineId, txId }, { actorName: auth.user.name, module: "banking", recordRef: lineId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "create_missing_tx_from_line") {
      const lineId = String(body.line_id || "").trim();
      const classification = String(body.classification || body.tx_type || "").trim();
      const confirmCreate = body.confirm_create !== false;
      if (!lineId || !classification) return NextResponse.json({ error: "line_id and classification are required." }, { status: 400 });
      if (!confirmCreate) return NextResponse.json({ error: "Explicit confirmation is required before posting a new ledger transaction from bank line." }, { status: 400 });

      const rule = LINE_CREATE_CLASSIFICATION_MAP[classification];
      if (!rule) {
        return NextResponse.json({ error: `Invalid bank classification "${classification}". Choose an explicit receipt, advance, interest, loan, refund, expense, or bank charge category.` }, { status: 400 });
      }

      const out = await withTransaction(async (client) => {
        const lRes = await client.query(`SELECT * FROM bank_statement_lines WHERE id = $1 FOR UPDATE`, [lineId]);
        const line = lRes.rows[0];
        if (!line) return { status: 404 as const, body: { error: "Statement line not found." } };
        if (line.match_status !== "Unmatched") {
          return { status: 409 as const, body: { error: `Statement line is already ${line.match_status}.` } };
        }
        if (line.matched_tx_id) {
          return { status: 409 as const, body: { error: "This line already generated or linked a transaction; relink or reverse instead of double posting." } };
        }
        const isCredit = Number(line.credit || 0) > 0;
        if (isCredit && rule.direction !== "credit") {
          return { status: 400 as const, body: { error: `Invalid classification: incoming bank credit cannot be classified as "${classification}".` } };
        }
        if (!isCredit && rule.direction !== "debit") {
          return { status: 400 as const, body: { error: `Invalid classification: outgoing bank debit cannot be classified as "${classification}".` } };
        }

        const coaId = String(body.coa_account_id || rule.coaId).trim();
        const coaCheck = await client.query(`SELECT id FROM chart_of_accounts WHERE id = $1 AND is_active = true`, [coaId]);
        if (coaCheck.rows.length === 0) {
          return { status: 400 as const, body: { error: `Selected ledger account ${coaId} does not exist or is inactive.` } };
        }
        const accCheck = await client.query(`SELECT account_type FROM finance_accounts WHERE id = $1 AND is_active = true`, [line.account_id]);
        if (accCheck.rows.length === 0) return { status: 400 as const, body: { error: "Bank/Cash account inactive." } };

        const txDate = formatPgDate(line.tx_date);
        const fyCode = getFYFromDate(txDate);
        await assertPeriodOpen(client, fyCode, txDate);
        const amt = isCredit ? Number(line.credit) : Number(line.debit);
        const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
        const txNo = `TX-BRS-${String(seqRes.rows[0]?.n || Date.now()).padStart(6, "0")}`;
        const ftxId = `ftx_brs_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
        const bankCoa = accCheck.rows[0].account_type === "Cash" ? "coa_1000" : "coa_1010";

        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, payment_mode, reference_no, source_type, source_record_id, created_by
           ) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,'Bank Statement',$11,'bank_reconciliation',$12,$13)`,
          [
            ftxId,
            txNo,
            txDate,
            fyCode,
            rule.txType,
            classification,
            String(body.party || line.description.slice(0, 60)),
            String(body.description || line.description),
            amt,
            line.account_id,
            line.reference_no || txNo,
            lineId,
            auth.user.email,
          ]
        );
        await postBalancedVoucher(client, {
          companyId,
          entryDate: txDate,
          fyCode,
          voucherType: isCredit ? "Receipt" : "Payment",
          voucherPrefix: "BRS",
          referenceType: "bank_reconciliation",
          referenceId: ftxId,
          narration: `Bank statement ${classification}: ${line.description}`,
          createdBy: auth.user.email,
          lines: isCredit
            ? [
                { accountId: bankCoa, debit: amt },
                { accountId: coaId, credit: amt, lineNarration: `${classification}: ${line.description}` },
              ]
            : [
                { accountId: coaId, debit: amt, lineNarration: `${classification}: ${line.description}` },
                { accountId: bankCoa, credit: amt },
              ],
        });

        await client.query(
          `UPDATE bank_statement_lines
           SET match_status = 'CreatedTx', matched_tx_id = $1, matched_record_type = 'bank_reconciliation',
               matched_record_id = $1, matched_by = $2, matched_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [ftxId, auth.user.email, lineId]
        );
        await client.query(
          `UPDATE bank_statements SET matched_count = (SELECT COUNT(*)::int FROM bank_statement_lines WHERE statement_id = $1 AND match_status IN ('Matched','CreatedTx')) WHERE id = $1`,
          [line.statement_id]
        );
        return { status: 200 as const, body: { success: true, txId: ftxId, txNo } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "BANK_LINE_CREATED_TX", { lineId, txId: out.body.txId, classification }, { actorName: auth.user.name, module: "banking", recordRef: lineId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "unmatch_line" || action === "reverse_created_tx" || action === "ignore_line") {
      const lineId = String(body.line_id || "").trim();
      if (!lineId) return NextResponse.json({ error: "line_id is required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const lRes = await client.query(`SELECT * FROM bank_statement_lines WHERE id = $1 FOR UPDATE`, [lineId]);
        const line = lRes.rows[0];
        if (!line) return { status: 404 as const, body: { error: "Statement line not found." } };

        if (action === "ignore_line") {
          await client.query(
            `UPDATE bank_statement_lines SET match_status = 'Ignored', notes = $1, matched_by = $2, matched_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [String(body.notes || "Ignored by user"), auth.user.email, lineId]
          );
          return { status: 200 as const, body: { success: true } };
        }

        if (action === "unmatch_line") {
          if (line.match_status === "CreatedTx") {
            return {
              status: 409 as const,
              body: { error: "Cannot unmatch a bank-generated transaction directly without reversing it first (prevents duplicate posting). Use Reverse Created Tx." },
            };
          }
          await client.query(
            `UPDATE bank_statement_lines SET match_status = 'Unmatched', matched_tx_id = '', matched_record_type = '', matched_record_id = '', matched_at = NULL WHERE id = $1`,
            [lineId]
          );
        } else if (action === "reverse_created_tx") {
          if (line.match_status !== "CreatedTx" || !line.matched_tx_id) {
            return { status: 400 as const, body: { error: "Only CreatedTx lines can be reversed via this action." } };
          }
          const txRes = await client.query(`SELECT * FROM finance_transactions WHERE id = $1 FOR UPDATE`, [line.matched_tx_id]);
          const origTx = txRes.rows[0];
          if (origTx && (origTx.posting_status || "Posted") === "Posted") {
            const revDate = getCurrentBusinessDate();
            const revFy = getFYFromDate(revDate);
            await assertPeriodOpen(client, revFy, revDate);
            await client.query(`UPDATE finance_transactions SET posting_status = 'Reversed' WHERE id = $1`, [origTx.id]);
            const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
            const revTxId = `ftx_brsrev_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
            await client.query(
              `INSERT INTO finance_transactions (id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount, account_id, payment_mode, reference_no, source_type, source_record_id, posting_status, reversal_of_id, created_by)
               VALUES ($1,$2,$3::date,$4,$5,'Reversal',$6,$7,$8,$9,'Reversal',$10,'bank_reconciliation_reversal',$11,'Reversal',$12,$13)`,
              [
                revTxId,
                `TX-BRSREV-${String(seqRes.rows[0]?.n || Date.now()).padStart(6, "0")}`,
                revDate,
                revFy,
                origTx.tx_type,
                origTx.party,
                `Reversal of ${origTx.tx_no}`,
                -Math.abs(Number(origTx.amount)),
                origTx.account_id,
                origTx.reference_no || "",
                lineId,
                origTx.id,
                auth.user.email,
              ]
            );
            const origJe = await client.query(
              `SELECT id FROM journal_entries WHERE reference_type = 'bank_reconciliation' AND reference_id = $1 AND status = 'Posted' LIMIT 1`,
              [origTx.id]
            );
            if (origJe.rows.length > 0) {
              const jlRes = await client.query(`SELECT * FROM journal_lines WHERE journal_id = $1`, [origJe.rows[0].id]);
              await postBalancedVoucher(client, {
                companyId,
                entryDate: revDate,
                fyCode: revFy,
                voucherType: "Reversal",
                voucherPrefix: "BRSREV",
                referenceType: "bank_reconciliation_reversal",
                referenceId: revTxId,
                narration: `Reversal of bank statement entry ${origTx.tx_no}`,
                createdBy: auth.user.email,
                lines: jlRes.rows.map((l: any) => ({
                  accountId: l.account_id,
                  partyType: l.party_type || undefined,
                  partyId: l.party_id || undefined,
                  partyName: l.party_name || undefined,
                  debit: Number(l.credit || 0),
                  credit: Number(l.debit || 0),
                  lineNarration: `Reversal: ${l.line_narration || ""}`,
                })),
              });
            }
          }
          await client.query(
            `UPDATE bank_statement_lines SET match_status = 'Unmatched', matched_tx_id = '', matched_record_type = '', matched_record_id = '', matched_at = NULL WHERE id = $1`,
            [lineId]
          );
        }

        await client.query(
          `UPDATE bank_statements SET matched_count = (SELECT COUNT(*)::int FROM bank_statement_lines WHERE statement_id = $1 AND match_status IN ('Matched','CreatedTx')) WHERE id = $1`,
          [line.statement_id]
        );
        return { status: 200 as const, body: { success: true } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, `BANK_LINE_${action.toUpperCase()}`, { lineId }, { actorName: auth.user.name, module: "banking", recordRef: lineId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    return NextResponse.json({ error: "Unsupported banking action." }, { status: 400 });
  } catch (err: any) {
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Banking operation failed.");
    return NextResponse.json({ error: msg }, { status: msg.startsWith("PERIOD_LOCKED") ? 423 : 500 });
  }
}
