import { query } from "./db";

let schemaEnsuredPromise: Promise<void> | null = null;

/**
 * Ensures Migration 030 additive enterprise-connectivity columns, tables, and indexes exist
 * cleanly and idempotently in dev/isolated/pre-migrated databases without modifying existing data.
 * In production, skips runtime DDL once Migration 030 is registered (unless ALLOW_RUNTIME_SCHEMA_INIT='true').
 */
export async function ensureEnterpriseConnectivitySchema(): Promise<void> {
  if (schemaEnsuredPromise) return schemaEnsuredPromise;
  schemaEnsuredPromise = (async () => {
    const isProd = process.env.NODE_ENV === "production";
    const allowRuntimeDdl = process.env.ALLOW_RUNTIME_SCHEMA_INIT === "true";
    const migRes = await query(
      `SELECT 1 FROM schema_migrations WHERE version IN ('030', '031') LIMIT 1`,
      []
    ).catch(() => null);
    if (migRes && migRes.rows.length > 0 && (isProd ? !allowRuntimeDdl : true)) {
      return;
    }
    if (isProd && !allowRuntimeDdl) {
      // Production DB without ALLOW_RUNTIME_SCHEMA_INIT: verify core table exists and avoid 68-statement runtime ALTER locks
      const tblRes = await query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_order_stage_logs' LIMIT 1`,
        []
      ).catch(() => null);
      if (tblRes && tblRes.rows.length > 0) return;
    }

    const ddlStatements = [
      `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40)`,
      `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS client_id VARCHAR(100)`,
      `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS estimation_json JSONB`,
      `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS estimated_cost NUMERIC(14,2)`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS quotation_id VARCHAR(100)`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40) DEFAULT 'Unclassified'`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(40) DEFAULT 'Not Tracked'`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS installation_status VARCHAR(40) DEFAULT 'Not Required'`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS warranty_status VARCHAR(40) DEFAULT 'Not Started'`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS workflow_stages_json JSONB`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40)`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS spec_profile_id VARCHAR(100)`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS bom_id VARCHAR(100)`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS reserved_qty NUMERIC(14,3) DEFAULT 0`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS produced_qty NUMERIC(14,3) DEFAULT 0`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS dispatched_qty NUMERIC(14,3) DEFAULT 0`,
      `ALTER TABLE finance_order_items ADD COLUMN IF NOT EXISTS installed_qty NUMERIC(14,3) DEFAULT 0`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS workflow_type VARCHAR(40) DEFAULT 'Unclassified'`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS assigned_user_ids JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS department VARCHAR(100)`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS delay_reason TEXT DEFAULT ''`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS next_action TEXT DEFAULT ''`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS planned_start_date DATE`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS actual_completion_date DATE`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_months INTEGER`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_start_date DATE`,
      `ALTER TABLE erp_projects ADD COLUMN IF NOT EXISTS warranty_end_date DATE`,
      `ALTER TABLE project_drawings ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE erp_boms ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE erp_boms ADD COLUMN IF NOT EXISTS estimated_material_cost NUMERIC(14,2) DEFAULT 0`,
      `ALTER TABLE erp_bom_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,2) DEFAULT 0`,
      `ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS order_item_id VARCHAR(100)`,
      `ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS delay_reason TEXT DEFAULT ''`,
      `ALTER TABLE production_work_orders ADD COLUMN IF NOT EXISTS actual_material_cost NUMERIC(14,2) DEFAULT 0`,
      `ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE quality_inspections ADD COLUMN IF NOT EXISTS evidence_urls JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(200)`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS department VARCHAR(100)`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS depends_on_task_id VARCHAR(100)`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS checklist_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS attachments_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS work_notes TEXT DEFAULT ''`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS completion_evidence TEXT DEFAULT ''`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS review_status VARCHAR(30) DEFAULT 'Not Required'`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(120)`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS previous_owners_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS is_auto_generated BOOLEAN DEFAULT false`,
      `ALTER TABLE erp_tasks ADD COLUMN IF NOT EXISTS source_event VARCHAR(80)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_tasks_dedupe ON erp_tasks (dedupe_key) WHERE dedupe_key IS NOT NULL AND status NOT IN ('Cancelled')`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS quotation_id VARCHAR(100)`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS measurements_json JSONB DEFAULT '{}'::jsonb`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS electrical_available BOOLEAN`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS civil_requirements TEXT DEFAULT ''`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS installation_constraints TEXT DEFAULT ''`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS photos_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS follow_up_actions TEXT DEFAULT ''`,
      `ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS assigned_user_id VARCHAR(100)`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS challan_id VARCHAR(100)`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS site_readiness_verified BOOLEAN DEFAULT false`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS team_names TEXT DEFAULT ''`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS installation_schedule_date DATE`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS punch_list_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE installation_handovers ADD COLUMN IF NOT EXISTS photos_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS challan_id VARCHAR(100)`,
      `ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS qr_token VARCHAR(120)`,
      `ALTER TABLE installed_equipment ADD COLUMN IF NOT EXISTS warranty_terms TEXT DEFAULT ''`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS is_warranty_covered BOOLEAN DEFAULT false`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS spare_parts_json JSONB DEFAULT '[]'::jsonb`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS chargeable_amount NUMERIC(14,2) DEFAULT 0`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS billed_invoice_id VARCHAR(100)`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS customer_ack_name VARCHAR(160)`,
      `ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS fixed_asset_id VARCHAR(100)`,
      `ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS condition_notes TEXT DEFAULT ''`,
      `ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS return_condition VARCHAR(40)`,
      `ALTER TABLE employee_assets ADD COLUMN IF NOT EXISTS returned_by VARCHAR(120)`,
      `CREATE TABLE IF NOT EXISTS erp_order_stage_logs (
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
      )`,
      `CREATE TABLE IF NOT EXISTS order_scope_variations (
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
      )`,
      `CREATE TABLE IF NOT EXISTS stock_reservations (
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
      )`,
      `CREATE TABLE IF NOT EXISTS product_serial_registry (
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
      )`,
      `CREATE TABLE IF NOT EXISTS employee_work_updates (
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
      )`,
      `CREATE INDEX IF NOT EXISTS idx_order_stage_logs_order ON erp_order_stage_logs (finance_order_id, stage_order)`,
      `CREATE INDEX IF NOT EXISTS idx_scope_vars_order ON order_scope_variations (finance_order_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_stock_res_order ON stock_reservations (finance_order_id, item_id, status)`,
      `CREATE INDEX IF NOT EXISTS idx_serial_qr_token ON product_serial_registry (qr_token)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_work_updates_user_date ON employee_work_updates (user_id, work_date DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_finance_orders_quot_no ON finance_orders (quotation_no)`,
      `CREATE INDEX IF NOT EXISTS idx_erp_projects_order_id ON erp_projects (finance_order_id)`,
      `CREATE INDEX IF NOT EXISTS idx_erp_projects_quot_id ON erp_projects (quotation_id)`,
      `CREATE INDEX IF NOT EXISTS idx_erp_tasks_due_status ON erp_tasks (status, due_at)`,
    ];
    for (const stmt of ddlStatements) {
      await query(stmt, []).catch((e) => {
        if (process.env.NODE_ENV !== "production") {
          console.warn("[db-connectivity] DDL notice:", e?.message || e);
        }
      });
    }
  })().catch((err) => {
    schemaEnsuredPromise = null;
    console.error("[db-connectivity] ensureEnterpriseConnectivitySchema failed:", err?.message || err);
  });
  return schemaEnsuredPromise;
}
