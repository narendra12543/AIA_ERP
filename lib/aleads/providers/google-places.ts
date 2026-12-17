import crypto from "crypto";
import { query } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { isValidCredentialValue } from "@/lib/credentials";
import { normalizePhoneE164 } from "@/lib/google-contacts";
import type { DiscoveryProviderAdapter, ProviderSearchInput, ProviderSearchOutput } from "./types";
import type { DiscoveredBusinessCandidate, ExtractedContactCandidate } from "../types";

const GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
// Places API (New) Enterprise field mask including nationalPhoneNumber & websiteUri + Pro essentials
const GOOGLE_PLACES_FIELDMASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.googleMapsUri",
  "places.primaryTypeDisplayName",
  "places.businessStatus",
  "places.location",
  "nextPageToken",
].join(",");

export interface GooglePlacesConfig {
  apiKey: string;
  keyConfigured: boolean;
  isEnabled: boolean;
  billingApproved: boolean;
  killSwitchActive: boolean;
  monthlyBudgetUnits: number;
  monthlyUsedUnits: number;
  source: "database" | "environment" | "none";
}

export async function getGooglePlacesConfig(): Promise<GooglePlacesConfig> {
  const envKey = String(process.env.GOOGLE_PLACES_API_KEY || "").trim();
  const res = await query(
    `SELECT * FROM aleads_provider_configs WHERE provider_key = 'google_places' LIMIT 1`,
    []
  ).catch(() => null);
  const row = res?.rows?.[0];
  const cfg = row?.config_json && typeof row.config_json === "object" ? row.config_json : {};
  const dbKey = cfg.apiKeyEnc ? decryptSecret(String(cfg.apiKeyEnc)) : "";
  const apiKey = dbKey || envKey;
  const keyConfigured = isValidCredentialValue(apiKey, 20);

  return {
    apiKey: keyConfigured ? apiKey : "",
    keyConfigured,
    isEnabled: Boolean(row?.is_enabled),
    billingApproved: Boolean(row?.billing_approved),
    killSwitchActive: Boolean(row?.kill_switch_active),
    monthlyBudgetUnits: Number(row?.monthly_budget_units || 0),
    monthlyUsedUnits: Number(row?.monthly_used_units || 0),
    source: dbKey ? "database" : envKey ? "environment" : "none",
  };
}

export async function saveGooglePlacesConfig(
  input: {
    apiKey?: string;
    isEnabled?: boolean;
    billingApproved?: boolean;
    killSwitchActive?: boolean;
    monthlyBudgetUnits?: number;
  },
  updatedBy: string
): Promise<void> {
  const curRes = await query(
    `SELECT * FROM aleads_provider_configs WHERE provider_key = 'google_places' LIMIT 1`,
    []
  );
  const cur = curRes?.rows?.[0];
  const curCfg = cur?.config_json && typeof cur.config_json === "object" ? cur.config_json : {};
  const rawKey = String(input.apiKey || "").trim();
  const masked = rawKey === "••••••••" || rawKey === "********";
  const nextCfg = {
    ...curCfg,
    apiKeyEnc: rawKey && !masked ? encryptSecret(rawKey) : curCfg.apiKeyEnc || "",
  };
  const nextBudget = Math.max(0, Math.min(100000, Number(input.monthlyBudgetUnits ?? cur?.monthly_budget_units ?? 0)));
  const nextIsEnabled = input.isEnabled ?? Boolean(cur?.is_enabled);
  const nextBillingApproved = input.billingApproved ?? Boolean(cur?.billing_approved);
  const nextKillSwitch = input.killSwitchActive ?? Boolean(cur?.kill_switch_active);
  const nextStatus =
    nextCfg.apiKeyEnc && nextIsEnabled && nextBillingApproved && !nextKillSwitch && nextBudget > 0
      ? "connected"
      : nextCfg.apiKeyEnc
      ? "unconfigured"
      : String(cur?.last_test_status || "unconfigured");
  const nextMessage = !nextCfg.apiKeyEnc
    ? "Google Places API key not configured."
    : nextKillSwitch
    ? "Kill switch active (Google Places paused)."
    : !nextBillingApproved
    ? "Google Places API key saved, awaiting Admin billing approval."
    : nextBudget <= 0
    ? "Billing approved; set monthly request quota above 0."
    : `Google Places configured (Monthly cap: ${nextBudget} requests).`;

  await query(
    `UPDATE aleads_provider_configs
     SET is_enabled = $1,
         billing_approved = $2,
         kill_switch_active = $3,
         monthly_budget_units = $4,
         config_json = $5::jsonb,
         last_test_status = $6,
         last_test_message = $7,
         updated_by = $8,
         updated_at = CURRENT_TIMESTAMP
     WHERE provider_key = 'google_places'`,
    [
      nextIsEnabled,
      nextBillingApproved,
      nextKillSwitch,
      nextBudget,
      JSON.stringify(nextCfg),
      nextStatus,
      nextMessage,
      updatedBy,
    ]
  );
}

/**
 * Google Places API (New) Caching Policy Cleanup:
 * Long-term storage retains only `google_place_id`. Once the temporary cache window expires,
 * restricted cached Google fields and unverified restricted contacts are purged.
 */
export async function purgeExpiredGooglePlacesCache(): Promise<number> {
  const expRes = await query(
    `SELECT id FROM aleads_branches
     WHERE google_cache_expires_at IS NOT NULL
       AND google_cache_expires_at < NOW()
       AND (google_restricted_meta <> '{}'::jsonb OR google_business_status <> '')
     LIMIT 200`,
    []
  ).catch(() => null);
  const expiredIds: string[] = (expRes?.rows || []).map((r: any) => String(r.id));
  if (expiredIds.length === 0) return 0;

  await query(
    `DELETE FROM aleads_contacts
     WHERE branch_id = ANY($1::text[])
       AND is_restricted_source = true
       AND is_manual_override = false`,
    [expiredIds]
  ).catch(() => {});

  await query(
    `UPDATE aleads_branches
     SET google_restricted_meta = '{}'::jsonb,
         google_business_status = '',
         google_maps_uri = CASE WHEN manual_verified_at IS NULL THEN '' ELSE google_maps_uri END,
         full_address = CASE WHEN manual_verified_at IS NULL AND osm_id = '' THEN '' ELSE full_address END,
         google_cache_expires_at = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ANY($1::text[])`,
    [expiredIds]
  ).catch(() => {});

  return expiredIds.length;
}

/**
 * Atomic, concurrency-safe budget unit reservation. Fail-closed if budget exhausted,
 * unapproved, killed, or unconfigured.
 */
export async function reserveGooglePlacesUnit(jobId?: string, actorUserId?: string): Promise<{ ok: boolean; error?: string }> {
  const curMonth = new Date().toISOString().slice(0, 7);
  await query(
    `UPDATE aleads_provider_configs
     SET monthly_used_units = 0, usage_period = $1, updated_at = CURRENT_TIMESTAMP
     WHERE provider_key = 'google_places' AND usage_period <> $1`,
    [curMonth]
  ).catch(() => {});

  const res = await query(
    `UPDATE aleads_provider_configs
     SET monthly_used_units = monthly_used_units + 1,
         updated_at = CURRENT_TIMESTAMP
     WHERE provider_key = 'google_places'
       AND is_enabled = true
       AND billing_approved = true
       AND kill_switch_active = false
       AND monthly_budget_units > 0
       AND monthly_used_units + 1 <= monthly_budget_units
     RETURNING monthly_used_units, monthly_budget_units`,
    []
  ).catch(() => null);

  if (!res || res.rows.length === 0) {
    return {
      ok: false,
      error: "Google Places budget cap reached, kill switch active, or Admin billing approval not granted (fail-closed).",
    };
  }

  await query(
    `INSERT INTO aleads_provider_usage (id, provider_key, job_id, action_type, units_consumed, estimated_cost_inr, status, actor_user_id)
     VALUES ($1, 'google_places', $2, 'places_search_text', 1, 1.85, 'reserved', $3)`,
    [`gpu_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, jobId || null, actorUserId || null]
  ).catch(() => {});

  return { ok: true };
}

export function buildManualGoogleMapsUrl(location: string, keywords?: string[]): string {
  const q = [keywords?.filter(Boolean).join(" "), location].filter(Boolean).join(" in ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q || location || "industrial area India")}`;
}

export const googlePlacesProvider: DiscoveryProviderAdapter = {
  meta: {
    providerKey: "google_places",
    displayName: "Google Places API (New)",
    isPaidProvider: true,
    supportsAreaOnly: false, // Official Text Search requires non-empty textQuery
    supportsKeyword: true,
    rateLimitSummary: "Strict Admin monthly request cap + kill switch (up to 3 pages / 60 results per query)",
    costSummary: "Paid API (FieldMask Enterprise tier when fetching phone/website; ~₹1.85/req in India after monthly free threshold)",
    attributionRequirement: "Google Maps Platform Terms & Attribution (Google Places ID + Maps URI required)",
    storageRightsSummary: "Stores permitted Place ID + time-bounded cached preview; Google data is NOT mixed into permanent unrestricted export",
    exportRightsSummary: "Restricted Google Places fields are excluded from general XLSX/CSV export unless independently verified",
  },

  async testConnection() {
    const cfg = await getGooglePlacesConfig();
    if (!cfg.keyConfigured) {
      return {
        ok: false,
        status: "not_configured",
        message: "GOOGLE_PLACES_API_KEY is not configured. Use Manual Google Maps lookup or add key in aLeads Settings.",
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      // Request Places IDs Only SKU (free Unlimited tier) for connection verification so testConnection costs ₹0
      const res = await fetch(GOOGLE_PLACES_TEXT_SEARCH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": cfg.apiKey,
          "X-Goog-FieldMask": "places.id",
        },
        body: JSON.stringify({ textQuery: "Chakan MIDC Pune", maxResultCount: 1 }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const msg = err?.error?.message || `Google Places returned HTTP ${res.status}`;
        await query(
          `UPDATE aleads_provider_configs SET last_test_status='error', last_test_at=NOW(), last_test_message=$1 WHERE provider_key='google_places'`,
          [msg.slice(0, 240)]
        ).catch(() => {});
        return { ok: false, status: "error", message: msg };
      }
      const msg = cfg.billingApproved
        ? `Google Places API (New) verified (Budget: ${cfg.monthlyUsedUnits}/${cfg.monthlyBudgetUnits} reqs)`
        : "Google Places API key valid, awaiting Admin billing approval & budget cap.";
      await query(
        `UPDATE aleads_provider_configs SET last_test_status='connected', last_test_at=NOW(), last_test_message=$1 WHERE provider_key='google_places'`,
        [msg.slice(0, 240)]
      ).catch(() => {});
      return { ok: true, status: "connected", message: msg };
    } catch (err: any) {
      return { ok: false, status: "error", message: err?.message || "Failed to reach Google Places API (New)." };
    } finally {
      clearTimeout(timer);
    }
  },

  async search(input: ProviderSearchInput & { jobId?: string; actorUserId?: string }): Promise<ProviderSearchOutput> {
    const cfg = await getGooglePlacesConfig();
    if (!cfg.keyConfigured || !cfg.isEnabled || !cfg.billingApproved || cfg.killSwitchActive) {
      return {
        providerKey: "google_places",
        candidates: [],
        hasMore: false,
        unitsUsed: 0,
        estimatedCostInr: 0,
        warning: !cfg.keyConfigured
          ? "Google Places API (New) not configured — use Manual Google Maps Lookup or configure GOOGLE_PLACES_API_KEY."
          : !cfg.billingApproved
          ? "Google Places billing approval is disabled in Admin Settings."
          : "Google Places API is currently disabled / kill-switch active.",
      };
    }

    const kw = (input.keywords || []).map((k) => k.trim()).filter(Boolean).join(" ");
    const textQuery = [kw || input.businessType || "industrial manufacturing company", input.location].filter(Boolean).join(" in ");
    if (!textQuery.trim()) {
      return {
        providerKey: "google_places",
        candidates: [],
        hasMore: false,
        unitsUsed: 0,
        estimatedCostInr: 0,
        unsupportedMode: true,
        warning: "Google Places Text Search requires a location/query string.",
      };
    }

    const budget = await reserveGooglePlacesUnit(input.jobId, input.actorUserId);
    if (!budget.ok) {
      return {
        providerKey: "google_places",
        candidates: [],
        hasMore: false,
        unitsUsed: 0,
        estimatedCostInr: 0,
        limitReached: true,
        error: budget.error,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const payload: Record<string, unknown> = {
        textQuery,
        maxResultCount: 20,
        regionCode: "IN",
      };
      if (input.pageToken) payload.pageToken = input.pageToken;

      const res = await fetch(GOOGLE_PLACES_TEXT_SEARCH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": cfg.apiKey,
          "X-Goog-FieldMask": GOOGLE_PLACES_FIELDMASK,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return {
          providerKey: "google_places",
          candidates: [],
          hasMore: false,
          unitsUsed: 1,
          estimatedCostInr: 1.85,
          limitReached: res.status === 429,
          error: err?.error?.message || `Google Places API error HTTP ${res.status}`,
        };
      }

      const data = await res.json();
      const places: any[] = Array.isArray(data?.places) ? data.places : [];
      const candidates: DiscoveredBusinessCandidate[] = [];

      for (const p of places) {
        const name = String(p?.displayName?.text || "").trim();
        const placeId = String(p?.id || "").trim();
        if (!name || !placeId) continue;

        const contacts: ExtractedContactCandidate[] = [];
        const rawPhone = String(p.internationalPhoneNumber || p.nationalPhoneNumber || "").trim();
        if (rawPhone) {
          const e164 = normalizePhoneE164(rawPhone);
          contacts.push({
            contactType: "phone",
            department: "General Office",
            contactValue: e164 || rawPhone,
            normalizedValue: e164 || rawPhone.replace(/\s+/g, ""),
            verificationStatus: "Listed by Source",
            sourceName: "Google Places API (New)",
            sourceUrl: p.googleMapsUri || buildManualGoogleMapsUrl(name),
            whatsappCapable: null,
            isRestrictedSource: true,
          });
        }

        candidates.push({
          providerKey: "google_places",
          externalId: placeId,
          companyName: name,
          branchName: input.location,
          industry: String(p?.primaryTypeDisplayName?.text || input.businessType || "Business").trim(),
          businessCategory: String(p?.primaryTypeDisplayName?.text || "Google Places Listing").trim(),
          officialWebsite: String(p.websiteUri || "").trim(),
          fullAddress: String(p.formattedAddress || "").trim(),
          industrialArea: input.location,
          country: "India",
          latitude: Number.isFinite(Number(p?.location?.latitude)) ? Number(p.location.latitude) : null,
          longitude: Number.isFinite(Number(p?.location?.longitude)) ? Number(p.location.longitude) : null,
          googlePlaceId: placeId,
          googleMapsUri: String(p.googleMapsUri || "").trim(),
          googleBusinessStatus: String(p.businessStatus || "").trim(),
          evidenceUrl: String(p.googleMapsUri || buildManualGoogleMapsUrl(name)).trim(),
          licenseNote: "Google Places API (New) — restricted provider attribution; excluded from bulk export until independently verified.",
          canPersist: true,
          canExport: false,
          restrictedMeta: {
            placeId,
            businessStatus: p.businessStatus || "",
            mapsUri: p.googleMapsUri || "",
            primaryType: p?.primaryTypeDisplayName?.text || "",
          },
          contacts,
        });
      }

      return {
        providerKey: "google_places",
        candidates,
        nextPageToken: data.nextPageToken || undefined,
        hasMore: Boolean(data.nextPageToken),
        unitsUsed: 1,
        estimatedCostInr: 1.85,
      };
    } catch (err: any) {
      return {
        providerKey: "google_places",
        candidates: [],
        hasMore: false,
        unitsUsed: 1,
        estimatedCostInr: 1.85,
        error: err?.message || "Google Places request failed.",
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
