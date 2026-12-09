import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit, verifyStepUpAuthorization } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { resolveTrustedRequestOrigin } from "@/lib/app-origin";
import {
  buildGoogleOAuthUrl,
  disconnectGoogleOrganizer,
  exchangeGoogleAuthCode,
  getGoogleOAuthEnvConfig,
  getStoredGoogleConfig,
} from "@/lib/google-calendar";

const isProduction = process.env.NODE_ENV === "production";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const action = (req.nextUrl.searchParams.get("action") || "status").toLowerCase();

  // OAuth callback flow redirected from accounts.google.com
  if (action === "callback") {
    const code = req.nextUrl.searchParams.get("code") || "";
    const state = req.nextUrl.searchParams.get("state") || "";
    const oauthErr = req.nextUrl.searchParams.get("error") || "";
    const origin = resolveTrustedRequestOrigin(req.nextUrl.origin);

    if (oauthErr) {
      return NextResponse.redirect(`${origin}/?google_oauth=error&msg=${encodeURIComponent(oauthErr)}`);
    }

    const expectedState = req.cookies.get("aven_gcal_state")?.value || "";
    const actorEmail = req.cookies.get("aven_gcal_actor")?.value || "admin";
    if (!state || !expectedState || state !== expectedState || !code) {
      return NextResponse.redirect(`${origin}/?google_oauth=error&msg=invalid_state`);
    }

    try {
      const env = getGoogleOAuthEnvConfig(origin);
      await exchangeGoogleAuthCode({
        code,
        redirectUri: env.redirectUri,
        connectedByEmail: actorEmail,
      });
      await logAudit(null, "GOOGLE_ORGANIZER_CONNECTED", { actorEmail }, { module: "calendar", outcome: "SUCCESS" });
      const resp = NextResponse.redirect(`${origin}/?google_oauth=connected`);
      resp.cookies.delete("aven_gcal_state");
      resp.cookies.delete("aven_gcal_actor");
      return resp;
    } catch (err: any) {
      return NextResponse.redirect(
        `${origin}/?google_oauth=error&msg=${encodeURIComponent(String(err?.message || "oauth_failed").slice(0, 120))}`
      );
    }
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canAdmin =
    hasPermission(auth.user, "calendar.google_admin") ||
    hasPermission(auth.user, "security.manage");

  const stored = await getStoredGoogleConfig();
  const envCfg = getGoogleOAuthEnvConfig(req.nextUrl.origin);

  // Public-safe connection indicator for calendar UI vs detailed config for Admin
  return NextResponse.json({
    envConfigured: envCfg.configured,
    mockMode: process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production",
    connected: Boolean(stored?.connected),
    organizerEmail: canAdmin ? stored?.organizerEmail || "" : stored?.connected ? "Company Organizer Connected" : "",
    connectedAt: stored?.connectedAt || null,
    lastError: stored?.lastError || null,
    redirectUri: canAdmin ? envCfg.redirectUri : undefined,
    notes: {
      quotaNote: "Google Calendar API free tier applies standard project/user rate quotas; conferenceDataVersion=1 generates Google Meet links for supported organizer accounts.",
      consentWarning: "In Google Cloud OAuth Consent Screen 'Testing' mode, refresh tokens expire after 7 days unless set to Internal (Workspace) or In Production.",
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const canAdmin =
    hasPermission(auth.user, "calendar.google_admin") ||
    hasPermission(auth.user, "security.manage");
  if (!canAdmin) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();

  if (action === "start_oauth") {
    const envCfg = getGoogleOAuthEnvConfig(req.nextUrl.origin);
    if (!envCfg.configured) {
      return NextResponse.json(
        { error: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured in server environment variables." },
        { status: 400 }
      );
    }
    const state = crypto.randomBytes(24).toString("hex");
    const url = buildGoogleOAuthUrl({
      state,
      redirectUri: envCfg.redirectUri,
      loginHint: typeof body.loginHint === "string" ? body.loginHint.trim() : undefined,
    });
    const res = NextResponse.json({ authUrl: url });
    res.cookies.set("aven_gcal_state", state, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    res.cookies.set("aven_gcal_actor", auth.user.email, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    return res;
  }

  if (action === "disconnect") {
    const stepUpOk = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
    if (!stepUpOk && isProduction) {
      return NextResponse.json(
        { error: "Fresh step-up authentication required to disconnect Google organizer.", code: "STEP_UP_REQUIRED" },
        { status: 403 }
      );
    }
    await disconnectGoogleOrganizer(auth.user.email);
    await logAudit(
      auth.user.userId,
      "GOOGLE_ORGANIZER_DISCONNECTED",
      {},
      { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, connected: false });
  }

  return NextResponse.json({ error: "Unsupported Google integration action." }, { status: 400 });
}
