import crypto from "crypto";
import { query } from "./db";
import { ensureEnterpriseConnectivitySchema } from "./db-connectivity";
import { ensureUnifiedPlanningCalendarSchema } from "./db-planning-calendar";
import { allocateEntityNumber, linkErpRecords, recordEntityTimeline } from "./erp-core";
import { redactOrderConfidentialFields, type ConfidentialFieldPolicy } from "./permissions";
import { triggerDomainAutomationEvent } from "./task-automation";

export interface WorkflowStageTemplate {
  stageKey: string;
  stageLabel: string;
  department: string;
  required: boolean;
}

export const WORKFLOW_TEMPLATES: Record<string, WorkflowStageTemplate[]> = {
  "Standard Supply": [
    { stageKey: "order_confirmed", stageLabel: "Order Confirmed", department: "Sales", required: true },
    { stageKey: "stock_procurement", stageLabel: "Stock Allocation / Purchase", department: "Store", required: true },
    { stageKey: "dispatch", stageLabel: "Dispatch & Challan", department: "Store", required: true },
    { stageKey: "invoicing_payment", stageLabel: "Tax Invoice & Settlement", department: "Accounts", required: true },
  ],
  "Custom Manufacturing": [
    { stageKey: "order_confirmed", stageLabel: "Order Confirmed", department: "Sales", required: true },
    { stageKey: "site_survey", stageLabel: "Site Survey & Client Inputs", department: "Engineering", required: false },
    { stageKey: "engineering_drawing", stageLabel: "Engineering & Approved Drawing", department: "Engineering", required: true },
    { stageKey: "procurement_stock", stageLabel: "BOM, Procurement & Material Receipt", department: "Purchase", required: true },
    { stageKey: "production", stageLabel: "Fabrication / Panel Production", department: "Production", required: true },
    { stageKey: "quality_check", stageLabel: "Factory Quality Inspection", department: "Quality", required: true },
    { stageKey: "dispatch", stageLabel: "Dispatch & Delivery Challan", department: "Store", required: true },
    { stageKey: "installation", stageLabel: "Installation & Commissioning", department: "Service", required: false },
    { stageKey: "handover_warranty", stageLabel: "Handover & Warranty Activation", department: "Service", required: false },
  ],
  "Project / Turnkey": [
    { stageKey: "order_confirmed", stageLabel: "Project & Order Kickoff", department: "Sales", required: true },
    { stageKey: "site_survey", stageLabel: "Site Readiness & Survey", department: "Engineering", required: true },
    { stageKey: "engineering_drawing", stageLabel: "Design, GA & Drawing Approval", department: "Engineering", required: true },
    { stageKey: "procurement_stock", stageLabel: "Material Procurement & GRN", department: "Purchase", required: true },
    { stageKey: "production", stageLabel: "Fabrication & Sub-Assembly", department: "Production", required: true },
    { stageKey: "quality_check", stageLabel: "Pre-Dispatch QC Clearance", department: "Quality", required: true },
    { stageKey: "dispatch", stageLabel: "Site Dispatch & Challan", department: "Store", required: true },
    { stageKey: "installation", stageLabel: "Site Erection & Commissioning", department: "Projects", required: true },
    { stageKey: "handover_warranty", stageLabel: "Customer Sign-Off & Warranty", department: "Service", required: true },
  ],
  "Direct Import + Supply": [
    { stageKey: "order_confirmed", stageLabel: "Order & Import Requirement Confirmed", department: "Sales", required: true },
    { stageKey: "import_shipment", stageLabel: "Overseas PO, Shipment & Customs", department: "Purchase", required: true },
    { stageKey: "landed_grn", stageLabel: "Landed Costing & Store GRN", department: "Store", required: true },
    { stageKey: "dispatch", stageLabel: "Customer Dispatch & Challan", department: "Store", required: true },
    { stageKey: "invoicing_payment", stageLabel: "Final Billing & Settlement", department: "Accounts", required: true },
  ],
  "Service / AMC": [
    { stageKey: "order_confirmed", stageLabel: "Service / AMC Order Logged", department: "Service", required: true },
    { stageKey: "technician_visit", stageLabel: "Technician Visit & Diagnosis", department: "Service", required: true },
    { stageKey: "spares_execution", stageLabel: "Spares & Work Execution", department: "Service", required: false },
    { stageKey: "handover_warranty", stageLabel: "Customer Sign-Off & Closure", department: "Service", required: true },
  ],
  Custom: [
    { stageKey: "order_confirmed", stageLabel: "Order Confirmed", department: "Sales", required: true },
    { stageKey: "execution", stageLabel: "Execution in Progress", department: "Operations", required: true },
    { stageKey: "dispatch", stageLabel: "Delivery / Completion", department: "Store", required: true },
  ],
};

function toIsoDateOnly(v: any): string {
  if (!v) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

export function normalizeWorkflowType(raw?: string | null): string {
  const v = String(raw || "").trim().toLowerCase();
  if (!v || v === "unclassified" || v === "none") return "Unclassified";
  if (v.includes("standard") || v.includes("trading") || v === "supply") return "Standard Supply";
  if (v.includes("turnkey") || v.includes("project")) return "Project / Turnkey";
  if (v.includes("import")) return "Direct Import + Supply";
  if (v.includes("service") || v.includes("amc") || v.includes("repair")) return "Service / AMC";
  if (v === "custom") return "Custom";
  return "Custom Manufacturing";
}

export async function ensureOrderWorkflowStages(
  orderId: string,
  workflowTypeRaw?: string | null,
  companyId = "primary",
  projectId: string | null = null
): Promise<any[]> {
  await ensureEnterpriseConnectivitySchema();
  await ensureUnifiedPlanningCalendarSchema();
  const wf = normalizeWorkflowType(workflowTypeRaw);
  if (wf === "Unclassified") {
    const existing = await query(
      `SELECT * FROM erp_order_stage_logs WHERE finance_order_id = $1 ORDER BY stage_order ASC, created_at ASC`,
      [orderId]
    ).catch(() => null);
    return existing?.rows || [];
  }
  const template = WORKFLOW_TEMPLATES[wf] || WORKFLOW_TEMPLATES["Custom Manufacturing"];
  for (let i = 0; i < template.length; i++) {
    const st = template[i];
    const id = `ost_${Date.now()}_${i}_${crypto.randomBytes(3).toString("hex")}`;
    await query(
      `INSERT INTO erp_order_stage_logs (
         id, company_id, finance_order_id, project_id, stage_key, stage_label,
         stage_order, status, assigned_department
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (finance_order_id, stage_key) DO NOTHING`,
      [
        id,
        companyId || "primary",
        orderId,
        projectId,
        st.stageKey,
        st.stageLabel,
        i + 1,
        i === 0 ? "Completed" : "Pending",
        st.department,
      ]
    ).catch(() => {});
  }
  const rows = await query(
    `SELECT * FROM erp_order_stage_logs WHERE finance_order_id = $1 ORDER BY stage_order ASC, created_at ASC`,
    [orderId]
  ).catch(() => null);
  return rows?.rows || [];
}

export async function linkOrderToProject(params: {
  orderId: string;
  projectId?: string | null;
  quotationId?: string | null;
  workflowType?: string | null;
  actorUserId: string;
  actorName: string;
  autoCreateIfMissing?: boolean;
}): Promise<{ project: any | null; created: boolean }> {
  await ensureEnterpriseConnectivitySchema();
  await ensureUnifiedPlanningCalendarSchema();
  const ordRes = await query(`SELECT * FROM finance_orders WHERE id = $1 LIMIT 1`, [params.orderId]).catch(() => null);
  const order = ordRes?.rows?.[0];
  if (!order) return { project: null, created: false };

  const parsedWf = normalizeWorkflowType(params.workflowType || order.workflow_type);
  const wf = parsedWf === "Unclassified" ? "Custom Manufacturing" : parsedWf;
  let targetProjectId = String(params.projectId || order.project_id || "").trim();

  if (!targetProjectId) {
    const byOrder = await query(`SELECT * FROM erp_projects WHERE finance_order_id = $1 LIMIT 1`, [order.id]).catch(() => null);
    if (byOrder?.rows?.[0]) targetProjectId = String(byOrder.rows[0].id);
  }

  let created = false;
  let projectRow: any = null;

  if (targetProjectId) {
    const pRes = await query(`SELECT * FROM erp_projects WHERE id = $1 LIMIT 1`, [targetProjectId]).catch(() => null);
    projectRow = pRes?.rows?.[0] || null;
  }

  if (!projectRow && params.autoCreateIfMissing) {
    const companyId = String(order.issuing_company_id || order.company_id || "primary");
    const alloc = await allocateEntityNumber(null, { companyId, entityType: "project", prefix: "PRJ" });
    const newId = `prj_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const ins = await query(
      `INSERT INTO erp_projects (
         id, company_id, project_no, title, client_id, client_name, quotation_id, quotation_no,
         finance_order_id, status, project_manager_email, target_date, budget_amount,
         workflow_type, assigned_user_ids, created_by, next_action
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Planning',$10,$11,$12,$13,'[]'::jsonb,$14,$15)
       RETURNING *`,
      [
        newId,
        companyId,
        alloc.number,
        String(order.project_name || order.client_name || alloc.number).slice(0, 200),
        order.client_id || null,
        order.client_name || "",
        params.quotationId || order.quotation_id || null,
        order.quotation_no || "",
        order.id,
        "",
        String(order.payment_due_date || order.completion_date || "").slice(0, 10),
        Number(order.basic_value || order.total_order_value || 0),
        wf,
        params.actorName,
        wf === "Standard Supply" ? "Allocate Stock / Dispatch" : "Site Survey & Engineering Kickoff",
      ]
    ).catch((e) => {
      console.error("linkOrderToProject insert failed:", e?.message || e);
      return null;
    });
    projectRow = ins?.rows?.[0] || null;
    if (projectRow) {
      created = true;
      targetProjectId = String(projectRow.id);
    }
  } else if (projectRow) {
    await query(
      `UPDATE erp_projects
       SET finance_order_id = COALESCE(finance_order_id, $1),
           quotation_id = COALESCE(quotation_id, $2),
           quotation_no = COALESCE(NULLIF(quotation_no,''), $3),
           workflow_type = COALESCE(NULLIF(workflow_type,''), $4),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $5`,
      [order.id, params.quotationId || order.quotation_id || null, order.quotation_no || "", wf, projectRow.id]
    ).catch(() => {});
  }

  if (targetProjectId) {
    await query(
      `UPDATE finance_orders
       SET project_id = COALESCE(project_id, $1),
           quotation_id = COALESCE(quotation_id, $2),
           workflow_type = COALESCE(NULLIF(workflow_type,''), $3)
       WHERE id = $4`,
      [targetProjectId, params.quotationId || order.quotation_id || null, wf, order.id]
    ).catch(() => {});

    await linkErpRecords({
      companyId: order.issuing_company_id || "primary",
      sourceType: "order",
      sourceId: order.id,
      sourceRef: order.order_no,
      targetType: "project",
      targetId: targetProjectId,
      targetRef: projectRow?.project_no || "",
      relationshipType: "order_execution_project",
      actorUserId: params.actorUserId,
      actorName: params.actorName,
    });
  }

  await ensureOrderWorkflowStages(order.id, wf, order.issuing_company_id || "primary", targetProjectId || null);

  if (created && projectRow) {
    await triggerDomainAutomationEvent({
      event: "order.confirmed",
      companyId: order.issuing_company_id || "primary",
      entityType: "order",
      entityId: order.id,
      entityRef: order.order_no,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      workflowType: wf,
    }).catch(() => {});
  }

  return { project: projectRow, created };
}

export async function buildSmartOrderTracking(
  orderId: string,
  options?: { confidentialPolicy?: ConfidentialFieldPolicy | null }
): Promise<any | null> {
  await ensureEnterpriseConnectivitySchema();
  const ordRes = await query(`SELECT * FROM finance_orders WHERE id = $1 LIMIT 1`, [orderId]).catch(() => null);
  const rawOrder = ordRes?.rows?.[0];
  if (!rawOrder) return null;

  const itemsRes = await query(
    `SELECT * FROM finance_order_items WHERE order_id = $1 ORDER BY sort_order ASC, id ASC`,
    [orderId]
  ).catch(() => ({ rows: [] }));
  const orderWithItems = redactOrderConfidentialFields(
    { ...rawOrder, items: itemsRes?.rows || [] },
    options?.confidentialPolicy
  );

  const wf = normalizeWorkflowType(rawOrder.workflow_type);
  const projId = rawOrder.project_id ? String(rawOrder.project_id) : null;
  const orderNo = String(rawOrder.order_no || "");
  const quoteNo = String(rawOrder.quotation_no || "");

  const [
    quoteRes,
    projRes,
    drawingsRes,
    bomsRes,
    posRes,
    supInvRes,
    importsRes,
    resvRes,
    woRes,
    qcRes,
    challanRes,
    handoverRes,
    equipRes,
    ticketRes,
    tiRes,
    payRes,
    tasksRes,
    stagesRes,
    varsRes,
    timelineRes,
  ] = await Promise.all([
    rawOrder.quotation_id || quoteNo
      ? query(`SELECT id, quotation_no, client_name, total_amount, approval_status, revision, updated_at FROM quotes WHERE id = $1 OR quotation_no = $2 LIMIT 1`, [rawOrder.quotation_id || "", quoteNo]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    projId
      ? query(`SELECT * FROM erp_projects WHERE id = $1 LIMIT 1`, [projId]).catch(() => ({ rows: [] }))
      : query(`SELECT * FROM erp_projects WHERE finance_order_id = $1 LIMIT 1`, [orderId]).catch(() => ({ rows: [] })),
    projId
      ? query(`SELECT id, drawing_no, title, current_revision, approval_status, locked_for_production, updated_at FROM project_drawings WHERE project_id = $1 ORDER BY updated_at DESC`, [projId]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    projId
      ? query(`SELECT id, bom_code, finished_item_name, is_active, created_at FROM erp_boms WHERE project_id = $1 ORDER BY created_at DESC`, [projId]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT id, po_number, vendor_name, total AS total_amount, approval_status, status, po_date FROM purchase_orders
       WHERE finance_order_id = $1 OR ($2 <> '' AND project_id = $2)
       ORDER BY created_at DESC LIMIT 30`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, invoice_no, vendor_name, total_amount, payment_status, invoice_date FROM supplier_invoices
       WHERE po_id IN (SELECT id FROM purchase_orders WHERE finance_order_id = $1 OR ($2 <> '' AND project_id = $2))
       ORDER BY created_at DESC LIMIT 30`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT s.id, s.shipment_no, s.vendor_name, s.customs_status AS status, s.expected_arrival_date,
              s.material_receipt_status,
              EXISTS(SELECT 1 FROM import_landed_costs ilc WHERE ilc.shipment_id = s.id AND ilc.posted_at IS NOT NULL) AS landed_cost_posted
       FROM import_shipments s
       WHERE s.finance_order_id = $1
          OR EXISTS (SELECT 1 FROM import_landed_costs ilc WHERE ilc.shipment_id = s.id AND ilc.finance_order_id = $1)
       ORDER BY s.created_at DESC LIMIT 20`,
      [orderId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT sr.*, im.sku AS item_code, im.name AS item_name FROM stock_reservations sr LEFT JOIN items_master im ON im.id = sr.item_id
       WHERE sr.finance_order_id = $1 OR ($2 <> '' AND sr.project_id = $2) ORDER BY sr.created_at DESC`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, wo_number, item_name, status, planned_qty, completed_qty, target_date, delay_reason, updated_at
       FROM production_work_orders WHERE ($1 <> '' AND project_id = $1) ORDER BY created_at DESC LIMIT 30`,
      [projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, inspection_no, entity_type, entity_ref, result, inspected_at, ncr_notes FROM quality_inspections
       WHERE ($1 <> '' AND project_id = $1) OR finance_order_id = $2 OR entity_id = $2 ORDER BY inspected_at DESC LIMIT 30`,
      [projId || "", orderId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, challan_no, challan_date, status, transporter, vehicle_no FROM dispatch_challans
       WHERE finance_order_id = $1 OR ($2 <> '' AND project_id = $2) ORDER BY created_at DESC LIMIT 20`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, handover_no, status, commissioning_date, site_address FROM installation_handovers
       WHERE finance_order_id = $1 OR ($2 <> '' AND project_id = $2) ORDER BY created_at DESC LIMIT 10`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, serial_no, equipment_name, status AS warranty_status, warranty_start, warranty_end FROM installed_equipment
       WHERE finance_order_id = $1 OR ($2 <> '' AND project_id = $2) ORDER BY created_at DESC LIMIT 20`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, ticket_no, subject, status, priority, is_warranty_covered FROM service_tickets
       WHERE finance_order_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [orderId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT id, invoice_no, invoice_date, total_amount, status FROM customer_invoices
       WHERE order_id = $1 OR ($2 <> '' AND quotation_no = $2) ORDER BY created_at DESC LIMIT 20`,
      [orderId, quoteNo]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT COALESCE(SUM(
         CASE WHEN status = 'Posted' AND (reversal_of_id IS NULL OR reversal_of_id = '') AND amount > 0 THEN amount
              WHEN status = 'Posted' AND amount < 0 AND (reversal_of_id IS NOT NULL AND reversal_of_id <> '') THEN amount
              ELSE 0 END
       ), 0) AS received
       FROM finance_customer_payments WHERE order_id = $1`,
      [orderId]
    ).catch(() => ({ rows: [{ received: 0 }] })),
    query(
      `SELECT id, task_no, title, status, priority, department, assigned_to_name, due_at, completed_at
       FROM erp_tasks WHERE (entity_type = 'order' AND entity_id = $1) OR ($2 <> '' AND entity_type = 'project' AND entity_id = $2)
       ORDER BY created_at DESC LIMIT 50`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
    ensureOrderWorkflowStages(orderId, wf, rawOrder.issuing_company_id || "primary", projId),
    query(
      `SELECT * FROM order_scope_variations WHERE finance_order_id = $1 ORDER BY created_at DESC`,
      [orderId]
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT * FROM erp_activity_timeline
       WHERE (entity_type = 'order' AND entity_id = $1) OR ($2 <> '' AND entity_type = 'project' AND entity_id = $2)
       ORDER BY created_at DESC LIMIT 60`,
      [orderId, projId || ""]
    ).catch(() => ({ rows: [] })),
  ]);

  const project = projRes.rows[0] || null;
  const drawings = drawingsRes.rows || [];
  const pos = posRes.rows || [];
  const supBills = supInvRes.rows || [];
  const imports = importsRes.rows || [];
  const reservations = resvRes.rows || [];
  const wos = woRes.rows || [];
  const qcs = qcRes.rows || [];
  const challans = challanRes.rows || [];
  const handovers = handoverRes.rows || [];
  const equipment = equipRes.rows || [];
  const tickets = ticketRes.rows || [];
  const taxInvoices = tiRes.rows || [];
  const tasks = tasksRes.rows || [];

  const totalOrderVal = Number(rawOrder.total_order_value || 0);
  const totalReceived = Math.max(0, Number(payRes.rows[0]?.received || 0));

  // 1. Payment Status
  const paymentStatus =
    totalOrderVal <= 0
      ? "Not Applicable"
      : totalReceived >= totalOrderVal - 0.5
        ? "Paid"
        : totalReceived > 0
          ? taxInvoices.some((t: any) => t.status !== "Cancelled")
            ? "Partially Paid"
            : "Advance Received"
          : "Unpaid";

  // 2. Approval Status
  const pendingPoApprovals = pos.filter((p: any) => p.approval_status === "Pending Approval").length;
  const pendingDrawingApprovals = drawings.filter((d: any) => d.approval_status === "Pending Approval").length;
  const pendingVariations = (varsRes.rows || []).filter((v: any) => v.internal_status === "Pending Approval").length;
  const approvalStatus =
    pendingPoApprovals + pendingDrawingApprovals + pendingVariations > 0
      ? `${pendingPoApprovals + pendingDrawingApprovals + pendingVariations} Pending Approval`
      : rawOrder.order_status === "Cancelled"
        ? "Cancelled"
        : "Approved";

  // 3. Engineering Status
  const needsEng = wf === "Custom Manufacturing" || wf === "Project / Turnkey";
  const approvedLockedDrawings = drawings.filter((d: any) => d.approval_status === "Approved" && d.locked_for_production);
  const engineeringStatus = !needsEng
    ? "Not Required"
    : approvedLockedDrawings.length > 0 && approvedLockedDrawings.length === drawings.length
      ? "Approved & Locked"
      : drawings.length > 0
        ? "In Progress"
        : "Pending";

  // 4. Procurement Status
  const procurementStatus =
    supBills.length > 0 || imports.some((i: any) => i.landed_cost_posted)
      ? "Materials Received"
      : pos.some((p: any) => p.approval_status === "Approved") || imports.length > 0
        ? "PO / Import Issued"
        : reservations.some((r: any) => String(r.status || "") === "Shortage")
          ? "Material Shortage / PR Needed"
          : reservations.length > 0
            ? "Stock Reserved"
            : wf === "Service / AMC"
              ? "Not Required"
              : wf === "Unclassified"
                ? "Historical / Unclassified"
                : "Pending";

  // 5. Production Status
  const needsProd = wf === "Custom Manufacturing" || wf === "Project / Turnkey";
  const allWoDone = wos.length > 0 && wos.every((w: any) => w.status === "Completed");
  const qcPassed = qcs.some((q: any) => q.result === "Pass" || q.result === "Passed");
  const productionStatus = !needsProd
    ? "Not Required"
    : qcPassed && allWoDone
      ? "Completed & QC Passed"
      : allWoDone
        ? "Production Complete · QC Pending"
        : wos.length > 0
          ? "In Progress"
          : "Pending";

  // 6. Dispatch Status (never infer delivery from financial closure alone)
  const dispatchedChallans = challans.filter((c: any) => c.status === "Dispatched" || c.status === "Delivered");
  const hasOperationalDeliveryEvidence =
    challans.some((c: any) => c.status === "Delivered") ||
    handovers.some((h: any) => h.status === "Completed" || h.status === "Commissioned") ||
    String(rawOrder.order_status || "").trim().toLowerCase() === "delivered";
  const dispatchStatus =
    rawOrder.delivery_status === "Delivered" || challans.some((c: any) => c.status === "Delivered")
      ? "Delivered"
      : rawOrder.delivery_status === "Legacy / Delivered" && (!rawOrder.is_historical || hasOperationalDeliveryEvidence)
        ? "Legacy / Delivered"
        : dispatchedChallans.length > 0 || rawOrder.delivery_status === "Dispatched"
          ? "Dispatched"
          : challans.length > 0
            ? "Challan Prepared"
            : wf === "Unclassified" || rawOrder.is_historical
              ? "Not Tracked"
              : "Pending";

  // 7. Installation Status
  const needsInst = wf === "Project / Turnkey" || (rawOrder.installation_status && rawOrder.installation_status !== "Not Required");
  const completedHandover = handovers.find((h: any) => h.status === "Completed" || h.status === "Commissioned");
  const installationStatus = !needsInst && handovers.length === 0
    ? "Not Required"
    : completedHandover || rawOrder.installation_status === "Commissioned"
      ? "Commissioned & Handed Over"
      : handovers.length > 0
        ? handovers[0].status || "Scheduled"
        : "Pending";

  // Compute progress % from stage logs
  const stages = stagesRes || [];
  const doneStages = stages.filter((s: any) => s.status === "Completed" || s.status === "Skipped").length;
  const progressPercent = stages.length > 0 ? Math.round((doneStages / stages.length) * 100) : 0;

  // Compute delay alert
  const todayIso = new Date().toISOString().slice(0, 10);
  const targetDate = toIsoDateOnly(rawOrder.payment_due_date || rawOrder.completion_date || project?.target_date);
  const isClosed =
    Boolean(rawOrder.is_historical) ||
    wf === "Unclassified" ||
    dispatchStatus === "Delivered" ||
    dispatchStatus === "Legacy / Delivered" ||
    rawOrder.execution_status === "Completed" ||
    rawOrder.order_status === "Completed" ||
    rawOrder.order_status === "Delivered" ||
    rawOrder.order_status === "Financially Closed" ||
    rawOrder.order_status === "Cancelled";
  let daysOverdue = 0;
  if (!isClosed && targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate) && targetDate < todayIso) {
    daysOverdue = Math.round((new Date(todayIso).getTime() - new Date(targetDate).getTime()) / 86400000);
  }
  const activeStage = stages.find((s: any) => s.status === "In Progress") || stages.find((s: any) => s.status === "Pending");
  const nextAction =
    String(project?.next_action || "").trim() ||
    (activeStage ? `Complete stage: ${activeStage.stage_label} (${activeStage.assigned_department || "Team"})` : "Verify closure & final collection");

  // Filter confidential cost_impact from variations if needed
  const variations = (varsRes.rows || []).map((v: any) => {
    if (options?.confidentialPolicy?.hide_manufacturing_cost || options?.confidentialPolicy?.hide_profit_margins) {
      const { cost_impact, ...safeVar } = v;
      return safeVar;
    }
    return v;
  });

  return {
    order: orderWithItems,
    workflowType: wf,
    quotation: quoteRes.rows[0] || null,
    project,
    statuses: {
      paymentStatus,
      approvalStatus,
      engineeringStatus,
      procurementStatus,
      productionStatus,
      dispatchStatus,
      installationStatus,
      warrantyStatus:
        equipment.length > 0
          ? equipment[0].warranty_status || "Not Started"
          : rawOrder.warranty_status && rawOrder.warranty_status !== "Active"
            ? rawOrder.warranty_status
            : equipment.length === 0 && !rawOrder.is_historical
              ? rawOrder.warranty_status || "Not Started"
              : "Not Tracked",
    },
    financialSummary: {
      totalOrderValue: totalOrderVal,
      totalReceived,
      outstandingBalance: Math.max(0, totalOrderVal - totalReceived),
      invoicedAmount: taxInvoices.reduce((s: number, t: any) => s + (t.status !== "Cancelled" ? Number(t.total_amount || 0) : 0), 0),
    },
    progressPercent,
    delayAlert: {
      isDelayed: daysOverdue > 0,
      daysOverdue,
      targetDate: targetDate || null,
      delayReason: String(project?.delay_reason || activeStage?.delay_reason || ""),
    },
    nextAction,
    stages,
    connectedCounts: {
      drawings: drawings.length,
      boms: bomsRes.rows.length,
      purchaseOrders: pos.length,
      supplierBills: supBills.length,
      imports: imports.length,
      stockReservations: reservations.length,
      workOrders: wos.length,
      qcInspections: qcs.length,
      challans: challans.length,
      handovers: handovers.length,
      equipment: equipment.length,
      serviceTickets: tickets.length,
      taxInvoices: taxInvoices.length,
      tasksOpen: tasks.filter((t: any) => t.status !== "Completed" && t.status !== "Cancelled").length,
      variations: variations.length,
    },
    connected: {
      drawings,
      boms: bomsRes.rows || [],
      purchaseOrders: pos,
      supplierBills: supBills,
      imports,
      stockReservations: reservations,
      workOrders: wos,
      qcInspections: qcs,
      challans,
      handovers,
      equipment,
      serviceTickets: tickets,
      taxInvoices,
      tasks,
      variations,
    },
    timeline: timelineRes.rows || [],
  };
}
