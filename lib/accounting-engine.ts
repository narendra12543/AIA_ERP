import crypto from "crypto";
import type { PoolClient } from "pg";
import { query } from "./db";
import { DEFAULT_WORKSPACE_ID } from "./workspace";
import { allocateEntityNumber } from "./erp-core";
import { GSTIN_REGEX } from "./company-profiles";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode, toIsoDate } from "./financial-year";

type QueryRunner = Pick<PoolClient, "query">;

export function toPaise(amount: unknown): number {
  const n = Number(amount ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromPaise(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function roundMoney(amount: unknown): number {
  return fromPaise(toPaise(amount));
}

/**
 * Allocates a total INR amount proportionally across weights using largest-remainder
 * paise distribution so Sum(allocated) === totalAmount with zero rounding drift.
 */
export function allocateProportionallyPaise(totalAmount: number, weights: number[]): number[] {
  const totalP = toPaise(totalAmount);
  if (weights.length === 0) return [];
  if (totalP === 0) return weights.map(() => 0);

  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const weightSum = safeWeights.reduce((s, w) => s + w, 0);
  if (weightSum <= 0) {
    const equalBase = Math.trunc(totalP / weights.length);
    let rem = totalP - equalBase * weights.length;
    return weights.map(() => {
      const extra = rem > 0 ? 1 : rem < 0 ? -1 : 0;
      rem -= extra;
      return fromPaise(equalBase + extra);
    });
  }

  const exact = safeWeights.map((w) => (totalP * w) / weightSum);
  const floors = exact.map((e) => Math.trunc(e));
  let remainder = totalP - floors.reduce((s, f) => s + f, 0);
  const order = exact
    .map((e, idx) => ({ idx, frac: Math.abs(e - floors[idx]) }))
    .sort((a, b) => b.frac - a.frac);

  const sign = remainder >= 0 ? 1 : -1;
  let steps = Math.abs(remainder);
  for (let i = 0; i < order.length && steps > 0; i++) {
    floors[order[i].idx] += sign;
    steps--;
  }
  return floors.map(fromPaise);
}

/**
 * Verifies neither the financial year nor the target calendar month is locked
 * before posting, reversing, or altering accounting entries.
 */
export async function assertPeriodOpen(
  runner: QueryRunner | null,
  fyInput?: string | null,
  dateStr?: string | null
): Promise<void> {
  const dateIso = toIsoDate(dateStr);
  const rawFy = fyInput || (dateIso ? getFYFromDate(dateIso) : "");
  const fyNorm = normalizeFYCode(rawFy);

  const exec = runner
    ? (sql: string, p: any[]) => runner.query(sql, p)
    : (sql: string, p: any[]) => query(sql, p);

  if (fyNorm && fyNorm !== "ALL") {
    const res = await exec(
      `SELECT is_locked, notes FROM finance_period_locks WHERE fy_code = $1 LIMIT 1`,
      [fyNorm]
    ).catch(() => null);
    const row = res?.rows?.[0];
    if (row?.is_locked) {
      throw new Error(`PERIOD_LOCKED: Financial Year ${fyNorm} is locked for posting/changes.${row.notes ? ` (${row.notes})` : ""}`);
    }
  }

  if (dateIso) {
    const monthCode = dateIso.slice(0, 7);
    const mRes = await exec(
      `SELECT period_key, is_locked, notes FROM finance_monthly_closes WHERE month_code = $1 AND is_locked = true LIMIT 1`,
      [monthCode]
    ).catch(() => null);
    const mRow = mRes?.rows?.[0];
    if (mRow?.is_locked) {
      throw new Error(`PERIOD_LOCKED: Accounting month ${monthCode} (${mRow.period_key}) is closed and locked.${mRow.notes ? ` (${mRow.notes})` : ""}`);
    }
  }
}

/**
 * Resolves the Chart of Accounts ID linked to a Cash/Bank payment account,
 * defaulting safely to Cash in Hand (`coa_1000`) or Bank Accounts (`coa_1010`).
 */
export async function resolveAccountCoaId(
  runner: QueryRunner | null,
  accountId?: string | null
): Promise<string> {
  const aid = String(accountId || "acc_bank_main").trim() || "acc_bank_main";
  const exec = runner
    ? (sql: string, p: any[]) => runner.query(sql, p)
    : (sql: string, p: any[]) => query(sql, p);
  const res = await exec(
    `SELECT account_type, coa_account_id FROM finance_accounts WHERE id = $1 LIMIT 1`,
    [aid]
  ).catch(() => null);
  const row = res?.rows?.[0];
  if (row?.coa_account_id && String(row.coa_account_id).trim()) {
    return String(row.coa_account_id).trim();
  }
  if (String(row?.account_type || "").toLowerCase() === "cash" || aid.toLowerCase().includes("cash")) {
    return "coa_1000";
  }
  return "coa_1010";
}

export function normalizePartyDocRef(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function sanitizeCsvExcelCell(value: unknown): string {
  const str = String(value ?? "");
  if (!str) return "";
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export interface BalancedLineInput {
  accountId: string;
  debit?: number;
  credit?: number;
  partyType?: string;
  partyId?: string;
  partyName?: string;
  lineNarration?: string;
}

export async function isDoubleEntryActive(runner: QueryRunner | null): Promise<boolean> {
  const exec = runner
    ? (sql: string, p: any[]) => runner.query(sql, p)
    : (sql: string, p: any[]) => query(sql, p);
  const res = await exec(
    `SELECT double_entry_enabled FROM accounting_activation_state WHERE id = 'default' LIMIT 1`,
    []
  ).catch(() => null);
  return Boolean(res?.rows?.[0]?.double_entry_enabled);
}

/**
 * Posts an idempotent, paise-balanced double-entry journal inside an active DB transaction.
 * Automatically activates only when `double_entry_enabled = true` OR `force = true`.
 * Drops zero lines safely and skips silently if an identical `(referenceType, referenceId)` posted voucher already exists.
 */
export async function postBalancedVoucher(
  client: PoolClient,
  params: {
    companyId?: string;
    entryDate: string;
    fyCode?: string;
    voucherType: string;
    voucherPrefix?: string;
    referenceType: string;
    referenceId: string;
    narration: string;
    createdBy: string;
    idempotencyKey?: string | null;
    lines: BalancedLineInput[];
    force?: boolean;
  }
): Promise<{ posted: boolean; skipped?: string; journalId?: string; voucherNo?: string }> {
  const active = params.force || (await isDoubleEntryActive(client));
  if (!active) {
    return { posted: false, skipped: "DOUBLE_ENTRY_DISABLED" };
  }

  const nonZeroLines = params.lines
    .map((l) => ({
      ...l,
      debitP: Math.max(0, toPaise(l.debit)),
      creditP: Math.max(0, toPaise(l.credit)),
    }))
    .filter((l) => l.debitP > 0 || l.creditP > 0);

  if (nonZeroLines.length === 0) {
    return { posted: false, skipped: "EMPTY_LINES" };
  }

  let totalDebitP = 0;
  let totalCreditP = 0;
  for (const l of nonZeroLines) {
    if (!l.accountId || (l.debitP > 0 && l.creditP > 0)) {
      throw new Error(`Invalid ledger line for account ${l.accountId || "missing"}: cannot carry both debit and credit.`);
    }
    totalDebitP += l.debitP;
    totalCreditP += l.creditP;
  }
  if (totalDebitP !== totalCreditP || totalDebitP <= 0) {
    throw new Error(
      `Unbalanced accounting voucher (${params.referenceType}:${params.referenceId}): Debit ₹${fromPaise(totalDebitP)} != Credit ₹${fromPaise(totalCreditP)}.`
    );
  }

  // Idempotency guard by reference pair
  if (params.referenceType && params.referenceId) {
    const existing = await client.query(
      `SELECT id, voucher_no FROM journal_entries WHERE reference_type = $1 AND reference_id = $2 AND status = 'Posted' LIMIT 1`,
      [params.referenceType, params.referenceId]
    );
    if (existing.rows.length > 0) {
      return {
        posted: false,
        skipped: "ALREADY_POSTED",
        journalId: existing.rows[0].id,
        voucherNo: existing.rows[0].voucher_no,
      };
    }
  }

  // Verify every referenced CoA account exists
  const accountIds = Array.from(new Set(nonZeroLines.map((l) => l.accountId)));
  const coaCheck = await client.query(
    `SELECT id FROM chart_of_accounts WHERE id = ANY($1::text[]) AND is_active = true`,
    [accountIds]
  );
  const foundSet = new Set(coaCheck.rows.map((r: any) => String(r.id)));
  for (const acc of accountIds) {
    if (!foundSet.has(acc)) {
      throw new Error(`System ledger account "${acc}" is missing or inactive in Chart of Accounts.`);
    }
  }

  const companyId = params.companyId || "primary";
  const entryDateIso = toIsoDate(params.entryDate) || getCurrentBusinessDate();
  const fyCode = normalizeFYCode(params.fyCode || getFYFromDate(entryDateIso));
  const { number: voucherNo } = await allocateEntityNumber(client, {
    companyId,
    entityType: `journal_${String(params.voucherPrefix || "JV").toLowerCase()}`,
    prefix: params.voucherPrefix || "JV",
    dateStr: entryDateIso,
  });

  const jId = `je_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const totalAmt = fromPaise(totalDebitP);

  await client.query(
    `INSERT INTO journal_entries (
       id, workspace_id, company_id, voucher_no, entry_date, accounting_date, fy_code,
       voucher_type, reference_type, reference_id, narration, total_debit, total_credit,
       status, idempotency_key, created_by
     ) VALUES ($1,$2,$3,$4,$5::text,$5::date,$6,$7,$8,$9,$10,$11::numeric,$11::numeric,'Posted',$12,$13)`,
    [
      jId,
      DEFAULT_WORKSPACE_ID,
      companyId,
      voucherNo,
      entryDateIso,
      fyCode === "ALL" ? getFYFromDate(entryDateIso) : fyCode,
      params.voucherType,
      params.referenceType,
      params.referenceId,
      params.narration,
      totalAmt,
      params.idempotencyKey || null,
      params.createdBy,
    ]
  );

  for (const l of nonZeroLines) {
    await client.query(
      `INSERT INTO journal_lines (
         id, journal_id, account_id, party_type, party_id, party_name, debit, credit, line_narration
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        `jl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        jId,
        l.accountId,
        l.partyType || "",
        l.partyId || "",
        l.partyName || "",
        fromPaise(l.debitP),
        fromPaise(l.creditP),
        l.lineNarration || "",
      ]
    );
  }

  return { posted: true, journalId: jId, voucherNo };
}

export function validateGstinStrict(raw: string): { valid: boolean; normalized: string; error?: string } {
  const norm = String(raw || "").trim().toUpperCase();
  if (!norm) return { valid: true, normalized: "" };
  if (!GSTIN_REGEX.test(norm)) {
    return {
      valid: false,
      normalized: norm,
      error: `Invalid GSTIN format "${norm}". Expected 15-character Indian GSTIN (e.g. 27AABCA1234B1Z5).`,
    };
  }
  return { valid: true, normalized: norm };
}

export function buildSalesInvoiceVoucherLines(params: {
  invoiceType: string;
  clientId?: string | null;
  clientName: string;
  taxableValue: number;
  taxAmount: number;
  totalAmount: number;
  roundOff: number;
}): BalancedLineInput[] {
  const isCreditNote = params.invoiceType === "Credit Note";
  const party = { partyType: "Customer", partyId: params.clientId || "", partyName: params.clientName };
  const taxableAdj = roundMoney(params.taxableValue + params.roundOff);

  if (isCreditNote) {
    return [
      { accountId: "coa_4100", debit: taxableAdj, lineNarration: `Credit Note sales reversal - ${params.clientName}` },
      { accountId: "coa_2100", debit: params.taxAmount, lineNarration: `Credit Note Output GST adjustment` },
      { accountId: "coa_1100", credit: params.totalAmount, ...party, lineNarration: `Receivable reduction` },
    ];
  }

  return [
    { accountId: "coa_1100", debit: params.totalAmount, ...party, lineNarration: `${params.invoiceType} receivable - ${params.clientName}` },
    { accountId: "coa_4000", credit: taxableAdj, lineNarration: `Sales revenue (${params.invoiceType})` },
    { accountId: "coa_2100", credit: params.taxAmount, lineNarration: `Output GST liability` },
  ];
}

export function buildSupplierBillVoucherLines(params: {
  classification?: string;
  vendorId?: string | null;
  vendorName: string;
  subtotal: number;
  eligibleItc: number;
  ineligibleOrNonGstTax: number;
  totalAmount: number;
  tdsAmount?: number;
  isDebitNote?: boolean;
}): BalancedLineInput[] {
  const party = { partyType: "Vendor", partyId: params.vendorId || "", partyName: params.vendorName };
  const tds = roundMoney(params.tdsAmount || 0);
  const netPayable = roundMoney(params.totalAmount - tds);
  const costAccount =
    params.classification === "Inventory"
      ? "coa_1200"
      : params.classification === "Fixed Asset"
      ? "coa_1400"
      : params.classification === "Direct Project"
      ? "coa_5000"
      : "coa_5100";
  const purchaseBasePlusIneligible = roundMoney(params.subtotal + params.ineligibleOrNonGstTax);

  if (params.isDebitNote) {
    return [
      { accountId: "coa_2000", debit: netPayable, ...party, lineNarration: `Debit Note against ${params.vendorName}` },
      ...(tds > 0 ? [{ accountId: "coa_2300", debit: tds, lineNarration: `TDS reversal` }] : []),
      { accountId: costAccount, credit: purchaseBasePlusIneligible, lineNarration: `Purchase return / adjustment` },
      { accountId: "coa_2110", credit: params.eligibleItc, lineNarration: `ITC reversal on Debit Note` },
    ];
  }

  return [
    { accountId: costAccount, debit: purchaseBasePlusIneligible, lineNarration: `Supplier bill cost - ${params.vendorName}` },
    { accountId: "coa_2110", debit: params.eligibleItc, lineNarration: `Input GST credit recorded` },
    { accountId: "coa_2000", credit: netPayable, ...party, lineNarration: `Supplier payable - ${params.vendorName}` },
    ...(tds > 0 ? [{ accountId: "coa_2300", credit: tds, lineNarration: `TDS payable on supplier bill` }] : []),
  ];
}
