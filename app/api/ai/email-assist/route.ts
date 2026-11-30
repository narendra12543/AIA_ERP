import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import {
  protectSensitiveBusinessData,
  restoreSensitiveBusinessData,
} from "@/lib/email-sanitizer";
import { getEffectiveAiConfig, EffectiveAiConfig } from "@/lib/settings-store";

type AiMode =
  | "grammar"
  | "professional"
  | "improve"
  | "formal"
  | "concise"
  | "polite"
  | "clear"
  | "followup"
  | "marathi_en"
  | "hindi_en"
  | "translate_en";

// Per-user in-memory rate limit + daily quota tracker
const minuteWindows = new Map<string, number[]>();
const dailyCounters = new Map<string, { date: string; count: number }>();

const MAX_PER_MINUTE = 10;

function checkAiQuota(
  userId: string,
  dailyLimit: number
): { allowed: boolean; remainingToday: number; error?: string } {
  const now = Date.now();
  const prev = (minuteWindows.get(userId) || []).filter((t) => now - t < 60_000);
  if (prev.length >= MAX_PER_MINUTE) {
    return {
      allowed: false,
      remainingToday: 0,
      error: "AI Assistant rate limit reached (max 10 requests/minute). Please wait a moment.",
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

async function callGeminiFreeTier(
  mode: AiMode,
  text: string,
  aiCfg: EffectiveAiConfig,
  contextSubject?: string
): Promise<{ text: string | null; error?: string }> {
  if (!aiCfg.allowExternalAi) return { text: null };
  const apiKey = aiCfg.geminiKey;
  if (!apiKey || aiCfg.provider === "local" || aiCfg.provider === "languagetool") return { text: null };

  const candidateModels = Array.from(
    new Set([aiCfg.geminiModel, "gemini-2.5-flash", "gemini-2.0-flash"].filter(Boolean))
  );
  const modePromptMap: Record<AiMode, string> = {
    grammar: "Fix all grammar, spelling, punctuation, and capitalization errors while keeping the original meaning and B2B tone.",
    professional: "Rewrite this B2B industrial engineering email so it is clear, crisp, and professionally worded.",
    improve: "Improve the overall clarity, flow, and phrasing of this B2B email while preserving all facts and numbers.",
    formal: "Rewrite this email in a formal corporate tone suitable for senior procurement and engineering clients.",
    concise: "Make this email concise and direct while preserving all key details, dates, and action items.",
    polite: "Rewrite this email to sound warm, courteous, and customer-centric while remaining professional.",
    clear: "Restructure and clarify this email so the key message, requirements, and next steps are unmistakable.",
    followup: "Generate a polite, action-oriented B2B follow-up email based on the provided notes or draft.",
    marathi_en: "Translate this Marathi or mixed Marathi-English text into clear, professional B2B English.",
    hindi_en: "Translate this Hindi or mixed Hindi-English text into clear, professional B2B English.",
    translate_en: "Translate any Marathi, Hindi, or mixed-language text into clear, professional B2B English.",
  };

  const instruction = `${modePromptMap[mode]} Return ONLY the improved email body text without markdown fences or commentary.${
    contextSubject ? ` Subject context: ${contextSubject}` : ""
  }`;

  let lastError = "";
  for (const model of candidateModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${instruction}\n\nText:\n${text}` }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 900 },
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
      lastError = err?.name === "AbortError" ? "Gemini request timed out" : "Gemini network error";
    }
  }
  return { text: null, error: lastError || undefined };
}

async function callLanguageToolGrammar(text: string): Promise<string | null> {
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

    // Apply non-overlapping replacements from end to start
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

function localRuleBasedTransform(mode: AiMode, text: string, contextSubject?: string): string {
  let out = text.trim();

  // Basic cleanup & common B2B typo corrections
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

  // Normalize spacing and sentence capitalization
  out = out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, p1, p2) => `${p1}${p2.toUpperCase()}`);

  if (mode === "translate_en" || mode === "marathi_en" || mode === "hindi_en") {
    const phraseMap: Array<[RegExp, string]> = [
      [/namaskar|नमस्कार/gi, "Dear Sir/Madam,"],
      [/kripaya|कृपया/gi, "please"],
      [/dhanyavad|धन्यवाद/gi, "Thank you."],
      [/quotation pathavle ahe|quotation पाठवले आहे/gi, "We have shared the quotation for your review."],
      [/payment kela ahe|payment केले आहे/gi, "The payment has been processed."],
      [/bheja hai|भेजा है/gi, "has been sent."],
      [/aapko|आपको/gi, "to you"],
      [/humne|हमने/gi, "we have"],
      [/bhej diya hai|भेज दिया है/gi, "have shared"],
    ];
    for (const [rx, rep] of phraseMap) {
      out = out.replace(rx, rep);
    }
    return out;
  }

  if (mode === "clear" || mode === "improve") {
    const sentences = out
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return sentences.join("\n\n") || out;
  }

  if (mode === "followup") {
    const topic = contextSubject ? ` regarding "${contextSubject}"` : "";
    return `Dear Sir/Madam,\n\nI hope this email finds you well. This is a gentle follow-up${topic}.\n\n${
      out ? `${out}\n\n` : ""
    }Please let us know if you require any additional technical details or commercial clarification. We look forward to your feedback.\n\nWarm regards,`;
  }

  if (mode === "formal") {
    if (!/^dear\s/i.test(out)) {
      out = `Dear Sir/Madam,\n\n${out}`;
    }
    if (!/(regards|sincerely|thank you)/i.test(out)) {
      out = `${out}\n\nThank you for your time and consideration.`;
    }
    return out;
  }

  if (mode === "polite") {
    if (!/thank you/i.test(out)) {
      out = `${out}\n\nThank you for your continued support and cooperation. Please feel free to reach out if we can assist further.`;
    }
    return out;
  }

  if (mode === "concise") {
    const lines = out
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.join("\n");
  }

  if (mode === "professional") {
    if (!/^(dear|hello|hi)\b/i.test(out)) {
      out = `Dear Sir/Madam,\n\n${out}`;
    }
    if (!/(regards|sincerely|thank you)/i.test(out)) {
      out = `${out}\n\nPlease let us know if you need any further details.\n\nWarm regards,`;
    }
    return out;
  }

  // grammar
  return out;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const aiCfg = await getEffectiveAiConfig();
  const today = new Date().toISOString().slice(0, 10);
  const dayState = dailyCounters.get(auth.user.id);
  const usedToday = dayState && dayState.date === today ? dayState.count : 0;

  return NextResponse.json({
    enabled: aiCfg.enabled,
    providerMode: aiCfg.geminiKey ? "gemini_free_with_local_fallback" : "languagetool_and_local_fallback",
    dailyLimit: aiCfg.dailyLimit,
    usedToday,
  });
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.settings" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const enabled = Boolean(body.enabled);
    await query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('ai_assistant_enabled', $1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP`,
      [enabled ? "true" : "false", auth.user.email]
    );
    await logAudit(
      "AI_ASSISTANT_TOGGLED",
      auth.user.email,
      `ai_assistant_enabled=${enabled}`,
      { actorName: auth.user.name, module: "ai", recordRef: "ai_assistant_enabled", outcome: "success" }
    );
    return NextResponse.json({ success: true, enabled });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to update AI Assistant setting." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const aiCfg = await getEffectiveAiConfig();
  if (!aiCfg.enabled) {
    return NextResponse.json(
      { error: "AI Email Assistant is currently disabled by the Administrator." },
      { status: 403 }
    );
  }

  const quota = checkAiQuota(auth.user.id, aiCfg.dailyLimit);
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.error }, { status: 429 });
  }

  try {
    const body = await req.json();
    const mode = (body.mode || aiCfg.defaultTone || "grammar") as AiMode;
    const rawText = String(body.text || "").trim().slice(0, 6000);
    const contextSubject = body.subject ? String(body.subject).trim().slice(0, 200) : undefined;

    if (!rawText && mode !== "followup") {
      return NextResponse.json({ error: "Please enter draft text first." }, { status: 400 });
    }

    // Protect sensitive tokens with reversible request-scoped mapping before any external AI call
    const { protectedText, tokenMap, protectedCount } = protectSensitiveBusinessData(rawText);

    const geminiResult = await callGeminiFreeTier(mode, protectedText, aiCfg, contextSubject);
    let aiOutput: string | null = geminiResult.text;
    let providerUsed = "gemini_free";
    let fallbackReason = geminiResult.error || "";

    if (!aiOutput && aiCfg.allowExternalAi && mode === "grammar" && aiCfg.languageToolEnabled && aiCfg.provider !== "local") {
      aiOutput = await callLanguageToolGrammar(protectedText);
      providerUsed = "languagetool";
    }

    let improvedText: string;
    if (aiOutput) {
      const { restoredText, unresolvedCount } = restoreSensitiveBusinessData(aiOutput, tokenMap);
      if (unresolvedCount > 0) {
        return NextResponse.json(
          {
            error: "AI suggestion altered protected business values and was rejected to preserve accuracy. Original email kept unchanged.",
            rejected: true,
          },
          { status: 422 }
        );
      }
      improvedText = restoredText;
    } else {
      if (!aiCfg.localFallbackEnabled) {
        return NextResponse.json(
          { error: fallbackReason || "No external AI provider responded and local fallback is disabled." },
          { status: 503 }
        );
      }
      // Local B2B engine runs 100% on-server with zero external egress — preserve original values directly
      improvedText = localRuleBasedTransform(mode, rawText, contextSubject);
      providerUsed = "local_b2b_engine";
    }

    const unchanged = improvedText.trim() === rawText.trim();

    await logAudit(
      "AI_EMAIL_ASSIST",
      auth.user.email,
      `mode=${mode}, provider=${providerUsed}, protected=${protectedCount}, unchanged=${unchanged}`,
      { actorName: auth.user.name, module: "ai", recordRef: mode, outcome: "success" }
    );

    return NextResponse.json({
      improvedText,
      unchanged,
      providerUsed,
      fallbackReason: providerUsed !== "gemini_free" && fallbackReason ? fallbackReason : undefined,
      mode,
      redactedCount: protectedCount,
      remainingToday: quota.remainingToday,
    });
  } catch (err: any) {
    console.error("AI email assist error:", err);
    return NextResponse.json({ error: "Failed to process AI email assist request." }, { status: 500 });
  }
}
