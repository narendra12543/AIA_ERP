import crypto from "crypto";
import { query } from "./db";
import { decryptSecret } from "./crypto";

export interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface FcmSendResult {
  configured: boolean;
  attempted: number;
  sent: number;
  revoked: number;
  failed: number;
  error?: string;
}

let cachedAccessToken: { token: string; expiresAtMs: number; cacheKey: string } | null = null;

export function getFirebaseServiceAccountFromEnv(): FcmServiceAccount | null {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith("{")
        ? rawJson
        : Buffer.from(rawJson, "base64").toString("utf8");
      const parsed = JSON.parse(decoded);
      if (parsed?.project_id && parsed?.client_email && parsed?.private_key) {
        return {
          project_id: String(parsed.project_id).trim(),
          client_email: String(parsed.client_email).trim(),
          private_key: String(parsed.private_key).replace(/\\n/g, "\n"),
          token_uri: parsed.token_uri ? String(parsed.token_uri) : undefined,
        };
      }
    } catch {
      return null;
    }
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (projectId && clientEmail && privateKey.includes("BEGIN PRIVATE KEY")) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey,
    };
  }
  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export async function getFirebaseAccessToken(account: FcmServiceAccount): Promise<string> {
  const cacheKey = `${account.project_id}:${account.client_email}`;
  if (cachedAccessToken && cachedAccessToken.cacheKey === cacheKey && cachedAccessToken.expiresAtMs > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const tokenUri = account.token_uri || "https://oauth2.googleapis.com/token";
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  const signature = base64UrlEncode(signer.sign(account.private_key));
  const assertion = `${signingInput}.${signature}`;

  const resp = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `OAuth2 token request failed (${resp.status})`);
  }

  const expiresInMs = Math.max(300, Number(json.expires_in || 3500)) * 1000;
  cachedAccessToken = {
    token: String(json.access_token),
    expiresAtMs: Date.now() + expiresInMs,
    cacheKey,
  };
  return cachedAccessToken.token;
}

/**
 * Lockscreen-safe notification formatter: never exposes confidential business figures,
 * client names, or raw internal message bodies in OS push payloads.
 */
function sanitizeLockscreenNotification(params: {
  title: string;
  module: string;
  category?: string;
}): { title: string; body: string; channelId: string } {
  const cat = String(params.category || "general").toLowerCase();
  const mod = String(params.module || "erp").toLowerCase();
  if (cat === "meeting_invite" || cat === "incoming_call") {
    return {
      title: "AVEN360 Call / Meeting",
      body: "You have an incoming call or meeting invitation in AVEN360.",
      channelId: "aven360_calls",
    };
  }
  if (cat === "security_alert") {
    return {
      title: "AVEN360 Security Alert",
      body: "Sign in to AVEN360 to review an account security notice.",
      channelId: "aven360_general",
    };
  }
  if (mod === "connect" || mod === "mail") {
    return {
      title: "AVEN360 Message",
      body: "You have a new workplace message. Open AVEN360 to view.",
      channelId: "aven360_general",
    };
  }
  if (mod === "approvals") {
    return {
      title: "AVEN360 Approval Pending",
      body: "A workflow item requires your review in AVEN360.",
      channelId: "aven360_general",
    };
  }
  return {
    title: params.title ? `AVEN360: ${params.title.slice(0, 60)}` : "AVEN360 Workspace",
    body: "Open AVEN360 to view your update.",
    channelId: "aven360_general",
  };
}

export async function sendFcmPushToUser(params: {
  userId: string;
  title: string;
  module: string;
  category?: string;
  linkView?: string;
  linkRef?: string;
  recordRef?: string;
  notifId?: string;
}): Promise<FcmSendResult> {
  const account = getFirebaseServiceAccountFromEnv();
  if (!account) {
    return { configured: false, attempted: 0, sent: 0, revoked: 0, failed: 0 };
  }

  try {
    const tokensRes = await query(
      `SELECT DISTINCT ON (token_hash) id, token_enc, platform, device_id
       FROM mobile_push_tokens
       WHERE user_id = $1
         AND is_active = true
         AND platform IN ('android_fcm', 'ios_apns', 'web_push')
       ORDER BY token_hash, last_registered_at DESC`,
      [params.userId]
    ).catch(() => null);

    const rows = tokensRes?.rows || [];
    if (rows.length === 0) {
      return { configured: true, attempted: 0, sent: 0, revoked: 0, failed: 0 };
    }

    const accessToken = await getFirebaseAccessToken(account);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
    const safeText = sanitizeLockscreenNotification({
      title: params.title,
      module: params.module,
      category: params.category,
    });
    const dedupeTag = String(
      params.notifId ||
        (params.recordRef ? `${params.module}_${params.recordRef}` : `${params.module}_${params.category || "general"}`)
    ).slice(0, 120);
    const clickLink = params.linkView ? `/?view=${encodeURIComponent(String(params.linkView))}` : "/";

    let sent = 0;
    let revoked = 0;
    let failed = 0;

    for (const row of rows) {
      try {
        const plainToken = decryptSecret(String(row.token_enc || ""));
        if (!plainToken || plainToken.length < 16) {
          failed += 1;
          continue;
        }
        const resp = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: plainToken,
              notification: {
                title: safeText.title,
                body: safeText.body,
              },
              data: {
                notifId: String(params.notifId || ""),
                module: String(params.module || ""),
                category: String(params.category || "general"),
                linkView: String(params.linkView || ""),
                linkRef: String(params.linkRef || ""),
                recordRef: String(params.recordRef || ""),
                tag: dedupeTag,
              },
              android: {
                priority: "HIGH",
                collapse_key: dedupeTag,
                notification: {
                  channel_id: safeText.channelId,
                  visibility: "PRIVATE",
                  tag: dedupeTag,
                },
              },
              webpush: {
                headers: {
                  Urgency: "high",
                  TTL: "86400",
                },
                notification: {
                  title: safeText.title,
                  body: safeText.body,
                  icon: "/icons/aven-icon-192.png",
                  badge: "/icons/aven-icon-192.png",
                  tag: dedupeTag,
                  requireInteraction: safeText.channelId === "aven360_calls",
                },
                fcm_options: {
                  link: clickLink,
                },
              },
              apns: {
                headers: {
                  "apns-priority": "10",
                  "apns-collapse-id": dedupeTag.slice(0, 64),
                },
                payload: {
                  aps: {
                    sound: "default",
                  },
                },
              },
            },
          }),
        });

        if (resp.ok) {
          sent += 1;
          await query(
            `UPDATE mobile_push_tokens SET last_registered_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [row.id]
          ).catch(() => {});
        } else {
          const errJson: any = await resp.json().catch(() => ({}));
          const fcmErrCode = String(
            errJson?.error?.details?.find?.((d: any) => d?.errorCode)?.errorCode ||
              errJson?.error?.status ||
              ""
          ).toUpperCase();
          if (
            resp.status === 404 ||
            resp.status === 410 ||
            fcmErrCode === "UNREGISTERED" ||
            fcmErrCode === "NOT_FOUND" ||
            fcmErrCode === "SENDER_ID_MISMATCH"
          ) {
            revoked += 1;
            await query(
              `UPDATE mobile_push_tokens SET is_active = false, revoked_at = CURRENT_TIMESTAMP WHERE id = $1`,
              [row.id]
            ).catch(() => {});
          } else {
            failed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    }

    return { configured: true, attempted: rows.length, sent, revoked, failed };
  } catch (err: any) {
    return {
      configured: true,
      attempted: 0,
      sent: 0,
      revoked: 0,
      failed: 1,
      error: err?.message || "FCM dispatch failed",
    };
  }
}
