export type ALeadsBrand = "AVEN" | "EVORA";
export type ALeadsBrandScope = "AVEN" | "EVORA" | "BOTH";

export const ALEADS_DEPARTMENTS = [
  "Purchase",
  "Procurement",
  "Projects",
  "Maintenance",
  "Plant Office",
  "Facilities",
  "Warehouse",
  "Logistics",
  "Administration",
  "General Office",
] as const;
export type ALeadsDepartment = (typeof ALEADS_DEPARTMENTS)[number];

export const ALEADS_STAGES = [
  "New",
  "Under Review",
  "Qualified",
  "Contacted",
  "Interested",
  "Follow-up Required",
  "Requirement Received",
  "Converted",
  "Not Interested",
  "Closed",
] as const;
export type ALeadsStage = (typeof ALEADS_STAGES)[number];

export const ALEADS_VERIFICATION_STATUSES = [
  "Listed by Source",
  "Independently Confirmed",
  "Contact Confirmed",
  "Pending Verification",
  "Missing",
  "Conflicting",
  "Invalid",
  "Outdated",
] as const;
export type VerificationStatus = (typeof ALEADS_VERIFICATION_STATUSES)[number];

export type ALeadsContactType = "phone" | "email" | "website_contact";

export interface ExtractedContactCandidate {
  contactType: ALeadsContactType;
  department: ALeadsDepartment;
  contactPerson?: string;
  contactValue: string;
  normalizedValue: string;
  verificationStatus: VerificationStatus;
  sourceName: string;
  sourceUrl?: string;
  whatsappCapable?: boolean | null;
  isRestrictedSource?: boolean;
  marketingEligible?: boolean;
  consentBasis?: string;
  whatsappConsent?: "unknown" | "opted_in" | "opted_out" | "customer_consent";
  emailConsent?: "unknown" | "opted_in" | "opted_out" | "customer_consent";
}

export interface DiscoveredBusinessCandidate {
  providerKey: string;
  externalId: string;
  companyName: string;
  branchName?: string;
  industry?: string;
  businessCategory?: string;
  officialWebsite?: string;
  fullAddress?: string;
  industrialArea?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  country?: string;
  latitude?: number | null;
  longitude?: number | null;
  osmId?: string;
  googlePlaceId?: string;
  googleMapsUri?: string;
  googleBusinessStatus?: string;
  evidenceUrl?: string;
  licenseNote: string;
  canPersist: boolean;
  canExport: boolean;
  websiteVerified?: boolean;
  restrictedMeta?: Record<string, unknown>;
  contacts: ExtractedContactCandidate[];
}

export function normalizeCompanyName(raw?: string | null): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|corp\.?|co\.?|india|industries|industry)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function extractDomainFromUrl(rawUrl?: string | null): string {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const u = new URL(withProto);
    return u.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function computeSalesPotentialHeuristic(
  brand: ALeadsBrand,
  input: { industry?: string; category?: string; companyName?: string; industrialArea?: string }
): { score: number; reason: string } {
  const text = `${input.companyName || ""} ${input.industry || ""} ${input.category || ""} ${input.industrialArea || ""}`.toLowerCase();
  let score = 35;
  const matched: string[] = [];

  if (/\b(midc|industrial|factory|plant|works|mfg|manufacturing|engineering|auto|pharma|packaging)\b/i.test(text)) {
    score += 20;
    matched.push("industrial facility profile");
  }
  if (brand === "AVEN") {
    if (/\b(gate|logistics|warehouse|cold\s*storage|automotive|pharma|food|plant|fabrication|steel|engineering)\b/i.test(text)) {
      score += 25;
      matched.push("gate/door/perimeter automation relevance");
    }
  } else {
    if (/\b(warehouse|logistics|fulfillment|distribution|cold\s*storage|automotive|fmcg|retail|ecommerce|assembly|manufacturing)\b/i.test(text)) {
      score += 25;
      matched.push("racking/conveyor/material-handling relevance");
    }
  }
  score = Math.min(90, Math.max(15, score));
  const reason =
    matched.length > 0
      ? `Category relevance (${brand}): ${matched.join("; ")}. (Heuristic only - active demand unverified.)`
      : `General ${brand} industrial prospect in target zone. (Heuristic only - requires qualification.)`;
  return { score, reason };
}
