import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getCurrentBusinessDate, getFYDateRange, getFYFromDate, normalizeFYCode } from "@/lib/financial-year";
import { effectiveCustomerPaymentSql } from "@/lib/payment-aggregation";
import {
  ConcurrencyConflictError,
  IdempotencyConflictError,
  checkIdempotency,
  saveIdempotencyResult,
  withTransaction,
} from "@/lib/db-integrity";
import { redactOrderConfidentialFields, normalizeRole, hasPermission } from "@/lib/permissions";
import { companyProfilesTableExists, resolveDocumentIssuingSnapshot } from "@/lib/company-profiles-server";
import { getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { linkOrderToProject, normalizeWorkflowType } from "@/lib/order-tracking";
import {
  CostingValidationError,
  computeOrderItemCosting,
  computeOrderTotals,
  normalizeOrderProductName,
  round2,
} from "@/lib/finance-costing";

function collapseCleanText(val: unknown): string {
  return String(val ?? "").replace(/\s+/g, " ").trim();
}

function enforceMaxLen(val: string | null, maxLen: number, label: string): string | null {
  if (val === null) return null;
  if (val.length > maxLen) {
    throw new CostingValidationError(`${label} must be ${maxLen} characters or fewer (received ${val.length}).`);
  }
  return val;
}

function mapFinanceOrderDbError(err: any, fallbackMessage: string): NextResponse {
  if (err instanceof CostingValidationError) {
    return NextResponse.json({ error: err.message, code: "VALIDATION_ERROR" }, { status: 400 });
  }
  if (err instanceof IdempotencyConflictError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
  }
  if (err instanceof ConcurrencyConflictError) {
    return NextResponse.json(
      { error: err.message, code: err.code, serverRecord: err.serverRecord },
      { status: 409 }
    );
  }
  const pgCode = err?.code;
  if (pgCode === "22001") {
    return NextResponse.json(
      {
        error: "One of the text fields exceeds the maximum database length (255 characters for names/items or 120 characters for reference numbers). Please shorten the text and retry.",
        code: "VALUE_TOO_LONG",
      },
      { status: 400 }
    );
  }
  if (pgCode === "23505") {
    return NextResponse.json(
      { error: "A finance order with this order number already exists. Please refresh and try again.", code: "DUPLICATE_ORDER" },
      { status: 409 }
    );
  }
  if (pgCode === "22P02" || pgCode === "23503") {
    return NextResponse.json(
      { error: "Invalid date, number, or reference value in order details. Please check your inputs.", code: "INVALID_INPUT" },
      { status: 400 }
    );
  }
  console.error(fallbackMessage, err);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "finance.orders" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const tbl = await query(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='finance_orders'`, []);
    if (!tbl || tbl.rows.length === 0) {
      return NextResponse.json({ items: [], tableMissing: true });
    }

    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    if (orderId) {
      const ordRes = await query(
        `SELECT fo.*,
                COALESCE(p.received, 0)::numeric AS received_amount,
                GREATEST(0, fo.total_order_value - COALESCE(p.received, 0))::numeric AS outstanding_amount
         FROM finance_orders fo
         LEFT JOIN (
           SELECT order_id, SUM(${effectiveCustomerPaymentSql("fcp")}) AS received
           FROM finance_customer_payments fcp GROUP BY order_id
         ) p ON p.order_id = fo.id
         WHERE fo.id = $1 OR fo.order_no = $1
         LIMIT 1`,
        [orderId]
      );
      if (!ordRes || ordRes.rows.length === 0) {
        return NextResponse.json({ error: "Order not found." }, { status: 404 });
      }
      const order = ordRes.rows[0];
      const baseQuoteNo = String(order.quotation_no || "").replace(/(?:-R\d+)+$/i, "").trim();

      const [itemsRes, quotesRes, invRes, chRes, payRes, poRes, billsRes, expRes, fuRes] = await Promise.all([
        query(`SELECT * FROM finance_order_items WHERE order_id = $1 ORDER BY sort_order ASC`, [order.id]).catch(() => null),
        baseQuoteNo
          ? query(
              `SELECT id, quotation_no, date, status, COALESCE(version, 1) AS version, total, client_name
               FROM quotes WHERE quotation_no = $1 OR quotation_no LIKE $2 ORDER BY date ASC, quotation_no ASC`,
              [baseQuoteNo, `${baseQuoteNo}-R%`]
            ).catch(() => null)
          : Promise.resolve(null),
        query(`SELECT * FROM customer_invoices WHERE order_id = $1 ORDER BY invoice_date DESC, created_at DESC`, [order.id]).catch(() => null),
        query(`SELECT * FROM dispatch_challans WHERE finance_order_id = $1 ORDER BY created_at DESC`, [order.id]).catch(() => null),
        query(
          `SELECT fcp.*, fa.name AS account_name
           FROM finance_customer_payments fcp
           LEFT JOIN finance_accounts fa ON fa.id = fcp.account_id
           WHERE fcp.order_id = $1
           ORDER BY fcp.payment_date DESC NULLS LAST, fcp.created_at DESC`,
          [order.id]
        ).catch(() => null),
        query(`SELECT id, po_number, po_date, vendor_name, total, billed_amount, billing_status, approval_status FROM purchase_orders WHERE finance_order_id = $1 ORDER BY po_date DESC`, [order.id]).catch(() => null),
        query(`SELECT * FROM supplier_invoices WHERE finance_order_id = $1 ORDER BY invoice_date DESC`, [order.id]).catch(() => null),
        query(`SELECT id, claim_no, expense_date, category_name, paid_to, description, amount, approved_amount, status, reimbursement_status FROM expense_claims WHERE order_id = $1 ORDER BY expense_date DESC`, [order.id]).catch(() => null),
        query(`SELECT * FROM payment_followups WHERE order_id = $1 ORDER BY next_followup_date ASC`, [order.id]).catch(() => null),
      ]);

      return NextResponse.json({
        order: redactOrderConfidentialFields({ ...order, items: itemsRes?.rows || [] }, auth.user.confidentialFields),
        quotations: quotesRes?.rows || [],
        invoices: invRes?.rows || [],
        challans: chRes?.rows || [],
        payments: payRes?.rows || [],
        purchaseOrders: poRes?.rows || [],
        purchaseBills: billsRes?.rows || [],
        expenses: expRes?.rows || [],
        followups: fuRes?.rows || [],
      });
    }

    const fy = req.nextUrl.searchParams.get("fy") || "ALL";
    const status = req.nextUrl.searchParams.get("status") || "ALL";
    const clientId = req.nextUrl.searchParams.get("clientId") || "";
    const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

    const where: string[] = [];
    const params: any[] = [];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`COALESCE(fo.issuing_company_id, 'primary') = ANY($${params.length}::text[])`);
    }

    const range = fy === "ALL" ? null : getFYDateRange(normalizeFYCode(fy));
    if (range) {
      params.push(range.startDate, range.endDate);
      where.push(`fo.order_date >= $${params.length - 1} AND fo.order_date <= $${params.length}`);
    }
    if (status && status !== "ALL") {
      params.push(status);
      where.push(`fo.order_status = $${params.length}`);
    }
    if (clientId) {
      params.push(clientId);
      where.push(`fo.client_id = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      where.push(`(LOWER(fo.client_name) LIKE $${params.length} OR LOWER(fo.order_no) LIKE $${params.length} OR LOWER(COALESCE(fo.legacy_ref,'')) LIKE $${params.length} OR LOWER(fo.project_name) LIKE $${params.length} OR LOWER(COALESCE(fo.quotation_no,'')) LIKE $${params.length})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT fo.*,
              COALESCE(p.received, 0)::numeric AS received_amount,
              GREATEST(0, fo.total_order_value - COALESCE(p.received, 0))::numeric AS outstanding_amount,
              COALESCE(oi.total_cost, 0)::numeric AS total_product_cost,
              COALESCE(oi.gross_profit, 0)::numeric AS gross_profit,
              COALESCE(mr.maint_profit, 0)::numeric AS maintenance_profit,
              (COALESCE(oi.gross_profit, 0) + COALESCE(mr.maint_profit, 0))::numeric AS total_project_profit
       FROM finance_orders fo
       LEFT JOIN (
         SELECT order_id, SUM(${effectiveCustomerPaymentSql("fcp")}) AS received
         FROM finance_customer_payments fcp GROUP BY order_id
       ) p ON p.order_id = fo.id
       LEFT JOIN (
         SELECT order_id, SUM(total_cost) AS total_cost, SUM(gross_profit) AS gross_profit
         FROM finance_order_items GROUP BY order_id
       ) oi ON oi.order_id = fo.id
       LEFT JOIN (
         SELECT order_id, SUM(profit) AS maint_profit
         FROM finance_maintenance_records GROUP BY order_id
       ) mr ON mr.order_id = fo.id
       ${whereSql}
       ORDER BY fo.order_date DESC, fo.order_no DESC
       LIMIT 200`,
      params
    );

    // Fetch line items & maintenance for returned orders
    const orders = res?.rows || [];
    if (orders.length > 0) {
      const ids = orders.map((o: any) => o.id);
      const itemsRes = await query(`SELECT * FROM finance_order_items WHERE order_id = ANY($1) ORDER BY sort_order ASC`, [ids]);
      const maintRes = await query(`SELECT * FROM finance_maintenance_records WHERE order_id = ANY($1)`, [ids]);
      const itemsByOrder = new Map<string, any[]>();
      for (const it of itemsRes?.rows || []) {
        const list = itemsByOrder.get(it.order_id) || [];
        const qtyNum = Number(it.qty || 0);
        const mfgTotal = Number(it.manufacturing_cost || 0);
        list.push({
          ...it,
          manufacturing_cost_unit: qtyNum > 0 ? round2(mfgTotal / qtyNum) : 0,
        });
        itemsByOrder.set(it.order_id, list);
      }
      const maintByOrder = new Map<string, any>();
      for (const m of maintRes?.rows || []) {
        maintByOrder.set(m.order_id, m);
      }
      for (const o of orders) {
        o.items = itemsByOrder.get(o.id) || [];
        o.maintenance = maintByOrder.get(o.id) || null;
        const tot = Number(o.total_order_value || 0);
        const rec = Number(o.received_amount || 0);
        o.payment_status =
          o.order_status === "Financially Closed"
            ? "Financially Closed"
            : tot > 0 && rec >= tot - 0.01
            ? "Fully Paid"
            : rec > 0
            ? "Partially Paid"
            : "Pending Payment";
      }
    }

    const safeOrders = orders.map((o: any) =>
      redactOrderConfidentialFields(o, auth.user.confidentialFields)
    );
    return NextResponse.json({ items: safeOrders, orders: safeOrders, tableMissing: false });
  } catch (err: any) {
    console.error("Failed to fetch finance orders:", err);
    return NextResponse.json({ error: "Failed to load orders." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "finance.orders" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return NextResponse.json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
    }
    await initDb();

    const body = await req.json();
    const clientName = collapseCleanText(body.client_name);
    const projectName = collapseCleanText(body.project_name);
    if (!clientName || !projectName) {
      return NextResponse.json({ error: "Client Name and Project Name are required." }, { status: 400 });
    }
    enforceMaxLen(clientName, 255, "Client Name");
    enforceMaxLen(projectName, 255, "Project Name");

    const quotationNo = enforceMaxLen(body.quotation_no ? collapseCleanText(body.quotation_no) : null, 100, "Quotation No");
    const customerPoNo = enforceMaxLen(body.customer_po_no ? collapseCleanText(body.customer_po_no) : null, 120, "Customer PO No");
    const piNumber = enforceMaxLen(body.pi_number ? collapseCleanText(body.pi_number) : null, 120, "PI Number");
    const taxInvoiceNumber = enforceMaxLen(body.tax_invoice_number ? collapseCleanText(body.tax_invoice_number) : null, 120, "Tax Invoice Number");
    const paymentTerms = enforceMaxLen(body.payment_terms ? collapseCleanText(body.payment_terms) : "Advance", 120, "Payment Terms") || "Advance";
    const clientId = enforceMaxLen(body.client_id ? collapseCleanText(body.client_id) : null, 100, "Client ID");
    const invoiceStatus = enforceMaxLen(body.invoice_status ? collapseCleanText(body.invoice_status) : "Not Generated", 60, "Invoice Status") || "Not Generated";
    const orderStatus = enforceMaxLen(body.order_status ? collapseCleanText(body.order_status) : "Confirmed", 60, "Order Status") || "Confirmed";

    const orderDate =
      body.order_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.order_date))
        ? String(body.order_date)
        : getCurrentBusinessDate();
    const fyCode = getFYFromDate(orderDate);

    const itemsInput = Array.isArray(body.items) ? body.items : [];
    const computedItems = itemsInput.map((it: any, idx: number) => {
      const normalized = computeOrderItemCosting(
        {
          ...it,
          product_name: normalizeOrderProductName(it?.product_name ?? it?.name ?? "Item", 255),
        },
        idx
      );
      if (normalized.category && normalized.category.length > 120) {
        normalized.category = normalized.category.slice(0, 120).trim();
      }
      return normalized;
    });
    const computedTotals = computeOrderTotals(computedItems, body.gst_rate ?? 18, body.basic_value);
    const {
      basic_value: basicValue,
      gst_rate: gstRate,
      gst_amount: gstAmount,
      total_order_value: totalOrderValue,
    } = computedTotals;

    const idempotencyKey =
      String(req.headers.get("idempotency-key") || body.idempotency_key || "").trim() || null;

    const txResult = await withTransaction(async (client) => {
      const idem = await checkIdempotency(
        client,
        idempotencyKey,
        "finance_order_create",
        auth.user.userId,
        {
          clientId,
          clientName,
          quotationNo,
          orderDate,
          projectName,
          basicValue,
          gstRate,
          items: computedItems,
        }
      );
      if (idem.replay) {
        return { status: idem.status, body: idem.body, replayed: true };
      }

      if (quotationNo && !body.allowMultipleFromQuotation) {
        const dup = await client.query(
          `SELECT id, order_no FROM finance_orders WHERE quotation_no = $1 AND order_status <> 'Cancelled' LIMIT 1`,
          [quotationNo]
        );
        if (dup.rows.length > 0) {
          return {
            status: 409 as const,
            body: { error: `Quotation ${quotationNo} is already converted to ${dup.rows[0].order_no}.`, code: "QUOTATION_ALREADY_CONVERTED" },
            replayed: false,
          };
        }
      }

      // Check period lock inside transaction before consuming sequence
      const lockRes = await client.query(`SELECT is_locked FROM finance_period_locks WHERE fy_code = $1`, [fyCode]);
      if (lockRes.rows[0]?.is_locked) {
        return {
          status: 403 as const,
          body: { error: `Financial Year ${fyCode} is locked.` },
          replayed: false,
        };
      }

      const seqRes = await client.query(`SELECT nextval('finance_order_seq')::bigint AS n`, []);
      const orderNo = `${fyCode}-AIA-ORD_${String(seqRes.rows[0]?.n || Date.now()).padStart(6, "0")}`;
      const id = `ford_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const hasCompanyProfiles = await companyProfilesTableExists(client);
      let issuingCompanyId = body.issuing_company_id ? String(body.issuing_company_id) : "primary";
      let companySnapshot = body.quotation_snapshot?.company_snapshot || body.company_snapshot || null;

      if (hasCompanyProfiles) {
        let linkedQuoteSnap: any = null;
        if (quotationNo) {
          const qSnapRes = await client.query(
            `SELECT issuing_company_id, company_snapshot FROM quotes WHERE quotation_no = $1 LIMIT 1`,
            [quotationNo]
          );
          if (qSnapRes.rows[0]) {
            linkedQuoteSnap = qSnapRes.rows[0];
          }
        }
        const resolved = await resolveDocumentIssuingSnapshot({
          requestedCompanyId: body.issuing_company_id || linkedQuoteSnap?.issuing_company_id || null,
          existingDoc: linkedQuoteSnap
            ? {
                issuing_company_id: linkedQuoteSnap.issuing_company_id,
                company_snapshot: linkedQuoteSnap.company_snapshot,
              }
            : null,
          preserveExistingSnapshot: Boolean(linkedQuoteSnap?.company_snapshot),
          userRole: auth.user.role,
          isAdmin: normalizeRole(auth.user.role) === "Admin",
          runner: client,
        });
        issuingCompanyId = resolved.issuing_company_id;
        companySnapshot = resolved.company_snapshot;
      }

      if (hasCompanyProfiles) {
        await client.query(
          `INSERT INTO finance_orders (
            id, order_no, client_id, client_name, quotation_no, quotation_snapshot,
            customer_po_no, customer_po_date, order_date, fy_code, project_name, project_description,
            basic_value, gst_rate, gst_amount, total_order_value, pi_number, pi_date, pi_amount,
            tax_invoice_number, tax_invoice_date, tax_invoice_amount, invoice_status, payment_terms,
            payment_due_date, order_status, remarks, source_type, created_by, issuing_company_id, company_snapshot
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,'erp',$28,$29,$30
          )`,
          [
            id,
            orderNo,
            clientId,
            clientName,
            quotationNo,
            body.quotation_snapshot ? JSON.stringify(body.quotation_snapshot) : null,
            customerPoNo,
            body.customer_po_date || null,
            orderDate,
            fyCode,
            projectName,
            body.project_description || null,
            basicValue,
            gstRate,
            gstAmount,
            totalOrderValue,
            piNumber,
            body.pi_date || null,
            Number(body.pi_amount) || 0,
            taxInvoiceNumber,
            body.tax_invoice_date || null,
            Number(body.tax_invoice_amount) || 0,
            invoiceStatus,
            paymentTerms,
            body.payment_due_date || null,
            orderStatus,
            body.remarks || null,
            String(auth.user.email || "").slice(0, 150),
            issuingCompanyId,
            companySnapshot ? JSON.stringify(companySnapshot) : null,
          ]
        );
      } else {
        await client.query(
          `INSERT INTO finance_orders (
            id, order_no, client_id, client_name, quotation_no, quotation_snapshot,
            customer_po_no, customer_po_date, order_date, fy_code, project_name, project_description,
            basic_value, gst_rate, gst_amount, total_order_value, pi_number, pi_date, pi_amount,
            tax_invoice_number, tax_invoice_date, tax_invoice_amount, invoice_status, payment_terms,
            payment_due_date, order_status, remarks, source_type, created_by
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,'erp',$28
          )`,
          [
            id,
            orderNo,
            clientId,
            clientName,
            quotationNo,
            body.quotation_snapshot ? JSON.stringify(body.quotation_snapshot) : null,
            customerPoNo,
            body.customer_po_date || null,
            orderDate,
            fyCode,
            projectName,
            body.project_description || null,
            basicValue,
            gstRate,
            gstAmount,
            totalOrderValue,
            piNumber,
            body.pi_date || null,
            Number(body.pi_amount) || 0,
            taxInvoiceNumber,
            body.tax_invoice_date || null,
            Number(body.tax_invoice_amount) || 0,
            invoiceStatus,
            paymentTerms,
            body.payment_due_date || null,
            orderStatus,
            body.remarks || null,
            String(auth.user.email || "").slice(0, 150),
          ]
        );
      }

      for (let idx = 0; idx < computedItems.length; idx++) {
        const it = computedItems[idx];
        await client.query(
          `INSERT INTO finance_order_items (
            id, order_id, product_name, category, qty, selling_price, sales_value,
            manufacturing_cost, installation_cost, other_cost, total_cost, gross_profit, profit_pct, sort_order
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            `foi_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
            id,
            it.product_name,
            it.category,
            it.qty,
            it.selling_price,
            it.sales_value,
            it.manufacturing_cost,
            it.installation_cost,
            it.other_cost,
            it.total_cost,
            it.gross_profit,
            it.profit_pct,
            idx,
          ]
        );
      }

      if (body.maintenance && body.maintenance.required) {
        const mRev = Number(body.maintenance.revenue) || 0;
        const mCost = Number(body.maintenance.cost) || 0;
        const mProfit = round2(mRev - mCost);
        await client.query(
          `INSERT INTO finance_maintenance_records (
            id, order_id, required, maintenance_type, start_date, end_date, status, revenue, cost, profit, notes
          ) VALUES ($1,$2,true,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            `fmr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            id,
            enforceMaxLen(collapseCleanText(body.maintenance.maintenance_type || "AMC"), 80, "Maintenance Type"),
            body.maintenance.start_date || null,
            body.maintenance.end_date || null,
            enforceMaxLen(collapseCleanText(body.maintenance.status || "Active"), 60, "Maintenance Status"),
            mRev,
            mCost,
            mProfit,
            body.maintenance.notes || null,
          ]
        );
      }

      const respBody = { success: true, id, order_no: orderNo, totals: computedTotals };
      await saveIdempotencyResult(client, {
        key: idempotencyKey,
        scope: "finance_order_create",
        userId: auth.user.userId,
        requestHash: idem.requestHash,
        status: 200,
        body: respBody,
      });

      return { status: 200 as const, body: respBody, replayed: false, orderNo };
    });

    if (txResult.status !== 200) {
      return NextResponse.json(txResult.body, { status: txResult.status });
    }

    if (!txResult.replayed && txResult.orderNo) {
      await ensureEnterpriseConnectivitySchema().catch(() => {});
      const wfType = normalizeWorkflowType(body.workflow_type || body.workflowType);
      let resolvedQuoteId = body.quotation_id ? String(body.quotation_id).trim() : null;
      if (!resolvedQuoteId && quotationNo) {
        const qR = await query(`SELECT id FROM quotes WHERE quotation_no = $1 LIMIT 1`, [quotationNo]).catch(() => null);
        if (qR?.rows?.[0]?.id) resolvedQuoteId = String(qR.rows[0].id);
      }
      await query(
        `UPDATE finance_orders
         SET workflow_type = $1,
             quotation_id = COALESCE(quotation_id, $2),
             project_id = COALESCE(project_id, $3),
             payment_due_date = COALESCE(payment_due_date, $4::date)
         WHERE id = $5`,
        [
          wfType,
          resolvedQuoteId,
          body.project_id || null,
          body.payment_due_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.payment_due_date)) ? String(body.payment_due_date) : null,
          txResult.body.id,
        ]
      ).catch(() => {});

      // Persist product_id / bom_id / spec_profile_id links onto created order items by sort_order
      if (Array.isArray(itemsInput) && itemsInput.length > 0) {
        for (let idx = 0; idx < itemsInput.length; idx++) {
          const rawIt = itemsInput[idx] || {};
          if (rawIt.product_id || rawIt.bom_id || rawIt.spec_profile_id) {
            await query(
              `UPDATE finance_order_items
               SET product_id = COALESCE($1, product_id),
                   bom_id = COALESCE($2, bom_id),
                   spec_profile_id = COALESCE($3, spec_profile_id),
                   workflow_type = $4
               WHERE order_id = $5 AND sort_order = $6`,
              [
                rawIt.product_id ? String(rawIt.product_id) : null,
                rawIt.bom_id ? String(rawIt.bom_id) : null,
                rawIt.spec_profile_id ? String(rawIt.spec_profile_id) : null,
                wfType,
                txResult.body.id,
                idx,
              ]
            ).catch(() => {});
          }
        }
      }

      const projLink = await linkOrderToProject({
        orderId: txResult.body.id,
        projectId: body.project_id ? String(body.project_id) : null,
        quotationId: resolvedQuoteId,
        workflowType: wfType,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
        autoCreateIfMissing: body.auto_create_project !== false,
      }).catch(() => ({ project: null, created: false }));

      await logAudit(auth.user.userId, "FINANCE_ORDER_CREATED", { orderNo: txResult.orderNo, clientName, basicValue, totalOrderValue, projectId: projLink.project?.id || null, workflowType: wfType }, { actorName: auth.user.name, module: "finance_orders", recordRef: txResult.orderNo, outcome: "SUCCESS" });
      return NextResponse.json({
        ...txResult.body,
        workflow_type: wfType,
        project_id: projLink.project?.id || body.project_id || null,
        project_no: projLink.project?.project_no || null,
      });
    }
    return NextResponse.json(txResult.body);
  } catch (err: any) {
    return mapFinanceOrderDbError(err, "Failed to create finance order.");
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "finance.orders" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return NextResponse.json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
    }
    await initDb();

    const body = await req.json();
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Order id required." }, { status: 400 });

    const nextProjectName =
      body.project_name !== undefined && body.project_name !== null
        ? enforceMaxLen(collapseCleanText(body.project_name), 255, "Project Name")
        : null;
    const nextCustPoNo =
      body.customer_po_no !== undefined && body.customer_po_no !== null
        ? enforceMaxLen(collapseCleanText(body.customer_po_no) || null, 120, "Customer PO No")
        : null;
    const nextPiNumber =
      body.pi_number !== undefined && body.pi_number !== null
        ? enforceMaxLen(collapseCleanText(body.pi_number) || null, 120, "PI Number")
        : null;
    const nextTaxInvNo =
      body.tax_invoice_number !== undefined && body.tax_invoice_number !== null
        ? enforceMaxLen(collapseCleanText(body.tax_invoice_number) || null, 120, "Tax Invoice Number")
        : null;

    const hasItemsArray = Array.isArray(body.items);
    if (hasItemsArray && body.items.length === 0) {
      return NextResponse.json({ error: "At least one product row is required." }, { status: 400 });
    }

    const computedItems = hasItemsArray
      ? body.items.map((it: any, idx: number) => {
          const normalized = computeOrderItemCosting(
            {
              ...it,
              product_name: normalizeOrderProductName(it?.product_name ?? it?.name ?? "Item", 255),
            },
            idx
          );
          if (normalized.category && normalized.category.length > 120) {
            normalized.category = normalized.category.slice(0, 120).trim();
          }
          return normalized;
        })
      : null;

    const txResult = await withTransaction(async (client) => {
      const oRes = await client.query(`SELECT * FROM finance_orders WHERE id = $1 FOR UPDATE`, [id]);
      const existing = oRes.rows[0];
      if (!existing) {
        return { status: 404 as const, body: { error: "Order not found." } };
      }

      if (body.expected_version !== undefined && body.expected_version !== null) {
        const currentVersion = Number(existing.version ?? 1);
        if (Number(body.expected_version) !== currentVersion) {
          throw new ConcurrencyConflictError(
            "Order was modified by another user. Please reload before saving.",
            currentVersion,
            { ...existing, version: currentVersion }
          );
        }
      }

      let nextBasic: number | null = null;
      let nextGstRate: number | null = null;
      let nextGstAmt: number | null = null;
      let nextTotal: number | null = null;

      if (computedItems) {
        const totals = computeOrderTotals(
          computedItems,
          body.gst_rate !== undefined ? body.gst_rate : existing.gst_rate ?? 18,
          existing.basic_value
        );
        nextBasic = totals.basic_value;
        nextGstRate = totals.gst_rate;
        nextGstAmt = totals.gst_amount;
        nextTotal = totals.total_order_value;
      } else if (body.basic_value !== undefined || body.gst_rate !== undefined) {
        const totals = computeOrderTotals(
          [],
          body.gst_rate !== undefined ? body.gst_rate : existing.gst_rate ?? 18,
          body.basic_value !== undefined ? body.basic_value : existing.basic_value
        );
        nextBasic = totals.basic_value;
        nextGstRate = totals.gst_rate;
        nextGstAmt = totals.gst_amount;
        nextTotal = totals.total_order_value;
      }

      if (body.order_status === "Financially Closed") {
        const pRes = await client.query(
          `SELECT COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0)::numeric AS paid FROM finance_customer_payments fcp WHERE fcp.order_id=$1`,
          [id]
        );
        const paid = Number(pRes.rows[0]?.paid || 0);
        const targetTotal = nextTotal !== null ? nextTotal : Number(existing.total_order_value);
        if (paid + 1 < targetTotal) {
          return {
            status: 400 as const,
            body: { error: "Cannot mark Financially Closed while outstanding balance remains." },
          };
        }
      }

      const updRes = await client.query(
        `UPDATE finance_orders SET
           order_status = COALESCE($1, order_status),
           invoice_status = COALESCE($2, invoice_status),
           tax_invoice_number = COALESCE($3, tax_invoice_number),
           completion_date = COALESCE($4, completion_date),
           remarks = COALESCE($5, remarks),
           project_name = COALESCE($6, project_name),
           project_description = COALESCE($7, project_description),
           customer_po_no = COALESCE($8, customer_po_no),
           customer_po_date = COALESCE($9, customer_po_date),
           pi_number = COALESCE($10, pi_number),
           basic_value = COALESCE($11, basic_value),
           gst_rate = COALESCE($12, gst_rate),
           gst_amount = COALESCE($13, gst_amount),
           total_order_value = COALESCE($14, total_order_value),
           execution_status = COALESCE($15, execution_status),
           billing_type = COALESCE($16, billing_type),
           customer_gstin = COALESCE($17, customer_gstin),
           place_of_supply = COALESCE($18, place_of_supply),
           updated_by = $19,
           updated_at = CURRENT_TIMESTAMP,
           version = COALESCE(version, 1) + 1
         WHERE id = $20
         RETURNING version`,
        [
          body.order_status || null,
          body.invoice_status || null,
          nextTaxInvNo,
          body.completion_date !== undefined ? body.completion_date : null,
          body.remarks !== undefined ? body.remarks : null,
          nextProjectName,
          body.project_description !== undefined ? body.project_description : null,
          nextCustPoNo,
          body.customer_po_date !== undefined ? body.customer_po_date : null,
          nextPiNumber,
          nextBasic,
          nextGstRate,
          nextGstAmt,
          nextTotal,
          body.execution_status || null,
          body.billing_type || null,
          body.customer_gstin !== undefined ? String(body.customer_gstin).trim().toUpperCase() : null,
          body.place_of_supply || null,
          String(auth.user.email || "").slice(0, 150),
          id,
        ]
      );

      if (computedItems) {
        await client.query(`DELETE FROM finance_order_items WHERE order_id = $1`, [id]);
        for (let idx = 0; idx < computedItems.length; idx++) {
          const it = computedItems[idx];
          await client.query(
            `INSERT INTO finance_order_items (
              id, order_id, product_name, category, qty, selling_price, sales_value,
              manufacturing_cost, installation_cost, other_cost, total_cost, gross_profit, profit_pct, sort_order
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              `foi_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
              id,
              it.product_name,
              it.category,
              it.qty,
              it.selling_price,
              it.sales_value,
              it.manufacturing_cost,
              it.installation_cost,
              it.other_cost,
              it.total_cost,
              it.gross_profit,
              it.profit_pct,
              idx,
            ]
          );
        }
      }

      return {
        status: 200 as const,
        body: { success: true, version: Number(updRes.rows[0]?.version ?? 1) },
        orderNo: existing.order_no,
      };
    });

    if (txResult.status !== 200) {
      return NextResponse.json(txResult.body, { status: txResult.status });
    }

    await logAudit(auth.user.userId, "FINANCE_ORDER_UPDATED", { orderNo: txResult.orderNo, order_status: body.order_status }, { actorName: auth.user.name, module: "finance_orders", recordRef: txResult.orderNo, outcome: "SUCCESS" });
    return NextResponse.json(txResult.body);
  } catch (err: any) {
    return mapFinanceOrderDbError(err, "Failed to update order.");
  }
}

export async function PATCH(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Origin CSRF check failed." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  if (!hasPermission(auth.user, "finance.orders") && !hasPermission(auth.user, "projects.manage") && auth.user.role !== "Admin") {
    return NextResponse.json({ error: "Forbidden: Order update permission required." }, { status: 403 });
  }
  try {
    await initDb();
    const body = await req.json();
    const id = String(body.id || "").trim();
    const nextExecStatus = body.execution_status ? String(body.execution_status).trim() : null;
    if (!id || !nextExecStatus) {
      return NextResponse.json({ error: "Order id and execution_status are required." }, { status: 400 });
    }
    const ALLOWED_EXEC = new Set(["Pending", "In Engineering", "In Procurement", "In Production", "Ready for Dispatch", "Dispatched", "Installed", "Delivered", "Completed", "On Hold"]);
    if (!ALLOWED_EXEC.has(nextExecStatus)) {
      return NextResponse.json({ error: "Invalid execution status." }, { status: 400 });
    }
    const expectedVersion = body.expected_version !== undefined ? Number(body.expected_version) : undefined;
    const res = await withTransaction(async (client) => {
      const exRes = await client.query(`SELECT id, order_no, COALESCE(version, 1) AS version, execution_status FROM finance_orders WHERE id = $1 FOR UPDATE`, [id]);
      const ex = exRes.rows[0];
      if (!ex) return { status: 404 as const, body: { error: "Order not found." } };
      const curVer = Number(ex.version || 1);
      if (expectedVersion !== undefined && expectedVersion !== curVer) {
        return { status: 409 as const, body: { error: `Order modified elsewhere (v${curVer}). Refresh and retry.`, code: "VERSION_CONFLICT" } };
      }
      const upd = await client.query(
        `UPDATE finance_orders SET execution_status = $1, version = COALESCE(version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING version`,
        [nextExecStatus, id]
      );
      return { status: 200 as const, body: { success: true, execution_status: nextExecStatus, version: Number(upd.rows[0]?.version || curVer + 1) }, orderNo: ex.order_no, prev: ex.execution_status };
    });
    if (res.status !== 200) return NextResponse.json(res.body, { status: res.status });
    await logAudit(auth.user.userId, "FINANCE_ORDER_EXECUTION_UPDATED", { orderNo: res.orderNo, prev: res.prev, next: nextExecStatus }, { actorName: auth.user.name, module: "finance_orders", recordRef: res.orderNo, outcome: "SUCCESS" });
    return NextResponse.json(res.body);
  } catch (err: any) {
    return mapFinanceOrderDbError(err, "Failed to update execution status.");
  }
}
