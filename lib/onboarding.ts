import crypto from "crypto";
import { query } from "./db";
import { hashToken } from "./auth";
import { getCanonicalAppOrigin, resolveTrustedRequestOrigin } from "./app-origin";

export const ONBOARDING_TOKEN_TTL_HOURS = 24;
export const INVITE_RESEND_COOLDOWN_SECONDS = 30;

export interface OnboardingStepProgress {
  userId: string;
  email: string;
  name: string;
  role: string;
  roleName: string | null;
  departmentName: string | null;
  designationName: string | null;
  employeeId: string | null;
  status: string;
  approvalStatus: string;
  onboardingRequired: boolean;
  onboardingStatus: string;
  passwordConfigured: boolean;
  mfaConfigured: boolean;
  primaryPasskeyRegistered: boolean;
  primaryPasskeyVerified: boolean;
  backupPasskeyRegistered: boolean;
  backupPasskeyVerified: boolean;
  recoveryCodesConfigured: boolean;
  recoveryCodesRemaining: number;
  recoveryCodesAcknowledged: boolean;
  passkeyFirstEnabled: boolean;
  devicePendingApproval: boolean;
  onboardingCompleted: boolean;
  onboardingStartedAt: string | null;
  onboardingCompletedAt: string | null;
  passwordSetAt: string | null;
  recoveryAckedAt: string | null;
  nextStep: 1 | 2 | 3 | 4 | 5 | 6 | "done";
  completedCount: number;
  effectiveBadge: string;
  latestInvitation: {
    id: string;
    status: string;
    expiresAt: string;
    consumedAt: string | null;
    revokedAt: string | null;
    deliveryStatus: string;
    deliveryAttempts: number;
    senderMailboxId: string | null;
    senderEmail: string | null;
    lastSentAt: string | null;
    lastDeliveryError: string | null;
    createdAt: string;
  } | null;
}

export function generateActivationToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export function buildActivationUrl(rawToken: string, requestOrigin?: string | null): string {
  // Always use the pinned canonical origin in production / Vercel prod.
  // Allow trusted local origin strictly when not deployed on Vercel production.
  const baseOrigin =
    process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production"
      ? getCanonicalAppOrigin()
      : resolveTrustedRequestOrigin(requestOrigin);
  return `${baseOrigin}/activate?token=${encodeURIComponent(rawToken)}`;
}

export function buildRedactedActivationUrl(requestOrigin?: string | null): string {
  const baseOrigin =
    process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production"
      ? getCanonicalAppOrigin()
      : resolveTrustedRequestOrigin(requestOrigin);
  return `${baseOrigin}/activate?token=[ONE_TIME_ACTIVATION_TOKEN]`;
}

export function resolveOnboardingNextStep(flags: {
  passwordConfigured: boolean;
  mfaConfigured: boolean;
  primaryPasskeyVerified: boolean;
  backupPasskeyVerified: boolean;
  recoveryCodesAcknowledged: boolean;
  passkeyFirstEnabled: boolean;
  onboardingRequired: boolean;
}): 1 | 2 | 3 | 4 | 5 | 6 | "done" {
  if (!flags.passwordConfigured) return 1;
  if (!flags.mfaConfigured) return 2;
  if (!flags.primaryPasskeyVerified) return 3;
  if (!flags.backupPasskeyVerified) return 4;
  if (!flags.recoveryCodesAcknowledged) return 5;
  if (!flags.passkeyFirstEnabled || flags.onboardingRequired) return 6;
  return "done";
}

export function deriveOnboardingBadge(input: {
  onboardingRequired: boolean;
  onboardingStatus: string;
  onboardingCompleted: boolean;
  passwordConfigured: boolean;
  mfaConfigured: boolean;
  primaryPasskeyVerified: boolean;
  backupPasskeyVerified: boolean;
  recoveryCodesAcknowledged: boolean;
  passkeyFirstEnabled: boolean;
  devicePendingApproval: boolean;
  status: string;
  approvalStatus: string;
  latestInvitation: {
    status: string;
    expiresAt: string;
    deliveryStatus: string;
  } | null;
}): string {
  if (input.onboardingCompleted && !input.onboardingRequired) {
    if (input.devicePendingApproval || input.approvalStatus === "Pending Approval") {
      return "Device Approval Pending";
    }
    if (input.status === "active" && input.approvalStatus === "Approved") {
      return "Account Active";
    }
    return "Onboarding Completed";
  }

  if (!input.onboardingRequired && input.onboardingStatus === "Legacy_Exempt") {
    return "Legacy Exempt";
  }

  if (!input.onboardingRequired && input.onboardingStatus === "Completed") {
    return input.status === "active" ? "Account Active" : "Onboarding Completed";
  }

  // User has onboarding_required = true
  if (input.devicePendingApproval) return "Device Approval Pending";
  if (input.recoveryCodesAcknowledged) return "Recovery Codes Acknowledged";
  if (input.backupPasskeyVerified) return "Backup Passkey Verified";
  if (input.primaryPasskeyVerified) return "Primary Passkey Verified";
  if (input.mfaConfigured) return "Authenticator Configured";
  if (input.passwordConfigured) return "Password Configured";

  if (input.latestInvitation) {
    if (input.latestInvitation.status === "revoked") return "Invitation Revoked";
    if (
      input.latestInvitation.status === "expired" ||
      (input.latestInvitation.status === "pending" &&
        new Date(input.latestInvitation.expiresAt).getTime() <= Date.now())
    ) {
      return "Invitation Expired";
    }
    if (input.latestInvitation.deliveryStatus === "failed") return "Invitation Delivery Failed";
    if (input.latestInvitation.deliveryStatus === "sent") return "Invitation Sent";
  }

  return "Invitation Pending";
}

export async function getOnboardingProgress(userId: string): Promise<OnboardingStepProgress | null> {
  const [uRes, pkRes, invRes] = await Promise.all([
    query(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.approval_status,
              u.must_change_password, u.password_changed_at,
              u.mfa_enabled, u.mfa_recovery_hashes, u.passkey_first_enabled,
              COALESCE(u.onboarding_required, false) AS onboarding_required,
              COALESCE(u.onboarding_status, 'Legacy_Exempt') AS onboarding_status,
              u.onboarding_started_at, u.onboarding_completed_at,
              u.onboarding_password_set_at, u.onboarding_recovery_acked_at,
              COALESCE(u.onboarding_device_pending, false) AS onboarding_device_pending,
              r.name AS role_name,
              d.name AS department_name,
              ds.name AS designation_name,
              ep.employee_id AS employee_id
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN designations ds ON ds.id = u.designation_id
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id
       WHERE u.id = $1
       LIMIT 1`,
      [userId]
    ),
    query(
      `SELECT id, credential_id, is_primary, is_backup, verified_at, revoked_at
       FROM user_passkeys
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, status, expires_at, consumed_at, revoked_at, delivery_status,
              delivery_attempts, sender_mailbox_id, sender_email, last_sent_at,
              last_delivery_error, created_at
       FROM user_invitations
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    ).catch(() => ({ rows: [] })),
  ]);

  const u = uRes?.rows[0];
  if (!u) return null;

  const activePasskeys = pkRes?.rows || [];
  const primaryVerifiedCred = activePasskeys.find((c: any) => c.is_primary && c.verified_at);
  const backupVerifiedCred = activePasskeys.find(
    (c: any) =>
      c.is_backup &&
      c.verified_at &&
      (!primaryVerifiedCred || String(c.credential_id) !== String(primaryVerifiedCred.credential_id))
  );

  const recoveryHashes = Array.isArray(u.mfa_recovery_hashes) ? u.mfa_recovery_hashes : [];
  const passwordConfigured =
    !u.must_change_password &&
    Boolean(u.onboarding_password_set_at || u.password_changed_at);
  const mfaConfigured = Boolean(u.mfa_enabled);
  const primaryPasskeyRegistered = activePasskeys.some((c: any) => c.is_primary);
  const primaryPasskeyVerified = Boolean(primaryVerifiedCred);
  const backupPasskeyRegistered = activePasskeys.some((c: any) => c.is_backup);
  const backupPasskeyVerified = Boolean(backupVerifiedCred);
  const recoveryCodesConfigured = recoveryHashes.length > 0;
  const recoveryCodesAcknowledged = Boolean(u.onboarding_recovery_acked_at);
  const passkeyFirstEnabled = Boolean(u.passkey_first_enabled);
  const onboardingRequired = Boolean(u.onboarding_required);
  const onboardingCompleted = !onboardingRequired && Boolean(u.onboarding_completed_at);

  const invRow = invRes?.rows[0] || null;
  const latestInvitation = invRow
    ? {
        id: String(invRow.id),
        status:
          invRow.status === "pending" && new Date(invRow.expires_at).getTime() <= Date.now()
            ? "expired"
            : String(invRow.status),
        expiresAt: new Date(invRow.expires_at).toISOString(),
        consumedAt: invRow.consumed_at ? new Date(invRow.consumed_at).toISOString() : null,
        revokedAt: invRow.revoked_at ? new Date(invRow.revoked_at).toISOString() : null,
        deliveryStatus: String(invRow.delivery_status || "pending"),
        deliveryAttempts: Number(invRow.delivery_attempts || 0),
        senderMailboxId: invRow.sender_mailbox_id || null,
        senderEmail: invRow.sender_email || null,
        lastSentAt: invRow.last_sent_at ? new Date(invRow.last_sent_at).toISOString() : null,
        lastDeliveryError: invRow.last_delivery_error || null,
        createdAt: new Date(invRow.created_at).toISOString(),
      }
    : null;

  const nextStep = resolveOnboardingNextStep({
    passwordConfigured,
    mfaConfigured,
    primaryPasskeyVerified,
    backupPasskeyVerified,
    recoveryCodesAcknowledged,
    passkeyFirstEnabled,
    onboardingRequired,
  });

  const completedFlags = [
    passwordConfigured,
    mfaConfigured,
    primaryPasskeyVerified,
    backupPasskeyVerified,
    recoveryCodesAcknowledged,
    passkeyFirstEnabled && onboardingCompleted,
  ];
  const completedCount = completedFlags.filter(Boolean).length;

  const effectiveBadge = deriveOnboardingBadge({
    onboardingRequired,
    onboardingStatus: String(u.onboarding_status || "Legacy_Exempt"),
    onboardingCompleted,
    passwordConfigured,
    mfaConfigured,
    primaryPasskeyVerified,
    backupPasskeyVerified,
    recoveryCodesAcknowledged,
    passkeyFirstEnabled,
    devicePendingApproval: Boolean(u.onboarding_device_pending),
    status: String(u.status || "inactive"),
    approvalStatus: String(u.approval_status || "Pending Approval"),
    latestInvitation,
  });

  return {
    userId: String(u.id),
    email: String(u.email),
    name: String(u.name),
    role: String(u.role),
    roleName: u.role_name || null,
    departmentName: u.department_name || null,
    designationName: u.designation_name || null,
    employeeId: u.employee_id || null,
    status: String(u.status || "inactive"),
    approvalStatus: String(u.approval_status || "Pending Approval"),
    onboardingRequired,
    onboardingStatus: String(u.onboarding_status || "Legacy_Exempt"),
    passwordConfigured,
    mfaConfigured,
    primaryPasskeyRegistered,
    primaryPasskeyVerified,
    backupPasskeyRegistered,
    backupPasskeyVerified,
    recoveryCodesConfigured,
    recoveryCodesRemaining: recoveryHashes.length,
    recoveryCodesAcknowledged,
    passkeyFirstEnabled,
    devicePendingApproval: Boolean(u.onboarding_device_pending),
    onboardingCompleted,
    onboardingStartedAt: u.onboarding_started_at ? new Date(u.onboarding_started_at).toISOString() : null,
    onboardingCompletedAt: u.onboarding_completed_at ? new Date(u.onboarding_completed_at).toISOString() : null,
    passwordSetAt: u.onboarding_password_set_at ? new Date(u.onboarding_password_set_at).toISOString() : null,
    recoveryAckedAt: u.onboarding_recovery_acked_at ? new Date(u.onboarding_recovery_acked_at).toISOString() : null,
    nextStep,
    completedCount,
    effectiveBadge,
    latestInvitation,
  };
}
