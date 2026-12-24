import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import zlib from "zlib";
import type { SessionData } from "@/lib/auth";
import { isTrustedAppOrigin } from "@/lib/app-origin";
import { authorizeMailboxAction, normalizeEmailCid } from "@/lib/mail-auth";
import { zohoFetch } from "@/lib/zoho-mail";

export const MAX_INLINE_IMAGE_BYTES = 1_500_000; // 1.5 MB per embedded signature/inline image
const REMOTE_FETCH_TIMEOUT_MS = 5000;

export const SAFE_IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

const EXT_BY_IMAGE_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

export function sniffImageMagicMime(buf: Buffer): string | null {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) return "image/bmp";
  return null;
}

export function buildMockPngBuffer(width = 64, height = 32): Buffer {
  const crc32 = (data: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
      c ^= data[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rawRows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
      const diag = Math.abs(x * height - y * width) < Math.max(width, height) * 1.6;
      const grid = x % 16 === 0 || y % 16 === 0;
      const centerBar =
        y >= Math.floor(height * 0.42) && y <= Math.floor(height * 0.58) && x >= 12 && x <= width - 12;
      if (border) {
        row[1 + x * 3] = 24;
        row[1 + x * 3 + 1] = 24;
        row[1 + x * 3 + 2] = 27;
      } else if (centerBar) {
        row[1 + x * 3] = 39;
        row[1 + x * 3 + 1] = 39;
        row[1 + x * 3 + 2] = 42;
      } else if (diag) {
        row[1 + x * 3] = 113;
        row[1 + x * 3 + 1] = 113;
        row[1 + x * 3 + 2] = 122;
      } else if (grid) {
        row[1 + x * 3] = 228;
        row[1 + x * 3 + 1] = 228;
        row[1 + x * 3 + 2] = 231;
      } else {
        row[1 + x * 3] = 250;
        row[1 + x * 3 + 1] = 250;
        row[1 + x * 3 + 2] = 250;
      }
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function normalizeAttachmentsListMinimal(raw: any): Array<{
  attachmentId: string;
  attachmentName: string;
  contentId: string;
}> {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.attachments)
    ? raw.attachments
    : Array.isArray(raw?.inlineAttachments)
    ? raw.inlineAttachments
    : [];
  return list.map((a: any) => ({
    attachmentId: String(a.attachmentId || a.attachId || "").trim(),
    attachmentName: String(a.attachmentName || a.fileName || a.name || "").trim(),
    contentId: normalizeEmailCid(a.contentId || a.cid || a.content_id || ""),
  }));
}

export async function fetchZohoInlineBinary(opts: {
  mailboxId: string;
  folderId: string;
  messageId: string;
  inlineContentId: string;
  attachmentId?: string;
  name?: string;
  mockMode?: boolean;
}): Promise<{ buffer: Buffer; contentType: string; lastErr?: any } | null> {
  if (opts.mockMode) {
    const cidLower = String(opts.inlineContentId || "").toLowerCase();
    const nameLower = String(opts.name || "").toLowerCase();
    if (cidLower.includes("aven_sig_logo") || nameLower.includes("aven-sig-logo") || nameLower === "logo.png") {
      try {
        const logoBuf = await fs.readFile(path.resolve(process.cwd(), "public", "assets", "logo.png"));
        if (logoBuf.length > 0 && sniffImageMagicMime(logoBuf) === "image/png") {
          return { buffer: logoBuf, contentType: "image/png" };
        }
      } catch {}
    }
    return { buffer: buildMockPngBuffer(120, 48), contentType: "image/png" };
  }

  let bin: { buffer: Buffer; contentType: string } | null = null;
  let lastErr: any = null;
  let resolvedAttachmentId = opts.attachmentId || "";

  if (resolvedAttachmentId) {
    try {
      bin = await zohoFetch(
        opts.mailboxId,
        `/folders/${encodeURIComponent(opts.folderId)}/messages/${encodeURIComponent(opts.messageId)}/attachments/${encodeURIComponent(resolvedAttachmentId)}`,
        { isBinary: true }
      );
    } catch (err) {
      lastErr = err;
    }
  }

  if ((!bin || !bin.buffer?.length) && !resolvedAttachmentId) {
    try {
      const infoRes = await zohoFetch(
        opts.mailboxId,
        `/folders/${encodeURIComponent(opts.folderId)}/messages/${encodeURIComponent(opts.messageId)}/attachmentinfo?includeInline=true`
      );
      const normList = normalizeAttachmentsListMinimal(infoRes.data);
      const normTarget = opts.inlineContentId.toLowerCase();
      const shortTarget = normTarget.split("@")[0];
      const rawNameLower = String(opts.name || "").trim().toLowerCase();
      const foundAtt =
        normList.find((x) => x.contentId && x.contentId.toLowerCase() === normTarget) ||
        normList.find((x) => x.contentId && x.contentId.toLowerCase().split("@")[0] === shortTarget) ||
        (rawNameLower ? normList.find((x) => x.attachmentName.toLowerCase() === rawNameLower) : undefined);
      if (foundAtt?.attachmentId) {
        resolvedAttachmentId = foundAtt.attachmentId;
        bin = await zohoFetch(
          opts.mailboxId,
          `/folders/${encodeURIComponent(opts.folderId)}/messages/${encodeURIComponent(opts.messageId)}/attachments/${encodeURIComponent(resolvedAttachmentId)}`,
          { isBinary: true }
        );
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (!bin || !bin.buffer?.length) {
    const fileNameParam = opts.name ? `&fileName=${encodeURIComponent(opts.name)}` : "";
    const cidVariants = Array.from(new Set([opts.inlineContentId, `<${opts.inlineContentId}>`]));
    for (const cidVal of cidVariants) {
      try {
        bin = await zohoFetch(
          opts.mailboxId,
          `/folders/${encodeURIComponent(opts.folderId)}/messages/${encodeURIComponent(opts.messageId)}/inline?contentId=${encodeURIComponent(cidVal)}${fileNameParam}`,
          { isBinary: true }
        );
        if (bin?.buffer?.length) break;
      } catch (err) {
        lastErr = err;
      }
    }
  }

  if (!bin || !bin.buffer?.length) {
    return lastErr ? { buffer: Buffer.alloc(0), contentType: "", lastErr } : null;
  }
  return bin;
}

function isAllowedCloudinaryUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    return host === "res.cloudinary.com" || host.endsWith(".cloudinary.com");
  } catch {
    return false;
  }
}

async function readLocalAssetImage(assetRelPath: string): Promise<{ buffer: Buffer; mime: string } | null> {
  const cleanRel = assetRelPath.replace(/^\/+/, "").split("?")[0].split("#")[0];
  if (!cleanRel.startsWith("assets/")) return null;
  const subPath = cleanRel.slice("assets/".length);
  if (!subPath || subPath.includes("..") || subPath.includes("\\")) return null;
  const ext = path.extname(subPath).toLowerCase().replace(".", "");
  if (!EXT_BY_IMAGE_MIME[SAFE_IMAGE_MIME_BY_EXT[ext] || ""]) return null;

  const assetsDir = path.resolve(process.cwd(), "public", "assets");
  const resolved = path.resolve(assetsDir, subPath);
  if (!resolved.startsWith(assetsDir + path.sep)) return null;

  const buf = await fs.readFile(resolved).catch(() => null);
  if (!buf || buf.length === 0 || buf.length > MAX_INLINE_IMAGE_BYTES) return null;
  const mime = sniffImageMagicMime(buf);
  if (!mime || !EXT_BY_IMAGE_MIME[mime]) return null;
  return { buffer: buf, mime };
}

async function resolveInlineSourceBinary(opts: {
  src: string;
  user: SessionData;
  mockMode: boolean;
}): Promise<{ buffer: Buffer; mime: string; baseNameHint: string } | null> {
  const raw = opts.src.replace(/&amp;/gi, "&").trim();
  if (!raw || raw.toLowerCase().startsWith("cid:")) return null;

  // 1. Inline base64 data URI (only safe raster formats, verified with magic bytes)
  const dataMatch = raw.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp|bmp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataMatch) {
    const b64 = dataMatch[2].replace(/\s+/g, "");
    const buf = Buffer.from(b64, "base64");
    if (buf.length === 0 || buf.length > MAX_INLINE_IMAGE_BYTES) return null;
    const mime = sniffImageMagicMime(buf);
    if (!mime || !EXT_BY_IMAGE_MIME[mime]) return null;
    return { buffer: buf, mime, baseNameHint: "aven-inline" };
  }

  // 2. Relative or trusted app-origin /assets/* logo files (read directly from public/assets)
  if (raw.startsWith("/assets/")) {
    const local = await readLocalAssetImage(raw);
    if (!local) return null;
    return {
      buffer: local.buffer,
      mime: local.mime,
      baseNameHint: path.basename(raw.split("?")[0], path.extname(raw.split("?")[0])) || "aven-sig-logo",
    };
  }

  // 3. Relative inline proxy URL (/api/mail/messages?mailboxId=...&inlineContentId=...) from Reply/Forward
  if (raw.startsWith("/api/mail/messages?")) {
    const url = new URL(raw, "https://aven360.local");
    const srcMailboxId = String(url.searchParams.get("mailboxId") || "").trim();
    const srcFolderId = String(url.searchParams.get("folderId") || "").trim();
    const srcMessageId = String(url.searchParams.get("messageId") || "").trim();
    const srcCid = normalizeEmailCid(url.searchParams.get("inlineContentId") || "");
    const srcAttId = String(url.searchParams.get("attachmentId") || "").trim();
    const srcName = String(url.searchParams.get("name") || "").trim();
    if (!srcMailboxId || !srcFolderId || !srcMessageId || !srcCid) return null;

    const gate = await authorizeMailboxAction(opts.user, srcMailboxId, "read");
    if (gate.authorized === false) return null;

    const fetched = await fetchZohoInlineBinary({
      mailboxId: srcMailboxId,
      folderId: srcFolderId,
      messageId: srcMessageId,
      inlineContentId: srcCid,
      attachmentId: srcAttId || undefined,
      name: srcName || undefined,
      mockMode: opts.mockMode,
    });
    if (!fetched?.buffer?.length || fetched.buffer.length > MAX_INLINE_IMAGE_BYTES) return null;
    const mime = sniffImageMagicMime(fetched.buffer);
    if (!mime || !EXT_BY_IMAGE_MIME[mime]) return null;
    const baseHint = srcName ? srcName.replace(/\.[^.]+$/, "") : "aven-quoted-inline";
    return { buffer: fetched.buffer, mime, baseNameHint: baseHint };
  }

  // 4. Full http(s) URLs: trusted app origin /assets/* OR Cloudinary company branding assets ONLY
  if (/^https?:\/\//i.test(raw)) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }

    if (isTrustedAppOrigin(parsed.origin)) {
      if (parsed.pathname.startsWith("/assets/")) {
        const local = await readLocalAssetImage(parsed.pathname);
        if (local) {
          return {
            buffer: local.buffer,
            mime: local.mime,
            baseNameHint: path.basename(parsed.pathname, path.extname(parsed.pathname)) || "aven-sig-logo",
          };
        }
      }
      if (parsed.pathname === "/api/mail/messages" && parsed.searchParams.get("inlineContentId")) {
        return resolveInlineSourceBinary({
          src: `${parsed.pathname}${parsed.search}`,
          user: opts.user,
          mockMode: opts.mockMode,
        });
      }
    }

    if (isAllowedCloudinaryUrl(raw)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(raw, {
          signal: controller.signal,
          redirect: "error",
          cache: "no-store",
        });
        if (!res.ok) return null;
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength === 0 || arr.byteLength > MAX_INLINE_IMAGE_BYTES) return null;
        const buf = Buffer.from(arr);
        const mime = sniffImageMagicMime(buf);
        if (!mime || !EXT_BY_IMAGE_MIME[mime]) return null;
        return { buffer: buf, mime, baseNameHint: "aven-brand-logo" };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return null;
}

export interface ZohoInlineAttachmentMeta {
  storeName: string;
  attachmentName: string;
  attachmentPath: string;
  isInline: true;
  cid: string;
}

export interface PreparedOutgoingInlineResult {
  html: string;
  inlineAttachments: ZohoInlineAttachmentMeta[];
  cidMappings: Array<{ originalSrc: string; cid: string; attachmentName: string }>;
}

export async function prepareOutgoingInlineImages(opts: {
  html: string;
  mailboxId: string;
  user: SessionData;
  mockMode: boolean;
}): Promise<PreparedOutgoingInlineResult> {
  const inputHtml = String(opts.html || "");
  const imgTagRe = /<img\b[^>]*\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi;

  const uniqueSources: string[] = [];
  const seenSrc = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = imgTagRe.exec(inputHtml)) !== null) {
    const src = m[2];
    if (src && !seenSrc.has(src)) {
      seenSrc.add(src);
      uniqueSources.push(src);
    }
  }

  if (uniqueSources.length === 0) {
    return { html: inputHtml, inlineAttachments: [], cidMappings: [] };
  }

  // Deduplicate uploads by SHA-256 hash of binary content
  const uploadedByHash = new Map<
    string,
    { cid: string; attachment: ZohoInlineAttachmentMeta }
  >();
  const cidBySrc = new Map<string, { cid: string; attachmentName: string }>();
  const inlineAttachments: ZohoInlineAttachmentMeta[] = [];
  let seq = 0;

  for (const src of uniqueSources) {
    const resolved = await resolveInlineSourceBinary({
      src,
      user: opts.user,
      mockMode: opts.mockMode,
    });
    if (!resolved) continue;

    const digest = crypto.createHash("sha256").update(resolved.buffer).digest("hex");
    const existing = uploadedByHash.get(digest);
    if (existing) {
      cidBySrc.set(src, { cid: existing.cid, attachmentName: existing.attachment.attachmentName });
      continue;
    }

    seq += 1;
    const ext = EXT_BY_IMAGE_MIME[resolved.mime] || "png";
    const safeHint = resolved.baseNameHint
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "aven-inline";
    const fileName = `${safeHint}-${seq}-${digest.slice(0, 6)}.${ext}`;

    if (opts.mockMode) {
      const meta: ZohoInlineAttachmentMeta = {
        storeName: "mock_inline_store",
        attachmentName: fileName,
        attachmentPath: `/Mail/mock-inline-${fileName}`,
        isInline: true,
        cid: fileName,
      };
      uploadedByHash.set(digest, { cid: fileName, attachment: meta });
      inlineAttachments.push(meta);
      cidBySrc.set(src, { cid: fileName, attachmentName: fileName });
      continue;
    }

    try {
      const upRes = await zohoFetch(
        opts.mailboxId,
        `/messages/attachments?fileName=${encodeURIComponent(fileName)}&isInline=true`,
        {
          method: "POST",
          body: resolved.buffer,
          headers: {
            "Content-Type": "application/octet-stream",
            Accept: "application/json",
          },
        }
      );
      const uploadedItem = Array.isArray(upRes.data) ? upRes.data[0] : upRes.data;
      if (!uploadedItem?.storeName || !uploadedItem?.attachmentPath) {
        continue;
      }
      const attachmentName = String(uploadedItem.attachmentName || fileName);
      const cidRef =
        normalizeEmailCid(uploadedItem.cid || uploadedItem.contentId || "") || attachmentName;
      const meta: ZohoInlineAttachmentMeta = {
        storeName: String(uploadedItem.storeName),
        attachmentName,
        attachmentPath: String(uploadedItem.attachmentPath),
        isInline: true,
        cid: cidRef,
      };
      uploadedByHash.set(digest, { cid: cidRef, attachment: meta });
      inlineAttachments.push(meta);
      cidBySrc.set(src, { cid: cidRef, attachmentName: meta.attachmentName });
    } catch {
      // Preserve existing src URL gracefully if Zoho inline upload transiently fails for an asset
    }
  }

  if (cidBySrc.size === 0) {
    return { html: inputHtml, inlineAttachments: [], cidMappings: [] };
  }

  const rewrittenHtml = inputHtml.replace(
    /<img\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>/gi,
    (full, before, quote, srcVal, after) => {
      const mapping = cidBySrc.get(srcVal);
      if (!mapping) return full;
      // Clean temporary internal reader attributes so recipients receive standard CID <img> markup
      const cleanedBefore = before
        .replace(/\s+data-(?:inline-cid|inline-status|original-src|blocked-src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, "")
        .replace(/\s+$/, "");
      const cleanedAfter = after
        .replace(/\s+data-(?:inline-cid|inline-status|original-src|blocked-src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, "");
      return `<img${cleanedBefore} src=${quote}cid:${mapping.cid}${quote}${cleanedAfter}>`;
    }
  );

  const cidMappings = Array.from(cidBySrc.entries()).map(([originalSrc, info]) => ({
    originalSrc,
    cid: info.cid,
    attachmentName: info.attachmentName,
  }));

  return {
    html: rewrittenHtml,
    inlineAttachments,
    cidMappings,
  };
}
