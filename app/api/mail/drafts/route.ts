import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { normalizeRole } from "@/lib/permissions";
import { authorizeMailboxAction } from "@/lib/mail-auth";
import { sanitizeEmailHtml, stripHtmlToText } from "@/lib/email-sanitizer";
import { draftOwnerPredicate, getEmailDraftsColumns } from "@/lib/mail-drafts";
import { cleanupUnusedMailTempAttachments } from "@/lib/mail-attachments";
import { deleteZohoDraftIfPresent, syncDraftToZoho } from "@/lib/mail-draft-zoho-sync";

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const id = body.id ? String(body.id).trim().slice(0, 100) : "draft_" + randomUUID();
    const quotationNo = body.quotation_no ? String(body.quotation_no).trim().slice(0, 100) : null;
    const documentType = body.document_type ? String(body.document_type).trim().slice(0, 60) : "General";
    const mailboxId = body.mailbox_id ? String(body.mailbox_id).trim().slice(0, 100) : null;
    const providerDraftId = body.provider_draft_id ? String(body.provider_draft_id).trim().slice(0, 160) : null;
    const syncToZoho = body.sync_to_zoho === true;
    const expectedUpdatedAt = body.expected_updated_at ? String(body.expected_updated_at).trim() : null;
    const toEmails = String(body.to_emails || "").trim();
    const ccEmails = String(body.cc_emails || "").trim();
    const bccEmails = String(body.bcc_emails || "").trim();
    const subject = String(body.subject || "").trim().slice(0, 300);
    const bodyHtml = sanitizeEmailHtml(String(body.body_html || ""));
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
    const attachments: any[] = [];
    for (const att of rawAttachments) {
      if (att?.needsReattach === true) {
        const filename = String(att.filename || "").trim().slice(0, 220);
        if (filename) attachments.push({ filename, needsReattach: true });
      } else if (att?.storageRefId) {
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

    let authorizedMailboxEmail: string | null = null;
    let authorizedMailboxConnected = false;
    if (mailboxId) {
      const gate = await authorizeMailboxAction(auth.user, mailboxId, "compose");
      if (gate.authorized === false) {
        return NextResponse.json({ error: gate.error }, { status: gate.status });
      }
      authorizedMailboxEmail = gate.mailbox.email_address || null;
      authorizedMailboxConnected = gate.mailbox.connection_status === "Connected";
    }

    const cols = await getEmailDraftsColumns();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";

    // Conflict check: prevent silent overwrite when editing an existing draft with a stale updated_at
    let existingProviderDraftId: string | null = providerDraftId;
    if (body.id && cols.has("updated_at")) {
      const checkRes = await query(
        `SELECT id, updated_at${cols.has("provider_draft_id") ? ", provider_draft_id" : ""}
         FROM email_drafts WHERE id = $1 LIMIT 1`,
        [id]
      ).catch(() => null);
      const existingRow = checkRes?.rows?.[0];
      if (existingRow) {
        if (!existingProviderDraftId && existingRow.provider_draft_id) {
          existingProviderDraftId = String(existingRow.provider_draft_id);
        }
        if (expectedUpdatedAt && existingRow.updated_at) {
          const expMs = new Date(expectedUpdatedAt).getTime();
          const dbMs = new Date(existingRow.updated_at).getTime();
          if (Number.isFinite(expMs) && Number.isFinite(dbMs) && dbMs - expMs > 1500) {
            return NextResponse.json(
              {
                error: "This draft was modified elsewhere. Refresh Drafts before overwriting.",
                conflict: true,
                serverUpdatedAt: existingRow.updated_at,
              },
              { status: 409 }
            );
          }
        }
      }
    }

    const fieldMap: Array<[string, any]> = [["id", id]];
    if (cols.has("user_id")) fieldMap.push(["user_id", auth.user.userId]);
    if (cols.has("mailbox_id")) fieldMap.push(["mailbox_id", mailboxId]);
    if (cols.has("provider_draft_id") && existingProviderDraftId) fieldMap.push(["provider_draft_id", existingProviderDraftId]);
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

    // Check ownership atomically, including conflicting inserts.
    const owner = isAdmin ? "TRUE" : draftOwnerPredicate(cols, auth.user, values);
    const saved = await query(
      `INSERT INTO email_drafts (${colNames.join(", ")}${cols.has("updated_at") ? ", updated_at" : ""})
       VALUES (${placeholders.join(", ")}${cols.has("updated_at") ? ", CURRENT_TIMESTAMP" : ""})
       ON CONFLICT (id) DO UPDATE SET ${updateAssignments.join(", ")}
       WHERE ${owner} RETURNING id${cols.has("updated_at") ? ", updated_at" : ""}`,
      values
    );

    if (!saved) throw new Error("Draft storage unavailable.");
    if (!saved.rows[0]) {
      return NextResponse.json({ error: "Forbidden: Cannot update this draft." }, { status: 403 });
    }
    const savedId = String(saved.rows[0].id);
    let finalProviderDraftId: string | null = existingProviderDraftId;
    let zohoSynced = false;
    let zohoSyncError: string | null = null;
    let oldDraftRetired = false;
    let finalUpdatedAt = saved.rows[0].updated_at || null;

    // Optional explicit sync to Zoho Mail Drafts (ONLY after local ERP draft is safely persisted!)
    if (syncToZoho && mailboxId && authorizedMailboxConnected && authorizedMailboxEmail) {
      const zSync = await syncDraftToZoho({
        mailboxId,
        userId: auth.user.userId,
        fromAddress: authorizedMailboxEmail,
        toEmails,
        ccEmails,
        bccEmails,
        subject,
        bodyHtml,
        attachments,
        previousProviderDraftId: existingProviderDraftId,
        expectedRemoteTimestamp: body.expected_remote_timestamp || null,
      });
      if (zSync.synced && zSync.providerDraftId) {
        let dbPersisted = true;
        if (cols.has("provider_draft_id")) {
          const updRes = await query(
            `UPDATE email_drafts SET provider_draft_id = $1${cols.has("updated_at") ? ", updated_at = CURRENT_TIMESTAMP" : ""}
             WHERE id = $2${cols.has("updated_at") ? " RETURNING updated_at" : ""}`,
            [zSync.providerDraftId, savedId]
          ).catch(() => null);
          if (!updRes || !updRes.rows[0]) {
            dbPersisted = false;
            zohoSyncError = "Zoho replacement draft created, but local mapping update failed. Original draft was preserved.";
          } else {
            finalProviderDraftId = zSync.providerDraftId;
            if (updRes.rows[0].updated_at) finalUpdatedAt = updRes.rows[0].updated_at;
          }
        } else {
          finalProviderDraftId = zSync.providerDraftId;
        }

        // ONLY AFTER new provider_draft_id is verified AND persisted in PostgreSQL,
        // move the superseded draft to recoverable Trash (`expunge=false`).
        if (dbPersisted) {
          zohoSynced = true;
          if (zSync.supersededProviderDraftId) {
            oldDraftRetired = await deleteZohoDraftIfPresent({
              mailboxId,
              providerDraftId: zSync.supersededProviderDraftId,
            });
          }
        }
      } else {
        zohoSyncError = zSync.error || "Zoho draft sync failed.";
      }
    }

    return NextResponse.json({
      success: true,
      id: savedId,
      provider_draft_id: finalProviderDraftId,
      zohoSynced,
      oldDraftRetired,
      zohoSyncError,
      updated_at: finalUpdatedAt,
    });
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
  const deleteRemote = searchParams.get("deleteRemote") === "1";
  const remoteMailboxId = searchParams.get("mailboxId");
  const remoteDraftId = searchParams.get("providerDraftId");

  // Explicit Zoho-only draft deletion (when no ERP row exists)
  if (!id && deleteRemote && remoteMailboxId && remoteDraftId) {
    const gate = await authorizeMailboxAction(auth.user, remoteMailboxId, "compose");
    if (gate.authorized === false) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }
    const deleted = await deleteZohoDraftIfPresent({ mailboxId: remoteMailboxId, providerDraftId: remoteDraftId });
    if (!deleted) {
      return NextResponse.json({ error: "Could not delete remote Zoho draft." }, { status: 502 });
    }
    return NextResponse.json({ success: true, remoteDeleted: true });
  }

  if (!id) {
    return NextResponse.json({ error: "Draft id is required" }, { status: 400 });
  }

  try {
    const cols = await getEmailDraftsColumns();
    const isAdmin = normalizeRole(auth.user.role) === "Admin";
    const params: any[] = [id];
    const owner = isAdmin ? "TRUE" : draftOwnerPredicate(cols, auth.user, params);
    const retCols = [
      "attachments",
      cols.has("mailbox_id") ? "mailbox_id" : null,
      cols.has("provider_draft_id") ? "provider_draft_id" : null,
    ].filter(Boolean);
    const prevDraftRes = await query(
      `DELETE FROM email_drafts WHERE id = $1 AND ${owner} RETURNING ${retCols.join(", ")}`,
      params
    );
    if (!prevDraftRes) throw new Error("Draft storage unavailable.");
    if (!prevDraftRes.rows[0]) {
      return NextResponse.json({ error: "Forbidden: Draft unavailable." }, { status: 403 });
    }
    const prevRow = prevDraftRes.rows[0];
    const prevAtts = Array.isArray(prevRow?.attachments) ? prevRow.attachments : [];
    const prevRefIds = prevAtts.map((a: any) => String(a?.storageRefId || "").trim()).filter(Boolean);

    let remoteDeleted = false;
    if (deleteRemote && prevRow?.provider_draft_id) {
      remoteDeleted = await deleteZohoDraftIfPresent({
        mailboxId: prevRow.mailbox_id || remoteMailboxId,
        providerDraftId: String(prevRow.provider_draft_id),
      });
    }

    if (prevRefIds.length > 0) {
      await cleanupUnusedMailTempAttachments(prevRefIds).catch(() => {});
    }
    return NextResponse.json({ success: true, remoteDeleted });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to delete email draft." }, { status: 500 });
  }
}
