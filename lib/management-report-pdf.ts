import fs from "fs";
import path from "path";
import type { GeneratedReportResult } from "./management-reports";

let cachedReportBrowser: any = null;
let cachedLaunchCfg: { executablePath: string; args: string[]; headless: boolean | "shell" } | null = null;

function esc(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inrFmt(n: unknown): string {
  const v = Number(n ?? 0);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(v) ? v : 0);
}

async function resolveInlineLogo(logoUrl?: string): Promise<string> {
  const candidate = String(logoUrl || "").trim();
  if (candidate.startsWith("data:image/")) {
    return candidate;
  }
  if (candidate.startsWith("https://")) {
    try {
      const res = await fetch(candidate, { redirect: "error", signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const ct = (res.headers.get("content-type") || "image/png").split(";")[0];
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0 && buf.length < 3 * 1024 * 1024) {
          return `data:${ct};base64,${buf.toString("base64")}`;
        }
      }
    } catch {}
  }

  if (candidate.startsWith("/")) {
    const cleanRel = candidate.replace(/^\/+/, "");
    const absRel = path.join(process.cwd(), "public", cleanRel);
    try {
      if (fs.existsSync(absRel)) {
        const ext = path.extname(absRel).toLowerCase();
        const mime = ext === ".svg" ? "image/svg+xml" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
        return `data:${mime};base64,${fs.readFileSync(absRel).toString("base64")}`;
      }
    } catch {}
  }

  const localCandidates = [
    path.join(process.cwd(), "public", "assets", "aven_logo.png"),
    path.join(process.cwd(), "public", "assets", "logo.png"),
  ];
  for (const p of localCandidates) {
    try {
      if (fs.existsSync(p)) {
        return `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;
      }
    } catch {}
  }
  return "";
}

async function resolveBrowserCfg() {
  if (cachedLaunchCfg && (cachedLaunchCfg.executablePath === "" || fs.existsSync(cachedLaunchCfg.executablePath))) {
    return cachedLaunchCfg;
  }
  const args = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"];
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    cachedLaunchCfg = { executablePath: process.env.CHROME_PATH, args, headless: true };
    return cachedLaunchCfg;
  }
  if (process.platform === "win32") {
    for (const p of [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    ]) {
      if (fs.existsSync(p)) {
        cachedLaunchCfg = { executablePath: p, args, headless: true };
        return cachedLaunchCfg;
      }
    }
  } else if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
    for (const p of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
      if (fs.existsSync(p)) {
        cachedLaunchCfg = { executablePath: p, args, headless: true };
        return cachedLaunchCfg;
      }
    }
  }
  try {
    const chromium = (await import("@sparticuz/chromium")).default;
    chromium.setGraphicsMode = false;
    const execPath = await chromium.executablePath();
    if (execPath) {
      cachedLaunchCfg = { executablePath: execPath, args: chromium.args, headless: "shell" };
      return cachedLaunchCfg;
    }
  } catch {}
  return { executablePath: "", args: [], headless: true };
}

/**
 * Isolated native Chromium vector PDF generator for AVEN360 management reports.
 * Never touches protected sales/PO PDF modules.
 */
export async function renderManagementReportPdf(report: GeneratedReportResult): Promise<Buffer> {
  const logoDataUri = await resolveInlineLogo(report.company.logo_url);
  const puppeteer = (await import("puppeteer-core")).default;
  const cfg = await resolveBrowserCfg();
  if (!cfg.executablePath) {
    throw new Error("Chromium binary unavailable for management report PDF rendering.");
  }

  if (!cachedReportBrowser || !cachedReportBrowser.connected) {
    cachedReportBrowser = await puppeteer.launch({
      executablePath: cfg.executablePath,
      headless: cfg.headless,
      args: cfg.args,
    });
    cachedReportBrowser.on("disconnected", () => {
      cachedReportBrowser = null;
    });
  }

  const thCells = report.columns
    .map((c) => `<th class="${c.align === "right" ? "num" : ""}">${esc(c.label)}</th>`)
    .join("");

  const bodyRows = report.rows.length
    ? report.rows
        .map(
          (row) =>
            `<tr>${report.columns
              .map((c) => {
                const raw = row[c.key];
                const txt = c.isCurrency ? inrFmt(raw) : raw ?? "-";
                return `<td class="${c.align === "right" ? "num" : ""}">${esc(txt)}</td>`;
              })
              .join("")}</tr>`
        )
        .join("")
    : `<tr><td colspan="${Math.max(1, report.columns.length)}" class="empty">No matching records for the selected filters.</td></tr>`;

  const hasTotals = Object.keys(report.totals).length > 0;
  const totalsRow = hasTotals
    ? `<tr class="totals">${report.columns
        .map((c, i) => {
          if (i === 0) return `<td><strong>TOTAL</strong></td>`;
          if (report.totals[c.key] !== undefined) {
            return `<td class="num"><strong>${esc(c.isCurrency ? inrFmt(report.totals[c.key]) : report.totals[c.key])}</strong></td>`;
          }
          return `<td></td>`;
        })
        .join("")}</tr>`
    : "";

  const kpiCards =
    report.summaryCards.length > 0
      ? `<div class="kpis">${report.summaryCards
          .map((k) => `<div class="kpi"><div class="kpi-l">${esc(k.label)}</div><div class="kpi-v">${esc(k.value)}</div></div>`)
          .join("")}</div>`
      : "";

  const isConfidentialWatermarked =
    Boolean((report as any).forceWatermark) ||
    report.confidentialityLevel === "Restricted" ||
    report.confidentialityLevel === "Confidential";
  const watermarkText =
    String((report as any).watermarkTextOverride || "").trim() ||
    `${report.confidentialityLevel.toUpperCase()} · ${report.generatedByName} · ${report.generatedAtIst} · ${report.reportRef}`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4 ${report.landscape ? "landscape" : "portrait"}; margin: 14mm 11mm 16mm 11mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #080808; background: #ffffff; margin: 0; font-size: 9.5px; line-height: 1.35; }
  .wm { position: fixed; top: 44%; left: 5%; width: 90%; transform: rotate(-28deg); text-align: center; font-size: 16px; font-weight: 700; letter-spacing: 0.08em; color: rgba(8, 8, 8, 0.14); pointer-events: none; z-index: 9999; text-transform: uppercase; }
  .wm-bar { background: #f4f4f5; border: 0.6px dashed #52525b; padding: 3px 8px; margin-bottom: 8px; font-size: 7.5px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: #27272a; text-align: center; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #080808; padding-bottom: 8px; margin-bottom: 10px; gap: 12px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .logo { height: 36px; width: auto; object-fit: contain; }
  .co-name { font-size: 13px; font-weight: 700; letter-spacing: 0.01em; }
  .co-meta { font-size: 8.5px; color: #444; }
  .title-box { text-align: right; }
  .rpt-title { font-size: 13px; font-weight: 700; }
  .badge { display: inline-block; margin-top: 2px; padding: 1px 6px; border: 0.8px solid #080808; border-radius: 3px; font-size: 8px; font-weight: 700; text-transform: uppercase; }
  .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 6px 8px; background: #f6f6f6; border: 0.5px solid #d4d4d4; margin-bottom: 10px; font-size: 8.5px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
  .kpi { border: 0.5px solid #cfcfcf; padding: 5px 8px; border-radius: 3px; }
  .kpi-l { font-size: 8px; color: #555; text-transform: uppercase; }
  .kpi-v { font-size: 11px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th { background: #101010; color: #ffffff; text-align: left; font-weight: 600; padding: 5px 6px; border: 0.5px solid #101010; font-size: 8.5px; }
  td { padding: 4.5px 6px; border: 0.5px solid #d8d8d8; vertical-align: top; word-break: break-word; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.totals td { background: #f2f2f2; border-top: 1px solid #080808; }
  .empty { text-align: center; padding: 14px; color: #666; }
  .disclaimer { margin-top: 12px; padding-top: 6px; border-top: 0.5px solid #ccc; font-size: 8px; color: #555; }
</style>
</head>
<body>
  ${isConfidentialWatermarked ? `<div class="wm">${esc(watermarkText)}</div><div class="wm-bar">WATERMARKED CONTROLLED COPY · ${esc(watermarkText)}</div>` : ""}
  <div class="hdr">
    <div class="brand">
      ${logoDataUri ? `<img class="logo" src="${logoDataUri}" alt="Logo" />` : ""}
      <div>
        <div class="co-name">${esc(report.company.name)}</div>
        <div class="co-meta">${esc(report.company.gstin ? `GSTIN: ${report.company.gstin}` : "")}</div>
        <div class="co-meta">${esc(report.company.address || "")}</div>
      </div>
    </div>
    <div class="title-box">
      <div class="rpt-title">${esc(report.title)}</div>
      <div class="co-meta">Ref: ${esc(report.reportRef)} · FY: ${esc(report.fyCode)}</div>
      <span class="badge">${esc(report.confidentialityLevel)}</span>
    </div>
  </div>
  <div class="meta-grid">
    <div><strong>Period:</strong> ${esc(report.periodLabel)}</div>
    <div><strong>Filters:</strong> ${esc(report.appliedFilters || "Default")}</div>
    <div><strong>Generated:</strong> ${esc(report.generatedAtIst)}</div>
    <div><strong>Generated By:</strong> ${esc(report.generatedByName)}</div>
  </div>
  ${kpiCards}
  <table>
    <thead><tr>${thCells}</tr></thead>
    <tbody>${bodyRows}${totalsRow}</tbody>
  </table>
  <div class="disclaimer">
    System-generated internal ERP management report (${esc(report.reportRef)}). This document uses operational database records and is not a statutory audited financial statement.
  </div>
</body>
</html>`;

  const page = await cachedReportBrowser.newPage();
  try {
    await page.setContent(html, { waitUntil: "networkidle0" });
    const pdfUint8 = await page.pdf({
      format: "A4",
      landscape: report.landscape,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div></div>`,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#555;padding:0 11mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;"><span>AVEN360 · ${esc(report.title)} (${esc(report.reportRef)})</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "14mm", right: "11mm", bottom: "16mm", left: "11mm" },
    });
    const buf = Buffer.from(pdfUint8);
    if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("Generated PDF failed signature verification.");
    }
    return buf;
  } finally {
    await page.close().catch(() => {});
  }
}

export async function renderHtmlToPdfBuffer(
  html: string,
  footerLeft = "AVEN360 · System Generated Document",
  landscape = false
): Promise<Buffer> {
  const puppeteer = (await import("puppeteer-core")).default;
  const cfg = await resolveBrowserCfg();
  if (!cfg.executablePath) {
    throw new Error("Chromium binary unavailable for PDF rendering.");
  }
  if (!cachedReportBrowser || !cachedReportBrowser.connected) {
    cachedReportBrowser = await puppeteer.launch({
      executablePath: cfg.executablePath,
      headless: cfg.headless,
      args: cfg.args,
    });
    cachedReportBrowser.on("disconnected", () => {
      cachedReportBrowser = null;
    });
  }
  const page = await cachedReportBrowser.newPage();
  try {
    await page.setContent(html, { waitUntil: "networkidle0" });
    const pdfUint8 = await page.pdf({
      format: "A4",
      landscape,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div></div>`,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#555;padding:0 11mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;"><span>${esc(footerLeft)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "14mm", right: "11mm", bottom: "16mm", left: "11mm" },
    });
    const buf = Buffer.from(pdfUint8);
    if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("Generated PDF failed signature verification.");
    }
    return buf;
  } finally {
    await page.close().catch(() => {});
  }
}
