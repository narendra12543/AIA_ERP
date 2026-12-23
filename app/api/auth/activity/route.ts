import { NextRequest, NextResponse } from "next/server";
import {
  authenticateRequest,
  getSessionCookieExpiry,
  renewRollingInactivitySession,
  usesRollingInactivitySession,
} from "@/lib/auth";
import { isProduction } from "@/lib/db";
import {
  evaluateAdaptiveWindowForSession,
  setMeetingSessionWindow,
  touchCommunicationActivity,
} from "@/lib/adaptive-session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Never renew rolling inactivity sessions on GET polling.
  const auth = await authenticateRequest(req, { allowCommunicationWindow: true });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const rollingPolicy =
    usesRollingInactivitySession(auth.user.role) &&
    !auth.user.mustChangePassword &&
    !auth.user.onboardingRequired;

  if (rollingPolicy) {
    const left = Math.max(0, Math.floor((auth.user.expiresAt.getTime() - Date.now()) / 1000));
    return NextResponse.json({
      policy: "inactivity_20m",
      expiresAt: auth.user.expiresAt.toISOString(),
      inactivitySecondsRemaining: left,
      adaptive: {
        supported: false,
        tier: "full",
        coreExpired: false,
        coreExpiresAt: auth.user.expiresAt.toISOString(),
        commExpiresAt: auth.user.expiresAt.toISOString(),
        inactivitySecondsRemaining: left,
        commSecondsRemaining: left,
      },
    });
  }

  const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
  return NextResponse.json({
    policy: "fixed",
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
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "ping").toLowerCase();
  const source = String(body.source || "").toLowerCase();

  const auth = await authenticateRequest(req, {
    allowCommunicationWindow: action !== "activity_heartbeat",
  });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const rollingPolicy =
    usesRollingInactivitySession(auth.user.role) &&
    !auth.user.mustChangePassword &&
    !auth.user.onboardingRequired;

  if (rollingPolicy) {
    if (action !== "activity_heartbeat" && action !== "ping") {
      // Allow meeting window flags cleanly without extending session unless interaction occurred
      if (action === "meeting_start" || action === "meeting_end") {
        return NextResponse.json({ success: true, policy: "inactivity_20m", expiresAt: auth.user.expiresAt.toISOString() });
      }
      return NextResponse.json({ error: "Unsupported session activity action." }, { status: 400 });
    }
    if (source !== "user_interaction") {
      // Background polling or unattributed calls MUST NOT renew the 20-minute inactivity window.
      const left = Math.max(0, Math.floor((auth.user.expiresAt.getTime() - Date.now()) / 1000));
      return NextResponse.json({
        success: true,
        policy: "inactivity_20m",
        renewed: false,
        ignoredReason: "non_interactive_source",
        expiresAt: auth.user.expiresAt.toISOString(),
        inactivitySecondsRemaining: left,
      });
    }

    const renewal = await renewRollingInactivitySession(auth.user);
    if (!renewal.ok) {
      const expiredRes = NextResponse.json(
        { error: "Session expired due to inactivity.", code: "SESSION_INACTIVE_EXPIRED" },
        { status: 401 }
      );
      expiredRes.cookies.delete("aven_session");
      return expiredRes;
    }

    const res = NextResponse.json({
      success: true,
      policy: "inactivity_20m",
      renewed: renewal.renewed,
      throttled: Boolean(renewal.throttled),
      expiresAt: renewal.expiresAt,
      inactivitySecondsRemaining: renewal.inactivitySecondsRemaining,
    });
    if (req.cookies.get("aven_session")?.value) {
      res.cookies.set("aven_session", auth.user.token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        expires: getSessionCookieExpiry(auth.user),
      });
    }
    return res;
  }

  // Accounts, Staff & other fixed-policy roles remain completely unchanged
  if (action === "ping" || action === "activity_heartbeat") {
    const ok = await touchCommunicationActivity(auth.user.id);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: ok, policy: "fixed", adaptive: snap });
  }

  if (action === "meeting_start") {
    const meetingId = String(body.meetingId || "active_meeting").trim();
    await setMeetingSessionWindow(auth.user.id, meetingId);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: true, policy: "fixed", adaptive: snap });
  }

  if (action === "meeting_end") {
    await setMeetingSessionWindow(auth.user.id, null);
    const snap = await evaluateAdaptiveWindowForSession(auth.user.id);
    return NextResponse.json({ success: true, policy: "fixed", adaptive: snap });
  }

  return NextResponse.json({ error: "Unsupported session activity action." }, { status: 400 });
}
