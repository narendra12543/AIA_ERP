-- AVEN360 V3 Migration 022: Double-Entry Accounting (Gated), aService, aPeople, External Portals & Workflow Automation
-- Strictly additive; preserves all existing finance_orders, payments, expenses, users, and historical records.

CREATE TABLE IF NOT EXISTS accounting_activation_state (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  double_entry_enabled BOOLEAN NOT NULL DEFAULT false,
  opening_balances_verified BOOLEAN NOT NULL DEFAULT false,
  activated_by TEXT DEFAULT '',
  activated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO accounting_activation_state (id, workspace_id, double_entry_enabled, opening_balances_verified)
VALUES ('default', 'ws_aven_default', false, false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  parent_code TEXT DEFAULT '',
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  is_system BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, is_system) VALUES
  ('coa_1000', 'ws_aven_default', 'primary', '1000', 'Cash in Hand', 'Asset', true),
  ('coa_1010', 'ws_aven_default', 'primary', '1010', 'Bank Accounts', 'Asset', true),
  ('coa_1100', 'ws_aven_default', 'primary', '1100', 'Accounts Receivable (Debtors)', 'Asset', true),
  ('coa_1200', 'ws_aven_default', 'primary', '1200', 'Inventory & Work-in-Progress', 'Asset', true),
  ('coa_2000', 'ws_aven_default', 'primary', '2000', 'Accounts Payable (Creditors)', 'Liability', true),
  ('coa_2100', 'ws_aven_default', 'primary', '2100', 'GST Output Payable', 'Liability', true),
  ('coa_2110', 'ws_aven_default', 'primary', '2110', 'GST Input Tax Credit', 'Asset', true),
  ('coa_3000', 'ws_aven_default', 'primary', '3000', 'Share Capital & Reserves', 'Equity', true),
  ('coa_4000', 'ws_aven_default', 'primary', '4000', 'Sales & Commissioning Revenue', 'Income', true),
  ('coa_5000', 'ws_aven_default', 'primary', '5000', 'Cost of Goods & Materials', 'Expense', true),
  ('coa_5100', 'ws_aven_default', 'primary', '5100', 'Operating & Site Expenses', 'Expense', true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  voucher_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  voucher_type TEXT NOT NULL DEFAULT 'Journal',
  reference_type TEXT DEFAULT '',
  reference_id TEXT DEFAULT '',
  narration TEXT NOT NULL DEFAULT '',
  total_debit NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  total_credit NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'Posted',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES chart_of_accounts(id),
  party_type TEXT DEFAULT '',
  party_id TEXT DEFAULT '',
  party_name TEXT DEFAULT '',
  debit NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  line_narration TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS installed_equipment (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  serial_no TEXT NOT NULL UNIQUE,
  equipment_name TEXT NOT NULL,
  model TEXT DEFAULT '',
  client_id TEXT,
  client_name TEXT DEFAULT '',
  project_id TEXT,
  installation_date TEXT DEFAULT '',
  warranty_start TEXT DEFAULT '',
  warranty_end TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Under Warranty',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS service_tickets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  ticket_no TEXT NOT NULL UNIQUE,
  equipment_id TEXT,
  client_id TEXT,
  client_name TEXT DEFAULT '',
  subject TEXT NOT NULL,
  description TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'Medium',
  issue_category TEXT DEFAULT 'Breakdown',
  assigned_engineer_email TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open',
  resolution_notes TEXT DEFAULT '',
  is_warranty_covered BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS amc_contracts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  amc_no TEXT NOT NULL UNIQUE,
  client_id TEXT,
  client_name TEXT DEFAULT '',
  equipment_id TEXT,
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  visit_frequency TEXT NOT NULL DEFAULT 'Quarterly',
  contract_value NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'Active',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS employee_leave_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL DEFAULT '',
  department TEXT DEFAULT 'General',
  leave_type TEXT NOT NULL DEFAULT 'Casual',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days_count NUMERIC(5,1) NOT NULL DEFAULT 1.0,
  reason TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending',
  reviewed_by TEXT DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS employee_assets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  asset_tag TEXT NOT NULL UNIQUE,
  asset_name TEXT NOT NULL,
  category TEXT DEFAULT 'IT / Laptop',
  assigned_to_user_id TEXT,
  assigned_to_email TEXT DEFAULT '',
  assigned_date TEXT DEFAULT '',
  condition TEXT DEFAULT 'Good',
  status TEXT NOT NULL DEFAULT 'Assigned',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workflow_automation_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  name TEXT NOT NULL,
  trigger_event TEXT NOT NULL,
  action_type TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workflow_execution_logs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  trigger_event TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Executed',
  details TEXT DEFAULT '',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS external_portal_users (
  id TEXT PRIMARY KEY,
  portal_type TEXT NOT NULL,
  party_id TEXT NOT NULL,
  party_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE,
  access_code_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS external_portal_tokens (
  id TEXT PRIMARY KEY,
  portal_user_id TEXT NOT NULL REFERENCES external_portal_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO schema_migrations (version, description)
VALUES ('022_v3_accounting_service_people_portals', 'V3 Gated Double-Entry Accounting, aService, aPeople, External Portals & Workflow Automation')
ON CONFLICT (version) DO NOTHING;
