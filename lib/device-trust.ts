import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, isProduction } from "./db";
import { createSecurityAlert, ENABLE_DEVICE_APPROVAL, hashToken, revokeDeviceSessions } from "./auth";
import { normalizeRole, type CanonicalRole } from "./permissions";
import { extractMobileClientMeta, getMobileSecurityPolicy, validateClientPolicyBeforeAuth } from "./mobile-platform";

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const UNREMEMBERED_HOURS_MS = 24 * 60 * 60 * 1000;
const NINETY_DAYS_SECONDS = 60 * 60 * 24 * 90;

export const DEVICE_PENDING_APPROVAL_MESSAGE =
  "Device approval required. Please contact your administrator to approve this device.";

export function parseDeviceSummary(ua: string) {
  const browser = /Edg/i.test(ua)
    ? "Microsoft Edge"
    : /Chrome/i.test(ua)
    ? "Google Chrome"
    : /Safari/i.test(ua)
    ? "Safari"
    : /Firefox/i.test(ua)
    ? "Firefox"
    : "Browser";
  const os = /Windows/i.test(ua)
    ? "Windows"
    : /iPhone|iPad/i.test(ua)
    ? "iOS"
    : /Android/i.test(ua)
    ? "Android"
    : /Mac OS/i.test(ua)
    ? "macOS"
    : /Linux/i.test(ua)
    ? "Linux"
    : "Unknown OS";
  return { browser, os, deviceName: `${browser} on ${os}` };
}

/**
 * Derive a deterministic per-user cookie name so multiple accounts signing in
 * on the same workstation browser never overwrite each other's device trust.
 */
export function getDeviceCookieName(userId: string): string {
  const suffix = crypto.createHash("sha256").update(String(userId || "")).digest("hex").slice(0, 12);
  return `aven_device_${suffix}`;
}

/**
 * Only the canonical Admin role qualifies for Admin first-login device exemption.
 * Custom roles and delegated Non-Admin permissions (such as company.manage,
 * banking.manage, mail.settings, etc.) never bypass Non-Admin device approval.
 */
export function isAdminDeviceApprovalExempt(role?: CanonicalRole | string | null): boolean {
  return normalizeRole(role) === "Admin";
}

export interface TrustedDeviceAllowedResult {
  allowed: true;
  deviceId: string | null;
  setNewDeviceCookie: boolean;
  deviceToken: string;
  cookieName: string;
  rememberDevice: boolean;
  maxAgeSeconds: number | null;
}

export type TrustedDeviceEvaluationResult =
  | TrustedDeviceAllowedResult
  | { allowed: false; response: NextResponse };

export function applyDeviceCookie(
  res: NextResponse,
  dev: Pick<TrustedDeviceAllowedResult, "setNewDeviceCookie" | "deviceToken" | "cookieName" | "rememberDevice" | "maxAgeSeconds"> | null | undefined
): void {
  if (!dev || !dev.setNewDeviceCookie || !dev.deviceToken || !dev.cookieName) return;
  res.cookies.set(dev.cookieName, dev.deviceToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "strict",
    path: "/",
    ...(dev.rememberDevice && dev.maxAgeSeconds && dev.maxAgeSeconds > 0
      ? { maxAge: dev.maxAgeSeconds }
      : {}),
  });
}

function resolveEffectiveExpiryMs(dev: {
  expires_at?: string | Date | null;
  approved_at?: string | Date | null;
  first_login_at?: string | Date | null;
}): number | null {
  if (dev.expires_at) {
    const t = new Date(dev.expires_at).getTime();
    if (Number.isFinite(t)) return t;
  }
  const anchor = dev.approved_at || dev.first_login_at;
  if (anchor) {
    const t = new Date(anchor).getTime();
    if (Number.isFinite(t)) return t + NINETY_DAYS_MS;
  }
  return null;
}

export async function evaluateTrustedDevice(params: {
  req: NextRequest;
  userId: string;
  userEmail: string;
  role: CanonicalRole | string;
  roleSlug?: string | null;
  permissions?: string[] | null;
  rolePermissions?: string[] | null;
  ip: string;
  ua: string;
  rememberDevice?: boolean;
}): Promise<TrustedDeviceEvaluationResult> {
  const rememberDevice = params.rememberDevice !== false;
  const cookieName = getDeviceCookieName(params.userId);

  if (!ENABLE_DEVICE_APPROVAL) {
    return {
      allowed: true,
      deviceId: null,
      setNewDeviceCookie: false,
      deviceToken: "",
      cookieName,
      rememberDevice,
      maxAgeSeconds: null,
    };
  }

  const canonicalRole = normalizeRole(params.role);
  const mobileMeta = extractMobileClientMeta(params.req);
  const isNativeMobile = mobileMeta.platform === "android" || mobileMeta.platform === "ios";
  if (isNativeMobile) {
    const policyCheck = await validateClientPolicyBeforeAuth(mobileMeta).catch(() => ({ allowed: true } as any));
    if (policyCheck && !policyCheck.allowed) {
      return {
        allowed: false,
        response: NextResponse.json(
          { error: policyCheck.error, code: policyCheck.code },
          { status: policyCheck.status || 403 }
        ),
      };
    }
  }

  const parsedUa = parseDeviceSummary(params.ua);
  const browser = isNativeMobile ? `AVEN360 ${mobileMeta.platform === "android" ? "Android" : "iOS"} App` : parsedUa.browser;
  const os = isNativeMobile
    ? `${mobileMeta.platform === "android" ? "Android" : "iOS"} ${mobileMeta.osVersion || ""}`.trim()
    : parsedUa.os;
  const deviceName =
    isNativeMobile && (mobileMeta.deviceManufacturer || mobileMeta.deviceModel)
      ? `${mobileMeta.deviceManufacturer} ${mobileMeta.deviceModel}`.trim()
      : parsedUa.deviceName;

  const nativeTokenHeader = (params.req.headers.get("x-aven-device-token") || "").trim();
  const scopedToken = params.req.cookies.get(cookieName)?.value || "";
  const legacyToken = params.req.cookies.get("aven_device")?.value || "";

  async function findDeviceRow(rawToken: string) {
    if (!rawToken) return null;
    const dRes = await query(
      `SELECT id, approval_status, approved_at, first_login_at, expires_at
       FROM trusted_devices
       WHERE device_token_hash = $1 AND user_id = $2
       LIMIT 1`,
      [hashToken(rawToken), params.userId]
    );
    return dRes?.rows[0] || null;
  }

  let matchedToken = "";
  let matchedSource: "scoped" | "legacy" | "header" | null = null;
  let dev = nativeTokenHeader ? await findDeviceRow(nativeTokenHeader) : null;
  if (dev) {
    matchedToken = nativeTokenHeader;
    matchedSource = "header";
  } else {
    dev = await findDeviceRow(scopedToken);
    if (dev) {
      matchedToken = scopedToken;
      matchedSource = "scoped";
    } else if (legacyToken) {
      dev = await findDeviceRow(legacyToken);
      if (dev) {
        matchedToken = legacyToken;
        matchedSource = "legacy";
      }
    }
  }

  // Deduplicate repeated logins from the exact same installation/install_id without merging separate devices
  if (!dev && mobileMeta.installId) {
    const instRes = await query(
      `SELECT id, approval_status, approved_at, first_login_at, expires_at
       FROM trusted_devices
       WHERE user_id = $1
         AND install_id = $2
         AND platform = $3
         AND approval_status IN ('Approved', 'Pending Approval', 'Suspended')
       ORDER BY first_login_at DESC
       LIMIT 1`,
      [params.userId, mobileMeta.installId, mobileMeta.platform]
    ).catch(() => null);
    if (instRes?.rows?.[0] && (isNativeMobile || instRes.rows[0].approval_status === "Pending Approval")) {
      dev = instRes.rows[0];
    }
  }

  if (dev) {
    if (["Blocked", "Rejected", "Revoked", "Deactivated"].includes(dev.approval_status)) {
      return {
        allowed: false,
        response: NextResponse.json(
          { error: "This device has been deactivated or revoked by the Administrator.", code: "DEVICE_BLOCKED" },
          { status: 403 }
        ),
      };
    }

    if (dev.approval_status === "Suspended") {
      return {
        allowed: false,
        response: NextResponse.json(
          { error: "This device is currently suspended by the Administrator.", code: "DEVICE_SUSPENDED" },
          { status: 403 }
        ),
      };
    }

    if (dev.approval_status === "Expired") {
      return {
        allowed: false,
        response: NextResponse.json(
          {
            error: "Your trusted device period has expired. Please sign in again to request Administrator approval.",
            code: "DEVICE_EXPIRED",
          },
          { status: 403 }
        ),
      };
    }

    const expiryMs = resolveEffectiveExpiryMs(dev);
    const isExpired = expiryMs !== null && expiryMs <= Date.now();

    if (dev.approval_status === "Pending Approval") {
      if (!isExpired) {
        const pendingRes = NextResponse.json(
          { error: DEVICE_PENDING_APPROVAL_MESSAGE, code: "DEVICE_PENDING_APPROVAL" },
          { status: 403 }
        );
        // Mirror legacy pending token into user-scoped cookie so switching users does not drop it
        if (matchedSource === "legacy") {
          applyDeviceCookie(pendingRes, {
            setNewDeviceCookie: true,
            deviceToken: matchedToken,
            cookieName,
            rememberDevice,
            maxAgeSeconds: rememberDevice
              ? Math.max(60, Math.floor(((expiryMs || Date.now() + NINETY_DAYS_MS) - Date.now()) / 1000))
              : null,
          });
        }
        return { allowed: false, response: pendingRes };
      }
      await query(`UPDATE trusted_devices SET approval_status = 'Expired' WHERE id = $1`, [dev.id]).catch(() => {});
    } else if (isExpired) {
      await query(`UPDATE trusted_devices SET approval_status = 'Expired' WHERE id = $1`, [dev.id]).catch(() => {});
      await revokeDeviceSessions(dev.id);
    } else {
      // Valid, Approved, non-expired trusted device
      const now = Date.now();
      let nextMaxAgeSeconds: number | null =
        expiryMs !== null ? Math.max(60, Math.floor((expiryMs - now) / 1000)) : NINETY_DAYS_SECONDS;
      let shouldSetCookie = matchedSource === "legacy";

      if (!rememberDevice) {
        // Explicit "Remember this device" unchecked: cap DB expiry and downgrade cookie to session-only
        const shortExpiryIso = new Date(
          Math.min(expiryMs || now + UNREMEMBERED_HOURS_MS, now + UNREMEMBERED_HOURS_MS)
        ).toISOString();
        await query(
          `UPDATE trusted_devices SET last_activity_at = CURRENT_TIMESTAMP, ip_approx = $1, expires_at = $2 WHERE id = $3`,
          [params.ip, shortExpiryIso, dev.id]
        ).catch(() => {});
        nextMaxAgeSeconds = null;
        shouldSetCookie = true;
      } else {
        // Preserve fixed expiry window (do not extend trust indefinitely on each login)
        void query(
          `UPDATE trusted_devices SET last_activity_at = CURRENT_TIMESTAMP, ip_approx = $1 WHERE id = $2`,
          [params.ip, dev.id]
        ).catch(() => {});
      }

      return {
        allowed: true,
        deviceId: dev.id,
        setNewDeviceCookie: shouldSetCookie,
        deviceToken: matchedToken,
        cookieName,
        rememberDevice,
        maxAgeSeconds: nextMaxAgeSeconds,
      };
    }
  }

  // Genuine new device (or rotated after expired device)
  // Enforce admin-configurable max_devices_per_user policy (never blocks existing already-registered devices)
  try {
    const policy = await getMobileSecurityPolicy();
    if (policy.max_devices_per_user && policy.max_devices_per_user > 0) {
      const cntRes = await query(
        `SELECT COUNT(*)::int AS cnt
         FROM trusted_devices
         WHERE user_id = $1
           AND approval_status IN ('Approved', 'Pending Approval', 'Suspended')
           AND (expires_at IS NULL OR expires_at > NOW())`,
        [params.userId]
      ).catch(() => null);
      const activeCount = Number(cntRes?.rows?.[0]?.cnt || 0);
      if (activeCount >= policy.max_devices_per_user) {
        await createSecurityAlert({
          severity: "warning",
          category: "device_limit_exceeded",
          title: "Maximum Authorized Devices Reached",
          message: `${params.userEmail} exceeded device limit (${activeCount}/${policy.max_devices_per_user}) from ${deviceName}.`,
          actorEmail: params.userEmail,
        });
        return {
          allowed: false,
          response: NextResponse.json(
            {
              error: `Device limit reached (${policy.max_devices_per_user}). Ask your Administrator to deactivate an older device or raise your limit in aSettings -> Mobile App & Device Management.`,
              code: "DEVICE_LIMIT_EXCEEDED",
            },
            { status: 403 }
          ),
        };
      }
    }
  } catch {}

  const newDeviceToken = crypto.randomBytes(32).toString("hex");
  const newDeviceId = "dev_" + crypto.randomBytes(8).toString("hex");
  // Native mobile installs follow two-layer Admin device approval unless explicitly exempted for testing;
  // desktop/web browser Admin logins preserve existing exempt behavior.
  const isExemptAdmin = isNativeMobile ? false : isAdminDeviceApprovalExempt(canonicalRole);
  const devApproval = isExemptAdmin ? "Approved" : "Pending Approval";
  const expiresAtIso = new Date(
    Date.now() + (rememberDevice ? NINETY_DAYS_MS : UNREMEMBERED_HOURS_MS)
  ).toISOString();
  const maxAgeSeconds = rememberDevice ? NINETY_DAYS_SECONDS : null;

  await query(
    `INSERT INTO trusted_devices (
       id, user_id, device_token_hash, device_name, browser, os, ip_approx,
       approval_status, approved_by, approved_at, expires_at,
       platform, device_model, device_manufacturer, os_version, app_version,
       build_number, install_id, attestation_type, risk_flags
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${devApproval === "Approved" ? "CURRENT_TIMESTAMP" : "NULL"}, $10,
             $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb)`,
    [
      newDeviceId,
      params.userId,
      hashToken(newDeviceToken),
      deviceName,
      browser,
      os,
      params.ip,
      devApproval,
      devApproval === "Approved" ? params.userEmail : null,
      expiresAtIso,
      mobileMeta.platform,
      mobileMeta.deviceModel,
      mobileMeta.deviceManufacturer,
      mobileMeta.osVersion,
      mobileMeta.appVersion,
      mobileMeta.buildNumber,
      mobileMeta.installId,
      mobileMeta.attestationType,
      JSON.stringify(mobileMeta.riskFlags || {}),
    ]
  ).catch(async () => {
    // Fallback insert if migration 025 columns aren't present on an older test schema
    await query(
      `INSERT INTO trusted_devices (id, user_id, device_token_hash, device_name, browser, os, ip_approx, approval_status, approved_by, approved_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${devApproval === "Approved" ? "CURRENT_TIMESTAMP" : "NULL"}, $10)`,
      [
        newDeviceId,
        params.userId,
        hashToken(newDeviceToken),
        deviceName,
        browser,
        os,
        params.ip,
        devApproval,
        devApproval === "Approved" ? params.userEmail : null,
        expiresAtIso,
      ]
    );
  });

  if (devApproval === "Pending Approval") {
    await createSecurityAlert({
      severity: "warning",
      category: "device_approval",
      title: "New Device Pending Approval",
      message: `${params.userEmail} attempted sign-in from unrecognized device (${deviceName}, IP ${params.ip}).`,
      actorEmail: params.userEmail,
      targetRef: newDeviceId,
    });
    const pendingRes = NextResponse.json(
      {
        error: DEVICE_PENDING_APPROVAL_MESSAGE,
        code: "DEVICE_PENDING_APPROVAL",
      },
      { status: 403 }
    );
    applyDeviceCookie(pendingRes, {
      setNewDeviceCookie: true,
      deviceToken: newDeviceToken,
      cookieName,
      rememberDevice,
      maxAgeSeconds,
    });
    return { allowed: false, response: pendingRes };
  }

  return {
    allowed: true,
    deviceId: newDeviceId,
    setNewDeviceCookie: true,
    deviceToken: newDeviceToken,
    cookieName,
    rememberDevice,
    maxAgeSeconds,
  };
}
