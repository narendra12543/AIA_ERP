# AVEN360 Enterprise V2.0 — Future Self-Hosting Guide

**Status:** Infrastructure Code Ready; **Docker Runtime Verification Pending** (Docker CLI is not installed on the current Windows development host).  
**Important:** Keep Vercel + Neon as active production until all container, Chromium PDF, and TLS checks below pass on a Linux staging host.

---

## 1. Included Phase 5 Portability Deliverables
- `Dockerfile` — Multi-stage `node:20-bookworm-slim` (Node 20 LTS), non-root `nextjs:nodejs` (`uid/gid 1001`), installs `chromium`, `fonts-liberation`, `fonts-dejavu-core`, `ca-certificates`, `curl`, sets `NEXT_OUTPUT_STANDALONE=true`, and defines `HEALTHCHECK` on `/api/health`.
- `docker-compose.yml` — Orchestrates `app` + `postgres` with persistent volumes and health checks.
- `.env.selfhosted.example` — Template for `DATABASE_URL`, `AUTH_SECRET`, `ENCRYPTION_KEY`, `NEXT_PUBLIC_APP_URL`, `CLOUDINARY_*`, and `ZOHO_*`.
- `deploy/nginx-aven360.conf.example` — Reverse-proxy configuration with HTTPS TLS termination and security headers.
- `docs/BACKUP_AND_DISASTER_RECOVERY.md` — Automated `pg_dump` retention, GPG encryption, offsite storage, and RPO/RTO procedures.

## 2. Required Linux Staging Verification Before Cutover
1. **Build & Run Container:**
   ```bash
   docker compose --env-file .env.selfhosted up -d --build
   ```
2. **Verify Health & Non-Root Execution:**
   ```bash
   curl -fsS http://127.0.0.1:3000/api/health
   docker compose exec app id   # Expect uid=1001(nextjs)
   ```
3. **Verify Chromium Vector PDF Generation Inside Container:**
   - Export Quotation (2 pages), PI (1 page), TI (1 page), and PO (1 page) via `/api/export-pdf` and confirm `CHROME_PATH=/usr/bin/chromium` renders identical A4 PDFs with liberation/dejavu fonts.
4. **Verify Storage Provider:**
   - **Cloudinary** remains the supported production default. Do not switch to local disk or S3/R2 in production without running dedicated upload/download/persistence integration tests.
5. **Security Prerequisite:**
   - Upgrade `next@14.2.35` to a security-patched release (`15.5.29+` or `16.5.0+` after owner approval) **before** exposing a self-hosted Next.js server directly to the public internet, particularly due to self-hosted advisories (`GHSA-pc58-hwjq-p385`, `GHSA-9g9p-9gw9-jx7f`).
