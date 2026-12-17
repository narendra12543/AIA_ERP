export interface EnterpriseFeatureFlags {
  aconnect: boolean;
  amailCampaigns: boolean;
  acalendar: boolean;
  managementReporting: boolean;
  backgroundJobs: boolean;
  whatsappCloudApi: boolean;
  customerPortal: boolean;
  vendorPortal: boolean;
  doubleEntryAutoPost: boolean;
  externalAiAssist: boolean;
  aleads: boolean;
}

function readEnvFlag(names: string[], defaultValue: boolean): boolean {
  for (const name of names) {
    const raw = process.env[name];
    if (typeof raw === "string" && raw.trim() !== "") {
      const normalized = raw.trim().toLowerCase();
      if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
      if (normalized === "false" || normalized === "0" || normalized === "no") return false;
    }
  }
  return defaultValue;
}

/**
 * Resolve server-side feature flags for new enterprise modules.
 * Safe default:
 * - In Vercel Production (`VERCEL_ENV === "production"`), defaults to `false` unless explicitly enabled.
 * - Outside Vercel Production (local dev / isolated test staging), defaults to `true` unless explicitly `"false"`.
 */
export function getFeatureFlags(): EnterpriseFeatureFlags {
  const isVercelProd = process.env.VERCEL_ENV === "production";
  const fallbackDefault = !isVercelProd;

  return {
    aconnect: readEnvFlag(["ENABLE_ACONNECT", "NEXT_PUBLIC_ENABLE_ACONNECT"], fallbackDefault),
    amailCampaigns: readEnvFlag(["ENABLE_AMAIL_CAMPAIGNS", "NEXT_PUBLIC_ENABLE_AMAIL_CAMPAIGNS"], fallbackDefault),
    acalendar: readEnvFlag(["ENABLE_ACALENDAR", "NEXT_PUBLIC_ENABLE_ACALENDAR"], fallbackDefault),
    managementReporting: readEnvFlag(
      ["ENABLE_MANAGEMENT_REPORTING", "NEXT_PUBLIC_ENABLE_MANAGEMENT_REPORTING"],
      fallbackDefault
    ),
    backgroundJobs: readEnvFlag(["ENABLE_BACKGROUND_JOBS", "NEXT_PUBLIC_ENABLE_BACKGROUND_JOBS"], fallbackDefault),
    whatsappCloudApi: readEnvFlag(["ENABLE_WHATSAPP_CLOUD_API", "NEXT_PUBLIC_ENABLE_WHATSAPP_CLOUD_API"], false),
    customerPortal: readEnvFlag(["ENABLE_CUSTOMER_PORTAL", "NEXT_PUBLIC_ENABLE_CUSTOMER_PORTAL"], false),
    vendorPortal: readEnvFlag(["ENABLE_VENDOR_PORTAL", "NEXT_PUBLIC_ENABLE_VENDOR_PORTAL"], false),
    doubleEntryAutoPost: readEnvFlag(["ENABLE_DOUBLE_ENTRY_AUTO_POST"], false),
    externalAiAssist: readEnvFlag(["ENABLE_EXTERNAL_AI_ASSIST"], false),
    aleads: readEnvFlag(["ENABLE_ALEADS", "NEXT_PUBLIC_ENABLE_ALEADS"], false),
  };
}

export function isFeatureEnabled(flag: keyof EnterpriseFeatureFlags): boolean {
  return getFeatureFlags()[flag];
}
