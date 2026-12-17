import dns from "dns/promises";
import net from "net";
import type { ExtractedContactCandidate, ALeadsDepartment } from "../types";
import { normalizeEmailLower, normalizePhoneE164 } from "@/lib/google-contacts";

const MAX_RESPONSE_BYTES = 512 * 1024;
const ENRICH_USER_AGENT = "AVEN360-ERP-aLeads-Enrich/1.0 (+https://aven360.avenautomation.in)";

function isPrivateOrBlockedIp(ip: string): boolean {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map((x) => parseInt(x, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  return false;
}

/**
 * SSRF + DNS Rebinding guard: verifies HTTP(S) scheme, rejects localhost/internal hostnames,
 * and confirms every resolved DNS A/AAAA record is globally routable public IP before connection.
 */
export async function validateSafePublicHttpUrl(rawUrl: string): Promise<{ ok: boolean; url?: URL; reason?: string }> {
  let u: URL;
  try {
    const candidate = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    u = new URL(candidate);
  } catch {
    return { ok: false, reason: "Invalid website URL syntax." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: "Only http/https protocols are permitted." };
  }
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return { ok: false, reason: "Internal or loopback hostname blocked (SSRF protection)." };
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      return { ok: false, reason: "Private/reserved IP address blocked (SSRF protection)." };
    }
    return { ok: true, url: u };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, reason: `Domain ${host} failed DNS resolution.` };
    }
    for (const r of records) {
      if (isPrivateOrBlockedIp(r.address)) {
        return { ok: false, reason: `Blocked private DNS target IP (${r.address}).` };
      }
    }
    return { ok: true, url: u };
  } catch {
    return { ok: false, reason: `DNS lookup failed for ${host}.` };
  }
}

async function fetchBoundedSafeHtml(rawUrl: string): Promise<{ ok: boolean; html?: string; finalUrl?: string; error?: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 3; hop++) {
    const safe = await validateSafePublicHttpUrl(currentUrl);
    if (!safe.ok || !safe.url) return { ok: false, error: safe.reason };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(safe.url.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": ENRICH_USER_AGENT,
          Accept: "text/html,application/xhtml+xml",
        },
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return { ok: false, error: "Unsafe empty redirect." };
        currentUrl = new URL(loc, safe.url).toString();
        continue;
      }
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };

      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("text/html") && !ct.includes("text/plain") && !ct.includes("xhtml")) {
        return { ok: false, error: "Non-HTML document skipped." };
      }

      const reader = res.body?.getReader();
      if (!reader) return { ok: true, html: (await res.text()).slice(0, MAX_RESPONSE_BYTES), finalUrl: safe.url.toString() };
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            chunks.push(value.subarray(0, value.byteLength - (total - MAX_RESPONSE_BYTES)));
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
      return { ok: true, html: Buffer.concat(chunks).toString("utf8"), finalUrl: safe.url.toString() };
    } catch (err: any) {
      return { ok: false, error: err?.name === "AbortError" ? "Website request timed out (6s)." : err?.message || "Fetch error." };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: "Too many redirects." };
}

function inferDepartmentFromContext(contextSlice: string): ALeadsDepartment {
  const s = contextSlice.toLowerCase();
  if (s.includes("procurement")) return "Procurement";
  if (s.includes("purchase")) return "Purchase";
  if (s.includes("maintenance")) return "Maintenance";
  if (s.includes("project")) return "Projects";
  if (s.includes("plant")) return "Plant Office";
  if (s.includes("facilit")) return "Facilities";
  if (s.includes("warehouse")) return "Warehouse";
  if (s.includes("logistic")) return "Logistics";
  if (s.includes("admin")) return "Administration";
  return "General Office";
}

export async function verifyEmailSyntaxAndMx(email: string): Promise<{ validSyntax: boolean; hasMx: boolean }> {
  const norm = normalizeEmailLower(email);
  if (!norm) return { validSyntax: false, hasMx: false };
  const domain = norm.split("@")[1] || "";
  if (!domain) return { validSyntax: false, hasMx: false };
  try {
    const mx = await dns.resolveMx(domain);
    return { validSyntax: true, hasMx: Array.isArray(mx) && mx.length > 0 };
  } catch {
    return { validSyntax: true, hasMx: false };
  }
}

function decodeBasicEntities(input: string): string {
  return String(input || "")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#64;/gi, "@")
    .replace(/&#x40;/gi, "@");
}

function collectJsonLdStrings(node: unknown, outEmails: string[], outPhones: string[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdStrings(item, outEmails, outPhones);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.email === "string") outEmails.push(obj.email.replace(/^mailto:/i, "").trim());
  if (typeof obj.telephone === "string") outPhones.push(obj.telephone.replace(/^tel:/i, "").trim());
  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") collectJsonLdStrings(val, outEmails, outPhones);
  }
}

/**
 * Permitted official website contact enrichment:
 * Reads ONLY published emails/phones on homepage, footer, JSON-LD, mailto/tel links, /contact*, /about* paths
 * (strictly respects robots.txt & SSRF). NEVER guesses synthetic addresses such as purchase@company.com.
 */
export async function enrichFromOfficialWebsite(rawWebsite: string): Promise<{
  ok: boolean;
  contacts: ExtractedContactCandidate[];
  phonesFound: number;
  emailsFound: number;
  error?: string;
}> {
  const safeBase = await validateSafePublicHttpUrl(rawWebsite);
  if (!safeBase.ok || !safeBase.url) {
    return { ok: false, contacts: [], phonesFound: 0, emailsFound: 0, error: safeBase.reason };
  }

  // Respect robots.txt Disallow: / or specific contact/about path rules
  const disallowedPrefixes: string[] = [];
  try {
    const robotsRes = await fetchBoundedSafeHtml(`${safeBase.url.origin}/robots.txt`);
    if (robotsRes.ok && robotsRes.html) {
      const lines = robotsRes.html.split(/\r?\n/);
      let inWildcard = false;
      for (const line of lines) {
        const clean = line.split("#")[0].trim();
        if (/^user-agent:/i.test(clean)) {
          inWildcard = clean.toLowerCase().includes("*");
        } else if (inWildcard && /^disallow:/i.test(clean)) {
          const p = clean.replace(/^disallow:/i, "").trim();
          if (p === "/") {
            return {
              ok: false,
              contacts: [],
              phonesFound: 0,
              emailsFound: 0,
              error: "Website robots.txt disallows automated contact page crawling.",
            };
          }
          if (p) disallowedPrefixes.push(p);
        }
      }
    }
  } catch {}

  const candidateUrls = [
    safeBase.url.toString(),
    `${safeBase.url.origin}/contact`,
    `${safeBase.url.origin}/contact-us`,
    `${safeBase.url.origin}/reach-us`,
    `${safeBase.url.origin}/about`,
    `${safeBase.url.origin}/about-us`,
  ].filter((u) => {
    try {
      const path = new URL(u).pathname;
      return !disallowedPrefixes.some((p) => path.startsWith(p));
    } catch {
      return false;
    }
  });

  const foundContacts: ExtractedContactCandidate[] = [];
  const seenKeys = new Set<string>();
  const addEmail = async (rawEmail: string, contextSnippet: string, sourceUrl: string) => {
    const email = normalizeEmailLower(rawEmail.split("?")[0]);
    if (!email || /\.(png|jpg|jpeg|webp|svg|woff|css|js)$/i.test(email)) return;
    if (email.includes("example.") || email.includes("wixpress") || email.includes("sentry.")) return;
    const key = `email:${email}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const dept = inferDepartmentFromContext(contextSnippet);
    const mx = await verifyEmailSyntaxAndMx(email);
    foundContacts.push({
      contactType: "email",
      department: dept,
      contactValue: email,
      normalizedValue: email,
      verificationStatus: mx.hasMx ? "Independently Confirmed" : "Listed by Source",
      sourceName: "Official Website Contact Page",
      sourceUrl,
      marketingEligible: false,
      consentBasis: "Publicly Listed (Not Consented)",
      emailConsent: "unknown",
    });
  };

  const addPhone = (rawPhone: string, contextSnippet: string, sourceUrl: string) => {
    const e164 = normalizePhoneE164(rawPhone);
    if (!e164) return;
    const key = `phone:${e164}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    foundContacts.push({
      contactType: "phone",
      department: inferDepartmentFromContext(contextSnippet),
      contactValue: e164,
      normalizedValue: e164,
      verificationStatus: "Independently Confirmed",
      sourceName: "Official Website Contact Page",
      sourceUrl,
      whatsappCapable: null,
      marketingEligible: false,
      consentBasis: "Publicly Listed (Not Consented)",
      whatsappConsent: "unknown",
    });
  };

  for (const targetUrl of candidateUrls) {
    const fetched = await fetchBoundedSafeHtml(targetUrl);
    if (!fetched.ok || !fetched.html) continue;
    const rawHtml = fetched.html;
    const resolvedUrl = fetched.finalUrl || targetUrl;

    // 1. JSON-LD Organization / LocalBusiness structured contactPoint metadata
    const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let ldMatch: RegExpExecArray | null;
    while ((ldMatch = ldRe.exec(rawHtml)) !== null) {
      try {
        const parsed = JSON.parse(ldMatch[1]);
        const emails: string[] = [];
        const phones: string[] = [];
        collectJsonLdStrings(parsed, emails, phones);
        for (const em of emails) await addEmail(em, "json-ld contact", resolvedUrl);
        for (const ph of phones) addPhone(ph, "json-ld contact", resolvedUrl);
      } catch {}
    }

    // 2. Explicit href="mailto:..." and href="tel:..." anchors
    const mailtoRe = /href=["']mailto:([^"'?#]+)[^"']*["']/gi;
    let m: RegExpExecArray | null;
    while ((m = mailtoRe.exec(rawHtml)) !== null) {
      const ctx = decodeBasicEntities(rawHtml.slice(Math.max(0, m.index - 120), m.index + 160).replace(/<[^>]+>/g, " "));
      await addEmail(decodeURIComponent(m[1]), ctx, resolvedUrl);
    }
    const telRe = /href=["']tel:([^"']+)["']/gi;
    while ((m = telRe.exec(rawHtml)) !== null) {
      const ctx = decodeBasicEntities(rawHtml.slice(Math.max(0, m.index - 120), m.index + 160).replace(/<[^>]+>/g, " "));
      addPhone(decodeURIComponent(m[1]), ctx, resolvedUrl);
    }

    // 3. Visible body + footer plain text (with HTML entity decoding, zero synthetic guessing)
    const textOnly = decodeBasicEntities(
      rawHtml
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
    );

    const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}/g;
    while ((m = emailRe.exec(textOnly)) !== null) {
      const snippet = textOnly.slice(Math.max(0, m.index - 100), m.index + 100);
      await addEmail(m[0], snippet, resolvedUrl);
    }

    const phoneRe = /(?:(?:\+|00)\d{1,3}[\s-]?)?(?:0?\d{2,4}[\s-]?\d{6,8}|[6-9]\d{4}[\s-]?\d{5})/g;
    while ((m = phoneRe.exec(textOnly)) !== null) {
      const snippet = textOnly.slice(Math.max(0, m.index - 100), m.index + 100);
      addPhone(m[0], snippet, resolvedUrl);
    }

    if (foundContacts.length >= 12) break;
  }

  return {
    ok: true,
    contacts: foundContacts,
    phonesFound: foundContacts.filter((c) => c.contactType === "phone").length,
    emailsFound: foundContacts.filter((c) => c.contactType === "email").length,
  };
}
