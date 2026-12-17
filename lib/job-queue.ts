import crypto from "crypto";
import { query } from "./db";
import { DEFAULT_WORKSPACE_ID } from "./workspace";

export type BackgroundJobType =
  | "campaign_dispatch_batch"
  | "calendar_reminder_dispatch"
  | "payment_followup_dispatch"
  | "google_calendar_sync"
  | "google_contacts_sync";

export interface EnqueueJobParams {
  workspaceId?: string;
  jobType: BackgroundJobType;
  idempotencyKey?: string;
  payload: Record<string, unknown>;
  runAfter?: Date;
  maxAttempts?: number;
  createdBy?: string | null;
}

export async function enqueueJob(params: EnqueueJobParams): Promise<{ id: string; deduplicated: boolean }> {
  const id = `job_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const idem = params.idempotencyKey || `${params.jobType}:${id}`;
  const res = await query(
    `INSERT INTO background_jobs (
       id, workspace_id, job_type, idempotency_key, payload, status, attempts, max_attempts, run_after, created_by
     ) VALUES ($1,$2,$3,$4,$5::jsonb,'pending',0,$6,$7,$8)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      id,
      params.workspaceId || DEFAULT_WORKSPACE_ID,
      params.jobType,
      idem,
      JSON.stringify(params.payload || {}),
      Math.min(5, Math.max(1, params.maxAttempts ?? 3)),
      (params.runAfter || new Date()).toISOString(),
      params.createdBy || null,
    ]
  );

  if (res && res.rows.length > 0) {
    return { id: res.rows[0].id, deduplicated: false };
  }
  const existing = await query(`SELECT id FROM background_jobs WHERE idempotency_key = $1 LIMIT 1`, [idem]);
  return { id: existing?.rows[0]?.id || id, deduplicated: true };
}

export interface JobRunResult {
  claimed: number;
  completed: number;
  failed: number;
  retried: number;
  details: Array<{ id: string; jobType: string; status: string; error?: string }>;
}

/**
 * Atomically claim due pending/retry/stale-lease jobs and execute handlers cleanly in bounded batches.
 */
export async function claimAndProcessJobs(
  handlers: Partial<Record<BackgroundJobType, (payload: any, jobRow: any) => Promise<Record<string, unknown> | void>>>,
  options?: { limit?: number; workerId?: string; workspaceId?: string }
): Promise<JobRunResult> {
  const limit = Math.min(20, Math.max(1, options?.limit ?? 10));
  const workerId = options?.workerId || `worker_${process.pid}_${crypto.randomBytes(3).toString("hex")}`;
  const wsFilter = options?.workspaceId ? `AND workspace_id = $3` : "";
  const params: any[] = [limit, workerId];
  if (options?.workspaceId) params.push(options.workspaceId);

  const claimedRes = await query(
    `UPDATE background_jobs
     SET status = 'processing',
         lease_owner = $2,
         leased_until = NOW() + INTERVAL '45 seconds',
         attempts = attempts + 1,
         updated_at = NOW()
     WHERE id IN (
       SELECT id FROM background_jobs
       WHERE status IN ('pending', 'retry', 'processing')
         AND run_after <= NOW()
         AND (status <> 'processing' OR leased_until IS NULL OR leased_until < NOW())
         ${wsFilter}
       ORDER BY run_after ASC, created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING *`,
    params
  ).catch(() => null);

  const jobs = claimedRes?.rows || [];
  let completed = 0;
  let failed = 0;
  let retried = 0;
  const details: JobRunResult["details"] = [];

  for (const job of jobs) {
    const handler = handlers[job.job_type as BackgroundJobType];
    if (!handler) {
      await query(
        `UPDATE background_jobs
         SET status = 'failed', last_error = $1, leased_until = NULL, updated_at = NOW()
         WHERE id = $2`,
        [`No registered handler for job_type=${job.job_type}`, job.id]
      );
      failed++;
      details.push({ id: job.id, jobType: job.job_type, status: "failed", error: "Missing handler" });
      continue;
    }

    try {
      const result = await handler(job.payload || {}, job);
      await query(
        `UPDATE background_jobs
         SET status = 'completed',
             result_json = $1::jsonb,
             last_error = NULL,
             leased_until = NULL,
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $2`,
        [JSON.stringify(result || { ok: true }), job.id]
      );
      completed++;
      details.push({ id: job.id, jobType: job.job_type, status: "completed" });
    } catch (err: any) {
      const msg = String(err?.message || "Job execution error").slice(0, 500);
      if (Number(job.attempts) < Number(job.max_attempts || 3)) {
        const delaySeconds = Math.min(900, 30 * Math.pow(2, Number(job.attempts || 1) - 1));
        await query(
          `UPDATE background_jobs
           SET status = 'retry',
               last_error = $1,
               leased_until = NULL,
               run_after = NOW() + ($2 || ' seconds')::interval,
               updated_at = NOW()
           WHERE id = $3`,
          [msg, String(delaySeconds), job.id]
        );
        retried++;
        details.push({ id: job.id, jobType: job.job_type, status: "retry", error: msg });
      } else {
        await query(
          `UPDATE background_jobs
           SET status = 'failed',
               last_error = $1,
               leased_until = NULL,
               updated_at = NOW()
           WHERE id = $2`,
          [msg, job.id]
        );
        failed++;
        details.push({ id: job.id, jobType: job.job_type, status: "failed", error: msg });
      }
    }
  }

  return {
    claimed: jobs.length,
    completed,
    failed,
    retried,
    details,
  };
}
