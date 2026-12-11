import fs from "fs";
import path from "path";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { isProduction } from "@/lib/db";
import { uploadFileAsset } from "@/lib/storage";
import { getValidatedCloudinaryCredentials } from "@/lib/credentials";
import { COMPANY_LOGO_ALLOWED_MIMES, COMPANY_LOGO_MAX_BYTES } from "@/lib/company-profiles";

export const dynamic = "force-dynamic";

function verifyMagicBytes(mime: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (mime === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/webp") {
    return (
      buf.slice(0, 4).toString("ascii") === "RIFF" &&
      buf.slice(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const companyId = String(formData.get("companyId") || "draft").replace(/[^a-zA-Z0-9_-]/g, "_");

    if (!file) {
      return NextResponse.json({ error: "No logo file provided." }, { status: 400 });
    }

    const mimeType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    if (!COMPANY_LOGO_ALLOWED_MIMES.has(mimeType)) {
      return NextResponse.json(
        { error: "Unsupported logo format. Please upload PNG, JPG, JPEG, or WebP." },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > COMPANY_LOGO_MAX_BYTES) {
      return NextResponse.json(
        { error: "Company logo exceeds the maximum 2 MB limit." },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!verifyMagicBytes(mimeType, buffer)) {
      return NextResponse.json(
        { error: "Invalid image file content (magic bytes do not match PNG, JPEG, or WebP)." },
        { status: 400 }
      );
    }

    const cloudCfg = getValidatedCloudinaryCredentials();
    const cloudReady = cloudCfg.configured;

    let url = "";
    let publicId = "";
    let storage: "cloudinary" | "local" | "s3" = "cloudinary";

    if (cloudReady || isProduction) {
      const uploaded = await uploadFileAsset({
        buffer,
        mimeType,
        fileName: `${companyId}_${file.name || "logo.png"}`,
        folder: "aven360_company_logos",
      });
      url = uploaded.url;
      publicId = uploaded.publicId;
      storage = uploaded.provider;
    } else {
      // Local dev fallback stores inside public/assets/company_logos/ so both <img src> and /api/export-pdf resolve it identically
      const ext = mimeType === "image/jpeg" ? ".jpg" : mimeType === "image/webp" ? ".webp" : ".png";
      const safeFile = `${companyId}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
      const logoDir = path.join(process.cwd(), "public", "assets", "company_logos");
      fs.mkdirSync(logoDir, { recursive: true });
      fs.writeFileSync(path.join(logoDir, safeFile), buffer);
      url = `/assets/company_logos/${safeFile}`;
      publicId = `company_logos/${safeFile}`;
      storage = "local";
    }

    await logAudit(
      auth.user.userId,
      "COMPANY_LOGO_UPLOADED",
      { companyId, size: file.size, mime: mimeType, storage, publicId },
      { actorName: auth.user.name, module: "company", recordRef: companyId }
    );

    return NextResponse.json({
      success: true,
      url,
      publicId,
      size: file.size,
      mime: mimeType,
      storage,
      uploadedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error("Company logo upload failed:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to upload company logo." },
      { status: 500 }
    );
  }
}
