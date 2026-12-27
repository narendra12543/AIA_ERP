import crypto from "crypto";
import type { PoolClient } from "pg";
import { query, initDb } from "./db";
import { CompanyProfile, CompanySnapshot } from "./types";
import {
  applyNinePresetFields,
  extractNinePresetFields,
  formatCompanyNumberPrefixes,
  getFallbackDefaultCompany,
  isProfilePermittedForUser,
  toCompanySnapshot,
  validateCompanyProfileInput,
  validateGstTaxInvoiceNumber,
} from "./company-profiles";
import { getCurrentBusinessDate, getCurrentFY, getFYFromDate, normalizeFYCode, toShortFY } from "./financial-year";

export type QueryRunner = {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
};

async function runQuery(sql: string, params: any[], runner?: QueryRunner): Promise<{ rows: any[] }> {
  if (runner) {
    return runner.query(sql, params);
  }
  const res = await query(sql, params);
  return res || { rows: [] };
}

export async function companyProfilesTableExists(runner?: QueryRunner): Promise<boolean> {
  try {
    const res = await runQuery(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'company_profiles'`,
      [],
      runner
    );
    return res.rows.length > 0;
  } catch {
    return false;
  }
}

export function rowToCompanyProfile(row: any): CompanyProfile {
  const data = row?.data && typeof row.data === "object" ? row.data : {};
  return {
    ...data,
    id: String(row.id),
    profile_code: String(row.profile_code || data.profile_code || "AIA"),
    name: String(row.name ?? data.name ?? ""),
    legal_name: String(row.legal_name ?? data.legal_name ?? row.name ?? data.name ?? ""),
    tagline: String(row.tagline ?? data.tagline ?? ""),
    address: String(row.address ?? data.address ?? ""),
    city: String(row.city ?? data.city ?? ""),
    state: String(row.state ?? data.state ?? "27-Maharashtra"),
    state_code: String(row.state_code ?? data.state_code ?? "27"),
    pincode: String(row.pincode ?? data.pincode ?? ""),
    country: String(row.country ?? data.country ?? "India"),
    phone: String(row.phone ?? data.phone ?? ""),
    email: String(row.email ?? data.email ?? ""),
    website: String(row.website ?? data.website ?? ""),
    gstin: String(row.gstin ?? data.gstin ?? ""),
    pan: String(row.pan ?? data.pan ?? ""),
    logo_url: String(row.logo_url || data.logo_url || (row.id === "primary" ? "/assets/logo.png" : "")),
    logo_public_id: String(row.logo_public_id ?? data.logo_public_id ?? ""),
    logo_version: Number(row.logo_version ?? data.logo_version ?? 1) || 1,
    logo_updated_at: row.logo_updated_at ? new Date(row.logo_updated_at).toISOString() : data.logo_updated_at || null,
    signature_url: String(row.signature_url ?? data.signature_url ?? ""),
    stamp_url: String(row.stamp_url ?? data.stamp_url ?? ""),
    bank_name: String(row.bank_name ?? data.bank_name ?? ""),
    account_name: String(row.account_name ?? data.account_name ?? ""),
    account_no: String(row.account_no ?? data.account_no ?? ""),
    ifsc: String(row.ifsc ?? data.ifsc ?? ""),
    branch: String(row.branch ?? data.branch ?? ""),
    upi_id: String(row.upi_id ?? data.upi_id ?? ""),
    terms_warranty: String(row.terms_warranty ?? data.terms_warranty ?? ""),
    quotation_prefix: String(row.quotation_prefix ?? data.quotation_prefix ?? "AIA"),
    pi_prefix: String(row.pi_prefix ?? data.pi_prefix ?? "Sale_Order_"),
    ti_prefix: String(row.ti_prefix ?? data.ti_prefix ?? "AIA"),
    po_prefix: String(row.po_prefix ?? data.po_prefix ?? "PO"),
    ti_gstin_shared_series: row.ti_gstin_shared_series !== undefined ? Boolean(row.ti_gstin_shared_series) : true,
    is_default: Boolean(row.is_default),
    is_active: row.is_active !== false,
    allowed_roles: Array.isArray(row.allowed_roles) ? row.allowed_roles : [],
    created_at: row.created_at ? new Date(row.created_at).toISOString() : undefined,
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
}

export async function getLegacyPrimaryCompanyServer(runner?: QueryRunner): Promise<CompanyProfile> {
  const fallback = getFallbackDefaultCompany();
  try {
    const res = await runQuery(`SELECT data FROM company_info WHERE id = 'primary' LIMIT 1`, [], runner);
    if (res.rows.length > 0 && res.rows[0].data) {
      return {
        ...fallback,
        ...res.rows[0].data,
        id: "primary",
        is_default: true,
        is_active: true,
        logo_url: res.rows[0].data.logo_url || "/assets/logo.png",
      };
    }
  } catch {}
  return fallback;
}

export async function listCompanyProfilesServer(options: {
  includeInactive?: boolean;
  search?: string;
  userRole?: string | null;
  isAdmin?: boolean;
  runner?: QueryRunner;
} = {}): Promise<CompanyProfile[]> {
  await initDb();
  const hasTable = await companyProfilesTableExists(options.runner);
  if (!hasTable) {
    const legacy = await getLegacyPrimaryCompanyServer(options.runner);
    return [legacy];
  }

  const res = await runQuery(
    `SELECT * FROM company_profiles ORDER BY is_default DESC, is_active DESC, name ASC`,
    [],
    options.runner
  );
  let items = res.rows.map(rowToCompanyProfile);

  if (items.length === 0) {
    items = [await getLegacyPrimaryCompanyServer(options.runner)];
  }

  if (!options.includeInactive) {
    items = items.filter((p) => p.is_active !== false);
  }
  if (!options.isAdmin && options.userRole) {
    items = items.filter((p) => isProfilePermittedForUser(p, options.userRole));
  }
  if (options.search && options.search.trim()) {
    const q = options.search.trim().toLowerCase();
    items = items.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.legal_name || "").toLowerCase().includes(q) ||
        (p.profile_code || "").toLowerCase().includes(q) ||
        (p.gstin || "").toLowerCase().includes(q) ||
        (p.email || "").toLowerCase().includes(q)
    );
  }
  return items;
}

export async function getCompanyProfileByIdServer(
  id: string,
  runner?: QueryRunner
): Promise<CompanyProfile | null> {
  await initDb();
  const hasTable = await companyProfilesTableExists(runner);
  if (!hasTable) {
    if (id === "primary") return getLegacyPrimaryCompanyServer(runner);
    return null;
  }
  const res = await runQuery(`SELECT * FROM company_profiles WHERE id = $1 LIMIT 1`, [id], runner);
  if (res.rows.length > 0) return rowToCompanyProfile(res.rows[0]);
  if (id === "primary") return getLegacyPrimaryCompanyServer(runner);
  return null;
}

export async function getDefaultCompanyProfileServer(runner?: QueryRunner): Promise<CompanyProfile> {
  await initDb();
  const hasTable = await companyProfilesTableExists(runner);
  if (!hasTable) return getLegacyPrimaryCompanyServer(runner);
  const res = await runQuery(
    `SELECT * FROM company_profiles WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`,
    [],
    runner
  );
  if (res.rows.length > 0) return rowToCompanyProfile(res.rows[0]);
  return getLegacyPrimaryCompanyServer(runner);
}

export async function syncPrimaryLegacyCompanyInfo(
  profile: CompanyProfile,
  client: QueryRunner
): Promise<void> {
  if (profile.id !== "primary" && !profile.is_default) return;
  // Keep legacy company_info synced with the active default company profile (or primary when no override)
  if (profile.is_default || profile.id === "primary") {
    const legacyPayload = {
      id: profile.id,
      name: profile.name,
      legal_name: profile.legal_name,
      tagline: profile.tagline,
      address: profile.address,
      phone: profile.phone,
      email: profile.email,
      website: profile.website,
      gstin: profile.gstin,
      pan: profile.pan,
      state: profile.state,
      bank_name: profile.bank_name,
      account_name: profile.account_name,
      account_no: profile.account_no,
      ifsc: profile.ifsc,
      branch: profile.branch,
      terms_warranty: profile.terms_warranty,
      logo_url: profile.logo_url || "/assets/logo.png",
    };
    await client.query(
      `INSERT INTO company_info (id, name, gstin, pan, data, updated_at)
       VALUES ('primary', $1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         gstin = EXCLUDED.gstin,
         pan = EXCLUDED.pan,
         data = EXCLUDED.data,
         updated_at = CURRENT_TIMESTAMP`,
      [profile.name, profile.gstin, profile.pan, JSON.stringify(legacyPayload)]
    );
  }
}

export async function isCompanyProfileReferenced(
  companyId: string,
  runner?: QueryRunner
): Promise<{ referenced: boolean; counts: { quotes: number; purchaseOrders: number; financeOrders: number } }> {
  if (companyId === "primary") {
    return { referenced: true, counts: { quotes: 1, purchaseOrders: 0, financeOrders: 0 } };
  }
  const qRes = await runQuery(
    `SELECT COUNT(*)::int AS cnt FROM quotes WHERE issuing_company_id = $1 OR data->>'branding_preset_id' = $1`,
    [companyId],
    runner
  );
  const poRes = await runQuery(
    `SELECT COUNT(*)::int AS cnt FROM purchase_orders WHERE issuing_company_id = $1 OR data->>'branding_preset_id' = $1`,
    [companyId],
    runner
  );
  const foRes = await runQuery(
    `SELECT COUNT(*)::int AS cnt FROM finance_orders WHERE issuing_company_id = $1`,
    [companyId],
    runner
  );
  const quotes = Number(qRes.rows[0]?.cnt || 0);
  const purchaseOrders = Number(poRes.rows[0]?.cnt || 0);
  const financeOrders = Number(foRes.rows[0]?.cnt || 0);
  return {
    referenced: quotes + purchaseOrders + financeOrders > 0,
    counts: { quotes, purchaseOrders, financeOrders },
  };
}

export async function resolveDocumentIssuingSnapshot(
  params: {
    requestedCompanyId?: string | null;
    brandingPresetId?: string | null;
    existingDoc?: { issuing_company_id?: string | null; branding_preset_id?: string | null; company_snapshot?: CompanySnapshot | null } | null;
    preserveExistingSnapshot?: boolean;
    userRole?: string | null;
    isAdmin?: boolean;
    runner?: QueryRunner;
  }
): Promise<{
  company: CompanyProfile;
  issuing_company_id: string;
  branding_preset_id: string;
  company_snapshot: CompanySnapshot;
}> {
  // If preserving immutable snapshot of an existing finalized/saved document and preset/company didn't explicitly switch:
  if (
    params.preserveExistingSnapshot &&
    params.existingDoc?.company_snapshot &&
    params.existingDoc.company_snapshot.name &&
    (!params.requestedCompanyId || params.requestedCompanyId === params.existingDoc.issuing_company_id) &&
    (!params.brandingPresetId || params.brandingPresetId === (params.existingDoc.branding_preset_id || params.existingDoc.issuing_company_id))
  ) {
    const snap = params.existingDoc.company_snapshot;
    const company: CompanyProfile = {
      ...getFallbackDefaultCompany(),
      ...snap,
      id: String(snap.id || params.existingDoc.issuing_company_id || "primary"),
      profile_code: String(snap.profile_code || "AIA"),
      is_default: Boolean(snap.is_default),
      is_active: snap.is_active !== false,
    };
    return {
      company,
      issuing_company_id: company.id,
      branding_preset_id: String(params.existingDoc.branding_preset_id || params.existingDoc.issuing_company_id || "primary"),
      company_snapshot: snap,
    };
  }

  const basePrimary = await getDefaultCompanyProfileServer(params.runner);
  let issuingCompanyId = params.existingDoc?.issuing_company_id || basePrimary.id || "primary";

  if (params.requestedCompanyId && params.requestedCompanyId !== issuingCompanyId) {
    const reqComp = await getCompanyProfileByIdServer(params.requestedCompanyId, params.runner);
    if (!reqComp) {
      throw new Error(`Issuing company profile "${params.requestedCompanyId}" was not found.`);
    }
    if (reqComp.is_active === false && params.existingDoc?.issuing_company_id !== reqComp.id) {
      throw new Error(`Issuing company profile "${reqComp.name}" is inactive and cannot be selected for new documents.`);
    }
    if (
      !params.isAdmin &&
      params.userRole &&
      Array.isArray(reqComp.allowed_roles) &&
      reqComp.allowed_roles.length > 0 &&
      params.existingDoc?.issuing_company_id !== reqComp.id
    ) {
      const ok = reqComp.allowed_roles.some(
        (r) => String(r).toLowerCase() === String(params.userRole).toLowerCase()
      );
      if (!ok) {
        throw new Error(`Forbidden: Your role (${params.userRole}) is not permitted to issue documents under ${reqComp.name}.`);
      }
    }
    issuingCompanyId = reqComp.id;
  }

  const targetPresetId = params.brandingPresetId || params.requestedCompanyId || params.existingDoc?.branding_preset_id || issuingCompanyId || "primary";
  let selectedPreset: CompanyProfile | null = null;
  if (targetPresetId) {
    selectedPreset = await getCompanyProfileByIdServer(targetPresetId, params.runner);
    if (!selectedPreset && params.brandingPresetId) {
      throw new Error(`Branding preset "${params.brandingPresetId}" was not found.`);
    }
    if (
      selectedPreset &&
      selectedPreset.is_active === false &&
      params.existingDoc?.branding_preset_id !== selectedPreset.id &&
      params.existingDoc?.issuing_company_id !== selectedPreset.id
    ) {
      throw new Error(`Preset "${selectedPreset.name}" is inactive.`);
    }
    if (
      selectedPreset &&
      !params.isAdmin &&
      params.userRole &&
      Array.isArray(selectedPreset.allowed_roles) &&
      selectedPreset.allowed_roles.length > 0 &&
      params.existingDoc?.branding_preset_id !== selectedPreset.id
    ) {
      const ok = selectedPreset.allowed_roles.some(
        (r) => String(r).toLowerCase() === String(params.userRole).toLowerCase()
      );
      if (!ok) {
        throw new Error(`Forbidden: Your role (${params.userRole}) is not permitted to use preset ${selectedPreset.name}.`);
      }
    }
  }

  const effectiveProfile: CompanyProfile = selectedPreset
    ? { ...(applyNinePresetFields(basePrimary, selectedPreset) as CompanyProfile), id: issuingCompanyId }
    : basePrimary;

  return {
    company: effectiveProfile,
    issuing_company_id: issuingCompanyId,
    branding_preset_id: selectedPreset?.id || basePrimary.id || "primary",
    company_snapshot: toCompanySnapshot(effectiveProfile),
  };
}

export async function createCompanyProfileServer(
  rawBody: Record<string, any>,
  actorEmail: string,
  client: PoolClient
): Promise<CompanyProfile> {
  const isPresetOnly = rawBody.preset_nine_fields_only === true || !rawBody.id;
  const basePrimary = await getDefaultCompanyProfileServer(client);
  const nineInput = extractNinePresetFields({ ...basePrimary, ...rawBody });
  const mergedForValidation = isPresetOnly
    ? {
        ...basePrimary,
        ...nineInput,
        preset_label: String(rawBody.preset_label || rawBody.name || nineInput.name || "").trim(),
        profile_code:
          rawBody.profile_code ||
          `PR_${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
        is_default: false,
        is_active: rawBody.is_active !== false,
        allowed_roles: Array.isArray(rawBody.allowed_roles) ? rawBody.allowed_roles : [],
      }
    : rawBody;

  const { valid, errors, normalized } = validateCompanyProfileInput(mergedForValidation, {
    isCreate: true,
    presetNineFieldsOnly: isPresetOnly,
  });
  if (!valid) {
    throw new Error(errors[0] || "Invalid company profile data.");
  }

  const id = String(rawBody.id || "").trim() || `cmp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  if (normalized.is_default && !isPresetOnly) {
    await client.query(`UPDATE company_profiles SET is_default = false, updated_at = CURRENT_TIMESTAMP WHERE is_default = true`);
  }

  const profileData: CompanyProfile & { preset_label?: string } = {
    ...(normalized as CompanyProfile),
    id,
    profile_code: normalized.profile_code || id.toUpperCase().slice(0, 12),
    is_default: isPresetOnly ? false : Boolean(normalized.is_default),
    is_active: normalized.is_active !== false,
    ...(String(rawBody.preset_label || "").trim() ? { preset_label: String(rawBody.preset_label).trim() } : {}),
  };

  const res = await client.query(
    `INSERT INTO company_profiles (
      id, profile_code, name, legal_name, tagline, address, city, state, state_code, pincode, country,
      phone, email, website, gstin, pan, logo_url, logo_public_id, logo_version, signature_url, stamp_url,
      bank_name, account_name, account_no, ifsc, branch, upi_id, terms_warranty,
      quotation_prefix, pi_prefix, ti_prefix, po_prefix, ti_gstin_shared_series,
      is_default, is_active, allowed_roles, data, created_by, updated_by
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
      $12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
      $22,$23,$24,$25,$26,$27,$28,
      $29,$30,$31,$32,$33,
      $34,$35,$36,$37,$38,$38
    ) RETURNING *`,
    [
      profileData.id,
      profileData.profile_code,
      profileData.name,
      profileData.legal_name,
      profileData.tagline || "",
      profileData.address || "",
      profileData.city || "",
      profileData.state || "27-Maharashtra",
      profileData.state_code || "27",
      profileData.pincode || "",
      profileData.country || "India",
      profileData.phone || "",
      profileData.email || "",
      profileData.website || "",
      profileData.gstin || "",
      profileData.pan || "",
      profileData.logo_url || "",
      profileData.logo_public_id || "",
      profileData.logo_version || 1,
      profileData.signature_url || "",
      profileData.stamp_url || "",
      profileData.bank_name || "",
      profileData.account_name || "",
      profileData.account_no || "",
      profileData.ifsc || "",
      profileData.branch || "",
      profileData.upi_id || "",
      profileData.terms_warranty || "",
      profileData.quotation_prefix || "AIA",
      profileData.pi_prefix || "Sale_Order_",
      profileData.ti_prefix || "AIA",
      profileData.po_prefix || "PO",
      profileData.ti_gstin_shared_series !== false,
      profileData.is_default,
      profileData.is_active,
      JSON.stringify(profileData.allowed_roles || []),
      JSON.stringify(profileData),
      actorEmail,
    ]
  );

  const created = rowToCompanyProfile(res.rows[0]);
  await syncPrimaryLegacyCompanyInfo(created, client);
  return created;
}

export async function updateCompanyProfileServer(
  id: string,
  rawBody: Record<string, any>,
  actorEmail: string,
  client: PoolClient
): Promise<CompanyProfile> {
  const existing = await getCompanyProfileByIdServer(id, client);
  if (!existing) {
    throw new Error("Company profile not found.");
  }

  const basePrimary = id === "primary" ? existing : await getDefaultCompanyProfileServer(client);
  const isPresetNineOnly = rawBody.preset_nine_fields_only === true || (id !== "primary" && !existing.is_default);
  const merged = isPresetNineOnly
    ? {
        ...basePrimary,
        ...extractNinePresetFields({ ...existing, ...rawBody }),
        id,
        profile_code: existing.profile_code,
        is_default: existing.is_default,
        is_active: existing.is_active,
        allowed_roles: existing.allowed_roles,
        ...(rawBody.preset_label !== undefined
          ? { preset_label: String(rawBody.preset_label || "").trim() }
          : (existing as any).preset_label
          ? { preset_label: (existing as any).preset_label }
          : {}),
      }
    : { ...existing, ...rawBody, id };

  const { valid, errors, normalized } = validateCompanyProfileInput(merged, {
    isCreate: false,
    presetNineFieldsOnly: isPresetNineOnly,
  });
  if (!valid) {
    throw new Error(errors[0] || "Invalid company profile data.");
  }

  // Never deactivate the sole default profile directly unless another default exists or is toggled first
  if (existing.is_default && normalized.is_active === false) {
    throw new Error("Cannot deactivate the default issuing company profile. Set another active company as default first.");
  }

  if (normalized.is_default && !existing.is_default && !isPresetNineOnly) {
    await client.query(`UPDATE company_profiles SET is_default = false, updated_at = CURRENT_TIMESTAMP WHERE is_default = true AND id <> $1`, [id]);
  }

  const logoChanged =
    !isPresetNineOnly &&
    rawBody.logo_url !== undefined &&
    String(rawBody.logo_url || "") !== String(existing.logo_url || "");
  const nextLogoVersion = logoChanged ? (existing.logo_version || 1) + 1 : existing.logo_version || 1;

  const updatedProfile: CompanyProfile & { preset_label?: string } = {
    ...existing,
    ...(normalized as CompanyProfile),
    id,
    profile_code: normalized.profile_code || existing.profile_code || "AIA",
    logo_version: nextLogoVersion,
    is_default: isPresetNineOnly ? existing.is_default : rawBody.is_default !== undefined ? Boolean(rawBody.is_default) : existing.is_default,
    is_active: isPresetNineOnly ? existing.is_active : rawBody.is_active !== undefined ? Boolean(rawBody.is_active) : existing.is_active,
    ...((merged as any).preset_label ? { preset_label: (merged as any).preset_label } : {}),
  };

  const res = await client.query(
    `UPDATE company_profiles SET
      profile_code = $2,
      name = $3,
      legal_name = $4,
      tagline = $5,
      address = $6,
      city = $7,
      state = $8,
      state_code = $9,
      pincode = $10,
      country = $11,
      phone = $12,
      email = $13,
      website = $14,
      gstin = $15,
      pan = $16,
      logo_url = $17,
      logo_public_id = $18,
      logo_version = $19,
      logo_updated_at = CASE WHEN $17 <> COALESCE(logo_url, '') THEN CURRENT_TIMESTAMP ELSE logo_updated_at END,
      signature_url = $20,
      stamp_url = $21,
      bank_name = $22,
      account_name = $23,
      account_no = $24,
      ifsc = $25,
      branch = $26,
      upi_id = $27,
      terms_warranty = $28,
      quotation_prefix = $29,
      pi_prefix = $30,
      ti_prefix = $31,
      po_prefix = $32,
      ti_gstin_shared_series = $33,
      is_default = $34,
      is_active = $35,
      allowed_roles = $36,
      data = $37,
      updated_by = $38,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [
      id,
      updatedProfile.profile_code,
      updatedProfile.name,
      updatedProfile.legal_name,
      updatedProfile.tagline || "",
      updatedProfile.address || "",
      updatedProfile.city || "",
      updatedProfile.state || "27-Maharashtra",
      updatedProfile.state_code || "27",
      updatedProfile.pincode || "",
      updatedProfile.country || "India",
      updatedProfile.phone || "",
      updatedProfile.email || "",
      updatedProfile.website || "",
      updatedProfile.gstin || "",
      updatedProfile.pan || "",
      updatedProfile.logo_url || "",
      updatedProfile.logo_public_id || "",
      updatedProfile.logo_version || 1,
      updatedProfile.signature_url || "",
      updatedProfile.stamp_url || "",
      updatedProfile.bank_name || "",
      updatedProfile.account_name || "",
      updatedProfile.account_no || "",
      updatedProfile.ifsc || "",
      updatedProfile.branch || "",
      updatedProfile.upi_id || "",
      updatedProfile.terms_warranty || "",
      updatedProfile.quotation_prefix || "AIA",
      updatedProfile.pi_prefix || "Sale_Order_",
      updatedProfile.ti_prefix || "AIA",
      updatedProfile.po_prefix || "PO",
      updatedProfile.ti_gstin_shared_series !== false,
      updatedProfile.is_default,
      updatedProfile.is_active,
      JSON.stringify(updatedProfile.allowed_roles || []),
      JSON.stringify(updatedProfile),
      actorEmail,
    ]
  );

  const saved = res.rows.length > 0 ? rowToCompanyProfile(res.rows[0]) : updatedProfile;
  await syncPrimaryLegacyCompanyInfo(saved, client);
  return saved;
}

/**
 * Atomic, concurrency-safe FY-aware & Company/GSTIN-scoped document number allocation.
 * Must be executed inside an active PostgreSQL transaction (`withTransaction`).
 */
export async function allocateCompanyDocumentNumber(
  client: PoolClient,
  params: {
    companyId?: string | null;
    docType: "quotation" | "pi" | "tax_invoice" | "po";
    dateStr?: string;
  }
): Promise<{ number: string; counterKey: string; company: CompanyProfile }> {
  const company = params.companyId
    ? (await getCompanyProfileByIdServer(params.companyId, client)) || (await getDefaultCompanyProfileServer(client))
    : await getDefaultCompanyProfileServer(client);

  const refDate = params.dateStr || getCurrentBusinessDate();
  const rawFy = getFYFromDate(refDate);
  const fyFull = normalizeFYCode(rawFy) === "ALL" ? getCurrentFY() : normalizeFYCode(rawFy);
  const prefixes = formatCompanyNumberPrefixes(company, fyFull);
  const poYear = String((refDate || "").slice(0, 4) || new Date().getFullYear());

  if (params.docType === "quotation") {
    const prefix = prefixes.quotationPrefix;
    const defaultSeed = company.id === "primary" ? 100 : 0;
    const counterKey = `quote:${company.id}:${fyFull}`;

    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [counterKey]);

    const existingQuotes = await client.query(
      `SELECT quotation_no FROM quotes WHERE quotation_no LIKE $1`,
      [`${prefix}%`]
    );
    let maxExisting = defaultSeed;
    for (const r of existingQuotes.rows) {
      let clean = String(r.quotation_no || "").slice(prefix.length);
      if (clean.includes("-R")) clean = clean.slice(0, clean.indexOf("-R"));
      const n = parseInt(clean, 10);
      if (!isNaN(n) && n > maxExisting) maxExisting = n;
    }

    // Also inspect legacy quotation_counters if primary AIA (production stores full FY e.g. '2026-27')
    if (company.id === "primary") {
      const legacyCnt = await client.query(
        `SELECT MAX(last_seq)::int AS last_seq FROM quotation_counters WHERE fy_code = ANY($1::text[])`,
        [[fyFull, toShortFY(fyFull)]]
      );
      const legSeq = Number(legacyCnt.rows[0]?.last_seq || 0);
      if (legSeq > maxExisting) maxExisting = legSeq;
    }

    const cntRes = await client.query(
      `SELECT last_seq FROM company_document_counters WHERE counter_key = $1 FOR UPDATE`,
      [counterKey]
    );
    const currentSeq = Number(cntRes.rows[0]?.last_seq || 0);
    const nextSeq = Math.max(maxExisting, currentSeq) + 1;

    await client.query(
      `INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq, updated_at)
       VALUES ($1, $2, $3, 'quotation', $4, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (counter_key) DO UPDATE SET last_seq = $5, updated_at = CURRENT_TIMESTAMP`,
      [counterKey, company.id, company.gstin || "", fyFull, nextSeq]
    );

    if (company.id === "primary") {
      await client.query(
        `INSERT INTO quotation_counters (fy_code, last_seq, updated_at)
         VALUES ($1, $2, CURRENT_TIMESTAMP)
         ON CONFLICT (fy_code) DO UPDATE SET last_seq = GREATEST(quotation_counters.last_seq, $2), updated_at = CURRENT_TIMESTAMP`,
        [fyFull, nextSeq]
      );
    }

    return {
      number: `${prefix}${String(nextSeq).padStart(3, "0")}`,
      counterKey,
      company,
    };
  }

  if (params.docType === "pi") {
    const prefix = prefixes.piPrefix;
    const padLen = company.pi_prefix === "Sale_Order_" ? 2 : 3;
    const counterKey = `pi:${company.id}:${fyFull}`;
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [counterKey]);

    const existingPIs = await client.query(
      `SELECT pi_number FROM quotes WHERE pi_number LIKE $1`,
      [`${prefix}%`]
    );
    let maxExisting = 0;
    for (const r of existingPIs.rows) {
      const n = parseInt(String(r.pi_number || "").slice(prefix.length), 10);
      if (!isNaN(n) && n > maxExisting) maxExisting = n;
    }

    const cntRes = await client.query(
      `SELECT last_seq FROM company_document_counters WHERE counter_key = $1 FOR UPDATE`,
      [counterKey]
    );
    const currentSeq = Number(cntRes.rows[0]?.last_seq || 0);
    const nextSeq = Math.max(maxExisting, currentSeq) + 1;

    await client.query(
      `INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq, updated_at)
       VALUES ($1, $2, $3, 'pi', $4, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (counter_key) DO UPDATE SET last_seq = $5, updated_at = CURRENT_TIMESTAMP`,
      [counterKey, company.id, company.gstin || "", fyFull, nextSeq]
    );

    return {
      number: `${prefix}${String(nextSeq).padStart(padLen, "0")}`,
      counterKey,
      company,
    };
  }

  if (params.docType === "tax_invoice") {
    const normGstin = String(company.gstin || "").trim().toUpperCase();
    const sharedByGstin = company.ti_gstin_shared_series !== false && normGstin.length > 0;
    const gstinLockKey = normGstin ? `ti_gstin:${normGstin}:${fyFull}` : `ti_co:${company.id}:${fyFull}`;
    const counterKey = sharedByGstin ? gstinLockKey : `ti_co:${company.id}:${fyFull}`;

    // Always serialize at GSTIN+FY level regardless of ti_gstin_shared_series
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [gstinLockKey]);

    const prefix = prefixes.tiPrefix;
    const existingTIs = sharedByGstin
      ? await client.query(
          `SELECT tax_invoice_number
           FROM quotes
           WHERE tax_invoice_number IS NOT NULL
             AND tax_invoice_number <> ''
             AND tax_invoice_number LIKE $1
             AND (
               UPPER(COALESCE(company_snapshot->>'gstin', '')) = $2
               OR (
                 company_snapshot IS NULL
                 AND EXISTS (
                   SELECT 1 FROM company_profiles cp
                   WHERE cp.id = COALESCE(NULLIF(quotes.issuing_company_id, ''), 'primary')
                     AND UPPER(cp.gstin) = $2
                 )
               )
             )`,
          [`${fyFull}-%`, normGstin]
        )
      : await client.query(
          `SELECT tax_invoice_number FROM quotes WHERE tax_invoice_number LIKE $1`,
          [`${prefix}%`]
        );

    let maxExisting = 0;
    for (const r of existingTIs.rows) {
      const tiStr = String(r.tax_invoice_number || "").trim();
      const tailMatch = tiStr.match(/(\d+)$/);
      if (tailMatch) {
        const n = parseInt(tailMatch[1], 10);
        if (!isNaN(n) && n > maxExisting) maxExisting = n;
      }
    }

    const cntRes = await client.query(
      `SELECT last_seq FROM company_document_counters WHERE counter_key = $1 FOR UPDATE`,
      [counterKey]
    );
    const currentSeq = Number(cntRes.rows[0]?.last_seq || 0);
    let nextSeq = Math.max(maxExisting, currentSeq) + 1;

    // Even when ti_gstin_shared_series is false, guarantee statutory uniqueness across same GSTIN & FY
    let candidate = `${prefix}${String(nextSeq).padStart(3, "0")}`;
    const hasRegistry = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='tax_invoice_registry'`
    );
    if (normGstin) {
      for (let guard = 0; guard < 50; guard++) {
        const dupQ = await client.query(
          `SELECT 1 FROM quotes WHERE UPPER(tax_invoice_number) = UPPER($1) AND (
             UPPER(COALESCE(company_snapshot->>'gstin', '')) = $2 OR
             (company_snapshot IS NULL AND EXISTS (SELECT 1 FROM company_profiles cp WHERE cp.id = COALESCE(NULLIF(quotes.issuing_company_id,''), 'primary') AND UPPER(cp.gstin) = $2))
           ) LIMIT 1`,
          [candidate, normGstin]
        );
        const dupReg =
          hasRegistry.rows.length > 0
            ? await client.query(
                `SELECT 1 FROM tax_invoice_registry WHERE gstin = $1 AND fy_code = $2 AND invoice_no = UPPER($3) LIMIT 1`,
                [normGstin, fyFull, candidate]
              )
            : { rows: [] };
        if (dupQ.rows.length === 0 && dupReg.rows.length === 0) break;
        nextSeq += 1;
        candidate = `${prefix}${String(nextSeq).padStart(3, "0")}`;
      }
    }

    const gstCheck = validateGstTaxInvoiceNumber(candidate);
    if (!gstCheck.valid) {
      throw new Error(gstCheck.error || "Generated Tax Invoice number violates GST Rule 46(b).");
    }

    await client.query(
      `INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq, updated_at)
       VALUES ($1, $2, $3, 'tax_invoice', $4, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (counter_key) DO UPDATE SET last_seq = $5, updated_at = CURRENT_TIMESTAMP`,
      [counterKey, company.id, normGstin, fyFull, nextSeq]
    );

    return {
      number: candidate,
      counterKey,
      company,
    };
  }

  // Purchase Order
  const poPrefix = `${prefixes.poPrefix.replace(/-\d{4}-$/, `-${poYear}-`)}`;
  const counterKey = `po:${company.id}:${poYear}`;
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [counterKey]);

  const existingPOs = await client.query(
    `SELECT po_number FROM purchase_orders WHERE po_number LIKE $1`,
    [`${poPrefix}%`]
  );
  let maxExisting = 0;
  for (const r of existingPOs.rows) {
    const n = parseInt(String(r.po_number || "").slice(poPrefix.length), 10);
    if (!isNaN(n) && n > maxExisting) maxExisting = n;
  }

  const cntRes = await client.query(
    `SELECT last_seq FROM company_document_counters WHERE counter_key = $1 FOR UPDATE`,
    [counterKey]
  );
  const currentSeq = Number(cntRes.rows[0]?.last_seq || 0);
  const nextSeq = Math.max(maxExisting, currentSeq) + 1;

  await client.query(
    `INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq, updated_at)
     VALUES ($1, $2, $3, 'po', $4, $5, CURRENT_TIMESTAMP)
     ON CONFLICT (counter_key) DO UPDATE SET last_seq = $5, updated_at = CURRENT_TIMESTAMP`,
    [counterKey, company.id, company.gstin || "", poYear, nextSeq]
  );

  return {
    number: `${poPrefix}${String(nextSeq).padStart(3, "0")}`,
    counterKey,
    company,
  };
}

/**
 * Validates Indian GST Rule 46(b) compliance and enforces statutory uniqueness
 * across ALL company profiles sharing a GSTIN and Financial Year, regardless of
 * optional shared-series settings.
 */
export async function assertAndRegisterTaxInvoice(
  client: PoolClient,
  params: {
    quoteId: string;
    gstin?: string | null;
    dateStr?: string | null;
    invoiceNo?: string | null;
    companyId?: string | null;
  }
): Promise<string> {
  const raw = String(params.invoiceNo || "").trim();
  if (!raw) return "";

  const check = validateGstTaxInvoiceNumber(raw);
  if (!check.valid) {
    throw new Error(check.error || "Invalid GST Tax Invoice number.");
  }

  const normGstin = String(params.gstin || "").trim().toUpperCase();
  if (!normGstin) return raw;

  const rawFy = getFYFromDate(params.dateStr || getCurrentBusinessDate());
  const fyFull = normalizeFYCode(rawFy) === "ALL" ? getCurrentFY() : normalizeFYCode(rawFy);

  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ti_gstin:${normGstin}:${fyFull}`]);

  const dupQuote = await client.query(
    `SELECT id, quotation_no FROM quotes
     WHERE UPPER(TRIM(tax_invoice_number)) = UPPER($1)
       AND id <> $2
       AND (
         UPPER(COALESCE(company_snapshot->>'gstin', '')) = $3
         OR (
           company_snapshot IS NULL
           AND EXISTS (
             SELECT 1 FROM company_profiles cp
             WHERE cp.id = COALESCE(NULLIF(quotes.issuing_company_id, ''), 'primary')
               AND UPPER(cp.gstin) = $3
           )
         )
       )
     LIMIT 1`,
    [raw, params.quoteId, normGstin]
  );
  if (dupQuote.rows.length > 0) {
    throw new Error(`CONFLICT:Tax Invoice number "${raw}" already exists under GSTIN ${normGstin} for ${fyFull}.`);
  }

  const hasRegistry = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='tax_invoice_registry'`
  );
  if (hasRegistry.rows.length > 0) {
    const existingReg = await client.query(
      `SELECT quote_id FROM tax_invoice_registry WHERE gstin = $1 AND fy_code = $2 AND invoice_no = UPPER($3) LIMIT 1`,
      [normGstin, fyFull, raw]
    );
    if (existingReg.rows.length > 0 && String(existingReg.rows[0].quote_id || "") !== params.quoteId) {
      throw new Error(`CONFLICT:Tax Invoice number "${raw}" is already registered under GSTIN ${normGstin} for ${fyFull}.`);
    }
    await client.query(
      `INSERT INTO tax_invoice_registry (gstin, fy_code, invoice_no, quote_id, company_id)
       VALUES ($1, $2, UPPER($3), $4, $5)
       ON CONFLICT (gstin, fy_code, invoice_no) DO UPDATE SET
         quote_id = EXCLUDED.quote_id,
         company_id = EXCLUDED.company_id`,
      [normGstin, fyFull, raw, params.quoteId, params.companyId || "primary"]
    );
  }

  return raw;
}
