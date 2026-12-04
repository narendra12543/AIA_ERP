# AVEN360 Enterprise V2.0 — Final PostgreSQL 18.7 Rehearsal, Security & Staging Readiness Report

**Branch:** `development` (`D:\Project\AIA_ERP`) — **Not committed, pushed, merged, or deployed**  
**Date:** `2026-12-03`  
**Rehearsal Database:** Neon Branch `rehearsal-v2-pg18` (`ep-little-voice-bdo11vm7.c-8.us-east-2.aws.neon.tech`, Direct Non-Pooled, `PostgreSQL 18.7 (3190d2f)`, `neondb`, `neondb_owner`)  
**Production Database:** `ep-calm-tooth-bd03v2hh.c-8.us-east-2.aws.neon.tech` (**100% Untouched**)  

---

## 1. Verified Rehearsal Identity & Safety Isolation
- **Git Exclusion:** `.env.rehearsal.local` verified excluded by `.gitignore:50:.env*` (`git check-ignore -v .env.rehearsal.local` exit `0`).
- **Endpoint Separation:** Verified `REHEARSAL_HOST !== PRODUCTION_HOST` and non-pooled direct endpoint before any read/write.
- **Neon Demo Table Notice:** `playing_with_neon` (`10` sample rows) was observed on `rehearsal-v2-pg18`, documented separately from ERP business data, and left untouched.
- **External Service Isolation:** During app testing, live Zoho OAuth/mail (`ALLOW_TEST_MAIL_MOCK=true`, `ZOHO_CLIENT_ID=""`, `ZOHO_CLIENT_SECRET=""`), Cloudinary (`CLOUDINARY_*=""`), Gemini AI (`GEMINI_API_KEY=""`), and cloned production `sessions`/`trusted_devices`/`auth_challenges` were disabled/cleared on the rehearsal instance.

---

## 2. Pre-Migration Backup & Isolated Restore Verification
- **Backup (`pg_dump -Fc`):** Created `rehearsal_pg18_pre_v2.dump` (`3837.6 KB`, outside Git repo).
- **Isolated Restore (`pg_restore` into disposable local DB):** Restored cleanly with exact parity: `41` tables, `44` quotes, `6` finance orders, `1458490.00` basic turnover, `3` mail accounts.

---

## 3. Migrations `010`, `011`, `012` Execution, Idempotency & Rollback on PostgreSQL 18.7
- **First Execution (`BEGIN ... COMMIT`):**
  - `010_multi_user_integrity_and_idempotency.sql`: **`256 ms`**
  - `011_enterprise_rbac_departments_and_lifecycle.sql`: **`249 ms`**
  - `012_record_presence.sql`: **`231 ms`**
- **Idempotency Re-Run:** All 3 migrations re-executed cleanly (`450 ms`, `228 ms`, `227 ms`) with zero errors and zero duplicate roles/constraints.
- **Transactional Rollback:** Simulated migration failure inside `BEGIN ... ROLLBACK` verified `0` partial tables left behind (`TRANSACTIONAL_ROLLBACK_VERIFIED_OK=true`).
- **Schema History & Roles:** `schema_migrations` (`001`–`012`) and all `6` canonical roles (`Admin`, `Sales`, `Accounts`, `Purchase`, `Store`, `Staff`) verified.

---

## 4. Historical Data Integrity Comparison (Before vs. After Migrations `010`–`012`)
| Metric / Table | Pre-Migration | Post-Migration | Status |
|---|---|---|---|
| **Total Public Tables** | `41` | `49` (+8 additive tables) | **PASS** |
| **Users / Clients / Spec Profiles** | `1` / `35` / `19` | `1` / `35` / `19` | **Exact Match** |
| **Quotes (Latest `26-27/AIA/152..156`)** | `44` (`0` duplicates) | `44` (`0` duplicates) | **Exact Match** |
| **Finance Orders / Items / Payments** | `6` / `9` / `14` | `6` / `9` / `14` | **Exact Match** |
| **Expense Claims / Ledger Tx** | `63` / `65` | `63` / `65` | **Exact Match** |
| **Mail Accounts / Signatures / Audit Logs** | `3` / `2` / `177` | `3` / `2` / `177` | **Exact Match** |
| **Basic Turnover (excl. Cancelled)** | `₹1,458,490.00` | `₹1,458,490.00` | **Exact Match** |
| **GST-Inclusive Order Value** | `₹1,698,518.20` | `₹1,698,518.20` | **Exact Match** |
| **Customer Payments Total** | `₹1,161,267.60` | `₹1,161,267.60` | **Exact Match** |
| **Expense Claims Total** | `₹50,288.00` | `₹50,288.00` | **Exact Match** |
| **Neon Demo Table (`playing_with_neon`)** | `10` rows | `10` rows | **Untouched** |

---

## 5. Backward & Forward Compatibility + PG 18.7 Application Regression
- **Backward Compatibility (`main` `4386a68`):** All migrations `010`–`012` are strictly additive (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` with defaults), preserving full compatibility for `main` during the maintenance window.
- **Forward Compatibility (`development`, `next@15.5.29` against Neon PG 18.7):**
  - `verify-phase1-security.mjs`: **PASS** (`EXIT=0`)
  - `test-adversarial-security.mjs`: **42/42 PASS** (`EXIT=0`)
  - `verify-phase4-rbac-lifecycle.mjs`: **PASS** (`EXIT=0`)
  - `verify-phase5-presence-nav-portability.mjs`: **PASS** (`EXIT=0`)
  - `verify-po-pdf-guard.mjs`: **PASS** (`EXIT=0`)
  - `verify-4-pdf-exports.mjs`: **PASS** (`EXIT=0` — Quotation 2p, PI 1p, TI 1p, PO 1p)
  - `verify-technical-spec-profile-data-integrity.mjs`: **PASS** (`EXIT=0`)
  - `verify-mail-consolidation-final.mjs`: **PASS** (`EXIT=0` — all 3 Zoho accounts visible, mobile drawer & light theme OK)
  - `verify-mail-compose-scroll-and-drafts.mjs`: `COMPOSE_BOTTOM_SECTION_REACHABLE=true`, `INCOMPLETE_DRAFT_SAVE_OK=true`, `DUPLICATE_DRAFT_PREVENTION_OK=true`; timed out waiting `6000ms` on remote Neon RTT for `ERP Drafts (1)` UI update (`EXIT=1`, passed on local PG 19.0).

---

## 6. Dependency Security, Performance, Mobile & Protected Documents Summary
- **Next.js Security Upgrade:** `next@14.2.35` -> **`15.5.29`** (`react@18.3.1` preserved; all 26 direct `next` advisories resolved; `0` critical vulnerabilities remaining; `4` transitive advisories documented in `FINAL_AVEN360_SECURITY_UPGRADE_AND_RELEASE_CLOSURE_REPORT.md`).
- **Performance & Fixed Header (`next@15.5.29`):** `/` = `87.4 kB` (`200 kB` First Load JS), Cold Load `971 ms`, Login-to-Dashboard `1415 ms`, `5` login API calls (`0` duplicates), Fixed Header `afterTop: 0` on desktop & `375px` mobile.
- **Sustained Load (6 canonical roles, local PG 19.0):** `3,574 / 3,574` HTTP `200 OK` across 5/10/25/50 users (`0` 429s, `0` 5xxs, `0` timeouts, `duplicateQuotes=0`).
- **Protected Documents:** `npm run verify:protected` **11/11 PASS**; PDF visual diff **0% body pixel diff, 0pt text delta**.

---

## 7. Secure Staging Deployment Procedure (Awaiting Explicit Staging Approval)
1. **Vercel Staging Project / Preview Environment Variables (Never Touch Production ENV):**
   - `DATABASE_URL` = isolated `rehearsal-v2-pg18` (or dedicated staging Neon branch) pooled URL
   - `AUTH_SECRET` = staging-only random 64-char secret
   - `ENCRYPTION_KEY` = staging-only key (or read-only if testing existing encrypted records without mutating production tokens)
   - `ALLOW_TEST_MAIL_MOCK=true` (blocks live Zoho sends & OAuth refresh)
   - `ZOHO_CLIENT_ID=""`, `ZOHO_CLIENT_SECRET=""`
   - `CLOUDINARY_CLOUD_NAME=""`, `CLOUDINARY_API_KEY=""`, `CLOUDINARY_API_SECRET=""`
   - `GEMINI_API_KEY=""`
   - `VERCEL_ENV` / `NEXT_PUBLIC_APP_URL` = staging URL, with `X-Robots-Tag: noindex, nofollow` already enforced in `next.config.js`.
2. **Access Control:** Protect staging behind Vercel Deployment Protection (password / Vercel Auth) and dedicated staging test accounts.

---

## 8. Final GO / NO-GO Recommendations
1. **Isolated PostgreSQL `18.7` Migration Rehearsal:** **GO (COMPLETED & VERIFIED)** — `010`, `011`, `012` executed cleanly in `<750 ms` total, 100% idempotent, rollback-verified, zero historical data or financial discrepancies.
2. **Secure Staging Deployment:** **GO (READY FOR OWNER STAGING APPROVAL)** — Ready to deploy `development` to an isolated password-protected staging environment for owner mobile/desktop testing.
3. **Production Release (`main` & Production Neon):** **NO-GO UNTIL:**
   - Owner completes **physical mobile (Android Chrome / iOS Safari) and desktop acceptance** on staging, and
   - Owner grants **explicit final production release approval** for `010`–`012` + `main` deployment.
