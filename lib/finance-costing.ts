/**
 * Authoritative Product & Project Costing calculation and validation helpers
 * shared between the aFinance UI and backend API routes.
 *
 * Database compatibility:
 * - `finance_order_items.qty`: Quantity
 * - `finance_order_items.selling_price`: Selling Price / Unit
 * - `finance_order_items.sales_value`: Total Selling Price = qty * selling_price
 * - `finance_order_items.manufacturing_cost`: Total Manufacturing Cost = qty * manufacturing_cost_unit
 *   (or preserved legacy total for untouched historical records)
 * - `finance_order_items.installation_cost` + `other_cost`: Installation + Other Cost (Total)
 * - `finance_order_items.total_cost`: Total Direct Cost = manufacturing_cost + installation_cost + other_cost
 * - `finance_order_items.gross_profit`: Product Gross Profit = sales_value - total_cost
 * - `finance_order_items.profit_pct`: Gross Profit Margin (%) = (gross_profit / sales_value) * 100
 */

export interface RawOrderItemInput {
  product_name?: string;
  name?: string;
  category?: string | null;
  qty?: number | string;
  selling_price?: number | string;
  price?: number | string;
  manufacturing_cost_unit?: number | string | null;
  manufacturing_cost?: number | string | null;
  preserve_total_manufacturing_cost?: boolean;
  installation_cost?: number | string | null;
  other_cost?: number | string | null;
}

export interface ComputedOrderItem {
  product_name: string;
  category: string | null;
  qty: number;
  selling_price: number;
  sales_value: number;
  manufacturing_cost_unit: number;
  manufacturing_cost: number;
  installation_cost: number;
  other_cost: number;
  install_other_cost: number;
  total_cost: number;
  gross_profit: number;
  profit_pct: number;
}

export interface ComputedOrderTotals {
  basic_value: number;
  direct_cost: number;
  gross_profit: number;
  gross_profit_margin: number;
  gst_rate: number;
  gst_amount: number;
  total_order_value: number;
}

export class CostingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CostingValidationError";
  }
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Extracts a concise, normalized single-line product title (<= 255 chars)
 * from quotation/manual line item text, stripping wide alignment padding and
 * inline bullet spec lists that belong in quotation descriptions.
 */
export function normalizeOrderProductName(rawName: unknown, maxLength = 255): string {
  const firstLine = String(rawName ?? "").split(/\r?\n/)[0] || "";
  const primarySegment = firstLine.split(/\s{4,}|•/)[0] || firstLine;
  const collapsed = primarySegment.replace(/\s+/g, " ").trim();
  const base = collapsed || firstLine.replace(/\s+/g, " ").trim() || "Item";
  if (base.length <= maxLength) return base;
  return base.slice(0, maxLength).trim();
}

export function parseFiniteNonNeg(
  value: unknown,
  fieldLabel: string,
  allowZero = true
): number {
  if (value === null || value === undefined || value === "") {
    if (allowZero) return 0;
    throw new CostingValidationError(`${fieldLabel} must be greater than 0.`);
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    throw new CostingValidationError(`${fieldLabel} must be a valid number.`);
  }
  if (num < 0) {
    throw new CostingValidationError(`${fieldLabel} cannot be negative.`);
  }
  if (!allowZero && num <= 0) {
    throw new CostingValidationError(`${fieldLabel} must be greater than 0.`);
  }
  return num;
}

export function computeOrderItemCosting(
  input: RawOrderItemInput,
  rowIndex = 0
): ComputedOrderItem {
  const rowTag = `Row ${rowIndex + 1}`;
  const productName = normalizeOrderProductName(input.product_name || input.name || "Item", 255);

  const qty = round2(parseFiniteNonNeg(input.qty, `${rowTag} Quantity`, false));
  const sellingPrice = round2(
    parseFiniteNonNeg(
      input.selling_price ?? input.price ?? 0,
      `${rowTag} Selling Price / Unit`,
      true
    )
  );
  const salesValue = round2(qty * sellingPrice);

  const installationCost = round2(
    parseFiniteNonNeg(input.installation_cost ?? 0, `${rowTag} Installation Cost`, true)
  );
  const otherCost = round2(
    parseFiniteNonNeg(input.other_cost ?? 0, `${rowTag} Other Cost`, true)
  );
  const installOtherCost = round2(installationCost + otherCost);

  let manufacturingCostUnit = 0;
  let manufacturingCost = 0;

  const hasUnitCost =
    input.manufacturing_cost_unit !== undefined &&
    input.manufacturing_cost_unit !== null &&
    input.manufacturing_cost_unit !== "";

  if (input.preserve_total_manufacturing_cost && input.manufacturing_cost !== undefined) {
    manufacturingCost = round2(
      parseFiniteNonNeg(input.manufacturing_cost, `${rowTag} Total Manufacturing Cost`, true)
    );
    manufacturingCostUnit = qty > 0 ? round2(manufacturingCost / qty) : 0;
  } else if (hasUnitCost) {
    manufacturingCostUnit = round2(
      parseFiniteNonNeg(
        input.manufacturing_cost_unit,
        `${rowTag} Manufacturing Cost / Unit`,
        true
      )
    );
    manufacturingCost = round2(qty * manufacturingCostUnit);
  } else {
    // Legacy/direct total-cost payload fallback without double multiplication
    manufacturingCost = round2(
      parseFiniteNonNeg(input.manufacturing_cost ?? 0, `${rowTag} Total Manufacturing Cost`, true)
    );
    manufacturingCostUnit = qty > 0 ? round2(manufacturingCost / qty) : 0;
  }

  const totalCost = round2(manufacturingCost + installOtherCost);
  const grossProfit = round2(salesValue - totalCost);
  const profitPct = salesValue > 0 ? round2((grossProfit / salesValue) * 100) : 0;

  return {
    product_name: productName,
    category: input.category ? String(input.category).trim() : null,
    qty,
    selling_price: sellingPrice,
    sales_value: salesValue,
    manufacturing_cost_unit: manufacturingCostUnit,
    manufacturing_cost: manufacturingCost,
    installation_cost: installationCost,
    other_cost: otherCost,
    install_other_cost: installOtherCost,
    total_cost: totalCost,
    gross_profit: grossProfit,
    profit_pct: profitPct,
  };
}

export function computeOrderTotals(
  items: ComputedOrderItem[],
  gstRateInput: unknown,
  fallbackBasicValue?: unknown
): ComputedOrderTotals {
  const gstRate = round2(parseFiniteNonNeg(gstRateInput ?? 18, "GST Rate", true));
  const basicValue =
    items.length > 0
      ? round2(items.reduce((sum, it) => sum + it.sales_value, 0))
      : round2(parseFiniteNonNeg(fallbackBasicValue ?? 0, "Order Basic Value", true));
  const directCost = round2(items.reduce((sum, it) => sum + it.total_cost, 0));
  const grossProfit = round2(basicValue - directCost);
  const grossProfitMargin =
    basicValue > 0 ? round2((grossProfit / basicValue) * 100) : 0;
  const gstAmount = round2((basicValue * gstRate) / 100);
  const totalOrderValue = round2(basicValue + gstAmount);

  return {
    basic_value: basicValue,
    direct_cost: directCost,
    gross_profit: grossProfit,
    gross_profit_margin: grossProfitMargin,
    gst_rate: gstRate,
    gst_amount: gstAmount,
    total_order_value: totalOrderValue,
  };
}
