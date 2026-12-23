import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getAiUsageToday, runAiWriteAssist } from "@/lib/ai-writer";
import { getEffectiveAiConfig } from "@/lib/settings-store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const aiCfg = await getEffectiveAiConfig();
  const usedToday = getAiUsageToday(auth.user.userId || auth.user.id);
  const generativeConfigured = Boolean(
    aiCfg.allowExternalAi && aiCfg.geminiKey && aiCfg.provider !== "local" && aiCfg.provider !== "languagetool"
  );

  return NextResponse.json({
    enabled: aiCfg.enabled,
    generativeConfigured,
    localFallbackEnabled: aiCfg.localFallbackEnabled,
    providerMode: generativeConfigured ? "gemini_free_with_local_fallback" : "local_b2b_engine",
    dailyLimit: aiCfg.dailyLimit,
    usedToday,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.mustChangePassword || auth.user.onboardingRequired) {
    return NextResponse.json(
      { error: "Complete mandatory security setup before using AI Assistant." },
      { status: 403 }
    );
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const res = await runAiWriteAssist({
    user: auth.user,
    mode: body.mode,
    contextType: body.contextType,
    text: body.text,
    contextData: body.contextData,
    signal: req.signal,
  });

  if (res.ok === false) {
    return NextResponse.json(
      { error: res.error, rejected: res.rejected || false },
      { status: res.status === 499 ? 400 : res.status }
    );
  }

  await logAudit(
    auth.user.userId,
    "AI_WRITE_ASSIST",
    { contextType: res.data.contextType, mode: res.data.mode, provider: res.data.providerUsed, protectedCount: res.data.redactedCount },
    { actorName: auth.user.name, module: "ai", recordRef: res.data.contextType, outcome: "SUCCESS" }
  ).catch(() => {});

  return NextResponse.json(res.data);
}
