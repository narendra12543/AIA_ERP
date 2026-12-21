import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getFYDateRange, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import { IdempotencyConflictError, checkIdempotency, saveIdempotencyResult, withTransaction } from "@/lib/db-integrity";
import { fromPaise, normalizePartyDocRef, roundMoney, toPaise } from "@/lib/accounting-engine";

export const dynamic = "force-dynamic";

// Notification No. 02/2024-Central Tax (effective 1 Aug 2024) lowered inter-state B2CL threshold to ₹1,00,000.
const GST_B2CL_THRESHOLD_POST_AUG2024 = 100000;
const B2CL_LOWERING_DATE = "2024-08-01";

function canAccessGstRead(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "finance.accounts") ||
    hasPermission(user, "reports.view") ||
    hasPermission(user, "reports.confidential")
  );
}

function canManageGstImport(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "finance.accounts") ||
    hasPermission(user, "finance.reports")
  );
}

/**
 * Indian GST Section 49 / Rule 88A Cross-Utilization Set-Off Order:
 * 1. IGST Credit -> IGST liability first, then CGST, then SGST.
 * 2. CGST Credit -> CGST liability, then remaining IGST (never SGST).
 * 3. SGST Credit -> SGST liability, then remaining IGST (never CGST).
 * 4. Cess Credit -> Compensation Cess liability only.
 */
function computeGst3bOffset(
  out: { igst: number; cgst: number; sgst: number; cess: number },
  itc: { igst: number; cgst: number; sgst: number; cess: number }
) {
  let remOutI = Math.max(0, toPaise(out.igst));
  let remOutC = Math.max(0, toPaise(out.cgst));
  let remOutS = Math.max(0, toPaise(out.sgst));
  let remOutCess = Math.max(0, toPaise(out.cess));

  let remItcI = Math.max(0, toPaise(itc.igst));
  let remItcC = Math.max(0, toPaise(itc.cgst));
  let remItcS = Math.max(0, toPaise(itc.sgst));
  let remItcCess = Math.max(0, toPaise(itc.cess));

  const iOnI = Math.min(remOutI, remItcI); remOutI -= iOnI; remItcI -= iOnI;
  const iOnC = Math.min(remOutC, remItcI); remOutC -= iOnC; remItcI -= iOnC;
  const iOnS = Math.min(remOutS, remItcI); remOutS -= iOnS; remItcI -= iOnS;

  const cOnC = Math.min(remOutC, remItcC); remOutC -= cOnC; remItcC -= cOnC;
  const cOnI = Math.min(remOutI, remItcC); remOutI -= cOnI; remItcC -= cOnI;

  const sOnS = Math.min(remOutS, remItcS); remOutS -= sOnS; remItcS -= sOnS;
  const sOnI = Math.min(remOutI, remItcS); remOutI -= sOnI; remItcS -= sOnI;

  const cessOnCess = Math.min(remOutCess, remItcCess); remOutCess -= cessOnCess; remItcCess -= cessOnCess;

  return {
    taxPayable: { igst: out.igst, cgst: out.cgst, sgst: out.sgst, cess: out.cess },
    itcUtilized: {
      igstPaidViaIgst: fromPaise(iOnI),
      cgstPaidViaIgst: fromPaise(iOnC),
      sgstPaidViaIgst: fromPaise(iOnS),
      cgstPaidViaCgst: fromPaise(cOnC),
      igstPaidViaCgst: fromPaise(cOnI),
      sgstPaidViaSgst: fromPaise(sOnS),
      igstPaidViaSgst: fromPaise(sOnI),
      cessPaidViaCess: fromPaise(cessOnCess),
    },
    netCashPayable: {
      igst: fromPaise(remOutI),
      cgst: fromPaise(remOutC),
      sgst: fromPaise(remOutS),
      cess: fromPaise(remOutCess),
      total: fromPaise(remOutI + remOutC + remOutS + remOutCess),
    },
    closingItcBalance: {
      igst: fromPaise(remItcI),
      cgst: fromPaise(remItcC),
      sgst: fromPaise(remItcS),
      cess: fromPaise(remItcCess),
    },
  };
}

function resolvePeriodRange(params: URLSearchParams): { fy: string; startDate: string | null; endDate: string | null; label: string } {
  const fy = normalizeFYCode((params.get("fy") || "ALL").trim());
  const month = (params.get("month") || "").trim();
  const quarter = (params.get("quarter") || "").trim().toUpperCase();
  const fromDate = (params.get("fromDate") || "").trim();
  const toDate = (params.get("toDate") || "").trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    return { fy, startDate: fromDate, endDate: toDate, label: `${fromDate} to ${toDate}` };
  }
  if (/^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return { fy: getFYFromDate(`${month}-01`), startDate: `${month}-01`, endDate: `${month}-${String(lastDay).padStart(2, "0")}`, label: month };
  }
  if (fy !== "ALL" && /^Q[1-4]$/.test(quarter)) {
    const fyRange = getFYDateRange(fy);
    const startYear = Number(fyRange.startDate.slice(0, 4));
    const qMap: Record<string, [string, string]> = {
      Q1: [`${startYear}-04-01`, `${startYear}-06-30`],
      Q2: [`${startYear}-07-01`, `${startYear}-09-30`],
      Q3: [`${startYear}-10-01`, `${startYear}-12-31`],
      Q4: [`${startYear + 1}-01-01`, `${startYear + 1}-03-31`],
    };
    const [s, e] = qMap[quarter];
    return { fy, startDate: s, endDate: e, label: `${fy} ${quarter}` };
  }
  const fyRange = fy === "ALL" ? null : getFYDateRange(fy);
  return { fy, startDate: fyRange?.startDate || null, endDate: fyRange?.endDate || null, label: fy === "ALL" ? "Lifetime" : `FY ${fy}` };
}

function getB2clLimitForDate(dateVal: unknown): number {
  const iso = toIsoDate(dateVal as string | Date | null);
  if (iso && iso < B2CL_LOWERING_DATE) return 250000;
  return GST_B2CL_THRESHOLD_POST_AUG2024;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessGstRead(auth.user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const { searchParams } = req.nextUrl;
    const period = resolvePeriodRange(searchParams);
    const openingIgst = Math.max(0, roundMoney(searchParams.get("openingIgst") || 0));
    const openingCgst = Math.max(0, roundMoney(searchParams.get("openingCgst") || 0));
    const openingSgst = Math.max(0, roundMoney(searchParams.get("openingSgst") || 0));
    const openingCess = Math.max(0, roundMoney(searchParams.get("openingCess") || 0));

    const invWhere = ["status = 'Finalized'", "invoice_type <> 'Proforma Invoice'"];
    const invParams: any[] = [];
    if (period.startDate && period.endDate) {
      invParams.push(period.startDate, period.endDate);
      invWhere.push(`invoice_date >= $1::date AND invoice_date <= $2::date`);
    }

    const billWhere = ["COALESCE(status, 'Posted') <> 'Cancelled'"];
    const billParams: any[] = [];
    if (period.startDate && period.endDate) {
      billParams.push(period.startDate, period.endDate);
      billWhere.push(`(NULLIF(invoice_date, '')::date >= $1::date AND NULLIF(invoice_date, '')::date <= $2::date)`);
    }

    const boeWhere = ["COALESCE(is_estimate, false) = false"];
    const boeParams: any[] = [];
    if (period.startDate && period.endDate) {
      boeParams.push(period.startDate, period.endDate);
      boeWhere.push(`(boe_date IS NULL OR (boe_date >= $1::date AND boe_date <= $2::date))`);
    }

    const retWhere: string[] = [];
    const retParams: any[] = [];
    if (period.startDate && period.endDate) {
      retParams.push(period.startDate, period.endDate);
      retWhere.push(`(NULLIF(return_date, '')::date >= $1::date AND NULLIF(return_date, '')::date <= $2::date)`);
    }

    const g2bWhere: string[] = [];
    const g2bParams: any[] = [];
    if (period.fy !== "ALL") {
      g2bParams.push(period.fy);
      g2bWhere.push(`fy_code = $${g2bParams.length}`);
    }
    const monthParam = (searchParams.get("month") || "").trim();
    if (/^\d{4}-\d{2}$/.test(monthParam)) {
      g2bParams.push(monthParam);
      g2bWhere.push(`return_period = $${g2bParams.length}`);
    }

    const [invRes, pendInvRes, spRes, boeRes, g2bRes, retRes] = await Promise.all([
      query(`SELECT * FROM customer_invoices WHERE ${invWhere.join(" AND ")} ORDER BY invoice_date DESC`, invParams),
      query(`SELECT id, invoice_no, client_name, total_amount, reconciliation_reason FROM customer_invoices WHERE status = 'Pending Reconciliation'`, []),
      query(`SELECT * FROM supplier_invoices WHERE ${billWhere.join(" AND ")} ORDER BY invoice_date DESC`, billParams),
      query(`SELECT * FROM import_bills_of_entry WHERE ${boeWhere.join(" AND ")}`, boeParams),
      query(`SELECT * FROM gstr2b_records ${g2bWhere.length ? `WHERE ${g2bWhere.join(" AND ")}` : ""} ORDER BY invoice_date DESC NULLS LAST, created_at DESC`, g2bParams),
      query(`SELECT * FROM purchase_returns ${retWhere.length ? `WHERE ${retWhere.join(" AND ")}` : ""} ORDER BY return_date DESC`, retParams),
    ]);

    if (!invRes || !spRes || !boeRes || !g2bRes || !retRes) {
      return NextResponse.json({ error: "Database query failed while loading GST working summaries." }, { status: 500 });
    }

    const invoices = invRes.rows;
    const bills = spRes.rows;
    const boes = boeRes.rows;
    const returns = retRes.rows;
    const gstr2b = g2bRes.rows;

    const gstr1B2B = invoices.filter((r: any) => r.invoice_type === "Tax Invoice" && r.gst_registration_type !== "B2C");
    const gstr1B2CL = invoices.filter((r: any) => {
      if (r.invoice_type !== "Tax Invoice" || r.gst_registration_type !== "B2C") return false;
      return Number(r.igst_amount || 0) > 0 && Number(r.total_amount || 0) > getB2clLimitForDate(r.invoice_date);
    });
    const gstr1B2CS = invoices.filter((r: any) => {
      if (r.invoice_type !== "Tax Invoice" || r.gst_registration_type !== "B2C") return false;
      return !(Number(r.igst_amount || 0) > 0 && Number(r.total_amount || 0) > getB2clLimitForDate(r.invoice_date));
    });
    const gstr1CDNR = invoices.filter((r: any) => (r.invoice_type === "Credit Note" || r.invoice_type === "Debit Note") && r.gst_registration_type !== "B2C");
    const gstr1CDNUR = invoices.filter((r: any) => (r.invoice_type === "Credit Note" || r.invoice_type === "Debit Note") && r.gst_registration_type === "B2C");

    const hsnMap = new Map<string, { hsn_sac: string; qty: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number; total_tax: number }>();
    for (const inv of invoices) {
      const sign = inv.invoice_type === "Credit Note" ? -1 : 1;
      const isIntra = Number(inv.igst_amount || 0) === 0 && (Number(inv.cgst_amount || 0) > 0 || Number(inv.sgst_amount || 0) > 0);
      const items: any[] = Array.isArray(inv.hsn_summary) && inv.hsn_summary.length > 0
        ? inv.hsn_summary
        : Array.isArray(inv.items)
        ? inv.items
        : [];

      if (items.length === 0) {
        const prev = hsnMap.get("-") || { hsn_sac: "-", qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total_tax: 0 };
        prev.taxable = roundMoney(prev.taxable + sign * Number(inv.taxable_value || 0));
        prev.cgst = roundMoney(prev.cgst + sign * Number(inv.cgst_amount || 0));
        prev.sgst = roundMoney(prev.sgst + sign * Number(inv.sgst_amount || 0));
        prev.igst = roundMoney(prev.igst + sign * Number(inv.igst_amount || 0));
        prev.cess = roundMoney(prev.cess + sign * Number(inv.cess_amount || 0));
        prev.total_tax = roundMoney(prev.cgst + prev.sgst + prev.igst);
        hsnMap.set("-", prev);
      } else {
        for (const it of items) {
          const code = String(it.hsn_sac || it.hsn || "-").trim() || "-";
          const prev = hsnMap.get(code) || { hsn_sac: code, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total_tax: 0 };
          const qtyVal = Number(it.qty || 0);
          const lineTaxable = it.taxable_value !== undefined
            ? Number(it.taxable_value)
            : roundMoney(qtyVal * Number(it.rate ?? it.selling_price ?? 0));

          let lineTax = 0;
          if (it.tax_amount !== undefined) {
            lineTax = Number(it.tax_amount || 0);
          } else if (it.gst_rate !== undefined && it.gst_rate !== null) {
            lineTax = roundMoney((lineTaxable * Number(it.gst_rate)) / 100);
          } else if (items.length === 1) {
            lineTax = Number(inv.tax_amount || 0);
          }

          let lCgst = 0;
          let lSgst = 0;
          let lIgst = 0;
          if (it.cgst_amount !== undefined || it.sgst_amount !== undefined || it.igst_amount !== undefined) {
            lCgst = Number(it.cgst_amount || 0);
            lSgst = Number(it.sgst_amount || 0);
            lIgst = Number(it.igst_amount || 0);
          } else if (isIntra) {
            lCgst = roundMoney(lineTax / 2);
            lSgst = roundMoney(lineTax - lCgst);
          } else {
            lIgst = roundMoney(lineTax);
          }

          prev.qty = Number((prev.qty + sign * qtyVal).toFixed(3));
          prev.taxable = roundMoney(prev.taxable + sign * lineTaxable);
          prev.cgst = roundMoney(prev.cgst + sign * lCgst);
          prev.sgst = roundMoney(prev.sgst + sign * lSgst);
          prev.igst = roundMoney(prev.igst + sign * lIgst);
          prev.cess = roundMoney(prev.cess + sign * Number(it.cess_amount || 0));
          prev.total_tax = roundMoney(prev.cgst + prev.sgst + prev.igst);
          hsnMap.set(code, prev);
        }
      }
    }

    const outIgst = roundMoney(invoices.reduce((s: number, r: any) => s + (r.invoice_type === "Credit Note" ? -Number(r.igst_amount || 0) : Number(r.igst_amount || 0)), 0));
    const outCgst = roundMoney(invoices.reduce((s: number, r: any) => s + (r.invoice_type === "Credit Note" ? -Number(r.cgst_amount || 0) : Number(r.cgst_amount || 0)), 0));
    const outSgst = roundMoney(invoices.reduce((s: number, r: any) => s + (r.invoice_type === "Credit Note" ? -Number(r.sgst_amount || 0) : Number(r.sgst_amount || 0)), 0));
    const outCess = roundMoney(invoices.reduce((s: number, r: any) => s + (r.invoice_type === "Credit Note" ? -Number(r.cess_amount || 0) : Number(r.cess_amount || 0)), 0));

    const eligibleStatuses = new Set(["Verified Eligible", "Claimed", "Reconciled"]);
    const itcStatusBuckets: Record<string, number> = {
      Recorded: 0,
      "Pending Verification": 0,
      "Verified Eligible": 0,
      Claimed: 0,
      Reconciled: 0,
      Reversed: 0,
      Ineligible: 0,
    };
    for (const b of bills) {
      const st = String(b.itc_status || "Recorded");
      itcStatusBuckets[st] = roundMoney((itcStatusBuckets[st] || 0) + Number(b.tax_amount || 0));
    }
    for (const b of boes) {
      const st = String(b.itc_status || "Pending Verification");
      itcStatusBuckets[st] = roundMoney((itcStatusBuckets[st] || 0) + Number(b.import_igst_amount || 0));
    }

    const eligibleBills = bills.filter((b: any) => eligibleStatuses.has(String(b.itc_status || "")));
    const eligibleBoes = boes.filter((b: any) => eligibleStatuses.has(String(b.itc_status || "")));

    const itcImportIgst = roundMoney(
      eligibleBoes.reduce((s: number, b: any) => {
        const val = b.itc_eligible_amount !== undefined && b.itc_eligible_amount !== null ? Number(b.itc_eligible_amount) : 0;
        return s + Math.max(0, Math.min(Number(b.import_igst_amount || 0), val));
      }, 0)
    );
    let itcDomIgst = 0;
    let itcDomCgst = 0;
    let itcDomSgst = 0;
    let itcDomCess = 0;
    for (const b of eligibleBills) {
      const rawIgst = Number(b.igst_amount || 0);
      const rawCgst = Number(b.cgst_amount || 0);
      const rawSgst = Number(b.sgst_amount || 0);
      const rawSum = rawIgst + rawCgst + rawSgst;
      const eligCap = b.itc_eligible_amount !== undefined && b.itc_eligible_amount !== null ? Math.max(0, Number(b.itc_eligible_amount)) : rawSum;
      const ratio = rawSum > 0 ? Math.min(1, eligCap / rawSum) : 0;
      itcDomIgst = roundMoney(itcDomIgst + rawIgst * ratio);
      itcDomCgst = roundMoney(itcDomCgst + rawCgst * ratio);
      itcDomSgst = roundMoney(itcDomSgst + rawSgst * ratio);
      itcDomCess = roundMoney(itcDomCess + Number(b.cess_amount || 0) * ratio);
    }

    const itcReversedIgst = roundMoney(returns.filter((r: any) => r.note_type === "Debit Note").reduce((s: number, r: any) => s + Number(r.igst_amount || 0), 0));
    const itcReversedCgst = roundMoney(returns.filter((r: any) => r.note_type === "Debit Note").reduce((s: number, r: any) => s + Number(r.cgst_amount || 0), 0));
    const itcReversedSgst = roundMoney(returns.filter((r: any) => r.note_type === "Debit Note").reduce((s: number, r: any) => s + Number(r.sgst_amount || 0), 0));

    const netItcIgst = Math.max(0, roundMoney(openingIgst + itcImportIgst + itcDomIgst - itcReversedIgst));
    const netItcCgst = Math.max(0, roundMoney(openingCgst + itcDomCgst - itcReversedCgst));
    const netItcSgst = Math.max(0, roundMoney(openingSgst + itcDomSgst - itcReversedSgst));
    const netItcCess = Math.max(0, roundMoney(openingCess + itcDomCess));

    const rcmBills = bills.filter((b: any) => Boolean(b.is_reverse_charge));
    const rcmCashLiability = roundMoney(rcmBills.reduce((s: number, b: any) => s + Number(b.tax_amount || 0), 0));
    const rcmEligibleItc = roundMoney(
      rcmBills
        .filter((b: any) => eligibleStatuses.has(String(b.itc_status || "")))
        .reduce((s: number, b: any) => s + Number(b.itc_eligible_amount || 0), 0)
    );

    const gstr3bOffset = computeGst3bOffset(
      { igst: outIgst, cgst: outCgst, sgst: outSgst, cess: outCess },
      { igst: netItcIgst, cgst: netItcCgst, sgst: netItcSgst, cess: netItcCess }
    );

    const exceptions = [
      ...(pendInvRes?.rows || []).map((p: any) => ({
        type: "Historical Tax Invoice Pending",
        ref: p.invoice_no,
        party: p.client_name,
        amount: Number(p.total_amount || 0),
        reason: p.reconciliation_reason || "Missing statutory field",
      })),
      ...bills
        .filter((b: any) => ["Recorded", "Pending Verification"].includes(String(b.itc_status || "Recorded")) && Number(b.tax_amount || 0) > 0)
        .map((b: any) => ({
          type: "Purchase Bill ITC Pending Verification",
          ref: b.invoice_no,
          party: b.vendor_name,
          amount: Number(b.tax_amount || 0),
          reason: `ITC status is '${b.itc_status || "Recorded"}'; verify against GSTR-2B before claiming`,
        })),
      ...boes
        .filter((b: any) => String(b.itc_status || "Pending Verification") === "Pending Verification" && Number(b.import_igst_amount || 0) > 0)
        .map((b: any) => ({
          type: "Import IGST Pending ICEGATE/2B Verification",
          ref: b.boe_no,
          party: "Customs / Bill of Entry",
          amount: Number(b.import_igst_amount || 0),
          reason: "Import IGST paid on BOE awaiting ICEGATE/GSTR-2B verification",
        })),
    ];

    return NextResponse.json({
      fy: period.fy,
      periodLabel: period.label,
      workingStatementOnly: true,
      disclaimer: "Working GST statements prepared for Accounts / CA review. Does not connect to or auto-file on the Government GST Portal.",
      gstr1: {
        b2b: gstr1B2B,
        b2cl: gstr1B2CL,
        b2cs: gstr1B2CS,
        cdnr: gstr1CDNR,
        cdnur: gstr1CDNUR,
        hsnSummary: Array.from(hsnMap.values()),
      },
      gstr3b: {
        outwardTaxable: roundMoney(invoices.reduce((s: number, r: any) => s + (r.invoice_type === "Credit Note" ? -Number(r.taxable_value || 0) : Number(r.taxable_value || 0)), 0)),
        rcmCashLiability,
        rcmEligibleItc,
        rcmInwardTax: rcmCashLiability,
        openingItc: { igst: openingIgst, cgst: openingCgst, sgst: openingSgst, cess: openingCess },
        itcStatusBuckets,
        itcBreakdown: {
          importGoodsIgst: itcImportIgst,
          domesticIgst: itcDomIgst,
          domesticCgst: itcDomCgst,
          domesticSgst: itcDomSgst,
          domesticCess: itcDomCess,
          reversedIgst: itcReversedIgst,
          reversedCgst: itcReversedCgst,
          reversedSgst: itcReversedSgst,
        },
        offset: gstr3bOffset,
      },
      rcmRegister: rcmBills,
      noteRegister: [...gstr1CDNR, ...gstr1CDNUR, ...returns],
      gstr2b,
      exceptions,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to generate GST working report." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  if (!canManageGstImport(auth.user)) return NextResponse.json({ error: "Forbidden: Accounts/GST write permission required." }, { status: 403 });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  const action = String(body.action || "").trim();
  const idempotencyKey = String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

  if (action === "import_gstr2b") {
    const returnPeriod = String(body.return_period || "").trim();
    const companyId = String(body.company_id || "primary").trim() || "primary";
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!returnPeriod || rows.length === 0) {
      return NextResponse.json({ error: "return_period and non-empty GSTR-2B rows are required." }, { status: 400 });
    }
    const fileSha256 = crypto.createHash("sha256").update(JSON.stringify({ companyId, returnPeriod, rows })).digest("hex");

    try {
      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idempotencyKey, "gstr2b_import", auth.user.userId, { companyId, returnPeriod, fileSha256 });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        const dupFile = await client.query(
          `SELECT id FROM gstr2b_records WHERE company_id = $1 AND return_period = $2 AND file_sha256 = $3 LIMIT 1`,
          [companyId, returnPeriod, fileSha256]
        );
        if (dupFile.rows.length > 0) {
          return { status: 409 as const, body: { error: `GSTR-2B return period ${returnPeriod} with this identical data has already been imported.` } };
        }

        const [billsRes, boesRes] = await Promise.all([
          client.query(
            `SELECT id, vendor_gstin, invoice_no, fy_code, invoice_date, subtotal,
                    igst_amount, cgst_amount, sgst_amount, tax_amount, total_amount, itc_status
             FROM supplier_invoices
             WHERE COALESCE(status,'Posted') <> 'Cancelled'`,
            []
          ),
          client.query(
            `SELECT id, boe_no, boe_date, fy_code, importer_gstin, port_code, assessable_value,
                    import_igst_amount, itc_status
             FROM import_bills_of_entry
             WHERE COALESCE(is_estimate, false) = false`,
            []
          ),
        ]);
        const bills = billsRes.rows;
        const boes = boesRes.rows;

        let matchedCount = 0;
        let boeMatchedCount = 0;
        const failedRows: Array<{ index: number; invoice_no: string; reason: string }> = [];
        let inserted = 0;

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const docType = String(r.doc_type || (r.boe_no ? "BOE" : "Invoice")).trim();
          const gstin = String(r.supplier_gstin || "").trim().toUpperCase();
          const boeNo = String(r.boe_no || "").trim();
          const invNo = String(r.invoice_no || boeNo || "").trim();
          const normNo = normalizePartyDocRef(invNo);
          if (!invNo || !normNo) {
            failedRows.push({ index: i + 1, invoice_no: invNo, reason: "Missing Invoice/BOE number." });
            continue;
          }
          const invDate = r.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(r.invoice_date)) ? String(r.invoice_date) : null;
          const rawFy = String(body.fy_code || "").trim();
          const fyCode = rawFy && rawFy !== "ALL"
            ? normalizeFYCode(rawFy)
            : normalizeFYCode(invDate ? getFYFromDate(invDate) : getFYFromDate(`${returnPeriod}-01`));
          const taxable2b = roundMoney(r.taxable_value || 0);
          const igst2b = roundMoney(r.igst_amount || 0);
          const cgst2b = roundMoney(r.cgst_amount || 0);
          const sgst2b = roundMoney(r.sgst_amount || 0);
          const cess2b = roundMoney(r.cess_amount || 0);

          if (taxable2b < 0 || igst2b < 0 || cgst2b < 0 || sgst2b < 0 || cess2b < 0) {
            failedRows.push({ index: i + 1, invoice_no: invNo, reason: "Negative tax/taxable values are not valid in regular GSTR-2B row." });
            continue;
          }

          let matchStatus = "Missing in Books";
          let matchedBillId = "";
          let matchedBoeId = "";

          if (docType === "BOE" || boeNo) {
            const normBoe = normalizePartyDocRef(boeNo || invNo);
            const boeCand = boes.find((b: any) => normalizePartyDocRef(b.boe_no) === normBoe && (!b.fy_code || b.fy_code === fyCode));
            if (boeCand) {
              matchedBoeId = boeCand.id;
              const bookIgst = roundMoney(boeCand.import_igst_amount || 0);
              matchStatus = Math.abs(bookIgst - igst2b) <= 2 ? "BOE Matched" : "BOE Tax Mismatch";
              if (matchStatus === "BOE Matched") boeMatchedCount++;
            }
          } else {
            const candidate = bills.find(
              (b: any) =>
                String(b.vendor_gstin || "").trim().toUpperCase() === gstin &&
                normalizePartyDocRef(b.invoice_no) === normNo &&
                (!b.fy_code || b.fy_code === fyCode)
            );
            if (candidate) {
              matchedBillId = candidate.id;
              const bTaxable = roundMoney(candidate.subtotal ?? 0);
              const bIgst = roundMoney(candidate.igst_amount || 0);
              const bCgst = roundMoney(candidate.cgst_amount || 0);
              const bSgst = roundMoney(candidate.sgst_amount || 0);
              const componentMatch =
                Math.abs(bTaxable - taxable2b) <= 2 &&
                Math.abs(bIgst - igst2b) <= 2 &&
                Math.abs(bCgst - cgst2b) <= 2 &&
                Math.abs(bSgst - sgst2b) <= 2;
              matchStatus = componentMatch ? "Matched" : "Tax Mismatch";
              if (componentMatch) matchedCount++;
            }
          }

          const existingRow = await client.query(
            `SELECT id FROM gstr2b_records WHERE company_id = $1 AND return_period = $2 AND supplier_gstin = $3 AND invoice_no_norm = $4 AND doc_type = $5 LIMIT 1`,
            [companyId, returnPeriod, gstin, normNo, docType]
          );
          if (existingRow.rows.length > 0) {
            failedRows.push({ index: i + 1, invoice_no: invNo, reason: "Duplicate record in return period" });
            continue;
          }

          await client.query(
            `INSERT INTO gstr2b_records (
               id, company_id, return_period, fy_code, doc_type, supplier_gstin, supplier_name, invoice_no, invoice_no_norm,
               boe_no, invoice_date, taxable_value, igst_amount, cgst_amount, sgst_amount, cess_amount,
               itc_availability, match_status, matched_bill_id, matched_boe_id, file_sha256, created_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
            [
              `g2b_${Date.now()}_${i}_${crypto.randomBytes(2).toString("hex")}`,
              companyId,
              returnPeriod,
              fyCode,
              docType,
              gstin,
              String(r.supplier_name || ""),
              invNo,
              normNo,
              boeNo,
              invDate,
              taxable2b,
              igst2b,
              cgst2b,
              sgst2b,
              cess2b,
              String(r.itc_availability || "Yes"),
              matchStatus,
              matchedBillId,
              matchedBoeId,
              fileSha256,
              auth.user.email,
            ]
          );
          inserted++;
        }

        const respBody = {
          success: true,
          imported: inserted,
          matchedCount,
          boeMatchedCount,
          failedCount: failedRows.length,
          failedRows,
          note: "Matched GSTR-2B rows require explicit Accounts/CA review before changing ITC status to Verified Eligible or Claimed.",
        };
        await saveIdempotencyResult(client, {
          key: idempotencyKey,
          scope: "gstr2b_import",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: respBody,
        });
        return { status: 200 as const, body: respBody, replayed: false };
      });

      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      if (!out.replayed) {
        await logAudit(auth.user.userId, "GSTR2B_IMPORTED", { returnPeriod, ...out.body }, { actorName: auth.user.name, module: "gst", recordRef: returnPeriod, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body);
    } catch (err: any) {
      if (err instanceof IdempotencyConflictError) {
        return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
      }
      return NextResponse.json({ error: err?.message || "GSTR-2B import failed." }, { status: 500 });
    }
  }

  return NextResponse.json({ error: "Unsupported GST action." }, { status: 400 });
}
