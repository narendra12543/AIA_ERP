import { query } from "./db";
import { createCentralNotification } from "./notifications";
import { getCurrentBusinessDate } from "./financial-year";
import { effectiveCustomerPaymentSql } from "./payment-aggregation";

/** Convert PostgreSQL DATE / ISO value safely to YYYY-MM-DD without Date.toString() corruption. */
export function toIsoDateStr(val: unknown): string {
  if (!val) return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  const match = s.match(/^\d{4}-\d{2}-\d{2}/);
  if (match) return match[0];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  }
  return "";
}

/**
 * Idempotent daily/reconnection sweep for due & overdue Payment Follow-ups.
 * Uses `dedupe_key` on `erp_notifications` so identical daily follow-up alerts never duplicate.
 */
export async function processDuePaymentRemindersJob(): Promise<{ triggered: number }> {
  const todayIso = getCurrentBusinessDate();
  const dueRes = await query(
    `SELECT pf.id, pf.order_id, pf.client_name, pf.next_followup_date, pf.responsible_user_id,
            fo.order_no, fo.total_order_value,
            COALESCE((SELECT SUM(${effectiveCustomerPaymentSql("fcp")}) FROM finance_customer_payments fcp WHERE fcp.order_id = pf.order_id), 0) AS paid
     FROM payment_followups pf
     JOIN finance_orders fo ON fo.id = pf.order_id
     WHERE pf.status <> 'Completed'
       AND pf.next_followup_date <= CURRENT_DATE + INTERVAL '1 day'`,
    []
  ).catch(() => null);

  let triggered = 0;
  for (const r of dueRes?.rows || []) {
    const out = Math.max(0, Number(r.total_order_value || 0) - Number(r.paid || 0));
    if (out <= 1) continue;
    const targetUid = r.responsible_user_id || null;
    if (!targetUid) continue;
    const dKey = `followup_${r.id}_${todayIso}`;
    const existing = await query(
      `SELECT 1 FROM erp_notifications WHERE target_user_id = $1 AND dedupe_key = $2 LIMIT 1`,
      [targetUid, dKey]
    ).catch(() => null);
    if (existing && existing.rows.length > 0) continue;

    const nextDate = toIsoDateStr(r.next_followup_date);
    const isOverdue = nextDate < todayIso;
    const isDueToday = nextDate === todayIso;
    const notifId = await createCentralNotification({
      targetUserId: targetUid,
      title: isOverdue
        ? `Overdue Collection Follow-up: ${r.order_no}`
        : isDueToday
        ? `Collection Follow-up Due Today: ${r.order_no}`
        : `Upcoming Payment Follow-up: ${r.order_no}`,
      message: `${r.client_name} · Follow-up date ${nextDate}`,
      module: "finance",
      category: "system",
      recordRef: r.order_no,
      linkView: "finance",
      linkRef: r.order_id,
    });
    if (notifId) {
      await query(`UPDATE erp_notifications SET dedupe_key = $1 WHERE id = $2`, [dKey, notifId]).catch(() => {});
      triggered++;
    }
  }
  return { triggered };
}
