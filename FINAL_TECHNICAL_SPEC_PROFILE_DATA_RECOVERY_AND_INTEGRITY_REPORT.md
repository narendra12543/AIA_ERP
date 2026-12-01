# AVEN Master ERP / Aven360 — Technical Specification Profile Data Recovery & Integrity Report

**Project:** Aven360 ERP (`D:\Project\AIA_ERP`)
**Production URL:** `https://erp.avenautomation.in`
**Date:** `2026-12-01`
**Production DB Write Status:** **COMPLETED — Transactional Recovery Committed (`18` Profiles Inserted, `19` Total in Neon)**

---

## 1. Confirmed Root Cause

1. **Primary Root Cause (Why all 18 profiles disappeared after creating `PUF-Wall Panel  room with 4 side`):**
   - Read-only inspection of Neon PostgreSQL `spec_profiles` and `audit_logs` confirmed that the 18 standard profiles had **never been seeded into Neon `spec_profiles`** (`0` rows prior to `2026-12-01T07:09:56.752Z`, zero delete audit logs).
   - Previously, `app/page.tsx` initialized React state `specProfiles` with the 18 in-memory fallback profiles from `initialData.spec_profiles` (`lib/sample-data.ts`) and only replaced them if `sData.length > 0` (`if (Array.isArray(sData) && sData.length > 0) setSpecProfiles(sData)`).
   - Because Neon `spec_profiles` had `0` rows, `GET /api/spec-profiles` returned `[]` (`length === 0`), so the UI kept showing the 18 in-memory profiles—masking the empty database table.
   - When the user created `PUF-Wall Panel  room with 4 side`, `POST /api/spec-profiles` inserted **1 row** (`id = "puf_wall_panel__room_with_4_side"`) into Neon.
   - On the next load/refresh, `GET /api/spec-profiles` returned `[PUF-Wall Panel  room with 4 side]` (`length === 1 > 0`), replacing the 18 in-memory profiles in React state and leaving only **"1 Standards"**.
2. **Secondary Root Causes Found & Fixed:**
   - **Collision-Prone IDs & Overwrite Upsert:** `POST /api/spec-profiles` (`create_profile`) generated `name.toLowerCase().replace(/[^a-z0-9]/g, "_")` with `ON CONFLICT (id) DO UPDATE`, risking silent overwrites on similar names.
   - **Duplicate-Looking Spec Names (`Top Sheet` / `Top Sheet :`, `Puf Thickness` / `Puf Thickness:`):** `SpecProfilesView.tsx` had no normalized duplicate check (whitespace, case, trailing colon) and `handleSaveSpec` sent `POST` (`add_spec`) even when editing an existing spec key, leaving old keys behind.
   - **Missing `useEffect` Prop Sync & Error Rollback:** `SpecProfilesView` did not sync `initialProfiles` changes on Global Refresh and updated local state before confirming `res.ok`.

---

## 2. Current Production Data Status & Backup

- **Backup File:** `neon_spec_profiles_backup_2026-12-01T07-37-42-837Z.json` (timestamped read-only snapshot of Neon `spec_profiles`).
- **Existing Production Profile Count:** `1` (`PUF-Wall Panel  room with 4 side`, `id: "puf_wall_panel__room_with_4_side"`, `8` spec parameters).
- **Recoverable Historical Profile Count:** `18`
- **Recovery Source:** Authoritative `D:\Project\AIA_ERP\data\spec_profiles.json` (`18` standard product profiles, matching `initialSpecProfiles` in `lib/sample-data.ts`).
- **Missing Profile Names (18):**
  1. `Motorised Sliding Gate`
  2. `Manual Sliding Gate`
  3. `Fabric Foldup Shutter (Door)`
  4. `Manual Sliding Gate Converted into Motorised Sliding Gate`
  5. `Incline Belt Conveyor`
  6. `Inclined Belt Conveyor with Horizontal Discharge`
  7. `Horizontal Belt Conveyor`
  8. `Motorised safety sliding door`
  9. `Motorised Telescopic Gate`
  10. `Motorised safety sliding gate`
  11. `Parking Boom Barrier`
  12. `RFID Reader – 15 Mtr Range`
  13. `Access Controller`
  14. `RFID Tag`
  15. `RFID Pole`
  16. `Safety Loop`
  17. `Installation / Integration / Utility Setup / Training`
  18. `Motorized rolling shutter`

---

## 3. Executed Transactional Production Recovery & Post-Recovery Verification

- **Executed Operation:** Single PostgreSQL transaction (`BEGIN ... COMMIT` via SSL `rejectUnauthorized: true`) inserting the `18` missing original profiles from `D:\Project\AIA_ERP\data\spec_profiles.json` using their original authoritative identifiers (`prof_2` .. `prof_20`) and `ON CONFLICT (id) DO NOTHING`, with normalized-name duplicate skipping.
- **Transaction Result:** `COMMITTED` — `Inserted: 18`, `Skipped: 0`.
- **Before / After Profile Count:** `1` -> `19` (`18` recovered + `1` existing `PUF-Wall Panel  room with 4 side`).
- **Source-to-DB Exact Verification:** `18/18` profiles matched `data/spec_profiles.json` (`222` total recovered specification parameters across the 18 profiles).
- **Existing PUF Panel Preservation Check:** `puf_wall_panel__room_with_4_side` (`PUF-Wall Panel  room with 4 side`, `8` parameters, `updated_at: 2026-12-01T07:09:56.752Z`) verified **100% unchanged**.
- **Idempotency Verification:** Simulated second-pass `INSERT ... ON CONFLICT (id) DO NOTHING` inside a rolled-back transaction confirmed `0` additional rows would be inserted.
- **Exact Inserted Records (`18`):**
  - `prof_2` — `Motorised Sliding Gate` (`21` specs)
  - `prof_3` — `Manual Sliding Gate` (`12` specs)
  - `prof_4` — `Fabric Foldup Shutter (Door)` (`14` specs)
  - `prof_5` — `Manual Sliding Gate Converted into Motorised Sliding Gate` (`16` specs)
  - `prof_6` — `Incline Belt Conveyor` (`11` specs)
  - `prof_7` — `Inclined Belt Conveyor with Horizontal Discharge` (`12` specs)
  - `prof_8` — `Horizontal Belt Conveyor` (`10` specs)
  - `prof_9` — `Motorised safety sliding door` (`25` specs)
  - `prof_10` — `Motorised Telescopic Gate` (`25` specs)
  - `prof_11` — `Motorised safety sliding gate` (`25` specs)
  - `prof_13` — `Parking Boom Barrier` (`13` specs)
  - `prof_14` — `RFID Reader – 15 Mtr Range` (`6` specs)
  - `prof_15` — `Access Controller` (`7` specs)
  - `prof_16` — `RFID Tag` (`2` specs)
  - `prof_17` — `RFID Pole` (`3` specs)
  - `prof_18` — `Safety Loop` (`8` specs)
  - `prof_19` — `Installation / Integration / Utility Setup / Training` (`4` specs)
  - `prof_20` — `Motorized rolling shutter` (`8` specs)
- **Safe Exact-ID Rollback Procedure:** If rollback is ever required, delete only the exact 18 inserted IDs (`DELETE FROM spec_profiles WHERE id IN ('prof_2','prof_3','prof_4','prof_5','prof_6','prof_7','prof_8','prof_9','prof_10','prof_11','prof_13','prof_14','prof_15','prof_16','prof_17','prof_18','prof_19','prof_20');`) rather than any wildcard pattern, restoring the exact pre-recovery snapshot in `neon_spec_profiles_backup_2026-12-01T07-37-42-837Z.json`.
- **Core Neon Database Persistence Audit (Read-Only):** Confirmed existing ERP master & transactional data is permanently stored in Neon PostgreSQL (`quotes`: `42`, `clients`: `32`, `company_info`: `1`, `spec_profiles`: `19`, `expense_claims`: `62`, `expense_categories`: `18`, `finance_orders`: `5`, `finance_transactions`: `63`, `finance_customer_payments`: `13`, `finance_accounts`: `2`, `mail_accounts`: `3`, `email_signatures`: `2`, `mail_messages_cache`: `109`, `users`: `1`, `audit_logs`: `141`, `erp_store`: `4`, `system_settings`: `1`).

---

## 4. Permanent Record-Level CRUD & Duplicate Validation Implemented

- **`app/api/spec-profiles/route.ts`:**
  - True PostgreSQL transactions (`BEGIN` / `COMMIT` / `ROLLBACK` via `getDbPool()`).
  - Collision-safe unique IDs (`sp_<slug>_<8hex>`), no `ON CONFLICT DO UPDATE` overwrite on `create_profile`, bulk array replacement blocked (`400`).
  - Record-level `create_profile`, `edit_profile`, `add_spec`, `edit_spec`, `delete_spec`, and `delete_profile` with `logAudit` audit trail and RBAC (`spec_profiles.view` / `spec_profiles.manage`).
  - Normalized duplicate spec-key detection (trims spaces, collapses repeated whitespace, case-insensitive, strips optional trailing `:`) within the same profile (`409 Conflict`), while allowing identical spec names across different profiles.
- **`components/SpecProfilesView.tsx`:**
  - Syncs `initialProfiles` via `useEffect`, updates state only after `res.ok` using authoritative server `profiles`, routes edits to `PUT`, adds Edit Profile & explicit Delete Profile confirmation modal showing the target profile name, and surfaces inline duplicate/error alerts.
- **`app/page.tsx`:**
  - Accepts authoritative `sData` arrays when `res.ok` and preserves existing state on failed API calls.

---

## 5. Verification Results

- **`verify-technical-spec-profile-data-integrity.mjs` (Isolated PGlite):** PASS (`1_LOAD_18_OK=true`, `2_3_CREATE_19TH_PRESERVES_18_OK=true`, `4_5_CREATE_20TH_OK=true`, `6_7_EDIT_PROFILE_OK=true`, `8_ADD_EDIT_SPEC_OK=true`, `9_NORMALIZED_DUPLICATE_PREVENTION_OK=true`, `10_12_EXPLICIT_DELETE_AND_RBAC_OK=true`).
- **`verify-aven360-monochrome-ui.mjs`:** PASS (`10` responsive widths, `6` roles RBAC, light/dark tokens, `aMail` dock).
- **Batch A (6/6 PASS):** `verify-lifetime-financial-year.mjs`, `verify-monthly-expense-reports.mjs`, `verify-loading-state-integrity.mjs`, `verify-mail-premium-refinements.mjs`, `verify-ai-polish-functional.mjs`, `verify-system-generated-document-footers.mjs`.
- **Batch B (4/4 PASS):** `verify-mail-compose-scroll-and-drafts.mjs`, `verify-mail-consolidation-final.mjs`, `verify-erp-performance-and-stability.mjs`, `verify-global-refresh.mjs`.
- **Batch C (5/5 PASS):** `verify-oauth-callback-fix.mjs`, `verify-po-pdf-guard.mjs`, `verify-visual-docs.mjs`, `verify-login-ui.mjs`, `verify-search-visibility.mjs`.
- **`npm run verify:protected`:** `11/11` PASS (unchanged hashes).
- **`npx tsc --noEmit` & `npm run build`:** PASS (exit `0`).

---

## 6. Exact Manual Git Bash Commands

```bash
cd /d/Project/AIA_ERP

git add \
  app/api/expenses/export-pdf/route.ts \
  app/api/mail/route.ts \
  app/api/mail/signatures/route.ts \
  app/api/spec-profiles/route.ts \
  app/globals.css \
  app/layout.tsx \
  app/page.tsx \
  components/Header.tsx \
  components/LoginScreen.tsx \
  components/MailCenter.tsx \
  components/Overview.tsx \
  components/Sidebar.tsx \
  components/SpecProfilesView.tsx \
  lib/permissions.ts \
  FINAL_PRODUCTION_SCHEMA_COMPATIBILITY_HOTFIX_REPORT.md \
  FINAL_AMAIL_BRANDING_AND_PRODUCTION_HOTFIX_REPORT.md \
  FINAL_AVEN360_PREMIUM_MONOCHROME_UI_REPORT.md \
  FINAL_TECHNICAL_SPEC_PROFILE_DATA_RECOVERY_AND_INTEGRITY_REPORT.md

git status --short

git commit -m "fix: permanent record-level spec profile CRUD, Aven360 monochrome UI, and Neon schema hotfix"

git push origin main
```
