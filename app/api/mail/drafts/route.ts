import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { normalizeRole } from "@/lib/permissions";
import { authorizeMailboxAction } from "@/lib/mail-auth";
import { sanitizeEmailHtml, stripHtmlToText } from "@/lib/email-sanitizer";
import { getEmailDraftsColumns } from "@/lib/mail-drafts";
import { cleanupUnusedMailTempAttachments } from "@/lib/mail-attachments";

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const id = body.id ? String(body.id).trim().slice(0, 100) : "draft_" + Date.now();
    const quotationNo = body.quotation_no ? String(body.quotation_no).trim().slice(0, 100) : null;
    const documentType = body.document_type ? String(body.document_type).trim().slice(0, 60) : "General";
    const mailboxId = body.mailbox_id ? String(body.mailbox_id).trim().slice(0, 100) : null;
    const toEmails = String(body.to_emails || "").trim();
    const ccEmails = String(body.cc_emails || "").trim();
    const bccEmails = String(body.bcc_emails || "").trim();
    const subject = String(body.subject || "").trim().slice(0, 300);
    const bodyHtml = sanitizeEmailHtml(String(body.body_html || ""));
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
    const attachments: any[] = [];
    for (const att of rawAttachments) {
      if (att?.storageRefId) {
        const refId = String(att.storageRefId).trim();
        const ownRes = await query(`SELECT owner_user_id FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [refId]).catch(() => null);
        if (!ownRes?.rows?.[0] || ownRes.rows[0].owner_user_id !== auth.user.userId) {
          return NextResponse.json({ error: "Forbidden: Draft references invalid or cross-user attachment." }, { status: 403 });
        }
        attachments.push({
          name: att.name || att.filename,
          mimeType: att.mimeType || att.contentType,
          size: att.size || att.sizeBytes,
          filename: att.filename || att.name,
          contentType: att.contentType || att.mimeType,
          sizeBytes: att.sizeBytes || att.size,
          storageRefId: refId,
        });
      } else if (att?.base64) {
        attachments.push(att);
      }
    }

    // Allow incomplete drafts (body only, subject only, recipients only, attachments only);
    // reject only completely empty drafts.
    const plainBody = stripHtmlToText(bodyHtml);
    if (!toEmails && !ccEmails && !bccEmails && !subject && !plainBody && attachments.length === 0) {
      return NextResponse.json(
        { error: "Enter a recipient, subject, message, or attachment before saving a draft." },
        { status: 400 }
      );
    }

    if (mailboxId) {
      const gate = await authorizeMailboxAction(auth.user, mailboxId, "compose");
      if (gate.authorized === false) {
        return NextResponse.json({ error: gate.error }, { status: gate.status });
      }
    }

    const cols = await getEmailDraftsColumns();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";

    // Ownership check if updating an existing draft
    if (body.id) {
      const ownerCols = [
        cols.has("user_id") ? "user_id" : null,
        cols.has("updated_by") ? "updated_by" : null,
      ].filter(Boolean);
      if (ownerCols.length > 0 && !isAdmin) {
        const existingRes = await query(
          `SELECT ${ownerCols.join(", ")} FROM email_drafts WHERE id = $1 LIMIT 1`,
          [id]
        );
        const existing = existingRes?.rows?.[0];
        if (existing) {
          const matchesUser =
            (existing.user_id && String(existing.user_id) === String(auth.user.id)) ||
            (existing.user_id && String(existing.user_id).toLowerCase() === auth.user.email.toLowerCase()) ||
            (existing.updated_by && String(existing.updated_by).toLowerCase() === auth.user.email.toLowerCase());
          if (!matchesUser) {
            return NextResponse.json({ error: "Forbidden: You cannot modify another user's draft." }, { status: 403 });
          }
        }
      }
    }

    const fieldMap: Array<[string, any]> = [["id", id]];
    if (cols.has("user_id")) fieldMap.push(["user_id", String(auth.user.id || auth.user.email)]);
    if (cols.has("mailbox_id")) fieldMap.push(["mailbox_id", mailboxId]);
    if (cols.has("quotation_no")) fieldMap.push(["quotation_no", quotationNo]);
    if (cols.has("quote_ref")) fieldMap.push(["quote_ref", quotationNo]);
    if (cols.has("document_type")) fieldMap.push(["document_type", documentType]);
    if (cols.has("to_emails")) fieldMap.push(["to_emails", toEmails]);
    if (cols.has("cc_emails")) fieldMap.push(["cc_emails", ccEmails]);
    if (cols.has("bcc_emails")) fieldMap.push(["bcc_emails", bccEmails]);
    if (cols.has("subject")) fieldMap.push(["subject", subject]);
    if (cols.has("body_html")) fieldMap.push(["body_html", bodyHtml]);
    if (cols.has("attachments")) fieldMap.push(["attachments", JSON.stringify(attachments)]);
    if (cols.has("updated_by")) fieldMap.push(["updated_by", auth.user.email]);

    const colNames = fieldMap.map(([c]) => c);
    const placeholders = fieldMap.map((_, idx) => `$${idx + 1}`);
    const values = fieldMap.map(([, v]) => v);
    const updateAssignments = colNames
      .filter((c) => c !== "id")
      .map((c) => `${c} = EXCLUDED.${c}`);
    if (cols.has("updated_at")) {
      updateAssignments.push("updated_at = CURRENT_TIMESTAMP");
    }

    await query(
      `INSERT INTO email_drafts (${colNames.join(", ")}${cols.has("updated_at") ? ", updated_at" : ""})
       VALUES (${placeholders.join(", ")}${cols.has("updated_at") ? ", CURRENT_TIMESTAMP" : ""})
       ON CONFLICT (id) DO UPDATE SET ${updateAssignments.join(", ")}`,
      values
    );

    return NextResponse.json({ success: true, id });
  } catch (err: any) {
    console.error("Failed to save email draft:", err);
    return NextResponse.json({ error: "Failed to save email draft." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Draft id is required" }, { status: 400 });
  }

  try {
    const cols = await getEmailDraftsColumns();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";
    if (!isAdmin) {
      const ownerCols = [
        cols.has("user_id") ? "user_id" : null,
        cols.has("updated_by") ? "updated_by" : null,
      ].filter(Boolean);
      if (ownerCols.length > 0) {
        const existingRes = await query(
          `SELECT ${ownerCols.join(", ")} FROM email_drafts WHERE id = $1 LIMIT 1`,
          [id]
        );
        const existing = existingRes?.rows?.[0];
        if (existing) {
          const matchesUser =
            (existing.user_id && String(existing.user_id) === String(auth.user.id)) ||
            (existing.user_id && String(existing.user_id).toLowerCase() === auth.user.email.toLowerCase()) ||
            (existing.updated_by && String(existing.updated_by).toLowerCase() === auth.user.email.toLowerCase());
          if (!matchesUser) {
            return NextResponse.json({ error: "Forbidden: You cannot delete another user's draft." }, { status: 403 });
          }
        }
      }
    }

    const prevDraftRes = await query(`SELECT attachments FROM email_drafts WHERE id = $1 LIMIT 1`, [id]).catch(() => null);
    const prevAtts = Array.isArray(prevDraftRes?.rows?.[0]?.attachments) ? prevDraftRes.rows[0].attachments : [];
    const prevRefIds = prevAtts.map((a: any) => String(a?.storageRefId || "").trim()).filter(Boolean);

    await query(`DELETE FROM email_drafts WHERE id = $1`, [id]);
    if (prevRefIds.length > 0) {
      await cleanupUnusedMailTempAttachments(prevRefIds).catch(() => {});
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to delete email draft." }, { status: 500 });
  }
}
