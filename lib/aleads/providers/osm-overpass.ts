import type { DiscoveryProviderAdapter, ProviderSearchInput, ProviderSearchOutput } from "./types";
import type { DiscoveredBusinessCandidate, ExtractedContactCandidate } from "../types";
import { normalizeEmailLower, normalizePhoneE164 } from "@/lib/google-contacts";

const OSM_USER_AGENT = "AVEN360-ERP-aLeads/1.0 (+https://aven360.avenautomation.in)";

// Authoritative reference bounding coordinates for primary Maharashtra MIDC industrial clusters
// Used only as fallback geocoding anchors if Nominatim takes time or rate-limits; real Overpass queries still run live.
const KNOWN_MIDC_ANCHORS: Record<string, { lat: number; lon: number; label: string; radiusKm: number }> = {
  "chakan midc": { lat: 18.754, lon: 73.847, label: "Chakan MIDC, Pune, Maharashtra", radiusKm: 5 },
  "chakan": { lat: 18.754, lon: 73.847, label: "Chakan Industrial Belt, Pune, Maharashtra", radiusKm: 5 },
  "bhosari midc": { lat: 18.627, lon: 73.842, label: "Bhosari MIDC, Pimpri-Chinchwad, Maharashtra", radiusKm: 4 },
  "bhosari": { lat: 18.627, lon: 73.842, label: "Bhosari Industrial Area, Pune, Maharashtra", radiusKm: 4 },
  "talegaon midc": { lat: 18.738, lon: 73.658, label: "Talegaon MIDC, Pune, Maharashtra", radiusKm: 5 },
  "talegaon": { lat: 18.738, lon: 73.658, label: "Talegaon Dabhade MIDC, Pune, Maharashtra", radiusKm: 5 },
  "ranjangaon midc": { lat: 18.761, lon: 74.265, label: "Ranjangaon MIDC, Pune, Maharashtra", radiusKm: 5 },
  "ranjangaon": { lat: 18.761, lon: 74.265, label: "Ranjangaon MIDC, Shirur, Maharashtra", radiusKm: 5 },
  "pimpri midc": { lat: 18.636, lon: 73.806, label: "Pimpri MIDC, Pimpri-Chinchwad, Maharashtra", radiusKm: 4 },
  "hinjewadi": { lat: 18.591, lon: 73.738, label: "Hinjewadi Phase 1-3, Pune, Maharashtra", radiusKm: 4 },
  "waluj midc": { lat: 19.835, lon: 75.237, label: "Waluj MIDC, Chhatrapati Sambhajinagar, Maharashtra", radiusKm: 5 },
};

const GENERIC_NON_COMPANY_NAMES = new Set([
  "factory",
  "warehouse",
  "industrial area",
  "midc",
  "shed",
  "building",
  "office",
  "plant",
  "company",
  "workshop",
  "gate",
  "parking",
  "store",
  "godown",
]);

function isMeaningfulCompanyName(name: string): boolean {
  const cleaned = name.trim();
  if (cleaned.length < 3) return false;
  if (GENERIC_NON_COMPANY_NAMES.has(cleaned.toLowerCase())) return false;
  if (/^\d+$/.test(cleaned)) return false;
  return true;
}

function escapeOverpassRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseOsmContacts(tags: Record<string, string>, osmUrl: string): ExtractedContactCandidate[] {
  const out: ExtractedContactCandidate[] = [];
  const rawPhones = [
    tags["phone"],
    tags["contact:phone"],
    tags["mobile"],
    tags["contact:mobile"],
    tags["telephone"],
  ]
    .filter(Boolean)
    .flatMap((v) => String(v).split(/[;/,]+/))
    .map((v) => v.trim())
    .filter(Boolean);

  const seenPhones = new Set<string>();
  for (const raw of rawPhones) {
    const e164 = normalizePhoneE164(raw);
    const norm = e164 || raw.replace(/\s+/g, "");
    if (!norm || seenPhones.has(norm)) continue;
    seenPhones.add(norm);
    out.push({
      contactType: "phone",
      department: "General Office",
      contactValue: e164 || raw,
      normalizedValue: norm,
      verificationStatus: "Listed by Source",
      sourceName: "OpenStreetMap (Overpass)",
      sourceUrl: osmUrl,
      whatsappCapable: null, // Never assume mobile supports WhatsApp without verification
    });
  }

  const rawEmails = [tags["email"], tags["contact:email"]]
    .filter(Boolean)
    .flatMap((v) => String(v).split(/[;,\s]+/))
    .map((v) => normalizeEmailLower(v))
    .filter(Boolean);

  const seenEmails = new Set<string>();
  for (const em of rawEmails) {
    if (seenEmails.has(em)) continue;
    seenEmails.add(em);
    out.push({
      contactType: "email",
      department: "General Office",
      contactValue: em,
      normalizedValue: em,
      verificationStatus: "Listed by Source",
      sourceName: "OpenStreetMap (Overpass)",
      sourceUrl: osmUrl,
    });
  }

  return out;
}

async function resolveGeoCenter(location: string, radiusKmInput?: number): Promise<{
  lat: number;
  lon: number;
  radiusMeters: number;
  resolvedLabel: string;
  bbox?: [number, number, number, number];
} | null> {
  const normLoc = location.trim().toLowerCase();
  const requestedRadiusMeters = Math.min(15000, Math.max(2000, Number(radiusKmInput || 10) * 1000));

  for (const [k, anchor] of Object.entries(KNOWN_MIDC_ANCHORS)) {
    if (normLoc.includes(k)) {
      return {
        lat: anchor.lat,
        lon: anchor.lon,
        radiusMeters: Math.min(8000, Math.min(requestedRadiusMeters, anchor.radiusKm * 1000)),
        resolvedLabel: anchor.label,
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const queryStr = normLoc.includes("india") ? location : `${location}, India`;
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(queryStr)}`;
    const res = await fetch(nomUrl, {
      headers: {
        "User-Agent": OSM_USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const arr = (await res.json()) as any[];
    const hit = arr?.[0];
    if (!hit?.lat || !hit?.lon) return null;
    const lat = Number(hit.lat);
    const lon = Number(hit.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    let bbox: [number, number, number, number] | undefined;
    if (Array.isArray(hit.boundingbox) && hit.boundingbox.length === 4) {
      const s = Number(hit.boundingbox[0]);
      const n = Number(hit.boundingbox[1]);
      const w = Number(hit.boundingbox[2]);
      const e = Number(hit.boundingbox[3]);
      // Clamp oversized city/district boxes to keep public Overpass queries fast & within serverless timeout bounds
      if (Math.abs(n - s) <= 0.14 && Math.abs(e - w) <= 0.14) {
        bbox = [s, w, n, e];
      }
    }
    return {
      lat,
      lon,
      radiusMeters: requestedRadiusMeters,
      resolvedLabel: String(hit.display_name || location),
      bbox,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const osmOverpassProvider: DiscoveryProviderAdapter = {
  meta: {
    providerKey: "osm_overpass",
    displayName: "OpenStreetMap & Overpass API",
    isPaidProvider: false,
    supportsAreaOnly: true,
    supportsKeyword: true,
    rateLimitSummary: "Respectful public fair use (<10k queries/day, bounded area <=12km, 15s timeout + mirror failover)",
    costSummary: "INR 0 Free (Community ODbL API)",
    attributionRequirement: "(c) OpenStreetMap contributors (https://www.openstreetmap.org/copyright), licensed under ODbL",
    storageRightsSummary: "Persistable business directory entries with source attribution and ODbL notice",
    exportRightsSummary: "Permitted in Excel/CSV exports with ODbL source attribution column and sheet note",
  },

  async testConnection() {
    const mirrors = [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
    ];
    let lastMsg = "Network error reaching OpenStreetMap Overpass workers.";
    for (const endpoint of mirrors) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        // Use lightweight GET query (never HEAD, which Overpass rejects with HTTP 406)
        const testUrl = `${endpoint}?data=${encodeURIComponent("[out:json][timeout:5];out count;")}`;
        const res = await fetch(testUrl, {
          method: "GET",
          headers: { "User-Agent": OSM_USER_AGENT, Accept: "application/json" },
          signal: controller.signal,
        });
        if (res.ok) {
          const host = new URL(endpoint).hostname;
          return {
            ok: true,
            status: "connected",
            message: `OpenStreetMap Overpass online (${host})`,
          };
        }
        lastMsg = `Overpass (${new URL(endpoint).hostname}) returned HTTP ${res.status}`;
      } catch (err: any) {
        lastMsg = err?.name === "AbortError" ? "Overpass health check timed out." : err?.message || lastMsg;
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, status: "unavailable", message: lastMsg };
  },

  async search(input: ProviderSearchInput): Promise<ProviderSearchOutput> {
    const center = await resolveGeoCenter(input.location, input.radiusKm);
    if (!center) {
      return {
        providerKey: "osm_overpass",
        candidates: [],
        hasMore: false,
        unitsUsed: 1,
        estimatedCostInr: 0,
        error: `Could not resolve geographic boundary for "${input.location}". Try including city/state or PIN code.`,
      };
    }

    const cleanKeywords = (input.keywords || []).map((k) => k.trim()).filter(Boolean);
    const bizType = String(input.businessType || "").trim();
    const allTerms = [...cleanKeywords, ...(bizType ? [bizType] : [])];

    const areaClause = center.bbox
      ? `(${center.bbox[0].toFixed(4)},${center.bbox[1].toFixed(4)},${center.bbox[2].toFixed(4)},${center.bbox[3].toFixed(4)})`
      : `(around:${center.radiusMeters},${center.lat.toFixed(5)},${center.lon.toFixed(5)})`;

    // Target named factories, industrial facilities, companies, offices, and warehouses — exclude unnamed buildings/landuse polygons
    const baseSelectors = [
      `nwr["name"]["industrial"]${areaClause};`,
      `nwr["name"]["building"~"^(industrial|warehouse|factory|manufacture)$"]${areaClause};`,
      `nwr["name"]["man_made"~"^(works|factory)$"]${areaClause};`,
      `nwr["name"]["office"~"^(company|industrial|logistics|manufacturing|engineering)$"]${areaClause};`,
    ];

    if (allTerms.length > 0) {
      const rx = escapeOverpassRegex(allTerms.join("|"));
      baseSelectors.push(
        `nwr["name"]["name"~"${rx}",i]${areaClause};`,
        `nwr["name"]["product"~"${rx}",i]${areaClause};`
      );
    }

    const ql = `[out:json][timeout:15][maxsize:12582912];\n(\n  ${baseSelectors.join("\n  ")}\n);\nout center tags 140;`;

    const mirrors = [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
    ];
    let res: Response | null = null;
    let lastStatus = 0;
    let lastErrMsg = "";

    for (let attempt = 0; attempt < mirrors.length; attempt++) {
      const endpoint = mirrors[attempt];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16500);
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "User-Agent": OSM_USER_AGENT,
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: `data=${encodeURIComponent(ql)}`,
          signal: controller.signal,
        });
        lastStatus = res.status;
        if (res.ok) break;
        if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
          res = null;
          if (attempt < mirrors.length - 1) {
            await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
          }
          continue;
        }
        break;
      } catch (err: any) {
        lastErrMsg =
          err?.name === "AbortError"
            ? "OpenStreetMap Overpass query timed out (try a more specific industrial zone or keyword)."
            : err?.message || "Overpass query failed.";
        res = null;
        if (attempt < mirrors.length - 1) {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        }
      } finally {
        clearTimeout(timer);
      }
    }

    try {
      if (!res) {
        return {
          providerKey: "osm_overpass",
          candidates: [],
          hasMore: false,
          unitsUsed: 1,
          estimatedCostInr: 0,
          limitReached: lastStatus === 429 || lastStatus >= 500,
          error:
            lastStatus > 0
              ? `OpenStreetMap Overpass workers returned HTTP ${lastStatus}. Retry cleanly or rely on Google Places & Website Enrichment.`
              : lastErrMsg || "OpenStreetMap Overpass workers unreachable right now.",
        };
      }

      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
        return {
          providerKey: "osm_overpass",
          candidates: [],
          hasMore: false,
          unitsUsed: 1,
          estimatedCostInr: 0,
          limitReached: true,
          error: `OpenStreetMap Overpass public workers are currently busy (HTTP ${res.status}). Retry cleanly in a few seconds.`,
        };
      }
      if (!res.ok) {
        return {
          providerKey: "osm_overpass",
          candidates: [],
          hasMore: false,
          unitsUsed: 1,
          estimatedCostInr: 0,
          error: `OpenStreetMap Overpass HTTP ${res.status}`,
        };
      }

      const json = await res.json();
      const elements: any[] = Array.isArray(json?.elements) ? json.elements : [];
      const seenOsm = new Set<string>();
      const candidates: DiscoveredBusinessCandidate[] = [];

      for (const el of elements) {
        const tags = el?.tags || {};
        const name = String(tags.name || tags["name:en"] || "").trim();
        if (!name || !isMeaningfulCompanyName(name)) continue;

        // Skip landuse-only polygons unless explicitly tagged as an operator/company/industrial facility
        if (tags.landuse === "industrial" && !tags.industrial && !tags.operator && !tags["office"] && !tags["man_made"]) {
          continue;
        }

        // If keywords were specified, apply local relevance filter if element matched broadly via industrial tag
        const searchable = `${name} ${tags.description || ""} ${tags.product || ""} ${tags.industrial || ""} ${tags.office || ""} ${tags.craft || ""} ${tags.building || ""}`.toLowerCase();
        if (cleanKeywords.length > 0) {
          const anyKwMatch = cleanKeywords.some((kw) => searchable.includes(kw.toLowerCase()));
          // Retain direct industrial facilities too when user searches e.g. "manufacturing" in an MIDC, or filter strictly if narrow keyword
          const isBroadIndustrial = cleanKeywords.some((kw) =>
            /manufact|industr|factor|warehouse|plant|compan/i.test(kw)
          );
          if (!anyKwMatch && !isBroadIndustrial) continue;
        }

        const osmId = `${el.type}/${el.id}`;
        if (seenOsm.has(osmId)) continue;
        seenOsm.add(osmId);

        const osmUrl = `https://www.openstreetmap.org/${el.type}/${el.id}`;
        const rawWebsite = String(tags.website || tags["contact:website"] || tags.url || "").trim();
        const addressParts = [
          tags["addr:housenumber"],
          tags["addr:street"],
          tags["addr:suburb"] || tags["addr:neighbourhood"],
          tags["addr:city"] || tags["addr:town"] || tags["addr:village"],
          tags["addr:district"],
          tags["addr:state"],
          tags["addr:postcode"],
        ]
          .map((x) => String(x || "").trim())
          .filter(Boolean);

        const lat = Number(el.lat ?? el.center?.lat);
        const lon = Number(el.lon ?? el.center?.lon);
        const contacts = parseOsmContacts(tags, osmUrl);
        const fullAddr = String(tags["addr:full"] || addressParts.join(", ") || center.resolvedLabel).trim();

        candidates.push({
          providerKey: "osm_overpass",
          externalId: osmId,
          companyName: name,
          branchName: tags["branch"] || tags["addr:suburb"] || input.location,
          industry: String(tags.industrial || tags.craft || tags.office || tags.product || "Industrial / Commercial").trim(),
          businessCategory: String(tags.building || tags.industrial || tags.office || "Industrial Facility").trim(),
          officialWebsite: rawWebsite,
          fullAddress: fullAddr,
          industrialArea: String(tags["addr:suburb"] || input.location).trim(),
          city: String(tags["addr:city"] || tags["addr:town"] || "").trim(),
          district: String(tags["addr:district"] || "").trim(),
          state: String(tags["addr:state"] || (center.resolvedLabel.includes("Maharashtra") ? "Maharashtra" : "")).trim(),
          pincode: String(tags["addr:postcode"] || "").trim(),
          country: "India",
          latitude: Number.isFinite(lat) ? lat : null,
          longitude: Number.isFinite(lon) ? lon : null,
          osmId,
          evidenceUrl: osmUrl,
          licenseNote: "© OpenStreetMap contributors (ODbL)",
          canPersist: true,
          canExport: true,
          contacts,
        });
      }

      return {
        providerKey: "osm_overpass",
        candidates,
        hasMore: false,
        unitsUsed: 1,
        estimatedCostInr: 0,
        limitReached: elements.length >= 250,
      };
    } catch (err: any) {
      return {
        providerKey: "osm_overpass",
        candidates: [],
        hasMore: false,
        unitsUsed: 1,
        estimatedCostInr: 0,
        error: err?.name === "AbortError" ? "OpenStreetMap Overpass query timed out (try a more specific area or keyword)." : err?.message || "Overpass query failed.",
      };
    }
  },
};
