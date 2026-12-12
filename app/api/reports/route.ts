import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import {
  buildReportCsv,
  buildReportXlsxBuffer,
  generateManagementReport,
  type ReportModuleId,
} from "@/lib/management-reports";
import { renderManagementReportPdf } from "@/lib/management-report-pdf";
import { storePrivateFile } from "@/lib/private-files";
import { createCentralNotification } from "@/lib/notifications";
import { checkDlpAnomalyAndAlert, getDlpPolicy } from "@/lib/dlp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!isFeatureEnabled("managementReporting")) {
    return NextResponse.json({ error: "Management reporting is disabled by feature flag." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot export reports." }, { status: 403 });
  }

  const ws = await resolveAuthorizedWorkspace(auth.user, req.headers.get("x-workspace-id"));
  if (!ws) return NextResponse.json({ error: "Forbidden workspace." }, { status: 403 });

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || "preview").toLowerCase();
    const module = String(body.module || "finance").toLowerCase() as ReportModuleId;

    if ((mode === "export_pdf" || mode === "export_xlsx" || mode === "export_csv") && !hasPermission(auth.user, "reports.export") && !hasPermission(auth.user, "finance.export") && !hasPermission(auth.user, "expenses.export") && !hasPermission(auth.user, "quotations.export")) {
      return NextResponse.json({ error: "Forbidden: Report export permission required." }, { status: 403 });
    }

    const report = await generateManagementReport(auth.user, ws.workspaceId, {
      module,
      reportType: String(body.reportType || "summary"),
      periodPreset: body.periodPreset,
      fyCode: body.fyCode,
      startDate: body.startDate,
      endDate: body.endDate,
      status: body.status,
      search: body.search,
      summaryMode: body.summaryMode,
      selectedIds: Array.isArray(body.selectedIds) ? body.selectedIds : undefined,
      orderId: body.orderId,
      companyId: body.companyId,
    });

    if (mode === "preview") {
      return NextResponse.json({ report });
    }

    if (mode === "export_csv") {
      const csv = buildReportCsv(report);
      await logAudit(auth.user.userId, "REPORT_EXPORTED", { module, reportType: report.reportType, format: "csv", rows: report.rows.length }, { actorName: auth.user.name, module: "reports", recordRef: report.reportRef, outcome: "SUCCESS" });
      void checkDlpAnomalyAndAlert({ userId: auth.user.userId, email: auth.user.email, workspaceId: ws.workspaceId, actionType: "export", detailRef: report.reportRef });
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${report.reportRef}.csv"`,
        },
      });
    }

    if (mode === "export_xlsx") {
      const buf = await buildReportXlsxBuffer(report);
      await logAudit(auth.user.userId, "REPORT_EXPORTED", { module, reportType: report.reportType, format: "xlsx", rows: report.rows.length }, { actorName: auth.user.name, module: "reports", recordRef: report.reportRef, outcome: "SUCCESS" });
      void checkDlpAnomalyAndAlert({ userId: auth.user.userId, email: auth.user.email, workspaceId: ws.workspaceId, actionType: "export", detailRef: report.reportRef });
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${report.reportRef}.xlsx"`,
        },
      });
    }

    if (mode === "export_pdf" || mode === "submit_request") {
      const dlpPolicy = await getDlpPolicy();
      if (!dlpPolicy.watermarkInternalReports && !report.isConfidential) {
        report.confidentialityLevel = "Internal";
      }
      const pdfBuf = await renderManagementReportPdf(report);

      if (mode === "submit_request") {
        const requestId = String(body.requestId || "").trim();
        if (!requestId) {
          return NextResponse.json({ error: "requestId is required for report submission." }, { status: 400 });
        }
        const rqRes = await query(
          `SELECT * FROM report_requests WHERE id = $1 AND workspace_id = $2 LIMIT 1`,
          [requestId, ws.workspaceId]
        );
        const rq = rqRes?.rows[0];
        if (!rq || rq.assignee_id !== auth.user.userId) {
          return NextResponse.json({ error: "Forbidden or assigned report request not found." }, { status: 403 });
        }
        if (rq.status === "Submitted" || rq.status === "Completed") {
          return NextResponse.json({ error: "Duplicate submission blocked: report request already submitted." }, { status: 409 });
        }

        const storedFile = await storePrivateFile({
          workspaceId: ws.workspaceId,
          ownerUserId: auth.user.userId,
          sourceModule: "report",
          sourceRecordId: report.reportRef,
          fileName: `${report.reportRef}.pdf`,
          mimeType: "application/pdf",
          ext: ".pdf",
          buffer: pdfBuf,
        });

        const repId = `mrep_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
        await query(
          `INSERT INTO management_reports (
             id, workspace_id, module, report_type, title, report_ref, fy_code,
             period_start, period_end, filters_json, confidentiality_level, row_count,
             summary_json, snapshot_data, file_id, generated_by, generated_by_name
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17)`,
          [
            repId,
            ws.workspaceId,
            report.module,
            report.reportType,
            report.title,
            report.reportRef,
            report.fyCode,
            report.periodStart,
            report.periodEnd,
            JSON.stringify({ applied: report.appliedFilters }),
            report.confidentialityLevel,
            report.rows.length,
            JSON.stringify(report.totals),
            JSON.stringify({ columns: report.columns, rows: report.rows.slice(0, 500) }),
            storedFile.id,
            auth.user.userId,
            auth.user.name,
          ]
        );

        await query(
          `UPDATE report_requests
           SET status = 'Submitted', submitted_report_id = $1, submitted_at = NOW(), updated_at = NOW()
           WHERE id = $2`,
          [repId, rq.id]
        );

        await createCentralNotification({
          workspaceId: ws.workspaceId,
          targetUserId: rq.requester_id,
          title: `Report Submitted: ${rq.title}`,
          message: `${auth.user.name} submitted ${report.reportRef} for your review.`,
          module: "reports",
          category: "report_submission",
          recordRef: rq.id,
          linkView: "connect",
          linkRef: `request:${rq.id}`,
          createdByUserId: auth.user.userId,
        });

        await logAudit(auth.user.userId, "REPORT_REQUEST_SUBMITTED", { requestId: rq.id, reportId: repId, reportRef: report.reportRef }, { actorName: auth.user.name, module: "reports", recordRef: rq.id, outcome: "SUCCESS" });
        return NextResponse.json({ success: true, reportId: repId, reportRef: report.reportRef, fileId: storedFile.id });
      }

      await logAudit(auth.user.userId, "REPORT_EXPORTED", { module, reportType: report.reportType, format: "pdf", rows: report.rows.length }, { actorName: auth.user.name, module: "reports", recordRef: report.reportRef, outcome: "SUCCESS" });
      void checkDlpAnomalyAndAlert({ userId: auth.user.userId, email: auth.user.email, workspaceId: ws.workspaceId, actionType: "export", detailRef: report.reportRef });
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${report.reportRef}.pdf"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return NextResponse.json({ error: "Unsupported report mode." }, { status: 400 });
  } catch (err: any) {
    if (String(err?.message || "").startsWith("FORBIDDEN:")) {
      return NextResponse.json({ error: err.message, code: "FORBIDDEN" }, { status: 403 });
    }
    console.error("Report generation error:", err);
    return NextResponse.json({ error: "Failed to generate report." }, { status: 500 });
  }
}
