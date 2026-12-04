# AVEN360 Enterprise V2.0 — Final Verification & Test Matrix (Phase 7)

**Test Execution Date:** `2026-12-03`  
**Isolated Test Database:** PostgreSQL `19.0` (`127.0.0.1:55433/aven360_phase2_test`)  
**Isolated App Server:** Next.js `14.2.35` (`http://127.0.0.1:3050`, `ALLOW_TEST_MAIL_MOCK=true`)  

| Suite / Gate | Scope | Result | Exit Code | Notes |
|---|---|---|---|---|
| `npm run verify:protected` | 11 SHA-256 locked document/PDF files | **11/11 PASS** | `0` | Verified after all Phase 7 edits |
| `npx tsc --noEmit` | Full TypeScript type check | **PASS** | `0` | Zero errors |
| `npm run build` | Production Next.js build (15 pages, 46 API routes, Middleware) | **PASS** | `0` | Compiled & linted cleanly |
| `verify-phase1-security.mjs` | Login/Logout CSRF, SVG block, magic-byte upload, tab revocation | **PASS (4/4)** | `0` | All Phase 1 security checks passed |
| `test-adversarial-security.mjs` | Headers, auth, RBAC, MFA, recovery codes, SQLi, expired pw | **PASS (42/42)** | `0` | 42/42 assertions passed |
| `test-finance-e2e.mjs` | Finance KPIs, orders, expenses, reimbursements, CSV formula safety | **PASS (44/44)** | `0` | Verified against isolated seeded FY26-27 baseline |
| `verify-afinance-unit-costing.mjs` | Unit costing, decimal/zero/negative profit, historical preservation | **PASS (8/8)** | `0` | 8/8 cases passed |
| `verify-afinance-10point-final.mjs` | Historical totals, rounding, partial payments, cancelled exclusion | **PASS** | `0` | `ALL_10_FINAL_VERIFICATION_CHECKS_PASSED` |
| `verify-domain-migration-dev.mjs` | `aven360.avenautomation.in` origin, OAuth URI, Preview mail isolation | **PASS (3/3)** | `0` | Retired domain rejected |
| `verify-technical-spec-profile-data-integrity.mjs` | Spec profiles CRUD & 18 baseline profiles integrity | **PASS** | `0` | `1_LOAD_18_OK=true` |
| `verify-phase2-pg19-concurrency.mjs` | Migrations 010, atomic quotes, 409 conflict, idempotency, 5–50 load | **PASS** | `0` | 0 errors across 5/10/25/50 users |
| `verify-phase3-ui-responsive-roles.mjs` | 14 viewports (`320`–`2560px`), 6 roles, independent `aMail` placement | **PASS** | `0` | Zero unintended horizontal overflow |
| `verify-phase4-rbac-lifecycle.mjs` | 6 canonical + custom roles, step-up auth, departments, lifecycle | **PASS** | `0` | `PHASE4_RBAC_LIFECYCLE_VERIFIED_OK=true` |
| `verify-phase5-presence-nav-portability.mjs` | `/api/health`, live multi-user presence, View Only/Continue, Back nav | **PASS** | `0` | `PHASE5_PRESENCE_NAV_PORTABILITY_PASSED=true` |
| `verify-po-pdf-guard.mjs` | Middleware & PO PDF export authorization bypass tests | **PASS** | `0` | `PO_PDF_AUTHORIZATION_BYPASS_TESTS_PASSED=true` |
| `verify-4-pdf-exports.mjs` | Quotation (2p), PI (1p), TI (1p), PO (1p) A4 vector PDFs | **PASS (4/4)** | `0` | `594.96x841.92 pt`, vector fonts verified |
| `compare-before-after-pdfs.mjs` | Rendered PNG pixel diff & `(x,y)` text coord diff vs `c8439af` | **PASS (4/4)** | `0` | `bodyPixelDiffPct: 0`, `maxDelta=0pt` across all pages |
| `verify-mail-consolidation-final.mjs` | Default Inbox, 56px sidebar, 14 widths, mobile drawer/compose | **PASS** | `0` | `ALL_FINAL_CONSOLIDATION_CHECKS_PASSED=true` |
| `verify-mail-compose-scroll-and-drafts.mjs` | Compose scroll, draft create/update/reopen, mailbox isolation | **PASS** | `0` | `COMPOSE_AND_DRAFT_ALL_PASSED=true` |
| `verify-mail-premium-refinements.mjs` | Resize persist, close email, Reply All subject, layout reset | **PASS** | `0` | Exit `0` |
| `phase7-master-verify.mjs` | Custom-role `/api/upload` 403, finance/dept authz, 5–50 burst load | **PASS** | `0` | 0 errors across 450 requests @ 50 users (`avg=185ms, P95=305ms, P99=649ms`) |
| `phase7-corrected-sustained-load.mjs` | 50 independent accounts (`5/10/25` × 90s, `50` × 304s = 5m) | **PASS** | `0` | 50 users: `4,544` reqs, `avg=37ms, P95=88ms, P99=234ms`, `0` 429s, `0` 5xx, `0` timeouts, `duplicateQuotes=0` |
| `pg_dump` / `pg_restore` | Full custom-format backup & isolated DB restore comparison | **PASS** | `0` | `15\|6\|6\|0\|8\|1585820.00\|62\|12` exact match |
| `verify-oauth-callback-fix.mjs` | Staff 403 block + live OAuth `start` initiation | **PARTIAL** | `1` | Staff `403` PASS; Admin `oauth/start` returned `503` in isolated local env without live Zoho client secrets |
| PostgreSQL 18.7 Rehearsal | Isolated PG 18.7 migration test | **NOT RUN (Blocker)** | — | Local host has PG 19.0 only (`18\bin` absent); must run on isolated Neon 18.7 branch before release |
