import fs from "fs";
import path from "path";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import {
  getMailTmpLocalDir,
  type MailTempAttachmentRow,
  validateMailAttachmentBufferSignature,
} from "@/lib/mail-attachments";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  await ensureV32EnterpriseSchema();

  try {
    const formData = await req.formData();
    const attachmentRefId = String(formData.get("attachmentRefId") || "").trim();
    const file = formData.get("file") as File | null;
    if (!attachmentRefId || !file) {
      return NextResponse.json({ error: "attachmentRefId and file are required." }, { status: 400 });
    }

    const rowRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [attachmentRefId]);
    const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
    if (!rec) return NextResponse.json({ error: "Attachment reference not found." }, { status: 404 });
    if (rec.owner_user_id !== auth.user.userId) {
      return NextResponse.json({ error: "Forbidden: Cross-user attachment access denied." }, { status: 403 });
    }
    if (rec.storage_provider !== "local_mail_tmp") {
      return NextResponse.json({ error: "Attachment expects direct cloud upload." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const sigCheck = validateMailAttachmentBufferSignature(rec.file_ext, buffer);
    if (sigCheck.ok === false) {
      return NextResponse.json({ error: sigCheck.error }, { status: 400 });
    }

    const dir = getMailTmpLocalDir();
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.resolve(dir, path.basename(rec.storage_key));
    if (!fullPath.startsWith(dir)) {
      return NextResponse.json({ error: "Invalid storage path." }, { status: 400 });
    }
    fs.writeFileSync(fullPath, buffer);
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

    await query(
      `UPDATE mail_temp_attachments
       SET status = 'Uploaded', size_bytes = $1, sha256_hash = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [buffer.length, sha256, rec.id]
    );

    await logAudit(
      auth.user.userId,
      "MAIL_TEMP_ATTACHMENT_READY",
      { attachmentRefId: rec.id, bytes: buffer.length, filename: rec.original_filename },
      { actorName: auth.user.name, module: "mail", recordRef: rec.id, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      success: true,
      attachmentRefId: rec.id,
      filename: rec.original_filename,
      contentType: rec.mime_type,
      sizeBytes: buffer.length,
    });
  } catch (err: any) {
    console.error("[mail/attachments/upload] failed:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Local attachment upload failed." }, { status: 500 });
  }
}
