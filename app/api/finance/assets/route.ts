import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logFinancialAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate, normalizeFYCode, toIsoDate } from "@/lib/financial-year";
import { allocateEntityNumber, assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { withTransaction } from "@/lib/db-integrity";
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
  const canView =
    isAdmin ||
    hasPermission(auth.user, "fixed_assets.view") ||
    hasPermission(auth.user, "fixed_assets.manage") ||
    hasPermission(auth.user, "finance.accounts") ||
    hasPermission(auth.user, "finance.reports");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden: Fixed Assets view permission required." }, { status: 403 });
  }

  try {
    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='fixed_assets' LIMIT 1`,
      []
    );
    if (!tbl?.rows?.length) {
      return NextResponse.json({ assets: [], logs: [], summary: {}, tableMissing: true });
    }

    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
    const fy = normalizeFYCode(req.nextUrl.searchParams.get("fy") || "ALL");

    const where: string[] = [];
    const params: any[] = [];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`company_id = ANY($${params.length}::text[])`);
    }
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`fy_code <= $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const [assetsRes, logsRes] = await Promise.all([
      query(`SELECT * FROM fixed_assets ${whereSql} ORDER BY purchase_date DESC, created_at DESC LIMIT 300`, params),
      query(`SELECT d.*, a.asset_code, a.asset_name FROM fixed_asset_depreciation_logs d JOIN fixed_assets a ON a.id = d.asset_id ORDER BY d.depreciation_date DESC LIMIT 300`, []).catch(() => ({ rows: [] })),
    ]);

    const assets = assetsRes?.rows || [];
    const active = assets.filter((a: any) => a.status === "Active");
    const grossBlock = roundMoney(active.reduce((s: number, a: any) => s + Number(a.purchase_cost || 0), 0));
    const accumulatedDepreciation = roundMoney(active.reduce((s: number, a: any) => s + Number(a.accumulated_depreciation || 0), 0));
    const netBookValue = roundMoney(active.reduce((s: number, a: any) => s + Number(a.net_book_value || 0), 0));

    return NextResponse.json({
      assets,
      logs: logsRes?.rows || [],
      summary: { grossBlock, accumulatedDepreciation, netBookValue, activeCount: active.length, totalCount: assets.length },
      tableMissing: false,
    });
  } catch (err) {
    console.error("Failed to fetch fixed assets:", err);
    return NextResponse.json({ error: "Failed to load fixed assets." }, { status: 500 });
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

  const action = String(body.action || "create_asset").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const companyId = String(body.company_id || body.companyId || "primary").trim() || "primary";
  const compCheck = await assertUserPermittedForCompany(auth.user, companyId);
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }

  if (action === "run_depreciation") {
    if (!isAdmin && !hasPermission(auth.user, "fixed_assets.depreciate") && !hasPermission(auth.user, "finance.ledger_post")) {
      return NextResponse.json({ error: "Forbidden: fixed_assets.depreciate permission required." }, { status: 403 });
    }
  } else {
    if (!isAdmin && !hasPermission(auth.user, "fixed_assets.manage") && !hasPermission(auth.user, "finance.accounts")) {
      return NextResponse.json({ error: "Forbidden: fixed_assets.manage permission required." }, { status: 403 });
    }
  }

  try {
    const out = await withTransaction(async (client) => {
      if (action === "create_asset") {
        const assetName = String(body.asset_name || "").trim();
        const category = String(body.category || "Plant & Machinery").trim();
        const purchaseDate = toIsoDate(body.purchase_date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(purchaseDate);
        const purchaseCost = roundMoney(body.purchase_cost);
        const residualValue = Math.max(0, roundMoney(body.residual_value || 0));
        const usefulLifeYears = Math.max(1, Number(body.useful_life_years || 5));
        const method = String(body.depreciation_method || "SLM").toUpperCase() === "WDV" ? "WDV" : "SLM";
        const bookRate = roundMoney(body.book_depreciation_rate || (100 / usefulLifeYears));
        const taxRate = roundMoney(body.tax_depreciation_rate || 0);
        const supplierInvoiceId = body.supplier_invoice_id ? String(body.supplier_invoice_id).trim() : null;
        const payingAccountId = body.paying_account_id ? String(body.paying_account_id).trim() : null;

        if (!assetName || purchaseCost <= 0) {
          return { status: 400, body: { error: "Asset name and positive purchase cost are required." } };
        }
        if (residualValue > purchaseCost) {
          return { status: 400, body: { error: "Residual value cannot exceed purchase cost." } };
        }

        await assertPeriodOpen(client, fyCode, purchaseDate);

        const { number: assetCode } = await allocateEntityNumber(client, {
          companyId,
          entityType: "fixed_asset",
          prefix: "AST",
          dateStr: purchaseDate,
          padWidth: 4,
        });
        const id = `ast_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

        let journalId: string | null = null;
        // Post accounting capitalization only if paid directly from Cash/Bank (when not already billed via Supplier Invoice)
        if (!supplierInvoiceId && payingAccountId) {
          const bankCoa = await resolveAccountCoaId(client, payingAccountId);
          const v = await postBalancedVoucher(client, {
            companyId,
            entryDate: purchaseDate,
            fyCode,
            voucherType: "Payment",
            voucherPrefix: "AST",
            referenceType: "fixed_asset_purchase",
            referenceId: id,
            narration: `Capitalize fixed asset ${assetCode} (${assetName})`,
            createdBy: auth.user.email,
            lines: [
              { accountId: "coa_1400", debit: purchaseCost, lineNarration: `${assetCode}: ${assetName}` },
              { accountId: bankCoa, credit: purchaseCost, lineNarration: `Paid via ${payingAccountId}` },
            ],
          });
          journalId = v.journalId || null;

          const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
          await client.query(
            `INSERT INTO finance_transactions (
               id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
               account_id, payment_mode, source_type, source_record_id, created_by
             ) VALUES ($1,$2,$3,$4,'Asset Purchase','Fixed Asset',$5,$6,$7,$8,'Bank Transfer','fixed_asset',$9,$10)`,
            [
              `ftx_ast_${id}`,
              `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
              purchaseDate,
              fyCode,
              category,
              `${assetCode} — ${assetName}`,
              purchaseCost,
              payingAccountId,
              id,
              auth.user.email,
            ]
          );
        }

        await client.query(
          `INSERT INTO fixed_assets (
             id, asset_code, company_id, asset_name, category, purchase_date, fy_code,
             purchase_cost, residual_value, useful_life_years, depreciation_method,
             book_depreciation_rate, tax_depreciation_rate, accumulated_depreciation, net_book_value,
             supplier_invoice_id, paying_account_id, location, responsible_user_id, responsible_name,
             status, purchase_journal_id, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,$8,$14,$15,$16,$17,$18,'Active',$19,$20,$21)`,
          [
            id,
            assetCode,
            companyId,
            assetName,
            category,
            purchaseDate,
            fyCode,
            purchaseCost,
            residualValue,
            usefulLifeYears,
            method,
            bookRate,
            taxRate,
            supplierInvoiceId,
            payingAccountId,
            body.location ? String(body.location).trim() : null,
            body.responsible_user_id ? String(body.responsible_user_id).trim() : null,
            body.responsible_name ? String(body.responsible_name).trim() : null,
            journalId,
            body.notes ? String(body.notes).trim() : null,
            auth.user.email,
          ]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "FIXED_ASSET_CREATED",
          module: "fixed_assets",
          recordRef: assetCode,
          afterData: { id, assetCode, assetName, purchaseCost, method, bookRate, taxRate },
        });
        return { status: 201, body: { success: true, id, asset_code: assetCode } };
      }

      if (action === "run_depreciation") {
        const assetId = String(body.asset_id || "").trim();
        const depDate = toIsoDate(body.depreciation_date) || getCurrentBusinessDate();
        const fyCode = normalizeFYCode(body.fy_code || getFYFromDate(depDate));
        const periodKey = String(body.period_key || fyCode).trim();
        const periodsFraction = Math.min(1, Math.max(1 / 365, Number(body.period_fraction || 1)));

        if (!assetId) return { status: 400, body: { error: "asset_id is required." } };
        await assertPeriodOpen(client, fyCode, depDate);

        const aRes = await client.query(`SELECT * FROM fixed_assets WHERE id = $1 FOR UPDATE`, [assetId]);
        const asset = aRes.rows[0];
        if (!asset || asset.status !== "Active") {
          return { status: 404, body: { error: "Active fixed asset not found." } };
        }
        const dup = await client.query(
          `SELECT id FROM fixed_asset_depreciation_logs WHERE asset_id = $1 AND period_key = $2 LIMIT 1`,
          [assetId, periodKey]
        );
        if (dup.rows.length > 0) {
          return { status: 409, body: { error: `Depreciation already posted for ${asset.asset_code} (${periodKey}).` } };
        }

        const costP = toPaise(asset.purchase_cost);
        const resP = toPaise(asset.residual_value || 0);
        const accP = toPaise(asset.accumulated_depreciation || 0);
        const nbvP = Math.max(0, costP - accP);
        const maxDepP = Math.max(0, nbvP - resP);
        if (maxDepP <= 0) {
          return { status: 400, body: { error: "Asset is already depreciated down to residual value." } };
        }

        let calcAmtP = 0;
        if (body.amount !== undefined && body.amount !== null) {
          calcAmtP = toPaise(body.amount);
        } else if (asset.depreciation_method === "WDV") {
          calcAmtP = Math.round((nbvP * (Number(asset.book_depreciation_rate || 0) / 100)) * periodsFraction);
        } else {
          const depreciableP = Math.max(0, costP - resP);
          calcAmtP = Math.round((depreciableP * (Number(asset.book_depreciation_rate || 0) / 100)) * periodsFraction);
        }
        const finalDepP = Math.min(maxDepP, Math.max(0, calcAmtP));
        if (finalDepP <= 0) {
          return { status: 400, body: { error: "Computed depreciation amount is zero." } };
        }
        const depAmt = fromPaise(finalDepP);
        const newAcc = fromPaise(accP + finalDepP);
        const newNbv = fromPaise(costP - (accP + finalDepP));

        const logId = `fad_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const v = await postBalancedVoucher(client, {
          companyId: asset.company_id || companyId,
          entryDate: depDate,
          fyCode,
          voucherType: "Journal",
          voucherPrefix: "DEP",
          referenceType: "fixed_asset_depreciation",
          referenceId: logId,
          narration: `Book depreciation (${asset.depreciation_method}) for ${asset.asset_code} — ${periodKey}`,
          createdBy: auth.user.email,
          lines: [
            { accountId: "coa_5400", debit: depAmt, lineNarration: `Depreciation: ${asset.asset_name}` },
            { accountId: "coa_1490", credit: depAmt, lineNarration: `Accumulated Dep: ${asset.asset_code}` },
          ],
        });

        await client.query(
          `INSERT INTO fixed_asset_depreciation_logs (
             id, asset_id, fy_code, period_key, depreciation_date, amount, accumulated_after, nbv_after, journal_id, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [logId, assetId, fyCode, periodKey, depDate, depAmt, newAcc, newNbv, v.journalId || null, auth.user.email]
        );
        await client.query(
          `UPDATE fixed_assets SET accumulated_depreciation = $1, net_book_value = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [newAcc, newNbv, assetId]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "FIXED_ASSET_DEPRECIATED",
          module: "fixed_assets",
          recordRef: asset.asset_code,
          beforeData: { accumulated_depreciation: Number(asset.accumulated_depreciation), net_book_value: Number(asset.net_book_value) },
          afterData: { accumulated_depreciation: newAcc, net_book_value: newNbv, periodKey, amount: depAmt },
        });
        return { status: 200, body: { success: true, amount: depAmt, accumulated_depreciation: newAcc, net_book_value: newNbv } };
      }

      if (action === "dispose_asset") {
        const assetId = String(body.asset_id || "").trim();
        const dispDate = toIsoDate(body.disposal_date) || getCurrentBusinessDate();
        const fyCode = getFYFromDate(dispDate);
        const proceeds = Math.max(0, roundMoney(body.disposal_amount || 0));
        const accountId = String(body.disposal_account_id || "acc_bank_main").trim();
        if (!assetId) return { status: 400, body: { error: "asset_id is required." } };
        await assertPeriodOpen(client, fyCode, dispDate);

        const aRes = await client.query(`SELECT * FROM fixed_assets WHERE id = $1 FOR UPDATE`, [assetId]);
        const asset = aRes.rows[0];
        if (!asset || asset.status !== "Active") {
          return { status: 404, body: { error: "Active fixed asset not found." } };
        }

        const cost = roundMoney(asset.purchase_cost);
        const accDep = roundMoney(asset.accumulated_depreciation || 0);
        const nbv = roundMoney(asset.net_book_value ?? (cost - accDep));
        const gainOrLoss = roundMoney(proceeds - nbv);
        const bankCoa = await resolveAccountCoaId(client, accountId);

        const lines: any[] = [{ accountId: "coa_1400", credit: cost, lineNarration: `Derecognize gross block: ${asset.asset_code}` }];
        if (proceeds > 0) lines.push({ accountId: bankCoa, debit: proceeds, lineNarration: `Disposal proceeds: ${asset.asset_code}` });
        if (accDep > 0) lines.push({ accountId: "coa_1490", debit: accDep, lineNarration: `Clear AccDep: ${asset.asset_code}` });
        if (gainOrLoss > 0) lines.push({ accountId: "coa_4200", credit: gainOrLoss, lineNarration: `Gain on disposal: ${asset.asset_code}` });
        else if (gainOrLoss < 0) lines.push({ accountId: "coa_5100", debit: Math.abs(gainOrLoss), lineNarration: `Loss on disposal: ${asset.asset_code}` });

        const v = await postBalancedVoucher(client, {
          companyId: asset.company_id || companyId,
          entryDate: dispDate,
          fyCode,
          voucherType: "Journal",
          voucherPrefix: "DISP",
          referenceType: "fixed_asset_disposal",
          referenceId: assetId,
          narration: `Disposal of ${asset.asset_code} (${asset.asset_name})`,
          createdBy: auth.user.email,
          lines,
        });

        if (proceeds > 0) {
          const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
          await client.query(
            `INSERT INTO finance_transactions (
               id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount,
               account_id, source_type, source_record_id, created_by
             ) VALUES ($1,$2,$3,$4,'Asset Disposal','Asset Disposal',$5,$6,$7,$8,'fixed_asset_disposal',$9,$10)`,
            [
              `ftx_disp_${assetId}`,
              `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
              dispDate,
              fyCode,
              asset.category,
              `Disposal of ${asset.asset_code}`,
              proceeds,
              accountId,
              assetId,
              auth.user.email,
            ]
          );
        }

        await client.query(
          `UPDATE fixed_assets
           SET status = 'Disposed', disposal_date = $1, disposal_amount = $2, disposal_account_id = $3, disposal_journal_id = $4, updated_at = CURRENT_TIMESTAMP
           WHERE id = $5`,
          [dispDate, proceeds, accountId, v.journalId || null, assetId]
        );

        await logFinancialAudit(client, {
          userId: auth.user.userId,
          actorName: auth.user.name,
          action: "FIXED_ASSET_DISPOSED",
          module: "fixed_assets",
          recordRef: asset.asset_code,
          beforeData: { status: asset.status, net_book_value: nbv },
          afterData: { status: "Disposed", disposal_amount: proceeds, gainOrLoss },
        });
        return { status: 200, body: { success: true, gain_or_loss: gainOrLoss, journal_id: v.journalId || null } };
      }

      return { status: 400, body: { error: `Unknown action "${action}".` } };
    });

    return NextResponse.json(out.body, { status: out.status });
  } catch (err: any) {
    const msg = String(err?.message || "Fixed asset operation failed.");
    if (msg.startsWith("PERIOD_LOCKED:")) return NextResponse.json({ error: msg }, { status: 423 });
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
