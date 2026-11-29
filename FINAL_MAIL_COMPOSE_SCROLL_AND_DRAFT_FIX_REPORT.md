# AVEN Master ERP — Mail Center Compose Scroll & Save Draft Fix Report

## 1. Root Cause of Desktop Compose Scrolling Bug
- **Symptom:** After the viewport-scoped desktop Mail Center layout (`lg:h-screen lg:overflow-hidden`), opening Compose clipped the bottom half of the form (editor body, signature, `Attach PDF`, and Options) with no vertical scrolling.
- **Actual Root Cause:** Inside `ACTIVE MAIL VIEW CONTAINER` (`flex-col lg:min-h-0`), the Compose card (`components/MailCenter.tsx`) used `rounded-xl overflow-hidden` without `flex-1 min-h-0` or an internal scroll container. Flexbox defaulted to `flex-shrink: 1`, shrinking the card to the viewport height while `overflow-hidden` clipped the lower Compose sections.
- **Targeted Fix (`components/MailCenter.tsx`):**
  - Scoped `lg:overflow-hidden` on `ACTIVE MAIL VIEW CONTAINER` for `activeTab === "inbox" || activeTab === "compose"`.
  - Converted the Compose panel (`data-testid="mail-compose-panel"`) to `flex flex-col lg:flex-1 lg:min-h-0 overflow-hidden`.
  - Pinned the Compose action toolbar (`Send`, `Save Draft`, `Discard`, `Options`, `Preview Email`) with `shrink-0`.
  - Wrapped all Compose fields (Options, From/To/Cc/Bcc/Subject, formatting toolbar, editor, signature, `Attach PDF`) inside `data-testid="mail-compose-scroll"` (`flex-1 min-h-0 overflow-y-auto overscroll-contain`).
  - Preserved the 3-panel Inbox layout (`ZohoMailboxWorkspace.tsx`) untouched.

## 2. Root Cause of `Failed to save email draft.`
- **Symptom:** Clicking `Save Draft` in production returned `500` (`Failed to save email draft.`).
- **Actual Root Cause:**
  1. `email_drafts` in `002_enterprise_upgrade.sql` / `lib/db.ts` defines `user_id VARCHAR(100) NOT NULL` and `quote_ref VARCHAR(100)` (plus `mailbox_id` from `009_zoho_multi_account_mail_and_signatures.sql`), whereas `app/api/mail/drafts/route.ts` ran `INSERT INTO email_drafts (id, quotation_no, document_type, ..., updated_by, ...)` **without `user_id`**, violating the `NOT NULL` constraint and referencing columns not guaranteed to exist.
  2. `app/api/mail/route.ts` queried `quotation_no`, `document_type`, `updated_by` in `Promise.all(...)` without `export const dynamic = "force-dynamic"`, causing Next.js build-time static prerendering / schema mismatch issues.
- **Targeted Fix (Zero DB Migrations):**
  - Added `lib/mail-drafts.ts` (`getEmailDraftsColumns()`) to inspect `information_schema.columns` for `email_drafts` and dynamically map `user_id`, `mailbox_id`, `quotation_no`/`quote_ref`, `document_type`, `updated_by`.
  - Updated `app/api/mail/drafts/route.ts`:
    - Allows incomplete drafts (empty `To`, empty `Subject`, partial body, recipients-only, attachments-only); rejects only completely blank forms (`400`).
    - Validates `mailbox_id` via `authorizeMailboxAction(..., "read")` and enforces draft ownership on update/delete for non-Admin users (`403`).
  - Updated `app/api/mail/route.ts`: added `export const dynamic = "force-dynamic"`, `revalidate = 0`, schema-aware `email_drafts` `SELECT`, and sequential/isolated query execution.
  - Updated `components/MailCenter.tsx`: added single-flight `savingDraftRef` + `savingDraft` loading state (`Saving...`, disabled during request, reset in `finally`), `cache: "no-store"` + transient retry fallback in `fetchMailData()`, and full restoration of `mailbox_id`, `toChips`, `ccEmails`, `bccEmails`, `subject`, `quotation_no`, `document_type`, and `body_html` when clicking `Resume`.

## 3. Exact Modified & Added Files
- **New:** `lib/mail-drafts.ts`, `FINAL_MAIL_COMPOSE_SCROLL_AND_DRAFT_FIX_REPORT.md`
- **Modified:** `app/api/mail/drafts/route.ts`, `app/api/mail/route.ts`, `components/MailCenter.tsx`

## 4. Compose Scroll & Draft Verification (`verify-mail-compose-scroll-and-drafts.mjs`)
- `DESKTOP_COMPOSE_SCROLL_OK=true` (`scrollHeight: 1089`, `clientHeight: 573`, `before: 0`, `after: 516`, `windowY: 0`, `attachVisible: true`)
- `COMPOSE_BOTTOM_SECTION_REACHABLE=true`
- `INCOMPLETE_DRAFT_SAVE_OK=true` (empty `To`, empty `Subject`, partial body saved cleanly)
- `DUPLICATE_DRAFT_PREVENTION_OK=true` (rapid double-click on `Save Draft` sent `1` `POST /api/mail/drafts`)
- `DRAFT_CREATE_AND_UPDATE_OK=true` (re-saving updated existing draft in place, `1` record in `ERP Drafts`)
- `DRAFT_REOPEN_CONTENT_PRESERVED=true` (`Resume` restored subject & body)
- `SEND_VALIDATION_PRESERVED=true` (`Send` without `To` still rejected)
- `GLOBAL_REFRESH_COMPOSE_PRESERVED=true`
- `DRAFT_FAILURE_RECOVERY_OK=true` (`500` error showed banner, re-enabled `Save Draft`, preserved form inputs)
- `MOBILE_COMPOSE_REGRESSION_OK=true` (`280px–430px` zero horizontal overflow)
- `DRAFT_MAILBOX_ISOLATION_OK=true` (cross-user draft overwrite returned `403`)
- `INDEPENDENT_INBOX_SCROLL_PRESERVED=true`
- Screenshots captured in artifact directory: `mail_compose_desktop_scrolled.png`, `mail_compose_mobile_375.png`

## 5. Build, Protected Files & Full Regression Suite Results
- `npm run verify:protected`: **PASSED** (`11/11 locked files match baseline SHA-256`, `exit 0`)
- `npx tsc --noEmit`: **PASSED** (`exit 0`)
- `npm run build`: **PASSED** (`exit 0`, including `prebuild`)
- `verify-mail-compose-scroll-and-drafts.mjs`: **PASSED** (`exit 0`)
- `verify-mail-consolidation-final.mjs`: **PASSED** (`exit 0`, `PERF_MAIL_CENTER_DEFAULT_INBOX_MS=92`)
- `verify-erp-performance-and-stability.mjs`: **PASSED** (`exit 0`, `SIX_ROLES_RBAC_AND_REFRESH_OK=true`)
- `verify-global-refresh.mjs`: **PASSED** (`exit 0`)
- `verify-oauth-callback-fix.mjs`: **PASSED** (`12/12`, `exit 0` with isolated test env)
- `verify-po-pdf-guard.mjs`: **PASSED** (`exit 0`)
- `verify-visual-docs.mjs`: **PASSED** (`exit 0`)
- `verify-login-ui.mjs`: **PASSED** (`exit 0`)
- `verify-search-visibility.mjs`: **PASSED** (`exit 0`)

## 6. Limitations
- Local verification ran against isolated PGlite + Next.js (`127.0.0.1:3050`). Live Neon PostgreSQL `email_drafts` save/resume and Vercel production smoke-test should be confirmed after deployment.
- Note: `verify-*.mjs` scripts live in the external scratch directory outside `D:\Project\AIA_ERP`.

## 7. Exact Manual Git Bash Commands (Not Executed Automatically)
```bash
cd /d/Project/AIA_ERP
git add \
  app/api/mail/drafts/route.ts \
  app/api/mail/route.ts \
  components/MailCenter.tsx \
  lib/mail-drafts.ts \
  FINAL_MAIL_COMPOSE_SCROLL_AND_DRAFT_FIX_REPORT.md
git commit -m "fix: enable independent desktop Mail Compose scrolling and schema-safe Save Draft persistence"
git push origin main
```
