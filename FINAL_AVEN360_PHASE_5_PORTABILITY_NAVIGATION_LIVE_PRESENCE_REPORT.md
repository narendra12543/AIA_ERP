# AVEN360 Enterprise V2.0 — Phase 5 Infrastructure Portability, Internal Navigation & Live Employee Presence Report

**Branch:** `development`  
**Target Domain:** `https://aven360.avenautomation.in`  
**Status:** **Phase 5 Complete — GO for Final Production Readiness Review (Awaiting Explicit Owner Approval)**

---

## 1. Exact Changed & Added Files (`development` Branch)

### Phase 5 Added Files
- [`scripts/migrations/012_record_presence.sql`](file:///D:/Project/AIA_ERP/scripts/migrations/012_record_presence.sql) — Additive `record_presence` table + indexes + `schema_migrations` entry `012_record_presence`.
- [`app/api/presence/route.ts`](file:///D:/Project/AIA_ERP/app/api/presence/route.ts) — Authenticated, permission- & scope-enforced, rate-limited advisory presence API (`GET`, `POST`, `DELETE`).
- [`components/RecordPresenceBanner.tsx`](file:///D:/Project/AIA_ERP/components/RecordPresenceBanner.tsx) — Compact contextual presence indicator & notification banner (`View Only`, `Continue Editing`, `Reload Latest`, minimize).
- [`app/api/health/route.ts`](file:///D:/Project/AIA_ERP/app/api/health/route.ts) — Lightweight database connectivity probe (`200` / `503`) for Docker & reverse-proxy health checks.
- [`lib/storage.ts`](file:///D:/Project/AIA_ERP/lib/storage.ts) — Provider-independent storage abstraction (`cloudinary` default, `local` persistent volume, `s3` adapter guard).
- [`Dockerfile`](file:///D:/Project/AIA_ERP/Dockerfile) — Multi-stage Node 20 LTS + Chromium + liberation fonts + non-root `nextjs` user + `HEALTHCHECK`.
- [`docker-compose.yml`](file:///D:/Project/AIA_ERP/docker-compose.yml) — Standard PostgreSQL 18 + ERP app + persistent volumes + internal-only DB network.
- [`.env.selfhosted.example`](file:///D:/Project/AIA_ERP/.env.selfhosted.example) — Secret-free template for self-hosted Linux/Docker deployment.
- [`deploy/nginx-aven360.conf.example`](file:///D:/Project/AIA_ERP/deploy/nginx-aven360.conf.example) — TLS 1.2/1.3 HTTPS reverse-proxy configuration.
- [`docs/BACKUP_AND_DISASTER_RECOVERY.md`](file:///D:/Project/AIA_ERP/docs/BACKUP_AND_DISASTER_RECOVERY.md) — Encrypted `pg_dump`, retention, RPO/RTO, and restore drill runbook.
- [`FINAL_AVEN360_PHASE_5_PORTABILITY_NAVIGATION_LIVE_PRESENCE_REPORT.md`](file:///D:/Project/AIA_ERP/FINAL_AVEN360_PHASE_5_PORTABILITY_NAVIGATION_LIVE_PRESENCE_REPORT.md) — This report.

### Phase 5 Modified Files
- [`app/api/finance/dashboard/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/dashboard/route.ts) — Redacts `directProjectCosts`, `grossProfit`, `maintenanceProfit`, `netProfit`, and `clientSummary[].total_cost` when `confidentialFields.hide_manufacturing_cost` or `hide_profit_margins` is active.
- [`app/api/employees/route.ts`](file:///D:/Project/AIA_ERP/app/api/employees/route.ts) — Masks `mobile` on other employees' profiles when `confidentialFields.hide_employee_personal` is active.
- [`components/Header.tsx`](file:///D:/Project/AIA_ERP/components/Header.tsx) — Compact Lucide `ArrowLeft` internal Back button (`data-testid="internal-back-btn"`).
- [`app/page.tsx`](file:///D:/Project/AIA_ERP/app/page.tsx) — Internal navigation history (`navHistory` + `popstate` sync + unsaved-changes confirmation + permission-aware fallback) and `<RecordPresenceBanner>` integration for quotations (without modifying protected `QuotationSystem.tsx`).
- [`next.config.js`](file:///D:/Project/AIA_ERP/next.config.js) — Conditional `output: "standalone"` gated by `NEXT_OUTPUT_STANDALONE=true` (leaving Vercel builds untouched).

---

## 2. Phase 4 Authorization Coverage Findings & Closure

- Audited `finance/dashboard`, `finance/reports`, `purchase-orders`, `employees`, `quotes`, `vendors`, and `finance/orders`.
- Closed confidential-field gaps in [`app/api/finance/dashboard/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/dashboard/route.ts) (`hide_manufacturing_cost`, `hide_profit_margins`) and [`app/api/employees/route.ts`](file:///D:/Project/AIA_ERP/app/api/employees/route.ts) (`hide_employee_personal`).
- Verified **concurrent last-administrator protection** with two simultaneous `PUT /api/users` calls (`400/400`, active Admin preserved).

---

## 3. Internal Navigation Architecture & 4. Compact Icon Inventory

- **Internal Back Navigation (`Header.tsx` + `app/page.tsx`):**
  - Displays compact Lucide `ArrowLeft` (`16px` icon, `32×32px` desktop target) on nested views (`aQuote`, `aPurchase`, `aFinance`, `aExpense`, `aMail`, `aAdmin`); hidden on root `aDash` and `staff_portal`.
  - Maintains `navHistory` stack, integrates with `window.history.pushState` / `popstate`, prompts before discarding unsaved quotation edits (`quoteDirtyRef`), preserves `selectedFY` & search/filter state, and never navigates outside AVEN360.
- **Standardized Lucide Icons (`16–18px`):** `ArrowLeft`, `Plus`, `Pencil`, `Save`, `Trash2`, `Search`, `RefreshCw`, `Eye`, `Download`, `Printer`, `Mail`, `Check`, `X`, `Settings`, `Bell`, `Users`, `Shield`.

---

## 5. Live Employee Presence Architecture & 6. Multi-User Screenshots

- **Advisory Presence (`app/api/presence/route.ts` + `RecordPresenceBanner.tsx`):**
  - `12s` active-record polling/heartbeat, `75s` server expiry, suspended automatically when `document.hidden === true`, released via `DELETE /api/presence` (`keepalive: true`) on leave.
  - Zero PostgreSQL row locks or transactions held during editing; Phase 2 `expected_version` / `409 CONCURRENCY_CONFLICT` remains authoritative.
  - Deduplicates multiple tabs per user; ignores forged client `userName` (always uses `auth.user.name`).
- **Screenshots:** `phase5_presence_desktop.png` (1440px desktop showing `ArrowLeft` Back button + `"Test Sales is currently editing this quotation. (2 active)"` + `View Only`) and `phase5_internal_back_mobile_375.png` (375px mobile `aFinance` with `ArrowLeft` Back button, zero overflow).

---

## 7. Supported Record Types & 8. Presence Security / Performance

- **Supported Record Types (`ALLOWED_RECORD_TYPES`):** `quotation` (live UI banner + `View Only` + `Reload Latest` integrated in `app/page.tsx`), plus API-authorized presence support for `purchase_order`, `finance_order`, `client`, `vendor`, `expense_claim`, `spec_profile`, and `employee`.
- **Security:** Enforces auth, module permissions, record-level ownership/scope, rate limiting (`120/min/user`), and strips `user_id` / `tab_id` / session tokens from API responses.
- **5/10/25/50-User PostgreSQL 19 Load Test (Post-Phase 5):**
  - **5 users (15 reqs):** `104 ms` | avg `28 ms` | p95 `47 ms` | `0` errors | `5/5` unique quotes
  - **10 users (30 reqs):** `152 ms` | avg `41 ms` | p95 `102 ms` | `0` errors | `10/10` unique quotes
  - **25 users (75 reqs):** `651 ms` | avg `170 ms` | p95 `404 ms` | `0` errors | `25/25` unique quotes
  - **50 users (150 reqs):** `700 ms` | avg `199 ms` | p95 `468 ms` | `0` errors | `50/50` unique quotes

---

## 9. Current & Future Infrastructure, 10. Docker, 11. PostgreSQL, 12. Storage & 13. Chromium

- **Current:** Vercel + Neon (`PostgreSQL 18.7 (3190d2f)`) + Cloudinary + Zoho Mail + `@sparticuz/chromium` / `puppeteer-core`.
- **Future Self-Hosted:** Linux + Docker (`Dockerfile`, `docker-compose.yml`) + PostgreSQL 18 + Nginx HTTPS (`deploy/nginx-aven360.conf.example`) + `STORAGE_PROVIDER=cloudinary|local|s3` (`lib/storage.ts`) + Linux Chromium (`CHROME_PATH=/usr/bin/chromium`, `fonts-liberation`, `fonts-dejavu-core`).
- **Docker Execution Blocker (Explicitly Reported):** `docker` CLI/daemon is **not installed** on this Windows workstation (`docker : The term 'docker' is not recognized`), so live Docker image build and container startup could not be executed in this environment.

---

## 14. Backup & Disaster Recovery & 15. Database Migration Details

- **Runbook:** [`docs/BACKUP_AND_DISASTER_RECOVERY.md`](file:///D:/Project/AIA_ERP/docs/BACKUP_AND_DISASTER_RECOVERY.md) (AES-256 encrypted `pg_dump -Fc`, separate key storage, 7d/4w/12m retention, RPO `24h`, RTO `< 2h`).
- **Migration `012`:** [`scripts/migrations/012_record_presence.sql`](file:///D:/Project/AIA_ERP/scripts/migrations/012_record_presence.sql) applied twice idempotently on PostgreSQL 19 (`schema_migrations = 12`).

---

## 16. Existing & New Regression Results & 17. PDF / 18. Protected Verification

| Suite | Result |
|---|---|
| `npm run verify:protected` | **PASS (11/11)** |
| `npx tsc --noEmit` | **PASS (exit 0)** |
| `npm run build` | **PASS (exit 0, `/` First Load JS `336 kB`)** |
| `verify-phase5-presence-nav-portability.mjs` | **PASS (`/api/health`, Presence API, anti-spoofing, concurrent last-admin `400/400`, live browser banner & `ArrowLeft` Back nav)** |
| `verify-phase4-rbac-lifecycle.mjs` | **PASS (`PHASE4_RBAC_LIFECYCLE_VERIFIED_OK=true`)** |
| `verify-phase3-ui-responsive-roles.mjs` | **PASS (14 viewports, 6 roles, `aMail` placement)** |
| `verify-phase2-pg19-concurrency.mjs` | **PASS (5/10/25/50 users, `0` errors)** |
| `verify-phase1-security.mjs` | **PASS (ALL PASS)** |
| `test-adversarial-security.mjs` | **PASS (42/42)** |
| `test-finance-e2e.mjs` | **PASS (44/44)** |
| `verify-afinance-unit-costing.mjs` | **PASS (8/8)** |
| `verify-afinance-10point-final.mjs` | **PASS (ALL PASS)** |
| `verify-domain-migration-dev.mjs` | **PASS (3/3)** |
| `verify-po-pdf-guard.mjs` | **PASS (ALL PASS)** |
| `verify-4-pdf-exports.mjs` (Chromium) | **PASS (Quotation 2p, PI 1p, TI 1p, PO 1p, A4 `594.96×841.92pt`, vector fonts)** |
| `verify-mail-consolidation-final.mjs` / `compose-scroll-and-drafts.mjs` / `premium-refinements.mjs` | **PASS (ALL PASS, `262ms` inbox)** |

---

## 19. Mobile & Desktop Screenshots, 20. Rollback & 21. Remaining Issues

- **Rollback:** `git checkout -- app/page.tsx components/Header.tsx app/api/finance/dashboard/route.ts app/api/employees/route.ts next.config.js` and remove Phase 5 new files; `record_presence` table is additive and safely ignored by older code.
- **Remaining Issues & Blockers:**
  1. Docker CLI/daemon unavailable on this Windows host (live container build/startup unverified locally).
  2. Unresolved `npm audit` Next.js `14.2.35` & dependency advisories remain open (requires separate approved framework upgrade).
  3. Live Zoho `oauth/start` remains blocked in Preview mode (`VERCEL_ENV=preview`) by design.
  4. Production Migrations `010`, `011`, and `012` remain unapplied on Neon (`PostgreSQL 18.7`) pending explicit owner approval.

---

## 22. Final Phase 5 Recommendation

**Recommendation: GO** — All Phase 1–5 application features, security controls, presence, internal navigation, PDF rendering, and PostgreSQL 19 concurrency gates pass on `development` (with Docker build/startup explicitly noted as host-unavailable for live container execution). **Awaiting explicit owner approval before Phase 6 or any commit/push/merge/deploy.**
