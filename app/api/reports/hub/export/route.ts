import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { initDb, query } from "@/lib/db";
import { authenticateRequest, createSecurityAlert, logAudit } from "@/lib/auth";
import { canAccessReportsHub, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { recordExportFailure, recordRateLimitHit } from "@/lib/observability";
import {
  canAccessSpecificReport,
  generateReportsHubPayload,
  type ReportsHubType,
} from "@/lib/reports-hub";
import { sanitizeCsvExcelCell } from "@/lib/accounting-engine";
import { generateCaConsolidatedWorkbookBuffer } from "@/lib/ca-workbook";
import { inlineSafePdfAssets, renderHtmlToPdfBuffer } from "@/lib/vector-pdf";

export const dynamic = "force-dynamic";

const exportBurstMap = new Map<string, number[]>();
const EXPORT_BURST_WINDOW_MS = 5 * 60 * 1000;
const EXPORT_BURST_MAX = 30;

function checkExportRateLimit(userId: string): boolean {
  const now = Date.now();
  const prev = (exportBurstMap.get(userId) || []).filter((ts) => now - ts < EXPORT_BURST_WINDOW_MS);
  if (prev.length >= EXPORT_BURST_MAX) {
    exportBurstMap.set(userId, prev);
    return false;
  }
  prev.push(now);
  exportBurstMap.set(userId, prev);
  return true;
}

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const sp = req.nextUrl.searchParams;
  const reportType = (sp.get("reportType") || "sales_register") as ReportsHubType;
  const format = (sp.get("format") || "xlsx").toLowerCase();

  const hasDocSpecificExport =
    reportType === "quotation_register" && hasPermission(auth.user, "quotations.export");
  if (
    (!canAccessReportsHub(auth.user) && !canAccessSpecificReport(auth.user, reportType)) ||
    (!isCanonicalAdminSubject(auth.user) &&
      !hasPermission(auth.user, "reports.export") &&
      !hasPermission(auth.user, "finance.export") &&
      !hasDocSpecificExport)
  ) {
    await logAudit(
      auth.user.userId,
      "REPORT_ACCESS_DENIED",
      { reportType, format },
      { actorName: auth.user.name, module: "reports", recordRef: reportType, outcome: "DENIED" }
    ).catch(() => {});
    return NextResponse.json({ error: "Forbidden: Report export permission required." }, { status: 403 });
  }

  if (!canAccessSpecificReport(auth.user, reportType)) {
    await logAudit(
      auth.user.userId,
      "REPORT_ACCESS_DENIED",
      { reportType, format },
      { actorName: auth.user.name, module: "reports", recordRef: reportType, outcome: "DENIED" }
    ).catch(() => {});
    return NextResponse.json({ error: "Forbidden: Insufficient permission for this report." }, { status: 403 });
  }

  if (!checkExportRateLimit(auth.user.userId)) {
    recordRateLimitHit();
    await createSecurityAlert({
      category: "BULK_EXPORT_ANOMALY",
      severity: "warning",
      title: "Rapid report export burst blocked",
      message: `Rapid report export burst blocked (${reportType}/${format}).`,
      actorEmail: auth.user.email,
      targetRef: reportType,
    }).catch(() => {});
    return NextResponse.json(
      { error: "Export rate limit exceeded. Please wait a few minutes before exporting more reports." },
      { status: 429 }
    );
  }

  try {
    await initDb();
    const periodPreset = sp.get("periodPreset") as "full_fy" | "this_month" | "last_month" | "quarter" | "custom" | "all_time" | null;
    const selectedIdsParam = (sp.get("selectedIds") || "").trim();
    const columnsParam = (sp.get("columns") || "").trim();
    const lastNRaw = parseInt(sp.get("lastN") || "", 10);
    const minAmtRaw = sp.get("minAmount");
    const maxAmtRaw = sp.get("maxAmount");
    const [payload, compRes, profRes] = await Promise.all([
      generateReportsHubPayload(auth.user, {
        reportType,
        fy: sp.get("fy") || undefined,
        periodPreset: periodPreset || undefined,
        month: sp.get("month") || undefined,
        quarter: sp.get("quarter") || undefined,
        fromDate: sp.get("fromDate") || undefined,
        toDate: sp.get("toDate") || undefined,
        client: sp.get("client") || undefined,
        supplier: sp.get("supplier") || undefined,
        employee: sp.get("employee") || undefined,
        accountId: sp.get("accountId") || undefined,
        orderNo: sp.get("orderNo") || undefined,
        department: sp.get("department") || undefined,
        selectedIds: selectedIdsParam ? selectedIdsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
        gstType: sp.get("gstType") || undefined,
        paymentStatus: sp.get("paymentStatus") || undefined,
        docStatus: sp.get("docStatus") || undefined,
        search: sp.get("search") || undefined,
        lastN: Number.isFinite(lastNRaw) && lastNRaw > 0 ? lastNRaw : undefined,
        sortBy: sp.get("sortBy") || undefined,
        sortDir: sp.get("sortDir") === "asc" ? "asc" : sp.get("sortDir") === "desc" ? "desc" : undefined,
        columns: columnsParam ? columnsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
        minAmount: minAmtRaw !== null && minAmtRaw !== "" && Number.isFinite(Number(minAmtRaw)) ? Number(minAmtRaw) : undefined,
        maxAmount: maxAmtRaw !== null && maxAmtRaw !== "" && Number.isFinite(Number(maxAmtRaw)) ? Number(maxAmtRaw) : undefined,
        page: 1,
        limit: 50000,
        exportAll: true,
      }),
      query(`SELECT data FROM company_info WHERE id = 'primary' LIMIT 1`, []).catch(() => null),
      query(`SELECT name, gstin, address, city, state, logo_url FROM company_profiles WHERE is_active = true ORDER BY is_default DESC, created_at ASC, id ASC LIMIT 1`, []).catch(() => null),
    ]);

    const prof = profRes?.rows?.[0];
    const compData = compRes?.rows?.[0]?.data && typeof compRes.rows[0].data === "object" ? compRes.rows[0].data : null;
    const companyName = prof?.name || compData?.companyName || compData?.name || "AVEN INDUSTRIAL AUTOMATION";
    const companyGstin = prof?.gstin || compData?.gstin || "";
    const logoUrl = prof?.logo_url || compData?.logo || "/assets/aven_logo.png";
    const generatedAt = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
    const appliedFilters = [
      sp.get("client") ? `Customer: ${sp.get("client")}` : "",
      sp.get("supplier") ? `Supplier: ${sp.get("supplier")}` : "",
      sp.get("employee") ? `Employee: ${sp.get("employee")}` : "",
      sp.get("accountId") ? `Account: ${sp.get("accountId")}` : "",
      sp.get("gstType") && sp.get("gstType") !== "all" ? `GST: ${sp.get("gstType")}` : "",
      sp.get("paymentStatus") && sp.get("paymentStatus") !== "all" ? `Payment: ${sp.get("paymentStatus")}` : "",
      sp.get("search") ? `Search: ${sp.get("search")}` : "",
    ]
      .filter(Boolean)
      .join(" | ");

    if (format === "pdf" || format === "print" || format === "html") {
      const colHeaders = payload.columns
        .map((c) => `<th style="text-align:${c.align || "left"};padding:6px 8px;border:1px solid #080808;background:#080808;color:#fff;font-size:9.5px;">${escHtml(c.label)}</th>`)
        .join("");
      const bodyRows = payload.rows
        .map(
          (r) =>
            `<tr>${payload.columns
              .map((c) => {
                const raw = r[c.key];
                const txt = c.isCurrency ? `Rs. ${Number(raw || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : String(raw ?? "-");
                return `<td style="text-align:${c.align || "left"};padding:5px 8px;border:1px solid #d4d4d8;font-size:9.5px;">${escHtml(txt)}</td>`;
              })
              .join("")}</tr>`
        )
        .join("");
      const totalRow =
        Object.keys(payload.totals || {}).length > 0
          ? `<tr style="font-weight:700;background:#f4f4f5;">${payload.columns
              .map((c, idx) => {
                const tVal = payload.totals[c.key];
                const txt =
                  idx === 0
                    ? "GRAND TOTAL"
                    : tVal !== undefined
                    ? `Rs. ${Number(tVal).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : "";
                return `<td style="text-align:${c.align || "left"};padding:6px 8px;border:1px solid #080808;font-size:10px;">${escHtml(txt)}</td>`;
              })
              .join("")}</tr>`
          : "";
      const summarySection =
        Array.isArray(payload.summaryCards) && payload.summaryCards.length > 0
          ? `<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:12px;">${payload.summaryCards
              .map(
                (card) =>
                  `<div style="border:1px solid #d4d4d8;padding:6px 8px;border-radius:4px;"><div style="font-size:8px;color:#52525b;">${escHtml(card.label)}</div><div style="font-size:11px;font-weight:700;margin-top:2px;">${card.isCurrency ? `Rs. ${Number(card.value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : escHtml(card.value)}</div>${card.note ? `<div style="font-size:7.5px;color:#71717a;">${escHtml(card.note)}</div>` : ""}</div>`
              )
              .join("")}</div>`
          : "";

      const useLandscape = payload.columns.length > 7;
      const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>${escHtml(payload.title)}</title>
<style>
@page{size:A4 ${useLandscape ? "landscape" : "portrait"};margin:10mm 9mm 14mm 9mm;}
body{font-family:Arial,Helvetica,sans-serif;color:#17191C;margin:0;padding:4px;background:#ffffff;}
table{width:100%;border-collapse:collapse;table-layout:auto;}
thead{display:table-header-group;}
thead th{background:#17191C !important;color:#FFFFFF !important;font-size:8.5px;font-weight:700;padding:5px 6px;border:1px solid #373F48;letter-spacing:0.2px;}
tbody tr:nth-child(even){background:#F4F6F8;}
tbody td{padding:4px 6px;border:1px solid #D4D9DF;font-size:8.5px;vertical-align:top;font-variant-numeric:tabular-nums;}
tr{page-break-inside:avoid;}
</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #17191C;padding-bottom:7px;margin-bottom:9px;background:linear-gradient(90deg,#F7F9FB 0%,#FFFFFF 100%);padding:8px 10px 7px 10px;border:1px solid #AAB1BA;border-bottom:2.5px solid #17191C;border-radius:3px;">
  <div style="display:flex;align-items:center;gap:10px;">
    <img src="${escHtml(logoUrl)}" alt="" style="height:34px;width:auto;object-fit:contain;" />
    <div>
      <div style="font-size:13.5px;font-weight:700;color:#17191C;">${escHtml(companyName)}</div>
      <div style="font-size:11px;font-weight:700;margin-top:1px;color:#080808;">${escHtml(payload.title)}</div>
      <div style="font-size:8.5px;color:#525860;margin-top:1px;">Period: ${escHtml(payload.periodLabel)} | Records: ${payload.allFilteredCount}${appliedFilters ? ` | ${escHtml(appliedFilters)}` : ""}</div>
    </div>
  </div>
  <div style="font-size:8.2px;color:#525860;text-align:right;line-height:1.45;">
    ${companyGstin ? `<strong>GSTIN:</strong> ${escHtml(companyGstin)}<br/>` : ""}
    <strong>Ref:</strong> ${escHtml(reportType.toUpperCase())}<br/>
    <strong>Generated:</strong> ${escHtml(generatedAt)} IST<br/>
    <strong>By:</strong> ${escHtml(auth.user.name)}
  </div>
</div>
${summarySection}
<table><thead><tr>${colHeaders}</tr></thead><tbody>${bodyRows || `<tr><td colspan="${Math.max(1, payload.columns.length)}" style="text-align:center;padding:18px;border:1px solid #D4D9DF;color:#62676D;">No records for the selected period.</td></tr>`}${totalRow}</tbody></table>
${payload.reconciliationNote ? `<div style="margin-top:8px;padding:5px 8px;border-left:2.5px solid #17191C;background:#F4F6F8;font-size:8px;color:#454B52;">Note: ${escHtml(payload.reconciliationNote)}</div>` : ""}
</body></html>`;

      if (format === "pdf") {
        const safeHtml = await inlineSafePdfAssets(html);
        const pdfBytes = await renderHtmlToPdfBuffer(safeHtml, {
          landscape: useLandscape,
          marginMm: { top: "10mm", right: "9mm", bottom: "14mm", left: "9mm" },
          displayHeaderFooter: true,
          headerTemplate: "<span></span>",
          footerTemplate: `<div style="width:100%;font-size:7.5px;color:#62676D;padding:0 9mm;display:flex;justify-content:space-between;border-top:0.5px solid #D4D9DF;padding-top:3px;"><span>${escHtml(companyName)} &middot; Titanium Report &middot; ${escHtml(reportType)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
        });
        const safePdfName = `${reportType}_${payload.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, "_")}.pdf`;
        await logAudit(
          auth.user.userId,
          "REPORT_EXPORTED",
          { reportType, format: "pdf", periodLabel: payload.periodLabel, rowCount: payload.allFilteredCount },
          { actorName: auth.user.name, module: "reports", recordRef: safePdfName, outcome: "SUCCESS" }
        ).catch(() => {});
        const CHUNK_SIZE = 64 * 1024;
        const pdfStream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (let off = 0; off < pdfBytes.length; off += CHUNK_SIZE) {
              const end = Math.min(off + CHUNK_SIZE, pdfBytes.length);
              controller.enqueue(new Uint8Array(pdfBytes.buffer, pdfBytes.byteOffset + off, end - off));
            }
            controller.close();
          },
        });
        const pdfHeaders: Record<string, string> = {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safePdfName}"`,
          "Cache-Control": "no-store",
          "X-PDF-Streamed": "true",
          "X-PDF-Bytes": String(pdfBytes.length),
        };
        if (pdfBytes.length <= 4 * 1024 * 1024) {
          pdfHeaders["Content-Length"] = String(pdfBytes.length);
        }
        return new NextResponse(pdfStream, { status: 200, headers: pdfHeaders });
      }

      await logAudit(
        auth.user.userId,
        "REPORT_EXPORTED",
        { reportType, format: "print", periodLabel: payload.periodLabel, rowCount: payload.allFilteredCount },
        { actorName: auth.user.name, module: "reports", recordRef: reportType, outcome: "SUCCESS" }
      ).catch(() => {});
      return new NextResponse(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (format === "csv") {
      const escCsv = (val: unknown) => {
        const s = String(sanitizeCsvExcelCell(val ?? ""));
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines: string[] = [
        payload.columns.map((c) => escCsv(c.label)).join(","),
        ...payload.rows.map((r) =>
          payload.columns
            .map((c) => {
              const v = r[c.key];
              return c.isCurrency ? Number(v || 0).toFixed(2) : escCsv(v ?? "");
            })
            .join(",")
        ),
      ];
      if (Object.keys(payload.totals || {}).length > 0) {
        lines.push(
          payload.columns
            .map((c, idx) => {
              if (idx === 0) return escCsv("GRAND TOTAL");
              const t = payload.totals[c.key];
              return t !== undefined ? Number(t).toFixed(2) : "";
            })
            .join(",")
        );
      }
      const csvBody = "\uFEFF" + lines.join("\r\n");
      const safeCsvName = `${reportType}_${payload.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, "_")}.csv`;
      await logAudit(
        auth.user.userId,
        "REPORT_EXPORTED",
        { reportType, format: "csv", periodLabel: payload.periodLabel, rowCount: payload.allFilteredCount },
        { actorName: auth.user.name, module: "reports", recordRef: safeCsvName, outcome: "SUCCESS" }
      ).catch(() => {});
      return new NextResponse(csvBody, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeCsvName}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "financial_workbook") {
      if (
        !isCanonicalAdminSubject(auth.user) &&
        !hasPermission(auth.user, "reports.confidential") &&
        !hasPermission(auth.user, "finance.accounts") &&
        !hasPermission(auth.user, "finance.reports")
      ) {
        return NextResponse.json({ error: "Forbidden: Financial Workbook requires Finance/Confidential permission." }, { status: 403 });
      }
      const workbookSpecs: Array<{ sheet: string; type: ReportsHubType }> = [
        { sheet: "01 Financial Summary", type: "order_financial_summary" },
        { sheet: "02 Orders", type: "order_execution_report" },
        { sheet: "03 Customer Payments", type: "customer_payment_register" },
        { sheet: "04 Invoices", type: "sales_register" },
        { sheet: "05 Billed & Unbilled", type: "billing_unbilled_statement" },
        { sheet: "06 Purchase Bills", type: "purchase_register" },
        { sheet: "07 Supplier Payments", type: "supplier_payment_register" },
        { sheet: "08 Expenses", type: "expense_register" },
        { sheet: "09 Outstanding", type: "outstanding_receivables" },
        { sheet: "10 GST Summary", type: "gst_summary" },
        { sheet: "11 Monthly Breakup", type: "period_breakup_monthly" },
        { sheet: "12 Profitability", type: "project_profitability" },
        { sheet: "13 Cash Flow", type: "cash_flow_forecast" },
        { sheet: "14 Reconciliation", type: "payment_reconciliation_exceptions" },
      ];
      const fwb = new ExcelJS.Workbook();
      fwb.creator = "AVEN360 ERP";
      fwb.created = new Date();
      for (const spec of workbookSpecs) {
        if (!canAccessSpecificReport(auth.user, spec.type)) continue;
        const pData = await generateReportsHubPayload(auth.user, {
          reportType: spec.type,
          fy: sp.get("fy") || undefined,
          periodPreset: periodPreset || undefined,
          fromDate: sp.get("fromDate") || undefined,
          toDate: sp.get("toDate") || undefined,
          page: 1,
          limit: 50000,
          exportAll: true,
        }).catch(() => null);
        if (!pData) continue;
        const ws = fwb.addWorksheet(spec.sheet.slice(0, 31), { views: [{ state: "frozen", ySplit: 4 }] });
        const cc = Math.max(2, pData.columns.length);
        ws.mergeCells(1, 1, 1, cc);
        ws.getCell(1, 1).value = `${companyName} — ${pData.title}`;
        ws.getCell(1, 1).font = { bold: true, size: 12 };
        ws.mergeCells(2, 1, 2, cc);
        ws.getCell(2, 1).value = `Period: ${pData.periodLabel} | Rows: ${pData.allFilteredCount} | Generated: ${generatedAt} IST`;
        ws.getCell(2, 1).font = { size: 9, color: { argb: "FF525860" } };
        const hdr = ws.getRow(4);
        pData.columns.forEach((col, i) => {
          const cell = hdr.getCell(i + 1);
          cell.value = col.label;
          cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 9.5 };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17191C" } };
          cell.alignment = { horizontal: col.align || "left", vertical: "middle" };
          ws.getColumn(i + 1).width = Math.max(14, Math.min(34, col.label.length + 5));
        });
        hdr.height = 22;
        if (pData.columns.length > 0) {
          ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: pData.columns.length } };
        }
        pData.rows.forEach((r: any, rIdx: number) => {
          const row = ws.getRow(5 + rIdx);
          pData.columns.forEach((col, cIdx) => {
            const cell = row.getCell(cIdx + 1);
            const v = r[col.key];
            if (col.isCurrency && v !== null && v !== undefined) {
              cell.value = Number(v || 0);
              cell.numFmt = "₹#,##0.00";
              cell.alignment = { horizontal: "right" };
            } else if (typeof v === "number" && Number.isFinite(v)) {
              cell.value = v;
              cell.alignment = { horizontal: col.align || "right" };
            } else {
              cell.value = sanitizeCsvExcelCell(v ?? "");
            }
          });
        });
      }
      const fwbBuf = await fwb.xlsx.writeBuffer();
      const safeFwbName = `AVEN360_Financial_Workbook_${(sp.get("fy") || "current").replace(/[^a-zA-Z0-9_-]+/g, "_")}.xlsx`;
      await logAudit(
        auth.user.userId,
        "REPORT_EXPORTED",
        { reportType: "financial_workbook", format: "xlsx", fy: sp.get("fy") || "current" },
        { actorName: auth.user.name, module: "reports", recordRef: safeFwbName, outcome: "SUCCESS" }
      ).catch(() => {});
      return new NextResponse(Buffer.from(fwbBuf as ArrayBuffer), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${safeFwbName}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "audit_pack") {
      if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "reports.confidential") && !hasPermission(auth.user, "finance.accounts") && !hasPermission(auth.user, "finance.reports") && !hasPermission(auth.user, "audit_logs.export")) {
        return NextResponse.json({ error: "Forbidden: Full Audit Pack export requires Finance/Audit permission." }, { status: 403 });
      }
      const { generateAuditPackZipBuffer } = await import("@/lib/audit-pack");
      const { buffer, filename } = await generateAuditPackZipBuffer({
        user: auth.user,
        fy: sp.get("fy") || undefined,
        companyName,
        companyGstin,
      });
      await logAudit(auth.user.userId, "AUDIT_PACK_EXPORTED", { fy: sp.get("fy") || "current", filename }, { actorName: auth.user.name, module: "reports", recordRef: filename, outcome: "SUCCESS" }).catch(() => {});
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "ca_workbook") {
      if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "reports.confidential") && !hasPermission(auth.user, "finance.accounts") && !hasPermission(auth.user, "finance.reports")) {
        return NextResponse.json({ error: "Forbidden: CA Accounts Workbook requires Finance/Confidential export permission." }, { status: 403 });
      }
      const { buffer, filename } = await generateCaConsolidatedWorkbookBuffer({
        fy: sp.get("fy") || undefined,
        companyName,
        companyGstin,
      });
      await logAudit(auth.user.userId, "CA_WORKBOOK_EXPORTED", { fy: sp.get("fy") || "current", filename }, { actorName: auth.user.name, module: "reports", recordRef: filename, outcome: "SUCCESS" }).catch(() => {});
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // Native .xlsx workbook via ExcelJS
    const wb = new ExcelJS.Workbook();
    wb.creator = "AVEN360 ERP";
    wb.created = new Date();
    const sheet = wb.addWorksheet("Report", {
      views: [{ state: "frozen", ySplit: 5 }],
    });

    const colCount = Math.max(2, payload.columns.length);
    sheet.mergeCells(1, 1, 1, colCount);
    sheet.getCell(1, 1).value = companyGstin ? `${companyName} (GSTIN: ${companyGstin})` : companyName;
    sheet.getCell(1, 1).font = { bold: true, size: 14 };

    sheet.mergeCells(2, 1, 2, colCount);
    sheet.getCell(2, 1).value = payload.title;
    sheet.getCell(2, 1).font = { bold: true, size: 11 };

    sheet.mergeCells(3, 1, 3, colCount);
    sheet.getCell(3, 1).value = `Period: ${payload.periodLabel}   |   Filtered Records: ${payload.allFilteredCount}   |   Generated: ${generatedAt} IST`;
    sheet.getCell(3, 1).font = { size: 9.5, color: { argb: "FF52525B" } };

    const headerRow = sheet.getRow(5);
    payload.columns.forEach((col, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = col.label;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF080808" } };
      cell.alignment = { horizontal: col.align || "left", vertical: "middle" };
      sheet.getColumn(i + 1).width = Math.max(16, Math.min(36, col.label.length + 6));
    });
    headerRow.height = 24;

    if (payload.columns.length > 0) {
      sheet.autoFilter = {
        from: { row: 5, column: 1 },
        to: { row: 5, column: payload.columns.length },
      };
    }

    payload.rows.forEach((r, idx) => {
      const row = sheet.getRow(6 + idx);
      payload.columns.forEach((col, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        const val = r[col.key];
        if (col.isCurrency) {
          cell.value = Number(val || 0);
          cell.numFmt = "₹#,##0.00";
          cell.alignment = { horizontal: "right" };
        } else if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
          const parsedDt = new Date(`${val.trim()}T00:00:00Z`);
          if (!Number.isNaN(parsedDt.getTime())) {
            cell.value = parsedDt;
            cell.numFmt = "yyyy-mm-dd";
          } else {
            cell.value = sanitizeCsvExcelCell(val);
          }
        } else if (typeof val === "number" && Number.isFinite(val)) {
          cell.value = val;
          cell.alignment = { horizontal: col.align || "right" };
        } else {
          cell.value = sanitizeCsvExcelCell(val ?? "");
        }
      });
    });

    if (Object.keys(payload.totals || {}).length > 0) {
      const tRow = sheet.getRow(6 + payload.rows.length);
      payload.columns.forEach((col, cIdx) => {
        const cell = tRow.getCell(cIdx + 1);
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F4F5" } };
        if (cIdx === 0) {
          cell.value = "GRAND TOTAL";
        } else if (payload.totals[col.key] !== undefined) {
          cell.value = Number(payload.totals[col.key]);
          if (col.isCurrency) cell.numFmt = "₹#,##0.00";
          cell.alignment = { horizontal: "right" };
        }
      });
    }

    const buf = await wb.xlsx.writeBuffer();
    const safeName = `${reportType}_${payload.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, "_")}.xlsx`;
    await logAudit(
      auth.user.userId,
      "REPORT_EXPORTED",
      { reportType, format: "xlsx", periodLabel: payload.periodLabel, rowCount: payload.allFilteredCount },
      { actorName: auth.user.name, module: "reports", recordRef: safeName, outcome: "SUCCESS" }
    ).catch(() => {});
    return new NextResponse(Buffer.from(buf as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    recordExportFailure("/api/reports/hub/export", reportType, format, err?.message || "Export failed");
    return NextResponse.json({ error: err?.message || "Failed to export report." }, { status: 500 });
  }
}
