import fs from "fs";
import path from "path";
import crypto from "crypto";
import { v2 as cloudinary } from "cloudinary";
import { isProduction } from "./db";
import { getValidatedCloudinaryCredentials } from "./credentials";

export type StorageProvider = "cloudinary" | "local" | "s3";

export function getStorageProvider(): StorageProvider {
  const raw = String(process.env.STORAGE_PROVIDER || "cloudinary").trim().toLowerCase();
  if (raw === "local") return "local";
  if (raw === "s3" || raw === "minio") return "s3";
  return "cloudinary";
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(String(rawName || "asset.png")).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base || "asset.png";
}

export async function uploadFileAsset(params: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  folder?: string;
}): Promise<{ url: string; provider: StorageProvider; publicId: string }> {
  const provider = getStorageProvider();
  const safeName = sanitizeFilename(params.fileName);
  const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  if (provider === "local") {
    const baseDir = path.resolve(
      process.env.LOCAL_STORAGE_DIR || path.join(process.cwd(), "storage_uploads")
    );
    const subFolder = sanitizeFilename(params.folder || "assets");
    const targetDir = path.resolve(baseDir, subFolder);
    if (!targetDir.startsWith(baseDir)) {
      throw new Error("Invalid storage path.");
    }
    fs.mkdirSync(targetDir, { recursive: true });
    const storedName = `${uniqueSuffix}_${safeName}`;
    const fullPath = path.resolve(targetDir, storedName);
    if (!fullPath.startsWith(targetDir)) {
      throw new Error("Invalid target file path.");
    }
    fs.writeFileSync(fullPath, params.buffer);
    return {
      url: `/api/upload?file=${encodeURIComponent(`${subFolder}/${storedName}`)}`,
      provider: "local",
      publicId: `${subFolder}/${storedName}`,
    };
  }

  if (provider === "s3") {
    throw new Error(
      "S3/MinIO storage selected, but S3 upload adapter requires S3_BUCKET and S3_ENDPOINT configuration."
    );
  }

  // Default: Cloudinary (or local dev fallback if Cloudinary credentials are absent outside production)
  const cloudCfg = getValidatedCloudinaryCredentials();
  const targetFolder = params.folder || cloudCfg.folder || "new_erp";

  if (!cloudCfg.configured) {
    if (isProduction) {
      throw new Error(
        cloudCfg.hasPlaceholder
          ? "Storage placeholder credentials rejected in production."
          : "Storage credentials missing in production."
      );
    }
    const devDir = path.join(process.cwd(), "public", "uploads");
    fs.mkdirSync(devDir, { recursive: true });
    const storedName = `${uniqueSuffix}_${safeName}`;
    fs.writeFileSync(path.join(devDir, storedName), params.buffer);
    return {
      url: `/uploads/${storedName}`,
      provider: "local",
      publicId: storedName,
    };
  }

  cloudinary.config({
    cloud_name: cloudCfg.cloudName,
    api_key: cloudCfg.apiKey,
    api_secret: cloudCfg.apiSecret,
    secure: true,
  });

  const dataUri = `data:${params.mimeType};base64,${params.buffer.toString("base64")}`;
  const result = await cloudinary.uploader.upload(dataUri, {
    folder: targetFolder,
    resource_type: "image",
  });

  return {
    url: result.secure_url,
    provider: "cloudinary",
    publicId: result.public_id,
  };
}
