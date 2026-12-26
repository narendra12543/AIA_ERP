export function sanitizeEmailHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "")
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "")
    .replace(/<math\b[^<]*(?:(?!<\/math>)<[^<]*)*<\/math>/gi, "")
    .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/\s(?:on\w+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t)\s*:/gi, "blocked:")
    .replace(/data\s*:\s*(?:text\/html|image\/svg\+xml|application\/x-?javascript)/gi, "blocked:")
    .replace(/expression\s*\(/gi, "blocked(");
}

export function stripHtmlToText(html: string): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const EMAIL_TOKEN_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ANGLED_EMAIL_REGEX = /<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]{2,})>/;
const STRINGIFIED_OBJECT_REGEX = /^\[object\s+[^\]]+\]$/i;

function pushValidEmail(rawCandidate: string, seen: Set<string>, out: string[]): void {
  const trimmed = rawCandidate.trim().replace(/^["']|["']$/g, "");
  if (!trimmed || STRINGIFIED_OBJECT_REGEX.test(trimmed)) return;
  const angled = trimmed.match(ANGLED_EMAIL_REGEX);
  const email = (angled ? angled[1] : trimmed).trim();
  if (!EMAIL_TOKEN_REGEX.test(email)) return;
  const key = email.toLowerCase();
  if (!seen.has(key)) {
    seen.add(key);
    out.push(email);
  }
}

function collectRecipients(raw: unknown, seen: Set<string>, out: string[], depth = 0): void {
  if (raw === null || raw === undefined || raw === false || depth > 4) return;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || STRINGIFIED_OBJECT_REGEX.test(trimmed)) return;
    for (const part of trimmed.split(/[,;\n]+/)) {
      pushValidEmail(part, seen, out);
    }
    return;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) collectRecipients(item, seen, out, depth + 1);
    return;
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const preferredKeys = ["email", "emailAddress", "address", "mail", "value", "recipients", "to", "cc", "bcc"];
    for (const key of preferredKeys) {
      if (key in obj && obj[key] !== undefined && obj[key] !== null) {
        collectRecipients(obj[key], seen, out, depth + 1);
      }
    }
  }
}

export function parseEmailList(raw: unknown): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  collectRecipients(raw, seen, valid);
  return valid;
}

export function normalizeRecipientInput(raw: unknown): string {
  return parseEmailList(raw).join(", ");
}

export function sanitizeSensitiveBusinessData(text: string): {
  sanitized: string;
  redactedCount: number;
} {
  let redactedCount = 0;
  let sanitized = text;

  // GSTIN (15-char Indian GSTIN)
  sanitized = sanitized.replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/gi, () => {
    redactedCount++;
    return "[REDACTED_GSTIN]";
  });
  // PAN (10-char Indian PAN)
  sanitized = sanitized.replace(/\b[A-Z]{5}\d{4}[A-Z]{1}\b/g, () => {
    redactedCount++;
    return "[REDACTED_PAN]";
  });
  // IFSC Code
  sanitized = sanitized.replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, () => {
    redactedCount++;
    return "[REDACTED_IFSC]";
  });
  // Long bank account numbers (11-18 digits)
  sanitized = sanitized.replace(/\b\d{11,18}\b/g, () => {
    redactedCount++;
    return "[REDACTED_ACCOUNT]";
  });
  // Email addresses
  sanitized = sanitized.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, () => {
    redactedCount++;
    return "[REDACTED_EMAIL]";
  });
  // International & Indian Phone numbers (+XX / 10-digit Indian mobile / landline patterns)
  sanitized = sanitized.replace(/(?:\+\d{1,3}[\s-]?)?(?:\b[6-9]\d{4}[\s-]?\d{5}\b|\(\d{2,5}\)[\s-]?\d{6,8}\b)/g, () => {
    redactedCount++;
    return "[REDACTED_PHONE]";
  });
  // Commercial prices & currency amounts (INR / Rs / USD / EUR / $)
  sanitized = sanitized.replace(/(?:₹|Rs\.?|INR|USD|EUR|\$|€)\s*[\d,]+(?:\.\d{1,2})?/gi, () => {
    redactedCount++;
    return "[REDACTED_PRICE]";
  });
  // Company / Customer organization names (M/s ... or ... Pvt Ltd / LLP / Industries / Enterprises)
  sanitized = sanitized.replace(/\bM\/s\.?\s+[A-Z][A-Za-z0-9 &.,-]{2,50}/g, () => {
    redactedCount++;
    return "[REDACTED_ORG]";
  });
  // Indian PIN codes (6 digits following dash/comma/space)
  sanitized = sanitized.replace(/(?:[-,\s])\b[1-9]\d{5}\b/g, () => {
    redactedCount++;
    return " [REDACTED_PIN]";
  });

  return { sanitized, redactedCount };
}

/**
 * Protects sensitive business/customer values with reversible request-scoped tokens
 * before sending text to an external AI provider, and restores them afterward.
 */
export function protectSensitiveBusinessData(
  text: string,
  sharedMap?: Map<string, string>
): {
  protectedText: string;
  tokenMap: Map<string, string>;
  protectedCount: number;
} {
  const tokenMap = sharedMap || new Map<string, string>();
  let idx = tokenMap.size;
  let out = text;

  const patterns = [
    /\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/gi, // GSTIN
    /\b[A-Z]{5}\d{4}[A-Z]{1}\b/g, // PAN
    /\b[A-Z]{4}0[A-Z0-9]{6}\b/g, // IFSC
    /\b\d{11,18}\b/g, // Bank account
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, // Email
    /(?:\+\d{1,3}[\s-]?)?(?:\b[6-9]\d{4}[\s-]?\d{5}\b|\(\d{2,5}\)[\s-]?\d{6,8}\b)/g, // Phone
    /(?:₹|Rs\.?|INR|USD|EUR|\$|€)\s*[\d,]+(?:\.\d{1,2})?/gi, // Commercial prices (INR, USD, EUR)
    /\bM\/s\.?\s+[A-Z][A-Za-z0-9 &.,-]{2,50}/g, // Customer org name
    /(?:[-,\s])\b[1-9]\d{5}\b/g, // PIN code
  ];

  for (const rx of patterns) {
    out = out.replace(rx, (match) => {
      const token = `AVEN_PROT_${idx++}`;
      tokenMap.set(token, match);
      return token;
    });
  }

  return { protectedText: out, tokenMap, protectedCount: tokenMap.size };
}

export function restoreSensitiveBusinessData(
  text: string,
  tokenMap: Map<string, string>
): { restoredText: string; unresolvedCount: number } {
  let restoredText = text;
  let unresolvedCount = 0;

  for (const [token, original] of Array.from(tokenMap.entries())) {
    if (restoredText.includes(token)) {
      restoredText = restoredText.split(token).join(original);
    } else {
      unresolvedCount++;
    }
  }

  // Catch any leftover placeholder tokens
  if (/AVEN_PROT_\d+|\[REDACTED_[A-Z_]+\]/i.test(restoredText)) {
    unresolvedCount++;
  }

  return { restoredText, unresolvedCount };
}

export interface DefaultEmailTemplateDef {
  id: string;
  name: string;
  category: string;
  subject_template: string;
  body_html: string;
}

export const DEFAULT_EMAIL_TEMPLATES: DefaultEmailTemplateDef[] = [
  {
    id: "tpl_quotation_submission",
    name: "Quotation Submission",
    category: "Quotation",
    subject_template: "Quotation {{quotation_no}} for {{product_type}} - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>Thank you for your inquiry regarding <strong>{{product_type}}</strong>.</p><p>Please find attached our official Technical &amp; Commercial Quotation <strong>{{quotation_no}}</strong> dated <strong>{{date}}</strong> for your review and kind consideration.</p><p>Should you require any technical clarification or commercial discussion, please feel free to contact us.</p>`,
  },
  {
    id: "tpl_revised_quotation",
    name: "Revised Quotation Submission",
    category: "Quotation",
    subject_template: "Revised Quotation {{quotation_no}} for {{product_type}} - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>Further to our recent discussion, please find attached our revised Quotation <strong>{{quotation_no}}</strong> dated <strong>{{date}}</strong> for <strong>{{product_type}}</strong>.</p><p>We look forward to your confirmation and the opportunity to serve your organization.</p>`,
  },
  {
    id: "tpl_proforma_invoice",
    name: "Proforma Invoice (PI)",
    category: "Proforma Invoice",
    subject_template: "Proforma Invoice {{pi_no}} (Ref: {{quotation_no}}) - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>Thank you for your valued order confirmation.</p><p>Please find attached the Proforma Invoice <strong>{{pi_no}}</strong> against Quotation <strong>{{quotation_no}}</strong> for <strong>{{total_amount}}</strong>. Kindly process the advance payment as per the agreed terms to initiate manufacturing/dispatch.</p>`,
  },
  {
    id: "tpl_tax_invoice",
    name: "Tax Invoice (TI)",
    category: "Tax Invoice",
    subject_template: "Tax Invoice {{ti_no}} (Ref: {{quotation_no}}) - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>Please find attached our GST Tax Invoice <strong>{{ti_no}}</strong> dated <strong>{{date}}</strong> for <strong>{{product_type}}</strong> amounting to <strong>{{total_amount}}</strong>.</p><p>Kindly acknowledge receipt and arrange payment as per invoice terms.</p>`,
  },
  {
    id: "tpl_purchase_order",
    name: "Vendor Purchase Order (PO)",
    category: "Purchase Order",
    subject_template: "Purchase Order {{po_no}} - {{company_name}}",
    body_html: `<p>Dear Sir/Madam,</p><p>Please find attached our official Purchase Order <strong>{{po_no}}</strong> dated <strong>{{date}}</strong>.</p><p>Kindly confirm order acceptance, material availability, and expected delivery schedule at the earliest.</p>`,
  },
  {
    id: "tpl_quotation_followup",
    name: "Quotation Follow-up",
    category: "Follow-up",
    subject_template: "Follow-up: Quotation {{quotation_no}} for {{product_type}}",
    body_html: `<p>Dear {{client_contact}},</p><p>We hope this email finds you well. This is a gentle follow-up regarding our Quotation <strong>{{quotation_no}}</strong> dated <strong>{{date}}</strong> for <strong>{{product_type}}</strong>.</p><p>Please let us know if you need any additional technical details, site assessment, or revised commercial options.</p>`,
  },
  {
    id: "tpl_payment_reminder",
    name: "Payment Reminder",
    category: "Accounts",
    subject_template: "Payment Reminder: Invoice {{ti_no}} / {{pi_no}} - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>This is a polite reminder regarding the pending payment against our Invoice (Ref: <strong>{{quotation_no}}</strong>) for <strong>{{total_amount}}</strong>.</p><p>Kindly share the UTR/payment advice once processed, or let us know if you require any supporting documents.</p>`,
  },
  {
    id: "tpl_order_acknowledgement",
    name: "Order Acknowledgement",
    category: "Operations",
    subject_template: "Order Acknowledgement - Ref {{quotation_no}} - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>We are pleased to acknowledge receipt of your Purchase Order against our Quotation <strong>{{quotation_no}}</strong> for <strong>{{product_type}}</strong>.</p><p>Our engineering and production team has initiated the schedule, and we will keep you updated on dispatch and installation milestones.</p>`,
  },
  {
    id: "tpl_dispatch_installation",
    name: "Dispatch / Installation Update",
    category: "Operations",
    subject_template: "Dispatch & Installation Schedule - {{quotation_no}}",
    body_html: `<p>Dear {{client_contact}},</p><p>We are pleased to inform you that your material for <strong>{{product_type}}</strong> (Ref: <strong>{{quotation_no}}</strong>) is ready for dispatch/installation.</p><p>Kindly confirm site readiness and the point of contact for coordination.</p>`,
  },
  {
    id: "tpl_technical_clarification",
    name: "Technical Clarification",
    category: "Engineering",
    subject_template: "Technical Clarification - {{quotation_no}} ({{product_type}})",
    body_html: `<p>Dear {{client_contact}},</p><p>With reference to <strong>{{product_type}}</strong> under Quotation <strong>{{quotation_no}}</strong>, we would like to confirm the site dimensions, power supply availability, and civil foundation readiness prior to execution.</p><p>Please share your convenient time for a brief technical call.</p>`,
  },
  {
    id: "tpl_site_visit",
    name: "Site Visit Confirmation",
    category: "Engineering",
    subject_template: "Site Visit Confirmation - {{client_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>This is to confirm our technical engineer's site visit for <strong>{{client_name}}</strong> regarding <strong>{{product_type}}</strong>.</p><p>Please ensure gate/site access and availability of your site representative.</p>`,
  },
  {
    id: "tpl_vendor_rfq",
    name: "Vendor RFQ / Inquiry",
    category: "Procurement",
    subject_template: "Request for Quotation (RFQ) - {{company_name}}",
    body_html: `<p>Dear Sir/Madam,</p><p>We invite your best techno-commercial quotation for our upcoming industrial automation requirement. Kindly share unit rates, GST, lead time, and warranty terms at your earliest.</p>`,
  },
  {
    id: "tpl_amc_service",
    name: "AMC / Service Follow-up",
    category: "Service",
    subject_template: "Annual Maintenance & Service Support - {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>We hope your automation system is performing smoothly. Please reach out to us if you would like to schedule preventive maintenance or renew your Annual Maintenance Contract (AMC).</p>`,
  },
  {
    id: "tpl_thank_you",
    name: "General Thank-You / Support",
    category: "General",
    subject_template: "Thank You for Connecting with {{company_name}}",
    body_html: `<p>Dear {{client_contact}},</p><p>Thank you for your continued trust in <strong>{{company_name}}</strong>. Please let us know how we can assist you further.</p>`,
  },
];

function removeDivsWithMarker(html: string, markerRegex: RegExp): string {
  let result = html;
  let guard = 0;
  while (guard < 20) {
    guard++;
    const match = markerRegex.exec(result);
    if (!match) break;
    const startIdx = match.index;
    let depth = 0;
    let pos = startIdx;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = startIdx;
    let endIdx = -1;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(result)) !== null) {
      if (m[0].toLowerCase().startsWith("</div")) {
        depth--;
        if (depth <= 0) {
          endIdx = m.index + m[0].length;
          break;
        }
      } else {
        depth++;
      }
      pos = tagRe.lastIndex;
      if (pos <= startIdx) break;
    }
    if (endIdx === -1) break;
    result = result.slice(0, startIdx) + result.slice(endIdx);
  }
  return result;
}

export function stripSignatureBlocks(html: string): string {
  if (!html) return "";
  let cleaned = removeDivsWithMarker(html, /<div\b[^>]*data-aven-signature\s*=\s*["']?1["']?[^>]*>/i);
  cleaned = removeDivsWithMarker(cleaned, /<div\b[^>]*data-aven-signature-chrome\s*=\s*["']?1["']?[^>]*>/i);
  cleaned = cleaned.replace(
    /<(?:p|div|span|button)[^>]*>\s*(?:EMAIL SIGNATURE|AVEN OFFICIAL SIGNATURE|Edit for This Email|Manage Signatures)\s*<\/(?:p|div|span|button)>/gi,
    ""
  );
  return cleaned.trim();
}

export function cleanPastedEmailHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  let html = String(rawHtml)
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<xml\b[\s\S]*?<\/xml>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<title\b[\s\S]*?<\/title>/gi, "")
    .replace(/<(?:meta|link)\b[^>]*>/gi, "")
    .replace(/<\/?o:p\b[^>]*>/gi, "")
    .replace(/<\/?(?:w|v|m):[^>]*>/gi, "");

  html = sanitizeEmailHtml(html);

  // Strip noisy editor/framework metadata from ChatGPT, Word, Outlook, Gmail, Zoho
  html = html.replace(/\s+(?:class|id|data-[\w-]+|aria-[\w-]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Keep only semantic inline style cues (font-weight, font-style, text-decoration, text-align)
  // so pasted dark-mode backgrounds, white text colors, and oversized margins/font-stacks never leak in.
  html = html.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, _q, dQuoted, sQuoted) => {
    const rawStyle = String(dQuoted ?? sQuoted ?? "");
    const kept: string[] = [];
    for (const decl of rawStyle.split(";")) {
      const idx = decl.indexOf(":");
      if (idx <= 0) continue;
      const prop = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (!val || /var\s*\(/i.test(val)) continue;
      if (prop === "font-weight" || prop === "font-style" || prop === "text-decoration" || prop === "text-align") {
        kept.push(`${prop}:${val}`);
      }
    }
    return kept.length > 0 ? ` style="${kept.join(";")}"` : "";
  });

  // Remove empty spacer spans & Composer signature artifacts if accidentally pasted
  html = stripSignatureBlocks(html);
  return html.trim();
}

function addInlineStyleToTag(tagHtml: string, defaultStyle: string): string {
  if (/style\s*=\s*"/i.test(tagHtml)) {
    return tagHtml.replace(/style\s*=\s*"([^"]*)"/i, (_m, existing) => {
      const cleanExisting = String(existing || "").trim().replace(/;+$/, "");
      return `style="${defaultStyle}${cleanExisting ? ";" + cleanExisting : ""}"`;
    });
  }
  if (/style\s*=\s*'/i.test(tagHtml)) {
    return tagHtml.replace(/style\s*=\s*'([^']*)'/i, (_m, existing) => {
      const cleanExisting = String(existing || "").trim().replace(/;+$/, "");
      return `style="${defaultStyle}${cleanExisting ? ";" + cleanExisting : ""}"`;
    });
  }
  return tagHtml.replace(/>$/, ` style="${defaultStyle}">`);
}

function mapFontSizePtToCss(fontSizePt?: string): string {
  const val = String(fontSizePt || "10").trim();
  const n = Number(val);
  if (!Number.isFinite(n) || n < 8 || n > 36) return "13px";
  return `${Math.round(n * 1.333)}px`;
}

export function formatOutgoingEmailHtml(params: {
  bodyHtml: string;
  signatureHtml?: string;
  fontFamily?: string;
  fontSizePt?: string;
  lineHeight?: string;
}): string {
  const fontFamily = String(params.fontFamily || "Verdana, Geneva, sans-serif").replace(/"/g, "'");
  const fontSizeCss = mapFontSizePtToCss(params.fontSizePt);
  const lineHeight = String(params.lineHeight || "1.6").trim() || "1.6";

  let body = stripSignatureBlocks(sanitizeEmailHtml(String(params.bodyHtml || "")));

  // Normalize empty paragraphs (<p></p> / <p><br></p>) so blank-line spacing survives email clients
  body = body.replace(/<p\b([^>]*)>\s*(?:<br\s*\/?>)?\s*<\/p>/gi, `<p$1>&nbsp;</p>`);

  // Ensure <p> inside <li> keeps margin:0 instead of adding double spacing inside lists
  const liParagraphStyles = `margin:0;line-height:${lineHeight};`;
  body = body.replace(/<li\b[^>]*>[\s\S]*?<\/li>/gi, (liBlock) =>
    liBlock.replace(/<p\b[^>]*>/gi, (pTag) => addInlineStyleToTag(pTag, liParagraphStyles))
  );

  // Add client-safe inline styles to remaining top-level tags
  body = body
    .replace(/<p\b(?![^>]*data-list-p)[^>]*>/gi, (t) =>
      /margin\s*:/i.test(t) ? t : addInlineStyleToTag(t, `margin:0 0 10px 0;line-height:${lineHeight};`)
    )
    .replace(/<h1\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:14px 0 8px 0;font-size:18px;font-weight:700;line-height:1.35;"))
    .replace(/<h2\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:12px 0 6px 0;font-size:16px;font-weight:700;line-height:1.35;"))
    .replace(/<h3\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:10px 0 6px 0;font-size:14px;font-weight:600;line-height:1.4;"))
    .replace(/<h4\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:8px 0 4px 0;font-size:13px;font-weight:600;line-height:1.4;"))
    .replace(/<ul\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:6px 0 12px 0;padding-left:22px;list-style-type:disc;"))
    .replace(/<ol\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:6px 0 12px 0;padding-left:22px;list-style-type:decimal;"))
    .replace(/<li\b[^>]*>/gi, (t) => addInlineStyleToTag(t, `margin:4px 0;line-height:${lineHeight};`))
    .replace(/<blockquote\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "margin:10px 0;padding:4px 0 4px 12px;border-left:3px solid #d4d4d8;color:#3f3f46;"))
    .replace(/<table\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "border-collapse:collapse;width:100%;max-width:100%;margin:10px 0;font-size:inherit;"))
    .replace(/<th\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "border:1px solid #d4d4d8;padding:6px 10px;text-align:left;font-weight:600;background-color:#f4f4f5;vertical-align:top;"))
    .replace(/<td\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "border:1px solid #d4d4d8;padding:6px 10px;text-align:left;vertical-align:top;"))
    .replace(/<hr\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "border:0;border-top:1px solid #e4e4e7;margin:14px 0;"))
    .replace(/<a\b[^>]*>/gi, (t) => addInlineStyleToTag(t, "color:#1d4ed8;text-decoration:underline;"));

  const cleanSig = stripSignatureBlocks(sanitizeEmailHtml(String(params.signatureHtml || "")));
  const sigBlock = cleanSig
    ? `<div data-aven-signature="1" style="margin-top:16px;padding-top:12px;border-top:1px solid #e4e4e7;font-size:12px;line-height:1.5;color:#3f3f46;">${cleanSig}</div>`
    : "";

  return sanitizeEmailHtml(
    `<div style="font-family:${fontFamily};font-size:${fontSizeCss};line-height:${lineHeight};color:#18181b;">${body}${sigBlock}</div>`
  );
}

/**
 * Rewrites official AVEN360 signature /assets/* logo URLs (either relative /assets/* or canonical
 * origin https://aven360.avenautomation.in/assets/*) to the active browser origin when rendering
 * local Compose, Drafts, Email Preview, and Signature Management previews.
 */
export function normalizeSignatureLogoUrlsForBrowser(html: string, browserOrigin?: string): string {
  const origin = (
    browserOrigin ||
    (typeof window !== "undefined" ? window.location.origin : "") ||
    "https://aven360.avenautomation.in"
  ).replace(/\/$/, "");
  if (!html) return "";
  return String(html).replace(
    /(\bsrc\s*=\s*)(["'])(?:https?:\/\/aven360\.avenautomation\.in)?(\/assets\/[^"']+)\2/gi,
    `$1$2${origin}$3$2`
  );
}
