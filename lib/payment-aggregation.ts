/**
 * Centralized Effective Payment Aggregation (Customer & Supplier)
 *
 * Historical production databases contain reversed original payments (`status = 'Reversed'`)
 * alongside linked negative reversal rows whose status may be either `'Reversal'` or `'Posted'`.
 * Simply summing `CASE WHEN status = 'Posted' THEN amount ELSE 0 END` deducts those reversed
 * payments twice (excluding the +X original while still subtracting the -X reversal row).
 *
 * These canonical SQL and TypeScript helpers resolve net effective payments using reversal
 * relationships (`reversal_of_id`, `payment_type`, `status`) while preserving genuine refunds,
 * partial payments, advances, and period/FY filters — without modifying historical rows or
 * interfering with double-entry journal vouchers / bank ledgers.
 */

export interface PaymentRowLike {
  id?: string | null;
  order_id?: string | null;
  supplier_invoice_id?: string | null;
  amount?: number | string | null;
  tds_amount?: number | string | null;
  status?: string | null;
  payment_type?: string | null;
  reversal_of_id?: string | null;
  notes?: string | null;
}

export interface PaymentContext<T extends PaymentRowLike = PaymentRowLike> {
  byId: Map<string, T>;
  reversedOrderIds: Set<string>;
  reversedSupplierInvoiceIds: Set<string>;
  hasUnlinkedReversedCustomerNullOrder: boolean;
  hasUnlinkedReversedSupplierNullInv: boolean;
}

function roundMoney2(n: unknown): number {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function isLegacyUnlinkedReversal(row: PaymentRowLike): boolean {
  const revOf = String(row.reversal_of_id || "").trim();
  if (revOf) return false;
  const pType = String(row.payment_type || "").trim().toLowerCase();
  if (pType === "reversal") return true;
  const amt = Number(row.amount || 0);
  const notes = String(row.notes || "").trim().toLowerCase();
  return amt < 0 && /^reversal\s+of\b/.test(notes);
}

/**
 * SQL expression returning signed effective receipt contribution for `finance_customer_payments`.
 */
export function effectiveCustomerPaymentSql(alias: string = "fcp"): string {
  return `
    CASE
      WHEN ${alias}.status = 'Refund' THEN -ABS(${alias}.amount)
      WHEN COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') <> '' THEN
        CASE
          WHEN ${alias}.status IN ('Posted', 'Reversal') AND EXISTS (
            SELECT 1 FROM finance_customer_payments _orig
            WHERE _orig.id = ${alias}.reversal_of_id AND _orig.status = 'Posted'
          ) THEN ${alias}.amount
          ELSE 0
        END
      WHEN LOWER(COALESCE(${alias}.payment_type, '')) = 'reversal'
        OR (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b') THEN
        CASE
          WHEN ${alias}.status = 'Posted' AND NOT EXISTS (
            SELECT 1 FROM finance_customer_payments _rev
            WHERE _rev.order_id IS NOT DISTINCT FROM ${alias}.order_id
              AND _rev.status = 'Reversed'
          ) THEN ${alias}.amount
          ELSE 0
        END
      WHEN ${alias}.status = 'Posted' THEN ${alias}.amount
      ELSE 0
    END
  `.trim();
}

/**
 * SQL boolean predicate matching only effective customer payment/refund rows
 * (excludes reversed originals and already-cancelled reversal entries).
 */
export function effectiveCustomerPaymentFilterSql(alias: string = "fcp"): string {
  return `
    (
      ${alias}.status = 'Refund'
      OR (
        ${alias}.status = 'Posted'
        AND COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') = ''
        AND LOWER(COALESCE(${alias}.payment_type, '')) <> 'reversal'
        AND NOT (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b')
      )
      OR (
        COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') <> ''
        AND ${alias}.status IN ('Posted', 'Reversal')
        AND EXISTS (
          SELECT 1 FROM finance_customer_payments _orig
          WHERE _orig.id = ${alias}.reversal_of_id AND _orig.status = 'Posted'
        )
      )
      OR (
        ${alias}.status = 'Posted'
        AND COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') = ''
        AND (
          LOWER(COALESCE(${alias}.payment_type, '')) = 'reversal'
          OR (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b')
        )
        AND NOT EXISTS (
          SELECT 1 FROM finance_customer_payments _rev
          WHERE _rev.order_id IS NOT DISTINCT FROM ${alias}.order_id
            AND _rev.status = 'Reversed'
        )
      )
    )
  `.trim();
}

/**
 * SQL expression returning signed effective supplier settlement or cash payment for `supplier_payments`.
 */
export function effectiveSupplierPaymentSql(
  alias: string = "sp",
  options: { includeTds?: boolean } = {}
): string {
  const amtExpr = options.includeTds
    ? `(${alias}.amount + CASE WHEN ${alias}.amount < 0 THEN -ABS(COALESCE(${alias}.tds_amount, 0)) ELSE COALESCE(${alias}.tds_amount, 0) END)`
    : `${alias}.amount`;

  return `
    CASE
      WHEN ${alias}.status = 'Refund' THEN -ABS(${amtExpr})
      WHEN COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') <> '' THEN
        CASE
          WHEN ${alias}.status IN ('Posted', 'Reversal') AND EXISTS (
            SELECT 1 FROM supplier_payments _orig
            WHERE _orig.id = ${alias}.reversal_of_id AND _orig.status = 'Posted'
          ) THEN ${amtExpr}
          ELSE 0
        END
      WHEN LOWER(COALESCE(${alias}.payment_type, '')) = 'reversal'
        OR (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b') THEN
        CASE
          WHEN ${alias}.status = 'Posted' AND NOT EXISTS (
            SELECT 1 FROM supplier_payments _rev
            WHERE _rev.supplier_invoice_id IS NOT DISTINCT FROM ${alias}.supplier_invoice_id
              AND _rev.status = 'Reversed'
          ) THEN ${amtExpr}
          ELSE 0
        END
      WHEN ${alias}.status = 'Posted' THEN ${amtExpr}
      ELSE 0
    END
  `.trim();
}

/**
 * SQL boolean predicate matching only effective supplier payment rows.
 */
export function effectiveSupplierPaymentFilterSql(alias: string = "sp"): string {
  return `
    (
      ${alias}.status = 'Refund'
      OR (
        ${alias}.status = 'Posted'
        AND COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') = ''
        AND LOWER(COALESCE(${alias}.payment_type, '')) <> 'reversal'
        AND NOT (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b')
      )
      OR (
        COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') <> ''
        AND ${alias}.status IN ('Posted', 'Reversal')
        AND EXISTS (
          SELECT 1 FROM supplier_payments _orig
          WHERE _orig.id = ${alias}.reversal_of_id AND _orig.status = 'Posted'
        )
      )
      OR (
        ${alias}.status = 'Posted'
        AND COALESCE(NULLIF(TRIM(${alias}.reversal_of_id), ''), '') = ''
        AND (
          LOWER(COALESCE(${alias}.payment_type, '')) = 'reversal'
          OR (${alias}.amount < 0 AND LOWER(COALESCE(${alias}.notes, '')) ~ '^reversal\\s+of\\b')
        )
        AND NOT EXISTS (
          SELECT 1 FROM supplier_payments _rev
          WHERE _rev.supplier_invoice_id IS NOT DISTINCT FROM ${alias}.supplier_invoice_id
            AND _rev.status = 'Reversed'
        )
      )
    )
  `.trim();
}

export function buildPaymentContext<T extends PaymentRowLike>(allRows: T[]): PaymentContext<T> {
  const byId = new Map<string, T>();
  const reversedOrderIds = new Set<string>();
  const reversedSupplierInvoiceIds = new Set<string>();
  let hasUnlinkedReversedCustomerNullOrder = false;
  let hasUnlinkedReversedSupplierNullInv = false;

  for (const r of allRows) {
    if (r.id) byId.set(String(r.id), r);
    if (r.status === "Reversed") {
      const ordId = r.order_id ? String(r.order_id).trim() : "";
      if (ordId) reversedOrderIds.add(ordId);
      else hasUnlinkedReversedCustomerNullOrder = true;

      const invId = r.supplier_invoice_id ? String(r.supplier_invoice_id).trim() : "";
      if (invId) reversedSupplierInvoiceIds.add(invId);
      else hasUnlinkedReversedSupplierNullInv = true;
    }
  }

  return {
    byId,
    reversedOrderIds,
    reversedSupplierInvoiceIds,
    hasUnlinkedReversedCustomerNullOrder,
    hasUnlinkedReversedSupplierNullInv,
  };
}

export function getEffectiveCustomerPaymentAmount<T extends PaymentRowLike>(
  row: T,
  ctx?: PaymentContext<T>
): number {
  const status = String(row.status || "");
  const rawAmt = Number(row.amount || 0);
  if (!Number.isFinite(rawAmt)) return 0;

  if (status === "Refund") {
    return roundMoney2(-Math.abs(rawAmt));
  }

  const revOf = String(row.reversal_of_id || "").trim();
  if (revOf) {
    if (status !== "Posted" && status !== "Reversal") return 0;
    const orig = ctx?.byId.get(revOf);
    return orig && orig.status === "Posted" ? roundMoney2(rawAmt) : 0;
  }

  if (isLegacyUnlinkedReversal(row)) {
    if (status !== "Posted") return 0;
    if (!ctx) return 0;
    const ordId = row.order_id ? String(row.order_id).trim() : "";
    const hasReversedInScope = ordId
      ? ctx.reversedOrderIds.has(ordId)
      : ctx.hasUnlinkedReversedCustomerNullOrder;
    return hasReversedInScope ? 0 : roundMoney2(rawAmt);
  }

  if (status === "Posted") {
    return roundMoney2(rawAmt);
  }
  return 0;
}

export function isEffectiveCustomerPaymentRow<T extends PaymentRowLike>(
  row: T,
  ctx?: PaymentContext<T>
): boolean {
  const status = String(row.status || "");
  if (status === "Refund") return true;

  const revOf = String(row.reversal_of_id || "").trim();
  if (revOf) {
    if (status !== "Posted" && status !== "Reversal") return false;
    const orig = ctx?.byId.get(revOf);
    return Boolean(orig && orig.status === "Posted");
  }

  if (isLegacyUnlinkedReversal(row)) {
    if (status !== "Posted" || !ctx) return false;
    const ordId = row.order_id ? String(row.order_id).trim() : "";
    const hasReversedInScope = ordId
      ? ctx.reversedOrderIds.has(ordId)
      : ctx.hasUnlinkedReversedCustomerNullOrder;
    return !hasReversedInScope;
  }

  return status === "Posted";
}

export function sumEffectiveCustomerPayments<T extends PaymentRowLike>(
  rows: T[],
  allRowsForContext: T[] = rows
): number {
  const ctx = buildPaymentContext(allRowsForContext);
  let total = 0;
  for (const r of rows) {
    total += getEffectiveCustomerPaymentAmount(r, ctx);
  }
  return roundMoney2(total);
}

export function getEffectiveSupplierPaymentAmount<T extends PaymentRowLike>(
  row: T,
  ctx?: PaymentContext<T>,
  options: { includeTds?: boolean } = {}
): number {
  const status = String(row.status || "");
  const baseAmt = Number(row.amount || 0);
  if (!Number.isFinite(baseAmt)) return 0;
  const tds = Number(row.tds_amount || 0);
  const signedTotal = options.includeTds
    ? baseAmt + (baseAmt < 0 ? -Math.abs(tds) : tds)
    : baseAmt;

  if (status === "Refund") {
    return roundMoney2(-Math.abs(signedTotal));
  }

  const revOf = String(row.reversal_of_id || "").trim();
  if (revOf) {
    if (status !== "Posted" && status !== "Reversal") return 0;
    const orig = ctx?.byId.get(revOf);
    return orig && orig.status === "Posted" ? roundMoney2(signedTotal) : 0;
  }

  if (isLegacyUnlinkedReversal(row)) {
    if (status !== "Posted" || !ctx) return 0;
    const invId = row.supplier_invoice_id ? String(row.supplier_invoice_id).trim() : "";
    const hasReversedInScope = invId
      ? ctx.reversedSupplierInvoiceIds.has(invId)
      : ctx.hasUnlinkedReversedSupplierNullInv;
    return hasReversedInScope ? 0 : roundMoney2(signedTotal);
  }

  if (status === "Posted") {
    return roundMoney2(signedTotal);
  }
  return 0;
}

export function isEffectiveSupplierPaymentRow<T extends PaymentRowLike>(
  row: T,
  ctx?: PaymentContext<T>
): boolean {
  const status = String(row.status || "");
  if (status === "Refund") return true;

  const revOf = String(row.reversal_of_id || "").trim();
  if (revOf) {
    if (status !== "Posted" && status !== "Reversal") return false;
    const orig = ctx?.byId.get(revOf);
    return Boolean(orig && orig.status === "Posted");
  }

  if (isLegacyUnlinkedReversal(row)) {
    if (status !== "Posted" || !ctx) return false;
    const invId = row.supplier_invoice_id ? String(row.supplier_invoice_id).trim() : "";
    const hasReversedInScope = invId
      ? ctx.reversedSupplierInvoiceIds.has(invId)
      : ctx.hasUnlinkedReversedSupplierNullInv;
    return !hasReversedInScope;
  }

  return status === "Posted";
}

export function sumEffectiveSupplierPayments<T extends PaymentRowLike>(
  rows: T[],
  allRowsForContext: T[] = rows,
  options: { includeTds?: boolean } = {}
): number {
  const ctx = buildPaymentContext(allRowsForContext);
  let total = 0;
  for (const r of rows) {
    total += getEffectiveSupplierPaymentAmount(r, ctx, options);
  }
  return roundMoney2(total);
}
