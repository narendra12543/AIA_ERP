import fs from "fs";
import path from "path";
import crypto from "crypto";
import { v2 as cloudinary } from "cloudinary";
import { query, isProduction } from "./db";
import { getValidatedCloudinaryCredentials } from "./credentials";

export const MAX_PRIVATE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per upload
export const DEFAULT_WORKSPACE_STORAGE_QUOTA_BYTES =
  Math.max(50, Number(process.env.CONNECT_STORAGE_QUOTA_MB || 500) || 500) * 1024 * 1024;

const ALLOWED_EXT_MIME_MAP: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".png": ["image/png"],
  ".jpg": ["image/jpeg", "image/jpg"],
  ".jpeg": ["image/jpeg", "image/jpg"],
  ".webp": ["image/webp"],
  ".csv": ["text/csv", "application/vnd.ms-excel", "text/plain"],
  ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip", "application/octet-stream"],
  ".xls": ["application/vnd.ms-excel", "application/octet-stream"],
  ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip", "application/octet-stream"],
  ".doc": ["application/msword", "application/octet-stream"],
};

const BLOCKED_EXTENSIONS = new Set([
  ".exe", ".bat", ".cmd", ".sh", ".ps1", ".vbs", ".js", ".mjs", ".cjs", ".ts",
  ".html", ".htm", ".svg", ".php", ".py", ".rb", ".msi", ".dll", ".scr", ".com", ".pif",
]);

export function sanitizeUploadFilename(rawName: string): string {
  const base = path.basename(String(rawName || "file")).replace(/[^\w.\- ()]/g, "_").trim();
  const collapsed = base.replace(/\.{2,}/g, ".").replace(/^[.\-_]+/, "");
  return (collapsed || "attachment").slice(0, 180);
}

export function validatePrivateFileUpload(params: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): { ok: true; ext: string; mime: string; safeName: string } | { ok: false; error: string } {
  const safeName = sanitizeUploadFilename(params.fileName);
  const ext = path.extname(safeName).toLowerCase();
  const mime = String(params.mimeType || "").split(";")[0].trim().toLowerCase();

  if (!ext || BLOCKED_EXTENSIONS.has(ext) || !ALLOWED_EXT_MIME_MAP[ext]) {
    return {
      ok: false,
      error: `Unsupported or unsafe file type (${ext || "unknown"}). Allowed: PDF, XLSX, XLS, CSV, DOC, DOCX, PNG, JPG, JPEG, WebP.`,
    };
  }
  if (!mime || (mime && !ALLOWED_EXT_MIME_MAP[ext].includes(mime) && mime !== "application/octet-stream")) {
    return {
      ok: false,
      error: `Declared MIME type (${mime || "empty"}) does not match ${ext}.`,
    };
  }
  if (params.buffer.length === 0) {
    return { ok: false, error: "File is empty." };
  }
  if (params.buffer.length > MAX_PRIVATE_FILE_BYTES) {
    return { ok: false, error: "File exceeds 10 MB per-attachment security limit." };
  }

  const b = params.buffer;
  // Verify actual magic signature
  if (ext === ".pdf") {
    if (b.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return { ok: false, error: "Invalid PDF signature. Upload rejected." };
    }
  } else if (ext === ".png") {
    if (!(b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) {
      return { ok: false, error: "Invalid PNG signature." };
    }
  } else if (ext === ".jpg" || ext === ".jpeg") {
    if (!(b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) {
      return { ok: false, error: "Invalid JPEG signature." };
    }
  } else if (ext === ".webp") {
    if (!(b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP")) {
      return { ok: false, error: "Invalid WebP signature." };
    }
  } else if (ext === ".xlsx" || ext === ".docx") {
    if (!(b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)) {
      return { ok: false, error: `Invalid Office OpenXML signature for ${ext}.` };
    }
  } else if (ext === ".xls" || ext === ".doc") {
    if (!(b.length >= 4 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0)) {
      return { ok: false, error: `Invalid Office document signature for ${ext}.` };
    }
  } else if (ext === ".csv") {
    // Reject NUL bytes and HTML/script signatures in CSV
    if (b.includes(0x00)) {
      return { ok: false, error: "Binary NUL bytes rejected in CSV upload." };
    }
    const sample = b.subarray(0, 2048).toString("utf8").trim().toLowerCase();
    if (sample.includes("<script") || sample.startsWith("<!doctype html") || sample.startsWith("<html")) {
      return { ok: false, error: "Active HTML/script payload rejected inside CSV upload." };
    }
  }

  const canonicalMime =
    ext === ".pdf"
      ? "application/pdf"
      : ext === ".png"
      ? "image/png"
      : ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".webp"
      ? "image/webp"
      : ext === ".csv"
      ? "text/csv"
      : ALLOWED_EXT_MIME_MAP[ext][0];

  return { ok: true, ext, mime: canonicalMime, safeName };
}

function getCloudinaryCredentials() {
  const cfg = getValidatedCloudinaryCredentials();
  return {
    configured: cfg.configured,
    hasPlaceholder: cfg.hasPlaceholder,
    placeholderFields: cfg.placeholderFields,
    missingFields: cfg.missingFields,
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    apiSecret: cfg.apiSecret,
    folder: cfg.privateFolder,
  };
}

function getLocalVaultDir(): string {
  return path.resolve(process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), "storage_uploads"), "private_connect");
}

export async function getWorkspaceStorageUsage(workspaceId: string): Promise<{
  fileCount: number;
  usedBytes: number;
  quotaBytes: number;
}> {
  try {
    const res = await query(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(size_bytes), 0)::bigint AS bytes
       FROM connect_files
       WHERE workspace_id = $1`,
      [workspaceId]
    );
    return {
      fileCount: Number(res?.rows[0]?.cnt || 0),
      usedBytes: Number(res?.rows[0]?.bytes || 0),
      quotaBytes: DEFAULT_WORKSPACE_STORAGE_QUOTA_BYTES,
    };
  } catch {
    return { fileCount: 0, usedBytes: 0, quotaBytes: DEFAULT_WORKSPACE_STORAGE_QUOTA_BYTES };
  }
}

export interface StoredPrivateFileRecord {
  id: string;
  workspace_id: string;
  owner_user_id: string;
  source_module: string;
  source_record_id?: string | null;
  original_name: string;
  safe_name: string;
  mime_type: string;
  file_ext: string;
  size_bytes: number;
  sha256_hash: string;
  storage_provider: string;
  storage_key: string;
  is_private: boolean;
  malware_scan_status: string;
  data_classification?: "Internal" | "Confidential" | "Restricted" | string;
  metadata?: Record<string, any>;
  created_at: string;
}

/**
 * Store a validated private file (deduplicated per workspace via SHA-256).
 * In production/Vercel: uses Cloudinary `type: 'authenticated'` (NEVER public CDN URLs).
 * In local dev/testing without Cloudinary: stores inside `storage_uploads/private_connect` (outside `public/`).
 */
export async function storePrivateFile(params: {
  workspaceId: string;
  ownerUserId: string;
  sourceModule:
    | "connect"
    | "report"
    | "calendar"
    | "expense"
    | "finance"
    | "procurement"
    | "reimbursement"
    | "asset"
    | "quotation";
  sourceRecordId?: string | null;
  fileName: string;
  mimeType: string;
  ext: string;
  buffer: Buffer;
  dataClassification?: "Internal" | "Confidential" | "Restricted";
  metadata?: Record<string, unknown>;
}): Promise<StoredPrivateFileRecord> {
  const usage = await getWorkspaceStorageUsage(params.workspaceId);
  if (usage.usedBytes + params.buffer.length > usage.quotaBytes) {
    throw new Error("Workspace private storage quota exceeded. Ask Administrator to review file retention.");
  }

  const sha256Hash = crypto.createHash("sha256").update(params.buffer).digest("hex");

  const classificationRank: Record<string, number> = { Internal: 1, Confidential: 2, Restricted: 3 };
  const requestedClass: "Internal" | "Confidential" | "Restricted" =
    params.dataClassification && classificationRank[params.dataClassification]
      ? params.dataClassification
      : ["report", "finance", "procurement", "quotation"].includes(params.sourceModule)
      ? "Confidential"
      : "Internal";

  // Physical deduplication within same workspace: reuse storage_key if identical binary exists, NEVER downgrading classification
  const existingPhysical = await query(
    `SELECT storage_provider, storage_key, COALESCE(data_classification, 'Internal') AS data_classification
     FROM connect_files
     WHERE workspace_id = $1 AND sha256_hash = $2 AND is_private = true
     LIMIT 1`,
    [params.workspaceId, sha256Hash]
  ).catch(() => null);

  let effectiveClass: "Internal" | "Confidential" | "Restricted" = requestedClass;
  if (existingPhysical?.rows?.[0]?.data_classification) {
    const existingClass = String(existingPhysical.rows[0].data_classification);
    if ((classificationRank[existingClass] || 1) > (classificationRank[requestedClass] || 1)) {
      effectiveClass = existingClass as "Internal" | "Confidential" | "Restricted";
    }
  }

  let storageProvider = "";
  let storageKey = "";

  if (existingPhysical && existingPhysical.rows.length > 0) {
    const row = existingPhysical.rows[0];
    if (
      row.storage_provider !== "local_private" ||
      fs.existsSync(path.resolve(getLocalVaultDir(), path.basename(row.storage_key)))
    ) {
      storageProvider = row.storage_provider;
      storageKey = row.storage_key;
    }
  }

  if (!storageKey) {
    const cloudCfg = getCloudinaryCredentials();
    const forceLocal = (process.env.STORAGE_PROVIDER || "").trim().toLowerCase() === "local";

    if (!forceLocal && cloudCfg.configured) {
      cloudinary.config({
        cloud_name: cloudCfg.cloudName,
        api_key: cloudCfg.apiKey,
        api_secret: cloudCfg.apiSecret,
        secure: true,
      });
      const isImage = [".png", ".jpg", ".jpeg", ".webp"].includes(params.ext);
      const resourceType = isImage ? "image" : "raw";
      const publicId = `${cloudCfg.folder}/${params.workspaceId}/${sha256Hash.slice(0, 24)}_${crypto.randomBytes(4).toString("hex")}${isImage ? "" : params.ext}`;
      const res = await new Promise<any>((resolve, reject) => {
        const up = cloudinary.uploader.upload_stream(
          {
            public_id: publicId,
            resource_type: resourceType,
            type: "authenticated",
            access_mode: "authenticated",
          },
          (err, result) => {
            if (err || !result) reject(err || new Error("Cloudinary upload returned empty result."));
            else resolve(result);
          }
        );
        up.end(params.buffer);
      });
      storageProvider = `cloudinary_auth_${resourceType}`;
      storageKey = `${res.public_id}|${isImage ? res.format || params.ext.replace(".", "") : ""}`;
    } else {
      if (isProduction && process.env.VERCEL === "1") {
        const fieldsHint =
          cloudCfg.placeholderFields.length > 0
            ? ` Placeholder variable(s): ${cloudCfg.placeholderFields.join(", ")}.`
            : cloudCfg.missingFields.length > 0
            ? ` Missing variable(s): ${cloudCfg.missingFields.join(", ")}.`
            : "";
        throw new Error(
          cloudCfg.hasPlaceholder
            ? `Private attachment storage rejected placeholder Cloudinary credentials.${fieldsHint} Configure real Cloudinary credentials in Vercel Production environment settings.`
            : `Private attachment storage requires valid Cloudinary configuration in Vercel production.${fieldsHint}`
        );
      }
      const dir = getLocalVaultDir();
      fs.mkdirSync(dir, { recursive: true });
      const fileToken = `${Date.now()}_${sha256Hash.slice(0, 16)}_${sanitizeUploadFilename(params.fileName)}`;
      const fullPath = path.resolve(dir, fileToken);
      if (!fullPath.startsWith(dir)) {
        throw new Error("Invalid storage path.");
      }
      fs.writeFileSync(fullPath, params.buffer);
      storageProvider = "local_private";
      storageKey = fileToken;
    }
  }

  const fileId = `cfile_${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
  const ins = await query(
    `INSERT INTO connect_files (
       id, workspace_id, owner_user_id, source_module, source_record_id,
       original_name, safe_name, mime_type, file_ext, size_bytes, sha256_hash,
       storage_provider, storage_key, storage_url, is_private, malware_scan_status, data_classification, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULL,true,'not_scanned',$14,$15::jsonb)
     RETURNING *`,
    [
      fileId,
      params.workspaceId,
      params.ownerUserId,
      params.sourceModule,
      params.sourceRecordId || null,
      params.fileName.slice(0, 250),
      sanitizeUploadFilename(params.fileName),
      params.mimeType,
      params.ext,
      params.buffer.length,
      sha256Hash,
      storageProvider,
      storageKey,
      effectiveClass,
      JSON.stringify(params.metadata || {}),
    ]
  );

  return ins?.rows[0] as StoredPrivateFileRecord;
}

/**
 * Stream private file bytes strictly server-side after caller has verified authorization.
 */
export async function readPrivateFileBuffer(file: StoredPrivateFileRecord): Promise<Buffer> {
  if (file.storage_provider === "local_private") {
    const dir = getLocalVaultDir();
    const fullPath = path.resolve(dir, path.basename(file.storage_key));
    if (!fullPath.startsWith(dir) || !fs.existsSync(fullPath)) {
      throw new Error("Private file not found in local vault.");
    }
    return fs.readFileSync(fullPath);
  }

  if (file.storage_provider.startsWith("cloudinary_auth_")) {
    const cloudCfg = getCloudinaryCredentials();
    if (!cloudCfg.configured) {
      throw new Error("Cloudinary credentials missing to retrieve private asset.");
    }
    cloudinary.config({
      cloud_name: cloudCfg.cloudName,
      api_key: cloudCfg.apiKey,
      api_secret: cloudCfg.apiSecret,
      secure: true,
    });
    const resourceType = file.storage_provider === "cloudinary_auth_image" ? "image" : "raw";
    const [publicId, fmt] = file.storage_key.split("|");
    const effectiveFmt = resourceType === "image" ? fmt || file.file_ext.replace(".", "") : fmt || "";
    const signedUrl = cloudinary.utils.private_download_url(publicId, effectiveFmt, {
      resource_type: resourceType,
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 120,
    });
    const resp = await fetch(signedUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!resp.ok) {
      throw new Error(`Private storage returned HTTP ${resp.status}.`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  throw new Error(`Unsupported private storage provider: ${file.storage_provider}`);
}

/**
 * Remove the underlying local or Cloudinary private object once no DB metadata rows reference it.
 */
export async function deletePrivateFileBlobIfUnreferenced(file: {
  id: string;
  storage_provider: string;
  storage_key: string;
}): Promise<void> {
  try {
    const refRes = await query(
      `SELECT 1 FROM connect_files WHERE id <> $1 AND storage_provider = $2 AND storage_key = $3 LIMIT 1`,
      [file.id, file.storage_provider, file.storage_key]
    );
    if (refRes && refRes.rows.length > 0) return;

    if (file.storage_provider === "local_private") {
      const dir = getLocalVaultDir();
      const fullPath = path.resolve(dir, path.basename(file.storage_key));
      if (fullPath.startsWith(dir) && fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
      return;
    }

    if (file.storage_provider.startsWith("cloudinary_auth_")) {
      const cloudCfg = getCloudinaryCredentials();
      if (!cloudCfg.configured) return;
      cloudinary.config({
        cloud_name: cloudCfg.cloudName,
        api_key: cloudCfg.apiKey,
        api_secret: cloudCfg.apiSecret,
        secure: true,
      });
      const resourceType = file.storage_provider === "cloudinary_auth_image" ? "image" : "raw";
      const [publicId] = String(file.storage_key || "").split("|");
      if (publicId) {
        await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: "authenticated" }).catch(() => {});
      }
    }
  } catch {
    // Non-fatal orphan storage cleanup
  }
}
