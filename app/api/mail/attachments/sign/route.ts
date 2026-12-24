import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import { authenticateRequest, checkOriginCsrf, checkRateLimit, extractTrustedIp, logAudit } from "@/lib/auth";
import { authorizeMailboxAction } from "@/lib/mail-auth";
import {
  createCloudinaryDirectUploadParams,
  getUserActiveMailTmpBytes,
  MAIL_MAX_FILE_BYTES,
  MAIL_MAX_TOTAL_BYTES,
  MAIL_USER_QUOTA_BYTES,
  validateMailAttachmentMeta,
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
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session cannot upload attachments." }, { status: 403 });
  }

  const ip = extractTrustedIp(req);
  const rl = await checkRateLimit(`mail_att_sign:${auth.user.userId}:${ip}`, 40);
  if (!rl.allowed) {
    return NextResponse.json({ error: `Rate limit exceeded. Try again in ${rl.waitSeconds}s.` }, { status: 429 });
  }

  await ensureV32EnterpriseSchema();

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const mailboxId = body.mailboxId ? String(body.mailboxId).trim().slice(0, 100) : null;
  if (mailboxId) {
    const gate = await authorizeMailboxAction(auth.user, mailboxId, "compose");
    if (gate.authorized === false) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }
  }

  const fileName = String(body.fileName || "");
  const mimeType = String(body.mimeType || "application/octet-stream");
  const sizeBytes = Number(body.sizeBytes || 0);

  const meta = validateMailAttachmentMeta({ fileName, mimeType, sizeBytes });
  if (meta.ok === false) {
    return NextResponse.json({ error: meta.error }, { status: 400 });
  }

  const usedBytes = await getUserActiveMailTmpBytes(auth.user.userId);
  if (usedBytes + sizeBytes > MAIL_USER_QUOTA_BYTES) {
    return NextResponse.json(
      {
        error: `Temporary mail attachment quota (${(MAIL_USER_QUOTA_BYTES / 1024 / 1024).toFixed(0)} MB) exceeded. Remove unused attachments or drafts first.`,
      },
      { status: 413 }
    );
  }

  const attachmentRefId = `mta_${Date.now()}_${crypto.randomBytes(8).toString("hex")}`;
  try {
    const signed = createCloudinaryDirectUploadParams({
      userId: auth.user.userId,
      ext: meta.ext,
      attachmentRefId,
    });

    const storageProvider = signed.mode === "cloudinary_direct" ? signed.storageProvider : "local_mail_tmp";
    const storageKey =
      signed.mode === "cloudinary_direct"
        ? signed.storageKey
        : `${attachmentRefId}_${crypto.randomBytes(6).toString("hex")}${meta.ext}`;

    await query(
      `INSERT INTO mail_temp_attachments (
         id, owner_user_id, mailbox_id, original_filename, safe_filename, mime_type, file_ext,
         size_bytes, storage_provider, storage_key, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PendingUpload')`,
      [
        attachmentRefId,
        auth.user.userId,
        mailboxId,
        meta.originalName,
        meta.safeName,
        meta.mime,
        meta.ext,
        Math.round(sizeBytes),
        storageProvider,
        storageKey,
      ]
    );

    await logAudit(
      auth.user.userId,
      "MAIL_TEMP_ATTACHMENT_SIGNED",
      { attachmentRefId, fileName: meta.safeName, sizeBytes, storageProvider },
      { actorName: auth.user.name, module: "mail", recordRef: attachmentRefId, outcome: "SUCCESS" }
    );

    if (signed.mode === "cloudinary_direct") {
      return NextResponse.json({
        mode: "cloudinary_direct",
        attachmentRefId,
        uploadUrl: signed.uploadUrl,
        fields: signed.fields,
        maxFileBytes: MAIL_MAX_FILE_BYTES,
        maxTotalBytes: MAIL_MAX_TOTAL_BYTES,
        safeFilename: meta.safeName,
      });
    }

    return NextResponse.json({
      mode: "local_direct",
      attachmentRefId,
      uploadUrl: "/api/mail/attachments/upload",
      fields: { attachmentRefId },
      maxFileBytes: MAIL_MAX_FILE_BYTES,
      maxTotalBytes: MAIL_MAX_TOTAL_BYTES,
      safeFilename: meta.safeName,
    });
  } catch (err: any) {
    console.error("[mail/attachments/sign] failed:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Failed to authorize attachment upload." }, { status: 500 });
  }
}
