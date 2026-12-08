import { NextRequest, NextResponse } from "next/server";
import { initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import { withTransaction } from "@/lib/db-integrity";
import { isProfilePermittedForUser } from "@/lib/company-profiles";
import {
  companyProfilesTableExists,
  getCompanyProfileByIdServer,
  isCompanyProfileReferenced,
  updateCompanyProfileServer,
} from "@/lib/company-profiles-server";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { id } = await context.params;
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  await initDb();
  const profile = await getCompanyProfileByIdServer(id);
  if (!profile) {
    return NextResponse.json({ error: "Company profile not found." }, { status: 404 });
  }

  const canManage =
    normalizeRole(auth.user.role) === "Admin" || hasPermission(auth.user, "company.manage");
  if (!canManage && !isProfilePermittedForUser(profile, auth.user.role)) {
    return NextResponse.json({ error: "Forbidden: You do not have access to this company profile." }, { status: 403 });
  }

  return NextResponse.json({ profile });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { id } = await context.params;
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  try {
    await initDb();
    if (!(await companyProfilesTableExists())) {
      return NextResponse.json({ error: "Migration 014 is pending." }, { status: 503 });
    }
    const body = await req.json();
    const action = String(body.action || "").trim();

    let patchBody = { ...body };
    let auditAction = "COMPANY_PROFILE_UPDATED";
    if (action === "set_default") {
      patchBody = { is_default: true, is_active: true };
      auditAction = "COMPANY_PROFILE_SET_DEFAULT";
    } else if (action === "activate") {
      patchBody = { is_active: true };
      auditAction = "COMPANY_PROFILE_ACTIVATED";
    } else if (action === "deactivate") {
      patchBody = { is_active: false };
      auditAction = "COMPANY_PROFILE_DEACTIVATED";
    }

    const updated = await withTransaction(async (client) => {
      return updateCompanyProfileServer(id, patchBody, auth.user.email, client);
    });

    await logAudit(
      auth.user.userId,
      auditAction,
      { companyId: updated.id, name: updated.name, isDefault: updated.is_default, isActive: updated.is_active },
      { actorName: auth.user.name, module: "company", recordRef: updated.id }
    );

    return NextResponse.json({ success: true, profile: updated });
  } catch (err: any) {
    const msg = String(err?.message || "Failed to update company profile.");
    const status = msg.includes("not found") ? 404 : msg.includes("Cannot deactivate") || msg.includes("must be") ? 400 : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return PATCH(req, context);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { id } = await context.params;
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  try {
    await initDb();
    if (!(await companyProfilesTableExists())) {
      return NextResponse.json({ error: "Migration 014 is pending." }, { status: 503 });
    }
    const existing = await getCompanyProfileByIdServer(id);
    if (!existing) {
      return NextResponse.json({ error: "Company profile not found." }, { status: 404 });
    }
    if (id === "primary" || existing.is_default) {
      return NextResponse.json(
        { error: "Cannot delete the default or primary company profile. Set another default or deactivate instead." },
        { status: 409 }
      );
    }

    const refCheck = await isCompanyProfileReferenced(id);
    if (refCheck.referenced) {
      return NextResponse.json(
        {
          error: `Cannot delete "${existing.name}" because it is referenced by existing documents (${refCheck.counts.quotes} quotations/invoices, ${refCheck.counts.purchaseOrders} POs, ${refCheck.counts.financeOrders} finance orders). Deactivate the profile instead to preserve document history.`,
          counts: refCheck.counts,
        },
        { status: 409 }
      );
    }

    await withTransaction(async (client) => {
      await client.query(`DELETE FROM company_profiles WHERE id = $1`, [id]);
    });

    await logAudit(
      auth.user.userId,
      "COMPANY_PROFILE_DELETED",
      { companyId: id, name: existing.name },
      { actorName: auth.user.name, module: "company", recordRef: id }
    );

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to delete company profile." }, { status: 500 });
  }
}
