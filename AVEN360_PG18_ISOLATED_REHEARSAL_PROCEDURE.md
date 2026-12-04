# AVEN360 Enterprise V2.0 — Isolated PostgreSQL 18.7 Migration Rehearsal Procedure

**Purpose:** Safely rehearse migrations `010`, `011`, and `012` against an exact **PostgreSQL 18.7** copy of production Neon without touching production data, emails, OAuth tokens, or storage assets.

---

## Step 1 — Create Isolated Neon Branch (Owner Action in Neon Console)
1. Open Neon Console -> Project for `neondb` (`PostgreSQL 18.7`).
2. Create a new **Child Branch** from `main` (production) named `rehearsal-v2-pg18` (compute suspended when idle; no paid upgrade required on Neon free/standard branching).
3. Copy the **pooled/direct connection string** for `rehearsal-v2-pg18` into a temporary local shell variable `$env:REHEARSAL_PG18_URL` (never write it into `.env.production.local` or Git).

## Step 2 — Mandatory Pre-Migration Safety Checks
Verify all 5 safety gates before running any SQL:
```powershell
# 1. Confirm target host is the rehearsal branch, NEVER ep-calm-tooth-bd03v2hh
# 2. Verify PostgreSQL 18.7 version and database name:
psql "$env:REHEARSAL_PG18_URL" -c "SELECT version(), current_database(), inet_server_addr();"
# 3. Record baseline counts & financial totals BEFORE migrations:
psql "$env:REHEARSAL_PG18_URL" -c "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM employee_profiles) AS employees, (SELECT count(*) FROM quotes) AS quotes, (SELECT count(*) FROM purchase_orders) AS pos, (SELECT count(*) FROM finance_orders) AS orders, (SELECT COALESCE(SUM(basic_value),0) FROM finance_orders WHERE order_status<>'Cancelled') AS basic_total, (SELECT count(*) FROM expense_claims) AS expenses, (SELECT count(*) FROM mail_accounts) AS mail_accounts;"
```
- Confirm `ALLOW_TEST_MAIL_MOCK=true` and do **not** run any Zoho OAuth refresh or Cloudinary delete scripts against the rehearsal environment.

## Step 3 — Rehearse Migrations `010`, `011`, `012` + Idempotency
```powershell
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/010_multi_user_integrity_and_idempotency.sql
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/012_record_presence.sql

# Re-run all 3 a second time to verify 100% idempotency:
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/010_multi_user_integrity_and_idempotency.sql
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql
psql "$env:REHEARSAL_PG18_URL" -v ON_ERROR_STOP=1 -f scripts/migrations/012_record_presence.sql
```

## Step 4 — Verify Schema, Historical Data & App Compatibility
1. Verify `schema_migrations` contains `010`, `011`, `012` and `roles` contains all 6 canonical roles.
2. Re-run the baseline counts & financial totals query and confirm **exact parity** with Step 2.
3. Point local `next start -p 3050` with `DATABASE_URL=$env:REHEARSAL_PG18_URL` + `ALLOW_TEST_MAIL_MOCK=true` and verify login, `aDash`, `aQuote`, `aFinance`, `aAdmin` (read-only smoke), and `/api/health`.
4. Delete the `rehearsal-v2-pg18` Neon branch after verification completes.
