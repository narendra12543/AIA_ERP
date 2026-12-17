import crypto from "crypto";
import { query } from "@/lib/db";
import type { ALeadsBrandScope } from "./types";
import { osmOverpassProvider } from "./providers/osm-overpass";
import { googlePlacesProvider, getGooglePlacesConfig } from "./providers/google-places";
import { erpDirectoryProvider, industrialSourcesProvider } from "./providers/industrial-sources";
import { enrichFromOfficialWebsite } from "./providers/enrichment";
import { ingestDiscoveredCandidates, notifyALeadsUser } from "./ingestion";

export interface StartSearchJobInput {
  brandScope: ALeadsBrandScope;
  locations: string[];
  keywords: string[];
  businessType?: string;
  radiusKm?: number;
  providers?: string[];
  autoEnrichWebsites?: boolean;
  idempotencyKey?: string;
  actorUserId: string;
  actorEmail: string;
}

export async function createALeadsSearchJob(input: StartSearchJobInput) {
  const cleanLocations = Array.from(new Set(input.locations.map((s) => s.trim()).filter(Boolean))).slice(0, 12);
  if (cleanLocations.length === 0) {
    throw new Error("At least one location (MIDC, city, district, state, or PIN code) is required.");
  }
  const cleanKeywords = Array.from(new Set(input.keywords.map((s) => s.trim()).filter(Boolean))).slice(0, 10);

  if (input.idempotencyKey) {
    const existing = await query(
      `SELECT * FROM aleads_search_jobs WHERE idempotency_key = $1 LIMIT 1`,
      [input.idempotencyKey]
    );
    if (existing && existing.rows.length > 0) {
      return { job: existing.rows[0], deduplicated: true };
    }
  }

  const googleCfg = await getGooglePlacesConfig();
  const requested = Array.isArray(input.providers) && input.providers.length > 0
    ? input.providers
    : ["osm_overpass", "erp_directory", ...(googleCfg.isEnabled && googleCfg.billingApproved && googleCfg.keyConfigured ? ["google_places"] : [])];

  const jobId = `ajob_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
  const jobRes = await query(
    `INSERT INTO aleads_search_jobs (
       id, idempotency_key, brand_scope, locations, keywords, business_type, radius_km,
       providers_requested, status, progress_pct, checkpoint, metrics, provider_errors,
       created_by_user_id, created_by_email
     ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8::jsonb,'Queued',0,$9::jsonb,$10::jsonb,'[]'::jsonb,$11,$12)
     RETURNING *`,
    [
      jobId,
      input.idempotencyKey || null,
      input.brandScope,
      JSON.stringify(cleanLocations),
      JSON.stringify(cleanKeywords),
      input.businessType || "",
      Math.min(35, Math.max(2, Number(input.radiusKm || 12))),
      JSON.stringify(requested),
      JSON.stringify({ autoEnrichWebsites: input.autoEnrichWebsites !== false }),
      JSON.stringify({
        recordsDiscovered: 0,
        uniqueCompanies: 0,
        newLeads: 0,
        duplicateCandidates: 0,
        phonesAdded: 0,
        emailsAdded: 0,
        missingContacts: 0,
        websiteEnrichedCount: 0,
      }),
      input.actorUserId,
      input.actorEmail,
    ]
  );

  // Build bounded sub-tasks: one task per (provider, location) so each serverless step runs safely within timeout
  const kwGroups = cleanKeywords.length > 0 ? cleanKeywords : [""];
  for (const loc of cleanLocations) {
    for (const prov of requested) {
      if (prov === "google_places" && kwGroups.length > 1) {
        // Group keywords for paid API to avoid multiplying paid calls needlessly
        await query(
          `INSERT INTO aleads_search_tasks (id, job_id, provider_key, location_query, keyword_query, status)
           VALUES ($1,$2,$3,$4,$5,'pending')`,
          [`atask_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`, jobId, prov, loc, cleanKeywords.join(" ")]
        );
      } else {
        await query(
          `INSERT INTO aleads_search_tasks (id, job_id, provider_key, location_query, keyword_query, status)
           VALUES ($1,$2,$3,$4,$5,'pending')`,
          [`atask_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`, jobId, prov, loc, cleanKeywords.join(",")]
        );
      }
    }
  }

  return { job: jobRes?.rows[0], deduplicated: false };
}

/**
 * Bounded incremental step runner (safe for Vercel maxDuration):
 * Processes up to `batchSize` tasks, commits progress checkpoint, returns real metrics & status.
 */
export async function stepALeadsSearchJob(jobId: string, opts: { batchSize?: number; retryFailed?: boolean } = {}) {
  const jobRes = await query(`SELECT * FROM aleads_search_jobs WHERE id = $1 LIMIT 1`, [jobId]);
  const job = jobRes?.rows?.[0];
  if (!job) throw new Error("Search job not found.");

  if (job.status === "Cancelled" || job.cancelled_at) {
    return { job, tasksProcessed: 0 };
  }

  if (opts.retryFailed) {
    await query(
      `UPDATE aleads_search_tasks SET status = 'pending', next_run_after = NOW(), error_message = ''
       WHERE job_id = $1 AND status = 'failed' AND attempt_count < max_attempts`,
      [jobId]
    );
    await query(`UPDATE aleads_search_jobs SET status = 'Running', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [jobId]);
  } else if (job.status === "Queued" || job.status === "Partially Completed") {
    await query(`UPDATE aleads_search_jobs SET status = 'Running', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [jobId]);
  }

  const limit = Math.min(2, Math.max(1, opts.batchSize ?? 1));
  const dueRes = await query(
    `SELECT * FROM aleads_search_tasks
     WHERE job_id = $1 AND status = 'pending' AND next_run_after <= NOW()
     ORDER BY CASE WHEN provider_key = 'erp_directory' THEN 0 WHEN provider_key = 'osm_overpass' THEN 1 ELSE 2 END, id ASC
     LIMIT $2`,
    [jobId, limit]
  );
  const tasks = dueRes?.rows || [];
  const metrics = { ...(job.metrics || {}) };
  const errors: any[] = Array.isArray(job.provider_errors) ? [...job.provider_errors] : [];
  let tasksProcessed = 0;

  for (const task of tasks) {
    // Re-check cancellation before every external call
    const liveCheck = await query(`SELECT status FROM aleads_search_jobs WHERE id = $1`, [jobId]);
    if (liveCheck?.rows?.[0]?.status === "Cancelled") break;

    tasksProcessed++;
    await query(
      `UPDATE aleads_search_tasks SET status = 'running', attempt_count = attempt_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [task.id]
    );

    const kws = String(task.keyword_query || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    let out;
    if (task.provider_key === "osm_overpass") {
      out = await osmOverpassProvider.search({
        location: task.location_query,
        keywords: kws,
        businessType: job.business_type,
        radiusKm: job.radius_km,
        pageToken: task.page_token || undefined,
      });
    } else if (task.provider_key === "erp_directory") {
      out = await erpDirectoryProvider.search({
        location: task.location_query,
        keywords: kws,
      });
    } else if (task.provider_key === "google_places") {
      out = await googlePlacesProvider.search({
        location: task.location_query,
        keywords: kws,
        businessType: job.business_type,
        pageToken: task.page_token || undefined,
        jobId,
        actorUserId: job.created_by_user_id,
      });
    } else {
      out = await industrialSourcesProvider.search({
        location: task.location_query,
        keywords: kws,
      });
    }

    if (out.error || out.warning) {
      errors.push({
        provider: task.provider_key,
        location: task.location_query,
        message: out.error || out.warning,
        limitReached: Boolean(out.limitReached),
      });
    }

    // Bounded official website enrichment for independent public company email/phone extraction
    if (job.checkpoint?.autoEnrichWebsites !== false && out.candidates.length > 0) {
      let enrichedHere = 0;
      for (const c of out.candidates) {
        if (enrichedHere >= 5) break;
        if (c.officialWebsite) {
          const enr = await enrichFromOfficialWebsite(c.officialWebsite);
          if (enr.ok) {
            c.websiteVerified = true;
            if (enr.contacts.length > 0) {
              c.contacts.push(...enr.contacts);
            }
            metrics.websiteEnrichedCount = Number(metrics.websiteEnrichedCount || 0) + 1;
          }
          enrichedHere++;
        }
      }
    }

    if (out.candidates.length > 0) {
      const ing = await ingestDiscoveredCandidates(out.candidates, {
        brandScope: job.brand_scope,
        actorEmail: job.created_by_email || "system",
        actorUserId: job.created_by_user_id || undefined,
        sourceTag: `job:${jobId}`,
      });
      metrics.recordsDiscovered = Number(metrics.recordsDiscovered || 0) + ing.stats.recordsDiscovered;
      metrics.uniqueCompanies = Number(metrics.uniqueCompanies || 0) + ing.stats.uniqueCompanies;
      metrics.newLeads = Number(metrics.newLeads || 0) + ing.stats.newLeads;
      metrics.duplicateCandidates = Number(metrics.duplicateCandidates || 0) + ing.stats.duplicateCandidates;
      metrics.phonesAdded = Number(metrics.phonesAdded || 0) + ing.stats.phonesAdded;
      metrics.emailsAdded = Number(metrics.emailsAdded || 0) + ing.stats.emailsAdded;
      metrics.missingContacts = Number(metrics.missingContacts || 0) + ing.stats.missingContacts;
    }

    if (out.error && !out.limitReached && task.attempt_count + 1 < task.max_attempts) {
      const backoffSec = Math.min(30, Math.pow(2, task.attempt_count + 1) * 3);
      await query(
        `UPDATE aleads_search_tasks
         SET status = 'pending', next_run_after = NOW() + ($1 || ' seconds')::interval, error_message = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [String(backoffSec), out.error, task.id]
      );
    } else if (out.hasMore && out.nextPageToken) {
      // Queue next pagination step up to safe bounded depth (3 pages)
      if (task.attempt_count < 3) {
        await query(
          `UPDATE aleads_search_tasks
           SET status = 'pending', page_token = $1, result_count = result_count + $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [out.nextPageToken, out.candidates.length, task.id]
        );
      } else {
        await query(
          `UPDATE aleads_search_tasks SET status = 'completed', result_count = result_count + $1, error_message = 'Pagination cap reached safely', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [out.candidates.length, task.id]
        );
      }
    } else {
      await query(
        `UPDATE aleads_search_tasks
         SET status = $1, result_count = result_count + $2, error_message = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $4`,
        [out.error ? "failed" : "completed", out.candidates.length, out.error || out.warning || "", task.id]
      );
    }
  }

  // Recompute job completion state
  const summaryRes = await query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'completed')::int AS done,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
       COUNT(*) FILTER (WHERE status IN ('pending', 'running'))::int AS remaining
     FROM aleads_search_tasks WHERE job_id = $1`,
    [jobId]
  );
  const s = summaryRes?.rows?.[0] || { total: 1, done: 0, failed: 0, remaining: 0 };
  const pct = s.total > 0 ? Math.round(((s.done + s.failed) / s.total) * 100) : 100;

  let finalStatus = "Running";
  if (s.remaining === 0) {
    if (s.failed > 0 && s.done === 0) finalStatus = "Failed";
    else if (s.failed > 0 && s.done > 0) finalStatus = "Partially Completed";
    else if (Number(metrics.recordsDiscovered || 0) === 0) finalStatus = "No Results";
    else finalStatus = "Completed";
  }

  const updatedJobRes = await query(
    `UPDATE aleads_search_jobs
     SET status = CASE WHEN status = 'Cancelled' THEN 'Cancelled' ELSE $1 END,
         progress_pct = $2,
         metrics = $3::jsonb,
         provider_errors = $4::jsonb,
         completed_at = CASE WHEN $5::int = 0 THEN COALESCE(completed_at, NOW()) ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $6
     RETURNING *`,
    [finalStatus, pct, JSON.stringify(metrics), JSON.stringify(errors.slice(-20)), s.remaining, jobId]
  );
  const updatedJob = updatedJobRes?.rows?.[0];

  if (s.remaining === 0 && job.created_by_user_id && updatedJob?.status !== "Cancelled") {
    await notifyALeadsUser({
      targetUserId: job.created_by_user_id,
      title: `aLeads Discovery ${finalStatus}`,
      message: `${Number(metrics.recordsDiscovered || 0)} records (${Number(metrics.newLeads || 0)} new leads) discovered for ${job.brand_scope}.`,
      linkRef: `job:${jobId}`,
      recordRef: jobId,
      createdByUserId: job.created_by_user_id,
    }).catch(() => {});
  }

  let waitMs = 600;
  if (s.remaining > 0) {
    const nextTask = await query(
      `SELECT GREATEST(500, EXTRACT(EPOCH FROM (next_run_after - NOW())) * 1000)::int AS w
       FROM aleads_search_tasks WHERE job_id = $1 AND status = 'pending' ORDER BY next_run_after ASC LIMIT 1`,
      [jobId]
    ).catch(() => null);
    if (nextTask?.rows?.[0]?.w) waitMs = Math.min(10000, Number(nextTask.rows[0].w));
  }

  return { job: updatedJob, tasksProcessed, remainingTasks: s.remaining, waitMs };
}
