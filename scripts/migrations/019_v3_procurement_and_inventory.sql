-- AVEN360 V3 Migration 019: Advanced Procurement, Vendor 360 & Multi-Warehouse Inventory (aStore)
-- Strictly additive; preserves all existing vendors, purchase_orders, and numbering counters.

CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO warehouses (id, workspace_id, company_id, code, name, address, is_default, is_active, created_by)
VALUES ('wh_main', 'ws_aven_default', 'primary', 'MAIN-WH', 'Main Central Store', 'Default Factory & Engineering Warehouse', true, true, 'system')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS items_master (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT DEFAULT 'General',
  hsn_sac TEXT DEFAULT '',
  uom TEXT NOT NULL DEFAULT 'Nos',
  item_type TEXT NOT NULL DEFAULT 'Raw Material',
  reorder_level NUMERIC(14,3) NOT NULL DEFAULT 0,
  min_stock NUMERIC(14,3) NOT NULL DEFAULT 0,
  standard_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  sale_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 18,
  preferred_vendor_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_items_master_sku ON items_master(sku);
CREATE INDEX IF NOT EXISTS idx_items_master_name ON items_master(name);

CREATE TABLE IF NOT EXISTS stock_balances (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items_master(id) ON DELETE CASCADE,
  quantity_on_hand NUMERIC(14,3) NOT NULL DEFAULT 0,
  reserved_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  available_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  avg_unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (warehouse_id, item_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  to_warehouse_id TEXT,
  item_id TEXT NOT NULL REFERENCES items_master(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL,
  qty_delta NUMERIC(14,3) NOT NULL,
  unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  reference_type TEXT DEFAULT '',
  reference_id TEXT DEFAULT '',
  reference_no TEXT DEFAULT '',
  idempotency_key TEXT UNIQUE,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_item_wh ON stock_movements(item_id, warehouse_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_requisitions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  pr_number TEXT NOT NULL UNIQUE,
  project_id TEXT,
  work_order_id TEXT,
  department TEXT DEFAULT 'Operations',
  requested_by TEXT NOT NULL DEFAULT '',
  required_by_date TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'Normal',
  status TEXT NOT NULL DEFAULT 'Draft',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  remarks TEXT DEFAULT '',
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS purchase_rfqs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  rfq_number TEXT NOT NULL UNIQUE,
  pr_id TEXT,
  title TEXT NOT NULL,
  due_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  invited_vendor_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  selected_quote_id TEXT,
  selection_reason TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS purchase_rfq_quotes (
  id TEXT PRIMARY KEY,
  rfq_id TEXT NOT NULL REFERENCES purchase_rfqs(id) ON DELETE CASCADE,
  vendor_id TEXT NOT NULL,
  vendor_name TEXT NOT NULL DEFAULT '',
  quote_ref TEXT DEFAULT '',
  unit_prices JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  lead_time_days INTEGER NOT NULL DEFAULT 7,
  payment_terms TEXT DEFAULT '',
  warranty_terms TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_selected BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS purchase_grns (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  grn_number TEXT NOT NULL UNIQUE,
  po_id TEXT,
  po_number TEXT DEFAULT '',
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  warehouse_id TEXT REFERENCES warehouses(id),
  received_date TEXT NOT NULL DEFAULT '',
  challan_no TEXT DEFAULT '',
  invoice_no TEXT DEFAULT '',
  grn_type TEXT NOT NULL DEFAULT 'Goods',
  status TEXT NOT NULL DEFAULT 'QC Pending',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  stock_posted BOOLEAN NOT NULL DEFAULT false,
  received_by TEXT DEFAULT '',
  inspected_by TEXT,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  invoice_no TEXT NOT NULL,
  po_id TEXT,
  grn_id TEXT,
  vendor_id TEXT NOT NULL,
  vendor_name TEXT DEFAULT '',
  invoice_date TEXT NOT NULL DEFAULT '',
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  three_way_match_status TEXT NOT NULL DEFAULT 'Pending',
  variance_notes TEXT DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'Unpaid',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (vendor_id, invoice_no)
);

CREATE TABLE IF NOT EXISTS purchase_returns (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  return_number TEXT NOT NULL UNIQUE,
  grn_id TEXT,
  po_id TEXT,
  vendor_id TEXT,
  vendor_name TEXT DEFAULT '',
  warehouse_id TEXT,
  return_date TEXT NOT NULL DEFAULT '',
  reason TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  debit_note_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Posted',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vendor_contacts (
  id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL,
  name TEXT NOT NULL,
  designation TEXT DEFAULT '',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE vendors ADD COLUMN IF NOT EXISTS vendor_code TEXT;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS rating NUMERIC(3,1) DEFAULT 5.0;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS credit_days INTEGER DEFAULT 30;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS kyc_status TEXT DEFAULT 'Pending';
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS bank_details_verified BOOLEAN DEFAULT false;

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS pr_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS rfq_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS project_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS grn_status TEXT DEFAULT 'Pending';

INSERT INTO schema_migrations (version, description)
VALUES ('019_v3_procurement_and_inventory', 'V3 Procurement, PR, RFQ, GRN, 3-Way Match, Vendor 360 & Multi-Warehouse Stock Ledger')
ON CONFLICT (version) DO NOTHING;
