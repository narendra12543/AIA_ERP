import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { isFeatureEnabled } from "@/lib/feature-flags";
import {
  canAccessALeads,
  canAccessALeadsBrand,
  getAuthorizedALeadsBrands,
  hasPermission,
  isCanonicalAdminSubject,
  type PermissionKey,
} from "@/lib/permissions";
import type { ALeadsBrand } from "./types";
import type { SessionData } from "@/lib/auth";

export async function requireALeadsAuth(
  req: NextRequest,
  opts?: { permission?: PermissionKey; brand?: ALeadsBrand | "BOTH" | null }
): Promise<{ user: SessionData; authorizedBrands: ALeadsBrand[] } | { errorRes: NextResponse }> {
  if (!isFeatureEnabled("aleads")) {
    return {
      errorRes: NextResponse.json(
        { error: "aLeads module is currently disabled by feature flag (ENABLE_ALEADS=false).", code: "FEATURE_DISABLED" },
        { status: 403 }
      ),
    };
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return { errorRes: NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status }) };
  }

  const user = auth.user;
  const isAdmin = isCanonicalAdminSubject(user);
  if (!isAdmin && !canAccessALeads(user)) {
    return {
      errorRes: NextResponse.json({ error: "Forbidden: aLeads workspace access required." }, { status: 403 }),
    };
  }

  const authorizedBrands = getAuthorizedALeadsBrands(user);
  if (authorizedBrands.length === 0) {
    return {
      errorRes: NextResponse.json({ error: "Forbidden: No AVEN or EVORA brand access granted for aLeads." }, { status: 403 }),
    };
  }

  if (opts?.brand && !isAdmin && !canAccessALeadsBrand(user, opts.brand)) {
    return {
      errorRes: NextResponse.json(
        { error: `Forbidden: Cross-brand access to ${opts.brand} is denied for your role.`, code: "CROSS_BRAND_FORBIDDEN" },
        { status: 403 }
      ),
    };
  }

  if (opts?.permission && !isAdmin && !hasPermission(user, opts.permission)) {
    return {
      errorRes: NextResponse.json(
        { error: `Forbidden: Missing permission '${opts.permission}'.`, code: "PERMISSION_DENIED" },
        { status: 403 }
      ),
    };
  }

  return { user, authorizedBrands };
}
