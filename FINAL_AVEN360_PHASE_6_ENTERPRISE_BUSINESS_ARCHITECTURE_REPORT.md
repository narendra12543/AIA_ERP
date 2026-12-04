# AVEN360 Enterprise V2.0 — Phase 6 Enterprise Business Workflow Architecture, Project-Centric ERP Planning & Release Readiness Assessment

**Document Status:** Phase 6 Deliverable (Architecture, Audit & Planning Only — No New Business Modules Implemented)  
**Branch:** `development` (`D:\Project\AIA_ERP`)  
**Target Production Domain:** `https://aven360.avenautomation.in`  
**Prepared For:** AVEN Automation Owner & Engineering Review  

> **Scope Boundary Notice:** Per Phase 6 rules, **no new business modules were implemented**, **no new production tables were created**, **no protected document/PDF files were modified** (`11/11` verified), **no migrations (`010`, `011`, `012`) were applied to production Neon**, and **no commit, push, merge, or deploy was executed**. This report strictly separates **Currently Implemented Functionality** from **Proposed Future Architecture**.

---

## 1. Current Implemented ERP Architecture (As-Built on `development`)

### 1.1 Active Frontend Modules (`components/Sidebar.tsx` & `app/page.tsx`)
The application currently implements **7 active workspace views** plus **1 placeholder navigation link**:
1. **`aDash` (`overview`)**: Executive/operations overview dashboard.
2. **`aQuote` (`quotation`)**: Quotation, Proforma Invoice (`PI`), Tax Invoice (`TI`), Client master (`clients`), and Technical Specification Profiles (`spec_profiles`), plus PDF export (`/api/export-pdf`).
3. **`aPurchase` (`purchase_orders`)**: Vendor Purchase Orders (`purchase_orders`), Vendor master (`vendors`), multi-step PO approval (`/api/purchase-orders/approve`), export authorization guard (`/api/purchase-orders/authorize-export`), and protected PO PDF export.
4. **`aFinance` (`finance`)**: Confirmed customer orders (`finance_orders` & `finance_order_items`), customer payment tracking (`finance_customer_payments`), bank/cash accounts (`finance_accounts`), maintenance/AMC records (`finance_maintenance_records`), expense approvals/reimbursements (`expense_claims`, `expense_reimbursements`), general ledger transactions (`finance_transactions`), period locks (`finance_period_locks`), import batches (`finance_import_batches`), and financial reports (`/api/finance/reports`, `/api/finance/dashboard`).
5. **`aExpense` (`staff_portal`)**: Staff/Store Portal with `My Dashboard`, `Add Expense`, `aExpense` (`my_expenses`), `Reimbursements`, `Notifications`, and `My Profile`.
6. **`aAdmin` (`settings`)**: Users & Employee lifecycle (`/api/users`, `/api/employees`), Custom Roles & 65 Granular Permissions (`/api/roles`), Departments & Designations (`/api/departments`), Company branding (`/api/company`), Mail & AI settings (`/api/settings`), Security alerts & trusted devices (`/api/security`), and Audit Logs (`/api/audit-logs`).
7. **`aMail` (`mail`)**: Dedicated amber-accented bottom-sidebar enterprise mail client supporting multi-account Zoho OAuth (`/api/mail/oauth/start`, `/api/mail/oauth/callback`), folders, messages, drafts, templates, signatures, client mail history, and AI email assist (`/api/ai/email-assist`).
8. **Placeholder Item — `aHelp`**: Present in `components/Sidebar.tsx` (lines 391–396), currently routes to `overview` (`handleNav("overview")`) as a placeholder pending dedicated SOP/Help Center implementation.

### 1.2 Implemented Database Schema (42 Tables Across `lib/db.ts` & `scripts/migrations/002–012`)
- **Core Commercial & Master Data:** `quotes`, `clients`, `vendors`, `company_info`, `spec_profiles`, `quotation_counters`.
- **Procurement:** `purchase_orders`.
- **Finance & Operations (`007`):** `employee_profiles`, `finance_orders`, `finance_order_items`, `finance_accounts`, `finance_customer_payments`, `finance_maintenance_records`, `expense_categories`, `expense_claims`, `expense_approval_history`, `expense_reimbursements`, `finance_transactions`, `erp_notifications`, `finance_period_locks`, `finance_import_batches`.
- **Auth, Security & RBAC (`002`, `004`, `011`):** `users`, `sessions`, `audit_logs`, `login_attempts`, `auth_challenges`, `trusted_devices`, `security_alerts`, `rate_limits`, `roles`, `role_audit_logs`, `departments`, `designations`.
- **Enterprise Mail (`002`, `003`, `009`):** `email_drafts`, `email_history`, `email_templates`, `email_signatures`, `mail_accounts`, `mail_account_permissions`, `mail_oauth_states`, `mail_folders_cache`, `mail_messages_cache`, `mail_signature_preferences`.
- **Concurrency, Portability & Presence (`002`, `010`, `012`):** `system_settings`, `schema_migrations`, `idempotency_keys`, `record_presence`.

### 1.3 Implemented API Surface (46 Route Handlers under `app/api/`)
- **Auth & Security (6):** `auth/login`, `auth/logout`, `auth/session`, `auth/mfa`, `auth/change-password`, `security`, `audit-logs`.
- **Admin & Org (5):** `users`, `employees`, `roles`, `departments`, `company`, `settings`.
- **Commercial & Procurement (7):** `quotes`, `clients`, `spec-profiles`, `export-pdf`, `vendors`, `purchase-orders`, `purchase-orders/approve`, `purchase-orders/authorize-export`.
- **Finance & Expenses (9):** `finance/dashboard`, `finance/orders`, `finance/accounts`, `finance/payments`, `finance/reports`, `expenses`, `expenses/categories`, `expenses/reimbursements`, `expenses/export-pdf`.
- **Mail & AI (11):** `mail`, `mail/accounts`, `mail/folders`, `mail/messages`, `mail/drafts`, `mail/templates`, `mail/signatures`, `mail/signatures/preferences`, `mail/client-history`, `mail/oauth/start`, `mail/oauth/callback`, `ai/email-assist`.
- **Platform & Collaboration (4):** `notifications`, `presence`, `upload`, `health`.

---

## 2. Proposed Project-Centric ERP Architecture (Future Phase Blueprint)

### 2.1 Architectural Evaluation: Extending `finance_orders` vs. Dedicated `projects` Table
- **Current State:** `finance_orders` (`007_finance_and_operations.sql`) already acts as the confirmed-order anchor linking `quote_id` (optional), `client_id`, order totals, manufacturing cost, and `finance_order_items`. However, `finance_orders` is finance-centric: it does not model engineering BOMs, manufacturing/assembly stages, site installation/commissioning milestones, store material issues, or post-handover AMC/service tickets.
- **Recommendation (Hybrid Non-Breaking Evolution):**
  1. **Introduce a dedicated `projects` master table** (future migration `013+`) as the operational umbrella (`PRJ-YYYY-NNN`), with a `1:1` or `1:N` foreign key `finance_order_id -> finance_orders(id)` and `quote_id -> quotes(id)` + `client_id -> clients(id)`.
  2. **Why NOT overload `finance_orders` alone:** Keeping `finance_orders` focused on commercial/financial order accounting (order value, GST, invoicing milestones, customer receipts, realized margin) while `projects` owns operational execution (BOM, production stages, site commissioning, handover, warranty/AMC) prevents breaking `test-finance-e2e.mjs` and preserves clean separation of concerns between Finance and Operations.
  3. **Backward Compatibility:** Existing `finance_orders` rows continue working unchanged; when a quotation is confirmed into a `finance_order`, an optional/automated "Initialize Project" action creates the linked `projects` record with `project_code` and inherits `client_id`, `quote_id`, and `finance_order_id`.

### 2.2 End-to-End Business Value Chain (Target State)
```
Lead/Enquiry -> Quotation (aQuote) -> PI / Order Confirmation (finance_orders)
  -> Project Initialization (aProject) -> Engineering BOM & Store Check (aStore)
  -> Vendor PO Procurement (aPurchase) -> Goods Receipt / Stock Issue (aStore)
  -> Manufacturing / Panel Assembly -> FAT & Dispatch -> Site Installation & Commissioning
  -> Tax Invoice (aQuote TI) & Customer Payment (aFinance)
  -> Project Handover -> Warranty / AMC / Service Tickets (aService)
```

---

## 3. Master Data & Database Relationship Blueprint

### 3.1 Proposed Entity-Relationship Diagram (Current + Future)
```mermaid
erDiagram
    clients ||--o{ quotes : "receives"
    clients ||--o{ finance_orders : "places"
    clients ||--o{ projects : "owns"
    quotes ||--o| finance_orders : "converts_to"
    finance_orders ||--o| projects : "initiates"
    finance_orders ||--o{ finance_order_items : "contains"
    finance_orders ||--o{ finance_customer_payments : "settled_by"
    vendors ||--o{ purchase_orders : "fulfills"
    projects ||--o{ purchase_orders : "procures_for"
    projects ||--o{ expense_claims : "incurs"
    projects ||--o{ store_stock_movements : "consumes"
    projects ||--o{ project_milestones : "tracks"
    projects ||--o{ service_tickets : "supports"
    inventory_items ||--o{ store_stock_movements : "tracked_in"
    purchase_orders ||--o{ goods_receipt_notes : "received_via"
    goods_receipt_notes ||--o{ store_stock_movements : "stocks"
    users ||--o| employee_profiles : "has"
    departments ||--o{ employee_profiles : "groups"
    roles ||--o{ users : "authorizes"
```

### 3.2 Master Data Ownership Rules
- **Clients (`clients`):** Single source of truth for GSTIN, billing/shipping addresses, and contact emails across `aQuote`, `aFinance`, `aProject`, `aService`, and `aMail` client history.
- **Vendors (`vendors`):** Single source of truth for supplier GSTIN, bank/payment terms, and MSME status across `aPurchase`, `aStore` (GRN), and `aFinance` (AP).
- **Item / Material Catalog (`inventory_items`, future):** Unified SKU/HSN/unit/reorder-level catalog shared across `aQuote` line items, `aPurchase` PO items, and `aStore` stock ledger.
- **Employees & Users (`users` + `employee_profiles`):** Single identity anchor for `created_by`, `assigned_to`, `project_manager_id`, `approver_id`, and `record_presence`.

---

## 4. Visual Workflow Diagrams (Mermaid)

### 4.1 Quote-to-Cash & Project Execution Flow
```mermaid
flowchart LR
    Q[Draft Quote<br/>aQuote] -->|Send & Win| PI[Proforma Invoice /<br/>Confirmed Order<br/>finance_orders]
    PI -->|Create Project| PRJ[Project Workspace<br/>aProject]
    PRJ -->|BOM & Stock Check| ST{In Stock?<br/>aStore}
    ST -->|Yes| ISS[Issue to Project]
    ST -->|No| PO[Create Vendor PO<br/>aPurchase]
    PO -->|Approve PO| GRN[Receive Material<br/>GRN -> aStore]
    GRN --> ISS
    ISS --> MFG[Build / FAT / Dispatch]
    MFG --> SITE[Site Commissioning<br/>& Handover]
    SITE --> TI[Tax Invoice<br/>aQuote TI]
    TI --> PAY[Customer Receipt<br/>aFinance]
    SITE --> AMC[Warranty / AMC<br/>aService]
```

### 4.2 PO & Expense Approval Flow (Current + Proposed Escalation)
```mermaid
flowchart TD
    S1[Staff / Engineer Creates PO or Expense] --> S2{Amount / Policy Check}
    S2 -->|Within Auto-Limit| S3[Manager / Finance Review]
    S2 -->|Above Threshold| S4[Admin / Director Approval]
    S3 -->|Approve| S5[Approved -> Export / Reimburse]
    S3 -->|Reject| S6[Returned with Reason + Notification]
    S4 -->|Approve| S5
    S4 -->|Reject| S6
    S5 --> S7[Ledger Posting in finance_transactions]
```

---

## 5. Module-by-Module Expansion Roadmap (Proposed Future Phases)

| Module | Current Implemented State | Proposed Future Expansion |
|---|---|---|
| **`aQuote`** | Quote/PI/TI CRUD, spec profiles, protected PDF export, optimistic locking (`version`). | Quote revision history tree (`v1 -> v2`), 1-click "Convert to Confirmed Order + Project", SKU picker from `inventory_items`. |
| **`aPurchase`** | Vendor PO CRUD, multi-step approval, protected PO PDF export, vendor master. | Link POs to `project_id`, partial/full GRN (`goods_receipt_notes`), 3-way match (PO vs GRN vs Vendor Bill) before AP payment. |
| **`aFinance`** | `finance_orders`, customer payments, accounts, expenses, reimbursements, ledger, period locks, reports. | Project P&L rollup (Budget vs Actual Cost = POs + Store Issues + Site Expenses), Vendor AP aging, automated GST summary export. |
| **`aExpense`** | Staff/Store portal, claim submission, receipt upload, approval history, reimbursement tracking, PDF export. | Mandatory `project_id` / cost-center tagging for site travel/installation claims; auto-allocation into Project Actual Cost. |
| **`aStore` (Future)** | `Store` role exists in RBAC (`lib/permissions.ts`), Store Portal uses `staff_portal`. | Dedicated `inventory_items`, `store_stock_movements` (IN via GRN, OUT via Material Issue Note, RETURN), reorder alerts, serial/batch tracking. |
| **`aProject` (Future)** | Not yet built; `finance_orders` holds commercial order summary. | Project lifecycle (`Engineering -> Procurement -> Assembly -> FAT -> Dispatch -> Commissioning -> Handover`), BOM, milestone checklist, project cost vs budget. |
| **`aService` (Future)** | `finance_maintenance_records` exists in `007` schema. | Customer AMC contracts, warranty expiry tracking, field service tickets, engineer visit logs, spare-part issue linkage to `aStore`. |

---

## 6. Financial Integrity & Anti-Leakage Controls

### 6.1 Implemented Safeguards (Verified)
- **Optimistic Concurrency (`010`):** `version` column checks prevent silent last-write-wins on quotes, clients, vendors, finance orders, and expense claims.
- **Idempotency (`010`):** `idempotency_keys` table prevents duplicate financial mutations on retry.
- **Period Locks (`007`):** `finance_period_locks` table blocks backdated financial mutations in closed accounting periods.
- **Confidential Field Redaction (`lib/permissions.ts`):** `redactOrderConfidentialFields()` strips `manufacturing_cost`, `total_product_cost`, `direct_cost`, `gross_profit`, `gross_profit_margin`, and `net_profit` based on `ConfidentialFieldPolicy`.
- **Protected Document Integrity:** 11 critical PDF/export files are SHA-256 locked (`npm run verify:protected` -> `11/11` verified).

### 6.2 Proposed Future Anti-Leakage Controls
- **3-Way Procurement Match:** Block vendor bill settlement unless `PO Qty >= GRN Received Qty >= Billed Qty`.
- **Project Budget Variance Guard:** Warn or require Admin override when `Committed POs + Approved Expenses + Issued Store Value > Project Estimated Cost`.
- **Immutable Ledger Reversals:** Never hard-delete posted `finance_transactions`; require compensating reversal entries with audit reason.

---

## 7. Approval Workflows, Role Dashboards & Unified Notification Architecture

### 7.1 Role-Tailored Dashboards (Proposed `aDash` Enhancement)
- **Admin / Director:** Company revenue vs collections, overdue receivables, pending high-value POs/expenses, active project margin health, security alerts.
- **Finance:** Cash/bank balances, period lock status, pending reimbursements, customer payment milestones, GST/ledger readiness.
- **Sales:** Pipeline quotes (`Draft`, `Sent`, `Won`), follow-up reminders, conversion rate.
- **Operations / Engineering:** Active projects by stage, overdue milestones, pending material requisitions.
- **Store:** Pending GRNs against approved POs, low-stock reorder alerts, open material issue requests.
- **Staff:** Own expense claims, reimbursement payout status, assigned project tasks.

### 7.2 Unified Notification Architecture
- **Current:** `erp_notifications` table + `/api/notifications` (scoped by `target_user_id` or `target_role`, read/unread state).
- **Proposed Expansion:** Event-driven notification dispatcher for PO approvals, expense rejections/payouts, low-stock alerts, project milestone delays, and optional `aMail` digest / email alerts for critical approvals.

---

## 8. `aHelp` Enterprise SOP & Knowledge Center Architecture

- **Current State:** `aHelp` button in `components/Sidebar.tsx` (lines 391–396) is a UI placeholder routing to `overview`.
- **Proposed Architecture:**
  - Dedicated `aHelp` view with role-filtered SOPs (Sales Quotation SOP, PO Approval SOP, Expense Submission & Receipt Rules, Store GRN/Issue SOP, Finance Period Close SOP).
  - Embedded interactive checklists, searchable FAQ, and escalation contact matrix—requiring zero changes to core business/PDF logic.

---

## 9. Phase 5 Remaining Coverage & Operational Readiness

- **Implemented & Verified in Phase 5:**
  - Live multi-user editing presence (`record_presence`, `/api/presence`, `components/RecordPresenceBanner.tsx`).
  - Internal navigation history + `ArrowLeft` Back button (`components/Header.tsx`, `app/page.tsx`).
  - Storage portability abstraction (`lib/storage.ts` supporting Cloudinary + local/S3-ready pattern).
  - Health endpoint (`/api/health`) and self-hosted container/reverse-proxy templates (`Dockerfile`, `docker-compose.yml`, `.env.selfhosted.example`, `deploy/nginx-aven360.conf.example`, `docs/BACKUP_AND_DISASTER_RECOVERY.md`).
- **Remaining Operational Gap on Windows Host:**
  - Docker CLI is not installed on the current Windows development host, so `docker build` / `docker compose up` runtime execution could not be tested locally and must be verified on the target Linux/VPS host or CI runner before self-hosted cutover.

---

## 10. Comprehensive Authorization Coverage Audit (`app/api/` & UI)

An exhaustive scan of all **46 route handlers** under `app/api/` confirms:
1. **Unauthenticated Public Endpoints (4 only, intentional):**
   - `/api/auth/login`, `/api/auth/logout`, `/api/auth/session`, `/api/health`.
2. **Centralized Session + Origin CSRF Enforcement:**
   - All remaining **42 API route files** call `authenticateRequest(req, ...)` from `lib/auth.ts`, which enforces session validation and `checkOriginCsrf(req)` (blocking untrusted cross-site `Origin`/`Referer` requests in production with `403 CSRF_BLOCKED`).
3. **Permission-Key (`requiredPermission`) vs. Role/Handler-Scoped Endpoints:**
   - **Explicit `requiredPermission` at `authenticateRequest` boundary:** `ai/email-assist`, `audit-logs`, `auth/mfa` (admin actions), `clients`, `company` (PUT), `employees` (POST/PUT/DELETE), `expenses/categories` (POST/PUT), `expenses/reimbursements` (POST), `export-pdf`, `finance/accounts`, `finance/orders`, `finance/payments`, `mail/*`, `quotes` (POST/PUT/DELETE), `roles` (POST/PUT/DELETE), `security`, `settings`, `spec-profiles`, `users`, `vendors`.
   - **Authenticated + Handler-Scoped (No `requiredPermission` arg on `authenticateRequest`, recommended to standardize in Phase 7/8):**
     - `/api/upload`: Any authenticated user can upload; recommend adding `upload.receipts` / `company.manage` permission + MIME/size enforcement per purpose.
     - `/api/finance/dashboard` & `/api/finance/reports`: Authenticated; recommend explicit `finance.dashboard` / `finance.reports` permission check at the entry call.
     - `/api/departments`: Authenticated; verify `users.manage` / `departments.manage` on `POST`/`PUT`/`DELETE` at the entry call.
     - `/api/purchase-orders/approve` & `/api/purchase-orders/authorize-export`: Authenticated with internal role/permission checks; standardize to `requiredPermission: "purchase_order.approve"` where applicable.
     - `/api/company` (GET), `/api/notifications`, `/api/presence`, `/api/roles` (GET), `/api/employees` (GET): Intentionally readable by authenticated users (scoped to self/company).

---

## 11. Framework & Dependency Security Upgrade Assessment (`npm audit`)

Read-only execution of `npm audit --omit=dev` against `D:\Project\AIA_ERP\package.json` (`next: ^14.2.3`, installed `14.2.35`; `react: ^18.3.1`; `exceljs: ^4.4.0`) reported **4 advisories** (1 Critical, 1 High, 2 Moderate):

| Package | Installed / Range | Severity | Key Advisories & Codebase Applicability |
|---|---|---|---|
| **`next`** | `14.2.35` (`<=16.3.0-preview.10`) | **Critical** | Includes advisories for Image Optimizer `remotePatterns` DoS (`GHSA-9g9p-9gw9-jx7f`), Image Optimization RCE (`GHSA-2xp9-vwfh-vxw4`, `GHSA-2464-fhr4-w9xw`), Server Components/Actions DoS & SSRF (`GHSA-h25m-26qc-wcjf`, `GHSA-m99w-x7hq-7vfj`, etc.), and self-hosted cross-client response injection (`GHSA-pc58-hwjq-p385`). **Codebase Check:** Search across `app/`, `components/`, `lib/` confirmed **0 usages of `next/image`** and **0 `'use server'` Server Actions**, significantly reducing immediate exploit surface on Vercel, though upgrading before self-hosting is strongly advised. |
| **`postcss`** (via `next`) | `<=8.5.22` | **High** | `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` (build-time CSS/sourceMappingURL issues; resolved with `next` major upgrade). |
| **`uuid`** (via `exceljs`) | `<11.1.1` | **Moderate** | `GHSA-w5hq-g745-h8pq` (bounds check in v3/v5/v6 when `buf` is provided; `npm audit fix --force` suggests downgrading `exceljs` to `3.4.0` — **do NOT run `--force`**). |

### Upgrade Compatibility & Rollback Plan (Do NOT Auto-Run `npm audit fix --force`)
1. **Why not `npm audit fix --force`:** It jumps `next` from `14.2.35` to `16.5.0` (2 major versions, requiring React 19 compatibility checks across `@tiptap/react`, `@radix-ui/*`, `sonner`) AND downgrades `exceljs` to `3.4.0`.
2. **Recommended Controlled Path:**
   - **Target LTS Runtime:** Node `20 LTS` or `22 LTS` (current local test host runs `v24.11.1`).
   - **Controlled Upgrade Branch:** Test upgrading `next` to latest patched `15.x` (or `16.x` with `react@19` verification) in an isolated branch, keeping `exceljs@4.4.0` (or overriding `uuid` only after testing Excel exports).
   - **Verification Gate:** Re-run `npm run verify:protected`, `npx tsc --noEmit`, `npm run build`, all PDF export suites, and E2E Playwright/API suites before merging.
   - **Rollback:** Revert `package.json` + `package-lock.json` via Git if any `@tiptap` or PDF export regression occurs.

---

## 12. Self-Hosted Infrastructure Readiness

- **Available Artifacts (Phase 5):** `Dockerfile`, `docker-compose.yml`, `.env.selfhosted.example`, `deploy/nginx-aven360.conf.example`, `docs/BACKUP_AND_DISASTER_RECOVERY.md`, `/api/health`, `next.config.js` (`NEXT_OUTPUT_STANDALONE === "true"`).
- **Readiness Verdict:** **Code-ready, Host-verification pending.** The container build (`docker build`) and Nginx reverse-proxy TLS termination have not yet been executed on a Linux host with Docker installed. Keep Vercel as primary production until a staging VPS smoke test (including Puppeteer/Chromium PDF rendering inside Docker) passes.

---

## 13. Production Migration & Rollback Plan (`010`, `011`, `012`)

Production Neon currently runs **PostgreSQL 18.7 (`3190d2f`)** and does **not** yet have migrations `010`, `011`, or `012` applied.

### 13.1 Pre-Migration Checklist
1. Put production into a brief maintenance window (5–10 minutes) or low-traffic off-hours window.
2. Take a full Neon branch snapshot / `pg_dump --format=custom` backup of production Neon **before** running any DDL.
3. Verify `verify:protected` (`11/11`) and confirm `scripts/migrations/010`–`012` match the tested `development` versions.

### 13.2 Execution Order
1. **`010_multi_user_integrity_and_idempotency.sql`**: Creates `schema_migrations`, `quotation_counters`, `idempotency_keys`, and adds additive `version` columns (`DEFAULT 1`) for optimistic concurrency.
2. **`011_enterprise_rbac_departments_and_lifecycle.sql`**: Creates `roles`, `role_audit_logs`, `departments`, `designations`, seeds the 6 canonical roles, and links employee lifecycle fields additively.
3. **`012_record_presence.sql`**: Creates `record_presence` table and indexes for live multi-user editing indicators.

### 13.3 Rollback Strategy
- All three migrations are **additive and backward-compatible** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`).
- **Fast Rollback:** Restore the pre-migration Neon branch snapshot (or `pg_restore` into a clean target) and redeploy the previous production `main` commit (`4386a68`).

---

## 14. Prioritized Release Blocker Register

| Priority | Blocker / Risk | Category | Resolution Owner & Target |
|---|---|---|---|
| **P0 (Critical)** | Migrations `010`, `011`, `012` not yet applied to production Neon (cannot deploy `development` code to production without them). | Database | Run pre-migration backup + apply `010`–`012` during approved release window (Phase 7/Release). |
| **P1 (High)** | `next@14.2.35` has critical/high `npm audit` advisories (mitigated in part by 0 `next/image` & 0 Server Actions, but must be addressed before self-hosting). | Security | Schedule controlled `next` upgrade + full regression pass (do not run `--force`). |
| **P1 (High)** | Minor API authorization standardization gaps (`/api/upload`, `/api/finance/dashboard`, `/api/finance/reports`, `/api/departments` mutations). | Security / RBAC | Add explicit `requiredPermission` checks in Phase 7 hardening pass. |
| **P2 (Medium)** | `Dockerfile` / `docker-compose.yml` not yet runtime-tested because Docker is absent on Windows dev machine. | Infrastructure | Validate Docker build + Chromium PDF export on Linux staging host prior to VPS migration. |
| **P2 (Medium)** | `aHelp` sidebar button is currently a placeholder routing to `overview`. | UX / SOP | Implement `aHelp` SOP view or hide/label appropriately prior to broad employee onboarding. |
| **P3 (Low)** | `git diff --check` reports CRLF trailing-whitespace notices on Windows-edited files. | Code Hygiene | Normalize `.gitattributes` / line endings before final PR merge to `main`. |

---

## 15. Phase 7 Verification & Pre-Release Test Plan

Before any merge from `development` to `main` or production deployment:
1. **Static & Build Gates:** `npm run verify:protected` (`11/11`), `npx tsc --noEmit`, `npm run build`.
2. **Security & RBAC Suites:** `verify-phase1-security.mjs`, `test-adversarial-security.mjs` (`42/42`), `verify-phase4-rbac-lifecycle.mjs`, plus new checks for `/api/upload` and `/api/finance/reports` permission guards.
3. **Database & Concurrency Suites:** Migration `010`–`012` dry-run against a **fresh clone of production Neon schema/data**, `verify-phase2-pg19-concurrency.mjs`, and `verify-phase5-presence-nav-portability.mjs`.
4. **Business & PDF Regression Suites:** `test-finance-e2e.mjs` (`44/44`), `verify-afinance-unit-costing.mjs` (`8/8`), `verify-afinance-10point-final.mjs`, `verify-4-pdf-exports.mjs`, `verify-po-pdf-guard.mjs`, and all 3 `aMail` suites.
5. **UI & Responsive Smoke:** `verify-phase3-ui-responsive-roles.mjs` across desktop, tablet, and mobile viewports (dark & light themes).

---

## 16. Exact Changed & Added Files on `development` (Verified via `git status --short`)

### Modified Files (27)
- `app/api/auth/login/route.ts`, `app/api/auth/logout/route.ts`, `app/api/auth/session/route.ts`
- `app/api/clients/route.ts`, `app/api/employees/route.ts`, `app/api/expenses/reimbursements/route.ts`, `app/api/expenses/route.ts`
- `app/api/finance/accounts/route.ts`, `app/api/finance/dashboard/route.ts`, `app/api/finance/orders/route.ts`, `app/api/finance/payments/route.ts`
- `app/api/quotes/route.ts`, `app/api/upload/route.ts`, `app/api/users/route.ts`, `app/api/vendors/route.ts`
- `app/globals.css`, `app/page.tsx`
- `components/AdminSettingsView.tsx`, `components/FinanceOperationsView.tsx`, `components/Header.tsx`, `components/Overview.tsx`, `components/PurchaseOrdersWorkspace.tsx`, `components/Sidebar.tsx`
- `lib/auth.ts`, `lib/db.ts`, `lib/permissions.ts`, `next.config.js`

### Untracked / Added Files & Directories (19)
- `Dockerfile`, `docker-compose.yml`, `deploy/`, `docs/BACKUP_AND_DISASTER_RECOVERY.md`
- `app/api/departments/`, `app/api/health/`, `app/api/presence/`, `app/api/roles/`
- `components/AdminRolesAndOrgSection.tsx`, `components/RecordPresenceBanner.tsx`
- `lib/db-integrity.ts`, `lib/storage.ts`
- `scripts/migrations/010_multi_user_integrity_and_idempotency.sql`
- `scripts/migrations/011_enterprise_rbac_departments_and_lifecycle.sql`
- `scripts/migrations/012_record_presence.sql`
- Phase 2–5 Reports: `FINAL_AVEN360_PHASE_2_MULTI_USER_DATABASE_INTEGRITY_REPORT.md`, `FINAL_AVEN360_PHASE_3_PREMIUM_UI_RESPONSIVE_REPORT.md`, `FINAL_AVEN360_PHASE_4_ENTERPRISE_RBAC_EMPLOYEE_MANAGEMENT_REPORT.md`, `FINAL_AVEN360_PHASE_5_PORTABILITY_NAVIGATION_LIVE_PRESENCE_REPORT.md`
- Phase 6 Report: `FINAL_AVEN360_PHASE_6_ENTERPRISE_BUSINESS_ARCHITECTURE_REPORT.md` (this document)

---

## 17. Protected Document & Gate Verification Results (Run in Phase 6)

- **`npm run verify:protected`:** **PASS** — `PROTECTED_DOCUMENTS_VERIFIED: 11/11 locked files match baseline SHA-256.`
- **`npx tsc --noEmit`:** **PASS** — Exit code `0` (zero TypeScript errors).
- **`npm run build`:** **PASS** — Exit code `0` (`Next.js 14.2.35`, compiled, linted, type-checked, generated 15/15 static pages, 46 API routes + Middleware built).
- **`git diff --check`:** Exit code `0` on `build` gate; `git diff --check` flagged only Windows CRLF trailing-whitespace notices (no merge conflict markers).
- **`npm audit --omit=dev`:** Completed read-only — `4 vulnerabilities (2 moderate, 1 high, 1 critical)` documented in Section 11.

---

## 18. Release Readiness Verdict: **CONDITIONAL NO-GO FOR DIRECT MERGE TODAY / GO FOR PHASE 7 PRE-RELEASE HARDENING**

- **Why NO-GO for immediate `main` merge right now:**
  1. Production Neon does **not** yet have migrations `010`, `011`, and `012` applied (P0).
  2. Minor API authorization standardization (`/api/upload`, `/api/finance/dashboard`, `/api/finance/reports`, `/api/departments`) and `next` security upgrade assessment (Section 11) should be completed or explicitly waived before cutover (P1).
  3. Final Phase 7 end-to-end verification against a fresh clone of production Neon data has not yet been executed (P0/P1).
- **Recommended Next Step:** Proceed to **Phase 7 (Pre-Release Hardening, Neon-Clone Migration Dry Run & Full Regression Sign-Off)** upon explicit owner approval.
