export type ClientRecoveryModule =
  | "quotation"
  | "mail"
  | "purchase_order"
  | "finance_form"
  | "expense_form"
  | "spec_profile"
  | "admin_form";

export type DraftSaveStatus = "idle" | "saving" | "saved" | "partial" | "offline" | "error";

export interface RecoverySnapshotRecord {
  id: string;
  module: ClientRecoveryModule;
  recordKey: string;
  baseVersion: number;
  snapshotVersion: number;
  payload: any;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  conflict: boolean;
  conflictReason: string | null;
}

interface PendingEntry {
  module: ClientRecoveryModule;
  recordKey: string;
  baseVersion: number;
  payload: any;
  hash: string;
  firstDirtyAt: number;
}

const DEBOUNCE_MS = 3000;
const MAX_WAIT_MS = 15000;
// Keep client request well under Vercel's 4.5 MB serverless body limit and PG 3.5 MB snapshot cap
export const CLIENT_MAX_SNAPSHOT_BYTES = Math.floor(2.8 * 1024 * 1024);

// New or changed images must stay exact. Leave 64 KiB headroom below
// the existing 3.5 MiB server limit. All other modules keep their old budget.
const MAX_QUOTE_BYTES = Math.floor(3.5 * 1024 * 1024) - 65536;
export const LARGE_QUOTE_WARNING =
  "This quotation is too large for automatic recovery. Use Save / Update before leaving.";

type ConfirmedDrawing = { id: string; version: number; src: string };

// Never infer persistence from the editable quote cache. Only a successful GET
// or save can establish a reference to an unchanged drawing.
function confirmedDrawing(q: any): ConfirmedDrawing | null {
  const src = q?.design_image_path;
  if (
    !q?.id ||
    !Number.isSafeInteger(Number(q.version)) ||
    Number(q.version) < 1 ||
    q._lightweight ||
    typeof src !== "string" ||
    src.length < CLIENT_MAX_SNAPSHOT_BYTES - 65536 ||
    !src.startsWith("data:image/")
  ) {
    return null;
  }
  return { id: String(q.id), version: Number(q.version), src };
}

function quoteRecoveryPayload(payload: any, saved: ConfirmedDrawing | null, version: number) {
  const q = payload?.quote;
  if (!q || !saved || payload.recordId !== q.id || saved.version !== version) return payload;
  if (
    !q._lightweight &&
    saved.id === q.id &&
    saved.version === Number(q.version) &&
    saved.src === q.design_image_path
  ) {
    const quote = { ...q };
    delete quote.design_image_path;
    return { ...payload, quote, drawingVersion: saved.version };
  }
  return payload;
}

export async function restoreQuoteDrawing(snapshot: RecoverySnapshotRecord): Promise<RecoverySnapshotRecord> {
  const p = snapshot.payload;
  if (snapshot.module !== "quotation" || !p?.drawingVersion) return snapshot;
  const id = p.quote?.id;
  if (
    !id ||
    p.recordId !== id ||
    p.drawingVersion !== snapshot.baseVersion ||
    p.drawingVersion !== Number(p.quote.version)
  ) {
    throw new Error("Invalid quotation drawing reference");
  }
  // Read via the normal scoped quotation API, never by untrusted snapshot ID in SQL.
  const res = await fetch("/api/quotes?id=" + encodeURIComponent(id), {
    cache: "no-store",
    headers: getRecoveryAuthHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  const saved = res.ok ? confirmedDrawing(await res.json()) : null;
  if (!saved || saved.id !== id || saved.version !== p.drawingVersion) {
    throw new Error("Cannot verify the original quotation drawing");
  }
  return { ...snapshot, payload: { ...p, quote: { ...p.quote, design_image_path: saved.src } } };
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

function prepareClientPayload(
  module: ClientRecoveryModule,
  payload: any
): { prepared: any; partial: boolean; omittedNames: string[]; exceedsBudget: boolean } {
  let json = "";
  try {
    json = JSON.stringify(payload ?? {});
  } catch {
    return { prepared: {}, partial: false, omittedNames: [], exceedsBudget: true };
  }

  const budget =
    module === "quotation" &&
    typeof payload?.quote?.design_image_path === "string" &&
    payload.quote.design_image_path.startsWith("data:image/")
      ? MAX_QUOTE_BYTES
      : CLIENT_MAX_SNAPSHOT_BYTES;
  if (utf8ByteLength(json) <= budget) {
    return { prepared: payload, partial: false, omittedNames: [], exceedsBudget: false };
  }

  const omittedNames: string[] = [];
  let partial = false;

  if (module === "mail" && payload && typeof payload === "object" && Array.isArray(payload.tabs)) {
    // Pass 1: strip attachments > 256 KB while keeping filename/type/size metadata + all text
    const trimPass = (thresholdChars: number, srcTabs: any[]) =>
      srcTabs.map((tab: any) => {
        if (!tab || typeof tab !== "object") return tab;
        const nextTab = { ...tab };
        if (Array.isArray(tab.attachments)) {
          nextTab.attachments = tab.attachments.map((att: any) => {
            if (!att || typeof att !== "object") return att;
            const b64Len = typeof att.base64 === "string" ? att.base64.length : 0;
            const cb64Len = typeof att.contentBase64 === "string" ? att.contentBase64.length : 0;
            const duLen = typeof att.dataUrl === "string" ? att.dataUrl.length : 0;
            if (b64Len > thresholdChars || cb64Len > thresholdChars || duLen > thresholdChars) {
              const copy = { ...att };
              delete copy.base64;
              delete copy.contentBase64;
              delete copy.dataUrl;
              copy.omittedOnRecovery = true;
              partial = true;
              if (copy.filename && !omittedNames.includes(String(copy.filename))) {
                omittedNames.push(String(copy.filename));
              }
              return copy;
            }
            return att;
          });
        }
        return nextTab;
      });

    let nextTabs = trimPass(256 * 1024, payload.tabs);
    let candidate = { ...payload, tabs: nextTabs };
    if (utf8ByteLength(JSON.stringify(candidate)) > CLIENT_MAX_SNAPSHOT_BYTES) {
      // Pass 2: trim remaining binary attachment blobs and large embedded data:image URIs, leaving Cloudinary/https URLs intact
      nextTabs = trimPass(0, nextTabs).map((t: any) => {
        if (!t || typeof t !== "object") return t;
        const out = { ...t };
        for (const k of ["bodyHtml", "body"] as const) {
          if (typeof out[k] === "string") {
            const stripped = out[k].replace(
              /data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]{120000,}/g,
              ""
            );
            if (stripped !== out[k]) {
              out[k] = stripped;
              partial = true;
              if (!omittedNames.includes("Embedded inline image(s)")) {
                omittedNames.push("Embedded inline image(s)");
              }
            }
          }
        }
        return out;
      });
      candidate = { ...payload, tabs: nextTabs };
    }

    const finalBytes = utf8ByteLength(JSON.stringify(candidate));
    return {
      prepared: {
        ...candidate,
        ...(omittedNames.length > 0 ? { omittedAttachmentNames: omittedNames } : {}),
      },
      partial,
      omittedNames,
      exceedsBudget: finalBytes > CLIENT_MAX_SNAPSHOT_BYTES,
    };
  }

  if (module === "quotation" && payload?.quote && typeof payload.quote === "object") {
    // Legacy preview fields only. Never drop the actual design_image_path.
    const qCopy = { ...payload.quote };
    for (const k of ["productImage", "product_image", "image", "technicalImage"] as const) {
      if (typeof qCopy[k] === "string" && qCopy[k].startsWith("data:image/") && qCopy[k].length > 512 * 1024) {
        delete qCopy[k];
        partial = true;
        omittedNames.push(`Quotation ${k}`);
      }
    }
    const candidate = { ...payload, quote: qCopy };
    const finalBytes = utf8ByteLength(JSON.stringify(candidate));
    return {
      prepared: candidate,
      partial,
      omittedNames,
      exceedsBudget: finalBytes > budget,
    };
  }

  return { prepared: payload, partial: false, omittedNames: [], exceedsBudget: true };
}

function computePayloadHash(payload: unknown): string {
  try {
    const json = JSON.stringify(payload) || "";
    let h = 2166136261;
    for (let i = 0; i < json.length; i++) {
      h ^= json.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${json.length}:${(h >>> 0).toString(16)}`;
  } catch {
    return String(Date.now());
  }
}

function getRecoveryAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem("aven_tab_session");
    if (raw) {
      const tok = JSON.parse(raw)?.token;
      if (tok) return { "x-tab-session": tok };
    }
  } catch {}
  return {};
}

export class WorkspaceRecoveryScheduler {
  private pending = new Map<string, PendingEntry>();
  private lastSavedHash = new Map<string, string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private generations = new Map<string, number>();
  private inFlightFlushes = new Map<string, Promise<boolean>>();
  private status: DraftSaveStatus = "idle";
  private lastSavedAt: string | null = null;
  private statusDetail: string | null = null;
  private onStatusChange?: (
    status: DraftSaveStatus,
    lastSavedAt: string | null,
    detail?: string | null
  ) => void;
  private isEnabled = true;
  private oversizedQuoteKey: string | null = null;
  private savedDrawings = new Map<string, ConfirmedDrawing>();

  rememberSavedDrawing(quote: unknown) {
    const confirmed = confirmedDrawing(quote);
    if (!confirmed) return;
    this.savedDrawings.set(confirmed.id, confirmed);
    if (this.savedDrawings.size > 20) {
      const oldest = this.savedDrawings.keys().next().value;
      if (oldest) this.savedDrawings.delete(oldest);
    }
  }

  private clearQuoteWarning(key: string) {
    if (this.oversizedQuoteKey !== key) return;
    this.oversizedQuoteKey = null;
    if (this.statusDetail === LARGE_QUOTE_WARNING) this.emitStatus("idle", this.lastSavedAt, null);
  }

  private bumpGeneration(mapKey: string): number {
    const next = (this.generations.get(mapKey) || 0) + 1;
    this.generations.set(mapKey, next);
    return next;
  }

  constructor(
    onStatusChange?: (
      status: DraftSaveStatus,
      lastSavedAt: string | null,
      detail?: string | null
    ) => void
  ) {
    this.onStatusChange = onStatusChange;
  }

  setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
    if (!enabled) {
      this.savedDrawings.clear();
      this.clearTimers();
    }
  }

  private clearTimers() {
    for (const t of this.timers.values()) {
      clearTimeout(t);
    }
    this.timers.clear();
  }

  private emitStatus(
    status: DraftSaveStatus,
    savedAt: string | null = this.lastSavedAt,
    detail: string | null = this.statusDetail
  ) {
    this.status = status;
    this.lastSavedAt = savedAt;
    this.statusDetail = detail;
    if (this.onStatusChange) {
      this.onStatusChange(status, savedAt, detail);
    }
  }

  getStatus(): { status: DraftSaveStatus; lastSavedAt: string | null; detail: string | null } {
    return { status: this.status, lastSavedAt: this.lastSavedAt, detail: this.statusDetail };
  }

  hasUnsyncedWork(): boolean {
    return (
      this.pending.size > 0 ||
      this.timers.size > 0 ||
      this.inFlightFlushes.size > 0 ||
      this.status === "saving" ||
      this.status === "error" ||
      this.status === "offline"
    );
  }

  seedSavedHash(module: ClientRecoveryModule, recordKey: string, payload: unknown) {
    const key = `${module}::${recordKey || "default"}`;
    if (module === "quotation") {
      const q = (payload as any)?.quote;
      this.rememberSavedDrawing(q);
      const qId = String(q?.id || "");
      payload = quoteRecoveryPayload(payload, qId ? this.savedDrawings.get(qId) || null : null, Number(q?.version));
      this.clearQuoteWarning(key);
    }
    this.lastSavedHash.set(key, computePayloadHash(payload));
  }

  scheduleSave(
    module: ClientRecoveryModule,
    recordKey: string,
    payload: any,
    baseVersion: number = 1
  ) {
    if (!this.isEnabled) return;
    const normKey = recordKey || "default";
    const mapKey = `${module}::${normKey}`;
    if (module === "quotation") {
      const qId = String(payload?.quote?.id || payload?.recordId || "");
      payload = quoteRecoveryPayload(payload, qId ? this.savedDrawings.get(qId) || null : null, baseVersion);
    }
    // Defer hashing new inline drawings until the debounce actually fires.
    const hash =
      module === "quotation" && payload?.quote?.design_image_path?.length >= 131072
        ? ""
        : computePayloadHash(payload);

    if (
      hash &&
      this.lastSavedHash.get(mapKey) === hash &&
      (module !== "quotation" || !this.inFlightFlushes.has(mapKey))
    ) {
      if (module === "quotation") {
        if (this.pending.has(mapKey)) this.cancelPending(module, normKey);
        this.clearQuoteWarning(mapKey);
      }
      return;
    }

    const existing = this.pending.get(mapKey);
    if (hash && existing && existing.hash === hash) {
      return;
    }

    const now = Date.now();
    const firstDirtyAt = existing ? existing.firstDirtyAt : now;

    this.pending.set(mapKey, {
      module,
      recordKey: normKey,
      baseVersion,
      payload,
      hash,
      firstDirtyAt,
    });

    const existingTimer = this.timers.get(mapKey);
    if (existingTimer) clearTimeout(existingTimer);

    const elapsed = now - firstDirtyAt;
    const delay = elapsed >= MAX_WAIT_MS ? 0 : Math.min(DEBOUNCE_MS, MAX_WAIT_MS - elapsed);

    const timer = setTimeout(() => {
      this.timers.delete(mapKey);
      void this.flushKey(mapKey);
    }, Math.max(0, delay));
    this.timers.set(mapKey, timer);
  }

  async flushKey(mapKey: string, keepalive = false): Promise<boolean> {
    const entry = this.pending.get(mapKey);
    if (!entry) return true;

    const genAtStart = this.generations.get(mapKey) || 0;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.emitStatus("offline", this.lastSavedAt, "Network offline — draft pending sync");
      return false;
    }

    this.pending.delete(mapKey);
    const timer = this.timers.get(mapKey);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(mapKey);
    }

    if (!entry.hash) {
      entry.hash = computePayloadHash(entry.payload);
      if (entry.hash === this.lastSavedHash.get(mapKey) && !this.inFlightFlushes.has(mapKey)) {
        this.clearQuoteWarning(mapKey);
        return true;
      }
    }
    const prep = prepareClientPayload(entry.module, entry.payload);
    if (prep.exceedsBudget) {
      if (entry.module === "quotation") {
        this.oversizedQuoteKey = mapKey;
        if (this.statusDetail !== LARGE_QUOTE_WARNING) this.emitStatus("error", this.lastSavedAt, LARGE_QUOTE_WARNING);
        return false;
      }
      this.emitStatus(
        "error",
        this.lastSavedAt,
        "Draft exceeds maximum safe recovery size (2.8 MB). Save record directly."
      );
      return false;
    }

    if (this.oversizedQuoteKey === mapKey) this.oversizedQuoteKey = null;
    this.emitStatus("saving", this.lastSavedAt, null);
    const runFlush = (async (): Promise<boolean> => {
      try {
        const res = await fetch("/api/drafts/recovery", {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...getRecoveryAuthHeaders() },
          body: JSON.stringify({
            module: entry.module,
            recordKey: entry.recordKey,
            baseVersion: entry.baseVersion,
            payload: prep.prepared,
          }),
          // Browsers reject keepalive requests with bodies over 64 KiB.
          keepalive:
            keepalive && !(entry.module === "quotation" && entry.payload?.quote?.design_image_path?.length >= 65536),
        });

        // If the underlying record was manually saved/discarded while this snapshot PUT was in flight,
        // clean up the just-written stale snapshot instead of letting it linger with an outdated baseVersion.
        if ((this.generations.get(mapKey) || 0) !== genAtStart) {
          if (res.ok) {
            const qs = new URLSearchParams({ module: entry.module, recordKey: entry.recordKey });
            void fetch(`/api/drafts/recovery?${qs.toString()}`, {
              method: "DELETE",
              headers: getRecoveryAuthHeaders(),
              keepalive: true,
            }).catch(() => {});
          }
          return true;
        }

        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            this.emitStatus("error", this.lastSavedAt, "Session inactive — re-sign in to sync drafts");
            return false;
          }
          if (!this.pending.has(mapKey)) {
            this.pending.set(mapKey, entry);
          }
          this.emitStatus("error", this.lastSavedAt, "Draft sync failed — retrying");
          return false;
        }

        const data = await res.json().catch(() => null);
        this.lastSavedHash.set(mapKey, entry.hash);
        const savedIso = data?.snapshot?.updatedAt || new Date().toISOString();
        const serverTrimmed = Boolean(data?.snapshot?.trimmedLargeAttachments);
        const omitted = prep.partial || serverTrimmed ? prep.omittedNames : [];
        if (prep.partial || serverTrimmed) {
          this.emitStatus(
            "partial",
            savedIso,
            omitted.length > 0
              ? `Text saved; oversized file(s) omitted (${omitted.join(", ")})`
              : "Text saved; oversized attachments omitted"
          );
        } else {
          this.emitStatus("saved", savedIso, null);
        }
        return true;
      } catch {
        if ((this.generations.get(mapKey) || 0) !== genAtStart) {
          return true;
        }
        if (!this.pending.has(mapKey)) {
          this.pending.set(mapKey, entry);
        }
        const isOff = typeof navigator !== "undefined" && navigator.onLine === false;
        this.emitStatus(
          isOff ? "offline" : "error",
          this.lastSavedAt,
          isOff ? "Network offline — draft pending sync" : "Draft sync failed — retrying"
        );
        return false;
      } finally {
        if (this.inFlightFlushes.get(mapKey) === runFlush) {
          this.inFlightFlushes.delete(mapKey);
        }
      }
    })();

    this.inFlightFlushes.set(mapKey, runFlush);
    return runFlush;
  }

  cancelPending(module?: ClientRecoveryModule, recordKey?: string): void {
    if (module && recordKey) {
      const mapKey = `${module}::${recordKey}`;
      this.bumpGeneration(mapKey);
      this.pending.delete(mapKey);
      const t = this.timers.get(mapKey);
      if (t) {
        clearTimeout(t);
        this.timers.delete(mapKey);
      }
      return;
    }
    if (module) {
      for (const k of Array.from(this.generations.keys())) {
        if (k.startsWith(`${module}::`)) this.bumpGeneration(k);
      }
      for (const k of Array.from(this.pending.keys())) {
        if (k.startsWith(`${module}::`)) {
          this.bumpGeneration(k);
          this.pending.delete(k);
        }
      }
      for (const [k, t] of Array.from(this.timers.entries())) {
        if (k.startsWith(`${module}::`)) {
          clearTimeout(t);
          this.timers.delete(k);
        }
      }
      return;
    }
    for (const k of Array.from(this.generations.keys())) {
      this.bumpGeneration(k);
    }
    this.pending.clear();
    this.clearTimers();
  }

  async flushAll(opts?: { keepalive?: boolean; timeoutMs?: number }): Promise<boolean> {
    this.clearTimers();
    const keys = Array.from(this.pending.keys());
    if (keys.length === 0) return true;

    const timeoutMs = opts?.timeoutMs ?? 2500;
    const work = Promise.all(keys.map((k) => this.flushKey(k, Boolean(opts?.keepalive)))).then((results) =>
      results.every(Boolean)
    );
    const timer = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs));
    return Promise.race([work, timer]);
  }

  async discardSnapshot(module?: ClientRecoveryModule, recordKey?: string): Promise<void> {
    if (this.oversizedQuoteKey && (!module || module === "quotation")) {
      this.clearQuoteWarning(recordKey ? `quotation::${recordKey}` : this.oversizedQuoteKey);
    }
    const waitPromises: Promise<unknown>[] = [];
    if (module && recordKey) {
      const mapKey = `${module}::${recordKey}`;
      this.bumpGeneration(mapKey);
      this.pending.delete(mapKey);
      this.lastSavedHash.delete(mapKey);
      const t = this.timers.get(mapKey);
      if (t) {
        clearTimeout(t);
        this.timers.delete(mapKey);
      }
      const inflight = this.inFlightFlushes.get(mapKey);
      if (inflight) waitPromises.push(inflight);
    } else if (module) {
      for (const k of Array.from(this.generations.keys())) {
        if (k.startsWith(`${module}::`)) this.bumpGeneration(k);
      }
      for (const k of Array.from(this.pending.keys())) {
        if (k.startsWith(`${module}::`)) {
          this.bumpGeneration(k);
          this.pending.delete(k);
        }
      }
      for (const [k, t] of Array.from(this.timers.entries())) {
        if (k.startsWith(`${module}::`)) {
          clearTimeout(t);
          this.timers.delete(k);
        }
      }
      for (const k of Array.from(this.lastSavedHash.keys())) {
        if (k.startsWith(`${module}::`)) this.lastSavedHash.delete(k);
      }
      for (const [k, p] of Array.from(this.inFlightFlushes.entries())) {
        if (k.startsWith(`${module}::`)) waitPromises.push(p);
      }
    } else {
      for (const k of Array.from(this.generations.keys())) {
        this.bumpGeneration(k);
      }
      this.pending.clear();
      this.lastSavedHash.clear();
      this.clearTimers();
      for (const p of this.inFlightFlushes.values()) {
        waitPromises.push(p);
      }
    }

    if (waitPromises.length > 0) {
      // Serialize DELETE strictly after any in-flight PUT so slow PUTs cannot resurrect a cleared snapshot
      await Promise.race([
        Promise.allSettled(waitPromises),
        new Promise((r) => setTimeout(r, 900)),
      ]);
    }

    try {
      const qs = new URLSearchParams();
      if (!module) qs.set("all", "true");
      else {
        qs.set("module", module);
        if (keyOrUndefined(recordKey)) qs.set("recordKey", String(recordKey));
      }
      await fetch(`/api/drafts/recovery?${qs.toString()}`, {
        method: "DELETE",
        headers: getRecoveryAuthHeaders(),
        keepalive: true,
      });
    } catch {
      // Best-effort cleanup
    }
  }
}

function keyOrUndefined(val: string | undefined): boolean {
  return Boolean(val && val.trim());
}

export async function fetchRecoverySnapshots(): Promise<RecoverySnapshotRecord[]> {
  try {
    const res = await fetch("/api/drafts/recovery", {
      cache: "no-store",
      headers: getRecoveryAuthHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.snapshots) ? data.snapshots : [];
  } catch {
    return [];
  }
}
