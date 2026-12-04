# AVEN360 Enterprise V2.0 — Phase 7 Final Performance, Mobile Usability & Fixed Application Shell Closure Report

**Branch:** `development` (`D:\Project\AIA_ERP`) — **Not committed, pushed, merged, or deployed**  
**Date:** `2026-12-03`  
**Production Domain:** `https://aven360.avenautomation.in`  

---

## 1. Root Causes of System Slowness & Mobile Difficulty (Profiled Before Changes)
Production-mode profiling (`next start` on isolated PostgreSQL 19.0 `127.0.0.1:55433`) identified four primary root causes:
1. **Oversized Initial JS Bundle (`433 kB` First Load JS / `336 kB` `/` page):** `app/page.tsx` statically imported every workspace (`Overview`, `QuotationSystem`, `PurchaseOrdersWorkspace`, `FinanceOperationsView`, `StaffPortalView`, `MailCenter` + TipTap editor, `AdminSettingsView`) and all 4 modals upfront.
2. **Duplicate & Eager Login API Waterfall (`25` API calls on login):** `loadPersistentData()` fired `/api/spec-profiles` and `/api/users` eagerly at login regardless of active view, alongside overlapping mount fetches.
3. **Unfixed Application Shell (`min-h-screen` body scrolling):** `#screen_app_root` scrolled at the document body level on every view except desktop `aMail`, causing `<Header />` to scroll completely off-screen (`afterTop: -400` on both desktop and mobile).
4. **Mobile Input & Viewport Friction:** Multi-row header height, small mobile input font sizes (`<16px` triggering iOS auto-zoom), and missing safe-area bottom padding.

---

## 2. Exact Changed Files in This Closure Pass
- [app/page.tsx](file:///D:/Project/AIA_ERP/app/page.tsx) — Converted 7 workspaces & 4 modals to `next/dynamic`; added `loadPersistentInFlightRef` deduplication; deferred `spec-profiles`/`users` until needed; scoped `handleGlobalCoreRefresh` (Quick Refresh) to active workspace datasets; implemented fixed `h-dvh overflow-hidden` shell with dedicated `workspace-scroll-container`.
- [components/Header.tsx](file:///D:/Project/AIA_ERP/components/Header.tsx) — Implemented the mandatory ultra-compact Quick Actions row (`ArrowLeft | RefreshCw`, `14px` icons, `22px` desktop height, `gap-2`, no labels/borders/backgrounds) directly above `Menu | Aven360 ERP`; removed duplicate right-side refresh button.
- [components/RecordPresenceBanner.tsx](file:///D:/Project/AIA_ERP/components/RecordPresenceBanner.tsx) — Added shallow-equality signature check (`lastSigRef`) so unchanged 12-second presence heartbeats trigger zero React re-renders.
- [app/globals.css](file:///D:/Project/AIA_ERP/app/globals.css) — Added `#screen_app_root`-scoped mobile-first rules (`max-width: 767px`) for `16px` input font size, `44px` touch targets, `90dvh` scrollable dialogs, and `env(safe-area-inset-bottom)` without affecting `.a4-sheet` or `#dedicated_print_root`.

---

## 3. Measurable Before-and-After Performance Comparison

| Metric | Before Optimization | After Optimization | Delta |
|---|---|---|---|
| **Page `/` JS Bundle** | `336 kB` | **`85.8 kB`** | **`-74.5%`** |
| **First Load JS (`/`)** | `433 kB` | **`183 kB`** | **`-57.7%`** |
| **Cold Load (`1440px`)** | `1718 ms` | **`1153 ms`** | **`-32.9%`** |
| **Login-to-Dashboard** | `2380 ms` | **`1927 ms`** | **`-19.0%`** |
| **API Calls on Login** | `25` (with duplicates) | **`5`** (`0` duplicates) | **`-80.0%`** |
| **Desktop Header `top` after 400px scroll** | `-400 px` (scrolled off) | **`0 px` (stationary)** | **Fixed** |
| **Mobile `375px` Header `top` after 400px scroll** | `-400 px` (scrolled off) | **`0 px` (stationary)** | **Fixed** |
| **Mobile Horizontal Overflow** | `false` | **`false`** | Preserved |

### PostgreSQL `EXPLAIN ANALYZE` (Isolated PG 19.0)
- `quotes_list`: `4.291 ms` execution / `18.774 ms` planning.
- `finance_dashboard_orders`: `0.957 ms` execution / `12.425 ms` planning.
- `presence_lookup`: `0.491 ms` execution / `7.779 ms` planning.

---

## 4. Fixed Application Shell & Ultra-Compact Header Verification
- **Desktop (`1440x900`) & Mobile (`375x812`) Screenshots Verified:**
  - [perf_after_desktop_1440.png](file:///C:/Users/user/.gemini/antigravity/brain/1e04822f-1daf-42d2-a597-54b342b78751/perf_after_desktop_1440.png)
  - [perf_after_mobile_375_dash.png](file:///C:/Users/user/.gemini/antigravity/brain/1e04822f-1daf-42d2-a597-54b342b78751/perf_after_mobile_375_dash.png)
- Verified `quickRowAboveBrand: true` (`backTop: 8`, `brandTop: 28`), `headerHeight: 66px` desktop / `73px` mobile, and `windowScrollY: 0` during workspace scroll.
- Verified `#dedicated_print_root` and `.a4-sheet` remain completely isolated outside `#screen_app_root`.

---

## 5. Sustained Multi-User Load Testing (Corrected 50-Independent-Account Run)
Using **50 independent authorized employee accounts** (`usr_load_01`..`usr_load_50` across Sales, Accounts, Purchase, Staff, Admin) with realistic human intervals and stale-presence expiry probes (`>75s`):
- **5 concurrent employees (`93s`):** `141` reqs | `avg=32 ms`, `P95=111 ms`, `P99=221 ms` | `rateLimit429=0`, `server5xx=0`, `timeouts=0` | `pgConns=2` | `expiredPresenceCleaned=true`.
- **10 concurrent employees (`94s`):** `282` reqs | `avg=34 ms`, `P95=77 ms`, `P99=310 ms` | `rateLimit429=0`, `server5xx=0`, `timeouts=0` | `pgConns=3` | `expiredPresenceCleaned=true`.
- **25 concurrent employees (`94s`):** `560` reqs | `avg=116 ms`, `P95=475 ms`, `P99=1929 ms` | `rateLimit429=0`, `server5xx=0`, `timeouts=4` | `pgConns=16` | `expiredPresenceCleaned=true`.
- **50 concurrent employees (`304s` — 5 full minutes, 4× 75s expiry cycles):** `4,544` reqs (`4,304` `200 OK`, `240` expected RBAC `403`) | `avg=37 ms`, `P95=88 ms`, `P99=234 ms` | **`rateLimit429=0`**, **`server5xx=0`**, **`timeouts=0`** | `pgConns=13` | `expiredPresenceCleaned=true` | `rssMb=72 MB` | **`duplicateQuotes=0`**.
- **Shared Office NAT IP Rate-Limit Review (`lib/auth.ts`):** `checkRateLimit` locks after 5 failed attempts per email AND 5 failed attempts per `ip:<clientIp>`. Raising the IP-only failed-attempt threshold (e.g., to `25`) while keeping per-email lockout at `5` prevents 5 different office employees making 1 typo each from locking out the corporate NAT IP, without weakening brute-force protection.

---

## 6. Post-Optimization Regression, PDF Visual Diff & Build Gates
- **`npm run verify:protected`:** **PASS (`11/11`)**
- **`npx tsc --noEmit`:** **PASS (`0`)**
- **`npm run build`:** **PASS (`0`)**
- **Actual PDF Visual Diff (`capture-4-pdfs.mjs` + `compare-before-after-pdfs.mjs`):** **PASS (`4/4`)** — `0%` body pixel diff and `0pt` text coordinate delta across Quotation (2p), PI (1p), TI (1p), and PO (1p).
- **Regression Suites Re-Run After Optimization:**
  - `verify-phase1-security.mjs`: **PASS** (`0`)
  - `test-adversarial-security.mjs`: **42/42 PASS** (`0`)
  - `test-finance-e2e.mjs`: **44/44 PASS** (`0`)
  - `verify-afinance-unit-costing.mjs`: **8/8 PASS** (`0`)
  - `verify-afinance-10point-final.mjs`: **PASS** (`0`)
  - `verify-domain-migration-dev.mjs`: **PASS** (`0`)
  - `verify-technical-spec-profile-data-integrity.mjs`: **PASS** (`0`)
  - `verify-phase2-pg19-concurrency.mjs`: **PASS** (`0`)
  - `verify-phase3-ui-responsive-roles.mjs`: **PASS** (`0`, 14 viewports + 6 roles)
  - `verify-phase4-rbac-lifecycle.mjs`: **PASS** (`0`)
  - `verify-phase5-presence-nav-portability.mjs`: **PASS** (`0`)
  - `verify-po-pdf-guard.mjs`: **PASS** (`0`)
  - `verify-mail-consolidation-final.mjs`, `verify-mail-compose-scroll-and-drafts.mjs`, `verify-mail-premium-refinements.mjs`: **PASS** (`0`)
  - `verify-4-pdf-exports.mjs`: **PASS** (`0`)
  - `phase7-master-verify.mjs`: **PASS** (`0`)

---

## 7. Remaining Release Blockers & Final GO/NO-GO Recommendation
**Recommendation:** **CONDITIONAL NO-GO FOR IMMEDIATE `main` MERGE TODAY** until:
1. **PostgreSQL `18.7` Rehearsal (`P0`):** Migrations `010`, `011`, and `012` must be rehearsed on an isolated Neon `18.7` branch snapshot (local host has PG `19.0` only).
2. **Next.js Security Upgrade Decision (`P0/P1`):** `next@14.2.35` carries critical/high `npm audit` advisories requiring owner approval for a controlled major upgrade (`15.5.29+` or `16.5.0+`) or formal interim risk acceptance on Vercel.

**Awaiting explicit owner approval before any commit, push, merge, migration, or deployment.**
