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
import { measureRoute } from "@/lib/observability";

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
    const { result: responsePayload } = await measureRoute("GET /api/dashboard/home", async () => {
    await initDb();
    const { searchParams } = new URL(req.url);
    const fy = (searchParams.get("fy") || getCurrentFY()).trim();
    const user = auth.user;
    const isAdmin = isCanonicalAdminSubject(user);
    const canQuotes = canAccessQuotations(user);
    const canPos = canAccessPurchaseOrders(user);
    const canFin = canAccessFinance(user);
    const canApp = canAccessApprovals(user);
    const canCrm = isAdmin || hasPermission(user, "crm.view") || hasPermission(user, "crm.manage");
    const canCalAll = isAdmin || hasPermission(user, "calendar.manage") || hasPermission(user, "connect.manage");
    const canOrders = isAdmin || canQuotes || canFin || hasPermission(user, "finance.orders");
    const todayIsoBiz = getCurrentBusinessDate();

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

    const canFollowups = canFin || hasPermission(user, "finance.payments");
    const canChallans = isAdmin || hasPermission(user, "dispatch.manage") || canFin;
    const canPendingPo = canApp && isAdmin;
    const canPendingExp = canApp && (isAdmin || hasPermission(user, "expenses.approve"));
    const canTasksAll = isAdmin || hasPermission(user, "tasks.manage");

    const [
      quotesRes,
      allQuoteNosRes,
      linkedOrdersRes,
      recentActivityRes,
      followupsRes,
      countsAndPrefsRes,
      upcomingStagesRes,
      upcomingVisitsListRes,
      upcomingMeetingsRes,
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
             ORDER BY date DESC NULLS LAST, updated_at DESC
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
      canFin || canPos || canChallans
        ? query(
            `(
              SELECT 'invoice'::text AS kind, id::text AS id, invoice_no::text AS ref_no, client_name::text AS party_name, ''::text AS extra_status, created_at
              FROM customer_invoices
              WHERE $1 = true AND status <> 'Draft'
              ORDER BY created_at DESC LIMIT 4
            )
            UNION ALL
            (
              SELECT 'purchase'::text AS kind, id::text AS id, po_number::text AS ref_no, vendor_name::text AS party_name, COALESCE(approval_status, 'Draft')::text AS extra_status, created_at
              FROM purchase_orders
              WHERE $2 = true
              ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 4
            )
            UNION ALL
            (
              SELECT 'payment'::text AS kind, fp.id::text AS id, fo.order_no::text AS ref_no, 'Customer settlement'::text AS party_name, ''::text AS extra_status, fp.created_at
              FROM finance_customer_payments fp
              JOIN finance_orders fo ON fo.id = fp.order_id
              WHERE $1 = true AND ${effectiveCustomerPaymentFilterSql("fp")}
              ORDER BY fp.created_at DESC LIMIT 4
            )
            UNION ALL
            (
              SELECT 'challan'::text AS kind, id::text AS id, challan_no::text AS ref_no, client_name::text AS party_name, COALESCE(status, '')::text AS extra_status, created_at
              FROM dispatch_challans
              WHERE $3 = true
              ORDER BY created_at DESC LIMIT 4
            )
            ORDER BY created_at DESC
            LIMIT 8`,
            [canFin, canPos, canChallans]
          ).catch(() => null)
        : Promise.resolve(null),
      canFollowups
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
      query(
        `SELECT
           (SELECT shortcuts FROM user_dashboard_preferences WHERE user_id = $1 LIMIT 1) AS shortcuts,
           (SELECT COUNT(*)::int FROM erp_notifications WHERE is_read = false AND (target_user_id = $1 OR (target_user_id IS NULL AND UPPER(target_role) = $2))) AS unread_notifications,
           CASE WHEN $3::boolean THEN (SELECT COUNT(*)::int FROM purchase_orders WHERE approval_status IN ('Pending Approval', 'Submitted')) ELSE 0 END AS pending_po_cnt,
           CASE WHEN $4::boolean THEN (SELECT COUNT(*)::int FROM finance_orders WHERE COALESCE(order_status, 'Confirmed') NOT IN ('Cancelled', 'Closed', 'Completed', 'Delivered')) ELSE 0 END AS active_orders_cnt,
           CASE WHEN $5::boolean THEN (SELECT COUNT(*)::int FROM expense_claims WHERE status IN ('Submitted', 'Under Review', 'Pending Approval', 'Pending')) ELSE 0 END AS pending_exp_cnt,
           CASE WHEN $6::boolean THEN (SELECT COUNT(*)::int FROM central_approval_requests WHERE status = 'Pending') ELSE 0 END AS pending_cen_cnt,
           CASE WHEN $7::boolean THEN (SELECT COUNT(*)::int FROM crm_site_visits WHERE COALESCE(visit_date, '') >= $8)
                ELSE (SELECT COUNT(*)::int FROM crm_site_visits WHERE COALESCE(visit_date, '') >= $8 AND (assigned_user_id = $1 OR LOWER(COALESCE(engineer_email, '')) = LOWER($9))) END AS upcoming_visits_cnt,
           (SELECT COUNT(*)::int FROM erp_tasks WHERE status IN ('Open', 'In Progress', 'Blocked', 'On Hold') AND ($10::boolean = true OR assigned_to_user_id = $1 OR created_by_user_id = $1)) AS open_tasks_cnt`,
        [
          user.userId,
          user.role.toUpperCase(),
          canPendingPo,
          canOrders,
          canPendingExp,
          canApp,
          canCrm,
          todayIsoBiz,
          String(user.email || ""),
          canTasksAll,
        ]
      ).catch(() => null),
      canOrders
        ? query(
            `SELECT s.id, s.finance_order_id, s.stage_label, s.assigned_department, s.assigned_user_name,
                    s.planned_date::text AS planned_date, s.status, fo.order_no
             FROM erp_order_stage_logs s
             LEFT JOIN finance_orders fo ON fo.id = s.finance_order_id
             WHERE s.planned_date IS NOT NULL
               AND s.planned_date >= $1::date
               AND s.status NOT IN ('Completed', 'Skipped')
             ORDER BY s.planned_date ASC, s.stage_order ASC
             LIMIT 5`,
            [todayIsoBiz]
          ).catch(() => null)
        : Promise.resolve(null),
      canCrm
        ? query(
            `SELECT sv.id, sv.visit_date, sv.site_address,
                    COALESCE(cl.company_name, sv.site_address, 'Site Survey') AS client_name,
                    COALESCE(sv.engineer_email, 'Engineering') AS engineer_name
             FROM crm_site_visits sv
             LEFT JOIN crm_leads cl ON cl.id = sv.lead_id
             WHERE sv.visit_date >= $1
             ORDER BY sv.visit_date ASC
             LIMIT 4`,
            [todayIsoBiz]
          ).catch(() => null)
        : Promise.resolve(null),
      query(
        `SELECT m.id, m.title, m.start_at, m.status, m.meeting_type
         FROM calendar_meetings m
         WHERE m.status = 'scheduled'
           AND m.start_at >= NOW()
           AND (
             $1 = true
             OR m.organizer_user_id = $2
             OR EXISTS (SELECT 1 FROM calendar_participants cp WHERE cp.meeting_id = m.id AND cp.user_id = $2)
           )
         ORDER BY m.start_at ASC
         LIMIT 4`,
        [canCalAll, user.userId]
      ).catch(() => null),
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
    for (const row of recentActivityRes?.rows || []) {
      const kind = String(row.kind || "") as ActivityRow["kind"];
      const ref = String(row.ref_no || "");
      const party = String(row.party_name || "");
      const extra = String(row.extra_status || "");
      if (kind === "invoice") {
        activityPool.push({
          id: `act_inv_${row.id}`,
          kind,
          title: `Tax Invoice ${ref} finalized`,
          subtitle: party,
          targetView: "finance",
          targetId: String(row.id),
          timestamp: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        });
      } else if (kind === "purchase") {
        activityPool.push({
          id: `act_po_${row.id}`,
          kind,
          title: `Purchase ${ref} (${extra || "Draft"})`,
          subtitle: party || "Supplier",
          targetView: "purchase_orders",
          targetId: String(row.id),
          timestamp: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        });
      } else if (kind === "payment") {
        activityPool.push({
          id: `act_pay_${row.id}`,
          kind,
          title: `Payment recorded for ${ref}`,
          subtitle: "Customer settlement",
          targetView: "finance",
          targetId: String(row.id),
          timestamp: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        });
      } else if (kind === "challan") {
        activityPool.push({
          id: `act_ch_${row.id}`,
          kind,
          title: `Challan ${ref} (${extra})`,
          subtitle: party || "Dispatch movement",
          targetView: "challans",
          targetId: String(row.id),
          timestamp: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        });
      }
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

    const cpRow = countsAndPrefsRes?.rows?.[0] || {};
    const storedShortcuts = Array.isArray(cpRow.shortcuts)
      ? cpRow.shortcuts
      : ["quotation", "invoice", "purchase", "dispatch", "payment", "reports"];

    const upcomingSchedulePool: Array<{
      id: string;
      kind: string;
      title: string;
      dateIso: string;
      meta: string;
      statusLabel: string;
      targetView: string;
      targetId?: string;
    }> = [];

    for (const s of upcomingStagesRes?.rows || []) {
      const d = toIsoDateStr(s.planned_date);
      if (!d) continue;
      upcomingSchedulePool.push({
        id: `stg_${s.id}`,
        kind: "stage",
        title: String(s.stage_label || "Order Stage"),
        dateIso: d,
        meta: `${s.assigned_department || s.assigned_user_name || "Operations"}${s.order_no ? ` · ${s.order_no}` : ""}`,
        statusLabel: String(s.status || "Scheduled"),
        targetView: "finance",
        targetId: s.finance_order_id ? String(s.finance_order_id) : undefined,
      });
    }
    for (const v of upcomingVisitsListRes?.rows || []) {
      const d = toIsoDateStr(v.visit_date);
      if (!d) continue;
      upcomingSchedulePool.push({
        id: `vis_${v.id}`,
        kind: "visit",
        title: `Site Survey · ${String(v.client_name || "Customer")}`,
        dateIso: d,
        meta: String(v.engineer_name || "Engineering"),
        statusLabel: "Scheduled",
        targetView: "crm",
        targetId: String(v.id),
      });
    }
    for (const m of upcomingMeetingsRes?.rows || []) {
      const d = toIsoDateStr(m.start_at);
      if (!d) continue;
      upcomingSchedulePool.push({
        id: `mtg_${m.id}`,
        kind: "meeting",
        title: String(m.title || "Meeting"),
        dateIso: d,
        meta: m.meeting_type === "online" ? "Google Meet" : "In-person",
        statusLabel: "Scheduled",
        targetView: "calendar",
        targetId: String(m.id),
      });
    }
    upcomingSchedulePool.sort((a, b) => a.dateIso.localeCompare(b.dateIso));

    const pendingPoCount = Number(cpRow.pending_po_cnt || 0);
    const pendingApprovalsCount =
      pendingPoCount +
      Number(cpRow.pending_exp_cnt || 0) +
      Number(cpRow.pending_cen_cnt || 0);

    return {
      fy,
      recentQuotations,
      recentActivity: activityPool.slice(0, 8),
      pendingFollowups,
      canViewFollowups: canFollowups,
      shortcuts: filterPermittedShortcuts(user, storedShortcuts),
      availableShortcuts: filterPermittedShortcuts(user, ALL_SHORTCUT_KEYS),
      unreadNotifications: Number(cpRow.unread_notifications || 0),
      pendingPoCount,
      kpis: {
        activeOrdersCount: Number(cpRow.active_orders_cnt || 0),
        pendingApprovalsCount,
        upcomingVisitsCount: Number(cpRow.upcoming_visits_cnt || 0),
        openTasksCount: Number(cpRow.open_tasks_cnt || 0),
      },
      upcomingSchedule: upcomingSchedulePool.slice(0, 5),
    };
    });
    return NextResponse.json(responsePayload);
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
