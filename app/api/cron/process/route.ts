import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { claimAndProcessJobs } from "@/lib/job-queue";
import { processCampaignBatchJob } from "@/lib/campaign-runner";
import { processDueCalendarRemindersJob } from "@/lib/calendar-reminders";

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

  const result = await claimAndProcessJobs(
    {
      campaign_dispatch_batch: processCampaignBatchJob,
      calendar_reminder_dispatch: processDueCalendarRemindersJob,
    },
    { limit: 15 }
  );

  return NextResponse.json({ ok: true, result });
}
