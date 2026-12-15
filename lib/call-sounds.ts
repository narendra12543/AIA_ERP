"use client";

export type CallSoundType =
  | "incoming_audio"
  | "incoming_video"
  | "outgoing_ringback"
  | "call_accepted"
  | "call_declined"
  | "missed_call"
  | "meeting_reminder";

export interface CallSoundPrefs {
  enabled: boolean;
  volume: number; // 0.0 to 1.0
  dnd: boolean;
}

const DEFAULT_PREFS: CallSoundPrefs = {
  enabled: true,
  volume: 0.7,
  dnd: false,
};

function prefsKey(userId?: string): string {
  return `aven_call_sound_prefs:${String(userId || "anon").trim()}`;
}

export function loadCallSoundPrefs(userId?: string): CallSoundPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = localStorage.getItem(prefsKey(userId));
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled !== false,
      volume: Math.min(1, Math.max(0, Number(parsed?.volume ?? 0.7))),
      dnd: Boolean(parsed?.dnd),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveCallSoundPrefs(prefs: CallSoundPrefs, userId?: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(prefsKey(userId), JSON.stringify(prefs));
  } catch {}
}

// Singleton runtime controller so sound stops immediately across navigation, unmount, or multi-tab resolution
let sharedCtx: AudioContext | null = null;
let loopTimer: ReturnType<typeof setInterval> | null = null;
let activeNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
let activeLockCallId: string | null = null;
let broadcastChan: BroadcastChannel | null = null;
const tabInstanceId = `tab_${Math.random().toString(36).slice(2, 10)}`;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === "closed") {
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

export async function unlockCallAudio(): Promise<"running" | "suspended" | "unsupported"> {
  const ctx = getAudioContext();
  if (!ctx) return "unsupported";
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return "suspended";
    }
  }
  return ctx.state === "running" ? "running" : "suspended";
}

function getChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return null;
  if (!broadcastChan) {
    try {
      broadcastChan = new BroadcastChannel("aven_connect_call_sound");
      broadcastChan.onmessage = (ev) => {
        if (ev?.data?.type === "STOP_SOUND" && ev?.data?.sender !== tabInstanceId) {
          stopLoopOnly();
        }
      };
    } catch {
      return null;
    }
  }
  return broadcastChan;
}

function stopLoopOnly() {
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  for (const node of activeNodes) {
    try {
      node.stop?.();
    } catch {}
    try {
      node.disconnect?.();
    } catch {}
  }
  activeNodes = [];
  activeLockCallId = null;
}

export function stopAllCallSounds(broadcast = true) {
  stopLoopOnly();
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("aven_active_ring_owner");
    } catch {}
  }
  if (broadcast) {
    try {
      getChannel()?.postMessage({ type: "STOP_SOUND", sender: tabInstanceId });
    } catch {}
  }
}

function scheduleToneSequence(
  notes: Array<{ freq: number; offset: number; duration: number; gain?: number; wave?: OscillatorType }>,
  masterVol: number
) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  if (ctx.state !== "running") return;

  const baseTime = ctx.currentTime + 0.02;
  for (const n of notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = n.wave || "sine";
    osc.frequency.setValueAtTime(n.freq, baseTime + n.offset);
    const peak = Math.max(0.01, Math.min(0.4, (n.gain ?? 0.25) * masterVol));
    g.gain.setValueAtTime(0.0001, baseTime + n.offset);
    g.gain.exponentialRampToValueAtTime(peak, baseTime + n.offset + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, baseTime + n.offset + n.duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(baseTime + n.offset);
    osc.stop(baseTime + n.offset + n.duration + 0.02);
    activeNodes.push(osc, g);
  }
}

const SOUND_PATTERNS: Record<
  CallSoundType,
  { loopMs: number; notes: Array<{ freq: number; offset: number; duration: number; gain?: number; wave?: OscillatorType }> }
> = {
  // Original enterprise AVEN chimes (no copyrighted melodies)
  incoming_audio: {
    loopMs: 2200,
    notes: [
      { freq: 523.25, offset: 0, duration: 0.22, wave: "sine", gain: 0.28 },
      { freq: 659.25, offset: 0.22, duration: 0.34, wave: "sine", gain: 0.28 },
      { freq: 523.25, offset: 0.65, duration: 0.22, wave: "triangle", gain: 0.22 },
      { freq: 659.25, offset: 0.87, duration: 0.34, wave: "triangle", gain: 0.22 },
    ],
  },
  incoming_video: {
    loopMs: 2400,
    notes: [
      { freq: 587.33, offset: 0, duration: 0.18, wave: "sine", gain: 0.28 },
      { freq: 739.99, offset: 0.18, duration: 0.18, wave: "sine", gain: 0.28 },
      { freq: 880.0, offset: 0.36, duration: 0.36, wave: "sine", gain: 0.28 },
      { freq: 739.99, offset: 0.85, duration: 0.18, wave: "triangle", gain: 0.22 },
      { freq: 880.0, offset: 1.03, duration: 0.38, wave: "triangle", gain: 0.22 },
    ],
  },
  outgoing_ringback: {
    loopMs: 2800,
    notes: [
      { freq: 440, offset: 0, duration: 0.45, wave: "sine", gain: 0.14 },
      { freq: 480, offset: 0.02, duration: 0.43, wave: "sine", gain: 0.1 },
    ],
  },
  call_accepted: {
    loopMs: 0,
    notes: [
      { freq: 523.25, offset: 0, duration: 0.12, wave: "sine", gain: 0.24 },
      { freq: 783.99, offset: 0.12, duration: 0.22, wave: "sine", gain: 0.26 },
    ],
  },
  call_declined: {
    loopMs: 0,
    notes: [
      { freq: 440, offset: 0, duration: 0.16, wave: "triangle", gain: 0.2 },
      { freq: 329.63, offset: 0.16, duration: 0.26, wave: "triangle", gain: 0.2 },
    ],
  },
  missed_call: {
    loopMs: 0,
    notes: [
      { freq: 392.0, offset: 0, duration: 0.14, wave: "sine", gain: 0.18 },
      { freq: 349.23, offset: 0.18, duration: 0.24, wave: "sine", gain: 0.18 },
    ],
  },
  meeting_reminder: {
    loopMs: 0,
    notes: [
      { freq: 659.25, offset: 0, duration: 0.18, wave: "sine", gain: 0.22 },
      { freq: 987.77, offset: 0.18, duration: 0.32, wave: "sine", gain: 0.22 },
    ],
  },
};

function acquireMultiTabSoundLock(callId?: string): boolean {
  if (typeof window === "undefined" || !callId) return true;
  try {
    const raw = localStorage.getItem("aven_active_ring_owner");
    const now = Date.now();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.callId === callId && parsed.tabId !== tabInstanceId && now - Number(parsed.ts || 0) < 4000) {
        return false; // Another browser tab already owns ringing for this call
      }
    }
    localStorage.setItem("aven_active_ring_owner", JSON.stringify({ callId, tabId: tabInstanceId, ts: now }));
    return true;
  } catch {
    return true;
  }
}

export function playCallSound(
  type: CallSoundType,
  opts?: { userId?: string; callId?: string; forceIgnoreDnd?: boolean }
): boolean {
  const prefs = loadCallSoundPrefs(opts?.userId);
  if (!prefs.enabled && !opts?.forceIgnoreDnd) return false;
  if (prefs.dnd && !opts?.forceIgnoreDnd) return false;

  const pattern = SOUND_PATTERNS[type];
  if (!pattern) return false;

  if (pattern.loopMs > 0) {
    if (opts?.callId && activeLockCallId === opts.callId && loopTimer) {
      return true; // Already looping cleanly in this tab
    }
    if (!acquireMultiTabSoundLock(opts?.callId)) {
      return false;
    }
    stopLoopOnly();
    activeLockCallId = opts?.callId || type;
    getChannel();
    scheduleToneSequence(pattern.notes, prefs.volume);
    loopTimer = setInterval(() => {
      if (opts?.callId) {
        try {
          localStorage.setItem(
            "aven_active_ring_owner",
            JSON.stringify({ callId: opts.callId, tabId: tabInstanceId, ts: Date.now() })
          );
        } catch {}
      }
      scheduleToneSequence(pattern.notes, loadCallSoundPrefs(opts?.userId).volume);
    }, pattern.loopMs);
    return true;
  }

  scheduleToneSequence(pattern.notes, prefs.volume);
  return true;
}
