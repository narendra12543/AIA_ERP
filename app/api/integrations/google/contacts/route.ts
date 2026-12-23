import crypto from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { isTrustedAppOrigin, resolveTrustedRequestOrigin } from "@/lib/app-origin";
import { createPkcePair, GoogleOAuthConfigError } from "@/lib/google-calendar";
import {
  attachGoogleOAuthContextCookie,
  clearGoogleOAuthContextCookie,
  consumeGoogleOAuthTransactionOnCallback,
  createGoogleOAuthTransaction,
  GOOGLE_CONTACTS_CTX_COOKIE,
  GOOGLE_OAUTH_COOKIE_PATH,
  shouldUseSecureOAuthCookie,
} from "@/lib/google-oauth-tx";
import {
  buildGoogleContactsOAuthUrl,
  claimStaleGoogleContactsSync,
  exchangeGoogleContactsCode,
  getGoogleContactsOAuthEnvConfig,
  listUnifiedDirectoryForUser,
  normalizeEmailLower,
  normalizePhoneE164,
  queryUnifiedDirectoryPage,
  syncUserGoogleContacts,
  writeBackContactToGoogle,
} from "@/lib/google-contacts";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

function sanitizeConnectionRow(row: any, includePermissions: { canWrite: boolean; canShare: boolean }) {
  if (!row) {
    return {
      connected: false,
      status: "disconnected",
      googleEmail: "",
      scope: "",
      hasWriteScope: false,
      autoSyncEnabled: true,
      syncIntervalMinutes: 15,
      allowSharedBusiness: false,
      allowWriteBack: false,
      lastSyncAt: null,
      nextSyncAt: null,
      contactCount: 0,
      lastError: "",
      lastSyncSummary: {},
      canWrite: includePermissions.canWrite,
      canShare: includePermissions.canShare,
    };
  }
  return {
    connected: row.status !== "disconnected" && Boolean(row.refresh_token_enc || row.access_token_enc),
    status: row.status || "disconnected",
    googleEmail: row.google_email || "",
    scope: row.scope || "",
    hasWriteScope: String(row.scope || "").split(/\s+/).includes("https://www.googleapis.com/auth/contacts"),
    autoSyncEnabled: row.auto_sync_enabled !== false,
    syncIntervalMinutes: Number(row.sync_interval_minutes || 15),
    allowSharedBusiness: Boolean(row.allow_shared_business),
    allowWriteBack: Boolean(row.allow_write_back),
    lastSyncAt: row.last_sync_at ? new Date(row.last_sync_at).toISOString() : null,
    nextSyncAt: row.next_sync_at ? new Date(row.next_sync_at).toISOString() : null,
    contactCount: Number(row.contact_count || 0),
    lastError: row.last_error || "",
    lastSyncSummary: row.last_sync_summary || {},
    canWrite: includePermissions.canWrite,
    canShare: includePermissions.canShare,
  };
}

function redirectContactsOAuth(origin: string, pathAndQuery: string, req: NextRequest) {
  const res = NextResponse.redirect(`${origin}${pathAndQuery}`);
  clearGoogleOAuthContextCookie(
    res,
    GOOGLE_CONTACTS_CTX_COOKIE,
    GOOGLE_OAUTH_COOKIE_PATH.google_contacts,
    req
  );
  const secure = shouldUseSecureOAuthCookie(req);
  res.cookies.set("gcontacts_oauth_state", "", { httpOnly: true, sameSite: "lax", secure, maxAge: 0, path: "/" });
  res.cookies.set("gcontacts_oauth_meta", "", { httpOnly: true, sameSite: "lax", secure, maxAge: 0, path: "/" });
  return res;
}

export async function GET(req: NextRequest) {
  const action = req.nextUrl.searchParams.get("action") || "status";

  if (action === "callback") {
    const trustedOrigin = resolveTrustedRequestOrigin(req.nextUrl.origin);
    const stateParam = req.nextUrl.searchParams.get("state") || "";
    const code = req.nextUrl.searchParams.get("code") || "";
    const errParam = req.nextUrl.searchParams.get("error") || "";

    if (errParam) {
      return redirectContactsOAuth(
        trustedOrigin,
        `/?gcontacts=error&msg=${encodeURIComponent(errParam.slice(0, 140))}`,
        req
      );
    }

    if (!stateParam) {
      return redirectContactsOAuth(trustedOrigin, "/?gcontacts=invalid_state", req);
    }

    if (!code) {
      return redirectContactsOAuth(trustedOrigin, "/?gcontacts=missing_code", req);
    }

    const tx = await consumeGoogleOAuthTransactionOnCallback({
      req,
      provider: "google_contacts",
      cookieName: GOOGLE_CONTACTS_CTX_COOKIE,
      expectedPathname: GOOGLE_OAUTH_COOKIE_PATH.google_contacts,
      state: stateParam,
      code,
    });
    if (!("session" in tx)) {
      return redirectContactsOAuth(
        tx.appOrigin,
        `/?gcontacts=${encodeURIComponent(tx.errorCode)}&msg=${encodeURIComponent(tx.errorMessage.slice(0, 140))}`,
        req
      );
    }

    const callbackIsAdmin = isCanonicalAdminSubject(tx.session);
    const callbackCanSync = callbackIsAdmin || hasPermission(tx.session, "contacts.google_sync");
    const callbackCanWrite = callbackIsAdmin || hasPermission(tx.session, "contacts.google_write");
    if (!callbackCanSync) {
      return redirectContactsOAuth(
        tx.appOrigin,
        `/?gcontacts=forbidden&msg=${encodeURIComponent("Google Contacts sync permission is not granted for this account.")}`,
        req
      );
    }

    try {
      const tokens = await exchangeGoogleContactsCode(code, {
        reqOrigin: tx.appOrigin,
        redirectUri: tx.redirectUri,
        codeVerifier: tx.codeVerifier,
      });
      const grantedWriteScope =
        tx.includeWriteScope &&
        callbackCanWrite &&
        String(tokens.scope || "").split(/\s+/).includes("https://www.googleapis.com/auth/contacts");
      const id = `gcc_${tx.session.userId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      await query(
        `INSERT INTO google_contacts_connections (
           id, workspace_id, user_id, user_email, google_email,
           access_token_enc, refresh_token_enc, token_expires_at,
           scope, allow_write_back, status, last_error, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'connected','',CURRENT_TIMESTAMP)
         ON CONFLICT (user_id) DO UPDATE SET
           google_email = CASE WHEN EXCLUDED.google_email <> '' THEN EXCLUDED.google_email ELSE google_contacts_connections.google_email END,
           access_token_enc = EXCLUDED.access_token_enc,
           refresh_token_enc = COALESCE(NULLIF(EXCLUDED.refresh_token_enc, ''), google_contacts_connections.refresh_token_enc),
           token_expires_at = EXCLUDED.token_expires_at,
           scope = EXCLUDED.scope,
           allow_write_back = CASE WHEN $10 THEN google_contacts_connections.allow_write_back ELSE FALSE END,
           status = 'connected',
           last_error = '',
           updated_at = CURRENT_TIMESTAMP`,
        [
          id,
          DEFAULT_WORKSPACE_ID,
          tx.session.userId,
          tx.session.email,
          tokens.googleEmail,
          encryptSecret(tokens.accessToken),
          tokens.refreshToken ? encryptSecret(tokens.refreshToken) : "",
          tokens.expiresAt,
          tokens.scope,
          grantedWriteScope,
        ]
      );
      await syncUserGoogleContacts(tx.session.userId, { forceFull: true, trigger: "manual" });
      await logAudit(
        tx.session.email,
        "GOOGLE_CONTACTS_CONNECTED",
        { googleEmail: tokens.googleEmail, readOnly: !grantedWriteScope },
        { actorName: tx.session.name, module: "contacts" }
      );

      return redirectContactsOAuth(tx.appOrigin, "/?gcontacts=connected", req);
    } catch (err: any) {
      const safeMsg =
        err instanceof GoogleOAuthConfigError
          ? err.message
          : "Google token exchange or initial sync failed. Please try reconnecting.";
      return redirectContactsOAuth(
        tx.appOrigin,
        `/?gcontacts=error&msg=${encodeURIComponent(safeMsg.slice(0, 140))}`,
        req
      );
    }
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canSync = isAdmin || hasPermission(auth.user, "contacts.google_sync");
  const canWrite = isAdmin || hasPermission(auth.user, "contacts.google_write");
  const canShare = isAdmin || hasPermission(auth.user, "contacts.shared_manage");

  const view = req.nextUrl.searchParams.get("view") || action;
  const search = req.nextUrl.searchParams.get("q") || "";
  const tab = req.nextUrl.searchParams.get("tab") || "all";
  const modeParam = req.nextUrl.searchParams.get("mode");
  const mode = modeParam === "email" || modeParam === "phone" ? modeParam : "both";
  const pageRaw = req.nextUrl.searchParams.get("page");
  const pageSizeRaw = req.nextUrl.searchParams.get("pageSize");
  const page = pageRaw ? Math.max(1, Number(pageRaw) || 1) : undefined;
  const pageSize = pageSizeRaw ? Math.min(200, Math.max(10, Number(pageSizeRaw) || 50)) : undefined;
  const selectAll = req.nextUrl.searchParams.get("selectAll") === "1";
  const includeInvalid = req.nextUrl.searchParams.get("includeInvalid") === "1";
  const excludeEmailsParam = req.nextUrl.searchParams.get("excludeEmails") || "";
  const excludeEmails = excludeEmailsParam
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const refreshIfStale = req.nextUrl.searchParams.get("refreshIfStale") === "1";

  let oauthCfg: { configured: boolean; redirectUri: string };
  let configError: string | null = null;
  try {
    const resolved = getGoogleContactsOAuthEnvConfig(req.nextUrl.origin);
    oauthCfg = { configured: resolved.configured, redirectUri: resolved.redirectUri };
  } catch (err: any) {
    oauthCfg = { configured: false, redirectUri: "" };
    configError = String(err?.message || "Google Contacts OAuth configuration invalid.");
  }

  const connRes = await query(
    `SELECT * FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`,
    [auth.user.userId]
  ).catch(() => null);
  const connection = sanitizeConnectionRow(connRes?.rows[0], { canWrite, canShare });

  if (view === "directory" || view === "contacts") {
    let staleRefreshTriggered = false;
    if (refreshIfStale && canSync && oauthCfg.configured) {
      staleRefreshTriggered = await claimStaleGoogleContactsSync(auth.user.userId);
      if (staleRefreshTriggered) {
        const syncUserId = auth.user.userId;
        after(async () => {
          await syncUserGoogleContacts(syncUserId, {
            trigger: "picker_stale_refresh",
            preclaimed: true,
          });
        });
      }
    }

    const dirPage = await queryUnifiedDirectoryPage({
      user: auth.user,
      search,
      tab,
      mode,
      page,
      pageSize,
      selectAll,
      excludeEmails,
      includeInvalid,
    });
    return NextResponse.json({
      oauthConfigured: oauthCfg.configured,
      configError,
      canSync,
      redirectUri: oauthCfg.redirectUri,
      connection,
      staleRefreshTriggered,
      contacts: dirPage.contacts,
      pagination: dirPage.pagination,
      sourceCounts: dirPage.sourceCounts,
      eligibilitySummary: dirPage.eligibilitySummary,
    });
  }

  return NextResponse.json({
    oauthConfigured: oauthCfg.configured,
    configError,
    canSync,
    redirectUri: oauthCfg.redirectUri,
    connection,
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

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canSync = isAdmin || hasPermission(auth.user, "contacts.google_sync");
  const canWrite = isAdmin || hasPermission(auth.user, "contacts.google_write");
  const canShare = isAdmin || hasPermission(auth.user, "contacts.shared_manage");
  const action = String(body.action || "").trim();

  if (action === "start_oauth") {
    if (!canSync) {
      return NextResponse.json({ error: "Forbidden: contacts.google_sync permission required." }, { status: 403 });
    }
    if ((auth.user as any).coreExpired || auth.user.mustChangePassword || auth.user.onboardingRequired) {
      return NextResponse.json(
        { error: "Active core ERP session and completed security setup required before linking Google Contacts.", code: "RESTRICTED_SESSION" },
        { status: 403 }
      );
    }
    if (!isTrustedAppOrigin(req.nextUrl.origin)) {
      return NextResponse.json({ error: "Untrusted application origin for Google OAuth." }, { status: 403 });
    }
    try {
      const cfg = getGoogleContactsOAuthEnvConfig(req.nextUrl.origin);
      if (!cfg.configured) {
        return NextResponse.json(
          {
            error: "Google OAuth environment credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server.",
            code: "OAUTH_NOT_CONFIGURED",
          },
          { status: 400 }
        );
      }
      const includeWriteScope = Boolean(body.includeWriteScope) && canWrite;
      const appOrigin = resolveTrustedRequestOrigin(req.nextUrl.origin);
      const state = crypto.randomBytes(32).toString("hex");
      const pkce = createPkcePair();
      const txMeta = await createGoogleOAuthTransaction({
        provider: "google_contacts",
        userId: auth.user.userId,
        sessionId: auth.user.id,
        state,
        codeVerifier: pkce.codeVerifier,
        redirectUri: cfg.redirectUri,
        includeWriteScope,
      });
      const url = buildGoogleContactsOAuthUrl({
        state,
        includeWriteScope,
        loginHint: auth.user.email,
        reqOrigin: appOrigin,
        redirectUri: cfg.redirectUri,
        codeChallenge: pkce.codeChallenge,
      });
      const res = NextResponse.json({ success: true, url, redirectUri: cfg.redirectUri });
      attachGoogleOAuthContextCookie(res, {
        req,
        cookieName: GOOGLE_CONTACTS_CTX_COOKIE,
        cookiePath: GOOGLE_OAUTH_COOKIE_PATH.google_contacts,
        provider: "google_contacts",
        state,
        sessionId: auth.user.id,
        sessionToken: auth.user.token,
        userId: auth.user.userId,
        appOrigin,
        redirectUri: cfg.redirectUri,
        includeWriteScope,
        expiresAtMs: txMeta.expiresAtMs,
      });
      const secure = shouldUseSecureOAuthCookie(req);
      res.cookies.set("gcontacts_oauth_state", "", { httpOnly: true, sameSite: "lax", secure, maxAge: 0, path: "/" });
      res.cookies.set("gcontacts_oauth_meta", "", { httpOnly: true, sameSite: "lax", secure, maxAge: 0, path: "/" });
      return res;
    } catch (err: any) {
      const status = err instanceof GoogleOAuthConfigError ? 400 : 500;
      return NextResponse.json(
        {
          error: String(err?.message || "Unable to start Google Contacts authorization."),
          code: err instanceof GoogleOAuthConfigError ? err.code : "OAUTH_START_FAILED",
        },
        { status }
      );
    }
  }

  if (action === "sync_now") {
    if (!canSync) {
      return NextResponse.json({ error: "Forbidden: contacts.google_sync permission required." }, { status: 403 });
    }
    const result = await syncUserGoogleContacts(auth.user.userId, {
      forceFull: Boolean(body.forceFull),
      trigger: "manual",
    });
    const connRes = await query(`SELECT * FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`, [auth.user.userId]);
    await logAudit(
      auth.user.email,
      "GOOGLE_CONTACTS_SYNCED",
      { upserted: result.upserted, fullResync: result.fullResync, recoveredFrom410: result.recoveredFrom410 },
      { actorName: auth.user.name, module: "contacts" }
    );
    return NextResponse.json({
      ...result,
      connection: sanitizeConnectionRow(connRes?.rows[0], { canWrite, canShare }),
    }, { status: result.success ? 200 : 400 });
  }

  if (action === "update_preferences") {
    const connRes = await query(`SELECT * FROM google_contacts_connections WHERE user_id = $1 LIMIT 1`, [auth.user.userId]);
    const conn = connRes?.rows[0];
    if (!conn) {
      return NextResponse.json({ error: "Google Contacts is not connected." }, { status: 404 });
    }
    const autoSyncEnabled = body.autoSyncEnabled !== undefined ? Boolean(body.autoSyncEnabled) : conn.auto_sync_enabled !== false;
    const intervalMins = Math.min(1440, Math.max(5, Number(body.syncIntervalMinutes || conn.sync_interval_minutes || 15)));
    let allowSharedBusiness = Boolean(conn.allow_shared_business);
    if (body.allowSharedBusiness !== undefined) {
      if (Boolean(body.allowSharedBusiness) && !canShare) {
        return NextResponse.json({ error: "Forbidden: contacts.shared_manage permission required to share contacts across the organization." }, { status: 403 });
      }
      allowSharedBusiness = Boolean(body.allowSharedBusiness);
    }
    let allowWriteBack = Boolean(conn.allow_write_back);
    if (body.allowWriteBack !== undefined) {
      if (Boolean(body.allowWriteBack) && !canWrite) {
        return NextResponse.json({ error: "Forbidden: contacts.google_write permission required." }, { status: 403 });
      }
      allowWriteBack = Boolean(body.allowWriteBack);
    }

    const updated = await query(
      `UPDATE google_contacts_connections
       SET auto_sync_enabled = $1,
           sync_interval_minutes = $2,
           allow_shared_business = $3,
           allow_write_back = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $5
       RETURNING *`,
      [autoSyncEnabled, intervalMins, allowSharedBusiness, allowWriteBack, auth.user.userId]
    );
    await query(
      `UPDATE unified_contacts
       SET is_private = $1, updated_at = CURRENT_TIMESTAMP
       WHERE owner_user_id = $2 AND source = 'google'`,
      [!allowSharedBusiness, auth.user.userId]
    );
    return NextResponse.json({
      success: true,
      connection: sanitizeConnectionRow(updated?.rows[0], { canWrite, canShare }),
    });
  }

  if (action === "disconnect") {
    await query(
      `UPDATE google_contacts_connections
       SET status = 'disconnected',
           access_token_enc = NULL,
           refresh_token_enc = NULL,
           sync_token = '',
           last_error = '',
           contact_count = 0,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $1`,
      [auth.user.userId]
    );
    await query(
      `UPDATE unified_contacts
       SET is_deleted_remote = true, updated_at = CURRENT_TIMESTAMP
       WHERE owner_user_id = $1 AND source = 'google'`,
      [auth.user.userId]
    );
    await logAudit(auth.user.userId, "GOOGLE_CONTACTS_DISCONNECTED", {}, { actorName: auth.user.name, module: "contacts", recordRef: auth.user.userId, outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  }

  if (action === "save_manual_contact") {
    const displayName = String(body.displayName || "").trim();
    const phoneE164 = normalizePhoneE164(body.phone);
    const email = normalizeEmailLower(body.email);
    if (!displayName || (!phoneE164 && !email)) {
      return NextResponse.json({ error: "Contact name and valid phone or email are required." }, { status: 400 });
    }
    const isPrivate = body.isPrivate === false && canShare ? false : true;
    const id = String(body.id || `uc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
    const phones = phoneE164 ? [{ value: String(body.phone || phoneE164), e164: phoneE164, type: "mobile" }] : [];
    const emails = email ? [{ value: email, type: "work" }] : [];

    const res = await query(
      `INSERT INTO unified_contacts (
         id, workspace_id, owner_user_id, source, display_name, organization, job_title,
         emails, phones, primary_phone_e164, primary_email,
         is_private, is_favourite, marketing_opt_in, notes, updated_at
       ) VALUES ($1,$2,$3,'manual',$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         organization = EXCLUDED.organization,
         emails = EXCLUDED.emails,
         phones = EXCLUDED.phones,
         primary_phone_e164 = EXCLUDED.primary_phone_e164,
         primary_email = EXCLUDED.primary_email,
         is_private = EXCLUDED.is_private,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        auth.user.userId,
        displayName,
        String(body.organization || ""),
        String(body.jobTitle || ""),
        JSON.stringify(emails),
        JSON.stringify(phones),
        phoneE164,
        email,
        isPrivate,
        Boolean(body.isFavourite),
        Boolean(body.marketingOptIn),
        String(body.notes || ""),
      ]
    );
    return NextResponse.json({ success: true, contact: res?.rows[0] });
  }

  if (action === "save_manual_contacts_batch") {
    const rawList = Array.isArray(body.contacts) ? body.contacts.slice(0, 100) : [];
    if (rawList.length === 0) {
      return NextResponse.json({ error: "Select at least one valid contact to import." }, { status: 400 });
    }
    const isPrivate = body.isPrivate === false && canShare ? false : true;
    const imported: any[] = [];
    let skipped = 0;

    for (const item of rawList) {
      const displayName = String(item?.displayName || item?.name || "").trim().slice(0, 160);
      const phoneRaw = String(item?.phone || "").trim();
      const phoneE164 = normalizePhoneE164(phoneRaw);
      const email = normalizeEmailLower(item?.email || "");
      if (!displayName || (!phoneE164 && !email)) {
        skipped += 1;
        continue;
      }

      const dup = await query(
        `SELECT id FROM unified_contacts
         WHERE owner_user_id = $1
           AND is_deleted_remote = false
           AND (
             ($2 <> '' AND primary_phone_e164 = $2)
             OR ($3 <> '' AND LOWER(primary_email) = $3)
           )
         LIMIT 1`,
        [auth.user.userId, phoneE164 || "", email || ""]
      ).catch(() => null);
      if (dup?.rows?.[0]?.id) {
        skipped += 1;
        continue;
      }

      const id = `uc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const phones = phoneE164 ? [{ value: phoneRaw || phoneE164, e164: phoneE164, type: "mobile" }] : [];
      const emails = email ? [{ value: email, type: "work" }] : [];
      const ins = await query(
        `INSERT INTO unified_contacts (
           id, workspace_id, owner_user_id, source, display_name, organization, job_title,
           emails, phones, primary_phone_e164, primary_email,
           is_private, is_favourite, marketing_opt_in, notes, updated_at
         ) VALUES ($1,$2,$3,'manual',$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,false,false,$12,CURRENT_TIMESTAMP)
         RETURNING id, display_name, primary_phone_e164, primary_email`,
        [
          id,
          DEFAULT_WORKSPACE_ID,
          auth.user.userId,
          displayName,
          String(item?.organization || "").trim().slice(0, 140),
          String(item?.jobTitle || "").trim().slice(0, 120),
          JSON.stringify(emails),
          JSON.stringify(phones),
          phoneE164,
          email,
          isPrivate,
          "Selected & imported from device contacts",
        ]
      ).catch(() => null);
      if (ins?.rows?.[0]) imported.push(ins.rows[0]);
      else skipped += 1;
    }

    await logAudit(
      auth.user.email,
      "DEVICE_CONTACTS_SELECTED_IMPORT",
      { importedCount: imported.length, skipped },
      { actorName: auth.user.name, module: "contacts" }
    );
    return NextResponse.json({
      success: true,
      importedCount: imported.length,
      skipped,
      contacts: imported,
    });
  }

  if (action === "toggle_favourite" || action === "mark_recent") {
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Contact id required." }, { status: 400 });
    if (action === "toggle_favourite") {
      await query(
        `UPDATE unified_contacts
         SET is_favourite = NOT is_favourite, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND (owner_user_id = $2 OR is_private = false)`,
        [id, auth.user.userId]
      );
    } else {
      await query(
        `UPDATE unified_contacts
         SET last_used_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND (owner_user_id = $2 OR is_private = false)`,
        [id, auth.user.userId]
      );
    }
    return NextResponse.json({ success: true });
  }

  if (action === "write_to_google") {
    const wb = await writeBackContactToGoogle(auth.user, {
      displayName: String(body.displayName || ""),
      organization: String(body.organization || ""),
      phone: String(body.phone || ""),
      email: String(body.email || ""),
    });
    if (!wb.success) {
      return NextResponse.json({ error: wb.error || "Write-back failed." }, { status: 403 });
    }
    await logAudit(auth.user.userId, "GOOGLE_CONTACT_CREATED", { resourceName: wb.resourceName }, { actorName: auth.user.name, module: "contacts", recordRef: String(wb.resourceName || ""), outcome: "SUCCESS" });
    return NextResponse.json({ success: true, resourceName: wb.resourceName });
  }

  return NextResponse.json({ error: "Unsupported Google Contacts action." }, { status: 400 });
}
