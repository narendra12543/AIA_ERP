# AVEN360 Enterprise Unified Platform — Architecture & Parity Specification

## 1. Architecture Selected & Technical Justification

| Concern | Decision | Why This Architecture Fits AVEN360 (`₹0` Additional Cost) |
|---|---|---|
| **Mobile Wrapper** | **Capacitor (`@capacitor/core` + `android` + `ios`)** loading the hosted secure AVEN360 TLS origin (`https://aven360.avenautomation.in`) with a hardened offline/security bootstrap shell (`mobile/shell/index.html`) | Preserves all dynamic Next.js 15 App Router endpoints, server-side Chromium PDF rendering, PostgreSQL transactions, OAuth PKCE callbacks, Zoho Mail, Google Meet, and existing React components with **zero duplicated business modules**. |
| **Native Capabilities** | First-party `AvenNativeBridge` plugin (`Java` on Android, `Swift` on iOS) + official Capacitor plugins (`App`, `Browser`, `Camera`, `Filesystem`, `Haptics`, `Network`, `Share`, `PushNotifications`) | Provides hardware-backed Android Keystore / iOS Keychain ECDSA P-256 device identity, `BiometricPrompt` / `LAContext` app lock, scoped `Intent.ACTION_PICK` / `CNContactPickerViewController` single-contact selection (without reading the full address book), native `FileProvider` PDF/file sharing, edge-swipe & hardware back handling, and posture checks without risky third-party plugins. |
| **iOS Free Delivery** | **Complete Native iOS Xcode/Capacitor Source (`ios/`) + Authenticated Installable iOS PWA** (`app/manifest.ts`, `public/sw.js`, Apple Web App meta tags, `apple-touch-icon-180.png`) | Apple prohibits sideloading native `.ipa` files permanently without a paid Apple Developer membership (`$99/yr`) or paid MDM. The PWA delivers immediate `₹0` home-screen installation, centralized RBAC, swipe-back gestures, standalone dark/light chrome, and authenticated downloads while keeping full native iOS Swift source ready for zero-rework Xcode builds. |
| **Private APK Distribution** | **Two-Layer Private Authorization** via authenticated `aSettings → Mobile Applications` and `GET /api/mobile/releases/[id]/download` | Supports Private GitHub Release Asset short-lived `302` signed URL (`github_private` — bypasses Vercel's 4.5 MB response cap at ₹0), Cloudinary `authenticated` private raw asset (`cloudinary_authenticated`), and local non-public vault (`storage/mobile-releases/`, outside `public/`). No binaries are stored in Neon PostgreSQL or `public/`. |

---

## 2. Feature Parity Matrix (Web · Android · Native iOS · iOS PWA)

| Module / Capability | Desktop Web | Mobile Web | Android (Capacitor) | Native iOS (Capacitor) | iOS PWA |
|---|---|---|---|---|---|
| Overview / `aDash` & Search | Full | Responsive | Full | Full | Full |
| Quotations, Revisions (`R1`/`R2`), `PI`, `TI`, `PO` | Full | Responsive | Full | Full | Full |
| Protected Vector PDF (`2p`/`1p`/`1p`/`1p`) | Download / Print | Download / Print | Native Download + `FileProvider` Share | Native Share / QLPreview | Safari Download / Share Sheet |
| Clients, Spec Profiles, `aCRM`, `aStore`, `aProject`, `aManufacture`, `aService` | Full | Responsive | Full | Full | Full |
| `aFinance`, Accounting, Tax & Expense Portal | Full | Responsive | Full | Full | Full |
| `aConnect` Chats, Groups, Channels, Announcements | Full | Responsive | Full + Haptics + File/Cam | Full + Haptics + File/Cam | Full (foreground Web Audio) |
| Audio/Video Calls + Google Meet Hosting | Web Audio + New Tab | Web Audio + System Tab | System Browser / Meet App + Audio | System Browser / Meet App + Audio | Safari / Meet App + Foreground Audio |
| `aMail` (Zoho, Signatures, CID Inline Images) | Full | Responsive | Full | Full | Full |
| `aCalendar` & Reminders | Full | Responsive | Full + Notifications | Full + Notifications | Full (in-app notifications) |
| Google Contacts & WhatsApp Marketing Queue | Full | Responsive | Full + Scoped Contact Import (`wa.me` native) | Full + Scoped Contact Import (`wa.me`) | Full + Web Share / `wa.me` |
| `aWrite` AI Assistant | Full | Responsive | Full | Full | Full |
| Passkeys / TOTP MFA / Recovery Codes / RBAC | WebAuthn + TOTP | Platform Passkey + TOTP | WebAuthn + TOTP + Biometric App Lock | WebAuthn + TOTP + Face/Touch ID Lock | WebAuthn + TOTP |
| Cryptographic Device Identity | WebCrypto ECDSA P-256 (IndexedDB) | WebCrypto ECDSA P-256 | Android Keystore (`secp256r1`) | iOS Keychain (`SecKey`) | WebCrypto ECDSA P-256 (IndexedDB) |
| Edge Swipe-to-Go-Back Navigation | Unchanged (Desktop) | Left-edge gesture | Hardware Back + Edge Swipe | Interactive Pop + Edge Swipe | Edge Swipe + Safari History |
| Remote Device Suspension / Deactivation | Immediate (`verifySession`) | Immediate (`verifySession`) | Immediate + Token/Cache Clear + Push Revoke | Immediate + Keychain/Cache Clear + Push Revoke | Immediate (`verifySession`) |

---

## 3. Platform-Specific Limitations (Verified Honestly)
1. **Android Free Push vs Guaranteed Killed-App Calling**: FCM push requires Firebase config JSON (`google-services.json`, free tier Spark plan); until Firebase project keys are added by owner, foreground/active polling handles real-time ringing. Force-stopped or OS Doze-restricted Android devices cannot guarantee instant wake-up without high-priority FCM data messages.
2. **iOS Free PWA vs Native iOS Limitations**: An iOS PWA cannot read `CNContactPickerViewController`, access iOS Keychain hardware `SecKey`, receive native `APNs` VoIP wakes when killed, or pass Apple App Attest. iOS PWA relies on HTTPS WebAuthn/TOTP + server `trusted_devices` + WebCrypto non-extractable keys.
3. **Vercel Serverless Payload Cap (`4.5 MB`)**: Direct streaming of binaries > 4.5 MB through Vercel serverless routes is blocked by platform limits; private APKs above ~4.2 MB must use short-lived signed redirects (`github_private` or `cloudinary_authenticated` raw storage) configured via `mobile_app_releases`.
