import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { sanitizeEmailHtml } from "@/lib/email-sanitizer";

async function getEmailTemplateColumns(): Promise<Set<string>> {
  const res = await query(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'email_templates'`,
    []
  ).catch(() => null);
  return new Set((res?.rows || []).map((r: any) => String(r.column_name)));
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.templates" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const id = body.id ? String(body.id).trim() : "tpl_" + Date.now();
    const name = String(body.name || "").trim().slice(0, 120);
    const category = String(body.category || "General").trim().slice(0, 60);
    const subjectTemplate = String(body.subject_template || body.subject || "").trim().slice(0, 300);
    const bodyHtml = sanitizeEmailHtml(String(body.body_html || ""));

    if (!name || !subjectTemplate || !bodyHtml) {
      return NextResponse.json(
        { error: "Template name, subject, and body are required." },
        { status: 400 }
      );
    }

    const tCols = await getEmailTemplateColumns();
    const subjCol = tCols.has("subject_template") ? "subject_template" : "subject";
    const cols = ["id", "name", "category", subjCol, "body_html"];
    const vals: any[] = [id, name, category, subjectTemplate, bodyHtml];
    const updates = [
      "name = EXCLUDED.name",
      "category = EXCLUDED.category",
      `${subjCol} = EXCLUDED.${subjCol}`,
      "body_html = EXCLUDED.body_html",
    ];
    if (tCols.has("is_default")) {
      cols.push("is_default");
      vals.push(false);
    } else if (tCols.has("is_system")) {
      cols.push("is_system");
      vals.push(false);
    }
    if (tCols.has("created_by")) {
      cols.push("created_by");
      vals.push(auth.user.email);
    }
    if (tCols.has("updated_at")) {
      updates.push("updated_at = CURRENT_TIMESTAMP");
    }
    const placeholders = vals.map((_, i) => `$${i + 1}`).join(",");
    const insertCols = cols.join(", ");
    await query(
      `INSERT INTO email_templates (${insertCols}${tCols.has("updated_at") ? ", updated_at" : ""})
       VALUES (${placeholders}${tCols.has("updated_at") ? ", CURRENT_TIMESTAMP" : ""})
       ON CONFLICT (id) DO UPDATE SET ${updates.join(", ")}`,
      vals
    );

    await logAudit(
      auth.user.userId,
      "EMAIL_TEMPLATE_SAVED",
      { id, name, category },
      { actorName: auth.user.name, module: "mail", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    console.error("Failed to save email template:", err);
    return NextResponse.json({ error: "Failed to save email template." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.templates" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Template id is required" }, { status: 400 });
  }

  try {
    const tCols = await getEmailTemplateColumns();
    const lockCol = tCols.has("is_default") ? "is_default" : tCols.has("is_system") ? "is_system" : null;
    if (lockCol) {
      const check = await query(`SELECT ${lockCol} AS locked FROM email_templates WHERE id = $1`, [id]);
      if (check?.rows[0]?.locked) {
        return NextResponse.json(
          { error: "Built-in default templates can be edited but not deleted." },
          { status: 400 }
        );
      }
    }
    await query(`DELETE FROM email_templates WHERE id = $1`, [id]);
    await logAudit(
      auth.user.userId,
      "EMAIL_TEMPLATE_DELETED",
      { id },
      { actorName: auth.user.name, module: "mail", recordRef: id, outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to delete email template." }, { status: 500 });
  }
}
