-- AVEN360 V3 Migration 021: aProject, Drawing Versioning & aManufacture (BOM, MRP, WO, Job Cards, QC, Dispatch, Install)
-- Strictly additive; preserves all existing ERP tables and protected documents.

CREATE TABLE IF NOT EXISTS erp_projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  project_no TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  client_id TEXT,
  client_name TEXT DEFAULT '',
  quotation_id TEXT,
  quotation_no TEXT DEFAULT '',
  finance_order_id TEXT,
  status TEXT NOT NULL DEFAULT 'Planning',
  progress_percent INTEGER NOT NULL DEFAULT 0,
  start_date TEXT DEFAULT '',
  target_date TEXT DEFAULT '',
  budget_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  actual_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  project_manager_email TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending',
  completion_date TEXT DEFAULT '',
  owner_email TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_drawings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  project_id TEXT REFERENCES erp_projects(id) ON DELETE SET NULL,
  drawing_no TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT DEFAULT 'GA / Mechanical',
  current_revision TEXT NOT NULL DEFAULT 'R0',
  approval_status TEXT NOT NULL DEFAULT 'Draft',
  locked_for_production BOOLEAN NOT NULL DEFAULT false,
  file_url TEXT DEFAULT '',
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_drawing_revisions (
  id TEXT PRIMARY KEY,
  drawing_id TEXT NOT NULL REFERENCES project_drawings(id) ON DELETE CASCADE,
  revision_code TEXT NOT NULL,
  file_url TEXT DEFAULT '',
  change_notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS erp_boms (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  bom_code TEXT NOT NULL UNIQUE,
  finished_item_id TEXT,
  finished_item_name TEXT NOT NULL,
  project_id TEXT,
  version_no INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS erp_bom_items (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL REFERENCES erp_boms(id) ON DELETE CASCADE,
  component_item_id TEXT,
  component_sku TEXT DEFAULT '',
  component_name TEXT NOT NULL,
  qty_per_unit NUMERIC(14,3) NOT NULL DEFAULT 1,
  uom TEXT DEFAULT 'Nos',
  scrap_percent NUMERIC(5,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS production_work_orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  wo_number TEXT NOT NULL UNIQUE,
  project_id TEXT,
  bom_id TEXT,
  item_id TEXT,
  item_name TEXT NOT NULL,
  planned_qty NUMERIC(14,3) NOT NULL DEFAULT 1,
  completed_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Draft',
  current_stage TEXT DEFAULT 'Cutting / Fabrication',
  stages JSONB NOT NULL DEFAULT '["Cutting / Fabrication","Machining & Welding","Surface Finish & Paint","Assembly","Panel & Wiring","Final Testing"]'::jsonb,
  subcontract_vendor_id TEXT,
  subcontract_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  target_date TEXT DEFAULT '',
  warehouse_id TEXT DEFAULT 'wh_main',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS production_job_cards (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES production_work_orders(id) ON DELETE CASCADE,
  stage_name TEXT NOT NULL,
  operator_name TEXT DEFAULT '',
  machine_center TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open',
  hours_logged NUMERIC(8,2) NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quality_inspections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  inspection_no TEXT NOT NULL UNIQUE,
  entity_type TEXT NOT NULL DEFAULT 'WorkOrder',
  entity_id TEXT,
  entity_ref TEXT DEFAULT '',
  checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  result TEXT NOT NULL DEFAULT 'Pass',
  ncr_notes TEXT DEFAULT '',
  inspector_email TEXT DEFAULT '',
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS dispatch_challans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  challan_no TEXT NOT NULL UNIQUE,
  challan_type TEXT NOT NULL DEFAULT 'Delivery',
  project_id TEXT,
  work_order_id TEXT,
  client_name TEXT DEFAULT '',
  vendor_name TEXT DEFAULT '',
  transporter TEXT DEFAULT '',
  vehicle_no TEXT DEFAULT '',
  lr_no TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'Dispatched',
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS installation_handovers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  handover_no TEXT NOT NULL UNIQUE,
  project_id TEXT,
  dispatch_id TEXT,
  client_id TEXT,
  client_name TEXT DEFAULT '',
  site_address TEXT DEFAULT '',
  engineer_email TEXT DEFAULT '',
  commissioning_date TEXT DEFAULT '',
  warranty_months INTEGER NOT NULL DEFAULT 12,
  checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  customer_signoff_name TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO schema_migrations (version, description)
VALUES ('021_v3_projects_engineering_and_manufacturing', 'V3 aProject, Drawings Revision/Approval Lock, BOM, MRP, Work Orders, Job Cards, QC, Dispatch & Installation')
ON CONFLICT (version) DO NOTHING;
