import { query } from "./db";
import { ensureEnterpriseConnectivitySchema } from "./db-connectivity";
import { createCentralNotification } from "./notifications";

export interface ManagementAlertItem {
  alertType: "delayed_order" | "pending_approval" | "material_shortage" | "overdue_receivable" | "expiring_amc_warranty";
  severity: "High" | "Medium";
  title: string;
  message: string;
  recordRef: string;
  linkView: string;
  linkRef?: string;
  dedupeKey: string;
}

/**
 * Generates real-time operational exception alerts across Orders, Approvals, Inventory, Receivables,
 * and Service/AMC Warranties. Deduplicates notifications cleanly so repeated ticks never spam.
 */
export async function collectManagementExceptions(): Promise<ManagementAlertItem[]> {
  await ensureEnterpriseConnectivitySchema();
  const today = new Date().toISOString().slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const alerts: ManagementAlertItem[] = [];

  const [delayedOrders, pendingApprovals, stockShortages, amcExpiring, overdueReceivables] = await Promise.all([
    query(
      `SELECT o.id, o.order_no, o.client_name, COALESCE(p.target_date, o.payment_due_date::text) AS due_dt
       FROM finance_orders o
       LEFT JOIN erp_projects p ON p.id = o.project_id OR p.finance_order_id = o.id
       WHERE o.order_status <> 'Cancelled'
         AND COALESCE(o.delivery_status, 'Pending') <> 'Delivered'
         AND COALESCE(o.execution_status, 'Confirmed') <> 'Completed'
         AND COALESCE(p.target_date, o.payment_due_date::text, '') ~ '^\\d{4}-\\d{2}-\\d{2}$'
         AND COALESCE(p.target_date, o.payment_due_date::text) < $1
       ORDER BY due_dt ASC LIMIT 25`,
      [today]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT 'PO' AS src, id, po_number AS ref_no, vendor_name AS detail FROM purchase_orders WHERE approval_status = 'Pending Approval'
       UNION ALL
       SELECT 'Central' AS src, id, entity_ref AS ref_no, title AS detail FROM central_approval_requests WHERE status = 'Pending'
       LIMIT 30`
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT sr.id, im.sku, im.name AS item_name, sr.notes
       FROM stock_reservations sr
       JOIN items_master im ON im.id = sr.item_id
       WHERE sr.status = 'Shortage'
       ORDER BY sr.created_at DESC LIMIT 20`
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT 'AMC' AS kind, id, amc_no AS ref_no, client_name, end_date AS exp_dt
       FROM amc_contracts WHERE status = 'Active' AND end_date BETWEEN $1 AND $2
       UNION ALL
       SELECT 'Warranty' AS kind, id, serial_no AS ref_no, client_name, warranty_end AS exp_dt
       FROM installed_equipment WHERE warranty_end BETWEEN $1 AND $2
       LIMIT 25`,
      [today, in30Days]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, order_no, client_name, payment_due_date::text AS due_dt, total_order_value
       FROM finance_orders
       WHERE order_status <> 'Cancelled' AND COALESCE(payment_status, 'Unpaid') <> 'Paid'
         AND payment_due_date IS NOT NULL AND payment_due_date < CURRENT_DATE
       ORDER BY payment_due_date ASC LIMIT 20`
    ).catch(() => ({ rows: [] })),
  ]);

  for (const r of delayedOrders.rows || []) {
    alerts.push({
      alertType: "delayed_order",
      severity: "High",
      title: `Delayed Order: ${r.order_no}`,
      message: `${r.client_name} passed target date ${String(r.due_dt).slice(0, 10)}.`,
      recordRef: r.order_no,
      linkView: "finance",
      linkRef: r.id,
      dedupeKey: `alert:delay:${r.id}:${today}`,
    });
  }

  for (const p of pendingApprovals.rows || []) {
    alerts.push({
      alertType: "pending_approval",
      severity: "Medium",
      title: `Pending Approval (${p.src}): ${p.ref_no || p.id}`,
      message: `${p.detail || "Item awaiting approval"}`,
      recordRef: String(p.ref_no || p.id),
      linkView: p.src === "PO" ? "purchase_orders" : "approvals",
      linkRef: p.id,
      dedupeKey: `alert:appr:${p.src}:${p.id}:${today}`,
    });
  }

  for (const s of stockShortages.rows || []) {
    alerts.push({
      alertType: "material_shortage",
      severity: "High",
      title: `Material Shortage: ${s.sku}`,
      message: `${s.item_name} — ${s.notes || "Reservation short of on-hand stock."}`,
      recordRef: s.sku,
      linkView: "store",
      linkRef: s.id,
      dedupeKey: `alert:short:${s.id}:${today}`,
    });
  }

  for (const o of overdueReceivables.rows || []) {
    alerts.push({
      alertType: "overdue_receivable",
      severity: "High",
      title: `Overdue Payment: ${o.order_no}`,
      message: `${o.client_name} payment due since ${String(o.due_dt).slice(0, 10)} (Order ₹${Number(o.total_order_value || 0).toLocaleString("en-IN")}).`,
      recordRef: o.order_no,
      linkView: "finance",
      linkRef: o.id,
      dedupeKey: `alert:recv:${o.id}:${today}`,
    });
  }

  for (const w of amcExpiring.rows || []) {
    alerts.push({
      alertType: "expiring_amc_warranty",
      severity: "Medium",
      title: `${w.kind} Expiring Soon: ${w.ref_no}`,
      message: `${w.client_name} expires on ${w.exp_dt}. Follow up for renewal.`,
      recordRef: w.ref_no,
      linkView: "service",
      linkRef: w.id,
      dedupeKey: `alert:amc:${w.kind}:${w.id}:${today}`,
    });
  }

  return alerts;
}

export async function generateManagementAlertsSweep(): Promise<{ evaluated: number; dispatched: number }> {
  const alerts = await collectManagementExceptions();
  let dispatched = 0;

  for (const a of alerts.slice(0, 25)) {
    const dup = await query(
      `SELECT id FROM erp_notifications WHERE metadata->>'alertDedupeKey' = $1 LIMIT 1`,
      [a.dedupeKey]
    ).catch(() => null);
    if (dup?.rows?.[0]) continue;

    await createCentralNotification({
      targetRole: a.alertType === "overdue_receivable" ? "Accounts" : "Admin",
      title: a.title,
      message: a.message,
      module: a.linkView,
      category: "system",
      recordRef: a.recordRef,
      linkView: a.linkView,
      linkRef: a.linkRef || null,
      metadata: { alertDedupeKey: a.dedupeKey, alertType: a.alertType, severity: a.severity },
    });
    dispatched += 1;
  }

  return { evaluated: alerts.length, dispatched };
}
