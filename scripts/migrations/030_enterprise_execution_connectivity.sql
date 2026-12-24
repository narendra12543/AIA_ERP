-- ==============================================================================
-- AVEN360 V3.1 — ENTERPRISE EXECUTION, CONNECTIVITY, TRACKING & REPORTING
-- Migration 030: Strictly additive, idempotent, non-destructive.
-- Compatible with PostgreSQL 18.7 (Neon) & PostgreSQL 19.
-- Preserves all historical records, protected documents, and numbering sequences.
-- ==============================================================================

BEGIN;

-- 1. Quotations: workflow classification, client FK bridge, and confidential internal estimation
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS client_id VARCHAR(100);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS estimation_json JSONB;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS estimated_cost NUMERIC(14,2);

-- 2. Confirmed Orders & Items: stable links to Quote, Project, Product/BOM, and independent lifecycle statuses
-- Historical orders default to 'Unclassified' / 'Not Tracked' so legacy rows are not falsely classified or marked Pending.
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS quotation_id VARCHAR(100);
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40) DEFAULT 'Unclassified';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(40) DEFAULT 'Not Tracked';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS installation_status VARCHAR(40) DEFAULT 'Not Required';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS warranty_status VARCHAR(40) DEFAULT 'Not Started';
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS workflow_stages_json JSONB;

ALTER TABLE finance_orders ALTER COLUMN workflow_type SET DEFAULT 'Unclassified';
ALTER TABLE finance_orders ALTER COLUMN delivery_status SET DEFAULT 'Not Tracked';

ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40);
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS spec_profile_id VARCHAR(100);
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS bom_id VARCHAR(100);
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS reserved_qty NUMERIC(14,3) DEFAULT 0;
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS produced_qty NUMERIC(14,3) DEFAULT 0;
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS dispatched_qty NUMERIC(14,3) DEFAULT 0;
ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS installed_qty NUMERIC(14,3) DEFAULT 0;

-- 3. Projects, Drawings, BOMs & Production Work Orders: cross-module FKs & accountability
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40) DEFAULT 'Unclassified';
ALTER TABLE erp_projects ALTER COLUMN workflow_type SET DEFAULT 'Unclassified';
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS assigned_user_ids JSONB DEFAULT '[]'::jsonb;
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS department VARCHAR(100);
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS delay_reason TEXT DEFAULT '';
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS next_action TEXT DEFAULT '';
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS planned_start_date DATE;
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS actual_completion_date DATE;
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_months INTEGER;
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_start_date DATE;
ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_end_date DATE;

ALTER TABLE project_drawings ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE erp_boms ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE erp_boms ADD COLUMN IF NOT EXISTS estimated_material_cost NUMERIC(14,2) DEFAULT 0;
ALTER TABLE erp_bom_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,2) DEFAULT 0;
ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS order_item_id VARCHAR(100);
ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS delay_reason TEXT DEFAULT '';
ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS actual_material_cost NUMERIC(14,2) DEFAULT 0;
ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS evidence_urls JSONB DEFAULT '[]'::jsonb;

-- 4. Shared Tasks: deduplication, dependencies, checklists, evidence, review & reassignment trail
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(200);
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS department VARCHAR(100);
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS depends_on_task_id VARCHAR(100);
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS checklist_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS attachments_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS work_notes TEXT DEFAULT '';
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT DEFAULT '';
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS review_status VARCHAR(30) DEFAULT 'Not Required';
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(120);
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS previous_owners_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS is_auto_generated BOOLEAN DEFAULT false;
ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS source_event VARCHAR(80);

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_tasks_dedupe
  ON erp_tasks (dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status NOT IN ('Cancelled');

-- 5. CRM Site Visits -> Quotation/Project/Order Survey Connectivity
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS quotation_id VARCHAR(100);
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS measurements_json JSONB DEFAULT '{}'::jsonb;
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS electrical_available BOOLEAN;
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS civil_requirements TEXT DEFAULT '';
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS installation_constraints TEXT DEFAULT '';
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS photos_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS follow_up_actions TEXT DEFAULT '';
ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS assigned_user_id VARCHAR(100);

-- 6. Dispatch, Installation, Warranty, Service & Asset Custody Connectivity
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS challan_id VARCHAR(100);
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS site_readiness_verified BOOLEAN DEFAULT false;
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS team_names TEXT DEFAULT '';
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS installation_schedule_date DATE;
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS punch_list_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS photos_json JSONB DEFAULT '[]'::jsonb;

ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);
ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS challan_id VARCHAR(100);
ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS qr_token VARCHAR(120);
ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS warranty_terms TEXT DEFAULT '';

ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS is_warranty_covered BOOLEAN DEFAULT false;
ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS spare_parts_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS chargeable_amount NUMERIC(14,2) DEFAULT 0;
ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS billed_invoice_id VARCHAR(100);
ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS customer_ack_name VARCHAR(160);

ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS fixed_asset_id VARCHAR(100);
ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS condition_notes TEXT DEFAULT '';
ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS return_condition VARCHAR(40);
ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS returned_by VARCHAR(120);

-- 7. Smart Order Tracking Stage Logs (Derived/Explicit Chronological Execution Timeline)
CREATE TABLE IF NOT EXISTS erp_order_stage_logs (
  id VARCHAR(100) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  finance_order_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100),
  stage_key VARCHAR(60) NOT NULL,
  stage_label VARCHAR(120) NOT NULL,
  stage_order INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  assigned_user_id VARCHAR(100),
  assigned_user_name VARCHAR(160),
  assigned_department VARCHAR(100),
  planned_date DATE,
  actual_date DATE,
  delay_reason TEXT DEFAULT '',
  next_action TEXT DEFAULT '',
  evidence_url TEXT DEFAULT '',
  evidence_notes TEXT DEFAULT '',
  updated_by VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (finance_order_id, stage_key)
);

CREATE INDEX IF NOT EXISTS idx_order_stage_logs_order ON erp_order_stage_logs (finance_order_id, stage_order);

-- 8. Scope Changes & Cost Variance (Distinct from Statutory Bank/GST Reconciliation)
CREATE TABLE IF NOT EXISTS order_scope_variations (
  id VARCHAR(100) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  variation_no VARCHAR(60) NOT NULL UNIQUE,
  finance_order_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100),
  title VARCHAR(220) NOT NULL,
  variation_type VARCHAR(60) NOT NULL DEFAULT 'Customer Modification',
  original_scope TEXT NOT NULL DEFAULT '',
  requested_change TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  evidence_url TEXT DEFAULT '',
  cost_impact NUMERIC(14,2) NOT NULL DEFAULT 0,
  revenue_impact NUMERIC(14,2) NOT NULL DEFAULT 0,
  schedule_impact_days INTEGER NOT NULL DEFAULT 0,
  is_recoverable BOOLEAN NOT NULL DEFAULT true,
  internal_status VARCHAR(30) NOT NULL DEFAULT 'Pending Approval',
  customer_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  approved_by VARCHAR(160),
  approved_at TIMESTAMPTZ,
  linked_invoice_id VARCHAR(100),
  created_by VARCHAR(160) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_scope_vars_order ON order_scope_variations (finance_order_id, created_at DESC);

-- 9. Stock Reservations (Order/Project/WO Material Allocation)
CREATE TABLE IF NOT EXISTS stock_reservations (
  id VARCHAR(100) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  warehouse_id VARCHAR(100) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  finance_order_id VARCHAR(100),
  project_id VARCHAR(100),
  work_order_id VARCHAR(100),
  reserved_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  issued_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  released_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'Reserved',
  notes TEXT DEFAULT '',
  reserved_by VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_stock_res_order ON stock_reservations (finance_order_id, item_id, status);

-- 10. Selective Product Serial & QR Traceability Registry
CREATE TABLE IF NOT EXISTS product_serial_registry (
  id VARCHAR(100) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  serial_no VARCHAR(140) NOT NULL UNIQUE,
  qr_token VARCHAR(120) NOT NULL UNIQUE,
  item_id VARCHAR(100),
  item_code VARCHAR(80) DEFAULT '',
  item_name VARCHAR(220) NOT NULL,
  category VARCHAR(80) DEFAULT 'Finished Equipment',
  finance_order_id VARCHAR(100),
  project_id VARCHAR(100),
  challan_id VARCHAR(100),
  installed_equipment_id VARCHAR(100),
  client_id VARCHAR(100),
  site_location TEXT DEFAULT '',
  warranty_start DATE,
  warranty_end DATE,
  status VARCHAR(40) NOT NULL DEFAULT 'In Stock',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_serial_qr_token ON product_serial_registry (qr_token);
CREATE INDEX IF NOT EXISTS idx_serial_order ON product_serial_registry (finance_order_id);

-- 11. Employee Daily Work Updates
CREATE TABLE IF NOT EXISTS employee_work_updates (
  id VARCHAR(100) PRIMARY KEY,
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  user_id VARCHAR(100) NOT NULL,
  employee_profile_id VARCHAR(100),
  work_date DATE NOT NULL DEFAULT CURRENT_DATE,
  task_id VARCHAR(100),
  project_id VARCHAR(100),
  finance_order_id VARCHAR(100),
  update_type VARCHAR(40) NOT NULL DEFAULT 'Daily Progress',
  summary TEXT NOT NULL,
  hours_spent NUMERIC(6,2) NOT NULL DEFAULT 0,
  blockers TEXT DEFAULT '',
  next_plan TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_emp_work_updates_user_date ON employee_work_updates (user_id, work_date DESC);

-- 12. Performance Indexes for Linked Modules & Dashboards
CREATE INDEX IF NOT EXISTS idx_finance_orders_quot_no ON finance_orders (quotation_no);
CREATE INDEX IF NOT EXISTS idx_erp_projects_order_id ON erp_projects (finance_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_projects_quot_id ON erp_projects (quotation_id);
CREATE INDEX IF NOT EXISTS idx_erp_tasks_due_status ON erp_tasks (status, due_at);

-- Non-destructive historical safety correction: keep true historical/legacy records out of false pending manufacturing stages
UPDATE finance_orders
SET workflow_type = 'Unclassified'
WHERE COALESCE(is_historical, false) = true
  AND workflow_type = 'Custom Manufacturing'
  AND NOT EXISTS (SELECT 1 FROM production_work_orders pwo WHERE pwo.finance_order_id = finance_orders.id)
  AND NOT EXISTS (SELECT 1 FROM erp_order_stage_logs osl WHERE osl.finance_order_id = finance_orders.id);

UPDATE finance_orders
SET delivery_status = CASE
    WHEN LOWER(COALESCE(order_status, '')) = 'delivered'
      OR EXISTS (
        SELECT 1 FROM installation_handovers ih
        WHERE ih.finance_order_id = finance_orders.id
          AND LOWER(COALESCE(ih.status, '')) IN ('completed', 'commissioned')
      )
      OR EXISTS (
        SELECT 1 FROM dispatch_challans dc
        WHERE dc.finance_order_id = finance_orders.id
          AND LOWER(COALESCE(dc.status, '')) = 'delivered'
      ) THEN 'Legacy / Delivered'
    WHEN EXISTS (
        SELECT 1 FROM dispatch_challans dc
        WHERE dc.finance_order_id = finance_orders.id
          AND LOWER(COALESCE(dc.status, '')) = 'dispatched'
      ) THEN 'Dispatched'
    ELSE 'Not Tracked'
  END
WHERE COALESCE(is_historical, false) = true
  AND delivery_status IN ('Pending', 'Legacy / Delivered')
  AND LOWER(COALESCE(order_status, '')) <> 'delivered'
  AND NOT EXISTS (
    SELECT 1 FROM installation_handovers ih
    WHERE ih.finance_order_id = finance_orders.id
      AND LOWER(COALESCE(ih.status, '')) IN ('completed', 'commissioned')
  )
  AND NOT EXISTS (
    SELECT 1 FROM dispatch_challans dc
    WHERE dc.finance_order_id = finance_orders.id
      AND LOWER(COALESCE(dc.status, '')) = 'delivered'
  );

INSERT INTO schema_migrations (version, description)
VALUES ('030', 'Enterprise execution connectivity, smart order tracking, scope variations, stock reservations, serial QR registry, and employee accountability')
ON CONFLICT (version) DO NOTHING;

COMMIT;
