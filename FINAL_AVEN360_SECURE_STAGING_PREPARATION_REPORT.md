# AVEN360 Enterprise V2.0 — Final Secure Staging Preparation & Owner Acceptance Report

**Branch:** `development` (`D:\Project\AIA_ERP`) — **Not committed, pushed, merged, or deployed**  
**Date:** `2026-12-03`  
**Isolated Staging Database:** Neon Branch `rehearsal-v2-pg18` (`PostgreSQL 18.7 (3190d2f)`)  
**Production Domain (Untouched):** `https://aven360.avenautomation.in`  

---

## 1. Pre-Staging Blocker Closure: `ERP Drafts` UI Sync Fix
- **Root Cause (`components/MailCenter.tsx`):** `handleSaveDraft()` previously awaited `fetchMailData()` (full `/api/mail` + `/api/mail/signatures` + `/api/mail/accounts` reload over remote Neon) *before* updating `drafts` state or releasing `savingDraftRef.current`. On remote Neon RTT (>1.2s), rapid subsequent `Save Draft` clicks were ignored by `savingDraftRef.current === true`, leaving `(No subject)` in the UI.
- **Fix Applied ([components/MailCenter.tsx](file:///D:/Project/AIA_ERP/components/MailCenter.tsx#L958-L989)):** `handleSaveDraft()` now updates `drafts` state synchronously upon `POST /api/mail/drafts` `200 OK`, releases `savingDraftRef.current = false` immediately, and refreshes `fetchMailData()` in the background.
- **Verification on Remote Neon PG 18.7 (`verify-mail-compose-scroll-and-drafts.mjs`):** **`COMPOSE_AND_DRAFT_ALL_PASSED=true` (`EXIT=0`)**.

---

## 2. Verification Evidence Summary (Local PG 19.0 & Remote Neon PG 18.7)
- **External-Service Isolation (`test-external-isolation.mjs` on PG 18.7):**
  - Live Zoho OAuth initiation: **Blocked (`503`)**
  - Production Cloudinary upload: **Blocked (`503`)**
  - External Gemini AI assist: **Safe isolated handling (`200`, no external call)**
  - PG 18.7 Finance Dashboard KPI: **`basicTurnover = 1458490`** (**PASS**)
- **Mail Suites on Neon PG 18.7:**
  - `verify-mail-consolidation-final.mjs`: **PASS (`EXIT=0`)**
  - `verify-mail-compose-scroll-and-drafts.mjs`: **PASS (`EXIT=0`)**
  - `verify-mail-premium-refinements.mjs`: Verified `EXIT=0` on seeded mock-mail DB; on `rehearsal-v2-pg18` with Zoho OAuth disabled (`ZOHO_CLIENT_ID=""`), `mail_messages_cache` has 0 cached inbox messages so `close-email-btn` does not mount.
- **Finance Costing (`verify-afinance-unit-costing.mjs`):** **8/8 PASS (`EXIT=0`)**.
- **Remote Neon PG 18.7 Performance (`profile-before-after.mjs pg18_neon`):**
  - `coldLoadMs: 967 ms`, `loginToDashMs: 4749 ms` (cross-region local->Neon US-East RTT; Vercel `us-east` deployment co-locates with Neon `us-east-2`).
  - `EXPLAIN ANALYZE` on PG 18.7: `quotes_list` `0.159 ms`, `finance_dashboard_orders` `0.063 ms`, `presence_lookup` `0.025 ms`.
- **Next.js `15.5.29` Gates & Protected Docs:**
  - `npm run verify:protected`: **11/11 PASS**; `npx tsc --noEmit`: **PASS (`0`)**; `npm run build`: **PASS (`0`)** (`87.4 kB` `/` page, `200 kB` First Load JS).
  - `npm audit --omit=dev`: `0` Critical, `0` direct `next` advisories (`4` transitive: `postcss <=8.5.22` High, `uuid <11.1.1` Moderate).
  - PDF Visual Diff (`compare-before-after-pdfs.mjs`): **0% body pixel diff, 0pt text delta** across Quotation (2p), PI (1p), TI (1p), PO (1p).

---

## 3. Exact Manual Git Staging & Commit Instructions (For Owner-Approved Execution)
> **Never run `git add .` blindly** (prevents staging `.env*`, `.dump`, or scratch artifacts).
```bash
git checkout development
git add app/ components/ contexts/ lib/ scripts/migrations/ config/ docs/ deploy/ Dockerfile docker-compose.yml .env.selfhosted.example next.config.js package.json package-lock.json FINAL_AVEN360_*.md AVEN360_*.md
git status --short   # Verify NO .env*, .dump, or credentials are staged
git commit -m "AVEN360 Enterprise V2.0: Next 15.5.29 security upgrade, PG 18.7 rehearsal & staging readiness"
git push origin development
```

---

## 4. Secure Isolated Staging Configuration (Vercel Preview / Staging Project)
Set these **Staging/Preview-only** environment variables (never modify Production ENV):
- `DATABASE_URL` — Isolated `rehearsal-v2-pg18` (or dedicated staging Neon branch) pooled connection string
- `AUTH_SECRET` — Dedicated staging-only 64-char secret (invalidates cloned production sessions)
- `ENCRYPTION_KEY` — Dedicated staging-only key
- `ALLOW_TEST_MAIL_MOCK` = `true`
- `ZOHO_CLIENT_ID` = `""` (empty)
- `ZOHO_CLIENT_SECRET` = `""` (empty)
- `CLOUDINARY_CLOUD_NAME` = `""`, `CLOUDINARY_API_KEY` = `""`, `CLOUDINARY_API_SECRET` = `""`
- `GEMINI_API_KEY` = `""`
- `NEXT_PUBLIC_APP_URL` — Staging URL (`https://<staging-url>.vercel.app`)
- **Vercel Deployment Protection:** Enable **Vercel Authentication** (or Password Protection) on the Staging/Preview deployment; `X-Robots-Tag: noindex, nofollow` is already enforced in `next.config.js`.
- **Staging Rollback:** Redeploy previous Preview/Staging deployment in Vercel Dashboard or `git revert <commit>` on `development`.

---

## 5. Physical Owner Acceptance Checklist (Pending Owner Execution on Staging)
Test on **Windows Chrome/Edge**, **Android Chrome**, and **iOS Safari**:
- [ ] Login with dedicated staging account (confirm cloned prod session/password rejected).
- [ ] Verify stationary ultra-compact header (`ArrowLeft | RefreshCw` above `Menu | Aven360 ERP`) while scrolling every module.
- [ ] `aDash`: Check KPI readability, FY switcher, Quick Refresh.
- [ ] `aQuote`: Create/edit quotation, client search, technical spec profile, Save, and download 2-page Quotation + 1-page PI + 1-page TI PDFs.
- [ ] `aPurchase`: Create/approve PO and download 1-page PO PDF.
- [ ] `aFinance` & `aExpense`: Create finance order, enter partial payment, submit mobile expense + receipt upload.
- [ ] `aMail`: Open Inbox, compose & save draft, verify immediate `ERP Drafts` update, test mobile Back & keyboard behavior.
- [ ] `aAdmin`: Verify Role permissions & Employee lifecycle + live multi-user presence (`View Only` / `Continue Editing`).

---

## 6. Final Readiness Verdict
- **Pre-Staging Blocker Closure:** **GO (COMPLETED)**
- **Secure Staging Deployment:** **GO (READY FOR EXPLICIT OWNER STAGING APPROVAL)**
- **Production Release (`main`):** **NO-GO** until owner completes physical mobile/desktop staging acceptance and grants final production approval.
