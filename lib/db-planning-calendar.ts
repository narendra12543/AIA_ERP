import { query } from "./db";

let planCalSchemaPromise: Promise<void> | null = null;

/**
 * Ensures Migration 032 additive columns & tables exist for dev/isolated DBs
 * while skipping runtime ALTER locks once Migration 032 is registered in production.
 */
export async function ensureUnifiedPlanningCalendarSchema(): Promise<void> {
  if (planCalSchemaPromise) return planCalSchemaPromise;
  planCalSchemaPromise = (async () => {
    const isProd = process.env.NODE_ENV === "production";
    const allowRuntimeDdl = process.env.ALLOW_RUNTIME_SCHEMA_INIT === "true";
    const migRes = await query(
      `SELECT 1 FROM schema_migrations WHERE version = '032' LIMIT 1`,
      []
    ).catch(() => null);
    if (migRes && migRes.rows.length > 0 && (isProd ? !allowRuntimeDdl : true)) {
      return;
    }
    if (isProd && !allowRuntimeDdl) {
      const colRes = await query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='company_calendar_rules' LIMIT 1`,
        []
      ).catch(() => null);
      if (colRes && colRes.rows.length > 0) return;
    }

    const stmts = [
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS confirmed_date DATE`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS committed_delivery_date DATE`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS planned_install_start_date DATE`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS planned_install_end_date DATE`,
      `ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'Normal'`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS planned_start_date DATE`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS actual_start_at TIMESTAMPTZ`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS actual_completed_at TIMESTAMPTZ`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS depends_on_stage_key VARCHAR(60)`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS assigned_team_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS revised_target_date DATE`,
      `ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS revision_history_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE project_drawings ADD COLUMN IF NOT EXISTS target_approval_date DATE`,
      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS expected_delivery_date DATE`,
      `ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS scheduled_visit_date DATE`,
      `ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS is_working_exception BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT ''`,
      `ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`,
      `CREATE TABLE IF NOT EXISTS company_calendar_rules (
        company_id VARCHAR(100) PRIMARY KEY,
        weekly_offs_json JSONB NOT NULL DEFAULT '[0]'::jsonb,
        work_day_start VARCHAR(5) NOT NULL DEFAULT '09:30',
        work_day_end VARCHAR(5) NOT NULL DEFAULT '18:30',
        updated_by VARCHAR(160),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `INSERT INTO company_calendar_rules (company_id, weekly_offs_json) VALUES ('primary', '[0]'::jsonb) ON CONFLICT (company_id) DO NOTHING`,
      `ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_module VARCHAR(40) DEFAULT 'calendar'`,
      `ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_record_id VARCHAR(100)`,
      `ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_ref VARCHAR(120)`,
      `ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS project_id VARCHAR(100)`,
      `ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100)`,
      `CREATE INDEX IF NOT EXISTS idx_order_stage_planned ON erp_order_stage_logs (planned_date, status)`,
      `CREATE INDEX IF NOT EXISTS idx_company_holidays_date ON company_holidays (company_id, holiday_date)`,
      `CREATE INDEX IF NOT EXISTS idx_service_tickets_sched ON service_tickets (scheduled_visit_date, status)`,
      `CREATE INDEX IF NOT EXISTS idx_po_expected_delivery ON purchase_orders (expected_delivery_date)`,
    ];

    for (const s of stmts) {
      await query(s, []).catch(() => {});
    }
  })().catch(() => {
    planCalSchemaPromise = null;
  });
  return planCalSchemaPromise;
}
