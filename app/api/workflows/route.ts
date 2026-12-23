import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { executeWorkflowTrigger } from "@/lib/erp-core";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "workflows.manage")) {
    return NextResponse.json({ error: "Forbidden: workflows.manage required." }, { status: 403 });
  }

  const [rulesRes, logsRes] = await Promise.all([
    query(`SELECT * FROM workflow_automation_rules ORDER BY created_at DESC LIMIT 100`, []).catch(() => null),
    query(`SELECT * FROM workflow_execution_logs ORDER BY executed_at DESC LIMIT 100`, []).catch(() => null),
  ]);

  return NextResponse.json({
    rules: rulesRes?.rows || [],
    logs: logsRes?.rows || [],
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });

  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (!isAdmin && !hasPermission(auth.user, "workflows.manage")) {
    return NextResponse.json({ error: "Forbidden: workflows.manage required." }, { status: 403 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action || "").trim();

  if (action === "create_rule") {
    const name = String(body.name || "").trim();
    const triggerEvent = String(body.triggerEvent || "").trim();
    const actionType = String(body.actionType || "").trim();
    if (!name || !triggerEvent || !actionType) {
      return NextResponse.json({ error: "name, triggerEvent, and actionType required." }, { status: 400 });
    }
    const id = `wf_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const res = await query(
      `INSERT INTO workflow_automation_rules (id, workspace_id, name, trigger_event, action_type, config, is_enabled, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING *`,
      [
        id,
        DEFAULT_WORKSPACE_ID,
        name,
        triggerEvent,
        actionType,
        JSON.stringify(body.config || {}),
        Boolean(body.isEnabled),
        auth.user.email,
      ]
    );
    await logAudit(auth.user.userId, "WORKFLOW_RULE_CREATED", { id, name, triggerEvent }, { actorName: auth.user.name, module: "workflows", recordRef: id, outcome: "SUCCESS" });
    return NextResponse.json({ success: true, rule: res?.rows[0] });
  }

  if (action === "toggle_rule") {
    const id = String(body.id || "").trim();
    const res = await query(
      `UPDATE workflow_automation_rules SET is_enabled = $1 WHERE id = $2 RETURNING *`,
      [Boolean(body.isEnabled), id]
    );
    return NextResponse.json({ success: true, rule: res?.rows[0] });
  }

  if (action === "execute_trigger") {
    const triggerEvent = String(body.triggerEvent || "").trim();
    if (!triggerEvent) {
      return NextResponse.json({ error: "triggerEvent is required." }, { status: 400 });
    }
    const execRes = await executeWorkflowTrigger({
      triggerEvent,
      companyId: String(body.companyId || "primary"),
      entityType: body.entityType ? String(body.entityType) : undefined,
      entityId: body.entityId ? String(body.entityId) : undefined,
      entityRef: body.entityRef ? String(body.entityRef) : undefined,
      payload: body.payload && typeof body.payload === "object" ? body.payload : {},
      actorUserId: auth.user.userId,
      actorName: auth.user.name,
    });
    return NextResponse.json({ success: true, ...execRes });
  }

  return NextResponse.json({ error: "Unsupported workflow action." }, { status: 400 });
}
