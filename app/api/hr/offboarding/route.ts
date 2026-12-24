import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit, revokeAllUserSessions } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { revokeAllUserPasskeys } from "@/lib/webauthn";
import { syncOrgHierarchyGroups } from "@/lib/org-connect-sync";
import { withTransaction } from "@/lib/db-integrity";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "hr.offboarding_manage") &&
    !hasPermission(auth.user, "hr.employees_view") &&
    !hasPermission(auth.user, "employees.manage") &&
    !hasPermission(auth.user, "users.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: HR offboarding permission required." }, { status: 403 });
  }
  await ensureV32EnterpriseSchema();

  const res = await query(
    `SELECT eo.*, ep.employee_id AS emp_code, ep.full_name, ep.department, ep.designation,
            ep.has_erp_login, ep.erp_access_status, ho.name AS handover_to_name
     FROM employee_offboardings eo
     JOIN employee_profiles ep ON ep.id = eo.employee_profile_id
     LEFT JOIN users ho ON ho.id = eo.handover_to_user_id
     ORDER BY CASE eo.status WHEN 'In Progress' THEN 1 ELSE 2 END, eo.created_at DESC LIMIT 120`,
    []
  ).catch(() => ({ rows: [] }));

  return NextResponse.json({ offboardings: res.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "hr.offboarding_manage") &&
    !hasPermission(auth.user, "employees.manage") &&
    !hasPermission(auth.user, "users.manage")
  ) {
    return NextResponse.json({ error: "Forbidden: hr.offboarding_manage required." }, { status: 403 });
  }
  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();

  if (action === "initiate_offboarding") {
    const empId = String(body.employeeProfileId || "").trim();
    const lastWorkingDate = String(body.lastWorkingDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!empId) return NextResponse.json({ error: "employeeProfileId required." }, { status: 400 });

    const epRes = await query(`SELECT * FROM employee_profiles WHERE id = $1 LIMIT 1`, [empId]);
    const ep = epRes?.rows?.[0];
    if (!ep) return NextResponse.json({ error: "Employee profile not found." }, { status: 404 });
    if (ep.user_id && ep.user_id === auth.user.userId) {
      return NextResponse.json({ error: "You cannot initiate offboarding on your own account." }, { status: 400 });
    }

    const dup = await query(`SELECT id FROM employee_offboardings WHERE employee_profile_id = $1 AND status = 'In Progress' LIMIT 1`, [empId]);
    if (dup && dup.rows.length > 0) {
      return NextResponse.json({ error: "An active offboarding workflow is already in progress for this employee." }, { status: 409 });
    }

    const [advRes, reimbRes, assetRes] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(balance_amount), 0)::numeric AS amt FROM employee_advances WHERE (employee_profile_id = $1 OR ($2 <> '' AND user_id = $2)) AND status IN ('Active','Partially Settled')`,
        [empId, ep.user_id || ""]
      ).catch(() => ({ rows: [{ amt: 0 }] })),
      ep.user_id
        ? query(
            `SELECT COALESCE(SUM(GREATEST(0, COALESCE(approved_amount, amount) - reimbursed_amount)), 0)::numeric AS amt FROM expense_claims WHERE user_id = $1 AND status = 'Approved' AND paid_by = 'Self' AND reimbursement_status IN ('Pending','Partially Reimbursed')`,
            [ep.user_id]
          ).catch(() => ({ rows: [{ amt: 0 }] }))
        : Promise.resolve({ rows: [{ amt: 0 }] }),
      ep.user_id
        ? query(`SELECT COUNT(*)::int AS cnt FROM employee_assets WHERE assigned_to_user_id = $1 AND status <> 'Available'`, [ep.user_id]).catch(() => ({ rows: [{ cnt: 0 }] }))
        : Promise.resolve({ rows: [{ cnt: 0 }] }),
    ]);

    const pendingAdv = Number(advRes.rows[0]?.amt || 0);
    const pendingReimb = Number(reimbRes.rows[0]?.amt || 0);
    const unreturnedAssets = Number(assetRes.rows[0]?.cnt || 0);
    const checklist = [
      { key: "assets", label: "Company Assets & Devices Returned", done: unreturnedAssets === 0 },
      { key: "advances", label: "Employee Advances & Expenses Reconciled", done: pendingAdv === 0 && pendingReimb === 0 },
      { key: "handover", label: "Tasks, Leads & Projects Handed Over", done: false },
      { key: "access", label: "ERP Login, Passkeys, Mailboxes & Delegations Revoked", done: !ep.user_id },
      { key: "settlement", label: "Full & Final Settlement Recorded", done: false },
    ];

    const id = `off_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const ins = await query(
      `INSERT INTO employee_offboardings (
         id, company_id, employee_profile_id, user_id, resignation_date, last_working_date,
         exit_reason, checklist_json, pending_advances_amount, pending_reimbursements_amount,
         unreturned_assets_count, handover_to_user_id, initiated_by, status
       ) VALUES ($1,'primary',$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,'In Progress') RETURNING *`,
      [
        id,
        empId,
        ep.user_id || null,
        body.resignationDate || null,
        lastWorkingDate,
        String(body.exitReason || "").slice(0, 500),
        JSON.stringify(checklist),
        pendingAdv,
        pendingReimb,
        unreturnedAssets,
        body.handoverToUserId || null,
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "OFFBOARDING_INITIATED", { id, empId, pendingAdv, unreturnedAssets }, { actorName: auth.user.name, module: "people", recordRef: ep.employee_id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, offboarding: ins?.rows?.[0] }, { status: 201 });
  }

  if (action === "execute_exit") {
    const id = String(body.id || "").trim();
    const handoverToUserId = body.handoverToUserId ? String(body.handoverToUserId).trim() : null;
    const finalSettlementAmount = Number(body.finalSettlementAmount ?? 0);
    const finalSettlementRef = String(body.finalSettlementRef || "").trim();

    try {
      const txRes = await withTransaction(async (client) => {
        const oRes = await client.query(`SELECT * FROM employee_offboardings WHERE id = $1 FOR UPDATE`, [id]);
        const off = oRes.rows[0];
        if (!off) return { status: 404 as const, body: { error: "Offboarding record not found." } };
        if (off.status === "Completed") {
          return { status: 409 as const, body: { error: "Offboarding is already completed and final settlement cannot be executed twice." } };
        }

        const targetUid = off.user_id ? String(off.user_id) : null;
        const targetHandover = handoverToUserId || (off.handover_to_user_id ? String(off.handover_to_user_id) : null);

        let targetEmail = "";
        if (targetUid) {
          const tu = (await client.query(`SELECT email FROM users WHERE id = $1 LIMIT 1`, [targetUid])).rows[0];
          targetEmail = String(tu?.email || "");
        }

        if (targetUid && targetHandover && targetHandover !== targetUid) {
          const hoUser = (await client.query(`SELECT id, name, email FROM users WHERE id = $1 AND status = 'active' LIMIT 1`, [targetHandover])).rows[0];
          if (hoUser) {
            await client.query(
              `UPDATE erp_tasks
               SET previous_owners_json = COALESCE(previous_owners_json, '[]'::jsonb) || jsonb_build_object('userId', assigned_to_user_id, 'name', assigned_to_name, 'changedAt', CURRENT_TIMESTAMP, 'changedBy', $4::text),
                   assigned_to_user_id = $1, assigned_to_name = $2, updated_at = CURRENT_TIMESTAMP
               WHERE assigned_to_user_id = $3 AND status NOT IN ('Completed','Cancelled')`,
              [hoUser.id, hoUser.name, targetUid, String(auth.user.name || auth.user.email)]
            );
            await client.query(
              `UPDATE crm_leads SET assigned_to_user_id = $1, assigned_to_email = $2, updated_at = CURRENT_TIMESTAMP
               WHERE assigned_to_user_id = $3 AND stage NOT IN ('Won','Lost')`,
              [hoUser.id, hoUser.email, targetUid]
            );
          }
        }

        if (targetUid) {
          await client.query(
            `UPDATE employee_assets
             SET status = 'Available', assigned_to_user_id = NULL, assigned_to_email = '', returned_by = $2, notes = COALESCE(notes, '') || ' [Returned on offboarding]'
             WHERE assigned_to_user_id = $1`,
            [targetUid, auth.user.name]
          );
          await client.query(
            `UPDATE users SET status = 'inactive', approval_status = 'Revoked', offboarded_at = NOW(), offboarded_by = $1, offboard_reason = $2, updated_at = NOW() WHERE id = $3`,
            [auth.user.email, off.exit_reason || "Controlled offboarding completed", targetUid]
          );
          await client.query(
            `UPDATE delegated_authorities SET status = 'Revoked', revoked_by = $1, revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
             WHERE (delegator_user_id = $2 OR delegate_user_id = $2) AND status = 'Active'`,
            [auth.user.email, targetUid]
          );
          await client.query(
            `UPDATE access_requests SET status = 'Revoked', expires_at = NOW(), updated_at = CURRENT_TIMESTAMP
             WHERE target_user_id = $1 AND status IN ('Pending','Approved')`,
            [targetUid]
          );
        }

        await client.query(
          `UPDATE employee_profiles SET employment_status = 'Exited', erp_access_status = 'Revoked', exit_date = $1, exit_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [off.last_working_date, off.exit_reason || "Controlled exit", off.employee_profile_id]
        );

        const doneChecklist = [
          { key: "assets", label: "Company Assets & Devices Returned", done: true },
          { key: "advances", label: "Employee Advances & Expenses Reconciled", done: true },
          { key: "handover", label: "Tasks, Leads & Projects Handed Over", done: true },
          { key: "access", label: "ERP Login, Passkeys, Mailboxes & Delegations Revoked", done: true },
          { key: "settlement", label: "Full & Final Settlement Recorded", done: true },
        ];
        const upd = await client.query(
          `UPDATE employee_offboardings
           SET status = 'Completed',
               handover_to_user_id = COALESCE($1, handover_to_user_id),
               final_settlement_amount = $2,
               final_settlement_ref = $3,
               checklist_json = $4::jsonb,
               approved_by = $5,
               approved_at = CURRENT_TIMESTAMP,
               completed_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $6 RETURNING *`,
          [targetHandover, finalSettlementAmount, finalSettlementRef, JSON.stringify(doneChecklist), auth.user.email, id]
        );

        return { status: 200 as const, body: { success: true, offboarding: upd.rows[0], targetUid, targetEmail } };
      });

      if (txRes.status === 200 && txRes.body.targetUid) {
        await query(`UPDATE trusted_devices SET is_active = false WHERE user_id = $1`, [txRes.body.targetUid]).catch(() => {});
        await query(`UPDATE user_device_credentials SET revoked_at = NOW(), revoked_by = $1 WHERE user_id = $2 AND revoked_at IS NULL`, [auth.user.email, txRes.body.targetUid]).catch(() => {});
        await query(`DELETE FROM mail_account_permissions WHERE subject_type = 'user' AND (subject_value = $1 OR LOWER(subject_value) = LOWER($2))`, [txRes.body.targetUid, txRes.body.targetEmail || ""]).catch(() => {});
        await revokeAllUserPasskeys(txRes.body.targetUid, auth.user.email, "Controlled offboarding completed").catch(() => {});
        await revokeAllUserSessions(txRes.body.targetUid).catch(() => {});
        await syncOrgHierarchyGroups().catch(() => {});
      }
      if (txRes.status === 200) {
        await logAudit(auth.user.userId, "OFFBOARDING_COMPLETED", { id, finalSettlementAmount, finalSettlementRef }, { actorName: auth.user.name, module: "people", recordRef: id, outcome: "SUCCESS" });
      }
      return NextResponse.json(txRes.body, { status: txRes.status });
    } catch (err: any) {
      console.error("[hr/offboarding] execute_exit failed:", err?.message || err);
      return NextResponse.json({ error: err?.message || "Offboarding execution failed." }, { status: 500 });
    }
  }

  return NextResponse.json({ error: "Unsupported offboarding action." }, { status: 400 });
}
