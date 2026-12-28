import fs from "fs";
import path from "path";
import crypto from "crypto";
import { v2 as cloudinary } from "cloudinary";
import { query, isProduction } from "./db";
import { getValidatedCloudinaryCredentials } from "./credentials";
import { sanitizeUploadFilename } from "./private-files";

// Cloudinary Free Plan enforces a 10 MB (10,485,760 B including multipart boundaries) raw asset ceiling;
// 10,000,000 bytes (10 MB decimal) provides guaranteed envelope headroom while enforcing exact 10 MB pre-flight validation.
export const MAIL_MAX_FILE_BYTES = 10 * 1000 * 1000; // 10 MB per attachment
export const MAIL_MAX_TOTAL_BYTES =
  Math.max(10, Math.min(25, Number(process.env.MAIL_MAX_TOTAL_ATTACHMENT_MB || 15) || 15)) * 1024 * 1024; // 15 MB default
export const MAIL_USER_QUOTA_BYTES =
  Math.max(25, Number(process.env.MAIL_TEMP_QUOTA_MB || 50) || 50) * 1024 * 1024;

const ALLOWED_MAIL_EXT_MIME: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".dwg": ["image/vnd.dwg", "image/x-dwg", "application/acad", "application/x-acad", "application/dwg", "application/x-dwg", "application/autocad_dwg"],
  ".png": ["image/png"],
  ".jpg": ["image/jpeg", "image/jpg"],
  ".jpeg": ["image/jpeg", "image/jpg"],
  ".webp": ["image/webp"],
  ".csv": ["text/csv", "application/vnd.ms-excel", "text/plain"],
  ".txt": ["text/plain"],
  ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip", "application/octet-stream"],
  ".xls": ["application/vnd.ms-excel", "application/octet-stream"],
  ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip", "application/octet-stream"],
  ".doc": ["application/msword", "application/octet-stream"],
  ".pptx": ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "application/zip", "application/octet-stream"],
  ".ppt": ["application/vnd.ms-powerpoint", "application/octet-stream"],
};

const BLOCKED_MAIL_EXTS = new Set([
  ".exe", ".bat", ".cmd", ".sh", ".ps1", ".vbs", ".js", ".mjs", ".cjs", ".ts",
  ".html", ".htm", ".svg", ".php", ".py", ".rb", ".msi", ".dll", ".scr", ".com", ".pif",
]);

export interface MailTempAttachmentRow {
  id: string;
  owner_user_id: string;
  mailbox_id: string | null;
  original_filename: string;
  safe_filename: string;
  mime_type: string;
  file_ext: string;
  size_bytes: number;
  sha256_hash: string;
  storage_provider: string;
  storage_key: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export function getMailTmpLocalDir(): string {
  return path.resolve(process.cwd(), "storage_uploads", "private_mail_tmp");
}

export function validateMailAttachmentMeta(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}):
  | { ok: true; originalName: string; safeName: string; ext: string; mime: string }
  | { ok: false; error: string } {
  const originalName = path.basename(String(params.fileName || "attachment")).replace(/[\r\n\0]/g, "").slice(0, 220) || "attachment";
  const safeName = sanitizeUploadFilename(originalName);
  const ext = path.extname(safeName).toLowerCase();
  const mime = String(params.mimeType || "application/octet-stream").split(";")[0].trim().toLowerCase();

  if (!ext || BLOCKED_MAIL_EXTS.has(ext) || !ALLOWED_MAIL_EXT_MIME[ext]) {
    return {
      ok: false,
      error: `Unsupported or blocked attachment type (${ext || "unknown"}). Allowed: PDF, DWG, DOC/DOCX, XLS/XLSX, CSV, TXT, PPT/PPTX, PNG, JPG, WebP.`,
    };
  }
  if (mime && !ALLOWED_MAIL_EXT_MIME[ext].includes(mime) && mime !== "application/octet-stream") {
    return {
      ok: false,
      error: `Declared MIME type (${mime}) does not match extension ${ext}.`,
    };
  }
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return { ok: false, error: "Attachment cannot be empty." };
  }
  if (params.sizeBytes > MAIL_MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `${originalName} (${(params.sizeBytes / 1_000_000).toFixed(2)} MB) exceeds the ${(MAIL_MAX_FILE_BYTES / 1_000_000).toFixed(0)} MB per-file attachment limit.`,
    };
  }
  return { ok: true, originalName, safeName, ext, mime: mime || ALLOWED_MAIL_EXT_MIME[ext][0] };
}

export function validateMailAttachmentBufferSignature(ext: string, buf: Buffer): { ok: true } | { ok: false; error: string } {
  if (buf.length === 0) return { ok: false, error: "Attachment file is empty." };
  if (buf.length > MAIL_MAX_FILE_BYTES) {
    return { ok: false, error: `Verified file size exceeds ${(MAIL_MAX_FILE_BYTES / 1_000_000).toFixed(0)} MB limit.` };
  }
  // Only recognise binary AutoCAD drawings. Never render DWG inline.
  if (ext === ".dwg" && (buf.length < 32 || !/^AC10(?:09|12|14|15|18|21|24|27|32)$/.test(buf.subarray(0, 6).toString("latin1")))) {
    return { ok: false, error: "Invalid or unsupported DWG header." };
  }
  if (ext === ".pdf" && buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return { ok: false, error: "Invalid PDF signature." };
  }
  if (ext === ".png" && !(buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
    return { ok: false, error: "Invalid PNG signature." };
  }
  if ((ext === ".jpg" || ext === ".jpeg") && !(buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) {
    return { ok: false, error: "Invalid JPEG signature." };
  }
  if (
    ext === ".webp" &&
    !(buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP")
  ) {
    return { ok: false, error: "Invalid WebP signature." };
  }
  if ((ext === ".xlsx" || ext === ".docx" || ext === ".pptx") && !(buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) {
    return { ok: false, error: `Invalid Office OpenXML signature for ${ext}.` };
  }
  if ((ext === ".xls" || ext === ".doc" || ext === ".ppt") && !(buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)) {
    return { ok: false, error: `Invalid Office binary signature for ${ext}.` };
  }
  if ((ext === ".csv" || ext === ".txt") && buf.includes(0x00)) {
    return { ok: false, error: `Binary NUL bytes rejected in ${ext} attachment.` };
  }
  return { ok: true };
}

export async function getUserActiveMailTmpBytes(userId: string): Promise<number> {
  const res = await query(
    `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used
     FROM mail_temp_attachments
     WHERE owner_user_id = $1 AND status IN ('PendingUpload', 'Uploaded') AND expires_at > NOW()`,
    [userId]
  ).catch(() => null);
  return Number(res?.rows?.[0]?.used || 0);
}

export function createCloudinaryDirectUploadParams(params: {
  userId: string;
  ext: string;
  attachmentRefId: string;
}):
  | {
      mode: "cloudinary_direct";
      uploadUrl: string;
      storageProvider: string;
      storageKey: string;
      fields: {
        api_key: string;
        timestamp: number;
        signature: string;
        overwrite: "true";
        public_id: string;
        type: "authenticated";
      };
    }
  | { mode: "local_direct" } {
  const forceLocal = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase() === "local";
  const cfg = getValidatedCloudinaryCredentials();
  if (forceLocal || !cfg.configured) {
    if (isProduction && process.env.VERCEL === "1") {
      throw new Error("Private mail attachment storage requires valid Cloudinary configuration in Vercel production.");
    }
    return { mode: "local_direct" };
  }

  const isImage = [".png", ".jpg", ".jpeg", ".webp"].includes(params.ext.toLowerCase());
  const resourceType = isImage ? "image" : "raw";
  const safeUserSeg = params.userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  const randToken = crypto.randomBytes(10).toString("hex");
  const publicId = `${cfg.privateFolder}/mail_tmp/${safeUserSeg}/${params.attachmentRefId}_${randToken}${isImage ? "" : params.ext}`;
  const timestamp = Math.floor(Date.now() / 1000);

  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
    secure: true,
  });

  // The browser posts these exact values as multipart fields for raw and image uploads.
  const signedFields = { overwrite: "true", public_id: publicId, timestamp, type: "authenticated" } as const;
  const signature = cloudinary.utils.api_sign_request({ ...signedFields }, cfg.apiSecret);

  return {
    mode: "cloudinary_direct",
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/upload`,
    storageProvider: `cloudinary_auth_${resourceType}`,
    storageKey: `${publicId}|${isImage ? params.ext.replace(".", "") : ""}`,
    fields: {
      api_key: cfg.apiKey,
      ...signedFields,
      signature,
    },
  };
}

export async function verifyCloudinaryMailTempObject(rec: MailTempAttachmentRow): Promise<{ ok: true; bytes: number } | { ok: false; error: string }> {
  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) return { ok: false, error: "Cloudinary credentials unavailable on server." };
  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
    secure: true,
  });
  const resourceType = rec.storage_provider === "cloudinary_auth_image" ? "image" : "raw";
  const [publicId] = String(rec.storage_key || "").split("|");
  if (!publicId) return { ok: false, error: "Invalid attachment storage key." };

  const info = await cloudinary.api.resource(publicId, {
    resource_type: resourceType,
    type: "authenticated",
  });
  const actualBytes = Number(info?.bytes || 0);
  if (!Number.isFinite(actualBytes) || actualBytes <= 0) {
    return { ok: false, error: "Uploaded attachment object is empty or missing." };
  }
  if (actualBytes > MAIL_MAX_FILE_BYTES) {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: "authenticated" }).catch(() => {});
    return { ok: false, error: `Uploaded attachment (${(actualBytes / 1_000_000).toFixed(2)} MB) exceeded server 10 MB limit.` };
  }
  return { ok: true, bytes: actualBytes };
}

export async function readMailTempAttachmentBuffer(rec: MailTempAttachmentRow): Promise<Buffer> {
  if (rec.storage_provider === "local_mail_tmp") {
    const dir = getMailTmpLocalDir();
    const fullPath = path.resolve(dir, path.basename(rec.storage_key));
    if (!fullPath.startsWith(dir) || !fs.existsSync(fullPath)) {
      throw new Error("Temporary attachment not found on server storage.");
    }
    return fs.readFileSync(fullPath);
  }

  if (rec.storage_provider.startsWith("cloudinary_auth_")) {
    const cfg = getValidatedCloudinaryCredentials();
    if (!cfg.configured) throw new Error("Cloudinary credentials missing.");
    cloudinary.config({
      cloud_name: cfg.cloudName,
      api_key: cfg.apiKey,
      api_secret: cfg.apiSecret,
      secure: true,
    });
    const resourceType = rec.storage_provider === "cloudinary_auth_image" ? "image" : "raw";
    const [publicId, fmt] = String(rec.storage_key || "").split("|");
    const effectiveFmt = resourceType === "image" ? fmt || rec.file_ext.replace(".", "") : fmt || "";
    const signedUrl = cloudinary.utils.private_download_url(publicId, effectiveFmt, {
      resource_type: resourceType,
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 120,
    });
    const resp = await fetch(signedUrl, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!resp.ok) throw new Error(`Private attachment fetch failed (HTTP ${resp.status}).`);
    return Buffer.from(await resp.arrayBuffer());
  }

  throw new Error(`Unsupported mail attachment storage provider: ${rec.storage_provider}`);
}

export async function deleteMailTempAttachmentObject(rec: { storage_provider: string; storage_key: string }): Promise<void> {
  try {
    if (rec.storage_provider === "local_mail_tmp") {
      const dir = getMailTmpLocalDir();
      const fullPath = path.resolve(dir, path.basename(rec.storage_key));
      if (fullPath.startsWith(dir) && fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
      return;
    }
    if (rec.storage_provider.startsWith("cloudinary_auth_")) {
      const cfg = getValidatedCloudinaryCredentials();
      if (!cfg.configured) return;
      cloudinary.config({
        cloud_name: cfg.cloudName,
        api_key: cfg.apiKey,
        api_secret: cfg.apiSecret,
        secure: true,
      });
      const resourceType = rec.storage_provider === "cloudinary_auth_image" ? "image" : "raw";
      const [publicId] = String(rec.storage_key || "").split("|");
      if (publicId) {
        await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: "authenticated" }).catch(() => {});
      }
    }
  } catch {
    // Non-fatal orphan cleanup
  }
}

export async function isMailTempAttachmentReferencedInDrafts(attachmentRefId: string): Promise<boolean> {
  const res = await query(
    `SELECT 1 FROM email_drafts WHERE COALESCE(attachments::text, '') LIKE $1 LIMIT 1`,
    [`%${attachmentRefId}%`]
  ).catch(() => null);
  return Boolean(res && res.rows.length > 0);
}

export async function cleanupUnusedMailTempAttachments(ids: string[]): Promise<void> {
  for (const id of ids) {
    if (!id) continue;
    const stillUsed = await isMailTempAttachmentReferencedInDrafts(id);
    if (stillUsed) continue;
    const rowRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [id]).catch(() => null);
    const rec = rowRes?.rows?.[0] as MailTempAttachmentRow | undefined;
    if (!rec) continue;
    await deleteMailTempAttachmentObject(rec);
    await query(`UPDATE mail_temp_attachments SET status = 'Deleted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]).catch(() => {});
  }
  // Best-effort sweep of expired (>24h) unreferenced temporary files
  const expired = await query(
    `SELECT * FROM mail_temp_attachments WHERE status IN ('PendingUpload', 'Uploaded', 'Sent') AND expires_at < NOW() LIMIT 20`,
    []
  ).catch(() => ({ rows: [] }));
  for (const rec of (expired?.rows || []) as MailTempAttachmentRow[]) {
    if (await isMailTempAttachmentReferencedInDrafts(rec.id)) continue;
    await deleteMailTempAttachmentObject(rec);
    await query(`UPDATE mail_temp_attachments SET status = 'Deleted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rec.id]).catch(() => {});
  }
}
