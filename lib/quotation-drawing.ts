import crypto from "crypto";
import { v2 as cloudinary } from "cloudinary";
import { query, initDb, isDbConfigured } from "./db";
import { getValidatedCloudinaryCredentials } from "./credentials";
import {
  MAX_PRIVATE_FILE_BYTES,
  StoredPrivateFileRecord,
  readPrivateFileBuffer,
  sanitizeUploadFilename,
  storePrivateFile,
  validatePrivateFileUpload,
} from "./private-files";
import { getQuotationActionScope, normalizeRole } from "./permissions";

export const QUOTATION_DRAWING_MAX_BYTES = MAX_PRIVATE_FILE_BYTES; // 10 MB

const ALLOWED_IMAGE_EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const EXT_FROM_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
};

function getDrawingSigningKey(): Buffer {
  const raw = (process.env.SETTINGS_ENCRYPTION_KEY || "").trim();
  if (process.env.NODE_ENV === "production" && !raw && process.env.VERCEL === "1") {
    throw new Error("SETTINGS_ENCRYPTION_KEY is required in Vercel production.");
  }
  const secret = raw || "aven-erp-local-dev-encryption-key-v1";
  return crypto.createHash("sha256").update(`aven-quote-drawing-v1:${secret}`).digest();
}

export function buildQuotationDrawingRef(fileId: string): string {
  return `/api/quotes/drawing?id=${encodeURIComponent(fileId)}`;
}

export function extractQuotationDrawingId(rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/api/quotes/drawing?")) return null;
  try {
    const parsed = new URL(trimmed, "https://local.invalid");
    const id = parsed.searchParams.get("id")?.trim() || "";
    if (!/^[a-zA-Z0-9_-]{8,96}$/.test(id)) return null;
    return id;
  } catch {
    return null;
  }
}

export function isQuotationDrawingImageAllowed(ext: string, mimeType: string): boolean {
  const e = ext.toLowerCase();
  const expectedMime = ALLOWED_IMAGE_EXT_MIME[e];
  if (!expectedMime) return false;
  const normMime = (mimeType || "").trim().toLowerCase();
  if (!normMime || normMime === "application/octet-stream") return true;
  if (e === ".jpg" || e === ".jpeg") {
    return normMime === "image/jpeg" || normMime === "image/jpg";
  }
  return normMime === expectedMime;
}

export function isCloudinaryDrawingDirectEnabled(): boolean {
  if ((process.env.STORAGE_PROVIDER || "").trim().toLowerCase() === "local") {
    return false;
  }
  const cfg = getValidatedCloudinaryCredentials();
  return cfg.configured;
}

export function normalizeDrawingExtAndMime(params: {
  fileName?: string;
  mimeType?: string;
}): { ok: true; ext: string; mimeType: string; safeName: string } | { ok: false; error: string } {
  const safeName = sanitizeUploadFilename(params.fileName || "drawing.png");
  const rawMime = (params.mimeType || "").trim().toLowerCase();
  const rawDotIdx = safeName.lastIndexOf(".");
  let ext = rawDotIdx >= 0 ? safeName.slice(rawDotIdx).toLowerCase() : "";
  if (!ext || !ALLOWED_IMAGE_EXT_MIME[ext]) {
    ext = EXT_FROM_MIME[rawMime] || "";
  }
  if (!ext || !ALLOWED_IMAGE_EXT_MIME[ext]) {
    return { ok: false, error: "Only PNG, JPG, JPEG, and WebP design drawings are supported." };
  }
  const canonicalMime = ALLOWED_IMAGE_EXT_MIME[ext];
  if (!isQuotationDrawingImageAllowed(ext, rawMime || canonicalMime)) {
    return { ok: false, error: `Unsupported image MIME type (${rawMime || "unknown"}).` };
  }
  const baseNoExt = rawDotIdx > 0 ? safeName.slice(0, rawDotIdx) : safeName;
  const normalizedName = baseNoExt.endsWith(ext) ? baseNoExt : `${baseNoExt}${ext}`;
  return { ok: true, ext, mimeType: canonicalMime, safeName: normalizedName };
}

export interface SignedUploadTokenPayload {
  fileId: string;
  userId: string;
  quoteId: string | null;
  publicId: string;
  expectedSize: number;
  ext: string;
  mimeType: string;
  safeName: string;
  sha256: string | null;
  exp: number;
}

export function signQuotationDrawingUploadToken(payload: SignedUploadTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getDrawingSigningKey()).update(`upload:${encoded}`).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyQuotationDrawingUploadToken(token: string): SignedUploadTokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac("sha256", getDrawingSigningKey())
    .update(`upload:${encoded}`)
    .digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedUploadTokenPayload;
    if (!parsed || typeof parsed.fileId !== "string" || typeof parsed.userId !== "string") return null;
    if (!Number.isFinite(parsed.exp) || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signQuotationDrawingExportToken(fileId: string, ttlMs = 120_000): { exp: number; sig: string } {
  const exp = Date.now() + Math.min(Math.max(ttlMs, 15_000), 180_000);
  const sig = crypto
    .createHmac("sha256", getDrawingSigningKey())
    .update(`export:${fileId}:${exp}`)
    .digest("base64url");
  return { exp, sig };
}

export function verifyQuotationDrawingExportToken(fileId: string, expRaw: string, sig: string): boolean {
  const exp = Number(expRaw);
  if (!fileId || !sig || !Number.isFinite(exp)) return false;
  if (Date.now() > exp || exp - Date.now() > 180_000) return false;
  const expected = crypto
    .createHmac("sha256", getDrawingSigningKey())
    .update(`export:${fileId}:${exp}`)
    .digest("base64url");
  const actualBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export async function findOwnedQuotationDrawingBySha256(
  userId: string,
  sha256: string | null | undefined
): Promise<StoredPrivateFileRecord | null> {
  if (!sha256 || !/^[a-f0-9]{64}$/i.test(sha256) || !isDbConfigured()) return null;
  await initDb();
  const res = await query(
    `SELECT id, workspace_id, owner_user_id, source_module, source_record_id,
            original_name, safe_name, mime_type, file_ext, size_bytes, sha256_hash,
            storage_provider, storage_key, storage_url, is_private, malware_scan_status, metadata,
            COALESCE(data_classification, 'Confidential') AS data_classification, created_at
     FROM connect_files
     WHERE workspace_id = $1
       AND owner_user_id = $2
       AND source_module = 'quotation'
       AND sha256_hash = $3
       AND is_private = true
     LIMIT 1`,
    [`qdraw_${userId}`, userId, sha256.toLowerCase()]
  );
  return (res.rows[0] as StoredPrivateFileRecord | undefined) || null;
}

export function createCloudinaryQuotationDrawingUploadParams(params: {
  userId: string;
  quoteId?: string | null;
  fileName?: string;
  mimeType?: string;
  sizeBytes: number;
  sha256?: string | null;
}) {
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0 || params.sizeBytes > QUOTATION_DRAWING_MAX_BYTES) {
    throw new Error("Design drawing size must be between 1 byte and 10 MB.");
  }
  const norm = normalizeDrawingExtAndMime({ fileName: params.fileName, mimeType: params.mimeType });
  if (norm.ok === false) {
    throw new Error(norm.error);
  }
  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) {
    throw new Error("Cloudinary private storage is not configured.");
  }

  const fileId = `qdrw_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  const publicId = `${cfg.privateFolder}/quotation_drawings/${params.userId}/${fileId}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = cloudinary.utils.api_sign_request(
    {
      overwrite: "true",
      public_id: publicId,
      timestamp,
      type: "authenticated",
    },
    cfg.apiSecret
  );

  const uploadToken = signQuotationDrawingUploadToken({
    fileId,
    userId: params.userId,
    quoteId: params.quoteId ? String(params.quoteId).trim() : null,
    publicId,
    expectedSize: Math.round(params.sizeBytes),
    ext: norm.ext,
    mimeType: norm.mimeType,
    safeName: norm.safeName,
    sha256: params.sha256 && /^[a-f0-9]{64}$/i.test(params.sha256) ? params.sha256.toLowerCase() : null,
    exp: Date.now() + 10 * 60_000,
  });

  return {
    mode: "cloudinary_direct" as const,
    fileId,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`,
    uploadToken,
    formFields: {
      api_key: cfg.apiKey,
      timestamp: String(timestamp),
      signature,
      public_id: publicId,
      overwrite: "true",
      type: "authenticated",
    },
  };
}

export async function finalizeCloudinaryQuotationDrawingUpload(params: {
  userId: string;
  fileId: string;
  uploadToken: string;
  quoteId?: string | null;
  sha256?: string | null;
}): Promise<StoredPrivateFileRecord> {
  const tokenData = verifyQuotationDrawingUploadToken(params.uploadToken);
  if (!tokenData || tokenData.userId !== params.userId || tokenData.fileId !== params.fileId) {
    throw new Error("Invalid or expired drawing upload token.");
  }

  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) {
    throw new Error("Cloudinary configuration missing.");
  }
  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
  });

  const resource = await cloudinary.api.resource(tokenData.publicId, {
    resource_type: "image",
    type: "authenticated",
  });

  const actualBytes = Number(resource?.bytes || 0);
  const actualFormat = String(resource?.format || tokenData.ext.replace(".", "")).toLowerCase();
  const actualVersion = Number(resource?.version || 0) || undefined;
  const resourceExt = `.${actualFormat === "jpeg" ? "jpg" : actualFormat}`;
  if (!ALLOWED_IMAGE_EXT_MIME[resourceExt]) {
    await cloudinary.uploader
      .destroy(tokenData.publicId, { resource_type: "image", type: "authenticated" })
      .catch(() => {});
    throw new Error(`Uploaded image format (.${actualFormat}) is not allowed.`);
  }
  if (!Number.isFinite(actualBytes) || actualBytes <= 0 || actualBytes > QUOTATION_DRAWING_MAX_BYTES) {
    await cloudinary.uploader
      .destroy(tokenData.publicId, { resource_type: "image", type: "authenticated" })
      .catch(() => {});
    throw new Error("Uploaded design drawing exceeds maximum 10 MB limit.");
  }

  const resolvedMime = ALLOWED_IMAGE_EXT_MIME[resourceExt];
  const resolvedSha =
    (params.sha256 && /^[a-f0-9]{64}$/i.test(params.sha256) ? params.sha256.toLowerCase() : null) ||
    tokenData.sha256 ||
    crypto.createHash("sha256").update(`${tokenData.publicId}:${actualBytes}:${resource?.etag || ""}`).digest("hex");

  const storageKey = `${tokenData.publicId}|${actualFormat}`;
  const workspaceId = `qdraw_${params.userId}`;
  const quoteRecordId = (params.quoteId || tokenData.quoteId || "").trim() || null;

  await initDb();
  const existing = await findOwnedQuotationDrawingBySha256(params.userId, resolvedSha);
  if (existing) {
    if (existing.storage_key !== storageKey) {
      await cloudinary.uploader
        .destroy(tokenData.publicId, { resource_type: "image", type: "authenticated" })
        .catch(() => {});
    }
    return existing;
  }

  const inserted = await query(
    `INSERT INTO connect_files (
       id, workspace_id, owner_user_id, source_module, source_record_id,
       original_name, safe_name, mime_type, file_ext, size_bytes, sha256_hash,
       storage_provider, storage_key, storage_url, is_private, malware_scan_status,
       data_classification, metadata
     ) VALUES ($1,$2,$3,'quotation',$4,$5,$6,$7,$8,$9,$10,'cloudinary_auth_image',$11,NULL,true,'clean','Confidential',$12::jsonb)
     RETURNING *`,
    [
      tokenData.fileId,
      workspaceId,
      params.userId,
      quoteRecordId,
      tokenData.safeName,
      tokenData.safeName,
      resolvedMime,
      resourceExt,
      actualBytes,
      resolvedSha,
      storageKey,
      JSON.stringify({
        cloudinaryVersion: actualVersion || null,
        cloudinaryEtag: resource?.etag || null,
        width: resource?.width || null,
        height: resource?.height || null,
      }),
    ]
  );
  return inserted.rows[0] as StoredPrivateFileRecord;
}

export async function storeLocalOrServerQuotationDrawing(params: {
  userId: string;
  quoteId?: string | null;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<StoredPrivateFileRecord> {
  const norm = normalizeDrawingExtAndMime({ fileName: params.fileName, mimeType: params.mimeType });
  if (norm.ok === false) {
    throw new Error(norm.error);
  }
  const validation = validatePrivateFileUpload({
    fileName: norm.safeName,
    mimeType: norm.mimeType,
    buffer: params.buffer,
  });
  if (validation.ok === false) {
    throw new Error(validation.error);
  }

  const stored = await storePrivateFile({
    workspaceId: `qdraw_${params.userId}`,
    ownerUserId: params.userId,
    sourceModule: "quotation",
    sourceRecordId: params.quoteId ? String(params.quoteId).trim() : null,
    fileName: norm.safeName,
    mimeType: validation.mime,
    ext: validation.ext,
    buffer: params.buffer,
    dataClassification: "Confidential",
  });

  if (stored.data_classification !== "Confidential" && isDbConfigured()) {
    await query(
      `UPDATE connect_files SET data_classification = 'Confidential' WHERE id = $1`,
      [stored.id]
    ).catch(() => {});
  }
  return stored;
}

export async function getQuotationDrawingFileRecord(fileId: string): Promise<StoredPrivateFileRecord | null> {
  if (!fileId || !/^[a-zA-Z0-9_-]{8,96}$/.test(fileId) || !isDbConfigured()) return null;
  await initDb();
  const res = await query(
    `SELECT id, workspace_id, owner_user_id, source_module, source_record_id,
            original_name, safe_name, mime_type, file_ext, size_bytes, sha256_hash,
            storage_provider, storage_key, storage_url, is_private, malware_scan_status,
            metadata, COALESCE(data_classification, 'Confidential') AS data_classification, created_at
     FROM connect_files
     WHERE id = $1 AND source_module = 'quotation'
     LIMIT 1`,
    [fileId]
  );
  return (res.rows[0] as StoredPrivateFileRecord | undefined) || null;
}

export async function canUserAccessQuotationDrawing(params: {
  user: any;
  file: StoredPrivateFileRecord;
  quoteIdHint?: string | null;
}): Promise<boolean> {
  const { user, file } = params;
  if (!user || !user.userId) return false;
  if (file.owner_user_id === user.userId) return true;

  const role = normalizeRole(user.role);
  if (role === "Admin" || String(user.roleSlug || "").toLowerCase() === "admin") return true;

  const actionScope = getQuotationActionScope(user, "view");
  if (actionScope === "company") return true;

  await initDb();
  const targetRefPattern = `%/api/quotes/drawing?id=${file.id}%`;
  const hintId = (params.quoteIdHint || file.source_record_id || "").trim();
  const rowsRes = await query(
    `SELECT id, created_by_user_id, assigned_user_id, department_id
     FROM quotes
     WHERE data->>'design_image_path' LIKE $1
        OR ($2 <> '' AND id = $2)
     LIMIT 20`,
    [targetRefPattern, hintId]
  );

  for (const row of rowsRes.rows) {
    const creator = String(row.created_by_user_id || "");
    const assignee = String(row.assigned_user_id || "");
    if (creator === user.userId) return true;
    if (actionScope === "assigned" && assignee === user.userId) {
      return true;
    }
    if (actionScope === "department") {
      if (user.departmentId && row.department_id && row.department_id === user.departmentId) {
        return true;
      }
    }
  }
  return false;
}

export function buildSignedCloudinaryExportUrl(file: StoredPrivateFileRecord): string | null {
  if (file.storage_provider !== "cloudinary_auth_image") return null;
  const cfg = getValidatedCloudinaryCredentials();
  if (!cfg.configured) return null;
  const [publicId, format] = (file.storage_key || "").split("|");
  if (!publicId) return null;

  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
  });

  const meta =
    file.metadata && typeof file.metadata === "object" ? (file.metadata as Record<string, any>) : {};
  const cldVersion = Number(meta.cloudinaryVersion || 0);
  const signed = cloudinary.url(publicId, {
    type: "authenticated",
    resource_type: "image",
    sign_url: true,
    secure: true,
    ...(format ? { format } : {}),
    ...(Number.isFinite(cldVersion) && cldVersion > 0 ? { version: cldVersion } : {}),
  });

  return typeof signed === "string" && signed.startsWith("https://res.cloudinary.com/") ? signed : null;
}

export async function readQuotationDrawingBinary(file: StoredPrivateFileRecord): Promise<Buffer> {
  return readPrivateFileBuffer(file);
}
