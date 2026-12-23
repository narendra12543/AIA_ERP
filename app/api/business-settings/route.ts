import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canRead =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "company.manage") ||
    hasPermission(auth.user, "security.manage");
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden: Settings view permission required." }, { status: 403 });
  }
  const key = req.nextUrl.searchParams.get("key");
  const rowsRes = key
    ? await query(`SELECT setting_key, category, value_json, updated_at FROM erp_business_settings WHERE setting_key = $1`, [key]).catch(() => null)
    : await query(`SELECT setting_key, category, value_json, updated_at FROM erp_business_settings ORDER BY setting_key ASC`, []).catch(() => null);

  return NextResponse.json({ settings: rowsRes?.rows || [] });
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const canEdit =
    isCanonicalAdminSubject(auth.user) ||
    hasPermission(auth.user, "company.manage") ||
    hasPermission(auth.user, "security.manage");
  if (!canEdit) {
    return NextResponse.json({ error: "Forbidden: Settings management permission required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  const key = String(body.settingKey || "").trim();
  const category = String(body.category || "general").trim();
  let valueJson = body.value;
  if (!key || valueJson === undefined) {
    return NextResponse.json({ error: "settingKey and value are required." }, { status: 400 });
  }

  // Enforce mandatory Admin PO approval invariant (cannot be disabled via business settings)
  if (key === "v3_approval_policies" && typeof valueJson === "object" && valueJson !== null) {
    valueJson = {
      ...valueJson,
      mandatoryAdminPoApproval: true,
      allowDelegatedPoApproval: false,
    };
  }

  await query(
    `INSERT INTO erp_business_settings (setting_key, category, value_json, updated_by_user_id, updated_at)
     VALUES ($1, $2, $3::jsonb, $4, CURRENT_TIMESTAMP)
     ON CONFLICT (setting_key) DO UPDATE SET
       category = EXCLUDED.category,
       value_json = EXCLUDED.value_json,
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = CURRENT_TIMESTAMP`,
    [key, category, JSON.stringify(valueJson), auth.user.userId]
  );

  await logAudit(auth.user.userId, "BUSINESS_SETTING_UPDATED", { key, category }, { actorName: auth.user.name, module: "settings", recordRef: key, outcome: "SUCCESS" });
  return NextResponse.json({ success: true, settingKey: key, value: valueJson });
}
