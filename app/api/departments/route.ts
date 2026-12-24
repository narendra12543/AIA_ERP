import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { syncOrgHierarchyGroups } from "@/lib/org-connect-sync";
import { detectHierarchyCycle } from "@/lib/delegation";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";

export const dynamic = "force-dynamic";

const DEPARTMENT_TEMPLATES = [
  { code: "ADMIN", name: "Administration", description: "Executive & central administration" },
  { code: "SALES", name: "Sales", description: "Quotations, client relations & business development" },
  { code: "ACCOUNTS", name: "Accounts & Finance", description: "Billing, collections, costing & expense control" },
  { code: "PURCHASE", name: "Purchase", description: "Vendor sourcing & purchase orders" },
  { code: "OPS", name: "Operations", description: "Engineering & project execution" },
  { code: "STORES", name: "Stores", description: "Inventory & material dispatch" },
  { code: "PROJECTS", name: "Projects", description: "Project engineering & commissioning" },
  { code: "INSTALL", name: "Installation & Service", description: "Field installation & AMC support" },
];

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canView =
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "users.manage");
  if (!canView) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    await ensureV32EnterpriseSchema();
    const deptRes = await query(
      `SELECT d.*,
              m.name AS manager_name,
              m.email AS manager_email,
              am.name AS acting_manager_name,
              pd.name AS parent_department_name,
              COALESCE(ec.cnt, 0)::int AS employee_count
       FROM departments d
       LEFT JOIN users m ON m.id = d.manager_user_id
       LEFT JOIN users am ON am.id = d.acting_manager_user_id
       LEFT JOIN departments pd ON pd.id = d.parent_department_id
       LEFT JOIN (
         SELECT department_id, COUNT(*) AS cnt FROM employee_profiles WHERE department_id IS NOT NULL GROUP BY department_id
       ) ec ON ec.department_id = d.id
       ORDER BY d.name ASC`,
      []
    );
    const desigRes = await query(
      `SELECT ds.*, d.name AS department_name
       FROM designations ds
       LEFT JOIN departments d ON d.id = ds.department_id
       ORDER BY ds.name ASC`,
      []
    );
    const empRes = await query(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.department_id, u.designation_id, u.reporting_manager_id,
              u.offboarded_at, r.name AS role_name, d.name AS department_name, ds.name AS designation_name,
              mgr.name AS manager_name, mgr.email AS manager_email
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN designations ds ON ds.id = u.designation_id
       LEFT JOIN users mgr ON mgr.id = u.reporting_manager_id
       WHERE u.offboarded_at IS NULL
       ORDER BY u.name ASC
       LIMIT 250`,
      []
    ).catch(() => null);

    return NextResponse.json({
      departments: deptRes?.rows || [],
      designations: desigRes?.rows || [],
      employees: empRes?.rows || [],
      templates: DEPARTMENT_TEMPLATES,
    });
  } catch (err: any) {
    console.error("Failed to fetch departments:", err);
    return NextResponse.json({ error: "Failed to load departments and designations." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canManage =
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "users.manage");
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const body = await req.json();
    const type = String(body.type || "department").toLowerCase();

    if (type === "designation") {
      const name = String(body.name || "").trim();
      if (!name) return NextResponse.json({ error: "Designation name is required." }, { status: 400 });
      const id = `desig_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      const ins = await query(
        `INSERT INTO designations (id, name, department_id, description, is_active)
         VALUES ($1, $2, $3, $4, true)
         RETURNING *`,
        [id, name, body.department_id || null, String(body.description || "").trim()]
      );
      await logAudit(auth.user.userId, "DESIGNATION_CREATED", { name }, { actorName: auth.user.name, module: "departments", recordRef: id, outcome: "SUCCESS" });
      return NextResponse.json({ success: true, designation: ins?.rows[0] }, { status: 201 });
    }

    const name = String(body.name || "").trim();
    const code = String(body.code || name)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .slice(0, 30);
    if (!name || !code) {
      return NextResponse.json({ error: "Department name and code are required." }, { status: 400 });
    }
    const id = `dept_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const parentDeptId = body.parent_department_id ? String(body.parent_department_id).trim() : null;
    if (parentDeptId) {
      const cyc = await detectHierarchyCycle({
        table: "departments",
        parentColumn: "parent_department_id",
        nodeId: id,
        proposedParentId: parentDeptId,
      });
      if (cyc.hasCycle) {
        return NextResponse.json({ error: cyc.reason }, { status: 400 });
      }
    }
    await ensureV32EnterpriseSchema();
    const ins = await query(
      `INSERT INTO departments (id, code, name, description, manager_user_id, parent_department_id, acting_manager_user_id, acting_from, acting_until, acting_reason, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true)
       RETURNING *`,
      [
        id,
        code,
        name,
        String(body.description || "").trim(),
        body.manager_user_id || null,
        parentDeptId,
        body.acting_manager_user_id || null,
        body.acting_from || null,
        body.acting_until || null,
        String(body.acting_reason || "").trim(),
      ]
    );
    await logAudit(auth.user.userId, "DEPARTMENT_CREATED", { code, name }, { actorName: auth.user.name, module: "departments", recordRef: code, outcome: "SUCCESS" });
    await syncOrgHierarchyGroups().catch(() => {});
    return NextResponse.json({ success: true, department: ins?.rows[0] }, { status: 201 });
  } catch (err: any) {
    if (String(err?.code) === "23505") {
      return NextResponse.json({ error: "Department code or designation name already exists." }, { status: 409 });
    }
    console.error("Failed to create department/designation:", err);
    return NextResponse.json({ error: "Failed to save organizational record." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canManage =
    hasPermission(auth.user, "employees.manage") ||
    hasPermission(auth.user, "users.manage");
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const body = await req.json();
    const type = String(body.type || "department").toLowerCase();
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Record id is required." }, { status: 400 });

    if (type === "designation") {
      const upd = await query(
        `UPDATE designations SET
           name = COALESCE($1, name),
           department_id = CASE WHEN $2::boolean THEN $3 ELSE department_id END,
           description = COALESCE($4, description),
           is_active = COALESCE($5, is_active),
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $6
         RETURNING *`,
        [
          body.name ? String(body.name).trim() : null,
          body.department_id !== undefined,
          body.department_id || null,
          body.description !== undefined ? String(body.description).trim() : null,
          body.is_active !== undefined ? Boolean(body.is_active) : null,
          id,
        ]
      );
      return NextResponse.json({ success: true, designation: upd?.rows[0] });
    }

    await ensureV32EnterpriseSchema();
    if (body.parent_department_id !== undefined) {
      const parentVal = body.parent_department_id ? String(body.parent_department_id).trim() : null;
      const cyc = await detectHierarchyCycle({
        table: "departments",
        parentColumn: "parent_department_id",
        nodeId: id,
        proposedParentId: parentVal,
      });
      if (cyc.hasCycle) {
        return NextResponse.json({ error: cyc.reason }, { status: 400 });
      }
    }

    const upd = await query(
      `UPDATE departments SET
         name = COALESCE($1, name),
         description = COALESCE($2, description),
         manager_user_id = CASE WHEN $3::boolean THEN $4 ELSE manager_user_id END,
         parent_department_id = CASE WHEN $5::boolean THEN $6 ELSE parent_department_id END,
         acting_manager_user_id = CASE WHEN $7::boolean THEN $8 ELSE acting_manager_user_id END,
         acting_from = CASE WHEN $9::boolean THEN $10::date ELSE acting_from END,
         acting_until = CASE WHEN $11::boolean THEN $12::date ELSE acting_until END,
         acting_reason = COALESCE($13, acting_reason),
         is_active = COALESCE($14, is_active),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $15
       RETURNING *`,
      [
        body.name ? String(body.name).trim() : null,
        body.description !== undefined ? String(body.description).trim() : null,
        body.manager_user_id !== undefined,
        body.manager_user_id || null,
        body.parent_department_id !== undefined,
        body.parent_department_id || null,
        body.acting_manager_user_id !== undefined,
        body.acting_manager_user_id || null,
        body.acting_from !== undefined,
        body.acting_from || null,
        body.acting_until !== undefined,
        body.acting_until || null,
        body.acting_reason !== undefined ? String(body.acting_reason).trim() : null,
        body.is_active !== undefined ? Boolean(body.is_active) : null,
        id,
      ]
    );
    await logAudit(auth.user.userId, "DEPARTMENT_UPDATED", { id, is_active: body.is_active }, { actorName: auth.user.name, module: "departments", recordRef: id, outcome: "SUCCESS" });
    await syncOrgHierarchyGroups().catch(() => {});
    return NextResponse.json({ success: true, department: upd?.rows[0] });
  } catch (err: any) {
    console.error("Failed to update department/designation:", err);
    return NextResponse.json({ error: "Failed to update organizational record." }, { status: 500 });
  }
}
