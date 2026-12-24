import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import {
  type MailTempAttachmentRow,
  verifyCloudinaryMailTempObject,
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

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const attachmentRefId = String(body.attachmentRefId || "").trim();
  if (!attachmentRefId) {
    return NextResponse.json({ error: "attachmentRefId is required." }, { status: 400 });
  }

  const rowRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [attachmentRefId]);
  const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
  if (!rec) {
    return NextResponse.json({ error: "Attachment reference not found." }, { status: 404 });
  }
  if (rec.owner_user_id !== auth.user.userId) {
    return NextResponse.json({ error: "Forbidden: Cross-user attachment access denied." }, { status: 403 });
  }
  if (rec.status === "Deleted") {
    return NextResponse.json({ error: "Attachment has been deleted." }, { status: 410 });
  }

  if (rec.storage_provider.startsWith("cloudinary_auth_")) {
    const check = await verifyCloudinaryMailTempObject(rec).catch((e: any) => ({
      ok: false as const,
      error: e?.message || "Cloudinary verification failed.",
    }));
    if (check.ok === false) {
      await query(`UPDATE mail_temp_attachments SET status = 'Deleted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rec.id]).catch(() => {});
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    await query(
      `UPDATE mail_temp_attachments SET status = 'Uploaded', size_bytes = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [check.bytes, rec.id]
    );
    await logAudit(
      auth.user.userId,
      "MAIL_TEMP_ATTACHMENT_READY",
      { attachmentRefId: rec.id, bytes: check.bytes, filename: rec.original_filename },
      { actorName: auth.user.name, module: "mail", recordRef: rec.id, outcome: "SUCCESS" }
    );
    return NextResponse.json({
      success: true,
      attachmentRefId: rec.id,
      filename: rec.original_filename,
      contentType: rec.mime_type,
      sizeBytes: check.bytes,
    });
  }

  return NextResponse.json({
    success: rec.status === "Uploaded",
    attachmentRefId: rec.id,
    filename: rec.original_filename,
    contentType: rec.mime_type,
    sizeBytes: Number(rec.size_bytes),
  });
}
