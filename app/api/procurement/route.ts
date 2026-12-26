import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  allocateEntityNumber,
  assertUserPermittedForCompany,
  getPermittedCompanyIdsForUser,
  linkErpRecords,
  recordEntityTimeline,
} from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { assertPeriodOpen, buildSupplierBillVoucherLines, postBalancedVoucher, roundMoney } from "@/lib/accounting-engine";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

function canViewProc(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "purchase_order.view_all") ||
    hasPermission(user, "purchase_order.view_own") ||
    hasPermission(user, "store.view")
  );
}

function canEditProc(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "purchase_order.create") ||
    hasPermission(user, "store.manage")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewProc(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Procurement access required." }, { status: 403 });
  }

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
  const compArgs = permittedCompanies ? [permittedCompanies] : [];

  const [prs, rfqs, rfqQuotes, grns, supplierInvoices, returns] = await Promise.all([
    query(
      permittedCompanies
        ? `SELECT * FROM purchase_requisitions WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM purchase_requisitions ORDER BY created_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM purchase_rfqs WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM purchase_rfqs ORDER BY created_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM purchase_rfq_quotes WHERE rfq_id IN (SELECT id FROM purchase_rfqs WHERE company_id = ANY($1::text[])) ORDER BY created_at DESC LIMIT 200`
        : `SELECT * FROM purchase_rfq_quotes ORDER BY created_at DESC LIMIT 200`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM purchase_grns WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM purchase_grns ORDER BY created_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM supplier_invoices WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM supplier_invoices ORDER BY created_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM purchase_returns WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM purchase_returns ORDER BY created_at DESC LIMIT 100`,
      compArgs
    ).catch(() => null),
  ]);

  return NextResponse.json({
    prs: prs?.rows || [],
    rfqs: rfqs?.rows || [],
    rfqQuotes: rfqQuotes?.rows || [],
    grns: grns?.rows || [],
    supplierInvoices: supplierInvoices?.rows || [],
    returns: returns?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canEditProc(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Procurement permission required." }, { status: 403 });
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
  const isAdmin = isCanonicalAdminSubject(auth.user);

  if (action === "create_pr") {
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return NextResponse.json({ error: "At least one requisition item is required." }, { status: 400 });
    }
    const { number: prNumber } = await allocateEntityNumber(null, {
      companyId,
      entityType: "purchase_requisition",
      prefix: "PR",
    });
    const id = `pr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO purchase_requisitions (
         id, workspace_id, company_id, pr_number, project_id, work_order_id,
         department, requested_by, required_by_date, priority, status, items, remarks
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        prNumber,
        body.projectId || null,
        body.workOrderId || null,
        String(body.department || "Operations"),
        auth.user.email,
        String(body.requiredByDate || ""),
        String(body.priority || "Normal"),
        body.submit ? "Pending Approval" : "Draft",
        JSON.stringify(items),
        String(body.remarks || ""),
      ]
    );
    if (body.projectId) {
      await linkErpRecords({
        companyId,
        sourceType: "project",
        sourceId: body.projectId,
        targetType: "requisition",
        targetId: id,
        targetRef: prNumber,
        relationshipType: "pr_for_project",
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
    }
    await logAudit(auth.user.userId, "PR_CREATED", { id, prNumber }, { actorName: auth.user.name, module: "procurement", recordRef: prNumber, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, pr: res?.rows[0] });
  }

  if (action === "approve_pr") {
    if (!isAdmin && !hasPermission(auth.user, "purchase_order.approve")) {
      return NextResponse.json({ error: "Forbidden: PR approval requires Admin or approver permission." }, { status: 403 });
    }
    const id = String(body.id || "").trim();
    const res = await query(
      `UPDATE purchase_requisitions
       SET status = 'Approved', approved_by = $1, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING *`,
      [auth.user.email, id]
    );
    if (!res?.rows[0]) return NextResponse.json({ error: "PR not found." }, { status: 404 });
    return NextResponse.json({ success: true, pr: res.rows[0] });
  }

  if (action === "create_rfq") {
    const title = String(body.title || "").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    if (!title || items.length === 0) {
      return NextResponse.json({ error: "RFQ title and items are required." }, { status: 400 });
    }
    const { number: rfqNumber } = await allocateEntityNumber(null, {
      companyId,
      entityType: "purchase_rfq",
      prefix: "RFQ",
    });
    const id = `rfq_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO purchase_rfqs (
         id, workspace_id, company_id, rfq_number, pr_id, title, due_date, status, items, invited_vendor_ids, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Open',$8::jsonb,$9::jsonb,$10)
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        rfqNumber,
        body.prId || null,
        title,
        String(body.dueDate || ""),
        JSON.stringify(items),
        JSON.stringify(Array.isArray(body.invitedVendorIds) ? body.invitedVendorIds : []),
        auth.user.email,
      ]
    );
    if (body.prId) {
      await query(`UPDATE purchase_requisitions SET status = 'Converted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [
        body.prId,
      ]);
    }
    await logAudit(auth.user.userId, "RFQ_CREATED", { id, rfqNumber }, { actorName: auth.user.name, module: "procurement", recordRef: rfqNumber, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, rfq: res?.rows[0] });
  }

  if (action === "add_rfq_quote") {
    const rfqId = String(body.rfqId || "").trim();
    const vendorId = String(body.vendorId || "").trim();
    const vendorName = String(body.vendorName || "").trim();
    if (!rfqId || !vendorId) {
      return NextResponse.json({ error: "rfqId and vendorId are required." }, { status: 400 });
    }
    const id = `rfqq_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO purchase_rfq_quotes (
         id, rfq_id, vendor_id, vendor_name, quote_ref, unit_prices, total_amount,
         lead_time_days, payment_terms, warranty_terms, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        id,
        rfqId,
        vendorId,
        vendorName,
        String(body.quoteRef || ""),
        JSON.stringify(Array.isArray(body.unitPrices) ? body.unitPrices : []),
        Number(body.totalAmount || 0),
        Number(body.leadTimeDays || 7),
        String(body.paymentTerms || ""),
        String(body.warrantyTerms || ""),
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    await query(`UPDATE purchase_rfqs SET status = 'Comparing', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rfqId]);
    return NextResponse.json({ success: true, quote: res?.rows[0] });
  }

  if (action === "select_rfq_quote") {
    const rfqId = String(body.rfqId || "").trim();
    const quoteId = String(body.quoteId || "").trim();
    const reason = String(body.selectionReason || "").trim();
    if (!rfqId || !quoteId || reason.length < 3) {
      return NextResponse.json({ error: "rfqId, quoteId, and selectionReason are required." }, { status: 400 });
    }
    await query(`UPDATE purchase_rfq_quotes SET is_selected = (id = $1) WHERE rfq_id = $2`, [quoteId, rfqId]);
    const rfqRes = await query(
      `UPDATE purchase_rfqs
       SET status = 'Awarded', selected_quote_id = $1, selection_reason = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3
       RETURNING *`,
      [quoteId, reason, rfqId]
    );
    await logAudit(auth.user.userId, "RFQ_QUOTE_SELECTED", { rfqId, quoteId, reason }, { actorName: auth.user.name, module: "procurement", recordRef: rfqId, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, rfq: rfqRes?.rows[0] });
  }

  if (action === "convert_to_po") {
    await ensureEnterpriseConnectivitySchema();
    const prId = body.prId ? String(body.prId).trim() : null;
    const rfqId = body.rfqId ? String(body.rfqId).trim() : null;
    let vendorId = String(body.vendorId || "").trim();
    let vendorName = String(body.vendorName || "").trim();
    let itemsList: any[] = [];
    let linkedProjectId: string | null = body.projectId ? String(body.projectId) : null;
    let linkedOrderId: string | null = body.financeOrderId ? String(body.financeOrderId) : null;

    if (rfqId) {
      const rRes = await query(`SELECT * FROM purchase_rfqs WHERE id = $1 LIMIT 1`, [rfqId]);
      const rfq = rRes?.rows?.[0];
      if (!rfq) return NextResponse.json({ error: "RFQ not found." }, { status: 404 });
      if (rfq.selected_quote_id) {
        const qRes = await query(`SELECT * FROM purchase_rfq_quotes WHERE id = $1 LIMIT 1`, [rfq.selected_quote_id]);
        const qRow = qRes?.rows?.[0];
        if (qRow) {
          vendorId = vendorId || qRow.vendor_id;
          vendorName = vendorName || qRow.vendor_name;
          if (Array.isArray(qRow.unit_prices) && qRow.unit_prices.length > 0) itemsList = qRow.unit_prices;
        }
      }
      if (itemsList.length === 0 && Array.isArray(rfq.items)) itemsList = rfq.items;
    } else if (prId) {
      const pRes = await query(`SELECT * FROM purchase_requisitions WHERE id = $1 LIMIT 1`, [prId]);
      const pr = pRes?.rows?.[0];
      if (!pr) return NextResponse.json({ error: "Purchase Requisition not found." }, { status: 404 });
      if (pr.status !== "Approved" && !isAdmin) {
        return NextResponse.json({ error: "PR must be Approved before converting to PO." }, { status: 400 });
      }
      itemsList = Array.isArray(pr.items) ? pr.items : [];
      linkedProjectId = linkedProjectId || pr.project_id || null;
    }

    if (!vendorName && vendorId) {
      const vRes = await query(`SELECT name FROM vendors WHERE id = $1 LIMIT 1`, [vendorId]).catch(() => null);
      vendorName = String(vRes?.rows?.[0]?.name || "");
    }
    if (!vendorName) return NextResponse.json({ error: "Vendor selection required to create Purchase Order." }, { status: 400 });

    const { number: poNumber } = await allocateEntityNumber(null, { companyId, entityType: "purchase_order", prefix: "PO" });
    const poId = `po_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const totalVal = itemsList.reduce((s: number, it: any) => s + Number(it.total || (Number(it.qty || 1) * Number(it.unit_price || it.rate || 0))), 0);
    const poData = {
      po_number: poNumber,
      po_date: getCurrentBusinessDate(),
      vendor_id: vendorId || null,
      vendor_name: vendorName,
      items: itemsList.map((it: any) => ({
        description: it.description || it.itemName || "Material",
        qty: Number(it.qty || 1),
        unit: it.uom || "Nos",
        rate: Number(it.unit_price || it.rate || 0),
        amount: Number(it.total || (Number(it.qty || 1) * Number(it.unit_price || it.rate || 0))),
      })),
      total: Number(totalVal.toFixed(2)),
      source_pr_id: prId,
      source_rfq_id: rfqId,
    };

    const ins = await query(
      `INSERT INTO purchase_orders (
         id, po_number, po_date, vendor_id, vendor_name, total, status, approval_status,
         data, project_id, finance_order_id, submitted_by, submitted_at, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'Pending Approval','Pending Approval',$7::jsonb,$8,$9,$10,CURRENT_TIMESTAMP,$10)
       RETURNING *`,
      [poId, poNumber, poData.po_date, vendorId || null, vendorName, poData.total, JSON.stringify(poData), linkedProjectId, linkedOrderId, auth.user.email]
    );
    if (prId) await query(`UPDATE purchase_requisitions SET status = 'PO Created', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [prId]).catch(() => {});
    if (rfqId) await query(`UPDATE purchase_rfqs SET status = 'PO Created', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rfqId]).catch(() => {});
    await linkErpRecords({
      companyId,
      sourceType: rfqId ? "rfq" : "requisition",
      sourceId: rfqId || prId || poId,
      targetType: "purchase_order",
      targetId: poId,
      targetRef: poNumber,
      relationshipType: "converted_to_po",
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    await logAudit(auth.user.userId, "PO_CREATED_FROM_PROCUREMENT", { poId, poNumber, prId, rfqId }, { actorName: auth.user.name, module: "procurement", recordRef: poNumber, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, purchaseOrder: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "create_grn") {
    const poId = body.poId ? String(body.poId).trim() : null;
    if (poId) {
      const poCheck = await query(`SELECT id, po_number, approval_status FROM purchase_orders WHERE id = $1 LIMIT 1`, [poId]);
      if (poCheck?.rows[0] && poCheck.rows[0].approval_status !== "Approved") {
        return NextResponse.json(
          { error: `PO ${poCheck.rows[0].po_number} must be Admin-Approved before recording GRN receipt.` },
          { status: 403 }
        );
      }
    }
    const items = Array.isArray(body.items) ? body.items : [];
    const warehouseId = String(body.warehouseId || "wh_main").trim();
    const grnType = String(body.grnType || "Goods");
    const { number: grnNumber } = await allocateEntityNumber(null, {
      companyId,
      entityType: "purchase_grn",
      prefix: grnType === "Service Acceptance" ? "SAC" : "GRN",
    });
    const grnId = `grn_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const status = String(body.status || "Accepted");

    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let stockPosted = false;
      if (status === "Accepted" && grnType === "Goods" && Boolean(body.postStockNow ?? true)) {
        for (let idx = 0; idx < items.length; idx++) {
          const it = items[idx];
          const itemId = String(it.itemId || "").trim();
          const acceptedQty = Number(it.acceptedQty ?? it.qty ?? 0);
          if (!itemId || acceptedQty <= 0) continue;
          const idemKey = `grn_post_${grnId}_${idx}`;
          const dup = await client.query(`SELECT id FROM stock_movements WHERE idempotency_key = $1`, [idemKey]);
          if (dup.rows.length > 0) continue;

          const balRes = await client.query(
            `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
            [warehouseId, itemId]
          );
          const curBal = Number(balRes.rows[0]?.quantity_on_hand || 0);
          const curCost = Number(balRes.rows[0]?.avg_unit_cost || 0);
          const uCost = Number(it.unitCost || curCost || 0);
          const nextBal = Number((curBal + acceptedQty).toFixed(3));
          const prevPosQty = Math.max(0, curBal);
          const nextCost =
            uCost > 0 && prevPosQty + acceptedQty > 0
              ? Number(((prevPosQty * curCost + acceptedQty * uCost) / (prevPosQty + acceptedQty)).toFixed(2))
              : curCost;
          const balId = balRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

          await client.query(
            `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, avg_unit_cost, updated_at)
             VALUES ($1,$2,$3,$4,$4,$5,CURRENT_TIMESTAMP)
             ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
               quantity_on_hand = $4,
               available_qty = $4 - stock_balances.reserved_qty,
               avg_unit_cost = $5,
               updated_at = CURRENT_TIMESTAMP`,
            [balId, warehouseId, itemId, nextBal, nextCost]
          );
          await client.query(
            `INSERT INTO stock_movements (
               id, workspace_id, company_id, warehouse_id, item_id, movement_type, qty_delta,
               unit_cost, reference_type, reference_id, reference_no, idempotency_key, notes, created_by
             ) VALUES ($1,$2,$3,$4,$5,'GRN Receipt',$6,$7,'grn',$8,$9,$10,$11,$12)`,
            [
              `sm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
              DEFAULT_WORKSPACE_ID,
              companyId,
              warehouseId,
              itemId,
              acceptedQty,
              uCost,
              grnId,
              grnNumber,
              idemKey,
              `GRN receipt against ${body.poNumber || poId || "Direct"}`,
              auth.user.email,
            ]
          );
        }
        stockPosted = true;
      }

      const grnRes = await client.query(
        `INSERT INTO purchase_grns (
           id, workspace_id, company_id, grn_number, po_id, po_number, vendor_id, vendor_name,
           warehouse_id, received_date, challan_no, invoice_no, grn_type, status, items,
           stock_posted, received_by, inspected_by, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19)
         RETURNING *`,
        [
          grnId,
          DEFAULT_WORKSPACE_ID,
          companyId,
          grnNumber,
          poId,
          String(body.poNumber || ""),
          body.vendorId || null,
          String(body.vendorName || ""),
          warehouseId,
          String(body.receivedDate || new Date().toISOString().slice(0, 10)),
          String(body.challanNo || ""),
          String(body.invoiceNo || ""),
          grnType,
          status,
          JSON.stringify(items),
          stockPosted,
          auth.user.email,
          status === "Accepted" ? auth.user.email : null,
          String(body.notes || ""),
        ]
      );
      if (poId) {
        await client.query(`UPDATE purchase_orders SET grn_status = $1 WHERE id = $2`, [status, poId]).catch(() => {});
      }
      await client.query("COMMIT");
      await logAudit(auth.user.userId, "GRN_CREATED", { grnId, grnNumber, poId, stockPosted }, { actorName: auth.user.name, module: "procurement", recordRef: grnNumber, outcome: "SUCCESS" });
      if (status === "Accepted") {
        await triggerDomainAutomationEvent({
          event: "material.received",
          companyId,
          entityType: "grn",
          entityId: grnId,
          entityRef: grnNumber,
          actorUserId: auth.user.userId,
          actorName: auth.user.name,
          details: { poId, vendorName: body.vendorName || "" },
        }).catch(() => {});
      }
      return NextResponse.json({ success: true, grn: grnRes.rows[0] });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Failed to create GRN." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === "create_supplier_invoice") {
    const invoiceNo = String(body.invoiceNo || "").trim();
    const vendorId = String(body.vendorId || "").trim();
    if (!invoiceNo || !vendorId) {
      return NextResponse.json({ error: "vendorId and invoiceNo are required." }, { status: 400 });
    }
    const invoiceDate = String(body.invoiceDate || getCurrentBusinessDate()).slice(0, 10);
    const subtotal = roundMoney(Number(body.subtotal || 0));
    const taxAmount = roundMoney(Number(body.taxAmount || 0));
    const totalAmount = roundMoney(Number(body.totalAmount || subtotal + taxAmount));
    const fyCode = getFYFromDate(invoiceDate);

    let matchStatus = "Pending";
    let varianceNotes = "";
    if (body.poId && body.grnId) {
      const poRes = await query(`SELECT total, approval_status FROM purchase_orders WHERE id = $1`, [body.poId]);
      const grnRes = await query(`SELECT status, items FROM purchase_grns WHERE id = $1`, [body.grnId]);
      const prevBilledRes = await query(
        `SELECT COALESCE(SUM(total_amount), 0)::numeric AS prev_billed FROM supplier_invoices WHERE po_id = $1 AND COALESCE(status,'Posted') <> 'Cancelled'`,
        [body.poId]
      );
      const poTotal = Number(poRes?.rows[0]?.total || 0);
      const cumulativeBilled = Number(prevBilledRes?.rows[0]?.prev_billed || 0) + totalAmount;
      const grnStatus = grnRes?.rows[0]?.status || "";
      if (poRes?.rows[0]?.approval_status !== "Approved") {
        matchStatus = "Variance";
        varianceNotes = "PO is not Admin-approved.";
      } else if (grnStatus !== "Accepted") {
        matchStatus = "Variance";
        varianceNotes = `GRN status is ${grnStatus || "Missing"}.`;
      } else if (poTotal > 0 && cumulativeBilled > poTotal + 1.0) {
        matchStatus = "Variance";
        varianceNotes = `Cumulative billed ₹${cumulativeBilled.toFixed(2)} exceeds PO ₹${poTotal.toFixed(2)}.`;
      } else {
        matchStatus = "Matched";
        varianceNotes =
          poTotal > 0 && cumulativeBilled + 1 < poTotal
            ? `3-Way Match passed (Partial bill: cumulative ₹${cumulativeBilled.toFixed(2)} / PO ₹${poTotal.toFixed(2)}).`
            : "3-Way Match passed (PO + Accepted GRN + Invoice totals match within ₹1 rounding).";
      }
    }

    const id = `sinv_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assertPeriodOpen(client, invoiceDate);
      const res = await client.query(
        `INSERT INTO supplier_invoices (
           id, workspace_id, company_id, invoice_no, po_id, grn_id, vendor_id, vendor_name,
           invoice_date, fy_code, subtotal, tax_amount, total_amount, three_way_match_status, variance_notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [
          id,
          DEFAULT_WORKSPACE_ID,
          companyId,
          invoiceNo,
          body.poId || null,
          body.grnId || null,
          vendorId,
          String(body.vendorName || ""),
          invoiceDate,
          fyCode,
          subtotal,
          taxAmount,
          totalAmount,
          matchStatus,
          varianceNotes,
          auth.user.email,
        ]
      );
      await postBalancedVoucher(client, {
        entryDate: invoiceDate,
        voucherType: "Purchase",
        narration: `Supplier Invoice ${invoiceNo} — ${String(body.vendorName || vendorId)}`,
        referenceType: "supplier_invoice",
        referenceId: id,
        companyId,
        createdBy: auth.user.email,
        lines: buildSupplierBillVoucherLines({
          vendorId,
          vendorName: String(body.vendorName || "Supplier"),
          subtotal,
          eligibleItc: taxAmount,
          ineligibleOrNonGstTax: 0,
          totalAmount,
        }),
      });
      await client.query("COMMIT");
      await recordEntityTimeline({
        companyId,
        entityType: "purchase_order",
        entityId: body.poId || id,
        eventType: "THREE_WAY_MATCH",
        summary: `Supplier invoice ${invoiceNo} recorded (${matchStatus})`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
      await logAudit(auth.user.userId, "SUPPLIER_INVOICE_CREATED", { id, invoiceNo, totalAmount, matchStatus }, { actorName: auth.user.name, module: "procurement", recordRef: invoiceNo, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, invoice: res.rows[0] });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      if (e?.code === "23505") {
        return NextResponse.json({ error: `Duplicate supplier invoice ${invoiceNo} for this vendor.` }, { status: 409 });
      }
      const status = e?.status || (/locked|closed/i.test(String(e?.message || "")) ? 403 : 500);
      return NextResponse.json({ error: e?.message || "Failed to record supplier invoice." }, { status });
    } finally {
      client.release();
    }
  }

  if (action === "create_purchase_return") {
    const items = Array.isArray(body.items) ? body.items : [];
    const warehouseId = String(body.warehouseId || "wh_main").trim();
    const { number: returnNumber } = await allocateEntityNumber(null, {
      companyId,
      entityType: "purchase_return",
      prefix: "PRTN",
    });
    const retId = `pret_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const debitNoteAmount = roundMoney(Number(body.debitNoteAmount || 0));
    const returnDate = String(body.returnDate || getCurrentBusinessDate()).slice(0, 10);
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assertPeriodOpen(client, returnDate);
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        const itemId = String(it.itemId || "").trim();
        const retQty = Math.abs(Number(it.qty || 0));
        if (!itemId || retQty <= 0) continue;
        const balRes = await client.query(
          `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
          [warehouseId, itemId]
        );
        const curBal = Number(balRes.rows[0]?.quantity_on_hand || 0);
        if (curBal < retQty) {
          await client.query("ROLLBACK");
          return NextResponse.json(
            { error: `Cannot return ${retQty} units; only ${curBal} on hand.` },
            { status: 400 }
          );
        }
        const nextBal = curBal - retQty;
        await client.query(
          `UPDATE stock_balances SET quantity_on_hand = $1, available_qty = $1 - reserved_qty, updated_at = CURRENT_TIMESTAMP
           WHERE warehouse_id = $2 AND item_id = $3`,
          [nextBal, warehouseId, itemId]
        );
        await client.query(
          `INSERT INTO stock_movements (
             id, workspace_id, company_id, warehouse_id, item_id, movement_type, qty_delta,
             unit_cost, reference_type, reference_id, reference_no, idempotency_key, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,'Return',$6,$7,'purchase_return',$8,$9,$10,$11,$12)`,
          [
            `sm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
            DEFAULT_WORKSPACE_ID,
            companyId,
            warehouseId,
            itemId,
            -retQty,
            Number(it.unitCost || 0),
            retId,
            returnNumber,
            `prtn_${retId}_${idx}`,
            String(body.reason || "Purchase Return / Debit Note"),
            auth.user.email,
          ]
        );
      }
      const res = await client.query(
        `INSERT INTO purchase_returns (
           id, workspace_id, company_id, return_number, grn_id, po_id, vendor_id, vendor_name,
           warehouse_id, return_date, reason, items, debit_note_amount, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14)
         RETURNING *`,
        [
          retId,
          DEFAULT_WORKSPACE_ID,
          companyId,
          returnNumber,
          body.grnId || null,
          body.poId || null,
          body.vendorId || null,
          String(body.vendorName || ""),
          warehouseId,
          returnDate,
          String(body.reason || ""),
          JSON.stringify(items),
          debitNoteAmount,
          auth.user.email,
        ]
      );
      if (debitNoteAmount > 0) {
        const retTax = roundMoney(Number(body.taxAmount || 0));
        const retSub = roundMoney(debitNoteAmount - retTax);
        await postBalancedVoucher(client, {
          entryDate: returnDate,
          voucherType: "Debit Note",
          narration: `Purchase Return ${returnNumber} — ${String(body.vendorName || "Supplier")}`,
          referenceType: "purchase_return",
          referenceId: retId,
          companyId,
          createdBy: auth.user.email,
          lines: buildSupplierBillVoucherLines({
            vendorId: body.vendorId || null,
            vendorName: String(body.vendorName || "Supplier"),
            subtotal: retSub,
            eligibleItc: retTax,
            ineligibleOrNonGstTax: 0,
            totalAmount: debitNoteAmount,
            isDebitNote: true,
          }),
        });
      }
      await client.query("COMMIT");
      await logAudit(auth.user.userId, "PURCHASE_RETURN_CREATED", { retId, returnNumber, debitNoteAmount }, { actorName: auth.user.name, module: "procurement", recordRef: returnNumber, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, purchaseReturn: res.rows[0] });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Failed to record purchase return." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  return NextResponse.json({ error: "Unsupported procurement action." }, { status: 400 });
}
