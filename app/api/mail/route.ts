import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import {
  DEFAULT_EMAIL_TEMPLATES,
  parseEmailList,
  sanitizeEmailHtml,
  stripHtmlToText,
} from "@/lib/email-sanitizer";
import { getEffectiveAiConfig, getEffectiveSmtpConfig } from "@/lib/settings-store";
import { isPrivateOrBlockedSmtpHost, resolveAndValidateSmtpHost } from "@/lib/crypto";
import { getEmailDraftsColumns } from "@/lib/mail-drafts";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_TOTAL_ATTACHMENT_BYTES = 12 * 1024 * 1024; // 12 MB
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
]);

const tableColumnsCache = new Map<string, Set<string>>();

async function getTableColumns(tableName: string): Promise<Set<string>> {
  const cached = tableColumnsCache.get(tableName);
  if (cached) return cached;
  try {
    const res = await query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1`,
      [tableName]
    );
    const cols = new Set<string>((res?.rows || []).map((r: any) => String(r.column_name)));
    if (cols.size > 0) tableColumnsCache.set(tableName, cols);
    return cols;
  } catch {
    return new Set<string>();
  }
}

async function ensureDefaultTemplatesSeeded() {
  try {
    const existing = await query("SELECT COUNT(*)::int AS cnt FROM email_templates", []);
    if ((existing?.rows[0]?.cnt || 0) === 0) {
      const cols = await getTableColumns("email_templates");
      const subjectCol = cols.has("subject_template") ? "subject_template" : "subject";
      const defaultCol = cols.has("is_default")
        ? "is_default"
        : cols.has("is_system")
        ? "is_system"
        : null;
      const hasCreatedBy = cols.has("created_by");

      const colList = ["id", "name", "category", subjectCol, "body_html"];
      if (defaultCol) colList.push(defaultCol);
      if (hasCreatedBy) colList.push("created_by");

      const placeholders = ["$1", "$2", "$3", "$4", "$5"];
      if (defaultCol) placeholders.push("true");
      if (hasCreatedBy) placeholders.push("'system'");

      const insertSql = `INSERT INTO email_templates (${colList.join(", ")})
         VALUES (${placeholders.join(", ")})
         ON CONFLICT (id) DO NOTHING`;

      for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
        await query(insertSql, [tpl.id, tpl.name, tpl.category, tpl.subject_template, tpl.body_html]);
      }
    }
  } catch (e) {
    console.warn("Could not seed default email templates:", e);
  }
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const zoho = await getEffectiveSmtpConfig();
  const aiCfg = await getEffectiveAiConfig();
  await ensureDefaultTemplatesSeeded();

  try {
    const isAdmin = normalizeRole(auth.user.role) === "Admin";
    const draftCols = await getEmailDraftsColumns();
    const quoteExpr = draftCols.has("quotation_no")
      ? "quotation_no"
      : draftCols.has("quote_ref")
      ? "quote_ref AS quotation_no"
      : "NULL::text AS quotation_no";
    const docTypeExpr = draftCols.has("document_type")
      ? "document_type"
      : "'General'::text AS document_type";
    const mailboxExpr = draftCols.has("mailbox_id")
      ? "mailbox_id"
      : "NULL::text AS mailbox_id";
    const updatedByExpr = draftCols.has("updated_by")
      ? "updated_by"
      : draftCols.has("user_id")
      ? "user_id AS updated_by"
      : "NULL::text AS updated_by";

    const draftOwnerWhere = isAdmin
      ? ""
      : draftCols.has("user_id") && draftCols.has("updated_by")
      ? "WHERE (user_id = $1 OR LOWER(user_id) = LOWER($2) OR LOWER(updated_by) = LOWER($2))"
      : draftCols.has("user_id")
      ? "WHERE (user_id = $1 OR LOWER(user_id) = LOWER($2))"
      : draftCols.has("updated_by")
      ? "WHERE LOWER(updated_by) = LOWER($2)"
      : "";
    const draftParams = !isAdmin && draftOwnerWhere ? [String(auth.user.id), auth.user.email] : [];

    let historyRes: any = null;
    try {
      const historyCols = await getTableColumns("email_history");
      const hQuoteExpr = historyCols.has("quotation_no")
        ? "quotation_no"
        : historyCols.has("quote_ref")
        ? "quote_ref AS quotation_no"
        : "NULL::text AS quotation_no";
      const hDocTypeExpr = historyCols.has("document_type")
        ? "document_type"
        : "'General'::text AS document_type";
      const hCcExpr = historyCols.has("cc_emails") ? "cc_emails" : "NULL::text AS cc_emails";
      const hBccExpr = historyCols.has("bcc_emails") ? "bcc_emails" : "NULL::text AS bcc_emails";
      const hMsgIdExpr = historyCols.has("provider_message_id")
        ? "provider_message_id"
        : historyCols.has("message_id")
        ? "message_id AS provider_message_id"
        : "NULL::text AS provider_message_id";
      const hSentByExpr = historyCols.has("sent_by")
        ? "sent_by"
        : historyCols.has("user_id")
        ? "user_id AS sent_by"
        : "NULL::text AS sent_by";

      let historyWhere = "";
      let historyParams: any[] = [];
      if (!isAdmin) {
        const uid = String(auth.user.userId || auth.user.id || "");
        if (historyCols.has("sent_by") && historyCols.has("user_id")) {
          historyWhere = "WHERE (LOWER(sent_by) = LOWER($1) OR user_id = $2 OR LOWER(user_id) = LOWER($1))";
          historyParams = [auth.user.email, uid];
        } else if (historyCols.has("sent_by")) {
          historyWhere = "WHERE LOWER(sent_by) = LOWER($1)";
          historyParams = [auth.user.email];
        } else if (historyCols.has("user_id")) {
          historyWhere = "WHERE (user_id = $2 OR LOWER(user_id) = LOWER($1))";
          historyParams = [auth.user.email, uid];
        }
      }

      historyRes = await query(
        `SELECT id, ${hQuoteExpr}, ${hDocTypeExpr}, from_email, to_emails, ${hCcExpr}, ${hBccExpr},
                subject, body_html, attachments, status, error_message, ${hMsgIdExpr},
                ${hSentByExpr}, sent_at
         FROM email_history
         ${historyWhere}
         ORDER BY sent_at DESC
         LIMIT 100`,
        historyParams
      );
    } catch {
      historyRes = null;
    }

    let draftsRes: any = null;
    try {
      draftsRes = await query(
        `SELECT id, ${quoteExpr}, ${docTypeExpr}, ${mailboxExpr},
                to_emails, cc_emails, bcc_emails,
                subject, body_html, attachments, ${updatedByExpr}, updated_at
         FROM email_drafts
         ${draftOwnerWhere}
         ORDER BY updated_at DESC
         LIMIT 50`,
        draftParams
      );
    } catch {
      draftsRes = null;
    }

    let templatesRes: any = null;
    try {
      const tplCols = await getTableColumns("email_templates");
      const tplSubjectExpr = tplCols.has("subject_template")
        ? "subject_template"
        : tplCols.has("subject")
        ? "subject AS subject_template"
        : "''::text AS subject_template";
      const tplDefaultCol = tplCols.has("is_default")
        ? "is_default"
        : tplCols.has("is_system")
        ? "is_system"
        : null;
      const tplDefaultExpr = tplDefaultCol ? `${tplDefaultCol} AS is_default` : "false AS is_default";
      const tplOrderBy = tplDefaultCol ? `${tplDefaultCol} DESC, name ASC` : "name ASC";

      templatesRes = await query(
        `SELECT id, name, category, ${tplSubjectExpr}, body_html, ${tplDefaultExpr}, updated_at
         FROM email_templates
         ORDER BY ${tplOrderBy}`,
        []
      );
    } catch {
      templatesRes = null;
    }

    return NextResponse.json({
      zoho: {
        configured: Boolean(zoho.enabled && zoho.senderEmail && zoho.password && zoho.host),
        enabled: zoho.enabled,
        provider: zoho.provider,
        host: zoho.host,
        port: zoho.port,
        senderEmail: zoho.senderEmail || null,
        fromName: zoho.displayName,
        defaultCc: zoho.defaultCc || null,
        defaultBcc: zoho.defaultBcc || null,
        signatureHtml: zoho.signatureHtml || null,
        source: zoho.source,
        lastTestResult: zoho.lastTestResult || null,
        lastTestAt: zoho.lastTestAt || null,
        lastTestError: zoho.lastTestError || null,
        oauthConfigured: Boolean(process.env.ZOHO_OAUTH_CLIENT_ID && process.env.ZOHO_OAUTH_CLIENT_SECRET),
      },
      aiEnabled: aiCfg.enabled,
      history: historyRes?.rows || [],
      drafts: draftsRes?.rows || [],
      templates: templatesRes?.rows || [],
    });
  } catch (err: any) {
    console.error("Failed to fetch Mail Center data:", err);
    return NextResponse.json({ error: "Failed to load Mail Center data." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.send" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  await logAudit(
    "LEGACY_MAIL_POST_BLOCKED",
    auth.user.email,
    `Blocked direct POST /api/mail by role=${auth.user.role}`,
    { actorName: auth.user.name, module: "mail", recordRef: "/api/mail", outcome: "denied" }
  );

  return NextResponse.json(
    {
      error: "Legacy SMTP sending endpoint (/api/mail) is disabled. Use the unified Zoho Mail Workspace (/api/mail/messages).",
      code: "LEGACY_SMTP_DISABLED",
    },
    { status: 410 }
  );
}
