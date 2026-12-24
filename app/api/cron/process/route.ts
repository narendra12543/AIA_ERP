import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { claimAndProcessJobs, enqueueJob } from "@/lib/job-queue";
import { processCampaignBatchJob } from "@/lib/campaign-runner";
import { processDueCalendarRemindersJob } from "@/lib/calendar-reminders";
import { processDuePaymentRemindersJob } from "@/lib/payment-reminders";
import { processGoogleContactsSyncJob } from "@/lib/google-contacts";
import { generateManagementAlertsSweep } from "@/lib/management-alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!isFeatureEnabled("backgroundJobs")) {
    return NextResponse.json({ skipped: true, reason: "ENABLE_BACKGROUND_JOBS is disabled." }, { status: 200 });
  }

  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured; refusing unauthenticated cron invocation." },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get("authorization") || "";
  const supplied = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (
    !supplied ||
    supplied.length !== secret.length ||
    !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))
  ) {
    return NextResponse.json({ error: "Unauthorized cron token." }, { status: 401 });
  }

  // Trigger due Google Contacts sync sweep cleanly; per-connection `next_sync_at` enforces user interval (default 15m)
  const slotKey = Math.floor(Date.now() / (60 * 1000));
  await enqueueJob({
    jobType: "google_contacts_sync",
    idempotencyKey: `gcontacts_tick:${slotKey}`,
    payload: { slotKey },
    maxAttempts: 2,
  }).catch(() => {});

  const result = await claimAndProcessJobs(
    {
      campaign_dispatch_batch: processCampaignBatchJob,
      calendar_reminder_dispatch: processDueCalendarRemindersJob,
      payment_followup_dispatch: processDuePaymentRemindersJob,
      google_contacts_sync: processGoogleContactsSyncJob,
    },
    { limit: 15 }
  );

  // Also run due payment follow-up notifications & deduplicated management alerts idempotently in the daily Vercel cron slot
  const paymentFollowups = await processDuePaymentRemindersJob().catch(() => ({ triggered: 0 }));
  const managementAlerts = await generateManagementAlertsSweep().catch(() => ({ evaluated: 0, dispatched: 0 }));

  return NextResponse.json({ ok: true, result, paymentFollowups, managementAlerts });
}
