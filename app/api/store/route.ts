import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser, recordEntityTimeline } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

function canViewStore(user: any) {
  return (
    isCanonicalAdminSubject(user) ||
    hasPermission(user, "store.view") ||
    hasPermission(user, "store.manage") ||
    hasPermission(user, "manufacture.view") ||
    hasPermission(user, "purchase_order.view_all")
  );
}

function canManageStore(user: any) {
  return isCanonicalAdminSubject(user) || hasPermission(user, "store.manage");
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canViewStore(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Store access required." }, { status: 403 });
  }
  await ensureEnterpriseConnectivitySchema();

  const q = String(req.nextUrl.searchParams.get("q") || "").trim();
  const warehouseId = String(req.nextUrl.searchParams.get("warehouseId") || "").trim();
  const orderId = String(req.nextUrl.searchParams.get("orderId") || "").trim();
  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

  const whWhere = ["is_active = true"];
  const whParams: any[] = [];
  if (permittedCompanies) {
    whParams.push(permittedCompanies);
    whWhere.push(`company_id = ANY($${whParams.length}::text[])`);
  }

  const itWhere = ["is_active = true"];
  const itParams: any[] = [];
  if (permittedCompanies) {
    itParams.push(permittedCompanies);
    itWhere.push(`company_id = ANY($${itParams.length}::text[])`);
  }
  if (q) {
    itParams.push(`%${q}%`);
    itWhere.push(`(sku ILIKE $${itParams.length} OR name ILIKE $${itParams.length} OR category ILIKE $${itParams.length} OR hsn_sac ILIKE $${itParams.length})`);
  }

  const sbWhere: string[] = [];
  const sbParams: any[] = [];
  if (permittedCompanies) {
    sbParams.push(permittedCompanies);
    sbWhere.push(`im.company_id = ANY($${sbParams.length}::text[])`);
  }
  if (warehouseId) {
    sbParams.push(warehouseId);
    sbWhere.push(`sb.warehouse_id = $${sbParams.length}`);
  }

  const smWhere: string[] = [];
  const smParams: any[] = [];
  if (permittedCompanies) {
    smParams.push(permittedCompanies);
    smWhere.push(`sm.company_id = ANY($${smParams.length}::text[])`);
  }
  if (orderId) {
    smParams.push(orderId);
    smWhere.push(`sm.finance_order_id = $${smParams.length}`);
  }

  const [warehousesRes, itemsRes, balancesRes, movementsRes, reservationsRes] = await Promise.all([
    query(`SELECT * FROM warehouses WHERE ${whWhere.join(" AND ")} ORDER BY is_default DESC, name ASC`, whParams).catch(() => null),
    query(`SELECT * FROM items_master WHERE ${itWhere.join(" AND ")} ORDER BY name ASC LIMIT 300`, itParams).catch(() => null),
    query(
      `SELECT sb.*, im.sku, im.name AS item_name, im.hsn_sac, im.uom, im.reorder_level, im.min_stock, im.item_type,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM stock_balances sb
       JOIN items_master im ON im.id = sb.item_id
       JOIN warehouses w ON w.id = sb.warehouse_id
       ${sbWhere.length ? `WHERE ${sbWhere.join(" AND ")}` : ""}
       ORDER BY im.name ASC`,
      sbParams
    ).catch(() => null),
    query(
      `SELECT sm.*, im.sku, im.name AS item_name, im.uom, w.name AS warehouse_name
       FROM stock_movements sm
       JOIN items_master im ON im.id = sm.item_id
       JOIN warehouses w ON w.id = sm.warehouse_id
       ${smWhere.length ? `WHERE ${smWhere.join(" AND ")}` : ""}
       ORDER BY sm.created_at DESC
       LIMIT 200`,
      smParams
    ).catch(() => null),
    query(
      (() => {
        const srWhere: string[] = [];
        if (orderId) srWhere.push(`sr.finance_order_id = $1`);
        if (permittedCompanies) srWhere.push(`im.company_id = ANY($${orderId ? 2 : 1}::text[])`);
        return `SELECT sr.*, im.sku, im.name AS item_name, im.uom, w.name AS warehouse_name
         FROM stock_reservations sr
         JOIN items_master im ON im.id = sr.item_id
         LEFT JOIN warehouses w ON w.id = sr.warehouse_id
         ${srWhere.length ? `WHERE ${srWhere.join(" AND ")}` : ""}
         ORDER BY sr.created_at DESC LIMIT 150`;
      })(),
      [...(orderId ? [orderId] : []), ...(permittedCompanies ? [permittedCompanies] : [])]
    ).catch(() => ({ rows: [] })),
  ]);

  const hideCost = !isCanonicalAdminSubject(auth.user) && Boolean(auth.user.confidentialFields?.hide_manufacturing_cost);
  const rawItems = itemsRes?.rows || [];
  const rawBalances = balancesRes?.rows || [];
  const totalByItem = new Map<string, number>();
  let totalInventoryValue = 0;
  for (const b of rawBalances) {
    const onHand = Number(b.quantity_on_hand || 0);
    totalByItem.set(b.item_id, (totalByItem.get(b.item_id) || 0) + onHand);
    if (onHand > 0) {
      totalInventoryValue += onHand * Number(b.avg_unit_cost || 0);
    }
  }
  const redactItemCost = (row: any) => {
    if (!hideCost || !row) return row;
    const copy = { ...row };
    delete copy.standard_cost;
    delete copy.purchase_price;
    delete copy.last_purchase_price;
    delete copy.moving_avg_cost;
    delete copy.avg_unit_cost;
    delete copy.unit_cost;
    return copy;
  };
  const items = rawItems.map(redactItemCost);
  const balances = rawBalances.map(redactItemCost);
  const lowStockAlerts = items
    .map((it: any) => ({
      ...it,
      total_on_hand: totalByItem.get(it.id) || 0,
    }))
    .filter((it: any) => Number(it.reorder_level || 0) > 0 && it.total_on_hand <= Number(it.reorder_level || 0));

  return NextResponse.json({
    warehouses: warehousesRes?.rows || [],
    items,
    balances,
    movements: (movementsRes?.rows || []).map(redactItemCost),
    reservations: reservationsRes?.rows || [],
    lowStockAlerts,
    ...(hideCost ? {} : { totalInventoryValue: Number(totalInventoryValue.toFixed(2)) }),
    valuationMethod: "Weighted Average",
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canManageStore(auth.user)) {
    return NextResponse.json({ error: "Forbidden: store.manage permission required." }, { status: 403 });
  }
  await ensureEnterpriseConnectivitySchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const compCheck = await assertUserPermittedForCompany(auth.user, String(body.companyId || "primary"));
  if (!compCheck.ok) {
    return NextResponse.json({ error: compCheck.error }, { status: 403 });
  }
  void getPermittedCompanyIdsForUser;

  if (action === "upsert_warehouse") {
    const code = String(body.code || "").trim().toUpperCase();
    const name = String(body.name || "").trim();
    if (!code || !name) {
      return NextResponse.json({ error: "Warehouse code and name are required." }, { status: 400 });
    }
    const id = String(body.id || `wh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`);
    const res = await query(
      `INSERT INTO warehouses (id, workspace_id, company_id, code, name, address, city, state, is_default, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10)
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         name = EXCLUDED.name,
         address = EXCLUDED.address,
         city = EXCLUDED.city,
         state = EXCLUDED.state,
         is_default = EXCLUDED.is_default
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        String(body.companyId || "primary"),
        code,
        name,
        String(body.address || ""),
        String(body.city || ""),
        String(body.state || ""),
        Boolean(body.isDefault),
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "STORE_WAREHOUSE_SAVED", { id, code, name }, { actorName: auth.user.name, module: "store", recordRef: code, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, warehouse: res?.rows[0] });
  }

  if (action === "upsert_item") {
    const sku = String(body.sku || "").trim().toUpperCase();
    const name = String(body.name || "").trim();
    if (!sku || !name) {
      return NextResponse.json({ error: "Item SKU and name are required." }, { status: 400 });
    }
    const id = String(body.id || `itm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
    const res = await query(
      `INSERT INTO items_master (
         id, workspace_id, company_id, sku, name, description, category, hsn_sac, uom,
         item_type, reorder_level, min_stock, standard_cost, sale_price, tax_rate,
         preferred_vendor_id, is_active, created_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,true,$17,CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         sku = EXCLUDED.sku,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         category = EXCLUDED.category,
         hsn_sac = EXCLUDED.hsn_sac,
         uom = EXCLUDED.uom,
         item_type = EXCLUDED.item_type,
         reorder_level = EXCLUDED.reorder_level,
         min_stock = EXCLUDED.min_stock,
         standard_cost = EXCLUDED.standard_cost,
         sale_price = EXCLUDED.sale_price,
         tax_rate = EXCLUDED.tax_rate,
         preferred_vendor_id = EXCLUDED.preferred_vendor_id,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        String(body.companyId || "primary"),
        sku,
        name,
        String(body.description || ""),
        String(body.category || "General"),
        String(body.hsnSac || ""),
        String(body.uom || "Nos"),
        String(body.itemType || "Raw Material"),
        Number(body.reorderLevel || 0),
        Number(body.minStock || 0),
        Number(body.standardCost || 0),
        Number(body.salePrice || 0),
        Number(body.taxRate ?? 18),
        body.preferredVendorId || null,
        auth.user.email,
      ]
    ).catch((e: any) => {
      if (e?.code === "23505") return { duplicate: true };
      throw e;
    });
    if ((res as any)?.duplicate) {
      return NextResponse.json({ error: `Item SKU ${sku} already exists.` }, { status: 409 });
    }
    const item = (res as any)?.rows?.[0];
    await logAudit(auth.user.userId, "STORE_ITEM_SAVED", { id, sku, name }, { actorName: auth.user.name, module: "store", recordRef: sku, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, item });
  }

  if (action === "stock_movement") {
    const warehouseId = String(body.warehouseId || "wh_main").trim();
    const toWarehouseId = body.toWarehouseId ? String(body.toWarehouseId).trim() : null;
    const itemId = String(body.itemId || "").trim();
    const movementType = String(body.movementType || "").trim();
    const qty = Number(body.qty || 0);
    const unitCost = Number(body.unitCost || 0);
    const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : null;

    if (!itemId || !movementType || !Number.isFinite(qty) || qty === 0) {
      return NextResponse.json({ error: "itemId, movementType, and non-zero qty are required." }, { status: 400 });
    }

    // Controlled Stock Adjustments require approval unless Admin executes directly
    if (movementType === "Adjustment" && !isAdmin && !hasPermission(auth.user, "store.adjust_approve")) {
      const reqId = `car_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      await query(
        `INSERT INTO central_approval_requests (
           id, workspace_id, company_id, approval_kind, entity_type, entity_id, entity_ref,
           title, requested_by_user_id, requested_by_name, remarks, status
         ) VALUES ($1,$2,$3,'stock_adjustment','stock_adjustment',$4,$5,$6,$7,$8,$9,'Pending')`,
        [
          reqId,
          DEFAULT_WORKSPACE_ID,
          String(body.companyId || "primary"),
          itemId,
          warehouseId,
          `Stock Adjustment (${qty > 0 ? `+${qty}` : qty})`,
          auth.user.userId,
          auth.user.name || auth.user.email,
          String(body.notes || `Qty=${qty}, Cost=${unitCost}`),
        ]
      );
      return NextResponse.json({
        success: true,
        queuedForApproval: true,
        message: "Stock adjustment submitted to Approval Centre.",
      });
    }

    const settingRes = await query(
      `SELECT value_json FROM erp_business_settings WHERE setting_key = 'v3_approval_policies' LIMIT 1`,
      []
    ).catch(() => null);
    const allowNegative = Boolean(settingRes?.rows[0]?.value_json?.allowNegativeStock);

    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      if (idempotencyKey) {
        const dup = await client.query(`SELECT id FROM stock_movements WHERE idempotency_key = $1 LIMIT 1`, [
          idempotencyKey,
        ]);
        if (dup.rows.length > 0) {
          await client.query("ROLLBACK");
          return NextResponse.json({ success: true, duplicateIgnored: true });
        }
      }

      const isOrderOut =
        movementType === "Order Issue" ||
        movementType === "Production Issue" ||
        movementType === "Return" ||
        movementType === "Transfer Out" ||
        qty < 0;
      const isOrderReturn = movementType === "Order Return";
      const signedDelta = isOrderOut && !isOrderReturn ? -Math.abs(qty) : Math.abs(qty);

      const balRes = await client.query(
        `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
        [warehouseId, itemId]
      );
      const curBal = Number(balRes.rows[0]?.quantity_on_hand || 0);
      const curAvgCost = Number(balRes.rows[0]?.avg_unit_cost || unitCost || 0);
      const nextBal = Number((curBal + signedDelta).toFixed(3));

      if (nextBal < 0 && !allowNegative) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: `Insufficient stock in warehouse (${curBal} available, ${Math.abs(signedDelta)} required).` },
          { status: 400 }
        );
      }

      // Weighted Average Costing without corrupting fractional stock < 1
      let nextAvgCost = curAvgCost;
      if (signedDelta > 0 && unitCost > 0) {
        const prevPositiveQty = Math.max(0, curBal);
        const totalQtyForAvg = prevPositiveQty + signedDelta;
        nextAvgCost = totalQtyForAvg > 0
          ? Number(((prevPositiveQty * curAvgCost + signedDelta * unitCost) / totalQtyForAvg).toFixed(2))
          : Number(unitCost.toFixed(2));
      }

      const balId = balRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      await client.query(
        `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, avg_unit_cost, updated_at)
         VALUES ($1,$2,$3,$4,$4,$5,CURRENT_TIMESTAMP)
         ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
           quantity_on_hand = $4,
           available_qty = $4 - stock_balances.reserved_qty,
           avg_unit_cost = $5,
           updated_at = CURRENT_TIMESTAMP`,
        [balId, warehouseId, itemId, nextBal, nextAvgCost]
      );

      const effectiveMoveCost = unitCost > 0 ? unitCost : curAvgCost || nextAvgCost;
      const serialNumbers = Array.isArray(body.serialNumbers)
        ? body.serialNumbers.map((s: any) => String(s || "").trim()).filter(Boolean)
        : typeof body.serialNumbers === "string"
        ? body.serialNumbers.split(/[\n,;]+/).map((s: string) => s.trim()).filter(Boolean)
        : [];
      const financeOrderId = body.financeOrderId ? String(body.financeOrderId).trim() : null;

      const movId = `sm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      await client.query(
        `INSERT INTO stock_movements (
           id, workspace_id, company_id, warehouse_id, to_warehouse_id, item_id, movement_type,
           qty_delta, unit_cost, reference_type, reference_id, reference_no, finance_order_id, serial_numbers,
           valuation_method, idempotency_key, notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,'Weighted Average',$15,$16,$17)`,
        [
          movId,
          DEFAULT_WORKSPACE_ID,
          String(body.companyId || "primary"),
          warehouseId,
          toWarehouseId,
          itemId,
          movementType === "Transfer Out" && toWarehouseId ? "Transfer Out" : movementType,
          signedDelta,
          effectiveMoveCost,
          String(body.referenceType || (financeOrderId ? "finance_order" : "manual")),
          String(body.referenceId || financeOrderId || ""),
          String(body.referenceNo || ""),
          financeOrderId,
          JSON.stringify(serialNumbers),
          idempotencyKey,
          String(body.notes || ""),
          auth.user.email,
        ]
      );

      // Atomic paired warehouse transfer destination increment using destination weighted average
      if ((movementType === "Transfer" || movementType === "Transfer Out") && toWarehouseId) {
        const destBalRes = await client.query(
          `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
          [toWarehouseId, itemId]
        );
        const dCur = Number(destBalRes.rows[0]?.quantity_on_hand || 0);
        const dAvg = Number(destBalRes.rows[0]?.avg_unit_cost || 0);
        const inQty = Math.abs(qty);
        const dNext = Number((dCur + inQty).toFixed(3));
        const dPrevPos = Math.max(0, dCur);
        const dTotalQty = dPrevPos + inQty;
        const dNextAvg = dTotalQty > 0
          ? Number(((dPrevPos * dAvg + inQty * effectiveMoveCost) / dTotalQty).toFixed(2))
          : effectiveMoveCost;
        const dId = destBalRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        await client.query(
          `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, avg_unit_cost, updated_at)
           VALUES ($1,$2,$3,$4,$4,$5,CURRENT_TIMESTAMP)
           ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
             quantity_on_hand = $4,
             available_qty = $4 - stock_balances.reserved_qty,
             avg_unit_cost = $5,
             updated_at = CURRENT_TIMESTAMP`,
          [dId, toWarehouseId, itemId, dNext, dNextAvg]
        );
        const movInId = `sm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
        await client.query(
          `INSERT INTO stock_movements (
             id, workspace_id, company_id, warehouse_id, to_warehouse_id, item_id, movement_type,
             qty_delta, unit_cost, reference_type, reference_id, reference_no, valuation_method, notes, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,'Transfer In',$7,$8,'transfer',$9,$10,'Weighted Average',$11,$12)`,
          [
            movInId,
            DEFAULT_WORKSPACE_ID,
            String(body.companyId || "primary"),
            toWarehouseId,
            warehouseId,
            itemId,
            inQty,
            effectiveMoveCost,
            movId,
            String(body.referenceNo || movId),
            String(body.notes || ""),
            auth.user.email,
          ]
        );
      }

      await client.query("COMMIT");
      await recordEntityTimeline({
        entityType: "item",
        entityId: itemId,
        eventType: movementType.toUpperCase().replace(/\s+/g, "_"),
        summary: `Stock ${movementType} (${signedDelta > 0 ? `+${signedDelta}` : signedDelta}) in ${warehouseId}`,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      });
      await logAudit(auth.user.userId, "STORE_STOCK_MOVEMENT", { itemId, warehouseId, movementType, signedDelta }, { actorName: auth.user.name, module: "store", recordRef: itemId, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, newBalance: nextBal });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Stock movement failed." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === "reserve_stock") {
    const warehouseId = String(body.warehouseId || "wh_main").trim();
    const itemId = String(body.itemId || "").trim();
    const reqQty = Number(body.qty || 0);
    if (!itemId || !Number.isFinite(reqQty) || reqQty <= 0) {
      return NextResponse.json({ error: "itemId and positive qty are required." }, { status: 400 });
    }
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const balRes = await client.query(
        `SELECT * FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2 FOR UPDATE`,
        [warehouseId, itemId]
      );
      const onHand = Number(balRes.rows[0]?.quantity_on_hand || 0);
      const curReserved = Number(balRes.rows[0]?.reserved_qty || 0);
      const freeAvail = Math.max(0, Number((onHand - curReserved).toFixed(3)));
      const reserveNow = Math.min(reqQty, freeAvail);
      const shortageQty = Math.max(0, Number((reqQty - freeAvail).toFixed(3)));

      if (reserveNow > 0 && balRes.rows[0]) {
        const nextReserved = Number((curReserved + reserveNow).toFixed(3));
        const nextAvail = Number((onHand - nextReserved).toFixed(3));
        await client.query(
          `UPDATE stock_balances SET reserved_qty = $1, available_qty = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [nextReserved, nextAvail, balRes.rows[0].id]
        );
      }

      const status = shortageQty > 0 ? "Shortage" : "Reserved";
      const resId = `sres_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const ins = await client.query(
        `INSERT INTO stock_reservations (
           id, company_id, warehouse_id, item_id, finance_order_id, project_id, work_order_id,
           reserved_qty, status, notes, reserved_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          resId,
          String(body.companyId || "primary"),
          warehouseId,
          itemId,
          body.financeOrderId || null,
          body.projectId || null,
          body.workOrderId || null,
          reserveNow,
          status,
          shortageQty > 0
            ? `Requested ${reqQty}, reserved ${reserveNow}, shortage ${shortageQty}. ${String(body.notes || "")}`.trim()
            : String(body.notes || ""),
          auth.user.name,
        ]
      );
      await client.query("COMMIT");

      if (shortageQty > 0) {
        const itR = await query(`SELECT sku, name FROM items_master WHERE id = $1 LIMIT 1`, [itemId]).catch(() => null);
        const itName = itR?.rows?.[0]?.name || itemId;
        await triggerDomainAutomationEvent({
          event: "material.shortage",
          companyId: String(body.companyId || "primary"),
          entityType: "stock_reservation",
          entityId: resId,
          entityRef: `${itName} (Short: ${shortageQty})`,
          actorUserId: auth.user.userId,
          actorName: auth.user.name,
          details: { itemId, warehouseId, requestedQty: reqQty, reservedQty: reserveNow, shortageQty },
        }).catch(() => {});
      }

      await logAudit(auth.user.userId, "STOCK_RESERVED", { resId, itemId, reqQty, reserveNow, shortageQty, status }, { actorName: auth.user.name, module: "store", recordRef: resId, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, reservation: ins.rows[0], reservedQty: reserveNow, shortageQty }, { status: 201 });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Reservation failed." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === "release_reservation") {
    const reservationId = String(body.reservationId || body.id || "").trim();
    if (!reservationId) return NextResponse.json({ error: "reservationId required." }, { status: 400 });
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const rRes = await client.query(`SELECT * FROM stock_reservations WHERE id = $1 FOR UPDATE`, [reservationId]);
      const r = rRes.rows[0];
      if (!r) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Reservation not found." }, { status: 404 });
      }
      const releasable = Math.max(0, Number(r.reserved_qty || 0) - Number(r.issued_qty || 0) - Number(r.released_qty || 0));
      if (releasable > 0) {
        await client.query(
          `UPDATE stock_balances
           SET reserved_qty = GREATEST(0, reserved_qty - $1),
               available_qty = quantity_on_hand - GREATEST(0, reserved_qty - $1),
               updated_at = CURRENT_TIMESTAMP
           WHERE warehouse_id = $2 AND item_id = $3`,
          [releasable, r.warehouse_id, r.item_id]
        );
      }
      const upd = await client.query(
        `UPDATE stock_reservations
         SET released_qty = released_qty + $1, status = 'Released', updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 RETURNING *`,
        [releasable, reservationId]
      );
      await client.query("COMMIT");
      return NextResponse.json({ success: true, reservation: upd.rows[0], releasedQty: releasable });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "Release reservation failed." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  return NextResponse.json({ error: "Unsupported store action." }, { status: 400 });
}
