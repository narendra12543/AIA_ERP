import {
  AdvanceCalculationMode,
  PackagingChargeMode,
  Quotation,
  QuotationItem,
} from "./types";
import { calculateTotals, isIntraState } from "./vba-engine";

export const PACKAGING_ITEM_ID = "it_packaging_charge";
export const DEFAULT_PACKAGING_PERCENT = 2;
export const AUTHORITATIVE_QUOTATION_GST_PERCENT = 18;

const MANUAL_PACKAGING_REGEX = /\b(packaging|packing)\b/i;

export function roundMoney2(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function isGeneratedPackagingItem(
  item: Partial<QuotationItem> | null | undefined
): boolean {
  return Boolean(item && (item.is_packaging_charge === true || item.id === PACKAGING_ITEM_ID));
}

export function getBaseCommercialItems(items: QuotationItem[] = []): QuotationItem[] {
  return (Array.isArray(items) ? items : []).filter((it) => !isGeneratedPackagingItem(it));
}

export function detectManualPackagingItems(items: QuotationItem[] = []): QuotationItem[] {
  return getBaseCommercialItems(items).filter((it) => {
    const firstLine = String(it.name || "").split(/\r?\n/)[0]?.trim() || "";
    const fullName = String(it.name || "").trim();
    return MANUAL_PACKAGING_REGEX.test(firstLine) || MANUAL_PACKAGING_REGEX.test(fullName);
  });
}

export function getCommercialItemNetAmount(item: Partial<QuotationItem>): number {
  const qty = Number(item.qty) || 0;
  const price = Number(item.price) || 0;
  const hasExplicitDiscount =
    (item.discount_percent !== undefined && Number(item.discount_percent) > 0) ||
    (item.discount !== undefined && Number(item.discount) > 0);
  if (hasExplicitDiscount) {
    const gross = qty * price;
    const disc =
      item.discount_percent !== undefined && Number(item.discount_percent) > 0
        ? roundMoney2((gross * Number(item.discount_percent)) / 100)
        : roundMoney2(Number(item.discount) || 0);
    return roundMoney2(Math.max(0, gross - disc));
  }
  if (item.amount !== undefined && item.amount !== null) {
    return roundMoney2(Number(item.amount) || 0);
  }
  return roundMoney2(qty * price);
}

export function computeBaseCommercialTotal(items: QuotationItem[] = []): number {
  const total = getBaseCommercialItems(items).reduce(
    (acc, it) => acc + getCommercialItemNetAmount(it),
    0
  );
  return roundMoney2(total);
}

export function normalizePackagingMode(mode: unknown): PackagingChargeMode {
  if (mode === "percentage" || mode === "fixed" || mode === "not_applicable") {
    return mode;
  }
  return "not_applicable";
}

export function normalizeAdvanceMode(mode: unknown): AdvanceCalculationMode {
  return mode === "percentage" ? "percentage" : "fixed";
}

export function formatCleanPercent(percent: number): string {
  const p = roundMoney2(Math.max(0, Number(percent) || 0));
  return String(p);
}

export function getPackagingLineDescription(
  mode: PackagingChargeMode,
  packagingPercent: number
): string {
  if (mode === "percentage") {
    return `Packaging Charges @ ${formatCleanPercent(packagingPercent)}%`;
  }
  return "Packaging Charges";
}

export interface PackagingHsnResolution {
  hsn: string;
  source: "explicit" | "single_item" | "principal_supply_warning" | "default_fallback";
  uniqueItemHsns: string[];
  warning: string | null;
}

/**
 * Resolve packaging HSN/SAC transparently without silently assuming mixed product HSNs:
 * 1. Explicit user-specified `packaging_hsn` takes precedence.
 * 2. Single unambiguous commercial HSN is inherited directly.
 * 3. Multiple distinct item HSNs default to the highest-value supply HSN with an explicit prompt to verify.
 * 4. Empty item HSNs default to system HSN summary fallback ("73262090") with an explicit note.
 */
export function resolvePackagingHsnInfo(
  baseItems: QuotationItem[] = [],
  explicitPackagingHsn?: string
): PackagingHsnResolution {
  const explicit = String(explicitPackagingHsn || "").trim();
  const hsnTotals = new Map<string, number>();
  for (const it of baseItems) {
    const h = String(it.hsn || "").trim();
    if (!h || h === "-") continue;
    hsnTotals.set(h, (hsnTotals.get(h) || 0) + getCommercialItemNetAmount(it));
  }
  const uniqueItemHsns = Array.from(hsnTotals.keys());

  if (explicit) {
    return {
      hsn: explicit,
      source: "explicit",
      uniqueItemHsns,
      warning: null,
    };
  }

  if (uniqueItemHsns.length === 1) {
    return {
      hsn: uniqueItemHsns[0],
      source: "single_item",
      uniqueItemHsns,
      warning: null,
    };
  }

  if (uniqueItemHsns.length > 1) {
    const sorted = Array.from(hsnTotals.entries()).sort((a, b) => b[1] - a[1]);
    const principalHsn = sorted[0][0];
    return {
      hsn: principalHsn,
      source: "principal_supply_warning",
      uniqueItemHsns,
      warning: `Multiple product HSNs found (${uniqueItemHsns.join(", ")}). Defaulted to highest-value HSN ${principalHsn}; verify or enter explicit SAC/HSN (e.g. 998540).`,
    };
  }

  return {
    hsn: "",
    source: "default_fallback",
    uniqueItemHsns: [],
    warning: "No product HSN specified; GST HSN summary will use system default (73262090) unless Packaging HSN/SAC is entered.",
  };
}

export function buildPackagingLineItem(
  baseItems: QuotationItem[],
  mode: PackagingChargeMode,
  packagingPercent: number,
  fixedAmount: number,
  explicitPackagingHsn?: string
): { amount: number; item: QuotationItem | null; description: string; hsnInfo: PackagingHsnResolution } {
  const hsnInfo = resolvePackagingHsnInfo(baseItems, explicitPackagingHsn);
  if (mode === "not_applicable") {
    return { amount: 0, item: null, description: "Not Applicable", hsnInfo };
  }

  const baseTotal = computeBaseCommercialTotal(baseItems);
  const safePct = Math.max(0, Number(packagingPercent) || 0);
  const amount =
    mode === "percentage"
      ? roundMoney2((baseTotal * safePct) / 100)
      : roundMoney2(Math.max(0, Number(fixedAmount) || 0));
  const description = getPackagingLineDescription(mode, safePct);

  if (amount <= 0) {
    return { amount: 0, item: null, description, hsnInfo };
  }

  const item: QuotationItem = {
    id: PACKAGING_ITEM_ID,
    is_packaging_charge: true,
    name: description,
    hsn: hsnInfo.hsn,
    size: "-",
    qty: 1,
    unit: "Lot",
    price: amount,
    amount,
  };

  return { amount, item, description, hsnInfo };
}

export function calculateAdvanceAndBalance(
  grandTotal: number,
  advanceMode: AdvanceCalculationMode,
  advancePercent: number,
  fixedAdvanceAmount: number | string | undefined
): {
  advanceMode: AdvanceCalculationMode;
  advancePercent: number;
  advanceAmount: number;
  balanceAmount: number;
  equivalentPercent: number;
} {
  const safeTotal = Number(grandTotal) || 0;
  const mode = normalizeAdvanceMode(advanceMode);

  if (mode === "percentage") {
    const clampedPct = Math.min(100, Math.max(0, roundMoney2(Number(advancePercent) || 0)));
    const advanceAmount = roundMoney2((safeTotal * clampedPct) / 100);
    const balanceAmount = roundMoney2(safeTotal - advanceAmount);
    return {
      advanceMode: mode,
      advancePercent: clampedPct,
      advanceAmount,
      balanceAmount,
      equivalentPercent: clampedPct,
    };
  }

  const numericAdv = Number(fixedAdvanceAmount) || 0;
  const balanceAmount = roundMoney2(Math.max(0, safeTotal - numericAdv));
  const equivalentPercent =
    safeTotal > 0 ? roundMoney2(Math.max(0, (numericAdv / safeTotal) * 100)) : 0;

  return {
    advanceMode: "fixed",
    advancePercent: Number(advancePercent) || 0,
    advanceAmount: numericAdv,
    balanceAmount,
    equivalentPercent,
  };
}

/**
 * Authoritative financial recalculation for aQuote using the master 18% GST engine (`calculateTotals`).
 * Ensures 100% parity across Dashboard, API JSON, Commercial Offer, Proforma Invoice, Tax Invoice, and PDFs.
 */
export function recalculateQuotationFinancials(
  quote: Quotation,
  options: { syncItemsAndTotals?: boolean; syncAdvance?: boolean } = {}
): Quotation {
  const { syncItemsAndTotals = true, syncAdvance = true } = options;
  const next: Quotation = { ...quote };

  if (syncItemsAndTotals) {
    const baseItems = getBaseCommercialItems(next.items || []);
    const manualPkg = detectManualPackagingItems(baseItems);
    let pkgMode = normalizePackagingMode(next.packaging_mode);

    // Guard against accidental double-charging if a manual packaging line exists
    if (manualPkg.length > 0 && pkgMode !== "not_applicable") {
      pkgMode = "not_applicable";
    }

    const pkgPct =
      next.packaging_percent !== undefined && Number.isFinite(Number(next.packaging_percent))
        ? Math.max(0, Number(next.packaging_percent))
        : DEFAULT_PACKAGING_PERCENT;
    const fixedPkgAmt =
      next.packaging_amount !== undefined && Number.isFinite(Number(next.packaging_amount))
        ? Math.max(0, Number(next.packaging_amount))
        : 0;

    const { amount: pkgAmount, item: pkgItem } = buildPackagingLineItem(
      baseItems,
      pkgMode,
      pkgPct,
      fixedPkgAmt,
      next.packaging_hsn
    );

    const finalItems = pkgItem ? [...baseItems, pkgItem] : [...baseItems];
    const isIntra = isIntraState(next.place_of_supply || next.state || "27-Maharashtra");
    next.is_maharashtra = isIntra;
    next.packaging_mode = pkgMode;
    next.packaging_percent = pkgMode === "percentage" ? pkgPct : next.packaging_percent ?? DEFAULT_PACKAGING_PERCENT;
    next.packaging_amount = pkgMode === "not_applicable" ? 0 : pkgAmount;
    next.items = finalItems;

    // Authoritative 18% GST pipeline matching CommercialOffer, ProformaInvoice, TaxInvoice & computeHsnSummary
    const fin = calculateTotals(finalItems, isIntra);
    next.tax_rate = AUTHORITATIVE_QUOTATION_GST_PERCENT;
    next.subtotal = roundMoney2(fin.subtotal);
    next.tax_amount = roundMoney2(fin.tax_amount);
    next.cgst = roundMoney2(fin.cgst);
    next.sgst = roundMoney2(fin.sgst);
    next.igst = roundMoney2(fin.igst);
    next.round_off = fin.round_off;
    next.total = fin.total;
    next.amount_words = fin.amount_words;
  }

  if (syncAdvance) {
    const advMode = normalizeAdvanceMode(next.advance_mode);
    const advPct = Number(next.advance_percent) || 0;
    const calc = calculateAdvanceAndBalance(
      Number(next.total) || 0,
      advMode,
      advPct,
      next.advance_received
    );
    next.advance_mode = calc.advanceMode;
    if (calc.advanceMode === "percentage") {
      next.advance_percent = calc.advancePercent;
      next.advance_received = calc.advanceAmount;
    }
    next.balance_amount = calc.balanceAmount;
  }

  return next;
}
