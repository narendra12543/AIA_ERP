import crypto from "crypto";
import { query } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { isTrustedAppOrigin, isTrustedOAuthRedirectUri, resolveTrustedRequestOrigin } from "./app-origin";
import { writeSettingJson } from "./settings-store";

export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "openid",
  "email",
] as const;

export interface StoredGoogleOrganizerConfig {
  connected: boolean;
  organizerEmail: string;
  calendarId: string;
  refreshTokenEnc: string;
  accessTokenEnc?: string;
  accessExpiresAt?: string | null;
  connectedAt?: string | null;
  connectedBy?: string | null;
  lastError?: string | null;
  oauthPublishingStatus?: "testing_7day_limit" | "production_verified_or_internal";
}

export function getGoogleOAuthEnvConfig(requestOrigin?: string | null) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  const appUrl = resolveTrustedRequestOrigin(requestOrigin);
  const envRedirect = (process.env.GOOGLE_REDIRECT_URI || "").trim();

  let redirectUri = `${appUrl}/api/integrations/google?action=callback`;
  if (requestOrigin && isTrustedAppOrigin(requestOrigin)) {
    redirectUri = `${appUrl}/api/integrations/google?action=callback`;
  } else if (envRedirect) {
    if (!isTrustedOAuthRedirectUri(envRedirect)) {
      throw new Error("Blocked non-allowlisted GOOGLE_REDIRECT_URI.");
    }
    redirectUri = envRedirect;
  }

  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}

export async function getStoredGoogleConfig(): Promise<StoredGoogleOrganizerConfig | null> {
  try {
    const res = await query(`SELECT value FROM system_settings WHERE key = 'google_organizer_oauth' LIMIT 1`, []);
    const raw = res?.rows[0]?.value;
    if (!raw) return null;
    return JSON.parse(raw) as StoredGoogleOrganizerConfig;
  } catch {
    return null;
  }
}

export function buildGoogleOAuthUrl(params: {
  state: string;
  redirectUri: string;
  loginHint?: string;
}): string {
  const env = getGoogleOAuthEnvConfig();
  if (!env.configured) {
    throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
  }
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", env.clientId);
  u.searchParams.set("redirect_uri", params.redirectUri || env.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GOOGLE_CALENDAR_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("state", params.state);
  if (params.loginHint) {
    u.searchParams.set("login_hint", params.loginHint);
  }
  return u.toString();
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  redirectUri: string;
  connectedByEmail: string;
}): Promise<StoredGoogleOrganizerConfig> {
  const env = getGoogleOAuthEnvConfig();
  if (!env.configured) throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: params.code,
      client_id: env.clientId,
      client_secret: env.clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(12000),
  });
  const tokJson = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokJson?.access_token) {
    throw new Error(tokJson?.error_description || tokJson?.error || "Google token exchange failed.");
  }

  let organizerEmail = "";
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokJson.access_token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (infoRes.ok) {
      const info = await infoRes.json();
      organizerEmail = String(info?.email || "");
    }
  } catch {}

  const existing = await getStoredGoogleConfig();
  const refreshRaw = String(tokJson.refresh_token || "");
  const refreshTokenEnc = refreshRaw ? encryptSecret(refreshRaw) : existing?.refreshTokenEnc || "";
  if (!refreshTokenEnc) {
    throw new Error("Google did not issue a refresh token. Ensure consent prompt is granted.");
  }

  const nextCfg: StoredGoogleOrganizerConfig = {
    connected: true,
    organizerEmail: organizerEmail || existing?.organizerEmail || "organizer",
    calendarId: "primary",
    refreshTokenEnc,
    accessTokenEnc: encryptSecret(tokJson.access_token),
    accessExpiresAt: new Date(Date.now() + Math.max(60, Number(tokJson.expires_in || 3600) - 60) * 1000).toISOString(),
    connectedAt: new Date().toISOString(),
    connectedBy: params.connectedByEmail,
    lastError: null,
  };
  await writeSettingJson("google_organizer_oauth", nextCfg, params.connectedByEmail);
  return nextCfg;
}

async function getValidGoogleAccessToken(updatedBy: string): Promise<string> {
  const cfg = await getStoredGoogleConfig();
  if (!cfg?.connected || !cfg.refreshTokenEnc) {
    throw new Error("GOOGLE_ORGANIZER_DISCONNECTED");
  }

  if (cfg.accessTokenEnc && cfg.accessExpiresAt) {
    const expMs = new Date(cfg.accessExpiresAt).getTime();
    if (expMs > Date.now() + 30_000) {
      const token = decryptSecret(cfg.accessTokenEnc);
      if (token) return token;
    }
  }

  const env = getGoogleOAuthEnvConfig();
  if (!env.configured) throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
  const refreshToken = decryptSecret(cfg.refreshTokenEnc);
  if (!refreshToken) throw new Error("GOOGLE_REFRESH_TOKEN_UNREADABLE");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.clientId,
      client_secret: env.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.access_token) {
    const errText = String(json?.error_description || json?.error || `HTTP ${res.status}`);
    await writeSettingJson(
      "google_organizer_oauth",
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
    "google_organizer_oauth",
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

export async function disconnectGoogleOrganizer(updatedBy: string): Promise<void> {
  const cfg = await getStoredGoogleConfig();
  if (cfg?.refreshTokenEnc) {
    const tok = decryptSecret(cfg.refreshTokenEnc);
    if (tok) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tok)}`, {
        method: "POST",
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
  }
  await writeSettingJson(
    "google_organizer_oauth",
    {
      connected: false,
      organizerEmail: "",
      calendarId: "primary",
      refreshTokenEnc: "",
      accessTokenEnc: "",
      accessExpiresAt: null,
      connectedAt: null,
      connectedBy: updatedBy,
      lastError: null,
    },
    updatedBy
  );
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

  const cfg = await getStoredGoogleConfig();
  if (!cfg?.connected) {
    return { synced: false, status: "local_only" };
  }

  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail);
    const calId = encodeURIComponent(cfg.calendarId || "primary");

    if (params.action === "cancel" && params.meeting.googleEventId) {
      const delRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(params.meeting.googleEventId)}?sendUpdates=all`,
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
      ? `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(params.meeting.googleEventId)}?conferenceDataVersion=1&sendUpdates=all`
      : `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?conferenceDataVersion=1&sendUpdates=all`;

    const res = await fetch(endpoint, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(12000),
    });
    const ev = await res.json().catch(() => null);
    if (!res.ok || !ev?.id) {
      return {
        synced: false,
        status: "sync_failed",
        error: String(ev?.error?.message || `Google Calendar API HTTP ${res.status}`).slice(0, 250),
      };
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
