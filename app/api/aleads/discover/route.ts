import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkOriginCsrf, logAudit } from "@/lib/auth";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { createALeadsSearchJob, stepALeadsSearchJob } from "@/lib/aleads/search-runner";
import { buildManualGoogleMapsUrl } from "@/lib/aleads/providers/google-places";
import type { ALeadsBrandScope } from "@/lib/aleads/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { authorizedBrands } = gate;

  const jobId = String(req.nextUrl.searchParams.get("jobId") || "").trim();
  if (jobId) {
    const [jobRes, tasksRes] = await Promise.all([
      query(`SELECT * FROM aleads_search_jobs WHERE id = $1 LIMIT 1`, [jobId]),
      query(`SELECT * FROM aleads_search_tasks WHERE job_id = $1 ORDER BY id ASC`, [jobId]),
    ]);
    const job = jobRes?.rows?.[0];
    if (!job) return NextResponse.json({ error: "Search job not found." }, { status: 404 });
    if (
      (job.brand_scope === "AVEN" && !authorizedBrands.includes("AVEN")) ||
      (job.brand_scope === "EVORA" && !authorizedBrands.includes("EVORA")) ||
      (job.brand_scope === "BOTH" && authorizedBrands.length < 2)
    ) {
      return NextResponse.json({ error: "Forbidden for this brand search job." }, { status: 403 });
    }
    return NextResponse.json({ job, tasks: tasksRes?.rows || [] });
  }

  const jobsRes = await query(
    `SELECT * FROM aleads_search_jobs
     WHERE brand_scope = ANY($1::text[])
     ORDER BY created_at DESC LIMIT 40`,
    [authorizedBrands.length === 2 ? ["AVEN", "EVORA", "BOTH"] : authorizedBrands]
  );
  return NextResponse.json({ jobs: jobsRes?.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const gate = await requireALeadsAuth(req, { permission: "aleads.discover" });
  if ("errorRes" in gate) return gate.errorRes;
  const { user, authorizedBrands } = gate;

  try {
    const body = await req.json();
    const action = String(body.action || "create");

    if (action === "create") {
      const brandScope = String(body.brandScope || authorizedBrands[0] || "AVEN").toUpperCase() as ALeadsBrandScope;
      if (
        (brandScope === "AVEN" && !authorizedBrands.includes("AVEN")) ||
        (brandScope === "EVORA" && !authorizedBrands.includes("EVORA")) ||
        (brandScope === "BOTH" && authorizedBrands.length < 2)
      ) {
        return NextResponse.json({ error: `Forbidden: Not authorized for brand scope ${brandScope}.` }, { status: 403 });
      }

      const locations = Array.isArray(body.locations)
        ? body.locations
        : String(body.location || "")
            .split(/[,\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);
      const keywords = Array.isArray(body.keywords)
        ? body.keywords
        : String(body.keywords || body.keyword || "")
            .split(/[,\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);

      const { job, deduplicated } = await createALeadsSearchJob({
        brandScope,
        locations,
        keywords,
        businessType: String(body.businessType || ""),
        radiusKm: Number(body.radiusKm || 12),
        providers: Array.isArray(body.providers) ? body.providers : undefined,
        autoEnrichWebsites: body.autoEnrichWebsites !== false,
        idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
        actorUserId: user.userId,
        actorEmail: user.email,
      });

      const manualGoogleMapsUrl = buildManualGoogleMapsUrl(locations[0] || "", keywords);
      const stepRes = await stepALeadsSearchJob(job.id, { batchSize: 1 });

      await logAudit(
        user.userId,
        "ALEADS_SEARCH_CREATED",
        { jobId: job.id, brandScope, locations, keywords },
        { actorName: user.name, module: "aleads", recordRef: job.id, outcome: "SUCCESS" }
      );

      return NextResponse.json({
        job: stepRes.job || job,
        deduplicated,
        remainingTasks: stepRes.remainingTasks ?? 0,
        waitMs: stepRes.waitMs ?? 600,
        manualGoogleMapsUrl,
      });
    }

    const jobId = String(body.jobId || "").trim();
    if (!jobId) return NextResponse.json({ error: "jobId is required." }, { status: 400 });

    const jobChk = await query(`SELECT brand_scope FROM aleads_search_jobs WHERE id = $1 LIMIT 1`, [jobId]);
    if (!jobChk || jobChk.rows.length === 0) return NextResponse.json({ error: "Job not found." }, { status: 404 });

    if (action === "step" || action === "resume") {
      if (action === "resume") {
        await query(
          `UPDATE aleads_search_jobs SET status = 'Running', cancelled_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [jobId]
        );
      }
      const stepRes = await stepALeadsSearchJob(jobId, { batchSize: 1 });
      return NextResponse.json(stepRes);
    }

    if (action === "retry") {
      const stepRes = await stepALeadsSearchJob(jobId, { batchSize: 1, retryFailed: true });
      return NextResponse.json(stepRes);
    }

    if (action === "cancel") {
      const upd = await query(
        `UPDATE aleads_search_jobs SET status = 'Cancelled', cancelled_at = NOW(), updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
        [jobId]
      );
      await query(
        `UPDATE aleads_search_tasks SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE job_id = $1 AND status = 'pending'`,
        [jobId]
      );
      return NextResponse.json({ job: upd?.rows?.[0] });
    }

    return NextResponse.json({ error: `Unsupported discover action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Discovery operation failed." }, { status: 500 });
  }
}
