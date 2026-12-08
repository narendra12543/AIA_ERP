-- ==============================================================================
-- AVEN360 — MULTI-COMPANY BRANDING, LOGO & BANKING PROFILES
-- Migration 014: Additive, backward-compatible, transactional, idempotent.
-- Compatible with PostgreSQL 18.x (Neon PostgreSQL 18.7).
-- Preserves all existing AVEN operational data, company_info, counters, quotes,
-- POs, finance records, and security policies without destructive rewrites.
-- ==============================================================================

BEGIN;

-- 1. Ensure schema_migrations exists
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Issuing Company Profiles Registry (allows multiple brands sharing the same GSTIN)
CREATE TABLE IF NOT EXISTS company_profiles (
  id VARCHAR(100) PRIMARY KEY,
  profile_code VARCHAR(40) UNIQUE,
  name VARCHAR(255) NOT NULL,
  legal_name VARCHAR(255),
  tagline TEXT DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city VARCHAR(120) DEFAULT '',
  state VARCHAR(120) DEFAULT '27-Maharashtra',
  state_code VARCHAR(16) DEFAULT '27',
  pincode VARCHAR(20) DEFAULT '',
  country VARCHAR(80) DEFAULT 'India',
  phone VARCHAR(100) DEFAULT '',
  email VARCHAR(255) DEFAULT '',
  website VARCHAR(255) DEFAULT '',
  gstin VARCHAR(30) NOT NULL DEFAULT '',
  pan VARCHAR(30) NOT NULL DEFAULT '',
  logo_url TEXT DEFAULT '',
  logo_public_id VARCHAR(255) DEFAULT '',
  logo_version INT NOT NULL DEFAULT 1,
  logo_updated_at TIMESTAMP WITH TIME ZONE,
  signature_url TEXT DEFAULT '',
  stamp_url TEXT DEFAULT '',
  bank_name VARCHAR(255) DEFAULT '',
  account_name VARCHAR(255) DEFAULT '',
  account_no VARCHAR(100) DEFAULT '',
  ifsc VARCHAR(30) DEFAULT '',
  branch VARCHAR(255) DEFAULT '',
  upi_id VARCHAR(150) DEFAULT '',
  terms_warranty TEXT DEFAULT '',
  quotation_prefix VARCHAR(30) NOT NULL DEFAULT 'AIA',
  pi_prefix VARCHAR(40) NOT NULL DEFAULT 'Sale_Order_',
  ti_prefix VARCHAR(30) NOT NULL DEFAULT 'AIA',
  po_prefix VARCHAR(30) NOT NULL DEFAULT 'PO',
  ti_gstin_shared_series BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  allowed_roles JSONB NOT NULL DEFAULT '[]'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by VARCHAR(255),
  updated_by VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Enforce at most one active default profile at the database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_company_profiles_single_default
  ON company_profiles(is_default)
  WHERE is_default = true;

CREATE INDEX IF NOT EXISTS idx_company_profiles_active_order
  ON company_profiles(is_active, is_default DESC, name);

CREATE INDEX IF NOT EXISTS idx_company_profiles_gstin
  ON company_profiles(UPPER(gstin));

-- 3. Migrate existing primary AVEN profile verbatim from company_info (preserving every live setting)
INSERT INTO company_profiles (
  id,
  profile_code,
  name,
  legal_name,
  tagline,
  address,
  city,
  state,
  state_code,
  pincode,
  country,
  phone,
  email,
  website,
  gstin,
  pan,
  logo_url,
  logo_public_id,
  bank_name,
  account_name,
  account_no,
  ifsc,
  branch,
  upi_id,
  terms_warranty,
  quotation_prefix,
  pi_prefix,
  ti_prefix,
  po_prefix,
  ti_gstin_shared_series,
  is_default,
  is_active,
  data,
  created_by
)
SELECT
  'primary',
  COALESCE(NULLIF(ci.data->>'profile_code', ''), 'AIA'),
  COALESCE(NULLIF(ci.data->>'name', ''), ci.name, ''),
  COALESCE(NULLIF(ci.data->>'legal_name', ''), NULLIF(ci.data->>'name', ''), ci.name, ''),
  COALESCE(ci.data->>'tagline', ''),
  COALESCE(ci.data->>'address', ''),
  COALESCE(ci.data->>'city', ''),
  COALESCE(ci.data->>'state', ''),
  COALESCE(NULLIF(ci.data->>'state_code', ''), NULLIF(SPLIT_PART(COALESCE(ci.data->>'state', ''), '-', 1), ''), ''),
  COALESCE(ci.data->>'pincode', ''),
  COALESCE(NULLIF(ci.data->>'country', ''), 'India'),
  COALESCE(ci.data->>'phone', ''),
  COALESCE(ci.data->>'email', ''),
  COALESCE(ci.data->>'website', ''),
  COALESCE(NULLIF(ci.data->>'gstin', ''), ci.gstin, ''),
  COALESCE(NULLIF(ci.data->>'pan', ''), ci.pan, ''),
  COALESCE(NULLIF(ci.data->>'logo_url', ''), '/assets/logo.png'),
  COALESCE(ci.data->>'logo_public_id', ''),
  COALESCE(ci.data->>'bank_name', ''),
  COALESCE(ci.data->>'account_name', ''),
  COALESCE(ci.data->>'account_no', ''),
  COALESCE(ci.data->>'ifsc', ''),
  COALESCE(ci.data->>'branch', ''),
  COALESCE(ci.data->>'upi_id', ''),
  COALESCE(ci.data->>'terms_warranty', ''),
  COALESCE(NULLIF(ci.data->>'quotation_prefix', ''), 'AIA'),
  COALESCE(NULLIF(ci.data->>'pi_prefix', ''), 'Sale_Order_'),
  COALESCE(NULLIF(ci.data->>'ti_prefix', ''), 'AIA'),
  COALESCE(NULLIF(ci.data->>'po_prefix', ''), 'PO'),
  true,
  true,
  true,
  COALESCE(ci.data, '{}'::jsonb) || jsonb_build_object(
    'id', 'primary',
    'profile_code', COALESCE(NULLIF(ci.data->>'profile_code', ''), 'AIA'),
    'logo_url', COALESCE(NULLIF(ci.data->>'logo_url', ''), '/assets/logo.png'),
    'quotation_prefix', COALESCE(NULLIF(ci.data->>'quotation_prefix', ''), 'AIA'),
    'pi_prefix', COALESCE(NULLIF(ci.data->>'pi_prefix', ''), 'Sale_Order_'),
    'ti_prefix', COALESCE(NULLIF(ci.data->>'ti_prefix', ''), 'AIA'),
    'po_prefix', COALESCE(NULLIF(ci.data->>'po_prefix', ''), 'PO'),
    'is_default', true,
    'is_active', true
  ),
  'system_migration_014'
FROM company_info ci
WHERE ci.id = 'primary'
ON CONFLICT (id) DO NOTHING;

-- 4. Atomic Company & GSTIN-Scoped Document Numbering Counters (FY-aware)
CREATE TABLE IF NOT EXISTS company_document_counters (
  counter_key VARCHAR(160) PRIMARY KEY,
  company_id VARCHAR(100) REFERENCES company_profiles(id) ON DELETE CASCADE,
  gstin VARCHAR(30) DEFAULT '',
  doc_type VARCHAR(30) NOT NULL,
  period_key VARCHAR(32) NOT NULL,
  last_seq INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_company_doc_counters_lookup
  ON company_document_counters(company_id, doc_type, period_key);

-- Seed primary AVEN counters from live quotation_counters and numeric MAX on existing quotes/POs
-- Ensures zero reset or collision with historical production sequence numbers.
INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq)
SELECT
  'quote:primary:' || CASE
    WHEN qc.fy_code ~ '^\d{4}-\d{2}$' THEN qc.fy_code
    WHEN qc.fy_code ~ '^\d{2}-\d{2}$' THEN '20' || qc.fy_code
    ELSE qc.fy_code
  END,
  'primary',
  COALESCE((SELECT UPPER(gstin) FROM company_profiles WHERE id = 'primary'), ''),
  'quotation',
  CASE
    WHEN qc.fy_code ~ '^\d{4}-\d{2}$' THEN qc.fy_code
    WHEN qc.fy_code ~ '^\d{2}-\d{2}$' THEN '20' || qc.fy_code
    ELSE qc.fy_code
  END,
  qc.last_seq
FROM quotation_counters qc
WHERE EXISTS (SELECT 1 FROM company_profiles WHERE id = 'primary')
ON CONFLICT (counter_key) DO UPDATE
  SET last_seq = GREATEST(company_document_counters.last_seq, EXCLUDED.last_seq);

INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq)
SELECT
  'quote:primary:20' || SUBSTRING(quotation_no FROM '^(\d{2}-\d{2})/AIA/'),
  'primary',
  COALESCE((SELECT UPPER(gstin) FROM company_profiles WHERE id = 'primary'), ''),
  'quotation',
  '20' || SUBSTRING(quotation_no FROM '^(\d{2}-\d{2})/AIA/'),
  MAX(SUBSTRING(quotation_no FROM '^\d{2}-\d{2}/AIA/(\d+)')::int)
FROM quotes
WHERE quotation_no ~ '^\d{2}-\d{2}/AIA/\d+'
  AND EXISTS (SELECT 1 FROM company_profiles WHERE id = 'primary')
GROUP BY SUBSTRING(quotation_no FROM '^(\d{2}-\d{2})/AIA/')
ON CONFLICT (counter_key) DO UPDATE
  SET last_seq = GREATEST(company_document_counters.last_seq, EXCLUDED.last_seq);

INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq)
SELECT
  'pi:primary:20' || SUBSTRING(pi_number FROM '^Sale_Order_(\d{2})') || '-' || SUBSTRING(pi_number FROM '^Sale_Order_\d{2}(\d{2})-'),
  'primary',
  COALESCE((SELECT UPPER(gstin) FROM company_profiles WHERE id = 'primary'), ''),
  'pi',
  '20' || SUBSTRING(pi_number FROM '^Sale_Order_(\d{2})') || '-' || SUBSTRING(pi_number FROM '^Sale_Order_\d{2}(\d{2})-'),
  MAX(SUBSTRING(pi_number FROM '^Sale_Order_\d{4}-(\d+)$')::int)
FROM quotes
WHERE pi_number ~ '^Sale_Order_\d{4}-\d+$'
  AND EXISTS (SELECT 1 FROM company_profiles WHERE id = 'primary')
GROUP BY SUBSTRING(pi_number FROM '^Sale_Order_(\d{2})'), SUBSTRING(pi_number FROM '^Sale_Order_\d{2}(\d{2})-')
ON CONFLICT (counter_key) DO UPDATE
  SET last_seq = GREATEST(company_document_counters.last_seq, EXCLUDED.last_seq);

INSERT INTO company_document_counters (counter_key, company_id, gstin, doc_type, period_key, last_seq)
SELECT
  'ti_gstin:' || UPPER(cp.gstin) || ':' || SUBSTRING(q.tax_invoice_number FROM '^(\d{4}-\d{2})-'),
  'primary',
  UPPER(cp.gstin),
  'tax_invoice',
  SUBSTRING(q.tax_invoice_number FROM '^(\d{4}-\d{2})-'),
  MAX(SUBSTRING(q.tax_invoice_number FROM '(\d+)$')::int)
FROM quotes q
JOIN company_profiles cp ON cp.id = 'primary'
WHERE q.tax_invoice_number ~ '^\d{4}-\d{2}-[A-Za-z0-9/-]*\d+$'
  AND COALESCE(cp.gstin, '') <> ''
GROUP BY UPPER(cp.gstin), SUBSTRING(q.tax_invoice_number FROM '^(\d{4}-\d{2})-')
ON CONFLICT (counter_key) DO UPDATE
  SET last_seq = GREATEST(company_document_counters.last_seq, EXCLUDED.last_seq);

-- 5. Statutory GST Tax Invoice Uniqueness Registry (Rule 46(b): <=16 chars, [A-Za-z0-9/-], unique per GSTIN + FY)
CREATE TABLE IF NOT EXISTS tax_invoice_registry (
  gstin VARCHAR(30) NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  invoice_no VARCHAR(16) NOT NULL,
  quote_id VARCHAR(100),
  company_id VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (gstin, fy_code, invoice_no),
  CONSTRAINT chk_tax_invoice_gst_format CHECK (
    char_length(invoice_no) BETWEEN 1 AND 16
    AND invoice_no ~ '^[A-Za-z0-9/-]+$'
  )
);

-- Seed statutory registry with all existing non-empty production Tax Invoices (normalized uppercase)
INSERT INTO tax_invoice_registry (gstin, fy_code, invoice_no, quote_id, company_id)
SELECT
  UPPER(COALESCE(NULLIF(q.data->'company_snapshot'->>'gstin', ''), cp.gstin)),
  COALESCE(
    NULLIF(SUBSTRING(q.tax_invoice_number FROM '^(\d{4}-\d{2})'), ''),
    CASE
      WHEN NULLIF(q.date, '') IS NOT NULL AND EXTRACT(MONTH FROM q.date::date) >= 4
        THEN TO_CHAR(q.date::date, 'YYYY') || '-' || RIGHT((EXTRACT(YEAR FROM q.date::date)::int + 1)::text, 2)
      WHEN NULLIF(q.date, '') IS NOT NULL
        THEN (EXTRACT(YEAR FROM q.date::date)::int - 1)::text || '-' || TO_CHAR(q.date::date, 'YY')
      ELSE '2026-27'
    END
  ),
  UPPER(TRIM(q.tax_invoice_number)),
  q.id,
  COALESCE(NULLIF(q.data->>'issuing_company_id', ''), 'primary')
FROM quotes q
JOIN company_profiles cp ON cp.id = 'primary'
WHERE COALESCE(TRIM(q.tax_invoice_number), '') <> ''
  AND char_length(TRIM(q.tax_invoice_number)) <= 16
  AND TRIM(q.tax_invoice_number) ~ '^[A-Za-z0-9/-]+$'
ON CONFLICT (gstin, fy_code, invoice_no) DO NOTHING;

-- 6. Additive Immutable Issuing Company & Historical Snapshot Columns on Documents
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS issuing_company_id VARCHAR(100);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS company_snapshot JSONB;

CREATE INDEX IF NOT EXISTS idx_quotes_issuing_company
  ON quotes(issuing_company_id);

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS issuing_company_id VARCHAR(100);
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS company_snapshot JSONB;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_issuing_company
  ON purchase_orders(issuing_company_id);

ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS issuing_company_id VARCHAR(100);
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS company_snapshot JSONB;

CREATE INDEX IF NOT EXISTS idx_finance_orders_issuing_company
  ON finance_orders(issuing_company_id);

-- 7. Register Migration 014
INSERT INTO schema_migrations (version, description)
VALUES (
  '014_multi_company_profiles',
  'Multi-company branding, logo, banking profiles, FY-aware company/GSTIN document counters, statutory TI registry, and immutable document snapshots'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
