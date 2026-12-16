import crypto from "crypto";

export interface SupabaseStorageConfig {
  url: string;
  bucket: string;
  secretKey: string;
}

function isPlaceholderValue(val: string): boolean {
  const s = val.trim();
  if (!s) return true;
  if (/^(your|replace|placeholder|<your|todo|changeme)/i.test(s)) return true;
  if (/placeholder/i.test(s)) return true;
  return false;
}

export function getSupabaseStorageConfig():
  | { configured: true; config: SupabaseStorageConfig }
  | { configured: false; error: string } {
  const rawUrl = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const rawBucket = (process.env.SUPABASE_STORAGE_BUCKET || "aven360-private-releases").trim();
  const rawSecret = (process.env.SUPABASE_SECRET_KEY || "").trim();

  if (!rawUrl || !/^https?:\/\//i.test(rawUrl) || isPlaceholderValue(rawUrl)) {
    return { configured: false, error: "SUPABASE_URL is missing or invalid on this server." };
  }
  if (!rawBucket || isPlaceholderValue(rawBucket)) {
    return { configured: false, error: "SUPABASE_STORAGE_BUCKET is missing or invalid on this server." };
  }
  if (!rawSecret || isPlaceholderValue(rawSecret) || rawSecret.length < 24) {
    return {
      configured: false,
      error: "SUPABASE_SECRET_KEY is missing or still set to a placeholder on this environment.",
    };
  }

  return {
    configured: true,
    config: {
      url: rawUrl,
      bucket: rawBucket,
      secretKey: rawSecret,
    },
  };
}

function getSupabaseServerHeaders(secretKey: string): Record<string, string> {
  // Legacy service_role JWTs require both apikey + Authorization: Bearer.
  // Modern sb_secret_ keys are not JWS tokens and must be sent via apikey only.
  if (secretKey.split(".").length === 3) {
    return {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
    };
  }
  return {
    apikey: secretKey,
  };
}

function encodeObjectPathSegments(objectPath: string): string {
  return objectPath
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function isValidReleaseObjectPath(objectPath: string, platform?: "android" | "ios"): boolean {
  if (!objectPath || objectPath.includes("..") || objectPath.startsWith("/")) return false;
  if (/^https?:\/\//i.test(objectPath)) return false;
  const re = platform
    ? new RegExp(`^${platform}/v[a-zA-Z0-9._-]+_b\\d+_[a-zA-Z0-9_-]+\\.${platform === "android" ? "apk" : "ipa"}$`)
    : /^(android|ios)\/v[a-zA-Z0-9._-]+_b\d+_[a-zA-Z0-9_-]+\.(apk|ipa)$/;
  return re.test(objectPath);
}

export function buildVersionedReleaseObjectPath(params: {
  platform: "android" | "ios";
  versionName: string;
  buildNumber: number;
  releaseId: string;
}): string {
  const safeVer = params.versionName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^_+|_+$/g, "") || "1.0.0";
  const safeBuild = Math.max(1, Math.floor(Number(params.buildNumber) || 1));
  const safeRel = params.releaseId.replace(/[^a-zA-Z0-9_-]/g, "");
  const suffix = crypto.randomBytes(3).toString("hex");
  const ext = params.platform === "android" ? "apk" : "ipa";
  return `${params.platform}/v${safeVer}_b${safeBuild}_${safeRel}_${suffix}.${ext}`;
}

export async function createSupabaseSignedUploadUrl(params: {
  objectPath: string;
}): Promise<
  | { ok: true; uploadUrl: string; token: string; objectPath: string; expiresInSeconds: number }
  | { ok: false; status: number; error: string }
> {
  const cfgRes = getSupabaseStorageConfig();
  if (cfgRes.configured === false) {
    return { ok: false, status: 503, error: cfgRes.error };
  }
  if (!isValidReleaseObjectPath(params.objectPath)) {
    return { ok: false, status: 400, error: "Invalid versioned release object path." };
  }

  const { url, bucket, secretKey } = cfgRes.config;
  const endpoint = `${url}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodeObjectPathSegments(
    params.objectPath
  )}`;

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...getSupabaseServerHeaders(secretKey),
      "Content-Type": "application/json",
      "x-upsert": "false",
    },
    body: JSON.stringify({}),
  });
  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !json?.url) {
    return {
      ok: false,
      status: resp.status >= 400 ? resp.status : 502,
      error: json?.message || json?.error || `Supabase signed upload failed (HTTP ${resp.status}).`,
    };
  }

  const rawSignedPath = String(json.url);
  const fullUploadUrl = rawSignedPath.startsWith("http")
    ? rawSignedPath
    : `${url}/storage/v1${rawSignedPath.startsWith("/") ? "" : "/"}${rawSignedPath}`;

  return {
    ok: true,
    uploadUrl: fullUploadUrl,
    token: String(json.token || ""),
    objectPath: params.objectPath,
    expiresInSeconds: 7200,
  };
}

export async function uploadSupabaseReleaseBufferDirect(params: {
  objectPath: string;
  platform: "android" | "ios";
  buffer: Buffer;
}): Promise<
  | { ok: true; objectPath: string; checksumSha256: string; fileSizeBytes: number }
  | { ok: false; status: number; error: string }
> {
  const cfgRes = getSupabaseStorageConfig();
  if (cfgRes.configured === false) {
    return { ok: false, status: 503, error: cfgRes.error };
  }
  const v = inspectReleaseBinaryBuffer({ platform: params.platform, buffer: params.buffer });
  if (v.ok === false) {
    return { ok: false, status: 400, error: v.error };
  }

  const { url, bucket, secretKey } = cfgRes.config;
  const endpoint = `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeObjectPathSegments(params.objectPath)}`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...getSupabaseServerHeaders(secretKey),
      "Content-Type": params.platform === "android" ? "application/vnd.android.package-archive" : "application/octet-stream",
      "x-upsert": "false",
    },
    body: new Uint8Array(params.buffer),
  });

  if (!resp.ok) {
    const errJson: any = await resp.json().catch(() => ({}));
    return {
      ok: false,
      status: resp.status,
      error: errJson?.message || errJson?.error || `Supabase object upload failed (HTTP ${resp.status}).`,
    };
  }

  return {
    ok: true,
    objectPath: params.objectPath,
    checksumSha256: v.checksumSha256,
    fileSizeBytes: params.buffer.length,
  };
}

const DEFAULT_TRUSTED_APK_CERT_SHA256 =
  "bd32e4dae0bd502a1d7873a5581837e213b0402bd337da57b076dcdb5eab5342";

function getTrustedApkCertSha256Set(): Set<string> {
  const configured = (process.env.AVEN_TRUSTED_APK_CERT_SHA256 || DEFAULT_TRUSTED_APK_CERT_SHA256)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-f0-9]{64}$/.test(s));
  return new Set(configured.length > 0 ? configured : [DEFAULT_TRUSTED_APK_CERT_SHA256]);
}

function readLengthPrefixedSlice(buf: Buffer, offset: number): { slice: Buffer; nextOffset: number } | null {
  if (offset + 4 > buf.length) return null;
  const len = buf.readUInt32LE(offset);
  const start = offset + 4;
  const end = start + len;
  if (end > buf.length) return null;
  return { slice: buf.subarray(start, end), nextOffset: end };
}

function computeApkV2ContentDigest(sections: Buffer[], hashAlg: "sha256" | "sha512"): Buffer {
  const chunkSize = 1024 * 1024;
  const chunkDigests: Buffer[] = [];
  const lenPrefix = Buffer.alloc(4);
  for (const sec of sections) {
    for (let off = 0; off < sec.length; off += chunkSize) {
      const end = Math.min(sec.length, off + chunkSize);
      const chunk = sec.subarray(off, end);
      lenPrefix.writeUInt32LE(chunk.length, 0);
      const d = crypto.createHash(hashAlg).update(Buffer.from([0xa5])).update(lenPrefix).update(chunk).digest();
      chunkDigests.push(d);
    }
  }
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(chunkDigests.length, 0);
  const root = crypto.createHash(hashAlg).update(Buffer.from([0x5a])).update(countBuf);
  for (const cd of chunkDigests) root.update(cd);
  return root.digest();
}

export function verifyApkV2CryptographicSignature(b: Buffer):
  | { ok: true; certSha256: string; subject: string; sigAlgId: number }
  | { ok: false; error: string } {
  // Locate ZIP End of Central Directory (EoCD: 0x06054b50)
  const minScan = Math.max(0, b.length - 65557);
  let eocdOffset = -1;
  for (let i = b.length - 22; i >= minScan; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      const commentLen = b.readUInt16LE(i + 20);
      if (i + 22 + commentLen === b.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, error: "Invalid APK ZIP structure (EoCD header missing)." };
  }

  const centralDirOffset = b.readUInt32LE(eocdOffset + 16);
  if (centralDirOffset < 32 || centralDirOffset >= eocdOffset) {
    return { ok: false, error: "Invalid APK central directory offset." };
  }

  // Verify APK Signing Block magic footer ("APK Sig Block 42") immediately before Central Directory
  const magicSlice = b.subarray(centralDirOffset - 16, centralDirOffset);
  if (!magicSlice.equals(Buffer.from("APK Sig Block 42", "ascii"))) {
    return { ok: false, error: "APK Signing Block v2 footer missing." };
  }

  const sizeFooter = Number(b.readBigUInt64LE(centralDirOffset - 24));
  const sigBlockStart = centralDirOffset - sizeFooter - 8;
  if (sigBlockStart < 0 || sigBlockStart + 8 > centralDirOffset - 24) {
    return { ok: false, error: "Malformed APK Signing Block boundaries." };
  }
  const sizeHeader = Number(b.readBigUInt64LE(sigBlockStart));
  if (sizeHeader !== sizeFooter) {
    return { ok: false, error: "APK Signing Block header/footer size mismatch." };
  }

  // Locate Scheme v2 Pair ID (0x7109871a)
  let pairOff = sigBlockStart + 8;
  const pairsEnd = centralDirOffset - 24;
  let v2Block: Buffer | null = null;
  while (pairOff + 12 <= pairsEnd) {
    const pairSize = Number(b.readBigUInt64LE(pairOff));
    if (pairSize < 4 || pairOff + 8 + pairSize > pairsEnd) break;
    const id = b.readUInt32LE(pairOff + 8);
    if (id === 0x7109871a) {
      v2Block = b.subarray(pairOff + 12, pairOff + 8 + pairSize);
      break;
    }
    pairOff += 8 + pairSize;
  }
  if (!v2Block) {
    return { ok: false, error: "APK Signature Scheme v2 block (0x7109871a) not found." };
  }

  const signersSeq = readLengthPrefixedSlice(v2Block, 0);
  if (!signersSeq) return { ok: false, error: "Malformed v2 signers sequence." };
  const signer = readLengthPrefixedSlice(signersSeq.slice, 0);
  if (!signer) return { ok: false, error: "No APK v2 signer found." };

  const signedDataPart = readLengthPrefixedSlice(signer.slice, 0);
  if (!signedDataPart) return { ok: false, error: "Malformed v2 signedData." };
  const signedDataBytes = signedDataPart.slice;

  const signaturesSeq = readLengthPrefixedSlice(signer.slice, signedDataPart.nextOffset);
  if (!signaturesSeq) return { ok: false, error: "Malformed v2 signatures sequence." };
  const pubKeyPart = readLengthPrefixedSlice(signer.slice, signaturesSeq.nextOffset);
  if (!pubKeyPart) return { ok: false, error: "Malformed v2 public key." };

  // Parse signedData: [digests, certificates, additionalAttributes]
  const digestsSeq = readLengthPrefixedSlice(signedDataBytes, 0);
  if (!digestsSeq) return { ok: false, error: "Malformed v2 digests sequence." };
  const certsSeq = readLengthPrefixedSlice(signedDataBytes, digestsSeq.nextOffset);
  if (!certsSeq) return { ok: false, error: "Malformed v2 certificates sequence." };
  const leafCertPart = readLengthPrefixedSlice(certsSeq.slice, 0);
  if (!leafCertPart || leafCertPart.slice.length < 32) {
    return { ok: false, error: "Missing leaf X.509 certificate in APK v2 block." };
  }

  const leafCertDer = leafCertPart.slice;
  const certSha256 = crypto.createHash("sha256").update(leafCertDer).digest("hex").toLowerCase();
  const trustedCerts = getTrustedApkCertSha256Set();
  if (!trustedCerts.has(certSha256)) {
    return {
      ok: false,
      error: `Untrusted APK signing certificate (${certSha256.slice(0, 16)}…). Release rejected.`,
    };
  }

  let x509: crypto.X509Certificate;
  try {
    x509 = new crypto.X509Certificate(leafCertDer);
    const spkiFromCert = x509.publicKey.export({ type: "spki", format: "der" });
    if (!spkiFromCert.equals(pubKeyPart.slice)) {
      return { ok: false, error: "APK certificate public key does not match signer public key." };
    }
  } catch {
    return { ok: false, error: "Invalid X.509 certificate inside APK." };
  }

  // Verify signature over signedDataBytes for the first supported signature entry
  let sigVerified = false;
  let verifiedHashAlg: "sha256" | "sha512" = "sha256";
  let matchedAlgId = 0;
  let sigOff = 0;
  while (sigOff < signaturesSeq.slice.length) {
    const sigEntry = readLengthPrefixedSlice(signaturesSeq.slice, sigOff);
    if (!sigEntry) break;
    sigOff = sigEntry.nextOffset;
    if (sigEntry.slice.length < 8) continue;
    const algId = sigEntry.slice.readUInt32LE(0);
    const sigBytesPart = readLengthPrefixedSlice(sigEntry.slice, 4);
    if (!sigBytesPart) continue;
    const sigBytes = sigBytesPart.slice;

    if (algId === 0x0103 || algId === 0x0201) {
      verifiedHashAlg = "sha256";
      sigVerified = crypto.verify("sha256", signedDataBytes, x509.publicKey, sigBytes);
    } else if (algId === 0x0104 || algId === 0x0202) {
      verifiedHashAlg = "sha512";
      sigVerified = crypto.verify("sha512", signedDataBytes, x509.publicKey, sigBytes);
    } else if (algId === 0x0101) {
      verifiedHashAlg = "sha256";
      sigVerified = crypto.verify(
        "sha256",
        signedDataBytes,
        { key: x509.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
        sigBytes
      );
    } else if (algId === 0x0102) {
      verifiedHashAlg = "sha512";
      sigVerified = crypto.verify(
        "sha512",
        signedDataBytes,
        { key: x509.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 64 },
        sigBytes
      );
    }
    if (sigVerified) {
      matchedAlgId = algId;
      break;
    }
  }
  if (!sigVerified) {
    return { ok: false, error: "APK v2 cryptographic signature verification failed." };
  }

  // Find digest matching matchedAlgId and verify full 1MB-chunk Merkle digest across APK sections
  let signedDigest: Buffer | null = null;
  let dOff = 0;
  while (dOff < digestsSeq.slice.length) {
    const dEntry = readLengthPrefixedSlice(digestsSeq.slice, dOff);
    if (!dEntry) break;
    dOff = dEntry.nextOffset;
    if (dEntry.slice.length < 8) continue;
    const dAlg = dEntry.slice.readUInt32LE(0);
    const dBytesPart = readLengthPrefixedSlice(dEntry.slice, 4);
    if (dAlg === matchedAlgId && dBytesPart) {
      signedDigest = dBytesPart.slice;
      break;
    }
  }
  if (!signedDigest) {
    return { ok: false, error: "Matching content digest missing in APK v2 block." };
  }

  // Reconstruct EoCD with centralDirOffset pointing to sigBlockStart per AOSP v2 spec
  const patchedEocd = Buffer.from(b.subarray(eocdOffset));
  patchedEocd.writeUInt32LE(sigBlockStart, 16);
  const actualDigest = computeApkV2ContentDigest(
    [b.subarray(0, sigBlockStart), b.subarray(centralDirOffset, eocdOffset), patchedEocd],
    verifiedHashAlg
  );
  if (!actualDigest.equals(signedDigest)) {
    return { ok: false, error: "APK content integrity digest mismatch (binary tampered or corrupted)." };
  }

  return {
    ok: true,
    certSha256,
    subject: x509.subject,
    sigAlgId: matchedAlgId,
  };
}

export function inspectReleaseBinaryBuffer(params: {
  platform: "android" | "ios";
  buffer: Buffer;
}):
  | { ok: true; checksumSha256: string; fileSizeBytes: number; signatureSchemes: string[]; certSha256?: string }
  | { ok: false; error: string } {
  const b = params.buffer;
  if (!b || b.length === 0) {
    return { ok: false, error: "Empty release binary." };
  }
  if (b.length > 50 * 1024 * 1024) {
    return { ok: false, error: "Binary exceeds 50 MB private storage limit." };
  }

  const signatureSchemes: string[] = [];
  let certSha256: string | undefined;
  if (params.platform === "android") {
    if (!(b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)) {
      return { ok: false, error: "Invalid APK archive header (expected ZIP/APK signature)." };
    }
    if (!b.includes(Buffer.from("AndroidManifest.xml", "utf8"))) {
      return { ok: false, error: "Uploaded ZIP is missing compiled AndroidManifest.xml." };
    }
    const v2Check = verifyApkV2CryptographicSignature(b);
    if (v2Check.ok === false) {
      return { ok: false, error: v2Check.error };
    }
    signatureSchemes.push("v2_apk_sig_block_cryptographic_verified");
    certSha256 = v2Check.certSha256;
  }

  const checksumSha256 = crypto.createHash("sha256").update(b).digest("hex");
  return {
    ok: true,
    checksumSha256,
    fileSizeBytes: b.length,
    signatureSchemes,
    certSha256,
  };
}

export async function verifySupabaseUploadedReleaseArtifact(params: {
  objectPath: string;
  platform: "android" | "ios";
  expectedSha256?: string;
  expectedSizeBytes?: number;
}): Promise<
  | { ok: true; checksumSha256: string; fileSizeBytes: number; signatureSchemes: string[] }
  | { ok: false; status: number; code: string; error: string }
> {
  const cfgRes = getSupabaseStorageConfig();
  if (cfgRes.configured === false) {
    return { ok: false, status: 503, code: "SUPABASE_UNCONFIGURED", error: cfgRes.error };
  }
  if (!isValidReleaseObjectPath(params.objectPath, params.platform)) {
    return { ok: false, status: 400, code: "INVALID_OBJECT_PATH", error: "Invalid Supabase release object path." };
  }

  const { url, bucket, secretKey } = cfgRes.config;
  const endpoint = `${url}/storage/v1/object/authenticated/${encodeURIComponent(
    bucket
  )}/${encodeObjectPathSegments(params.objectPath)}`;

  const resp = await fetch(endpoint, {
    method: "GET",
    headers: getSupabaseServerHeaders(secretKey),
  });
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status === 404 ? 404 : 502,
      code: "STORAGE_OBJECT_MISSING",
      error: `Uploaded binary not found or inaccessible in private Supabase storage (HTTP ${resp.status}).`,
    };
  }

  const buf = Buffer.from(await resp.arrayBuffer());
  const check = inspectReleaseBinaryBuffer({ platform: params.platform, buffer: buf });
  if (check.ok === false) {
    return { ok: false, status: 422, code: "INVALID_OR_UNSIGNED_BINARY", error: check.error };
  }

  if (params.expectedSizeBytes && params.expectedSizeBytes > 0 && check.fileSizeBytes !== params.expectedSizeBytes) {
    return {
      ok: false,
      status: 422,
      code: "SIZE_MISMATCH",
      error: `Uploaded file size (${check.fileSizeBytes}B) does not match expected size (${params.expectedSizeBytes}B).`,
    };
  }
  if (
    params.expectedSha256 &&
    params.expectedSha256.trim().length > 0 &&
    check.checksumSha256.toLowerCase() !== params.expectedSha256.trim().toLowerCase()
  ) {
    return {
      ok: false,
      status: 422,
      code: "CHECKSUM_MISMATCH",
      error: "Uploaded binary SHA-256 verification failed; release metadata rejected.",
    };
  }

  return {
    ok: true,
    checksumSha256: check.checksumSha256,
    fileSizeBytes: check.fileSizeBytes,
    signatureSchemes: check.signatureSchemes,
  };
}

export async function createSupabaseSignedDownloadUrl(params: {
  objectPath: string;
  downloadFileName: string;
  expiresInSeconds?: number;
}): Promise<
  | { ok: true; signedUrl: string; expiresInSeconds: number }
  | { ok: false; status: number; error: string }
> {
  const cfgRes = getSupabaseStorageConfig();
  if (cfgRes.configured === false) {
    return { ok: false, status: 503, error: cfgRes.error };
  }
  if (!isValidReleaseObjectPath(params.objectPath)) {
    return { ok: false, status: 400, error: "Invalid stored release object reference." };
  }

  const expiresIn = Math.min(120, Math.max(30, Math.floor(Number(params.expiresInSeconds) || 60)));
  const { url, bucket, secretKey } = cfgRes.config;
  const endpoint = `${url}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodeObjectPathSegments(
    params.objectPath
  )}`;

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...getSupabaseServerHeaders(secretKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expiresIn }),
  });
  const json: any = await resp.json().catch(() => ({}));
  const rawSignedUrl = String(json?.signedURL || json?.signedUrl || "");
  if (!resp.ok || !rawSignedUrl) {
    return {
      ok: false,
      status: resp.status >= 400 ? resp.status : 502,
      error: json?.message || json?.error || `Unable to issue Supabase signed download URL (HTTP ${resp.status}).`,
    };
  }

  const baseSigned = rawSignedUrl.startsWith("http")
    ? rawSignedUrl
    : `${url}/storage/v1${rawSignedUrl.startsWith("/") ? "" : "/"}${rawSignedUrl}`;
  const sep = baseSigned.includes("?") ? "&" : "?";
  const signedUrl = `${baseSigned}${sep}download=${encodeURIComponent(params.downloadFileName)}`;

  return { ok: true, signedUrl, expiresInSeconds: expiresIn };
}

export async function deleteSupabaseReleaseObject(objectPath: string): Promise<boolean> {
  const cfgRes = getSupabaseStorageConfig();
  if (!cfgRes.configured || !isValidReleaseObjectPath(objectPath)) return false;
  const { url, bucket, secretKey } = cfgRes.config;
  const endpoint = `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeObjectPathSegments(objectPath)}`;
  try {
    const resp = await fetch(endpoint, {
      method: "DELETE",
      headers: getSupabaseServerHeaders(secretKey),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
