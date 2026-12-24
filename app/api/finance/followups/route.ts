import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { createCentralNotification } from "@/lib/notifications";
import { withTransaction } from "@/lib/db-integrity";
import { isZohoMockEnabled, zohoFetch } from "@/lib/zoho-mail";
import { getAuthorizedMailboxes } from "@/lib/mail-auth";
import { toIsoDateStr } from "@/lib/payment-reminders";
import { getCurrentBusinessDate } from "@/lib/financial-year";
import { effectiveCustomerPaymentSql } from "@/lib/payment-aggregation";

export const dynamic = "force-dynamic";

function computeFollowupStatus(row: any, outstanding: number): "Due Today" | "Upcoming" | "Overdue" | "Rescheduled" | "Completed" {
  if (outstanding <= 1) return "Completed";
  if (String(row.status) === "Completed") return "Completed";
  const today = getCurrentBusinessDate();
  const target = toIsoDateStr(row.promised_date) || toIsoDateStr(row.next_followup_date) || toIsoDateStr(row.due_date);
  if (!target) return "Upcoming";
  if (target < today) return "Overdue";
  if (target === today) return "Due Today";
  if (String(row.status) === "Rescheduled") return "Rescheduled";
  return "Upcoming";
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "finance.payments") && !hasPermission(auth.user, "finance.orders")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await initDb();
    const orderId = (req.nextUrl.searchParams.get("orderId") || "").trim();
    const filter = (req.nextUrl.searchParams.get("filter") || "all").trim();

    const params: any[] = [];
    const where: string[] = [];
    if (orderId) {
      params.push(orderId);
      where.push(`pf.order_id = $${params.length}`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

    const [fRes, logsRes] = await Promise.all([
      query(
        `SELECT pf.*, fo.order_no, fo.project_name, fo.total_order_value, fo.tax_invoice_number, fo.fy_code,
                c.contact AS client_phone, c.email AS client_email,
                COALESCE(pay.paid, 0)::numeric AS paid_amount
         FROM payment_followups pf
         JOIN finance_orders fo ON fo.id = pf.order_id
         LEFT JOIN clients c ON LOWER(TRIM(c.name)) = LOWER(TRIM(pf.client_name))
         LEFT JOIN (
           SELECT order_id, COALESCE(SUM(${effectiveCustomerPaymentSql("fcp")}), 0) AS paid
           FROM finance_customer_payments fcp
           GROUP BY order_id
         ) pay ON pay.order_id = pf.order_id
         ${whereSql}
         ORDER BY pf.next_followup_date ASC, pf.created_at DESC
         LIMIT 200`,
        params
      ),
      query(
        `SELECT * FROM payment_followup_logs ORDER BY created_at DESC LIMIT 100`,
        []
      ).catch(() => null),
    ]);

    const today = new Date();
    const todayDateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const logsByFollowup = new Map<string, any[]>();
    for (const l of logsRes?.rows || []) {
      const arr = logsByFollowup.get(l.followup_id) || [];
      arr.push(l);
      logsByFollowup.set(l.followup_id, arr);
    }

    const enriched = (fRes?.rows || []).map((row) => {
      const total = Number(row.total_order_value || 0);
      const paid = Number(row.paid_amount || 0);
      const outstanding = Math.max(0, Number((total - paid).toFixed(2)));
      const effectiveStatus = computeFollowupStatus(row, outstanding);
      const isoRef = toIsoDateStr(row.due_date) || toIsoDateStr(row.next_followup_date);
      const refDue = isoRef ? new Date(`${isoRef}T00:00:00`) : null;
      const daysOverdue =
        refDue && !Number.isNaN(refDue.getTime()) && effectiveStatus === "Overdue"
          ? Math.max(1, Math.floor((todayDateOnly.getTime() - refDue.getTime()) / (1000 * 60 * 60 * 24)))
          : 0;
      return {
        ...row,
        due_date: toIsoDateStr(row.due_date) || null,
        next_followup_date: toIsoDateStr(row.next_followup_date) || null,
        promised_date: toIsoDateStr(row.promised_date) || null,
        outstanding_amount: outstanding,
        effective_status: effectiveStatus,
        days_overdue: daysOverdue,
        logs: logsByFollowup.get(row.id) || [],
      };
    });

    const filtered =
      filter === "all"
        ? enriched
        : enriched.filter((r) => r.effective_status.toLowerCase().replace(/\s+/g, "_") === filter.toLowerCase());

    const counts = {
      due_today: enriched.filter((r) => r.effective_status === "Due Today").length,
      upcoming: enriched.filter((r) => r.effective_status === "Upcoming").length,
      overdue: enriched.filter((r) => r.effective_status === "Overdue").length,
      rescheduled: enriched.filter((r) => r.effective_status === "Rescheduled").length,
      completed: enriched.filter((r) => r.effective_status === "Completed").length,
    };

    return NextResponse.json({ items: filtered, counts });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load payment follow-ups." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "finance.payments") && !hasPermission(auth.user, "finance.orders")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "schedule");

    if (action === "trigger_due_reminders") {
      // Idempotent reminder sweep (dedupe_key prevents duplicate alerts per day)
      const todayIso = getCurrentBusinessDate();
      const dueRes = await query(
        `SELECT pf.*, fo.order_no, fo.total_order_value,
                COALESCE((SELECT SUM(${effectiveCustomerPaymentSql("fcp")}) FROM finance_customer_payments fcp WHERE fcp.order_id = pf.order_id), 0) AS paid
         FROM payment_followups pf
         JOIN finance_orders fo ON fo.id = pf.order_id
         WHERE pf.status <> 'Completed'
           AND pf.next_followup_date <= CURRENT_DATE + INTERVAL '2 days'`,
        []
      );
      let triggered = 0;
      for (const r of dueRes?.rows || []) {
        const out = Math.max(0, Number(r.total_order_value || 0) - Number(r.paid || 0));
        if (out <= 1) continue;
        const targetUid = r.responsible_user_id || auth.user.userId;
        const dKey = `followup_${r.id}_${todayIso}`;
        const existing = await query(`SELECT 1 FROM erp_notifications WHERE target_user_id = $1 AND dedupe_key = $2 LIMIT 1`, [
          targetUid,
          dKey,
        ]).catch(() => null);
        if (existing && existing.rows.length > 0) continue;

        const nextIso = toIsoDateStr(r.next_followup_date);
        const isOverdue = Boolean(nextIso && nextIso < todayIso);
        const notifId = await createCentralNotification({
          targetUserId: targetUid,
          title: isOverdue ? `Overdue Follow-up: ${r.order_no}` : `Payment Follow-up Due: ${r.order_no}`,
          message: `Customer ${r.client_name} · Follow-up scheduled for ${nextIso}`,
          module: "finance",
          category: "system",
          recordRef: r.order_no,
          linkView: "finance",
          linkRef: r.order_id,
          createdByUserId: auth.user.userId,
        });
        if (notifId) {
          await query(`UPDATE erp_notifications SET dedupe_key = $1 WHERE id = $2`, [dKey, notifId]).catch(() => {});
          triggered++;
        }
      }
      return NextResponse.json({ success: true, triggered });
    }

    if (action === "send_zoho_reminder") {
      const followupId = String(body.followup_id || "").trim();
      const fRes = await query(
        `SELECT pf.*, fo.order_no, fo.total_order_value, c.email AS client_email,
                COALESCE((SELECT SUM(${effectiveCustomerPaymentSql("fcp")}) FROM finance_customer_payments fcp WHERE fcp.order_id = pf.order_id), 0) AS paid
         FROM payment_followups pf
         JOIN finance_orders fo ON fo.id = pf.order_id
         LEFT JOIN clients c ON LOWER(TRIM(c.name)) = LOWER(TRIM(pf.client_name))
         WHERE pf.id = $1`,
        [followupId]
      );
      const fu = fRes?.rows?.[0];
      if (!fu) return NextResponse.json({ error: "Follow-up record not found." }, { status: 404 });
      const toEmail = String(body.to_email || fu.client_email || "").trim();
      if (!toEmail) {
        return NextResponse.json({ error: "Customer email address is required to send reminder via Zoho Mail." }, { status: 400 });
      }
      const mailboxes = await getAuthorizedMailboxes(auth.user);
      const zohoAcct =
        mailboxes.find((m) => m.is_enabled && m.capabilities.send && m.is_default && (isZohoMockEnabled() || String(m.connection_status || "").toLowerCase() === "connected")) ||
        mailboxes.find((m) => m.is_enabled && m.capabilities.send && (isZohoMockEnabled() || String(m.connection_status || "").toLowerCase() === "connected"));
      if (!zohoAcct) {
        return NextResponse.json(
          { error: "No authorized company Zoho Mail account connected for your user. Configure aMail before sending customer reminders." },
          { status: 400 }
        );
      }
      const outstanding = Math.max(0, Number(fu.total_order_value || 0) - Number(fu.paid || 0));
      const subject = String(body.subject || `Payment Reminder — Order ${fu.order_no} (${fu.client_name})`);
      const html = String(
        body.messageHtml ||
          `<p>Dear ${fu.client_name},</p><p>This is a gentle payment follow-up regarding Order <strong>${fu.order_no}</strong> with outstanding balance <strong>INR ${outstanding.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>.</p><p>Kindly share an expected settlement update.</p><p>Regards,<br/>Aven Industrial Automation</p>`
      );
      if (!isZohoMockEnabled()) {
        await zohoFetch(zohoAcct.id, "/messages", {
          method: "POST",
          body: {
            fromAddress: zohoAcct.email_address,
            toAddress: toEmail,
            subject,
            content: html,
            mailFormat: "html",
            askReceipt: "no",
          },
        });
      }
      await query(
        `INSERT INTO payment_followup_logs (id, followup_id, order_id, action_type, channel, notes, actor_user_id, actor_name)
         VALUES ($1,$2,$3,'email_sent','zoho_mail',$4,$5,$6)`,
        [`pful_${Date.now()}`, followupId, fu.order_id, `Reminder sent via Zoho Mail to ${toEmail}`, auth.user.userId, auth.user.name]
      );
      await query(`UPDATE payment_followups SET last_followup_date = CURRENT_DATE, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [followupId]);
      return NextResponse.json({ success: true, sentTo: toEmail });
    }

    if (action === "reschedule" || action === "record_response" || action === "complete") {
      const followupId = String(body.followup_id || "").trim();
      if (!followupId) return NextResponse.json({ error: "followup_id is required." }, { status: 400 });
      const res = await withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM payment_followups WHERE id = $1 FOR UPDATE`, [followupId]);
        if (cur.rows.length === 0) return { status: 404 as const, body: { error: "Follow-up not found." } };
        const nextStatus = action === "complete" ? "Completed" : action === "reschedule" ? "Rescheduled" : cur.rows[0].status;
        const nextDate = body.next_followup_date || cur.rows[0].next_followup_date;
        const promisedDate = body.promised_date || cur.rows[0].promised_date || null;
        await client.query(
          `UPDATE payment_followups
           SET status = $1, next_followup_date = $2, promised_date = $3,
               last_followup_date = CURRENT_DATE,
               last_outcome = COALESCE($4, last_outcome),
               notes = COALESCE($5, notes),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $6`,
          [nextStatus, nextDate, promisedDate, body.customer_response || null, body.notes || null, followupId]
        );
        await client.query(
          `INSERT INTO payment_followup_logs (id, followup_id, order_id, action_type, channel, customer_response, notes, promised_date, next_followup_date, actor_user_id, actor_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            `pful_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            followupId,
            cur.rows[0].order_id,
            action,
            String(body.channel || "call"),
            String(body.customer_response || ""),
            String(body.notes || ""),
            promisedDate,
            nextDate,
            auth.user.userId,
            auth.user.name,
          ]
        );
        await client.query(`UPDATE finance_orders SET next_followup_date = $1, last_followup_date = CURRENT_DATE WHERE id = $2`, [
          nextDate,
          cur.rows[0].order_id,
        ]);
        return { status: 200 as const, body: { success: true } };
      });
      if (res.status !== 200) return NextResponse.json(res.body, { status: res.status });
      return NextResponse.json(res.body);
    }

    // Create / Schedule New Follow-up
    const orderId = String(body.order_id || "").trim();
    if (!orderId) return NextResponse.json({ error: "order_id is required." }, { status: 400 });
    const ordRes = await query(`SELECT id, order_no, client_id, client_name, payment_due_date, tax_invoice_number FROM finance_orders WHERE id = $1`, [orderId]);
    const ord = ordRes?.rows?.[0];
    if (!ord) return NextResponse.json({ error: "Order not found." }, { status: 404 });

    const nextDate = String(body.next_followup_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const id = `pfu_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    await query(
      `INSERT INTO payment_followups (
        id, order_id, invoice_no, client_id, client_name, due_date, next_followup_date,
        responsible_user_id, responsible_email, responsible_name, status, notes, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        id,
        orderId,
        ord.tax_invoice_number || "",
        ord.client_id || null,
        ord.client_name,
        body.due_date || ord.payment_due_date || null,
        nextDate,
        body.responsible_user_id || auth.user.userId,
        body.responsible_email || auth.user.email,
        body.responsible_name || auth.user.name,
        "Upcoming",
        String(body.notes || ""),
        auth.user.email,
      ]
    );
    await query(`UPDATE finance_orders SET next_followup_date = $1 WHERE id = $2`, [nextDate, orderId]);
    await logAudit(auth.user.userId, "FOLLOWUP_SCHEDULED", { id, orderNo: ord.order_no, nextDate }, { actorName: auth.user.name, module: "finance_followups", recordRef: ord.order_no, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to update payment follow-up." }, { status: 500 });
  }
}
