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
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
  privateFolder: string;
}

export function getValidatedCloudinaryCredentials(): ValidatedCloudinaryConfig {
  const rawCloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const rawApiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const rawApiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();

  const anyProvided = Boolean(rawCloudName || rawApiKey || rawApiSecret);
  const hasPlaceholder =
    (Boolean(rawCloudName) && isPlaceholderCredentialValue(rawCloudName)) ||
    (Boolean(rawApiKey) && isPlaceholderCredentialValue(rawApiKey)) ||
    (Boolean(rawApiSecret) && isPlaceholderCredentialValue(rawApiSecret));

  const configured =
    !hasPlaceholder &&
    isValidCredentialValue(rawCloudName, 2) &&
    isValidCredentialValue(rawApiKey, 6) &&
    isValidCredentialValue(rawApiSecret, 8);

  if (anyProvided && hasPlaceholder) {
    console.warn("Cloudinary configuration rejected: placeholder credential value detected.");
  }

  return {
    configured,
    hasPlaceholder,
    cloudName: configured ? rawCloudName : "",
    apiKey: configured ? rawApiKey : "",
    apiSecret: configured ? rawApiSecret : "",
    folder: (process.env.CLOUDINARY_FOLDER || "new_erp").trim(),
    privateFolder: (process.env.CLOUDINARY_PRIVATE_FOLDER || "aven360_private").trim(),
  };
}
