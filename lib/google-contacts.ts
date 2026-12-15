import crypto from "crypto";
import { query } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { isTrustedAppOrigin, isTrustedOAuthCallbackUrl, resolveTrustedRequestOrigin } from "./app-origin";
import { getGoogleClientCredentials, GoogleOAuthConfigError } from "./google-calendar";
import { DEFAULT_WORKSPACE_ID } from "./workspace";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import type { User } from "./types";

export const GOOGLE_CONTACTS_READONLY_SCOPE = "https://www.googleapis.com/auth/contacts.readonly";
export const GOOGLE_CONTACTS_WRITE_SCOPE = "https://www.googleapis.com/auth/contacts";

export function isValidWhatsAppPhone(raw: unknown): boolean {
  const cleaned = String(raw || "").trim().replace(/[\s\-().]/g, "");
  if (!cleaned) return false;
  const e164 = cleaned.startsWith("+") ? cleaned : normalizePhoneE164(cleaned);
  if (!e164 || !/^\+[1-9]\d{7,14}$/.test(e164)) return false;
  const digits = e164.slice(1);
  // Reject obvious all-same-digit placeholders (e.g. +919999999999 / +10000000000)
  if (/^(\d)\1{7,}$/.test(digits)) return false;
  if (e164.startsWith("+91")) {
    return /^\+91[6-9]\d{9}$/.test(e164);
  }
  return digits.length >= 8 && digits.length <= 15;
}

export function normalizePhoneE164(raw: unknown): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const stripped = s.replace(/[\s\-().]/g, "");
  const hasPlus = stripped.startsWith("+");
  const digits = stripped.replace(/\D/g, "");
  if (!digits || digits.length < 8 || digits.length > 15) return "";
  if (/^(\d)\1{7,}$/.test(digits)) return "";
  if (hasPlus) {
    if (!/^[1-9]\d{7,14}$/.test(digits)) return "";
    if (digits.startsWith("91") && !/^91[6-9]\d{9}$/.test(digits)) return "";
    return `+${digits}`;
  }
  if (/^00[1-9]\d{7,14}$/.test(digits)) {
    return `+${digits.slice(2)}`;
  }
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  if (digits.length >= 11 && /^[1-9]\d{10,14}$/.test(digits)) return `+${digits}`;
  return "";
}

export function extractPhoneDigits10(raw: unknown): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export function normalizeEmailLower(raw: unknown): string {
  const s = String(raw || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : "";
}

export function getGoogleContactsRedirectUri(reqOrigin?: string): string {
  const explicit = process.env.GOOGLE_CONTACTS_REDIRECT_URI?.trim();
  if (explicit) {
    if (!isTrustedOAuthCallbackUrl(explicit, "/api/integrations/google/contacts")) {
      throw new GoogleOAuthConfigError(
        "GOOGLE_CONTACTS_REDIRECT_URI is not allowlisted. Expected https://aven360.avenautomation.in/api/integrations/google/contacts?action=callback",
        "UNTRUSTED_GOOGLE_CONTACTS_REDIRECT_URI"
      );
    }
    if (!(reqOrigin && isTrustedAppOrigin(reqOrigin) && !process.env.VERCEL)) {
      return explicit;
    }
  }
  const trustedOrigin = resolveTrustedRequestOrigin(reqOrigin);
  return `${trustedOrigin}/api/integrations/google/contacts?action=callback`;
}

export function getGoogleContactsOAuthEnvConfig(reqOrigin?: string) {
  const creds = getGoogleClientCredentials();
  const redirectUri = getGoogleContactsRedirectUri(reqOrigin);
  return {
    configured: creds.configured,
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    redirectUri,
  };
}

export function buildGoogleContactsOAuthUrl(params: {
  state: string;
  includeWriteScope?: boolean;
  loginHint?: string;
  reqOrigin?: string;
  redirectUri?: string;
  codeChallenge?: string;
}): string {
  const creds = getGoogleClientCredentials();
  if (!creds.configured) {
    throw new GoogleOAuthConfigError(
      "Google OAuth client credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server.",
      "OAUTH_NOT_CONFIGURED"
    );
  }
  const redirectUri = params.redirectUri || getGoogleContactsRedirectUri(params.reqOrigin);
  if (!isTrustedOAuthCallbackUrl(redirectUri, "/api/integrations/google/contacts")) {
    throw new GoogleOAuthConfigError(
      "Untrusted Google Contacts OAuth redirect URI.",
      "UNTRUSTED_GOOGLE_CONTACTS_REDIRECT_URI"
    );
  }
  const scope = params.includeWriteScope
    ? `openid email ${GOOGLE_CONTACTS_READONLY_SCOPE} ${GOOGLE_CONTACTS_WRITE_SCOPE}`
    : `openid email ${GOOGLE_CONTACTS_READONLY_SCOPE}`;
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", creds.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", scope);
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", params.state);
  if (params.codeChallenge) {
    u.searchParams.set("code_challenge", params.codeChallenge);
    u.searchParams.set("code_challenge_method", "S256");
  }
  if (params.loginHint) u.searchParams.set("login_hint", params.loginHint);
  return u.toString();
}

export async function exchangeGoogleContactsCode(
  code: string,
  reqOriginOrOptions?: string | { reqOrigin?: string; redirectUri?: string; codeVerifier?: string }
): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  scope: string;
  googleEmail: string;
}> {
  const opts =
    typeof reqOriginOrOptions === "string" ? { reqOrigin: reqOriginOrOptions } : reqOriginOrOptions || {};
  const creds = getGoogleClientCredentials();
  if (!creds.configured) {
    throw new GoogleOAuthConfigError(
      "Google OAuth client credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.",
      "OAUTH_NOT_CONFIGURED"
    );
  }
  const redirectUri = opts.redirectUri || getGoogleContactsRedirectUri(opts.reqOrigin);
  if (!isTrustedOAuthCallbackUrl(redirectUri, "/api/integrations/google/contacts")) {
    throw new GoogleOAuthConfigError(
      "Untrusted Google Contacts OAuth redirect URI.",
      "UNTRUSTED_GOOGLE_CONTACTS_REDIRECT_URI"
    );
  }

  const formParams = new URLSearchParams({
    code,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  if (opts.codeVerifier) {
    formParams.set("code_verifier", opts.codeVerifier);
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formParams,
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Google Contacts OAuth token exchange failed.");
  }

  let googleEmail = "";
  try {
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    if (infoRes.ok) {
      const info = await infoRes.json();
      googleEmail = String(info?.email || "");
    }
  } catch {
    // non-fatal
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || "",
    expiresAt: new Date(Date.now() + Number(data.expires_in || 3500) * 1000).toISOString(),
    scope: String(data.scope || GOOGLE_CONTACTS_READONLY_SCOPE),
    googleEmail,
  };
}

export async function refreshGoogleContactsAccessToken(connRow: any): Promise<string> {
  const existingAccess = connRow.access_token_enc ? decryptSecret(connRow.access_token_enc) : "";
  const expMs = connRow.token_expires_at ? new Date(connRow.token_expires_at).getTime() : 0;
  if (existingAccess && expMs > Date.now() + 90_000) {
    return existingAccess;
  }

  const refreshToken = connRow.refresh_token_enc ? decryptSecret(connRow.refresh_token_enc) : "";
  if (!refreshToken) {
    if (existingAccess) return existingAccess;
    throw new Error("Google Contacts refresh token missing. Please reconnect Google Contacts.");
  }

  const creds = getGoogleClientCredentials();
  if (!creds.configured) {
    throw new GoogleOAuthConfigError("Google OAuth client credentials missing.", "OAUTH_NOT_CONFIGURED");
  }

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
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    const errText = String(data.error_description || data.error || "Google token refresh failed.");
    if (data?.error === "invalid_grant") {
      await query(
        `UPDATE google_contacts_connections
         SET status = 'error',
             last_error = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        ["Google authorization expired or was revoked. Please click Reconnect Google Contacts.", connRow.id]
      ).catch(() => {});
    }
    throw new Error(errText);
  }

  const newExp = new Date(Date.now() + Number(data.expires_in || 3500) * 1000).toISOString();
  await query(
    `UPDATE google_contacts_connections
     SET access_token_enc = $1,
         token_expires_at = $2,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $3`,
    [encryptSecret(data.access_token), newExp, connRow.id]
  );
  return data.access_token;
}

export interface ParsedGooglePerson {
  resourceName: string;
  etag: string;
  deleted: boolean;
  displayName: string;
  organization: string;
  jobTitle: string;
  emails: Array<{ value: string; type?: string }>;
  phones: Array<{ value: string; e164: string; type?: string }>;
  primaryPhoneE164: string;
  primaryEmail: string;
}

export function parseGooglePerson(person: any): ParsedGooglePerson | null {
  const resourceName = String(person?.resourceName || "").trim();
  if (!resourceName) return null;
  const deleted = Boolean(person?.metadata?.deleted);

  const names = Array.isArray(person?.names) ? person.names : [];
  const orgs = Array.isArray(person?.organizations) ? person.organizations : [];
  const rawEmails = Array.isArray(person?.emailAddresses) ? person.emailAddresses : [];
  const rawPhones = Array.isArray(person?.phoneNumbers) ? person.phoneNumbers : [];

  const emailsSeen = new Set<string>();
  const emails: Array<{ value: string; type?: string }> = [];
  for (const e of rawEmails) {
    const val = normalizeEmailLower(e?.value);
    if (val && !emailsSeen.has(val)) {
      emailsSeen.add(val);
      emails.push({ value: val, type: e?.type || "other" });
    }
  }

  const phonesSeen = new Set<string>();
  const phones: Array<{ value: string; e164: string; type?: string }> = [];
  for (const p of rawPhones) {
    const rawVal = String(p?.value || "").trim();
    const e164 = normalizePhoneE164(rawVal);
    const dedupeKey = e164 || rawVal.replace(/\D/g, "");
    if (rawVal && dedupeKey && !phonesSeen.has(dedupeKey)) {
      phonesSeen.add(dedupeKey);
      phones.push({ value: rawVal, e164: e164 || rawVal, type: p?.type || "mobile" });
    }
  }

  const orgName = String(orgs[0]?.name || "").trim();
  const jobTitle = String(orgs[0]?.title || "").trim();
  const displayName =
    String(names[0]?.displayName || "").trim() ||
    orgName ||
    emails[0]?.value ||
    phones[0]?.e164 ||
    "Unnamed Contact";

  return {
    resourceName,
    etag: String(person?.etag || ""),
    deleted,
    displayName,
    organization: orgName,
    jobTitle,
    emails,
    phones,
    primaryPhoneE164: phones[0]?.e164 || "",
    primaryEmail: emails[0]?.value || "",
  };
}

class SyncTokenExpiredError extends Error {
  constructor() {
    super("Google syncToken expired (410 Gone)");
    this.name = "SyncTokenExpiredError";
  }
}

export interface GooglePeoplePageResponse {
  connections?: any[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

type MockPeopleHandler = (params: {
  userId: string;
  syncToken?: string;
  pageToken?: string;
}) => Promise<{ status: number; data: GooglePeoplePageResponse }>;

function getMockPeopleHandler(): MockPeopleHandler | null {
  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    if ((globalThis as any).__AVEN_GOOGLE_CONTACTS_MOCK_FETCH) {
      return (globalThis as any).__AVEN_GOOGLE_CONTACTS_MOCK_FETCH;
    }
    const mockFile = process.env.GOOGLE_CONTACTS_MOCK_FILE;
    if (mockFile) {
      return async ({ syncToken, pageToken }) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require("fs");
        const scenario = JSON.parse(fs.readFileSync(mockFile, "utf8"));
        const key = syncToken ? `sync:${syncToken}:${pageToken || "0"}` : `full:${pageToken || "0"}`;
        return scenario[key] || { status: 200, data: { connections: [], nextSyncToken: "TOK_EMPTY" } };
      };
    }
  }
  return null;
}

async function fetchGoogleConnectionsPage(params: {
  userId: string;
  accessToken: string;
  syncToken?: string;
  pageToken?: string;
}): Promise<GooglePeoplePageResponse> {
  const mockHandler = getMockPeopleHandler();
  if (mockHandler) {
    const res = await mockHandler({
      userId: params.userId,
      syncToken: params.syncToken,
      pageToken: params.pageToken,
    });
    if (res.status === 410) throw new SyncTokenExpiredError();
    if (res.status >= 400) {
      throw new Error(`Google Contacts mock API returned HTTP ${res.status}`);
    }
    return res.data || {};
  }

  const url = new URL("https://people.googleapis.com/v1/people/me/connections");
  url.searchParams.set("personFields", "names,emailAddresses,phoneNumbers,organizations,metadata");
  url.searchParams.set("pageSize", "1000");
  url.searchParams.set("requestSyncToken", "true");
  if (params.syncToken) url.searchParams.set("syncToken", params.syncToken);
  if (params.pageToken) url.searchParams.set("pageToken", params.pageToken);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${params.accessToken}` },
  });

  if (res.status === 410) {
    throw new SyncTokenExpiredError();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Google People API error (${res.status})`);
  }
  return data;
}

/**
 * Atomically claim a stale auto-sync lease for a user's Google Contacts connection.
 * Prevents duplicate sync executions across concurrent tabs, re-renders, or serverless instances.
 */
export async function claimStaleGoogleContactsSync(userId: string): Promise<boolean> {
  const cleanUserId = String(userId || "").trim();
  if (!cleanUserId) return false;
  const res = await query(
    `UPDATE google_contacts_connections
     SET status = 'syncing',
         next_sync_at = CURRENT_TIMESTAMP + make_interval(mins => GREATEST(5, COALESCE(sync_interval_minutes, 15))),
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $1
       AND auto_sync_enabled = true
       AND (
         status IN ('connected', 'error')
         OR (status = 'syncing' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '2 minutes')
       )
       AND (next_sync_at IS NULL OR next_sync_at <= CURRENT_TIMESTAMP)
       AND (COALESCE(refresh_token_enc, '') <> '' OR COALESCE(access_token_enc, '') <> '')
     RETURNING id`,
    [cleanUserId]
  ).catch(() => null);
  return Boolean(res && res.rows.length > 0);
}

export async function syncUserGoogleContacts(
  userId: string,
  options: {
    forceFull?: boolean;
    trigger?: "manual" | "scheduled" | "picker_stale_refresh";
    preclaimed?: boolean;
  } = {}
): Promise<{
  success: boolean;
  skippedInFlight?: boolean;
  fullResync: boolean;
  recoveredFrom410: boolean;
  pagesFetched: number;
  upserted: number;
  markedDeleted: number;
  totalActive: number;
  error?: string;
}> {
  let conn: any;
  if (options.preclaimed) {
    const connRes = await query(
      `SELECT * FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    conn = connRes?.rows[0];
  } else {
    // Atomically acquire the sync lease unless an active sync updated within the last 90 seconds
    const claimRes = await query(
      `UPDATE google_contacts_connections
       SET status = 'syncing',
           next_sync_at = CURRENT_TIMESTAMP + make_interval(mins => GREATEST(5, COALESCE(sync_interval_minutes, 15))),
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $1
         AND status <> 'disconnected'
         AND (
           status <> 'syncing'
           OR updated_at < CURRENT_TIMESTAMP - INTERVAL '90 seconds'
         )
       RETURNING *`,
      [userId]
    );
    conn = claimRes?.rows[0];
    if (!conn) {
      const existingRes = await query(
        `SELECT status, contact_count FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`,
        [userId]
      );
      const existing = existingRes?.rows[0];
      if (!existing || existing.status === "disconnected") {
        return {
          success: false,
          fullResync: false,
          recoveredFrom410: false,
          pagesFetched: 0,
          upserted: 0,
          markedDeleted: 0,
          totalActive: 0,
          error: "Google Contacts is not connected.",
        };
      }
      return {
        success: true,
        skippedInFlight: true,
        fullResync: false,
        recoveredFrom410: false,
        pagesFetched: 0,
        upserted: 0,
        markedDeleted: 0,
        totalActive: Number(existing.contact_count || 0),
      };
    }
  }

  if (!conn || conn.status === "disconnected") {
    return {
      success: false,
      fullResync: false,
      recoveredFrom410: false,
      pagesFetched: 0,
      upserted: 0,
      markedDeleted: 0,
      totalActive: 0,
      error: "Google Contacts is not connected.",
    };
  }

  let recoveredFrom410 = false;
  let fullResync = Boolean(options.forceFull || !conn.sync_token);

  try {
    const isMock = Boolean(getMockPeopleHandler());
    const accessToken = isMock ? "mock-token" : await refreshGoogleContactsAccessToken(conn);

    const runPull = async (syncTokenToUse: string): Promise<{
      pagesFetched: number;
      nextSyncToken: string;
      people: ParsedGooglePerson[];
    }> => {
      let pageToken: string | undefined;
      let pagesFetched = 0;
      let nextSyncToken = "";
      const collected: ParsedGooglePerson[] = [];
      do {
        const page = await fetchGoogleConnectionsPage({
          userId,
          accessToken,
          syncToken: syncTokenToUse || undefined,
          pageToken,
        });
        pagesFetched++;
        const rawList = Array.isArray(page.connections) ? page.connections : [];
        for (const item of rawList) {
          const parsed = parseGooglePerson(item);
          if (parsed) collected.push(parsed);
        }
        pageToken = page.nextPageToken || undefined;
        if (page.nextSyncToken) nextSyncToken = page.nextSyncToken;
        if (pagesFetched > 40) break;
      } while (pageToken);
      return { pagesFetched, nextSyncToken, people: collected };
    };

    let pullResult: { pagesFetched: number; nextSyncToken: string; people: ParsedGooglePerson[] };
    try {
      pullResult = await runPull(fullResync ? "" : String(conn.sync_token || ""));
    } catch (err) {
      if (err instanceof SyncTokenExpiredError) {
        recoveredFrom410 = true;
        fullResync = true;
        pullResult = await runPull("");
      } else {
        throw err;
      }
    }

    let upserted = 0;
    let markedDeleted = 0;
    const seenResourceNames = new Set<string>();
    const isPrivate = !Boolean(conn.allow_shared_business);

    // Deduplicate remote items within this sync pull so batch UPSERT never hits same resourceName twice
    const latestByResource = new Map<string, ParsedGooglePerson>();
    for (const p of pullResult.people) {
      seenResourceNames.add(p.resourceName);
      latestByResource.set(p.resourceName, p);
    }

    const deletedResources: string[] = [];
    const activePeople: ParsedGooglePerson[] = [];
    for (const p of latestByResource.values()) {
      if (p.deleted) deletedResources.push(p.resourceName);
      else activePeople.push(p);
    }

    if (deletedResources.length > 0) {
      const delRes = await query(
        `UPDATE unified_contacts
         SET is_deleted_remote = true, updated_at = CURRENT_TIMESTAMP
         WHERE owner_user_id = $1 AND google_resource_name = ANY($2::text[]) AND is_deleted_remote = false`,
        [userId, deletedResources]
      );
      markedDeleted += Number(delRes?.rowCount || 0);
    }

    const BATCH_SIZE = 50;
    const wsId = conn.workspace_id || DEFAULT_WORKSPACE_ID;
    const tsSeed = Date.now();
    for (let offset = 0; offset < activePeople.length; offset += BATCH_SIZE) {
      const chunk = activePeople.slice(offset, offset + BATCH_SIZE);
      const valuesSql: string[] = [];
      const paramsArr: any[] = [];
      chunk.forEach((p, idx) => {
        const base = idx * 14;
        const id = `uc_${tsSeed}_${offset + idx}_${crypto.randomBytes(3).toString("hex")}`;
        valuesSql.push(
          `($${base + 1},$${base + 2},$${base + 3},$${base + 4},'google',$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10}::jsonb,$${base + 11}::jsonb,$${base + 12},$${base + 13},$${base + 14},false,false,CURRENT_TIMESTAMP)`
        );
        paramsArr.push(
          id,
          wsId,
          userId,
          conn.id,
          p.resourceName,
          p.etag,
          p.displayName,
          p.organization,
          p.jobTitle,
          JSON.stringify(p.emails),
          JSON.stringify(p.phones),
          p.primaryPhoneE164,
          p.primaryEmail,
          isPrivate
        );
      });

      await query(
        `INSERT INTO unified_contacts (
           id, workspace_id, owner_user_id, connection_id, source,
           google_resource_name, google_etag, display_name, organization, job_title,
           emails, phones, primary_phone_e164, primary_email,
           is_private, is_deleted_remote, marketing_opt_in, updated_at
         ) VALUES ${valuesSql.join(",")}
         ON CONFLICT (owner_user_id, google_resource_name) WHERE google_resource_name IS NOT NULL
         DO UPDATE SET
           google_etag = EXCLUDED.google_etag,
           display_name = EXCLUDED.display_name,
           organization = EXCLUDED.organization,
           job_title = EXCLUDED.job_title,
           emails = EXCLUDED.emails,
           phones = EXCLUDED.phones,
           primary_phone_e164 = EXCLUDED.primary_phone_e164,
           primary_email = EXCLUDED.primary_email,
           is_private = EXCLUDED.is_private,
           is_deleted_remote = false,
           marketing_opt_in = false,
           updated_at = CURRENT_TIMESTAMP`,
        paramsArr
      );
      upserted += chunk.length;
    }

    // During a full resync, mark previously synced Google contacts not present in remote connections as remote-deleted
    if (fullResync) {
      const existingRes = await query(
        `SELECT id, google_resource_name FROM unified_contacts
         WHERE owner_user_id = $1 AND source = 'google' AND is_deleted_remote = false`,
        [userId]
      );
      for (const row of existingRes?.rows || []) {
        if (row.google_resource_name && !seenResourceNames.has(row.google_resource_name)) {
          await query(
            `UPDATE unified_contacts SET is_deleted_remote = true, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [row.id]
          );
          markedDeleted++;
        }
      }
    }

    const countRes = await query(
      `SELECT COUNT(*)::int AS cnt FROM unified_contacts
       WHERE owner_user_id = $1 AND source = 'google' AND is_deleted_remote = false`,
      [userId]
    );
    const totalActive = Number(countRes?.rows[0]?.cnt || 0);
    const summary = {
      trigger: options.trigger || "manual",
      fullResync,
      recoveredFrom410,
      pagesFetched: pullResult.pagesFetched,
      upserted,
      markedDeleted,
      completedAt: new Date().toISOString(),
    };

    await query(
      `UPDATE google_contacts_connections
       SET sync_token = CASE WHEN $1 <> '' THEN $1 ELSE sync_token END,
           last_sync_at = CURRENT_TIMESTAMP,
           next_sync_at = CURRENT_TIMESTAMP + make_interval(mins => GREATEST(5, COALESCE(sync_interval_minutes, 15))),
           contact_count = $2,
           last_sync_summary = $3::jsonb,
           last_error = '',
           status = 'connected',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [pullResult.nextSyncToken || "", totalActive, JSON.stringify(summary), conn.id]
    );

    return {
      success: true,
      fullResync,
      recoveredFrom410,
      pagesFetched: pullResult.pagesFetched,
      upserted,
      markedDeleted,
      totalActive,
    };
  } catch (err: any) {
    const errMsg = String(err?.message || "Google Contacts sync failed").slice(0, 500);
    await query(
      `UPDATE google_contacts_connections
       SET status = 'error',
           last_error = $1,
           next_sync_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [errMsg, conn.id]
    ).catch(() => {});
    return {
      success: false,
      fullResync,
      recoveredFrom410,
      pagesFetched: 0,
      upserted: 0,
      markedDeleted: 0,
      totalActive: Number(conn.contact_count || 0),
      error: errMsg,
    };
  }
}

export async function processGoogleContactsSyncJob(_payload?: any): Promise<Record<string, unknown>> {
  const dueRes = await query(
    `SELECT user_id FROM google_contacts_connections
     WHERE auto_sync_enabled = true
       AND status IN ('connected', 'error')
       AND (next_sync_at IS NULL OR next_sync_at <= NOW())
     ORDER BY next_sync_at ASC NULLS FIRST
     LIMIT 10`,
    []
  ).catch(() => null);

  const users = dueRes?.rows || [];
  let synced = 0;
  let failed = 0;
  for (const row of users) {
    const r = await syncUserGoogleContacts(row.user_id, { trigger: "scheduled" });
    if (r.success) synced++;
    else failed++;
  }
  return { dueCount: users.length, synced, failed };
}

export interface GoogleDirectoryActor {
  userId?: string;
  id?: string;
  role: string;
  permissions?: string[] | null;
  rolePermissions?: string[] | null;
  roleSlug?: string | null;
  [key: string]: any;
}

export async function writeBackContactToGoogle(
  user: GoogleDirectoryActor,
  payload: {
    displayName: string;
    organization?: string;
    phone?: string;
    email?: string;
  }
): Promise<{ success: boolean; resourceName?: string; error?: string }> {
  const actorUserId = String(user.userId || user.id || "").trim();
  const permSubj = {
    role: user.role,
    permissions: Array.isArray(user.permissions) ? user.permissions : undefined,
    rolePermissions: Array.isArray(user.rolePermissions) ? user.rolePermissions : undefined,
    roleSlug: user.roleSlug || undefined,
  };
  if (!isCanonicalAdminSubject(permSubj) && !hasPermission(permSubj, "contacts.google_write")) {
    return { success: false, error: "Forbidden: contacts.google_write permission is required." };
  }

  const connRes = await query(
    `SELECT * FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`,
    [actorUserId]
  );
  const conn = connRes?.rows[0];
  if (!conn || conn.status === "disconnected") {
    return { success: false, error: "Google Contacts is not connected." };
  }
  if (!conn.allow_write_back) {
    return { success: false, error: "Write-back is disabled in your Google Contacts settings." };
  }
  if (!String(conn.scope || "").includes(GOOGLE_CONTACTS_WRITE_SCOPE)) {
    return {
      success: false,
      error: "Current Google OAuth grant is read-only. Reconnect with write permission enabled to write back.",
    };
  }

  const displayName = String(payload.displayName || "").trim();
  const phoneE164 = normalizePhoneE164(payload.phone);
  const emailLower = normalizeEmailLower(payload.email);
  if (!displayName) {
    return { success: false, error: "Contact displayName is required." };
  }

  const mockHandler = getMockPeopleHandler();
  let createdPerson: any = null;
  if (mockHandler) {
    createdPerson = {
      resourceName: `people/mock_wb_${Date.now()}`,
      etag: `"wb_${Date.now()}"`,
      names: [{ displayName }],
      organizations: payload.organization ? [{ name: payload.organization }] : [],
      emailAddresses: emailLower ? [{ value: emailLower }] : [],
      phoneNumbers: phoneE164 ? [{ value: phoneE164 }] : [],
    };
  } else {
    const token = await refreshGoogleContactsAccessToken(conn);
    const res = await fetch("https://people.googleapis.com/v1/people:createContact", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        names: [{ givenName: displayName }],
        organizations: payload.organization ? [{ name: payload.organization }] : undefined,
        emailAddresses: emailLower ? [{ value: emailLower, type: "work" }] : undefined,
        phoneNumbers: phoneE164 ? [{ value: phoneE164, type: "mobile" }] : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.resourceName) {
      return { success: false, error: data?.error?.message || "Failed to create contact in Google Contacts." };
    }
    createdPerson = data;
  }

  const parsed = parseGooglePerson(createdPerson);
  if (parsed) {
    const id = `uc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    await query(
      `INSERT INTO unified_contacts (
         id, workspace_id, owner_user_id, connection_id, source,
         google_resource_name, google_etag, display_name, organization, job_title,
         emails, phones, primary_phone_e164, primary_email,
         is_private, is_deleted_remote, marketing_opt_in, updated_at
       ) VALUES ($1,$2,$3,$4,'google',$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13,$14,false,false,CURRENT_TIMESTAMP)
       ON CONFLICT (owner_user_id, google_resource_name) WHERE google_resource_name IS NOT NULL
       DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        conn.workspace_id || DEFAULT_WORKSPACE_ID,
        actorUserId,
        conn.id,
        parsed.resourceName,
        parsed.etag,
        parsed.displayName,
        parsed.organization,
        parsed.jobTitle,
        JSON.stringify(parsed.emails),
        JSON.stringify(parsed.phones),
        parsed.primaryPhoneE164,
        parsed.primaryEmail,
        !Boolean(conn.allow_shared_business),
      ]
    );
  }
  return { success: true, resourceName: createdPerson?.resourceName };
}

export interface UnifiedDirectoryItem {
  id: string;
  source: "google" | "manual" | "client" | "vendor" | "employee";
  displayName: string;
  organization: string;
  phone: string;
  phoneE164: string;
  email: string;
  isFavourite: boolean;
  isPrivate: boolean;
  marketingOptIn: boolean;
  lastUsedAt: string | null;
  googleResourceName?: string | null;
  isInternalEmployee?: boolean;
  department?: string;
  designation?: string;
  isPhoneValid?: boolean;
  isEmailValid?: boolean;
  invalidReason?: string;
}

export interface UnifiedDirectoryEligibilitySummary {
  totalDirectoryContacts: number;
  totalGoogleSynced: number;
  eligibleGoogleCount: number;
  ineligibleGoogleCount: number;
  eligibleTotalCount: number;
  marketingOptInCount: number;
}

export interface UnifiedDirectoryPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasMore: boolean;
}

export interface UnifiedDirectorySourceCounts {
  all: number;
  favourites: number;
  recent: number;
  google: number;
  clients: number;
  vendors: number;
  employees: number;
  manual: number;
}

export async function queryUnifiedDirectoryPage(params: {
  user: GoogleDirectoryActor;
  search?: string;
  tab?: string;
  mode?: "email" | "phone" | "both";
  page?: number;
  pageSize?: number;
  selectAll?: boolean;
  excludeEmails?: string[];
  includeInvalid?: boolean;
}): Promise<{
  contacts: UnifiedDirectoryItem[];
  pagination: UnifiedDirectoryPagination;
  sourceCounts: UnifiedDirectorySourceCounts;
  eligibilitySummary: UnifiedDirectoryEligibilitySummary;
}> {
  const q = String(params.search || "").trim().toLowerCase();
  const tab = String(params.tab || "all").trim().toLowerCase();
  const mode = params.mode || "both";
  const excludeEmailSet = new Set(
    (params.excludeEmails || []).map((e) => normalizeEmailLower(e)).filter(Boolean)
  );
  const permSubj = {
    role: params.user.role,
    permissions: Array.isArray(params.user.permissions) ? params.user.permissions : undefined,
    rolePermissions: Array.isArray(params.user.rolePermissions) ? params.user.rolePermissions : undefined,
    roleSlug: params.user.roleSlug || undefined,
  };
  const isAdmin = isCanonicalAdminSubject(permSubj);
  const actorUserId = String(params.user.userId || params.user.id || "").trim();

  const canClients = isAdmin || hasPermission(permSubj, "clients.view") || hasPermission(permSubj, "crm.view");
  const canVendors = isAdmin || hasPermission(permSubj, "vendors.view") || hasPermission(permSubj, "purchase_order.view_all") || hasPermission(permSubj, "purchase_order.view_own");
  const canEmployees =
    isAdmin ||
    hasPermission(permSubj, "connect.message") ||
    hasPermission(permSubj, "calendar.create") ||
    hasPermission(permSubj, "users.manage") ||
    hasPermission(permSubj, "employees.manage") ||
    hasPermission(permSubj, "mail.compose");

  const [ucRes, clRes, vnRes, empRes] = await Promise.all([
    query(
      `SELECT * FROM unified_contacts
       WHERE is_deleted_remote = false
         AND (owner_user_id = $1 OR is_private = false)
       ORDER BY is_favourite DESC, last_used_at DESC NULLS LAST, display_name ASC
       LIMIT 10000`,
      [actorUserId]
    ).catch(() => null),
    canClients
      ? query(
          `SELECT id, name, contact, email, COALESCE(data->>'phone', data->>'client_contact', contact) AS phone
           FROM clients ORDER BY name ASC LIMIT 5000`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
    canVendors
      ? query(`SELECT id, name, phone, email, contact_person FROM vendors ORDER BY name ASC LIMIT 5000`, []).catch(() => null)
      : Promise.resolve(null),
    canEmployees
      ? query(
          `SELECT u.id, u.name, u.email, u.role, d.name AS department, g.name AS designation
           FROM users u
           LEFT JOIN departments d ON d.id = u.department_id
           LEFT JOIN designations g ON g.id = u.designation_id
           WHERE LOWER(COALESCE(u.status, 'active')) = 'active'
             AND u.offboarded_at IS NULL
           ORDER BY u.name ASC LIMIT 1000`,
          []
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const items: UnifiedDirectoryItem[] = [];
  const dedupeKeySet = new Set<string>();

  for (const row of ucRes?.rows || []) {
    const rawPhone = String(row.phones?.[0]?.value || "");
    const phoneE164 = normalizePhoneE164(row.primary_phone_e164 || rawPhone);
    const email = normalizeEmailLower(row.primary_email || row.emails?.[0]?.value || "");
    const src = row.source === "google" ? "google" : "manual";
    const key = `${src}|${email}|${extractPhoneDigits10(phoneE164)}|${String(row.display_name || "").toLowerCase()}`;
    if (dedupeKeySet.has(key)) continue;
    dedupeKeySet.add(key);

    const phoneValid = Boolean(phoneE164) && isValidWhatsAppPhone(phoneE164);
    items.push({
      id: row.id,
      source: src,
      displayName: String(row.display_name || "Contact"),
      organization: String(row.organization || ""),
      phone: rawPhone || phoneE164 || "",
      phoneE164: phoneValid ? phoneE164 : "",
      email,
      isFavourite: Boolean(row.is_favourite),
      isPrivate: Boolean(row.is_private),
      // Google-synced contacts NEVER grant automatic marketing opt-in consent
      marketingOptIn: row.source === "google" ? false : Boolean(row.marketing_opt_in),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
      googleResourceName: row.google_resource_name || null,
      isInternalEmployee: false,
      designation: row.job_title ? String(row.job_title) : undefined,
      isPhoneValid: phoneValid,
      isEmailValid: Boolean(email),
      invalidReason: !phoneValid ? (rawPhone ? "Invalid or incomplete phone number" : "No phone number") : undefined,
    });
  }

  for (const c of clRes?.rows || []) {
    const rawPhone = String(c.phone || "");
    const phoneE164 = normalizePhoneE164(rawPhone);
    const phoneValid = Boolean(phoneE164) && isValidWhatsAppPhone(phoneE164);
    const email = normalizeEmailLower(c.email);
    items.push({
      id: `client:${c.id}`,
      source: "client",
      displayName: String(c.contact || c.name || "Customer"),
      organization: String(c.name || ""),
      phone: rawPhone || phoneE164 || "",
      phoneE164: phoneValid ? phoneE164 : "",
      email,
      isFavourite: false,
      isPrivate: false,
      marketingOptIn: false,
      lastUsedAt: null,
      isInternalEmployee: false,
      isPhoneValid: phoneValid,
      isEmailValid: Boolean(email),
      invalidReason: !phoneValid ? (rawPhone ? "Invalid or incomplete phone number" : "No phone number") : undefined,
    });
  }

  for (const v of vnRes?.rows || []) {
    const rawPhone = String(v.phone || "");
    const phoneE164 = normalizePhoneE164(rawPhone);
    const phoneValid = Boolean(phoneE164) && isValidWhatsAppPhone(phoneE164);
    const email = normalizeEmailLower(v.email);
    items.push({
      id: `vendor:${v.id}`,
      source: "vendor",
      displayName: String(v.contact_person || v.name || "Vendor"),
      organization: String(v.name || ""),
      phone: rawPhone || phoneE164 || "",
      phoneE164: phoneValid ? phoneE164 : "",
      email,
      isFavourite: false,
      isPrivate: false,
      marketingOptIn: false,
      lastUsedAt: null,
      isInternalEmployee: false,
      isPhoneValid: phoneValid,
      isEmailValid: Boolean(email),
      invalidReason: !phoneValid ? (rawPhone ? "Invalid or incomplete phone number" : "No phone number") : undefined,
    });
  }

  for (const emp of empRes?.rows || []) {
    const email = normalizeEmailLower(emp.email);
    items.push({
      id: `employee:${emp.id}`,
      source: "employee",
      displayName: String(emp.name || emp.email || "Employee"),
      organization: String(emp.department || emp.role || "AVEN Internal"),
      phone: "",
      phoneE164: "",
      email,
      isFavourite: false,
      isPrivate: false,
      marketingOptIn: false,
      lastUsedAt: null,
      isInternalEmployee: true,
      department: emp.department ? String(emp.department) : undefined,
      designation: emp.designation ? String(emp.designation) : emp.role ? String(emp.role) : undefined,
      isPhoneValid: false,
      isEmailValid: Boolean(email),
      invalidReason: "No WhatsApp number on internal employee profile",
    });
  }

  const totalDirectoryContacts = items.length;
  const totalGoogleSynced = items.filter((i) => i.source === "google").length;

  // Exclude explicit self/ignored emails if requested (e.g., meeting organizer self-exclusion)
  let baseItems = excludeEmailSet.size
    ? items.filter((i) => !i.email || !excludeEmailSet.has(i.email))
    : items;

  // Filter by required communication channel capability & search query first so counts & pages match truth
  let scoped = baseItems;
  if (mode === "email") {
    scoped = scoped.filter((i) => Boolean(i.isEmailValid));
  } else if (mode === "phone") {
    scoped = params.includeInvalid ? scoped.filter((i) => Boolean(i.phone || i.phoneE164)) : scoped.filter((i) => Boolean(i.isPhoneValid));
  }

  const eligibleGoogleCount = baseItems.filter((i) =>
    mode === "email" ? i.source === "google" && Boolean(i.isEmailValid) : i.source === "google" && Boolean(i.isPhoneValid)
  ).length;

  const eligibilitySummary: UnifiedDirectoryEligibilitySummary = {
    totalDirectoryContacts,
    totalGoogleSynced,
    eligibleGoogleCount,
    ineligibleGoogleCount: Math.max(0, totalGoogleSynced - eligibleGoogleCount),
    eligibleTotalCount: scoped.filter((i) => (mode === "email" ? i.isEmailValid : mode === "phone" ? i.isPhoneValid : true)).length,
    marketingOptInCount: scoped.filter((i) => Boolean(i.isPhoneValid) && i.marketingOptIn).length,
  };

  if (q) {
    const qDigits = q.replace(/\D/g, "");
    scoped = scoped.filter(
      (i) =>
        i.displayName.toLowerCase().includes(q) ||
        i.organization.toLowerCase().includes(q) ||
        (i.department || "").toLowerCase().includes(q) ||
        (i.designation || "").toLowerCase().includes(q) ||
        i.email.toLowerCase().includes(q) ||
        i.phone.toLowerCase().includes(q) ||
        (qDigits.length >= 4 && i.phoneE164.includes(qDigits))
    );
  }

  const sourceCounts: UnifiedDirectorySourceCounts = {
    all: scoped.length,
    favourites: scoped.filter((i) => i.isFavourite).length,
    recent: scoped.filter((i) => Boolean(i.lastUsedAt)).length,
    google: scoped.filter((i) => i.source === "google").length,
    clients: scoped.filter((i) => i.source === "client").length,
    vendors: scoped.filter((i) => i.source === "vendor").length,
    employees: scoped.filter((i) => i.source === "employee").length,
    manual: scoped.filter((i) => i.source === "manual").length,
  };

  let filtered = scoped;
  if (tab === "favourites") filtered = scoped.filter((i) => i.isFavourite);
  else if (tab === "recent") filtered = scoped.filter((i) => Boolean(i.lastUsedAt));
  else if (tab === "google") filtered = scoped.filter((i) => i.source === "google");
  else if (tab === "clients") filtered = scoped.filter((i) => i.source === "client");
  else if (tab === "vendors") filtered = scoped.filter((i) => i.source === "vendor");
  else if (tab === "employees") filtered = scoped.filter((i) => i.source === "employee");
  else if (tab === "manual") filtered = scoped.filter((i) => i.source === "manual");

  if (params.selectAll) {
    const eligibleOnly = filtered.filter((i) =>
      mode === "email" ? Boolean(i.isEmailValid) : mode === "phone" ? Boolean(i.isPhoneValid) : true
    );
    const deduped: UnifiedDirectoryItem[] = [];
    const seen = new Set<string>();
    for (const item of eligibleOnly) {
      const k =
        mode === "email"
          ? item.email
          : mode === "phone"
          ? extractPhoneDigits10(item.phoneE164) || item.phoneE164
          : item.id;
      if (!k || seen.has(k)) continue;
      seen.add(k);
      deduped.push(item);
      if (deduped.length >= 5000) break;
    }
    return {
      contacts: deduped,
      pagination: {
        page: 1,
        pageSize: deduped.length || 50,
        totalCount: deduped.length,
        totalPages: 1,
        hasMore: false,
      },
      sourceCounts,
      eligibilitySummary,
    };
  }

  const totalCount = filtered.length;
  const hasExplicitPage = typeof params.page === "number" && Number.isFinite(params.page) && params.page >= 1;
  if (hasExplicitPage) {
    const pageSize = Math.min(200, Math.max(10, Number(params.pageSize || 50)));
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const safePage = Math.min(totalPages, Math.max(1, Math.floor(params.page as number)));
    const startIdx = (safePage - 1) * pageSize;
    const paged = filtered.slice(startIdx, startIdx + pageSize);
    return {
      contacts: paged,
      pagination: {
        page: safePage,
        pageSize,
        totalCount,
        totalPages,
        hasMore: safePage < totalPages,
      },
      sourceCounts,
      eligibilitySummary,
    };
  }

  return {
    contacts: filtered,
    pagination: {
      page: 1,
      pageSize: totalCount || 50,
      totalCount,
      totalPages: 1,
      hasMore: false,
    },
    sourceCounts,
    eligibilitySummary,
  };
}

export async function listUnifiedDirectoryForUser(params: {
  user: GoogleDirectoryActor;
  search?: string;
  tab?: string;
}): Promise<UnifiedDirectoryItem[]> {
  const { contacts } = await queryUnifiedDirectoryPage(params);
  return contacts;
}
