import crypto from "crypto";
import { query } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { writeSettingJson } from "./settings-store";
import { isValidCredentialValue, isValidSenderEmail } from "./credentials";

export type MarketingProviderKey = "unconfigured" | "brevo";

export interface MarketingProviderStatus {
  providerKey: MarketingProviderKey;
  configured: boolean;
  liveSendingAllowed: boolean;
  mockModeActive: boolean;
  senderEmail: string;
  senderName: string;
  dailyLimit: number;
  monthlyLimit: number;
  blockerReason: string | null;
  providerFacts: {
    brevo: string;
    zohoCampaigns: string;
    resend: string;
    mailchimp: string;
  };
}

export interface StoredMarketingConfig {
  providerKey: MarketingProviderKey;
  apiKeyEnc?: string;
  senderEmail?: string;
  senderName?: string;
  dailyLimit?: number;
  updatedAt?: string;
}

const PROVIDER_FACTS = {
  brevo: "Free tier: 300 emails/day (~9,000/month), up to 100,000 contacts, REST API + commercial use allowed (mandatory Brevo footer on free plan). Best free API marketing adapter.",
  zohoCampaigns: "Forever Free: up to 2,000 contacts & 6,000 emails/month, commercial use allowed, requires separate Zoho Campaigns OAuth & sender verification (regular Zoho Mail API must NOT be used for bulk marketing).",
  resend: "Free tier: 3,000/month & strict 100 emails/day cap; transactional-focused.",
  mailchimp: "Free tier: 250 contacts & 500 emails/month, scheduling disabled on free tier.",
};

export async function getStoredMarketingConfig(): Promise<StoredMarketingConfig> {
  try {
    const res = await query(`SELECT value FROM system_settings WHERE key = 'marketing_provider_config' LIMIT 1`, []);
    const raw = res?.rows[0]?.value;
    if (!raw) return { providerKey: "unconfigured" };
    return JSON.parse(raw) as StoredMarketingConfig;
  } catch {
    return { providerKey: "unconfigured" };
  }
}

export async function saveMarketingConfig(
  input: { providerKey: MarketingProviderKey; apiKey?: string; senderEmail?: string; senderName?: string; dailyLimit?: number },
  updatedBy: string
): Promise<void> {
  const existing = await getStoredMarketingConfig();
  const rawKey = String(input.apiKey || "").trim();
  const isMasked = rawKey === "••••••••" || rawKey === "********";
  await writeSettingJson(
    "marketing_provider_config",
    {
      providerKey: input.providerKey || "unconfigured",
      apiKeyEnc: rawKey && !isMasked ? encryptSecret(rawKey) : existing.apiKeyEnc || "",
      senderEmail: String(input.senderEmail ?? existing.senderEmail ?? "").trim(),
      senderName: String(input.senderName ?? existing.senderName ?? "").trim(),
      dailyLimit: Math.min(10000, Math.max(10, Number(input.dailyLimit ?? existing.dailyLimit ?? 300))),
      updatedAt: new Date().toISOString(),
    },
    updatedBy
  );
}

export async function getMarketingProviderStatus(): Promise<MarketingProviderStatus> {
  const stored = await getStoredMarketingConfig();
  const envBrevoKey = (process.env.BREVO_API_KEY || "").trim();
  const storedKey = stored.apiKeyEnc ? decryptSecret(stored.apiKeyEnc) : "";
  const effectiveBrevoKey = storedKey || envBrevoKey;
  const senderEmail = (stored.senderEmail || process.env.BREVO_SENDER_EMAIL || "").trim();
  const senderName = (stored.senderName || process.env.BREVO_SENDER_NAME || "AVEN Industrial Automation").trim();
  const mockModeActive =
    process.env.MARKETING_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production";

  if (mockModeActive) {
    return {
      providerKey: "brevo",
      configured: true,
      liveSendingAllowed: true,
      mockModeActive: true,
      senderEmail: senderEmail || "campaigns@avenautomation.test",
      senderName,
      dailyLimit: stored.dailyLimit || 300,
      monthlyLimit: 9000,
      blockerReason: null,
      providerFacts: PROVIDER_FACTS,
    };
  }

  const hasValidKey = isValidCredentialValue(effectiveBrevoKey, 10);
  const hasValidSender = isValidSenderEmail(senderEmail);

  if ((stored.providerKey === "brevo" || isValidCredentialValue(envBrevoKey, 10)) && hasValidKey && hasValidSender) {
    return {
      providerKey: "brevo",
      configured: true,
      liveSendingAllowed: true,
      mockModeActive: false,
      senderEmail,
      senderName,
      dailyLimit: Math.min(300, stored.dailyLimit || 300),
      monthlyLimit: 9000,
      blockerReason: null,
      providerFacts: PROVIDER_FACTS,
    };
  }

  const invalidReason =
    effectiveBrevoKey && !hasValidKey
      ? "Configured Brevo API key appears to be a placeholder or malformed value; live sending remains disabled."
      : senderEmail && !hasValidSender
      ? "Configured Brevo sender email appears invalid or placeholder; verify a real domain sender."
      : null;

  return {
    providerKey: "unconfigured",
    configured: false,
    liveSendingAllowed: false,
    mockModeActive: false,
    senderEmail: hasValidSender ? senderEmail : "",
    senderName,
    dailyLimit: 0,
    monthlyLimit: 0,
    blockerReason:
      invalidReason ||
      "Live campaign delivery is disabled: no verified marketing provider API key & verified sender (e.g. Brevo API free tier: 300/day) is configured. Drafts, contact imports, segments, previews, approvals, and exports remain fully functional.",
    providerFacts: PROVIDER_FACTS,
  };
}

export interface BrevoLiveVerificationResult {
  checkedAt: string;
  state:
    | "Not configured"
    | "Credentials invalid"
    | "Connected"
    | "Sender verification required"
    | "Ready to send"
    | "Quota exhausted"
    | "Provider unavailable"
    | "Sending restricted";
  providerKey: MarketingProviderKey;
  configured: boolean;
  accountEmail?: string;
  planType?: string;
  remainingCredits?: number | null;
  dailyLimit: number;
  monthlyLimit: number;
  senderEmail?: string;
  senderVerified: boolean;
  sendersCount?: number;
  blockerReason: string | null;
  details: string;
}

export async function verifyBrevoProviderLive(): Promise<BrevoLiveVerificationResult> {
  const checkedAt = new Date().toISOString();
  const status = await getMarketingProviderStatus();
  const stored = await getStoredMarketingConfig();
  const envBrevoKey = (process.env.BREVO_API_KEY || "").trim();
  const storedKey = stored.apiKeyEnc ? decryptSecret(stored.apiKeyEnc) : "";
  const effectiveBrevoKey = isValidCredentialValue(storedKey, 10)
    ? storedKey
    : isValidCredentialValue(envBrevoKey, 10)
    ? envBrevoKey
    : "";

  if (!effectiveBrevoKey) {
    return {
      checkedAt,
      state: "Not configured",
      providerKey: status.providerKey,
      configured: false,
      dailyLimit: status.dailyLimit,
      monthlyLimit: status.monthlyLimit,
      senderEmail: status.senderEmail,
      senderVerified: false,
      blockerReason: status.blockerReason || "Brevo API key is not configured.",
      details: "No valid Brevo v3 API key found in Admin Integrations or server environment.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const accountRes = await fetch("https://api.brevo.com/v3/account", {
      method: "GET",
      headers: {
        accept: "application/json",
        "api-key": effectiveBrevoKey,
      },
      signal: controller.signal,
    });

    if (accountRes.status === 401 || accountRes.status === 403) {
      return {
        checkedAt,
        state: "Credentials invalid",
        providerKey: "brevo",
        configured: true,
        dailyLimit: status.dailyLimit,
        monthlyLimit: status.monthlyLimit,
        senderEmail: status.senderEmail,
        senderVerified: false,
        blockerReason: `Brevo rejected the configured API key (HTTP ${accountRes.status}).`,
        details: "Verify the v3 transactional API key in Brevo -> SMTP & API -> API Keys.",
      };
    }

    if (!accountRes.ok) {
      return {
        checkedAt,
        state: "Provider unavailable",
        providerKey: "brevo",
        configured: true,
        dailyLimit: status.dailyLimit,
        monthlyLimit: status.monthlyLimit,
        senderEmail: status.senderEmail,
        senderVerified: false,
        blockerReason: `Brevo account check returned HTTP ${accountRes.status}.`,
        details: "Upstream provider returned an unexpected error. Try again shortly.",
      };
    }

    const accountData = (await accountRes.json().catch(() => ({}))) as {
      email?: string;
      plan?: Array<{ type?: string; credits?: number; creditsType?: string }>;
      relay?: { enabled?: boolean };
    };
    const primaryPlan = Array.isArray(accountData.plan) ? accountData.plan[0] : undefined;
    const remainingCredits = typeof primaryPlan?.credits === "number" ? primaryPlan.credits : null;
    const planType = String(primaryPlan?.type || "free");

    if (typeof remainingCredits === "number" && remainingCredits <= 0) {
      return {
        checkedAt,
        state: "Quota exhausted",
        providerKey: "brevo",
        configured: true,
        accountEmail: accountData.email,
        planType,
        remainingCredits,
        dailyLimit: status.dailyLimit,
        monthlyLimit: status.monthlyLimit,
        senderEmail: status.senderEmail,
        senderVerified: false,
        blockerReason: "Brevo account reports 0 remaining credits.",
        details: `Connected account (${accountData.email || "verified"}) has exhausted available email credits.`,
      };
    }

    if (status.liveSendingAllowed === false && status.mockModeActive !== true) {
      // keep evaluating sender state honestly
    }

    let senderVerified = false;
    let sendersCount = 0;
    const targetSender = String(status.senderEmail || "").trim().toLowerCase();
    try {
      const sendersRes = await fetch("https://api.brevo.com/v3/senders", {
        method: "GET",
        headers: {
          accept: "application/json",
          "api-key": effectiveBrevoKey,
        },
        signal: controller.signal,
      });
      if (sendersRes.ok) {
        const sendersJson = (await sendersRes.json().catch(() => ({}))) as {
          senders?: Array<{ email?: string; active?: boolean }>;
        };
        const sendersList = Array.isArray(sendersJson.senders) ? sendersJson.senders : [];
        sendersCount = sendersList.length;
        if (targetSender) {
          senderVerified = sendersList.some(
            (s) => String(s.email || "").trim().toLowerCase() === targetSender && Boolean(s.active)
          );
        } else {
          senderVerified = sendersList.some((s) => Boolean(s.active));
        }
      }
    } catch {
      // non-fatal; reported cleanly below
    }

    if (!targetSender || !senderVerified) {
      return {
        checkedAt,
        state: "Sender verification required",
        providerKey: "brevo",
        configured: true,
        accountEmail: accountData.email,
        planType,
        remainingCredits,
        dailyLimit: status.dailyLimit,
        monthlyLimit: status.monthlyLimit,
        senderEmail: status.senderEmail,
        senderVerified: false,
        sendersCount,
        blockerReason: targetSender
          ? `Sender ${targetSender} is not verified/active in Brevo Senders & IPs.`
          : "No verified sender email is configured.",
        details: `Brevo account connected (${accountData.email || "active"}), plan ${planType}${
          remainingCredits !== null ? `, ${remainingCredits} credits remaining` : ""
        }. Verify the sender domain/email in Brevo before sending live campaigns.`,
      };
    }

    return {
      checkedAt,
      state: "Ready to send",
      providerKey: "brevo",
      configured: true,
      accountEmail: accountData.email,
      planType,
      remainingCredits,
      dailyLimit: status.dailyLimit,
      monthlyLimit: status.monthlyLimit,
      senderEmail: status.senderEmail,
      senderVerified: true,
      sendersCount,
      blockerReason: null,
      details: `Connected (${accountData.email || "Brevo"}) · Plan: ${planType}${
        remainingCredits !== null ? ` · Remaining credits: ${remainingCredits}` : ""
      } · Sender ${targetSender} active.`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Network error reaching Brevo API";
    return {
      checkedAt,
      state: "Provider unavailable",
      providerKey: "brevo",
      configured: true,
      dailyLimit: status.dailyLimit,
      monthlyLimit: status.monthlyLimit,
      senderEmail: status.senderEmail,
      senderVerified: false,
      blockerReason: msg,
      details: "Failed to reach https://api.brevo.com/v3/account within timeout.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface SendMarketingEmailParams {
  toEmail: string;
  toName?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  unsubscribeUrl: string;
  idempotencyKey: string;
}

export interface SendMarketingEmailResult {
  status: "sent" | "failed" | "uncertain";
  providerMessageId?: string | null;
  error?: string;
}

export async function dispatchMarketingEmail(
  params: SendMarketingEmailParams
): Promise<SendMarketingEmailResult> {
  const status = await getMarketingProviderStatus();
  if (!status.liveSendingAllowed) {
    return {
      status: "failed",
      error: status.blockerReason || "Marketing email provider is not configured.",
    };
  }

  if (status.mockModeActive) {
    return {
      status: "sent",
      providerMessageId: `mock_brevo_${crypto.createHash("sha256").update(params.idempotencyKey).digest("hex").slice(0, 14)}`,
    };
  }

  const stored = await getStoredMarketingConfig();
  const apiKey = (stored.apiKeyEnc ? decryptSecret(stored.apiKeyEnc) : "") || (process.env.BREVO_API_KEY || "").trim();
  if (!isValidCredentialValue(apiKey, 10) || !isValidSenderEmail(status.senderEmail)) {
    return { status: "failed", error: "Valid Brevo API credentials or verified sender email missing." };
  }

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: status.senderName, email: status.senderEmail },
        to: [{ email: params.toEmail, name: params.toName || params.toEmail }],
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent || undefined,
        headers: {
          "List-Unsubscribe": `<${params.unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          "X-Aven-Idempotency-Key": params.idempotencyKey,
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    const json = await res.json().catch(() => null);
    if (res.ok && json?.messageId) {
      return { status: "sent", providerMessageId: String(json.messageId) };
    }
    if (res.status >= 500 || res.status === 429) {
      // Uncertain or transient provider outcome: mark uncertain so job will NOT blindly duplicate
      return {
        status: "uncertain",
        error: String(json?.message || `Provider HTTP ${res.status}`),
      };
    }
    return {
      status: "failed",
      error: String(json?.message || `Provider rejected HTTP ${res.status}`).slice(0, 300),
    };
  } catch (err: any) {
    // Network timeout / abort: delivery status is ambiguous, mark uncertain
    return {
      status: "uncertain",
      error: String(err?.message || "Network timeout during provider call").slice(0, 300),
    };
  }
}
