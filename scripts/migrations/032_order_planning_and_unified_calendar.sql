-- AVEN360 V3.3 — Order Planning, Stage Scheduling History & Unified Business Calendar
-- STRICTLY ADDITIVE & IDEMPOTENT: Never modifies or reruns Migrations 030 or 031, never deletes historical records.

BEGIN;

-- 1. Order-Level Planning Fields
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS confirmed_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS committed_delivery_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS planned_install_start_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS planned_install_end_date DATE;
ALTER TABLE finance_orders ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'Normal';

-- 2. Stage-Level Planning, Dependencies, Team & Revision Change History
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS planned_start_date DATE;
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS actual_start_at TIMESTAMPTZ;
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS actual_completed_at TIMESTAMPTZ;
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS depends_on_stage_key VARCHAR(60);
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS assigned_team_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS revised_target_date DATE;
ALTER TABLE erp_order_stage_logs ADD COLUMN IF NOT EXISTS revision_history_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3. Operational Schedule Date Extensions for Drawings, Purchase Orders & Service Visits
ALTER TABLE project_drawings ADD COLUMN IF NOT EXISTS target_approval_date DATE;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS expected_delivery_date DATE;
ALTER TABLE service_tickets ADD COLUMN IF NOT EXISTS scheduled_visit_date DATE;

-- 4. Company Holidays Extensions & Weekly Off / Exceptional Working Day Rules
ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS is_working_exception BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';
ALTER TABLE company_holidays ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS company_calendar_rules (
  company_id VARCHAR(100) PRIMARY KEY,
  weekly_offs_json JSONB NOT NULL DEFAULT '[0]'::jsonb, -- 0=Sunday ... 6=Saturday
  work_day_start VARCHAR(5) NOT NULL DEFAULT '09:30',
  work_day_end VARCHAR(5) NOT NULL DEFAULT '18:30',
  updated_by VARCHAR(160),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO company_calendar_rules (company_id, weekly_offs_json)
VALUES ('primary', '[0]'::jsonb)
ON CONFLICT (company_id) DO NOTHING;

-- 5. Unified Calendar Event Links on Meetings
ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_module VARCHAR(40) DEFAULT 'calendar';
ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_record_id VARCHAR(100);
ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS source_ref VARCHAR(120);
ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS project_id VARCHAR(100);
ALTER TABLE calendar_meetings ADD COLUMN IF NOT EXISTS finance_order_id VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_order_stage_planned ON erp_order_stage_logs (planned_date, status);
CREATE INDEX IF NOT EXISTS idx_company_holidays_date ON company_holidays (company_id, holiday_date);
CREATE INDEX IF NOT EXISTS idx_service_tickets_sched ON service_tickets (scheduled_visit_date, status);
CREATE INDEX IF NOT EXISTS idx_po_expected_delivery ON purchase_orders (expected_delivery_date);

INSERT INTO schema_migrations (version, description)
VALUES ('032', 'Order-level & stage-level execution planning, revision history, company holiday/weekly-off rules, and unified calendar module links')
ON CONFLICT (version) DO NOTHING;

COMMIT;
