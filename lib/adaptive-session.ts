import { query } from "./db";
import { getSchema017Capabilities } from "./schema-compat";

export const COMM_MAX_HOURS = 8;
export const COMM_INACTIVITY_MINUTES = 15;
export const MEETING_MAX_HOURS = 4;

export interface AdaptiveSessionSnapshot {
  supported: boolean;
  tier: "full" | "communication" | "meeting" | "locked";
  coreExpired: boolean;
  coreExpiresAt: string;
  commExpiresAt: string;
  lastCommActivityAt: string;
  meetingExpiresAt: string | null;
  activeMeetingId: string | null;
  inactivitySecondsRemaining: number;
  commSecondsRemaining: number;
}

/**
 * Initialize adaptive 8h communication + 15m inactivity timestamps for an active full session
 * if Migration 017 columns exist and have not yet been initialized for this session row.
 */
export async function ensureAdaptiveSessionInitialized(sessionId: string): Promise<void> {
  const caps = await getSchema017Capabilities();
  if (!caps.session017 || !sessionId) return;
  await query(
    `UPDATE sessions
     SET core_expires_at = COALESCE(core_expires_at, expires_at),
         comm_expires_at = COALESCE(comm_expires_at, created_at + INTERVAL '8 hours'),
         last_comm_activity_at = COALESCE(last_comm_activity_at, NOW())
     WHERE id = $1
       AND must_change_password = false
       AND onboarding_required = false
       AND (comm_expires_at IS NULL OR last_comm_activity_at IS NULL)`,
    [sessionId]
  ).catch(() => {});
}

/**
 * Explicitly record genuine interactive communication activity (never called by background polling).
 */
export async function touchCommunicationActivity(sessionId: string): Promise<boolean> {
  const caps = await getSchema017Capabilities();
  if (!caps.session017 || !sessionId) return false;
  const res = await query(
    `UPDATE sessions
     SET last_comm_activity_at = NOW()
     WHERE id = $1
       AND must_change_password = false
       AND onboarding_required = false
       AND COALESCE(comm_expires_at, created_at + INTERVAL '8 hours') > NOW()
     RETURNING id`,
    [sessionId]
  ).catch(() => null);
  return Boolean(res && res.rows.length > 0);
}

/**
 * Inspect whether an expired-core session is still within an active, non-idle
 * 8h communication or bounded 4h meeting window.
 */
export async function evaluateAdaptiveWindowForSession(sessionId: string): Promise<AdaptiveSessionSnapshot | null> {
  const caps = await getSchema017Capabilities();
  if (!caps.session017 || !sessionId) return null;

  const res = await query(
    `SELECT id, expires_at, created_at, must_change_password, onboarding_required,
            COALESCE(core_expires_at, expires_at) AS core_exp,
            COALESCE(comm_expires_at, created_at + INTERVAL '8 hours') AS comm_exp,
            COALESCE(last_comm_activity_at, created_at) AS last_act,
            meeting_expires_at, active_meeting_id
     FROM sessions
     WHERE id = $1
     LIMIT 1`,
    [sessionId]
  ).catch(() => null);

  const r = res?.rows[0];
  if (!r) return null;

  const now = Date.now();
  const coreMs = new Date(r.core_exp).getTime();
  const commMs = new Date(r.comm_exp).getTime();
  const lastActMs = new Date(r.last_act).getTime();
  const mtgMs = r.meeting_expires_at ? new Date(r.meeting_expires_at).getTime() : 0;

  const coreExpired = coreMs <= now;
  const isRestricted = Boolean(r.must_change_password || r.onboarding_required);
  if (isRestricted) {
    return {
      supported: true,
      tier: coreExpired ? "locked" : "full",
      coreExpired,
      coreExpiresAt: new Date(coreMs).toISOString(),
      commExpiresAt: new Date(coreMs).toISOString(),
      lastCommActivityAt: new Date(lastActMs).toISOString(),
      meetingExpiresAt: null,
      activeMeetingId: null,
      inactivitySecondsRemaining: Math.max(0, Math.floor((coreMs - now) / 1000)),
      commSecondsRemaining: Math.max(0, Math.floor((coreMs - now) / 1000)),
    };
  }

  const commSecondsRemaining = Math.max(0, Math.floor((commMs - now) / 1000));
  const inactivityDeadlineMs = lastActMs + COMM_INACTIVITY_MINUTES * 60 * 1000;
  const inactivitySecondsRemaining = Math.max(0, Math.floor((inactivityDeadlineMs - now) / 1000));
  const meetingActive = mtgMs > now && commMs > now;

  let tier: AdaptiveSessionSnapshot["tier"] = "full";
  if (coreExpired) {
    if (commSecondsRemaining <= 0 || (!meetingActive && inactivitySecondsRemaining <= 0)) {
      tier = "locked";
    } else if (meetingActive) {
      tier = "meeting";
    } else {
      tier = "communication";
    }
  }

  return {
    supported: true,
    tier,
    coreExpired,
    coreExpiresAt: new Date(coreMs).toISOString(),
    commExpiresAt: new Date(commMs).toISOString(),
    lastCommActivityAt: new Date(lastActMs).toISOString(),
    meetingExpiresAt: r.meeting_expires_at ? new Date(mtgMs).toISOString() : null,
    activeMeetingId: r.active_meeting_id || null,
    inactivitySecondsRemaining,
    commSecondsRemaining,
  };
}

/**
 * Start or end a bounded meeting window (max 4 hours, always capped by the 8h communication cap).
 */
export async function setMeetingSessionWindow(
  sessionId: string,
  meetingId: string | null
): Promise<void> {
  const caps = await getSchema017Capabilities();
  if (!caps.session017 || !sessionId) return;
  if (!meetingId) {
    await query(
      `UPDATE sessions SET active_meeting_id = NULL, meeting_expires_at = NULL WHERE id = $1`,
      [sessionId]
    ).catch(() => {});
    return;
  }
  await query(
    `UPDATE sessions
     SET active_meeting_id = $1,
         meeting_expires_at = LEAST(
           COALESCE(comm_expires_at, created_at + INTERVAL '8 hours'),
           NOW() + INTERVAL '4 hours'
         ),
         last_comm_activity_at = NOW()
     WHERE id = $2
       AND COALESCE(comm_expires_at, created_at + INTERVAL '8 hours') > NOW()`,
    [meetingId.slice(0, 100), sessionId]
  ).catch(() => {});
}

/**
 * Unlock/renew core ERP window ONLY after an explicit cryptographic Passkey or MFA re-verification.
 */
export async function refreshCoreWindowAfterVerifiedAuth(
  sessionId: string,
  role: string
): Promise<{ expiresAt: string }> {
  const minutes = role.toUpperCase() === "ADMIN" ? 20 : 15;
  const nextExp = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  const caps = await getSchema017Capabilities();
  if (caps.session017) {
    await query(
      `UPDATE sessions
       SET expires_at = $1,
           core_expires_at = $1,
           last_comm_activity_at = NOW()
       WHERE id = $2`,
      [nextExp, sessionId]
    ).catch(() => {});
  } else {
    await query(`UPDATE sessions SET expires_at = $1 WHERE id = $2`, [nextExp, sessionId]).catch(() => {});
  }
  return { expiresAt: nextExp };
}
