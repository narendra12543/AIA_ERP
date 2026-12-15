import crypto from "crypto";
import { query } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { isTrustedAppOrigin, isTrustedOAuthCallbackUrl, resolveTrustedRequestOrigin } from "./app-origin";
import { writeSettingJson } from "./settings-store";

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const GOOGLE_MEET_CREATE_SCOPE = "https://www.googleapis.com/auth/meetings.space.created";
export const GOOGLE_MEET_READ_SCOPE = "https://www.googleapis.com/auth/meetings.space.readonly";

export const GOOGLE_CALENDAR_SCOPES = [
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MEET_CREATE_SCOPE,
  GOOGLE_MEET_READ_SCOPE,
  "openid",
  "email",
] as const;

export class GoogleOAuthConfigError extends Error {
  readonly code: string;
  constructor(message: string, code = "OAUTH_CONFIG_ERROR") {
    super(message);
    this.name = "GoogleOAuthConfigError";
    this.code = code;
  }
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function getGoogleClientCredentials() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
  };
}

export type GoogleConnectionState =
  | "not_connected"
  | "connected"
  | "verification_required"
  | "reconnect_required"
  | "authorization_expired"
  | "access_revoked";

export interface StoredGoogleOrganizerConfig {
  connected: boolean;
  organizerEmail: string;
  googleSub?: string | null;
  emailVerified?: boolean;
  calendarId: string;
  scope?: string;
  refreshTokenEnc: string;
  accessTokenEnc?: string;
  accessExpiresAt?: string | null;
  connectedAt?: string | null;
  connectedBy?: string | null;
  connectedByUserId?: string | null;
  lastError?: string | null;
  oauthPublishingStatus?: "testing_7day_limit" | "production_verified_or_internal";
}

export interface EmployeeGoogleIdentityStatus {
  connected: boolean;
  connectionState: GoogleConnectionState;
  googleEmail: string;
  googleSub?: string | null;
  matchesErpEmail: boolean;
  identityMismatch: boolean;
  mismatchReason?: string | null;
  scopes: string[];
  hasCalendarScope: boolean;
  hasMeetCreateScope: boolean;
  hasMeetReadScope: boolean;
  connectedAt: string | null;
  lastError: string | null;
  connectionRequired: boolean;
}

export function isPersonalOrMismatchedGoogleIdentity(
  googleEmail?: string | null,
  erpOfficialEmail?: string | null
): {
  invalid: boolean;
  reason: "missing" | "personal_gmail" | "email_mismatch" | null;
  message: string | null;
} {
  const g = String(googleEmail || "").trim().toLowerCase();
  const e = String(erpOfficialEmail || "").trim().toLowerCase();
  if (!g) {
    return {
      invalid: true,
      reason: "missing",
      message: "Google did not return a verified email address for this account.",
    };
  }
  const domain = g.split("@")[1] || "";
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return {
      invalid: true,
      reason: "personal_gmail",
      message: `Personal Gmail accounts (${g}) cannot be used to host AVEN360 meetings. Please connect a Google Account created with your official work email (${e || "your company email"}).`,
    };
  }
  if (e && g !== e) {
    return {
      invalid: true,
      reason: "email_mismatch",
      message: `Connected Google Account (${g}) does not match your official AVEN360 email (${e}). Please authorize using your official work email Google account.`,
    };
  }
  return { invalid: false, reason: null, message: null };
}

export function userGoogleOrganizerKey(userId: string): string {
  return `google_organizer_user:${String(userId || "").trim()}`;
}

export function getGoogleOAuthEnvConfig(requestOrigin?: string | null) {
  const creds = getGoogleClientCredentials();
  const appUrl = resolveTrustedRequestOrigin(requestOrigin);
  const envRedirect = (process.env.GOOGLE_REDIRECT_URI || "").trim();

  if (envRedirect && !isTrustedOAuthCallbackUrl(envRedirect, "/api/integrations/google")) {
    throw new GoogleOAuthConfigError(
      "GOOGLE_REDIRECT_URI is not allowlisted. Expected https://aven360.avenautomation.in/api/integrations/google?action=callback",
      "UNTRUSTED_GOOGLE_REDIRECT_URI"
    );
  }

  let redirectUri = `${appUrl}/api/integrations/google?action=callback`;
  if (requestOrigin && isTrustedAppOrigin(requestOrigin) && (!process.env.VERCEL || !envRedirect)) {
    redirectUri = `${appUrl}/api/integrations/google?action=callback`;
  } else if (envRedirect) {
    redirectUri = envRedirect;
  }

  return {
    configured: creds.configured,
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    redirectUri,
  };
}

export async function getStoredGoogleConfig(
  userId?: string,
  userEmail?: string
): Promise<StoredGoogleOrganizerConfig | null> {
  // Never fall back to global org or personal Gmail tokens when an employee userId is required
  if (!userId) return null;
  try {
    const uRes = await query(`SELECT value FROM system_settings WHERE key = $1 LIMIT 1`, [
      userGoogleOrganizerKey(userId),
    ]);
    const uRaw = uRes?.rows[0]?.value;
    if (!uRaw) return null;
    const parsed = (typeof uRaw === "string" ? JSON.parse(uRaw) : uRaw) as StoredGoogleOrganizerConfig;
    // Fail closed if stored user record belongs to a different user
    if (parsed.connectedByUserId && parsed.connectedByUserId !== userId) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function getEmployeeGoogleIdentityStatus(
  userId: string,
  erpEmail?: string
): Promise<EmployeeGoogleIdentityStatus> {
  const cfg = await getStoredGoogleConfig(userId, erpEmail);
  const scopes = String(cfg?.scope || "")
    .split(/\s+/)
    .filter(Boolean);
  const hasTokens = Boolean(cfg?.connected && cfg?.refreshTokenEnc);
  const googleEmail = String(cfg?.organizerEmail || "");
  const identityCheck = isPersonalOrMismatchedGoogleIdentity(googleEmail, erpEmail);
  const identityMismatch = hasTokens && identityCheck.invalid;
  const hasCalendarScope = hasTokens && (scopes.length === 0 || scopes.includes(GOOGLE_CALENDAR_SCOPE));
  const hasMeetCreateScope = hasTokens && scopes.includes(GOOGLE_MEET_CREATE_SCOPE);
  const hasMeetReadScope = hasTokens && scopes.includes(GOOGLE_MEET_READ_SCOPE);
  const lastErr = cfg?.lastError || null;

  let connectionState: GoogleConnectionState = "not_connected";
  if (cfg) {
    if (identityMismatch) {
      connectionState = "verification_required";
    } else if (!hasTokens) {
      if (lastErr && /revoked/i.test(lastErr)) connectionState = "access_revoked";
      else if (lastErr && /expired|7-day|invalid_grant/i.test(lastErr)) connectionState = "authorization_expired";
      else if (lastErr) connectionState = "reconnect_required";
      else connectionState = "not_connected";
    } else if (!hasMeetCreateScope && !hasCalendarScope) {
      connectionState = "reconnect_required";
    } else if (!hasMeetCreateScope) {
      connectionState = "reconnect_required";
    } else {
      connectionState = "connected";
    }
  }

  const effectiveConnected = hasTokens && !identityMismatch;
  return {
    connected: effectiveConnected,
    connectionState,
    googleEmail: hasTokens ? googleEmail : "",
    googleSub: hasTokens ? cfg?.googleSub || null : null,
    matchesErpEmail: Boolean(
      effectiveConnected && erpEmail && googleEmail && googleEmail.toLowerCase() === erpEmail.trim().toLowerCase()
    ),
    identityMismatch,
    mismatchReason: identityMismatch ? identityCheck.message : null,
    scopes,
    hasCalendarScope: effectiveConnected && hasCalendarScope,
    hasMeetCreateScope: effectiveConnected && hasMeetCreateScope,
    hasMeetReadScope: effectiveConnected && hasMeetReadScope,
    connectedAt: effectiveConnected ? cfg?.connectedAt || null : null,
    lastError: identityMismatch ? identityCheck.message : lastErr,
    connectionRequired: !effectiveConnected,
  };
}

export function buildGoogleOAuthUrl(params: {
  state: string;
  redirectUri: string;
  loginHint?: string;
  codeChallenge?: string;
  includeMeetScopes?: boolean;
}): string {
  const creds = getGoogleClientCredentials();
  if (!creds.configured) {
    throw new GoogleOAuthConfigError(
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server.",
      "GOOGLE_OAUTH_NOT_CONFIGURED"
    );
  }
  if (!isTrustedOAuthCallbackUrl(params.redirectUri, "/api/integrations/google")) {
    throw new GoogleOAuthConfigError(
      "Untrusted Google Calendar OAuth redirect URI.",
      "UNTRUSTED_GOOGLE_REDIRECT_URI"
    );
  }
  const scopes =
    params.includeMeetScopes === false
      ? [GOOGLE_CALENDAR_SCOPE, "openid", "email"]
      : [...GOOGLE_CALENDAR_SCOPES];
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", creds.clientId);
  u.searchParams.set("redirect_uri", params.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", scopes.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", params.state);
  if (params.codeChallenge) {
    u.searchParams.set("code_challenge", params.codeChallenge);
    u.searchParams.set("code_challenge_method", "S256");
  }
  if (params.loginHint) {
    u.searchParams.set("login_hint", params.loginHint);
  }
  return u.toString();
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  redirectUri: string;
  connectedByEmail: string;
  userId?: string;
  alsoUpdateOrgDefault?: boolean;
  codeVerifier?: string;
}): Promise<StoredGoogleOrganizerConfig> {
  const creds = getGoogleClientCredentials();
  if (!creds.configured) {
    throw new GoogleOAuthConfigError(
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.",
      "GOOGLE_OAUTH_NOT_CONFIGURED"
    );
  }
  if (!isTrustedOAuthCallbackUrl(params.redirectUri, "/api/integrations/google")) {
    throw new GoogleOAuthConfigError(
      "Untrusted Google Calendar OAuth redirect URI.",
      "UNTRUSTED_GOOGLE_REDIRECT_URI"
    );
  }

  const formParams = new URLSearchParams({
    code: params.code,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  });
  if (params.codeVerifier) {
    formParams.set("code_verifier", params.codeVerifier);
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formParams,
    signal: AbortSignal.timeout(12000),
  });
  const tokJson = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokJson?.access_token) {
    throw new Error(tokJson?.error_description || tokJson?.error || "Google token exchange failed.");
  }

  let organizerEmail = "";
  let googleSub: string | null = null;
  let emailVerified = false;
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokJson.access_token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (infoRes.ok) {
      const info = await infoRes.json();
      organizerEmail = String(info?.email || "").trim();
      googleSub = info?.sub ? String(info.sub) : null;
      emailVerified = info?.email_verified !== false;
    }
  } catch {}

  if (!emailVerified) {
    throw new GoogleOAuthConfigError(
      "Your Google account email is not verified yet. Please verify your official email in Google and try connecting again.",
      "GOOGLE_EMAIL_UNVERIFIED"
    );
  }

  const identityCheck = isPersonalOrMismatchedGoogleIdentity(organizerEmail, params.connectedByEmail);
  if (identityCheck.invalid) {
    throw new GoogleOAuthConfigError(
      identityCheck.message || "Google account does not match your official work email.",
      identityCheck.reason === "personal_gmail" ? "PERSONAL_GMAIL_REJECTED" : "GOOGLE_IDENTITY_MISMATCH"
    );
  }

  const existing = await getStoredGoogleConfig(params.userId, params.connectedByEmail);
  const refreshRaw = String(tokJson.refresh_token || "");
  const refreshTokenEnc = refreshRaw ? encryptSecret(refreshRaw) : existing?.refreshTokenEnc || "";
  if (!refreshTokenEnc) {
    throw new Error("Google did not issue a refresh token. Ensure consent prompt is granted.");
  }

  const grantedScope = String(tokJson.scope || existing?.scope || GOOGLE_CALENDAR_SCOPES.join(" "));
  const nextCfg: StoredGoogleOrganizerConfig = {
    connected: true,
    organizerEmail,
    googleSub,
    emailVerified,
    calendarId: "primary",
    scope: grantedScope,
    refreshTokenEnc,
    accessTokenEnc: encryptSecret(tokJson.access_token),
    accessExpiresAt: new Date(Date.now() + Math.max(60, Number(tokJson.expires_in || 3600) - 60) * 1000).toISOString(),
    connectedAt: new Date().toISOString(),
    connectedBy: params.connectedByEmail,
    connectedByUserId: params.userId || null,
    lastError: null,
  };
  if (params.userId) {
    await writeSettingJson(userGoogleOrganizerKey(params.userId), nextCfg, params.connectedByEmail);
  }
  return nextCfg;
}

export async function getValidGoogleAccessToken(
  updatedBy: string,
  userId?: string
): Promise<string> {
  if (!userId) {
    throw new Error("GOOGLE_EMPLOYEE_NOT_CONNECTED");
  }
  const cfg = await getStoredGoogleConfig(userId, updatedBy);
  if (!cfg?.connected || !cfg.refreshTokenEnc) {
    throw new Error("GOOGLE_EMPLOYEE_NOT_CONNECTED");
  }
  const identityCheck = isPersonalOrMismatchedGoogleIdentity(cfg.organizerEmail, updatedBy);
  if (identityCheck.invalid) {
    throw new Error("GOOGLE_IDENTITY_VERIFICATION_REQUIRED");
  }
  const settingsKey = userGoogleOrganizerKey(userId);

  if (cfg.accessTokenEnc && cfg.accessExpiresAt) {
    const expMs = new Date(cfg.accessExpiresAt).getTime();
    if (expMs > Date.now() + 30_000) {
      const token = decryptSecret(cfg.accessTokenEnc);
      if (token) return token;
    }
  }

  const creds = getGoogleClientCredentials();
  if (!creds.configured) throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
  const refreshToken = decryptSecret(cfg.refreshTokenEnc);
  if (!refreshToken) throw new Error("GOOGLE_REFRESH_TOKEN_UNREADABLE");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.access_token) {
    const errText = String(json?.error_description || json?.error || `HTTP ${res.status}`);
    await writeSettingJson(
      settingsKey,
      {
        ...cfg,
        connected: json?.error === "invalid_grant" ? false : cfg.connected,
        lastError:
          json?.error === "invalid_grant"
            ? "Google refresh token expired or revoked (7-day Testing consent or user revocation). Please reconnect."
            : errText,
      },
      updatedBy
    );
    throw new Error(errText);
  }

  await writeSettingJson(
    settingsKey,
    {
      ...cfg,
      accessTokenEnc: encryptSecret(json.access_token),
      accessExpiresAt: new Date(Date.now() + Math.max(60, Number(json.expires_in || 3600) - 60) * 1000).toISOString(),
      lastError: null,
    },
    updatedBy
  );
  return json.access_token;
}

export async function disconnectGoogleOrganizer(
  updatedBy: string,
  opts?: { userId?: string; clearOrgDefault?: boolean }
): Promise<void> {
  const cfg = await getStoredGoogleConfig(opts?.userId, updatedBy);
  if (cfg?.refreshTokenEnc) {
    const tok = decryptSecret(cfg.refreshTokenEnc);
    if (tok) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tok)}`, {
        method: "POST",
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
  }
  const emptyPayload = {
    connected: false,
    organizerEmail: "",
    calendarId: "primary",
    refreshTokenEnc: "",
    accessTokenEnc: "",
    accessExpiresAt: null,
    connectedAt: null,
    connectedBy: updatedBy,
    connectedByUserId: opts?.userId || null,
    lastError: null,
  };
  if (opts?.userId) {
    await writeSettingJson(userGoogleOrganizerKey(opts.userId), emptyPayload, updatedBy);
  }
  if (!opts?.userId || opts?.clearOrgDefault) {
    await writeSettingJson("google_organizer_oauth", emptyPayload, updatedBy);
  }
}

export async function syncMeetingWithGoogleCalendar(params: {
  action: "upsert" | "cancel";
  meeting: {
    id: string;
    title: string;
    description?: string;
    agenda?: string;
    location?: string;
    meetingType: "online" | "physical" | "hybrid";
    startAt: string;
    endAt: string;
    timezone: string;
    attendeeEmails: string[];
    googleEventId?: string | null;
  };
  actorEmail: string;
  actorUserId?: string;
  sendUpdates?: "all" | "externalOnly" | "none";
}): Promise<{
  synced: boolean;
  googleEventId?: string | null;
  googleConferenceId?: string | null;
  meetLink?: string | null;
  status: "synced" | "local_only" | "sync_failed";
  error?: string;
}> {
  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    if (params.action === "cancel") {
      return { synced: true, googleEventId: params.meeting.googleEventId || null, status: "synced" };
    }
    const evId = params.meeting.googleEventId || `gcal_mock_${params.meeting.id}`;
    return {
      synced: true,
      googleEventId: evId,
      googleConferenceId: params.meeting.meetingType === "physical" ? null : `mock-meet-${params.meeting.id.slice(-8)}`,
      meetLink: params.meeting.meetingType === "physical" ? null : `https://meet.google.com/mock-${params.meeting.id.slice(-7)}`,
      status: "synced",
    };
  }

  const cfg = await getStoredGoogleConfig(params.actorUserId, params.actorEmail);
  if (!cfg?.connected) {
    return {
      synced: false,
      status: "local_only",
      error: params.actorUserId
        ? "Your personal Google account is not connected. Connect Google Calendar & Meet in Personal Settings → Connected Integrations."
        : undefined,
    };
  }

  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail, params.actorUserId);
    const calId = encodeURIComponent(cfg.calendarId || "primary");
    const sendUpdatesParam = params.sendUpdates || "all";

    if (params.action === "cancel" && params.meeting.googleEventId) {
      const delRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(params.meeting.googleEventId)}?sendUpdates=${sendUpdatesParam}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10000),
        }
      );
      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        return { synced: false, status: "sync_failed", error: `Google Calendar cancel HTTP ${delRes.status}` };
      }
      return { synced: true, googleEventId: params.meeting.googleEventId, status: "synced" };
    }

    const requestId = crypto.createHash("sha256").update(params.meeting.id).digest("hex").slice(0, 32);
    const bodyPayload: any = {
      summary: params.meeting.title,
      description: [params.meeting.description, params.meeting.agenda ? `Agenda:\n${params.meeting.agenda}` : ""]
        .filter(Boolean)
        .join("\n\n"),
      location: params.meeting.location || undefined,
      start: { dateTime: params.meeting.startAt, timeZone: params.meeting.timezone || "Asia/Kolkata" },
      end: { dateTime: params.meeting.endAt, timeZone: params.meeting.timezone || "Asia/Kolkata" },
      attendees: params.meeting.attendeeEmails.map((email) => ({ email })),
    };

    if (params.meeting.meetingType !== "physical" && !params.meeting.googleEventId) {
      bodyPayload.conferenceData = {
        createRequest: {
          requestId,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      };
    }

    const method = params.meeting.googleEventId ? "PATCH" : "POST";
    const endpoint = params.meeting.googleEventId
      ? `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(params.meeting.googleEventId)}?conferenceDataVersion=1&sendUpdates=${sendUpdatesParam}`
      : `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?conferenceDataVersion=1&sendUpdates=${sendUpdatesParam}`;

    const res = await fetch(endpoint, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(12000),
    });
    let ev = await res.json().catch(() => null);
    if (!res.ok || !ev?.id) {
      return {
        synced: false,
        status: "sync_failed",
        error: String(ev?.error?.message || `Google Calendar API HTTP ${res.status}`).slice(0, 250),
      };
    }

    // Handle asynchronous Google Meet conference provisioning when Google returns statusCode === 'pending'
    const wantsConference = params.meeting.meetingType !== "physical";
    if (
      wantsConference &&
      ev?.conferenceData?.createRequest?.status?.statusCode === "pending" &&
      !ev.hangoutLink
    ) {
      for (const delayMs of [600, 1000]) {
        await new Promise((r) => setTimeout(r, delayMs));
        const pollRes = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(ev.id)}?conferenceDataVersion=1`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(6000),
          }
        ).catch(() => null);
        if (pollRes?.ok) {
          const polled = await pollRes.json().catch(() => null);
          if (polled?.id) ev = polled;
          const st = ev?.conferenceData?.createRequest?.status?.statusCode;
          if (st && st !== "pending") break;
        }
      }
    }

    const meetEntry = Array.isArray(ev?.conferenceData?.entryPoints)
      ? ev.conferenceData.entryPoints.find((e: any) => e.entryPointType === "video")
      : null;

    return {
      synced: true,
      googleEventId: ev.id,
      googleConferenceId: ev?.conferenceData?.conferenceId || null,
      meetLink: meetEntry?.uri || ev.hangoutLink || null,
      status: "synced",
    };
  } catch (err: any) {
    return {
      synced: false,
      status: "sync_failed",
      error: String(err?.message || "Google sync unavailable").slice(0, 250),
    };
  }
}

export async function listUpcomingGoogleCalendarEvents(params: {
  actorEmail: string;
  actorUserId?: string;
  timeMin?: string;
  timeMax?: string;
  maxResults?: number;
}): Promise<{
  synced: boolean;
  events: Array<{
    googleEventId: string;
    title: string;
    description: string;
    location: string;
    startAt: string;
    endAt: string;
    timezone: string;
    status: string;
    meetLink: string;
    googleConferenceId: string;
    attendeeEmails: string[];
    organizerEmail: string;
  }>;
  error?: string;
}> {
  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    return { synced: true, events: [] };
  }
  const cfg = await getStoredGoogleConfig(params.actorUserId, params.actorEmail);
  if (!cfg?.connected) {
    return {
      synced: false,
      events: [],
      error: params.actorUserId
        ? "Connect your personal Google account to synchronize calendar events."
        : "Google Organizer is not connected.",
    };
  }
  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail, params.actorUserId);
    const calId = encodeURIComponent(cfg.calendarId || "primary");
    const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`);
    u.searchParams.set("singleEvents", "true");
    u.searchParams.set("orderBy", "startTime");
    u.searchParams.set("maxResults", String(Math.min(50, Math.max(5, params.maxResults ?? 25))));
    u.searchParams.set("timeMin", params.timeMin || new Date(Date.now() - 24 * 3600 * 1000).toISOString());
    if (params.timeMax) u.searchParams.set("timeMax", params.timeMax);

    const res = await fetch(u.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        synced: false,
        events: [],
        error: String(json?.error?.message || `Google Calendar events HTTP ${res.status}`).slice(0, 250),
      };
    }

    const mapped = (Array.isArray(json?.items) ? json.items : [])
      .filter((it: any) => it?.id && (it?.start?.dateTime || it?.start?.date))
      .map((it: any) => {
        const startAt = String(it.start?.dateTime || `${it.start?.date}T09:00:00+05:30`);
        const endAt = String(it.end?.dateTime || `${it.end?.date}T10:00:00+05:30`);
        const meetEntry = Array.isArray(it?.conferenceData?.entryPoints)
          ? it.conferenceData.entryPoints.find((e: any) => e.entryPointType === "video")
          : null;
        return {
          googleEventId: String(it.id),
          title: String(it.summary || "Google Calendar Event"),
          description: String(it.description || ""),
          location: String(it.location || ""),
          startAt,
          endAt,
          timezone: String(it.start?.timeZone || "Asia/Kolkata"),
          status: it.status === "cancelled" ? "cancelled" : "scheduled",
          meetLink: String(meetEntry?.uri || it.hangoutLink || ""),
          googleConferenceId: String(it?.conferenceData?.conferenceId || ""),
          attendeeEmails: Array.isArray(it.attendees)
            ? it.attendees.map((a: any) => String(a?.email || "").trim().toLowerCase()).filter(Boolean)
            : [],
          organizerEmail: String(it.organizer?.email || cfg.organizerEmail || ""),
        };
      });

    return { synced: true, events: mapped };
  } catch (err: any) {
    return {
      synced: false,
      events: [],
      error: String(err?.message || "Could not fetch Google Calendar events").slice(0, 250),
    };
  }
}
