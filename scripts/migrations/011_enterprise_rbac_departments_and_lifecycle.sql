-- 011_enterprise_rbac_departments_and_lifecycle.sql
-- Additive, backward-compatible Phase 4 migration:
-- 1. Dynamic RBAC roles & role_audit_logs (preserving all 6 canonical system roles)
-- 2. Departments & designations (separate from security roles)
-- 3. User/employee lifecycle, reporting manager, record_scopes, confidential_fields, permission_version
-- 4. Additive ownership/department columns on quotes & purchase_orders (leaving historical rows NULL)

BEGIN;

-- 1. Dynamic Roles Registry
CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(80) PRIMARY KEY,
  slug VARCHAR(80) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  record_scopes JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidential_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  permission_version INT NOT NULL DEFAULT 1,
  created_by VARCHAR(255),
  updated_by VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_roles_slug ON roles(slug);
CREATE INDEX IF NOT EXISTS idx_roles_active ON roles(is_active);

-- Seed the 6 canonical system roles (idempotent)
INSERT INTO roles (id, slug, name, description, is_system, is_active, permissions, record_scopes, confidential_fields)
VALUES
  (
    'role_admin',
    'Admin',
    'Administrator',
    'Full system authority across all ERP modules, security, approvals, and administration.',
    true,
    true,
    '[]'::jsonb,
    '{"quotations":"company","purchase_orders":"company","finance":"company","expenses":"company","employees":"company"}'::jsonb,
    '{}'::jsonb
  ),
  (
    'role_sales',
    'Sales',
    'Sales',
    'Quotations, Proforma Invoices, clients, spec profiles, mail, and own expenses.',
    true,
    true,
    '["quotations.view_own","quotations.view_all","quotations.create","quotations.edit","quotations.revise","quotations.export","proforma.create","clients.view","clients.add","spec_profiles.view","mail.view","mail.compose","mail.send","mail.sent_view","expenses.submit","expenses.view_own","expenses.create"]'::jsonb,
    '{"quotations":"company","expenses":"own"}'::jsonb,
    '{"hide_manufacturing_cost":true,"hide_profit_margins":true}'::jsonb
  ),
  (
    'role_accounts',
    'Accounts',
    'Accounts',
    'Finance dashboard, confirmed orders, customer payments, accounts, expense review & reimbursement.',
    true,
    true,
    '["finance.dashboard","finance.orders","finance.payments","finance.accounts","finance.reports","finance.export","expenses.view","expenses.review","expenses.reimburse","expenses.submit","expenses.view_own","expenses.create","expenses.export","clients.view","mail.view","mail.compose","mail.send","mail.sent_view"]'::jsonb,
    '{"finance":"company","expenses":"company"}'::jsonb,
    '{}'::jsonb
  ),
  (
    'role_purchase',
    'Purchase',
    'Purchase',
    'Purchase order creation/submission, vendor management, mail, and own expenses.',
    true,
    true,
    '["purchase_order.create","purchase_order.view_own","purchase_order.submit","quotations.export","vendors.view","vendors.add","vendors.edit","mail.view","mail.compose","mail.send","mail.sent_view","expenses.submit","expenses.view_own","expenses.create"]'::jsonb,
    '{"purchase_orders":"own","expenses":"own"}'::jsonb,
    '{"hide_profit_margins":true}'::jsonb
  ),
  (
    'role_store',
    'Store',
    'Store',
    'Store operations, mail communication, and own expense claims.',
    true,
    true,
    '["mail.view","mail.compose","mail.send","mail.sent_view","expenses.submit","expenses.view_own","expenses.create"]'::jsonb,
    '{"expenses":"own"}'::jsonb,
    '{"hide_manufacturing_cost":true,"hide_profit_margins":true,"hide_vendor_bank":true}'::jsonb
  ),
  (
    'role_staff',
    'Staff',
    'Staff',
    'Standard employee portal for personal expenses, reimbursements, notifications, and mail.',
    true,
    true,
    '["mail.view","mail.compose","mail.send","mail.sent_view","expenses.submit","expenses.view_own","expenses.create"]'::jsonb,
    '{"expenses":"own"}'::jsonb,
    '{"hide_manufacturing_cost":true,"hide_profit_margins":true,"hide_vendor_bank":true}'::jsonb
  )
ON CONFLICT (id) DO NOTHING;

-- 2. Role Modification Audit History
CREATE TABLE IF NOT EXISTS role_audit_logs (
  id VARCHAR(100) PRIMARY KEY,
  role_id VARCHAR(80) NOT NULL,
  role_slug VARCHAR(80) NOT NULL,
  action VARCHAR(50) NOT NULL,
  actor_user_id VARCHAR(100),
  actor_email VARCHAR(255),
  previous_permissions JSONB,
  new_permissions JSONB,
  previous_scopes JSONB,
  new_scopes JSONB,
  note TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_role_audit_role ON role_audit_logs(role_id, created_at DESC);

-- 3. Departments & Designations
CREATE TABLE IF NOT EXISTS departments (
  id VARCHAR(80) PRIMARY KEY,
  code VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT DEFAULT '',
  manager_user_id VARCHAR(100) REFERENCES users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS designations (
  id VARCHAR(80) PRIMARY KEY,
  name VARCHAR(120) UNIQUE NOT NULL,
  department_id VARCHAR(80) REFERENCES departments(id) ON DELETE SET NULL,
  description TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 4. Users & Employee Profiles Lifecycle Extensions
ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id VARCHAR(80) REFERENCES roles(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS department_id VARCHAR(80) REFERENCES departments(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS designation_id VARCHAR(80) REFERENCES designations(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reporting_manager_id VARCHAR(100) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS record_scopes JSONB;
ALTER TABLE users ADD COLUMN IF NOT EXISTS confidential_fields JSONB;
ALTER TABLE users ADD COLUMN IF NOT EXISTS permission_version INT NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS offboarded_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS offboarded_by VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS offboard_reason TEXT;

UPDATE users SET role_id = CASE LOWER(TRIM(COALESCE(role, 'staff')))
  WHEN 'admin' THEN 'role_admin'
  WHEN 'sales' THEN 'role_sales'
  WHEN 'accounts' THEN 'role_accounts'
  WHEN 'purchase' THEN 'role_purchase'
  WHEN 'store' THEN 'role_store'
  ELSE 'role_staff'
END
WHERE role_id IS NULL;

ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS department_id VARCHAR(80) REFERENCES departments(id) ON DELETE SET NULL;
ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS designation_id VARCHAR(80) REFERENCES designations(id) ON DELETE SET NULL;
ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS reporting_manager_id VARCHAR(100) REFERENCES users(id) ON DELETE SET NULL;

-- 5. Additive Ownership & Department Columns (historical rows intentionally remain NULL)
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(100);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS assigned_user_id VARCHAR(100);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS department_id VARCHAR(80);

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS department_id VARCHAR(80);

CREATE INDEX IF NOT EXISTS idx_quotes_owner_dept ON quotes(created_by_user_id, assigned_user_id, department_id);
CREATE INDEX IF NOT EXISTS idx_po_dept ON purchase_orders(department_id);
CREATE INDEX IF NOT EXISTS idx_users_role_id ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_dept_id ON users(department_id);

INSERT INTO schema_migrations (version, description)
VALUES ('011_enterprise_rbac_departments_and_lifecycle', 'Dynamic RBAC roles, record scopes, confidential field policies, departments, designations, and employee lifecycle')
ON CONFLICT (version) DO NOTHING;

COMMIT;
