import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isProduction } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import { nextPONumber } from "@/lib/vba-engine";
import { withTransaction } from "@/lib/db-integrity";
import {
  allocateCompanyDocumentNumber,
  companyProfilesTableExists,
  getCompanyProfileByIdServer,
  resolveDocumentIssuingSnapshot,
} from "@/lib/company-profiles-server";
import { formatCompanyNumberPrefixes } from "@/lib/company-profiles";

export const dynamic = "force-dynamic";

async function tableExists(): Promise<boolean> {
  try {
    const res = await query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'purchase_orders'`,
      []
    );
    return Boolean(res && res.rows.length > 0);
  } catch {
    return false;
  }
}

function hasMaterialPoChange(prev: any, next: any): boolean {
  if (!prev) return false;
  const normItems = (arr: any[]) =>
    JSON.stringify(
      (Array.isArray(arr) ? arr : []).map((it) => ({
        name: String(it?.name || it?.description || ""),
        qty: Number(it?.qty || 0),
        price: Number(it?.price ?? it?.rate ?? 0),
        amount: Number(it?.amount || 0),
      }))
    );
  return (
    String(prev.vendor_id || "") !== String(next.vendor_id || "") ||
    String(prev.vendor_name || "") !== String(next.vendor_name || "") ||
    String(prev.currency || "INR") !== String(next.currency || "INR") ||
    Number(prev.exchange_rate || 1) !== Number(next.exchange_rate || 1) ||
    Number(prev.subtotal || 0) !== Number(next.subtotal || 0) ||
    Number(prev.tax_amount || 0) !== Number(next.tax_amount || 0) ||
    Number(prev.total || 0) !== Number(next.total || 0) ||
    String(prev.payment_terms || "") !== String(next.payment_terms || "") ||
    String(prev.delivery_requirements || "") !== String(next.delivery_requirements || "") ||
    JSON.stringify(prev.gst_breakup || null) !== JSON.stringify(next.gst_breakup || null) ||
    String(prev.terms || "") !== String(next.terms || "") ||
    String(prev.instructions || "") !== String(next.instructions || "") ||
    normItems(prev.items) !== normItems(next.items)
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canonRole = normalizeRole(auth.user.role);
  const canViewAll =
    canonRole === "Admin" ||
    hasPermission(auth.user, "purchase_order.view_all") ||
    hasPermission(auth.user, "purchase_order.approve");
  const canViewOwn =
    hasPermission(auth.user, "purchase_order.view_own") ||
    hasPermission(auth.user, "purchase_order.create");
  if (!canViewAll && !canViewOwn) {
    return NextResponse.json({ error: "Forbidden: Missing Purchase Order view permission.", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    await initDb();
    const exists = await tableExists();
    if (!exists) {
      return NextResponse.json({
        items: [],
        nextPoNumber: nextPONumber([]),
        tableMissing: true,
      });
    }

    const res = await query(
      `SELECT data, po_number, updated_at, created_by
       FROM purchase_orders
       ORDER BY po_number DESC, updated_at DESC`,
      []
    );
    let rows = res?.rows || [];
    if (!canViewAll) {
      const me = auth.user.email.toLowerCase();
      rows = rows.filter(
        (r: any) =>
          String(r.created_by || r.data?.created_by || "").toLowerCase() === me
      );
    }
    const items = rows.map((r: any) => r.data);
    const companyIdParam = req.nextUrl.searchParams.get("companyId");
    let computedNextPo = nextPONumber((res?.rows || []).map((r: any) => r.data));
    if (companyIdParam && (await companyProfilesTableExists())) {
      const comp = await getCompanyProfileByIdServer(companyIdParam);
      if (comp) {
        const pref = formatCompanyNumberPrefixes(comp).poPrefix;
        let maxN = 0;
        for (const r of res?.rows || []) {
          const pn = String(r.po_number || r.data?.po_number || "");
          if (pn.startsWith(pref)) {
            const n = parseInt(pn.slice(pref.length), 10);
            if (!isNaN(n) && n > maxN) maxN = n;
          }
        }
        computedNextPo = `${pref}${String(maxN + 1).padStart(3, "0")}`;
      }
    }
    return NextResponse.json({
      items,
      nextPoNumber: computedNextPo,
      tableMissing: false,
    });
  } catch (err: any) {
    console.error("Failed to fetch purchase orders:", err);
    return NextResponse.json({ error: "Failed to fetch purchase orders." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "purchase_order.create" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const exists = await tableExists();
    if (!exists) {
      return NextResponse.json(
        {
          error: "Purchase Orders table (migration 006) is not yet applied on the database.",
          code: "PO_MIGRATION_PENDING",
        },
        { status: 503 }
      );
    }

    const body = await req.json();
    const hasCompanyProfiles = await companyProfilesTableExists();
    const existingRes = await query(`SELECT id, po_number, created_by, current_version, data FROM purchase_orders`, []);
    const existingRows = existingRes?.rows || [];

    const id = String(body.id || "").trim() || `po_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const existingRecord = existingRows.find((r: any) => r.id === id);
    const prevData = existingRecord?.data || null;
    if (existingRecord && body.expected_version !== undefined && body.expected_version !== null) {
      const serverVer = Number(existingRecord.current_version || prevData?.current_version || 1);
      if (Number(body.expected_version) !== serverVer) {
        return NextResponse.json(
          { error: `Purchase Order was updated elsewhere (expected v${body.expected_version}, current v${serverVer}).`, code: "VERSION_CONFLICT" },
          { status: 409 }
        );
      }
    }

    const canonRole = normalizeRole(auth.user.role);
    const isAdmin = canonRole === "Admin";

    let issuingCompanyId = body.issuing_company_id ?? prevData?.issuing_company_id ?? "primary";
    let brandingPresetId: string | null = body.branding_preset_id ?? prevData?.branding_preset_id ?? null;
    let companySnapshot = prevData?.company_snapshot ?? body.company_snapshot ?? null;
    let poNo = String(body.po_number || "").trim();

    if (hasCompanyProfiles) {
      const prevCompanyId = prevData?.issuing_company_id || "primary";
      const prevPresetId = String(prevData?.branding_preset_id || prevCompanyId);
      const switchingCompany = Boolean(
        existingRecord && body.issuing_company_id && body.issuing_company_id !== prevCompanyId
      );
      const switchingPreset = Boolean(
        existingRecord && body.branding_preset_id && body.branding_preset_id !== prevPresetId
      );
      if (
        (switchingCompany || switchingPreset) &&
        String(prevData?.approval_status || "") === "Approved" &&
        !body.confirm_company_switch
      ) {
        return NextResponse.json(
          {
            error: `Cannot switch Branding & Banking Preset on Approved Purchase Order "${prevData?.po_number || id}". Create a new PO instead.`,
            code: "APPROVED_PO_COMPANY_LOCKED",
          },
          { status: 409 }
        );
      }

      const resolved = await withTransaction(async (client) => {
        const snap = await resolveDocumentIssuingSnapshot({
          requestedCompanyId: body.issuing_company_id || prevCompanyId,
          brandingPresetId: body.branding_preset_id || prevData?.branding_preset_id || undefined,
          existingDoc: {
            issuing_company_id: prevCompanyId,
            branding_preset_id: prevPresetId,
            company_snapshot: prevData?.company_snapshot || null,
          },
          preserveExistingSnapshot:
            String(prevData?.approval_status || "") === "Approved" &&
            !switchingCompany &&
            !switchingPreset &&
            Boolean(prevData?.company_snapshot),
          userRole: auth.user.role,
          isAdmin,
          runner: client,
        });
        let allocNo = poNo;
        if (body.auto_number === true || !allocNo) {
          const alloc = await allocateCompanyDocumentNumber(client, {
            companyId: snap.issuing_company_id,
            docType: "po",
            dateStr: body.po_date,
          });
          allocNo = alloc.number;
        }
        return { snap, allocNo };
      });
      issuingCompanyId = resolved.snap.issuing_company_id;
      brandingPresetId = resolved.snap.branding_preset_id;
      companySnapshot = resolved.snap.company_snapshot;
      poNo = resolved.allocNo;
    } else if (!poNo) {
      poNo = nextPONumber(existingRows);
    }

    // Prevent duplicate PO numbers across different IDs
    const conflict = existingRows.find(
      (r: any) => r.po_number.toLowerCase() === poNo.toLowerCase() && r.id !== id
    );
    if (conflict && !body.allowOverwrite) {
      return NextResponse.json(
        {
          error: `Purchase Order number "${poNo}" already exists. Use Update on the existing PO or generate a new PO number.`,
          suggestedPoNumber: nextPONumber(existingRows),
        },
        { status: 409 }
      );
    }

    const submitForApproval = Boolean(body.submitForApproval);
    if (submitForApproval && !isAdmin && !hasPermission(auth.user, "purchase_order.submit")) {
      return NextResponse.json(
        { error: "Forbidden: Missing permission to submit Purchase Order for approval." },
        { status: 403 }
      );
    }

    if (
      !isAdmin &&
      existingRecord &&
      String(existingRecord.created_by || prevData?.created_by || "").toLowerCase() !== auth.user.email.toLowerCase()
    ) {
      return NextResponse.json(
        { error: "Forbidden: You can only edit Purchase Orders you created." },
        { status: 403 }
      );
    }

    const prevVersion = Number(prevData?.current_version || 1);
    const prevApprovalStatus = String(prevData?.approval_status || "Draft");
    const materialChanged = hasMaterialPoChange(prevData, body);

    const nowIso = new Date().toISOString();
    let currentVersion = prevVersion;
    let approvalStatus = prevApprovalStatus;
    let approvedBy = prevData?.approved_by || null;
    let approvedAt = prevData?.approved_at || null;
    let approvedVersion = Number(prevData?.approved_version || 0);
    let submittedBy = prevData?.submitted_by || null;
    let submittedAt = prevData?.submitted_at || null;

    // V3 Mandatory Admin PO Approval: EVERY created/modified PO (including Admin-created POs)
    // begins in Draft and must be explicitly submitted and approved by Admin before dispatch.
    if (prevApprovalStatus === "Approved" && materialChanged) {
      currentVersion = prevVersion + 1;
      approvalStatus = "Draft";
      approvedBy = null;
      approvedAt = null;
      approvedVersion = 0;
    } else if (!existingRecord) {
      approvalStatus = "Draft";
    }

    if (submitForApproval) {
      approvalStatus = "Pending Approval";
      submittedBy = auth.user.email;
      submittedAt = nowIso;
    }

    const { submitForApproval: _discardSubmitFlag, ...cleanBody } = body;
    const poRecord = {
      ...cleanBody,
      id,
      po_number: poNo,
      issuing_company_id: issuingCompanyId,
      ...(brandingPresetId ? { branding_preset_id: brandingPresetId } : {}),
      company_snapshot: companySnapshot,
      created_by: existingRecord?.created_by || prevData?.created_by || auth.user.email,
      approval_status: approvalStatus,
      submitted_by: submittedBy,
      submitted_at: submittedAt,
      approved_by: approvedBy,
      approved_at: approvedAt,
      approval_remarks: submitForApproval ? null : prevData?.approval_remarks || null,
      approved_version: approvedVersion,
      current_version: currentVersion,
      updated_at: nowIso,
    };
    delete (poRecord as any).auto_number;
    delete (poRecord as any).confirm_company_switch;

    await query(
      `INSERT INTO purchase_orders (
         id, po_number, po_date, vendor_id, vendor_name, linked_quotation_no, total, status, data,
         created_by, updated_by, approval_status, submitted_by, submitted_at, approved_by, approved_at, approved_version, current_version,
         issuing_company_id, company_snapshot,
         finance_order_id, po_category, vendor_gstin, payment_terms, delivery_requirements, gst_breakup,
         pr_id, rfq_id, project_id, attachment_url, attachment_name,
         po_type, currency, exchange_rate, incoterms, country_of_origin
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36)
       ON CONFLICT (id) DO UPDATE SET
         po_number = EXCLUDED.po_number,
         po_date = EXCLUDED.po_date,
         vendor_id = EXCLUDED.vendor_id,
         vendor_name = EXCLUDED.vendor_name,
         linked_quotation_no = EXCLUDED.linked_quotation_no,
         total = EXCLUDED.total,
         status = EXCLUDED.status,
         data = EXCLUDED.data,
         updated_by = EXCLUDED.updated_by,
         approval_status = EXCLUDED.approval_status,
         submitted_by = EXCLUDED.submitted_by,
         submitted_at = EXCLUDED.submitted_at,
         approved_by = EXCLUDED.approved_by,
         approved_at = EXCLUDED.approved_at,
         approved_version = EXCLUDED.approved_version,
         current_version = EXCLUDED.current_version,
         issuing_company_id = COALESCE(EXCLUDED.issuing_company_id, purchase_orders.issuing_company_id),
         company_snapshot = COALESCE(EXCLUDED.company_snapshot, purchase_orders.company_snapshot),
         finance_order_id = COALESCE(EXCLUDED.finance_order_id, purchase_orders.finance_order_id),
         po_category = COALESCE(EXCLUDED.po_category, purchase_orders.po_category),
         vendor_gstin = COALESCE(EXCLUDED.vendor_gstin, purchase_orders.vendor_gstin),
         payment_terms = COALESCE(EXCLUDED.payment_terms, purchase_orders.payment_terms),
         delivery_requirements = COALESCE(EXCLUDED.delivery_requirements, purchase_orders.delivery_requirements),
         gst_breakup = COALESCE(EXCLUDED.gst_breakup, purchase_orders.gst_breakup),
         pr_id = COALESCE(EXCLUDED.pr_id, purchase_orders.pr_id),
         rfq_id = COALESCE(EXCLUDED.rfq_id, purchase_orders.rfq_id),
         project_id = COALESCE(EXCLUDED.project_id, purchase_orders.project_id),
         attachment_url = COALESCE(EXCLUDED.attachment_url, purchase_orders.attachment_url),
         attachment_name = COALESCE(EXCLUDED.attachment_name, purchase_orders.attachment_name),
         po_type = EXCLUDED.po_type,
         currency = EXCLUDED.currency,
         exchange_rate = EXCLUDED.exchange_rate,
         incoterms = EXCLUDED.incoterms,
         country_of_origin = EXCLUDED.country_of_origin,
         updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        poNo,
        String(body.po_date || ""),
        body.vendor_id ? String(body.vendor_id) : null,
        body.vendor_name ? String(body.vendor_name) : null,
        body.linked_quotation_no ? String(body.linked_quotation_no) : null,
        Number(body.total) || 0,
        String(body.status || "Draft"),
        JSON.stringify(poRecord),
        poRecord.created_by,
        auth.user.email,
        approvalStatus,
        submittedBy,
        submittedAt,
        approvedBy,
        approvedAt,
        approvedVersion,
        currentVersion,
        issuingCompanyId,
        companySnapshot ? JSON.stringify(companySnapshot) : null,
        body.finance_order_id ? String(body.finance_order_id).trim() : prevData?.finance_order_id || null,
        body.po_category ? String(body.po_category) : prevData?.po_category || "Project Material Purchase",
        body.vendor_gstin ? String(body.vendor_gstin).trim().toUpperCase() : prevData?.vendor_gstin || "",
        body.payment_terms ? String(body.payment_terms) : prevData?.payment_terms || "",
        body.delivery_requirements ? String(body.delivery_requirements) : prevData?.delivery_requirements || "",
        body.gst_breakup ? JSON.stringify(body.gst_breakup) : prevData?.gst_breakup ? JSON.stringify(prevData.gst_breakup) : null,
        body.pr_id ? String(body.pr_id) : prevData?.pr_id || null,
        body.rfq_id ? String(body.rfq_id) : prevData?.rfq_id || null,
        body.project_id ? String(body.project_id) : prevData?.project_id || null,
        body.attachment_url ? String(body.attachment_url) : prevData?.attachment_url || null,
        body.attachment_name ? String(body.attachment_name) : prevData?.attachment_name || null,
        String(body.po_type || prevData?.po_type || "Domestic"),
        String(body.currency || prevData?.currency || "INR").toUpperCase(),
        Number(body.exchange_rate ?? prevData?.exchange_rate ?? 1) || 1,
        String(body.incoterms || prevData?.incoterms || ""),
        String(body.country_of_origin || prevData?.country_of_origin || ""),
      ]
    ).catch(async () => {
      await query(
        `INSERT INTO purchase_orders (
           id, po_number, po_date, vendor_id, vendor_name, linked_quotation_no, total, status, data,
           created_by, updated_by, approval_status, submitted_by, submitted_at, approved_by, approved_at, approved_version, current_version,
           issuing_company_id, company_snapshot
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         ON CONFLICT (id) DO UPDATE SET
           po_number = EXCLUDED.po_number, po_date = EXCLUDED.po_date, vendor_id = EXCLUDED.vendor_id,
           vendor_name = EXCLUDED.vendor_name, linked_quotation_no = EXCLUDED.linked_quotation_no,
           total = EXCLUDED.total, status = EXCLUDED.status, data = EXCLUDED.data,
           updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`,
        [
          id,
          poNo,
          String(body.po_date || ""),
          body.vendor_id ? String(body.vendor_id) : null,
          body.vendor_name ? String(body.vendor_name) : null,
          body.linked_quotation_no ? String(body.linked_quotation_no) : null,
          Number(body.total) || 0,
          String(body.status || "Draft"),
          JSON.stringify(poRecord),
          poRecord.created_by,
          auth.user.email,
          approvalStatus,
          submittedBy,
          submittedAt,
          approvedBy,
          approvedAt,
          approvedVersion,
          currentVersion,
          issuingCompanyId,
          companySnapshot ? JSON.stringify(companySnapshot) : null,
        ]
      );
    });

    if (submitForApproval) {
      await query(
        `INSERT INTO erp_notifications (id, target_user_id, target_role, title, message, module, record_ref)
         VALUES ($1, NULL, 'Admin', $2, $3, 'purchase_order', $4)`,
        [
          `notif_po_sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          `PO Approval Required: ${poNo}`,
          `${auth.user.name} submitted Purchase Order ${poNo} (${body.vendor_name || "Vendor"}) for Admin approval.`,
          poNo,
        ]
      ).catch(() => {});
    }

    await logAudit(
      auth.user.userId,
      submitForApproval ? "PO_SUBMITTED_FOR_APPROVAL" : "PO_SAVED",
      { po_number: poNo, vendor_name: body.vendor_name || "", total: Number(body.total) || 0, approval_status: approvalStatus },
      { actorName: auth.user.name, module: "purchase_order", recordRef: poNo, outcome: "SUCCESS" }
    );

    return NextResponse.json({ success: true, item: poRecord });
  } catch (err: any) {
    console.error("Failed to save purchase order:", err);
    const msg = String(err?.message || "Failed to save purchase order.");
    if (msg.startsWith("Forbidden:")) {
      return NextResponse.json({ error: msg, code: "FORBIDDEN" }, { status: 403 });
    }
    if (msg.includes("inactive") || msg.includes("not found") || msg.includes("required")) {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    return NextResponse.json(
      { error: isProduction ? "Failed to save purchase order." : msg },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  return POST(req);
}

export async function DELETE(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "purchase_order.create" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Purchase Order id is required." }, { status: 400 });
    }
    const exists = await tableExists();
    if (!exists) {
      return NextResponse.json({ error: "Purchase Orders table not initialized." }, { status: 503 });
    }
    const targetRes = await query(`SELECT id, created_by, data FROM purchase_orders WHERE id = $1 OR po_number = $1 LIMIT 1`, [id]);
    const target = targetRes?.rows[0];
    if (!target) {
      return NextResponse.json({ error: "Purchase Order not found." }, { status: 404 });
    }
    if (normalizeRole(auth.user.role) !== "Admin") {
      if (String(target.created_by || target.data?.created_by || "").toLowerCase() !== auth.user.email.toLowerCase()) {
        return NextResponse.json({ error: "Forbidden: You can only delete your own draft Purchase Orders." }, { status: 403 });
      }
      if (String(target.data?.approval_status || "Draft") === "Approved") {
        return NextResponse.json({ error: "Forbidden: Approved Purchase Orders cannot be deleted by non-Admin users." }, { status: 403 });
      }
    }
    const linkedBills = await query(
      `SELECT 1 FROM supplier_invoices WHERE po_id = $1 AND COALESCE(status,'Posted') <> 'Cancelled' LIMIT 1`,
      [target.id]
    ).catch(() => null);
    const linkedGrns = await query(`SELECT 1 FROM purchase_grns WHERE po_id = $1 LIMIT 1`, [target.id]).catch(() => null);
    if ((linkedBills?.rows?.length || 0) > 0 || (linkedGrns?.rows?.length || 0) > 0) {
      return NextResponse.json(
        { error: "Cannot delete Purchase Order that has linked GRNs or Supplier Purchase Bills. Cancel or Close it instead." },
        { status: 409 }
      );
    }
    await query(`DELETE FROM purchase_orders WHERE id = $1 OR po_number = $1`, [id]);
    await logAudit(auth.user.userId, "PO_DELETED", { id }, { actorName: auth.user.name, module: "purchase_order", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Failed to delete purchase order:", err);
    return NextResponse.json({ error: "Failed to delete purchase order." }, { status: 500 });
  }
}
