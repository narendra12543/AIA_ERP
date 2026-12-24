import { query } from "./db";

let v32SchemaPromise: Promise<void> | null = null;

/**
 * Ensures Migration 031 additive HR, Delegation, Attendance, Payroll, Recruitment, Offboarding
 * and DLP metadata columns/tables exist cleanly in dev/isolated/pre-migrated databases.
 * In production, runtime DDL is skipped once Migration 031 is registered unless ALLOW_RUNTIME_SCHEMA_INIT='true'.
 */
export async function ensureV32EnterpriseSchema(): Promise<void> {
  if (v32SchemaPromise) return v32SchemaPromise;
  v32SchemaPromise = (async () => {
    const isProd = process.env.NODE_ENV === "production";
    const allowRuntimeDdl = process.env.ALLOW_RUNTIME_SCHEMA_INIT === "true";

    const migRes = await query(
      `SELECT 1 FROM schema_migrations WHERE version = '031' LIMIT 1`,
      []
    ).catch(() => null);
    if (migRes && migRes.rows.length > 0 && (isProd ? !allowRuntimeDdl : true)) {
      return;
    }

    if (isProd && !allowRuntimeDdl) {
      const tblRes = await query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='delegated_authorities' LIMIT 1`,
        []
      ).catch(() => null);
      if (tblRes && tblRes.rows.length > 0) return;
    }

    const ddlStatements = [
      `ALTER TABLE employee_profiles ALTER COLUMN user_id DROP NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_emp_profiles_user_id ON employee_profiles (user_id) WHERE user_id IS NOT NULL`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS has_erp_login BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS erp_access_status VARCHAR(40) NOT NULL DEFAULT 'Not Required'`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS employment_type VARCHAR(40) NOT NULL DEFAULT 'Permanent'`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS work_email VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS personal_email VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS dob DATE`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS gender VARCHAR(30) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS emergency_contact_name VARCHAR(160) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS emergency_contact_phone VARCHAR(60) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS emergency_contact_relation VARCHAR(80) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS pan_masked VARCHAR(30) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS aadhaar_last4 VARCHAR(10) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS uan_no VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS esic_no VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS probation_end_date DATE`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS confirmation_date DATE`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS exit_date DATE`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS exit_reason TEXT DEFAULT ''`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS notice_period_days INTEGER NOT NULL DEFAULT 30`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS reporting_manager_employee_id VARCHAR(100)`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS acting_manager_user_id VARCHAR(100)`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS hr_documents_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS payroll_bank_json_enc TEXT`,
      `ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS proposed_role_id VARCHAR(100)`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_department_id VARCHAR(80)`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS acting_manager_user_id VARCHAR(100)`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS acting_from DATE`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS acting_until DATE`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS acting_reason TEXT DEFAULT ''`,
      `CREATE TABLE IF NOT EXISTS delegated_authorities (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        delegator_user_id VARCHAR(100) NOT NULL,
        delegator_name VARCHAR(200) NOT NULL DEFAULT '',
        delegate_user_id VARCHAR(100) NOT NULL,
        delegate_name VARCHAR(200) NOT NULL DEFAULT '',
        permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        approval_kinds_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        department_id VARCHAR(100),
        max_monetary_limit NUMERIC(15,2),
        effective_from TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMPTZ NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'Active',
        reason TEXT NOT NULL DEFAULT '',
        revoked_by VARCHAR(100),
        revoked_at TIMESTAMPTZ,
        created_by VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_delegated_auth_delegate ON delegated_authorities (delegate_user_id, status, expires_at)`,
      `CREATE INDEX IF NOT EXISTS idx_delegated_auth_delegator ON delegated_authorities (delegator_user_id, status)`,
      `CREATE TABLE IF NOT EXISTS access_requests (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        request_type VARCHAR(50) NOT NULL DEFAULT 'temporary_access',
        requester_user_id VARCHAR(100) NOT NULL,
        requester_name VARCHAR(200) NOT NULL DEFAULT '',
        target_employee_id VARCHAR(100),
        target_user_id VARCHAR(100),
        proposed_role_id VARCHAR(100),
        requested_permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        requested_scopes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        department_id VARCHAR(100),
        duration_days INTEGER DEFAULT 7,
        expires_at TIMESTAMPTZ,
        justification TEXT NOT NULL DEFAULT '',
        manager_recommendation VARCHAR(30) DEFAULT 'Pending',
        manager_recommended_by VARCHAR(100),
        manager_note TEXT DEFAULT '',
        status VARCHAR(30) NOT NULL DEFAULT 'Pending',
        decided_by_user_id VARCHAR(100),
        decided_by_name VARCHAR(200),
        decided_at TIMESTAMPTZ,
        decision_note TEXT DEFAULT '',
        central_approval_id VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_access_req_status ON access_requests (status, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_access_req_target ON access_requests (target_user_id, status, expires_at)`,
      `CREATE TABLE IF NOT EXISTS company_holidays (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        holiday_date DATE NOT NULL,
        name VARCHAR(160) NOT NULL,
        holiday_type VARCHAR(40) NOT NULL DEFAULT 'Public Holiday',
        is_optional BOOLEAN NOT NULL DEFAULT false,
        created_by VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (company_id, holiday_date, name)
      )`,
      `CREATE TABLE IF NOT EXISTS attendance_records (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        employee_profile_id VARCHAR(100) NOT NULL,
        user_id VARCHAR(100),
        work_date DATE NOT NULL,
        check_in_at TIMESTAMPTZ,
        check_out_at TIMESTAMPTZ,
        work_mode VARCHAR(30) NOT NULL DEFAULT 'Office',
        status VARCHAR(30) NOT NULL DEFAULT 'Present',
        hours_worked NUMERIC(5,2) NOT NULL DEFAULT 0,
        remarks TEXT DEFAULT '',
        source VARCHAR(30) NOT NULL DEFAULT 'Self',
        approved_by VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (employee_profile_id, work_date)
      )`,
      `CREATE TABLE IF NOT EXISTS attendance_regularizations (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        attendance_id VARCHAR(100),
        employee_profile_id VARCHAR(100) NOT NULL,
        user_id VARCHAR(100),
        work_date DATE NOT NULL,
        requested_check_in TIMESTAMPTZ,
        requested_check_out TIMESTAMPTZ,
        requested_mode VARCHAR(30) NOT NULL DEFAULT 'Office',
        requested_status VARCHAR(30) NOT NULL DEFAULT 'Present',
        reason TEXT NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'Pending',
        reviewed_by VARCHAR(120),
        reviewed_at TIMESTAMPTZ,
        review_note TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS employee_leave_balances (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        employee_profile_id VARCHAR(100) NOT NULL,
        user_id VARCHAR(100),
        year INTEGER NOT NULL,
        leave_type VARCHAR(40) NOT NULL,
        allocated_days NUMERIC(6,2) NOT NULL DEFAULT 0,
        used_days NUMERIC(6,2) NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (employee_profile_id, year, leave_type)
      )`,
      `CREATE TABLE IF NOT EXISTS salary_structures (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        employee_profile_id VARCHAR(100) NOT NULL,
        effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
        basic_pay NUMERIC(14,2) NOT NULL DEFAULT 0,
        hra NUMERIC(14,2) NOT NULL DEFAULT 0,
        conveyance NUMERIC(14,2) NOT NULL DEFAULT 0,
        special_allowance NUMERIC(14,2) NOT NULL DEFAULT 0,
        other_earnings NUMERIC(14,2) NOT NULL DEFAULT 0,
        pf_rate_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
        esic_rate_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
        pt_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        tds_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        statutory_validated_by_ca BOOLEAN NOT NULL DEFAULT false,
        ca_validation_note TEXT DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_by VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS payroll_runs (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        run_no VARCHAR(60) NOT NULL UNIQUE,
        pay_month VARCHAR(7) NOT NULL,
        fy_code VARCHAR(16) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'Draft',
        total_gross NUMERIC(15,2) NOT NULL DEFAULT 0,
        total_deductions NUMERIC(15,2) NOT NULL DEFAULT 0,
        total_net NUMERIC(15,2) NOT NULL DEFAULT 0,
        prepared_by VARCHAR(120),
        prepared_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        verified_by VARCHAR(120),
        verified_at TIMESTAMPTZ,
        approved_by VARCHAR(120),
        approved_at TIMESTAMPTZ,
        payment_ref VARCHAR(120) DEFAULT '',
        paid_account_id VARCHAR(100),
        paid_at TIMESTAMPTZ,
        journal_id VARCHAR(100),
        notes TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS payroll_entries (
        id VARCHAR(100) PRIMARY KEY,
        payroll_run_id VARCHAR(100) NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        pay_month VARCHAR(7) NOT NULL DEFAULT '',
        employee_profile_id VARCHAR(100) NOT NULL,
        user_id VARCHAR(100),
        employee_name VARCHAR(255) NOT NULL,
        working_days NUMERIC(6,2) NOT NULL DEFAULT 30,
        payable_days NUMERIC(6,2) NOT NULL DEFAULT 30,
        lop_days NUMERIC(6,2) NOT NULL DEFAULT 0,
        gross_earnings NUMERIC(14,2) NOT NULL DEFAULT 0,
        advance_deduction NUMERIC(14,2) NOT NULL DEFAULT 0,
        statutory_deductions NUMERIC(14,2) NOT NULL DEFAULT 0,
        other_deductions NUMERIC(14,2) NOT NULL DEFAULT 0,
        net_payable NUMERIC(14,2) NOT NULL DEFAULT 0,
        earnings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        deductions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        payment_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
        payment_ref VARCHAR(120) DEFAULT '',
        paid_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (payroll_run_id, employee_profile_id)
      )`,
      `CREATE TABLE IF NOT EXISTS recruitment_candidates (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        candidate_no VARCHAR(60) NOT NULL UNIQUE,
        full_name VARCHAR(220) NOT NULL,
        email VARCHAR(255) DEFAULT '',
        phone VARCHAR(60) DEFAULT '',
        department_id VARCHAR(80),
        designation_id VARCHAR(80),
        stage VARCHAR(40) NOT NULL DEFAULT 'Candidate',
        interview_notes TEXT DEFAULT '',
        offer_salary NUMERIC(14,2) DEFAULT 0,
        expected_joining_date DATE,
        employee_profile_id VARCHAR(100),
        status VARCHAR(30) NOT NULL DEFAULT 'Active',
        created_by VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS employee_offboardings (
        id VARCHAR(100) PRIMARY KEY,
        company_id VARCHAR(100) NOT NULL DEFAULT 'primary',
        employee_profile_id VARCHAR(100) NOT NULL,
        user_id VARCHAR(100),
        resignation_date DATE,
        last_working_date DATE NOT NULL,
        exit_reason TEXT DEFAULT '',
        checklist_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        pending_advances_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        pending_reimbursements_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        unreturned_assets_count INTEGER NOT NULL DEFAULT 0,
        final_settlement_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        final_settlement_ref VARCHAR(120) DEFAULT '',
        status VARCHAR(30) NOT NULL DEFAULT 'In Progress',
        handover_to_user_id VARCHAR(100),
        initiated_by VARCHAR(120),
        approved_by VARCHAR(120),
        approved_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `ALTER TABLE connect_files ADD COLUMN IF NOT EXISTS data_classification VARCHAR(30) NOT NULL DEFAULT 'Internal'`,
      `ALTER TABLE enterprise_share_links ADD COLUMN IF NOT EXISTS watermark_enabled BOOLEAN NOT NULL DEFAULT true`,
      `ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS pay_month VARCHAR(7) NOT NULL DEFAULT ''`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_entries_emp_month_active ON payroll_entries (company_id, employee_profile_id, pay_month) WHERE payment_status <> 'Cancelled' AND pay_month <> ''`,
      `CREATE TABLE IF NOT EXISTS mail_temp_attachments (
        id VARCHAR(120) PRIMARY KEY,
        owner_user_id VARCHAR(100) NOT NULL,
        mailbox_id VARCHAR(100),
        original_filename VARCHAR(255) NOT NULL,
        safe_filename VARCHAR(255) NOT NULL,
        mime_type VARCHAR(140) NOT NULL,
        file_ext VARCHAR(20) NOT NULL,
        size_bytes BIGINT NOT NULL,
        sha256_hash VARCHAR(128) DEFAULT '',
        storage_provider VARCHAR(40) NOT NULL,
        storage_key VARCHAR(400) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'PendingUpload',
        draft_ref_count INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '24 hours'),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mail_tmp_att_owner ON mail_temp_attachments (owner_user_id, status, expires_at)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created ON audit_logs (user_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_erp_tasks_assigned_created ON erp_tasks (assigned_to_user_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_expense_claims_user_date ON expense_claims (user_id, expense_date DESC, created_at DESC)`,
    ];

    for (const stmt of ddlStatements) {
      await query(stmt, []).catch((e) => {
        if (process.env.NODE_ENV !== "production") {
          console.warn("[db-v32] DDL notice:", e?.message || e);
        }
      });
    }
  })().catch((err) => {
    v32SchemaPromise = null;
    console.error("[db-v32] ensureV32EnterpriseSchema failed:", err?.message || err);
  });

  return v32SchemaPromise;
}
