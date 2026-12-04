# AVEN360 Enterprise Design System

Version: 2.0  
Status: Canonical Source of Truth  
Scope: All AVEN360 ERP Web Application Modules (`#screen_app_root`)

---

## 1. Design Principles

1. **Enterprise Restraint Over Decoration:** Prioritize compact information density, crisp `1px` borders, restrained font weights (`400`, `500`, `600`), and neutral financial typography. Avoid oversized marketing headings, heavy black weights (`700–900`), random gradients, or decorative module-specific color palettes.
2. **Single Unified Visual Language:** Every module (`aDash`, `aQuote`, `aPurchase`, `aFinance`, `aExpense`, `aMail`, `aAdmin`, `aHelp`) uses identical typography, spacing, card surfaces, form controls, buttons, tables, badges, and overlay patterns.
3. **Mobile-First Usability Without Compression:** Mobile views adapt through single-pane navigation, fixed-header drawers, 44px touch targets, and 16px input text (preventing iOS Safari focus zoom) rather than shrinking desktop layouts.
4. **Strict Document & Email Isolation:** Application UI design tokens and the `Inter Variable` font are scoped to `#screen_app_root` and never alter `.a4-sheet`, `#dedicated_print_root`, `@media print`, or `.aven-email-content`.

---

## 2. Approved Font Family & Numerals

- **Primary Application UI Font:** `Inter Variable` (`app/fonts/InterVariable.woff2`), loaded locally via `next/font/local` (`--font-inter`) with zero external CDN runtime dependency.
- **Fallback Stack:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
- **Optical Features:** `font-feature-settings: "cv02", "cv03", "cv04", "cv11"` scoped to `#screen_app_root` (reset to `normal` inside `.a4-sheet`, `#dedicated_print_root`, and `.aven-email-content`).
- **Tabular Numerals:** All KPI amounts, numeric table cells, currency values, dates, and quantities must use `tabular-nums` (`font-variant-numeric: tabular-nums`).

---

## 3. Typography Tokens (`lib/design-system.ts`)

Only three font weights are permitted in the application UI:
- **400** — Regular (`font-normal`)
- **500** — Medium (`font-medium`)
- **600** — Semibold (`font-semibold`)

Do **not** use `font-bold` (700), `font-extrabold` (800), or `font-black` (900) in application UI modules.

| Component | Size | Weight | Line Height | Token / Class |
|---|---:|---:|---:|---|
| Application Brand | 16px | 600 | 22px | `AVEN_TYPOGRAPHY.brandTitle` |
| Application Subtitle | 11px | 400 | 16px | `AVEN_TYPOGRAPHY.brandSubtitle` |
| Page Title (Desktop / Mobile) | 20px / 18px | 600 | 28px / 26px | `AVEN_TYPOGRAPHY.pageTitle` / `.aven-page-title` |
| Section Heading | 15px | 600 | 22px | `AVEN_TYPOGRAPHY.sectionHeading` / `.aven-section-heading` |
| Subsection Heading | 14px | 500 | 20px | `AVEN_TYPOGRAPHY.subsectionHeading` |
| Card Heading | 13px | 500 | 20px | `AVEN_TYPOGRAPHY.cardHeading` |
| KPI Amount (Desktop / Mobile) | 24px / 22px | 600 | 32px / 30px | `AVEN_TYPOGRAPHY.kpiAmount` / `.aven-kpi-amount` |
| Sidebar Navigation | 13px | 500 | 20px | `AVEN_TYPOGRAPHY.sidebarNav` |
| Navigation Tabs | 13px | 500 | 20px | `AVEN_TYPOGRAPHY.navTab` |
| Body Text | 13px | 400 | 20px | `AVEN_TYPOGRAPHY.body` |
| Secondary Text | 12px | 400 | 18px | `AVEN_TYPOGRAPHY.secondary` |
| Input Label | 12px | 500 | 18px | `AVEN_TYPOGRAPHY.inputLabel` |
| Input (Desktop / Mobile) | 13px / 16px | 400 | 20px / 24px | `AVEN_TYPOGRAPHY.input` |
| Button Text | 13px | 500 | 20px | `AVEN_TYPOGRAPHY.button` |
| Table Header | 12px | 500 | 18px | `AVEN_TYPOGRAPHY.tableHeader` |
| Table Cell | 13px | 400 | 20px | `AVEN_TYPOGRAPHY.tableCell` |
| Table Numeric Value | 13px | 500 | 20px | `AVEN_TYPOGRAPHY.tableNumeric` |
| Status Badge | 11px | 500 | 16px | `AVEN_TYPOGRAPHY.badge` |
| Helper Text | 12px | 400 | 18px | `AVEN_TYPOGRAPHY.helper` |
| Dialog Title | 16px | 600 | 24px | `AVEN_TYPOGRAPHY.dialogTitle` |
| Drawer Title | 15px | 600 | 22px | `AVEN_TYPOGRAPHY.drawerTitle` |
| Tooltip | 12px | 400 | 18px | `AVEN_TYPOGRAPHY.tooltip` |

---

## 4. Spacing, Component Dimensions & Radii

Base increment: `4px` (`4, 8, 12, 16, 20, 24, 32px`).

- **Workspace Padding:** `24px` desktop (`md:p-6`), `12–16px` mobile (`p-3 sm:p-4`)
- **Card Padding:** `16px` desktop (`sm:p-4`), `12–16px` mobile (`p-3`)
- **Card Gap:** `12–16px` (`gap-3 md:gap-4`)
- **Section Gap:** `20–24px` (`space-y-5 md:space-y-6`)
- **Control Heights:**
  - Desktop Primary Input / Button: `36px` (`md:h-[36px]`)
  - Compact Secondary Button: `32px` (`md:h-[32px]`)
  - Mobile Touch Target: minimum `44px` (`h-[44px]`)
- **Border Radius:**
  - Input / Button / Nav Item: `6px` (`rounded-[6px]`)
  - Card / Elevated Surface: `8px` (`rounded-[8px]`)
  - Dialog / Modal: `12px` (`rounded-[12px]`)
- **Standard Border:** `1px` (`border-zinc-200 dark:border-zinc-800`)

---

## 5. Semantic Color Tokens (Dark & Light Themes)

Defined in `app/globals.css` under `:root` (Dark) and `html.light` (Light):
- **Primary Brand Accent:** Amber (`#f59e0b` dark / `#d97706` light)
- **Surfaces:** `--background`, `--card`, `--surface-elevated`, `--sidebar-bg`, `--header-bg`
- **Borders & Inputs:** `--border`, `--input`, `--ring`
- **Status Semantics:** Emerald (Success / Paid / Approved), Amber (Pending / Warning), Sky (Info / Issued / Sent), Rose (Error / Rejected / Overdue), Zinc (Draft / Neutral).

---

## 6. Approved Shared UI Primitives

Always reuse these primitives in `components/ui/` instead of ad-hoc markup:
- `PageHeader` & `SectionHeader` (`components/ui/page-header.tsx`)
- `MetricCard` (`components/ui/metric-card.tsx`)
- `StatusBadge` (`components/ui/status-badge.tsx`)
- `Button` (`components/ui/button.tsx`)
- `Card` (`components/ui/card.tsx`)
- `Input` (`components/ui/input.tsx`)
- `Label` (`components/ui/label.tsx`)
- `Badge` (`components/ui/badge.tsx`)
- `Dialog` (`components/ui/dialog.tsx`)
- `Sheet` (`components/ui/sheet.tsx`)
- `EmptyState`, `LoadingState`, `ErrorState` (`components/ui/state-views.tsx`)

---

## 7. Standardized Data Formatting (`lib/format.ts`)

- **Currency:** `formatINR(amount)` -> `₹1,25,000.00`
- **Dates:** `formatDisplayDate(value)` -> `02 Dec 2026` (preserves date-only `YYYY-MM-DD` without timezone shift; uses `Asia/Kolkata` for timestamps)
- **Timestamps:** `formatDisplayTimestamp(value)` -> `02 Dec 2026, 05:30 PM` (`Asia/Kolkata`)
- **Financial Year:** `formatFinancialYearLabel(fy)` -> `FY 2026–27`
- **Status Labels:** `formatStatusLabel(status)` -> Title Case (e.g., `Pending Approval`)

---

## 8. Scroll Architecture & Mobile Interaction Patterns

- Root uses `overflow-x: clip` (never `overflow-x: hidden` on `body` so `position: sticky` works reliably).
- Global `<header>` is stationary; `<aside>` sidebar is stationary on desktop (`h-[100dvh]`).
- `[data-testid="workspace-scroll-container"]` scrolls vertically with `min-w-0 min-h-0`.
- Drawers (`aMail` mobile drawer, `Sidebar` mobile sheet) use a **fixed header + independently scrollable body** with safe-area bottom padding (`env(safe-area-inset-bottom)`) and background scroll locking.
- Wide data tables and `.a4-sheet` previews live inside dedicated `overflow-x-auto` containers with `overscroll-behavior-x: contain`.
- Native `type="date"` inputs have `inline-size: 100%; max-inline-size: 100%; min-inline-size: 0;` and `16px` font-size on mobile (`<768px`) to prevent iOS overflow and focus zoom.

---

## 9. Protected PDF Document Isolation

The 11 protected files in `config/protected-document-files.json` must never be modified. All screen design tokens are scoped to `#screen_app_root` and exclude `.a4-sheet` and `#dedicated_print_root`. Every release must pass `npm run verify:protected` (`11/11` SHA-256 match) and Chromium PDF visual regression.
