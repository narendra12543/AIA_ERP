import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "@/lib/db";
import { authenticateRequest, checkOriginCsrf, logAudit, type SessionData } from "@/lib/auth";
import { withTransaction } from "@/lib/db-integrity";
import { getAuthorizedMailboxes } from "@/lib/mail-auth";
import type { PermissionKey } from "@/lib/permissions";
import { normalizeRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const EPHEMERAL_QUOTATION_KEYS = new Set([
  "version",
  "expected_version",
  "updated_at",
  "_lightweight",
  "has_design_image",
  "auto_number",
  "auto_pi_number",
  "auto_ti_number",
  "manual_number",
  "confirm_company_switch",
  "is_revision",
  "revision_base_no",
  "_isRevisionDraft",
  "_userSelectedCompany",
  "_raw_status",
  "snapshot_lock_state",
  "snapshot_review_required",
  "snapshot_lock_reason",
  "omit_unchanged_drawing",
  "_unchanged_drawing_preserved",
  "omittedAttachmentNames",
]);

const MEANINGFUL_COMPANY_SNAPSHOT_KEYS = [
  "id",
  "company_id",
  "name",
  "legal_name",
  "gstin",
  "pan",
  "cin",
  "address",
  "city",
  "state",
  "pincode",
  "email",
  "phone",
  "bank_name",
  "account_number",
  "account_name",
  "ifsc_code",
  "branch",
  "upi_id",
  "logo_url",
  "signature_url",
  "prefix",
  "quotation_prefix",
  "pi_prefix",
  "ti_prefix",
] as const;

function canonicalCompanySnapshot(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of MEANINGFUL_COMPANY_SNAPSHOT_KEYS) {
    const cv = canonicalDraftValue(obj[key]);
    if (cv !== null) out[key] = cv;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function canonicalDraftValue(val: unknown): unknown {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const t = val.trim();
    return t === "" ? null : t;
  }
  if (Array.isArray(val)) {
    return val.map((v) => canonicalDraftValue(v));
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      const cv = canonicalDraftValue((val as Record<string, unknown>)[k]);
      if (cv !== null) out[k] = cv;
    }
    return out;
  }
  return val;
}

function areQuotationDraftAndLiveEquivalent(
  snapQuote: any,
  liveData: any,
  omittedNames?: unknown,
  options?: { ignoreId?: boolean }
): boolean {
  if (!snapQuote || !liveData || typeof snapQuote !== "object" || typeof liveData !== "object") {
    return false;
  }
  const omitted = Array.isArray(omittedNames) ? omittedNames.map(String) : [];
  const imgOmitted = omitted.some((n) => n.toLowerCase().includes("design_image") || n.toLowerCase().includes("image"));
  const allKeys = new Set([...Object.keys(snapQuote), ...Object.keys(liveData)]);
  for (const k of allKeys) {
    if (EPHEMERAL_QUOTATION_KEYS.has(k)) continue;
    if (options?.ignoreId && k === "id") continue;
    if (imgOmitted && ["design_image_path", "productImage", "product_image", "image", "technicalImage"].includes(k)) {
      continue;
    }
    if (k === "company_snapshot") {
      const leftComp = canonicalCompanySnapshot(snapQuote[k]);
      const rightComp = canonicalCompanySnapshot(liveData[k]);
      if (JSON.stringify(leftComp) !== JSON.stringify(rightComp)) {
        return false;
      }
      continue;
    }
    const left = canonicalDraftValue(snapQuote[k]);
    const right = canonicalDraftValue(liveData[k]);
    if (JSON.stringify(left) !== JSON.stringify(right)) {
      return false;
    }
  }
  return true;
}

export type RecoveryModule =
  | "quotation"
  | "mail"
  | "purchase_order"
  | "finance_form"
  | "expense_form"
  | "spec_profile"
  | "admin_form";

const MODULE_PERMISSIONS: Record<RecoveryModule, PermissionKey[]> = {
  quotation: ["quotations.create", "quotations.edit"],
  mail: ["mail.compose", "mail.send"],
  purchase_order: ["purchase_order.create", "purchase_order.submit", "purchase_order.approve"],
  finance_form: ["finance.orders", "finance.payments", "finance.accounts", "finance.dashboard"],
  expense_form: ["expenses.submit", "expenses.create"],
  spec_profile: ["spec_profiles.manage"],
  admin_form: ["company.manage", "mail.settings", "security.manage", "users.manage"],
};

const MAX_SNAPSHOT_BYTES = Math.floor(3.5 * 1024 * 1024);

const SENSITIVE_KEY_RE =
  /^(password|currentpassword|newpassword|confirmpassword|passcode|pin|totp|totpcode|secret|apikey|api_key|token|accesstoken|refreshtoken|idtoken|privatekey|recoverycode|recoverycodes|stepuppassword|assertion|attestation|challengetoken|smtppassword|zohosecret|authorization)$/i;

function isValidModule(m: string): m is RecoveryModule {
  return Object.prototype.hasOwnProperty.call(MODULE_PERMISSIONS, m);
}

function hasModuleRecoveryPermission(user: SessionData, mod: RecoveryModule): boolean {
  if (user.role === "Admin") return true;
  const required = MODULE_PERMISSIONS[mod] || [];
  return required.some((perm) => user.permissions.includes(perm));
}

function sanitizeRecordKey(raw: unknown): string {
  const val = String(raw || "default").trim() || "default";
  const safe = val.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 150);
  return safe || "default";
}

function stripSensitiveFields(input: unknown, depth = 0): unknown {
  if (depth > 25) return null;
  if (input === null || input === undefined) return input;
  if (typeof input === "string" || typeof input === "number" || typeof input === "boolean") {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripSensitiveFields(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        continue;
      }
      out[k] = stripSensitiveFields(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

function trimOversizeMailBlobs(payload: any): {
  payload: any;
  trimmed: boolean;
  omittedAttachmentNames: string[];
} {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.tabs)) {
    return { payload, trimmed: false, omittedAttachmentNames: [] };
  }
  let trimmed = false;
  const omittedAttachmentNames: string[] = [];
  const nextTabs = payload.tabs.map((tab: any) => {
    if (!tab || typeof tab !== "object") return tab;
    const nextTab = { ...tab };
    if (Array.isArray(tab.attachments)) {
      nextTab.attachments = tab.attachments.map((att: any) => {
        if (!att || typeof att !== "object") return att;
        const nextAtt = { ...att };
        const hasOversizeBase64 =
          (typeof nextAtt.base64 === "string" && nextAtt.base64.length > 256 * 1024) ||
          (typeof nextAtt.contentBase64 === "string" && nextAtt.contentBase64.length > 256 * 1024) ||
          (typeof nextAtt.dataUrl === "string" && nextAtt.dataUrl.length > 256 * 1024);
        if (hasOversizeBase64) {
          delete nextAtt.base64;
          delete nextAtt.contentBase64;
          delete nextAtt.dataUrl;
          nextAtt.omittedOnRecovery = true;
          trimmed = true;
          if (nextAtt.filename) omittedAttachmentNames.push(String(nextAtt.filename));
        }
        return nextAtt;
      });
    }
    for (const htmlKey of ["bodyHtml", "body"] as const) {
      if (typeof nextTab[htmlKey] === "string" && nextTab[htmlKey].length > 500 * 1024) {
        const replaced = nextTab[htmlKey].replace(
          /data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]{200000,}/g,
          ""
        );
        if (replaced !== nextTab[htmlKey]) {
          nextTab[htmlKey] = replaced;
          trimmed = true;
        }
      }
    }
    return nextTab;
  });
  return { payload: { ...payload, tabs: nextTabs }, trimmed, omittedAttachmentNames };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  try {
    await initDb();

    // Opportunistically expire snapshots past their 7-day TTL
    await query(`DELETE FROM workspace_recovery_snapshots WHERE expires_at <= NOW()`).catch(() => {});

    const filterModule = req.nextUrl.searchParams.get("module");
    if (filterModule) {
      if (!isValidModule(filterModule)) {
        return NextResponse.json({ error: "Invalid recovery module." }, { status: 400 });
      }
      if (!hasModuleRecoveryPermission(auth.user, filterModule)) {
        return NextResponse.json(
          { error: "You no longer have permission to access this module draft.", code: "FORBIDDEN" },
          { status: 403 }
        );
      }
    }

    const res = await query(
      `SELECT id, module, record_key, base_version, snapshot_version, payload, expires_at, created_at, updated_at
       FROM workspace_recovery_snapshots
       WHERE user_id = $1
         AND expires_at > NOW()
         ${filterModule ? "AND module = $2" : ""}
       ORDER BY updated_at DESC`,
      filterModule ? [auth.user.userId, filterModule] : [auth.user.userId]
    );

    const rows = res?.rows || [];
    const authorizedSnapshots: any[] = [];
    const hasMailRow = rows.some((r: any) => String(r.module || "") === "mail");
    const allowedMailboxIdSet =
      hasMailRow && auth.user.role !== "Admin"
        ? new Set((await getAuthorizedMailboxes(auth.user)).map((m) => m.id))
        : null;

    for (const row of rows) {
      const mod = String(row.module || "");
      if (!isValidModule(mod) || !hasModuleRecoveryPermission(auth.user, mod)) {
        continue;
      }
      let cleanPayload = stripSensitiveFields(row.payload);
      if (mod === "mail" && allowedMailboxIdSet && cleanPayload && typeof cleanPayload === "object") {
        const mailObj = cleanPayload as any;
        if (Array.isArray(mailObj.tabs)) {
          mailObj.tabs = mailObj.tabs.map((tab: any) => {
            if (tab?.mailboxId && !allowedMailboxIdSet.has(String(tab.mailboxId))) {
              return { ...tab, mailboxId: null };
            }
            return tab;
          });
        }
        if (mailObj.activeMailboxId && !allowedMailboxIdSet.has(String(mailObj.activeMailboxId))) {
          mailObj.activeMailboxId = null;
        }
        cleanPayload = mailObj;
      }
      let conflict = false;
      let conflictReason: string | null = null;

      // Detect stale-record conflicts and reconcile already-saved / superseded quotation drafts
      if (mod === "quotation" && cleanPayload && typeof cleanPayload === "object") {
        const p = cleanPayload as any;
        const quoteId = String(p.quote?.id || p.recordId || "").trim();
        const quoteNo = String(p.quote?.quotation_no || "").trim();
        let liveRow: any = null;
        let matchedByNoOnly = false;

        if (quoteId) {
          const liveQ = await query(
            `SELECT id, quotation_no, COALESCE(version, 1) AS version, updated_at, data, created_by_user_id, assigned_user_id
             FROM quotes WHERE id = $1 LIMIT 1`,
            [quoteId]
          ).catch(() => null);
          liveRow = liveQ?.rows[0] || null;
        }
        if (!liveRow && quoteNo) {
          const isAdmin = normalizeRole(auth.user.role) === "Admin";
          const liveByNo = await query(
            `SELECT id, quotation_no, COALESCE(version, 1) AS version, updated_at, data, created_by_user_id, assigned_user_id
             FROM quotes
             WHERE quotation_no = $1
               AND ($2 = true OR created_by_user_id = $3 OR assigned_user_id = $3)
             ORDER BY updated_at DESC NULLS LAST
             LIMIT 1`,
            [quoteNo, isAdmin, auth.user.userId]
          ).catch(() => null);
          if (liveByNo?.rows[0]) {
            liveRow = liveByNo.rows[0];
            matchedByNoOnly = true;
          }
        }

        if (liveRow) {
          const liveVer = Number(liveRow.version || 1);
          const snapBaseVer = Number(row.base_version || 1);
          const liveUpdMs = liveRow.updated_at ? new Date(liveRow.updated_at).getTime() : 0;
          const isEquivalentSaved = areQuotationDraftAndLiveEquivalent(
            p.quote,
            liveRow.data,
            p.quote?.omittedAttachmentNames || p.omittedAttachmentNames,
            { ignoreId: matchedByNoOnly }
          );

          if (isEquivalentSaved) {
            await query(`DELETE FROM workspace_recovery_snapshots WHERE id = $1 AND user_id = $2`, [
              row.id,
              auth.user.userId,
            ]).catch(() => {});
            continue;
          }

          if (matchedByNoOnly) {
            // Same quotation number exists on server, but business content differs (or company_snapshot differs).
            // Never auto-delete this temp-ID draft; preserve genuine unsaved edits and inform user.
            conflict = true;
            conflictReason = `Quotation ${quoteNo} exists on server (v${liveVer}) with different content; your draft changes are preserved.`;
          } else if (liveVer > snapBaseVer) {
            conflict = true;
            conflictReason = `Quotation was updated on server (v${liveVer} vs draft v${snapBaseVer}).`;
          } else if (p.loadedUpdatedAt && liveRow.updated_at) {
            const snapLoadedMs = new Date(p.loadedUpdatedAt).getTime();
            if (Number.isFinite(liveUpdMs) && Number.isFinite(snapLoadedMs) && liveUpdMs > snapLoadedMs + 1000) {
              conflict = true;
              conflictReason = "Quotation was modified by another session after this draft was saved.";
            }
          }
        }
      } else if (mod === "purchase_order" && cleanPayload && typeof cleanPayload === "object") {
        const p = cleanPayload as any;
        const poId = String(p.po?.id || p.recordId || "").trim();
        if (poId) {
          const livePo = await query(
            `SELECT id, updated_at FROM purchase_orders WHERE id = $1 LIMIT 1`,
            [poId]
          ).catch(() => null);
          const liveRow = livePo?.rows[0];
          if (liveRow?.updated_at && p.loadedUpdatedAt) {
            const liveMs = new Date(liveRow.updated_at).getTime();
            const snapLoadedMs = new Date(p.loadedUpdatedAt).getTime();
            if (Number.isFinite(liveMs) && Number.isFinite(snapLoadedMs) && liveMs > snapLoadedMs + 1000) {
              conflict = true;
              conflictReason = "Purchase Order was updated on the server after this draft was captured.";
            }
          }
        }
      }

      authorizedSnapshots.push({
        id: row.id,
        module: mod,
        recordKey: row.record_key,
        baseVersion: Number(row.base_version || 1),
        snapshotVersion: Number(row.snapshot_version || 1),
        payload: cleanPayload,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        conflict,
        conflictReason,
      });
    }

    return NextResponse.json({ snapshots: authorizedSnapshots });
  } catch (err: any) {
    console.error("Failed to fetch recovery snapshots:", err);
    return NextResponse.json({ error: "Failed to load workspace recovery drafts." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  try {
    const rawContentLength = Number(req.headers.get("content-length") || "0");
    if (Number.isFinite(rawContentLength) && rawContentLength > 8 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Draft snapshot exceeds maximum allowed recovery storage limit (3.5 MB)." },
        { status: 413 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch (parseErr: any) {
      if (
        (Number.isFinite(rawContentLength) && rawContentLength > MAX_SNAPSHOT_BYTES) ||
        /exceeded|too large|unterminated|unexpected end/i.test(String(parseErr?.message || ""))
      ) {
        return NextResponse.json(
          { error: "Draft snapshot exceeds maximum allowed recovery storage limit (3.5 MB)." },
          { status: 413 }
        );
      }
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    if (body.userId && String(body.userId) !== auth.user.userId) {
      await logAudit(
        auth.user.userId,
        "RECOVERY_SNAPSHOT_CROSS_USER_BLOCKED",
        { targetUserId: String(body.userId) },
        { actorName: auth.user.name, module: "security", outcome: "BLOCKED" }
      );
      return NextResponse.json({ error: "Forbidden: Cross-user draft access denied.", code: "FORBIDDEN" }, { status: 403 });
    }

    const mod = String(body.module || "").trim();
    if (!isValidModule(mod)) {
      return NextResponse.json({ error: "Invalid workspace recovery module." }, { status: 400 });
    }
    if (!hasModuleRecoveryPermission(auth.user, mod)) {
      return NextResponse.json(
        { error: "Forbidden: You lack permission to save drafts for this module.", code: "FORBIDDEN" },
        { status: 403 }
      );
    }

    const recordKey = sanitizeRecordKey(body.recordKey);
    const baseVersion = Math.max(1, Number(body.baseVersion || 1) || 1);
    const expectedSnapshotVersion =
      body.expectedSnapshotVersion !== undefined ? Number(body.expectedSnapshotVersion) : undefined;
    const enforceSnapshotVersion = body.enforceSnapshotVersion === true;

    let sanitizedPayload = stripSensitiveFields(body.payload ?? {});
    if (!sanitizedPayload || typeof sanitizedPayload !== "object") {
      return NextResponse.json({ error: "Valid object payload is required." }, { status: 400 });
    }

    let trimmedLargeAttachments = false;
    let omittedAttachmentNames: string[] = [];
    let serialized = JSON.stringify(sanitizedPayload);
    if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) {
      if (mod === "mail") {
        const trimmed = trimOversizeMailBlobs(sanitizedPayload);
        sanitizedPayload = trimmed.payload;
        trimmedLargeAttachments = trimmed.trimmed;
        omittedAttachmentNames = trimmed.omittedAttachmentNames;
        serialized = JSON.stringify(sanitizedPayload);
      }
      if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) {
        return NextResponse.json(
          { error: "Draft snapshot exceeds maximum allowed recovery storage limit (3.5 MB)." },
          { status: 413 }
        );
      }
    }

    await initDb();
    const id = `wrs_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const saved = await withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id, snapshot_version FROM workspace_recovery_snapshots
         WHERE user_id = $1 AND module = $2 AND record_key = $3
         FOR UPDATE`,
        [auth.user.userId, mod, recordKey]
      );

      if (existing.rows.length > 0) {
        const curVer = Number(existing.rows[0].snapshot_version || 1);
        if (
          enforceSnapshotVersion &&
          expectedSnapshotVersion !== undefined &&
          Number.isFinite(expectedSnapshotVersion) &&
          curVer > expectedSnapshotVersion
        ) {
          return { conflict: true, currentVersion: curVer };
        }
        const upd = await client.query(
          `UPDATE workspace_recovery_snapshots
           SET payload = $1::jsonb,
               base_version = $2,
               snapshot_version = snapshot_version + 1,
               updated_at = CURRENT_TIMESTAMP,
               expires_at = CURRENT_TIMESTAMP + INTERVAL '7 days'
           WHERE user_id = $3 AND module = $4 AND record_key = $5
           RETURNING id, module, record_key, base_version, snapshot_version, expires_at, updated_at`,
          [serialized, baseVersion, auth.user.userId, mod, recordKey]
        );
        return { conflict: false, row: upd.rows[0] };
      } else {
        const ins = await client.query(
          `INSERT INTO workspace_recovery_snapshots
             (id, user_id, module, record_key, base_version, snapshot_version, payload, expires_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, 1, $6::jsonb, CURRENT_TIMESTAMP + INTERVAL '7 days', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
           RETURNING id, module, record_key, base_version, snapshot_version, expires_at, updated_at`,
          [id, auth.user.userId, mod, recordKey, baseVersion, serialized]
        );
        return { conflict: false, row: ins.rows[0] };
      }
    });

    if (saved.conflict) {
      return NextResponse.json(
        { error: "Newer recovery snapshot already exists on server.", code: "SNAPSHOT_CONFLICT", serverVersion: saved.currentVersion },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      snapshot: {
        id: saved.row.id,
        module: saved.row.module,
        recordKey: saved.row.record_key,
        baseVersion: Number(saved.row.base_version),
        snapshotVersion: Number(saved.row.snapshot_version),
        expiresAt: saved.row.expires_at,
        updatedAt: saved.row.updated_at,
        trimmedLargeAttachments,
        omittedAttachmentNames,
      },
    });
  } catch (err: any) {
    console.error("Failed to save recovery snapshot:", err);
    return NextResponse.json({ error: "Failed to save recovery snapshot." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!checkOriginCsrf(req)) {
    return NextResponse.json({ error: "Forbidden: Cross-site request blocked", code: "CSRF_BLOCKED" }, { status: 403 });
  }
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  }

  try {
    await initDb();
    const idParam = req.nextUrl.searchParams.get("id");
    const modParam = req.nextUrl.searchParams.get("module");
    const keyParam = req.nextUrl.searchParams.get("recordKey");
    const allParam = req.nextUrl.searchParams.get("all");

    if (allParam === "true") {
      await query(`DELETE FROM workspace_recovery_snapshots WHERE user_id = $1`, [auth.user.userId]);
      return NextResponse.json({ success: true });
    }

    if (idParam) {
      const del = await query(
        `DELETE FROM workspace_recovery_snapshots WHERE id = $1 AND user_id = $2 RETURNING id`,
        [idParam, auth.user.userId]
      );
      if (!del || del.rows.length === 0) {
        return NextResponse.json({ error: "Draft snapshot not found." }, { status: 404 });
      }
      return NextResponse.json({ success: true });
    }

    if (!modParam || !isValidModule(modParam)) {
      return NextResponse.json({ error: "Valid module or snapshot id is required." }, { status: 400 });
    }

    if (keyParam) {
      await query(
        `DELETE FROM workspace_recovery_snapshots WHERE user_id = $1 AND module = $2 AND record_key = $3`,
        [auth.user.userId, modParam, sanitizeRecordKey(keyParam)]
      );
    } else {
      await query(
        `DELETE FROM workspace_recovery_snapshots WHERE user_id = $1 AND module = $2`,
        [auth.user.userId, modParam]
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Failed to discard recovery snapshot:", err);
    return NextResponse.json({ error: "Failed to discard recovery draft." }, { status: 500 });
  }
}
