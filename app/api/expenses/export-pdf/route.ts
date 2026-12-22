import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { initialCompany } from "@/lib/sample-data";
import { formatLegalBranding } from "@/lib/branding";
import {
  formatIndianDate,
  getCurrentBusinessDate,
  getCurrentFY,
  getFYDateRange,
  getMonthDateRange,
  normalizeFYCode,
} from "@/lib/financial-year";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function esc(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inrFormat(n: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
}

function inlineLogoDataUrl(): string {
  const candidates = [
    path.join(process.cwd(), "public", "assets", "aven_logo.png"),
    path.join(process.cwd(), "nextjs-app", "public", "assets", "aven_logo.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const b64 = fs.readFileSync(p).toString("base64");
        return `data:image/png;base64,${b64}`;
      }
    } catch {}
  }
  return "";
}

async function resolveBrowserLaunch(): Promise<{
  executablePath: string;
  args: string[];
  headless: boolean | "shell";
}> {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return {
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      headless: true,
    };
  }
  const winPaths = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const p of winPaths) {
    if (fs.existsSync(p)) {
      return {
        executablePath: p,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        headless: true,
      };
    }
  }
  const linuxPaths = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const p of linuxPaths) {
    if (fs.existsSync(p)) {
      return {
        executablePath: p,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        headless: true,
      };
    }
  }
  try {
    const chromium = (await import("@sparticuz/chromium")).default;
    const execPath = await chromium.executablePath();
    if (execPath) {
      return {
        executablePath: execPath,
        args: chromium.args,
        headless: "shell",
      };
    }
  } catch {}
  return { executablePath: "", args: [], headless: true };
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const canViewAll =
    auth.user.role === "Admin" ||
    auth.user.permissions.includes("expenses.view") ||
    auth.user.permissions.includes("expenses.review") ||
    auth.user.permissions.includes("expenses.approve");
  const canViewOwn =
    auth.user.permissions.includes("expenses.view_own") ||
    auth.user.permissions.includes("expenses.submit");

  if (!canViewAll && !canViewOwn) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  let page: any = null;
  let browser: any = null;

  try {
    await initDb();
    const body = await req.json().catch(() => ({}));
    const rawFy = String(body.fy || getCurrentFY()).trim();
    const fy = rawFy.toUpperCase() === "ALL" ? "ALL" : normalizeFYCode(rawFy);
    const monthKey = String(body.month || "ALL").trim();
    const statusFilter = String(body.status || "ALL").trim();
    const requestedScope = String(body.scope || "own").trim().toLowerCase();
    const targetUserId = body.targetUserId ? String(body.targetUserId).trim() : null;

    if ((requestedScope === "all" || (targetUserId && targetUserId !== auth.user.userId)) && !canViewAll) {
      return NextResponse.json(
        { error: "Forbidden: You are only authorized to export your own expense reports." },
        { status: 403 }
      );
    }

    const isCompanyWide = canViewAll && requestedScope === "all" && !targetUserId;
    const effectiveUserId = isCompanyWide ? null : targetUserId || auth.user.userId;

    const where: string[] = [];
    const params: any[] = [];
    if (effectiveUserId) {
      params.push(effectiveUserId);
      where.push(`ec.user_id = $${params.length}`);
    }

    let monthRange: { startDate: string; endDate: string; label: string; monthKey: string } | null = null;
    if (fy !== "ALL") {
      monthRange = monthKey && monthKey !== "ALL" ? getMonthDateRange(fy, monthKey) : null;
      if (monthRange) {
        params.push(monthRange.startDate, monthRange.endDate);
        where.push(`ec.expense_date >= $${params.length - 1} AND ec.expense_date <= $${params.length}`);
      } else {
        const range = getFYDateRange(fy);
        params.push(range.startDate, range.endDate);
        where.push(`ec.expense_date >= $${params.length - 1} AND ec.expense_date <= $${params.length}`);
      }
    }

    if (statusFilter && statusFilter !== "ALL") {
      params.push(statusFilter);
      where.push(`ec.status = $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const expRes = await query(
      `SELECT ec.*, ep.employee_id AS emp_code, ep.full_name AS emp_name, ep.department AS emp_dept
       FROM expense_claims ec
       LEFT JOIN employee_profiles ep ON ep.id = ec.employee_profile_id
       ${whereSql}
       ORDER BY ec.expense_date ASC, ec.created_at ASC`,
      params
    );
    const items = expRes?.rows || [];

    // Fetch dynamic Company Profile (default active profile first, then legacy company_info)
    let company = { ...initialCompany };
    try {
      const cpRes = await query(
        `SELECT name, legal_name, tagline, address, phone, email, website, gstin, pan, state, logo_url, bank_name, account_name, account_no, ifsc, branch
         FROM company_profiles
         WHERE is_active = true
         ORDER BY is_default DESC, created_at ASC
         LIMIT 1`,
        []
      ).catch(() => null);
      if (cpRes?.rows?.[0]?.name) {
        company = { ...company, ...cpRes.rows[0] };
      } else {
        const cRes = await query(`SELECT data FROM company_info WHERE id = 'primary' LIMIT 1`, []).catch(() => null);
        if (cRes?.rows?.[0]?.data) {
          company = { ...company, ...cRes.rows[0].data };
        }
      }
    } catch {}

    // Fetch Employee Profile for employee-specific report header
    let empProfile: { employee_id?: string; full_name?: string } | null = null;
    if (!isCompanyWide && effectiveUserId) {
      try {
        const epRes = await query(
          `SELECT employee_id, full_name FROM employee_profiles WHERE user_id = $1 LIMIT 1`,
          [effectiveUserId]
        );
        empProfile = epRes?.rows?.[0] || null;
      } catch {}
    }

    const totalRecorded = items.reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
    const approvedAmount = items
      .filter((r: any) => r.status === "Approved")
      .reduce((s: number, r: any) => s + Number(r.approved_amount ?? r.amount ?? 0), 0);
    const pendingAmount = items
      .filter((r: any) => r.status === "Submitted" || r.status === "Under Review" || r.status === "Draft")
      .reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
    const rejectedAmount = items
      .filter((r: any) => r.status === "Rejected")
      .reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
    const reimbursedAmount = items.reduce((s: number, r: any) => s + Number(r.reimbursed_amount || 0), 0);
    const pendingReimburseAmount = items
      .filter((r: any) => r.status === "Approved" && r.paid_by === "Self" && r.reimbursement_status !== "Reimbursed")
      .reduce(
        (s: number, r: any) =>
          s + Math.max(0, Number(r.approved_amount ?? r.amount ?? 0) - Number(r.reimbursed_amount || 0)),
        0
      );

    // Category-wise summary (Approved vs Total)
    const catMap = new Map<string, { count: number; total: number; approved: number }>();
    for (const r of items) {
      const cat = String(r.category_name || "General");
      const cur = catMap.get(cat) || { count: 0, total: 0, approved: 0 };
      cur.count += 1;
      cur.total += Number(r.amount || 0);
      if (r.status === "Approved") cur.approved += Number(r.approved_amount ?? r.amount ?? 0);
      catMap.set(cat, cur);
    }

    const reportTitle = monthRange ? "MONTHLY EXPENSE REPORT" : "ANNUAL EXPENSE REPORT";
    const reportPeriodLabel = monthRange
      ? monthRange.label
      : fy === "ALL"
      ? "All Financial Years"
      : `Full Year (01-04-${fy.slice(0, 4)} to 31-03-20${fy.slice(5, 7)})`;
    const generatedDate = formatIndianDate(getCurrentBusinessDate());
    const empNameDisplay = empProfile?.full_name || items[0]?.emp_name || auth.user.name;
    const empIdDisplay = empProfile?.employee_id || items[0]?.emp_code || "";
    const logoDataUrl = inlineLogoDataUrl();

    const safeFileMonth = monthRange ? `${monthRange.label.replace(/\s+/g, "_")}_` : "";
    const safeFyPart = fy === "ALL" ? "All_FY" : `FY_${fy}`;
    const empSuffix = !isCompanyWide && empIdDisplay ? `_${empIdDisplay}` : "";
    const fileName = `AVEN_Expense_Report_${safeFileMonth}${safeFyPart}${empSuffix}.pdf`;

    const rowsHtml =
      items.length === 0
        ? `<tr><td colspan="${isCompanyWide ? 9 : 8}" style="text-align:center;padding:18px;color:#555;">No expense records found for the selected period.</td></tr>`
        : items
            .map(
              (r: any, idx: number) => `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="white-space:nowrap;">${esc(formatIndianDate(r.expense_date))}</td>
            <td style="font-family:monospace;white-space:nowrap;">${esc(r.claim_no)}</td>
            ${isCompanyWide ? `<td>${esc(r.emp_name || "-")}</td>` : ""}
            <td>${esc(r.category_name || "-")}</td>
            <td>${esc(r.title || "")}${r.description ? `<div style="color:#555;font-size:7.5pt;margin-top:2px;">${esc(r.description)}</div>` : ""}</td>
            <td>${esc(r.payment_mode || "-")}</td>
            <td>${esc(r.status || "-")}</td>
            <td style="text-align:right;font-family:monospace;white-space:nowrap;">${esc(inrFormat(Number(r.status === "Approved" ? (r.approved_amount ?? r.amount) : r.amount || 0)))}</td>
          </tr>`
            )
            .join("");

    const catRowsHtml = Array.from(catMap.entries())
      .map(
        ([cat, stat]) => `
        <tr>
          <td>${esc(cat)}</td>
          <td style="text-align:center;">${stat.count}</td>
          <td style="text-align:right;font-family:monospace;">${esc(inrFormat(stat.total))}</td>
          <td style="text-align:right;font-family:monospace;">${esc(inrFormat(stat.approved))}</td>
        </tr>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(fileName)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm 10mm 14mm 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: #000000; background: #ffffff; font-size: 8.5pt; line-height: 1.35; }
  .outer-box { border: 1.5px solid #000000; width: 100%; background: #ffffff; }
  .letterhead { display: flex; justify-content: space-between; align-items: flex-start; padding: 10px 12px; border-bottom: 1.5px solid #000000; }
  .company-name { font-size: 14pt; font-weight: 800; letter-spacing: 0.3px; margin: 0; }
  .parent-line { font-size: 9pt; font-weight: 700; margin: 2px 0; }
  .meta-line { font-size: 8pt; color: #111111; margin: 1.5px 0; }
  .logo-box { text-align: right; }
  .logo-box img { height: 54px; width: auto; object-fit: contain; display: block; margin-left: auto; margin-bottom: 4px; }
  .title-bar { background: #162f56; color: #ffffff; text-align: center; font-weight: 700; font-size: 10pt; padding: 6px 10px; letter-spacing: 0.6px; border-bottom: 1px solid #000000; }
  .scope-bar { display: flex; justify-content: space-between; gap: 12px; padding: 6px 12px; border-bottom: 1px solid #000000; background: #f8fafc; font-size: 8pt; }
  table.data-table { width: 100%; border-collapse: collapse; font-size: 8pt; }
  table.data-table thead { display: table-header-group; }
  table.data-table th { background: #000000; color: #ffffff; font-weight: 700; padding: 5px 6px; border-right: 1px solid #333; border-bottom: 1px solid #000000; text-align: left; }
  table.data-table th:last-child { border-right: none; }
  table.data-table td { padding: 5px 6px; border-right: 1px solid #000000; border-bottom: 1px solid #000000; vertical-align: top; }
  table.data-table td:last-child { border-right: none; }
  .summary-grid { display: flex; border-top: 1px solid #000000; }
  .summary-left { flex: 1; padding: 8px 10px; border-right: 1px solid #000000; }
  .summary-right { width: 270px; padding: 8px 10px; }
  .sum-row { display: flex; justify-content: space-between; padding: 2.5px 0; border-bottom: 1px solid #e2e8f0; font-size: 8pt; }
  .sum-row:last-child { border-bottom: none; font-weight: 700; }
  table.cat-table { width: 100%; border-collapse: collapse; font-size: 7.5pt; margin-top: 4px; }
  table.cat-table th, table.cat-table td { border: 1px solid #000000; padding: 3px 5px; }
  table.cat-table th { background: #f1f5f9; text-align: left; }
  .sys-footer { margin-top: 3mm; text-align: center; font-size: 8pt; font-weight: 400; color: #555555; background: #ffffff; }
</style>
</head>
<body>
  <div class="outer-box">
    <div class="letterhead">
      <div>
        <div class="company-name">${esc(company.name)}</div>
        ${formatLegalBranding(company.tagline) ? `<div class="parent-line">${esc(formatLegalBranding(company.tagline))}</div>` : ""}
        <div class="meta-line">${esc(company.address)}</div>
        <div class="meta-line">Phone: ${esc(company.phone)} | Email: ${esc(company.email)}</div>
        <div class="meta-line"><strong>GSTIN:</strong> ${esc(company.gstin)} | <strong>PAN No:</strong> ${esc(company.pan)} | <strong>State:</strong> ${esc(company.state)}</div>
      </div>
      <div class="logo-box">
        ${logoDataUrl ? `<img src="${logoDataUrl}" alt="Company Logo" />` : ""}
        <div class="meta-line"><strong>Financial Year:</strong> ${esc(fy === "ALL" ? "All Years" : fy)}</div>
        <div class="meta-line"><strong>Report Period:</strong> ${esc(reportPeriodLabel)}</div>
        <div class="meta-line"><strong>Generated Date:</strong> ${esc(generatedDate)}</div>
      </div>
    </div>

    <div class="title-bar">${esc(reportTitle)}</div>

    <div class="scope-bar">
      <div>
        <strong>Scope:</strong> ${
          isCompanyWide
            ? "Authorized Company-Wide Expense Report"
            : `Employee: ${esc(empNameDisplay)}${empIdDisplay ? ` (${esc(empIdDisplay)})` : ""}`
        }
      </div>
      <div>
        <strong>Status Filter:</strong> ${esc(statusFilter === "ALL" ? "All Statuses" : statusFilter)} &bull; <strong>Records:</strong> ${items.length}
      </div>
    </div>

    <table class="data-table">
      <thead>
        <tr>
          <th style="width:28px;text-align:center;">Sr.</th>
          <th style="width:68px;">Date</th>
          <th style="width:98px;">Claim ID</th>
          ${isCompanyWide ? `<th style="width:88px;">Employee</th>` : ""}
          <th style="width:85px;">Category</th>
          <th>Description / Particulars</th>
          <th style="width:76px;">Mode</th>
          <th style="width:64px;">Status</th>
          <th style="width:82px;text-align:right;">Amount (₹)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="summary-grid">
      <div class="summary-left">
        <div style="font-weight:700;font-size:8pt;margin-bottom:4px;">CATEGORY-WISE SUMMARY</div>
        ${
          catMap.size === 0
            ? `<div style="font-size:7.5pt;color:#555;">No category entries.</div>`
            : `<table class="cat-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th style="text-align:center;width:42px;">Claims</th>
                    <th style="text-align:right;width:82px;">Recorded</th>
                    <th style="text-align:right;width:82px;">Approved</th>
                  </tr>
                </thead>
                <tbody>${catRowsHtml}</tbody>
              </table>`
        }
      </div>
      <div class="summary-right">
        <div style="font-weight:700;font-size:8pt;margin-bottom:4px;">EXPENSE &amp; SETTLEMENT SUMMARY</div>
        <div class="sum-row"><span>Total Recorded Expense</span><span style="font-family:monospace;">${esc(inrFormat(totalRecorded))}</span></div>
        <div class="sum-row"><span>Approved Expense Amount</span><span style="font-family:monospace;">${esc(inrFormat(approvedAmount))}</span></div>
        <div class="sum-row"><span>Pending Approval Amount</span><span style="font-family:monospace;">${esc(inrFormat(pendingAmount))}</span></div>
        <div class="sum-row"><span>Rejected Expense Amount</span><span style="font-family:monospace;">${esc(inrFormat(rejectedAmount))}</span></div>
        <div class="sum-row"><span>Reimbursed (Settlement)</span><span style="font-family:monospace;">${esc(inrFormat(reimbursedAmount))}</span></div>
        <div class="sum-row"><span>Pending Reimbursement</span><span style="font-family:monospace;">${esc(inrFormat(pendingReimburseAmount))}</span></div>
      </div>
    </div>
  </div>
  <div class="sys-footer">This is a system-generated expense report.</div>
</body>
</html>`;

    const launchCfg = await resolveBrowserLaunch();
    if (!launchCfg.executablePath) {
      return NextResponse.json(
        { error: "PDF rendering browser unavailable on server." },
        { status: 503 }
      );
    }

    const puppeteer = (await import("puppeteer-core")).default;
    browser = await puppeteer.launch({
      executablePath: launchCfg.executablePath,
      headless: launchCfg.headless,
      args: launchCfg.args,
    });
    page = await browser.newPage();
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 15000 });
    const pdfUint8 = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: `<span></span>`,
      footerTemplate: `<div style="width:100%;text-align:right;font-size:7pt;color:#666;padding-right:10mm;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
      margin: { top: "10mm", right: "10mm", bottom: "14mm", left: "10mm" },
    });

    await logAudit(
      "EXPENSE_REPORT_PDF_EXPORTED",
      auth.user.email,
      `Exported ${fileName} (${items.length} records)`,
      { actorName: auth.user.name, module: "expenses", recordRef: fileName, outcome: "success" }
    );

    const pdfBuf = Buffer.from(pdfUint8);
    return new NextResponse(pdfBuf, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Expense-Report-Count": String(items.length),
      },
    });
  } catch (err: any) {
    console.error("Expense PDF export error:", err);
    return NextResponse.json({ error: "Failed to export expense report PDF." }, { status: 500 });
  } finally {
    if (page) {
      try {
        await page.close();
      } catch {}
    }
    if (browser) {
      try {
        await browser.close();
      } catch {}
    }
  }
}
