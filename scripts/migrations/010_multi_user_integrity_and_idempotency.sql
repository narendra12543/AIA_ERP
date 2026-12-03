-- 010_multi_user_integrity_and_idempotency.sql
-- Additive, backward-compatible Phase 2 migration:
-- 1. Version-controlled schema_migrations tracking + baseline registration
-- 2. Optimistic concurrency control (version) on quotes, clients, vendors, finance_orders, expense_claims
-- 3. Atomic FY-scoped quotation numbering counter (quotation_counters)
-- 4. End-to-end financial idempotency (idempotency_keys + partial unique indexes)

BEGIN;

-- 1. Schema migration tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO schema_migrations (version, description) VALUES
  ('001_base_schema', 'Baseline core ERP schema (users, quotes, clients, spec_profiles, company_info, sessions, audit_logs)'),
  ('002_enterprise_upgrade', 'Enterprise upgrade (RBAC permissions, mail drafts/history/templates, system_settings)'),
  ('003_vendor_and_signature_upgrade', 'Vendor master and email signature enhancements'),
  ('004_enterprise_security_hardening', 'MFA, trusted devices, security alerts, approval lifecycle'),
  ('005_least_privilege_role', 'Least privilege role permissions'),
  ('006_purchase_orders', 'Purchase orders and approval versioning'),
  ('007_finance_and_operations', 'aFinance orders, items, customer payments, expense claims, reimbursements, transactions'),
  ('008_six_roles_and_po_approval', 'Six canonical roles and PO export authorization guard'),
  ('009_zoho_multi_account_mail_and_signatures', 'Multi-account Zoho OAuth mail, caches, and dynamic signatures')
ON CONFLICT (version) DO NOTHING;

-- 2. Optimistic concurrency version columns
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
ALTER TABLE expense_claims ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;

-- 3. Atomic FY-scoped quotation numbering counter
CREATE TABLE IF NOT EXISTS quotation_counters (
  fy_code VARCHAR(16) PRIMARY KEY,
  last_seq INT NOT NULL DEFAULT 100,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 4. Financial transaction idempotency registry & unique indexes
CREATE TABLE IF NOT EXISTS idempotency_keys (
  idempotency_key VARCHAR(120) PRIMARY KEY,
  scope VARCHAR(60) NOT NULL,
  user_id VARCHAR(100),
  request_hash VARCHAR(64) NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created ON idempotency_keys(created_at DESC);

ALTER TABLE finance_customer_payments ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(120);
ALTER TABLE expense_reimbursements ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(120);
ALTER TABLE finance_transactions ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fcp_idempotency_key
  ON finance_customer_payments(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reimb_idempotency_key
  ON expense_reimbursements(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ftx_idempotency_key
  ON finance_transactions(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

INSERT INTO schema_migrations (version, description)
VALUES ('010_multi_user_integrity_and_idempotency', 'Optimistic concurrency, atomic quotation numbering, and financial idempotency')
ON CONFLICT (version) DO NOTHING;

COMMIT;
