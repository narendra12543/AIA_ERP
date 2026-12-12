import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import {
  evaluateAdaptiveWindowForSession,
  setMeetingSessionWindow,
  touchCommunicationActivity,
} from "@/lib/adaptive-session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowCommunicationWindow: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
  return NextResponse.json({
    adaptive: snap || {
      supported: false,
      tier: "full",
      coreExpired: false,
      coreExpiresAt: auth.user.expiresAt.toISOString(),
      commExpiresAt: auth.user.expiresAt.toISOString(),
      inactivitySecondsRemaining: Math.max(0, Math.floor((auth.user.expiresAt.getTime() - Date.now()) / 1000)),
      commSecondsRemaining: Math.max(0, Math.floor((auth.user.expiresAt.getTime() - Date.now()) / 1000)),
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { allowCommunicationWindow: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "ping").toLowerCase();

  if (action === "ping") {
    const ok = await touchCommunicationActivity(auth.user.id);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: ok, adaptive: snap });
  }

  if (action === "meeting_start") {
    const meetingId = String(body.meetingId || "active_meeting").trim();
    await setMeetingSessionWindow(auth.user.id, meetingId);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: true, adaptive: snap });
  }

  if (action === "meeting_end") {
    await setMeetingSessionWindow(auth.user.id, null);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: true, adaptive: snap });
  }

  return NextResponse.json({ error: "Unsupported session activity action." }, { status: 400 });
}
