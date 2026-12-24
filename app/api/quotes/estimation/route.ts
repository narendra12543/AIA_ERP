import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { recordEntityTimeline } from "@/lib/erp-core";

export const dynamic = "force-dynamic";

function canAccessConfidentialCosting(user: any): boolean {
  if (!user) return false;
  if (isCanonicalAdminSubject(user)) return true;
  if (user.confidentialFields?.hide_manufacturing_cost || user.confidentialFields?.hide_profit_margins) {
    return false;
  }
  return (
    hasPermission(user, "manufacture.cost_view") ||
    hasPermission(user, "reports.confidential")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessConfidentialCosting(auth.user)) {
    return NextResponse.json(
      { error: "Forbidden: Internal quotation costing & margin estimates are restricted." },
      { status: 403 }
    );
  }
  await ensureEnterpriseConnectivitySchema();

  const quotationId = req.nextUrl.searchParams.get("quotationId")?.trim();
  const quotationNo = req.nextUrl.searchParams.get("quotationNo")?.trim();

  if (quotationId || quotationNo) {
    const qRes = await query(
      `SELECT id, quotation_no, client_name, total, workflow_type, project_id, estimation_json, estimated_cost, updated_at
       FROM quotes WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND quotation_no = $2) LIMIT 1`,
      [quotationId || "", quotationNo || ""]
    );
    const quote = qRes?.rows?.[0];
    if (!quote) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });

    let bomCostBreakdown: any = null;
    const bomId = quote.estimation_json?.bomId || null;
    if (bomId) {
      const biRes = await query(
        `SELECT bi.*, im.standard_cost, im.sku, im.name AS store_item_name
         FROM erp_bom_items bi
         LEFT JOIN items_master im ON im.id = bi.component_item_id
         WHERE bi.bom_id = $1`,
        [bomId]
      ).catch(() => ({ rows: [] }));
      const lines = (biRes?.rows || []).map((b: any) => {
        const uCost = Number(b.standard_cost || 0);
        const qty = Number(b.qty_per_unit || 0) * (1 + Number(b.scrap_percent || 0) / 100);
        return {
          componentName: b.component_name || b.store_item_name,
          sku: b.component_sku || b.sku || "",
          qty: Number(qty.toFixed(3)),
          unitCost: uCost,
          lineCost: Number((qty * uCost).toFixed(2)),
        };
      });
      bomCostBreakdown = {
        bomId,
        lines,
        totalMaterialCost: Number(lines.reduce((s: number, l: any) => s + l.lineCost, 0).toFixed(2)),
      };
    }

    return NextResponse.json({ quote, bomCostBreakdown });
  }

  const listRes = await query(
    `SELECT id, quotation_no, client_name, total, workflow_type, estimated_cost, estimation_json, updated_at
     FROM quotes ORDER BY updated_at DESC LIMIT 80`
  ).catch(() => ({ rows: [] }));
  return NextResponse.json({ quotations: listRes?.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessConfidentialCosting(auth.user)) {
    return NextResponse.json(
      { error: "Forbidden: Permission required to update internal quotation cost estimation." },
      { status: 403 }
    );
  }
  await ensureEnterpriseConnectivitySchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const quotationId = String(body.quotationId || "").trim();
  const quotationNo = String(body.quotationNo || "").trim();
  if (!quotationId && !quotationNo) {
    return NextResponse.json({ error: "quotationId or quotationNo is required." }, { status: 400 });
  }

  const qRes = await query(
    `SELECT id, quotation_no, total FROM quotes WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND quotation_no = $2) LIMIT 1`,
    [quotationId, quotationNo]
  );
  const qRow = qRes?.rows?.[0];
  if (!qRow) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });

  let materialCost = Number(body.materialCost || 0);
  if (body.bomId && materialCost === 0) {
    const biRes = await query(
      `SELECT bi.qty_per_unit, bi.scrap_percent, COALESCE(im.standard_cost, 0) AS standard_cost
       FROM erp_bom_items bi
       LEFT JOIN items_master im ON im.id = bi.component_item_id
       WHERE bi.bom_id = $1`,
      [String(body.bomId)]
    ).catch(() => ({ rows: [] }));
    const mult = Math.max(1, Number(body.qtyMultiplier || 1));
    materialCost = Number(
      (biRes?.rows || [])
        .reduce((s: number, r: any) => s + Number(r.qty_per_unit || 0) * (1 + Number(r.scrap_percent || 0) / 100) * Number(r.standard_cost || 0) * mult, 0)
        .toFixed(2)
    );
  }

  const fabricationCost = Number(body.fabricationCost || 0);
  const boughtOutCost = Number(body.boughtOutCost || 0);
  const installationCost = Number(body.installationCost || 0);
  const freightCost = Number(body.freightCost || 0);
  const overheadCost = Number(body.overheadCost || 0);
  const totalEstimatedCost = Number(
    (materialCost + fabricationCost + boughtOutCost + installationCost + freightCost + overheadCost).toFixed(2)
  );
  const quotedBasic = Number(body.quotedBasicAmount || qRow.total || 0);
  const projectedGrossProfit = Number((quotedBasic - totalEstimatedCost).toFixed(2));
  const projectedMarginPct = quotedBasic > 0 ? Number(((projectedGrossProfit / quotedBasic) * 100).toFixed(2)) : 0;

  const estimation = {
    bomId: body.bomId ? String(body.bomId) : null,
    qtyMultiplier: Math.max(1, Number(body.qtyMultiplier || 1)),
    materialCost,
    fabricationCost,
    boughtOutCost,
    installationCost,
    freightCost,
    overheadCost,
    totalEstimatedCost,
    quotedBasic,
    projectedGrossProfit,
    projectedMarginPct,
    notes: String(body.notes || "").slice(0, 1000),
    updatedBy: auth.user.name,
    updatedAt: new Date().toISOString(),
  };

  const upd = await query(
    `UPDATE quotes
     SET estimation_json = $1::jsonb,
         estimated_cost = $2,
         workflow_type = COALESCE(NULLIF($3, ''), workflow_type)
     WHERE id = $4
     RETURNING id, quotation_no, workflow_type, estimated_cost, estimation_json`,
    [JSON.stringify(estimation), totalEstimatedCost, String(body.workflowType || ""), qRow.id]
  );

  await recordEntityTimeline({
    entityType: "quotation",
    entityId: qRow.id,
    entityRef: qRow.quotation_no,
    eventType: "INTERNAL_COSTING_UPDATED",
    summary: `Internal cost estimation updated (Est. Cost ₹${totalEstimatedCost.toLocaleString("en-IN")}, Margin ${projectedMarginPct}%)`,
    actorUserId: auth.user.userId,
    actorName: auth.user.name,
  });
  await logAudit(
    auth.user.userId,
    "QUOTE_INTERNAL_ESTIMATION_SAVED",
    { quotationId: qRow.id, quotationNo: qRow.quotation_no, totalEstimatedCost, projectedMarginPct },
    { actorName: auth.user.name, module: "quotations", recordRef: qRow.quotation_no, outcome: "SUCCESS" }
  );

  return NextResponse.json({ success: true, quote: upd?.rows?.[0], estimation });
}
