import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { initDb, query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { canAccessReportsHub, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  canAccessSpecificReport,
  generateReportsHubPayload,
  type ReportsHubType,
} from "@/lib/reports-hub";

export const dynamic = "force-dynamic";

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
  if (
    !canAccessReportsHub(auth.user) ||
    (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "reports.export") && !hasPermission(auth.user, "finance.export"))
  ) {
    return NextResponse.json({ error: "Forbidden: Report export permission required." }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const reportType = (sp.get("reportType") || "sales_register") as ReportsHubType;
  const format = (sp.get("format") || "xlsx").toLowerCase();

  if (!canAccessSpecificReport(auth.user, reportType)) {
    return NextResponse.json({ error: "Forbidden: Insufficient permission for this report." }, { status: 403 });
  }

  try {
    await initDb();
    const [payload, compRes] = await Promise.all([
      generateReportsHubPayload(auth.user, {
        reportType,
        fy: sp.get("fy") || undefined,
        month: sp.get("month") || undefined,
        quarter: sp.get("quarter") || undefined,
        fromDate: sp.get("fromDate") || undefined,
        toDate: sp.get("toDate") || undefined,
        client: sp.get("client") || undefined,
        supplier: sp.get("supplier") || undefined,
        orderNo: sp.get("orderNo") || undefined,
        gstType: sp.get("gstType") || undefined,
        paymentStatus: sp.get("paymentStatus") || undefined,
        docStatus: sp.get("docStatus") || undefined,
        search: sp.get("search") || undefined,
        page: 1,
        limit: 5000,
      }),
      query(`SELECT data FROM company_info WHERE id = 'primary' LIMIT 1`, []).catch(() => null),
    ]);

    const compData = compRes?.rows?.[0]?.data && typeof compRes.rows[0].data === "object" ? compRes.rows[0].data : null;
    const companyName = compData?.companyName || compData?.name || "Aven Industrial Automation";
    const generatedAt = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    if (format === "print" || format === "html") {
      const colHeaders = payload.columns
        .map((c) => `<th style="text-align:${c.align || "left"};padding:6px 8px;border:1px solid #080808;background:#080808;color:#fff;font-size:10px;">${escHtml(c.label)}</th>`)
        .join("");
      const bodyRows = payload.rows
        .map(
          (r) =>
            `<tr>${payload.columns
              .map((c) => {
                const raw = r[c.key];
                const txt = c.isCurrency ? `₹${Number(raw || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : String(raw ?? "-");
                return `<td style="text-align:${c.align || "left"};padding:5px 8px;border:1px solid #d4d4d8;font-size:10px;">${escHtml(txt)}</td>`;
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
                    ? `₹${Number(tVal).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : "";
                return `<td style="text-align:${c.align || "left"};padding:6px 8px;border:1px solid #080808;font-size:10.5px;">${escHtml(txt)}</td>`;
              })
              .join("")}</tr>`
          : "";

      const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>${escHtml(payload.title)}</title>
<style>@page{size:A4 landscape;margin:10mm;}body{font-family:Geist,Inter,Arial,sans-serif;color:#080808;margin:0;padding:16px;}table{width:100%;border-collapse:collapse;}thead{display:table-header-group;}</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #080808;padding-bottom:8px;margin-bottom:12px;">
  <div>
    <div style="font-size:15px;font-weight:700;">${escHtml(companyName)}</div>
    <div style="font-size:13px;font-weight:600;margin-top:2px;">${escHtml(payload.title)}</div>
    <div style="font-size:10px;color:#52525b;">Period: ${escHtml(payload.periodLabel)} · Records: ${payload.allFilteredCount}</div>
  </div>
  <div style="font-size:10px;color:#52525b;text-align:right;">Generated: ${escHtml(generatedAt)} IST<br/>By: ${escHtml(auth.user.name)}</div>
</div>
<table><thead><tr>${colHeaders}</tr></thead><tbody>${bodyRows}${totalRow}</tbody></table>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),250));</script>
</body></html>`;
      return new NextResponse(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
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
    sheet.getCell(1, 1).value = companyName;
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
        } else {
          cell.value = val ?? "";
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
    return new NextResponse(Buffer.from(buf as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to export report." }, { status: 500 });
  }
}
