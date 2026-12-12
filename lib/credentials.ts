/**
 * Credential validation helpers to ensure placeholder env values
 * (e.g. "your_cloudinary_api_key", "your_brevo_api_key", "<secret>")
 * are never treated as live configured services.
 */

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^your[_-]/i,
  /_here$/i,
  /^replace[_-]/i,
  /^changeme$/i,
  /^placeholder/i,
  /^example/i,
  /^sample[_-]/i,
  /^dummy/i,
  /^test[_-]?key$/i,
  /^<[^>]+>$/,
  /^x{4,}$/i,
  /your_cloudinary/i,
  /your_cloud_name/i,
  /your_api_key/i,
  /your_api_secret/i,
  /your_brevo/i,
];

export function isPlaceholderCredentialValue(value?: string | null): boolean {
  const trimmed = String(value || "").trim();
  if (!trimmed) return true;
  if (trimmed === "••••••••" || trimmed === "********") return true;
  return PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed));
}

export function isValidCredentialValue(value?: string | null, minLength = 4): boolean {
  const trimmed = String(value || "").trim();
  if (trimmed.length < minLength) return false;
  return !isPlaceholderCredentialValue(trimmed);
}

export function isValidSenderEmail(email?: string | null): boolean {
  const trimmed = String(email || "").trim().toLowerCase();
  if (!trimmed || isPlaceholderCredentialValue(trimmed)) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  const domain = trimmed.split("@")[1] || "";
  if (domain === "example.com" || domain === "example.org" || domain === "example.net" || domain === "yourdomain.com") {
    return false;
  }
  return true;
}

export interface ValidatedCloudinaryConfig {
  configured: boolean;
  hasPlaceholder: boolean;
  placeholderFields: string[];
  missingFields: string[];
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
  privateFolder: string;
}

export function getValidatedCloudinaryCredentials(): ValidatedCloudinaryConfig {
  const stripQuotes = (v?: string) => String(v || "").trim().replace(/^['"]|['"]$/g, "").trim();
  let rawCloudName = stripQuotes(process.env.CLOUDINARY_CLOUD_NAME);
  let rawApiKey = stripQuotes(process.env.CLOUDINARY_API_KEY);
  let rawApiSecret = stripQuotes(process.env.CLOUDINARY_API_SECRET);

  // Fallback parse CLOUDINARY_URL only if individual vars are absent and URL itself is valid
  const rawUrl = stripQuotes(process.env.CLOUDINARY_URL);
  if ((!rawCloudName || !rawApiKey || !rawApiSecret) && rawUrl.startsWith("cloudinary://") && !isPlaceholderCredentialValue(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (!rawCloudName && parsed.hostname) rawCloudName = parsed.hostname;
      if (!rawApiKey && parsed.username) rawApiKey = decodeURIComponent(parsed.username);
      if (!rawApiSecret && parsed.password) rawApiSecret = decodeURIComponent(parsed.password);
    } catch {}
  }

  const placeholderFields: string[] = [];
  if (rawCloudName && isPlaceholderCredentialValue(rawCloudName)) placeholderFields.push("CLOUDINARY_CLOUD_NAME");
  if (rawApiKey && isPlaceholderCredentialValue(rawApiKey)) placeholderFields.push("CLOUDINARY_API_KEY");
  if (rawApiSecret && isPlaceholderCredentialValue(rawApiSecret)) placeholderFields.push("CLOUDINARY_API_SECRET");
  if (rawUrl && isPlaceholderCredentialValue(rawUrl)) placeholderFields.push("CLOUDINARY_URL");

  const missingFields: string[] = [];
  if (!rawCloudName) missingFields.push("CLOUDINARY_CLOUD_NAME");
  if (!rawApiKey) missingFields.push("CLOUDINARY_API_KEY");
  if (!rawApiSecret) missingFields.push("CLOUDINARY_API_SECRET");

  const anyProvided = Boolean(rawCloudName || rawApiKey || rawApiSecret || rawUrl);
  const hasPlaceholder = placeholderFields.length > 0;

  const configured =
    !hasPlaceholder &&
    isValidCredentialValue(rawCloudName, 2) &&
    isValidCredentialValue(rawApiKey, 6) &&
    isValidCredentialValue(rawApiSecret, 8);

  if (anyProvided && hasPlaceholder) {
    console.warn(`Cloudinary configuration rejected: placeholder value detected in [${placeholderFields.join(", ")}].`);
  }

  return {
    configured,
    hasPlaceholder,
    placeholderFields,
    missingFields,
    cloudName: configured ? rawCloudName : "",
    apiKey: configured ? rawApiKey : "",
    apiSecret: configured ? rawApiSecret : "",
    folder: (process.env.CLOUDINARY_FOLDER || "new_erp").trim(),
    privateFolder: (process.env.CLOUDINARY_PRIVATE_FOLDER || "aven360_private").trim(),
  };
}
