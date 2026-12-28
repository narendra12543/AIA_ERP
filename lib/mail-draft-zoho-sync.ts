import { query } from "./db";
import { isZohoMockEnabled, zohoFetch } from "./zoho-mail";
import {
  type MailTempAttachmentRow,
  readMailTempAttachmentBuffer,
} from "./mail-attachments";
import { parseEmailList, stripHtmlToText } from "./email-sanitizer";

/**
 * Isolated Draft-Only Zoho Mail Synchronization helpers.
 * Uses ONLY official documented Zoho Mail APIs under existing `ZohoMail.messages.ALL` scope:
 *   - Create draft:   POST   /accounts/{accountId}/messages                            (body: { mode: "draft", ... })
 *   - Upload attach:  POST   /accounts/{accountId}/messages/attachments?fileName=...
 *   - Verify draft:   GET    /accounts/{accountId}/folders/{folderId}/messages/{id}/details
 *   - Retire draft:   DELETE /accounts/{accountId}/folders/{folderId}/messages/{id}?expunge=false  (recoverable Trash!)
 *
 * Strictly does NOT modify OAuth scopes, tokens, Inbox, Sent, Templates, or sending logic.
 * NEVER uses `expunge=true` (permanent deletion).
 * NEVER retires a previous draft inside create/replace — caller MUST persist the new
 * `provider_draft_id` in PostgreSQL FIRST, then call `deleteZohoDraftIfPresent`.
 */

export async function findZohoDraftsFolderId(mailboxId: string): Promise<string | null> {
  if (!mailboxId) return null;
  // Prefer local cache first (zero extra Zoho startup/polling requests)
  const cached = await query(
    `SELECT folder_id FROM mail_folders_cache
     WHERE mailbox_id = $1 AND LOWER(COALESCE(folder_type, folder_name, '')) IN ('drafts', 'draft')
     LIMIT 1`,
    [mailboxId]
  ).catch(() => null);
  const cachedId = cached?.rows?.[0]?.folder_id;
  if (cachedId) return String(cachedId);

  if (isZohoMockEnabled()) return `${mailboxId}_drafts`;

  const zRes = await zohoFetch(mailboxId, "/folders").catch(() => null);
  const folders = Array.isArray(zRes?.data) ? zRes.data : [];
  const draftFolder = folders.find((f: any) => {
    const k = String(f?.folderType || f?.folderName || "").toLowerCase().trim();
    return k === "drafts" || k === "draft";
  });
  return draftFolder?.folderId ? String(draftFolder.folderId) : null;
}

export interface ZohoDraftSyncResult {
  synced: boolean;
  providerDraftId: string | null;
  /** Old remote draft ID that caller may safely move to Trash ONLY AFTER DB persistence succeeds. */
  supersededProviderDraftId: string | null;
  verified: boolean;
  error?: string;
}

export async function syncDraftToZoho(params: {
  mailboxId: string;
  userId: string;
  fromAddress: string;
  toEmails: string;
  ccEmails: string;
  bccEmails: string;
  subject: string;
  bodyHtml: string;
  attachments: any[];
  previousProviderDraftId?: string | null;
  /** Optional guard against silently overwriting a remotely modified Zoho draft. */
  expectedRemoteTimestamp?: number | string | null;
}): Promise<ZohoDraftSyncResult> {
  const {
    mailboxId,
    userId,
    fromAddress,
    toEmails,
    ccEmails,
    bccEmails,
    subject,
    bodyHtml,
    attachments,
    previousProviderDraftId,
    expectedRemoteTimestamp,
  } = params;

  const toList = parseEmailList(toEmails);
  const ccList = parseEmailList(ccEmails);
  const bccList = parseEmailList(bccEmails);

  if (isZohoMockEnabled()) {
    const newId = `zoho_mock_draft_${Date.now()}`;
    return {
      synced: true,
      providerDraftId: newId,
      supersededProviderDraftId: previousProviderDraftId && previousProviderDraftId !== newId ? previousProviderDraftId : null,
      verified: true,
    };
  }

  // Zoho Mail API requires `toAddress` for POST /messages even with mode:"draft".
  // Preserve incomplete drafts safely in ERP DB without failing the local save.
  if (toList.length === 0) {
    return {
      synced: false,
      providerDraftId: previousProviderDraftId || null,
      supersededProviderDraftId: null,
      verified: false,
      error: "Zoho requires at least one recipient email to create a remote draft. Draft is saved safely in ERP.",
    };
  }

  try {
    // 0. If replacing an existing remote draft and caller supplied expected timestamp, check for remote modification first
    const draftsFolderId = await findZohoDraftsFolderId(mailboxId);
    if (previousProviderDraftId && draftsFolderId && expectedRemoteTimestamp) {
      const remoteCheck = await zohoFetch(
        mailboxId,
        `/folders/${encodeURIComponent(draftsFolderId)}/messages/${encodeURIComponent(previousProviderDraftId)}/details`
      ).catch(() => null);
      const remoteTs = remoteCheck?.data?.receivedTime ? Number(remoteCheck.data.receivedTime) : NaN;
      const expTs = Number(expectedRemoteTimestamp);
      if (Number.isFinite(remoteTs) && Number.isFinite(expTs) && remoteTs - expTs > 2000) {
        return {
          synced: false,
          providerDraftId: previousProviderDraftId,
          supersededProviderDraftId: null,
          verified: false,
          error: "Conflict detected: this draft was modified in Zoho Mail. Refresh Drafts before overwriting.",
        };
      }
    }

    // 1. Upload ready attachments (storageRefId or base64) to Zoho before creating the replacement draft
    const uploadedAttachments: Array<{
      storeName: string;
      attachmentName: string;
      attachmentPath: string;
    }> = [];

    for (const att of attachments) {
      if (att?.needsReattach) {
        // Never silently pretend a missing attachment was synced to Zoho
        return {
          synced: false,
          providerDraftId: previousProviderDraftId || null,
          supersededProviderDraftId: null,
          verified: false,
          error: `Attachment "${att.filename || "file"}" is not uploaded yet. Saved locally in ERP; re-attach and retry Zoho sync.`,
        };
      }
      let buf: Buffer | null = null;
      const filename = String(att?.filename || att?.name || "attachment");
      if (att?.storageRefId) {
        const rowRes = await query(
          `SELECT * FROM mail_temp_attachments WHERE id = $1 AND owner_user_id = $2 AND status IN ('Uploaded', 'Sent') LIMIT 1`,
          [String(att.storageRefId), userId]
        ).catch(() => null);
        const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
        if (!rec) {
          return {
            synced: false,
            providerDraftId: previousProviderDraftId || null,
            supersededProviderDraftId: null,
            verified: false,
            error: `Attachment "${filename}" could not be read from temporary storage. Saved locally in ERP.`,
          };
        }
        buf = await readMailTempAttachmentBuffer(rec);
      } else if (att?.base64) {
        const rawB64 = String(att.base64).replace(/^data:[^;]+;base64,/, "");
        buf = Buffer.from(rawB64, "base64");
      }

      if (buf && buf.length > 0) {
        const upRes = await zohoFetch(
          mailboxId,
          `/messages/attachments?fileName=${encodeURIComponent(filename)}`,
          {
            method: "POST",
            body: buf,
            headers: {
              "Content-Type": "application/octet-stream",
              Accept: "application/json",
            },
          }
        );
        const uploadedItem = Array.isArray(upRes?.data) ? upRes.data[0] : upRes?.data;
        if (!uploadedItem?.storeName || !uploadedItem?.attachmentPath) {
          throw new Error(`Zoho did not return attachment metadata for "${filename}".`);
        }
        uploadedAttachments.push({
          storeName: String(uploadedItem.storeName),
          attachmentName: String(uploadedItem.attachmentName || filename),
          attachmentPath: String(uploadedItem.attachmentPath),
        });
      }
    }

    // 2. Create the replacement Zoho draft FIRST (preserve original draft during creation!)
    const plainFallback = stripHtmlToText(bodyHtml || "");
    const payload: Record<string, any> = {
      fromAddress,
      toAddress: toList.join(","),
      subject: subject || "(No Subject)",
      content: bodyHtml || plainFallback || "<p></p>",
      mailFormat: "html",
      mode: "draft",
      askReceipt: "no",
    };
    if (ccList.length > 0) payload.ccAddress = ccList.join(",");
    if (bccList.length > 0) payload.bccAddress = bccList.join(",");
    if (uploadedAttachments.length > 0) payload.attachments = uploadedAttachments;

    const zRes = await zohoFetch(mailboxId, "/messages", { method: "POST", body: payload });
    const newProviderDraftId = zRes?.data?.messageId ? String(zRes.data.messageId) : null;
    if (!newProviderDraftId) {
      throw new Error("Zoho Mail API did not return a draft messageId.");
    }

    // 3. Verify the newly created draft exists before allowing caller to retire the old one
    let verified = false;
    if (draftsFolderId) {
      const verifyRes = await zohoFetch(
        mailboxId,
        `/folders/${encodeURIComponent(draftsFolderId)}/messages/${encodeURIComponent(newProviderDraftId)}/details`
      ).catch(() => null);
      if (verifyRes?.data?.messageId && String(verifyRes.data.messageId) === newProviderDraftId) {
        verified = true;
      }
    }

    // NOTE: Do NOT delete previousProviderDraftId here!
    // Caller MUST persist `newProviderDraftId` in PostgreSQL FIRST, and ONLY THEN retire
    // `supersededProviderDraftId` via `deleteZohoDraftIfPresent` (recoverable Trash, expunge=false).
    return {
      synced: true,
      providerDraftId: newProviderDraftId,
      supersededProviderDraftId:
        verified && previousProviderDraftId && previousProviderDraftId !== newProviderDraftId
          ? previousProviderDraftId
          : null,
      verified,
    };
  } catch (err: any) {
    return {
      synced: false,
      providerDraftId: previousProviderDraftId || null,
      supersededProviderDraftId: null,
      verified: false,
      error: err?.message || "Zoho draft synchronization failed.",
    };
  }
}

/**
 * Moves a Zoho Mail draft to recoverable Trash (`expunge=false`).
 * NEVER permanently deletes (`expunge=true`) a draft.
 */
export async function deleteZohoDraftIfPresent(params: {
  mailboxId: string | null | undefined;
  providerDraftId: string | null | undefined;
}): Promise<boolean> {
  const { mailboxId, providerDraftId } = params;
  if (!mailboxId || !providerDraftId) return false;
  if (isZohoMockEnabled()) return true;

  try {
    const draftsFolderId = await findZohoDraftsFolderId(mailboxId);
    if (!draftsFolderId) return false;
    await zohoFetch(
      mailboxId,
      `/folders/${encodeURIComponent(draftsFolderId)}/messages/${encodeURIComponent(providerDraftId)}?expunge=false`,
      { method: "DELETE" }
    );
    await query(
      `DELETE FROM mail_messages_cache WHERE mailbox_id = $1 AND folder_id = $2 AND message_id = $3`,
      [mailboxId, draftsFolderId, providerDraftId]
    ).catch(() => {});
    return true;
  } catch {
    // Non-fatal: caller keeps ERP state consistent and reports honestly
    return false;
  }
}
