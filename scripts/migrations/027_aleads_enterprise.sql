-- ==============================================================================
-- AVEN360 ERP — Migration 027: aLeads Industrial Business Intelligence & Marketing
-- 100% additive, isolated, idempotent, zero changes to existing financial/PDF tables.
-- Supports strict AVEN vs EVORA brand separation, canonical branches, multi-contact
-- departments, durable search jobs, provider budgets, suppression & Excel provenance.
-- ==============================================================================

BEGIN;

-- 1. Canonical Business Entities (Shared identity prevents blind duplicate companies)
CREATE TABLE IF NOT EXISTS aleads_companies (
  id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  legal_name TEXT DEFAULT '',
  company_domain TEXT DEFAULT '',
  industry TEXT DEFAULT '',
  business_category TEXT DEFAULT '',
  official_website TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_companies_norm ON aleads_companies(normalized_name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_aleads_companies_name_domain
  ON aleads_companies(normalized_name, company_domain)
  WHERE company_domain <> '';

-- 2. Plants / Branches (Separate manufacturing units remain distinct leads cleanly)
CREATE TABLE IF NOT EXISTS aleads_branches (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES aleads_companies(id) ON DELETE RESTRICT,
  branch_name TEXT DEFAULT 'Main Plant / Office',
  branch_key TEXT NOT NULL UNIQUE,
  full_address TEXT DEFAULT '',
  industrial_area TEXT DEFAULT '',
  city TEXT DEFAULT '',
  district TEXT DEFAULT '',
  state TEXT DEFAULT '',
  pincode VARCHAR(20) DEFAULT '',
  country TEXT NOT NULL DEFAULT 'India',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  osm_id TEXT DEFAULT '',
  google_place_id TEXT DEFAULT '',
  google_maps_uri TEXT DEFAULT '',
  google_business_status TEXT DEFAULT '',
  -- Restricted Google Places fields isolated with TTL; never included in XLSX/CSV exports
  google_restricted_meta JSONB DEFAULT '{}'::jsonb,
  google_cache_expires_at TIMESTAMPTZ,
  data_confidence INT NOT NULL DEFAULT 30,
  manual_verified_at TIMESTAMPTZ,
  manual_verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_branches_company ON aleads_branches(company_id);
CREATE INDEX IF NOT EXISTS idx_aleads_branches_loc ON aleads_branches(industrial_area, city, state);
CREATE UNIQUE INDEX IF NOT EXISTS idx_aleads_branches_osm_id ON aleads_branches(osm_id) WHERE osm_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_aleads_branches_google_place_id ON aleads_branches(google_place_id) WHERE google_place_id <> '';

-- 3. Brand-Isolated Leads (AVEN vs EVORA strictly separated; EVORA never touches ERP Finance/Quotes)
CREATE TABLE IF NOT EXISTS aleads_leads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  branch_id TEXT NOT NULL REFERENCES aleads_branches(id) ON DELETE RESTRICT,
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  lead_stage VARCHAR(40) NOT NULL DEFAULT 'New',
  sales_potential_score INT NOT NULL DEFAULT 0,
  sales_potential_reason TEXT DEFAULT '',
  product_interest TEXT DEFAULT '',
  assigned_to_user_id TEXT,
  assigned_to_email TEXT DEFAULT '',
  assigned_to_name TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  converted_client_id TEXT,
  converted_crm_lead_id TEXT,
  last_contact_at TIMESTAMPTZ,
  next_followup_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (branch_id, brand)
);

CREATE INDEX IF NOT EXISTS idx_aleads_leads_brand_stage ON aleads_leads(brand, lead_stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_aleads_leads_assigned ON aleads_leads(assigned_to_user_id, next_followup_at);

-- 4. Multi-Department Business Contacts
CREATE TABLE IF NOT EXISTS aleads_contacts (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES aleads_branches(id) ON DELETE RESTRICT,
  contact_type VARCHAR(24) NOT NULL CHECK (contact_type IN ('phone', 'email', 'website_contact')),
  department VARCHAR(60) NOT NULL DEFAULT 'General Office',
  contact_person TEXT DEFAULT '',
  contact_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  whatsapp_capable BOOLEAN,
  verification_status VARCHAR(40) NOT NULL DEFAULT 'Listed by Source',
  source_name TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  source_timestamp TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_checked_at TIMESTAMPTZ,
  marketing_eligible BOOLEAN NOT NULL DEFAULT false,
  consent_basis TEXT DEFAULT 'Publicly Listed (Not Consented)',
  whatsapp_consent VARCHAR(32) NOT NULL DEFAULT 'unknown',
  email_consent VARCHAR(32) NOT NULL DEFAULT 'unknown',
  consent_verified_at TIMESTAMPTZ,
  consent_verified_by TEXT DEFAULT '',
  suppressed BOOLEAN NOT NULL DEFAULT false,
  is_manual_override BOOLEAN NOT NULL DEFAULT false,
  is_restricted_source BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (branch_id, contact_type, normalized_value)
);

ALTER TABLE aleads_contacts ALTER COLUMN marketing_eligible SET DEFAULT false;
ALTER TABLE aleads_contacts ADD COLUMN IF NOT EXISTS whatsapp_consent VARCHAR(32) NOT NULL DEFAULT 'unknown';
ALTER TABLE aleads_contacts ADD COLUMN IF NOT EXISTS email_consent VARCHAR(32) NOT NULL DEFAULT 'unknown';
ALTER TABLE aleads_contacts ADD COLUMN IF NOT EXISTS consent_verified_at TIMESTAMPTZ;
ALTER TABLE aleads_contacts ADD COLUMN IF NOT EXISTS consent_verified_by TEXT DEFAULT '';
UPDATE aleads_contacts
SET marketing_eligible = false,
    consent_basis = 'Publicly Listed (Not Consented)'
WHERE is_manual_override = false
  AND marketing_eligible = true
  AND consent_verified_at IS NULL
  AND COALESCE(consent_basis, '') ILIKE '%Listed Publicly%';

CREATE INDEX IF NOT EXISTS idx_aleads_contacts_branch ON aleads_contacts(branch_id, contact_type, verification_status);
CREATE INDEX IF NOT EXISTS idx_aleads_contacts_norm ON aleads_contacts(contact_type, normalized_value);

-- 5. Persistent Suppression / Opt-Out List (Survives re-discovery & re-imports)
CREATE TABLE IF NOT EXISTS aleads_suppression (
  id TEXT PRIMARY KEY,
  brand VARCHAR(16) NOT NULL DEFAULT 'ALL',
  channel VARCHAR(20) NOT NULL DEFAULT 'all',
  normalized_value TEXT NOT NULL,
  reason TEXT DEFAULT '',
  source TEXT DEFAULT 'manual',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (brand, channel, normalized_value)
);

-- 6. Source Evidence & Provenance Trail
CREATE TABLE IF NOT EXISTS aleads_source_evidence (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES aleads_branches(id) ON DELETE CASCADE,
  contact_id TEXT,
  provider_key VARCHAR(40) NOT NULL,
  external_id TEXT DEFAULT '',
  evidence_url TEXT DEFAULT '',
  raw_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  license_note TEXT DEFAULT '',
  can_persist BOOLEAN NOT NULL DEFAULT true,
  can_export BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_evidence_branch ON aleads_source_evidence(branch_id, provider_key, fetched_at DESC);

-- 7. Duplicate Candidates Queue (Prevent unsafe auto-merges on company name alone)
CREATE TABLE IF NOT EXISTS aleads_duplicate_candidates (
  id TEXT PRIMARY KEY,
  primary_branch_id TEXT NOT NULL REFERENCES aleads_branches(id) ON DELETE CASCADE,
  duplicate_branch_id TEXT NOT NULL REFERENCES aleads_branches(id) ON DELETE CASCADE,
  match_reason TEXT NOT NULL,
  confidence INT NOT NULL DEFAULT 50,
  status VARCHAR(24) NOT NULL DEFAULT 'Pending',
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (primary_branch_id, duplicate_branch_id)
);

-- 8. Durable Bounded Search Jobs & Sub-tasks
CREATE TABLE IF NOT EXISTS aleads_search_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  idempotency_key TEXT UNIQUE,
  brand_scope VARCHAR(16) NOT NULL CHECK (brand_scope IN ('AVEN', 'EVORA', 'BOTH')),
  locations JSONB NOT NULL DEFAULT '[]'::jsonb,
  keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  business_type TEXT DEFAULT '',
  radius_km INT NOT NULL DEFAULT 15,
  providers_requested JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(40) NOT NULL DEFAULT 'Queued',
  progress_pct INT NOT NULL DEFAULT 0,
  checkpoint JSONB NOT NULL DEFAULT '{}'::jsonb,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_estimated_cost_inr NUMERIC(10,2) NOT NULL DEFAULT 0,
  cancelled_at TIMESTAMPTZ,
  created_by_user_id TEXT,
  created_by_email TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_aleads_jobs_status ON aleads_search_jobs(status, created_at DESC);

CREATE TABLE IF NOT EXISTS aleads_search_tasks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES aleads_search_jobs(id) ON DELETE CASCADE,
  provider_key VARCHAR(40) NOT NULL,
  location_query TEXT NOT NULL,
  keyword_query TEXT DEFAULT '',
  page_token TEXT DEFAULT '',
  attempt_count INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  next_run_after TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  result_count INT NOT NULL DEFAULT 0,
  error_message TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_tasks_job_status ON aleads_search_tasks(job_id, status, next_run_after);

-- 9. Provider Configuration, Hard Budget Caps & Usage Tracking (Free-first; paid fail-closed)
CREATE TABLE IF NOT EXISTS aleads_provider_configs (
  provider_key VARCHAR(40) PRIMARY KEY,
  display_name TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  is_paid_provider BOOLEAN NOT NULL DEFAULT false,
  billing_approved BOOLEAN NOT NULL DEFAULT false,
  kill_switch_active BOOLEAN NOT NULL DEFAULT false,
  monthly_budget_units INT NOT NULL DEFAULT 0,
  monthly_used_units INT NOT NULL DEFAULT 0,
  usage_period VARCHAR(16) NOT NULL DEFAULT TO_CHAR(CURRENT_DATE, 'YYYY-MM'),
  last_test_status VARCHAR(32) DEFAULT 'untested',
  last_test_at TIMESTAMPTZ,
  last_test_message TEXT DEFAULT '',
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO aleads_provider_configs (provider_key, display_name, is_enabled, is_paid_provider, billing_approved, monthly_budget_units, last_test_status, last_test_message)
VALUES
  ('osm_overpass', 'OpenStreetMap & Overpass Industrial Discovery', true, false, false, 100000, 'ready', 'Free ODbL public API ready (respectful rate limit).'),
  ('erp_directory', 'Existing AVEN360 ERP Clients & CRM Matches', true, false, false, 100000, 'ready', 'Free internal database lookup (RBAC-filtered).'),
  ('website_enrichment', 'Permitted Official Website Contact Reader', true, false, false, 50000, 'ready', 'SSRF-guarded public contact reader active.'),
  ('industrial_sources', 'Permitted Industrial & Tender Directories (MIDC/MPCB/eProcure)', true, false, false, 50000, 'ready', 'Evaluates public feeds & curated directory import links.'),
  ('google_places', 'Google Places API (New) — Maps Discovery', false, true, false, 0, 'not_configured', 'Disabled by default. Requires Admin billing approval & GOOGLE_PLACES_API_KEY.')
ON CONFLICT (provider_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS aleads_provider_usage (
  id TEXT PRIMARY KEY,
  provider_key VARCHAR(40) NOT NULL,
  job_id TEXT,
  action_type TEXT NOT NULL,
  units_consumed INT NOT NULL DEFAULT 1,
  estimated_cost_inr NUMERIC(10,4) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'recorded',
  actor_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 10. Brand-Isolated Templates (No fabricated EVORA emails/credentials)
CREATE TABLE IF NOT EXISTS aleads_templates (
  id TEXT PRIMARY KEY,
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Introduction',
  language VARCHAR(12) NOT NULL DEFAULT 'en',
  subject TEXT DEFAULT '',
  body TEXT NOT NULL,
  brochure_url TEXT DEFAULT '',
  sender_identity TEXT DEFAULT '',
  logo_url TEXT DEFAULT '',
  website_url TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (brand, name, channel)
);

INSERT INTO aleads_templates (id, brand, channel, name, category, language, subject, body, brochure_url, website_url, created_by)
VALUES
  (
    'atpl_aven_wa_intro',
    'AVEN',
    'whatsapp',
    'AVEN Industrial Entrance & Gate Solutions Intro',
    'Introduction',
    'en',
    '',
    'Hello {{company_name}} ({{branch_name}}) team, greetings from AVEN Industrial Automation! We specialize in motorized industrial sliding/swing gates, high-speed doors, rolling shutters, dock levelers, and boom barriers tailored for industrial plants in {{location}}. Let us know if you have any upcoming entrance automation requirements. Website: {{website}}',
    '',
    'https://avenautomation.in',
    'system'
  ),
  (
    'atpl_aven_email_intro',
    'AVEN',
    'email',
    'AVEN Entrance Automation Capability Introduction',
    'Introduction',
    'en',
    'Industrial Gate, Door & Entrance Automation Solutions for {{company_name}}',
    E'Dear {{department}} Team at {{company_name}},\n\nWe noticed your facility in {{location}} ({{industry}}). AVEN Industrial Automation designs, manufactures, and services industrial motorized gates, rolling shutters, rapid doors, and boom barriers across Maharashtra and India.\n\nIf your team is planning new bay doors, gate automation, or perimeter access upgrades, we would be glad to share technical specifications and past industrial case studies.\n\nBest regards,\n{{assigned_employee}}\nAVEN Industrial Automation',
    '',
    'https://avenautomation.in',
    'system'
  ),
  (
    'atpl_evora_wa_intro',
    'EVORA',
    'whatsapp',
    'EVORA Industrial Racking & Material Handling Intro',
    'Introduction',
    'en',
    '',
    'Hello {{company_name}} ({{branch_name}}) team, greetings from EVORA Industrial Solutions! We engineer heavy-duty industrial pallet racking, warehouse storage racks, gravity/powered conveyors, and material handling systems for facilities in {{location}}. Website: https://www.evorasolutions.in/ — happy to share layout proposals for any warehouse or floor expansion.',
    '',
    'https://www.evorasolutions.in/',
    'system'
  ),
  (
    'atpl_evora_email_intro',
    'EVORA',
    'email',
    'EVORA Warehouse Racking & Conveyor Systems Proposal',
    'Introduction',
    'en',
    'Warehouse Racking & Conveyor Systems for {{company_name}}',
    E'Dear {{department}} Team at {{company_name}},\n\nEVORA Industrial Solutions supports manufacturing and warehousing units in {{location}} with engineered heavy-duty pallet racking, multi-tier shelving, belt/roller conveyors, and intralogistics systems.\n\nWebsite: https://www.evorasolutions.in/\n\nPlease let us know if your facility is evaluating storage capacity expansion or material handling upgrades.\n\nRegards,\n{{assigned_employee}}\nEVORA Industrial Solutions',
    '',
    'https://www.evorasolutions.in/',
    'system'
  )
ON CONFLICT (id) DO UPDATE SET
  website_url = EXCLUDED.website_url,
  body = EXCLUDED.body
WHERE aleads_templates.created_by = 'system'
  AND (COALESCE(aleads_templates.website_url, '') = '' OR aleads_templates.body LIKE '%\\n%');

-- 11. Campaigns & Recipients (Brand-separated, honest statuses, duplicate-safe)
CREATE TABLE IF NOT EXISTS aleads_campaigns (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_aven_default',
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  name TEXT NOT NULL,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  template_id TEXT REFERENCES aleads_templates(id) ON DELETE SET NULL,
  sender_identity TEXT DEFAULT '',
  brochure_url TEXT DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Prepared',
  recipient_count INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  skipped_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  created_by_user_id TEXT,
  created_by_email TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS aleads_campaign_recipients (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES aleads_campaigns(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES aleads_leads(id) ON DELETE RESTRICT,
  contact_id TEXT,
  recipient_value TEXT NOT NULL,
  normalized_recipient TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL,
  rendered_subject TEXT DEFAULT '',
  rendered_body TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Prepared',
  status_note TEXT DEFAULT '',
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE aleads_campaign_recipients ADD COLUMN IF NOT EXISTS normalized_recipient TEXT NOT NULL DEFAULT '';
ALTER TABLE aleads_campaign_recipients DROP CONSTRAINT IF EXISTS aleads_campaign_recipients_campaign_id_lead_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_aleads_cr_unique_contact
  ON aleads_campaign_recipients(campaign_id, contact_id) WHERE contact_id IS NOT NULL AND contact_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_aleads_cr_unique_norm_recipient
  ON aleads_campaign_recipients(campaign_id, normalized_recipient) WHERE normalized_recipient <> '';

-- 12. Activities & Scheduled Follow-ups
CREATE TABLE IF NOT EXISTS aleads_activities (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES aleads_leads(id) ON DELETE CASCADE,
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  activity_type VARCHAR(40) NOT NULL,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id TEXT,
  actor_name TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_activities_lead ON aleads_activities(lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS aleads_followups (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES aleads_leads(id) ON DELETE CASCADE,
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  due_at TIMESTAMPTZ NOT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'Medium',
  notes TEXT DEFAULT '',
  assigned_to_user_id TEXT,
  assigned_to_email TEXT DEFAULT '',
  status VARCHAR(24) NOT NULL DEFAULT 'Pending',
  response_status TEXT DEFAULT '',
  reminder_notified BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_aleads_followups_due ON aleads_followups(status, due_at);

-- 13. Industrial Opportunities (Tenders, Expansions, Warehouse Projects)
CREATE TABLE IF NOT EXISTS aleads_opportunities (
  id TEXT PRIMARY KEY,
  brand VARCHAR(16) NOT NULL DEFAULT 'AVEN' CHECK (brand IN ('AVEN', 'EVORA', 'BOTH')),
  opportunity_type VARCHAR(50) NOT NULL DEFAULT 'Industrial Project',
  title TEXT NOT NULL,
  authority_or_company TEXT NOT NULL,
  location TEXT DEFAULT '',
  publication_date DATE,
  closing_date DATE,
  source_url TEXT DEFAULT '',
  product_category TEXT DEFAULT '',
  evidence TEXT DEFAULT '',
  assigned_to_user_id TEXT,
  review_status VARCHAR(32) NOT NULL DEFAULT 'New',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 14. Authorized XLSX/CSV Import Batches (Idempotent + Rollback Metadata)
CREATE TABLE IF NOT EXISTS aleads_import_batches (
  id TEXT PRIMARY KEY,
  brand VARCHAR(16) NOT NULL CHECK (brand IN ('AVEN', 'EVORA')),
  source_name TEXT NOT NULL,
  authorization_confirmed BOOLEAN NOT NULL DEFAULT false,
  file_name TEXT NOT NULL,
  row_count INT NOT NULL DEFAULT 0,
  imported_count INT NOT NULL DEFAULT 0,
  duplicate_count INT NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'Completed',
  imported_lead_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  rolled_back_at TIMESTAMPTZ,
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO schema_migrations (version, description)
VALUES ('027_aleads_enterprise', 'aLeads Industrial Business Intelligence & Marketing Engine (AVEN & EVORA isolated)')
ON CONFLICT (version) DO NOTHING;

COMMIT;
