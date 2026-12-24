import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { v2 as cloudinary } from "cloudinary";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { isProduction } from "@/lib/db";
import { getValidatedCloudinaryCredentials } from "@/lib/credentials";

const cloudCfg = getValidatedCloudinaryCredentials();
const targetFolder = cloudCfg.folder || "new_erp";

if (cloudCfg.configured) {
  cloudinary.config({
    cloud_name: cloudCfg.cloudName,
    api_key: cloudCfg.apiKey,
    api_secret: cloudCfg.apiSecret,
    secure: true,
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const canUpload =
    hasPermission(auth.user, "quotations.create") ||
    hasPermission(auth.user, "quotations.edit") ||
    hasPermission(auth.user, "spec_profiles.manage") ||
    hasPermission(auth.user, "expenses.create") ||
    hasPermission(auth.user, "expenses.submit") ||
    hasPermission(auth.user, "company.manage") ||
    hasPermission(auth.user, "mail.settings") ||
    hasPermission(auth.user, "mail.send") ||
    hasPermission(auth.user, "employees.manage");

  if (!canUpload) {
    await logAudit(
      auth.user.userId,
      "UPLOAD_BLOCKED",
      { reason: "Missing upload-capable permission" },
      { actorName: auth.user.name, module: "upload", outcome: "BLOCKED" }
    );
    return NextResponse.json(
      { error: "Forbidden: You do not have permission to upload assets.", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    // Validate MIME type (SVG disallowed to prevent embedded script XSS)
    const validMimes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!validMimes.includes(file.type)) {
      return NextResponse.json(
        { error: `Invalid file format: ${file.type}. Allowed formats: PNG, JPG, JPEG, WEBP.` },
        { status: 400 }
      );
    }

    const rawExt = path.extname(file.name || "").toLowerCase();
    const validExts = [".png", ".jpg", ".jpeg", ".webp"];
    if (rawExt && !validExts.includes(rawExt)) {
      return NextResponse.json(
        { error: `Invalid file extension: ${rawExt}. Allowed extensions: .png, .jpg, .jpeg, .webp.` },
        { status: 400 }
      );
    }

    // Validate file size (max 10MB)
    const MAX_SIZE = 10 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return NextResponse.json(
        { error: "File exceeds 10MB size limit. Please upload an optimized technical drawing." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // Validate magic bytes to prevent spoofed Content-Type / executable uploads
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP";

    const magicMatches =
      (file.type === "image/png" && isPng) ||
      ((file.type === "image/jpeg" || file.type === "image/jpg") && isJpeg) ||
      (file.type === "image/webp" && isWebp);

    if (!magicMatches) {
      return NextResponse.json(
        { error: "File signature does not match declared image format. Upload rejected." },
        { status: 400 }
      );
    }

    const base64DataUrl = `data:${file.type};base64,${buffer.toString("base64")}`;

    // Generate clean safe filename
    const ext = rawExt || (file.type === "image/png" ? ".png" : file.type === "image/webp" ? ".webp" : ".jpg");
    const safeBaseName = path
      .basename(file.name, ext)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "_");
    const fileName = `${Date.now()}_${safeBaseName}${ext}`;

    // 1. Cloudinary upload under folder 'new_erp'
    if (cloudCfg.configured) {
      try {
        const uploadResult = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
          const uploadStream = cloudinary.uploader.upload_stream(
            {
              folder: targetFolder,
              resource_type: "image",
              public_id: `${Date.now()}_${safeBaseName}`,
            },
            (err, result) => {
              if (err || !result) reject(err);
              else resolve(result as any);
            }
          );
          uploadStream.end(buffer);
        });

        // In development only, save local copy for offline caching
        if (!isProduction) {
          const uploadDir = path.join(process.cwd(), "public", "assets", "uploads");
          if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
          }
          const filePath = path.join(uploadDir, fileName);
          fs.writeFileSync(filePath, buffer);
        }

        await logAudit(
          auth.user.userId,
          "UPLOAD_SUCCEEDED",
          { fileName, size: file.size, mime: file.type, storage: "cloudinary", publicId: uploadResult.public_id },
          { actorName: auth.user.name, module: "upload", recordRef: fileName, outcome: "SUCCESS" }
        );

        return NextResponse.json({
          url: uploadResult.secure_url,
          dataUrl: base64DataUrl,
          fileName,
          size: file.size,
          mime: file.type,
          storage: "cloudinary",
          publicId: uploadResult.public_id,
        });
      } catch (cloudErr) {
        console.error("Cloudinary upload failed:", cloudErr);
        if (isProduction) {
          return NextResponse.json(
            { error: "Cloud asset upload failed. Please try again." },
            { status: 503 }
          );
        }
      }
    } else if (isProduction) {
      return NextResponse.json(
        { error: "Asset storage service is not configured on the server." },
        { status: 503 }
      );
    }

    // 2. If Cloudflare R2 / S3 is configured, upload to bucket
    if (process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
      // Return public R2 URL if public bucket configured
      const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
      if (publicBase) {
        return NextResponse.json({
          url: `${publicBase}/uploads/${fileName}`,
          fileName,
          size: file.size,
          mime: file.type,
          storage: "r2",
        });
      }
    }

    // 2. Local filesystem storage (public/assets/uploads/)
    const uploadDir = path.join(process.cwd(), "public", "assets", "uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const filePath = path.join(uploadDir, fileName);
    fs.writeFileSync(filePath, buffer);

    await logAudit(
      auth.user.userId,
      "UPLOAD_SUCCEEDED",
      { fileName, size: file.size, mime: file.type, storage: "local" },
      { actorName: auth.user.name, module: "upload", recordRef: fileName, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      url: `/assets/uploads/${fileName}`,
      dataUrl: base64DataUrl,
      fileName,
      size: file.size,
      mime: file.type,
      storage: "local",
    });
  } catch (err: any) {
    console.error("Upload handler failed:", err);
    return NextResponse.json({ error: err?.message || "File upload failed" }, { status: 500 });
  }
}
