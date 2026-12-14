import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit, verifyStepUpAuthorization } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { resolveTrustedRequestOrigin } from "@/lib/app-origin";
import {
  buildGoogleOAuthUrl,
  createPkcePair,
  disconnectGoogleOrganizer,
  exchangeGoogleAuthCode,
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MEET_CREATE_SCOPE,
  GOOGLE_MEET_READ_SCOPE,
  GoogleOAuthConfigError,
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
    const metaRaw = req.cookies.get("aven_gcal_meta")?.value || "";
    let meta: { codeVerifier?: string; redirectUri?: string } = {};
    try {
      if (metaRaw) meta = JSON.parse(metaRaw);
    } catch {}

    if (!state || !expectedState || state !== expectedState || !code) {
      return NextResponse.redirect(`${origin}/?google_oauth=error&msg=invalid_state`);
    }

    try {
      const env = getGoogleOAuthEnvConfig(origin);
      const effectiveRedirectUri = meta.redirectUri || env.redirectUri;
      await exchangeGoogleAuthCode({
        code,
        redirectUri: effectiveRedirectUri,
        connectedByEmail: actorEmail,
        codeVerifier: meta.codeVerifier,
      });
      await logAudit(null, "GOOGLE_ORGANIZER_CONNECTED", { actorEmail }, { module: "calendar", outcome: "SUCCESS" });
      const resp = NextResponse.redirect(`${origin}/?google_oauth=connected`);
      resp.cookies.delete("aven_gcal_state");
      resp.cookies.delete("aven_gcal_actor");
      resp.cookies.delete("aven_gcal_meta");
      return resp;
    } catch (err: any) {
      const resp = NextResponse.redirect(
        `${origin}/?google_oauth=error&msg=${encodeURIComponent(String(err?.message || "oauth_failed").slice(0, 140))}`
      );
      resp.cookies.delete("aven_gcal_state");
      resp.cookies.delete("aven_gcal_actor");
      resp.cookies.delete("aven_gcal_meta");
      return resp;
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
  let envCfg: { configured: boolean; redirectUri: string };
  let configError: string | null = null;
  try {
    const resolved = getGoogleOAuthEnvConfig(req.nextUrl.origin);
    envCfg = { configured: resolved.configured, redirectUri: resolved.redirectUri };
  } catch (err: any) {
    envCfg = { configured: false, redirectUri: "" };
    configError = String(err?.message || "Invalid Google OAuth configuration.");
  }

  const scopeTokens = String(stored?.scope || "").split(/\s+/).filter(Boolean);
  const calendarScopeGranted =
    Boolean(stored?.connected) &&
    (scopeTokens.length === 0 || scopeTokens.includes(GOOGLE_CALENDAR_SCOPE));
  const meetCreateGranted = Boolean(stored?.connected) && scopeTokens.includes(GOOGLE_MEET_CREATE_SCOPE);
  const meetReadGranted = Boolean(stored?.connected) && scopeTokens.includes(GOOGLE_MEET_READ_SCOPE);

  // Public-safe connection indicator for calendar UI vs detailed config for Admin
  return NextResponse.json({
    envConfigured: envCfg.configured,
    configError: canAdmin ? configError : null,
    mockMode: process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production",
    connected: Boolean(stored?.connected),
    organizerEmail: canAdmin ? stored?.organizerEmail || "" : stored?.connected ? "Company Organizer Connected" : "",
    connectedAt: stored?.connectedAt || null,
    lastError: stored?.lastError || configError || null,
    redirectUri: canAdmin ? envCfg.redirectUri : undefined,
    grantedScopes: canAdmin ? scopeTokens : [],
    calendar: {
      connected: Boolean(stored?.connected),
      organizerEmail: canAdmin ? stored?.organizerEmail || "" : stored?.connected ? "Company Organizer Connected" : "",
      scopeGranted: calendarScopeGranted,
      status: configError ? "config_error" : stored?.lastError ? "error" : stored?.connected ? "connected" : "disconnected",
      lastError: stored?.lastError || configError || null,
      connectedAt: stored?.connectedAt || null,
    },
    meet: {
      connected: Boolean(stored?.connected),
      spaceCreateGranted: meetCreateGranted,
      spaceReadGranted: meetReadGranted,
      status: configError
        ? "config_error"
        : !stored?.connected
        ? "disconnected"
        : meetCreateGranted
        ? "connected"
        : "calendar_fallback_only",
      note:
        stored?.connected && !meetCreateGranted
          ? "Reconnect Google Organizer to grant direct Google Meet REST API scopes (meetings.space.created & meetings.space.readonly)."
          : "Direct Google Meet REST API v2 space creation active when Organizer is connected with Meet scopes.",
    },
    notes: {
      quotaNote: "Google Calendar & Meet REST APIs use your configured Google Cloud OAuth project quotas.",
      consentWarning: "In Google Cloud OAuth Consent Screen 'Testing' mode, refresh tokens expire after 7 days unless published to Production or set Internal.",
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
    try {
      const envCfg = getGoogleOAuthEnvConfig(req.nextUrl.origin);
      if (!envCfg.configured) {
        return NextResponse.json(
          {
            error: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured in server environment variables.",
            code: "GOOGLE_OAUTH_NOT_CONFIGURED",
          },
          { status: 400 }
        );
      }
      const state = crypto.randomBytes(24).toString("hex");
      const pkce = createPkcePair();
      const url = buildGoogleOAuthUrl({
        state,
        redirectUri: envCfg.redirectUri,
        loginHint: typeof body.loginHint === "string" ? body.loginHint.trim() : undefined,
        codeChallenge: pkce.codeChallenge,
        includeMeetScopes: body.includeMeetScopes !== false,
      });
      const res = NextResponse.json({ authUrl: url, redirectUri: envCfg.redirectUri });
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
      res.cookies.set(
        "aven_gcal_meta",
        JSON.stringify({ codeVerifier: pkce.codeVerifier, redirectUri: envCfg.redirectUri }),
        {
          httpOnly: true,
          secure: isProduction,
          sameSite: "lax",
          path: "/",
          maxAge: 600,
        }
      );
      return res;
    } catch (err: any) {
      const status = err instanceof GoogleOAuthConfigError ? 400 : 500;
      return NextResponse.json(
        {
          error: String(err?.message || "Unable to start Google Calendar & Meet authorization."),
          code: err instanceof GoogleOAuthConfigError ? err.code : "OAUTH_START_FAILED",
        },
        { status }
      );
    }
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
