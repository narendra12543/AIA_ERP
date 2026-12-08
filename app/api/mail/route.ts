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
import { getAuthorizedMailboxes } from "@/lib/mail-auth";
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

let defaultTemplatesSeeded = false;
let cachedMailSchemaMeta: {
  hasHistoryQuoteNo: boolean;
  hasHistoryDocType: boolean;
  hasHistoryBcc: boolean;
  hasTplSubjectTemplate: boolean;
  hasTplIsDefault: boolean;
} | null = null;

async function getMailSchemaMeta() {
  if (cachedMailSchemaMeta) return cachedMailSchemaMeta;
  try {
    const res = await query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_name IN ('email_history', 'email_templates')`,
      []
    );
    const histCols = new Set<string>();
    const tplCols = new Set<string>();
    for (const r of res?.rows || []) {
      const tbl = String(r.table_name || "").toLowerCase();
      const col = String(r.column_name || "").toLowerCase();
      if (tbl === "email_history") histCols.add(col);
      else if (tbl === "email_templates") tplCols.add(col);
    }
    cachedMailSchemaMeta = {
      hasHistoryQuoteNo: histCols.has("quotation_no"),
      hasHistoryDocType: histCols.has("document_type"),
      hasHistoryBcc: histCols.has("bcc_emails"),
      hasTplSubjectTemplate: tplCols.has("subject_template"),
      hasTplIsDefault: tplCols.has("is_default"),
    };
    return cachedMailSchemaMeta;
  } catch {
    return {
      hasHistoryQuoteNo: true,
      hasHistoryDocType: true,
      hasHistoryBcc: true,
      hasTplSubjectTemplate: true,
      hasTplIsDefault: true,
    };
  }
}

async function ensureDefaultTemplatesSeeded() {
  if (defaultTemplatesSeeded) return;
  try {
    const existing = await query("SELECT COUNT(*)::int AS cnt FROM email_templates", []);
    if ((existing?.rows[0]?.cnt || 0) === 0) {
      const meta = await getMailSchemaMeta();
      const subjCol = meta.hasTplSubjectTemplate ? "subject_template" : "subject";
      for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
        await query(
          meta.hasTplIsDefault
            ? `INSERT INTO email_templates (id, name, category, ${subjCol}, body_html, is_default, created_by)
               VALUES ($1, $2, $3, $4, $5, true, 'system')
               ON CONFLICT (id) DO NOTHING`
            : `INSERT INTO email_templates (id, name, category, ${subjCol}, body_html, created_by)
               VALUES ($1, $2, $3, $4, $5, 'system')
               ON CONFLICT (id) DO NOTHING`,
          [tpl.id, tpl.name, tpl.category, tpl.subject_template, tpl.body_html]
        ).catch(() => {});
      }
    }
    defaultTemplatesSeeded = true;
  } catch (e) {
    console.warn("Could not seed default email templates:", e);
  }
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const [zoho, aiCfg, , draftCols, mailMeta, authMailboxes] = await Promise.all([
      getEffectiveSmtpConfig(),
      getEffectiveAiConfig(),
      ensureDefaultTemplatesSeeded(),
      getEmailDraftsColumns(),
      getMailSchemaMeta(),
      normalizeRole(auth.user.role) === "Admin" ? Promise.resolve(null) : getAuthorizedMailboxes(auth.user),
    ]);

    const isAdmin = normalizeRole(auth.user.role) === "Admin";
    const allowedMailboxIds = Array.isArray(authMailboxes) ? authMailboxes.map((m) => m.id) : null;
    const hasHistMailboxCol = await query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'email_history' AND column_name = 'mailbox_id' LIMIT 1`,
      []
    ).then((r) => Boolean(r?.rows?.length)).catch(() => true);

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

    const draftOwnerConds: string[] = [];
    const draftParams: any[] = [];
    if (!isAdmin) {
      if (draftCols.has("user_id") && draftCols.has("updated_by")) {
        draftOwnerConds.push("(user_id = $1 OR LOWER(user_id) = LOWER($2) OR LOWER(updated_by) = LOWER($2))");
        draftParams.push(String(auth.user.userId || auth.user.id), auth.user.email);
      } else if (draftCols.has("user_id")) {
        draftOwnerConds.push("(user_id = $1 OR LOWER(user_id) = LOWER($2))");
        draftParams.push(String(auth.user.userId || auth.user.id), auth.user.email);
      } else if (draftCols.has("updated_by")) {
        draftOwnerConds.push("LOWER(updated_by) = LOWER($1)");
        draftParams.push(auth.user.email);
      }
      if (draftCols.has("mailbox_id")) {
        if (allowedMailboxIds && allowedMailboxIds.length > 0) {
          draftParams.push(allowedMailboxIds);
          draftOwnerConds.push(`(mailbox_id IS NULL OR mailbox_id = ANY($${draftParams.length}::text[]))`);
        } else {
          draftOwnerConds.push("mailbox_id IS NULL");
        }
      }
    }
    const draftOwnerWhere = draftOwnerConds.length > 0 ? `WHERE ${draftOwnerConds.join(" AND ")}` : "";

    const histQuoteExpr = mailMeta.hasHistoryQuoteNo ? "quotation_no" : "NULL::text AS quotation_no";
    const histDocTypeExpr = mailMeta.hasHistoryDocType ? "document_type" : "'General'::text AS document_type";
    const histBccExpr = mailMeta.hasHistoryBcc ? "bcc_emails" : "''::text AS bcc_emails";
    const histMbxExpr = hasHistMailboxCol ? "mailbox_id" : "NULL::text AS mailbox_id";
    const draftBccExpr = draftCols.has("bcc_emails") ? "bcc_emails" : "''::text AS bcc_emails";
    const tplSubjExpr = mailMeta.hasTplSubjectTemplate ? "subject_template" : "subject AS subject_template";
    const tplDefaultExpr = mailMeta.hasTplIsDefault ? "is_default" : "true AS is_default";
    const tplOrderExpr = mailMeta.hasTplIsDefault ? "ORDER BY is_default DESC, name ASC" : "ORDER BY name ASC";

    const historyPromise = !isAdmin && (!allowedMailboxIds || allowedMailboxIds.length === 0)
      ? Promise.resolve({ rows: [] })
      : query(
          isAdmin
            ? `SELECT id, ${histMbxExpr}, ${histQuoteExpr}, ${histDocTypeExpr}, from_email, to_emails, cc_emails, ${histBccExpr},
                      subject, ''::text AS body_html, '[]'::jsonb AS attachments, status, error_message, provider_message_id,
                      sent_by, sent_at
               FROM email_history
               ORDER BY sent_at DESC
               LIMIT 100`
            : `SELECT id, ${histMbxExpr}, ${histQuoteExpr}, ${histDocTypeExpr}, from_email, to_emails, cc_emails, ${histBccExpr},
                      subject, ''::text AS body_html, '[]'::jsonb AS attachments, status, error_message, provider_message_id,
                      sent_by, sent_at
               FROM email_history
               WHERE LOWER(sent_by) = LOWER($1)
                 ${hasHistMailboxCol ? "AND mailbox_id = ANY($2::text[])" : ""}
               ORDER BY sent_at DESC
               LIMIT 100`,
          isAdmin ? [] : hasHistMailboxCol ? [auth.user.email, allowedMailboxIds] : [auth.user.email]
        ).catch(() => null);

    const [historyRes, draftsRes, templatesRes] = await Promise.all([
      historyPromise,
      query(
        `SELECT id, ${quoteExpr}, ${docTypeExpr}, ${mailboxExpr},
                to_emails, cc_emails, ${draftBccExpr},
                subject, body_html, attachments, ${updatedByExpr}, updated_at
         FROM email_drafts
         ${draftOwnerWhere}
         ORDER BY updated_at DESC
         LIMIT 50`,
        draftParams
      ).catch(() => null),
      query(
        `SELECT id, name, category, ${tplSubjExpr}, body_html, ${tplDefaultExpr}, updated_at
         FROM email_templates
         ${tplOrderExpr}`,
        []
      ).catch(() => null),
    ]);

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
