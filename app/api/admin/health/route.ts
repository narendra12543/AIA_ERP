import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { getFeatureFlags } from "@/lib/feature-flags";
import { getObservabilitySnapshot } from "@/lib/observability";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "security.manage")) {
    return NextResponse.json({ error: "Forbidden: System health requires Admin or security.manage." }, { status: 403 });
  }

  const t0 = Date.now();
  const dbCheck = await query(`SELECT current_database() AS db, version() AS ver`, []).catch(() => null);
  const dbLatencyMs = Date.now() - t0;

  const [migRes, jobsRes, failedJobsRes, sesRes, mailRes] = await Promise.all([
    query(`SELECT COUNT(*)::int AS cnt, MAX(version) AS latest FROM schema_migrations`, []).catch(() => null),
    query(`SELECT COUNT(*)::int AS pending FROM background_jobs WHERE status IN ('pending','processing')`, []).catch(() => null),
    query(`SELECT COUNT(*)::int AS failed FROM background_jobs WHERE status = 'failed'`, []).catch(() => null),
    query(`SELECT COUNT(*)::int AS active FROM sessions WHERE expires_at > CURRENT_TIMESTAMP`, []).catch(() => null),
    query(`SELECT COUNT(*)::int AS connected FROM mail_accounts`, []).catch(() => null),
  ]);

  const cloudinaryConfigured = Boolean(
    process.env.CLOUDINARY_URL ||
      (process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET &&
        !String(process.env.CLOUDINARY_API_KEY).includes("your_"))
  );

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    database: {
      ok: Boolean(dbCheck?.rows[0]),
      latencyMs: dbLatencyMs,
      migrationCount: Number(migRes?.rows[0]?.cnt || 0),
      latestMigration: migRes?.rows[0]?.latest || "unknown",
    },
    storage: {
      provider: "cloudinary",
      configured: cloudinaryConfigured,
    },
    mail: {
      connectedMailboxes: Number(mailRes?.rows[0]?.connected || 0),
    },
    jobs: {
      pendingOrActive: Number(jobsRes?.rows[0]?.pending || 0),
      failed: Number(failedJobsRes?.rows[0]?.failed || 0),
    },
    sessions: {
      activeCount: Number(sesRes?.rows[0]?.active || 0),
    },
    observability: getObservabilitySnapshot(),
    featureFlags: getFeatureFlags(),
  });
}
