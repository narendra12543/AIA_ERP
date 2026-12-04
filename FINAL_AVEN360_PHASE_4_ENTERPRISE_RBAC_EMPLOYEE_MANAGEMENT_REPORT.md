# AVEN360 Enterprise V2.0 — Phase 4 Enterprise RBAC, Granular Permissions & Employee Lifecycle Report

**Branch:** `development`  
**Target Domain:** `https://aven360.avenautomation.in`  
**Status:** **Phase 4 Complete — GO for Final Release Review (Awaiting Explicit Owner Approval)**

---

## 1. Before-and-After Authorization Architecture

| Aspect | Before Phase 4 | After Phase 4 |
|---|---|---|
| Role Model | 6 hardcoded canonical roles (`Admin`, `Sales`, `Accounts`, `Purchase`, `Store`, `Staff`); unknown roles collapsed to `Staff` | 6 protected canonical system roles seeded in `roles` table + unlimited custom roles (`POST/PUT/DELETE /api/roles`) with clone support |
| Permission Resolution | Static `getDefaultPermissionsForRole` or per-user `users.permissions` JSONB | Live DB resolution (`LEFT JOIN roles r ON u.role_id = r.id`): `users.permissions` override → `roles.permissions` → canonical fallback |
| Record Scope | Binary `view_all` vs `view_own` on quotes/POs | Module-specific scopes (`own`, `assigned`, `department`, `company`) enforced server-side (`quotes/route.ts`) with unassigned historical records isolated |
| Confidential Fields | Vendor bank masking only (`vendors.bank_view`) | Configurable `confidential_fields` (`hide_manufacturing_cost`, `hide_profit_margins`, `hide_vendor_bank`) enforced at API response level (`finance/orders/route.ts`, `vendors/route.ts`) |
| Org Structure | Free-text `department` / `designation` strings | Dedicated `departments` & `designations` tables (`/api/departments`), independent of security roles, with circular reporting manager prevention |
| Lifecycle & Revalidation | Approval/suspension/revocation; non-locked last-admin count | Full onboarding → approval → suspension → offboarding (`offboarded_at`, device & session revocation, historical data preserved), `permission_version` tracking, and `FOR UPDATE` concurrent last-admin protection |

---

## 2. Exact Changed & Added Files (`development` Branch)

### Phase 4 Added Files
- [`scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql`](file:///D:/Project/AIA_ERP/scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql)
- [`app/api/roles/route.ts`](file:///D:/Project/AIA_ERP/app/api/roles/route.ts)
- [`app/api/departments/route.ts`](file:///D:/Project/AIA_ERP/app/api/departments/route.ts)
- [`components/AdminRolesAndOrgSection.tsx`](file:///D:/Project/AIA_ERP/components/AdminRolesAndOrgSection.tsx)
- [`FINAL_AVEN360_PHASE_4_ENTERPRISE_RBAC_EMPLOYEE_MANAGEMENT_REPORT.md`](file:///D:/Project/AIA_ERP/FINAL_AVEN360_PHASE_4_ENTERPRISE_RBAC_EMPLOYEE_MANAGEMENT_REPORT.md)

### Phase 4 Modified Files
- [`lib/permissions.ts`](file:///D:/Project/AIA_ERP/lib/permissions.ts) — `RecordScope`, `ConfidentialFieldPolicy`, `SYSTEM_ROLE_SLUGS`, `isSystemRoleSlug`, `getRecordScopeForModule`, `redactOrderConfidentialFields`, dynamic `rolePermissions` resolution.
- [`lib/auth.ts`](file:///D:/Project/AIA_ERP/lib/auth.ts) — `verifySession()` `LEFT JOIN roles`, immediate `offboarded_at` / `role_active === false` rejection, dynamic `recordScopes` & `confidentialFields` resolution, `verifyStepUpPassword()`.
- [`app/api/auth/session/route.ts`](file:///D:/Project/AIA_ERP/app/api/auth/session/route.ts) — Exposes `roleId`, `roleSlug`, `departmentId`, `recordScopes`, `confidentialFields` in session payload.
- [`app/api/users/route.ts`](file:///D:/Project/AIA_ERP/app/api/users/route.ts) — `roleId` assignment/inheritance, `departmentId`, `designationId`, `reportingManagerId` cycle prevention, `offboard` lifecycle, and `FOR UPDATE` concurrent last-admin protection.
- [`app/api/quotes/route.ts`](file:///D:/Project/AIA_ERP/app/api/quotes/route.ts) — Server-side `getRecordScopeForModule` enforcement (`own`, `assigned`, `department`, `company`) + ownership/department persistence on `POST`.
- [`app/api/finance/orders/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/orders/route.ts) — Server-side `redactOrderConfidentialFields` enforcement.
- [`app/api/vendors/route.ts`](file:///D:/Project/AIA_ERP/app/api/vendors/route.ts) — Enforces `!auth.user.confidentialFields?.hide_vendor_bank` alongside `vendors.bank_view`.
- [`components/AdminSettingsView.tsx`](file:///D:/Project/AIA_ERP/components/AdminSettingsView.tsx) — Integrates `Roles & Permissions` and `Departments & Designations` tabs.

---

## 3. Existing Canonical-Role Compatibility Matrix

All 6 canonical system roles (`Admin`, `Sales`, `Accounts`, `Purchase`, `Store`, `Staff`) are seeded in `roles` (`is_system = true`) with their exact existing default permissions and verified via live Chromium login in `verify-phase3-ui-responsive-roles.mjs` (**6/6 PASS**). Existing users retain their authorized access after migration (`role_id` backfilled automatically in `011`).

---

## 4. Custom-Role & Permission Architecture

Single-primary-role architecture (`users.role_id` → `roles.id`) with optional per-user `permissions` overrides:
- **Create / Clone:** `POST /api/roles` (defaults new custom roles to `[]` least privilege; supports `cloneFromRoleId`).
- **Edit / Deactivate:** `PUT /api/roles` increments `permission_version` on both `roles` and assigned `users`, and revokes sessions immediately when `is_active = false`.
- **Safe Deletion:** `DELETE /api/roles` blocks deleting system roles (`400`) and blocks deleting assigned custom roles (`409`) unless `reassignToRoleId` is provided.
- **Role Audit History:** Every create, clone, update, deactivate, and delete is recorded in `role_audit_logs` and `audit_logs`.

---

## 5. Complete Permission Inventory

All **65** existing `PermissionKey` entries across **7** `PERMISSION_GROUPS` in [`lib/permissions.ts`](file:///D:/Project/AIA_ERP/lib/permissions.ts) are preserved without breaking renames:
- **Overview & Quotations (8):** `overview.view`, `quotations.view_all`, `quotations.view_own`, `quotations.create`, `quotations.edit`, `quotations.revise`, `quotations.delete`, `quotations.export`
- **Invoices & Purchase Orders (7):** `proforma.create`, `tax_invoice.create`, `purchase_order.create`, `purchase_order.view_all`, `purchase_order.view_own`, `purchase_order.submit`, `purchase_order.approve`
- **Clients, Vendors & Tech Specs (12):** `clients.view`, `clients.add`, `clients.edit`, `clients.delete`, `vendors.view`, `vendors.add`, `vendors.edit`, `vendors.delete`, `vendors.approve`, `vendors.bank_view`, `spec_profiles.view`, `spec_profiles.manage`
- **Company & Banking (2):** `company.manage`, `banking.manage`
- **Zoho Mail Center (14):** `mail.view`, `mail.compose`, `mail.send`, `mail.sent_view`, `mail.templates`, `mail.signatures`, `mail.settings`, `mail.manage_accounts`, `mail.reply_forward`, `mail.attachments`, `mail.folders`, `mail.archive`, `mail.trash`, `mail.labels`
- **Finance & Operations (7):** `finance.dashboard`, `finance.orders`, `finance.payments`, `finance.accounts`, `finance.reports`, `finance.export`, `employees.manage`
- **Employee Expense Management (8):** `expenses.submit`, `expenses.view_own`, `expenses.view`, `expenses.create`, `expenses.review`, `expenses.approve`, `expenses.reimburse`, `expenses.export`
- **Administration & Security (6):** `users.manage`, `permissions.manage`, `audit_logs.view`, `database.export`, `database.import`, `security.manage`

---

## 6. Record-Scope & 7. Confidential Field Protection

- **Record Scope (`app/api/quotes/route.ts`):** Server-side `getRecordScopeForModule` enforces `own` (`created_by_user_id`), `assigned` (`assigned_user_id OR created_by_user_id`), `department` (`department_id`), and `company`. Unassigned historical rows (`NULL` owner/dept) remain inaccessible to `own`/`assigned`/`department` scoped users (no fabricated ownership).
- **Confidential Fields (`app/api/finance/orders/route.ts`, `app/api/vendors/route.ts`):** `redactOrderConfidentialFields` strips `total_product_cost`, `direct_cost`, `manufacturing_cost`, `manufacturing_cost_unit`, `total_cost`, `gross_profit`, `gross_profit_margin`, `net_profit`, and `profit_pct` from API JSON responses when `hide_manufacturing_cost` / `hide_profit_margins` is active. `vendors/route.ts` masks account numbers and omits `documents` when `hide_vendor_bank` is active or `vendors.bank_view` is absent.

---

## 8. Employee Lifecycle & 9. Department / Designation Management

- **Lifecycle (`app/api/users/route.ts`):** `Employee Profile → Account Creation (Pending Approval / inactive) → Role & Dept Assignment → Approval (active) → Suspension / Offboarding (offboarded_at, sessions & trusted devices revoked, historical business records preserved)`.
- **Departments & Designations (`app/api/departments/route.ts`):** Separate organizational tables (`departments`, `designations`) with optional templates (`DEPARTMENT_TEMPLATES`), independent of security roles, plus reporting manager cycle detection (`400`).

---

## 10. Sensitive-Action Security & 11. Mailbox Authorization

- **Step-Up Reauthentication (`verifyStepUpPassword`):** Creating or updating roles with privileged permissions (`users.manage`, `permissions.manage`, `security.manage`, `database.import`, `database.export`) requires `stepUpPassword` (`403 STEP_UP_REQUIRED` if missing/invalid).
- **Concurrent Last-Admin Protection:** `PUT /api/users` locks active Admin rows with `SELECT ... FOR UPDATE` inside `withTransaction` before allowing demotion, deactivation, suspension, or revocation.
- **Mailbox Integration:** Existing `mail_account_permissions` (`subject_type`, `subject_value`), independent `aMail` button, and Preview live-mail isolation remain intact.

---

## 12. Database Migration SQL & Rollback Plan

- **Migration:** [`scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql`](file:///D:/Project/AIA_ERP/scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql) — Applied **twice** idempotently on PostgreSQL 19.0 (`schema_migrations` count = `11`, `roles` = `6`, `users_mapped` = `21`).
- **Rollback Plan:** All additions in `011` are nullable/additive columns and new tables (`roles`, `role_audit_logs`, `departments`, `designations`). Application rollback (`git checkout`) continues to work against the schema without data loss; if schema rollback is ever needed on a non-production DB, drop the new columns and tables in reverse FK order.

---

## 13. Desktop & Mobile Screenshots & 14. Authorization Test Evidence

- **Screenshots (captured in Phase 3 & verified across 14 viewports):** `phase3_desktop_1440_dark.png`, `phase3_desktop_1440_light.png`, `phase3_tablet_768.png`, `phase3_mobile_375_drawer.png`, `phase3_mobile_320_dash.png`.
- **Phase 4 Authorization & Lifecycle Suite (`verify-phase4-rbac-lifecycle.mjs`):** **PASS (`PHASE4_RBAC_LIFECYCLE_VERIFIED_OK=true`)** — verified Staff `403` on `/api/roles` & `/api/departments`, system role deletion block (`400`), step-up password enforcement (`403` without / `201` with), custom role creation & cloning, circular reporting rejection (`400`), `own`-scope quote isolation, confidential manufacturing cost & profit redaction, immediate permission revocation (`403` on next request without re-login), offboarding session revocation (`401`), assigned role deletion guard (`409`), and last-admin protection (`400`).

---

## 15. Existing Business Regression & 16. Protected Document / PDF Verification

| Suite | Result |
|---|---|
| `npm run verify:protected` | **PASS (11/11)** |
| `npx tsc --noEmit` | **PASS (exit 0)** |
| `npm run build` | **PASS (exit 0)** |
| `verify-phase4-rbac-lifecycle.mjs` | **PASS (ALL PASS)** |
| `verify-phase1-security.mjs` | **PASS (ALL PASS)** |
| `test-adversarial-security.mjs` | **PASS (42/42)** |
| `test-finance-e2e.mjs` | **PASS (44/44)** |
| `verify-afinance-unit-costing.mjs` | **PASS (8/8)** |
| `verify-afinance-10point-final.mjs` | **PASS (ALL PASS)** |
| `verify-domain-migration-dev.mjs` | **PASS (3/3)** |
| `verify-po-pdf-guard.mjs` | **PASS (ALL PASS)** |
| `verify-phase2-pg19-concurrency.mjs` | **PASS (5/10/25/50 users, 0 errors)** |
| `verify-phase3-ui-responsive-roles.mjs` | **PASS (14 viewports, 6 roles, aMail placement)** |
| `verify-4-pdf-exports.mjs` (Chromium) | **PASS (Quotation 2p, PI 1p, TI 1p, PO 1p, A4, vector fonts)** |
| `verify-mail-consolidation-final.mjs` | **PASS (`164ms` inbox, ALL PASS)** |
| `verify-mail-compose-scroll-and-drafts.mjs` | **PASS (ALL PASS)** |
| `verify-mail-premium-refinements.mjs` | **PASS (ALL PASS)** |

---

## 17. Unresolved Issues, Limitations & Blockers

1. **Unresolved `npm audit` Advisories:** Next.js `14.2.35` and existing dependency advisories remain open (requires separate approved framework upgrade).
2. **OAuth Callback Beyond Preview Isolation:** Live Zoho `oauth/start` remains blocked in Preview mode (`VERCEL_ENV=preview`) by design.
3. **Production Migrations `010` & `011`:** Unapplied to production Neon (`PostgreSQL 18.7`) pending explicit owner approval and maintenance window; local verification ran on `PostgreSQL 19.0`.
4. **Production Connection Pool & Live Data Verification:** To be verified during the approved production release window (`VERCEL === "1"` defaults `PG_POOL_MAX` to `5`).

---

## 18. Final Phase 4 Recommendation

**Recommendation: GO** — All Phase 1, Phase 2, Phase 3, and Phase 4 requirements and release gates pass on the `development` branch. **Awaiting explicit owner approval before Phase 5 or any commit/push/merge/deploy.**
