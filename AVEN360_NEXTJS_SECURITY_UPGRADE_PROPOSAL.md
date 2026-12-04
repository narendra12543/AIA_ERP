# AVEN360 Enterprise V2.0 — Next.js & Dependency Security Upgrade Proposal (For Owner Approval)

**Status:** Proposal Submitted for Owner Approval — **Not Yet Executed**  
**Reason:** Major framework upgrades require explicit owner approval before modifying `package.json` / `package-lock.json`.

---

## 1. Current vs. Proposed Dependency Versions
| Package | Current Installed | Proposed Target | Rationale |
|---|---|---|---|
| **`next`** | `14.2.35` (`^14.2.3`) | **`15.5.29`** (official `backport` LTS tag) | Fixes **all 26** Next.js security advisories (`<=15.5.28`) while preserving React 18 compatibility. |
| **`react` / `react-dom`** | `18.3.1` (`^18.3.1`) | **`18.3.1`** (unchanged) | `next@15.5.29` `peerDependencies` explicitly supports `react: ^18.2.0 \|\| ^19.0.0`, avoiding React 19 breaking changes across `@tiptap/react@^3.35.0`, `@radix-ui/*`, and `sonner`. |
| **`postcss`** | `<=8.5.22` (bundled inside `next`) | Upgraded via `next@15.5.29` | Resolves `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849`. |
| **`exceljs` / `uuid`** | `exceljs@4.4.0` (`uuid <11.1.1`) | Keep `exceljs@4.4.0` (do **not** run `npm audit fix --force`, which downgrades `exceljs` to `3.4.0`) | `GHSA-w5hq-g745-h8pq` (Moderate) affects `uuid` v3/v5/v6 buffer bounds; evaluate `overrides` only after ExcelJS export testing. |

---

## 2. Official Advisory Coverage (`next@15.5.29`)
`npm view next@15.5.29` confirms `15.5.29` is newer than the upper-bound affected versions of all 26 Next.js advisories reported by `npm audit --omit=dev`:
- **Critical / RCE / Response Injection:** `GHSA-pc58-hwjq-p385` (`<=15.5.28`), `GHSA-2464-fhr4-w9xw` (`<=15.5.27`), `GHSA-p3m5-59mp-jv5r` (`<=15.5.27`), `GHSA-p293-qw3h-jr36` (`<15.5.24`), `GHSA-2xp9-vwfh-vxw4` (`<15.5.24`), `GHSA-9g9p-9gw9-jx7f` (`<15.5.10`), `GHSA-h25m-26qc-wcjf` (`<15.0.8`), `GHSA-ggv3-7p47-pfv8` (`<15.5.13`), `GHSA-3x4c-7xq6-9pq8` (`<15.5.14`), `GHSA-q4gf-8mx6-v5v3` (`<15.5.15`), `GHSA-8h8q-6873-q5fj` (`<15.5.16`), and all remaining `<15.5.16` / `<15.5.21` advisories.

---

## 3. Compatibility Assessment
- **React & TipTap / Radix UI:** `react@18.3.1` stays unchanged -> zero breaking UI component rewrites.
- **Next 15 Async Request APIs (`cookies()`, `headers()`):** Codebase scan of `app/`, `lib/`, `components/` confirmed **0 usages** of `next/headers` (`cookies()`/`headers()`). All API routes use synchronous `NextRequest` (`req.cookies`, `req.headers`).
- **Middleware (`middleware.ts`):** `NextRequest` / `NextResponse` matcher `["/api/export-pdf"]` remains compatible in Next.js 15.
- **Authentication & CSRF (`lib/auth.ts`):** Standard `fetch` + `NextRequest` headers (`x-tab-session`, `aven_session` cookie) remain unchanged.
- **Vercel & Chromium PDF (`puppeteer-core` + `@sparticuz/chromium`):** `next.config.js` `experimental.serverComponentsExternalPackages` is renamed to `serverExternalPackages` in Next 15 (1-line non-breaking update in `next.config.js`).
- **Performance Baseline Protection:** Preserves `next/dynamic` code-splitting (`85.8 kB` `/` page, `183 kB` First Load JS), fixed header, and lazy loading.

---

## 4. Implementation & Rollback Plan (Post-Approval)
1. **Implementation (on `development` only):**
   - `npm install next@15.5.29` (without `--force`).
   - Update `next.config.js`: move `serverComponentsExternalPackages` -> `serverExternalPackages` if prompted by Next 15 build.
   - Run `npm audit --omit=dev`, `npm run verify:protected` (`11/11`), `npx tsc --noEmit`, `npm run build`, all regression suites, performance benchmark, and `compare-before-after-pdfs.mjs` (`0%` pixel diff).
2. **Rollback:**
   - `git checkout -- package.json package-lock.json next.config.js && npm ci` immediately restores `next@14.2.35`.
