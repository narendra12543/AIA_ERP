-- AVEN360 V3 Migration 020: aCRM (Leads, Pipeline, Site Visits, Customer 360) & Unified aMarketing (WhatsApp Mode A/B)
-- Strictly additive; preserves all existing clients, quotations, and Brevo mail_campaigns tables.

CREATE TABLE IF NOT EXISTS crm_leads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  lead_no TEXT NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  gstin TEXT DEFAULT '',
  contact_name TEXT DEFAULT '',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  source TEXT DEFAULT 'Direct',
  product_interest TEXT DEFAULT '',
  estimated_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'New Enquiry',
  loss_reason TEXT DEFAULT '',
  assigned_to_user_id TEXT,
  assigned_to_email TEXT DEFAULT '',
  next_followup_at TIMESTAMPTZ,
  client_id TEXT,
  quotation_id TEXT,
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false,
  email_opt_in BOOLEAN NOT NULL DEFAULT false,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_crm_leads_stage ON crm_leads(stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_leads_company ON crm_leads(company_name);

CREATE TABLE IF NOT EXISTS crm_activities (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL DEFAULT 'Note',
  summary TEXT NOT NULL,
  outcome TEXT DEFAULT '',
  scheduled_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  actor_email TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS crm_site_visits (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  lead_id TEXT,
  client_id TEXT,
  project_id TEXT,
  visit_date TEXT NOT NULL DEFAULT '',
  site_address TEXT DEFAULT '',
  engineer_email TEXT DEFAULT '',
  measurements JSONB NOT NULL DEFAULT '{}'::jsonb,
  photo_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS client_contacts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  designation TEXT DEFAULT '',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS whatsapp_configs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  mode TEXT NOT NULL DEFAULT 'manual',
  phone_number_id TEXT DEFAULT '',
  business_account_id TEXT DEFAULT '',
  monthly_budget_inr NUMERIC(12,2) NOT NULL DEFAULT 1000.00,
  spent_month_inr NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  consent_required BOOLEAN NOT NULL DEFAULT true,
  approval_required BOOLEAN NOT NULL DEFAULT true,
  updated_by TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO whatsapp_configs (id, workspace_id, mode, monthly_budget_inr, consent_required, approval_required, updated_by)
VALUES ('wa_default', 'ws_aven_default', 'manual', 1000.00, true, true, 'system')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'UTILITY',
  language TEXT NOT NULL DEFAULT 'en',
  body_template TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'Approved',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  company_id TEXT NOT NULL DEFAULT 'primary',
  lead_id TEXT,
  client_id TEXT,
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'manual',
  template_id TEXT,
  message_text TEXT NOT NULL,
  wa_link TEXT DEFAULT '',
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'Link Prepared',
  cost_estimate_inr NUMERIC(8,2) NOT NULL DEFAULT 0.00,
  approved_by TEXT,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO schema_migrations (version, description)
VALUES ('020_v3_crm_and_marketing', 'V3 aCRM Leads/Pipeline/Site Visits/Customer 360 & Unified WhatsApp Marketing Controls')
ON CONFLICT (version) DO NOTHING;
