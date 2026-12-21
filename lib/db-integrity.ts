import crypto from "crypto";
import { PoolClient } from "pg";
import { getDbPool } from "./db";
import { getCurrentFY, normalizeFYCode, toShortFY } from "./financial-year";

export class ConcurrencyConflictError extends Error {
  readonly code = "CONCURRENCY_CONFLICT";
  serverRecord: any;
  serverVersion: number;
  constructor(message: string, serverVersion: number, serverRecord?: any) {
    super(message);
    this.name = "ConcurrencyConflictError";
    this.serverVersion = serverVersion;
    this.serverRecord = serverRecord;
  }
}

export class IdempotencyConflictError extends Error {
  readonly code = "IDEMPOTENCY_CONFLICT";
  constructor(message: string) {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

export class TxHttpError extends Error {
  readonly status: number;
  readonly body: any;
  constructor(status: number, body: any) {
    super(String(body?.error || "Transaction aborted"));
    this.name = "TxHttpError";
    this.status = status;
    this.body = body;
  }
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getDbPool();
  if (!pool) {
    throw new Error("DATABASE_UNAVAILABLE: PostgreSQL connection pool is not configured.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback errors on broken sockets
    }
    throw err;
  } finally {
    client.release();
  }
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = sortKeysDeep(v);
    }
    return out;
  }
  return value;
}

export function hashIdempotencyPayload(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(sortKeysDeep(payload))).digest("hex");
}

export async function checkIdempotency(
  client: PoolClient,
  key: string | null | undefined,
  scope: string,
  userId: string,
  payload: unknown
): Promise<{ replay: true; status: number; body: any; requestHash: string } | { replay: false; requestHash: string }> {
  const requestHash = hashIdempotencyPayload({ scope, userId, payload });
  if (!key) {
    return { replay: false, requestHash };
  }

  // Serialize concurrent requests sharing the same idempotency key so retries wait
  // for the first transaction to commit and then replay its saved response.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${scope}:${userId}:${key}`]);

  const existing = await client.query(
    `SELECT scope, user_id, request_hash, response_status, response_body
     FROM idempotency_keys
     WHERE idempotency_key = $1
     FOR UPDATE`,
    [key]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    if (
      (row.user_id && row.user_id !== userId) ||
      row.scope !== scope ||
      row.request_hash !== requestHash
    ) {
      throw new IdempotencyConflictError(
        "Idempotency key was already used for a different user, operation, or payload."
      );
    }
    return {
      replay: true,
      status: Number(row.response_status || 200),
      body: row.response_body,
      requestHash,
    };
  }

  return { replay: false, requestHash };
}

export async function saveIdempotencyResult(
  client: PoolClient,
  params: {
    key: string | null | undefined;
    scope: string;
    userId: string;
    requestHash: string;
    status: number;
    body: any;
  }
): Promise<void> {
  if (!params.key) return;
  await client.query(
    `INSERT INTO idempotency_keys (idempotency_key, scope, user_id, request_hash, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      params.key,
      params.scope,
      params.userId,
      params.requestHash,
      params.status,
      JSON.stringify(params.body),
    ]
  );
}

/**
 * Atomically allocates the next FY-scoped quotation number (`YY-YY/AIA/NNN`)
 * inside an active transaction, seeded from existing `quotes` rows so
 * historical numbering is preserved and concurrent requests never collide.
 */
export async function allocateAtomicQuotationNo(
  client: PoolClient,
  fyInput?: string | null
): Promise<string> {
  const fyNorm = normalizeFYCode(fyInput || getCurrentFY());
  const fyCode = fyNorm === "ALL" ? getCurrentFY() : fyNorm;
  const shortFy = toShortFY(fyCode);
  const prefix = `${shortFy}/AIA/`;

  // Ensure counter row exists and is at least as high as any existing quote in this FY
  const existingRes = await client.query(
    `SELECT quotation_no FROM quotes WHERE quotation_no LIKE $1`,
    [`${prefix}%`]
  );
  let maxN = 100;
  for (const r of existingRes.rows) {
    const qno = String(r.quotation_no || "");
    if (!qno.startsWith(prefix)) continue;
    let clean = qno.substring(prefix.length);
    if (clean.includes("-R")) {
      clean = clean.substring(0, clean.indexOf("-R"));
    }
    const n = parseInt(clean, 10);
    if (!Number.isNaN(n) && n > maxN) maxN = n;
  }

  await client.query(
    `INSERT INTO quotation_counters (fy_code, last_seq)
     VALUES ($1, $2)
     ON CONFLICT (fy_code) DO UPDATE
       SET last_seq = GREATEST(quotation_counters.last_seq, EXCLUDED.last_seq)`,
    [fyCode, maxN]
  );

  const nextRes = await client.query(
    `UPDATE quotation_counters
     SET last_seq = last_seq + 1, updated_at = CURRENT_TIMESTAMP
     WHERE fy_code = $1
     RETURNING last_seq`,
    [fyCode]
  );

  const nextSeq = Number(nextRes.rows[0]?.last_seq || maxN + 1);
  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}
