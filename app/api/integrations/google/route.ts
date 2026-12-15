import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit, verifyStepUpAuthorization } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { isTrustedAppOrigin, resolveTrustedRequestOrigin } from "@/lib/app-origin";
import { inspectUserMailboxes } from "@/lib/mail-auth";
import { isZohoMockEnabled } from "@/lib/zoho-mail";
import {
  attachGoogleOAuthContextCookie,
  clearGoogleOAuthContextCookie,
  consumeGoogleOAuthTransactionOnCallback,
  createGoogleOAuthTransaction,
  GOOGLE_OAUTH_COOKIE_PATH,
  GOOGLE_ORGANIZER_CTX_COOKIE,
  shouldUseSecureOAuthCookie,
} from "@/lib/google-oauth-tx";
import {
  buildGoogleOAuthUrl,
  createPkcePair,
  disconnectGoogleOrganizer,
  exchangeGoogleAuthCode,
  getEmployeeGoogleIdentityStatus,
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MEET_CREATE_SCOPE,
  GOOGLE_MEET_READ_SCOPE,
  GoogleOAuthConfigError,
  getGoogleOAuthEnvConfig,
  getStoredGoogleConfig,
} from "@/lib/google-calendar";

const isProduction = process.env.NODE_ENV === "production";

export const dynamic = "force-dynamic";

function redirectOrganizerOAuth(origin: string, pathAndQuery: string, req: NextRequest) {
  const res = NextResponse.redirect(`${origin}${pathAndQuery}`);
  clearGoogleOAuthContextCookie(
    res,
    GOOGLE_ORGANIZER_CTX_COOKIE,
    GOOGLE_OAUTH_COOKIE_PATH.google_organizer,
    req
  );
  const secure = shouldUseSecureOAuthCookie(req);
  res.cookies.set("aven_gcal_state", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  res.cookies.set("aven_gcal_actor", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  res.cookies.set("aven_gcal_meta", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}

function canUsePersonalGoogleMeet(user: any): boolean {
  return (
    hasPermission(user, "calendar.create") ||
    hasPermission(user, "calendar.view") ||
    hasPermission(user, "connect.message") ||
    hasPermission(user, "calendar.google_admin") ||
    hasPermission(user, "security.manage")
  );
}

export async function GET(req: NextRequest) {
  const action = (req.nextUrl.searchParams.get("action") || "status").toLowerCase();

  // OAuth callback flow redirected from accounts.google.com
  if (action === "callback") {
    const code = req.nextUrl.searchParams.get("code") || "";
    const state = req.nextUrl.searchParams.get("state") || "";
    const oauthErr = req.nextUrl.searchParams.get("error") || "";
    const origin = resolveTrustedRequestOrigin(req.nextUrl.origin);

    if (oauthErr) {
      return redirectOrganizerOAuth(
        origin,
        `/?google_oauth=error&msg=${encodeURIComponent(oauthErr.slice(0, 140))}`,
        req
      );
    }

    if (!state) {
      return redirectOrganizerOAuth(origin, "/?google_oauth=error&code=invalid_state&msg=invalid_state", req);
    }

    if (!code) {
      return redirectOrganizerOAuth(origin, "/?google_oauth=error&code=missing_code&msg=missing_code", req);
    }

    const tx = await consumeGoogleOAuthTransactionOnCallback({
      req,
      provider: "google_organizer",
      cookieName: GOOGLE_ORGANIZER_CTX_COOKIE,
      expectedPathname: GOOGLE_OAUTH_COOKIE_PATH.google_organizer,
      state,
      code,
    });
    if (!("session" in tx)) {
      return redirectOrganizerOAuth(
        tx.appOrigin,
        `/?google_oauth=error&code=${encodeURIComponent(tx.errorCode)}&msg=${encodeURIComponent(tx.errorMessage.slice(0, 140))}`,
        req
      );
    }

    const canAdminCallback =
      hasPermission(tx.session, "calendar.google_admin") ||
      hasPermission(tx.session, "security.manage");
    const isOrgMode = tx.scopeMode === "org";
    const allowedCallback = isOrgMode ? canAdminCallback : canUsePersonalGoogleMeet(tx.session);
    if (!allowedCallback) {
      return redirectOrganizerOAuth(
        tx.appOrigin,
        `/?google_oauth=error&code=forbidden&msg=${encodeURIComponent("Google Calendar & Meet organizer permission is no longer granted.")}`,
        req
      );
    }

    try {
      const savedCfg = await exchangeGoogleAuthCode({
        code,
        redirectUri: tx.redirectUri,
        connectedByEmail: tx.session.email,
        userId: tx.session.userId,
        alsoUpdateOrgDefault: isOrgMode && canAdminCallback,
        codeVerifier: tx.codeVerifier,
      });
      await logAudit(
        tx.session.userId,
        "GOOGLE_ORGANIZER_CONNECTED",
        {
          actorEmail: tx.session.email,
          googleEmail: savedCfg.organizerEmail,
          scopeMode: tx.scopeMode,
        },
        { module: "calendar", outcome: "SUCCESS" }
      );
      const targetQuery =
        tx.scopeMode === "personal" ? "/?google_oauth=connected&mode=personal" : "/?google_oauth=connected";
      return redirectOrganizerOAuth(tx.appOrigin, targetQuery, req);
    } catch (err: any) {
      const safeMsg =
        err instanceof GoogleOAuthConfigError
          ? err.message
          : "Google organizer token exchange failed. Please try connecting again.";
      return redirectOrganizerOAuth(
        tx.appOrigin,
        `/?google_oauth=error&code=oauth_failed&msg=${encodeURIComponent(safeMsg.slice(0, 140))}`,
        req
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
  const scopeParam = (req.nextUrl.searchParams.get("scope") || "").toLowerCase();

  const personal = await getEmployeeGoogleIdentityStatus(auth.user.userId, auth.user.email);
  let zohoSender: { available: boolean; email: string; displayName: string } = {
    available: false,
    email: "",
    displayName: "",
  };
  try {
    const mailboxes = await inspectUserMailboxes({
      userId: auth.user.userId,
      id: auth.user.id,
      email: auth.user.email,
      role: auth.user.role,
      roleSlug: auth.user.roleSlug,
      roleId: auth.user.roleId,
    });
    const sendable = mailboxes.filter(
      (m) => m.authorized && m.capabilities.send && m.isEnabled && (m.connectionStatus === "connected" || isZohoMockEnabled())
    );
    const preferred =
      sendable.find((m) => m.emailAddress.toLowerCase() === String(auth.user.email || "").trim().toLowerCase()) ||
      sendable[0];
    if (preferred) {
      zohoSender = {
        available: true,
        email: preferred.emailAddress,
        displayName: preferred.displayName || auth.user.name,
      };
    }
  } catch {}
  const stored =
    scopeParam === "personal"
      ? await getStoredGoogleConfig(auth.user.userId, auth.user.email)
      : canAdmin
      ? (await getStoredGoogleConfig()) || (await getStoredGoogleConfig(auth.user.userId, auth.user.email))
      : await getStoredGoogleConfig(auth.user.userId, auth.user.email);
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
  const showEmail = canAdmin || scopeParam === "personal" || personal.connected;

  return NextResponse.json({
    envConfigured: envCfg.configured,
    configError: canAdmin || scopeParam === "personal" ? configError : null,
    mockMode: process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production",
    connected: Boolean(stored?.connected),
    organizerEmail: showEmail ? stored?.organizerEmail || "" : "",
    connectedAt: stored?.connectedAt || null,
    lastError: stored?.lastError || configError || null,
    redirectUri: canAdmin || scopeParam === "personal" ? envCfg.redirectUri : undefined,
    grantedScopes: canAdmin || scopeParam === "personal" ? scopeTokens : [],
    personal,
    erpIdentity: { id: auth.user.userId, name: auth.user.name, email: auth.user.email },
    zohoSender,
    calendar: {
      connected: Boolean(stored?.connected),
      organizerEmail: showEmail ? stored?.organizerEmail || "" : "",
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
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const canAdmin =
    hasPermission(auth.user, "calendar.google_admin") ||
    hasPermission(auth.user, "security.manage");

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").toLowerCase();
  const scopeMode: "personal" | "org" = body.scopeMode === "personal" ? "personal" : "org";

  if (scopeMode === "org" && !canAdmin) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }
  if (scopeMode === "personal" && !canUsePersonalGoogleMeet(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Google Calendar/Meet access required.", code: "FORBIDDEN" }, { status: 403 });
  }

  if (action === "start_oauth") {
    if ((auth.user as any).coreExpired || auth.user.mustChangePassword || auth.user.onboardingRequired) {
      return NextResponse.json(
        { error: "Active core ERP session and completed security setup required before linking Google Organizer.", code: "RESTRICTED_SESSION" },
        { status: 403 }
      );
    }
    if (!isTrustedAppOrigin(req.nextUrl.origin)) {
      return NextResponse.json({ error: "Untrusted application origin for Google OAuth." }, { status: 403 });
    }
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
      const appOrigin = resolveTrustedRequestOrigin(req.nextUrl.origin);
      const state = crypto.randomBytes(32).toString("hex");
      const pkce = createPkcePair();
      const txMeta = await createGoogleOAuthTransaction({
        provider: "google_organizer",
        userId: auth.user.userId,
        sessionId: auth.user.id,
        state,
        codeVerifier: pkce.codeVerifier,
        redirectUri: envCfg.redirectUri,
        scopeMode,
      });
      const url = buildGoogleOAuthUrl({
        state,
        redirectUri: envCfg.redirectUri,
        loginHint: typeof body.loginHint === "string" ? body.loginHint.trim() : auth.user.email,
        codeChallenge: pkce.codeChallenge,
        includeMeetScopes: body.includeMeetScopes !== false,
      });
      const res = NextResponse.json({ authUrl: url, redirectUri: envCfg.redirectUri });
      attachGoogleOAuthContextCookie(res, {
        req,
        cookieName: GOOGLE_ORGANIZER_CTX_COOKIE,
        cookiePath: GOOGLE_OAUTH_COOKIE_PATH.google_organizer,
        provider: "google_organizer",
        state,
        sessionId: auth.user.id,
        sessionToken: auth.user.token,
        userId: auth.user.userId,
        appOrigin,
        redirectUri: envCfg.redirectUri,
        expiresAtMs: txMeta.expiresAtMs,
      });
      const secure = shouldUseSecureOAuthCookie(req);
      res.cookies.set("aven_gcal_state", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
      res.cookies.set("aven_gcal_actor", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
      res.cookies.set("aven_gcal_meta", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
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
    if (scopeMode === "org") {
      const stepUpOk = await verifyStepUpAuthorization(auth.user, ["security_admin", "sensitive_op"]);
      if (!stepUpOk && isProduction) {
        return NextResponse.json(
          { error: "Fresh step-up authentication required to disconnect organization Google organizer.", code: "STEP_UP_REQUIRED" },
          { status: 403 }
        );
      }
    }
    await disconnectGoogleOrganizer(auth.user.email, {
      userId: auth.user.userId,
      clearOrgDefault: scopeMode === "org",
    });
    await logAudit(
      auth.user.userId,
      "GOOGLE_ORGANIZER_DISCONNECTED",
      { scopeMode },
      { actorName: auth.user.name, module: "calendar", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, connected: false });
  }

  return NextResponse.json({ error: "Unsupported Google integration action." }, { status: 400 });
}
