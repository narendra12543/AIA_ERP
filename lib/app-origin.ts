/**
 * Centralized trusted origin and Vercel Preview isolation helpers
 * for Aven360 domain migration (erp.avenautomation.in -> aven360.avenautomation.in).
 */

export const DEFAULT_CANONICAL_APP_ORIGIN = "https://aven360.avenautomation.in";

const BUILTIN_TRUSTED_ORIGINS = [
  "https://aven360.avenautomation.in",
];

export function isVercelPreview(): boolean {
  return process.env.VERCEL_ENV === "preview";
}

export function isPreviewLiveMailBlocked(): boolean {
  return isVercelPreview();
}

function normalizeOrigin(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(String(raw).trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.protocol === "http:") {
      const h = parsed.hostname.toLowerCase();
      if (process.env.VERCEL || (h !== "localhost" && h !== "127.0.0.1")) {
        return null;
      }
    }
    return parsed.origin.replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function getTrustedAppOrigins(): string[] {
  const set = new Set<string>(BUILTIN_TRUSTED_ORIGINS);

  const envCanonical = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (envCanonical) set.add(envCanonical);

  const extra = (process.env.TRUSTED_APP_ORIGINS || "")
    .split(",")
    .map((s) => normalizeOrigin(s))
    .filter((s): s is string => Boolean(s));
  for (const o of extra) set.add(o);

  if (isVercelPreview() && process.env.VERCEL_URL) {
    const previewOrigin = normalizeOrigin(`https://${process.env.VERCEL_URL}`);
    if (previewOrigin) set.add(previewOrigin);
  }

  return Array.from(set);
}

export function getCanonicalAppOrigin(): string {
  return normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) || DEFAULT_CANONICAL_APP_ORIGIN;
}

export function isTrustedAppOrigin(origin?: string | null): boolean {
  const norm = normalizeOrigin(origin);
  if (!norm) return false;
  if (getTrustedAppOrigins().includes(norm)) return true;

  if (!process.env.VERCEL) {
    try {
      const h = new URL(norm).hostname.toLowerCase();
      if (h === "localhost" || h === "127.0.0.1") return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveTrustedRequestOrigin(candidateOrigin?: string | null): string {
  const norm = normalizeOrigin(candidateOrigin);
  if (norm && isTrustedAppOrigin(norm)) {
    return norm;
  }
  return getCanonicalAppOrigin();
}

export function isTrustedOAuthCallbackUrl(
  redirectUri?: string | null,
  expectedPathname?: string | string[]
): boolean {
  if (!redirectUri) return false;
  try {
    const parsed = new URL(redirectUri.trim());
    if (expectedPathname) {
      const allowedPaths = Array.isArray(expectedPathname) ? expectedPathname : [expectedPathname];
      if (!allowedPaths.includes(parsed.pathname)) return false;
    }
    return isTrustedAppOrigin(parsed.origin);
  } catch {
    return false;
  }
}

export function isTrustedOAuthRedirectUri(redirectUri?: string | null): boolean {
  return isTrustedOAuthCallbackUrl(redirectUri, "/api/mail/oauth/callback");
}
