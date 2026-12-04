# AVEN360 Enterprise V2.0 — Final Security Upgrade, Database Rehearsal & Staging Readiness Closure Report

**Branch:** `development` (`D:\Project\AIA_ERP`) — **Not committed, pushed, merged, or deployed**  
**Date:** `2026-12-03`  
**Target Production Domain:** `https://aven360.avenautomation.in`  

---

## 1. Exact Dependency Versions Before & After Controlled Upgrade
- **`next`:** `14.2.35` -> **`15.5.29`** (official `backport` LTS release; installed without `npm audit fix --force`).
- **`react` / `react-dom`:** `18.3.1` -> **`18.3.1`** (unchanged; verified compatible with `next@15.5.29` `peerDependencies`).
- **`exceljs`:** `4.4.0` -> **`4.4.0`** (unchanged; avoided `--force` downgrade to `3.4.0`).
- **Config Adjustment:** [next.config.js](file:///D:/Project/AIA_ERP/next.config.js) updated to top-level `serverExternalPackages` and `outputFileTracingIncludes` (replacing deprecated `experimental.*` keys in Next 15).

---

## 2. Security Advisory Assessment (`npm audit --omit=dev`)
- **Before (`next@14.2.35`):** `4` advisories (`1 critical`, `1 high`, `2 moderate`) — including **26 direct `next` advisories** (`GHSA-pc58-hwjq-p385`, `GHSA-2464-fhr4-w9xw`, `GHSA-p293-qw3h-jr36`, `GHSA-2xp9-vwfh-vxw4`, `GHSA-p3m5-59mp-jv5r`, `GHSA-q4gf-8mx6-v5v3`, `GHSA-8h8q-6873-q5fj`, etc.).
- **After (`next@15.5.29`):**
  - **Resolved:** **All 26 direct `next` advisories (0 remaining `next` vulnerabilities; 0 critical vulnerabilities).**
  - **Remaining (4 total: 1 high, 3 moderate):**
    1. `postcss <=8.5.22` (transitive inside `node_modules/next/node_modules/postcss`, **High**: `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849`) — build-time CSS/sourceMap parsing; not exposed to untrusted runtime CSS input in AVEN360; upstream fix requires `next@16.5.0`.
    2. `uuid <11.1.1` (transitive via `exceljs@4.4.0`, **Moderate**: `GHSA-w5hq-g745-h8pq`) — `v3/v5/v6` buffer bounds check.

---

## 3. Changed-File Inventory (Phase 7 Security & Optimization Closure)
- [package.json](file:///D:/Project/AIA_ERP/package.json), [package-lock.json](file:///D:/Project/AIA_ERP/package-lock.json) — `next@15.5.29` upgrade.
- [next.config.js](file:///D:/Project/AIA_ERP/next.config.js) — Next 15 `serverExternalPackages` & `outputFileTracingIncludes`.
- [lib/auth.ts](file:///D:/Project/AIA_ERP/lib/auth.ts), [app/api/auth/login/route.ts](file:///D:/Project/AIA_ERP/app/api/auth/login/route.ts) — Layered corporate NAT IP rate limiting.
- [app/page.tsx](file:///D:/Project/AIA_ERP/app/page.tsx), [components/Header.tsx](file:///D:/Project/AIA_ERP/components/Header.tsx), [components/RecordPresenceBanner.tsx](file:///D:/Project/AIA_ERP/components/RecordPresenceBanner.tsx), [app/globals.css](file:///D:/Project/AIA_ERP/app/globals.css) — Fixed application shell, ultra-compact Quick Actions header, lazy workspace loading, mobile-first rules.
- [app/api/upload/route.ts](file:///D:/Project/AIA_ERP/app/api/upload/route.ts), [app/api/finance/dashboard/route.ts](file:///D:/Project/AIA_ERP/app/api/finance/dashboard/route.ts), [app/api/finance/reports/route.ts](file:///D:/Project/AIA_ERP/app/api/finance/reports/route.ts), [app/api/departments/route.ts](file:///D:/Project/AIA_ERP/app/api/departments/route.ts) — Permission hardening.

---

## 4. Corporate Office NAT IP Rate-Limit Implementation & Tests
- **Design ([lib/auth.ts](file:///D:/Project/AIA_ERP/lib/auth.ts), [app/api/auth/login/route.ts](file:///D:/Project/AIA_ERP/app/api/auth/login/route.ts)):**
  - Per-account (`trimmedEmail`) lockout preserved at **`5` failed attempts** (5-minute cooldown).
  - Shared IP (`ip:<clientIp>`) lockout raised to **`25` failed attempts** (5-minute cooldown), using `extractTrustedIp()` spoofing protection, PostgreSQL `login_attempts` persistence, and `logAudit` logging — zero permanent IP exemptions and zero account-existence disclosure.
- **Verification (`test-nat-rate-limit.mjs`):**
  - `6` legitimate employees on the same NAT IP (`198.51.100.42`) each made 1 typo, then all `6` logged in (`200 OK`, `0` false lockouts).
  - `5` failed attempts on `test_staff` locked that account (`429` on 6th attempt).
  - `25` failed attempts across distinct emails from `203.0.113.99` locked that IP (`429` on 26th attempt).

---

## 5. Root Cause of Previous 25-User Timeouts & Post-Upgrade Sustained Load Results
- **Root Cause of Previous 4 Timeouts (`25` users):** Pool contention against `PG_POOL_MAX=15` (`lib/db.ts`) combined with simultaneous cold-JIT `AbortSignal.timeout(15000)` waits during the initial 25-user spike.
- **Post-Upgrade `next@15.5.29` Sustained Load (`phase7-corrected-sustained-load.mjs`, 50 independent employees across all 6 canonical roles including `Store`):**
  - **5 employees (`93s`):** `126` reqs (`200: 126`) | `avg=22 ms`, `P95=71 ms`, `P99=202 ms` | **`0` 429s, `0` 5xx, `0` timeouts** | `pgConns=2` | `expiredPresenceCleaned=true`.
  - **10 employees (`93s`):** `260` reqs (`200: 260`) | `avg=18 ms`, `P95=52 ms`, `P99=185 ms` | **`0` 429s, `0` 5xx, `0` timeouts** | `pgConns=3` | `expiredPresenceCleaned=true`.
  - **25 employees (`94s`):** `649` reqs (`200: 649`) | `avg=25 ms`, `P95=102 ms`, `P99=281 ms` | **`0` 429s, `0` 5xx, `0` timeouts** | `pgConns=5` | `expiredPresenceCleaned=true`.
  - **50 employees (`184s`):** `2,539` reqs (`200: 2539`) | `avg=22 ms`, `P95=51 ms`, `P99=331 ms` | **`0` 429s, `0` 5xx, `0` timeouts** | `pgConns=10` | `expiredPresenceCleaned=true` | `rssMb=72 MB` | **`duplicateQuotes=0`**.

---

## 6. Performance & Fixed-Header Comparison (`next@15.5.29` vs. Baseline)
- **Page `/` JS:** `336 kB` (orig) -> `85.8 kB` (Next 14 opt) -> **`87.4 kB`** (`next@15.5.29`, `-74.0%`).
- **First Load JS:** `433 kB` (orig) -> `183 kB` (Next 14 opt) -> **`200 kB`** (`next@15.5.29`, `-53.8%`).
- **Cold Load (`1440px`):** `1718 ms` (orig) -> `1153 ms` (Next 14 opt) -> **`971 ms`** (`next@15.5.29`, `-43.5%`).
- **Login-to-Dashboard:** `2380 ms` (orig) -> `1927 ms` (Next 14 opt) -> **`1415 ms`** (`next@15.5.29`, `-40.5%`).
- **Login API Calls:** `25` -> **`5`** (`0` duplicates).
- **Fixed Header (`afterTop` after 400px scroll):** **`0 px`** on both desktop (`66px` height) and mobile `375px` (`73px` height, `horizOverflow: false`).

---

## 7. Complete Regression, Protected Files & PDF Visual Comparison (`next@15.5.29`)
- **`npm run verify:protected`:** **PASS (`11/11`)**
- **`npx tsc --noEmit`:** **PASS (`0`)**
- **`npm run build`:** **PASS (`0`)**
- **Chromium PDF Visual Diff (`capture-4-pdfs.mjs` + `compare-before-after-pdfs.mjs`):** **PASS (`4/4`)** — `0%` body pixel diff and `0pt` text coordinate delta across Quotation (2p), PI (1p), TI (1p), and PO (1p).
- **All 13 Post-Upgrade Regression Suites:** `test-finance-e2e.mjs` (**44/44**), `test-adversarial-security.mjs` (**42/42**), `verify-domain-migration-dev.mjs` (**PASS**), `verify-technical-spec-profile-data-integrity.mjs` (**PASS**), `verify-phase2-pg19-concurrency.mjs` (**PASS**), `verify-phase3-ui-responsive-roles.mjs` (**PASS**, 14 viewports + 6 roles), `verify-phase4-rbac-lifecycle.mjs` (**PASS**), `verify-phase5-presence-nav-portability.mjs` (**PASS**), `verify-po-pdf-guard.mjs` (**PASS**), `verify-4-pdf-exports.mjs` (**PASS**), `verify-mail-consolidation-final.mjs` (**PASS**), `verify-mail-compose-scroll-and-drafts.mjs` (**PASS**), and `phase7-master-verify.mjs` (**PASS**) — all `EXIT=0`.

---

## 8. PostgreSQL 18.7 Rehearsal, Secure Staging & Remaining Blockers
- **PostgreSQL 18.7 (`rehearsal-v2-pg18`):** **Pending Owner Provisioning.** Procedure documented in [AVEN360_PG18_ISOLATED_REHEARSAL_PROCEDURE.md](file:///D:/Project/AIA_ERP/AVEN360_PG18_ISOLATED_REHEARSAL_PROCEDURE.md); do not create paid infra or touch production Neon without approval.
- **Secure Staging & Physical Mobile Acceptance:** **Pending Explicit Staging Deployment Approval** (`ALLOW_TEST_MAIL_MOCK=true`, `X-Robots-Tag: noindex`, isolated DB, no production OAuth refresh/Cloudinary mutations).
- **Rollback Procedure:** `git checkout -- package.json package-lock.json next.config.js && npm ci` restores `next@14.2.35` if needed; database rollback uses pre-migration Neon snapshot.

---

## 9. Final GO / NO-GO Recommendation
**CONDITIONAL NO-GO FOR PRODUCTION RELEASE** until:
1. Isolated **Neon PostgreSQL `18.7` (`rehearsal-v2-pg18`)** migration rehearsal (`010`–`012`) is executed and verified, and
2. Owner completes **physical mobile device acceptance** (Android Chrome / iOS Safari) on an approved isolated staging deployment.

**Awaiting isolated Neon `rehearsal-v2-pg18` connection/authorization and staging approval.**
