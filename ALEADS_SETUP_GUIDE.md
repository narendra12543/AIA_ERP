# AVEN360 ERP — aLeads Setup, Credentials, Licensing & Rollout Guide

## 1. Feature Flag Activation & Rollback
- **Environment Variable:** `ENABLE_ALEADS` (`"false"` by default in all environments).
- **Where to configure:**
  - Local: `.env.local` → `ENABLE_ALEADS="true"`
  - Production: Vercel Dashboard → Project Settings → Environment Variables → `ENABLE_ALEADS="true"` (Production & Preview as needed).
- **Instant Rollback:** Set `ENABLE_ALEADS="false"` and redeploy / restart without touching database records or existing ERP modules.

## 2. Free-First Discovery Sources (No API Keys Needed — ₹0)
1. **OpenStreetMap & Overpass API (`osm_overpass`)**
   - Enabled by default (`free`). Sends a compliant descriptive `User-Agent` and respects ODbL attribution (`© OpenStreetMap contributors`).
   - Supports area-only search (blank keyword) and keyword search across MIDCs, cities, PINs, and industrial belts.
2. **Existing AVEN360 ERP Directory (`erp_directory`)**
   - Queries internal ERP clients/vendors cleanly (`₹0`) within RBAC boundaries.
3. **Permitted Official Website Enrichment (`website_enrichment`)**
   - SSRF-guarded public HTML reader (`http`/`https` only, RFC1918/loopback DNS block, `robots.txt` check, 6s timeout, max 512 KB). Extracts published phone/email contacts without guessing synthetic emails.
4. **Manual Industrial Portals (`industrial_sources`)**
   - Direct manual links to **MIDC GIS**, **MPCB**, **MCCIA**, and **Government eProcurement (CPPP)** + **Authorized XLSX/CSV Import** (`Upload → Preview → Map Columns → Consent Confirmation`). Zero CAPTCHA bypass or scraping.

## 3. Optional Paid Provider: Google Places API (New) (`google_places`)
- **Mandatory Approval:** Disabled by default (`is_enabled=false`, `billing_approved=false`). No API charges occur automatically.
- **Google Maps Platform Terms, Caching & Policy Compliance:**
  - `google_place_id` is stored long-term; temporary Google cached fields expire automatically via `google_cache_expires_at` (`purgeExpiredGooglePlacesCache()`) and restricted Google contacts are excluded from XLSX/CSV bulk exports until independently verified.
  - Publicly listed numbers/emails from Google Places or OSM/websites default to `marketing_eligible = false` and `unknown` channel consent until explicit channel consent is recorded.
- **Official Manual Setup Steps (Reusing existing AVEN360 Google Cloud Project):**
  1. Open [Google Cloud Console](https://console.cloud.google.com/) and select your existing AVEN360 project (do NOT alter existing Google Meet or Google Contacts OAuth 2.0 Client IDs).
  2. Navigate to **APIs & Services → Library → Search `Places API (New)` → Enable** (`places.googleapis.com`).
  3. Confirm an active Billing Account is linked in **Billing**. (Text Search calls requesting contact fields use Enterprise/Pro tiers after monthly free credit; Admin **Test Connection** uses `places.id` FieldMask only at ₹0 IDs-Only SKU).
  4. Navigate to **APIs & Services → Credentials → Create Credentials → API Key**.
  5. **Restrict the Key (Mandatory Security):**
     - Application restriction: Server IP addresses (or `None` strictly while stored server-side — **NEVER** put this key in `NEXT_PUBLIC_*`).
     - API restriction: **Restrict key → Select `Places API (New)` only**.
  6. **Configure Secret (Server-Side Only):**
     - Set `GOOGLE_PLACES_API_KEY="AIza..."` in `.env.local` (local) / Vercel Project Environment Variables (Production), **OR** paste it into **aLeads → Settings → Data Sources & Integrations** (stored AES-256-GCM encrypted in Postgres).
  7. In **aLeads → Settings**, configure **Monthly Request Cap** (e.g., `200`), enable **Approve Paid Quota**, click **Test Connection**, and enable the provider. Atomic server-side quota reservation (`reserveGooglePlacesUnit`) prevents parallel overruns.
  8. Toggle **Kill Switch** anytime to halt API spending immediately.
- **Zero-Cost Alternative:** Without an API key, employees can click **Manual Google Maps Lookup** in the Discover form to inspect Google Maps directly at `₹0`.

## 4. Brand Separation & Marketing Rules (AVEN vs EVORA)
- **AVEN (`https://avenautomation.in`):** Entrance automation, motorized gates, doors, rolling shutters, boom barriers. Leads may be converted into AVEN ERP Clients & CRM Enquiries with explicit confirmation (duplicate-safe).
- **EVORA (`https://www.evorasolutions.in/`):** Storage racks, pallet racking, warehouse storage, conveyors. **Strictly isolated inside aLeads** — EVORA leads cannot convert into AVEN quotes/finance, and AVEN Zoho mailboxes (`@avenautomation.in` / AVEN company profile domains) are strictly blocked from sending EVORA marketing campaigns unless a dedicated EVORA mailbox is configured.
- **Consent & Suppression:** Publicly listed business numbers/emails default to `marketing_eligible = false` and require explicit WhatsApp or Email marketing consent before campaign preparation. Suppression opt-outs apply per channel and persist across re-discovery/re-imports.
- **WhatsApp:** Uses zero-cost official Click-to-Chat (`wa.me`) manual confirmation queue. Opening a draft never marks a message sent.
- **Email (aMail):** Uses existing authorized Zoho Mailboxes (`mail_accounts`). Never uses personal Gmail accounts as bulk campaign senders.
