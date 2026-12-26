import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth";
import { getFeatureFlags } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const token =
      req.headers.get("x-tab-session") ||
      req.cookies.get("aven_session")?.value ||
      req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");

    if (!token) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    const session = await verifySession(token);
    if (!session) {
      const res = NextResponse.json({ authenticated: false, message: "Session expired" }, { status: 401 });
      res.cookies.delete("aven_session");
      return res;
    }

    return NextResponse.json(
      {
        authenticated: true,
        mustChangePassword: session.mustChangePassword,
        onboardingRequired: Boolean(session.onboardingRequired),
        onboardingStatus: session.onboardingStatus || "Legacy_Exempt",
        passwordExpiresAt: session.passwordExpiresAt || null,
        authMethod: session.authMethod || "password",
        passkeyExpiryExempt: Boolean(session.passkeyExpiryExempt),
        stepUpVerifiedAt: session.stepUpVerifiedAt || null,
        sessionPolicy: session.sessionPolicy || "fixed",
        user: {
          id: session.userId,
          email: session.email,
          name: session.name,
          role: session.role,
          roleId: session.roleId || null,
          roleSlug: session.roleSlug || session.role,
          workspaceLabel: session.workspaceLabel || null,
          departmentId: session.departmentId || null,
          permissions: session.permissions,
          recordScopes: session.recordScopes || {},
          confidentialFields: session.confidentialFields || {},
          must_change_password: session.mustChangePassword,
          onboarding_required: Boolean(session.onboardingRequired),
          onboarding_status: session.onboardingStatus || "Legacy_Exempt",
          password_expires_at: session.passwordExpiresAt || null,
        },
        featureFlags: getFeatureFlags(),
        expiresAt: session.expiresAt.toISOString(),
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
          Pragma: "no-cache",
        },
      }
    );
  } catch {
    return NextResponse.json({ error: "Session validation error" }, { status: 500 });
  }
}
