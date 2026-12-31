-- ============================================================================
-- PROPOSAL ONLY — DO NOT EXECUTE ON PRODUCTION WITHOUT EXPLICIT APPROVAL
-- AVEN360 ERP — Optional Additive Order Payment Milestones Schema
-- Backward compatible: existing ERP works unchanged without this table.
-- ============================================================================

CREATE TABLE IF NOT EXISTS finance_payment_milestones (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT 'primary',
  order_id VARCHAR(100) NOT NULL REFERENCES finance_orders(id) ON DELETE CASCADE,
  stage_name VARCHAR(120) NOT NULL,
  sequence_no INTEGER NOT NULL DEFAULT 1,
  percentage NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (percentage >= 0 AND percentage <= 100),
  expected_amount NUMERIC(15,2) NOT NULL CHECK (expected_amount >= 0),
  due_date DATE,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_fin_pay_milestones_order
  ON finance_payment_milestones(order_id, sequence_no);

CREATE INDEX IF NOT EXISTS idx_fin_pay_milestones_due
  ON finance_payment_milestones(due_date)
  WHERE due_date IS NOT NULL;

-- ============================================================================
-- ROLLBACK (if ever approved and later reverted):
-- DROP INDEX IF EXISTS idx_fin_pay_milestones_due;
-- DROP INDEX IF EXISTS idx_fin_pay_milestones_order;
-- DROP TABLE IF EXISTS finance_payment_milestones;
-- ============================================================================
