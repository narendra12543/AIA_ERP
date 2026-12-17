-- ==============================================================================
-- AVEN360 ERP — Migration 026: Unified Smart Billing, Procurement,
-- Delivery Challans, Supplier Payments, Payment Follow-ups & Indexes
-- 100% additive, idempotent, preserves all historical production records.
-- ==============================================================================

BEGIN;

-- 1. Finance Orders: B2B/B2C classification, optional GSTIN, independent billing/payment/execution statuses
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS customer_gstin TEXT DEFAULT '';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS billing_type VARCHAR(10) NOT NULL DEFAULT 'B2B';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS place_of_supply TEXT DEFAULT '';
ALTER TABLE finance_orders ALTER COLUMN place_of_supply SET DEFAULT '';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS client_state TEXT DEFAULT '';
ALTER TABLE finance_orders ALTER COLUMN client_state SET DEFAULT '';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS client_address TEXT DEFAULT '';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS billing_status VARCHAR(40) NOT NULL DEFAULT 'Not Invoiced';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(40) NOT NULL DEFAULT 'Unpaid';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS execution_status VARCHAR(40) NOT NULL DEFAULT 'Confirmed';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS invoiced_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS next_followup_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS last_followup_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS reconciliation_flag BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS reconciliation_note TEXT DEFAULT '';

-- Safe non-destructive GST state code normalizer (official GST state codes 01-38 & 97)
CREATE OR REPLACE FUNCTION normalize_indian_gst_state_code(raw_val TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT CASE
    WHEN raw_val IS NULL OR BTRIM(raw_val) = '' THEN NULL
    WHEN UPPER(BTRIM(raw_val)) ~ '^(0[1-9]|[12][0-9]|3[0-8]|97)($|[^0-9])'
      THEN SUBSTRING(UPPER(BTRIM(raw_val)) FROM '^(0[1-9]|[12][0-9]|3[0-8]|97)')
    WHEN UPPER(BTRIM(raw_val)) ~ '^[1-9]($|[^0-9])'
      THEN '0' || SUBSTRING(UPPER(BTRIM(raw_val)) FROM '^([1-9])')
    ELSE CASE UPPER(REGEXP_REPLACE(BTRIM(raw_val), '\s+', ' ', 'g'))
      WHEN 'JAMMU AND KASHMIR' THEN '01'
      WHEN 'JAMMU & KASHMIR' THEN '01'
      WHEN 'HIMACHAL PRADESH' THEN '02'
      WHEN 'PUNJAB' THEN '03'
      WHEN 'CHANDIGARH' THEN '04'
      WHEN 'UTTARAKHAND' THEN '05'
      WHEN 'UTTARANCHAL' THEN '05'
      WHEN 'HARYANA' THEN '06'
      WHEN 'DELHI' THEN '07'
      WHEN 'NEW DELHI' THEN '07'
      WHEN 'NCT OF DELHI' THEN '07'
      WHEN 'RAJASTHAN' THEN '08'
      WHEN 'UTTAR PRADESH' THEN '09'
      WHEN 'BIHAR' THEN '10'
      WHEN 'SIKKIM' THEN '11'
      WHEN 'ARUNACHAL PRADESH' THEN '12'
      WHEN 'NAGALAND' THEN '13'
      WHEN 'MANIPUR' THEN '14'
      WHEN 'MIZORAM' THEN '15'
      WHEN 'TRIPURA' THEN '16'
      WHEN 'MEGHALAYA' THEN '17'
      WHEN 'ASSAM' THEN '18'
      WHEN 'WEST BENGAL' THEN '19'
      WHEN 'JHARKHAND' THEN '20'
      WHEN 'ODISHA' THEN '21'
      WHEN 'ORISSA' THEN '21'
      WHEN 'CHHATTISGARH' THEN '22'
      WHEN 'MADHYA PRADESH' THEN '23'
      WHEN 'GUJARAT' THEN '24'
      WHEN 'DAMAN AND DIU' THEN '25'
      WHEN 'DAMAN & DIU' THEN '25'
      WHEN 'DADRA AND NAGAR HAVELI' THEN '26'
      WHEN 'DADRA & NAGAR HAVELI' THEN '26'
      WHEN 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU' THEN '26'
      WHEN 'MAHARASHTRA' THEN '27'
      WHEN 'KARNATAKA' THEN '29'
      WHEN 'GOA' THEN '30'
      WHEN 'LAKSHADWEEP' THEN '31'
      WHEN 'KERALA' THEN '32'
      WHEN 'TAMIL NADU' THEN '33'
      WHEN 'TAMILNADU' THEN '33'
      WHEN 'PUDUCHERRY' THEN '34'
      WHEN 'PONDICHERRY' THEN '34'
      WHEN 'ANDAMAN AND NICOBAR ISLANDS' THEN '35'
      WHEN 'ANDAMAN & NICOBAR' THEN '35'
      WHEN 'TELANGANA' THEN '36'
      WHEN 'ANDHRA PRADESH' THEN '37'
      WHEN 'LADAKH' THEN '38'
      WHEN 'OTHER TERRITORY' THEN '97'
      ELSE NULL
    END
  END;
$$;

-- Safe one-time backfill ONLY before 026 is recorded in schema_migrations.
-- Reruns never overwrite subsequent operational updates on finance_orders.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations WHERE version = '026_unified_billing_procurement_challan_reminders'
  ) THEN
    UPDATE finance_orders
    SET
      customer_gstin = UPPER(COALESCE(NULLIF(TRIM(customer_gstin), ''), NULLIF(TRIM(quotation_snapshot->>'client_gstin'), ''), '')),
      billing_type = CASE
        WHEN UPPER(COALESCE(NULLIF(TRIM(customer_gstin), ''), NULLIF(TRIM(quotation_snapshot->>'client_gstin'), ''), '')) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$' THEN 'B2B'
        WHEN COALESCE(NULLIF(TRIM(customer_gstin), ''), NULLIF(TRIM(quotation_snapshot->>'client_gstin'), ''), '') <> '' THEN 'B2B'
        ELSE 'B2C'
      END,
      place_of_supply = COALESCE(
        NULLIF(TRIM(place_of_supply), ''),
        NULLIF(TRIM(quotation_snapshot->>'place_of_supply'), ''),
        NULLIF(TRIM(quotation_snapshot->>'state'), ''),
        ''
      ),
      client_state = COALESCE(
        NULLIF(TRIM(client_state), ''),
        NULLIF(TRIM(quotation_snapshot->>'state'), ''),
        NULLIF(TRIM(quotation_snapshot->>'place_of_supply'), ''),
        ''
      ),
      invoiced_amount = CASE
        WHEN COALESCE(invoiced_amount, 0) > 0 THEN invoiced_amount
        WHEN COALESCE(tax_invoice_amount, 0) > 0 THEN tax_invoice_amount
        ELSE 0
      END,
      billing_status = CASE
        WHEN billing_status <> 'Not Invoiced' THEN billing_status
        WHEN order_status = 'Cancelled' THEN 'Cancelled'
        WHEN COALESCE(TRIM(tax_invoice_number), '') <> '' AND COALESCE(tax_invoice_amount, 0) > 0 AND (tax_invoice_amount + 1) >= COALESCE(total_order_value, 0) AND COALESCE(total_order_value, 0) > 0 THEN 'Fully Invoiced'
        WHEN COALESCE(TRIM(tax_invoice_number), '') <> '' OR COALESCE(tax_invoice_amount, 0) > 0 THEN 'Partially Invoiced'
        ELSE 'Not Invoiced'
      END,
      execution_status = CASE
        WHEN execution_status <> 'Confirmed' THEN execution_status
        WHEN order_status IN ('Financially Closed', 'Completed') THEN 'Completed'
        WHEN order_status = 'In Execution' THEN 'In Progress'
        WHEN order_status = 'Delivered' THEN 'Delivered'
        ELSE 'Confirmed'
      END,
      reconciliation_flag = CASE
        WHEN order_status <> 'Cancelled'
          AND COALESCE(TRIM(tax_invoice_number), '') <> ''
          AND (
            COALESCE(tax_invoice_amount, 0) <= 0
            OR tax_invoice_date IS NULL
            OR COALESCE(NULLIF(TRIM(place_of_supply), ''), NULLIF(TRIM(quotation_snapshot->>'place_of_supply'), ''), NULLIF(TRIM(quotation_snapshot->>'state'), ''), '') = ''
          )
        THEN true
        ELSE reconciliation_flag
      END,
      reconciliation_note = CASE
        WHEN COALESCE(reconciliation_note, '') LIKE '%Historical TI%' THEN reconciliation_note
        WHEN order_status <> 'Cancelled' AND COALESCE(TRIM(tax_invoice_number), '') <> '' AND COALESCE(tax_invoice_amount, 0) <= 0
          THEN TRIM(BOTH '; ' FROM COALESCE(reconciliation_note, '') || '; Historical TI number present without tax_invoice_amount')
        WHEN order_status <> 'Cancelled' AND COALESCE(TRIM(tax_invoice_number), '') <> '' AND tax_invoice_date IS NULL
          THEN TRIM(BOTH '; ' FROM COALESCE(reconciliation_note, '') || '; Historical TI date missing')
        WHEN order_status <> 'Cancelled' AND COALESCE(TRIM(tax_invoice_number), '') <> '' AND COALESCE(NULLIF(TRIM(place_of_supply), ''), NULLIF(TRIM(quotation_snapshot->>'place_of_supply'), ''), NULLIF(TRIM(quotation_snapshot->>'state'), ''), '') = ''
          THEN TRIM(BOTH '; ' FROM COALESCE(reconciliation_note, '') || '; Historical place_of_supply unspecified')
        ELSE reconciliation_note
      END;

    WITH net_pay AS (
      SELECT
        order_id,
        COALESCE(SUM(
          CASE
            WHEN status = 'Posted' THEN amount
            WHEN status = 'Refund' THEN -ABS(amount)
            ELSE 0
          END
        ), 0) AS net_paid
      FROM finance_customer_payments
      GROUP BY order_id
    )
    UPDATE finance_orders fo
    SET payment_status = CASE
      WHEN fo.order_status = 'Cancelled' THEN 'Cancelled'
      WHEN COALESCE(np.net_paid, 0) <= 0 THEN 'Unpaid'
      WHEN COALESCE(np.net_paid, 0) > COALESCE(fo.total_order_value, 0) + 1 THEN 'Overpaid'
      WHEN COALESCE(np.net_paid, 0) + 1 >= COALESCE(fo.total_order_value, 0) AND COALESCE(fo.total_order_value, 0) > 0 THEN 'Fully Paid'
      ELSE 'Partially Paid'
    END
    FROM (
      SELECT fo2.id AS oid, np2.net_paid
      FROM finance_orders fo2
      LEFT JOIN net_pay np2 ON np2.order_id = fo2.id
    ) np
    WHERE fo.id = np.oid;
  END IF;
END $$;

-- 2. Customer Invoices (Supports Multiple Partial/Final Tax Invoices, Credit/Debit Notes, B2B & B2C)
-- Protected with ON DELETE RESTRICT on finance_orders so finalized financial records cannot cascade delete.
CREATE TABLE IF NOT EXISTS customer_invoices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  order_id VARCHAR(100) REFERENCES finance_orders(id) ON DELETE RESTRICT,
  quotation_id VARCHAR(100),
  quotation_no VARCHAR(100),
  invoice_no VARCHAR(120) NOT NULL,
  invoice_type VARCHAR(30) NOT NULL DEFAULT 'Tax Invoice',
  reference_invoice_id TEXT,
  fy_code VARCHAR(16) NOT NULL,
  invoice_date DATE,
  due_date DATE,
  client_id VARCHAR(100),
  client_name VARCHAR(255) NOT NULL,
  client_address TEXT DEFAULT '',
  place_of_supply TEXT DEFAULT '',
  client_state TEXT DEFAULT '',
  gst_registration_type VARCHAR(10) NOT NULL DEFAULT 'B2B',
  customer_gstin TEXT DEFAULT '',
  taxable_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  cgst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  sgst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  igst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  round_off NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'Finalized',
  needs_reconciliation BOOLEAN NOT NULL DEFAULT false,
  reconciliation_reason TEXT DEFAULT '',
  cancelled_reason TEXT,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE customer_invoices ALTER COLUMN invoice_date DROP NOT NULL;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS needs_reconciliation BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS reconciliation_reason TEXT DEFAULT '';

-- Ensure existing staging FK (if created earlier) uses ON DELETE RESTRICT instead of CASCADE
DO $$
DECLARE
  fk_name text;
BEGIN
  SELECT tc.constraint_name INTO fk_name
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
  WHERE tc.table_schema = 'public'
    AND tc.table_name = 'customer_invoices'
    AND tc.constraint_type = 'FOREIGN KEY'
    AND kcu.column_name = 'order_id'
  LIMIT 1;
  IF fk_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE customer_invoices DROP CONSTRAINT %I', fk_name);
    ALTER TABLE customer_invoices
      ADD CONSTRAINT customer_invoices_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES finance_orders(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customer_invoices_order ON customer_invoices(order_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_invoices_fy_date ON customer_invoices(fy_code, invoice_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_invoices_unique_legal_scope
  ON customer_invoices(company_id, fy_code, UPPER(TRIM(invoice_no)))
  WHERE status = 'Finalized' AND invoice_type IN ('Tax Invoice', 'Credit Note', 'Debit Note');

-- Idempotent conservative historical backfill ONLY before 026 is recorded:
-- * Zero implicit 18% GST fallback; preserves legitimate zero-rated / exempt orders (0% / 0 GST)
-- * Never assumes Maharashtra ('27') when authoritative supplier GST registration data is unavailable
-- * Validates and normalizes official Indian GST state codes (01-38, 97) before CGST/SGST vs IGST split
-- * Routes duplicate, unpriced, partial-uncertain, missing-POS, or missing-supplier-GSTIN orders to Pending Reconciliation (never silently dropped)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations WHERE version = '026_unified_billing_procurement_challan_reminders'
  ) THEN
    WITH prepared_orders AS (
      SELECT
        fo.*,
        COALESCE(NULLIF(TRIM(fo.issuing_company_id), ''), 'primary') AS resolved_company_id,
        UPPER(COALESCE(
          NULLIF(TRIM(fo.company_snapshot->>'gstin'), ''),
          NULLIF(TRIM(cp.gstin), ''),
          ''
        )) AS authoritative_supplier_gstin,
        UPPER(COALESCE(
          NULLIF(TRIM(fo.customer_gstin), ''),
          NULLIF(TRIM(fo.quotation_snapshot->>'client_gstin'), ''),
          ''
        )) AS resolved_customer_gstin,
        COALESCE(
          NULLIF(TRIM(fo.place_of_supply), ''),
          NULLIF(TRIM(fo.quotation_snapshot->>'place_of_supply'), ''),
          NULLIF(TRIM(fo.client_state), ''),
          NULLIF(TRIM(fo.quotation_snapshot->>'state'), ''),
          ''
        ) AS resolved_place_of_supply_text,
        COALESCE(
          NULLIF(TRIM(fo.client_state), ''),
          NULLIF(TRIM(fo.quotation_snapshot->>'state'), ''),
          ''
        ) AS resolved_client_state,
        COUNT(*) FILTER (WHERE fo.order_status <> 'Cancelled') OVER (
          PARTITION BY COALESCE(NULLIF(TRIM(fo.issuing_company_id), ''), 'primary'),
                       fo.fy_code,
                       UPPER(TRIM(fo.tax_invoice_number))
        ) AS historical_ti_dup_count
      FROM finance_orders fo
      LEFT JOIN company_profiles cp
        ON cp.id = COALESCE(NULLIF(TRIM(fo.issuing_company_id), ''), 'primary')
      WHERE COALESCE(TRIM(fo.tax_invoice_number), '') <> ''
    ),
    classified_orders AS (
      SELECT
        po.*,
        CASE
          WHEN po.authoritative_supplier_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
            THEN normalize_indian_gst_state_code(SUBSTRING(po.authoritative_supplier_gstin, 1, 2))
          ELSE NULL
        END AS supplier_state_code,
        COALESCE(
          normalize_indian_gst_state_code(po.resolved_place_of_supply_text),
          CASE
            WHEN po.resolved_customer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
              THEN normalize_indian_gst_state_code(SUBSTRING(po.resolved_customer_gstin, 1, 2))
            ELSE NULL
          END
        ) AS buyer_pos_code,
        (
          po.historical_ti_dup_count > 1
          OR EXISTS (
            SELECT 1 FROM customer_invoices ci
            WHERE ci.company_id = po.resolved_company_id
              AND ci.fy_code = po.fy_code
              AND UPPER(TRIM(ci.invoice_no)) = UPPER(TRIM(po.tax_invoice_number))
              AND ci.status = 'Finalized'
              AND ci.invoice_type IN ('Tax Invoice', 'Credit Note', 'Debit Note')
              AND ci.id <> ('cinv_backfill_' || po.id)
          )
        ) AS has_ti_collision,
        -- Classify tax certainty & amounts without any implicit 18% fallback
        CASE
          WHEN COALESCE(po.tax_invoice_amount, 0) <= 0 THEN false
          -- Full order invoiced: use authoritative basic_value & gst_amount (including legitimate 0% zero-rated)
          WHEN ABS(po.tax_invoice_amount - COALESCE(po.total_order_value, 0)) <= 1
            AND (COALESCE(po.basic_value, 0) > 0 OR COALESCE(po.gst_amount, 0) > 0)
            THEN true
          -- Legitimate zero-rated / exempt order (partial or full): gst_rate = 0 and gst_amount = 0
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate = 0
            AND COALESCE(po.gst_amount, 0) = 0
            AND (COALESCE(po.total_order_value, 0) <= 0 OR ABS(COALESCE(po.basic_value, 0) - COALESCE(po.total_order_value, 0)) <= 2)
            THEN true
          -- Partial invoice with explicit verified GST rate consistent with order math
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate > 0
            AND COALESCE(po.basic_value, 0) > 0
            AND COALESCE(po.gst_amount, 0) > 0
            AND ABS(COALESCE(po.gst_amount, 0) - ROUND(COALESCE(po.basic_value, 0) * po.gst_rate / 100.0, 2)) <= 2
            AND ABS((COALESCE(po.basic_value, 0) + COALESCE(po.gst_amount, 0)) - COALESCE(po.total_order_value, 0)) <= 2
            THEN true
          ELSE false
        END AS tax_is_certain,
        CASE
          WHEN COALESCE(po.tax_invoice_amount, 0) <= 0 THEN 0::numeric(15,2)
          WHEN ABS(po.tax_invoice_amount - COALESCE(po.total_order_value, 0)) <= 1
            AND (COALESCE(po.basic_value, 0) > 0 OR COALESCE(po.gst_amount, 0) > 0)
            THEN COALESCE(po.basic_value, 0)::numeric(15,2)
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate = 0
            AND COALESCE(po.gst_amount, 0) = 0
            AND (COALESCE(po.total_order_value, 0) <= 0 OR ABS(COALESCE(po.basic_value, 0) - COALESCE(po.total_order_value, 0)) <= 2)
            THEN COALESCE(po.tax_invoice_amount, 0)::numeric(15,2)
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate > 0
            AND COALESCE(po.basic_value, 0) > 0
            AND COALESCE(po.gst_amount, 0) > 0
            AND ABS(COALESCE(po.gst_amount, 0) - ROUND(COALESCE(po.basic_value, 0) * po.gst_rate / 100.0, 2)) <= 2
            AND ABS((COALESCE(po.basic_value, 0) + COALESCE(po.gst_amount, 0)) - COALESCE(po.total_order_value, 0)) <= 2
            THEN ROUND(po.tax_invoice_amount / (1.0 + po.gst_rate / 100.0), 2)::numeric(15,2)
          ELSE COALESCE(po.tax_invoice_amount, 0)::numeric(15,2)
        END AS calc_taxable_value,
        CASE
          WHEN COALESCE(po.tax_invoice_amount, 0) <= 0 THEN 0::numeric(15,2)
          WHEN ABS(po.tax_invoice_amount - COALESCE(po.total_order_value, 0)) <= 1
            AND (COALESCE(po.basic_value, 0) > 0 OR COALESCE(po.gst_amount, 0) > 0)
            THEN COALESCE(po.gst_amount, 0)::numeric(15,2)
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate = 0
            AND COALESCE(po.gst_amount, 0) = 0
            AND (COALESCE(po.total_order_value, 0) <= 0 OR ABS(COALESCE(po.basic_value, 0) - COALESCE(po.total_order_value, 0)) <= 2)
            THEN 0::numeric(15,2)
          WHEN po.gst_rate IS NOT NULL
            AND po.gst_rate > 0
            AND COALESCE(po.basic_value, 0) > 0
            AND COALESCE(po.gst_amount, 0) > 0
            AND ABS(COALESCE(po.gst_amount, 0) - ROUND(COALESCE(po.basic_value, 0) * po.gst_rate / 100.0, 2)) <= 2
            AND ABS((COALESCE(po.basic_value, 0) + COALESCE(po.gst_amount, 0)) - COALESCE(po.total_order_value, 0)) <= 2
            THEN (po.tax_invoice_amount - ROUND(po.tax_invoice_amount / (1.0 + po.gst_rate / 100.0), 2))::numeric(15,2)
          ELSE 0::numeric(15,2)
        END AS calc_total_gst
      FROM prepared_orders po
    )
    INSERT INTO customer_invoices (
      id, company_id, order_id, quotation_no, invoice_no, invoice_type, fy_code, invoice_date,
      due_date, client_id, client_name, client_address, place_of_supply, client_state,
      gst_registration_type, customer_gstin, taxable_value, cgst_amount, sgst_amount, igst_amount,
      tax_amount, total_amount, status, needs_reconciliation, reconciliation_reason, created_by
    )
    SELECT
      'cinv_backfill_' || co.id,
      co.resolved_company_id,
      co.id,
      co.quotation_no,
      TRIM(co.tax_invoice_number),
      'Tax Invoice',
      co.fy_code,
      co.tax_invoice_date,
      co.payment_due_date,
      co.client_id,
      co.client_name,
      COALESCE(NULLIF(TRIM(co.client_address), ''), NULLIF(TRIM(co.quotation_snapshot->>'client_address'), ''), ''),
      CASE
        WHEN co.buyer_pos_code IS NOT NULL AND co.resolved_place_of_supply_text <> '' THEN co.resolved_place_of_supply_text
        ELSE COALESCE(co.resolved_place_of_supply_text, '')
      END,
      co.resolved_client_state,
      CASE
        WHEN co.resolved_customer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$' THEN 'B2B'
        WHEN co.resolved_customer_gstin <> '' THEN 'B2B'
        ELSE 'B2C'
      END,
      co.resolved_customer_gstin,
      co.calc_taxable_value,
      -- CGST: only when tax is certain AND both normalized supplier state & buyer POS are known and match
      CASE
        WHEN co.tax_is_certain AND co.calc_total_gst > 0 AND co.supplier_state_code IS NOT NULL AND co.buyer_pos_code IS NOT NULL AND co.supplier_state_code = co.buyer_pos_code
          THEN ROUND(co.calc_total_gst / 2.0, 2)
        ELSE 0
      END,
      -- SGST
      CASE
        WHEN co.tax_is_certain AND co.calc_total_gst > 0 AND co.supplier_state_code IS NOT NULL AND co.buyer_pos_code IS NOT NULL AND co.supplier_state_code = co.buyer_pos_code
          THEN co.calc_total_gst - ROUND(co.calc_total_gst / 2.0, 2)
        ELSE 0
      END,
      -- IGST: only when tax is certain AND both normalized supplier state & buyer POS are known and differ
      CASE
        WHEN co.tax_is_certain AND co.calc_total_gst > 0 AND co.supplier_state_code IS NOT NULL AND co.buyer_pos_code IS NOT NULL AND co.supplier_state_code <> co.buyer_pos_code
          THEN co.calc_total_gst
        ELSE 0
      END,
      co.calc_total_gst,
      COALESCE(co.tax_invoice_amount, 0),
      CASE
        WHEN co.order_status = 'Cancelled' THEN 'Cancelled'
        WHEN co.has_ti_collision
          OR NOT co.tax_is_certain
          OR COALESCE(co.tax_invoice_amount, 0) <= 0
          OR co.tax_invoice_date IS NULL
          OR co.supplier_state_code IS NULL
          OR co.buyer_pos_code IS NULL
        THEN 'Pending Reconciliation'
        ELSE 'Finalized'
      END,
      CASE
        WHEN co.order_status <> 'Cancelled'
          AND (
            co.has_ti_collision
            OR NOT co.tax_is_certain
            OR COALESCE(co.tax_invoice_amount, 0) <= 0
            OR co.tax_invoice_date IS NULL
            OR co.supplier_state_code IS NULL
            OR co.buyer_pos_code IS NULL
          )
        THEN true
        ELSE false
      END,
      CASE
        WHEN co.order_status = 'Cancelled' THEN ''
        ELSE TRIM(BOTH '; ' FROM CONCAT_WS('; ',
          CASE WHEN co.has_ti_collision THEN 'Duplicate historical invoice number detected in same company/FY' END,
          CASE WHEN COALESCE(co.tax_invoice_amount, 0) <= 0 THEN 'Missing tax_invoice_amount on historical order' END,
          CASE WHEN co.tax_invoice_date IS NULL THEN 'Missing tax_invoice_date on historical order' END,
          CASE WHEN COALESCE(co.tax_invoice_amount, 0) > 0 AND NOT co.tax_is_certain THEN 'Uncertain historical GST rate/breakup (no implicit fallback applied)' END,
          CASE WHEN co.supplier_state_code IS NULL THEN 'Authoritative supplier GSTIN/state unavailable for issuing company' END,
          CASE WHEN co.buyer_pos_code IS NULL THEN 'Invalid or missing Indian GST place_of_supply' END
        ))
      END,
      COALESCE(co.created_by, 'system')
    FROM classified_orders co
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- 3. Payment Follow-ups & Follow-up History
CREATE TABLE IF NOT EXISTS payment_followups (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  order_id VARCHAR(100) NOT NULL REFERENCES finance_orders(id) ON DELETE CASCADE,
  invoice_id TEXT,
  invoice_no TEXT DEFAULT '',
  client_id VARCHAR(100),
  client_name VARCHAR(255) NOT NULL,
  due_date DATE,
  next_followup_date DATE NOT NULL DEFAULT CURRENT_DATE,
  last_followup_date DATE,
  promised_date DATE,
  responsible_user_id TEXT,
  responsible_email TEXT DEFAULT '',
  responsible_name TEXT DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'Upcoming',
  last_outcome TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  customer_auto_email BOOLEAN NOT NULL DEFAULT false,
  reminder_sent_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payment_followup_logs (
  id TEXT PRIMARY KEY,
  followup_id TEXT NOT NULL REFERENCES payment_followups(id) ON DELETE CASCADE,
  order_id VARCHAR(100) NOT NULL,
  action_type VARCHAR(40) NOT NULL DEFAULT 'note',
  channel VARCHAR(30) DEFAULT 'internal',
  customer_response TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  promised_date DATE,
  next_followup_date DATE,
  actor_user_id TEXT,
  actor_name TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_payment_followups_due ON payment_followups(status, next_followup_date);
CREATE INDEX IF NOT EXISTS idx_payment_followups_order ON payment_followups(order_id);

-- 4. Purchase Orders & Supplier Purchase Bills Enhancements
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS billing_status VARCHAR(40) DEFAULT 'Pending';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS billed_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS po_category TEXT DEFAULT 'Project Material Purchase';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS vendor_gstin TEXT DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS payment_terms TEXT DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS delivery_requirements TEXT DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS gst_breakup JSONB;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS attachment_url TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS attachment_name TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS project_id TEXT;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS po_number TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS vendor_gstin TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16);
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS purchase_category TEXT DEFAULT 'Project Material Purchase';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS items JSONB DEFAULT '[]'::jsonb;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS itc_status VARCHAR(40) NOT NULL DEFAULT 'Recorded';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS itc_eligible_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS itc_claimed_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS attachment_url TEXT;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS attachment_name TEXT;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'Posted';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

-- 5. Supplier Payments (Settles Purchase Bills without double counting POs or Expenses)
CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  fy_code VARCHAR(16) NOT NULL,
  supplier_invoice_id TEXT NOT NULL REFERENCES supplier_invoices(id) ON DELETE RESTRICT,
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount NUMERIC(14,2) NOT NULL,
  payment_mode VARCHAR(40) NOT NULL DEFAULT 'Bank Transfer',
  account_id VARCHAR(100) REFERENCES finance_accounts(id),
  transaction_ref TEXT DEFAULT '',
  attachment_url TEXT,
  attachment_name TEXT,
  notes TEXT DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'Posted',
  reversal_of_id TEXT,
  recorded_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_inv ON supplier_payments(supplier_invoice_id, status);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_fy ON supplier_payments(fy_code, payment_date DESC);

-- 6. Delivery Challans Enhancements (Linked to Orders & Tax Invoices without duplicating sales)
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS invoice_id TEXT;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS invoice_no TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16);
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS challan_date DATE;
ALTER TABLE dispatch_challans ALTER COLUMN challan_date DROP DEFAULT;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS consignor_snapshot JSONB;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS consignee_name TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS consignee_gstin TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS delivery_address TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS place_of_supply TEXT DEFAULT '';
ALTER TABLE dispatch_challans ALTER COLUMN place_of_supply SET DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'Material movement for installation';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS taxable_value NUMERIC(14,2) DEFAULT 0;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS eway_bill_no TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS remarks TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS authorized_signatory TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS acknowledgment_name TEXT DEFAULT '';
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS acknowledgment_date DATE;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS acknowledgment_attachments JSONB DEFAULT '[]'::jsonb;
ALTER TABLE dispatch_challans ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

-- 7. Personal Dashboard Shortcuts + Real-Time Notification Delivery Tracking & Preferences
CREATE TABLE IF NOT EXISTS user_dashboard_preferences (
  user_id VARCHAR(100) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  shortcuts JSONB NOT NULL DEFAULT '["quotation","invoice","purchase","dispatch","payment","reports"]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS push_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS sound_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS vibration_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS lockscreen_preview_mode VARCHAR(30) NOT NULL DEFAULT 'privacy_safe';
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS quiet_hours_start VARCHAR(8);
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS quiet_hours_end VARCHAR(8);

ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS delivery_state JSONB DEFAULT '{}'::jsonb;
ALTER TABLE erp_notifications ADD COLUMN IF NOT EXISTS sender_name TEXT;

-- 8. High-Impact Performance Indexes (Quotes, Finance, Challans, Notifications)
CREATE INDEX IF NOT EXISTS idx_quotes_updated_at_desc ON quotes(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_orders_fy_date ON finance_orders(fy_code, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_fy ON supplier_invoices(fy_code, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_dispatch_challans_fy ON dispatch_challans(fy_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dispatch_challans_order ON dispatch_challans(finance_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_notifications_user_read ON erp_notifications(target_user_id, is_read, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_notifications_user_dedupe ON erp_notifications(target_user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

INSERT INTO schema_migrations (version, description)
VALUES ('026_unified_billing_procurement_challan_reminders', 'Unified Smart Billing B2B/B2C, Supplier Bills & Payments, Delivery Challans, Payment Follow-ups, Notification Preferences & Performance Indexes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
