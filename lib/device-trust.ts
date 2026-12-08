import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query, isProduction } from "./db";
import { createSecurityAlert, ENABLE_DEVICE_APPROVAL, hashToken } from "./auth";
import { normalizeRole, type CanonicalRole } from "./permissions";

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

export async function evaluateTrustedDevice(params: {
  req: NextRequest;
  userId: string;
  userEmail: string;
  role: CanonicalRole | string;
  ip: string;
  ua: string;
}): Promise<
  | { allowed: true; deviceId: string | null; setNewDeviceCookie: boolean; deviceToken: string }
  | { allowed: false; response: NextResponse }
> {
  if (!ENABLE_DEVICE_APPROVAL) {
    return { allowed: true, deviceId: null, setNewDeviceCookie: false, deviceToken: "" };
  }

  const canonicalRole = normalizeRole(params.role);
  const { browser, os, deviceName } = parseDeviceSummary(params.ua);
  let deviceToken = params.req.cookies.get("aven_device")?.value || "";
  let deviceId: string | null = null;
  let setNewDeviceCookie = false;

  if (deviceToken) {
    const dRes = await query(
      `SELECT id, approval_status FROM trusted_devices WHERE device_token_hash = $1 AND user_id = $2`,
      [hashToken(deviceToken), params.userId]
    );
    const dev = dRes?.rows[0];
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
      if (dev.approval_status === "Pending Approval") {
        return {
          allowed: false,
          response: NextResponse.json(
            { error: "New device pending Admin approval. Please contact your Administrator.", code: "DEVICE_PENDING_APPROVAL" },
            { status: 403 }
          ),
        };
      }
      deviceId = dev.id;
      void query(
        `UPDATE trusted_devices SET last_activity_at = CURRENT_TIMESTAMP, ip_approx = $1 WHERE id = $2`,
        [params.ip, dev.id]
      ).catch(() => {});
      return { allowed: true, deviceId, setNewDeviceCookie: false, deviceToken };
    }
    deviceToken = "";
  }

  deviceToken = crypto.randomBytes(32).toString("hex");
  deviceId = "dev_" + crypto.randomBytes(8).toString("hex");
  const devApproval = canonicalRole === "Admin" ? "Approved" : "Pending Approval";
  await query(
    `INSERT INTO trusted_devices (id, user_id, device_token_hash, device_name, browser, os, ip_approx, approval_status, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${devApproval === "Approved" ? "CURRENT_TIMESTAMP" : "NULL"})`,
    [
      deviceId,
      params.userId,
      hashToken(deviceToken),
      deviceName,
      browser,
      os,
      params.ip,
      devApproval,
      devApproval === "Approved" ? params.userEmail : null,
    ]
  );
  setNewDeviceCookie = true;

  if (devApproval === "Pending Approval") {
    await createSecurityAlert({
      severity: "warning",
      category: "device_approval",
      title: "New Device Pending Approval",
      message: `${params.userEmail} attempted sign-in from unrecognized device (${deviceName}, IP ${params.ip}).`,
      actorEmail: params.userEmail,
      targetRef: deviceId,
    });
    const pendingRes = NextResponse.json(
      {
        error: "Unrecognized device detected. Admin device approval is required before accessing the ERP.",
        code: "DEVICE_PENDING_APPROVAL",
      },
      { status: 403 }
    );
    pendingRes.cookies.set("aven_device", deviceToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 90,
    });
    return { allowed: false, response: pendingRes };
  }

  return { allowed: true, deviceId, setNewDeviceCookie, deviceToken };
}
