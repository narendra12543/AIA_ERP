# AVEN360 Enterprise V2.0 — Production Release Checklist

**Target Production Domain:** `https://aven360.avenautomation.in`  
**Source Branch:** `development` -> `main` (Manual Owner-Approved Merge Only)  
**Production Database:** Neon PostgreSQL 18.7 (`ep-calm-tooth-bd03v2hh.c-8.us-east-2.aws.neon.tech/neondb`)  

---

## Phase A — Pre-Release Blockers & Owner Sign-Off
- [x] **Controlled Next.js Security Upgrade (`next@15.5.29`):** Upgraded on `development`, all 26 direct `next` advisories resolved (`0` critical), `npm run build` + `13` regression suites + `0%` PDF visual diff verified.
- [x] **PostgreSQL 18.7 Isolated Neon Branch Rehearsal (`P0`):** Executed `010`, `011`, `012` on Neon `rehearsal-v2-pg18` (`PostgreSQL 18.7 (3190d2f)`), verified idempotency, transactional rollback, `pg_dump`/`pg_restore`, 100% historical/financial parity, and PG 18.7 app regression suites.
- [ ] **Secure Staging Deployment & Physical Mobile Acceptance (`P0`):** Owner verification on Android Chrome / iOS Safari via approved isolated staging deployment.
- [ ] **Protected Document Gate:** Confirm `npm run verify:protected` passes `11/11` on final commit.
- [ ] **TypeScript & Build Gate:** Confirm `npx tsc --noEmit` (`0`) and `npm run build` (`0`).

## Phase B — Controlled Git Commit & Branch Sync (Manual Execution)
- [ ] Review `git status` — **never** run `git add .` blindly. Stage only approved application, migration, config, and documentation files (exclude `.env*`, dumps, and local scratch logs).
- [ ] Commit to `development` and push `development` to `origin`.
- [ ] Fast-forward or PR-merge `development` -> `main` (do not push until database backup and maintenance window are ready).

## Phase C — Production Database Backup & Migrations (`010` -> `011` -> `012`)
- [ ] Announce brief maintenance window (5–10 minutes).
- [ ] Take a **Neon Snapshot / Branch Backup** AND a `pg_dump --format=custom` offsite encrypted backup of production Neon.
- [ ] Apply `scripts/migrations/010_multi_user_integrity_and_idempotency.sql` against production Neon.
- [ ] Apply `scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql` against production Neon.
- [ ] Apply `scripts/migrations/012_record_presence.sql` against production Neon.
- [ ] Verify `SELECT version, applied_at FROM schema_migrations ORDER BY version;` includes `010`, `011`, `012`.
- [ ] Verify production row counts (`users`, `employee_profiles`, `quotes`, `purchase_orders`, `finance_orders`, `finance_customer_payments`, `expense_claims`, `email_signatures`) match pre-migration baseline.

## Phase D — Production Deployment & Post-Deploy Smoke Checks
- [ ] Deploy `main` to Vercel (`https://aven360.avenautomation.in`).
- [ ] Verify `/api/health` returns `200 OK` (`{"ok":true,"db":"connected"}`).
- [ ] Verify login + MFA + logout + CSRF enforcement on `https://aven360.avenautomation.in`.
- [ ] Verify `aQuote` (Quotation, PI, TI PDFs), `aPurchase` (PO PDF), `aFinance` dashboard/FY filters, `aExpense`, and `aAdmin` (Roles/Employees).
- [ ] Verify all 3 connected Zoho mailboxes in `aMail` load Inbox cleanly without re-authentication.
- [ ] Verify `erp.avenautomation.in` remains retired and alternate Vercel URLs remain protected.
- [ ] Monitor Vercel runtime logs and Neon connection metrics for 30 minutes post-release.
