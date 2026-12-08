import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import {
  formatCompanyNumberPrefixes,
  getFallbackDefaultCompany,
  isProfilePermittedForUser,
} from "@/lib/company-profiles";
import {
  companyProfilesTableExists,
  getCompanyProfileByIdServer,
  getDefaultCompanyProfileServer,
} from "@/lib/company-profiles-server";
import {
  getCurrentBusinessDate,
  getCurrentFY,
  getFYFromDate,
  normalizeFYCode,
  toShortFY,
} from "@/lib/financial-year";

export const dynamic = "force-dynamic";

// GET /api/company/next-number?companyId=...&date=...
// Read-only preview of next formatted document numbers for the selected company profile without consuming counters.
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const companyId = searchParams.get("companyId") || "primary";
  const dateStr = searchParams.get("date") || getCurrentBusinessDate();
  const rawFy = getFYFromDate(dateStr);
  const fyFull = normalizeFYCode(rawFy) === "ALL" ? getCurrentFY() : normalizeFYCode(rawFy);
  const poYear = String((dateStr || "").slice(0, 4) || new Date().getFullYear());
  const canManage =
    normalizeRole(auth.user.role) === "Admin" || hasPermission(auth.user, "company.manage");

  if (!isDbConfigured()) {
    const comp = getFallbackDefaultCompany();
    const p = formatCompanyNumberPrefixes(comp, fyFull);
    return NextResponse.json({
      companyId: comp.id,
      fyCode: fyFull,
      quotation_no: `${p.quotationPrefix}101`,
      pi_number: `${p.piPrefix}01`,
      tax_invoice_number: `${p.tiPrefix}001`,
      po_number: `${p.poPrefix}001`,
    });
  }

  await initDb();
  const requested = searchParams.get("companyId")
    ? await getCompanyProfileByIdServer(companyId)
    : await getDefaultCompanyProfileServer();

  if (!requested) {
    return NextResponse.json({ error: "Company profile not found." }, { status: 404 });
  }

  if (!canManage && !isProfilePermittedForUser(requested, auth.user.role)) {
    return NextResponse.json(
      { error: "Forbidden: You are not permitted to access this company profile.", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  const comp = requested;
  const p = formatCompanyNumberPrefixes(comp, fyFull);

  let qSeq = comp.id === "primary" ? 100 : 0;
  let piSeq = 0;
  let tiSeq = 0;
  let poSeq = 0;

  try {
    const qRes = await query(`SELECT quotation_no FROM quotes WHERE quotation_no LIKE $1`, [`${p.quotationPrefix}%`]);
    for (const r of qRes?.rows || []) {
      let clean = String(r.quotation_no || "").slice(p.quotationPrefix.length);
      if (clean.includes("-R")) clean = clean.slice(0, clean.indexOf("-R"));
      const n = parseInt(clean, 10);
      if (!isNaN(n) && n > qSeq) qSeq = n;
    }

    if (comp.id === "primary") {
      const legacyCnt = await query(
        `SELECT MAX(last_seq)::int AS last_seq FROM quotation_counters WHERE fy_code = ANY($1::text[])`,
        [[fyFull, toShortFY(fyFull)]]
      );
      const legSeq = Number(legacyCnt?.rows[0]?.last_seq || 0);
      if (legSeq > qSeq) qSeq = legSeq;
    }

    const piRes = await query(`SELECT pi_number FROM quotes WHERE pi_number LIKE $1`, [`${p.piPrefix}%`]);
    for (const r of piRes?.rows || []) {
      const n = parseInt(String(r.pi_number || "").slice(p.piPrefix.length), 10);
      if (!isNaN(n) && n > piSeq) piSeq = n;
    }

    const normGstin = String(comp.gstin || "").trim().toUpperCase();
    const sharedByGstin = comp.ti_gstin_shared_series !== false && normGstin.length > 0;
    const tiRes = sharedByGstin
      ? await query(
          `SELECT tax_invoice_number FROM quotes WHERE tax_invoice_number LIKE $1 AND (UPPER(COALESCE(company_snapshot->>'gstin', '')) = $2 OR (company_snapshot IS NULL AND issuing_company_id IS NULL AND $3 = 'primary'))`,
          [`${fyFull}-%`, normGstin, comp.id]
        )
      : await query(`SELECT tax_invoice_number FROM quotes WHERE tax_invoice_number LIKE $1`, [`${p.tiPrefix}%`]);
    for (const r of tiRes?.rows || []) {
      const m = String(r.tax_invoice_number || "").match(/(\d+)$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > tiSeq) tiSeq = n;
      }
    }

    const poRes = await query(`SELECT po_number FROM purchase_orders WHERE po_number LIKE $1`, [`${p.poPrefix}%`]);
    for (const r of poRes?.rows || []) {
      const n = parseInt(String(r.po_number || "").slice(p.poPrefix.length), 10);
      if (!isNaN(n) && n > poSeq) poSeq = n;
    }

    if (await companyProfilesTableExists()) {
      const cntRes = await query(
        `SELECT counter_key, last_seq FROM company_document_counters WHERE counter_key = ANY($1::text[])`,
        [
          [
            `quote:${comp.id}:${fyFull}`,
            `pi:${comp.id}:${fyFull}`,
            sharedByGstin ? `ti_gstin:${normGstin}:${fyFull}` : `ti_co:${comp.id}:${fyFull}`,
            `po:${comp.id}:${poYear}`,
          ],
        ]
      );
      for (const r of cntRes?.rows || []) {
        const key = String(r.counter_key || "");
        const seq = Number(r.last_seq || 0);
        if (key.startsWith("quote:") && seq > qSeq) qSeq = seq;
        if (key.startsWith("pi:") && seq > piSeq) piSeq = seq;
        if (key.startsWith("ti_") && seq > tiSeq) tiSeq = seq;
        if (key.startsWith("po:") && seq > poSeq) poSeq = seq;
      }
    }
  } catch {}

  const piPad = comp.pi_prefix === "Sale_Order_" ? 2 : 3;

  return NextResponse.json({
    companyId: comp.id,
    fyCode: fyFull,
    quotation_no: `${p.quotationPrefix}${String(qSeq + 1).padStart(3, "0")}`,
    pi_number: `${p.piPrefix}${String(piSeq + 1).padStart(piPad, "0")}`,
    tax_invoice_number: `${p.tiPrefix}${String(tiSeq + 1).padStart(3, "0")}`,
    po_number: `${p.poPrefix}${String(poSeq + 1).padStart(3, "0")}`,
  });
}
