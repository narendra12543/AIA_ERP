import crypto from "crypto";
import { query } from "./db";
import { createSecurityAlert } from "./auth";
import { createCentralNotification } from "./notifications";
import { writeSettingJson } from "./settings-store";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import type { SessionData } from "./auth";

export type DataClassification = "Public" | "Internal" | "Confidential" | "Restricted";

export interface DlpPolicyConfig {
  defaultReportClassification: DataClassification;
  requireApprovalForRestrictedExternalShare: boolean;
  requireApprovalForConfidentialExternalShare: boolean;
  watermarkInternalReports: boolean;
  bulkExportAnomalyThreshold10m: number;
  repeatedDeniedThreshold10m: number;
  defaultShareExpiryHours: number;
  maxShareExpiryHours: number;
  updatedAt?: string;
}

export const DEFAULT_DLP_POLICY: DlpPolicyConfig = {
  defaultReportClassification: "Confidential",
  requireApprovalForRestrictedExternalShare: true,
  requireApprovalForConfidentialExternalShare: true,
  watermarkInternalReports: true,
  bulkExportAnomalyThreshold10m: 8,
  repeatedDeniedThreshold10m: 5,
  defaultShareExpiryHours: 24,
  maxShareExpiryHours: 168,
};

export async function getDlpPolicy(): Promise<DlpPolicyConfig> {
  try {
    const res = await query(`SELECT value FROM system_settings WHERE key = 'enterprise_dlp_policy' LIMIT 1`, []);
    const raw = res?.rows[0]?.value;
    if (!raw) return DEFAULT_DLP_POLICY;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_DLP_POLICY, ...parsed };
  } catch {
    return DEFAULT_DLP_POLICY;
  }
}

export async function saveDlpPolicy(
  patch: Partial<DlpPolicyConfig>,
  updatedBy: string
): Promise<DlpPolicyConfig> {
  const cur = await getDlpPolicy();
  const next: DlpPolicyConfig = {
    ...cur,
    ...(patch.defaultReportClassification && ["Public", "Internal", "Confidential", "Restricted"].includes(patch.defaultReportClassification)
      ? { defaultReportClassification: patch.defaultReportClassification }
      : {}),
    ...(typeof patch.requireApprovalForRestrictedExternalShare === "boolean"
      ? { requireApprovalForRestrictedExternalShare: patch.requireApprovalForRestrictedExternalShare }
      : {}),
    ...(typeof patch.requireApprovalForConfidentialExternalShare === "boolean"
      ? { requireApprovalForConfidentialExternalShare: patch.requireApprovalForConfidentialExternalShare }
      : {}),
    ...(typeof patch.watermarkInternalReports === "boolean"
      ? { watermarkInternalReports: patch.watermarkInternalReports }
      : {}),
    ...(typeof patch.bulkExportAnomalyThreshold10m === "number"
      ? { bulkExportAnomalyThreshold10m: Math.min(100, Math.max(2, Math.round(patch.bulkExportAnomalyThreshold10m))) }
      : {}),
    ...(typeof patch.repeatedDeniedThreshold10m === "number"
      ? { repeatedDeniedThreshold10m: Math.min(100, Math.max(2, Math.round(patch.repeatedDeniedThreshold10m))) }
      : {}),
    ...(typeof patch.defaultShareExpiryHours === "number"
      ? { defaultShareExpiryHours: Math.min(168, Math.max(1, Math.round(patch.defaultShareExpiryHours))) }
      : {}),
    ...(typeof patch.maxShareExpiryHours === "number"
      ? { maxShareExpiryHours: Math.min(720, Math.max(1, Math.round(patch.maxShareExpiryHours))) }
      : {}),
    updatedAt: new Date().toISOString(),
  };
  await writeSettingJson("enterprise_dlp_policy", next, updatedBy);
  return next;
}

export function hashShareToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function evaluateShareGovernance(
  user: SessionData,
  classification: DataClassification,
  isExternalRecipient: boolean,
  policy: DlpPolicyConfig
): { allowed: boolean; requiresApproval: boolean; reason?: string } {
  if (!hasPermission(user, "reports.share") && !hasPermission(user, "reports.export")) {
    return { allowed: false, requiresApproval: false, reason: "Missing reports.share or reports.export permission." };
  }
  const isAdmin = isCanonicalAdminSubject(user);
  if (classification === "Restricted" && !isAdmin && isExternalRecipient) {
    return {
      allowed: true,
      requiresApproval: policy.requireApprovalForRestrictedExternalShare,
    };
  }
  if (classification === "Confidential" && !isAdmin && isExternalRecipient) {
    return {
      allowed: true,
      requiresApproval: policy.requireApprovalForConfidentialExternalShare,
    };
  }
  return { allowed: true, requiresApproval: false };
}

/**
 * Redact confidential internal margins/costs/credentials when the requester does not hold Admin
 * or explicit financial margin viewing authorization.
 */
export function redactSensitiveApiFields<T extends Record<string, any>>(
  row: T,
  user: SessionData
): T {
  const canSeeMargins =
    (isCanonicalAdminSubject(user) || hasPermission(user, "reports.confidential")) &&
    !user.confidentialFields?.hide_profit_margins &&
    !user.confidentialFields?.hide_manufacturing_cost;
  if (canSeeMargins || !row || typeof row !== "object") return row;

  const copy: any = { ...row };
  const secretKeys = [
    "internal_cost",
    "purchase_cost",
    "unit_cost",
    "cost_price",
    "profit_margin",
    "margin_percent",
    "api_key",
    "apiKeyEnc",
    "mfa_secret_enc",
    "oauth_token",
    "refresh_token",
  ];
  for (const k of secretKeys) {
    if (k in copy) {
      copy[k] = "[REDACTED]";
    }
  }
  return copy as T;
}

/**
 * Inspect sliding-window audit activity and create Security Alerts when export spikes
 * or repeated unauthorized denials cross policy thresholds.
 */
export async function checkDlpAnomalyAndAlert(params: {
  userId: string;
  email: string;
  workspaceId: string;
  actionType: "export" | "denied" | "external_share";
  detailRef?: string;
}): Promise<void> {
  try {
    const policy = await getDlpPolicy();
    if (params.actionType === "export") {
      const r = await query(
        `SELECT COUNT(*)::int AS cnt FROM audit_logs
         WHERE user_id = $1 AND action IN ('REPORT_EXPORTED', 'PDF_EXPORTED', 'DLP_SHARE_LINK_ACCESSED')
           AND created_at >= NOW() - INTERVAL '10 minutes'`,
        [params.userId]
      );
      const cnt = Number(r?.rows[0]?.cnt || 0);
      if (cnt >= policy.bulkExportAnomalyThreshold10m) {
        await createSecurityAlert({
          severity: "critical",
          category: "dlp_anomaly",
          title: "Unusual Bulk Export / Download Volume Detected",
          message: `${params.email} performed ${cnt} exports/downloads within 10 minutes.`,
          actorEmail: params.email,
          targetRef: params.detailRef || "bulk_export",
        });
        await createCentralNotification({
          workspaceId: params.workspaceId,
          targetRole: "ADMIN",
          title: "DLP Alert: Unusual Export Spike",
          message: `${params.email} triggered ${cnt} exports in 10 minutes.`,
          module: "dlp",
          category: "security",
          isSecurityCritical: true,
          linkView: "settings",
        });
      }
    } else if (params.actionType === "denied") {
      const r = await query(
        `SELECT COUNT(*)::int AS cnt FROM audit_logs
         WHERE user_id = $1 AND outcome = 'FAILURE' AND created_at >= NOW() - INTERVAL '10 minutes'`,
        [params.userId]
      );
      const cnt = Number(r?.rows[0]?.cnt || 0);
      if (cnt >= policy.repeatedDeniedThreshold10m) {
        await createSecurityAlert({
          severity: "warning",
          category: "dlp_anomaly",
          title: "Repeated Unauthorized Access Attempts",
          message: `${params.email} triggered ${cnt} denied actions within 10 minutes.`,
          actorEmail: params.email,
          targetRef: params.detailRef || "denied_spike",
        });
      }
    }
  } catch {
    // Non-fatal anomaly telemetry
  }
}
