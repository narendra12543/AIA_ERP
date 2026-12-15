import {
  getEmployeeGoogleIdentityStatus,
  getStoredGoogleConfig,
  getValidGoogleAccessToken,
  GOOGLE_MEET_CREATE_SCOPE,
  GOOGLE_MEET_READ_SCOPE,
  isPersonalOrMismatchedGoogleIdentity,
} from "./google-calendar";

export interface MeetSpaceResult {
  success: boolean;
  spaceName?: string;
  meetingUri?: string;
  meetingCode?: string;
  accessType?: "OPEN" | "TRUSTED" | "RESTRICTED";
  moderation?: "ON" | "OFF";
  fallbackUsed?: boolean;
  error?: string;
  scopeMissing?: boolean;
  authRequired?: boolean;
}

export interface MeetStatusResult {
  apiSupported: boolean;
  scopeMissing?: boolean;
  active: boolean;
  accessType?: string;
  spaceName?: string;
  meetingCode?: string;
  latestConferenceId?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  participants: Array<{
    displayName: string;
    role: string;
    joinedAt?: string | null;
    leftAt?: string | null;
  }>;
  note: string;
}

export function isValidGoogleMeetUrl(rawUrl: string): boolean {
  const s = String(rawUrl || "").trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && (u.hostname === "meet.google.com" || u.hostname.endsWith(".meet.google.com")) && u.pathname.length > 1;
  } catch {
    return false;
  }
}

export function extractMeetCodeFromUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(String(rawUrl).trim());
    if (u.hostname !== "meet.google.com") return null;
    const seg = u.pathname.replace(/^\/+/, "").split("/")[0]?.trim();
    if (!seg || seg === "new" || seg === "landing") return null;
    return seg;
  } catch {
    return null;
  }
}

/**
 * Create a genuine instant Google Meet space via official Meet REST API v2:
 * POST https://meet.googleapis.com/v2/spaces
 */
export async function createGoogleMeetSpace(params: {
  actorEmail: string;
  actorUserId?: string;
  accessType?: "OPEN" | "TRUSTED";
  moderation?: "ON" | "OFF";
  referenceId?: string;
}): Promise<MeetSpaceResult> {
  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    if (params.actorUserId) {
      const mockStatus = await getEmployeeGoogleIdentityStatus(params.actorUserId, params.actorEmail);
      if (process.env.GOOGLE_ENFORCE_CONNECTION_IN_MOCK === "true" && !mockStatus.connected) {
        return {
          success: false,
          authRequired: true,
          error:
            mockStatus.mismatchReason ||
            "Connect your official company Google Account before hosting Google Meet.",
        };
      }
      if (mockStatus.identityMismatch) {
        return {
          success: false,
          authRequired: true,
          error: mockStatus.mismatchReason || "Connected Google identity does not match your official work email.",
        };
      }
    }
    const suffix = (params.referenceId || String(Date.now())).replace(/[^a-z0-9]/gi, "").toLowerCase().slice(-7).padEnd(7, "a");
    const code = `avm-${suffix.slice(0, 4)}-${suffix.slice(4, 7)}`;
    return {
      success: true,
      spaceName: `spaces/mock_${code}`,
      meetingCode: code,
      meetingUri: `https://meet.google.com/${code}`,
      accessType: params.accessType || "TRUSTED",
      moderation: params.moderation || "OFF",
    };
  }

  if (!params.actorUserId) {
    return {
      success: false,
      authRequired: true,
      error: "Authenticated employee identity required to host Google Meet.",
    };
  }

  const stored = await getStoredGoogleConfig(params.actorUserId, params.actorEmail);
  if (!stored?.connected) {
    return {
      success: false,
      authRequired: true,
      error: "Connect your official company Google Account before hosting a Google Meet.",
    };
  }
  const identityCheck = isPersonalOrMismatchedGoogleIdentity(stored.organizerEmail, params.actorEmail);
  if (identityCheck.invalid) {
    return {
      success: false,
      authRequired: true,
      error: identityCheck.message || "Connected Google account does not match your official AVEN360 email.",
    };
  }

  const scopes = String(stored.scope || "").split(/\s+/).filter(Boolean);
  if (scopes.length > 0 && !scopes.includes(GOOGLE_MEET_CREATE_SCOPE)) {
    return {
      success: false,
      scopeMissing: true,
      error: "Google Meet REST API scope (meetings.space.created) is not granted yet. Reconnect your Google account in Integrations to enable Meet Now.",
    };
  }

  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail, params.actorUserId);
    const baseConfig: Record<string, any> = {
      accessType: params.accessType || "TRUSTED",
      entryPointAccess: "ALL",
    };
    if (params.moderation) {
      baseConfig.moderation = params.moderation;
    }

    let res = await fetch("https://meet.googleapis.com/v2/spaces", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ config: baseConfig }),
      signal: AbortSignal.timeout(12000),
    });

    // Some standard Workspace/consumer editions do not support moderation fields cleanly in spaces.create; retry cleanly without moderation if 400.
    if (res.status === 400 && baseConfig.moderation) {
      delete baseConfig.moderation;
      res = await fetch("https://meet.googleapis.com/v2/spaces", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ config: baseConfig }),
        signal: AbortSignal.timeout(12000),
      });
    }

    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.meetingUri) {
      const msg = String(json?.error?.message || `Google Meet API HTTP ${res.status}`);
      return {
        success: false,
        scopeMissing: res.status === 403,
        error: msg.slice(0, 250),
      };
    }

    return {
      success: true,
      spaceName: String(json.name || ""),
      meetingUri: String(json.meetingUri),
      meetingCode: String(json.meetingCode || extractMeetCodeFromUrl(json.meetingUri) || ""),
      accessType: json.config?.accessType || baseConfig.accessType,
      moderation: json.config?.moderation || "OFF",
    };
  } catch (err: any) {
    return {
      success: false,
      error: String(err?.message || "Failed to create Google Meet space.").slice(0, 250),
    };
  }
}

/**
 * Inspect live Meet space metadata, active conference record, and participant attendance (where supported by account/scope).
 */
export async function getGoogleMeetSpaceAndConferenceStatus(params: {
  actorEmail: string;
  actorUserId?: string;
  spaceNameOrCode?: string | null;
  meetUrl?: string | null;
}): Promise<MeetStatusResult> {
  const code = params.spaceNameOrCode?.startsWith("spaces/")
    ? params.spaceNameOrCode
    : extractMeetCodeFromUrl(params.meetUrl) || params.spaceNameOrCode || "";

  if (!code) {
    return {
      apiSupported: false,
      active: false,
      participants: [],
      note: "No Google Meet space identifier or meeting code is attached to this record.",
    };
  }

  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    return {
      apiSupported: true,
      active: true,
      accessType: "TRUSTED",
      spaceName: code.startsWith("spaces/") ? code : `spaces/${code}`,
      meetingCode: code.replace(/^spaces\//, ""),
      latestConferenceId: "conferenceRecords/mock-conf-1",
      startedAt: new Date().toISOString(),
      endedAt: null,
      participants: [{ displayName: "Mock Organizer", role: "HOST", joinedAt: new Date().toISOString(), leftAt: null }],
      note: "Simulated Meet REST API status in isolated mock mode.",
    };
  }

  const stored = await getStoredGoogleConfig(params.actorUserId, params.actorEmail);
  if (!stored?.connected) {
    return {
      apiSupported: false,
      active: false,
      participants: [],
      note: "Google account is not connected for this organizer.",
    };
  }

  const scopes = String(stored.scope || "").split(/\s+/).filter(Boolean);
  if (scopes.length > 0 && !scopes.includes(GOOGLE_MEET_READ_SCOPE) && !scopes.includes(GOOGLE_MEET_CREATE_SCOPE)) {
    return {
      apiSupported: false,
      scopeMissing: true,
      active: false,
      participants: [],
      note: "Reconnect your Google account with Meet read permissions (meetings.space.readonly) to inspect conference status.",
    };
  }

  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail, params.actorUserId);
    const spacePath = code.startsWith("spaces/") ? code : `spaces/${encodeURIComponent(code)}`;
    const spaceRes = await fetch(`https://meet.googleapis.com/v2/${spacePath}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });

    const spaceJson = spaceRes.ok ? await spaceRes.json().catch(() => null) : null;
    if (!spaceRes.ok || !spaceJson?.name) {
      return {
        apiSupported: false,
        scopeMissing: spaceRes.status === 403,
        active: false,
        participants: [],
        note:
          spaceRes.status === 404
            ? "Meet space metadata is unavailable (may have been created outside Organizer account)."
            : String(spaceJson?.error?.message || `Google Meet status HTTP ${spaceRes.status}`),
      };
    }

    const active = Boolean(spaceJson.activeConference?.conferenceRecord);
    let latestConferenceId: string | null = spaceJson.activeConference?.conferenceRecord || null;
    let startedAt: string | null = null;
    let endedAt: string | null = null;
    const participants: MeetStatusResult["participants"] = [];

    if (!latestConferenceId && scopes.includes(GOOGLE_MEET_READ_SCOPE)) {
      const confUrl = new URL("https://meet.googleapis.com/v2/conferenceRecords");
      confUrl.searchParams.set("filter", `space.name="${spaceJson.name}"`);
      confUrl.searchParams.set("pageSize", "1");
      const confRes = await fetch(confUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (confRes?.ok) {
        const confJson = await confRes.json().catch(() => null);
        const rec = Array.isArray(confJson?.conferenceRecords) ? confJson.conferenceRecords[0] : null;
        if (rec?.name) {
          latestConferenceId = rec.name;
          startedAt = rec.startTime || null;
          endedAt = rec.endTime || null;
        }
      }
    }

    if (latestConferenceId && scopes.includes(GOOGLE_MEET_READ_SCOPE)) {
      const partRes = await fetch(`https://meet.googleapis.com/v2/${latestConferenceId}/participants?pageSize=50`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (partRes?.ok) {
        const partJson = await partRes.json().catch(() => null);
        for (const p of Array.isArray(partJson?.participants) ? partJson.participants : []) {
          const displayName =
            p.signedinUser?.displayName ||
            p.anonymousUser?.displayName ||
            p.phoneUser?.displayName ||
            "Participant";
          participants.push({
            displayName: String(displayName),
            role: p.signedinUser ? "GOOGLE_ACCOUNT" : p.phoneUser ? "PHONE" : "GUEST",
            joinedAt: p.earliestStartTime || null,
            leftAt: p.latestEndTime || null,
          });
        }
      }
    }

    return {
      apiSupported: true,
      active,
      accessType: spaceJson.config?.accessType || undefined,
      spaceName: String(spaceJson.name),
      meetingCode: String(spaceJson.meetingCode || ""),
      latestConferenceId,
      startedAt,
      endedAt,
      participants,
      note: active
        ? "Conference currently active on Google Meet."
        : participants.length > 0
        ? `Last conference recorded ${participants.length} participant session(s).`
        : "Meet space ready. Attendance populates once a conference starts and ends (subject to Google Workspace Meet API support).",
    };
  } catch (err: any) {
    return {
      apiSupported: false,
      active: false,
      participants: [],
      note: String(err?.message || "Could not read Meet space status.").slice(0, 240),
    };
  }
}

export async function updateGoogleMeetHostControls(params: {
  actorEmail: string;
  actorUserId?: string;
  spaceName: string;
  accessType: "OPEN" | "TRUSTED" | "RESTRICTED";
}): Promise<{ success: boolean; accessType?: string; error?: string }> {
  if (process.env.GOOGLE_MOCK_MODE === "true" && process.env.VERCEL_ENV !== "production") {
    return { success: true, accessType: params.accessType };
  }
  try {
    const accessToken = await getValidGoogleAccessToken(params.actorEmail, params.actorUserId);
    const spacePath = params.spaceName.startsWith("spaces/") ? params.spaceName : `spaces/${params.spaceName}`;
    const res = await fetch(`https://meet.googleapis.com/v2/${spacePath}?updateMask=config.accessType`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ config: { accessType: params.accessType } }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        success: false,
        error: String(json?.error?.message || `Google Meet host update failed (HTTP ${res.status})`).slice(0, 240),
      };
    }
    return { success: true, accessType: json?.config?.accessType || params.accessType };
  } catch (err: any) {
    return {
      success: false,
      error: String(err?.message || "Could not update host controls.").slice(0, 240),
    };
  }
}
