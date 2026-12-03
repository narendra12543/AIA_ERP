# AVEN360 Enterprise V2.0 — Backup & Disaster Recovery Runbook

## 1. Recovery Objectives (Recommended for Owner Approval)
- **RPO (Recovery Point Objective):** 24 hours (daily automated encrypted backups) + pre-migration snapshots before every schema change.
- **RTO (Recovery Time Objective):** < 2 hours on replacement Linux Docker host or Neon branch restore.

## 2. Scope of Backups
1. **PostgreSQL Database (`pg_dump -Fc`):** Users, `employee_profiles`, `roles`, `departments`, `designations`, `quotes`, `clients`, `vendors`, `purchase_orders`, `finance_orders`, `finance_customer_payments`, `expense_claims`, `expense_reimbursements`, `finance_transactions`, `quotation_counters`, `idempotency_keys`, `schema_migrations`, `audit_logs`, `role_audit_logs`, `mail_accounts` (encrypted tokens), `email_signatures`, `system_settings`.
2. **Uploaded Assets:** Cloudinary bucket backup or `/app/storage_uploads` persistent Docker volume.
3. **Secrets & Encryption Keys (Stored Separately from DB Backups):** `SETTINGS_ENCRYPTION_KEY`, `DATABASE_URL`, `ZOHO_CLIENT_SECRET`, `CLOUDINARY_API_SECRET`.
4. **Code & Protected Templates:** Git tag + `config/protected-document-files.json` SHA-256 baseline.

## 3. Daily Encrypted Backup Procedure
```bash
DATE=$(date +%F_%H%M)
pg_dump -Fc "$DATABASE_URL" -f "/backups/aven360_${DATE}.dump"
gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase-file /etc/aven360/backup.key \
  "/backups/aven360_${DATE}.dump"
shred -u "/backups/aven360_${DATE}.dump"
```
**Retention Policy:** 7 daily + 4 weekly + 12 monthly encrypted archives (configurable via cron/retention script).

## 4. Isolated Restore Drill Procedure
```bash
gpg --batch --yes --decrypt --passphrase-file /etc/aven360/backup.key \
  "/backups/aven360_YYYY-MM-DD.dump.gpg" > /tmp/restore.dump
createdb aven360_restore_drill
pg_restore -d aven360_restore_drill /tmp/restore.dump
psql aven360_restore_drill -c "SELECT COUNT(*) FROM schema_migrations;"
rm -f /tmp/restore.dump
```
