import crypto from "crypto";
import { query } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import {
  isPreviewLiveMailBlocked,
  isTrustedAppOrigin,
  isTrustedOAuthRedirectUri,
  isVercelPreview,
  resolveTrustedRequestOrigin,
} from "./app-origin";

export const ZOHO_OAUTH_SCOPES = [
  "ZohoMail.accounts.READ",
  "ZohoMail.folders.ALL",
  "ZohoMail.messages.ALL",
  "ZohoMail.attachments.READ",
  "ZohoMail.tags.ALL",
] as const;

const ALLOWED_ACCOUNTS_HOSTS = new Set([
  "accounts.zoho.in",
  "accounts.zoho.com",
  "accounts.zoho.eu",
  "accounts.zoho.com.au",
  "accounts.zoho.jp",
]);

const ALLOWED_MAIL_HOSTS = new Set([
  "mail.zoho.in",
  "mail.zoho.com",
  "mail.zoho.eu",
  "mail.zoho.com.au",
  "mail.zoho.jp",
]);

export function getZohoConfig(requestOrigin?: string | null) {
  const clientId = (process.env.ZOHO_CLIENT_ID || process.env.ZOHO_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = (process.env.ZOHO_CLIENT_SECRET || process.env.ZOHO_OAUTH_CLIENT_SECRET || "").trim();
  const appUrl = resolveTrustedRequestOrigin(requestOrigin);

  const envRedirect = (process.env.ZOHO_REDIRECT_URI || "").trim();
  let redirectUri = `${appUrl}/api/mail/oauth/callback`;
  if (requestOrigin && isTrustedAppOrigin(requestOrigin)) {
    redirectUri = `${appUrl}/api/mail/oauth/callback`;
  } else if (envRedirect) {
    if (!isTrustedOAuthRedirectUri(envRedirect)) {
      throw new Error("Blocked non-allowlisted ZOHO_REDIRECT_URI configuration.");
    }
    redirectUri = envRedirect;
  }

  const accountsBase = (process.env.ZOHO_ACCOUNTS_BASE_URL || "https://accounts.zoho.in").replace(/\/$/, "");
  const mailBase = (process.env.ZOHO_MAIL_BASE_URL || "https://mail.zoho.in").replace(/\/$/, "");

  // Enforce allowlisted Zoho endpoints
  const accHost = new URL(accountsBase).hostname.toLowerCase();
  const mailHost = new URL(mailBase).hostname.toLowerCase();
  if (!ALLOWED_ACCOUNTS_HOSTS.has(accHost) || !ALLOWED_MAIL_HOSTS.has(mailHost)) {
    throw new Error("Blocked non-allowlisted Zoho endpoint configuration.");
  }

  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    appUrl,
    redirectUri,
    accountsBase,
    mailBase,
  };
}

export function isZohoMockEnabled(): boolean {
  return (process.env.NODE_ENV !== "production" || isVercelPreview()) && process.env.ZOHO_MOCK_MODE === "true";
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function buildZohoAuthUrl(params: {
  state: string;
  codeChallenge: string;
  loginHint?: string;
  accountsBaseUrl?: string;
  redirectUri?: string;
}): string {
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    throw new Error("PREVIEW_LIVE_MAIL_BLOCKED");
  }
  const cfg = getZohoConfig();
  if (!cfg.configured) {
    throw new Error("ZOHO_CREDENTIALS_MISSING");
  }
  const redirectUri = params.redirectUri || cfg.redirectUri;
  if (!isTrustedOAuthRedirectUri(redirectUri)) {
    throw new Error("Blocked non-allowlisted OAuth redirect URI.");
  }
  const base = params.accountsBaseUrl || cfg.accountsBase;
  const host = new URL(base).hostname.toLowerCase();
  if (!ALLOWED_ACCOUNTS_HOSTS.has(host)) {
    throw new Error("Invalid Zoho accounts base URL.");
  }

  const u = new URL(`${base}/oauth/v2/auth`);
  u.searchParams.set("scope", ZOHO_OAUTH_SCOPES.join(","));
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("state", params.state);
  u.searchParams.set("code_challenge", params.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (params.loginHint) {
    u.searchParams.set("login_hint", params.loginHint);
  }
  return u.toString();
}

export async function exchangeZohoAuthCode(params: {
  code: string;
  codeVerifier: string;
  accountsBaseUrl?: string;
  redirectUri?: string;
}) {
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    throw new Error("PREVIEW_LIVE_MAIL_BLOCKED");
  }
  const cfg = getZohoConfig();
  if (!cfg.configured) {
    throw new Error("ZOHO_CREDENTIALS_MISSING");
  }
  const redirectUri = params.redirectUri || cfg.redirectUri;
  if (!isTrustedOAuthRedirectUri(redirectUri)) {
    throw new Error("Blocked non-allowlisted OAuth redirect URI.");
  }
  const base = params.accountsBaseUrl || cfg.accountsBase;
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    code: params.code,
    code_verifier: params.codeVerifier,
  });

  const res = await fetch(`${base}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(data.error_description || data.error || `Zoho token exchange failed (${res.status})`);
  }

  return {
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : null,
    expiresIn: Number(data.expires_in || 3600),
    apiDomain: data.api_domain ? String(data.api_domain) : null,
    scope: data.scope ? String(data.scope) : ZOHO_OAUTH_SCOPES.join(","),
  };
}

export async function revokeZohoRefreshToken(refreshToken: string, accountsBaseUrl?: string) {
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    return;
  }
  try {
    const cfg = getZohoConfig();
    const base = accountsBaseUrl || cfg.accountsBase;
    const form = new URLSearchParams({ token: refreshToken });
    await fetch(`${base}/oauth/v2/token/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
  } catch {
    // Non-fatal: local disconnect always proceeds
  }
}

export interface DiscoveredZohoAccount {
  accountId: string;
  primaryEmailAddress: string;
  displayName: string;
  mailboxType: "independent" | "alias" | "shared" | "group";
  allowedSendAs: string[];
  incomingBlocked: boolean;
  outgoingBlocked: boolean;
}

export async function discoverZohoAccounts(
  accessToken: string,
  mailBaseUrl?: string
): Promise<DiscoveredZohoAccount[]> {
  const cfg = getZohoConfig();
  const base = mailBaseUrl || cfg.mailBase;
  const res = await fetch(`${base}/api/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(json?.data)) {
    throw new Error(json?.data?.moreInfo || json?.status?.description || `Zoho account discovery failed (${res.status})`);
  }

  return json.data.map((acc: any) => {
    const sendAs = Array.isArray(acc.sendMailDetails)
      ? acc.sendMailDetails.map((s: any) => String(s.fromAddress || "").trim()).filter(Boolean)
      : [];
    const primary = String(acc.primaryEmailAddress || acc.mailboxAddress || sendAs[0] || "").trim().toLowerCase();
    const rawType = String(acc.type || "").toLowerCase();
    const mailboxType: DiscoveredZohoAccount["mailboxType"] =
      rawType.includes("group")
        ? "group"
        : rawType.includes("shared")
        ? "shared"
        : rawType.includes("alias")
        ? "alias"
        : "independent";

    return {
      accountId: String(acc.accountId),
      primaryEmailAddress: primary,
      displayName: String(acc.displayName || acc.accountDisplayName || "Aven Industrial Automation"),
      mailboxType,
      allowedSendAs: Array.from(new Set([primary, ...sendAs].filter(Boolean))),
      incomingBlocked: Boolean(acc.incomingBlocked),
      outgoingBlocked: Boolean(acc.outgoingBlocked),
    };
  });
}

// Single-flight concurrent refresh lock per mailboxId
const inFlightRefreshMap = new Map<string, Promise<string>>();

export async function getValidMailboxAccessToken(mailboxId: string): Promise<{
  accessToken: string;
  accountId: string;
  mailBaseUrl: string;
  emailAddress: string;
  displayName: string;
  allowedSendAs: string[];
}> {
  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    throw new Error("PREVIEW_LIVE_MAIL_BLOCKED: Live Zoho mailbox operations are disabled in Vercel Preview deployments.");
  }
  const res = await query(
    `SELECT id, provider_account_id, email_address, display_name, allowed_send_as,
            encrypted_refresh_token, encrypted_access_token, access_token_expires_at,
            accounts_base_url, mail_base_url, connection_status, is_enabled
     FROM mail_accounts
     WHERE id = $1
     LIMIT 1`,
    [mailboxId]
  );
  const row = res?.rows[0];
  if (!row) throw new Error("Mailbox not found.");
  if (!row.is_enabled) throw new Error("Mailbox is disabled by Administrator.");
  if (row.connection_status !== "Connected") {
    throw new Error(`Mailbox ${row.email_address} is ${row.connection_status}. Please connect via OAuth first.`);
  }

  const mailBaseUrl = String(row.mail_base_url || "https://mail.zoho.in").replace(/\/$/, "");
  const accountsBaseUrl = String(row.accounts_base_url || "https://accounts.zoho.in").replace(/\/$/, "");
  const accountId = String(row.provider_account_id || "");
  if (!accountId && !isZohoMockEnabled()) {
    throw new Error("Provider accountId missing. Reconnect mailbox via OAuth.");
  }

  const cachedAccess = decryptSecret(row.encrypted_access_token);
  const expiresAtMs = row.access_token_expires_at ? new Date(row.access_token_expires_at).getTime() : 0;
  // Reuse token if > 90s remaining
  if (cachedAccess && expiresAtMs - Date.now() > 90_000) {
    return {
      accessToken: cachedAccess,
      accountId,
      mailBaseUrl,
      emailAddress: row.email_address,
      displayName: row.display_name,
      allowedSendAs: Array.isArray(row.allowed_send_as) ? row.allowed_send_as : [row.email_address],
    };
  }

  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    throw new Error("PREVIEW_LIVE_MAIL_BLOCKED: Live Zoho mailbox operations are disabled in Vercel Preview deployments.");
  }

  // Single-flight refresh
  let refreshPromise = inFlightRefreshMap.get(mailboxId);
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const cfg = getZohoConfig();
      if (!cfg.configured) {
        throw new Error("ZOHO_CREDENTIALS_MISSING: Zoho OAuth credentials are missing in server environment.");
      }

      const refreshToken = decryptSecret(row.encrypted_refresh_token);
      if (!refreshToken) {
        // Do not mark Revoked on decryption/key mismatch; surface as transient/config error
        throw new Error("Refresh token could not be decrypted. Check SETTINGS_ENCRYPTION_KEY or reconnect mailbox.");
      }

      const form = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
      });

      const refreshCtrl = new AbortController();
      const refreshTimer = setTimeout(() => refreshCtrl.abort(), 8000);
      let tokRes: Response;
      try {
        tokRes = await fetch(`${accountsBaseUrl}/oauth/v2/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          signal: refreshCtrl.signal,
        });
      } finally {
        clearTimeout(refreshTimer);
      }
      const tokData = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || tokData.error || !tokData.access_token) {
        const errCode = String(tokData.error || "");
        const errMsg = tokData.error_description || tokData.error || `Token refresh failed (${tokRes.status})`;
        // Only genuine token revocation / invalid_grant marks Revoked; invalid_client or transient errors preserve connection
        const isConfirmedRevoked =
          errCode === "invalid_grant" ||
          (/\binvalid_grant\b|\btoken.?revoked\b/i.test(errMsg) && !/invalid_client/i.test(errMsg));
        await query(
          `UPDATE mail_accounts SET connection_status = $1, last_error = $2, updated_at = NOW() WHERE id = $3`,
          [isConfirmedRevoked ? "Revoked" : "Error", errMsg, mailboxId]
        );
        throw new Error(errMsg);
      }

      const newAccess = String(tokData.access_token);
      const expiresIn = Number(tokData.expires_in || 3600);
      const newExpiry = new Date(Date.now() + expiresIn * 1000).toISOString();
      await query(
        `UPDATE mail_accounts
         SET encrypted_access_token = $1, access_token_expires_at = $2, connection_status = 'Connected', last_error = NULL, updated_at = NOW()
         WHERE id = $3`,
        [encryptSecret(newAccess), newExpiry, mailboxId]
      );
      return newAccess;
    })().finally(() => {
      inFlightRefreshMap.delete(mailboxId);
    });
    inFlightRefreshMap.set(mailboxId, refreshPromise);
  }

  const freshAccess = await refreshPromise;
  return {
    accessToken: freshAccess,
    accountId,
    mailBaseUrl,
    emailAddress: row.email_address,
    displayName: row.display_name,
    allowedSendAs: Array.isArray(row.allowed_send_as) ? row.allowed_send_as : [row.email_address],
  };
}

export class ZohoApiError extends Error {
  httpStatus: number;
  providerStatusCode: number | null;
  providerErrorCode: string | null;
  providerDescription: string | null;
  stage: string | null;

  constructor(
    message: string,
    details: {
      httpStatus: number;
      providerStatusCode?: number | null;
      providerErrorCode?: string | null;
      providerDescription?: string | null;
      stage?: string | null;
    }
  ) {
    super(message);
    this.name = "ZohoApiError";
    this.httpStatus = details.httpStatus;
    this.providerStatusCode = details.providerStatusCode ?? null;
    this.providerErrorCode = details.providerErrorCode ?? null;
    this.providerDescription = details.providerDescription ?? null;
    this.stage = details.stage ?? null;
  }
}

export async function zohoFetch(
  mailboxId: string,
  pathSuffix: string,
  options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: any; isBinary?: boolean; headers?: Record<string, string> } = {}
): Promise<any> {
  const method = options.method || "GET";
  const ctx = await getValidMailboxAccessToken(mailboxId);
  const url = `${ctx.mailBaseUrl}/api/accounts/${encodeURIComponent(ctx.accountId)}${pathSuffix}`;

  const maxAttempts = method === "GET" ? 2 : 1; // Never blindly retry POST/PUT/DELETE sends; cap GET retries to avoid long UI stalls
  let lastErr: any;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const headers: Record<string, string> = {
        Authorization: `Zoho-oauthtoken ${ctx.accessToken}`,
        ...(options.headers || {}),
      };
      let fetchBody: any = undefined;
      if (options.body !== undefined) {
        if (options.isBinary || Buffer.isBuffer(options.body) || options.body instanceof Uint8Array) {
          const hasCt = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
          if (!hasCt) {
            headers["Content-Type"] = "application/octet-stream";
          }
          fetchBody = options.body;
        } else {
          const hasCt = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
          if (!hasCt) {
            headers["Content-Type"] = "application/json";
          }
          fetchBody = JSON.stringify(options.body);
        }
      }

      const res = await fetch(url, { method, headers, body: fetchBody, signal: controller.signal });
      clearTimeout(timer);

      if (res.status === 401) {
        throw new ZohoApiError("Zoho authorization expired or revoked (401). Please reconnect mailbox.", {
          httpStatus: 401,
          providerStatusCode: 401,
        });
      }
      if ((res.status === 429 || res.status >= 502) && attempt < maxAttempts) {
        const backoff = 300 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }

      if (options.isBinary) {
        if (!res.ok) {
          throw new ZohoApiError(`Zoho attachment fetch failed (${res.status})`, {
            httpStatus: res.status,
            providerStatusCode: res.status,
          });
        }
        return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") || "application/octet-stream" };
      }

      const json = await res.json().catch(() => ({}));
      const rawStatusCode = Number(json?.status?.code);
      const providerStatusCode = Number.isFinite(rawStatusCode) && rawStatusCode > 0 ? rawStatusCode : null;
      const providerErrorCode = json?.data?.errorCode ? String(json.data.errorCode) : null;
      const providerDescription =
        String(json?.data?.moreInfo || json?.status?.description || json?.error || "").trim() || null;

      const hasHttp200ProviderError =
        res.ok &&
        ((providerStatusCode !== null && providerStatusCode >= 400) ||
          (Boolean(providerErrorCode) &&
            !json?.data?.messageId &&
            !json?.data?.storeName &&
            !Array.isArray(json?.data)));

      if (!res.ok || hasHttp200ProviderError) {
        throw new ZohoApiError(providerDescription || `Zoho Mail API error (${res.status})`, {
          httpStatus: res.status,
          providerStatusCode,
          providerErrorCode,
          providerDescription,
        });
      }
      return { data: json?.data, status: json?.status, ctx };
    } catch (err: any) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt >= maxAttempts || /401|abort/i.test(String(err?.message || ""))) {
        break;
      }
    }
  }

  throw lastErr || new Error("Zoho Mail API request failed.");
}
