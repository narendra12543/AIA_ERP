import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { canAccessReportsHub } from "@/lib/permissions";
import {
  canAccessSpecificReport,
  generateReportsHubPayload,
  type ReportsHubType,
} from "@/lib/reports-hub";

export const dynamic = "force-dynamic";

const VALID_TYPES: ReportsHubType[] = [
  "business_insights",
  "sales_register",
  "purchase_register",
  "po_register",
  "challan_register",
  "customer_payment_register",
  "supplier_payment_register",
  "outstanding_receivables",
  "outstanding_payables",
  "expense_register",
  "gst_summary",
  "profit_and_loss",
];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!canAccessReportsHub(auth.user)) {
    return NextResponse.json({ error: "Forbidden: aReports access required." }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const reportType = (sp.get("reportType") || "sales_register") as ReportsHubType;
  if (!VALID_TYPES.includes(reportType)) {
    return NextResponse.json({ error: `Unsupported reportType: ${reportType}` }, { status: 400 });
  }
  if (!canAccessSpecificReport(auth.user, reportType)) {
    return NextResponse.json(
      { error: `Forbidden: Missing authorization to view ${reportType}.`, code: "REPORT_FORBIDDEN" },
      { status: 403 }
    );
  }

  try {
    await initDb();
    const periodPreset = sp.get("periodPreset") as "full_fy" | "this_month" | "last_month" | "quarter" | "custom" | null;
    const payload = await generateReportsHubPayload(auth.user, {
      reportType,
      fy: sp.get("fy") || undefined,
      periodPreset: periodPreset || undefined,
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
      page: parseInt(sp.get("page") || "1", 10) || 1,
      limit: parseInt(sp.get("limit") || "25", 10) || 25,
    });
    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to generate report." }, { status: 500 });
  }
}
