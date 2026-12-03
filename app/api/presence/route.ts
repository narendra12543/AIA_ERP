import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, SessionData } from "@/lib/auth";
import { getRecordScopeForModule, hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const ALLOWED_RECORD_TYPES = new Set([
  "quotation",
  "purchase_order",
  "finance_order",
  "client",
  "vendor",
  "expense_claim",
  "spec_profile",
  "employee",
]);

const DEFAULT_EXPIRY_SECONDS = Math.max(
  30,
  Number(process.env.PRESENCE_EXPIRY_SECONDS || 75) || 75
);

const rateMap = new Map<string, { count: number; resetAt: number }>();

function checkPresenceRateLimit(userId: string): boolean {
  const now = Date.now();
  const rec = rateMap.get(userId);
  if (!rec || rec.resetAt <= now) {
    rateMap.set(userId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= 120) return false;
  rec.count += 1;
  return true;
}

async function authorizeRecordAccess(
  user: SessionData,
  recordType: string,
  recordId: string,
  mode: "view" | "edit"
): Promise<{ allowed: boolean; status?: number; error?: string; latestVersion?: number | null }> {
  if (recordType === "quotation") {
    const canView =
      hasPermission(user, "quotations.view_all") || hasPermission(user, "quotations.view_own");
    const canEdit =
      hasPermission(user, "quotations.edit") || hasPermission(user, "quotations.create");
    if (!canView || (mode === "edit" && !canEdit)) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    const scope = getRecordScopeForModule(user, "quotations", "company");
    const qRes = await query(
      `SELECT id, created_by_user_id, assigned_user_id, department_id, COALESCE(version, 1) AS version
       FROM quotes WHERE id = $1 OR quotation_no = $1 LIMIT 1`,
      [recordId]
    );
    const row = qRes?.rows[0];
    if (!row) return { allowed: true, latestVersion: null }; // New unsaved draft allowed if canEdit/canView
    if (scope === "own" && row.created_by_user_id !== user.userId) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    if (
      scope === "assigned" &&
      row.assigned_user_id !== user.userId &&
      row.created_by_user_id !== user.userId
    ) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    if (scope === "department" && (!user.departmentId || row.department_id !== user.departmentId)) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    return { allowed: true, latestVersion: Number(row.version || 1) };
  }

  if (recordType === "purchase_order") {
    const canViewAll =
      user.role === "Admin" ||
      hasPermission(user, "purchase_order.view_all") ||
      hasPermission(user, "purchase_order.approve");
    const canViewOwn =
      hasPermission(user, "purchase_order.view_own") ||
      hasPermission(user, "purchase_order.create");
    if (!canViewAll && !canViewOwn) return { allowed: false, status: 403, error: "Forbidden" };
    if (mode === "edit" && !hasPermission(user, "purchase_order.create") && user.role !== "Admin") {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    return { allowed: true, latestVersion: null };
  }

  if (recordType === "finance_order") {
    if (!hasPermission(user, "finance.orders")) return { allowed: false, status: 403, error: "Forbidden" };
    const r = await query(`SELECT COALESCE(version, 1) AS version FROM finance_orders WHERE id = $1 LIMIT 1`, [recordId]);
    return { allowed: true, latestVersion: r?.rows[0] ? Number(r.rows[0].version) : null };
  }

  if (recordType === "client") {
    if (!hasPermission(user, "clients.view")) return { allowed: false, status: 403, error: "Forbidden" };
    if (mode === "edit" && !hasPermission(user, "clients.edit") && !hasPermission(user, "clients.add")) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    const r = await query(`SELECT COALESCE(version, 1) AS version FROM clients WHERE id = $1 LIMIT 1`, [recordId]);
    return { allowed: true, latestVersion: r?.rows[0] ? Number(r.rows[0].version) : null };
  }

  if (recordType === "vendor") {
    if (!hasPermission(user, "vendors.view")) return { allowed: false, status: 403, error: "Forbidden" };
    if (mode === "edit" && !hasPermission(user, "vendors.edit") && !hasPermission(user, "vendors.add")) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    const r = await query(`SELECT COALESCE(version, 1) AS version FROM vendors WHERE id = $1 LIMIT 1`, [recordId]);
    return { allowed: true, latestVersion: r?.rows[0] ? Number(r.rows[0].version) : null };
  }

  if (recordType === "expense_claim") {
    const canAll =
      hasPermission(user, "expenses.view") ||
      hasPermission(user, "expenses.review") ||
      hasPermission(user, "expenses.approve");
    const canOwn = hasPermission(user, "expenses.view_own") || hasPermission(user, "expenses.create");
    if (!canAll && !canOwn) return { allowed: false, status: 403, error: "Forbidden" };
    const r = await query(`SELECT user_id, COALESCE(version, 1) AS version FROM expense_claims WHERE id = $1 LIMIT 1`, [recordId]);
    const row = r?.rows[0];
    if (row && !canAll && row.user_id !== user.userId) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    return { allowed: true, latestVersion: row ? Number(row.version) : null };
  }

  if (recordType === "spec_profile") {
    if (!hasPermission(user, "spec_profiles.view") && !hasPermission(user, "spec_profiles.manage")) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    return { allowed: true, latestVersion: null };
  }

  if (recordType === "employee") {
    if (!hasPermission(user, "employees.manage") && recordId !== user.userId) {
      return { allowed: false, status: 403, error: "Forbidden" };
    }
    return { allowed: true, latestVersion: null };
  }

  return { allowed: false, status: 400, error: "Unsupported record type" };
}

function getInitials(name: string): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

async function listActivePresence(recordType: string, recordId: string, currentUserId: string) {
  const res = await query(
    `SELECT user_id,
            MAX(user_name) AS user_name,
            CASE WHEN BOOL_OR(mode = 'edit') THEN 'edit' ELSE 'view' END AS mode,
            MAX(last_heartbeat_at) AS last_seen_at
     FROM record_presence
     WHERE record_type = $1 AND record_id = $2 AND expires_at > NOW()
     GROUP BY user_id
     ORDER BY MAX(last_heartbeat_at) DESC`,
    [recordType, recordId]
  );

  const activeUsers = (res?.rows || []).map((r: any) => ({
    displayName: String(r.user_name || "Employee"),
    initials: getInitials(String(r.user_name || "E")),
    mode: r.mode === "edit" ? "edit" : "view",
    isSelf: r.user_id === currentUserId,
    lastSeenAt: r.last_seen_at,
  }));

  const others = activeUsers.filter((u: any) => !u.isSelf);
  return {
    activeUsers,
    otherUsers: others,
    editingUsers: others.filter((u: any) => u.mode === "edit"),
    totalActiveUsers: activeUsers.length,
  };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const recordType = String(req.nextUrl.searchParams.get("recordType") || "").trim();
  const recordId = String(req.nextUrl.searchParams.get("recordId") || "").trim();
  if (!ALLOWED_RECORD_TYPES.has(recordType) || !recordId || recordId.length > 120) {
    return NextResponse.json({ error: "Valid recordType and recordId are required." }, { status: 400 });
  }

  try {
    await initDb();
    const access = await authorizeRecordAccess(auth.user, recordType, recordId, "view");
    if (!access.allowed) {
      return NextResponse.json({ error: access.error || "Forbidden" }, { status: access.status || 403 });
    }

    const presence = await listActivePresence(recordType, recordId, auth.user.userId);
    return NextResponse.json({ ...presence, latestVersion: access.latestVersion });
  } catch (err: any) {
    console.error("Presence GET failed:", err?.message || err);
    return NextResponse.json({ error: "Presence service unavailable." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!checkPresenceRateLimit(auth.user.userId)) {
    return NextResponse.json({ error: "Too many presence requests." }, { status: 429 });
  }

  try {
    await initDb();
    const body = await req.json();
    const recordType = String(body.recordType || "").trim();
    const recordId = String(body.recordId || "").trim();
    const tabId = String(body.tabId || "").trim().slice(0, 80);
    const mode = body.mode === "edit" ? "edit" : "view";

    if (!ALLOWED_RECORD_TYPES.has(recordType) || !recordId || recordId.length > 120 || !tabId) {
      return NextResponse.json({ error: "Valid recordType, recordId, and tabId are required." }, { status: 400 });
    }

    const access = await authorizeRecordAccess(auth.user, recordType, recordId, mode);
    if (!access.allowed) {
      return NextResponse.json({ error: access.error || "Forbidden" }, { status: access.status || 403 });
    }

    // Safe cleanup of stale presence rows
    await query(`DELETE FROM record_presence WHERE expires_at < NOW() - interval '1 minute'`, []).catch(() => null);

    await query(
      `INSERT INTO record_presence (record_type, record_id, user_id, tab_id, user_name, mode, last_heartbeat_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW() + ($7 * interval '1 second'))
       ON CONFLICT (record_type, record_id, user_id, tab_id) DO UPDATE SET
         user_name = EXCLUDED.user_name,
         mode = EXCLUDED.mode,
         last_heartbeat_at = NOW(),
         expires_at = EXCLUDED.expires_at`,
      [recordType, recordId, auth.user.userId, tabId, auth.user.name || auth.user.email, mode, DEFAULT_EXPIRY_SECONDS]
    );

    const presence = await listActivePresence(recordType, recordId, auth.user.userId);
    return NextResponse.json({ ...presence, latestVersion: access.latestVersion });
  } catch (err: any) {
    console.error("Presence POST failed:", err?.message || err);
    return NextResponse.json({ error: "Presence service unavailable." }, { status: 503 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const recordType = String(req.nextUrl.searchParams.get("recordType") || "").trim();
  const recordId = String(req.nextUrl.searchParams.get("recordId") || "").trim();
  const tabId = String(req.nextUrl.searchParams.get("tabId") || "").trim();

  try {
    if (recordType && recordId && tabId) {
      await query(
        `DELETE FROM record_presence WHERE record_type = $1 AND record_id = $2 AND user_id = $3 AND tab_id = $4`,
        [recordType, recordId, auth.user.userId, tabId]
      );
    } else if (tabId) {
      await query(`DELETE FROM record_presence WHERE user_id = $1 AND tab_id = $2`, [auth.user.userId, tabId]);
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: true });
  }
}
