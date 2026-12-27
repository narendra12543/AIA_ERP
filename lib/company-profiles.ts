import { CompanyInfo, CompanyProfile, CompanySnapshot } from "./types";
import { initialCompany } from "./sample-data";
import { normalizeRole } from "./permissions";
import { getCurrentFY, normalizeFYCode, toShortFY } from "./financial-year";

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PROFILE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;
export const PREFIX_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/;
export const TAX_INVOICE_MAX_LEN = 16;
export const TAX_INVOICE_REGEX = /^[A-Za-z0-9/-]{1,16}$/;
export const TAX_INVOICE_PREFIX_REGEX = /^[A-Za-z0-9/-]{1,4}$/;

export function validateGstTaxInvoiceNumber(invoiceNo: string): { valid: boolean; error?: string; normalized: string } {
  const normalized = String(invoiceNo || "").trim().toUpperCase();
  if (!normalized) {
    return { valid: false, error: "Tax Invoice number is required.", normalized: "" };
  }
  if (normalized.length > TAX_INVOICE_MAX_LEN) {
    return {
      valid: false,
      error: `Tax Invoice number "${normalized}" exceeds the statutory Indian GST maximum of 16 characters (${normalized.length} chars).`,
      normalized,
    };
  }
  if (!TAX_INVOICE_REGEX.test(normalized)) {
    return {
      valid: false,
      error: `Tax Invoice number "${normalized}" contains invalid characters. Only letters (A-Z, a-z), digits (0-9), hyphen (-), and slash (/) are permitted under GST Rule 46(b).`,
      normalized,
    };
  }
  return { valid: true, normalized };
}

export const COMPANY_LOGO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB strict company logo cap
export const COMPANY_LOGO_ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

export const NINE_PRESET_FIELDS = [
  "tagline",
  "name",
  "gstin",
  "pan",
  "bank_name",
  "account_name",
  "account_no",
  "ifsc",
  "branch",
] as const;

export type NinePresetFieldKey = (typeof NINE_PRESET_FIELDS)[number];

/**
 * Extracts ONLY the 9 permitted Branding & Banking preset fields.
 */
export function extractNinePresetFields(
  src: Partial<CompanyInfo> | null | undefined
): Pick<CompanyInfo, NinePresetFieldKey> {
  return {
    tagline: String(src?.tagline ?? ""),
    name: String(src?.name ?? ""),
    gstin: String(src?.gstin ?? ""),
    pan: String(src?.pan ?? ""),
    bank_name: String(src?.bank_name ?? ""),
    account_name: String(src?.account_name ?? ""),
    account_no: String(src?.account_no ?? ""),
    ifsc: String(src?.ifsc ?? ""),
    branch: String(src?.branch ?? ""),
  };
}

/**
 * Applies ONLY the 9 permitted Branding & Banking fields onto the single-company ERP base profile.
 * Strictly preserves logo, address, phone, email, website, legal_name, signature, stamp, prefixes, and id.
 */
export function applyNinePresetFields(
  baseCompany: CompanyInfo,
  preset: Partial<CompanyInfo> | null | undefined
): CompanyInfo {
  if (!preset) return baseCompany;
  const nine = extractNinePresetFields(preset);
  return {
    ...baseCompany,
    tagline: nine.tagline,
    name: nine.name.trim() ? nine.name : baseCompany.name,
    gstin: nine.gstin,
    pan: nine.pan,
    bank_name: nine.bank_name,
    account_name: nine.account_name,
    account_no: nine.account_no,
    ifsc: nine.ifsc,
    branch: nine.branch,
  };
}

export function getFallbackDefaultCompany(): CompanyProfile {
  return {
    ...initialCompany,
    id: "primary",
    profile_code: "AIA",
    legal_name: initialCompany.name || "AVEN INDUSTRIAL AUTOMATION",
    city: "Pune",
    state_code: "27",
    country: "India",
    branch: initialCompany.branch || "Bhosari, Pune",
    logo_url: "/assets/logo.png",
    logo_public_id: "",
    logo_version: 1,
    quotation_prefix: "AIA",
    pi_prefix: "Sale_Order_",
    ti_prefix: "AIA",
    po_prefix: "PO",
    ti_gstin_shared_series: true,
    is_default: true,
    is_active: true,
    allowed_roles: [],
  };
}

export function isAllowedLogoUrl(rawUrl: unknown): boolean {
  const s = String(rawUrl || "").trim();
  if (!s) return true;
  if (s.startsWith("/assets/")) return !s.includes("..");
  if (s.startsWith("/uploads/")) return !s.includes("..");
  if (s.startsWith("/api/upload?file=")) return !s.includes("..");
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "res.cloudinary.com" || parsed.hostname.endsWith(".cloudinary.com");
  } catch {
    return false;
  }
}

export function extractStateCode(stateVal?: string, gstinVal?: string): string {
  const g = String(gstinVal || "").trim().toUpperCase();
  if (/^[0-9]{2}/.test(g)) return g.slice(0, 2);
  const s = String(stateVal || "").trim();
  const m = s.match(/^([0-9]{2})\b/);
  return m ? m[1] : "";
}

export function sanitizeNumberPrefix(val: unknown, fallback: string): string {
  const clean = String(val ?? "").trim();
  if (!clean) return fallback;
  return clean.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 30) || fallback;
}

export interface NormalizedCompanyValidationResult {
  valid: boolean;
  errors: string[];
  normalized: Partial<CompanyProfile>;
}

export function validateCompanyProfileInput(
  raw: Record<string, any>,
  options: { isCreate?: boolean; presetNineFieldsOnly?: boolean } = {}
): NormalizedCompanyValidationResult {
  const errors: string[] = [];
  const name = String(raw.name || "").trim();
  if (!name) errors.push("Brand / Operating Trade Name is required.");
  if (name.length > 255) errors.push("Brand Name must not exceed 255 characters.");

  const legalName = String(raw.legal_name ?? raw.legalName ?? name).trim() || name;
  const profileCodeRaw = String(raw.profile_code ?? raw.profileCode ?? "")
    .trim()
    .toUpperCase();
  let profile_code = profileCodeRaw;
  if (!profile_code && options.isCreate) {
    const base = name
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 6);
    profile_code = base.length >= 2 ? base : `CMP${Date.now().toString().slice(-4)}`;
  }
  if (profile_code && !PROFILE_CODE_REGEX.test(profile_code)) {
    errors.push("Profile Code must be 2–20 uppercase letters, digits, hyphens, or underscores.");
  }

  const gstin = String(raw.gstin || "").trim().toUpperCase();
  if (options.isCreate && !options.presetNineFieldsOnly && !gstin) {
    errors.push("GSTIN is required.");
  } else if (gstin && !GSTIN_REGEX.test(gstin)) {
    errors.push("GSTIN must be a valid 15-character Indian GSTIN (e.g. 27ABLCS1425N1ZX).");
  }

  const pan = String(raw.pan || (gstin.length >= 12 ? gstin.slice(2, 12) : "")).trim().toUpperCase();
  if (pan && !PAN_REGEX.test(pan)) {
    errors.push("PAN must be a valid 10-character PAN (e.g. ABLCS1425N).");
  }

  const email = String(raw.email || "").trim();
  if (email && !EMAIL_REGEX.test(email)) {
    errors.push("Company Email format is invalid.");
  }

  const ifsc = String(raw.ifsc || "").trim().toUpperCase();
  if (ifsc && !IFSC_REGEX.test(ifsc)) {
    errors.push("IFSC code must be 11 characters (e.g. KKBK0001774).");
  }

  const logo_url = String(raw.logo_url ?? "").trim();
  if (logo_url && !isAllowedLogoUrl(logo_url)) {
    errors.push("Logo URL must be a valid local /assets/, /uploads/, or HTTPS Cloudinary image URL.");
  }

  const state = String(raw.state || "27-Maharashtra").trim() || "27-Maharashtra";
  const state_code = String(raw.state_code || extractStateCode(state, gstin) || "27").trim();

  const quotation_prefix = sanitizeNumberPrefix(raw.quotation_prefix, profile_code || "AIA");
  const rawPiPrefix = String(raw.pi_prefix ?? "").trim();
  const pi_prefix = rawPiPrefix === "Sale_Order_"
    ? "Sale_Order_"
    : sanitizeNumberPrefix(rawPiPrefix, `${quotation_prefix}_PI`);
  const rawTiPrefix = String(raw.ti_prefix ?? "").trim() || quotation_prefix.replace(/[^A-Za-z0-9/-]/g, "").slice(0, 4) || "AIA";
  if (!TAX_INVOICE_PREFIX_REGEX.test(rawTiPrefix)) {
    errors.push(
      "Tax Invoice prefix must be 1–4 characters using only letters, digits, hyphens (-), or slashes (/) so generated GST invoice numbers stay within the 16-character Rule 46(b) limit."
    );
  }
  const ti_prefix = rawTiPrefix.replace(/[^A-Za-z0-9/-]/g, "").slice(0, 4) || "AIA";
  const po_prefix = sanitizeNumberPrefix(raw.po_prefix, "PO");

  const allowed_roles = Array.isArray(raw.allowed_roles)
    ? Array.from(new Set(raw.allowed_roles.map((r: any) => normalizeRole(String(r || ""))).filter(Boolean)))
    : [];

  return {
    valid: errors.length === 0,
    errors,
    normalized: {
      profile_code: profile_code || undefined,
      name,
      legal_name: legalName,
      tagline: String(raw.tagline ?? "").trim(),
      address: String(raw.address ?? "").trim(),
      city: String(raw.city ?? "").trim(),
      state,
      state_code,
      pincode: String(raw.pincode ?? "").trim(),
      country: String(raw.country ?? "India").trim() || "India",
      phone: String(raw.phone ?? "").trim(),
      email,
      website: String(raw.website ?? "").trim(),
      gstin,
      pan,
      logo_url,
      logo_public_id: String(raw.logo_public_id ?? "").trim(),
      logo_version: Math.max(1, Number(raw.logo_version || 1) || 1),
      signature_url: String(raw.signature_url ?? "").trim(),
      stamp_url: String(raw.stamp_url ?? "").trim(),
      bank_name: String(raw.bank_name ?? "").trim(),
      account_name: String(raw.account_name ?? "").trim(),
      account_no: String(raw.account_no ?? "").trim(),
      ifsc,
      branch: String(raw.branch ?? "").trim(),
      upi_id: String(raw.upi_id ?? "").trim(),
      terms_warranty: String(raw.terms_warranty ?? "").trim(),
      quotation_prefix,
      pi_prefix,
      ti_prefix,
      po_prefix,
      ti_gstin_shared_series: raw.ti_gstin_shared_series !== false,
      is_default: Boolean(raw.is_default),
      is_active: raw.is_active !== false,
      allowed_roles,
    },
  };
}

export function toCompanySnapshot(company: CompanyInfo): CompanySnapshot {
  return {
    id: company.id || "primary",
    profile_code: company.profile_code || "AIA",
    name: company.name,
    legal_name: company.legal_name || company.name,
    tagline: company.tagline || "",
    address: company.address || "",
    city: company.city || "",
    state: company.state || "",
    state_code: company.state_code || extractStateCode(company.state, company.gstin),
    pincode: company.pincode || "",
    country: company.country || "India",
    phone: company.phone || "",
    email: company.email || "",
    website: company.website || "",
    gstin: company.gstin || "",
    pan: company.pan || "",
    logo_url: company.logo_url || "/assets/logo.png",
    logo_public_id: company.logo_public_id || "",
    logo_version: company.logo_version || 1,
    signature_url: company.signature_url || "",
    stamp_url: company.stamp_url || "",
    bank_name: company.bank_name || "",
    account_name: company.account_name || "",
    account_no: company.account_no || "",
    ifsc: company.ifsc || "",
    branch: company.branch || "",
    upi_id: company.upi_id || "",
    terms_warranty: company.terms_warranty || "",
    quotation_prefix: company.quotation_prefix || "AIA",
    pi_prefix: company.pi_prefix || "Sale_Order_",
    ti_prefix: company.ti_prefix || "AIA",
    po_prefix: company.po_prefix || "PO",
    ti_gstin_shared_series: company.ti_gstin_shared_series !== false,
    snapshot_at: new Date().toISOString(),
  };
}

export type SnapshotLockState = "editable" | "locked" | "review_required";

export interface QuotationIssuanceEvidence {
  hasFinalizedCustomerInvoice?: boolean;
  hasDraftCustomerInvoice?: boolean;
  hasIssuedFinanceOrderTi?: boolean;
  hasConfirmedFinanceOrder?: boolean;
}

export interface SnapshotLockEvaluation {
  state: SnapshotLockState;
  isLocked: boolean;
  needsReview: boolean;
  reason: string;
}

/**
 * Authoritatively determines whether a quotation/document's issuing company snapshot
 * should be locked, editable, or flagged for issuance review.
 * - Non-empty pi_number or tax_invoice_number alone NEVER locks a document.
 * - Order confirmation alone NEVER locks an editable commercial quotation.
 * - Ambiguous TI evidence flags `review_required` and safely preserves the snapshot.
 */
export function evaluateQuotationSnapshotLock(
  doc: {
    company_snapshot_locked?: boolean | null;
    ti_issued?: boolean | null;
    tax_invoice_number?: string | null;
    tax_invoice_no?: string | null;
    tax_invoice_date?: string | null;
    approval_status?: string | null;
    status?: string | null;
    _raw_status?: string | null;
    sent_at?: string | null;
    client_po_no?: string | null;
    client_po_number?: string | null;
    snapshot_lock_state?: SnapshotLockState | null;
    snapshot_review_required?: boolean | null;
    snapshot_lock_reason?: string | null;
  } | null | undefined,
  evidence?: QuotationIssuanceEvidence
): SnapshotLockEvaluation {
  if (!doc) {
    return { state: "editable", isLocked: false, needsReview: false, reason: "" };
  }

  const rawStatus = String(doc._raw_status || doc.status || "").trim();
  const hasExplicitLock = Boolean(doc.company_snapshot_locked) || Boolean(doc.ti_issued);
  const hasTiNumber = Boolean(String(doc.tax_invoice_number || doc.tax_invoice_no || "").trim());
  const hasTiDate = Boolean(String(doc.tax_invoice_date || "").trim());
  const hasClientPo = Boolean(String(doc.client_po_no || doc.client_po_number || "").trim());
  const isApprovedDoc = doc.approval_status === "Approved";
  const isFinalizedStatus = rawStatus === "Accepted" || rawStatus === "Converted";

  if (
    hasExplicitLock ||
    isApprovedDoc ||
    isFinalizedStatus ||
    evidence?.hasFinalizedCustomerInvoice ||
    evidence?.hasIssuedFinanceOrderTi ||
    (hasTiNumber && hasTiDate)
  ) {
    const reason = evidence?.hasFinalizedCustomerInvoice
      ? "Finalized Tax Invoice issued"
      : evidence?.hasIssuedFinanceOrderTi
      ? "Tax Invoice issued on linked Finance Order"
      : hasTiNumber && hasTiDate
      ? "Tax Invoice number and issuance date recorded"
      : isFinalizedStatus
      ? `Document finalized (${rawStatus})`
      : isApprovedDoc
      ? "Approved document snapshot locked"
      : "Company snapshot locked on finalized document";
    return { state: "locked", isLocked: true, needsReview: false, reason };
  }

  if (!evidence && doc.snapshot_lock_state === "locked") {
    return {
      state: "locked",
      isLocked: true,
      needsReview: false,
      reason: doc.snapshot_lock_reason || "Finalized document snapshot locked",
    };
  }

  if (!evidence && (doc.snapshot_lock_state === "review_required" || doc.snapshot_review_required)) {
    return {
      state: "review_required",
      isLocked: true,
      needsReview: true,
      reason:
        doc.snapshot_lock_reason ||
        "Tax Invoice number is populated without finalized issuance record — review required",
    };
  }

  if (
    hasTiNumber &&
    (evidence?.hasDraftCustomerInvoice ||
      evidence?.hasConfirmedFinanceOrder ||
      Boolean(doc.sent_at) ||
      hasClientPo ||
      (rawStatus !== "" && rawStatus !== "Draft" && rawStatus !== "Order Confirmed"))
  ) {
    return {
      state: "review_required",
      isLocked: true,
      needsReview: true,
      reason:
        "Populated Tax Invoice number lacks a finalized issuance record — flagged for review while preserving snapshot",
    };
  }

  return { state: "editable", isLocked: false, needsReview: false, reason: "" };
}

/**
 * Resolves the effective company branding for a document:
 * 1. If the document is genuinely finalized/locked (or flagged for issuance review) and carries
 *    an immutable `company_snapshot`, ALWAYS preserve that historical snapshot.
 * 2. Else for editable Drafts/Confirmed Orders without finalized TI, resolve dynamically from the latest saved active profile matching
 *    `issuing_company_id` (or `defaultCompany`) so Company Branding & Banking edits take effect immediately.
 * 3. Else fall back to `doc.company_snapshot`, `defaultCompany`, or primary AVEN profile.
 */
export function resolveEffectiveCompany(
  doc: {
    issuing_company_id?: string | null;
    branding_preset_id?: string | null;
    company_snapshot?: CompanySnapshot | null;
    status?: string | null;
    _raw_status?: string | null;
    approval_status?: string | null;
    tax_invoice_number?: string | null;
    tax_invoice_no?: string | null;
    tax_invoice_date?: string | null;
    ti_issued?: boolean | null;
    sent_at?: string | null;
    client_po_no?: string | null;
    client_po_number?: string | null;
    company_snapshot_locked?: boolean | null;
    snapshot_lock_state?: SnapshotLockState | null;
    snapshot_review_required?: boolean | null;
    snapshot_lock_reason?: string | null;
  } | null | undefined,
  profiles: CompanyInfo[] = [],
  defaultCompany?: CompanyInfo | null
): CompanyInfo {
  const withLogoFallback = (c: CompanyInfo, companyId?: string | null): CompanyInfo => {
    if (c.logo_url && c.logo_url.trim()) return c;
    const cid = companyId || c.id || "primary";
    const match = profiles.find((p) => p.id === cid);
    const resolvedLogo =
      (match?.logo_url && match.logo_url.trim()) ||
      (defaultCompany?.id === cid && defaultCompany?.logo_url?.trim() ? defaultCompany.logo_url.trim() : "") ||
      (cid === "primary" ? "/assets/logo.png" : "");
    return resolvedLogo ? { ...c, logo_url: resolvedLogo } : c;
  };

  const lockEval = evaluateQuotationSnapshotLock(doc);
  if (lockEval.isLocked && doc?.company_snapshot && doc.company_snapshot.name) {
    return withLogoFallback(doc.company_snapshot, doc.issuing_company_id || doc.company_snapshot.id);
  }

  const basePrimary =
    (defaultCompany?.name ? defaultCompany : null) ||
    profiles.find((p) => (p as any).is_default || p.id === "primary") ||
    profiles[0] ||
    getFallbackDefaultCompany();

  const presetId = doc?.branding_preset_id;
  if (presetId) {
    const foundPreset = profiles.find((p) => p.id === presetId);
    if (foundPreset) {
      return withLogoFallback(applyNinePresetFields(basePrimary, foundPreset), basePrimary.id);
    }
    if (doc?.company_snapshot?.name) {
      return withLogoFallback(applyNinePresetFields(basePrimary, doc.company_snapshot), basePrimary.id);
    }
  }

  if (doc?.issuing_company_id && doc.issuing_company_id !== "primary" && profiles.length > 0) {
    const found = profiles.find((p) => p.id === doc.issuing_company_id);
    if (found) return withLogoFallback(applyNinePresetFields(basePrimary, found), basePrimary.id);
  }

  if (doc?.company_snapshot?.name && (!presetId || presetId === basePrimary.id)) {
    // Preserve live primary non-9 fields while honoring primary / snapshot 9-field state
    if (!doc?.issuing_company_id || doc.issuing_company_id === basePrimary.id || doc.issuing_company_id === "primary") {
      return withLogoFallback(applyNinePresetFields(basePrimary, basePrimary), basePrimary.id);
    }
  }

  return withLogoFallback(basePrimary, basePrimary.id);
}

export function isProfilePermittedForUser(
  profile: CompanyInfo,
  userRole?: string | null
): boolean {
  if (profile.is_active === false) return false;
  if (!Array.isArray(profile.allowed_roles) || profile.allowed_roles.length === 0) {
    return true;
  }
  if (!userRole) return false;
  const normUser = normalizeRole(userRole);
  if (normUser === "Admin") return true;
  return profile.allowed_roles.some((r) => normalizeRole(String(r)) === normUser);
}

/**
 * Preview next client-side placeholder numbers aligned with a selected Issuing Company Profile
 * (Final authoritative numbers are allocated atomically server-side on save).
 */
export function formatCompanyNumberPrefixes(company: CompanyInfo, fyCode: string = getCurrentFY()) {
  const normFy = normalizeFYCode(fyCode) === "ALL" ? getCurrentFY() : normalizeFYCode(fyCode);
  const shortFy = toShortFY(normFy);
  const fyClean = shortFy.replace("-", "");
  const qPrefix = sanitizeNumberPrefix(company.quotation_prefix, "AIA");
  const piRaw = String(company.pi_prefix || "Sale_Order_").trim() || "Sale_Order_";
  const piPrefix = piRaw === "Sale_Order_" ? `Sale_Order_${fyClean}-` : `${sanitizeNumberPrefix(piRaw, "PI")}-${fyClean}-`;
  const tiPrefix = `${normFy}-${sanitizeNumberPrefix(company.ti_prefix, qPrefix)}-`;
  const poYear = String(new Date().getFullYear());
  const poPrefix = `${sanitizeNumberPrefix(company.po_prefix, "PO")}-${poYear}-`;
  return {
    fyCode: normFy,
    shortFy,
    fyClean,
    quotationPrefix: `${shortFy}/${qPrefix}/`,
    piPrefix,
    tiPrefix,
    poPrefix,
  };
}
