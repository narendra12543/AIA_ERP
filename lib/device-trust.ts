import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, isProduction } from "./db";
import { createSecurityAlert, ENABLE_DEVICE_APPROVAL, hashToken, revokeDeviceSessions } from "./auth";
import { normalizeRole, type CanonicalRole } from "./permissions";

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
  const { browser, os, deviceName } = parseDeviceSummary(params.ua);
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
  let matchedSource: "scoped" | "legacy" | null = null;
  let dev = await findDeviceRow(scopedToken);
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

  if (dev) {
    if (["Blocked", "Rejected", "Revoked"].includes(dev.approval_status)) {
      return {
        allowed: false,
        response: NextResponse.json(
          { error: "This device has been revoked or blocked by the Administrator.", code: "DEVICE_BLOCKED" },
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
  const newDeviceToken = crypto.randomBytes(32).toString("hex");
  const newDeviceId = "dev_" + crypto.randomBytes(8).toString("hex");
  const isExemptAdmin = isAdminDeviceApprovalExempt(canonicalRole);
  const devApproval = isExemptAdmin ? "Approved" : "Pending Approval";
  const expiresAtIso = new Date(
    Date.now() + (rememberDevice ? NINETY_DAYS_MS : UNREMEMBERED_HOURS_MS)
  ).toISOString();
  const maxAgeSeconds = rememberDevice ? NINETY_DAYS_SECONDS : null;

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
