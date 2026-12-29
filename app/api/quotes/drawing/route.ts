import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "../../../../lib/auth";
import { hasPermission, normalizeRole } from "../../../../lib/permissions";
import {
  QUOTATION_DRAWING_MAX_BYTES,
  buildQuotationDrawingRef,
  buildSignedCloudinaryExportUrl,
  canUserAccessQuotationDrawing,
  createCloudinaryQuotationDrawingUploadParams,
  finalizeCloudinaryQuotationDrawingUpload,
  findOwnedQuotationDrawingBySha256,
  getQuotationDrawingFileRecord,
  isCloudinaryDrawingDirectEnabled,
  normalizeDrawingExtAndMime,
  readQuotationDrawingBinary,
  signQuotationDrawingExportToken,
  storeLocalOrServerQuotationDrawing,
  verifyQuotationDrawingExportToken,
} from "../../../../lib/quotation-drawing";

function canEditOrCreateQuote(user: any): boolean {
  const role = normalizeRole(user?.role);
  if (role === "Admin") return true;
  return (
    hasPermission(user, "quotations.create") ||
    hasPermission(user, "quotations.edit") ||
    hasPermission(user, "quotations.revise")
  );
}

function canExportOrEmailQuote(user: any): boolean {
  const role = normalizeRole(user?.role);
  if (role === "Admin") return true;
  return (
    hasPermission(user, "quotations.export") ||
    hasPermission(user, "quotations.view_all") ||
    hasPermission(user, "quotations.view_own") ||
    hasPermission(user, "quotations.edit")
  );
}

export async function GET(req: NextRequest) {
  try {
    const fileId = (req.nextUrl.searchParams.get("id") || "").trim();
    const expRaw = (req.nextUrl.searchParams.get("exp") || "").trim();
    const sig = (req.nextUrl.searchParams.get("sig") || "").trim();

    if (!fileId) {
      return NextResponse.json({ error: "Missing drawing id" }, { status: 400 });
    }

    const file = await getQuotationDrawingFileRecord(fileId);
    if (!file) {
      return NextResponse.json({ error: "Quotation drawing not found" }, { status: 404 });
    }

    const hasSignedExportParams = Boolean(expRaw || sig);
    if (hasSignedExportParams) {
      if (!verifyQuotationDrawingExportToken(fileId, expRaw, sig)) {
        return NextResponse.json({ error: "Invalid or expired drawing export signature" }, { status: 403 });
      }
    } else {
      const auth = await authenticateRequest(req);
      if ("error" in auth) {
        return NextResponse.json({ error: auth.error || "Authentication required" }, { status: auth.status || 401 });
      }
      if (!auth.user) {
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      }
      const quoteIdHint = (req.nextUrl.searchParams.get("quoteId") || "").trim() || null;
      const allowed = await canUserAccessQuotationDrawing({
        user: auth.user,
        file,
        quoteIdHint,
      });
      if (!allowed) {
        return NextResponse.json({ error: "Access denied for this quotation drawing" }, { status: 403 });
      }
    }

    const buffer = await readQuotationDrawingBinary(file);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": file.mime_type || "image/png",
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    console.error("[GET /api/quotes/drawing] error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to load quotation drawing" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if ("error" in auth) {
      return NextResponse.json({ error: auth.error || "Authentication required" }, { status: auth.status || 401 });
    }
    if (!auth.user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const contentType = (req.headers.get("content-type") || "").toLowerCase();

    // Multipart upload (local fallback / direct server binary upload up to 10 MB locally)
    if (contentType.includes("multipart/form-data")) {
      if (!canEditOrCreateQuote(auth.user)) {
        return NextResponse.json({ error: "Permission denied: quotation edit required" }, { status: 403 });
      }
      const formData = await req.formData();
      const fileEntry = formData.get("file");
      const quoteIdRaw = formData.get("quoteId");
      const quoteId = typeof quoteIdRaw === "string" && quoteIdRaw.trim() ? quoteIdRaw.trim() : null;

      if (!(fileEntry instanceof File)) {
        return NextResponse.json({ error: "Missing image file" }, { status: 400 });
      }
      if (fileEntry.size <= 0 || fileEntry.size > QUOTATION_DRAWING_MAX_BYTES) {
        return NextResponse.json(
          { error: "Design drawing size must be between 1 byte and 10 MB." },
          { status: 413 }
        );
      }
      const buffer = Buffer.from(await fileEntry.arrayBuffer());
      const stored = await storeLocalOrServerQuotationDrawing({
        userId: auth.user.userId,
        quoteId,
        fileName: fileEntry.name || "drawing.png",
        mimeType: fileEntry.type || "image/png",
        buffer,
      });

      return NextResponse.json({
        success: true,
        fileId: stored.id,
        src: buildQuotationDrawingRef(stored.id),
        sizeBytes: stored.size_bytes,
      });
    }

    // JSON control actions: "sign" | "complete" | "export_url"
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const action = String(body.action || "").trim();

    if (action === "sign") {
      if (!canEditOrCreateQuote(auth.user)) {
        return NextResponse.json({ error: "Permission denied: quotation edit required" }, { status: 403 });
      }
      const sizeBytes = Number(body.sizeBytes || 0);
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > QUOTATION_DRAWING_MAX_BYTES) {
        return NextResponse.json(
          { error: "Design drawing size must be between 1 byte and 10 MB." },
          { status: 413 }
        );
      }
      const norm = normalizeDrawingExtAndMime({
        fileName: String(body.fileName || "drawing.png"),
        mimeType: String(body.mimeType || "image/png"),
      });
      if (norm.ok === false) {
        return NextResponse.json({ error: norm.error }, { status: 400 });
      }

      const sha256 = typeof body.sha256 === "string" ? body.sha256.trim() : null;
      const existing = await findOwnedQuotationDrawingBySha256(auth.user.userId, sha256);
      if (existing) {
        return NextResponse.json({
          mode: "dedupe_hit",
          fileId: existing.id,
          src: buildQuotationDrawingRef(existing.id),
          sizeBytes: existing.size_bytes,
        });
      }

      if (!isCloudinaryDrawingDirectEnabled()) {
        return NextResponse.json({ mode: "server_multipart" });
      }

      const signed = createCloudinaryQuotationDrawingUploadParams({
        userId: auth.user.userId,
        quoteId: body.quoteId ? String(body.quoteId) : null,
        fileName: norm.safeName,
        mimeType: norm.mimeType,
        sizeBytes,
        sha256,
      });
      return NextResponse.json(signed);
    }

    if (action === "complete") {
      if (!canEditOrCreateQuote(auth.user)) {
        return NextResponse.json({ error: "Permission denied: quotation edit required" }, { status: 403 });
      }
      const stored = await finalizeCloudinaryQuotationDrawingUpload({
        userId: auth.user.userId,
        fileId: String(body.fileId || ""),
        uploadToken: String(body.uploadToken || ""),
        quoteId: body.quoteId ? String(body.quoteId) : null,
        sha256: body.sha256 ? String(body.sha256) : null,
      });
      return NextResponse.json({
        success: true,
        fileId: stored.id,
        src: buildQuotationDrawingRef(stored.id),
        sizeBytes: stored.size_bytes,
      });
    }

    if (action === "export_url") {
      if (!canExportOrEmailQuote(auth.user)) {
        return NextResponse.json({ error: "Permission denied: quotation export access required" }, { status: 403 });
      }
      const fileId = String(body.fileId || "").trim();
      const quoteIdHint = body.quoteId ? String(body.quoteId).trim() : null;
      const file = await getQuotationDrawingFileRecord(fileId);
      if (!file) {
        return NextResponse.json({ error: "Quotation drawing not found" }, { status: 404 });
      }
      const allowed = await canUserAccessQuotationDrawing({
        user: auth.user,
        file,
        quoteIdHint,
      });
      if (!allowed) {
        return NextResponse.json({ error: "Access denied for this quotation drawing" }, { status: 403 });
      }

      // 1. In Cloudinary mode, mint a signed authenticated URL on res.cloudinary.com
      // (explicitly permitted by locked app/api/export-pdf/route.ts without touching protected files).
      const cldSignedUrl = buildSignedCloudinaryExportUrl(file);
      if (cldSignedUrl) {
        return NextResponse.json({
          ok: true,
          mode: "remote_url",
          fileId: file.id,
          url: cldSignedUrl,
        });
      }

      // 2. If running behind HTTPS with configured VERCEL_URL / NEXT_PUBLIC_APP_URL,
      // check whether req host matches allowed HTTPS origin for export-pdf/route.ts.
      const envHost = (() => {
        const publicApp = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
        if (publicApp.startsWith("https://")) {
          try {
            return new URL(publicApp).origin;
          } catch {
            // ignore
          }
        }
        const vercelUrl = (process.env.VERCEL_URL || "").trim();
        if (vercelUrl) {
          return vercelUrl.startsWith("http") ? vercelUrl.replace(/\/$/, "") : `https://${vercelUrl}`;
        }
        return "";
      })();

      if (envHost.startsWith("https://") && req.nextUrl.protocol === "https:") {
        const { exp, sig } = signQuotationDrawingExportToken(file.id, 120_000);
        return NextResponse.json({
          ok: true,
          mode: "remote_url",
          fileId: file.id,
          url: `${envHost}/api/quotes/drawing?id=${encodeURIComponent(file.id)}&exp=${exp}&sig=${encodeURIComponent(sig)}`,
        });
      }

      // 3. Local HTTP fallback: locked app/api/export-pdf/route.ts blocks non-HTTPS URLs,
      // so the client resolves the stored binary via authenticated /api/quotes/drawing?id=... for #export_page1 only.
      return NextResponse.json({
        ok: true,
        mode: "inline_data_uri_local_http",
        fileId: file.id,
        fetchUrl: buildQuotationDrawingRef(file.id),
      });
    }

    return NextResponse.json({ error: `Unsupported action: ${action || "empty"}` }, { status: 400 });
  } catch (err: any) {
    console.error("[POST /api/quotes/drawing] error:", err);
    return NextResponse.json(
      { error: err?.message || "Quotation drawing operation failed" },
      { status: 500 }
    );
  }
}
