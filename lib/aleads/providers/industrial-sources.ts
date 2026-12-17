import { query } from "@/lib/db";
import type { DiscoveryProviderAdapter, ProviderSearchInput, ProviderSearchOutput } from "./types";
import type { DiscoveredBusinessCandidate, ExtractedContactCandidate } from "../types";
import { normalizeEmailLower, normalizePhoneE164 } from "@/lib/google-contacts";

export const INDUSTRIAL_DIRECTORY_RESOURCES = [
  {
    key: "midc_gis",
    name: "MIDC Land & Plot GIS Portal",
    url: "https://gis.midcindia.org/MIDCGISPortal/",
    automationStatus: "Manual Lookup / Authorized Import (No official public JSON API)",
    relevance: "Plot allottee & industrial estate zone maps across Maharashtra MIDCs",
  },
  {
    key: "mpcb",
    name: "Maharashtra Pollution Control Board (MPCB)",
    url: "https://www.mpcb.gov.in/consent-status/accessing-consent/Industry",
    automationStatus: "Manual Lookup / Authorized Import (Session/CAPTCHA protected)",
    relevance: "Manufacturing unit consent filings, plant locations & industry category",
  },
  {
    key: "mccia",
    name: "MCCIA Pune Chamber Directory",
    url: "https://www.mcciapune.com/",
    automationStatus: "Manual Lookup / Member Export Import",
    relevance: "Pune district industrial members & engineering manufacturers",
  },
  {
    key: "eprocure",
    name: "Government eProcurement (CPPP / Mahatenders)",
    url: "https://eprocure.gov.in/eprocure/app",
    automationStatus: "Manual Lookup / CSV Tender Import (CAPTCHA gated automated downloads)",
    relevance: "Public tenders for gates, rolling shutters, racking & warehouse fabrication",
  },
];

export const erpDirectoryProvider: DiscoveryProviderAdapter = {
  meta: {
    providerKey: "erp_directory",
    displayName: "Existing AVEN360 ERP Clients & CRM Matches",
    isPaidProvider: false,
    supportsAreaOnly: true,
    supportsKeyword: true,
    rateLimitSummary: "Internal Neon PostgreSQL query (bounded 100 rows)",
    costSummary: "INR 0 Free (Internal ERP data)",
    attributionRequirement: "Internal AVEN360 ERP Directory (AVEN brand authorized)",
    storageRightsSummary: "Fully owned internal business records",
    exportRightsSummary: "Authorized export per RBAC role permissions",
  },

  async testConnection() {
    try {
      const r = await query(`SELECT COUNT(*)::int AS c FROM clients`, []);
      return { ok: true, status: "connected", message: `Internal ERP directory online (${r?.rows?.[0]?.c || 0} client records).` };
    } catch (err: any) {
      return { ok: false, status: "error", message: err?.message || "ERP DB unreachable." };
    }
  },

  async search(input: ProviderSearchInput): Promise<ProviderSearchOutput> {
    const loc = input.location.trim().toLowerCase();
    const kws = (input.keywords || []).map((k) => k.trim().toLowerCase()).filter(Boolean);
    const params: any[] = [];
    const conds: string[] = [];

    if (loc) {
      params.push(`%${loc}%`);
      conds.push(`(LOWER(COALESCE(address,'')) LIKE $${params.length} OR LOWER(COALESCE(state,'')) LIKE $${params.length})`);
    }
    if (kws.length > 0) {
      const kwParts = kws.map((kw) => {
        params.push(`%${kw}%`);
        return `(LOWER(COALESCE(name,'')) LIKE $${params.length} OR LOWER(COALESCE(address,'')) LIKE $${params.length})`;
      });
      conds.push(`(${kwParts.join(" OR ")})`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const res = await query(
      `SELECT id, name, address, contact, email, gstin, state FROM clients ${where} ORDER BY name ASC LIMIT 80`,
      params
    ).catch(() => null);

    const candidates: DiscoveredBusinessCandidate[] = [];
    for (const row of res?.rows || []) {
      const contacts: ExtractedContactCandidate[] = [];
      const phone = normalizePhoneE164(row.contact);
      if (phone) {
        contacts.push({
          contactType: "phone",
          department: "General Office",
          contactValue: phone,
          normalizedValue: phone,
          verificationStatus: "Independently Confirmed",
          sourceName: "AVEN360 ERP Client Master",
          whatsappCapable: null,
        });
      }
      const email = normalizeEmailLower(row.email);
      if (email) {
        contacts.push({
          contactType: "email",
          department: "General Office",
          contactValue: email,
          normalizedValue: email,
          verificationStatus: "Independently Confirmed",
          sourceName: "AVEN360 ERP Client Master",
        });
      }

      candidates.push({
        providerKey: "erp_directory",
        externalId: String(row.id),
        companyName: String(row.name || "").trim(),
        branchName: input.location || "Registered Address",
        industry: "Existing Industrial Client",
        businessCategory: "ERP Verified Account",
        fullAddress: String(row.address || "").trim(),
        industrialArea: input.location || "",
        state: String(row.state || "").trim(),
        country: "India",
        licenseNote: "Internal AVEN360 ERP record",
        canPersist: true,
        canExport: true,
        contacts,
      });
    }

    return {
      providerKey: "erp_directory",
      candidates,
      hasMore: false,
      unitsUsed: 1,
      estimatedCostInr: 0,
    };
  },
};

export const industrialSourcesProvider: DiscoveryProviderAdapter = {
  meta: {
    providerKey: "industrial_sources",
    displayName: "Permitted Industrial & Tender Directories",
    isPaidProvider: false,
    supportsAreaOnly: true,
    supportsKeyword: true,
    rateLimitSummary: "Manual source registry + authorized CSV/XLSX import (zero CAPTCHA bypass)",
    costSummary: "INR 0 Free",
    attributionRequirement: "Public government/chamber source portals (manual review or authorized export)",
    storageRightsSummary: "Stores permitted user-imported public directory & tender entries",
    exportRightsSummary: "Permitted when authorized by import batch",
  },

  async testConnection() {
    return {
      ok: true,
      status: "ready",
      message: "Manual directory lookup links & authorized XLSX/CSV/Opportunity import ready (MIDC GIS, MPCB, MCCIA, eProcure).",
    };
  },

  async search(): Promise<ProviderSearchOutput> {
    // Public MIDC/MPCB/eProcure portals use interactive sessions or CAPTCHAs with no unauthenticated bulk JSON API.
    // We never bypass anti-bot protections or fabricate fake directory leads.
    return {
      providerKey: "industrial_sources",
      candidates: [],
      hasMore: false,
      unitsUsed: 0,
      estimatedCostInr: 0,
      warning: "MIDC GIS / MPCB / MCCIA / eProcure require interactive portal access (CAPTCHA/session gated); use curated lookup links or XLSX/CSV Import.",
    };
  },
};
