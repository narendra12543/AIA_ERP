import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { query, initDb } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { ensureEmployeeDefaultMailboxMapping } from "@/lib/mail-auth";
import { encryptSecret } from "@/lib/crypto";
import { generateNextEmployeeId } from "@/lib/employee-id";
import { hasPermission, isCanonicalAdminSubject, normalizeRole } from "@/lib/permissions";
import { detectHierarchyCycle } from "@/lib/delegation";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    await ensureV32EnterpriseSchema();
    const tbl = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'employee_profiles'`,
      []
    );
    if (!tbl || tbl.rows.length === 0) {
      return NextResponse.json({ items: [], selfProfile: null, tableMissing: true });
    }

    const isAdmin = isCanonicalAdminSubject(auth.user);
    const canManage =
      isAdmin ||
      hasPermission(auth.user, "employees.manage") ||
      hasPermission(auth.user, "hr.employees_view") ||
      hasPermission(auth.user, "hr.employees_manage");

    const selectCols = `
      ep.id, ep.user_id, ep.employee_id, ep.full_name, ep.email, ep.work_email, ep.personal_email, ep.mobile,
      ep.designation, ep.department, ep.department_id, ep.designation_id, ep.role, ep.joining_date, ep.employment_status,
      ep.employment_type, ep.has_erp_login, ep.erp_access_status, ep.proposed_role_id,
      ep.dob, ep.gender, ep.emergency_contact_name, ep.emergency_contact_phone, ep.emergency_contact_relation,
      ep.pan_masked, ep.aadhaar_last4, ep.uan_no, ep.esic_no,
      ep.probation_end_date, ep.confirmation_date, ep.exit_date, ep.exit_reason, ep.notice_period_days,
      ep.work_location, ep.reporting_manager, ep.reporting_manager_id, ep.reporting_manager_employee_id,
      ep.acting_manager_user_id, ep.hr_documents_json, ep.created_at,
      u.status AS account_status, u.approval_status,
      COALESCE(d.name, ep.department, '') AS department_name,
      COALESCE(g.name, ep.designation, '') AS designation_name
    `;

    if (!canManage) {
      const selfRes = await query(
        `SELECT ${selectCols}
         FROM employee_profiles ep
         LEFT JOIN users u ON u.id = ep.user_id
         LEFT JOIN departments d ON d.id = ep.department_id
         LEFT JOIN designations g ON g.id = ep.designation_id
         WHERE ep.user_id = $1`,
        [auth.user.userId]
      );
      return NextResponse.json({
        items: selfRes?.rows || [],
        selfProfile: selfRes?.rows[0] || null,
        tableMissing: false,
      });
    }

    const res = await query(
      `SELECT ${selectCols},
              COALESCE(exp.total_claims, 0)::int AS total_claims,
              COALESCE(exp.pending_reimbursement, 0)::numeric AS pending_reimbursement
       FROM employee_profiles ep
       LEFT JOIN users u ON u.id = ep.user_id
       LEFT JOIN departments d ON d.id = ep.department_id
       LEFT JOIN designations g ON g.id = ep.designation_id
       LEFT JOIN (
         SELECT user_id,
                COUNT(*) AS total_claims,
                SUM(CASE WHEN status = 'Approved' AND paid_by = 'Self' AND reimbursement_status IN ('Pending','Partially Reimbursed')
                    THEN GREATEST(0, COALESCE(approved_amount, amount) - reimbursed_amount) ELSE 0 END) AS pending_reimbursement
         FROM expense_claims
         GROUP BY user_id
       ) exp ON exp.user_id = ep.user_id
       ORDER BY ep.employee_id ASC`,
      []
    );
    const hidePersonal = !isAdmin && !hasPermission(auth.user, "hr.confidential_view") && Boolean(auth.user.confidentialFields?.hide_employee_personal);
    const empRows = (res?.rows || []).map((r: any) => {
      if (!hidePersonal || r.user_id === auth.user.userId) return r;
      return {
        ...r,
        mobile: r.mobile ? "******" : null,
        personal_email: r.personal_email ? "******" : "",
        emergency_contact_phone: r.emergency_contact_phone ? "******" : "",
        pan_masked: r.pan_masked ? "******" : "",
        aadhaar_last4: r.aadhaar_last4 ? "****" : "",
      };
    });
    const selfProfile = empRows.find((r: any) => r.user_id === auth.user.userId) || null;
    return NextResponse.json({ items: empRows, employees: empRows, selfProfile, tableMissing: false });
  } catch (err: any) {
    console.error("Failed to fetch employees:", err);
    return NextResponse.json({ error: "Failed to fetch employees." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "employees.manage") && !hasPermission(auth.user, "hr.employees_manage")) {
    return NextResponse.json({ error: "Forbidden: hr.employees_manage permission required." }, { status: 403 });
  }

  try {
    await initDb();
    await ensureV32EnterpriseSchema();
    const body = await req.json();
    const userId = body.user_id ? String(body.user_id).trim() : null;
    const proposeErpLogin = Boolean(body.proposeErpLogin || body.propose_erp_login);
    let u: any = null;

    if (userId) {
      const uRes = await query(`SELECT id, email, name, role FROM users WHERE id = $1`, [userId]);
      u = uRes?.rows[0];
      if (!u) return NextResponse.json({ error: "User account not found." }, { status: 404 });
      const existing = await query(`SELECT id, employee_id FROM employee_profiles WHERE user_id = $1`, [userId]);
      if (existing && existing.rows.length > 0) {
        return NextResponse.json({ error: "Employee profile already exists for this user.", employee_id: existing.rows[0].employee_id }, { status: 409 });
      }
    } else if (!String(body.full_name || "").trim()) {
      return NextResponse.json({ error: "Employee full_name is required when creating an employee record without an existing login user_id." }, { status: 400 });
    }

    const id = `emp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (body.reporting_manager_employee_id) {
      const cyc = await detectHierarchyCycle({
        table: "employee_profiles",
        parentColumn: "reporting_manager_employee_id",
        nodeId: id,
        proposedParentId: String(body.reporting_manager_employee_id).trim(),
      });
      if (cyc.hasCycle) return NextResponse.json({ error: cyc.reason }, { status: 400 });
    }

    const { employeeId, joiningDate } = await generateNextEmployeeId(body.joining_date);
    const reimbEnc = body.reimbursement_details ? encryptSecret(String(body.reimbursement_details)) : null;
    const hasErpLogin = Boolean(userId) || proposeErpLogin;
    const erpAccessStatus = userId ? "Active" : proposeErpLogin ? "Pending Admin Approval" : "Not Required";
    const workEmail = String(body.work_email || body.email || u?.email || "").trim().toLowerCase();

    await query(
      `INSERT INTO employee_profiles (
        id, user_id, employee_id, full_name, email, work_email, personal_email, mobile,
        designation, department, department_id, designation_id, role,
        joining_date, employment_status, employment_type, work_location,
        reporting_manager, reporting_manager_id, reporting_manager_employee_id,
        has_erp_login, erp_access_status, proposed_role_id,
        dob, gender, emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
        pan_masked, aadhaar_last4, uan_no, esic_no, probation_end_date, confirmation_date, notice_period_days,
        reimbursement_details_enc, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37)`,
      [
        id,
        userId,
        employeeId,
        String(body.full_name || u?.name || "").trim(),
        workEmail,
        workEmail,
        String(body.personal_email || "").trim().toLowerCase(),
        body.mobile ? String(body.mobile).trim() : null,
        body.designation ? String(body.designation).trim() : null,
        body.department ? String(body.department).trim() : null,
        body.department_id ? String(body.department_id).trim() : null,
        body.designation_id ? String(body.designation_id).trim() : null,
        normalizeRole(body.role || u?.role || "Staff").toUpperCase(),
        joiningDate,
        String(body.employment_status || "Active"),
        String(body.employment_type || "Permanent"),
        body.work_location ? String(body.work_location).trim() : null,
        body.reporting_manager ? String(body.reporting_manager).trim() : null,
        body.reporting_manager_id ? String(body.reporting_manager_id).trim() : null,
        body.reporting_manager_employee_id ? String(body.reporting_manager_employee_id).trim() : null,
        hasErpLogin,
        erpAccessStatus,
        body.proposed_role_id ? String(body.proposed_role_id).trim() : null,
        body.dob || null,
        String(body.gender || "").trim(),
        String(body.emergency_contact_name || "").trim(),
        String(body.emergency_contact_phone || "").trim(),
        String(body.emergency_contact_relation || "").trim(),
        String(body.pan_masked || "").trim(),
        String(body.aadhaar_last4 || "").trim().slice(-4),
        String(body.uan_no || "").trim(),
        String(body.esic_no || "").trim(),
        body.probation_end_date || null,
        body.confirmation_date || null,
        Number(body.notice_period_days ?? 30),
        reimbEnc,
        auth.user.email,
      ]
    );

    let mailboxMapping: { mapped: boolean } = { mapped: false };
    if (userId && workEmail) {
      mailboxMapping = await ensureEmployeeDefaultMailboxMapping({
        userId,
        email: workEmail,
        grantedBy: auth.user.email,
      }).catch(() => ({ mapped: false }));
    }

    let onboardingRequestId: string | null = null;
    if (!userId && proposeErpLogin) {
      onboardingRequestId = `acr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const cenId = `car_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      await query(
        `INSERT INTO access_requests (
           id, company_id, request_type, requester_user_id, requester_name,
           target_employee_id, proposed_role_id, department_id, justification, status, central_approval_id
         ) VALUES ($1,'primary','onboarding_activation',$2,$3,$4,$5,$6,$7,'Pending',$8)`,
        [
          onboardingRequestId,
          auth.user.userId,
          auth.user.name,
          id,
          body.proposed_role_id ? String(body.proposed_role_id).trim() : "role_staff",
          body.department_id ? String(body.department_id).trim() : null,
          String(body.onboarding_justification || `HR Onboarding ERP login request for ${String(body.full_name).trim()} (${employeeId})`).slice(0, 800),
          cenId,
        ]
      ).catch(() => {});
      await query(
        `INSERT INTO central_approval_requests (
           id, company_id, approval_kind, entity_type, entity_id, entity_ref, title,
           department_id, requested_by_user_id, requested_by_name, amount, status, remarks
         ) VALUES ($1,'primary','access_request','access_request',$2,$3,$4,$5,$6,$7,0,'Pending',$8)
         ON CONFLICT (id) DO NOTHING`,
        [
          cenId,
          onboardingRequestId,
          employeeId,
          `ERP Onboarding Activation: ${String(body.full_name).trim()} (${employeeId})`,
          body.department_id ? String(body.department_id).trim() : null,
          auth.user.userId,
          auth.user.name,
          `Proposed by HR (${auth.user.name}) for Administrator activation`,
        ]
      ).catch(() => {});
      await createCentralNotification({
        targetRole: "ADMIN",
        title: `ERP Onboarding Approval: ${String(body.full_name).trim()}`,
        message: `HR created employee ${employeeId} and proposed ERP login activation. Review in Approval Centre / Access Requests.`,
        module: "security",
        category: "approval",
        recordRef: employeeId,
        linkView: "approvals",
        createdByUserId: auth.user.userId,
      }).catch(() => {});
    }

    await logAudit(
      auth.user.userId,
      "EMPLOYEE_CREATED",
      { employeeId, userId, email: workEmail, hasErpLogin, erpAccessStatus, onboardingRequestId },
      { actorName: auth.user.name, module: "employees", recordRef: employeeId, outcome: "SUCCESS" }
    );
    return NextResponse.json({
      success: true,
      employee_id: employeeId,
      id,
      erp_access_status: erpAccessStatus,
      onboardingRequestId,
      mailboxMapping,
    });
  } catch (err: any) {
    console.error("Failed to create employee profile:", err);
    return NextResponse.json({ error: "Failed to create employee profile." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "employees.manage") && !hasPermission(auth.user, "hr.employees_manage")) {
    return NextResponse.json({ error: "Forbidden: hr.employees_manage permission required." }, { status: 403 });
  }

  try {
    await ensureV32EnterpriseSchema();
    const body = await req.json();
    const id = String(body.id || "").trim();
    if (!id) return NextResponse.json({ error: "Employee profile id required." }, { status: 400 });

    if (body.reporting_manager_employee_id !== undefined && body.reporting_manager_employee_id) {
      const cyc = await detectHierarchyCycle({
        table: "employee_profiles",
        parentColumn: "reporting_manager_employee_id",
        nodeId: id,
        proposedParentId: String(body.reporting_manager_employee_id).trim(),
      });
      if (cyc.hasCycle) return NextResponse.json({ error: cyc.reason }, { status: 400 });
    }

    const fields: string[] = ["updated_at = CURRENT_TIMESTAMP"];
    const params: any[] = [];
    const addField = (col: string, val: any) => {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    };

    if (body.full_name !== undefined) addField("full_name", String(body.full_name).trim());
    if (body.mobile !== undefined) addField("mobile", String(body.mobile).trim());
    if (body.work_email !== undefined) {
      addField("work_email", String(body.work_email).trim().toLowerCase());
      addField("email", String(body.work_email).trim().toLowerCase());
    }
    if (body.personal_email !== undefined) addField("personal_email", String(body.personal_email).trim().toLowerCase());
    if (body.designation !== undefined) addField("designation", String(body.designation).trim());
    if (body.department !== undefined) addField("department", String(body.department).trim());
    if (body.department_id !== undefined) addField("department_id", body.department_id || null);
    if (body.designation_id !== undefined) addField("designation_id", body.designation_id || null);
    if (body.employment_status !== undefined) addField("employment_status", String(body.employment_status));
    if (body.employment_type !== undefined) addField("employment_type", String(body.employment_type));
    if (body.work_location !== undefined) addField("work_location", String(body.work_location).trim());
    if (body.reporting_manager !== undefined) addField("reporting_manager", String(body.reporting_manager).trim());
    if (body.reporting_manager_id !== undefined) addField("reporting_manager_id", body.reporting_manager_id || null);
    if (body.reporting_manager_employee_id !== undefined) addField("reporting_manager_employee_id", body.reporting_manager_employee_id || null);
    if (body.dob !== undefined) addField("dob", body.dob || null);
    if (body.gender !== undefined) addField("gender", String(body.gender || "").trim());
    if (body.emergency_contact_name !== undefined) addField("emergency_contact_name", String(body.emergency_contact_name || "").trim());
    if (body.emergency_contact_phone !== undefined) addField("emergency_contact_phone", String(body.emergency_contact_phone || "").trim());
    if (body.emergency_contact_relation !== undefined) addField("emergency_contact_relation", String(body.emergency_contact_relation || "").trim());
    if (body.pan_masked !== undefined) addField("pan_masked", String(body.pan_masked || "").trim());
    if (body.aadhaar_last4 !== undefined) addField("aadhaar_last4", String(body.aadhaar_last4 || "").trim().slice(-4));
    if (body.uan_no !== undefined) addField("uan_no", String(body.uan_no || "").trim());
    if (body.esic_no !== undefined) addField("esic_no", String(body.esic_no || "").trim());
    if (body.probation_end_date !== undefined) addField("probation_end_date", body.probation_end_date || null);
    if (body.confirmation_date !== undefined) addField("confirmation_date", body.confirmation_date || null);
    if (body.exit_date !== undefined) addField("exit_date", body.exit_date || null);
    if (body.exit_reason !== undefined) addField("exit_reason", String(body.exit_reason || "").trim());
    if (body.notice_period_days !== undefined) addField("notice_period_days", Number(body.notice_period_days || 30));
    if (body.reimbursement_details) addField("reimbursement_details_enc", encryptSecret(String(body.reimbursement_details)));

    params.push(id);
    await query(`UPDATE employee_profiles SET ${fields.join(", ")} WHERE id = $${params.length}`, params);

    if (["Resigned", "Inactive", "Exited", "Terminated"].includes(String(body.employment_status || ""))) {
      const ep = await query(`SELECT user_id FROM employee_profiles WHERE id = $1`, [id]);
      const uid = ep?.rows[0]?.user_id;
      if (uid && uid !== auth.user.userId) {
        await query(`UPDATE users SET status = 'inactive', updated_at = NOW() WHERE id = $1`, [uid]);
        await query(`DELETE FROM sessions WHERE user_id = $1`, [uid]);
        await query(`UPDATE delegated_authorities SET status = 'Revoked', revoked_at = CURRENT_TIMESTAMP, revoked_by = $1 WHERE (delegator_user_id = $2 OR delegate_user_id = $2) AND status = 'Active'`, [auth.user.email, uid]).catch(() => {});
        await query(`UPDATE employee_profiles SET erp_access_status = 'Revoked' WHERE id = $1`, [id]).catch(() => {});
      }
    }

    await logAudit(auth.user.userId, "EMPLOYEE_UPDATED", { id, status: body.employment_status }, { actorName: auth.user.name, module: "employees", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Failed to update employee:", err);
    return NextResponse.json({ error: "Failed to update employee." }, { status: 500 });
  }
}
