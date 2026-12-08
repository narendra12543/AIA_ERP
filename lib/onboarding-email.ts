import { query } from "./db";
import { SessionData, logAudit } from "./auth";
import { authorizeMailboxAction } from "./mail-auth";
import { isZohoMockEnabled, zohoFetch } from "./zoho-mail";
import { isPreviewLiveMailBlocked } from "./app-origin";
import { ONBOARDING_TOKEN_TTL_HOURS } from "./onboarding";

export interface OnboardingEmailPayload {
  employeeName: string;
  employeeId?: string | null;
  workEmail: string;
  roleLabel: string;
  departmentLabel?: string | null;
  designationLabel?: string | null;
  erpUrl: string;
  activationUrl: string;
  expiresAtIso: string;
  senderEmail: string;
  adminName?: string | null;
  adminSupportEmail?: string | null;
}

function escHtml(val: string | null | undefined): string {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildEmployeeOnboardingEmailSubject(employeeName: string): string {
  return `Welcome to AVEN360 ERP — Complete Your Secure Account Activation (${employeeName})`;
}

export function buildEmployeeOnboardingEmailHtml(data: OnboardingEmailPayload): string {
  const expFormatted = new Date(data.expiresAtIso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const supportEmail = data.adminSupportEmail || data.senderEmail;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>AVEN360 ERP Account Activation</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#111111;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F4F4F5;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background-color:#FFFFFF;border:1px solid #E4E4E7;border-radius:14px;overflow:hidden;">
          <!-- Monochrome Header -->
          <tr>
            <td style="background-color:#09090B;padding:24px 28px;border-bottom:1px solid #27272A;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <div style="font-size:18px;font-weight:700;letter-spacing:0.12em;color:#FFFFFF;text-transform:uppercase;">AVEN360 ERP</div>
                    <div style="font-size:12px;color:#A1A1AA;margin-top:4px;">Aven Industrial Automation &bull; Enterprise Onboarding &amp; Identity Security</div>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:#18181B;border:1px solid #3F3F46;color:#E4E4E7;font-size:11px;font-weight:600;">SECURE INVITATION</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Greeting & Account Summary -->
          <tr>
            <td style="padding:26px 28px 12px 28px;">
              <h1 style="margin:0 0 10px 0;font-size:20px;font-weight:700;color:#09090B;">Welcome to AVEN360, ${escHtml(data.employeeName)}</h1>
              <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#3F3F46;">
                Your AVEN360 ERP corporate identity has been provisioned by <strong>${escHtml(data.adminName || "System Administrator")}</strong>.
                Before accessing ERP modules, you must activate your account and complete our mandatory 6-step security enrollment.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#FAFAFA;border:1px solid #E4E4E7;border-radius:10px;margin-bottom:20px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#71717A;margin-bottom:10px;">Your Account Details</div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="4" style="font-size:13px;color:#18181B;">
                      <tr><td style="width:155px;color:#71717A;">Employee Name</td><td style="font-weight:600;">${escHtml(data.employeeName)}</td></tr>
                      ${data.employeeId ? `<tr><td style="color:#71717A;">Employee ID</td><td style="font-weight:600;font-family:monospace;">${escHtml(data.employeeId)}</td></tr>` : ""}
                      <tr><td style="color:#71717A;">Work Login Email</td><td style="font-weight:600;">${escHtml(data.workEmail)}</td></tr>
                      <tr><td style="color:#71717A;">Assigned Role</td><td style="font-weight:600;">${escHtml(data.roleLabel)}</td></tr>
                      ${data.departmentLabel ? `<tr><td style="color:#71717A;">Department</td><td style="font-weight:600;">${escHtml(data.departmentLabel)}</td></tr>` : ""}
                      ${data.designationLabel ? `<tr><td style="color:#71717A;">Designation</td><td style="font-weight:600;">${escHtml(data.designationLabel)}</td></tr>` : ""}
                      <tr><td style="color:#71717A;">ERP Portal URL</td><td><a href="${escHtml(data.erpUrl)}" style="color:#09090B;font-weight:600;text-decoration:underline;">${escHtml(data.erpUrl)}</a></td></tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- CTA Button -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;">
                <tr>
                  <td align="center">
                    <a href="${escHtml(data.activationUrl)}" style="display:inline-block;padding:13px 28px;background-color:#09090B;color:#FFFFFF;font-size:14px;font-weight:600;text-decoration:none;border-radius:8px;letter-spacing:0.01em;">
                      Activate Account &amp; Set Password &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:8px 0 4px 0;font-size:12px;color:#52525B;text-align:center;">
                This private activation link expires on <strong>${escHtml(expFormatted)} IST</strong> (${ONBOARDING_TOKEN_TTL_HOURS} hours) and can only be used once.
              </p>
              <p style="margin:0 0 18px 0;font-size:11px;color:#71717A;word-break:break-all;text-align:center;">
                If the button does not open, copy this link into your browser:<br />
                <a href="${escHtml(data.activationUrl)}" style="color:#27272A;">${escHtml(data.activationUrl)}</a>
              </p>
            </td>
          </tr>

          <!-- Setup Manual -->
          <tr>
            <td style="padding:0 28px 20px 28px;">
              <div style="border:1px solid #E4E4E7;border-radius:10px;padding:18px;background-color:#FFFFFF;">
                <h2 style="margin:0 0 10px 0;font-size:14px;font-weight:700;color:#09090B;text-transform:uppercase;letter-spacing:0.04em;">
                  First-Login Security Setup Manual (6 Mandatory Steps)
                </h2>
                <ol style="margin:0;padding-left:18px;font-size:13px;line-height:1.65;color:#27272A;">
                  <li><strong>Create Personal Password:</strong> Open the activation link and set a strong personal password (min 12 characters). Do not reuse your email password.</li>
                  <li><strong>Authenticator App (TOTP 2FA):</strong> Install Google Authenticator / Microsoft Authenticator / Authy on your phone, scan the QR code, and enter the live 6-digit rotating code.</li>
                  <li><strong>Primary Passkey:</strong> Enroll biometrics / PIN passkey on your main work laptop or phone (Windows Hello, Face ID, Touch ID, or Chrome Google Password Manager) and confirm the test verification prompt.</li>
                  <li><strong>Backup Passkey:</strong> Enroll a second passkey on an independent device or provider (e.g., mobile phone passkey or second trusted workstation) so account access continues if your main device is lost or replaced.</li>
                  <li><strong>Emergency Recovery Codes:</strong> Copy or download your single-use 8-code recovery backup set and store it offline (never in public email or chat).</li>
                  <li><strong>Activate Passkey-First Login:</strong> Complete verification to unlock your AVEN360 workspace. For all future sign-ins, enter your work email on AVEN360 and sign in with your Passkey.</li>
                </ol>

                <!-- PIN Disambiguation Callout -->
                <div style="margin-top:14px;padding:12px 14px;background-color:#F4F4F5;border-left:3px solid #18181B;border-radius:6px;font-size:12px;line-height:1.55;color:#27272A;">
                  <strong style="display:block;margin-bottom:4px;color:#09090B;">Important: Understanding Security Prompts &amp; PINs</strong>
                  <ul style="margin:0;padding-left:16px;">
                    <li><strong>Google Password Manager PIN (6 digits):</strong> Your personal Google Account encryption PIN that syncs Chrome Passkeys across your signed-in Google devices.</li>
                    <li><strong>Windows Hello PIN / Biometrics:</strong> Your local laptop unlock PIN, fingerprint, or facial scan used to unlock hardware-bound Windows Passkeys.</li>
                    <li><strong>Google Authenticator 6-Digit Code:</strong> Rotating 30-second one-time TOTP code from your mobile Authenticator app — used for 2FA verification, not a device unlock PIN.</li>
                  </ul>
                </div>
              </div>
            </td>
          </tr>

          <!-- Support & Security Footer -->
          <tr>
            <td style="padding:16px 28px 24px 28px;background-color:#FAFAFA;border-top:1px solid #E4E4E7;font-size:12px;line-height:1.55;color:#52525B;">
              <div><strong>Need Assistance?</strong> Contact your AVEN360 Administrator at <a href="mailto:${escHtml(supportEmail)}" style="color:#09090B;font-weight:600;">${escHtml(supportEmail)}</a>.</div>
              <div style="margin-top:6px;color:#71717A;">
                Security Notice: AVEN360 Administrators will never ask for your personal password, PINs, authenticator codes, or recovery codes. If you did not expect this invitation, report it to ${escHtml(supportEmail)} immediately.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildEmployeeOnboardingEmailText(data: OnboardingEmailPayload): string {
  return [
    `Welcome to AVEN360 ERP, ${data.employeeName}`,
    "",
    `Your AVEN360 account has been created.`,
    `Work Email: ${data.workEmail}`,
    data.employeeId ? `Employee ID: ${data.employeeId}` : null,
    `Role: ${data.roleLabel}`,
    data.departmentLabel ? `Department: ${data.departmentLabel}` : null,
    `ERP Portal: ${data.erpUrl}`,
    "",
    `Activate your account and set your personal password (single-use link, valid ${ONBOARDING_TOKEN_TTL_HOURS}h):`,
    data.activationUrl,
    "",
    "Mandatory First-Login Security Setup (6 Steps):",
    "1. Create Personal Password (12+ characters)",
    "2. Enable 2FA Authenticator App (6-digit rotating TOTP code)",
    "3. Register & Verify Primary Passkey",
    "4. Register & Verify Backup Passkey (independent device/provider recommended)",
    "5. Save Emergency Recovery Codes offline",
    "6. Activate Passkey-First Login",
    "",
    "Note on PINs vs Authenticator Codes:",
    "- Google Password Manager PIN: encrypts synced Chrome passkeys in your Google account.",
    "- Windows Hello PIN: unlocks local Windows device passkeys.",
    "- Google Authenticator Code: rotating 6-digit 30-second OTP code for 2FA.",
    "",
    `Support: ${data.adminSupportEmail || data.senderEmail}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function sendOnboardingInvitationEmail(params: {
  actingAdmin: SessionData;
  mailboxId: string;
  targetUserId: string;
  invitationId: string;
  emailPayload: OnboardingEmailPayload;
  redactedHtmlForLog: string;
}): Promise<{
  success: boolean;
  providerMessageId?: string;
  senderEmail?: string;
  error?: string;
  statusCode?: number;
}> {
  const { actingAdmin, mailboxId, targetUserId, invitationId, emailPayload, redactedHtmlForLog } = params;

  const gate = await authorizeMailboxAction(actingAdmin, mailboxId, "send");
  if (gate.authorized === false) {
    return {
      success: false,
      error: gate.error,
      statusCode: gate.status,
    };
  }

  if (isPreviewLiveMailBlocked() && !isZohoMockEnabled()) {
    return {
      success: false,
      error: "Live Zoho email delivery is blocked in Vercel Preview environments unless ZOHO_MOCK_MODE=true.",
      statusCode: 403,
    };
  }

  const subject = buildEmployeeOnboardingEmailSubject(emailPayload.employeeName);
  const html = buildEmployeeOnboardingEmailHtml({
    ...emailPayload,
    senderEmail: gate.mailbox.email_address,
  });

  try {
    let providerMessageId: string;
    if (isZohoMockEnabled()) {
      providerMessageId = `zoho_mock_invite_${Date.now()}`;
    } else {
      const zRes = await zohoFetch(mailboxId, "/messages", {
        method: "POST",
        body: {
          fromAddress: gate.mailbox.email_address,
          toAddress: emailPayload.workEmail,
          subject,
          content: html,
          mailFormat: "html",
          askReceipt: "no",
        },
      });
      providerMessageId = zRes.data?.messageId ? String(zRes.data.messageId) : `zoho_${Date.now()}`;
    }

    await query(
      `UPDATE user_invitations
       SET delivery_status = 'sent',
           delivery_attempts = delivery_attempts + 1,
           sender_mailbox_id = $1,
           sender_email = $2,
           last_sent_at = NOW(),
           last_delivery_error = NULL,
           provider_message_id = $3,
           updated_at = NOW()
       WHERE id = $4`,
      [mailboxId, gate.mailbox.email_address, providerMessageId, invitationId]
    );

    await query(
      `UPDATE users
       SET onboarding_status = CASE
         WHEN onboarding_password_set_at IS NULL THEN 'Invitation Sent'
         ELSE onboarding_status
       END,
       updated_at = NOW()
       WHERE id = $1`,
      [targetUserId]
    );

    // Log redacted HTML ONLY — never persist raw activation token in email_history!
    const histId = `mail_inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await query(
      `INSERT INTO email_history (id, user_id, mailbox_id, from_email, to_emails, cc_emails, subject, body_html, attachments, quote_ref, status, provider, message_id)
       VALUES ($1,$2,$3,$4,$5,'',$6,$7,'[]'::jsonb,NULL,'sent','zoho_api',$8)`,
      [
        histId,
        actingAdmin.userId,
        mailboxId,
        gate.mailbox.email_address,
        emailPayload.workEmail,
        subject,
        redactedHtmlForLog,
        providerMessageId,
      ]
    ).catch(() => {});

    await logAudit(
      actingAdmin.userId,
      "ONBOARDING_INVITATION_SENT",
      {
        targetUserId,
        targetEmail: emailPayload.workEmail,
        invitationId,
        mailboxId,
        senderEmail: gate.mailbox.email_address,
        providerMessageId,
        mockMode: isZohoMockEnabled(),
      },
      { actorName: actingAdmin.name, module: "onboarding", recordRef: targetUserId, outcome: "SUCCESS" }
    );

    return {
      success: true,
      providerMessageId,
      senderEmail: gate.mailbox.email_address,
    };
  } catch (err: any) {
    const safeError = String(err?.message || "Zoho Mail delivery failed.").slice(0, 500);
    await query(
      `UPDATE user_invitations
       SET delivery_status = 'failed',
           delivery_attempts = delivery_attempts + 1,
           sender_mailbox_id = $1,
           sender_email = $2,
           last_delivery_error = $3,
           updated_at = NOW()
       WHERE id = $4`,
      [mailboxId, gate.mailbox.email_address, safeError, invitationId]
    ).catch(() => {});

    await query(
      `UPDATE users
       SET onboarding_status = CASE
         WHEN onboarding_password_set_at IS NULL THEN 'Invitation Delivery Failed'
         ELSE onboarding_status
       END,
       updated_at = NOW()
       WHERE id = $1`,
      [targetUserId]
    ).catch(() => {});

    await logAudit(
      actingAdmin.userId,
      "ONBOARDING_INVITATION_DELIVERY_FAILED",
      {
        targetUserId,
        targetEmail: emailPayload.workEmail,
        invitationId,
        mailboxId,
        error: safeError,
      },
      { actorName: actingAdmin.name, module: "onboarding", recordRef: targetUserId, outcome: "FAILURE" }
    );

    return {
      success: false,
      senderEmail: gate.mailbox.email_address,
      error: safeError,
      statusCode: 502,
    };
  }
}
