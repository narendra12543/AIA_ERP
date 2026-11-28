/**
 * Safe Email Metadata Normalization Utility
 * Decodes HTML entities (single & double-encoded) and parses RFC-style or structured
 * email addresses into clean, human-readable text for React rendering.
 * Never use on arbitrary HTML email bodies or with dangerouslySetInnerHTML.
 */

export interface NormalizedEmailParticipant {
  name: string;
  email: string;
  display: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  amp: "&",
  nbsp: " ",
};

function decodeEntitiesOnce(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
        ? NAMED_ENTITIES[key]
        : full;
    });
}

/**
 * Safely decodes HTML entities in metadata strings (up to 2 passes for double-encoded provider strings).
 */
export function decodeEmailMetadataText(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  let s = String(raw).trim();
  if (!s) return "";
  for (let pass = 0; pass < 2; pass++) {
    const next = decodeEntitiesOnce(s);
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Splits a recipient header string on commas/semicolons while respecting quoted display names
 * (e.g. `"Doe, John" <john@example.com>, "Acme, Inc." <sales@acme.com>`).
 */
function splitRecipientTokens(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const prev = i > 0 ? input[i - 1] : "";

    if (ch === '"' && prev !== "\\") {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === "<") angleDepth++;
      else if (ch === ">" && angleDepth > 0) angleDepth--;
      else if ((ch === "," || ch === ";") && angleDepth === 0) {
        const trimmed = current.trim();
        if (trimmed) tokens.push(trimmed);
        current = "";
        continue;
      }
    }
    current += ch;
  }

  const last = current.trim();
  if (last) tokens.push(last);
  return tokens;
}

function stripOuterQuotes(s: string): string {
  let out = s.trim();
  if (
    (out.startsWith('"') && out.endsWith('"') && out.length >= 2) ||
    (out.startsWith("'") && out.endsWith("'") && out.length >= 2)
  ) {
    out = out.slice(1, -1).trim();
  }
  return out.replace(/\\"/g, '"');
}

function parseSingleToken(token: string): NormalizedEmailParticipant | null {
  const cleaned = decodeEmailMetadataText(token);
  if (!cleaned) return null;

  // Match: Optional Display Name <email@domain>
  const angleMatch = cleaned.match(/^(.*?)<\s*([^<>\s]+@[^<>\s]+)\s*>$/);
  if (angleMatch) {
    const name = stripOuterQuotes(angleMatch[1]);
    const email = angleMatch[2].trim();
    const display = name && name.toLowerCase() !== email.toLowerCase()
      ? `${name} <${email}>`
      : email;
    return { name: name || email, email, display };
  }

  // Bare email or display-only fallback
  const bareEmailMatch = cleaned.match(/([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/);
  if (bareEmailMatch && cleaned === bareEmailMatch[1]) {
    return { name: bareEmailMatch[1], email: bareEmailMatch[1], display: bareEmailMatch[1] };
  }

  if (bareEmailMatch) {
    const email = bareEmailMatch[1];
    const name = stripOuterQuotes(cleaned.replace(email, "").replace(/[<>()]/g, "").trim());
    return {
      name: name || email,
      email,
      display: name && name.toLowerCase() !== email.toLowerCase() ? `${name} <${email}>` : email,
    };
  }

  return { name: cleaned, email: "", display: cleaned };
}

/**
 * Parses structured objects, arrays, or RFC-style comma-separated address strings
 * into normalized participant objects.
 */
export function parseEmailParticipants(raw: unknown): NormalizedEmailParticipant[] {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    const out: NormalizedEmailParticipant[] = [];
    for (const item of raw) {
      out.push(...parseEmailParticipants(item));
    }
    return out;
  }

  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const email = decodeEmailMetadataText(obj.email || obj.address || obj.mail || obj.emailAddress || "");
    const name = stripOuterQuotes(
      decodeEmailMetadataText(obj.name || obj.displayName || obj.sender || "")
    );
    if (email) {
      return [
        {
          name: name || email,
          email,
          display: name && name.toLowerCase() !== email.toLowerCase() ? `${name} <${email}>` : email,
        },
      ];
    }
    if (name) {
      return parseEmailParticipants(name);
    }
    return [];
  }

  const decoded = decodeEmailMetadataText(raw);
  if (!decoded) return [];

  const tokens = splitRecipientTokens(decoded);
  const results: NormalizedEmailParticipant[] = [];
  for (const tok of tokens) {
    const parsed = parseSingleToken(tok);
    if (parsed) results.push(parsed);
  }
  return results;
}

export function normalizeSender(fromName: unknown, fromAddress: unknown): NormalizedEmailParticipant {
  const addrList = parseEmailParticipants(fromAddress);
  const primaryAddr = addrList[0]?.email || decodeEmailMetadataText(fromAddress);
  const decodedName = stripOuterQuotes(decodeEmailMetadataText(fromName));

  // If fromName itself was RFC-formatted or HTML-encoded with angle brackets
  if (decodedName.includes("<") && decodedName.includes(">")) {
    const parsed = parseSingleToken(decodedName);
    if (parsed) {
      const email = parsed.email || primaryAddr;
      const name = parsed.name || email;
      return {
        name,
        email,
        display: email && name.toLowerCase() !== email.toLowerCase() ? `${name} <${email}>` : (email || name),
      };
    }
  }

  const name = decodedName || addrList[0]?.name || primaryAddr || "Unknown Sender";
  const email = primaryAddr || addrList[0]?.email || "";
  const display = email && name.toLowerCase() !== email.toLowerCase() ? `${name} <${email}>` : (email || name);
  return { name, email, display };
}

export function getInitials(nameOrEmail: string): string {
  const clean = stripOuterQuotes(decodeEmailMetadataText(nameOrEmail));
  if (!clean) return "?";
  const words = clean.split(/[\s.@_+\-]+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
