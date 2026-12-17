import crypto from "crypto";
import { withTransaction } from "@/lib/db-integrity";
import { createCentralNotification } from "@/lib/notifications";
import {
  ALeadsBrand,
  ALeadsBrandScope,
  DiscoveredBusinessCandidate,
  computeSalesPotentialHeuristic,
  extractDomainFromUrl,
  normalizeCompanyName,
} from "./types";

export interface IngestStats {
  recordsDiscovered: number;
  uniqueCompanies: number;
  newLeads: number;
  updatedBranches: number;
  duplicateCandidates: number;
  phonesAdded: number;
  emailsAdded: number;
  missingContacts: number;
}

function buildBranchKey(candidate: DiscoveredBusinessCandidate): string {
  const normName = normalizeCompanyName(candidate.companyName) || "unnamed";
  if (candidate.osmId) return `osm:${candidate.osmId}`;
  if (candidate.googlePlaceId) return `gplace:${candidate.googlePlaceId}`;
  const locPart = [candidate.industrialArea, candidate.city, candidate.pincode, candidate.fullAddress]
    .map((x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
    .filter(Boolean)
    .join("|")
    .slice(0, 80);
  const hash = crypto.createHash("sha256").update(`${normName}|${locPart}`).digest("hex").slice(0, 14);
  return `loc:${normName.slice(0, 32)}:${hash}`;
}

export async function ingestDiscoveredCandidates(
  candidates: DiscoveredBusinessCandidate[],
  opts: {
    brandScope: ALeadsBrandScope;
    actorEmail: string;
    actorUserId?: string;
    sourceTag?: string;
  }
): Promise<{ stats: IngestStats; leadIds: string[]; branchIds: string[] }> {
  const brands: ALeadsBrand[] =
    opts.brandScope === "BOTH" ? ["AVEN", "EVORA"] : [opts.brandScope];

  const stats: IngestStats = {
    recordsDiscovered: candidates.length,
    uniqueCompanies: 0,
    newLeads: 0,
    updatedBranches: 0,
    duplicateCandidates: 0,
    phonesAdded: 0,
    emailsAdded: 0,
    missingContacts: 0,
  };
  const createdLeadIds: string[] = [];
  const touchedBranchIds: string[] = [];
  const seenCompanyIds = new Set<string>();

  if (candidates.length === 0) {
    return { stats, leadIds: [], branchIds: [] };
  }

  await withTransaction(async (client) => {
    for (const cand of candidates) {
      const cleanName = String(cand.companyName || "").trim();
      if (!cleanName) continue;

      const normName = normalizeCompanyName(cleanName);
      const domain = extractDomainFromUrl(cand.officialWebsite);

      // 1. Canonical Company Match (name+domain or exact normalized name if domain unknown)
      let companyId: string | null = null;
      if (domain) {
        const cByDom = await client.query(
          `SELECT id FROM aleads_companies WHERE normalized_name = $1 AND company_domain = $2 LIMIT 1`,
          [normName, domain]
        );
        companyId = cByDom.rows[0]?.id || null;
      }
      if (!companyId) {
        const cByName = await client.query(
          `SELECT id, company_domain FROM aleads_companies WHERE normalized_name = $1 LIMIT 1`,
          [normName]
        );
        if (cByName.rows.length > 0 && (!domain || !cByName.rows[0].company_domain || cByName.rows[0].company_domain === domain)) {
          companyId = cByName.rows[0].id;
        }
      }
      if (!companyId) {
        companyId = `acomp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
        await client.query(
          `INSERT INTO aleads_companies (
             id, canonical_name, normalized_name, company_domain, industry, business_category, official_website
           ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            companyId,
            cleanName,
            normName || cleanName.toLowerCase(),
            domain,
            cand.industry || "",
            cand.businessCategory || "",
            (cand.canExport || cand.websiteVerified) ? cand.officialWebsite || "" : "",
          ]
        );
      } else if ((cand.canExport || cand.websiteVerified) && cand.officialWebsite) {
        await client.query(
          `UPDATE aleads_companies
           SET company_domain = COALESCE(NULLIF(company_domain, ''), $1),
               official_website = COALESCE(NULLIF(official_website, ''), $2),
               industry = COALESCE(NULLIF(industry, ''), $3),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [domain, cand.officialWebsite, cand.industry || "", companyId]
        );
      }
      seenCompanyIds.add(companyId);

      // 2. Branch Match by osm_id / google_place_id / branch_key (never merges distinct plants blindly!)
      let branchId: string | null = null;
      if (cand.osmId) {
        const r = await client.query(`SELECT id, manual_verified_at FROM aleads_branches WHERE osm_id = $1 LIMIT 1`, [cand.osmId]);
        branchId = r.rows[0]?.id || null;
      }
      if (!branchId && cand.googlePlaceId) {
        const r = await client.query(`SELECT id FROM aleads_branches WHERE google_place_id = $1 LIMIT 1`, [cand.googlePlaceId]);
        branchId = r.rows[0]?.id || null;
      }
      const bKey = buildBranchKey(cand);
      if (!branchId) {
        const r = await client.query(`SELECT id FROM aleads_branches WHERE branch_key = $1 LIMIT 1`, [bKey]);
        branchId = r.rows[0]?.id || null;
      }

      const confScore = Math.min(
        95,
        Math.max(
          25,
          25 +
            (cand.fullAddress ? 15 : 0) +
            (cand.officialWebsite ? 15 : 0) +
            (cand.contacts.some((c) => c.contactType === "phone") ? 20 : 0) +
            (cand.contacts.some((c) => c.contactType === "email") ? 20 : 0)
        )
      );

      if (!branchId) {
        branchId = `abrn_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
        await client.query(
          `INSERT INTO aleads_branches (
             id, company_id, branch_name, branch_key, full_address, industrial_area, city, district,
             state, pincode, country, latitude, longitude, osm_id, google_place_id, google_maps_uri,
             google_business_status, google_restricted_meta, google_cache_expires_at, data_confidence
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20)`,
          [
            branchId,
            companyId,
            cand.branchName || cand.industrialArea || cand.city || "Main Unit",
            bKey,
            cand.fullAddress || "",
            cand.industrialArea || "",
            cand.city || "",
            cand.district || "",
            cand.state || "",
            cand.pincode || "",
            cand.country || "India",
            cand.latitude ?? null,
            cand.longitude ?? null,
            cand.osmId || "",
            cand.googlePlaceId || "",
            cand.googleMapsUri || "",
            cand.googleBusinessStatus || "",
            JSON.stringify(cand.restrictedMeta || {}),
            cand.googlePlaceId ? new Date(Date.now() + 25 * 24 * 3600 * 1000).toISOString() : null,
            confScore,
          ]
        );
      } else {
        // Preserve manual_verified edits! Only fill blanks or update provider metadata safely
        await client.query(
          `UPDATE aleads_branches
           SET full_address = CASE WHEN manual_verified_at IS NOT NULL THEN full_address ELSE COALESCE(NULLIF(full_address, ''), $1) END,
               industrial_area = COALESCE(NULLIF(industrial_area, ''), $2),
               city = COALESCE(NULLIF(city, ''), $3),
               state = COALESCE(NULLIF(state, ''), $4),
               pincode = COALESCE(NULLIF(pincode, ''), $5),
               osm_id = COALESCE(NULLIF(osm_id, ''), $6),
               google_place_id = COALESCE(NULLIF(google_place_id, ''), $7),
               google_maps_uri = COALESCE(NULLIF(google_maps_uri, ''), $8),
               google_restricted_meta = CASE WHEN $9::jsonb <> '{}'::jsonb THEN $9::jsonb ELSE google_restricted_meta END,
               data_confidence = GREATEST(data_confidence, $10),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $11`,
          [
            cand.fullAddress || "",
            cand.industrialArea || "",
            cand.city || "",
            cand.state || "",
            cand.pincode || "",
            cand.osmId || "",
            cand.googlePlaceId || "",
            cand.googleMapsUri || "",
            JSON.stringify(cand.restrictedMeta || {}),
            confScore,
            branchId,
          ]
        );
        stats.updatedBranches++;
      }
      touchedBranchIds.push(branchId);

      // Check potential same-company-different-address or matching-phone duplicate candidate for human review
      const otherBranches = await client.query(
        `SELECT id, branch_name, full_address FROM aleads_branches WHERE company_id = $1 AND id <> $2 LIMIT 5`,
        [companyId, branchId]
      );
      for (const ob of otherBranches.rows) {
        await client.query(
          `INSERT INTO aleads_duplicate_candidates (id, primary_branch_id, duplicate_branch_id, match_reason, confidence)
           VALUES ($1, $2, $3, $4, 68)
           ON CONFLICT (primary_branch_id, duplicate_branch_id) DO NOTHING`,
          [
            `adup_${crypto.randomBytes(5).toString("hex")}`,
            ob.id,
            branchId,
            `Same canonical company '${cleanName}' at separate location (${cand.industrialArea || cand.fullAddress || "branch"}). Review whether distinct plant or duplicate.`,
          ]
        );
        stats.duplicateCandidates++;
      }

      // 3. Upsert Contacts safely (respects suppression, manual overrides, and NEVER equates public listing with marketing consent)
      let hasPhone = false;
      let hasEmail = false;
      for (const ct of cand.contacts || []) {
        if (!ct.normalizedValue) continue;
        const supRes = await client.query(
          `SELECT 1 FROM aleads_suppression WHERE normalized_value = $1 AND (channel = 'all' OR channel = $2) LIMIT 1`,
          [ct.normalizedValue, ct.contactType === "phone" ? "whatsapp" : "email"]
        );
        const isSuppressed = supRes.rows.length > 0;
        const explicitEligible = !isSuppressed && Boolean(ct.marketingEligible);
        const waConsent = isSuppressed ? "opted_out" : (ct.whatsappConsent || "unknown");
        const emConsent = isSuppressed ? "opted_out" : (ct.emailConsent || "unknown");
        const consentBasis = isSuppressed
          ? "Suppressed / Opted Out"
          : (ct.consentBasis || "Publicly Listed (Not Consented)");

        const ctId = `act_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
        const insCt = await client.query(
          `INSERT INTO aleads_contacts (
             id, branch_id, contact_type, department, contact_person, contact_value, normalized_value,
             whatsapp_capable, verification_status, source_name, source_url, marketing_eligible, consent_basis,
             whatsapp_consent, email_consent, suppressed, is_restricted_source
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (branch_id, contact_type, normalized_value) DO UPDATE
             SET last_checked_at = CURRENT_TIMESTAMP,
                 suppressed = aleads_contacts.suppressed OR EXCLUDED.suppressed,
                 marketing_eligible = CASE
                   WHEN (aleads_contacts.suppressed OR EXCLUDED.suppressed) THEN false
                   WHEN aleads_contacts.is_manual_override THEN aleads_contacts.marketing_eligible
                   ELSE aleads_contacts.marketing_eligible AND NOT EXCLUDED.suppressed
                 END,
                 whatsapp_consent = CASE
                   WHEN (aleads_contacts.suppressed OR EXCLUDED.suppressed) THEN 'opted_out'
                   WHEN aleads_contacts.is_manual_override THEN aleads_contacts.whatsapp_consent
                   ELSE aleads_contacts.whatsapp_consent
                 END,
                 email_consent = CASE
                   WHEN (aleads_contacts.suppressed OR EXCLUDED.suppressed) THEN 'opted_out'
                   WHEN aleads_contacts.is_manual_override THEN aleads_contacts.email_consent
                   ELSE aleads_contacts.email_consent
                 END,
                 updated_at = CURRENT_TIMESTAMP
           RETURNING (xmax = 0) AS inserted`,
          [
            ctId,
            branchId,
            ct.contactType,
            ct.department || "General Office",
            ct.contactPerson || "",
            ct.contactValue,
            ct.normalizedValue,
            ct.whatsappCapable ?? null,
            ct.verificationStatus || "Listed by Source",
            ct.sourceName || cand.providerKey,
            ct.sourceUrl || cand.evidenceUrl || "",
            explicitEligible,
            consentBasis,
            waConsent,
            emConsent,
            isSuppressed,
            Boolean(ct.isRestrictedSource),
          ]
        );
        if (ct.contactType === "phone") {
          hasPhone = true;
          if (insCt.rows[0]?.inserted) stats.phonesAdded++;
        }
        if (ct.contactType === "email") {
          hasEmail = true;
          if (insCt.rows[0]?.inserted) stats.emailsAdded++;
        }
      }
      if (!hasPhone && !hasEmail) stats.missingContacts++;

      // 4. Record Provenance Evidence
      await client.query(
        `INSERT INTO aleads_source_evidence (id, branch_id, provider_key, external_id, evidence_url, raw_summary, license_note, can_persist, can_export)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
        [
          `aev_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
          branchId,
          cand.providerKey,
          cand.externalId || "",
          cand.evidenceUrl || "",
          JSON.stringify({ name: cleanName, area: cand.industrialArea || "", sourceTag: opts.sourceTag || "" }),
          cand.licenseNote,
          cand.canPersist,
          cand.canExport,
        ]
      );

      // 5. Brand-Isolated Lead Upsert (NEVER overwrites stage/notes/assigned employee on repeat searches!)
      for (const brand of brands) {
        const potential = computeSalesPotentialHeuristic(brand, {
          industry: cand.industry,
          category: cand.businessCategory,
          companyName: cleanName,
          industrialArea: cand.industrialArea,
        });
        const newLeadId = `al_${brand.toLowerCase()}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
        const lRes = await client.query(
          `INSERT INTO aleads_leads (
             id, branch_id, brand, lead_stage, sales_potential_score, sales_potential_reason,
             product_interest, created_by
           ) VALUES ($1,$2,$3,'New',$4,$5,$6,$7)
           ON CONFLICT (branch_id, brand) DO UPDATE
             SET updated_at = CURRENT_TIMESTAMP
           RETURNING id, (xmax = 0) AS inserted`,
          [
            newLeadId,
            branchId,
            brand,
            potential.score,
            potential.reason,
            brand === "AVEN" ? "Gates / Doors / Shutters / Barriers" : "Racking / Conveyors / Material Handling",
            opts.actorEmail,
          ]
        );
        const leadId = lRes.rows[0]?.id;
        if (leadId) {
          createdLeadIds.push(leadId);
          if (lRes.rows[0]?.inserted) {
            stats.newLeads++;
            await client.query(
              `INSERT INTO aleads_activities (id, lead_id, brand, activity_type, summary, actor_user_id, actor_name)
               VALUES ($1,$2,$3,'discovered',$4,$5,$6)`,
              [
                `aact_${crypto.randomBytes(5).toString("hex")}`,
                leadId,
                brand,
                `Discovered via ${cand.providerKey}${cand.evidenceUrl ? ` (${cand.evidenceUrl})` : ""}`,
                opts.actorUserId || null,
                opts.actorEmail,
              ]
            );
          }
        }
      }
    }
  });

  stats.uniqueCompanies = seenCompanyIds.size;
  return { stats, leadIds: createdLeadIds, branchIds: touchedBranchIds };
}

export async function notifyALeadsUser(params: {
  targetUserId: string;
  title: string;
  message: string;
  linkRef?: string;
  recordRef?: string;
  createdByUserId?: string;
}) {
  return createCentralNotification({
    targetUserId: params.targetUserId,
    title: params.title,
    message: params.message,
    module: "aleads",
    category: "system",
    linkView: "aleads",
    linkRef: params.linkRef,
    recordRef: params.recordRef,
    createdByUserId: params.createdByUserId,
  });
}
