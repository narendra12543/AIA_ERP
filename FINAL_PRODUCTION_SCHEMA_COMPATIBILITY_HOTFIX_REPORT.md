# AVEN Master ERP — Final Production Schema Compatibility Hotfix Report

**Project:** AVEN Master ERP (`D:\Project\AIA_ERP`)
**Production URL:** `https://erp.avenautomation.in`
**Base Commit:** `38b0fdc`
**Date:** `2026-11-30`

---

## 1. Verified Neon Production Schema (Read-Only `information_schema.columns`)

Read-only inspection of the live Neon PostgreSQL `public` schema confirmed the exact tables and columns:

- **`company_info`**: `id` (`character varying!`, primary row `id = 'primary'`), `name`, `gstin`, `pan`, `data` (`jsonb!`), `updated_at`
- **`email_templates`**: `id`, `name`, `category`, `subject` (`text!`), `body_html` (`text!`), `is_system` (`boolean!`), `updated_at` *(no `subject_template`, no `is_default`, no `created_by`)*
- **`email_history`**: `id`, `user_id`, `from_email`, `to_emails`, `cc_emails`, `subject`, `body_html`, `attachments`, `quote_ref`, `status`, `provider`, `message_id`, `error_message`, `sent_at`, `mailbox_id`, `folder_id`, `client_id` *(no `quotation_no`, no `document_type`, no `bcc_emails`, no `provider_message_id`, no `sent_by`)*
- **`employee_profiles`**: `id`, `user_id`, `employee_id`, `full_name`, `email`, `mobile`, `designation`, `department`, `role`, `joining_date`, `employment_status`, `work_location`, `reporting_manager`, `reimbursement_details_enc`, `created_by`, `created_at`, `updated_at` *(no `employees` table exists)*

---

## 2. Exact Root Causes & Implemented Compatibility Fixes

### A. Email Templates & Email History (`app/api/mail/route.ts`)
- **Root Cause:** `ensureDefaultTemplatesSeeded()` and `GET /api/mail` hardcoded `subject_template`, `is_default`, `created_by` on `email_templates` and `quotation_no`, `document_type`, `bcc_emails`, `provider_message_id`, `sent_by` on `email_history`, causing PostgreSQL missing-column errors (`42703`) in production and returning empty `history: []` / `templates: []`.
- **Fix:** Added `getTableColumns(tableName)` (process-cached `information_schema.columns` lookup, matching `getEmailDraftsColumns()`):
  - `ensureDefaultTemplatesSeeded()` dynamically targets `subject_template` or `subject`, `is_default` or `is_system`, and optional `created_by`, seeding idempotently via `ON CONFLICT (id) DO NOTHING` only when `COUNT(*) === 0`.
  - `GET /api/mail` dynamically aliases `quote_ref AS quotation_no`, `message_id AS provider_message_id`, `user_id AS sent_by`, `'General'::text AS document_type`, `NULL::text AS bcc_emails`, `subject AS subject_template`, and `is_system AS is_default` when legacy/alternate column names are present, preserving the exact frontend response contract and enforcing non-Admin `user_id`/`sent_by` isolation (`auth.user.userId`).

### B. Employee Signature Metadata (`app/api/mail/signatures/route.ts`)
- **Root Cause:** `GET /api/mail/signatures` joined `LEFT JOIN employees e ON e.user_id = u.id` against a non-existent `employees` table.
- **Fix:** Updated the query to join `employee_profiles ep ON (ep.user_id = u.id OR LOWER(ep.email) = LOWER(u.email))` and return `name`, `email`, `role`, `employee_id`, `designation`, `department`, and `mobile` while preserving all existing signature and RBAC behavior.

### C. Expense PDF Dynamic Company Profile (`app/api/expenses/export-pdf/route.ts`)
- **Root Cause:** `POST /api/expenses/export-pdf` queried `SELECT data FROM company_info WHERE id = 1 LIMIT 1` (integer `1` against `VARCHAR(50)` `'primary'`) and fell back silently to `initialCompany`.
- **Fix:** Updated to `SELECT data FROM company_info WHERE id = 'primary' LIMIT 1` (matching `app/api/company/route.ts`) and returns explicit HTTP `503` (`COMPANY_PROFILE_UNAVAILABLE`) if the primary company record is unavailable rather than silently substituting default company details.

### D. PostgreSQL SSL Warning (`lib/db.ts` — Unchanged)
- Per explicit instruction, `lib/db.ts`, `DATABASE_URL`, and Vercel environment variables were left **completely unchanged**. The `pg` / `pg-connection-string` `SECURITY WARNING` on `stderr` is a harmless driver deprecation warning; TLS encryption, certificate verification, and hostname verification (`ssl: { rejectUnauthorized: true }`) remain active and working.

---

## 3. Exact Modified Files

```text
 M app/api/expenses/export-pdf/route.ts
 M app/api/mail/route.ts
 M app/api/mail/signatures/route.ts
```

Zero database migrations, zero environment variable changes, zero production data writes, and zero modifications to any protected document file.

---

## 4. Verification Results

- **Exact Neon-Schema Reproduction (`verify-production-schema-hotfix.mjs`):**
  - `NEON_SCHEMA_MAIL_TEMPLATES_AND_HISTORY_OK=true` (`14` seeded templates, idempotent on repeat call, `2` history rows with `quote_ref -> quotation_no`)
  - `EMAIL_HISTORY_RBAC_ISOLATION_OK=true` (non-Admin sees only own `user_id` history)
  - `EMPLOYEE_SIGNATURE_METADATA_OK=true` (`employee_id: "AIA-EMP-001"`, `designation: "Director"`, `department: "Management"`, `mobile: "+91 8766918892"`)
  - `EXPENSE_PDF_DYNAMIC_COMPANY_PROFILE_OK=true` (PDF contains saved `company_info` `'primary'` GSTIN/PAN/phone)
  - `ZERO_POSTGRESQL_QUERY_ERRORS_OK=true`
- **All 15 Regression & Feature Suites:** **15/15 PASS**
  - Batch A: `verify-lifetime-financial-year.mjs`, `verify-monthly-expense-reports.mjs`, `verify-loading-state-integrity.mjs`, `verify-mail-premium-refinements.mjs`, `verify-ai-polish-functional.mjs`, `verify-system-generated-document-footers.mjs` — **6/6 PASS**
  - Batch B: `verify-mail-compose-scroll-and-drafts.mjs`, `verify-mail-consolidation-final.mjs`, `verify-erp-performance-and-stability.mjs`, `verify-global-refresh.mjs` — **4/4 PASS**
  - Batch C: `verify-oauth-callback-fix.mjs`, `verify-po-pdf-guard.mjs`, `verify-visual-docs.mjs`, `verify-login-ui.mjs`, `verify-search-visibility.mjs` — **5/5 PASS**
- **Protected Document Verification (`npm run verify:protected`):** `11/11` PASS (unchanged baseline hashes)
- **TypeScript (`npx tsc --noEmit`):** PASS (exit `0`)
- **Production Build (`npm run build`):** PASS (`prebuild` + `next build`, exit `0`)

---

## 5. Manual Git Bash Staging, Commit & Push Commands

```bash
cd /d/Project/AIA_ERP

git add \
  app/api/expenses/export-pdf/route.ts \
  app/api/mail/route.ts \
  app/api/mail/signatures/route.ts \
  FINAL_PRODUCTION_SCHEMA_COMPATIBILITY_HOTFIX_REPORT.md

git status --short

git commit -m "fix: align mail, signature metadata, and expense PDF queries with Neon production schema"

git push origin main
```
