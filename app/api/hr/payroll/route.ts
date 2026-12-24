import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit, logFinancialAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { allocateEntityNumber } from "@/lib/erp-core";
import { withTransaction } from "@/lib/db-integrity";
import { getFYFromDate } from "@/lib/financial-year";
import { assertPeriodOpen, postBalancedVoucher, resolveAccountCoaId, roundMoney } from "@/lib/accounting-engine";
import { renderHtmlToPdfBuffer } from "@/lib/management-report-pdf";
import { createCentralNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function inr(n: unknown): string {
  const num = Number(n ?? 0);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(
    Number.isFinite(num) ? num : 0
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canPrepare = isAdmin || hasPermission(auth.user, "hr.payroll_prepare");
  const canApprove = isAdmin || hasPermission(auth.user, "hr.payroll_approve") || hasPermission(auth.user, "finance.reports");
  const canManageAll = canPrepare || canApprove;

  // PDF Payslip export
  const payslipEntryId = req.nextUrl.searchParams.get("payslipEntryId")?.trim();
  if (payslipEntryId) {
    const eRes = await query(
      `SELECT pe.*, pr.run_no, pr.pay_month, pr.fy_code, pr.status AS run_status,
              pr.payment_ref AS run_payment_ref, pr.paid_at AS run_paid_at,
              ep.employee_id AS emp_code, ep.designation, ep.department, ep.uan_no, ep.esic_no, ep.pan_masked
       FROM payroll_entries pe
       JOIN payroll_runs pr ON pr.id = pe.payroll_run_id
       LEFT JOIN employee_profiles ep ON ep.id = pe.employee_profile_id
       WHERE pe.id = $1 LIMIT 1`,
      [payslipEntryId]
    );
    const entry = eRes?.rows?.[0];
    if (!entry) return NextResponse.json({ error: "Payslip entry not found." }, { status: 404 });

    // Strict ownership enforcement: regular employees can ONLY view/download their OWN payslip
    if (!canManageAll && entry.user_id !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: You may only access your own payslip." }, { status: 403 });
    }

    const compRes = await query(`SELECT company_name, address, gstin FROM company_profiles WHERE is_default = true LIMIT 1`, []).catch(() => null);
    const companyName = compRes?.rows?.[0]?.company_name || "AVEN INDUSTRIAL AUTOMATION";
    const earnings = entry.earnings_json || {};
    const deductions = entry.deductions_json || {};
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Arial,sans-serif;font-size:10.5px;color:#111;margin:0;padding:12px;}
      .hdr{display:flex;justify-content:space-between;border-bottom:1.5px solid #111;padding-bottom:8px;margin-bottom:12px;}
      table{width:100%;border-collapse:collapse;margin-top:8px;}
      th,td{border:0.5px solid #ccc;padding:6px 8px;text-align:left;}
      th{background:#111;color:#fff;}
      .num{text-align:right;font-variant-numeric:tabular-nums;}
      .tot{background:#f4f4f4;font-weight:700;}
      .meta{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#f8f8f8;border:0.5px solid #ddd;padding:8px;margin-bottom:10px;}
    </style></head><body>
      <div class="hdr">
        <div><div style="font-size:14px;font-weight:700;">${esc(companyName)}</div><div>${esc(compRes?.rows?.[0]?.address || "")}</div></div>
        <div style="text-align:right;"><div style="font-size:13px;font-weight:700;">SALARY PAYSLIP (${esc(entry.pay_month)})</div><div>Run: ${esc(entry.run_no)} · ${esc(entry.payment_status)}</div></div>
      </div>
      <div class="meta">
        <div><strong>Employee:</strong> ${esc(entry.employee_name)} (${esc(entry.emp_code || "-")})</div>
        <div><strong>Department / Role:</strong> ${esc(entry.department || "-")} · ${esc(entry.designation || "-")}</div>
        <div><strong>Payable Days / LOP:</strong> ${esc(entry.payable_days)} / ${esc(entry.lop_days)} days</div>
        <div><strong>Payment Ref / UTR:</strong> ${esc(entry.payment_ref || entry.run_payment_ref || "Pending")}</div>
        <div><strong>PAN (Masked) / UAN:</strong> ${esc(entry.pan_masked || "-")} · ${esc(entry.uan_no || "-")}</div>
        <div><strong>ESIC No:</strong> ${esc(entry.esic_no || "-")}</div>
      </div>
      <table>
        <thead><tr><th>Earnings</th><th class="num">Amount</th><th>Deductions</th><th class="num">Amount</th></tr></thead>
        <tbody>
          <tr><td>Basic Pay</td><td class="num">${esc(inr(earnings.basicPay || 0))}</td><td>PF (Configured Rate)</td><td class="num">${esc(inr(deductions.pf || 0))}</td></tr>
          <tr><td>HRA</td><td class="num">${esc(inr(earnings.hra || 0))}</td><td>ESIC (Configured Rate)</td><td class="num">${esc(inr(deductions.esic || 0))}</td></tr>
          <tr><td>Conveyance</td><td class="num">${esc(inr(earnings.conveyance || 0))}</td><td>Professional Tax (PT)</td><td class="num">${esc(inr(deductions.pt || 0))}</td></tr>
          <tr><td>Special & Other Allowance</td><td class="num">${esc(inr(Number(earnings.specialAllowance || 0) + Number(earnings.otherEarnings || 0)))}</td><td>TDS / Advance / Other</td><td class="num">${esc(inr(Number(deductions.tds || 0) + Number(entry.advance_deduction || 0) + Number(entry.other_deductions || 0)))}</td></tr>
          <tr class="tot"><td>Gross Earnings</td><td class="num">${esc(inr(entry.gross_earnings))}</td><td>Total Deductions</td><td class="num">${esc(inr(Number(entry.advance_deduction) + Number(entry.statutory_deductions) + Number(entry.other_deductions)))}</td></tr>
        </tbody>
      </table>
      <div style="margin-top:12px;padding:10px;border:1px solid #111;display:flex;justify-content:space-between;font-size:12px;font-weight:700;">
        <span>NET PAYABLE</span><span>${esc(inr(entry.net_payable))}</span>
      </div>
      <div style="margin-top:10px;font-size:8.5px;color:#555;">System-generated payslip using configured salary structure rates. Statutory compliance depends on explicit CA/payroll verification.</div>
    </body></html>`;

    const pdfBuf = await renderHtmlToPdfBuffer(html, `AVEN360 · Payslip ${entry.pay_month} · ${entry.employee_name}`);
    return new NextResponse(new Uint8Array(pdfBuf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="Payslip_${entry.pay_month}_${String(entry.emp_code || entry.id).replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf"`,
      },
    });
  }

  const runId = req.nextUrl.searchParams.get("runId")?.trim() || "";
  const [structRes, runsRes, entriesRes, accRes] = await Promise.all([
    canManageAll
      ? query(
          `SELECT ss.*, ep.employee_id AS emp_code, ep.full_name, ep.department, ep.has_erp_login
           FROM salary_structures ss
           JOIN employee_profiles ep ON ep.id = ss.employee_profile_id
           WHERE ss.is_active = true
           ORDER BY ep.full_name ASC`,
          []
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT ss.*, ep.employee_id AS emp_code, ep.full_name
           FROM salary_structures ss
           JOIN employee_profiles ep ON ep.id = ss.employee_profile_id
           WHERE ep.user_id = $1 AND ss.is_active = true LIMIT 1`,
          [auth.user.userId]
        ).catch(() => ({ rows: [] })),
    canManageAll
      ? query(`SELECT * FROM payroll_runs ORDER BY pay_month DESC, created_at DESC LIMIT 50`, []).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canManageAll
      ? query(
          `SELECT pe.*, pr.run_no, pr.pay_month, pr.status AS run_status, ep.employee_id AS emp_code, ep.department
           FROM payroll_entries pe
           JOIN payroll_runs pr ON pr.id = pe.payroll_run_id
           LEFT JOIN employee_profiles ep ON ep.id = pe.employee_profile_id
           ${runId ? "WHERE pe.payroll_run_id = $1" : ""}
           ORDER BY pr.pay_month DESC, pe.employee_name ASC LIMIT 300`,
          runId ? [runId] : []
        ).catch(() => ({ rows: [] }))
      : query(
          `SELECT pe.*, pr.run_no, pr.pay_month, pr.status AS run_status, ep.employee_id AS emp_code
           FROM payroll_entries pe
           JOIN payroll_runs pr ON pr.id = pe.payroll_run_id
           LEFT JOIN employee_profiles ep ON ep.id = pe.employee_profile_id
           WHERE pe.user_id = $1 AND pr.status IN ('Approved', 'Paid')
           ORDER BY pr.pay_month DESC LIMIT 36`,
          [auth.user.userId]
        ).catch(() => ({ rows: [] })),
    canApprove
      ? query(`SELECT id, name, account_type FROM finance_accounts WHERE is_active = true ORDER BY name ASC`, []).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ]);

  return NextResponse.json({
    canPrepare,
    canApprove,
    structures: structRes.rows || [],
    runs: runsRes.rows || [],
    entries: entriesRes.rows || [],
    accounts: accRes.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const isAdmin = isCanonicalAdminSubject(auth.user);
  const canPrepare = isAdmin || hasPermission(auth.user, "hr.payroll_prepare");
  const canApprove = isAdmin || hasPermission(auth.user, "hr.payroll_approve") || hasPermission(auth.user, "finance.payments");

  if (action === "upsert_salary_structure") {
    if (!canPrepare) return NextResponse.json({ error: "Forbidden: hr.payroll_prepare required." }, { status: 403 });
    const empId = String(body.employeeProfileId || "").trim();
    if (!empId) return NextResponse.json({ error: "employeeProfileId required." }, { status: 400 });
    const ep = (await query(`SELECT id FROM employee_profiles WHERE id = $1 LIMIT 1`, [empId]))?.rows?.[0];
    if (!ep) return NextResponse.json({ error: "Employee profile not found." }, { status: 404 });

    const id = `sal_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    await query(`UPDATE salary_structures SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE employee_profile_id = $1 AND is_active = true`, [empId]);
    const ins = await query(
      `INSERT INTO salary_structures (
         id, company_id, employee_profile_id, effective_from, basic_pay, hra, conveyance, special_allowance, other_earnings,
         pf_rate_pct, esic_rate_pct, pt_amount, tds_amount, statutory_validated_by_ca, ca_validation_note, is_active, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true,$16) RETURNING *`,
      [
        id,
        String(body.companyId || "primary"),
        empId,
        String(body.effectiveFrom || new Date().toISOString().slice(0, 10)).slice(0, 10),
        Math.max(0, Number(body.basicPay || 0)),
        Math.max(0, Number(body.hra || 0)),
        Math.max(0, Number(body.conveyance || 0)),
        Math.max(0, Number(body.specialAllowance || 0)),
        Math.max(0, Number(body.otherEarnings || 0)),
        Math.max(0, Number(body.pfRatePct || 0)),
        Math.max(0, Number(body.esicRatePct || 0)),
        Math.max(0, Number(body.ptAmount || 0)),
        Math.max(0, Number(body.tdsAmount || 0)),
        Boolean(body.statutoryValidatedByCa),
        String(body.caValidationNote || "").slice(0, 400),
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "SALARY_STRUCTURE_UPDATED", { empId, id }, { actorName: auth.user.name, module: "payroll", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, structure: ins?.rows?.[0] }, { status: 201 });
  }

    if (action === "prepare_run") {
    if (!canPrepare) return NextResponse.json({ error: "Forbidden: hr.payroll_prepare required." }, { status: 403 });
    const payMonth = String(body.payMonth || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const companyId = String(body.companyId || "primary");
    if (!/^\d{4}-\d{2}$/.test(payMonth)) {
      return NextResponse.json({ error: "payMonth must be YYYY-MM." }, { status: 400 });
    }
    const [pYear, pMonth] = payMonth.split("-").map(Number);
    const calendarDaysInMonth = new Date(pYear, pMonth, 0).getDate();
    const defaultWorkingDays = body.workingDays !== undefined ? Math.max(1, Number(body.workingDays)) : calendarDaysInMonth;
    const fyCode = getFYFromDate(`${payMonth}-01`);

    const prepRes = await withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`payroll:${companyId}:${payMonth}`]);

      try {
        await assertPeriodOpen(client, fyCode, `${payMonth}-01`);
      } catch (e: any) {
        return { status: 423 as const, body: { error: e.message } };
      }

      const dupRes = await client.query(
        `SELECT id, run_no, status FROM payroll_runs WHERE company_id = $1 AND pay_month = $2 AND status NOT IN ('Cancelled', 'Reversed') LIMIT 1`,
        [companyId, payMonth]
      );
      if (dupRes && dupRes.rows.length > 0) {
        return {
          status: 409 as const,
          body: { error: `Payroll run ${dupRes.rows[0].run_no} already exists for ${payMonth} (${dupRes.rows[0].status}).` },
        };
      }

      const structsRes = await client.query(
        `SELECT ss.*, ep.user_id, ep.full_name, ep.employment_status
         FROM salary_structures ss
         JOIN employee_profiles ep ON ep.id = ss.employee_profile_id
         WHERE ss.is_active = true AND LOWER(COALESCE(ep.employment_status,'Active')) NOT IN ('exited','terminated','inactive')`,
        []
      );
      const structs = structsRes?.rows || [];
      if (structs.length === 0) {
        return { status: 400 as const, body: { error: "No active employee salary structures configured." } };
      }

      const empIds = structs.map((s: any) => String(s.employee_profile_id));
      const dupEmpRes = await client.query(
        `SELECT employee_profile_id, employee_name FROM payroll_entries
         WHERE company_id = $1 AND pay_month = $2 AND employee_profile_id = ANY($3::text[]) AND payment_status <> 'Cancelled' LIMIT 1`,
        [companyId, payMonth, empIds]
      );
      if (dupEmpRes.rows.length > 0) {
        return {
          status: 409 as const,
          body: { error: `Duplicate payroll blocked: ${dupEmpRes.rows[0].employee_name} already has an active entry for ${payMonth}.` },
        };
      }

      const overrideMap = new Map<string, any>(
        (Array.isArray(body.overrides) ? body.overrides : []).map((o: any) => [String(o.employeeProfileId), o])
      );

      // Query approved attendance & unpaid/LOP leaves for payMonth
      const [attRes, lopLeaveRes, advRes] = await Promise.all([
        client.query(
          `SELECT employee_profile_id,
                  COALESCE(SUM(CASE WHEN status = 'Absent' THEN 1 WHEN status = 'Half Day' THEN 0.5 ELSE 0 END), 0)::numeric AS att_lop
           FROM attendance_records
           WHERE employee_profile_id = ANY($1::text[]) AND TO_CHAR(work_date, 'YYYY-MM') = $2
           GROUP BY employee_profile_id`,
          [empIds, payMonth]
        ),
        client.query(
          `SELECT user_id, COALESCE(SUM(days_count), 0)::numeric AS lop_days
           FROM employee_leave_requests
           WHERE status = 'Approved'
             AND LOWER(COALESCE(leave_type, '')) IN ('unpaid', 'lop', 'loss of pay', 'leave without pay')
             AND LEFT(start_date, 7) = $1
           GROUP BY user_id`,
          [payMonth]
        ),
        client.query(
          `SELECT employee_profile_id, user_id, COALESCE(SUM(balance_amount), 0)::numeric AS open_balance
           FROM employee_advances
           WHERE status IN ('Active', 'Partially Settled') AND balance_amount > 0
           GROUP BY employee_profile_id, user_id`,
          []
        ),
      ]);

      const attLopByEmp = new Map<string, number>();
      for (const r of attRes.rows || []) attLopByEmp.set(String(r.employee_profile_id), Number(r.att_lop || 0));
      const leaveLopByUser = new Map<string, number>();
      for (const r of lopLeaveRes.rows || []) if (r.user_id) leaveLopByUser.set(String(r.user_id), Number(r.lop_days || 0));

      const advByEmp = new Map<string, number>();
      for (const r of advRes.rows || []) {
        if (r.employee_profile_id) advByEmp.set(String(r.employee_profile_id), Number(r.open_balance || 0));
        if (r.user_id) advByEmp.set(`u:${r.user_id}`, Number(r.open_balance || 0));
      }

      const runId = `prun_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const { number: runNo } = await allocateEntityNumber(client, { companyId, entityType: "payroll_run", prefix: "PAY" });

      let totalGross = 0;
      let totalDed = 0;
      let totalNet = 0;
      const preparedEntries: any[] = [];

      for (const st of structs) {
        const ov = overrideMap.get(String(st.employee_profile_id)) || {};
        const workingDays = Math.max(1, Number(ov.workingDays ?? defaultWorkingDays));
        const recordedLop = Math.max(
          Number(attLopByEmp.get(String(st.employee_profile_id)) || 0),
          st.user_id ? Number(leaveLopByUser.get(String(st.user_id)) || 0) : 0
        );
        const autoPayable = Math.max(0, Number((workingDays - recordedLop).toFixed(2)));
        const payableDays = Math.max(0, Math.min(workingDays, Number(ov.payableDays ?? autoPayable)));
        const lopDays = Number((workingDays - payableDays).toFixed(2));
        const factor = payableDays / workingDays;

        const basicPay = roundMoney(Number(st.basic_pay) * factor);
        const hra = roundMoney(Number(st.hra) * factor);
        const conveyance = roundMoney(Number(st.conveyance) * factor);
        const specialAllowance = roundMoney(Number(st.special_allowance) * factor);
        const otherEarnings = roundMoney(Number(st.other_earnings) * factor + Number(ov.bonus || 0));
        const gross = roundMoney(basicPay + hra + conveyance + specialAllowance + otherEarnings);

        const pf = roundMoney((basicPay * Number(st.pf_rate_pct || 0)) / 100);
        const esic = roundMoney((gross * Number(st.esic_rate_pct || 0)) / 100);
        const pt = payableDays > 0 ? roundMoney(Number(st.pt_amount || 0)) : 0;
        const tds = roundMoney(Number(st.tds_amount || 0));
        const statDed = roundMoney(pf + esic + pt + tds);

        const availAdv = Number(advByEmp.get(String(st.employee_profile_id)) || advByEmp.get(`u:${st.user_id}`) || 0);
        const requestedAdvDed = ov.advanceDeduction !== undefined ? Number(ov.advanceDeduction) : 0;
        const advDed = roundMoney(Math.max(0, Math.min(availAdv, requestedAdvDed, Math.max(0, gross - statDed))));
        const otherDed = roundMoney(Math.max(0, Number(ov.otherDeductions || 0)));
        const net = roundMoney(Math.max(0, gross - statDed - advDed - otherDed));

        totalGross = roundMoney(totalGross + gross);
        totalDed = roundMoney(totalDed + statDed + advDed + otherDed);
        totalNet = roundMoney(totalNet + net);

        preparedEntries.push({
          id: `pent_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          employeeProfileId: st.employee_profile_id,
          userId: st.user_id || null,
          employeeName: st.full_name,
          workingDays,
          payableDays,
          lopDays,
          gross,
          advDed,
          statDed,
          otherDed,
          net,
          earningsJson: { basicPay, hra, conveyance, specialAllowance, otherEarnings },
          deductionsJson: { pf, esic, pt, tds },
        });
      }

      await client.query(
        `INSERT INTO payroll_runs (
           id, company_id, run_no, pay_month, fy_code, status, total_gross, total_deductions, total_net, prepared_by, notes
         ) VALUES ($1,$2,$3,$4,$5,'Draft',$6,$7,$8,$9,$10)`,
        [runId, companyId, runNo, payMonth, fyCode, totalGross, totalDed, totalNet, auth.user.email, String(body.notes || "").slice(0, 500)]
      );

      for (const pe of preparedEntries) {
        await client.query(
          `INSERT INTO payroll_entries (
             id, payroll_run_id, company_id, pay_month, employee_profile_id, user_id, employee_name,
             working_days, payable_days, lop_days, gross_earnings, advance_deduction, statutory_deductions,
             other_deductions, net_payable, earnings_json, deductions_json, payment_status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,'Pending')`,
          [
            pe.id,
            runId,
            companyId,
            payMonth,
            pe.employeeProfileId,
            pe.userId,
            pe.employeeName,
            pe.workingDays,
            pe.payableDays,
            pe.lopDays,
            pe.gross,
            pe.advDed,
            pe.statDed,
            pe.otherDed,
            pe.net,
            JSON.stringify(pe.earningsJson),
            JSON.stringify(pe.deductionsJson),
          ]
        );
      }

      await logAudit(auth.user.userId, "PAYROLL_RUN_PREPARED", { runId, runNo, payMonth, calendarDaysInMonth, defaultWorkingDays, totalNet }, { actorName: auth.user.name, module: "payroll", recordRef: runNo, outcome: "SUCCESS" });
      return {
        status: 201 as const,
        body: {
          success: true,
          run: { id: runId, run_no: runNo, pay_month: payMonth, status: "Draft", total_gross: totalGross, total_deductions: totalDed, total_net: totalNet },
          entryCount: preparedEntries.length,
        },
      };
    });

    return NextResponse.json(prepRes.body, { status: prepRes.status });
  }

  if (action === "submit_run") {
    if (!canPrepare) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const runId = String(body.runId || "").trim();
    const upd = await query(
      `UPDATE payroll_runs SET status = 'Pending Approval', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'Draft' RETURNING *`,
      [runId]
    );
    const run = upd?.rows?.[0];
    if (!run) return NextResponse.json({ error: "Draft payroll run not found." }, { status: 404 });

    const cenId = `car_pay_${run.id}`;
    await query(
      `INSERT INTO central_approval_requests (
         id, company_id, approval_kind, entity_type, entity_id, entity_ref, title,
         requested_by_user_id, requested_by_name, amount, status, remarks
       ) VALUES ($1,$2,'payroll_run','payroll_run',$3,$4,$5,$6,$7,$8,'Pending',$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        cenId,
        run.company_id || "primary",
        run.id,
        run.run_no,
        `Payroll Approval: ${run.run_no} (${run.pay_month})`,
        auth.user.userId,
        auth.user.name,
        Number(run.total_net || 0),
        `Prepared by ${auth.user.name} · Net Payable ${inr(run.total_net)}`,
      ]
    ).catch(() => {});

    await createCentralNotification({
      targetRole: "ADMIN",
      title: `Payroll Approval Required: ${run.run_no}`,
      message: `${run.pay_month} payroll (${inr(run.total_net)}) submitted by ${auth.user.name}.`,
      module: "finance",
      category: "approval",
      recordRef: run.run_no,
      linkView: "approvals",
      createdByUserId: auth.user.userId,
    }).catch(() => {});

    return NextResponse.json({ success: true, run });
  }

  if (action === "approve_run") {
    if (!canApprove) return NextResponse.json({ error: "Forbidden: hr.payroll_approve required." }, { status: 403 });
    const runId = String(body.runId || "").trim();
    const apRes = await withTransaction(async (client) => {
      const curRes = await client.query(`SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const cur = curRes.rows[0];
      if (!cur) return { status: 404 as const, body: { error: "Payroll run not found." } };
      if (!isAdmin && cur.prepared_by === auth.user.email) {
        return { status: 403 as const, body: { error: "Maker-checker separation: Payroll preparer cannot approve the same run." } };
      }
      if (cur.status !== "Draft" && cur.status !== "Pending Approval") {
        return { status: 409 as const, body: { error: `Payroll run is already ${cur.status} and cannot be re-approved.` } };
      }
      try {
        await assertPeriodOpen(client, cur.fy_code || getFYFromDate(`${cur.pay_month}-01`), `${cur.pay_month}-01`);
      } catch (e: any) {
        return { status: 423 as const, body: { error: e.message } };
      }

      const unvalRes = await client.query(
        `SELECT pe.employee_name
         FROM payroll_entries pe
         LEFT JOIN salary_structures ss ON ss.employee_profile_id = pe.employee_profile_id AND ss.is_active = true
         WHERE pe.payroll_run_id = $1 AND COALESCE(pe.statutory_deductions, 0) > 0 AND COALESCE(ss.statutory_validated_by_ca, false) = false
         LIMIT 1`,
        [runId]
      );
      if (unvalRes.rows.length > 0) {
        return {
          status: 400 as const,
          body: {
            error: `Unverified statutory deductions for ${unvalRes.rows[0].employee_name}. Mark salary structure CA-validated before approving.`,
            code: "CA_STATUTORY_VALIDATION_REQUIRED",
          },
        };
      }

      const upd = await client.query(
        `UPDATE payroll_runs SET status = 'Approved', approved_by = $1, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *`,
        [auth.user.email, runId]
      );
      await client.query(
        `UPDATE central_approval_requests SET status = 'Approved', decided_by_user_id = $1, decided_by_name = $2, decided_at = CURRENT_TIMESTAMP WHERE entity_type = 'payroll_run' AND entity_id = $3 AND status = 'Pending'`,
        [auth.user.userId, auth.user.name, runId]
      );
      return { status: 200 as const, body: { success: true, run: upd.rows[0] }, runNo: cur.run_no };
    });
    if (apRes.status === 200) {
      await logAudit(auth.user.userId, "PAYROLL_RUN_APPROVED", { runId, runNo: apRes.runNo }, { actorName: auth.user.name, module: "payroll", recordRef: apRes.runNo, outcome: "SUCCESS" });
    }
    return NextResponse.json(apRes.body, { status: apRes.status });
  }

  if (action === "mark_paid") {
    if (!canApprove) return NextResponse.json({ error: "Forbidden: Payroll/Finance payout permission required." }, { status: 403 });
    const runId = String(body.runId || "").trim();
    const paymentRef = String(body.paymentRef || "").trim();
    const paidAccountId = String(body.paidAccountId || "acc_bank_main").trim();
    const paymentDate = String(body.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!runId || !paymentRef) {
      return NextResponse.json({ error: "runId and paymentRef (UTR / Bank Ref) are required." }, { status: 400 });
    }

    const result = await withTransaction(async (client) => {
      const rRes = await client.query(`SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const run = rRes.rows[0];
      if (!run) return { status: 404 as const, body: { error: "Payroll run not found." } };
      if (run.status === "Paid") {
        return { status: 409 as const, body: { error: `Payroll run ${run.run_no} is already Paid (${run.payment_ref}). Duplicate payment blocked.` } };
      }
      if (run.status !== "Approved") {
        return { status: 409 as const, body: { error: `Payroll run must be Approved before payout (current: ${run.status}).` } };
      }

      const fyCode = getFYFromDate(paymentDate);
      try {
        await assertPeriodOpen(client, fyCode, paymentDate);
      } catch (e: any) {
        return { status: 423 as const, body: { error: e.message } };
      }

      const ents = (await client.query(`SELECT * FROM payroll_entries WHERE payroll_run_id = $1`, [runId])).rows || [];
      const unvalRes = await client.query(
        `SELECT pe.employee_name
         FROM payroll_entries pe
         LEFT JOIN salary_structures ss ON ss.employee_profile_id = pe.employee_profile_id AND ss.is_active = true
         WHERE pe.payroll_run_id = $1 AND COALESCE(pe.statutory_deductions, 0) > 0 AND COALESCE(ss.statutory_validated_by_ca, false) = false
         LIMIT 1`,
        [runId]
      );
      if (unvalRes.rows.length > 0) {
        return {
          status: 400 as const,
          body: {
            error: `Unverified statutory deductions for ${unvalRes.rows[0].employee_name}. Cannot post unverified statutory calculations.`,
            code: "CA_STATUTORY_VALIDATION_REQUIRED",
          },
        };
      }
      let totalAdvAdj = 0;
      for (const pe of ents) {
        const advAmt = roundMoney(pe.advance_deduction);
        if (advAmt > 0) {
          totalAdvAdj = roundMoney(totalAdvAdj + advAmt);
          let rem = advAmt;
          const advRows = (
            await client.query(
              `SELECT * FROM employee_advances WHERE (employee_profile_id = $1 OR ($2 <> '' AND user_id = $2)) AND status IN ('Active','Partially Settled') AND balance_amount > 0 ORDER BY advance_date ASC FOR UPDATE`,
              [pe.employee_profile_id, pe.user_id || ""]
            )
          ).rows;
          for (const adv of advRows) {
            if (rem <= 0) break;
            const take = roundMoney(Math.min(rem, Number(adv.balance_amount || 0)));
            if (take <= 0) continue;
            const nextAdj = roundMoney(Number(adv.adjusted_amount || 0) + take);
            const nextBal = roundMoney(Math.max(0, Number(adv.balance_amount || 0) - take));
            await client.query(
              `UPDATE employee_advances SET adjusted_amount = $1, balance_amount = $2, status = CASE WHEN $2 <= 0.01 THEN 'Settled' ELSE 'Partially Settled' END, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
              [nextAdj, nextBal, adv.id]
            );
            await client.query(
              `INSERT INTO employee_advance_settlements (id, advance_id, settlement_date, fy_code, settlement_type, amount, reference_no, notes, created_by)
               VALUES ($1,$2,$3,$4,'Expense Adjustment',$5,$6,$7,$8)`,
              [`eas_pay_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`, adv.id, paymentDate, fyCode, take, paymentRef, `Payroll deduction ${run.run_no}`, auth.user.email]
            );
            rem = roundMoney(rem - take);
          }
        }
      }

      // Ensure Salaries & Wages CoA ledger exists before posting balanced journal voucher
      await client.query(
        `INSERT INTO chart_of_accounts (id, workspace_id, company_id, code, name, account_type, is_system, is_active)
         VALUES ('coa_5410', 'ws_aven_default', 'primary', '5410', 'Salaries & Wages', 'Expense', true, true)
         ON CONFLICT (id) DO NOTHING`
      );

      const bankCoa = await resolveAccountCoaId(client, paidAccountId);
      const totalGross = roundMoney(run.total_gross);
      const totalNet = roundMoney(run.total_net);
      const totalOtherStatDed = roundMoney(Math.max(0, totalGross - totalNet - totalAdvAdj));

      const voucherLines: Array<{ accountId: string; debit?: number; credit?: number; lineNarration?: string }> = [
        { accountId: "coa_5410", debit: totalGross, lineNarration: `Salary Expense ${run.pay_month} (${run.run_no})` },
      ];
      if (totalNet > 0) voucherLines.push({ accountId: bankCoa, credit: totalNet, lineNarration: `Net Salary Paid Ref ${paymentRef}` });
      if (totalAdvAdj > 0) voucherLines.push({ accountId: "coa_1160", credit: totalAdvAdj, lineNarration: `Advance recovery in ${run.run_no}` });
      if (totalOtherStatDed > 0) voucherLines.push({ accountId: "coa_2300", credit: totalOtherStatDed, lineNarration: `Statutory/other payroll deductions (${run.run_no})` });

      const vRes = await postBalancedVoucher(client, {
        companyId: run.company_id || "primary",
        entryDate: paymentDate,
        fyCode,
        voucherType: "Payment",
        voucherPrefix: "PAY",
        referenceType: "payroll_run",
        referenceId: run.id,
        narration: `Payroll payout ${run.run_no} (${run.pay_month}) Ref ${paymentRef}`,
        createdBy: auth.user.email,
        lines: voucherLines,
      });

      const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
      await client.query(
        `INSERT INTO finance_transactions (
           id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount, account_id, payment_mode, reference_no, source_type, source_record_id, created_by
         ) VALUES ($1,$2,$3,$4,'Expense','Payroll & Salaries','Employees',$5,$6,$7,'Bank Transfer',$8,'payroll_run',$9,$10)
         ON CONFLICT (id) DO NOTHING`,
        [
          `ftx_pay_${run.id}`,
          `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
          paymentDate,
          fyCode,
          `Salary payout ${run.run_no} (${run.pay_month})`,
          totalNet,
          paidAccountId,
          paymentRef,
          run.id,
          auth.user.email,
        ]
      );

      await client.query(
        `UPDATE payroll_runs SET status = 'Paid', payment_ref = $1, paid_account_id = $2, paid_at = CURRENT_TIMESTAMP, journal_id = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
        [paymentRef, paidAccountId, vRes.journalId || null, run.id]
      );
      await client.query(
        `UPDATE payroll_entries SET payment_status = 'Paid', payment_ref = $1, paid_at = CURRENT_TIMESTAMP WHERE payroll_run_id = $2`,
        [paymentRef, run.id]
      );

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: "PAYROLL_RUN_PAID",
        module: "payroll",
        recordRef: run.run_no,
        afterData: { runId: run.id, paymentRef, totalNet, journalId: vRes.journalId || null },
      });

      return { status: 200 as const, body: { success: true, runNo: run.run_no, totalNet, paymentRef, journalId: vRes.journalId || null } };
    });

    return NextResponse.json(result.body, { status: result.status });
  }

  if (action === "reverse_run") {
    if (!canApprove) return NextResponse.json({ error: "Forbidden: hr.payroll_approve required to reverse payroll." }, { status: 403 });
    const runId = String(body.runId || "").trim();
    const reason = String(body.reason || "Payroll correction / reversal").trim().slice(0, 300);
    const revDate = String(body.reversalDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!runId) return NextResponse.json({ error: "runId is required." }, { status: 400 });

    const revRes = await withTransaction(async (client) => {
      const rRes = await client.query(`SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const run = rRes.rows[0];
      if (!run) return { status: 404 as const, body: { error: "Payroll run not found." } };
      if (run.status === "Reversed" || run.status === "Cancelled") {
        return { status: 409 as const, body: { error: `Payroll run ${run.run_no} is already ${run.status}.` } };
      }
      const fyCode = getFYFromDate(revDate);
      try {
        await assertPeriodOpen(client, fyCode, revDate);
      } catch (e: any) {
        return { status: 423 as const, body: { error: e.message } };
      }

      let reversalJournalId: string | null = null;
      if (run.status === "Paid") {
        const settleRows = (
          await client.query(
            `SELECT * FROM employee_advance_settlements
             WHERE settlement_type = 'Expense Adjustment' AND notes = $1`,
            [`Payroll deduction ${run.run_no}`]
          )
        ).rows;

        let totalAdvReversed = 0;
        for (const sRow of settleRows) {
          const take = roundMoney(sRow.amount);
          if (take <= 0) continue;
          totalAdvReversed = roundMoney(totalAdvReversed + take);
          await client.query(
            `UPDATE employee_advances
             SET adjusted_amount = GREATEST(0, adjusted_amount - $1),
                 balance_amount = LEAST(amount, balance_amount + $1),
                 status = CASE WHEN balance_amount + $1 >= amount - 0.01 THEN 'Active' ELSE 'Partially Settled' END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [take, sRow.advance_id]
          );
          await client.query(
            `INSERT INTO employee_advance_settlements (id, advance_id, settlement_date, fy_code, settlement_type, amount, reference_no, notes, created_by)
             VALUES ($1,$2,$3,$4,'Reversal',$5,$6,$7,$8)`,
            [
              `eas_rev_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
              sRow.advance_id,
              revDate,
              fyCode,
              -take,
              run.payment_ref || run.run_no,
              `Reversal of ${run.run_no}: ${reason}`,
              auth.user.email,
            ]
          );
        }

        const bankCoa = await resolveAccountCoaId(client, run.paid_account_id || "acc_bank_main");
        const totalGross = roundMoney(run.total_gross);
        const totalNet = roundMoney(run.total_net);
        const totalOtherStatDed = roundMoney(Math.max(0, totalGross - totalNet - totalAdvReversed));

        const revLines: Array<{ accountId: string; debit?: number; credit?: number; lineNarration?: string }> = [];
        if (totalNet > 0) revLines.push({ accountId: bankCoa, debit: totalNet, lineNarration: `Reverse Net Salary ${run.run_no}` });
        if (totalAdvReversed > 0) revLines.push({ accountId: "coa_1160", debit: totalAdvReversed, lineNarration: `Reverse advance recovery ${run.run_no}` });
        if (totalOtherStatDed > 0) revLines.push({ accountId: "coa_2300", debit: totalOtherStatDed, lineNarration: `Reverse statutory deductions ${run.run_no}` });
        if (totalGross > 0) revLines.push({ accountId: "coa_5410", credit: totalGross, lineNarration: `Reverse Salary Expense ${run.run_no}` });

        if (revLines.length >= 2) {
          const vRev = await postBalancedVoucher(client, {
            companyId: run.company_id || "primary",
            entryDate: revDate,
            fyCode,
            voucherType: "Journal",
            voucherPrefix: "PREV",
            referenceType: "payroll_reversal",
            referenceId: run.id,
            narration: `Reversal of payroll ${run.run_no} (${run.pay_month}): ${reason}`,
            createdBy: auth.user.email,
            lines: revLines,
          });
          reversalJournalId = vRev.journalId || null;
        }

        if (totalNet > 0) {
          const txSeq = await client.query(`SELECT nextval('finance_tx_seq')::bigint AS n`, []);
          await client.query(
            `INSERT INTO finance_transactions (
               id, tx_no, tx_date, fy_code, tx_type, category, party, description, amount, account_id, payment_mode, reference_no, source_type, source_record_id, created_by
             ) VALUES ($1,$2,$3,$4,'Expense','Payroll Reversal','Employees',$5,$6,$7,'Reversal',$8,'payroll_reversal',$9,$10)
             ON CONFLICT (id) DO NOTHING`,
            [
              `ftx_prev_${run.id}`,
              `TX-${fyCode}-${String(txSeq.rows[0]?.n || Date.now()).padStart(6, "0")}`,
              revDate,
              fyCode,
              `Reversal of ${run.run_no}: ${reason}`,
              -totalNet,
              run.paid_account_id || "acc_bank_main",
              run.payment_ref || run.run_no,
              run.id,
              auth.user.email,
            ]
          );
        }
      }

      await client.query(
        `UPDATE payroll_runs SET status = 'Reversed', notes = COALESCE(notes,'') || ' [Reversed: ' || $1::text || ']', updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [reason, run.id]
      );
      await client.query(
        `UPDATE payroll_entries SET payment_status = 'Cancelled' WHERE payroll_run_id = $1`,
        [run.id]
      );

      await logFinancialAudit(client, {
        userId: auth.user.userId,
        actorName: auth.user.name,
        action: "PAYROLL_RUN_REVERSED",
        module: "payroll",
        recordRef: run.run_no,
        afterData: { runId: run.id, reason, reversalJournalId },
      });

      return { status: 200 as const, body: { success: true, runNo: run.run_no, reversalJournalId } };
    });

    return NextResponse.json(revRes.body, { status: revRes.status });
  }

  return NextResponse.json({ error: "Unsupported payroll action." }, { status: 400 });
}
