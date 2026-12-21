import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber, assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import {
  IdempotencyConflictError,
  TxHttpError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode } from "@/lib/financial-year";
import {
  allocateProportionallyPaise,
  assertPeriodOpen,
  fromPaise,
  postBalancedVoucher,
  roundMoney,
  toPaise,
} from "@/lib/accounting-engine";

export const dynamic = "force-dynamic";

const ALLOWED_CURRENCIES = new Set([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CNY",
  "RMB",
  "AED",
  "SGD",
  "CHF",
  "AUD",
  "CAD",
  "HKD",
  "KRW",
  "SEK",
  "NOK",
  "DKK",
  "INR",
]);

function normalizeCurrency(raw: unknown): string {
  const c = String(raw || "").trim().toUpperCase();
  return c;
}

function validateCurrency(currency: string): boolean {
  return /^[A-Z]{3}$/.test(currency) && ALLOWED_CURRENCIES.has(currency);
}

function getIdemKey(req: NextRequest, body: any): string {
  const k = String(req.headers.get("x-idempotency-key") || body?.idempotency_key || "").trim();
  return k.slice(0, 128);
}

function canViewImports(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "purchase_order.view_all") ||
    hasPermission(user, "purchase_order.create") ||
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "finance.payments") ||
    hasPermission(user, "finance.accounts")
  );
}

function canManageImports(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "purchase_order.create") ||
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "finance.payments")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewImports(auth.user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const shipmentId = (req.nextUrl.searchParams.get("shipmentId") || "").trim();
    const fy = normalizeFYCode((req.nextUrl.searchParams.get("fy") || "ALL").trim());
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

    const buildFilter = (alias: string, hasFy: boolean) => {
      const w: string[] = [];
      const p: any[] = [];
      if (permittedCompanies) {
        p.push(permittedCompanies);
        w.push(`${alias}.company_id = ANY($${p.length}::text[])`);
      }
      if (shipmentId && alias !== "s") {
        p.push(shipmentId);
        w.push(`${alias}.shipment_id = $${p.length}`);
      } else if (shipmentId && alias === "s") {
        p.push(shipmentId);
        w.push(`s.id = $${p.length}`);
      }
      if (hasFy && fy && fy !== "ALL") {
        p.push(fy);
        w.push(`${alias}.fy_code = $${p.length}`);
      }
      return { sql: w.length ? `WHERE ${w.join(" AND ")}` : "", params: p };
    };

    const fShip = buildFilter("s", true);
    const fCi = buildFilter("ci", !shipmentId);
    const fBoe = buildFilter("boe", !shipmentId);
    const fChg = buildFilter("chg", false);
    const fLc = buildFilter("lc", false);
    const fPay = buildFilter("ip", !shipmentId);

    const [shipRes, ciRes, boeRes, chgRes, lcRes, payRes, poRes] = await Promise.all([
      query(`SELECT s.* FROM import_shipments s ${fShip.sql} ORDER BY s.created_at DESC LIMIT 150`, fShip.params),
      query(`SELECT ci.* FROM import_commercial_invoices ci ${fCi.sql} ORDER BY ci.invoice_date DESC, ci.created_at DESC LIMIT 200`, fCi.params),
      query(`SELECT boe.* FROM import_bills_of_entry boe ${fBoe.sql} ORDER BY boe.boe_date DESC NULLS LAST, boe.created_at DESC LIMIT 200`, fBoe.params),
      query(`SELECT chg.* FROM import_charges chg ${fChg.sql} ORDER BY chg.created_at DESC LIMIT 250`, fChg.params),
      query(`SELECT lc.* FROM import_landed_costs lc ${fLc.sql} ORDER BY lc.created_at DESC LIMIT 300`, fLc.params),
      query(
        `SELECT ip.*, fa.name AS account_name
         FROM import_payments ip
         LEFT JOIN finance_accounts fa ON fa.id = ip.account_id
         ${fPay.sql}
         ORDER BY ip.payment_date DESC, ip.created_at DESC LIMIT 200`,
        fPay.params
      ),
      query(
        `SELECT id, po_number, po_date, vendor_id, vendor_name, total, COALESCE(po_type, 'Domestic') AS po_type,
                COALESCE(currency, 'INR') AS currency, COALESCE(exchange_rate, 1) AS exchange_rate,
                approval_status, finance_order_id, data
         FROM purchase_orders
         WHERE approval_status = 'Approved'
         ORDER BY po_date DESC LIMIT 200`,
        []
      ),
    ]);

    return NextResponse.json({
      shipments: shipRes?.rows || [],
      commercialInvoices: ciRes?.rows || [],
      billsOfEntry: boeRes?.rows || [],
      charges: chgRes?.rows || [],
      landedCosts: lcRes?.rows || [],
      payments: payRes?.rows || [],
      approvedPos: poRes?.rows || [],
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load import records." }, { status: 500 });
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
  if (!canManageImports(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Import management permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const companyId = String(body.companyId || body.company_id || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) return NextResponse.json({ error: compCheck.error }, { status: 403 });
  const idemKey = getIdemKey(req, body);

  try {
    if (action === "create_shipment") {
      const vendorName = String(body.vendor_name || "").trim();
      if (!vendorName) return NextResponse.json({ error: "Overseas supplier name is required." }, { status: 400 });
      const shipmentDate = body.shipment_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.shipment_date))
        ? String(body.shipment_date)
        : getCurrentBusinessDate();
      const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(shipmentDate)));

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:create_shipment", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        await assertPeriodOpen(client, fyCode, shipmentDate);
        const { number: shipmentNo } = await allocateEntityNumber(client, {
          companyId,
          entityType: "import_shipment",
          prefix: "IMP",
          dateStr: shipmentDate,
        });
        const id = `iship_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const res = await client.query(
          `INSERT INTO import_shipments (
             id, workspace_id, company_id, shipment_no, fy_code, vendor_id, vendor_name, country_of_origin,
             shipment_date, expected_arrival_date, actual_arrival_date, transport_mode, port_code, port_name,
             bl_awb_no, packing_list_no, coo_no, insurance_policy_no, customs_status, linked_po_ids,
             finance_order_id, documents, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,$22::jsonb,$23,$24)
           RETURNING *`,
          [
            id,
            DEFAULT_WORKSPACE_ID,
            companyId,
            shipmentNo,
            fyCode,
            body.vendor_id || null,
            vendorName,
            String(body.country_of_origin || ""),
            shipmentDate,
            body.expected_arrival_date || null,
            body.actual_arrival_date || null,
            String(body.transport_mode || "Sea"),
            String(body.port_code || "").toUpperCase(),
            String(body.port_name || ""),
            String(body.bl_awb_no || ""),
            String(body.packing_list_no || ""),
            String(body.coo_no || ""),
            String(body.insurance_policy_no || ""),
            String(body.customs_status || "In Transit"),
            JSON.stringify(Array.isArray(body.linked_po_ids) ? body.linked_po_ids : []),
            body.finance_order_id || null,
            JSON.stringify(Array.isArray(body.documents) ? body.documents : []),
            String(body.notes || ""),
            auth.user.email,
          ]
        );
        const resultBody = { success: true, shipment: res.rows[0] };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:create_shipment",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });
      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_SHIPMENT_CREATED", { id: out.body.shipment.id, shipmentNo: out.body.shipment.shipment_no, vendorName }, { actorName: auth.user.name, module: "imports", recordRef: out.body.shipment.shipment_no, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "create_commercial_invoice") {
      const shipmentId = String(body.shipment_id || "").trim();
      const invoiceNo = String(body.invoice_no || "").trim();
      const currency = normalizeCurrency(body.currency);
      const foreignAmount = roundMoney(body.foreign_amount ?? 0);
      const rawFx = body.accounting_fx_rate;
      const fxRate = currency === "INR" && (rawFx === undefined || rawFx === null || rawFx === "")
        ? 1
        : Number(rawFx);

      if (!shipmentId || !invoiceNo) {
        return NextResponse.json({ error: "Shipment and Commercial Invoice number are required." }, { status: 400 });
      }
      if (!validateCurrency(currency)) {
        return NextResponse.json({ error: `Unsupported or invalid currency code '${currency || ""}'.` }, { status: 400 });
      }
      if (!Number.isFinite(foreignAmount) || foreignAmount <= 0) {
        return NextResponse.json({ error: "Commercial invoice foreign amount must be greater than zero." }, { status: 400 });
      }
      if (!Number.isFinite(fxRate) || fxRate <= 0) {
        return NextResponse.json({ error: "Explicit positive accounting FX rate is required for import currency conversion." }, { status: 400 });
      }

      const invoiceDate = body.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date))
        ? String(body.invoice_date)
        : getCurrentBusinessDate();
      const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(invoiceDate)));
      const inrValue = roundMoney(foreignAmount * fxRate);
      const items = Array.isArray(body.items) ? body.items : [];

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:create_ci", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        await assertPeriodOpen(client, fyCode, invoiceDate);
        const shipRes = await client.query(`SELECT * FROM import_shipments WHERE id = $1 FOR UPDATE`, [shipmentId]);
        const ship = shipRes.rows[0];
        if (!ship) return { status: 404 as const, body: { error: "Import shipment not found." }, replayed: false };
        if (ship.company_id !== companyId) {
          return { status: 403 as const, body: { error: "Shipment belongs to a different company profile." }, replayed: false };
        }

        const dupCi = await client.query(
          `SELECT id FROM import_commercial_invoices
           WHERE company_id = $1 AND LOWER(TRIM(invoice_no)) = LOWER(TRIM($2)) AND fy_code = $3 AND status <> 'Cancelled'
           LIMIT 1`,
          [companyId, invoiceNo, fyCode]
        );
        if (dupCi.rows.length > 0) {
          return { status: 409 as const, body: { error: `Commercial Invoice '${invoiceNo}' already exists in FY ${fyCode}.` }, replayed: false };
        }

        const ciId = `ici_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const res = await client.query(
          `INSERT INTO import_commercial_invoices (
             id, company_id, shipment_id, po_id, vendor_id, vendor_name, invoice_no, invoice_date, fy_code,
             currency, foreign_amount, accounting_fx_rate, inr_value, freight_included, insurance_included,
             incoterms, attachment_url, attachment_name, items, status, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,'Posted',$20)
           RETURNING *`,
          [
            ciId,
            companyId,
            shipmentId,
            body.po_id || null,
            ship.vendor_id,
            ship.vendor_name,
            invoiceNo,
            invoiceDate,
            fyCode,
            currency,
            foreignAmount,
            fxRate,
            inrValue,
            roundMoney(Math.max(0, Number(body.freight_included || 0))),
            roundMoney(Math.max(0, Number(body.insurance_included || 0))),
            String(body.incoterms || "FOB").toUpperCase(),
            String(body.attachment_url || ""),
            String(body.attachment_name || ""),
            JSON.stringify(items),
            auth.user.email,
          ]
        );

        await postBalancedVoucher(client, {
          companyId,
          entryDate: invoiceDate,
          fyCode,
          voucherType: "Import Purchase",
          voucherPrefix: "IMP",
          referenceType: "import_commercial_invoice",
          referenceId: ciId,
          narration: `Import Commercial Invoice ${invoiceNo} (${ship.vendor_name} ${currency} ${foreignAmount} @ ${fxRate})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: "coa_1200", debit: inrValue, lineNarration: `Imported goods provisional booking` },
            { accountId: "coa_2000", credit: inrValue, partyType: "Vendor", partyId: ship.vendor_id || "", partyName: ship.vendor_name },
          ],
        });

        const resultBody = { success: true, commercialInvoice: res.rows[0] };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:create_ci",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });
      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_CI_RECORDED", { shipmentId, invoiceNo, currency, foreignAmount, inrValue }, { actorName: auth.user.name, module: "imports", recordRef: invoiceNo, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "upsert_boe") {
      const shipmentId = String(body.shipment_id || "").trim();
      const boeNo = String(body.boe_no || "").trim();
      const customsFx = Number(body.customs_fx_rate);
      if (!shipmentId || !boeNo) {
        return NextResponse.json({ error: "Shipment and Bill of Entry number are required." }, { status: 400 });
      }
      if (!Number.isFinite(customsFx) || customsFx <= 0) {
        return NextResponse.json({ error: "Explicit positive CBIC customs exchange rate is required for Bill of Entry." }, { status: 400 });
      }
      const boeDate = body.boe_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.boe_date))
        ? String(body.boe_date)
        : getCurrentBusinessDate();
      const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(boeDate)));
      const assessable = roundMoney(body.assessable_value ?? 0);
      const bcd = roundMoney(body.bcd_amount ?? 0);
      const sws = roundMoney(body.sws_amount ?? 0);
      const igst = roundMoney(body.import_igst_amount ?? 0);
      const cess = roundMoney(body.comp_cess_amount ?? 0);
      const otherDuty = roundMoney(body.other_duty_amount ?? 0);
      if ([assessable, bcd, sws, igst, cess, otherDuty].some((v) => !Number.isFinite(v) || v < 0)) {
        return NextResponse.json({ error: "Assessable value and duty amounts cannot be negative." }, { status: 400 });
      }

      const totalDuty = roundMoney(bcd + sws + igst + cess + otherDuty);
      const isEstimate = Boolean(body.is_estimate);
      const nonRecoverableDuty = roundMoney(bcd + sws + cess + otherDuty);
      const requestedItcStatus = body.itc_status !== undefined ? String(body.itc_status) : undefined;
      const requestedEligible = body.itc_eligible_amount !== undefined ? roundMoney(Number(body.itc_eligible_amount)) : undefined;
      const requestedClaimed = body.itc_claimed_amount !== undefined ? roundMoney(Number(body.itc_claimed_amount)) : undefined;

      if (requestedEligible !== undefined && (requestedEligible < 0 || requestedEligible > igst + 0.01)) {
        return NextResponse.json({ error: "Eligible Import IGST ITC cannot be negative or exceed Import IGST paid." }, { status: 400 });
      }
      if (requestedClaimed !== undefined && (requestedClaimed < 0 || requestedClaimed > (requestedEligible ?? 0) + 0.01)) {
        return NextResponse.json({ error: "Claimed ITC cannot exceed verified eligible ITC." }, { status: 400 });
      }

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:upsert_boe", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        await assertPeriodOpen(client, fyCode, boeDate);
        const shipRes = await client.query(`SELECT id, company_id, customs_status FROM import_shipments WHERE id = $1 FOR UPDATE`, [shipmentId]);
        const ship = shipRes.rows[0];
        if (!ship) return { status: 404 as const, body: { error: "Import shipment not found." }, replayed: false };
        if (ship.company_id !== companyId) {
          return { status: 403 as const, body: { error: "Shipment belongs to a different company profile." }, replayed: false };
        }

        const isUpdate = Boolean(body.id);
        const boeId = String(body.id || `boe_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`);
        if (!isUpdate) {
          const dupBoe = await client.query(
            `SELECT id FROM import_bills_of_entry WHERE company_id = $1 AND LOWER(TRIM(boe_no)) = LOWER(TRIM($2)) AND fy_code = $3 LIMIT 1`,
            [companyId, boeNo, fyCode]
          );
          if (dupBoe.rows.length > 0) {
            return { status: 409 as const, body: { error: `Bill of Entry '${boeNo}' already exists in FY ${fyCode}.` }, replayed: false };
          }
        }

        const defaultStatus = igst > 0 ? "Pending Verification" : "Not Applicable";
        const effectiveItcStatus = requestedItcStatus || defaultStatus;
        // Default eligible ITC to 0 until verified via ICEGATE / GSTR-2B (never silently inflate eligible ITC)
        const effectiveEligible = requestedEligible !== undefined ? requestedEligible : 0;
        const effectiveClaimed = requestedClaimed !== undefined ? requestedClaimed : 0;

        const res = await client.query(
          `INSERT INTO import_bills_of_entry (
             id, company_id, shipment_id, boe_no, boe_date, fy_code, port_code, importer_gstin, iec_no,
             customs_fx_rate, assessable_value, bcd_amount, sws_amount, import_igst_amount, comp_cess_amount,
             other_duty_amount, total_customs_duty, duty_challan_no, duty_paid_date, itc_status,
             itc_eligible_amount, itc_claimed_amount, icegate_ref, gstr2b_period, is_estimate, items,
             attachment_url, attachment_name, status, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27,$28,$29,$30,$31)
           ON CONFLICT (id) DO UPDATE SET
             boe_no = EXCLUDED.boe_no, boe_date = EXCLUDED.boe_date, port_code = EXCLUDED.port_code,
             customs_fx_rate = EXCLUDED.customs_fx_rate, assessable_value = EXCLUDED.assessable_value,
             bcd_amount = EXCLUDED.bcd_amount, sws_amount = EXCLUDED.sws_amount, import_igst_amount = EXCLUDED.import_igst_amount,
             comp_cess_amount = EXCLUDED.comp_cess_amount, other_duty_amount = EXCLUDED.other_duty_amount,
             total_customs_duty = EXCLUDED.total_customs_duty, duty_challan_no = EXCLUDED.duty_challan_no,
             duty_paid_date = EXCLUDED.duty_paid_date, is_estimate = EXCLUDED.is_estimate, status = EXCLUDED.status,
             updated_at = CURRENT_TIMESTAMP
           RETURNING *`,
          [
            boeId,
            companyId,
            shipmentId,
            boeNo,
            boeDate,
            fyCode,
            String(body.port_code || "").toUpperCase(),
            String(body.importer_gstin || "").toUpperCase(),
            String(body.iec_no || "").toUpperCase(),
            customsFx,
            assessable,
            bcd,
            sws,
            igst,
            cess,
            otherDuty,
            totalDuty,
            String(body.duty_challan_no || ""),
            body.duty_paid_date || null,
            effectiveItcStatus,
            effectiveEligible,
            effectiveClaimed,
            String(body.icegate_ref || ""),
            String(body.gstr2b_period || ""),
            isEstimate,
            JSON.stringify(Array.isArray(body.items) ? body.items : []),
            String(body.attachment_url || ""),
            String(body.attachment_name || ""),
            isEstimate ? "Estimate" : body.duty_paid_date ? "Finalized" : "Assessed",
            String(body.notes || ""),
            auth.user.email,
          ]
        );

        await client.query(
          `UPDATE import_shipments SET customs_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [body.duty_paid_date ? "Duty Paid" : isEstimate ? "Filed" : "Assessed", shipmentId]
        );

        if (!isEstimate && totalDuty > 0) {
          await postBalancedVoucher(client, {
            companyId,
            entryDate: boeDate,
            fyCode,
            voucherType: "Customs BOE",
            voucherPrefix: "BOE",
            referenceType: "import_boe",
            referenceId: boeId,
            narration: `Bill of Entry ${boeNo} Customs Assessment (Duty ₹${nonRecoverableDuty}, IGST ₹${igst})`,
            createdBy: auth.user.email,
            lines: [
              ...(nonRecoverableDuty > 0 ? [{ accountId: "coa_1200", debit: nonRecoverableDuty, lineNarration: `Non-recoverable customs duty (BCD+SWS)` }] : []),
              ...(igst > 0 ? [{ accountId: "coa_1300", debit: igst, lineNarration: `Import IGST pending ITC verification` }] : []),
              { accountId: "coa_2050", credit: totalDuty, lineNarration: `Customs duty & IGST payable (BOE ${boeNo})` },
            ],
          });
        }

        const resultBody = { success: true, boe: res.rows[0] };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:upsert_boe",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });
      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_BOE_RECORDED", { shipmentId, boeNo, totalDuty, igst }, { actorName: auth.user.name, module: "imports", recordRef: boeNo, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "update_boe_itc") {
      const boeId = String(body.boe_id || "").trim();
      const itcStatus = String(body.itc_status || "Verified Eligible");
      const eligible = roundMoney(Number(body.itc_eligible_amount ?? 0));
      const claimed = roundMoney(Number(body.itc_claimed_amount ?? 0));
      if (!boeId || !Number.isFinite(eligible) || !Number.isFinite(claimed) || eligible < 0 || claimed < 0 || claimed > eligible + 0.01) {
        return NextResponse.json({ error: "Valid BOE id, non-negative ITC values, and claimed <= eligible ITC required." }, { status: 400 });
      }
      const out = await withTransaction(async (client) => {
        const boeRes = await client.query(`SELECT id, company_id, import_igst_amount, fy_code FROM import_bills_of_entry WHERE id = $1 FOR UPDATE`, [boeId]);
        const boe = boeRes.rows[0];
        if (!boe) return { status: 404 as const, body: { error: "Bill of Entry not found." } };
        if (boe.company_id !== companyId) return { status: 403 as const, body: { error: "Forbidden for company profile." } };
        const maxIgst = roundMoney(Number(boe.import_igst_amount || 0));
        if (eligible > maxIgst + 0.01) {
          return { status: 400 as const, body: { error: `Eligible ITC (${eligible}) cannot exceed Import IGST paid on BOE (${maxIgst}).` } };
        }
        const upd = await client.query(
          `UPDATE import_bills_of_entry
           SET itc_status = $1, itc_eligible_amount = $2, itc_claimed_amount = $3,
               icegate_ref = COALESCE(NULLIF($4, ''), icegate_ref),
               gstr2b_period = COALESCE(NULLIF($5, ''), gstr2b_period),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $6
           RETURNING *`,
          [itcStatus, eligible, claimed, String(body.icegate_ref || ""), String(body.gstr2b_period || ""), boeId]
        );
        return { status: 200 as const, body: { success: true, boe: upd.rows[0] } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(auth.user.userId, "IMPORT_IGST_ITC_UPDATED", { boeId, itcStatus, eligible, claimed }, { actorName: auth.user.name, module: "imports", recordRef: boeId, outcome: "SUCCESS" });
      return NextResponse.json(out.body);
    }

    if (action === "add_charge") {
      const shipmentId = String(body.shipment_id || "").trim();
      const chargeType = String(body.charge_type || "CHA & Clearance").trim();
      const baseAmount = roundMoney(body.base_amount ?? 0);
      const gstAmount = roundMoney(body.gst_amount ?? 0);
      if (!shipmentId || !Number.isFinite(baseAmount) || !Number.isFinite(gstAmount) || baseAmount < 0 || gstAmount < 0 || (baseAmount === 0 && gstAmount === 0)) {
        return NextResponse.json({ error: "Shipment and non-negative non-zero import charge amount required." }, { status: 400 });
      }
      const out = await withTransaction(async (client) => {
        const shipRes = await client.query(`SELECT id, company_id FROM import_shipments WHERE id = $1 FOR UPDATE`, [shipmentId]);
        const ship = shipRes.rows[0];
        if (!ship) return { status: 404 as const, body: { error: "Import shipment not found." } };
        if (ship.company_id !== companyId) return { status: 403 as const, body: { error: "Shipment belongs to another company profile." } };

        const chgId = `ichg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const res = await client.query(
          `INSERT INTO import_charges (
             id, company_id, shipment_id, charge_type, vendor_id, vendor_name, invoice_no, invoice_date,
             base_amount, gst_amount, gst_recoverable, allocation_method, target_item_key,
             supplier_invoice_id, is_estimate, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           RETURNING *`,
          [
            chgId,
            companyId,
            shipmentId,
            chargeType,
            body.vendor_id || null,
            String(body.vendor_name || ""),
            String(body.invoice_no || ""),
            body.invoice_date || null,
            baseAmount,
            gstAmount,
            body.gst_recoverable !== false,
            String(body.allocation_method || "value"),
            String(body.target_item_key || ""),
            body.supplier_invoice_id || null,
            Boolean(body.is_estimate),
            String(body.notes || ""),
            auth.user.email,
          ]
        );
        return { status: 200 as const, body: { success: true, charge: res.rows[0] } };
      });
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "calculate_landed_cost") {
      const shipmentId = String(body.shipment_id || "").trim();
      const warehouseId = String(body.warehouse_id || "wh_main").trim();
      const postToStock = Boolean(body.post_to_stock);
      const allowProvisional = Boolean(body.allow_provisional);
      const issueToOrderId = String(body.issue_to_order_id || "").trim() || null;
      if (!shipmentId) return NextResponse.json({ error: "shipment_id is required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:calculate_landed_cost", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        const shipRes = await client.query(`SELECT * FROM import_shipments WHERE id = $1 FOR UPDATE`, [shipmentId]);
        const ship = shipRes.rows[0];
        if (!ship) return { status: 404 as const, body: { error: "Shipment not found." }, replayed: false };
        if (ship.company_id !== companyId) {
          return { status: 403 as const, body: { error: "Shipment belongs to a different company profile." }, replayed: false };
        }
        if (postToStock && ship.material_receipt_status === "Received") {
          return { status: 409 as const, body: { error: "Stock receipt has already been posted for this shipment." }, replayed: false };
        }

        const [ciRes, boeRes, chgRes] = await Promise.all([
          client.query(`SELECT * FROM import_commercial_invoices WHERE shipment_id = $1 AND status <> 'Cancelled'`, [shipmentId]),
          client.query(`SELECT * FROM import_bills_of_entry WHERE shipment_id = $1`, [shipmentId]),
          client.query(`SELECT * FROM import_charges WHERE shipment_id = $1`, [shipmentId]),
        ]);
        if (ciRes.rows.length === 0) {
          return { status: 400 as const, body: { error: "Record at least one Commercial Invoice before calculating landed cost." }, replayed: false };
        }

        const ciRows = ciRes.rows;
        const boeRows = boeRes.rows;
        const chgRows = chgRes.rows;

        const isProvisional =
          boeRows.length === 0 ||
          boeRows.some((b: any) => Boolean(b.is_estimate)) ||
          chgRows.some((c: any) => Boolean(c.is_estimate));

        if (postToStock && isProvisional && !allowProvisional) {
          return {
            status: 400 as const,
            body: {
              error: "Provisional landed cost (missing/estimated BOE or estimated charges) cannot be capitalized to stock unless allow_provisional=true is explicitly confirmed.",
              isProvisional: true,
            },
            replayed: false,
          };
        }

        if (postToStock) {
          await assertPeriodOpen(client, ship.fy_code, getCurrentBusinessDate());
        }

        const rawItems: any[] = Array.isArray(body.items) && body.items.length > 0
          ? body.items
          : ciRows.flatMap((ci: any) =>
              (Array.isArray(ci.items) ? ci.items : []).map((it: any) => ({
                ...it,
                __fxRate: Number(ci.accounting_fx_rate),
              }))
            );
        if (rawItems.length === 0) {
          return { status: 400 as const, body: { error: "Commercial invoice has no itemized lines to allocate landed costs." }, replayed: false };
        }

        const items = rawItems.map((it: any, idx: number) => {
          const qty = Number(it.qty || 1);
          const fx = Number(it.__fxRate || ciRows[0]?.accounting_fx_rate);
          const fobInr =
            it.inr_value !== undefined
              ? roundMoney(it.inr_value)
              : it.fob_cif_inr !== undefined
              ? roundMoney(it.fob_cif_inr)
              : roundMoney(Number(it.foreign_total ?? Number(it.foreign_unit_price || 0) * qty) * fx);
          return {
            key: String(it.item_id || it.item_sku || it.item_name || `line_${idx}`),
            item_id: it.item_id ? String(it.item_id) : null,
            item_sku: String(it.item_sku || it.sku || ""),
            item_name: String(it.item_name || it.description || `Imported Item #${idx + 1}`),
            hsn_sac: String(it.hsn_sac || it.hsn || ""),
            qty,
            uom: String(it.uom || "Nos"),
            weight_kg: Number(it.weight_kg || 0),
            fob_cif_inr: fobInr,
          };
        });

        const totalNonRecDuty = roundMoney(
          boeRows.reduce(
            (s: number, b: any) =>
              s + Number(b.bcd_amount || 0) + Number(b.sws_amount || 0) + Number(b.comp_cess_amount || 0) + Number(b.other_duty_amount || 0),
            0
          )
        );
        const totalRecoverableIgst = roundMoney(boeRows.reduce((s: number, b: any) => s + Number(b.import_igst_amount || 0), 0));

        const dutyByItem = allocateProportionallyPaise(totalNonRecDuty, items.map((it) => it.fob_cif_inr));
        const igstByItem = allocateProportionallyPaise(totalRecoverableIgst, items.map((it) => it.fob_cif_inr));
        const extraChargesPerItem = items.map(() => 0);

        for (const c of chgRows) {
          const allocatable = roundMoney(Number(c.base_amount || 0) + (c.gst_recoverable === false ? Number(c.gst_amount || 0) : 0));
          if (allocatable <= 0) continue;
          const method = String(c.allocation_method || "value");
          if (method === "direct" && c.target_item_key) {
            const targetIdx = items.findIndex((x) => x.key === c.target_item_key || x.item_id === c.target_item_key || x.item_name === c.target_item_key);
            if (targetIdx >= 0) {
              extraChargesPerItem[targetIdx] = fromPaise(toPaise(extraChargesPerItem[targetIdx]) + toPaise(allocatable));
              continue;
            }
          }
          const weights = items.map((it) => (method === "quantity" ? it.qty : method === "weight" ? it.weight_kg : it.fob_cif_inr));
          const part = allocateProportionallyPaise(allocatable, weights);
          part.forEach((p, idx) => {
            extraChargesPerItem[idx] = fromPaise(toPaise(extraChargesPerItem[idx]) + toPaise(p));
          });
        }

        await client.query(`DELETE FROM import_landed_costs WHERE shipment_id = $1`, [shipmentId]);

        const savedRows: any[] = [];
        for (let idx = 0; idx < items.length; idx++) {
          const it = items[idx];
          const nonRecDuty = dutyByItem[idx] || 0;
          const chgAlloc = extraChargesPerItem[idx] || 0;
          const recIgst = igstByItem[idx] || 0;
          const totalLanded = fromPaise(toPaise(it.fob_cif_inr) + toPaise(nonRecDuty) + toPaise(chgAlloc));
          const unitCost = it.qty > 0 ? roundMoney(totalLanded / it.qty) : totalLanded;
          const lcId = `ilc_${Date.now()}_${idx}_${crypto.randomBytes(2).toString("hex")}`;

          const ins = await client.query(
            `INSERT INTO import_landed_costs (
               id, company_id, shipment_id, item_id, item_sku, item_name, hsn_sac, qty, uom, weight_kg,
               fob_cif_inr, non_recoverable_duty, allocated_charges, total_landed_cost, landed_unit_cost,
               recoverable_igst, is_provisional, warehouse_id, finance_order_id, posted_at, created_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,CASE WHEN $20 THEN CURRENT_TIMESTAMP ELSE NULL END,$21)
             RETURNING *`,
            [
              lcId,
              companyId,
              shipmentId,
              it.item_id,
              it.item_sku,
              it.item_name,
              it.hsn_sac,
              it.qty,
              it.uom,
              it.weight_kg,
              it.fob_cif_inr,
              nonRecDuty,
              chgAlloc,
              totalLanded,
              unitCost,
              recIgst,
              isProvisional,
              postToStock ? warehouseId : null,
              issueToOrderId || ship.finance_order_id || null,
              postToStock,
              auth.user.email,
            ]
          );
          savedRows.push(ins.rows[0]);

          if (postToStock && it.item_id && it.qty > 0) {
            const idemReceipt = `imp_rcpt_${shipmentId}_${idx}`;
            const dupCheck = await client.query(`SELECT id FROM stock_movements WHERE idempotency_key = $1`, [idemReceipt]);
            if (dupCheck.rows.length === 0) {
              const balRes = await client.query(
                `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
                [warehouseId, it.item_id]
              );
              const curBal = Number(balRes.rows[0]?.quantity_on_hand || 0);
              const curAvg = Number(balRes.rows[0]?.avg_unit_cost || 0);
              const prevPos = Math.max(0, curBal);
              const afterReceiptQty = Number((curBal + it.qty).toFixed(3));
              const nextAvg = prevPos + it.qty > 0
                ? roundMoney((prevPos * curAvg + it.qty * unitCost) / (prevPos + it.qty))
                : unitCost;

              const finalQty = issueToOrderId ? Number((afterReceiptQty - it.qty).toFixed(3)) : afterReceiptQty;
              const balId = balRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
              await client.query(
                `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, avg_unit_cost, updated_at)
                 VALUES ($1,$2,$3,$4,$4,$5,CURRENT_TIMESTAMP)
                 ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
                   quantity_on_hand = $4,
                   available_qty = $4 - stock_balances.reserved_qty,
                   avg_unit_cost = $5,
                   updated_at = CURRENT_TIMESTAMP`,
                [balId, warehouseId, it.item_id, finalQty, nextAvg]
              );
              await client.query(
                `INSERT INTO stock_movements (
                   id, workspace_id, company_id, warehouse_id, item_id, movement_type, qty_delta,
                   unit_cost, reference_type, reference_id, reference_no, valuation_method, idempotency_key, notes, created_by
                 ) VALUES ($1,$2,$3,$4,$5,'Import Receipt',$6,$7,'import_shipment',$8,$9,'Weighted Average',$10,$11,$12)`,
                [
                  `sm_imp_${Date.now()}_${idx}_${crypto.randomBytes(2).toString("hex")}`,
                  DEFAULT_WORKSPACE_ID,
                  companyId,
                  warehouseId,
                  it.item_id,
                  it.qty,
                  unitCost,
                  shipmentId,
                  ship.shipment_no,
                  idemReceipt,
                  `Import Landed Cost Receipt (${ship.shipment_no})`,
                  auth.user.email,
                ]
              );
              if (issueToOrderId) {
                await client.query(
                  `INSERT INTO stock_movements (
                     id, workspace_id, company_id, warehouse_id, item_id, movement_type, qty_delta,
                     unit_cost, reference_type, reference_id, reference_no, finance_order_id, valuation_method, notes, created_by
                   ) VALUES ($1,$2,$3,$4,$5,'Order Issue',$6,$7,'finance_order',$8,$9,$8,'Weighted Average',$10,$11)`,
                  [
                    `sm_impiss_${Date.now()}_${idx}_${crypto.randomBytes(2).toString("hex")}`,
                    DEFAULT_WORKSPACE_ID,
                    companyId,
                    warehouseId,
                    it.item_id,
                    -it.qty,
                    nextAvg,
                    issueToOrderId,
                    ship.shipment_no,
                    `Direct allocation from Import ${ship.shipment_no}`,
                    auth.user.email,
                  ]
                );
              }
            }
          }
        }

        if (postToStock) {
          await client.query(
            `UPDATE import_shipments SET material_receipt_status = 'Received', customs_status = 'Cleared', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [shipmentId]
          );
          const extraCapitalized = roundMoney(savedRows.reduce((s, r) => s + Number(r.allocated_charges || 0), 0));
          if (extraCapitalized > 0) {
            await postBalancedVoucher(client, {
              companyId,
              entryDate: getCurrentBusinessDate(),
              fyCode: ship.fy_code,
              voucherType: "Landed Cost",
              voucherPrefix: "LC",
              referenceType: "import_landed_cost",
              referenceId: shipmentId,
              narration: `Landed Cost Capitalization (${ship.shipment_no})`,
              createdBy: auth.user.email,
              lines: [
                { accountId: "coa_1200", debit: extraCapitalized, lineNarration: `Freight/Insurance/CHA capitalized to Inventory` },
                { accountId: "coa_5000", credit: extraCapitalized, lineNarration: `Offset import landed charges` },
              ],
            });
          }
        }

        const resultBody = {
          success: true,
          isProvisional,
          postToStock,
          totalFobCifInr: roundMoney(savedRows.reduce((s, r) => s + Number(r.fob_cif_inr), 0)),
          totalNonRecoverableDuty: totalNonRecDuty,
          totalRecoverableIgst: totalRecoverableIgst,
          totalAllocatedCharges: roundMoney(savedRows.reduce((s, r) => s + Number(r.allocated_charges), 0)),
          totalLandedCost: roundMoney(savedRows.reduce((s, r) => s + Number(r.total_landed_cost), 0)),
          items: savedRows,
        };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:calculate_landed_cost",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });

      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_LANDED_COST_CALCULATED", { shipmentId, postToStock }, { actorName: auth.user.name, module: "imports", recordRef: shipmentId, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "record_import_payment") {
      const shipmentId = String(body.shipment_id || "").trim() || null;
      const commercialInvoiceId = String(body.commercial_invoice_id || "").trim() || null;
      const boeId = String(body.boe_id || "").trim() || null;
      const scope = String(body.payment_scope || "Foreign Supplier").trim();
      const allowedScopes = new Set(["Foreign Supplier", "Supplier Advance", "Customs Duty", "CHA / Service"]);
      if (!allowedScopes.has(scope)) {
        return NextResponse.json({ error: `Invalid payment scope '${scope}'.` }, { status: 400 });
      }
      if (scope === "Supplier Advance" && commercialInvoiceId) {
        return NextResponse.json({ error: "Supplier Advance payments cannot simultaneously settle a specific Commercial Invoice." }, { status: 400 });
      }

      const paymentDate = body.payment_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.payment_date))
        ? String(body.payment_date)
        : getCurrentBusinessDate();
      const fyCode = normalizeFYCode(String(body.fy_code || getFYFromDate(paymentDate)));
      const currency = normalizeCurrency(body.currency || (scope === "Customs Duty" || scope === "CHA / Service" ? "INR" : ""));
      if (!validateCurrency(currency)) {
        return NextResponse.json({ error: `Unsupported or missing currency code '${currency || ""}'.` }, { status: 400 });
      }

      const foreignAmount = roundMoney(body.foreign_amount ?? 0);
      const rawBankFx = body.bank_fx_rate;
      const bankFxRate = currency === "INR" && (rawBankFx === undefined || rawBankFx === null || rawBankFx === "")
        ? 1
        : Number(rawBankFx);

      if (foreignAmount < 0 || !Number.isFinite(foreignAmount)) {
        return NextResponse.json({ error: "Foreign amount cannot be negative." }, { status: 400 });
      }
      if (currency !== "INR" && (!Number.isFinite(bankFxRate) || bankFxRate <= 0)) {
        return NextResponse.json({ error: "Explicit positive bank remittance FX rate is required." }, { status: 400 });
      }
      if (currency !== "INR" && (scope === "Foreign Supplier" || scope === "Supplier Advance") && foreignAmount <= 0) {
        return NextResponse.json({ error: "Positive foreign remittance amount is required." }, { status: 400 });
      }

      const inrBankDebited = body.inr_bank_debited !== undefined && body.inr_bank_debited !== ""
        ? roundMoney(Number(body.inr_bank_debited))
        : roundMoney(foreignAmount > 0 ? foreignAmount * bankFxRate : 0);
      const bankCharges = roundMoney(Number(body.bank_charges ?? 0));
      const accountId = String(body.account_id || "acc_bank_main").trim();

      if (!Number.isFinite(inrBankDebited) || inrBankDebited <= 0) {
        return NextResponse.json({ error: "Positive INR bank debit amount is required." }, { status: 400 });
      }
      if (!Number.isFinite(bankCharges) || bankCharges < 0) {
        return NextResponse.json({ error: "Bank Swift/remittance charges cannot be negative." }, { status: 400 });
      }

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:record_payment", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        await assertPeriodOpen(client, fyCode, paymentDate);
        const accRes = await client.query(`SELECT id, account_type FROM finance_accounts WHERE id = $1 AND is_active = true`, [accountId]);
        if (accRes.rows.length === 0) {
          return { status: 400 as const, body: { error: "Active Bank/Cash account is required." }, replayed: false };
        }

        let shipmentVendorId: string | null = null;
        let shipmentVendorName = "";
        if (shipmentId) {
          const sRes = await client.query(`SELECT id, company_id, vendor_id, vendor_name FROM import_shipments WHERE id = $1`, [shipmentId]);
          const ship = sRes.rows[0];
          if (!ship) return { status: 404 as const, body: { error: "Import shipment not found." }, replayed: false };
          if (ship.company_id !== companyId) return { status: 403 as const, body: { error: "Shipment belongs to another company profile." }, replayed: false };
          shipmentVendorId = ship.vendor_id;
          shipmentVendorName = ship.vendor_name;
        }

        let ci: any = null;
        let fxDiff = 0;
        let vendorId = body.vendor_id || shipmentVendorId || null;
        let vendorName = String(body.vendor_name || shipmentVendorName || "Overseas / Customs Party");

        if (commercialInvoiceId) {
          const ciRes = await client.query(`SELECT * FROM import_commercial_invoices WHERE id = $1 FOR UPDATE`, [commercialInvoiceId]);
          ci = ciRes.rows[0];
          if (!ci) return { status: 404 as const, body: { error: "Commercial invoice not found." }, replayed: false };
          if (ci.company_id !== companyId) return { status: 403 as const, body: { error: "Commercial invoice belongs to another company." }, replayed: false };
          if (shipmentId && ci.shipment_id !== shipmentId) {
            return { status: 400 as const, body: { error: "Commercial invoice does not belong to the selected import shipment." }, replayed: false };
          }
          if (String(ci.currency || "").toUpperCase() !== currency) {
            return {
              status: 400 as const,
              body: { error: `Remittance currency (${currency}) does not match Commercial Invoice currency (${ci.currency}).` },
              replayed: false,
            };
          }
          if (foreignAmount <= 0) {
            return { status: 400 as const, body: { error: "Positive foreign remittance amount is required when settling a Commercial Invoice." }, replayed: false };
          }

          const remainingForeign = roundMoney(Number(ci.foreign_amount || 0) - Number(ci.paid_foreign_amount || 0));
          if (foreignAmount > remainingForeign + 0.01) {
            return {
              status: 409 as const,
              body: {
                error: `Remittance ${currency} ${foreignAmount.toFixed(2)} exceeds Commercial Invoice remaining balance ${currency} ${remainingForeign.toFixed(2)}. Record excess separately as Supplier Advance.`,
              },
              replayed: false,
            };
          }

          vendorId = ci.vendor_id;
          vendorName = ci.vendor_name;
          const bookedInrForSettledFx = roundMoney(foreignAmount * Number(ci.accounting_fx_rate));
          // Positive fxDiff = FX Loss (paid more INR than booked); Negative = FX Gain
          fxDiff = roundMoney(inrBankDebited - bookedInrForSettledFx);

          await client.query(
            `UPDATE import_commercial_invoices
             SET paid_foreign_amount = COALESCE(paid_foreign_amount, 0) + $1,
                 paid_inr_amount = COALESCE(paid_inr_amount, 0) + $2,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $3`,
            [foreignAmount, inrBankDebited, commercialInvoiceId]
          );
        }

        if (boeId) {
          const bRes = await client.query(`SELECT id, shipment_id, company_id FROM import_bills_of_entry WHERE id = $1`, [boeId]);
          const b = bRes.rows[0];
          if (!b) throw new TxHttpError(404, { error: "Bill of Entry not found." });
          if (b.company_id !== companyId) throw new TxHttpError(403, { error: "Bill of Entry belongs to another company." });
          if (shipmentId && b.shipment_id !== shipmentId) {
            throw new TxHttpError(400, { error: "Bill of Entry does not belong to the selected import shipment." });
          }
        }

        const payId = `ipay_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const res = await client.query(
          `INSERT INTO import_payments (
             id, company_id, shipment_id, commercial_invoice_id, boe_id, payment_scope, vendor_id, vendor_name,
             payment_date, fy_code, currency, foreign_amount, bank_fx_rate, inr_bank_debited, bank_charges,
             fx_gain_loss, account_id, bank_ref, notes, status, idempotency_key, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'Posted',$20,$21)
           RETURNING *`,
          [
            payId,
            companyId,
            shipmentId || ci?.shipment_id || null,
            commercialInvoiceId,
            boeId,
            scope,
            vendorId,
            vendorName,
            paymentDate,
            fyCode,
            currency,
            foreignAmount,
            Number.isFinite(bankFxRate) && bankFxRate > 0 ? bankFxRate : 1,
            inrBankDebited,
            bankCharges,
            fxDiff,
            accountId,
            String(body.bank_ref || ""),
            String(body.notes || ""),
            idemKey || null,
            auth.user.email,
          ]
        );

        const totalCashOut = roundMoney(inrBankDebited + bankCharges);
        const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
        await client.query(
          `INSERT INTO finance_transactions (
             id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
             account_id, payment_mode, reference_no, source_type, source_record_id, created_by
           ) VALUES ($1,$2,$3,$4,'Supplier Payment',$5,$6,$7,$8,$9,'Wire / Swift',$10,'import_payment',$11,$12)`,
          [
            `ftx_imp_${payId}`,
            `TX-IMP-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
            paymentDate,
            fyCode,
            `Import (${scope})`,
            vendorName,
            `Import payment (${currency} ${foreignAmount || inrBankDebited})`,
            totalCashOut,
            accountId,
            String(body.bank_ref || payId),
            payId,
            auth.user.email,
          ]
        );

        const debitAccount =
          scope === "Customs Duty"
            ? "coa_2050"
            : scope === "Supplier Advance"
            ? "coa_1150"
            : "coa_2000";
        const settleCreditorAmt = roundMoney(inrBankDebited - fxDiff);
        await postBalancedVoucher(client, {
          companyId,
          entryDate: paymentDate,
          fyCode,
          voucherType: "Import Remittance",
          voucherPrefix: "FIMP",
          referenceType: "import_payment",
          referenceId: payId,
          narration: `${scope} payment (${vendorName}, Remitted ₹${inrBankDebited}, Charges ₹${bankCharges}, FX diff ₹${fxDiff})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: debitAccount, debit: settleCreditorAmt, partyType: "Vendor", partyId: vendorId || "", partyName: vendorName },
            ...(fxDiff > 0 ? [{ accountId: "coa_5200", debit: fxDiff, lineNarration: "Realized Foreign Exchange Loss" }] : []),
            ...(bankCharges > 0 ? [{ accountId: "coa_5300", debit: bankCharges, lineNarration: "Swift / Bank remittance charges" }] : []),
            ...(fxDiff < 0 ? [{ accountId: "coa_5200", credit: Math.abs(fxDiff), lineNarration: "Realized Foreign Exchange Gain" }] : []),
            { accountId: accRes.rows[0].account_type === "Cash" ? "coa_1000" : "coa_1010", credit: totalCashOut },
          ],
        });

        const resultBody = {
          success: true,
          payment: res.rows[0],
          fxGainLoss: fxDiff,
          totalCashOut,
        };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:record_payment",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });
      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_PAYMENT_RECORDED", { scope, inrBankDebited, bankCharges, fxDiff: out.body.fxGainLoss }, { actorName: auth.user.name, module: "imports", recordRef: out.body.payment.id, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    if (action === "reverse_payment") {
      const paymentId = String(body.payment_id || "").trim();
      const reason = String(body.reason || "Reversed by authorized user").trim();
      const reversalDate = body.reversal_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.reversal_date))
        ? String(body.reversal_date)
        : getCurrentBusinessDate();
      if (!paymentId) {
        return NextResponse.json({ error: "payment_id is required." }, { status: 400 });
      }

      const out = await withTransaction(async (client) => {
        const idem = await checkIdempotency(client, idemKey, "import:reverse_payment", auth.user.userId, { companyId, ...body });
        if (idem.replay) return { status: idem.status, body: idem.body, replayed: true };

        const payRes = await client.query(`SELECT * FROM import_payments WHERE id = $1 FOR UPDATE`, [paymentId]);
        const orig = payRes.rows[0];
        if (!orig) return { status: 404 as const, body: { error: "Import payment not found." }, replayed: false };
        if (orig.company_id !== companyId) return { status: 403 as const, body: { error: "Payment belongs to another company profile." }, replayed: false };
        if (orig.status === "Reversed" || orig.status === "Reversal") {
          return { status: 409 as const, body: { error: "Import payment is already reversed." }, replayed: false };
        }

        const fyCode = normalizeFYCode(String(orig.fy_code || getFYFromDate(reversalDate)));
        await assertPeriodOpen(client, fyCode, reversalDate);

        await client.query(
          `UPDATE import_payments SET status = 'Reversed', notes = TRIM(BOTH ' ' FROM COALESCE(notes, '') || ' | Reversed: ' || $1) WHERE id = $2`,
          [reason, paymentId]
        );

        if (orig.commercial_invoice_id) {
          await client.query(
            `UPDATE import_commercial_invoices
             SET paid_foreign_amount = GREATEST(0, COALESCE(paid_foreign_amount, 0) - $1),
                 paid_inr_amount = GREATEST(0, COALESCE(paid_inr_amount, 0) - $2),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $3`,
            [Number(orig.foreign_amount || 0), Number(orig.inr_bank_debited || 0), orig.commercial_invoice_id]
          );
        }

        await client.query(
          `UPDATE finance_transactions SET posting_status = 'Reversed' WHERE source_type = 'import_payment' AND source_record_id = $1`,
          [paymentId]
        );

        const revId = `ipay_rev_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const revInr = -roundMoney(Number(orig.inr_bank_debited || 0));
        const revCharges = -roundMoney(Number(orig.bank_charges || 0));
        const revFx = -roundMoney(Number(orig.fx_gain_loss || 0));

        const revRow = await client.query(
          `INSERT INTO import_payments (
             id, company_id, shipment_id, commercial_invoice_id, boe_id, payment_scope, vendor_id, vendor_name,
             payment_date, fy_code, currency, foreign_amount, bank_fx_rate, inr_bank_debited, bank_charges,
             fx_gain_loss, account_id, bank_ref, notes, status, reversal_of_id, idempotency_key, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'Reversal',$20,$21,$22)
           RETURNING *`,
          [
            revId,
            companyId,
            orig.shipment_id,
            orig.commercial_invoice_id,
            orig.boe_id,
            orig.payment_scope,
            orig.vendor_id,
            orig.vendor_name,
            reversalDate,
            fyCode,
            orig.currency,
            0,
            Number(orig.bank_fx_rate || 1),
            revInr,
            revCharges,
            revFx,
            orig.account_id,
            `REV-${orig.bank_ref || paymentId}`,
            `Reversal of ${paymentId}: ${reason}`,
            paymentId,
            idemKey || null,
            auth.user.email,
          ]
        );

        const accRes = await client.query(`SELECT account_type FROM finance_accounts WHERE id = $1`, [orig.account_id]);
        const bankCoa = accRes.rows[0]?.account_type === "Cash" ? "coa_1000" : "coa_1010";
        const origInr = roundMoney(Number(orig.inr_bank_debited || 0));
        const origCharges = roundMoney(Number(orig.bank_charges || 0));
        const origFx = roundMoney(Number(orig.fx_gain_loss || 0));
        const origCashOut = roundMoney(origInr + origCharges);
        const origLiabilityAmt = roundMoney(origInr - origFx);
        const liabilityAcc =
          orig.payment_scope === "Customs Duty"
            ? "coa_2050"
            : orig.payment_scope === "Supplier Advance"
            ? "coa_1150"
            : "coa_2000";

        await postBalancedVoucher(client, {
          companyId,
          entryDate: reversalDate,
          fyCode,
          voucherType: "Import Reversal",
          voucherPrefix: "RFIMP",
          referenceType: "import_payment_reversal",
          referenceId: revId,
          narration: `Reversal of Import Payment ${paymentId} (${reason})`,
          createdBy: auth.user.email,
          lines: [
            { accountId: bankCoa, debit: origCashOut, lineNarration: `Restore Bank/Cash on import remittance reversal` },
            ...(origFx < 0 ? [{ accountId: "coa_5200", debit: Math.abs(origFx), lineNarration: `Reverse Realized FX Gain` }] : []),
            { accountId: liabilityAcc, credit: origLiabilityAmt, partyType: "Vendor", partyId: orig.vendor_id || "", partyName: orig.vendor_name || "" },
            ...(origFx > 0 ? [{ accountId: "coa_5200", credit: origFx, lineNarration: `Reverse Realized FX Loss` }] : []),
            ...(origCharges > 0 ? [{ accountId: "coa_5300", credit: origCharges, lineNarration: `Reverse Swift/Bank charges` }] : []),
          ],
        });

        const resultBody = { success: true, reversedPaymentId: paymentId, reversal: revRow.rows[0] };
        await saveIdempotencyResult(client, {
          key: idemKey,
          scope: "import:reverse_payment",
          userId: auth.user.userId,
          requestHash: idem.requestHash,
          status: 200,
          body: resultBody,
        });
        return { status: 200 as const, body: resultBody, replayed: false };
      });
      if (!out.replayed && out.status === 200) {
        await logAudit(auth.user.userId, "IMPORT_PAYMENT_REVERSED", { paymentId, reason }, { actorName: auth.user.name, module: "imports", recordRef: paymentId, outcome: "SUCCESS" });
      }
      return NextResponse.json(out.body, { status: out.status });
    }

    return NextResponse.json({ error: "Unsupported import action." }, { status: 400 });
  } catch (err: any) {
    if (err instanceof TxHttpError) {
      return NextResponse.json(err.body, { status: err.status });
    }
    if (err instanceof IdempotencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    const msg = String(err?.message || "Import operation failed.");
    return NextResponse.json({ error: msg }, { status: msg.startsWith("PERIOD_LOCKED") ? 423 : 500 });
  }
}
