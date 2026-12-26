import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDbPool, query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  allocateEntityNumber,
  assertUserPermittedForCompany,
  getPermittedCompanyIdsForUser,
  recordEntityTimeline,
} from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "manufacture.view") &&
    !hasPermission(auth.user, "manufacture.manage") &&
    !hasPermission(auth.user, "projects.view")
  ) {
    return NextResponse.json({ error: "Forbidden: Manufacturing access required." }, { status: 403 });
  }

  const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);
  const compArgs = permittedCompanies ? [permittedCompanies] : [];

  const [bomsRes, wosRes] = await Promise.all([
    query(
      permittedCompanies
        ? `SELECT * FROM erp_boms WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 150`
        : `SELECT * FROM erp_boms ORDER BY created_at DESC LIMIT 150`,
      compArgs
    ).catch(() => null),
    query(
      permittedCompanies
        ? `SELECT * FROM production_work_orders WHERE company_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 150`
        : `SELECT * FROM production_work_orders ORDER BY created_at DESC LIMIT 150`,
      compArgs
    ).catch(() => null),
  ]);

  const bomIds = (bomsRes?.rows || []).map((b: any) => String(b.id)).filter(Boolean);
  const woIds = (wosRes?.rows || []).map((w: any) => String(w.id)).filter(Boolean);
  const [bomItemsRes, jcRes] = await Promise.all([
    permittedCompanies
      ? bomIds.length > 0
        ? query(`SELECT * FROM erp_bom_items WHERE bom_id = ANY($1::text[])`, [bomIds]).catch(() => null)
        : Promise.resolve({ rows: [] })
      : query(`SELECT * FROM erp_bom_items`, []).catch(() => null),
    permittedCompanies
      ? woIds.length > 0
        ? query(`SELECT * FROM production_job_cards WHERE work_order_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 200`, [woIds]).catch(() => null)
        : Promise.resolve({ rows: [] })
      : query(`SELECT * FROM production_job_cards ORDER BY created_at DESC LIMIT 200`, []).catch(() => null),
  ]);

  const hideCost = !isAdmin && Boolean(auth.user.confidentialFields?.hide_manufacturing_cost);
  const boms = (bomsRes?.rows || []).map((b: any) => {
    if (!hideCost) return b;
    const { estimated_material_cost, ...rest } = b;
    return rest;
  });
  const bomItems = (bomItemsRes?.rows || []).map((bi: any) => {
    if (!hideCost) return bi;
    const { unit_cost, ...rest } = bi;
    return rest;
  });
  const workOrders = (wosRes?.rows || []).map((w: any) => {
    if (!hideCost) return w;
    const { actual_material_cost, ...rest } = w;
    return rest;
  });

  return NextResponse.json({
    boms,
    bomItems,
    workOrders,
    jobCards: jcRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "manufacture.manage")) {
    return NextResponse.json({ error: "Forbidden: manufacture.manage permission required." }, { status: 403 });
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

  if (action === "create_bom") {
    const finishedItemName = String(body.finishedItemName || "").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    if (!finishedItemName || items.length === 0) {
      return NextResponse.json({ error: "finishedItemName and BOM component items required." }, { status: 400 });
    }
    const { number: bomCode } = await allocateEntityNumber(null, {
      companyId,
      entityType: "bom",
      prefix: "BOM",
    });
    const bomId = `bom_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const bRes = await query(
      `INSERT INTO erp_boms (
         id, workspace_id, company_id, bom_code, finished_item_id, finished_item_name,
         project_id, version_no, is_active, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,true,$8,$9) RETURNING *`,
      [
        bomId,
        DEFAULT_WORKSPACE_ID,
        companyId,
        bomCode,
        body.finishedItemId || null,
        finishedItemName,
        body.projectId || null,
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    for (const it of items) {
      await query(
        `INSERT INTO erp_bom_items (id, bom_id, component_item_id, component_sku, component_name, qty_per_unit, uom, scrap_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          `bi_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          bomId,
          it.componentItemId || null,
          String(it.componentSku || ""),
          String(it.componentName || "Component"),
          Number(it.qtyPerUnit || 1),
          String(it.uom || "Nos"),
          Number(it.scrapPercent || 0),
        ]
      );
    }
    await logAudit(auth.user.userId, "BOM_CREATED", { bomId, bomCode, finishedItemName }, { actorName: auth.user.name, module: "manufacture", recordRef: bomCode, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, bom: bRes?.rows[0] });
  }

  if (action === "run_mrp") {
    const bomId = String(body.bomId || "").trim();
    const qty = Math.max(1, Number(body.qty || 1));
    const itemsRes = await query(`SELECT * FROM erp_bom_items WHERE bom_id = $1`, [bomId]);
    const balRes = await query(`SELECT item_id, SUM(available_qty) AS avail FROM stock_balances GROUP BY item_id`, []);
    const availMap = new Map<string, number>();
    for (const r of balRes?.rows || []) availMap.set(r.item_id, Number(r.avail || 0));

    const requirements = (itemsRes?.rows || []).map((bi: any) => {
      const reqQty = Number(bi.qty_per_unit || 0) * qty * (1 + Number(bi.scrap_percent || 0) / 100);
      const avail = bi.component_item_id ? availMap.get(bi.component_item_id) || 0 : 0;
      const shortage = Math.max(0, Number((reqQty - avail).toFixed(3)));
      return {
        componentItemId: bi.component_item_id,
        componentName: bi.component_name,
        componentSku: bi.component_sku,
        uom: bi.uom,
        requiredQty: Number(reqQty.toFixed(3)),
        availableQty: avail,
        shortageQty: shortage,
      };
    });

    const shortages = requirements.filter((r) => r.shortageQty > 0);
    let createdPr = null;
    if (body.autoCreatePr && shortages.length > 0) {
      const { number: prNumber } = await allocateEntityNumber(null, {
        companyId,
        entityType: "purchase_requisition",
        prefix: "PR",
      });
      const prId = `pr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const prRes = await query(
        `INSERT INTO purchase_requisitions (
           id, workspace_id, company_id, pr_number, project_id, department, requested_by, status, items, remarks
         ) VALUES ($1,$2,$3,$4,$5,'Manufacturing',$6,'Pending Approval',$7::jsonb,$8) RETURNING *`,
        [
          prId,
          DEFAULT_WORKSPACE_ID,
          companyId,
          prNumber,
          body.projectId || null,
          auth.user.email,
          JSON.stringify(shortages.map((s) => ({ itemId: s.componentItemId, description: s.componentName, qty: s.shortageQty }))),
          `MRP auto-shortage PR for BOM ${bomId}`,
        ]
      );
      createdPr = prRes?.rows[0] || null;
    }

    return NextResponse.json({ success: true, requirements, shortages, createdPr });
  }

  if (action === "create_work_order") {
    await ensureEnterpriseConnectivitySchema();
    const itemName = String(body.itemName || "").trim();
    if (!itemName) return NextResponse.json({ error: "Work order itemName required." }, { status: 400 });

    if (body.projectId) {
      const drwCheck = await query(
        `SELECT drawing_no, approval_status, locked_for_production FROM project_drawings WHERE project_id = $1`,
        [String(body.projectId)]
      ).catch(() => ({ rows: [] }));
      const unlocked = (drwCheck?.rows || []).filter((d: any) => !d.locked_for_production || d.approval_status !== "Approved");
      if (unlocked.length > 0 && !(body.overrideDrawingLock && isAdmin)) {
        return NextResponse.json(
          {
            error: `Drawing ${unlocked[0].drawing_no} must be Approved & Locked for Production before releasing a Work Order.`,
            code: "DRAWING_NOT_LOCKED",
          },
          { status: 409 }
        );
      }
    }

    const { number: woNumber } = await allocateEntityNumber(null, {
      companyId,
      entityType: "work_order",
      prefix: "WO",
    });
    const id = `wo_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO production_work_orders (
         id, workspace_id, company_id, wo_number, project_id, finance_order_id, bom_id, item_id, item_name,
         planned_qty, status, target_date, warehouse_id, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'In Progress',$11,$12,$13) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        companyId,
        woNumber,
        body.projectId || null,
        body.financeOrderId || null,
        body.bomId || null,
        body.itemId || null,
        itemName,
        Number(body.plannedQty || 1),
        String(body.targetDate || ""),
        String(body.warehouseId || "wh_main"),
        auth.user.email,
      ]
    );
    await recordEntityTimeline({
      companyId,
      entityType: "work_order",
      entityId: id,
      entityRef: woNumber,
      eventType: "WO_CREATED",
      summary: `Work Order ${woNumber} released for ${itemName}`,
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, workOrder: res?.rows[0] });
  }

  if (action === "log_job_card") {
    const workOrderId = String(body.workOrderId || "").trim();
    const stageName = String(body.stageName || "").trim();
    if (!workOrderId || !stageName) return NextResponse.json({ error: "workOrderId and stageName required." }, { status: 400 });
    const id = `jc_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO production_job_cards (id, work_order_id, stage_name, operator_name, machine_center, status, hours_logged, notes, completed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $6='Completed' THEN CURRENT_TIMESTAMP ELSE NULL END) RETURNING *`,
      [
        id,
        workOrderId,
        stageName,
        String(body.operatorName || auth.user.name),
        String(body.machineCenter || ""),
        String(body.status || "Completed"),
        Number(body.hoursLogged || 0),
        String(body.notes || ""),
      ]
    );
    await query(`UPDATE production_work_orders SET current_stage = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [
      stageName,
      workOrderId,
    ]);
    return NextResponse.json({ success: true, jobCard: res?.rows[0] });
  }

  if (action === "issue_or_complete_wo") {
    const workOrderId = String(body.workOrderId || "").trim();
    const mode = String(body.mode || "issue_material"); // issue_material | finish_receipt
    const itemId = String(body.itemId || "").trim();
    const qty = Math.abs(Number(body.qty || 0));
    const warehouseId = String(body.warehouseId || "wh_main").trim();
    if (!workOrderId || !itemId || qty <= 0) {
      return NextResponse.json({ error: "workOrderId, itemId, and positive qty required." }, { status: 400 });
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
      const curBal = Number(balRes.rows[0]?.quantity_on_hand || 0);
      const delta = mode === "finish_receipt" ? qty : -qty;
      const nextBal = curBal + delta;
      if (nextBal < 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: `Insufficient material stock (${curBal} available, ${qty} needed).` }, { status: 400 });
      }
      const balId = balRes.rows[0]?.id || `sb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      await client.query(
        `INSERT INTO stock_balances (id, warehouse_id, item_id, quantity_on_hand, available_qty, updated_at)
         VALUES ($1,$2,$3,$4,$4,CURRENT_TIMESTAMP)
         ON CONFLICT (warehouse_id, item_id) DO UPDATE SET
           quantity_on_hand = $4, available_qty = $4 - stock_balances.reserved_qty, updated_at = CURRENT_TIMESTAMP`,
        [balId, warehouseId, itemId, nextBal]
      );
      await client.query(
        `INSERT INTO stock_movements (
           id, workspace_id, company_id, warehouse_id, item_id, movement_type, qty_delta, reference_type, reference_id, notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'work_order',$8,$9,$10)`,
        [
          `sm_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
          DEFAULT_WORKSPACE_ID,
          companyId,
          warehouseId,
          itemId,
          mode === "finish_receipt" ? "Finished Receipt" : "Production Issue",
          delta,
          workOrderId,
          mode === "finish_receipt" ? "WO Finished Goods Receipt" : "WO Material Issue",
          auth.user.email,
        ]
      );
      if (mode === "finish_receipt") {
        await client.query(
          `UPDATE production_work_orders
           SET completed_qty = completed_qty + $1,
               status = CASE WHEN completed_qty + $1 >= planned_qty THEN 'Completed' ELSE status END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [qty, workOrderId]
        );
      }
      await client.query("COMMIT");
      return NextResponse.json({ success: true, newBalance: nextBal });
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      return NextResponse.json({ error: err?.message || "WO stock transaction failed." }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === "complete_wo") {
    await ensureEnterpriseConnectivitySchema();
    const workOrderId = String(body.workOrderId || body.id || "").trim();
    if (!workOrderId) return NextResponse.json({ error: "workOrderId required." }, { status: 400 });
    const upd = await query(
      `UPDATE production_work_orders
       SET status = COALESCE($1, 'Completed'),
           completed_qty = COALESCE($2, planned_qty),
           delay_reason = COALESCE($3, delay_reason),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 RETURNING *`,
      [
        String(body.status || "Completed"),
        body.completedQty !== undefined ? Number(body.completedQty) : null,
        body.delayReason !== undefined ? String(body.delayReason) : null,
        workOrderId,
      ]
    );
    const wo = upd?.rows?.[0];
    if (!wo) return NextResponse.json({ error: "Work Order not found." }, { status: 404 });
    if (wo.status === "Completed") {
      await triggerDomainAutomationEvent({
        event: "production.completed",
        companyId,
        entityType: "work_order",
        entityId: wo.id,
        entityRef: wo.wo_number,
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      }).catch(() => {});
    }
    return NextResponse.json({ success: true, workOrder: wo });
  }

  return NextResponse.json({ error: "Unsupported manufacturing action." }, { status: 400 });
}
