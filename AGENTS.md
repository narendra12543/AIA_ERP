# AVEN360 Enterprise ERP — Permanent Engineering & Cross-Platform Rules

> Treat the working AVEN360 production website (`https://aven360.avenautomation.in`) and branch `main` as a strictly protected baseline.

## 1. Unified Single-Platform Architecture Rules
- **Single Repository & Single Source of Truth**: Web (Desktop & Mobile Responsive), Android (`@capacitor/android`), Native iOS (`@capacitor/ios`), and iOS PWA MUST share the same Next.js backend, Neon PostgreSQL database, RBAC, authentication, and core React modules (`D:\Project\AIA_ERP`).
- **No Separate Mobile Backend / Database**: Never create separate mobile APIs, duplicate ERP modules, or direct client-to-PostgreSQL connections.
- **No Blind Static Export**: Never set `output: "export"` in Next.js; preserve dynamic API routes, server-side Chromium PDF rendering, middleware, OAuth callbacks, and server session verification.
- **Strict Origin & System-Browser OAuth**: Native WebViews must lock `allowNavigation` strictly to trusted AVEN360 origins. Google OAuth, Zoho OAuth, Google Meet URLs, and external links must open in Chrome Custom Tabs / `SFSafariViewController` (system browser), never an embedded WebView.

## 2. Absolute Protected Assets & Boundaries
- **Protected Document Lock (`11/11`)**: Never modify files tracked in `config/protected-document-files.json`. Run `npm run verify:protected` before every build and release.
  - Quotation PDF: strictly **2 A4 pages** (native selectable vector text).
  - Proforma Invoice (PI): strictly **1 A4 page**.
  - Tax Invoice (TI): strictly **1 A4 page**.
  - Purchase Order (PO): strictly **1 A4 page**.
  - Mobile apps and PWAs MUST consume the authoritative server-side `/api/export-pdf` engine (zero client screenshot/raster PDF substitutions).
- **Protected Auth, RBAC & Data**: Do not bypass centralized RBAC (`lib/permissions.ts`), trusted-device approval (`lib/device-trust.ts`), Passkeys/TOTP MFA, or quotation concurrency locking. Never modify/delete/reseed production Neon data or commit `.env*`, keystores (`*.jks`/`*.keystore`), signing passwords, or private APKs.

## 3. Private Distribution, Multi-Device & Revocation Security
- **Zero Public APK Downloads**: Native binaries are distributed exclusively through authenticated **aSettings → Mobile Applications** with server-verified **Layer A Download Authorization** (`mobile_download_authorizations`). Never place APKs in `public/` or expose unauthenticated download URLs.
- **Multi-Device Support & Remote Deactivation**: Employees may operate multiple authorized devices simultaneously (`trusted_devices`, configurable device limit). Suspending or deactivating a device (`Suspended` / `Deactivated` / `Revoked`) MUST immediately revoke that device's sessions, refresh tokens, cryptographic device keys, and push registrations while leaving the user's other approved devices intact unless global revocation is requested.
- **Release Versioning vs Hosted UI Compatibility**:
  - Hosted UI, business logic, RBAC, and additive API changes roll out cleanly to already-installed Android/iOS apps without rebuilding the APK.
  - Native plugin changes, permission changes, native navigation changes, or breaking security changes must increment `build_number` / `version_name` in `mobile_app_releases` and update minimum-version policies cleanly.

## 4. Mandatory Cross-Platform Feature Parity Checklist
Every new ERP feature or bug fix MUST be checked across:
1. Desktop Website (`>= 1024px`)
2. Mobile Responsive Website (`320px–767px`) & Tablet (`768px–1023px`)
3. Native Android App (`Capacitor` + Hardware Back / Edge Swipe / FileProvider Share / Contacts / Camera / Biometrics / Push)
4. Native iOS App Architecture & Installable iOS PWA (Safe areas, Interactive Edge Swipe-Back, Web App Manifest, Service Worker strictly excluding `/api/*` from caching)
5. Server-side RBAC, Unsaved Draft Recovery & Protected PDF Parity (`11/11`)
6. Zero Additional Infrastructure Cost (`₹0` policy — no paid SDKs, cloud VMs, or Apple Developer/Play Store mandates unless explicitly approved by owner)
