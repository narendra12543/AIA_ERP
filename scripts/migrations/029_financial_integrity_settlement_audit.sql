-- Migration 029: AVEN360 Enterprise Financial Integrity, Employee Settlement, Assets, Period Closing & Tamper-Evident Audit
-- Additive & idempotent only. Preserves all existing business records. Do NOT run destructively.

BEGIN;

-- 1. Missing Chart of Accounts ledgers (preserving all existing coa_1000..coa_5300 codes)
INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, sub_group, is_system, is_active)
VALUES
  ('coa_1160', 'ws_aven_default', 'primary', '1160', 'Employee Advances', 'Asset', 'Current Assets', true, true),
  ('coa_1170', 'ws_aven_default', 'primary', '1170', 'TDS Receivable', 'Asset', 'Current Assets', true, true),
  ('coa_1180', 'ws_aven_default', 'primary', '1180', 'Retention Receivable', 'Asset', 'Current Assets', true, true),
  ('coa_1490', 'ws_aven_default', 'primary', '1490', 'Accumulated Depreciation', 'Asset', 'Fixed Assets', true, true),
  ('coa_2150', 'ws_aven_default', 'primary', '2150', 'Employee Payable', 'Liability', 'Current Liabilities', true, true),
  ('coa_2160', 'ws_aven_default', 'primary', '2160', 'Retention Payable', 'Liability', 'Current Liabilities', true, true),
  ('coa_3100', 'ws_aven_default', 'primary', '3100', 'Retained Earnings', 'Equity', 'Capital & Reserves', true, true),
  ('coa_5400', 'ws_aven_default', 'primary', '5400', 'Depreciation Expense', 'Expense', 'Operating Expenses', true, true)
ON CONFLICT (code) DO NOTHING;

-- 2. Cash & Bank Account Enhancements
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS company_id TEXT DEFAULT 'primary';
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS coa_account_id TEXT;
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT '';
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS account_no_masked TEXT DEFAULT '';
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS ifsc TEXT DEFAULT '';
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS opening_balance_date DATE;
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS opening_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE finance_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

UPDATE finance_accounts
SET coa_account_id = CASE WHEN LOWER(account_type) = 'cash' THEN 'coa_1000' ELSE 'coa_1010' END
WHERE coa_account_id IS NULL OR TRIM(coa_account_id) = '';

-- 3. Voucher Numbering & Retention Columns on Payments / Invoices
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS voucher_no TEXT;
ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS retention_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS voucher_no TEXT;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS retention_amount NUMERIC(15,2) DEFAULT 0;

ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS retention_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS retention_due_date DATE;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS retention_released_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE customer_invoices ADD COLUMN IF NOT EXISTS retention_status TEXT DEFAULT 'None';

ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS retention_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS retention_due_date DATE;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS retention_released_amount NUMERIC(15,2) DEFAULT 0;
ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS retention_status TEXT DEFAULT 'None';

-- 4. Employee Expenses & Reimbursements Settlement Enhancements
ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS advance_id TEXT;
ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS advance_adjusted_amount NUMERIC(15,2) DEFAULT 0;

ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS voucher_no TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS fy_code VARCHAR(16);
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS batch_id TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'Posted';
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS reversal_of_id TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS reversal_reason TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS reversed_by TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS company_snapshot JSONB;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS acknowledged_by_employee BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS acknowledgment_note TEXT;
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

DROP INDEX IF EXISTS uq_expense_reimbursements_voucher_no;
CREATE UNIQUE INDEX IF NOT EXISTS uq_expense_reimb_voucher_claim
  ON expense_reimbursements (voucher_no, claim_id)
  WHERE voucher_no IS NOT NULL AND TRIM(voucher_no) <> '';
CREATE INDEX IF NOT EXISTS idx_expense_reimb_voucher_no
  ON expense_reimbursements (voucher_no);

-- 5. Employee Advances & Settlements Ledger
CREATE TABLE IF NOT EXISTS employee_advances (
  id VARCHAR(120) PRIMARY KEY,
  advance_no VARCHAR(80) UNIQUE NOT NULL,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  fy_code VARCHAR(16) NOT NULL,
  employee_profile_id VARCHAR(120),
  user_id VARCHAR(120) NOT NULL,
  employee_name VARCHAR(255) NOT NULL,
  advance_date DATE NOT NULL,
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  adjusted_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  returned_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  balance_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  account_id VARCHAR(100) REFERENCES finance_accounts(id),
  payment_mode VARCHAR(64) DEFAULT 'Bank Transfer',
  reference_no VARCHAR(255),
  purpose TEXT NOT NULL,
  related_order_id VARCHAR(120),
  project_id VARCHAR(120),
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  reversal_of_id VARCHAR(120),
  journal_id VARCHAR(120),
  attachment_url TEXT,
  attachment_name TEXT,
  notes TEXT,
  idempotency_key VARCHAR(160),
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_employee_advances_user_fy ON employee_advances (user_id, fy_code);
CREATE INDEX IF NOT EXISTS idx_employee_advances_status ON employee_advances (status);

CREATE TABLE IF NOT EXISTS employee_advance_settlements (
  id VARCHAR(120) PRIMARY KEY,
  advance_id VARCHAR(120) NOT NULL REFERENCES employee_advances(id) ON DELETE RESTRICT,
  settlement_type VARCHAR(40) NOT NULL CHECK (settlement_type IN ('Expense Adjustment', 'Cash Return', 'Reversal')),
  claim_id VARCHAR(120),
  account_id VARCHAR(100) REFERENCES finance_accounts(id),
  settlement_date DATE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  amount NUMERIC(15,2) NOT NULL,
  reference_no VARCHAR(255),
  journal_id VARCHAR(120),
  notes TEXT,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_emp_adv_settle_adv ON employee_advance_settlements (advance_id);

-- 6. Fixed Assets Register & Depreciation Logs
CREATE TABLE IF NOT EXISTS fixed_assets (
  id VARCHAR(120) PRIMARY KEY,
  asset_code VARCHAR(80) UNIQUE NOT NULL,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  asset_name VARCHAR(255) NOT NULL,
  category VARCHAR(120) NOT NULL DEFAULT 'Plant & Machinery',
  purchase_date DATE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  purchase_cost NUMERIC(15,2) NOT NULL CHECK (purchase_cost > 0),
  residual_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  useful_life_years NUMERIC(6,2) NOT NULL DEFAULT 5,
  depreciation_method VARCHAR(16) NOT NULL DEFAULT 'SLM' CHECK (depreciation_method IN ('SLM', 'WDV')),
  book_depreciation_rate NUMERIC(6,2) NOT NULL DEFAULT 0,
  tax_depreciation_rate NUMERIC(6,2) NOT NULL DEFAULT 0,
  accumulated_depreciation NUMERIC(15,2) NOT NULL DEFAULT 0,
  net_book_value NUMERIC(15,2) NOT NULL DEFAULT 0,
  supplier_invoice_id VARCHAR(120),
  paying_account_id VARCHAR(100) REFERENCES finance_accounts(id),
  location VARCHAR(255),
  responsible_user_id VARCHAR(120),
  responsible_name VARCHAR(255),
  status VARCHAR(32) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Disposed', 'Retired')),
  disposal_date DATE,
  disposal_amount NUMERIC(15,2),
  disposal_account_id VARCHAR(100),
  purchase_journal_id VARCHAR(120),
  disposal_journal_id VARCHAR(120),
  attachment_url TEXT,
  notes TEXT,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fixed_asset_depreciation_logs (
  id VARCHAR(120) PRIMARY KEY,
  asset_id VARCHAR(120) NOT NULL REFERENCES fixed_assets(id) ON DELETE RESTRICT,
  fy_code VARCHAR(16) NOT NULL,
  period_key VARCHAR(32) NOT NULL,
  depreciation_date DATE NOT NULL,
  amount NUMERIC(15,2) NOT NULL CHECK (amount >= 0),
  accumulated_after NUMERIC(15,2) NOT NULL,
  nbv_after NUMERIC(15,2) NOT NULL,
  journal_id VARCHAR(120),
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (asset_id, period_key)
);

-- 7. Physical Cash Verification Log
CREATE TABLE IF NOT EXISTS cash_verifications (
  id VARCHAR(120) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  account_id VARCHAR(100) NOT NULL REFERENCES finance_accounts(id),
  verification_date DATE NOT NULL,
  fy_code VARCHAR(16) NOT NULL,
  erp_book_balance NUMERIC(15,2) NOT NULL,
  counted_cash NUMERIC(15,2) NOT NULL,
  difference NUMERIC(15,2) NOT NULL,
  denominations_json JSONB DEFAULT '{}'::jsonb,
  status VARCHAR(32) NOT NULL DEFAULT 'Matched' CHECK (status IN ('Matched', 'Discrepancy', 'Adjusted')),
  adjustment_journal_id VARCHAR(120),
  verified_by VARCHAR(150) NOT NULL,
  verified_by_name VARCHAR(255),
  remarks TEXT,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 8. Monthly Period Closing & FY Carry-Forward Tables
CREATE TABLE IF NOT EXISTS finance_monthly_closes (
  period_key VARCHAR(32) PRIMARY KEY, -- e.g. '2026-27:2026-04'
  fy_code VARCHAR(16) NOT NULL,
  month_code VARCHAR(10) NOT NULL, -- 'YYYY-MM'
  is_locked BOOLEAN NOT NULL DEFAULT false,
  validation_snapshot JSONB DEFAULT '{}'::jsonb,
  closed_by VARCHAR(150),
  closed_at TIMESTAMPTZ,
  reopened_by VARCHAR(150),
  reopened_at TIMESTAMPTZ,
  reopen_reason TEXT,
  notes TEXT,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS finance_fy_carry_forwards (
  id VARCHAR(120) PRIMARY KEY,
  from_fy VARCHAR(16) NOT NULL,
  to_fy VARCHAR(16) NOT NULL,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  closing_journal_id VARCHAR(120),
  opening_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_by VARCHAR(150),
  executed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (company_id, from_fy, to_fy)
);

-- 9. Per-User Default Mailbox Preference (Section 48)
ALTER TABLE mail_account_permissions ADD COLUMN IF NOT EXISTS is_default_for_user BOOLEAN NOT NULL DEFAULT false;

-- 10. Tamper-Evident Audit Trail Enhancements & Triggers (Section 22 / MCA Rule 11(g))
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS before_data JSONB;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS after_data JSONB;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS changed_fields JSONB;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS row_hash TEXT;

CREATE OR REPLACE FUNCTION aven_prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: audit_logs records cannot be updated or deleted (% attempted on id=%).', TG_OP, OLD.id;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION aven_prevent_audit_log_mutation();

CREATE OR REPLACE FUNCTION aven_capture_financial_dml_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_rec_id TEXT;
  v_before JSONB;
  v_after JSONB;
  v_changed JSONB;
  v_actor TEXT;
  v_log_id TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_before := NULL;
    v_after := to_jsonb(NEW);
    v_rec_id := COALESCE(v_after->>'id', v_after->>'period_key', v_after->>'fy_code', '');
    v_changed := '[]'::jsonb;
  ELSIF TG_OP = 'UPDATE' THEN
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
    IF v_before = v_after THEN
      RETURN NEW;
    END IF;
    v_rec_id := COALESCE(v_after->>'id', v_before->>'id', v_after->>'period_key', v_before->>'period_key', '');
    SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO v_changed
    FROM (
      SELECT key AS k FROM jsonb_each(v_before)
      UNION
      SELECT key AS k FROM jsonb_each(v_after)
    ) keys
    WHERE (v_before -> keys.k) IS DISTINCT FROM (v_after -> keys.k);
  ELSE
    v_before := to_jsonb(OLD);
    v_after := NULL;
    v_rec_id := COALESCE(v_before->>'id', v_before->>'period_key', '');
    v_changed := '[]'::jsonb;
  END IF;

  v_actor := NULLIF(COALESCE(current_setting('aven.audit_actor', true), current_user), '');
  v_log_id := 'db_' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS') || '_' || substr(md5(random()::text), 1, 6);

  INSERT INTO audit_logs (id, user_id, actor_name, action, module, record_ref, outcome, details, before_data, after_data, changed_fields)
  VALUES (
    v_log_id,
    COALESCE(v_actor, 'postgres'),
    'DB_TRIGGER',
    'DB_' || TG_OP || '_' || UPPER(TG_TABLE_NAME),
    'financial_db',
    v_rec_id,
    'SUCCESS',
    jsonb_build_object('table', TG_TABLE_NAME, 'op', TG_OP, 'txid', txid_current()::text),
    v_before,
    v_after,
    v_changed
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'finance_customer_payments',
    'supplier_payments',
    'customer_invoices',
    'supplier_invoices',
    'expense_claims',
    'expense_reimbursements',
    'employee_advances',
    'fixed_assets',
    'cash_verifications',
    'journal_entries',
    'finance_transactions',
    'finance_period_locks',
    'finance_monthly_closes'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_fin_dml_audit_%I ON %I;', t, t);
      EXECUTE format(
        'CREATE TRIGGER trg_fin_dml_audit_%I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION aven_capture_financial_dml_audit();',
        t, t
      );
    END IF;
  END LOOP;
END;
$$;

-- 11. Additive Standard-Role Permission Backfill (Preserves existing permissions, adds new governance keys)
DO $$
DECLARE
  acc_add JSONB := '["advances.view","advances.manage","fixed_assets.view","fixed_assets.manage","fixed_assets.depreciate","finance.balances_view","finance.opening_balances","finance.period_close","reimbursements.reverse"]'::jsonb;
  emp_add JSONB := '["advances.view"]'::jsonb;
  cur_perms JSONB;
  merged JSONB;
  r RECORD;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'roles' AND column_name = 'permissions'
  ) THEN
    FOR r IN
      SELECT id, LOWER(COALESCE(slug, name, '')) AS rname, COALESCE(is_system, false) AS is_sys, permissions
      FROM roles
    LOOP
      IF r.permissions IS NULL OR jsonb_typeof(r.permissions) <> 'array' THEN
        CONTINUE;
      END IF;
      IF NOT (r.is_sys OR r.rname IN ('accounts', 'sales', 'purchase', 'staff', 'store')) THEN
        CONTINUE;
      END IF;
      cur_perms := r.permissions;
      IF r.rname = 'accounts' THEN
        SELECT jsonb_agg(DISTINCT val) INTO merged FROM (
          SELECT jsonb_array_elements_text(cur_perms) AS val
          UNION
          SELECT jsonb_array_elements_text(acc_add) AS val
        ) s;
        UPDATE roles SET permissions = merged, updated_at = CURRENT_TIMESTAMP WHERE id = r.id;
      ELSIF r.rname IN ('sales', 'purchase', 'staff', 'store') THEN
        SELECT jsonb_agg(DISTINCT val) INTO merged FROM (
          SELECT jsonb_array_elements_text(cur_perms) AS val
          UNION
          SELECT jsonb_array_elements_text(emp_add) AS val
        ) s;
        UPDATE roles SET permissions = merged, updated_at = CURRENT_TIMESTAMP WHERE id = r.id;
      END IF;
    END LOOP;
  END IF;
END;
$$;

COMMIT;
