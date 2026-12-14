-- ==============================================================================
-- AVEN360 V3 — PHASE 1: SHARED ENTERPRISE FOUNDATION
-- Migration 018: Additive, backward-compatible, transactional, idempotent.
-- Compatible with PostgreSQL 18.7 (Neon) & PostgreSQL 19.
-- Preserves all existing V1-V2.2 tables, data, and counters.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 1. Concurrency-Safe Company & Financial Year Entity Counters (Leads, Projects, PR, RFQ, GRN, WO, Tickets, AMC)
CREATE TABLE IF NOT EXISTS erp_entity_counters (
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  entity_type VARCHAR(60) NOT NULL,
  financial_year VARCHAR(20) NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (company_id, entity_type, financial_year)
);

-- 2. Shared Cross-Module Tasks (Sales Follow-ups, Project Milestones, Procurement, Service Visits, Handover)
CREATE TABLE IF NOT EXISTS erp_tasks (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  task_no VARCHAR(60) NOT NULL,
  title VARCHAR(240) NOT NULL,
  description TEXT DEFAULT '',
  task_type VARCHAR(50) NOT NULL DEFAULT 'general',
  priority VARCHAR(20) NOT NULL DEFAULT 'Normal',
  status VARCHAR(30) NOT NULL DEFAULT 'Open',
  entity_type VARCHAR(60),
  entity_id VARCHAR(140),
  entity_ref VARCHAR(160),
  assigned_to_user_id VARCHAR(100),
  assigned_to_name VARCHAR(200),
  assigned_department_id VARCHAR(100),
  created_by_user_id VARCHAR(100) NOT NULL,
  created_by_name VARCHAR(200),
  due_at TIMESTAMP WITH TIME ZONE,
  completed_at TIMESTAMP WITH TIME ZONE,
  completed_by_user_id VARCHAR(100),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_erp_tasks_assignee_status ON erp_tasks (assigned_to_user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_erp_tasks_entity ON erp_tasks (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_erp_tasks_company_created ON erp_tasks (company_id, created_at DESC);

-- 3. Connected ERP Record Linking (Customer -> Quote -> Order -> Project -> BOM -> PR -> PO -> GRN -> Ticket)
CREATE TABLE IF NOT EXISTS erp_record_links (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  source_type VARCHAR(60) NOT NULL,
  source_id VARCHAR(140) NOT NULL,
  source_ref VARCHAR(160) DEFAULT '',
  target_type VARCHAR(60) NOT NULL,
  target_id VARCHAR(140) NOT NULL,
  target_ref VARCHAR(160) DEFAULT '',
  relationship_type VARCHAR(60) NOT NULL DEFAULT 'linked',
  notes TEXT DEFAULT '',
  created_by_user_id VARCHAR(100),
  created_by_name VARCHAR(200),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source_type, source_id, target_type, target_id, relationship_type)
);

CREATE INDEX IF NOT EXISTS idx_erp_links_source ON erp_record_links (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_erp_links_target ON erp_record_links (target_type, target_id);

-- 4. Shared Business Activity Timeline
CREATE TABLE IF NOT EXISTS erp_activity_timeline (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(140) NOT NULL,
  entity_ref VARCHAR(160) DEFAULT '',
  event_type VARCHAR(60) NOT NULL,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id VARCHAR(100),
  actor_name VARCHAR(200),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_erp_timeline_entity ON erp_activity_timeline (entity_type, entity_id, created_at DESC);

-- 5. Centralized Approval Coordination Log & Non-Module Requests
CREATE TABLE IF NOT EXISTS central_approval_requests (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  approval_kind VARCHAR(60) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(140) NOT NULL,
  entity_ref VARCHAR(160) DEFAULT '',
  title VARCHAR(240) NOT NULL,
  department_id VARCHAR(100),
  requested_by_user_id VARCHAR(100),
  requested_by_name VARCHAR(200),
  amount NUMERIC(14, 2) DEFAULT 0,
  record_version INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  remarks TEXT DEFAULT '',
  decided_by_user_id VARCHAR(100),
  decided_by_name VARCHAR(200),
  decided_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_central_approvals_status ON central_approval_requests (status, approval_kind, created_at DESC);

-- 6. Configurable Enterprise Business Settings (No code changes required for routine rules)
CREATE TABLE IF NOT EXISTS erp_business_settings (
  setting_key VARCHAR(120) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
  category VARCHAR(60) NOT NULL DEFAULT 'general',
  value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by_user_id VARCHAR(100),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO erp_business_settings (setting_key, category, value_json)
VALUES
  ('v3_purchase_categories', 'procurement', '["Raw Materials","Motors & Gearboxes","Automation Components","Electrical Components","Control Panels","Fabrication & Job Work","Powder Coating & Surface Treatment","Transportation & Logistics","Installation Services","Site Services","Tools & Machinery","Capital Assets","Office Purchases","General Purchases","Emergency Purchases"]'::jsonb),
  ('v3_project_types', 'projects', '["Manufacturing & Installation","Supply Only","Trading","Installation Only","Outsourced Manufacturing","Service Project"]'::jsonb),
  ('v3_uoms', 'inventory', '["NOS","SET","MTR","KG","MM","LOT","BOX","HRS","DAY","KM"]'::jsonb),
  ('v3_service_priorities', 'service', '["Critical (4h SLA)","High (24h SLA)","Normal (48h SLA)","Scheduled Maintenance"]'::jsonb),
  ('v3_approval_policies', 'governance', '{"mandatoryAdminPoApproval":true,"enforceVersionBinding":true,"allowDelegatedPoApproval":false}'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('018_v3_enterprise_foundation', 'AVEN360 V3 shared counters, tasks, record linking, timeline, central approvals, and business settings')
ON CONFLICT (version) DO UPDATE SET description = EXCLUDED.description;

COMMIT;
