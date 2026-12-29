"use client";

export const QUOTATION_DRAWING_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
};

export function extractQuotationDrawingIdFromSrc(src: string | null | undefined): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed.startsWith("/api/quotes/drawing?")) return null;
  try {
    const u = new URL(trimmed, "https://local.invalid");
    const id = u.searchParams.get("id")?.trim() || "";
    return /^[a-zA-Z0-9_-]{8,96}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function dataUrlToImageBlob(dataUrl: string): { blob: Blob; ext: string; mimeType: string } | null {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return null;
  const comma = dataUrl.indexOf(",");
  if (comma <= 0) return null;
  const header = dataUrl.slice(5, comma).toLowerCase();
  const baseMime = header.split(";")[0]?.trim() || "";
  const ext = MIME_TO_EXT[baseMime];
  if (!ext || !header.includes(";base64")) return null;
  const b64 = dataUrl.slice(comma + 1);
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const canonicalMime = baseMime === "image/jpg" ? "image/jpeg" : baseMime;
  return {
    blob: new Blob([bytes], { type: canonicalMime }),
    ext,
    mimeType: canonicalMime,
  };
}

async function computeBlobSha256Hex(blob: Blob): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const buf = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to read drawing blob"));
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read drawing blob"));
    reader.readAsDataURL(blob);
  });
}

export async function uploadQuotationDrawingDataUrl(params: {
  dataUrl: string;
  quoteId?: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ fileId: string; src: string; sizeBytes: number }> {
  const decoded = dataUrlToImageBlob(params.dataUrl);
  if (!decoded) {
    throw new Error("Only PNG, JPG, JPEG, and WebP design drawings are supported.");
  }
  if (decoded.blob.size > QUOTATION_DRAWING_MAX_BYTES) {
    throw new Error(
      `Design drawing (${(decoded.blob.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 10 MB maximum limit.`
    );
  }

  const sha256 = await computeBlobSha256Hex(decoded.blob);
  const fileName = `quotation-drawing.${decoded.ext}`;

  const signRes = await fetch("/api/quotes/drawing", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...params.headers },
    body: JSON.stringify({
      action: "sign",
      quoteId: params.quoteId || null,
      fileName,
      mimeType: decoded.mimeType,
      sizeBytes: decoded.blob.size,
      sha256,
    }),
    signal: params.signal,
  });

  const signData = await signRes.json().catch(() => null);
  if (!signRes.ok) {
    throw new Error(signData?.error || `Failed to prepare drawing upload (${signRes.status})`);
  }

  if (signData?.mode === "dedupe_hit" && signData?.src) {
    return {
      fileId: signData.fileId,
      src: signData.src,
      sizeBytes: decoded.blob.size,
    };
  }

  if (signData?.mode === "cloudinary_direct" && signData?.uploadUrl && signData?.formFields) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(signData.formFields as Record<string, string>)) {
      fd.append(k, String(v));
    }
    fd.append("file", new File([decoded.blob], fileName, { type: decoded.mimeType }));

    const cldRes = await fetch(signData.uploadUrl, {
      method: "POST",
      body: fd,
      signal: params.signal,
    });
    if (!cldRes.ok) {
      const cldErr = await cldRes.text().catch(() => "");
      throw new Error(`Direct drawing upload failed (${cldRes.status})${cldErr ? `: ${cldErr.slice(0, 120)}` : ""}`);
    }

    const completeRes = await fetch("/api/quotes/drawing", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...params.headers },
      body: JSON.stringify({
        action: "complete",
        fileId: signData.fileId,
        uploadToken: signData.uploadToken,
        quoteId: params.quoteId || null,
        sha256,
      }),
      signal: params.signal,
    });
    const completeData = await completeRes.json().catch(() => null);
    if (!completeRes.ok || !completeData?.src) {
      throw new Error(completeData?.error || "Failed to finalize drawing upload");
    }
    return {
      fileId: completeData.fileId,
      src: completeData.src,
      sizeBytes: completeData.sizeBytes || decoded.blob.size,
    };
  }

  // Fallback multipart binary upload for local dev/offline/non-Cloudinary environments
  const fd = new FormData();
  if (params.quoteId) fd.append("quoteId", params.quoteId);
  fd.append("file", new File([decoded.blob], fileName, { type: decoded.mimeType }));
  const upRes = await fetch("/api/quotes/drawing", {
    method: "POST",
    headers: { ...params.headers },
    body: fd,
    signal: params.signal,
  });
  const upData = await upRes.json().catch(() => null);
  if (!upRes.ok || !upData?.src) {
    throw new Error(upData?.error || `Failed to store drawing (${upRes.status})`);
  }
  return {
    fileId: upData.fileId,
    src: upData.src,
    sizeBytes: upData.sizeBytes || decoded.blob.size,
  };
}

export async function resolveQuotationDrawingForPdfExport(params: {
  designImagePath: string | null | undefined;
  quoteId?: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ overrideSrc: string | null }> {
  const raw = (params.designImagePath || "").trim();
  if (!raw) return { overrideSrc: null };

  let fileId = extractQuotationDrawingIdFromSrc(raw);

  // Legacy historical Base64 quotations (>250 KB) or un-uploaded inline images:
  // stage transparently to private storage right before PDF export so /api/export-pdf stays lightweight.
  if (!fileId && raw.startsWith("data:image/") && raw.length > 250_000) {
    const staged = await uploadQuotationDrawingDataUrl({
      dataUrl: raw,
      quoteId: params.quoteId,
      headers: params.headers,
      signal: params.signal,
    });
    fileId = staged.fileId;
  }

  if (!fileId) {
    return { overrideSrc: null };
  }

  const res = await fetch("/api/quotes/drawing", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...params.headers },
    body: JSON.stringify({
      action: "export_url",
      fileId,
      quoteId: params.quoteId || null,
    }),
    signal: params.signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || `Failed to authorize quotation drawing for PDF export (${res.status})`);
  }

  if (data?.mode === "remote_url" && typeof data?.url === "string" && data.url.startsWith("https://")) {
    return { overrideSrc: data.url };
  }

  if (data?.mode === "inline_data_uri_local_http" && typeof data?.fetchUrl === "string") {
    const imgRes = await fetch(data.fetchUrl, {
      cache: "no-store",
      headers: { ...params.headers },
      signal: params.signal,
    });
    if (!imgRes.ok) {
      throw new Error(`Failed to fetch stored drawing for export (${imgRes.status})`);
    }
    const blob = await imgRes.blob();
    const dataUri = await blobToDataUrl(blob);
    return { overrideSrc: dataUri };
  }

  return { overrideSrc: null };
}
