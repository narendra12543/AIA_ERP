-- ==============================================================================
-- AVEN360 ERP — Migration 028: Enterprise Billing, Credit/Debit Notes,
-- Direct Import Purchases, Landed Cost, Bank Reconciliation, GSTR-2B & Accounting
-- Strictly additive, idempotent, preserves all historical production records.
-- ==============================================================================

BEGIN;

-- 1. Customer Invoices & Multi-Invoice / Advance Payment Allocations
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS shipping_address TEXT DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS state_code VARCHAR(8) DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS cess_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS hsn_summary JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS is_reverse_charge BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS eway_bill_no TEXT DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS irn TEXT DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS document_snapshot JSONB;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS finalized_by TEXT DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS cancelled_by TEXT DEFAULT '';
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_invoices_idempotency
  ON customer_invoices(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE finance_customer_payments ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS invoice_id TEXT;
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS tds_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS unallocated_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS attachment_url TEXT DEFAULT '';
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS attachment_name TEXT DEFAULT '';
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS customer_payment_allocations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  payment_id VARCHAR(100) NOT NULL REFERENCES finance_customer_payments(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES customer_invoices(id) ON DELETE RESTRICT,
  order_id VARCHAR(100),
  allocated_amount NUMERIC(15,2) NOT NULL CHECK (allocated_amount > 0),
  tds_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cust_pay_alloc_payment ON customer_payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_cust_pay_alloc_invoice ON customer_payment_allocations(invoice_id);

-- 2. Vendors, Purchase Orders, Supplier Purchase Bills, Debit/Credit Notes & Allocations
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS vendor_category VARCHAR(30) NOT NULL DEFAULT 'Domestic';
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS tax_reg_no TEXT DEFAULT '';
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS swift_bic TEXT DEFAULT '';
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS iban TEXT DEFAULT '';
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS intermediary_bank TEXT DEFAULT '';

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS po_type VARCHAR(20) NOT NULL DEFAULT 'Domestic';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'INR';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(14,6) NOT NULL DEFAULT 1;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS incoterms VARCHAR(20) DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS country_of_origin TEXT DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS received_status VARCHAR(30) NOT NULL DEFAULT 'Pending';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS received_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed_reason TEXT DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS bill_type VARCHAR(30) NOT NULL DEFAULT 'Domestic';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS vendor_invoice_no_norm TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS cess_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS tds_section VARCHAR(20) DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS tds_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS is_reverse_charge BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS classification VARCHAR(30) NOT NULL DEFAULT 'Pending Classification';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS import_shipment_id TEXT;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS source_extraction JSONB;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS duplicate_override_reason TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS cancelled_reason TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS cancelled_by TEXT DEFAULT '';
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_norm_dup
  ON supplier_invoices(company_id, vendor_id, fy_code, vendor_invoice_no_norm);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_invoices_idempotency
  ON supplier_invoices(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS note_type VARCHAR(30) NOT NULL DEFAULT 'Debit Note';
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS supplier_invoice_id TEXT;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16) DEFAULT '';
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS taxable_value NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS total_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS gst_status VARCHAR(40) NOT NULL DEFAULT 'ITC Reversed';
ALTER TABLE purchase_returns ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';

ALTER TABLE supplier_payments ALTER COLUMN supplier_invoice_id DROP NOT NULL;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS payment_type VARCHAR(40) NOT NULL DEFAULT 'Bill Settlement';
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS tds_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS unallocated_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE TABLE IF NOT EXISTS supplier_payment_allocations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  payment_id TEXT NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
  supplier_invoice_id TEXT NOT NULL REFERENCES supplier_invoices(id) ON DELETE RESTRICT,
  allocated_amount NUMERIC(14,2) NOT NULL CHECK (allocated_amount > 0),
  tds_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sup_pay_alloc_payment ON supplier_payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_sup_pay_alloc_invoice ON supplier_payment_allocations(supplier_invoice_id);

-- 3. Direct Import Purchases, Shipments, Commercial Invoices, Bill of Entry & Landed Cost
CREATE TABLE IF NOT EXISTS import_shipments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_no VARCHAR(80) UNIQUE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  vendor_id TEXT,
  vendor_name TEXT NOT NULL DEFAULT '',
  country_of_origin TEXT DEFAULT '',
  shipment_date DATE,
  expected_arrival_date DATE,
  actual_arrival_date DATE,
  transport_mode VARCHAR(30) NOT NULL DEFAULT 'Sea',
  port_code VARCHAR(30) DEFAULT '',
  port_name TEXT DEFAULT '',
  bl_awb_no TEXT DEFAULT '',
  packing_list_no TEXT DEFAULT '',
  coo_no TEXT DEFAULT '',
  insurance_policy_no TEXT DEFAULT '',
  customs_status VARCHAR(40) NOT NULL DEFAULT 'In Transit',
  material_receipt_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  linked_po_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  finance_order_id VARCHAR(100),
  documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_shipments_fy ON import_shipments(fy_code, created_at DESC);

CREATE TABLE IF NOT EXISTS import_commercial_invoices (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_id TEXT NOT NULL REFERENCES import_shipments(id) ON DELETE RESTRICT,
  po_id VARCHAR(100),
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  invoice_no VARCHAR(120) NOT NULL,
  invoice_date DATE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  foreign_amount NUMERIC(16,2) NOT NULL CHECK (foreign_amount >= 0),
  accounting_fx_rate NUMERIC(14,6) NOT NULL CHECK (accounting_fx_rate > 0),
  inr_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  freight_included NUMERIC(15,2) NOT NULL DEFAULT 0,
  insurance_included NUMERIC(15,2) NOT NULL DEFAULT 0,
  incoterms VARCHAR(20) DEFAULT 'FOB',
  paid_foreign_amount NUMERIC(16,2) NOT NULL DEFAULT 0,
  paid_inr_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  attachment_url TEXT DEFAULT '',
  attachment_name TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'Posted',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_ci_shipment ON import_commercial_invoices(shipment_id);

CREATE TABLE IF NOT EXISTS import_bills_of_entry (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_id TEXT NOT NULL REFERENCES import_shipments(id) ON DELETE RESTRICT,
  boe_no VARCHAR(80) NOT NULL,
  boe_date DATE,
  fy_code VARCHAR(16) NOT NULL,
  port_code VARCHAR(30) DEFAULT '',
  importer_gstin TEXT DEFAULT '',
  iec_no TEXT DEFAULT '',
  customs_fx_rate NUMERIC(14,6) NOT NULL CHECK (customs_fx_rate > 0),
  assessable_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  bcd_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  sws_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  import_igst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  comp_cess_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  other_duty_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_customs_duty NUMERIC(15,2) NOT NULL DEFAULT 0,
  duty_challan_no TEXT DEFAULT '',
  duty_paid_date DATE,
  itc_status VARCHAR(40) NOT NULL DEFAULT 'Pending Verification',
  itc_eligible_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  itc_claimed_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  icegate_ref TEXT DEFAULT '',
  gstr2b_period TEXT DEFAULT '',
  is_estimate BOOLEAN NOT NULL DEFAULT false,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  attachment_url TEXT DEFAULT '',
  attachment_name TEXT DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'Assessed',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_boe_shipment ON import_bills_of_entry(shipment_id);
CREATE INDEX IF NOT EXISTS idx_import_boe_fy ON import_bills_of_entry(fy_code);

CREATE TABLE IF NOT EXISTS import_charges (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_id TEXT NOT NULL REFERENCES import_shipments(id) ON DELETE RESTRICT,
  charge_type VARCHAR(60) NOT NULL,
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  invoice_no TEXT DEFAULT '',
  invoice_date DATE,
  base_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  gst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  gst_recoverable BOOLEAN NOT NULL DEFAULT true,
  allocation_method VARCHAR(20) NOT NULL DEFAULT 'value',
  target_item_key TEXT DEFAULT '',
  supplier_invoice_id TEXT,
  is_estimate BOOLEAN NOT NULL DEFAULT false,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_charges_shipment ON import_charges(shipment_id);

CREATE TABLE IF NOT EXISTS import_landed_costs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_id TEXT NOT NULL REFERENCES import_shipments(id) ON DELETE CASCADE,
  item_id TEXT,
  item_sku TEXT DEFAULT '',
  item_name TEXT NOT NULL,
  hsn_sac TEXT DEFAULT '',
  qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  uom TEXT DEFAULT 'Nos',
  weight_kg NUMERIC(14,3) NOT NULL DEFAULT 0,
  fob_cif_inr NUMERIC(15,2) NOT NULL DEFAULT 0,
  non_recoverable_duty NUMERIC(15,2) NOT NULL DEFAULT 0,
  allocated_charges NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_landed_cost NUMERIC(15,2) NOT NULL DEFAULT 0,
  landed_unit_cost NUMERIC(15,2) NOT NULL DEFAULT 0,
  recoverable_igst NUMERIC(15,2) NOT NULL DEFAULT 0,
  is_provisional BOOLEAN NOT NULL DEFAULT true,
  warehouse_id TEXT,
  grn_id TEXT,
  finance_order_id VARCHAR(100),
  posted_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_landed_shipment ON import_landed_costs(shipment_id);

CREATE TABLE IF NOT EXISTS import_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  shipment_id TEXT REFERENCES import_shipments(id) ON DELETE RESTRICT,
  commercial_invoice_id TEXT,
  boe_id TEXT,
  payment_scope VARCHAR(40) NOT NULL DEFAULT 'Foreign Supplier',
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  payment_date DATE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  foreign_amount NUMERIC(16,2) NOT NULL CHECK (foreign_amount >= 0),
  bank_fx_rate NUMERIC(14,6) NOT NULL CHECK (bank_fx_rate > 0),
  inr_bank_debited NUMERIC(15,2) NOT NULL DEFAULT 0,
  bank_charges NUMERIC(15,2) NOT NULL DEFAULT 0,
  fx_gain_loss NUMERIC(15,2) NOT NULL DEFAULT 0,
  account_id VARCHAR(100) REFERENCES finance_accounts(id),
  bank_ref TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'Posted',
  reversal_of_id TEXT,
  idempotency_key TEXT,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_import_payments_shipment ON import_payments(shipment_id, fy_code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_import_payments_idempotency ON import_payments(idempotency_key) WHERE idempotency_key IS NOT NULL;

-- 4. Inventory Order Consumption & Serial Tracking
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS serial_numbers JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS valuation_method VARCHAR(30) NOT NULL DEFAULT 'Weighted Average';

CREATE INDEX IF NOT EXISTS idx_stock_movements_order ON stock_movements(finance_order_id) WHERE finance_order_id IS NOT NULL;

-- 5. Double-Entry Chart of Accounts, Journal Idempotency & Opening Balances
ALTER TABLE chart_of_accounts ADD COLUMN IF NOT EXISTS sub_group TEXT DEFAULT '';
ALTER TABLE chart_of_accounts ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16) DEFAULT '';

INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, is_system) VALUES
  ('coa_1020', 'ws_aven_default', 'primary', '1020', 'Undeposited / Clearing Funds', 'Asset', true),
  ('coa_1150', 'ws_aven_default', 'primary', '1150', 'Supplier Advances', 'Asset', true),
  ('coa_1300', 'ws_aven_default', 'primary', '1300', 'Import IGST Receivable', 'Asset', true),
  ('coa_1400', 'ws_aven_default', 'primary', '1400', 'Fixed Assets & Machinery', 'Asset', true),
  ('coa_2050', 'ws_aven_default', 'primary', '2050', 'Customs & Statutory Dues Payable', 'Liability', true),
  ('coa_2200', 'ws_aven_default', 'primary', '2200', 'Customer Advances', 'Liability', true),
  ('coa_2300', 'ws_aven_default', 'primary', '2300', 'TDS / TCS Payable', 'Liability', true),
  ('coa_2400', 'ws_aven_default', 'primary', '2400', 'Loans & Capital Borrowings', 'Liability', true),
  ('coa_4100', 'ws_aven_default', 'primary', '4100', 'Sales Returns & Credit Notes', 'Income', true),
  ('coa_4200', 'ws_aven_default', 'primary', '4200', 'Other Income & Interest', 'Income', true),
  ('coa_5200', 'ws_aven_default', 'primary', '5200', 'Foreign Exchange Gain / Loss', 'Expense', true),
  ('coa_5300', 'ws_aven_default', 'primary', '5300', 'Bank Charges & Finance Costs', 'Expense', true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16) DEFAULT '';
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS accounting_date DATE;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversal_of_id TEXT;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversed_by TEXT DEFAULT '';
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_idempotency
  ON journal_entries(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM journal_entries
    WHERE status = 'Posted' AND COALESCE(reference_type, '') <> '' AND COALESCE(reference_id, '') <> ''
    GROUP BY reference_type, reference_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_ref_posted
      ON journal_entries(reference_type, reference_id)
      WHERE status = 'Posted' AND COALESCE(reference_type, '') <> '' AND COALESCE(reference_id, '') <> '';
  ELSE
    CREATE INDEX IF NOT EXISTS idx_journal_entries_ref_posted_nonuniq
      ON journal_entries(reference_type, reference_id)
      WHERE status = 'Posted';
    RAISE NOTICE 'Skipped unique index idx_journal_entries_ref_posted due to pre-existing duplicate posted reference rows; created non-unique index instead.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS opening_balance_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  fy_code VARCHAR(16) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id TEXT DEFAULT '',
  entity_name TEXT NOT NULL,
  account_id TEXT,
  debit_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  credit_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  as_of_date DATE NOT NULL,
  notes TEXT DEFAULT '',
  verified BOOLEAN NOT NULL DEFAULT false,
  verified_by TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_opening_balances_fy ON opening_balance_entries(company_id, fy_code, entity_type);

-- 6. Banking Reconciliation & GSTR-2B Reconciliation
CREATE TABLE IF NOT EXISTS bank_statements (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  account_id VARCHAR(100) NOT NULL REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  file_name VARCHAR(255) NOT NULL,
  file_sha256 VARCHAR(128) NOT NULL,
  statement_from DATE,
  statement_to DATE,
  row_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  imported_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, file_sha256)
);

CREATE TABLE IF NOT EXISTS bank_statement_lines (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE,
  account_id VARCHAR(100) NOT NULL REFERENCES finance_accounts(id) ON DELETE RESTRICT,
  tx_date DATE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reference_no TEXT DEFAULT '',
  debit NUMERIC(15,2) NOT NULL DEFAULT 0,
  credit NUMERIC(15,2) NOT NULL DEFAULT 0,
  balance NUMERIC(15,2),
  row_hash TEXT NOT NULL,
  occurrence_index INTEGER NOT NULL DEFAULT 0,
  match_status VARCHAR(30) NOT NULL DEFAULT 'Unmatched',
  matched_tx_id TEXT DEFAULT '',
  matched_record_type TEXT DEFAULT '',
  matched_record_id TEXT DEFAULT '',
  matched_by TEXT DEFAULT '',
  matched_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE bank_statement_lines ADD COLUMN IF NOT EXISTS occurrence_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bank_statement_lines ADD COLUMN IF NOT EXISTS reversal_of_line_id TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_acc_status ON bank_statement_lines(account_id, match_status, tx_date DESC);
CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_row_hash ON bank_statement_lines(account_id, row_hash);
CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_matched_tx ON bank_statement_lines(matched_tx_id) WHERE COALESCE(matched_tx_id, '') <> '';

CREATE TABLE IF NOT EXISTS gstr2b_records (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  return_period VARCHAR(16) NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  doc_type VARCHAR(20) NOT NULL DEFAULT 'Invoice',
  supplier_gstin VARCHAR(20) NOT NULL DEFAULT '',
  supplier_name TEXT NOT NULL DEFAULT '',
  invoice_no VARCHAR(120) NOT NULL,
  invoice_no_norm TEXT NOT NULL,
  boe_no VARCHAR(80) DEFAULT '',
  invoice_date DATE,
  taxable_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  igst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  cgst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  sgst_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  cess_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  itc_availability VARCHAR(20) NOT NULL DEFAULT 'Yes',
  match_status VARCHAR(30) NOT NULL DEFAULT 'Unmatched',
  matched_bill_id TEXT DEFAULT '',
  matched_boe_id TEXT DEFAULT '',
  file_sha256 TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE gstr2b_records ADD COLUMN IF NOT EXISTS doc_type VARCHAR(20) NOT NULL DEFAULT 'Invoice';
ALTER TABLE gstr2b_records ADD COLUMN IF NOT EXISTS boe_no VARCHAR(80) DEFAULT '';
ALTER TABLE gstr2b_records ADD COLUMN IF NOT EXISTS file_sha256 TEXT DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_gstr2b_unique_doc
  ON gstr2b_records(company_id, return_period, supplier_gstin, invoice_no_norm, doc_type)
  WHERE COALESCE(invoice_no_norm, '') <> '';

-- Sync verified paid amounts on historical customer_invoices only from verified allocations or direct invoice_id payments
UPDATE customer_invoices ci
SET paid_amount = COALESCE((
  SELECT SUM(cpa.allocated_amount) FROM customer_payment_allocations cpa WHERE cpa.invoice_id = ci.id
), ci.paid_amount)
WHERE EXISTS (SELECT 1 FROM customer_payment_allocations cpa WHERE cpa.invoice_id = ci.id);

CREATE INDEX IF NOT EXISTS idx_gstr2b_fy_match ON gstr2b_records(fy_code, match_status, supplier_gstin);

-- 7. Financial Period Lock Audit Columns & Idempotency Table Alignment
ALTER TABLE finance_period_locks ADD COLUMN IF NOT EXISTS reopened_by VARCHAR(150);
ALTER TABLE finance_period_locks ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ;
ALTER TABLE finance_period_locks ADD COLUMN IF NOT EXISTS reopen_reason TEXT;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  idempotency_key VARCHAR(120) PRIMARY KEY,
  scope VARCHAR(60) NOT NULL DEFAULT '',
  user_id VARCHAR(100),
  request_hash VARCHAR(64) NOT NULL DEFAULT '',
  response_status INT NOT NULL DEFAULT 200,
  response_body JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS scope VARCHAR(60) NOT NULL DEFAULT '';
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS user_id VARCHAR(100);
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS request_hash VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS response_status INT NOT NULL DEFAULT 200;
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS response_body JSONB NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO schema_migrations (version, description)
VALUES (
  '028_enterprise_billing_imports_banking_accounting',
  'Enterprise Tax Invoices & Notes, Purchase Bills & Notes, Direct Imports & Landed Cost, Bank Reconciliation, GSTR-2B & Double-Entry Accounting Engine'
)
ON CONFLICT (version) DO NOTHING;

COMMIT;
