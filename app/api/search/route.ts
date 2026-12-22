import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import {
  canAccessFinance,
  canAccessPurchaseOrders,
  canAccessQuotations,
  hasPermission,
  isCanonicalAdminSubject,
} from "@/lib/permissions";
import type { NavigableAppView } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export interface GlobalSearchResultItem {
  id: string;
  entityType: string;
  title: string;
  subtitle: string;
  refNo: string;
  view: NavigableAppView;
  badge?: string;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const rawQ = String(req.nextUrl.searchParams.get("q") || "").trim();
  const typeFilter = String(req.nextUrl.searchParams.get("type") || "ALL").trim().toLowerCase();
  const limit = Math.min(40, Math.max(5, Number(req.nextUrl.searchParams.get("limit") || 20) || 20));
  const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") || 0) || 0);

  if (rawQ.length < 2) {
    return NextResponse.json({ items: [], total: 0, hasMore: false });
  }

  const likeQ = `%${rawQ}%`;
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canFinAmounts = isAdmin || canAccessFinance(auth.user);

  const tablesRes = await query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    []
  ).catch(() => null);
  const presentTables = new Set<string>((tablesRes?.rows || []).map((r: any) => String(r.table_name)));

  const items: GlobalSearchResultItem[] = [];
  const want = (t: string) => typeFilter === "all" || typeFilter === t;

  // 1. Quotations
  if (want("quotation") && canAccessQuotations(auth.user) && presentTables.has("quotes")) {
    const viewAll = isAdmin || hasPermission(auth.user, "quotations.view_all");
    const qSql = viewAll
      ? `SELECT id, quotation_no, client_name, subject, date, total FROM quotes
         WHERE quotation_no ILIKE $1 OR client_name ILIKE $1 OR subject ILIKE $1
         ORDER BY updated_at DESC LIMIT 8`
      : `SELECT id, quotation_no, client_name, subject, date, total FROM quotes
         WHERE (quotation_no ILIKE $1 OR client_name ILIKE $1 OR subject ILIKE $1)
           AND LOWER(COALESCE(data->>'created_by', '')) = LOWER($2)
         ORDER BY updated_at DESC LIMIT 8`;
    const qRes = await query(qSql, viewAll ? [likeQ] : [likeQ, auth.user.email]).catch(() => null);
    for (const r of qRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "quotation",
        refNo: r.quotation_no,
        title: `${r.quotation_no} — ${r.client_name || "Customer"}`,
        subtitle: [r.subject, r.date, canFinAmounts && r.total ? `₹${Number(r.total).toLocaleString("en-IN")}` : null]
          .filter(Boolean)
          .join(" · "),
        view: "quotation",
        badge: "aQuote",
      });
    }
  }

  // 2. Customers / CRM Leads
  if (want("customer") && (isAdmin || hasPermission(auth.user, "clients.view") || hasPermission(auth.user, "crm.view")) && presentTables.has("clients")) {
    const cRes = await query(
      `SELECT id, name, gstin, email, contact FROM clients
       WHERE name ILIKE $1 OR COALESCE(gstin,'') ILIKE $1 OR COALESCE(email,'') ILIKE $1
       ORDER BY name ASC LIMIT 8`,
      [likeQ]
    ).catch(() => null);
    for (const r of cRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "customer",
        refNo: r.name,
        title: r.name,
        subtitle: [r.gstin ? `GSTIN ${r.gstin}` : null, r.contact, r.email].filter(Boolean).join(" · ") || "Customer Master",
        view: hasPermission(auth.user, "crm.view") || isAdmin ? "crm" : "quotation",
        badge: "Customer",
      });
    }
  }

  // 3. Purchase Orders
  if (want("purchase_order") && canAccessPurchaseOrders(auth.user) && presentTables.has("purchase_orders")) {
    const viewAllPo = isAdmin || hasPermission(auth.user, "purchase_order.view_all") || hasPermission(auth.user, "purchase_order.approve");
    const poSql = viewAllPo
      ? `SELECT id, po_number, vendor_name, po_date, approval_status, total FROM purchase_orders
         WHERE po_number ILIKE $1 OR COALESCE(vendor_name,'') ILIKE $1
         ORDER BY updated_at DESC LIMIT 8`
      : `SELECT id, po_number, vendor_name, po_date, approval_status, total FROM purchase_orders
         WHERE (po_number ILIKE $1 OR COALESCE(vendor_name,'') ILIKE $1)
           AND LOWER(COALESCE(created_by, '')) = LOWER($2)
         ORDER BY updated_at DESC LIMIT 8`;
    const poRes = await query(poSql, viewAllPo ? [likeQ] : [likeQ, auth.user.email]).catch(() => null);
    for (const r of poRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "purchase_order",
        refNo: r.po_number,
        title: `${r.po_number} — ${r.vendor_name || "Vendor"}`,
        subtitle: [r.approval_status || "Draft", r.po_date].filter(Boolean).join(" · "),
        view: "purchase_orders",
        badge: "aPurchase",
      });
    }
  }

  // 4. Vendors
  if (want("vendor") && (isAdmin || hasPermission(auth.user, "vendors.view")) && presentTables.has("vendors")) {
    const vRes = await query(
      `SELECT id, name, gstin, phone, email FROM vendors
       WHERE name ILIKE $1 OR COALESCE(gstin,'') ILIKE $1 OR COALESCE(email,'') ILIKE $1
       ORDER BY name ASC LIMIT 8`,
      [likeQ]
    ).catch(() => null);
    for (const r of vRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "vendor",
        refNo: r.name,
        title: r.name,
        subtitle: [r.gstin ? `GSTIN ${r.gstin}` : null, r.phone, r.email].filter(Boolean).join(" · ") || "Vendor Master",
        view: "purchase_orders",
        badge: "Vendor",
      });
    }
  }

  // 5. Shared Tasks
  if (want("task") && presentTables.has("erp_tasks")) {
    const canAllTasks = isAdmin || hasPermission(auth.user, "tasks.manage");
    const tSql = canAllTasks
      ? `SELECT id, task_no, title, status, assigned_to_name FROM erp_tasks WHERE task_no ILIKE $1 OR title ILIKE $1 ORDER BY created_at DESC LIMIT 6`
      : `SELECT id, task_no, title, status, assigned_to_name FROM erp_tasks WHERE (task_no ILIKE $1 OR title ILIKE $1) AND (assigned_to_user_id = $2 OR created_by_user_id = $2) ORDER BY created_at DESC LIMIT 6`;
    const tRes = await query(tSql, canAllTasks ? [likeQ] : [likeQ, auth.user.userId]).catch(() => null);
    for (const r of tRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "task",
        refNo: r.task_no,
        title: `${r.task_no} — ${r.title}`,
        subtitle: `${r.status} · ${r.assigned_to_name || "Unassigned"}`,
        view: "tasks",
        badge: "Task",
      });
    }
  }

  // 6. V3 Optional Module Tables (CRM Leads, Projects, Items, Service Tickets)
  if (want("lead") && (isAdmin || hasPermission(auth.user, "crm.view") || hasPermission(auth.user, "crm.manage")) && presentTables.has("crm_leads")) {
    const lRes = await query(
      `SELECT id, lead_no, company_name, contact_name, stage FROM crm_leads
       WHERE lead_no ILIKE $1 OR company_name ILIKE $1 OR COALESCE(contact_name,'') ILIKE $1
       ORDER BY updated_at DESC LIMIT 6`,
      [likeQ]
    ).catch(() => null);
    for (const r of lRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "lead",
        refNo: r.lead_no,
        title: `${r.lead_no} — ${r.company_name}`,
        subtitle: `${r.stage} · ${r.contact_name || ""}`,
        view: "crm",
        badge: "aCRM",
      });
    }
  }

  if (want("project") && (isAdmin || hasPermission(auth.user, "projects.view") || hasPermission(auth.user, "projects.manage")) && presentTables.has("erp_projects")) {
    const pRes = await query(
      `SELECT id, project_no, title, client_name, status FROM erp_projects
       WHERE project_no ILIKE $1 OR title ILIKE $1 OR COALESCE(client_name,'') ILIKE $1
       ORDER BY updated_at DESC LIMIT 6`,
      [likeQ]
    ).catch(() => null);
    for (const r of pRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "project",
        refNo: r.project_no,
        title: `${r.project_no} — ${r.title}`,
        subtitle: `${r.status || "Active"} · ${r.client_name || ""}`,
        view: "projects",
        badge: "aProject",
      });
    }
  }

  if (want("item") && (isAdmin || hasPermission(auth.user, "store.view")) && presentTables.has("items_master")) {
    const iRes = await query(
      `SELECT id, sku, name, category, uom FROM items_master
       WHERE sku ILIKE $1 OR name ILIKE $1 OR COALESCE(hsn_sac,'') ILIKE $1
       ORDER BY name ASC LIMIT 6`,
      [likeQ]
    ).catch(() => null);
    for (const r of iRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "item",
        refNo: r.sku,
        title: `${r.sku} — ${r.name}`,
        subtitle: `${r.category || "Item"} (${r.uom || "NOS"})`,
        view: "store",
        badge: "aStore",
      });
    }
  }

  if (want("service_ticket") && (isAdmin || hasPermission(auth.user, "service.view") || hasPermission(auth.user, "service.manage")) && presentTables.has("service_tickets")) {
    const sRes = await query(
      `SELECT id, ticket_no, client_name, subject, status FROM service_tickets
       WHERE ticket_no ILIKE $1 OR COALESCE(client_name,'') ILIKE $1 OR subject ILIKE $1
       ORDER BY updated_at DESC LIMIT 6`,
      [likeQ]
    ).catch(() => null);
    for (const r of sRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "service_ticket",
        refNo: r.ticket_no,
        title: `${r.ticket_no} — ${r.subject}`,
        subtitle: `${r.status} · ${r.client_name || ""}`,
        view: "service",
        badge: "aService",
      });
    }
  }

  if (want("employee") && (isAdmin || hasPermission(auth.user, "employees.manage")) && presentTables.has("users")) {
    const hasDesig = presentTables.has("designations");
    const hasEmpProf = presentTables.has("employee_profiles");
    const desigExpr = [hasDesig ? "d.name" : null, hasEmpProf ? "ep.designation" : null, "''"]
      .filter(Boolean)
      .join(", ");
    const eRes = await query(
      `SELECT u.id, u.name, u.email, u.role, COALESCE(${desigExpr}) AS designation
       FROM users u
       ${hasDesig ? "LEFT JOIN designations d ON d.id = u.designation_id" : ""}
       ${hasEmpProf ? "LEFT JOIN employee_profiles ep ON ep.user_id = u.id" : ""}
       WHERE (u.name ILIKE $1 OR u.email ILIKE $1) AND COALESCE(u.status, 'active') = 'active'
       ORDER BY u.name ASC LIMIT 6`,
      [likeQ]
    ).catch(() => null);
    for (const r of eRes?.rows || []) {
      items.push({
        id: r.id,
        entityType: "employee",
        refNo: r.email,
        title: r.name,
        subtitle: `${r.designation || r.role} · ${r.email}`,
        view: "people",
        badge: "aPeople",
      });
    }
  }

  const sliced = items.slice(offset, offset + limit);
  return NextResponse.json({
    items: sliced,
    total: items.length,
    hasMore: offset + limit < items.length,
  });
}
