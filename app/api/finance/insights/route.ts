import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { canAccessFinance, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import {
  MILESTONE_PRESETS,
  computeMilestoneSchedulePreview,
  getCashFlowForecast,
  getCustomerFinancial360,
  getFinanceNeedsAttention,
  getMonthEndFinanceReview,
  getOrderFinancialTimeline,
  getPaymentReceiptData,
  getReceivablePayableAgeing,
  getSupplierFinancial360,
  previewFifoAllocation,
} from "@/lib/finance-insights";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

function isFinanceAuthorized(user: any): boolean {
  return (
    isCanonicalAdminSubject(user) ||
    canAccessFinance(user) ||
    hasPermission(user, "finance.dashboard") ||
    hasPermission(user, "finance.orders") ||
    hasPermission(user, "finance.payments") ||
    hasPermission(user, "finance.reports") ||
    hasPermission(user, "finance.accounts")
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isFinanceAuthorized(auth.user)) {
    return NextResponse.json({ error: "Forbidden: Finance access required." }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const type = String(sp.get("type") || "").trim().toLowerCase();
  const fy = sp.get("fy") || "ALL";
  const headers = { "Cache-Control": "no-store" };

  try {
    switch (type) {
      case "customer360": {
        const client = String(sp.get("client") || "").trim();
        if (!client) return NextResponse.json({ error: "client query param is required." }, { status: 400 });
        const data = await getCustomerFinancial360(client, fy);
        return NextResponse.json(data, { headers });
      }
      case "supplier360": {
        if (
          !isCanonicalAdminSubject(auth.user) &&
          !hasPermission(auth.user, "finance.accounts") &&
          !hasPermission(auth.user, "finance.reports") &&
          !hasPermission(auth.user, "finance.dashboard")
        ) {
          return NextResponse.json({ error: "Forbidden: Supplier financial access denied." }, { status: 403 });
        }
        const vendor = String(sp.get("vendor") || "").trim();
        if (!vendor) return NextResponse.json({ error: "vendor query param is required." }, { status: 400 });
        const data = await getSupplierFinancial360(vendor, fy);
        return NextResponse.json(data, { headers });
      }
      case "ageing": {
        const asOfDate = sp.get("asOfDate") || undefined;
        const sideRaw = String(sp.get("side") || "both").toLowerCase();
        const side = sideRaw === "receivable" || sideRaw === "payable" ? sideRaw : "both";
        const data = await getReceivablePayableAgeing(asOfDate, fy, side);
        return NextResponse.json(data, { headers });
      }
      case "attention": {
        const data = await getFinanceNeedsAttention(fy);
        return NextResponse.json(data, { headers });
      }
      case "cashflow": {
        if (
          !isCanonicalAdminSubject(auth.user) &&
          !hasPermission(auth.user, "finance.dashboard") &&
          !hasPermission(auth.user, "finance.accounts")
        ) {
          return NextResponse.json({ error: "Forbidden: Cash flow forecast requires Finance Dashboard/Accounts permission." }, { status: 403 });
        }
        const days = Number(sp.get("days") || 30);
        const fromDate = sp.get("fromDate") || undefined;
        const toDate = sp.get("toDate") || undefined;
        const data = await getCashFlowForecast(days, fromDate, toDate);
        return NextResponse.json(data, { headers });
      }
      case "timeline": {
        const orderId = String(sp.get("orderId") || "").trim();
        if (!orderId) return NextResponse.json({ error: "orderId query param is required." }, { status: 400 });
        const data = await getOrderFinancialTimeline(orderId);
        return NextResponse.json(data, { headers });
      }
      case "monthend": {
        const period = sp.get("period") || undefined;
        const data = await getMonthEndFinanceReview(period);
        return NextResponse.json(data, { headers });
      }
      case "allocation_preview": {
        const orderId = String(sp.get("orderId") || "").trim();
        const amount = Number(sp.get("amount") || 0);
        if (!orderId) return NextResponse.json({ error: "orderId is required." }, { status: 400 });
        const invRes = await query(
          `SELECT id, invoice_no, invoice_date, due_date, total_amount, paid_amount
           FROM customer_invoices
           WHERE order_id = $1 AND status = 'Finalized'
             AND invoice_type IN ('Tax Invoice', 'Debit Note')
             AND (COALESCE(total_amount,0) - COALESCE(paid_amount,0)) > 0.01
           ORDER BY invoice_date ASC NULLS LAST`,
          [orderId]
        ).catch(() => null);
        const candidates = (invRes?.rows || []).map((r: any) => ({
          invoiceId: String(r.id),
          invoiceNo: String(r.invoice_no || "-"),
          invoiceDate: r.invoice_date ? String(r.invoice_date).slice(0, 10) : "",
          dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
          outstanding: Math.max(0, Number(r.total_amount || 0) - Number(r.paid_amount || 0)),
        }));
        return NextResponse.json(previewFifoAllocation(amount, candidates), { headers });
      }
      case "milestones_preview": {
        const orderTotal = Number(sp.get("orderTotal") || 0);
        const received = Number(sp.get("received") || 0);
        const preset = String(sp.get("preset") || "50_40_10");
        const stages = MILESTONE_PRESETS[preset] || MILESTONE_PRESETS["50_40_10"];
        return NextResponse.json(
          { preset, presets: Object.keys(MILESTONE_PRESETS), ...computeMilestoneSchedulePreview(orderTotal, received, stages) },
          { headers }
        );
      }
      case "receipt_data": {
        const paymentId = String(sp.get("paymentId") || "").trim();
        if (!paymentId) return NextResponse.json({ error: "paymentId is required." }, { status: 400 });
        const data = await getPaymentReceiptData(paymentId);
        if (!data) return NextResponse.json({ error: "Payment not found." }, { status: 404 });
        return NextResponse.json(data, { headers });
      }
      default:
        return NextResponse.json({ error: `Unsupported insights type: ${type || "(empty)"}` }, { status: 400 });
    }
  } catch (err: any) {
    console.error("[GET /api/finance/insights] error:", err?.message || err);
    return NextResponse.json({ error: "Failed to compute finance insights." }, { status: 500 });
  }
}
