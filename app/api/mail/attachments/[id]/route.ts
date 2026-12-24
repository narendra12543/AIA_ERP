import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import {
  deleteMailTempAttachmentObject,
  isMailTempAttachmentReferencedInDrafts,
  type MailTempAttachmentRow,
  readMailTempAttachmentBuffer,
} from "@/lib/mail-attachments";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const { id } = await context.params;
  const rowRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [id]);
  const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
  if (!rec || rec.status === "Deleted") {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  }
  if (rec.owner_user_id !== auth.user.userId) {
    return NextResponse.json({ error: "Forbidden: Cross-user attachment access denied." }, { status: 403 });
  }
  if (rec.status !== "Uploaded" && rec.status !== "Sent") {
    return NextResponse.json({ error: "Attachment upload is not complete." }, { status: 409 });
  }

  try {
    const buffer = await readMailTempAttachmentBuffer(rec);
    const inlineReq = req.nextUrl.searchParams.get("disposition") === "inline";
    const safeInlineTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
    const disposition = inlineReq && safeInlineTypes.has(rec.mime_type) ? "inline" : "attachment";
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": rec.mime_type,
        "Content-Length": String(buffer.length),
        "Content-Disposition": `${disposition}; filename="${rec.safe_filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to read attachment." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  await ensureV32EnterpriseSchema();

  const { id } = await context.params;
  const rowRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [id]);
  const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
  if (!rec) return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  if (rec.owner_user_id !== auth.user.userId) {
    return NextResponse.json({ error: "Forbidden: Cross-user attachment access denied." }, { status: 403 });
  }

  if (await isMailTempAttachmentReferencedInDrafts(rec.id)) {
    return NextResponse.json({ error: "Attachment is still referenced by a saved draft." }, { status: 409 });
  }

  await deleteMailTempAttachmentObject(rec);
  await query(`UPDATE mail_temp_attachments SET status = 'Deleted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rec.id]);
  await logAudit(auth.user.userId, "MAIL_TEMP_ATTACHMENT_DELETED", { attachmentRefId: rec.id }, { actorName: auth.user.name, module: "mail", recordRef: rec.id, outcome: "SUCCESS" });
  return NextResponse.json({ success: true });
}
