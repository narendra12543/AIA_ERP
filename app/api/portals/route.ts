import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getFeatureFlags } from "@/lib/feature-flags";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const flags = getFeatureFlags();
  const portalToken = req.nextUrl.searchParams.get("portalToken");

  // External scoped portal session check (read-only scoped customer/vendor view)
  if (portalToken) {
    const tokenHash = crypto.createHash("sha256").update(portalToken).digest("hex");
    const tRes = await query(
      `SELECT pt.*, pu.portal_type, pu.party_id, pu.party_name, pu.email, pu.is_active
       FROM external_portal_tokens pt
       JOIN external_portal_users pu ON pu.id = pt.portal_user_id
       WHERE pt.token_hash = $1 AND pt.revoked = false AND pt.expires_at > CURRENT_TIMESTAMP
       LIMIT 1`,
      [tokenHash]
    ).catch(() => null);
    const tok = tRes?.rows[0];
    if (!tok || !tok.is_active) {
      return NextResponse.json({ error: "Invalid or expired portal link." }, { status: 401 });
    }
    if (tok.portal_type === "customer" && !flags.customerPortal) {
      return NextResponse.json({ error: "Customer Portal is disabled." }, { status: 403 });
    }
    if (tok.portal_type === "vendor" && !flags.vendorPortal) {
      return NextResponse.json({ error: "Vendor Portal is disabled." }, { status: 403 });
    }

    if (tok.portal_type === "customer") {
      // Strictly non-confidential customer milestones only (zero internal costs, margins, suppliers, or internal notes)
      const [qRes, ordRes, chRes] = await Promise.all([
        query(
          `SELECT id, quotation_no, date, total, COALESCE(data->>'status', 'Draft') AS status, pi_number, tax_invoice_number
           FROM quotes WHERE LOWER(client_name) = LOWER($1) ORDER BY updated_at DESC LIMIT 25`,
          [tok.party_name]
        ).catch(() => null),
        query(
          `SELECT order_no, project_name, execution_status, delivery_status, installation_status, warranty_status, payment_due_date
           FROM finance_orders WHERE LOWER(client_name) = LOWER($1) AND order_status <> 'Cancelled' ORDER BY created_at DESC LIMIT 20`,
          [tok.party_name]
        ).catch(() => null),
        query(
          `SELECT challan_no, challan_date, status, transporter
           FROM dispatch_challans WHERE LOWER(client_name) = LOWER($1) ORDER BY created_at DESC LIMIT 20`,
          [tok.party_name]
        ).catch(() => null),
      ]);
      return NextResponse.json({
        portalType: "customer",
        partyName: tok.party_name,
        quotations: qRes?.rows || [],
        orders: ordRes?.rows || [],
        dispatches: chRes?.rows || [],
      });
    }

    const poRes = await query(
      `SELECT id, po_number, po_date, total, approval_status
       FROM purchase_orders WHERE vendor_id = $1 AND approval_status = 'Approved' ORDER BY created_at DESC LIMIT 25`,
      [tok.party_id]
    ).catch(() => null);
    return NextResponse.json({ portalType: "vendor", partyName: tok.party_name, purchaseOrders: poRes?.rows || [] });
  }

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "portals.manage")) {
    return NextResponse.json({ error: "Forbidden: portals.manage required." }, { status: 403 });
  }

  const usersRes = await query(
    `SELECT id, portal_type, party_id, party_name, email, is_active, expires_at, created_at
     FROM external_portal_users ORDER BY created_at DESC LIMIT 100`,
    []
  ).catch(() => null);

  return NextResponse.json({
    customerPortalEnabled: flags.customerPortal,
    vendorPortalEnabled: flags.vendorPortal,
    portalUsers: usersRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "portals.manage")) {
    return NextResponse.json({ error: "Forbidden: portals.manage required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const flags = getFeatureFlags();
  const action = String(body.action || "").trim();

  if (action === "create_portal_invite") {
    const portalType = String(body.portalType || "customer");
    if (portalType === "customer" && !flags.customerPortal) {
      return NextResponse.json(
        { error: "Customer Portal is disabled by default (`CUSTOMER_PORTAL_ENABLED=false`).", code: "FEATURE_DISABLED" },
        { status: 403 }
      );
    }
    if (portalType === "vendor" && !flags.vendorPortal) {
      return NextResponse.json(
        { error: "Vendor Portal is disabled by default (`VENDOR_PORTAL_ENABLED=false`).", code: "FEATURE_DISABLED" },
        { status: 403 }
      );
    }
    const email = String(body.email || "").trim().toLowerCase();
    const partyId = String(body.partyId || "").trim();
    const partyName = String(body.partyName || "").trim();
    if (!email || !partyId) {
      return NextResponse.json({ error: "email and partyId required." }, { status: 400 });
    }
    const rawCode = crypto.randomBytes(16).toString("hex");
    const hash = crypto.createHash("sha256").update(rawCode).digest("hex");
    const id = `epu_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    await query(
      `INSERT INTO external_portal_users (id, portal_type, party_id, party_name, email, access_code_hash, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,true,$7)
       ON CONFLICT (email) DO UPDATE SET is_active = true, access_code_hash = $6`,
      [id, portalType, partyId, partyName, email, hash, auth.user.email]
    );
    await logAudit(auth.user.userId, "PORTAL_USER_INVITED", { portalType, partyId, email }, { actorName: auth.user.name, module: "portals", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, portalUserId: id });
  }

  if (action === "revoke_portal_user") {
    const id = String(body.id || "").trim();
    await query(`UPDATE external_portal_users SET is_active = false WHERE id = $1`, [id]);
    await query(`UPDATE external_portal_tokens SET revoked = true WHERE portal_user_id = $1`, [id]);
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Unsupported portal action." }, { status: 400 });
}
