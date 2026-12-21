import { NextRequest, NextResponse } from "next/server";
import { initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import { withTransaction } from "@/lib/db-integrity";
import { getFallbackDefaultCompany } from "@/lib/company-profiles";
import {
  companyProfilesTableExists,
  createCompanyProfileServer,
  getDefaultCompanyProfileServer,
  listCompanyProfilesServer,
  updateCompanyProfileServer,
} from "@/lib/company-profiles-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function extractClientError(err: any): { status: number; message: string } {
  const msg = String(err?.message || "Company profile operation failed.");
  if (err?.code === "23505" || msg.toLowerCase().includes("duplicate") || msg.toLowerCase().includes("unique")) {
    return { status: 409, message: "A company profile with this Profile Code or identifier already exists." };
  }
  if (
    msg.includes("required") ||
    msg.includes("must be") ||
    msg.includes("invalid") ||
    msg.includes("Cannot deactivate")
  ) {
    return { status: 400, message: msg };
  }
  return { status: 500, message: msg };
}

// GET /api/company
// Default mode: returns active default company profile object (100% backward-compatible with legacy consumers).
// ?mode=list: returns { profiles, defaultCompany } filtered by role permissions & active status (Admin can pass ?includeInactive=1).
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("mode");
  const search = searchParams.get("search") || "";
  const canManage =
    normalizeRole(auth.user.role) === "Admin" || hasPermission(auth.user, "company.manage");
  const includeInactive = canManage && searchParams.get("includeInactive") === "1";

  if (!isDbConfigured()) {
    const def = getFallbackDefaultCompany();
    if (mode === "list") {
      return NextResponse.json({ profiles: [def], defaultCompany: def }, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
    }
    return NextResponse.json(def, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
  }

  try {
    await initDb();
    if (mode === "list") {
      const profiles = await listCompanyProfilesServer({
        includeInactive,
        search,
        userRole: auth.user.role,
        isAdmin: canManage,
      });
      const defaultCompany =
        profiles.find((p) => p.is_default && p.is_active !== false) ||
        (await getDefaultCompanyProfileServer());
      return NextResponse.json({ profiles, defaultCompany }, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
    }

    const defaultCompany = await getDefaultCompanyProfileServer();
    return NextResponse.json(defaultCompany, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
  } catch (err: any) {
    console.warn("Company profile GET fallback warning:", err?.message || err);
    const def = getFallbackDefaultCompany();
    if (mode === "list") {
      return NextResponse.json({ profiles: [def], defaultCompany: def }, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
    }
    return NextResponse.json(def, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
  }
}

// POST /api/company (Admin / company.manage: Create a new Issuing Company Profile)
export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await initDb();
    const hasTable = await companyProfilesTableExists();
    if (!hasTable) {
      return NextResponse.json(
        { error: "Company profiles table (migration 014) is not applied yet.", code: "MIGRATION_PENDING" },
        { status: 503 }
      );
    }

    const body = await req.json();
    const created = await withTransaction(async (client) => {
      return createCompanyProfileServer(body, auth.user.email, client);
    });

    await logAudit(
      auth.user.userId,
      "COMPANY_PROFILE_CREATED",
      {
        companyId: created.id,
        profileCode: created.profile_code,
        name: created.name,
        gstin: created.gstin,
        isDefault: created.is_default,
      },
      { actorName: auth.user.name, module: "company", recordRef: created.id }
    );

    return NextResponse.json({ success: true, profile: created }, { status: 201 });
  } catch (err: any) {
    const mapped = extractClientError(err);
    return NextResponse.json({ success: false, error: mapped.message }, { status: mapped.status });
  }
}

// PUT /api/company (Admin / company.manage: Update existing profile by body.id || 'primary')
export async function PUT(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await initDb();
    const body = await req.json();
    let targetId = String(body.id || "").trim();

    const hasTable = await companyProfilesTableExists();
    if (!hasTable) {
      // Legacy fallback update on company_info if migration 014 is pending
      const { query } = await import("@/lib/db");
      await query(
        `INSERT INTO company_info (id, name, gstin, pan, data)
         VALUES ('primary', $1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           gstin = EXCLUDED.gstin,
           pan = EXCLUDED.pan,
           data = EXCLUDED.data,
           updated_at = CURRENT_TIMESTAMP`,
        [body.name, body.gstin, body.pan, JSON.stringify(body)]
      );
      return NextResponse.json({ success: true, profile: { ...body, id: "primary" } }, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
    }

    if (!targetId) {
      const def = await getDefaultCompanyProfileServer();
      targetId = def?.id || "primary";
    }

    const updated = await withTransaction(async (client) => {
      return updateCompanyProfileServer(targetId, body, auth.user.email, client);
    });

    await logAudit(
      auth.user.userId,
      "COMPANY_PROFILE_UPDATED",
      {
        companyId: updated.id,
        profileCode: updated.profile_code,
        name: updated.name,
        gstin: updated.gstin,
      },
      { actorName: auth.user.name, module: "company", recordRef: updated.id }
    );

    return NextResponse.json(
      { success: true, profile: updated },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err: any) {
    const mapped = extractClientError(err);
    return NextResponse.json({ success: false, error: mapped.message }, { status: mapped.status });
  }
}
