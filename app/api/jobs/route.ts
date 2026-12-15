import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { claimAndProcessJobs } from "@/lib/job-queue";
import { processCampaignBatchJob } from "@/lib/campaign-runner";
import { processDueCalendarRemindersJob } from "@/lib/calendar-reminders";
import { getWorkspaceStorageUsage } from "@/lib/private-files";
import { getMarketingProviderStatus } from "@/lib/marketing-provider";
import { getStoredGoogleConfig } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    hasPermission(auth.user, "security.manage") ||
    hasPermission(auth.user, "mail.campaigns_approve") ||
    hasPermission(auth.user, "calendar.google_admin");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const [countsRes, recentRes, storageUsage, marketingStatus, googleCfg] = await Promise.all([
    query(
      `SELECT status, COUNT(*)::int AS cnt FROM background_jobs WHERE workspace_id = $1 GROUP BY status`,
      [ws.workspaceId]
    ).catch(() => null),
    query(
      `SELECT id, job_type, status, attempts, max_attempts, run_after, last_error, created_at, completed_at
       FROM background_jobs
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [ws.workspaceId]
    ).catch(() => null),
    getWorkspaceStorageUsage(ws.workspaceId),
    getMarketingProviderStatus(),
    getStoredGoogleConfig(auth.user.userId, auth.user.email),
  ]);

  const counts: Record<string, number> = { pending: 0, processing: 0, retry: 0, completed: 0, failed: 0 };
  for (const r of countsRes?.rows || []) {
    counts[r.status] = Number(r.cnt || 0);
  }

  return NextResponse.json({
    backgroundJobsEnabled: isFeatureEnabled("backgroundJobs"),
    cronConfigured: Boolean(process.env.CRON_SECRET),
    hostingNote:
      "Vercel Hobby restricts cron schedules to once daily; automated minute/15-minute reminders & scheduled campaigns require Vercel Pro or external signed cron calling /api/cron/process.",
    counts,
    jobs: recentRes?.rows || [],
    storageUsage,
    marketingStatus,
    googleStatus: {
      connected: Boolean(googleCfg?.connected),
      organizerEmail: googleCfg?.organizerEmail || "",
      lastError: googleCfg?.lastError || null,
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!hasPermission(auth.user, "security.manage")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "run_batch").toLowerCase();

  if (action === "cancel_job" && body.jobId) {
    await query(
      `UPDATE background_jobs SET status = 'cancelled', updated_at = NOW()
       WHERE id = $1 AND workspace_id = $2 AND status IN ('pending','retry')`,
      [String(body.jobId), ws.workspaceId]
    );
    return NextResponse.json({ success: true });
  }

  if (action === "run_batch") {
    const result = await claimAndProcessJobs(
      {
        campaign_dispatch_batch: processCampaignBatchJob,
        calendar_reminder_dispatch: processDueCalendarRemindersJob,
      },
      { limit: Math.min(10, Number(body.limit || 5)), workspaceId: ws.workspaceId }
    );
    await logAudit(
      auth.user.userId,
      "BACKGROUND_JOBS_PROCESSED",
      { claimed: result.claimed, completed: result.completed, failed: result.failed },
      { actorName: auth.user.name, module: "jobs", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, result });
  }

  return NextResponse.json({ error: "Unsupported job action." }, { status: 400 });
}
