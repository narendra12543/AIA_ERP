import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit } from "@/lib/auth";
import { getAiUsageToday, runAiWriteAssist } from "@/lib/ai-writer";
import { getEffectiveAiConfig } from "@/lib/settings-store";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const aiCfg = await getEffectiveAiConfig();
  const usedToday = getAiUsageToday(auth.user.userId || auth.user.id);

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
      auth.user.userId,
      "AI_ASSISTANT_TOGGLED",
      { enabled },
      { actorName: auth.user.name, module: "ai", recordRef: "ai_assistant_enabled", outcome: "SUCCESS" }
    );
    return NextResponse.json({ success: true, enabled });
  } catch {
    return NextResponse.json({ error: "Failed to update AI Assistant setting." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  }
  const auth = await authenticateRequest(req, { requiredPermission: "mail.compose" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.mustChangePassword || auth.user.onboardingRequired) {
    return NextResponse.json(
      { error: "Complete mandatory security setup before using AI Assistant." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const result = await runAiWriteAssist({
      user: auth.user,
      mode: body.mode || "grammar",
      contextType: body.contextType || "mail_compose",
      text: body.text,
      contextData: {
        ...(typeof body.contextData === "object" && body.contextData ? body.contextData : {}),
        subject: body.subject ? String(body.subject).trim().slice(0, 200) : undefined,
      },
      signal: req.signal,
    });

    if (result.ok === false) {
      return NextResponse.json(
        { error: result.error, rejected: result.rejected || false },
        { status: result.status === 499 ? 400 : result.status }
      );
    }

    await logAudit(
      auth.user.userId,
      "AI_EMAIL_ASSIST",
      { mode: result.data.mode, provider: result.data.providerUsed, protectedCount: result.data.redactedCount, unchanged: result.data.unchanged },
      { actorName: auth.user.name, module: "ai", recordRef: result.data.mode, outcome: "SUCCESS" }
    ).catch(() => {});

    return NextResponse.json(result.data);
  } catch (err: any) {
    console.error("AI email assist error:", err);
    return NextResponse.json({ error: "Failed to process AI email assist request." }, { status: 500 });
  }
}
