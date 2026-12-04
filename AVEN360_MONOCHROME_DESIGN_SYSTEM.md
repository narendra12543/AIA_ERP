# AVEN360 Monochrome Enterprise Design System

Version: 3.0 (Monochrome + Geist Sans + Native Mobile Swipe UX)  
Scope: All AVEN360 ERP Web Application Modules (`#screen_app_root`)  
Font License: SIL Open Font License 1.1 (`app/fonts/GEIST_OFL_LICENSE.txt`)

---

## 1. Visual Identity & Colour System

AVEN360 uses a **minimal monochrome enterprise palette** with **neutral outlined controls**. Bright coloured filled action buttons (amber, gold, purple, blue, green) are prohibited in application UI.

### Dark Mode (`:root`)
- Application background: `#101012`
- Surface: `#18181B`
- Secondary surface: `#202023`
- Hover / active surface: `#27272A`
- Standard border: `#303036`
- Interactive border: `#38383D`
- Primary text: `#E4E4E7`
- Secondary text: `#A1A1AA`

### Light Mode (`html.light`)
- Application background: `#F7F7F8`
- Surface: `#FFFFFF`
- Secondary surface: `#F4F4F5`
- Hover / active surface: `#EDEDF0`
- Standard border: `#E4E4E7`
- Interactive border: `#D4D4D8`
- Primary text: `#18181B`
- Secondary text: `#52525B`

Semantic red/green are reserved strictly for meaningful status indicators or restrained destructive confirmation controls. Login branding (`LoginScreen.tsx`), locked A4 PDF documents (`.a4-sheet`), and email body HTML (`.aven-email-content`) are excluded.

---

## 2. Typography — Geist Sans

- **Font:** `Geist-Variable.woff2` (`1.9.2`, `69,488` bytes) loaded locally via `next/font/local` (`--font-geist-sans`).
- **Weights:** Predominantly `400` and `500`; `600` only for headings/titles. Zero `700`/`800`/`900` weights in unlocked UI.
- **Scale:**
  - Application Brand: `16px` desktop / `15px` mobile (`600`)
  - Page Heading: `18px` desktop / `16px` mobile (`600`)
  - Section Heading: `14px` desktop / `13px` mobile (`500`)
  - Body / Table Text: `13px` (`400`)
  - Secondary / Button / Tab Text: `12px` (`400` secondary, `500` buttons/tabs)
  - KPI Amount: `20px` desktop / `18px` mobile (`500`, `tabular-nums`)
  - Input Text: `13px` desktop / `16px` mobile (prevents iOS focus zoom)

---

## 3. Universal Neutral Outlined Button & Density Standards

- Visible button height: `30–32px` (`h-[32px]` default, `h-[30px]` sm)
- Button text: `12px`, weight `500`, horizontal padding `10–12px`
- Standard border radius: `6px` controls, `8px` cards, `10px` dialogs; `1px` borders
- Shared primitives: `PageHeader`, `SectionHeader`, `MetricCard`, `StatusBadge`, `DocumentToolbar`, `Button`, `Card`, `Input`, `Badge`, `Dialog`, `Sheet`, `EmptyState`, `LoadingState`, `ErrorState`.

---

## 4. Native Mobile Drawers & Swipe Gestures

- **Main Sidebar & `aMail` Drawer:** Full-height (`100dvh`), `86vw` (`max-w-[320px]`) leaving a visible dimmed/blurred (`backdrop-blur-[8px]`) workspace slice, fixed header + Close `X`, independently scrollable body, fixed bottom profile/utility footer, background scroll locking, and directional touch-following swipe gestures (`240ms cubic-bezier(0.16, 1, 0.3, 1)`).
- **Mobile Dashboards:** Compact 2-column KPI grid (`grid-cols-2 lg:grid-cols-4`) keeping metrics above the fold.

---

## 5. Strict PDF & Email Isolation

All screen design tokens are scoped to `#screen_app_root` and exclude `.a4-sheet`, `#dedicated_print_root`, `@media print`, and `.aven-email-content`. All 11 protected files in `config/protected-document-files.json` remain untouched (`11/11` SHA-256 verified).
