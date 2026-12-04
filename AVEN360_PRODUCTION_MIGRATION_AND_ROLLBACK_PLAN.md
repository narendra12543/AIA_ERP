# AVEN360 Enterprise V2.0 — Production Migration & Rollback Plan

**Target Database:** Production Neon PostgreSQL `18.7` (`neondb`)  
**Migrations Pending Production:** `010`, `011`, `012` (Already verified idempotently on isolated PostgreSQL `19.0`)  

---

## 1. Pre-Migration Backup Procedure
1. **Neon Console Snapshot:** Create a named Neon branch snapshot `pre-v2-release-YYYYMMDD-HHMM` before running any DDL.
2. **Encrypted Offsite `pg_dump`:**
   ```bash
   pg_dump "$PROD_DATABASE_URL" --format=custom --no-owner --file="aven360_prod_pre_v2_$(date +%Y%m%d_%H%M).dump"
   # Encrypt offsite copy with GPG/AES-256 before archiving
   ```
3. **Record Pre-Migration Baseline Counts:**
   ```sql
   SELECT
     (SELECT count(*) FROM users) AS users,
     (SELECT count(*) FROM employee_profiles) AS employees,
     (SELECT count(*) FROM quotes) AS quotes,
     (SELECT count(*) FROM purchase_orders) AS purchase_orders,
     (SELECT count(*) FROM finance_orders) AS finance_orders,
     (SELECT COALESCE(SUM(basic_value), 0) FROM finance_orders WHERE order_status <> 'Cancelled') AS basic_turnover,
     (SELECT count(*) FROM expense_claims) AS expense_claims,
     (SELECT count(*) FROM mail_accounts) AS mail_accounts;
   ```

## 2. Migration Execution Order (Must Run Sequentially)
All three migrations are **transactional (`BEGIN ... COMMIT`)**, **additive**, and **backward-compatible** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`).

1. **`scripts/migrations/010_multi_user_integrity_and_idempotency.sql`**
   - Creates `schema_migrations`, `quotation_counters`, `idempotency_keys`.
   - Adds `version INTEGER NOT NULL DEFAULT 1` columns to `quotes`, `clients`, `vendors`, `finance_orders`, `expense_claims`.
2. **`scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql`**
   - Creates `roles`, `role_audit_logs`, `departments`, `designations`.
   - Seeds the 6 canonical roles (`Admin`, `Sales`, `Accounts`, `Purchase`, `Store`, `Staff`) and links existing `users` additively.
3. **`scripts/migrations/012_record_presence.sql`**
   - Creates `record_presence` table and lookup/expiry indexes.

> **Important:** `initDb()` production DDL guard remains enabled — production schema changes are applied **only** via controlled migration scripts, never via runtime app requests.

## 3. Post-Migration Verification
```sql
SELECT version, description, applied_at FROM schema_migrations ORDER BY version;
SELECT slug, name, is_system FROM roles ORDER BY slug;
```
Confirm all 3 versions (`010_multi_user_integrity_and_idempotency`, `011_enterprise_rbac_departments_and_lifecycle`, `012_record_presence`) and all 6 canonical roles exist, and re-run the baseline count query to verify zero data loss.

## 4. Rollback Decision Points & Procedure
- **Trigger:** Any migration SQL error (auto-rolled back by `BEGIN/COMMIT`), missing/corrupted baseline counts, or critical post-deploy regression.
- **Database Rollback:**
  - Because `010`–`012` are additive, existing `main` (`4386a68`) code can still read the database if an application-only rollback is needed.
  - For a full database rollback, **restore the Neon snapshot branch `pre-v2-release-YYYYMMDD-HHMM`** (or `pg_restore` into a clean database) — **never** assume rolling back Vercel code automatically reverts DDL.
- **Application Rollback:** Redeploy previous production commit `4386a68` on Vercel (`vercel rollback` or revert `main`).
