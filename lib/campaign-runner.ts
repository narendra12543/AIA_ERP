import crypto from "crypto";
import { query } from "./db";
import { dispatchMarketingEmail, getMarketingProviderStatus } from "./marketing-provider";
import { resolveTrustedRequestOrigin } from "./app-origin";
import { enqueueJob } from "./job-queue";

function interpolateCampaignText(raw: string, vars: { name?: string; email?: string; company?: string }): string {
  return String(raw || "")
    .replace(/\{\{\s*name\s*\}\}/gi, vars.name || "Sir/Madam")
    .replace(/\{\{\s*contact_name\s*\}\}/gi, vars.name || "Sir/Madam")
    .replace(/\{\{\s*email\s*\}\}/gi, vars.email || "")
    .replace(/\{\{\s*company\s*\}\}/gi, vars.company || "");
}

/**
 * Bounded durable campaign batch runner:
 * - Never resends recipients already marked 'sent', 'skipped_suppressed', 'unsubscribed', or 'uncertain'.
 * - Checks global suppression table (campaign_unsubscribes + campaign_contacts.consent_status) before dispatch.
 * - Respects campaign Pause/Cancel status mid-batch.
 */
export async function processCampaignBatchJob(payload: { campaignId: string; batchSize?: number }) {
  const campaignId = String(payload?.campaignId || "").trim();
  if (!campaignId) return { skipped: true, reason: "Missing campaignId" };

  const campRes = await query(`SELECT * FROM mail_campaigns WHERE id = $1 LIMIT 1`, [campaignId]);
  const camp = campRes?.rows[0];
  if (!camp) return { skipped: true, reason: "Campaign not found" };

  if (["Paused", "Cancelled", "Completed", "Draft"].includes(camp.status)) {
    return { skipped: true, reason: `Campaign status is ${camp.status}` };
  }
  if (camp.approval_status !== "Approved") {
    return { skipped: true, reason: "Campaign lacks Admin approval." };
  }

  const provider = await getMarketingProviderStatus();
  if (!provider.liveSendingAllowed) {
    await query(
      `UPDATE mail_campaigns SET status = 'Paused', last_error = $1, updated_at = NOW() WHERE id = $2`,
      [provider.blockerReason || "Marketing provider not configured", campaignId]
    );
    return { paused: true, reason: provider.blockerReason };
  }

  const batchLimit = Math.min(25, Math.max(1, Number(payload.batchSize || 15)));
  const dailyQuotaRes = await query(
    `SELECT COUNT(*)::int AS sent_today
     FROM mail_campaign_recipients
     WHERE workspace_id = $1 AND status = 'sent' AND sent_at >= CURRENT_DATE`,
    [camp.workspace_id]
  ).catch(() => null);
  const sentToday = Number(dailyQuotaRes?.rows[0]?.sent_today || 0);
  const remainingToday = Math.max(0, provider.dailyLimit - sentToday);
  if (remainingToday <= 0) {
    await query(
      `UPDATE mail_campaigns SET status = 'Paused', last_error = $1, updated_at = NOW() WHERE id = $2`,
      [`Daily provider quota (${provider.dailyLimit}/day) reached. Resume tomorrow.`, campaignId]
    );
    return { paused: true, reason: `Daily quota (${provider.dailyLimit}) reached`, sentToday };
  }
  const effectiveBatchLimit = Math.min(batchLimit, remainingToday);

  const recRes = await query(
    `SELECT r.*, c.consent_status, c.unsubscribed_at AS contact_unsub
     FROM mail_campaign_recipients r
     LEFT JOIN campaign_contacts c ON c.id = r.contact_id
     WHERE r.campaign_id = $1 AND r.status = 'pending'
     ORDER BY r.created_at ASC
     LIMIT $2`,
    [campaignId, effectiveBatchLimit]
  );

  const recipients = recRes?.rows || [];
  if (recipients.length === 0) {
    await query(
      `UPDATE mail_campaigns
       SET status = 'Completed', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
       WHERE id = $1`,
      [campaignId]
    );
    return { completed: true, processed: 0 };
  }

  await query(
    `UPDATE mail_campaigns SET status = 'Sending', started_at = COALESCE(started_at, NOW()), updated_at = NOW() WHERE id = $1`,
    [campaignId]
  );

  const appOrigin = resolveTrustedRequestOrigin();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let uncertain = 0;

  for (const r of recipients) {
    // Re-check live campaign status so mid-run Pause/Cancel takes effect cleanly
    const liveStatusRes = await query(`SELECT status FROM mail_campaigns WHERE id = $1`, [campaignId]);
    if (["Paused", "Cancelled"].includes(liveStatusRes?.rows[0]?.status)) {
      break;
    }

    // Check suppression list before every send
    const unsubCheck = await query(
      `SELECT 1 FROM campaign_unsubscribes WHERE workspace_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
      [camp.workspace_id, r.email]
    );
    const suppressed =
      (unsubCheck && unsubCheck.rows.length > 0) ||
      r.consent_status === "unsubscribed" ||
      r.consent_status === "suppressed" ||
      Boolean(r.contact_unsub);

    if (suppressed) {
      await query(
        `UPDATE mail_campaign_recipients SET status = 'skipped_suppressed', updated_at = NOW() WHERE id = $1`,
        [r.id]
      );
      skipped++;
      continue;
    }

    // Create deterministic unsubscribe token for this email & campaign
    const rawUnsubToken = crypto.randomBytes(24).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawUnsubToken).digest("hex");
    await query(
      `INSERT INTO campaign_unsubscribes (id, workspace_id, token_hash, email, campaign_id, reason, unsubscribed_at)
       VALUES ($1,$2,$3,$4,$5,'token_issued', NULL)
       ON CONFLICT (workspace_id, LOWER(email)) DO NOTHING`,
      [`unsub_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, camp.workspace_id, tokenHash, r.email, campaignId]
    ).catch(() => {});

    const unsubUrl = `${appOrigin}/api/mail/campaigns/unsubscribe?token=${encodeURIComponent(rawUnsubToken)}&email=${encodeURIComponent(r.email)}`;
    const vars = { name: r.contact_name, email: r.email, company: r.company_name };
    const subject = interpolateCampaignText(camp.subject, vars);
    const htmlBody = `${interpolateCampaignText(camp.body_html, vars)}<hr style="border:none;border-top:1px solid #e5e5e5;margin:18px 0;"/><p style="font-size:11px;color:#666;">Sent by ${camp.sender_name || "AVEN360"}. <a href="${unsubUrl}">Unsubscribe from marketing updates</a></p>`;

    const result = await dispatchMarketingEmail({
      toEmail: r.email,
      toName: r.contact_name,
      subject,
      htmlContent: htmlBody,
      textContent: interpolateCampaignText(camp.body_text || "", vars),
      unsubscribeUrl: unsubUrl,
      idempotencyKey: r.idempotency_key,
    });

    if (result.status === "sent") {
      await query(
        `UPDATE mail_campaign_recipients
         SET status = 'sent', provider_message_id = $1, attempt_count = attempt_count + 1, sent_at = NOW(), updated_at = NOW()
         WHERE id = $2`,
        [result.providerMessageId || null, r.id]
      );
      sent++;
    } else if (result.status === "uncertain") {
      await query(
        `UPDATE mail_campaign_recipients
         SET status = 'uncertain', uncertain_state = true, attempt_count = attempt_count + 1, last_error = $1, updated_at = NOW()
         WHERE id = $2`,
        [result.error || "Ambiguous provider response", r.id]
      );
      uncertain++;
    } else {
      await query(
        `UPDATE mail_campaign_recipients
         SET status = 'failed', attempt_count = attempt_count + 1, last_error = $1, updated_at = NOW()
         WHERE id = $2`,
        [result.error || "Delivery failed", r.id]
      );
      failed++;
    }
  }

  // Recompute aggregate counters from authoritative recipient rows
  const aggRes = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'sent')::int AS sent_cnt,
       COUNT(*) FILTER (WHERE status IN ('failed','bounced'))::int AS failed_cnt,
       COUNT(*) FILTER (WHERE status = 'skipped_suppressed')::int AS skipped_cnt,
       COUNT(*) FILTER (WHERE status = 'unsubscribed')::int AS unsub_cnt,
       COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_cnt
     FROM mail_campaign_recipients
     WHERE campaign_id = $1`,
    [campaignId]
  );
  const agg = aggRes?.rows[0] || { sent_cnt: 0, failed_cnt: 0, skipped_cnt: 0, unsub_cnt: 0, pending_cnt: 0 };
  const remainingPending = Number(agg.pending_cnt || 0);

  await query(
    `UPDATE mail_campaigns
     SET sent_count = $1,
         failed_count = $2,
         skipped_suppressed_count = $3,
         unsubscribed_count = $4,
         status = CASE WHEN $5 = 0 AND status = 'Sending' THEN 'Completed' ELSE status END,
         completed_at = CASE WHEN $5 = 0 AND completed_at IS NULL THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE id = $6`,
    [agg.sent_cnt, agg.failed_cnt, agg.skipped_cnt, agg.unsub_cnt, remainingPending, campaignId]
  );

  if (remainingPending > 0) {
    await enqueueJob({
      workspaceId: camp.workspace_id,
      jobType: "campaign_dispatch_batch",
      idempotencyKey: `camp_batch:${campaignId}:${Date.now()}`,
      payload: { campaignId, batchSize: batchLimit },
      runAfter: new Date(Date.now() + 5000),
      createdBy: "system",
    });
  }

  return { campaignId, sent, skipped, failed, uncertain, remainingPending };
}
