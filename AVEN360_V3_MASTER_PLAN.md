# AVEN360 V3 — Complete Integrated Enterprise ERP Master Plan

- **Baseline Branch / Commit**: `main` @ `513cdef` (`Release AVEN360 Signature Adaptive Liquid Glass UI`)
- **Production Baseline URL**: `https://aven360.avenautomation.in`
- **Database Baseline**: PostgreSQL 18.7 (Neon) with migrations `002`–`017` already applied
- **Protected PDF Baseline**: `npm run verify:protected` (`11/11` files matched SHA-256 baseline at commit `513cdef`)

## 1. Existing Functionality Reused (V1–V2.2)
- **Authentication & Security**: WebAuthn Passkeys (`@simplewebauthn`), TOTP MFA, trusted device approvals (`device-trust.ts`, `device-credential.ts`), tab sessions, step-up modals, RBAC (`permissions.ts`, `role-templates.ts`, `roles`), onboarding invitations (`user_invitations`), DLP (`dlp.ts`, `enterprise_share_links`), workspace recovery drafts (`draft-recovery.ts`).
- **Core Modules**: `Overview` (`aDash`), `QuotationSystem` (`aQuote`, PI, TI — protected), `PurchaseOrdersWorkspace` + `PurchaseOrderForm` (`aPurchase` — PDF protected), `FinanceOperationsView` (`aFinance`), `StaffPortalView` (`aExpense`/`aStore`), `MailCenter` + `ZohoMailboxWorkspace` (`aMail`), `MailCampaignsView` (Brevo campaigns), `ConnectWorkspace` + `CalendarWorkspace` (`aConnect`), `AdminSettingsView` (`aAdmin`), `PersonalSettingsWorkspace` (`aSettings`), `HelpWorkspace` (`aHelp`).
- **Shared UI & Services**: Adaptive Liquid Glass UI tokens (`app/globals.css`, `lib/design-system.ts`), `Sidebar`, `Header`, `MobileNavCapsule`, `company_profiles`, `company_document_counters`, `erp_notifications`, `job_queue.ts` (`background_jobs`), `feature-flags.ts`, `storage.ts` (Cloudinary/local).

## 2. Missing V3 Capabilities & Upgrades
1. **Shared Foundation (Phase 1)**: Single shared navigation registry, permission-aware grouped sidebar (`Home`, `Sales`, `Operations`, `Finance`, `People`, `Communication`, `Administration` + `aSettings`/`aHelp` + monochrome Growth/Vision mark), paginated debounced Ctrl/Cmd+K global search API, unified cross-module record linking & timeline service, shared `erp_tasks`, centralized Approval Centre, configurable business settings & concurrency-safe entity counters.
2. **Procurement & Inventory (Phase 2)**: Remove Admin auto-approve bypass on Purchase Orders (explicit Admin-only approval bound to version), Quick & Advanced Procurement modes (`Purchase Requisitions`, `RFQs`, `Supplier Quote Comparison`), Vendor 360 (`vendor_contacts`, KYC/bank isolation), `aStore` multi-warehouse Item/SKU Master, GRN partial receipts with transactional stock posting, Service Acceptance, Three-Way Invoice Matching, Purchase Returns.
3. **CRM & Unified Marketing (Phase 3)**: `aCRM` Lead/Enquiry pipeline, Customer 360 & deduplication (`clients`), Site Visit/Measurement logs, Unified `aMarketing` reusing Brevo Email Campaigns (`mail_campaigns`) + Manual WhatsApp (prefilled links, no fake delivery claims) + Official Meta WhatsApp Cloud API (disabled by default behind credentials, budgets & Admin approval).
4. **Projects & Manufacturing (Phase 4–5)**: `aProject` order-to-execution lifecycle (`Supply Only`, `Mfg & Installation`, `Service`, etc.), Engineering Drawing revision registry (`GA`, `CAD`, approved snapshots), `aManufacture` multi-version BOM, MRP shortage detection -> PR generation, Production Work Orders, Job Cards, Subcontracting/Job Work, Quality Inspection checklists, Packing/Dispatch/Delivery Challans, Installation & Commissioning handovers.
5. **Finance, Service & People (Phase 6–7)**: Chart of Accounts, balanced Double-Entry Journals, Customer/Vendor Ledgers, Trial Balance, P&L, Balance Sheet, Tally XML export & Project Costing behind a safe `accounting_activation_state` gate (preventing unapproved historical back-posting); `aService` Installed Equipment register, Warranty tracking, Service Tickets (spare consumption), AMC contracts & renewal reminders; `aPeople` Leave Requests, Asset Assignment, Holidays & Handover; role-based `aDash` & `aHelp` workflow guides.
6. **Portals & Workflow Automation (Phase 8)**: Isolated Customer Portal & Vendor Portal token/auth model (disabled by default until explicitly enabled), configurable Workflow Automation Engine (`Trigger -> Condition -> Authorized Action`) backed by durable `background_jobs` leases, System Health monitoring.
7. **Release Verification (Phase 9)**: End-to-end internal linking verification, strict RBAC & PO Admin-approval tests, financial/stock idempotency tests, `320px–1920px` Light/Dark responsive checks, identical-data pixel PDF parity (`2p/1p/1p/1p`), and owner deployment/rollback runbook.

## 3. Shared Architecture Decisions
- **Migrations**: Additive SQL migrations `018`–`022`, idempotent (`IF NOT EXISTS`), wrapped in transactions, compatible with Neon PostgreSQL 18.7 and local PostgreSQL 19.
- **Navigation**: Single `lib/navigation-registry.ts` drives grouped Desktop Sidebar (flyouts on multi-item groups, direct open on single-item groups, `68px` default collapsed), Mobile Drawer, Apps Launcher, Global Search, and quick shortcuts.
- **Protected Documents**: Zero edits to all 11 protected files listed in `config/protected-document-files.json`. New operational PDFs/prints stay outside those 11 files.
- **Controlled Activation Gates**: Paid Meta WhatsApp Cloud API, External Portals, AI Assist, and Double-Entry Accounting Auto-Posting default to **disabled** until owner credentials/reconciliation are verified.

## 4. Implementation Phases & Acceptance Gates
- **Phase 0**: Baseline & Trackers (`AVEN360_V3_*`) -> Verify `11/11` protected baseline.
- **Phase 1**: Migration `018`, Navigation Registry, Grouped Sidebar + Growth Icon, Ctrl+K Search, Shared Tasks, Approval Centre, Record Linking & Timeline.
- **Phase 2**: Migration `019`, Enforce strict Admin-only PO explicit approval + authorize-export check, Procurement RFQ/Comparison/GRN/3-Way Match, Vendor 360, `aStore` Warehouses & Ledger.
- **Phase 3**: Migration `020`, `aCRM` Leads/Pipeline/Customer 360, Unified `aMarketing` (Brevo + Manual WhatsApp + gated Meta Cloud API).
- **Phase 4–5**: Migration `021`, `aProject` + Drawing Versioning + `aManufacture` (BOM, MRP, Work Orders, Job Cards, Quality, Dispatch, Installation).
- **Phase 6–7**: Migration `022`, `aFinance` CoA/Journals/Ledgers/Reports + Gated Activation, `aService` (Equipment/Warranty/Tickets/AMC), `aPeople` & `aExpense` links, Role-based `aDash` & `aHelp`.
- **Phase 8**: Customer/Vendor Portals (disabled by default) + Workflow Automation + Jobs + System Health.
- **Phase 9**: Consolidated PG19 + Playwright/Puppeteer E2E regression, Pixel PDF parity (`0 diffPx`), `tsc`, `next build`, and handover.
