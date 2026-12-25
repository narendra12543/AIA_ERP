import crypto from "crypto";

export interface SlowRequestEntry {
  id: string;
  route: string;
  durationMs: number;
  status?: number;
  at: string;
}

const MAX_SLOW_HISTORY = 50;
const SLOW_REQUEST_THRESHOLD_MS = 800;

const metrics = {
  totalTrackedRequests: 0,
  slowRequestCount: 0,
  exportErrorCount: 0,
  authRateLimitedCount: 0,
  recentSlowRequests: [] as SlowRequestEntry[],
};

export function recordSlowRequest(route: string, durationMs: number, status?: number): void {
  metrics.totalTrackedRequests += 1;
  if (durationMs < SLOW_REQUEST_THRESHOLD_MS) return;

  metrics.slowRequestCount += 1;
  const entry: SlowRequestEntry = {
    id: crypto.randomBytes(4).toString("hex"),
    route: String(route || "unknown").slice(0, 120),
    durationMs: Math.round(durationMs),
    status,
    at: new Date().toISOString(),
  };
  metrics.recentSlowRequests.unshift(entry);
  if (metrics.recentSlowRequests.length > MAX_SLOW_HISTORY) {
    metrics.recentSlowRequests.length = MAX_SLOW_HISTORY;
  }
  console.warn(
    JSON.stringify({
      level: "warn",
      event: "slow_api_request",
      route: entry.route,
      durationMs: entry.durationMs,
      status: entry.status ?? 200,
      at: entry.at,
    })
  );
}

export function recordExportFailure(route: string, reportType: string, format: string, errorMessage: string): void {
  metrics.exportErrorCount += 1;
  console.warn(
    JSON.stringify({
      level: "warn",
      event: "report_export_error",
      route: String(route || "").slice(0, 100),
      reportType: String(reportType || "").slice(0, 60),
      format: String(format || "").slice(0, 20),
      reason: String(errorMessage || "Export failed").slice(0, 160),
      at: new Date().toISOString(),
    })
  );
}

export function recordRateLimitHit(): void {
  metrics.authRateLimitedCount += 1;
}

export function getObservabilitySnapshot() {
  return {
    slowThresholdMs: SLOW_REQUEST_THRESHOLD_MS,
    totalTrackedRequests: metrics.totalTrackedRequests,
    slowRequestCount: metrics.slowRequestCount,
    exportErrorCount: metrics.exportErrorCount,
    authRateLimitedCount: metrics.authRateLimitedCount,
    recentSlowRequests: metrics.recentSlowRequests.slice(0, 10),
  };
}

export async function measureRoute<T>(
  route: string,
  fn: () => Promise<T>
): Promise<{ result: T; durationMs: number }> {
  const start = performance.now();
  try {
    const result = await fn();
    const durationMs = performance.now() - start;
    recordSlowRequest(route, durationMs, 200);
    return { result, durationMs };
  } catch (err) {
    const durationMs = performance.now() - start;
    recordSlowRequest(route, durationMs, 500);
    throw err;
  }
}
