import crypto from "crypto";
import type { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, verifySession, type SessionData } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import { initDb, query } from "./db";
import { isTrustedOAuthCallbackUrl, resolveTrustedRequestOrigin } from "./app-origin";

export type GoogleOAuthProvider = "google_contacts" | "google_organizer";

export const GOOGLE_CONTACTS_CTX_COOKIE = "aven_gcontacts_oauth_ctx";
export const GOOGLE_ORGANIZER_CTX_COOKIE = "aven_gcal_oauth_ctx";

export const GOOGLE_OAUTH_COOKIE_PATH: Record<GoogleOAuthProvider, string> = {
  google_contacts: "/api/integrations/google/contacts",
  google_organizer: "/api/integrations/google",
};

interface GoogleOAuthCtxCookie {
  state: string;
  provider: GoogleOAuthProvider;
  sessionId: string;
  sessionToken: string;
  userId: string;
  appOrigin: string;
  redirectUri: string;
  includeWriteScope?: boolean;
  scopeMode?: "personal" | "org";
  expiresAtMs: number;
}

interface StoredGoogleOAuthTx {
  provider: GoogleOAuthProvider;
  userId: string;
  sessionId: string;
  stateHash: string;
  codeVerifierEnc: string;
  redirectUri: string;
  includeWriteScope?: boolean;
  scopeMode?: "personal" | "org";
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

function hashState(state: string): string {
  return crypto.createHash("sha256").update(state).digest("hex");
}

function buildTxKey(provider: GoogleOAuthProvider, state: string): string {
  const shortTag = provider === "google_contacts" ? "gc" : "go";
  return `oauth_tx:${shortTag}:${hashState(state).slice(0, 48)}`;
}

function timingSafeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function createGoogleOAuthTransaction(params: {
  provider: GoogleOAuthProvider;
  userId: string;
  sessionId: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  includeWriteScope?: boolean;
  scopeMode?: "personal" | "org";
  ttlSeconds?: number;
}): Promise<{ expiresAt: string; expiresAtMs: number }> {
  await initDb();
  const ttlMs = Math.max(60, Math.min(900, params.ttlSeconds ?? 600)) * 1000;
  const expiresAtMs = Date.now() + ttlMs;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const txKey = buildTxKey(params.provider, params.state);

  const txRecord: StoredGoogleOAuthTx = {
    provider: params.provider,
    userId: params.userId,
    sessionId: params.sessionId,
    stateHash: hashState(params.state),
    codeVerifierEnc: encryptSecret(params.codeVerifier),
    redirectUri: params.redirectUri,
    includeWriteScope: Boolean(params.includeWriteScope),
    scopeMode: params.scopeMode || "personal",
    expiresAt,
    usedAt: null,
    createdAt: new Date().toISOString(),
  };

  await query(
    `INSERT INTO system_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = CURRENT_TIMESTAMP`,
    [txKey, JSON.stringify(txRecord), params.userId]
  );

  // Opportunistically clean up stale OAuth transactions older than 1 hour without blocking
  void query(
    `DELETE FROM system_settings
     WHERE key LIKE 'oauth_tx:%'
       AND updated_at < NOW() - INTERVAL '1 hour'`,
    []
  ).catch(() => {});

  return { expiresAt, expiresAtMs };
}

export function shouldUseSecureOAuthCookie(req?: NextRequest): boolean {
  if (process.env.VERCEL === "1") return true;
  if (req) {
    const proto = req.nextUrl.protocol;
    const host = req.nextUrl.hostname;
    if (proto === "https:") return true;
    if (/^(localhost|127\.0\.0\.1)$/i.test(host) && proto === "http:") return false;
  }
  return process.env.NODE_ENV === "production";
}

export function attachGoogleOAuthContextCookie(
  res: NextResponse,
  params: {
    req?: NextRequest;
    cookieName: string;
    cookiePath: string;
    provider: GoogleOAuthProvider;
    state: string;
    sessionId: string;
    sessionToken: string;
    userId: string;
    appOrigin: string;
    redirectUri: string;
    includeWriteScope?: boolean;
    expiresAtMs: number;
  }
) {
  const payload = encryptSecret(
    JSON.stringify({
      state: params.state,
      provider: params.provider,
      sessionId: params.sessionId,
      sessionToken: params.sessionToken,
      userId: params.userId,
      appOrigin: params.appOrigin,
      redirectUri: params.redirectUri,
      includeWriteScope: Boolean(params.includeWriteScope),
      expiresAtMs: params.expiresAtMs,
    } satisfies GoogleOAuthCtxCookie)
  );

  res.cookies.set(params.cookieName, payload, {
    httpOnly: true,
    secure: shouldUseSecureOAuthCookie(params.req),
    sameSite: "lax",
    path: params.cookiePath,
    maxAge: 600,
  });
}

export function clearGoogleOAuthContextCookie(
  res: NextResponse,
  cookieName: string,
  cookiePath: string,
  req?: NextRequest
) {
  res.cookies.set(cookieName, "", {
    httpOnly: true,
    secure: shouldUseSecureOAuthCookie(req),
    sameSite: "lax",
    path: cookiePath,
    maxAge: 0,
  });
}

export async function consumeGoogleOAuthTransactionOnCallback(params: {
  req: NextRequest;
  provider: GoogleOAuthProvider;
  cookieName: string;
  expectedPathname: string;
  state: string;
  code: string;
}): Promise<
  | {
      ok: true;
      session: SessionData;
      codeVerifier: string;
      redirectUri: string;
      appOrigin: string;
      includeWriteScope: boolean;
      scopeMode: "personal" | "org";
    }
  | {
      ok: false;
      errorCode: string;
      errorMessage: string;
      appOrigin: string;
    }
> {
  const fallbackOrigin = resolveTrustedRequestOrigin(params.req.nextUrl.origin);

  const rawCookie = params.req.cookies.get(params.cookieName)?.value || "";
  if (!rawCookie) {
    return {
      ok: false,
      errorCode: "missing_oauth_context",
      errorMessage: "OAuth session verification cookie missing or expired. Please sign in and retry.",
      appOrigin: fallbackOrigin,
    };
  }

  let parsedCtx: GoogleOAuthCtxCookie | null = null;
  try {
    const decrypted = decryptSecret(rawCookie);
    if (decrypted) {
      parsedCtx = JSON.parse(decrypted) as GoogleOAuthCtxCookie;
    }
  } catch {
    parsedCtx = null;
  }

  if (
    !parsedCtx ||
    parsedCtx.provider !== params.provider ||
    typeof parsedCtx.state !== "string" ||
    typeof parsedCtx.sessionToken !== "string" ||
    typeof parsedCtx.sessionId !== "string" ||
    typeof parsedCtx.userId !== "string" ||
    typeof parsedCtx.redirectUri !== "string"
  ) {
    return {
      ok: false,
      errorCode: "invalid_oauth_context",
      errorMessage: "Invalid or tampered OAuth verification state.",
      appOrigin: fallbackOrigin,
    };
  }

  const safeOrigin = resolveTrustedRequestOrigin(parsedCtx.appOrigin || fallbackOrigin);

  if (!timingSafeEqualsStr(parsedCtx.state, params.state)) {
    return {
      ok: false,
      errorCode: "invalid_state",
      errorMessage: "OAuth state mismatch.",
      appOrigin: safeOrigin,
    };
  }

  if (Number(parsedCtx.expiresAtMs || 0) <= Date.now()) {
    return {
      ok: false,
      errorCode: "expired_oauth_transaction",
      errorMessage: "OAuth authorization timed out. Please try connecting again.",
      appOrigin: safeOrigin,
    };
  }

  if (!isTrustedOAuthCallbackUrl(parsedCtx.redirectUri, params.expectedPathname)) {
    return {
      ok: false,
      errorCode: "untrusted_redirect_uri",
      errorMessage: "OAuth callback URI failed allowlist verification.",
      appOrigin: safeOrigin,
    };
  }

  // Revalidate initiating session securely against PostgreSQL without requiring custom headers on browser redirect.
  const verifiedSession = await verifySession(parsedCtx.sessionToken);
  if (
    !verifiedSession ||
    verifiedSession.id !== parsedCtx.sessionId ||
    verifiedSession.userId !== parsedCtx.userId
  ) {
    return {
      ok: false,
      errorCode: "auth_required",
      errorMessage: "Your ERP session expired or was revoked. Please sign in and retry.",
      appOrigin: safeOrigin,
    };
  }

  // If browser also carried a direct cookie/tab session, disallow cross-account substitution.
  const directAuth = await authenticateRequest(params.req);
  if (!("error" in directAuth) && directAuth.user.userId !== verifiedSession.userId) {
    return {
      ok: false,
      errorCode: "account_mismatch",
      errorMessage: "Active ERP user differs from the user who started OAuth.",
      appOrigin: safeOrigin,
    };
  }

  if (
    (verifiedSession as any).coreExpired ||
    new Date(verifiedSession.expiresAt).getTime() <= Date.now()
  ) {
    return {
      ok: false,
      errorCode: "session_expired",
      errorMessage: "Core ERP session expired. Unlock or sign in again before linking Google.",
      appOrigin: safeOrigin,
    };
  }

  if (verifiedSession.mustChangePassword || verifiedSession.onboardingRequired) {
    return {
      ok: false,
      errorCode: "restricted_session",
      errorMessage: "Complete mandatory account security setup before connecting Google.",
      appOrigin: safeOrigin,
    };
  }

  // Verify and atomically consume the single-use DB transaction record (race & replay proof)
  await initDb();
  const txKey = buildTxKey(params.provider, params.state);
  const preRes = await query(`SELECT value FROM system_settings WHERE key = $1 LIMIT 1`, [txKey]).catch(
    () => null
  );
  const rawTx = preRes?.rows[0]?.value;
  let txRow: StoredGoogleOAuthTx | null = null;
  try {
    txRow = typeof rawTx === "string" ? JSON.parse(rawTx) : (rawTx as StoredGoogleOAuthTx);
  } catch {
    txRow = null;
  }

  if (!txRow) {
    return {
      ok: false,
      errorCode: "invalid_state",
      errorMessage: "OAuth transaction record not found or already expired.",
      appOrigin: safeOrigin,
    };
  }
  if (txRow.usedAt) {
    return {
      ok: false,
      errorCode: "replay_blocked",
      errorMessage: "OAuth transaction already consumed (replay blocked).",
      appOrigin: safeOrigin,
    };
  }
  if (new Date(txRow.expiresAt).getTime() <= Date.now()) {
    return {
      ok: false,
      errorCode: "expired_oauth_transaction",
      errorMessage: "OAuth transaction expired. Please try connecting again.",
      appOrigin: safeOrigin,
    };
  }
  if (
    txRow.provider !== params.provider ||
    txRow.userId !== verifiedSession.userId ||
    txRow.sessionId !== verifiedSession.id ||
    txRow.redirectUri !== parsedCtx.redirectUri ||
    !timingSafeEqualsStr(txRow.stateHash, hashState(params.state))
  ) {
    return {
      ok: false,
      errorCode: "transaction_mismatch",
      errorMessage: "OAuth transaction verification failed.",
      appOrigin: safeOrigin,
    };
  }

  const consumeRes = await query(
    `UPDATE system_settings
     SET value = jsonb_set(value, '{usedAt}', to_jsonb($2::text)),
         updated_at = CURRENT_TIMESTAMP
     WHERE key = $1
       AND COALESCE(value->>'usedAt', '') = ''
       AND (value->>'expiresAt')::timestamptz > NOW()
       AND value->>'userId' = $3
       AND value->>'sessionId' = $4
     RETURNING value`,
    [txKey, new Date().toISOString(), verifiedSession.userId, verifiedSession.id]
  ).catch(() => null);

  if (!consumeRes || consumeRes.rows.length === 0) {
    return {
      ok: false,
      errorCode: "replay_blocked",
      errorMessage: "OAuth transaction already consumed (replay blocked).",
      appOrigin: safeOrigin,
    };
  }

  const codeVerifier = decryptSecret(txRow.codeVerifierEnc);
  if (!codeVerifier) {
    return {
      ok: false,
      errorCode: "pkce_unreadable",
      errorMessage: "PKCE verifier could not be decrypted. Please retry connection.",
      appOrigin: safeOrigin,
    };
  }

  return {
    ok: true,
    session: verifiedSession,
    codeVerifier,
    redirectUri: txRow.redirectUri,
    appOrigin: safeOrigin,
    includeWriteScope: Boolean(txRow.includeWriteScope),
    scopeMode: txRow.scopeMode === "org" ? "org" : "personal",
  };
}
