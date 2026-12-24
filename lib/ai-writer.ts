import {
  protectSensitiveBusinessData,
  restoreSensitiveBusinessData,
} from "./email-sanitizer";
import { hasPermission, isCanonicalAdminSubject } from "./permissions";
import { EffectiveAiConfig, getEffectiveAiConfig } from "./settings-store";
import type { SessionData } from "./auth";

export type AiWriteContextType =
  | "mail_compose"
  | "mail_reply"
  | "mail_campaign"
  | "whatsapp_marketing"
  | "whatsapp_chat"
  | "whatsapp_quotation"
  | "whatsapp_pi"
  | "whatsapp_ti"
  | "whatsapp_po"
  | "connect_dm"
  | "connect_group"
  | "connect_announcement"
  | "meeting_invite"
  | "meeting_agenda"
  | "customer_followup"
  | "vendor_followup"
  | "payment_reminder";

export type AiWriteMode =
  | "polish"
  | "grammar"
  | "professional"
  | "formal"
  | "polite"
  | "friendly"
  | "firm"
  | "shorten"
  | "expand"
  | "translate_en"
  | "translate_mr"
  | "translate_hi"
  | "generate"
  | "smart_reply"
  | "subject"
  | "marketing"
  | "followup"
  // Legacy aliases supported transparently
  | "improve"
  | "concise"
  | "clear"
  | "marathi_en"
  | "hindi_en";

export interface AiSafeContextData {
  subject?: string;
  docKind?: string;
  refNumber?: string;
  customerName?: string;
  vendorName?: string;
  companyName?: string;
  productName?: string;
  specsSummary?: string;
  commercialTerms?: string;
  deliveryPeriod?: string;
  paymentTerms?: string;
  revisionNo?: string | number;
  amountLabel?: string;
  advanceLabel?: string;
  outstandingLabel?: string;
  dueDate?: string;
  invoiceDate?: string;
  attachmentStatus?: string;
  conversationType?: string;
  meetingTitle?: string;
  meetingTime?: string;
  replySnippet?: string;
  instructions?: string;
  campaignTopic?: string;
}

export interface AiWriteResult {
  improvedText: string;
  unchanged: boolean;
  providerUsed: "gemini_free" | "languagetool" | "local_b2b_engine";
  isGenerative: boolean;
  providerNotice?: string;
  fallbackReason?: string;
  mode: string;
  contextType: AiWriteContextType;
  redactedCount: number;
  remainingToday: number;
}

const VALID_MODES = new Set<string>([
  "polish",
  "grammar",
  "professional",
  "formal",
  "polite",
  "friendly",
  "firm",
  "shorten",
  "expand",
  "translate_en",
  "translate_mr",
  "translate_hi",
  "generate",
  "smart_reply",
  "subject",
  "marketing",
  "followup",
  "improve",
  "concise",
  "clear",
  "marathi_en",
  "hindi_en",
]);

const VALID_CONTEXTS = new Set<string>([
  "mail_compose",
  "mail_reply",
  "mail_campaign",
  "whatsapp_marketing",
  "whatsapp_chat",
  "whatsapp_quotation",
  "whatsapp_pi",
  "whatsapp_ti",
  "whatsapp_po",
  "connect_dm",
  "connect_group",
  "connect_announcement",
  "meeting_invite",
  "meeting_agenda",
  "customer_followup",
  "vendor_followup",
  "payment_reminder",
]);

// Shared per-user in-memory rate limit + daily quota tracker across all AI entrypoints
const minuteWindows = new Map<string, number[]>();
const dailyCounters = new Map<string, { date: string; count: number }>();
const MAX_PER_MINUTE = 12;

export function normalizeAiMode(raw?: string): AiWriteMode {
  const m = String(raw || "polish").trim().toLowerCase();
  if (!VALID_MODES.has(m)) return "polish";
  return m as AiWriteMode;
}

export function normalizeAiContextType(raw?: string): AiWriteContextType {
  const c = String(raw || "mail_compose").trim().toLowerCase();
  if (!VALID_CONTEXTS.has(c)) return "mail_compose";
  return c as AiWriteContextType;
}

export function getAiUsageToday(userId: string): number {
  const today = new Date().toISOString().slice(0, 10);
  const st = dailyCounters.get(userId);
  return st && st.date === today ? st.count : 0;
}

export function checkAiQuota(
  userId: string,
  dailyLimit: number
): { allowed: boolean; remainingToday: number; error?: string } {
  const now = Date.now();
  const prev = (minuteWindows.get(userId) || []).filter((t) => now - t < 60_000);
  if (prev.length >= MAX_PER_MINUTE) {
    return {
      allowed: false,
      remainingToday: 0,
      error: "AI Assistant rate limit reached (max 12 requests/minute). Please wait a moment.",
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const dayState = dailyCounters.get(userId);
  const usedToday = dayState && dayState.date === today ? dayState.count : 0;
  if (usedToday >= dailyLimit) {
    return {
      allowed: false,
      remainingToday: 0,
      error: `Daily AI Assistant quota reached (${dailyLimit}/day).`,
    };
  }

  prev.push(now);
  minuteWindows.set(userId, prev);
  dailyCounters.set(userId, { date: today, count: usedToday + 1 });
  return { allowed: true, remainingToday: dailyLimit - (usedToday + 1) };
}

export function isUserAuthorizedForAiContext(
  user: SessionData,
  contextType: AiWriteContextType
): boolean {
  if (isCanonicalAdminSubject(user)) return true;
  switch (contextType) {
    case "mail_compose":
    case "mail_reply":
      return (
        hasPermission(user, "mail.compose") ||
        hasPermission(user, "quotations.export") ||
        hasPermission(user, "purchase_order.view_all")
      );
    case "mail_campaign":
    case "whatsapp_marketing":
      return (
        hasPermission(user, "marketing.manage") ||
        hasPermission(user, "marketing.view") ||
        hasPermission(user, "mail.compose") ||
        hasPermission(user, "whatsapp.manual")
      );
    case "whatsapp_chat":
    case "customer_followup":
    case "vendor_followup":
      return (
        hasPermission(user, "whatsapp.manual") ||
        hasPermission(user, "whatsapp.api_send") ||
        hasPermission(user, "crm.view") ||
        hasPermission(user, "crm.manage") ||
        hasPermission(user, "service.view") ||
        hasPermission(user, "vendors.view") ||
        hasPermission(user, "quotations.view_own")
      );
    case "whatsapp_quotation":
    case "whatsapp_pi":
    case "whatsapp_ti":
      return (
        hasPermission(user, "whatsapp.manual") ||
        hasPermission(user, "quotations.export") ||
        hasPermission(user, "quotations.view_own") ||
        hasPermission(user, "quotations.view_all") ||
        hasPermission(user, "finance.orders") ||
        hasPermission(user, "finance.dashboard")
      );
    case "whatsapp_po":
      return (
        hasPermission(user, "whatsapp.manual") ||
        hasPermission(user, "purchase_order.view_all") ||
        hasPermission(user, "purchase_order.view_own")
      );
    case "payment_reminder":
      return (
        hasPermission(user, "finance.dashboard") ||
        hasPermission(user, "finance.orders") ||
        hasPermission(user, "finance.payments") ||
        hasPermission(user, "mail.compose") ||
        hasPermission(user, "quotations.view_all")
      );
    case "connect_dm":
    case "connect_group":
    case "connect_announcement":
      return hasPermission(user, "connect.message") || hasPermission(user, "connect.view");
    case "meeting_invite":
    case "meeting_agenda":
      return (
        hasPermission(user, "calendar.create") ||
        hasPermission(user, "calendar.view") ||
        hasPermission(user, "connect.message")
      );
    default:
      return false;
  }
}

export function sanitizeContextData(raw: unknown): AiSafeContextData {
  if (!raw || typeof raw !== "object") return {};
  const src = raw as Record<string, unknown>;
  const pick = (key: keyof AiSafeContextData, maxLen = 220): string | undefined => {
    const v = src[key];
    if (v === undefined || v === null) return undefined;
    const s = String(v).replace(/\s+/g, " ").trim();
    return s ? s.slice(0, maxLen) : undefined;
  };
  return {
    subject: pick("subject", 200),
    docKind: pick("docKind", 40),
    refNumber: pick("refNumber", 80),
    customerName: pick("customerName", 140),
    vendorName: pick("vendorName", 140),
    companyName: pick("companyName", 160),
    productName: pick("productName", 180),
    specsSummary: pick("specsSummary", 500),
    commercialTerms: pick("commercialTerms", 350),
    deliveryPeriod: pick("deliveryPeriod", 120),
    paymentTerms: pick("paymentTerms", 160),
    revisionNo: pick("revisionNo", 24),
    amountLabel: pick("amountLabel", 60),
    advanceLabel: pick("advanceLabel", 60),
    outstandingLabel: pick("outstandingLabel", 60),
    dueDate: pick("dueDate", 60),
    invoiceDate: pick("invoiceDate", 60),
    attachmentStatus: pick("attachmentStatus", 180),
    conversationType: pick("conversationType", 40),
    meetingTitle: pick("meetingTitle", 160),
    meetingTime: pick("meetingTime", 100),
    replySnippet: pick("replySnippet", 1000),
    instructions: pick("instructions", 600),
    campaignTopic: pick("campaignTopic", 200),
  };
}

function buildContextBrief(ctxType: AiWriteContextType, ctx: AiSafeContextData): string {
  const parts: string[] = [];
  if (ctx.companyName) parts.push(`Company: ${ctx.companyName}`);
  if (ctx.customerName) parts.push(`Customer: ${ctx.customerName}`);
  if (ctx.vendorName) parts.push(`Vendor: ${ctx.vendorName}`);
  if (ctx.refNumber) parts.push(`Document Ref: ${ctx.refNumber}`);
  if (ctx.revisionNo !== undefined) parts.push(`Revision: R${ctx.revisionNo}`);
  if (ctx.productName) parts.push(`Product: ${ctx.productName}`);
  if (ctx.specsSummary) parts.push(`Specs Summary: ${ctx.specsSummary}`);
  if (ctx.deliveryPeriod) parts.push(`Delivery: ${ctx.deliveryPeriod}`);
  if (ctx.paymentTerms) parts.push(`Payment Terms: ${ctx.paymentTerms}`);
  if (ctx.commercialTerms) parts.push(`Commercial Terms: ${ctx.commercialTerms}`);
  if (ctx.amountLabel) parts.push(`Authorized Amount: ${ctx.amountLabel}`);
  if (ctx.advanceLabel) parts.push(`Advance: ${ctx.advanceLabel}`);
  if (ctx.outstandingLabel) parts.push(`Outstanding: ${ctx.outstandingLabel}`);
  if (ctx.invoiceDate) parts.push(`Invoice Date: ${ctx.invoiceDate}`);
  if (ctx.dueDate) parts.push(`Due Date: ${ctx.dueDate}`);
  if (ctx.attachmentStatus) parts.push(`Attachment Status: ${ctx.attachmentStatus}`);
  if (ctx.meetingTitle) parts.push(`Meeting Title: ${ctx.meetingTitle}`);
  if (ctx.meetingTime) parts.push(`Meeting Schedule: ${ctx.meetingTime}`);
  if (ctx.subject) parts.push(`Subject: ${ctx.subject}`);
  if (ctx.campaignTopic) parts.push(`Campaign Topic: ${ctx.campaignTopic}`);

  const channelGuidance: Record<AiWriteContextType, string> = {
    mail_compose: "Formal B2B industrial email body.",
    mail_reply: "B2B email reply; respond directly to the preceding message without quoting old thread history.",
    mail_campaign: "Consented B2B industrial marketing email copy; clear value proposition, no spam hype.",
    whatsapp_marketing: "Concise WhatsApp business broadcast message; crisp paragraphs, template-friendly, no spam.",
    whatsapp_chat: "Concise, polite WhatsApp business message suitable for mobile reading (under 90 words unless needed).",
    whatsapp_quotation: "Concise WhatsApp quotation cover message; never alter quotation number, prices, specs, or terms.",
    whatsapp_pi: "Concise WhatsApp Proforma Invoice sharing message; never alter PI number or payment amounts.",
    whatsapp_ti: "Concise WhatsApp Tax Invoice sharing message; never alter invoice number, GST, or balance amounts.",
    whatsapp_po: "Concise WhatsApp Purchase Order sharing message to vendor; never alter PO number, qty, or delivery terms.",
    connect_dm: "Internal workplace direct message to a colleague; clear and respectful.",
    connect_group: "Internal team/department group message; collaborative and concise.",
    connect_announcement: "Internal company announcement; clear, structured, and authoritative.",
    meeting_invite: "Meeting invitation message; clear time, purpose, and Google Meet / Zoho invite context.",
    meeting_agenda: "Structured, actionable meeting agenda with bullet points.",
    customer_followup: "Polite customer follow-up message focused on next steps.",
    vendor_followup: "Clear vendor follow-up message checking material/delivery schedule or quote confirmation.",
    payment_reminder: "Respectful but clear B2B payment reminder; never modify or recalculate invoice amounts.",
  };

  return [
    `Channel: ${channelGuidance[ctxType]}`,
    parts.length > 0 ? `Authorized Record Context (DO NOT alter any number, date, price, GST, or term):\n${parts.join("\n")}` : "",
    ctx.replySnippet ? `Received Message Snippet to Reply To:\n${ctx.replySnippet}` : "",
    ctx.instructions ? `User Instructions:\n${ctx.instructions}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function getModePrompt(mode: AiWriteMode): string {
  switch (mode) {
    case "grammar":
      return "Fix all grammar, spelling, punctuation, and capitalization errors while keeping original meaning and exact business facts.";
    case "professional":
      return "Rewrite into clear, crisp, professional B2B industrial engineering communication.";
    case "formal":
      return "Rewrite in a formal corporate tone suitable for senior procurement, directors, and enterprise clients.";
    case "polite":
      return "Rewrite to sound warm, courteous, and customer-centric while remaining business-focused.";
    case "friendly":
      return "Rewrite in a friendly, approachable yet professional business tone.";
    case "firm":
      return "Rewrite in a firm, clear, and respectful executive tone suitable for deadlines, vendor commitments, or overdue payment follow-ups.";
    case "shorten":
    case "concise":
      return "Shorten and tighten the message while preserving every business fact, reference number, date, and action item.";
    case "expand":
      return "Expand the brief points into a well-structured, complete professional message without inventing any new prices, dates, specs, or commitments.";
    case "translate_en":
    case "marathi_en":
    case "hindi_en":
      return "Translate any Marathi (Devanagari or Romanized Marathi written with English letters), Hindi, or mixed-language text into clear, natural, professional B2B English.";
    case "translate_mr":
      return "Translate the business message into polite, natural Marathi (Devanagari script) suitable for Indian B2B communication, keeping reference numbers/English technical terms intact.";
    case "translate_hi":
      return "Translate the business message into polite, natural Hindi (Devanagari script) suitable for Indian B2B communication, keeping reference numbers/English technical terms intact.";
    case "generate":
      return "Draft a complete, ready-to-send message matching the channel and user instructions using ONLY the provided authorized facts.";
    case "smart_reply":
      return "Draft a helpful, concise, actionable smart reply responding directly to the received message snippet using only authorized facts.";
    case "subject":
      return "Generate one concise, high-clarity B2B email subject line (under 75 characters). Return ONLY the subject text with no 'Subject:' prefix.";
    case "marketing":
      return "Write crisp, credible B2B industrial marketing copy aligned with the topic and audience. Avoid exaggerated claims or fabricated offers.";
    case "followup":
      return "Write a polite, action-oriented B2B follow-up message based on the draft and context.";
    case "polish":
    case "improve":
    case "clear":
    default:
      return "Polish clarity, flow, and B2B professionalism while preserving all facts, document numbers, and commercial commitments unchanged.";
  }
}

async function callGeminiProvider(params: {
  mode: AiWriteMode;
  contextType: AiWriteContextType;
  text: string;
  contextData: AiSafeContextData;
  aiCfg: EffectiveAiConfig;
  signal?: AbortSignal;
}): Promise<{ text: string | null; error?: string }> {
  const { aiCfg } = params;
  if (!aiCfg.allowExternalAi) return { text: null };
  const apiKey = aiCfg.geminiKey;
  if (!apiKey || aiCfg.provider === "local" || aiCfg.provider === "languagetool") {
    return { text: null };
  }

  const candidateModels = Array.from(
    new Set([aiCfg.geminiModel, "gemini-2.5-flash", "gemini-2.0-flash"].filter(Boolean))
  );
  const brief = buildContextBrief(params.contextType, params.contextData);
  const instruction = [
    getModePrompt(params.mode),
    "STRICT RULE: Never invent, recalculate, or change prices, GST amounts, bank details, dates, quantities, payment terms, specifications, or document numbers.",
    "Return ONLY the resulting text with zero markdown code fences or meta commentary.",
    brief,
  ]
    .filter(Boolean)
    .join("\n\n");

  let lastError = "";
  for (const model of candidateModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: params.text.trim()
                      ? `${instruction}\n\nInput Draft:\n${params.text}`
                      : instruction,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: params.mode === "grammar" ? 0.15 : 0.35,
              maxOutputTokens: 900,
            },
          }),
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const output = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (typeof output === "string" && output.trim()) {
          return { text: output.trim() };
        }
      } else {
        lastError = `Gemini HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          return { text: null, error: lastError };
        }
      }
    } catch (err: any) {
      clearTimeout(timer);
      if (params.signal?.aborted) {
        return { text: null, error: "Request cancelled" };
      }
      lastError = err?.name === "AbortError" ? "Gemini request timed out" : "Gemini network error";
    } finally {
      params.signal?.removeEventListener("abort", onAbort);
    }
  }
  return { text: null, error: lastError || undefined };
}

async function callLanguageToolGrammar(text: string): Promise<string | null> {
  if (!text.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const params = new URLSearchParams({ text, language: "en-US" });
    const res = await fetch("https://api.languagetool.org/v2/check", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.matches) || data.matches.length === 0) return null;

    let corrected = text;
    const matches = [...data.matches].sort((a, b) => b.offset - a.offset);
    for (const m of matches) {
      const rep = m?.replacements?.[0]?.value;
      if (typeof rep === "string" && typeof m.offset === "number" && typeof m.length === "number") {
        corrected = corrected.slice(0, m.offset) + rep + corrected.slice(m.offset + m.length);
      }
    }
    return corrected;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function normalizeMixedRomanIndicToEnglish(input: string): string {
  let out = input.trim();
  const phraseReplacements: Array<[RegExp, string]> = [
    [/\b(namaskar|namaste|नमस्कार|नमस्ते)\b/gi, "Dear Sir/Madam,"],
    [/\b(kripaya|कृपया)\b/gi, "kindly"],
    [/\b(dhanyavad|dhanyawad|धन्यवाद)\b/gi, "Thank you."],
    [/\bquotation\s+path[a]?vl[ae]\s+ahe\b/gi, "we have shared the quotation"],
    [/\bpath[a]?vl[ae]\s+ahe\b/gi, "has been shared"],
    [/\bpath[a]?v[i]?l[ae]\s+ahe\b/gi, "has been sent"],
    [/\bcheck\s+karun\s+approval\s+dya\b/gi, "please review and confirm your approval"],
    [/\bcheck\s+karun\b/gi, "please review and"],
    [/\bapproval\s+dya\b/gi, "confirm approval"],
    [/\bwork\s+start\s+karaycha\s+ahe\b/gi, "so that we can proceed with the work"],
    [/\bstart\s+karaycha\s+ahe\b/gi, "to start the work"],
    [/\bpayment\s+kel[ae]\s+ahe\b/gi, "payment has been processed"],
    [/\bpayment\s+pending\s+ahe\b/gi, "payment is currently pending"],
    [/\bbhej\s+diya\s+hai\b/gi, "has been sent"],
    [/\bbheja\s+hai\b/gi, "has been shared"],
    [/\bhumne\b/gi, "we have"],
    [/\baapko\b/gi, "to you"],
    [/\bkar\s+dijiye\b/gi, "please complete"],
    [/\bconfirm\s+karo\b/gi, "please confirm"],
    [/(?<!dear\s)\bsir\b/gi, "Dear Sir,"],
  ];
  for (const [rx, rep] of phraseReplacements) {
    out = out.replace(rx, rep);
  }
  return out
    .replace(/\bDear Sir,\s*,+/gi, "Dear Sir,")
    .replace(/\bshared the quotation\s+(please|kindly)/gi, "shared the quotation. $1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, p1, p2) => `${p1}${p2.toUpperCase()}`)
    .trim();
}

export function localRuleBasedTransform(
  mode: AiWriteMode,
  text: string,
  contextType: AiWriteContextType,
  ctx: AiSafeContextData
): string {
  const isWhatsApp = contextType.startsWith("whatsapp_");
  const isInternal = contextType.startsWith("connect_") || contextType.startsWith("meeting_");
  let out = text.trim();

  const commonFixes: Array<[RegExp, string]> = [
    [/\bpls\b/gi, "please"],
    [/\bplz\b/gi, "please"],
    [/\bthx\b/gi, "thank you"],
    [/\btks\b/gi, "thank you"],
    [/\brgds\b/gi, "regards"],
    [/\basap\b/gi, "at the earliest"],
    [/\bfyi\b/gi, "for your information"],
    [/\bw\/o\b/gi, "without"],
    [/\brecd\b/gi, "received"],
    [/\bkindly find attached\b/gi, "Please find attached"],
    [/\bpfa\b/gi, "Please find attached"],
    [/\bteh\b/gi, "the"],
    [/\brecieve\b/gi, "receive"],
    [/\bseperate\b/gi, "separate"],
    [/\bqoutation\b/gi, "quotation"],
    [/\bquotaton\b/gi, "quotation"],
    [/\binvoce\b/gi, "invoice"],
    [/\bregading\b/gi, "regarding"],
    [/\brequirment\b/gi, "requirement"],
    [/\bavailble\b/gi, "available"],
    [/\bthanking you\b/gi, "Thank you"],
    [/\bi\b/g, "I"],
  ];
  for (const [pattern, replacement] of commonFixes) {
    out = out.replace(pattern, replacement);
  }

  if (mode === "translate_en" || mode === "marathi_en" || mode === "hindi_en") {
    if (/\b(ahe|karun|dya|pathav|karaycha|bheja|humne|aapko|dijiye)\b/i.test(out)) {
      return normalizeMixedRomanIndicToEnglish(out);
    }
    return out;
  }

  // Handle transliterated Marathi/Hindi phrases when polish/professional/formal is requested
  if (mode === "polish" || mode === "professional" || mode === "formal" || mode === "improve") {
    if (/\b(ahe|karun|dya|pathav|karaycha|bheja|humne|aapko|dijiye)\b/i.test(out)) {
      out = normalizeMixedRomanIndicToEnglish(out);
    }
  }

  out = out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, p1, p2) => `${p1}${p2.toUpperCase()}`);

  const recipientLabel = ctx.customerName || ctx.vendorName || ctx.companyName || "";
  const refBadge = ctx.refNumber ? ` (${ctx.refNumber})` : "";

  if (mode === "subject") {
    if (ctx.refNumber && ctx.productName) return `${ctx.docKind || "Document"} ${ctx.refNumber} — ${ctx.productName}`.slice(0, 75);
    if (ctx.subject) return ctx.subject.slice(0, 75);
    if (ctx.campaignTopic) return `${ctx.campaignTopic} — Industrial Solutions Update`.slice(0, 75);
    const firstSentence = out.split(/[.!?\n]/)[0]?.trim() || "Business Update";
    return firstSentence.slice(0, 75);
  }

  if (mode === "meeting_agenda" as any || (contextType === "meeting_agenda" && (mode === "generate" || mode === "polish" || mode === "expand"))) {
    const topic = ctx.meetingTitle || ctx.subject || out || "Project & Commercial Review";
    return [
      `Agenda — ${topic}`,
      "1. Review current status & technical requirements",
      "2. Confirm milestones, timelines, and responsibilities",
      "3. Address pending commercial/operational clarifications",
      "4. Agree on next steps and ownership",
    ].join("\n");
  }

  if (mode === "generate" || mode === "smart_reply" || mode === "followup" || mode === "marketing") {
    const topic = ctx.subject || ctx.productName || ctx.campaignTopic || ctx.refNumber || "";
    if (contextType === "payment_reminder") {
      return `Dear ${recipientLabel || "Accounts Team"},\n\nThis is a polite reminder regarding invoice${refBadge}${ctx.amountLabel ? ` for ${ctx.amountLabel}` : ""}${ctx.dueDate ? ` due on ${ctx.dueDate}` : ""}. Kindly share the payment confirmation or expected remittance schedule at your convenience.\n\nWarm regards,\nAVEN Industrial Automation`;
    }
    if (isWhatsApp) {
      const greeting = `Hello${recipientLabel ? ` ${recipientLabel}` : ""},`;
      const bodyLine =
        out ||
        (ctx.instructions ? ctx.instructions : "") ||
        `Following up regarding ${topic || "our shared business update"}${refBadge}.`;
      return `${greeting} ${bodyLine} Please let us know if you need any further details.`.replace(/\s{2,}/g, " ").trim();
    }
    if (isInternal) {
      return out || `Hi team, quick update regarding ${topic || "this item"}: please review and confirm next steps.`;
    }
    if (mode === "marketing") {
      return `Dear ${recipientLabel || "Partner"},\n\n${out || `We would like to introduce our industrial automation capabilities${topic ? ` around ${topic}` : ""}.`}\n\nLet us know if we can schedule a brief technical discussion.\n\nBest regards,\nAVEN Industrial Automation`;
    }
    return `Dear ${recipientLabel || "Sir/Madam"},\n\n${
      mode === "smart_reply" ? "Thank you for your message. " : ""
    }${out || `This is a gentle follow-up${topic ? ` regarding ${topic}` : ""}${refBadge}.`}\n\nPlease let us know if you need any additional technical or commercial clarification.\n\nWarm regards,`;
  }

  if (mode === "shorten" || mode === "concise") {
    return out
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(isWhatsApp || isInternal ? " " : "\n");
  }

  if (mode === "expand") {
    if (isWhatsApp) {
      return `Hello${recipientLabel ? ` ${recipientLabel}` : ""}, ${out} Kindly confirm at your earliest convenience so we can proceed smoothly.`;
    }
    return `Dear ${recipientLabel || "Sir/Madam"},\n\n${out}\n\nPlease review and let us know if any further clarification is needed so we can move forward smoothly.\n\nWarm regards,`;
  }

  if (mode === "firm") {
    const core = out || `Following up on${refBadge || " the pending commitment"}.`;
    return isWhatsApp
      ? `Hello${recipientLabel ? ` ${recipientLabel}` : ""}, ${core} Kindly prioritize and confirm the status by today.`
      : `Dear ${recipientLabel || "Sir/Madam"},\n\n${core}\n\nKindly prioritize this item and share a confirmed status update at the earliest.\n\nRegards,`;
  }

  if (mode === "friendly") {
    return isWhatsApp
      ? `Hi${recipientLabel ? ` ${recipientLabel}` : ""}! ${out} Happy to help if anything else is needed.`
      : `Hello ${recipientLabel || "there"},\n\n${out}\n\nAlways glad to assist—feel free to reach out anytime!\n\nBest regards,`;
  }

  if (mode === "formal") {
    let f = out;
    if (!/^(dear|respected)\s/i.test(f) && !isWhatsApp && !isInternal) f = `Dear ${recipientLabel || "Sir/Madam"},\n\n${f}`;
    if (!/(regards|sincerely|thank you)/i.test(f) && !isWhatsApp) f = `${f}\n\nThank you for your time and consideration.`;
    return f;
  }

  if (mode === "polite") {
    if (!/thank you/i.test(out)) {
      return isWhatsApp
        ? `${out} Thank you for your cooperation.`
        : `${out}\n\nThank you for your continued support and cooperation. Please feel free to reach out if we can assist further.`;
    }
    return out;
  }

  if (mode === "professional" || mode === "polish" || mode === "improve" || mode === "clear") {
    if (isWhatsApp || isInternal) {
      return out;
    }
    let p = out;
    if (!/^(dear|hello|hi)\b/i.test(p)) p = `Dear ${recipientLabel || "Sir/Madam"},\n\n${p}`;
    if (!/(regards|sincerely|thank you)/i.test(p)) p = `${p}\n\nPlease let us know if you need any further details.\n\nWarm regards,`;
    return p;
  }

  return out;
}

export async function runAiWriteAssist(params: {
  user: SessionData;
  mode?: string;
  contextType?: string;
  text?: string;
  contextData?: unknown;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; data: AiWriteResult }
  | { ok: false; status: number; error: string; rejected?: boolean }
> {
  const aiCfg = await getEffectiveAiConfig();
  if (!aiCfg.enabled) {
    return {
      ok: false,
      status: 403,
      error: "AI Writing Assistant is currently disabled by the Administrator.",
    };
  }

  const mode = normalizeAiMode(params.mode);
  const contextType = normalizeAiContextType(params.contextType);
  if (!isUserAuthorizedForAiContext(params.user, contextType)) {
    return {
      ok: false,
      status: 403,
      error: `Forbidden: you do not have permission for AI assistance in '${contextType}'.`,
    };
  }

  const rawText = String(params.text || "").trim().slice(0, 6000);
  const contextData = sanitizeContextData(params.contextData);

  const canRunWithoutDraft =
    mode === "generate" ||
    mode === "followup" ||
    mode === "smart_reply" ||
    mode === "subject" ||
    mode === "marketing";
  if (!rawText && !canRunWithoutDraft && !contextData.instructions) {
    return {
      ok: false,
      status: 400,
      error: "Please enter draft text or brief instructions first.",
    };
  }

  const quota = checkAiQuota(params.user.userId || params.user.id, aiCfg.dailyLimit);
  if (!quota.allowed) {
    return {
      ok: false,
      status: 429,
      error: quota.error || "AI quota exceeded.",
    };
  }

  const { protectedText, tokenMap } = protectSensitiveBusinessData(rawText);
  const protectedContextData: AiSafeContextData = {};
  for (const [k, v] of Object.entries(contextData)) {
    if (typeof v === "string") {
      protectedContextData[k as keyof AiSafeContextData] = protectSensitiveBusinessData(v, tokenMap).protectedText as any;
    } else if (v !== undefined) {
      protectedContextData[k as keyof AiSafeContextData] = v as any;
    }
  }
  const protectedCount = tokenMap.size;

  const geminiResult = await callGeminiProvider({
    mode,
    contextType,
    text: protectedText,
    contextData: protectedContextData,
    aiCfg,
    signal: params.signal,
  });

  if (params.signal?.aborted) {
    return { ok: false, status: 499, error: "Request cancelled." };
  }

  let aiOutput: string | null = geminiResult.text;
  let providerUsed: AiWriteResult["providerUsed"] = "gemini_free";
  let fallbackReason = geminiResult.error || "";

  if (
    !aiOutput &&
    aiCfg.allowExternalAi &&
    mode === "grammar" &&
    aiCfg.languageToolEnabled &&
    aiCfg.provider !== "local"
  ) {
    aiOutput = await callLanguageToolGrammar(protectedText);
    if (aiOutput) providerUsed = "languagetool";
  }

  let improvedText: string;
  if (aiOutput) {
    const { restoredText, unresolvedCount } = restoreSensitiveBusinessData(aiOutput, tokenMap);
    if (unresolvedCount > 0) {
      return {
        ok: false,
        status: 422,
        rejected: true,
        error:
          "AI suggestion altered protected business values and was rejected to preserve accuracy. Original draft kept unchanged.",
      };
    }
    improvedText = restoredText;
  } else {
    if (!aiCfg.localFallbackEnabled) {
      return {
        ok: false,
        status: 503,
        error: fallbackReason || "No external AI provider responded and local fallback is disabled.",
      };
    }
    improvedText = localRuleBasedTransform(mode, rawText, contextType, contextData);
    providerUsed = "local_b2b_engine";
  }

  const unchanged = improvedText.trim() === rawText.trim();
  const isGenerative = providerUsed === "gemini_free";
  const providerNotice = !isGenerative
    ? mode === "translate_mr" || mode === "translate_hi"
      ? "Local B2B rewrite engine active (external generative translation provider unavailable)."
      : "Local B2B rewrite engine used (external generative AI provider not configured or unavailable)."
    : undefined;

  return {
    ok: true,
    data: {
      improvedText,
      unchanged,
      providerUsed,
      isGenerative,
      providerNotice,
      fallbackReason: !isGenerative && fallbackReason ? fallbackReason : undefined,
      mode,
      contextType,
      redactedCount: protectedCount,
      remainingToday: quota.remainingToday,
    },
  };
}
