import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import {
  canAccessApprovals,
  canAccessFinance,
  canAccessPurchaseOrders,
  canAccessQuotations,
  getQuotationActionScope,
  hasPermission,
  isCanonicalAdminSubject,
} from "@/lib/permissions";
import { getCurrentBusinessDate, getCurrentFY } from "@/lib/financial-year";
import { toIsoDateStr } from "@/lib/payment-reminders";
import {
  RECOGNIZED_CONFIRMED_ORDER_STATUSES_SQL,
  compareQuotationsDesc,
  parseQuotationHierarchy,
  resolveDynamicQuotationStatus,
} from "@/lib/quote-ordering";
import { effectiveCustomerPaymentFilterSql } from "@/lib/payment-aggregation";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export type WorkspaceShortcutKey =
  | "quotation"
  | "invoice"
  | "purchase"
  | "dispatch"
  | "payment"
  | "reports"
  | "followups"
  | "approvals";

const ALL_SHORTCUT_KEYS: WorkspaceShortcutKey[] = [
  "quotation",
  "invoice",
  "purchase",
  "dispatch",
  "payment",
  "reports",
  "followups",
  "approvals",
];

function filterPermittedShortcuts(user: any, keys: string[]): WorkspaceShortcutKey[] {
  const isAdmin = isCanonicalAdminSubject(user);
  const allowMap: Record<WorkspaceShortcutKey, boolean> = {
    quotation: hasPermission(user, "quotations.create") || canAccessQuotations(user),
    invoice: isAdmin || hasPermission(user, "tax_invoice.create") || canAccessFinance(user),
    purchase: isAdmin || hasPermission(user, "purchase_order.create") || canAccessPurchaseOrders(user),
    dispatch: isAdmin || hasPermission(user, "dispatch.manage") || canAccessFinance(user) || hasPermission(user, "manufacture.view"),
    payment: isAdmin || hasPermission(user, "finance.payments") || canAccessFinance(user),
    reports: isAdmin || hasPermission(user, "reports.view") || hasPermission(user, "finance.reports") || hasPermission(user, "reports.confidential"),
    followups: isAdmin || hasPermission(user, "finance.payments") || canAccessFinance(user),
    approvals: canAccessApprovals(user),
  };
  const valid = keys
    .map((k) => String(k).trim() as WorkspaceShortcutKey)
    .filter((k) => ALL_SHORTCUT_KEYS.includes(k) && allowMap[k]);
  if (valid.length > 0) return Array.from(new Set(valid)).slice(0, 6);
  return ALL_SHORTCUT_KEYS.filter((k) => allowMap[k]).slice(0, 6);
}

/**
 * Privacy-safe Home Dashboard consolidated bootstrap endpoint.
 * Never exposes confidential rupee/turnover/profit/outstanding figures on the Home Dashboard.
 */
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  if (!isDbConfigured()) {
    return NextResponse.json({ error: "DATABASE_UNAVAILABLE" }, { status: 503 });
  }

  try {
    await initDb();
    const { searchParams } = new URL(req.url);
    const fy = (searchParams.get("fy") || getCurrentFY()).trim();
    const user = auth.user;
    const isAdmin = isCanonicalAdminSubject(user);
    const canQuotes = canAccessQuotations(user);
    const canPos = canAccessPurchaseOrders(user);
    const canFin = canAccessFinance(user);
    const canApp = canAccessApprovals(user);

    // Scope clause for quotations
    let qScopeSql = "";
    const qParams: any[] = [];
    if (canQuotes && !isAdmin) {
      const scope = getQuotationActionScope(user, "view");
      if (scope === "own") {
        qParams.push(user.userId);
        qScopeSql = ` AND created_by_user_id = $${qParams.length}`;
      } else if (scope === "assigned") {
        qParams.push(user.userId);
        qScopeSql = ` AND (assigned_user_id = $${qParams.length} OR created_by_user_id = $${qParams.length})`;
      } else if (scope === "department" && user.departmentId) {
        qParams.push(user.departmentId);
        qScopeSql = ` AND department_id = $${qParams.length}`;
      }
    }
    const qScopeParams = [...qParams];

    let qFyClause = "";
    const startYear = parseInt(fy.slice(0, 4), 10);
    if (fy !== "ALL" && Number.isFinite(startYear)) {
      qParams.push(`${startYear}-04-01`, `${startYear + 1}-03-31`);
      qFyClause = ` AND COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) >= $${qParams.length - 1} AND COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) <= $${qParams.length}`;
    }

    const [
      quotesRes,
      allQuoteNosRes,
      linkedOrdersRes,
      invoicesRes,
      posRes,
      paymentsRes,
      challansRes,
      followupsRes,
      prefsRes,
      notifRes,
      pendingPoRes,
    ] = await Promise.all([
      canQuotes
        ? query(
            `SELECT id, quotation_no, date, client_name, subject,
                    pi_number, tax_invoice_number, client_po_no,
                    COALESCE(data->>'status', 'Draft') AS status,
                    data->>'valid_until' AS valid_until,
                    data->>'sent_at' AS sent_at,
                    COALESCE(version, 1) AS version,
                    updated_at
             FROM quotes
             WHERE 1=1 ${qScopeSql} ${qFyClause}
             ORDER BY COALESCE(NULLIF(date, ''), TO_CHAR(updated_at, 'YYYY-MM-DD')) DESC, updated_at DESC
             LIMIT 40`,
            qParams
          ).catch((err) => { console.error("[dashboard/home quotesRes error]", err?.message); return null; })
        : Promise.resolve(null),
      canQuotes
        ? query(`SELECT quotation_no FROM quotes WHERE 1=1 ${qScopeSql} ORDER BY updated_at DESC LIMIT 200`, qScopeParams).catch(() => null)
        : Promise.resolve(null),
      canQuotes
        ? query(
            `SELECT DISTINCT quotation_no
             FROM finance_orders
             WHERE quotation_no IS NOT NULL
               AND TRIM(quotation_no) <> ''
               AND ${RECOGNIZED_CONFIRMED_ORDER_STATUSES_SQL}`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      canFin
        ? query(
            `SELECT id, invoice_no, client_name, invoice_date, status, created_at
             FROM customer_invoices
             WHERE status <> 'Draft'
             ORDER BY created_at DESC LIMIT 4`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      canPos
        ? query(
            `SELECT id, po_number, vendor_name, po_date, approval_status, created_at
             FROM purchase_orders
             ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 4`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      canFin
        ? query(
            `SELECT fp.id, fo.order_no, fp.payment_date, fp.status, fp.created_at
             FROM finance_customer_payments fp
             JOIN finance_orders fo ON fo.id = fp.order_id
             WHERE ${effectiveCustomerPaymentFilterSql("fp")}
             ORDER BY fp.created_at DESC LIMIT 4`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      isAdmin || hasPermission(user, "dispatch.manage") || canFin
        ? query(
            `SELECT id, challan_no, client_name, status, dispatched_at, created_at
             FROM dispatch_challans
             ORDER BY created_at DESC LIMIT 4`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      canFin || hasPermission(user, "finance.payments")
        ? query(
            `SELECT pf.id, pf.order_id, fo.order_no, pf.client_name, pf.next_followup_date, pf.due_date, pf.status
             FROM payment_followups pf
             JOIN finance_orders fo ON fo.id = pf.order_id
             WHERE pf.status <> 'Completed'
               AND fo.order_status <> 'Cancelled'
               AND COALESCE(fo.payment_status, 'Unpaid') NOT IN ('Fully Paid', 'Overpaid')
             ORDER BY pf.next_followup_date ASC, pf.created_at DESC
             LIMIT 4`,
            []
          ).catch(() => null)
        : Promise.resolve(null),
      query(`SELECT shortcuts FROM user_dashboard_preferences WHERE user_id = $1 LIMIT 1`, [user.userId]).catch(() => null),
      query(
        `SELECT COUNT(*)::int AS unread
         FROM erp_notifications
         WHERE is_read = false
           AND (target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2))`,
        [user.userId, user.role.toUpperCase()]
      ).catch(() => null),
      canApp && isAdmin
        ? query(`SELECT COUNT(*)::int AS cnt FROM purchase_orders WHERE approval_status IN ('Pending Approval', 'Submitted')`, []).catch(() => null)
        : Promise.resolve(null),
    ]);

    const maxRevByBase = new Map<string, number>();
    for (const r of allQuoteNosRes?.rows || []) {
      const p = parseQuotationHierarchy(r.quotation_no);
      const cur = maxRevByBase.get(p.baseKey) ?? -1;
      if (p.revNum > cur) maxRevByBase.set(p.baseKey, p.revNum);
    }
    const linkedOrderQNos = new Set<string>(
      (linkedOrdersRes?.rows || []).map((r) => String(r.quotation_no || "").trim()).filter(Boolean)
    );
    const linkedOrderBaseKeys = new Set<string>(
      (linkedOrdersRes?.rows || [])
        .map((r) => parseQuotationHierarchy(String(r.quotation_no || "").trim()).baseKey)
        .filter(Boolean)
    );
    const todayIsoBiz = getCurrentBusinessDate();

    const mappedQuotes = (quotesRes?.rows || [])
      .map((r) => {
        const qNo = String(r.quotation_no || "");
        const parsed = parseQuotationHierarchy(qNo, r.date);
        const maxRev = maxRevByBase.get(parsed.baseKey) ?? parsed.revNum;
        const hasNewerRevision = maxRev > parsed.revNum;
        const dynamicStatus = resolveDynamicQuotationStatus({
          rawStatus: r.status,
          quotationNo: qNo,
          piNumber: r.pi_number,
          taxInvoiceNumber: r.tax_invoice_number,
          clientPoNo: r.client_po_no,
          validUntil: r.valid_until,
          sentAt: r.sent_at,
          hasLinkedOrder: linkedOrderQNos.has(qNo) || linkedOrderBaseKeys.has(parsed.baseKey),
          hasNewerRevision,
          todayIso: todayIsoBiz,
        });
        return {
          id: String(r.id),
          quotation_no: qNo,
          _baseKey: parsed.baseKey,
          date: String(r.date || ""),
          client_name: String(r.client_name || "Customer"),
          subject: String(r.subject || ""),
          status: dynamicStatus,
          revision: parsed.revNum > 0 ? `R${parsed.revNum}` : null,
          version: Number(r.version || 1),
          updated_at: r.updated_at,
        };
      })
      .sort(compareQuotationsDesc);

    // Group revisions on compact Home list so superseded bases don't crowd out distinct recent deals
    const seenBaseKeys = new Set<string>();
    const recentQuotations = [];
    for (const q of mappedQuotes) {
      if (seenBaseKeys.has(q._baseKey)) continue;
      seenBaseKeys.add(q._baseKey);
      const { _baseKey: _ignored, ...clean } = q;
      recentQuotations.push(clean);
      if (recentQuotations.length >= 10) break;
    }

    type ActivityRow = {
      id: string;
      kind: "quotation" | "invoice" | "purchase" | "payment" | "challan";
      title: string;
      subtitle: string;
      targetView: string;
      targetId?: string;
      timestamp: string;
    };
    const activityPool: ActivityRow[] = [];

    for (const q of recentQuotations.slice(0, 4)) {
      activityPool.push({
        id: `act_q_${q.id}`,
        kind: "quotation",
        title: `Quotation ${q.quotation_no} ${q.revision ? `(${q.revision})` : "saved"}`,
        subtitle: q.client_name,
        targetView: "quotation",
        targetId: q.id,
        timestamp: q.updated_at ? new Date(q.updated_at).toISOString() : new Date().toISOString(),
      });
    }
    for (const inv of invoicesRes?.rows || []) {
      activityPool.push({
        id: `act_inv_${inv.id}`,
        kind: "invoice",
        title: `Tax Invoice ${inv.invoice_no} finalized`,
        subtitle: String(inv.client_name || ""),
        targetView: "finance",
        targetId: String(inv.id),
        timestamp: inv.created_at ? new Date(inv.created_at).toISOString() : new Date().toISOString(),
      });
    }
    for (const po of posRes?.rows || []) {
      activityPool.push({
        id: `act_po_${po.id}`,
        kind: "purchase",
        title: `Purchase ${po.po_number} (${po.approval_status || "Draft"})`,
        subtitle: String(po.vendor_name || "Supplier"),
        targetView: "purchase_orders",
        targetId: String(po.id),
        timestamp: po.created_at ? new Date(po.created_at).toISOString() : new Date().toISOString(),
      });
    }
    for (const p of paymentsRes?.rows || []) {
      activityPool.push({
        id: `act_pay_${p.id}`,
        kind: "payment",
        title: `Payment recorded for ${p.order_no}`,
        subtitle: "Customer settlement",
        targetView: "finance",
        targetId: String(p.id),
        timestamp: p.created_at ? new Date(p.created_at).toISOString() : new Date().toISOString(),
      });
    }
    for (const ch of challansRes?.rows || []) {
      activityPool.push({
        id: `act_ch_${ch.id}`,
        kind: "challan",
        title: `Challan ${ch.challan_no} (${ch.status})`,
        subtitle: String(ch.client_name || "Dispatch movement"),
        targetView: "challans",
        targetId: String(ch.id),
        timestamp: ch.created_at ? new Date(ch.created_at).toISOString() : new Date().toISOString(),
      });
    }

    activityPool.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const todayIso = getCurrentBusinessDate();
    const todayDate = new Date(`${todayIso}T00:00:00`);
    const pendingFollowups = (followupsRes?.rows || []).map((f) => {
      const targetIso = toIsoDateStr(f.next_followup_date) || toIsoDateStr(f.due_date) || todayIso;
      const dueIso = toIsoDateStr(f.due_date) || targetIso;
      const dueObj = new Date(`${dueIso}T00:00:00`);
      const isOverdue = targetIso < todayIso;
      const isDueToday = targetIso === todayIso;
      const daysOverdue =
        isOverdue && !Number.isNaN(dueObj.getTime())
          ? Math.max(1, Math.floor((todayDate.getTime() - dueObj.getTime()) / (1000 * 60 * 60 * 24)))
          : 0;
      return {
        id: String(f.id),
        order_id: String(f.order_id),
        order_no: String(f.order_no || ""),
        client_name: String(f.client_name || "Customer"),
        next_followup_date: targetIso,
        effective_status: isOverdue ? "Overdue" : isDueToday ? "Due Today" : String(f.status || "Upcoming"),
        days_overdue: daysOverdue,
      };
    });

    const storedShortcuts = Array.isArray(prefsRes?.rows?.[0]?.shortcuts)
      ? prefsRes.rows[0].shortcuts
      : ["quotation", "invoice", "purchase", "dispatch", "payment", "reports"];

    return NextResponse.json({
      fy,
      recentQuotations,
      recentActivity: activityPool.slice(0, 8),
      pendingFollowups,
      canViewFollowups: canFin || hasPermission(user, "finance.payments"),
      shortcuts: filterPermittedShortcuts(user, storedShortcuts),
      availableShortcuts: filterPermittedShortcuts(user, ALL_SHORTCUT_KEYS),
      unreadNotifications: Number(notifRes?.rows?.[0]?.unread || 0),
      pendingPoCount: Number(pendingPoRes?.rows?.[0]?.cnt || 0),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load Home Dashboard." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  try {
    const body = await req.json();
    const shortcuts = filterPermittedShortcuts(auth.user, Array.isArray(body?.shortcuts) ? body.shortcuts : []);
    await query(
      `INSERT INTO user_dashboard_preferences (user_id, shortcuts, updated_at)
       VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO UPDATE SET shortcuts = EXCLUDED.shortcuts, updated_at = CURRENT_TIMESTAMP`,
      [auth.user.userId, JSON.stringify(shortcuts)]
    );
    return NextResponse.json({ success: true, shortcuts });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to save shortcuts." }, { status: 500 });
  }
}
