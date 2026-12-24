import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber } from "@/lib/erp-core";
import { generateNextEmployeeId } from "@/lib/employee-id";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "hr.recruitment_manage") &&
    !hasPermission(auth.user, "hr.employees_view") &&
    !hasPermission(auth.user, "employees.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: HR recruitment permission required." }, { status: 403 });
  }
  await ensureV32EnterpriseSchema();

  const res = await query(
    `SELECT rc.*, d.name AS department_name, g.name AS designation_name
     FROM recruitment_candidates rc
     LEFT JOIN departments d ON d.id = rc.department_id
     LEFT JOIN designations g ON g.id = rc.designation_id
     ORDER BY rc.created_at DESC LIMIT 150`,
    []
  ).catch(() => ({ rows: [] }));

  return NextResponse.json({ candidates: res.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "hr.recruitment_manage") && !hasPermission(auth.user, "hr.employees_manage")) {
    return NextResponse.json({ error: "Forbidden: hr.recruitment_manage permission required." }, { status: 403 });
  }
  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "create_candidate").trim();

  if (action === "create_candidate") {
    const fullName = String(body.fullName || "").trim();
    if (!fullName) return NextResponse.json({ error: "fullName is required." }, { status: 400 });
    const id = `cand_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const { number: candNo } = await allocateEntityNumber(null, { companyId: "primary", entityType: "candidate", prefix: "CND" });
    const ins = await query(
      `INSERT INTO recruitment_candidates (
         id, company_id, candidate_no, full_name, email, phone, department_id, designation_id,
         stage, interview_notes, offer_salary, expected_joining_date, status, created_by
       ) VALUES ($1,'primary',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Active',$12) RETURNING *`,
      [
        id,
        candNo,
        fullName.slice(0, 220),
        String(body.email || "").trim().toLowerCase(),
        String(body.phone || "").trim(),
        body.departmentId ? String(body.departmentId).trim() : null,
        body.designationId ? String(body.designationId).trim() : null,
        String(body.stage || "Candidate"),
        String(body.interviewNotes || "").slice(0, 1000),
        Math.max(0, Number(body.offerSalary || 0)),
        body.expectedJoiningDate || null,
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "CANDIDATE_CREATED", { id, candNo, fullName }, { actorName: auth.user.name, module: "people", recordRef: candNo, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, candidate: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "update_stage") {
    const id = String(body.id || "").trim();
    const stage = String(body.stage || "").trim();
    if (!id || !["Candidate", "Interviewed", "Offered", "Joined", "Withdrawn", "Rejected"].includes(stage)) {
      return NextResponse.json({ error: "Valid id and stage required." }, { status: 400 });
    }
    const upd = await query(
      `UPDATE recruitment_candidates
       SET stage = $1,
           interview_notes = COALESCE(NULLIF($2,''), interview_notes),
           offer_salary = COALESCE($3, offer_salary),
           status = CASE WHEN $1 IN ('Joined','Withdrawn','Rejected') THEN $1 ELSE 'Active' END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 RETURNING *`,
      [stage, String(body.interviewNotes || ""), body.offerSalary !== undefined ? Number(body.offerSalary) : null, id]
    );
    if (!upd?.rows?.[0]) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
    return NextResponse.json({ success: true, candidate: upd.rows[0] });
  }

  if (action === "convert_to_employee") {
    const id = String(body.id || "").trim();
    const cRes = await query(`SELECT * FROM recruitment_candidates WHERE id = $1 LIMIT 1`, [id]);
    const c = cRes?.rows?.[0];
    if (!c) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
    if (c.employee_profile_id) {
      return NextResponse.json({ error: "Candidate is already converted to an employee profile." }, { status: 409 });
    }

    const { employeeId, joiningDate } = await generateNextEmployeeId(c.expected_joining_date || body.joiningDate || null);
    const empId = `emp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const proposeErp = Boolean(body.proposeErpLogin);
    const erpStatus = proposeErp ? "Pending Admin Approval" : "Not Required";

    await query(
      `INSERT INTO employee_profiles (
         id, user_id, employee_id, full_name, email, work_email, mobile, department_id, designation_id,
         role, joining_date, employment_status, employment_type, has_erp_login, erp_access_status, proposed_role_id, created_by
       ) VALUES ($1,NULL,$2,$3,$4,$4,$5,$6,$7,'STAFF',$8,'Active',$9,$10,$11,$12,$13)`,
      [
        empId,
        employeeId,
        c.full_name,
        c.email || "",
        c.phone || null,
        c.department_id || null,
        c.designation_id || null,
        joiningDate,
        String(body.employmentType || "Permanent"),
        proposeErp,
        erpStatus,
        body.proposedRoleId || null,
        auth.user.email,
      ]
    );

    if (proposeErp) {
      const reqId = `acr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const cenId = `car_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      await query(
        `INSERT INTO access_requests (id, company_id, request_type, requester_user_id, requester_name, target_employee_id, proposed_role_id, department_id, justification, status, central_approval_id)
         VALUES ($1,'primary','onboarding_activation',$2,$3,$4,$5,$6,$7,'Pending',$8)`,
        [reqId, auth.user.userId, auth.user.name, empId, body.proposedRoleId || "role_staff", c.department_id || null, `Hire onboarding from candidate ${c.candidate_no}`, cenId]
      ).catch(() => {});
      await query(
        `INSERT INTO central_approval_requests (id, company_id, approval_kind, entity_type, entity_id, entity_ref, title, requested_by_user_id, requested_by_name, amount, status)
         VALUES ($1,'primary','access_request','access_request',$2,$3,$4,$5,$6,0,'Pending') ON CONFLICT (id) DO NOTHING`,
        [cenId, reqId, employeeId, `Onboarding Activation: ${c.full_name} (${employeeId})`, auth.user.userId, auth.user.name]
      ).catch(() => {});
      await createCentralNotification({
        targetRole: "ADMIN",
        title: `New Hire ERP Activation Needed: ${c.full_name}`,
        message: `Candidate ${c.candidate_no} converted to ${employeeId}; awaiting Administrator login approval.`,
        module: "security",
        category: "approval",
        recordRef: employeeId,
        linkView: "approvals",
        createdByUserId: auth.user.userId,
      }).catch(() => {});
    }

    await query(
      `UPDATE recruitment_candidates SET stage = 'Joined', status = 'Joined', employee_profile_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [empId, id]
    );
    await logAudit(auth.user.userId, "CANDIDATE_CONVERTED_TO_EMPLOYEE", { candidateId: id, empId, employeeId, proposeErp }, { actorName: auth.user.name, module: "people", recordRef: employeeId, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, employeeProfileId: empId, employee_id: employeeId, erp_access_status: erpStatus });
  }

  return NextResponse.json({ error: "Unsupported recruitment action." }, { status: 400 });
}
