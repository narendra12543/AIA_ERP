import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { canAccessDeliveryChallans, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getCurrentBusinessDate, getFYFromDate } from "@/lib/financial-year";
import { withTransaction } from "@/lib/db-integrity";
import { GSTIN_REGEX } from "@/lib/company-profiles";
import { getCompanyProfileByIdServer, getDefaultCompanyProfileServer, resolveDocumentIssuingSnapshot } from "@/lib/company-profiles-server";
import { assertUserPermittedForCompany, getPermittedCompanyIdsForUser } from "@/lib/erp-core";
import { renderDeliveryChallanA4Html, type DeliveryChallanLineItem } from "@/lib/challan-document";
import { renderHtmlToPdfBuffer } from "@/lib/vector-pdf";
import { ensureEnterpriseConnectivitySchema } from "@/lib/db-connectivity";
import { triggerDomainAutomationEvent } from "@/lib/task-automation";

export const dynamic = "force-dynamic";

async function loadOrderItemsWithDispatchBalances(
  runner: { query: (sql: string, params?: any[]) => Promise<any> },
  orderId: string,
  excludeChallanId?: string
) {
  const ordRes = await runner.query(
    `SELECT id, order_no, client_name, client_address, customer_gstin, place_of_supply,
            project_name, basic_value, COALESCE(issuing_company_id, 'primary') AS company_id,
            quotation_no, quotation_snapshot
     FROM finance_orders
     WHERE id = $1
     LIMIT 1`,
    [orderId]
  );
  if (!ordRes?.rows?.length) return null;
  const order = ordRes.rows[0];

  const itemsRes = await runner.query(
    `SELECT id, product_name, category, qty, selling_price, sales_value
     FROM finance_order_items
     WHERE order_id = $1
     ORDER BY sort_order ASC, id ASC`,
    [orderId]
  );

  let rawItems: Array<{
    order_item_id: string;
    description: string;
    hsn: string;
    unit: string;
    ordered_qty: number;
    rate: number;
  }> = (itemsRes?.rows || []).map((r: any) => ({
    order_item_id: String(r.id),
    description: String(r.product_name || "Order Item"),
    hsn: "-",
    unit: "Nos",
    ordered_qty: Math.max(0.01, Number(r.qty || 1)),
    rate:
      Number(r.selling_price || 0) > 0
        ? Number(r.selling_price)
        : Number(r.qty || 1) > 0
        ? Math.round((Number(r.sales_value || 0) / Number(r.qty || 1)) * 100) / 100
        : 0,
  }));

  // Enrich HSN/unit from quotation_snapshot or linked quotation if available
  try {
    let qData = order.quotation_snapshot;
    if (!qData && order.quotation_no) {
      const qRes = await runner.query(
        `SELECT data FROM quotes WHERE quotation_no = $1 LIMIT 1`,
        [order.quotation_no]
      );
      qData = qRes?.rows?.[0]?.data;
    }
    const qItems = Array.isArray(qData?.items) ? qData.items : [];
    if (qItems.length > 0 && rawItems.length === 0) {
      rawItems = qItems.map((qi: any, idx: number) => ({
        order_item_id: `q_${orderId}_${idx}`,
        description: String(qi.name || qi.description || `Item ${idx + 1}`).split(/\r?\n/)[0],
        hsn: String(qi.hsn || "-"),
        unit: String(qi.unit || "Nos"),
        ordered_qty: Math.max(0.01, Number(qi.qty || 1)),
        rate: Number(qi.price || qi.rate || 0),
      }));
    } else if (qItems.length > 0) {
      rawItems = rawItems.map((ri, idx) => {
        const match =
          qItems.find(
            (qi: any) =>
              String(qi.name || qi.description || "")
                .split(/\r?\n/)[0]
                .trim()
                .toLowerCase() === ri.description.trim().toLowerCase()
          ) || qItems[idx];
        return {
          ...ri,
          hsn: String(match?.hsn || ri.hsn || "-"),
          unit: String(match?.unit || ri.unit || "Nos"),
        };
      });
    }
  } catch {}

  if (rawItems.length === 0) {
    rawItems = [
      {
        order_item_id: `ord_${orderId}_1`,
        description: String(order.project_name || `Order ${order.order_no} Material`),
        hsn: "-",
        unit: "Set",
        ordered_qty: 1,
        rate: Number(order.basic_value || 0),
      },
    ];
  }

  const prevRes = await runner.query(
    `SELECT id, items
     FROM dispatch_challans
     WHERE finance_order_id = $1
       AND status <> 'Cancelled'
       AND ($2::text = '' OR id <> $2)`,
    [orderId, excludeChallanId || ""]
  );

  const dispatchedById = new Map<string, number>();
  const dispatchedByDesc = new Map<string, number>();
  for (const row of prevRes?.rows || []) {
    const chItems = Array.isArray(row.items) ? row.items : [];
    for (const ci of chItems) {
      const q = Math.max(0, Number(ci.qty ?? ci.dispatch_qty ?? 0));
      if (ci.order_item_id) {
        const key = String(ci.order_item_id);
        dispatchedById.set(key, (dispatchedById.get(key) || 0) + q);
      } else {
        const dKey = String(ci.description || "").trim().toLowerCase();
        if (dKey) dispatchedByDesc.set(dKey, (dispatchedByDesc.get(dKey) || 0) + q);
      }
    }
  }

  const items = rawItems.map((ri) => {
    const prev =
      (dispatchedById.get(ri.order_item_id) || 0) +
      (dispatchedByDesc.get(ri.description.trim().toLowerCase()) || 0);
    const remaining = Math.max(0, Math.round((ri.ordered_qty - prev) * 100) / 100);
    return {
      ...ri,
      prev_dispatched_qty: Math.round(prev * 100) / 100,
      remaining_qty: remaining,
    };
  });

  return { order, items };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessDeliveryChallans(auth.user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const action = (req.nextUrl.searchParams.get("action") || "").trim();
    const orderItemsFor = (req.nextUrl.searchParams.get("orderItemsFor") || "").trim();
    const excludeChallanId = (req.nextUrl.searchParams.get("excludeChallanId") || "").trim();

    if (orderItemsFor) {
      const data = await loadOrderItemsWithDispatchBalances(
        { query },
        orderItemsFor,
        excludeChallanId || undefined
      );
      if (!data) {
        return NextResponse.json({ error: "Linked customer order not found." }, { status: 404 });
      }
      return NextResponse.json(data);
    }

    if (action === "pdf") {
      const challanId = (req.nextUrl.searchParams.get("id") || "").trim();
      if (!challanId) {
        return NextResponse.json({ error: "Challan id is required." }, { status: 400 });
      }
      const res = await query(
        `SELECT dc.*, dc.challan_date::text AS challan_date_text,
                dc.acknowledgment_date::text AS acknowledgment_date_text,
                fo.order_no, fo.project_name
         FROM dispatch_challans dc
         LEFT JOIN finance_orders fo ON fo.id = dc.finance_order_id
         WHERE dc.id = $1
         LIMIT 1`,
        [challanId]
      );
      if (!res?.rows?.length) {
        return NextResponse.json({ error: "Delivery Challan not found." }, { status: 404 });
      }
      const ch = res.rows[0];
      ch.challan_date = ch.challan_date_text || ch.challan_date;
      ch.acknowledgment_date = ch.acknowledgment_date_text || ch.acknowledgment_date;

      const isFinalizedDc = ["Issued", "Dispatched", "Delivered"].includes(String(ch.status || ""));
      const rawSnap = ch.consignor_snapshot || ch.company_snapshot;
      const snap = rawSnap && typeof rawSnap === "object" && rawSnap.name ? rawSnap : null;
      const liveProfile =
        (await getCompanyProfileByIdServer(ch.company_id || "primary").catch(() => null)) ||
        (await getDefaultCompanyProfileServer().catch(() => null));
      const cp = isFinalizedDc && snap ? snap : liveProfile || snap || {};
      const html = renderDeliveryChallanA4Html(
        isFinalizedDc ? ch : { ...ch, consignor_snapshot: null },
        {
        name: cp.name || cp.legal_name || "",
        legal_name: cp.legal_name || cp.name || "",
        tagline: cp.tagline || "",
        address: cp.address || "",
        phone: cp.phone || "",
        email: cp.email || "",
        gstin: cp.gstin || "",
        pan: cp.pan || "",
        state: cp.state || "",
        logo_url: cp.logo_url || "",
      });
      const pdfBuf = await renderHtmlToPdfBuffer(html, {
        preferCSSPageSize: true,
        marginMm: { top: "8mm", right: "10mm", bottom: "8mm", left: "10mm" },
      });
      const safeName = `${String(ch.challan_no || "DC").replace(/[^A-Za-z0-9._-]+/g, "-")}_Delivery_Challan.pdf`;
      return new Response(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safeName}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    const fy = (req.nextUrl.searchParams.get("fy") || "ALL").trim();
    const status = (req.nextUrl.searchParams.get("status") || "ALL").trim();
    const search = (req.nextUrl.searchParams.get("search") || "").trim();
    const permittedCompanies = await getPermittedCompanyIdsForUser(auth.user);

    const where: string[] = [];
    const params: any[] = [];
    if (permittedCompanies) {
      params.push(permittedCompanies);
      where.push(`COALESCE(dc.company_id, 'primary') = ANY($${params.length}::text[])`);
    }
    if (orderId) {
      params.push(orderId);
      where.push(`dc.finance_order_id = $${params.length}`);
    }
    if (fy && fy !== "ALL") {
      params.push(fy);
      where.push(`dc.fy_code = $${params.length}`);
    }
    if (status && status !== "ALL") {
      params.push(status);
      where.push(`dc.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(
        `(dc.challan_no ILIKE $${params.length} OR dc.client_name ILIKE $${params.length} OR dc.consignee_name ILIKE $${params.length} OR COALESCE(dc.transporter,'') ILIKE $${params.length} OR COALESCE(fo.order_no,'') ILIKE $${params.length})`
      );
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const res = await query(
      `SELECT dc.*, dc.challan_date::text AS challan_date_text,
              dc.acknowledgment_date::text AS acknowledgment_date_text,
              fo.order_no, fo.project_name
       FROM dispatch_challans dc
       LEFT JOIN finance_orders fo ON fo.id = dc.finance_order_id
       ${whereSql}
       ORDER BY COALESCE(dc.challan_date, dc.created_at::date) DESC, dc.created_at DESC
       LIMIT 200`,
      params
    );
    const items = (res?.rows || []).map((r: any) => ({
      ...r,
      challan_date: r.challan_date_text || r.challan_date,
      acknowledgment_date: r.acknowledgment_date_text || r.acknowledgment_date,
    }));
    return NextResponse.json({ items });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load delivery challans." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canManage =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "dispatch.manage") ||
    hasPermission(auth.user, "finance.orders") ||
    hasPermission(auth.user, "manufacture.manage") ||
    hasPermission(auth.user, "store.manage");
  if (!canManage) {
    return NextResponse.json(
      { error: "Forbidden: Delivery Challan permission required." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const action = String(body.action || "create");

    if (action === "update_status" || action === "acknowledge") {
      const id = String(body.id || "").trim();
      const nextStatus = String(
        body.status || (action === "acknowledge" ? "Delivered" : "Dispatched")
      );
      if (!id) return NextResponse.json({ error: "Challan id is required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM dispatch_challans WHERE id = $1 FOR UPDATE`, [
          id,
        ]);
        if (cur.rows.length === 0)
          return { status: 404 as const, body: { error: "Delivery Challan not found." } };
        const row = cur.rows[0];
        await client.query(
          `UPDATE dispatch_challans
           SET status = $1,
               acknowledgment_name = COALESCE(NULLIF($2, ''), acknowledgment_name),
               acknowledgment_date = COALESCE($3, acknowledgment_date),
               acknowledgment_attachments = CASE WHEN $4::jsonb IS NOT NULL THEN $4::jsonb ELSE acknowledgment_attachments END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $5`,
          [
            nextStatus,
            body.acknowledgment_name || "",
            body.acknowledgment_date || null,
            Array.isArray(body.acknowledgment_attachments)
              ? JSON.stringify(body.acknowledgment_attachments)
              : null,
            id,
          ]
        );
        if (row.finance_order_id && (nextStatus === "Dispatched" || nextStatus === "Delivered")) {
          await client.query(
            `UPDATE finance_orders
             SET execution_status = CASE WHEN execution_status = 'Completed' THEN 'Completed' ELSE $1 END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [nextStatus, row.finance_order_id]
          );
        }
        return { status: 200 as const, body: { success: true, status: nextStatus } };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      return NextResponse.json(out.body);
    }

    const consigneeName = String(body.consignee_name || body.client_name || "").trim();
    if (!consigneeName) {
      return NextResponse.json(
        { error: "Consignee / Receiver name is required." },
        { status: 400 }
      );
    }
    const consigneeGstin = String(body.consignee_gstin || "")
      .trim()
      .toUpperCase();
    if (consigneeGstin && !GSTIN_REGEX.test(consigneeGstin)) {
      return NextResponse.json(
        { error: `Invalid consignee GSTIN '${consigneeGstin}'.` },
        { status: 400 }
      );
    }
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: "At least one material line item with quantity > 0 is required." },
        { status: 400 }
      );
    }

    const normalizedInputItems: DeliveryChallanLineItem[] = [];
    for (const raw of rawItems) {
      const desc = String(raw.description || raw.name || "").trim();
      const qty = Number(raw.qty || 0);
      if (!desc) {
        return NextResponse.json({ error: "Every item requires a description." }, { status: 400 });
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        return NextResponse.json(
          { error: `Item '${desc}' dispatch quantity must be greater than 0.` },
          { status: 400 }
        );
      }
      const rate = Math.max(0, Number(raw.rate || 0));
      const approx =
        raw.approx_value !== undefined && raw.approx_value !== null && Number(raw.approx_value) > 0
          ? Number(raw.approx_value)
          : Math.round(rate * qty * 100) / 100;
      normalizedInputItems.push({
        order_item_id: raw.order_item_id ? String(raw.order_item_id) : undefined,
        description: desc,
        hsn: String(raw.hsn || "-"),
        ordered_qty:
          raw.ordered_qty !== undefined && raw.ordered_qty !== null
            ? Number(raw.ordered_qty)
            : undefined,
        prev_dispatched_qty:
          raw.prev_dispatched_qty !== undefined && raw.prev_dispatched_qty !== null
            ? Number(raw.prev_dispatched_qty)
            : 0,
        qty,
        remaining_qty:
          raw.remaining_qty !== undefined && raw.remaining_qty !== null
            ? Number(raw.remaining_qty)
            : undefined,
        unit: String(raw.unit || "Nos"),
        rate,
        approx_value: approx,
      });
    }

    const challanDate =
      body.challan_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.challan_date))
        ? String(body.challan_date)
        : getCurrentBusinessDate();
    const fyCode = String(body.fy_code || getFYFromDate(challanDate));
    const companyId = String(body.company_id || "primary");
    const compErr = await assertUserPermittedForCompany(auth.user, companyId);
    if (!compErr.ok) return NextResponse.json({ error: compErr.error }, { status: 403 });
    const financeOrderId = String(body.finance_order_id || "").trim() || null;

    if (action === "update") {
      const editId = String(body.id || "").trim();
      if (!editId) return NextResponse.json({ error: "Challan id is required." }, { status: 400 });

      const out = await withTransaction(async (client) => {
        const cur = await client.query(
          `SELECT * FROM dispatch_challans WHERE id = $1 FOR UPDATE`,
          [editId]
        );
        if (!cur.rows.length) {
          return { status: 404 as const, body: { error: "Delivery Challan not found." } };
        }
        const existing = cur.rows[0];
        if (existing.status === "Delivered" || existing.status === "Cancelled") {
          return {
            status: 400 as const,
            body: { error: `Cannot edit a challan in '${existing.status}' status.` },
          };
        }

        let validatedItems = normalizedInputItems;
        if (financeOrderId) {
          const ordData = await loadOrderItemsWithDispatchBalances(client, financeOrderId, editId);
          if (!ordData) {
            return { status: 404 as const, body: { error: "Linked customer order not found." } };
          }
          const byId = new Map(ordData.items.map((oi) => [oi.order_item_id, oi]));
          validatedItems = normalizedInputItems.map((it) => {
            if (!it.order_item_id || !byId.has(it.order_item_id)) return it;
            const oi = byId.get(it.order_item_id)!;
            if (it.qty > oi.remaining_qty + 0.0001) {
              throw new Error(
                `Dispatch qty (${it.qty}) for '${it.description}' exceeds remaining order qty (${oi.remaining_qty}).`
              );
            }
            const nextRem = Math.max(0, Math.round((oi.remaining_qty - it.qty) * 100) / 100);
            return {
              ...it,
              ordered_qty: oi.ordered_qty,
              prev_dispatched_qty: oi.prev_dispatched_qty,
              remaining_qty: nextRem,
              rate: it.rate || oi.rate,
              approx_value:
                it.approx_value && it.approx_value > 0
                  ? it.approx_value
                  : Math.round((it.rate || oi.rate) * it.qty * 100) / 100,
            };
          });
        }

        const itemTotal = validatedItems.reduce((s, it) => s + Number(it.approx_value || 0), 0);
        const taxableValue =
          Number(body.taxable_value || 0) > 0 ? Number(body.taxable_value) : itemTotal;
        const nextStatus = String(body.status || existing.status || "Issued");

        await client.query(
          `UPDATE dispatch_challans
           SET finance_order_id = $1,
               challan_date = $2,
               fy_code = $3,
               client_name = $4,
               consignee_name = $4,
               consignee_gstin = $5,
               delivery_address = $6,
               place_of_supply = $7,
               purpose = $8,
               transporter = $9,
               vehicle_no = $10,
               lr_no = $11,
               eway_bill_no = $12,
               taxable_value = $13,
               tax_amount = $14,
               items = $15::jsonb,
               remarks = $16,
               authorized_signatory = COALESCE(NULLIF($17,''), authorized_signatory),
               status = $18,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $19`,
          [
            financeOrderId,
            challanDate,
            fyCode,
            consigneeName,
            consigneeGstin,
            String(body.delivery_address || ""),
            String(body.place_of_supply || existing.place_of_supply || "").trim(),
            String(body.purpose || existing.purpose || "Material movement for installation"),
            String(body.transporter || ""),
            String(body.vehicle_no || ""),
            String(body.lr_no || ""),
            String(body.eway_bill_no || ""),
            taxableValue,
            Number(body.tax_amount || 0),
            JSON.stringify(validatedItems),
            String(body.remarks || ""),
            String(body.authorized_signatory || ""),
            nextStatus,
            editId,
          ]
        );
        return {
          status: 200 as const,
          body: { success: true, id: editId, challan_no: existing.challan_no },
        };
      });
      if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
      await logAudit(
        auth.user.userId,
        "CHALLAN_UPDATED",
        { challanNo: out.body.challan_no, consigneeName },
        {
          actorName: auth.user.name,
          module: "dispatch_challans",
          recordRef: out.body.challan_no,
          outcome: "SUCCESS",
        }
      );
      return NextResponse.json(out.body);
    }

    // CREATE
    const out = await withTransaction(async (client) => {
      const issuing = await resolveDocumentIssuingSnapshot({
        requestedCompanyId: companyId,
        userRole: auth.user.role,
        isAdmin: isCanonicalAdminSubject(auth.user),
        runner: client,
      });

      let validatedItems = normalizedInputItems;
      if (financeOrderId) {
        const ordData = await loadOrderItemsWithDispatchBalances(client, financeOrderId);
        if (!ordData) {
          return { status: 404 as const, body: { error: "Linked customer order not found." } };
        }
        const byId = new Map(ordData.items.map((oi) => [oi.order_item_id, oi]));
        validatedItems = normalizedInputItems.map((it) => {
          if (!it.order_item_id || !byId.has(it.order_item_id)) return it;
          const oi = byId.get(it.order_item_id)!;
          if (it.qty > oi.remaining_qty + 0.0001) {
            throw new Error(
              `Dispatch qty (${it.qty}) for '${it.description}' exceeds remaining order qty (${oi.remaining_qty}).`
            );
          }
          const nextRem = Math.max(0, Math.round((oi.remaining_qty - it.qty) * 100) / 100);
          return {
            ...it,
            ordered_qty: oi.ordered_qty,
            prev_dispatched_qty: oi.prev_dispatched_qty,
            remaining_qty: nextRem,
            rate: it.rate || oi.rate,
            approx_value:
              it.approx_value && it.approx_value > 0
                ? it.approx_value
                : Math.round((it.rate || oi.rate) * it.qty * 100) / 100,
          };
        });
      }

      let challanNo = String(body.challan_no || "").trim();
      if (!challanNo) {
        const seqRes = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`);
        const n = String(seqRes.rows[0]?.n || Date.now()).padStart(4, "0");
        challanNo = `${fyCode}/DC/${n}`;
      } else {
        const dup = await client.query(
          `SELECT id FROM dispatch_challans WHERE challan_no = $1 LIMIT 1`,
          [challanNo]
        );
        if (dup.rows.length > 0) {
          return {
            status: 409 as const,
            body: { error: `Challan number '${challanNo}' already exists.` },
          };
        }
      }

      const status = String(body.status || "Issued");
      const itemTotal = validatedItems.reduce((s, it) => s + Number(it.approx_value || 0), 0);
      const taxableValue =
        Number(body.taxable_value || 0) > 0 ? Number(body.taxable_value) : itemTotal;

      const id = `dc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await client.query(
        `INSERT INTO dispatch_challans (
          id, company_id, challan_no, challan_type, finance_order_id, invoice_id, invoice_no, fy_code,
          challan_date, project_id, work_order_id, client_name, consignee_name, consignee_gstin,
          delivery_address, place_of_supply, purpose, consignor_snapshot, transporter, vehicle_no,
          lr_no, eway_bill_no, taxable_value, tax_amount, items, remarks, authorized_signatory, status, created_by
        ) VALUES ($1,$2,$3,'Delivery',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22,$23,$24::jsonb,$25,$26,$27,$28)`,
        [
          id,
          companyId,
          challanNo,
          financeOrderId,
          body.invoice_id || null,
          String(body.invoice_no || ""),
          fyCode,
          challanDate,
          body.project_id || null,
          body.work_order_id || null,
          consigneeName,
          consigneeName,
          consigneeGstin,
          String(body.delivery_address || ""),
          String(body.place_of_supply || issuing?.company_snapshot?.state || "").trim(),
          String(body.purpose || "Material movement for installation"),
          JSON.stringify(issuing?.company_snapshot || {}),
          String(body.transporter || ""),
          String(body.vehicle_no || ""),
          String(body.lr_no || ""),
          String(body.eway_bill_no || ""),
          taxableValue,
          Number(body.tax_amount || 0),
          JSON.stringify(validatedItems),
          String(body.remarks || ""),
          String(body.authorized_signatory || auth.user.name),
          status,
          auth.user.email,
        ]
      );

      if (financeOrderId && (status === "Dispatched" || status === "Delivered" || status === "Issued")) {
        await client.query(
          `UPDATE finance_orders
           SET execution_status = CASE WHEN $1 IN ('Dispatched','Delivered') AND execution_status <> 'Completed' THEN $1 ELSE execution_status END,
               delivery_status = $1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [status === "Issued" ? "Dispatched" : status, financeOrderId]
        ).catch(() => {});
      }
      return { status: 200 as const, body: { success: true, id, challan_no: challanNo } };
    });

    if (out.status !== 200) return NextResponse.json(out.body, { status: out.status });
    await ensureEnterpriseConnectivitySchema().catch(() => {});
    if (body.finance_order_id || body.order_id) {
      await triggerDomainAutomationEvent({
        event: "dispatch.completed",
        entityType: "challan",
        entityId: String(out.body.id),
        entityRef: String(out.body.challan_no || out.body.id),
        actorUserId: auth.user.userId,
        actorName: auth.user.name,
      }).catch(() => {});
    }
    await logAudit(
      auth.user.userId,
      "CHALLAN_CREATED",
      { challanNo: out.body.challan_no, consigneeName },
      {
        actorName: auth.user.name,
        module: "dispatch_challans",
        recordRef: out.body.challan_no,
        outcome: "SUCCESS",
      }
    );
    return NextResponse.json(out.body);
  } catch (err: any) {
    const msg = String(err?.message || "Failed to process delivery challan.");
    const isValidation = msg.includes("exceeds remaining order qty");
    return NextResponse.json({ error: msg }, { status: isValidation ? 400 : 500 });
  }
}
