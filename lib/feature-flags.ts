export interface EnterpriseFeatureFlags {
  aconnect: boolean;
  amailCampaigns: boolean;
  acalendar: boolean;
  managementReporting: boolean;
  backgroundJobs: boolean;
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
  };
}

export function isFeatureEnabled(flag: keyof EnterpriseFeatureFlags): boolean {
  return getFeatureFlags()[flag];
}
