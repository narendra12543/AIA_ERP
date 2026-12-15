import { query, initDb } from "./db";
import { SessionData } from "./auth";
import { isSystemRoleSlug, hasPermission, normalizeRole } from "./permissions";

export type MailboxCapability =
  | "read"
  | "compose"
  | "send"
  | "reply_forward"
  | "download_attachments"
  | "manage_folders"
  | "archive"
  | "trash"
  | "manage_labels";

export interface AuthorizedMailbox {
  id: string;
  email_address: string;
  display_name: string;
  mailbox_type: string;
  connection_status: string;
  is_enabled: boolean;
  is_default: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  capabilities: Record<MailboxCapability, boolean>;
}

export interface EffectiveMailboxInspection {
  mailboxId: string;
  emailAddress: string;
  displayName: string;
  connectionStatus: string;
  isEnabled: boolean;
  authorized: boolean;
  accessSource: "admin" | "user_allow" | "user_deny" | "role" | "default_accounts" | "none";
  capabilities: Record<MailboxCapability, boolean>;
  roleRule: any | null;
  userOverride: any | null;
}

const CAP_COL_MAP: Record<MailboxCapability, string> = {
  read: "can_read",
  compose: "can_compose",
  send: "can_send",
  reply_forward: "can_reply_forward",
  download_attachments: "can_download_attachments",
  manage_folders: "can_manage_folders",
  archive: "can_archive",
  trash: "can_trash",
  manage_labels: "can_manage_labels",
};

const EMPTY_CAPABILITIES: Record<MailboxCapability, boolean> = {
  read: false,
  compose: false,
  send: false,
  reply_forward: false,
  download_attachments: false,
  manage_folders: false,
  archive: false,
  trash: false,
  manage_labels: false,
};

function isUserAdmin(user: { role?: string | null; roleSlug?: string | null }): boolean {
  return (
    normalizeRole(user.role) === "Admin" ||
    String(user.roleSlug || "").trim().toLowerCase() === "admin"
  );
}

function resolveRoleSubjectMatches(user: {
  role?: string | null;
  roleSlug?: string | null;
  roleId?: string | null;
}): string[] {
  const canonRole = normalizeRole(user.role);
  const rawSlug = String(user.roleSlug || "").trim();
  const isCustomRole = Boolean(rawSlug && !isSystemRoleSlug(rawSlug));
  const candidates = new Set<string>();
  if (isCustomRole) {
    // Custom roles must match their own role slug/ID and must NOT inherit standard Staff assignments
    candidates.add(rawSlug.toLowerCase());
  } else {
    candidates.add(canonRole.toLowerCase());
    if (rawSlug) candidates.add(rawSlug.toLowerCase());
  }
  if (user.roleId) candidates.add(String(user.roleId).trim().toLowerCase());
  return Array.from(candidates).filter(Boolean);
}

export async function inspectUserMailboxes(targetUser: {
  userId?: string;
  id?: string;
  email: string;
  role?: string | null;
  roleSlug?: string | null;
  roleId?: string | null;
  permissions?: string[];
}): Promise<EffectiveMailboxInspection[]> {
  await initDb();
  const uid = String(targetUser.userId || targetUser.id || "").trim();
  const email = String(targetUser.email || "").trim();
  const admin = isUserAdmin(targetUser);
  const canonRole = normalizeRole(targetUser.role);
  const rawSlug = String(targetUser.roleSlug || "").trim();
  const isCustomRole = Boolean(rawSlug && !isSystemRoleSlug(rawSlug));

  const mbxRes = await query(
    `SELECT id, email_address, display_name, mailbox_type, connection_status, is_enabled, is_default, last_sync_at, last_error
     FROM mail_accounts
     ORDER BY is_default DESC, email_address ASC`,
    []
  ).catch(() => ({ rows: [] }));
  const mailboxes = mbxRes?.rows || [];

  if (admin) {
    return mailboxes.map((r: any) => ({
      mailboxId: r.id,
      emailAddress: r.email_address,
      displayName: r.display_name,
      connectionStatus: r.connection_status,
      isEnabled: Boolean(r.is_enabled),
      authorized: true,
      accessSource: "admin" as const,
      capabilities: {
        read: true,
        compose: true,
        send: true,
        reply_forward: true,
        download_attachments: true,
        manage_folders: true,
        archive: true,
        trash: true,
        manage_labels: true,
      },
      roleRule: null,
      userOverride: null,
    }));
  }

  const roleMatches = resolveRoleSubjectMatches(targetUser);
  const permRes = await query(
    `SELECT mailbox_id, subject_type, subject_value,
            can_read, can_compose, can_send, can_reply_forward, can_download_attachments,
            can_manage_folders, can_archive, can_trash, can_manage_labels
     FROM mail_account_permissions
     WHERE (subject_type = 'role' AND LOWER(subject_value) = ANY($1::text[]))
        OR (subject_type = 'user' AND (subject_value = $2 OR LOWER(subject_value) = LOWER($3)))`,
    [roleMatches.length > 0 ? roleMatches : ["__none__"], uid, email]
  ).catch(() => ({ rows: [] }));

  const roleRuleByMbx = new Map<string, any>();
  const userRuleByMbx = new Map<string, any>();
  for (const p of permRes?.rows || []) {
    if (p.subject_type === "user") {
      const prev = userRuleByMbx.get(p.mailbox_id);
      // If both email and userId rows exist and either restricts reading, strict deny wins
      if (!prev || prev.can_read !== false) {
        userRuleByMbx.set(p.mailbox_id, p);
      }
    } else if (p.subject_type === "role") {
      const prev = roleRuleByMbx.get(p.mailbox_id);
      if (!prev || String(p.subject_value).toLowerCase() === rawSlug.toLowerCase()) {
        roleRuleByMbx.set(p.mailbox_id, p);
      }
    }
  }

  const canSendPerm = hasPermission(
    { role: canonRole, roleSlug: rawSlug || undefined, permissions: targetUser.permissions || [] },
    "mail.send"
  );

  return mailboxes.map((r: any) => {
    const roleRule = roleRuleByMbx.get(r.id) || null;
    const userOverride = userRuleByMbx.get(r.id) || null;

    let effectiveRow: any = userOverride || roleRule || null;
    let accessSource: EffectiveMailboxInspection["accessSource"] = "none";

    if (userOverride) {
      accessSource = userOverride.can_read ? "user_allow" : "user_deny";
    } else if (roleRule) {
      accessSource = roleRule.can_read ? "role" : "none";
    } else if (
      !isCustomRole &&
      canonRole === "Accounts" &&
      String(r.email_address || "").trim().toLowerCase() === "accounts@avenautomation.in" &&
      r.is_enabled &&
      r.connection_status === "Connected"
    ) {
      // Accounts role maps by default to accounts@avenautomation.in ONLY when connected and not restricted
      effectiveRow = {
        can_read: true,
        can_compose: true,
        can_send: true,
        can_reply_forward: true,
        can_download_attachments: true,
        can_manage_folders: false,
        can_archive: true,
        can_trash: false,
        can_manage_labels: false,
      };
      accessSource = "default_accounts";
    }

    const capabilities: Record<MailboxCapability, boolean> = effectiveRow
      ? {
          read: Boolean(effectiveRow.can_read),
          compose: Boolean(effectiveRow.can_compose),
          send: Boolean(effectiveRow.can_send) && canSendPerm,
          reply_forward: Boolean(effectiveRow.can_reply_forward),
          download_attachments: Boolean(effectiveRow.can_download_attachments),
          manage_folders: Boolean(effectiveRow.can_manage_folders),
          archive: Boolean(effectiveRow.can_archive),
          trash: Boolean(effectiveRow.can_trash),
          manage_labels: Boolean(effectiveRow.can_manage_labels),
        }
      : { ...EMPTY_CAPABILITIES };

    const authorized = Boolean(r.is_enabled) && capabilities.read;

    return {
      mailboxId: r.id,
      emailAddress: r.email_address,
      displayName: r.display_name,
      connectionStatus: r.connection_status,
      isEnabled: Boolean(r.is_enabled),
      authorized,
      accessSource: r.is_enabled ? accessSource : "none",
      capabilities: authorized ? capabilities : { ...EMPTY_CAPABILITIES },
      roleRule,
      userOverride,
    };
  });
}

export async function getAuthorizedMailboxes(user: SessionData): Promise<AuthorizedMailbox[]> {
  await initDb();
  const isAdmin = isUserAdmin(user);

  const mbxRes = await query(
    `SELECT id, email_address, display_name, mailbox_type, connection_status, is_enabled, is_default, last_sync_at, last_error
     FROM mail_accounts
     ORDER BY is_default DESC, email_address ASC`,
    []
  ).catch(() => ({ rows: [] }));

  const rows = mbxRes?.rows || [];
  if (isAdmin) {
    return rows.map((r: any) => ({
      ...r,
      capabilities: {
        read: true,
        compose: true,
        send: true,
        reply_forward: true,
        download_attachments: true,
        manage_folders: true,
        archive: true,
        trash: true,
        manage_labels: true,
      },
    }));
  }

  const inspections = await inspectUserMailboxes({
    userId: user.userId,
    email: user.email,
    role: user.role,
    roleSlug: user.roleSlug,
    roleId: user.roleId,
    permissions: user.permissions,
  });
  const byId = new Map(inspections.map((x) => [x.mailboxId, x]));

  return rows
    .filter((r: any) => byId.get(r.id)?.authorized)
    .map((r: any) => ({
      ...r,
      capabilities: byId.get(r.id)!.capabilities,
    }));
}

export async function authorizeMailboxAction(
  user: SessionData,
  mailboxId: string,
  capability: MailboxCapability
): Promise<{ authorized: true; mailbox: AuthorizedMailbox } | { authorized: false; error: string; status: number }> {
  if (!mailboxId) {
    return { authorized: false, error: "Mailbox ID is required.", status: 400 };
  }
  const boxes = await getAuthorizedMailboxes(user);
  const box = boxes.find((b) => b.id === mailboxId);
  if (!box) {
    return {
      authorized: false,
      error: "Forbidden: You are not assigned to this mailbox.",
      status: 403,
    };
  }
  if (!box.is_enabled) {
    return { authorized: false, error: "This mailbox is currently disabled.", status: 403 };
  }
  if (!box.capabilities[capability]) {
    return {
      authorized: false,
      error: `Forbidden: Missing mailbox capability (${CAP_COL_MAP[capability]}).`,
      status: 403,
    };
  }
  return { authorized: true, mailbox: box };
}

export function normalizeEmailCid(raw: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/^cid:/i, "")
    .replace(/^<+|>+$/g, "")
    .trim();
}

export interface InlineUrlResolveRequest {
  cid?: string;
  zohoUrl?: string;
}

export function sanitizeIncomingEmailHtml(
  rawHtml: string,
  allowRemoteImages: boolean = false,
  resolveInlineUrl?: (req: InlineUrlResolveRequest) => string | null
): {
  html: string;
  hasBlockedRemoteImages: boolean;
  hasRemoteImages: boolean;
} {
  let hasBlockedRemoteImages = false;
  let hasRemoteImages = false;
  let safe = String(rawHtml || "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "blocked:")
    .replace(/data\s*:\s*text\/html/gi, "blocked:");

  if (resolveInlineUrl) {
    // 1. Resolve cid: inline images in <img> tags (quoted or unquoted)
    safe = safe.replace(
      /(<img\b[^>]*?\bsrc\s*=\s*)(?:(["'])\s*(cid:[^"']+)\2|([^\s>]*cid:[^\s>]+))/gi,
      (full, prefix, q, quotedCid, unquotedCid) => {
        const cidVal = normalizeEmailCid(quotedCid || unquotedCid || "");
        if (!cidVal) return full;
        const resolved = resolveInlineUrl({ cid: cidVal });
        if (!resolved) return full;
        const quote = q || '"';
        return `${prefix}${quote}${resolved}${quote} data-inline-cid=${quote}${cidVal.replace(/"/g, "")}${quote}`;
      }
    );

    // 2. Resolve cid: inside CSS url(...) declarations (e.g. style="background-image:url(cid:...)")
    safe = safe.replace(
      /url\(\s*(["']?)\s*(cid:[^)'"]+)\s*\1\s*\)/gi,
      (full, _q, cidRaw) => {
        const cidVal = normalizeEmailCid(cidRaw);
        if (!cidVal) return full;
        const resolved = resolveInlineUrl({ cid: cidVal });
        return resolved ? `url("${resolved}")` : full;
      }
    );

    // 3. Resolve Zoho-authenticated internal inline image URLs (e.g. /mail/ImageDisplay?mode=inline&cid=..., ViewAttachment, /inline) before remote-image blocking
    safe = safe.replace(
      /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
      (full, prefix, q, srcUrl) => {
        const decodedSrc = srcUrl.replace(/&amp;/gi, "&").trim();
        if (decodedSrc.startsWith("/api/mail/messages?")) return full;
        const looksLikeZohoInline =
          /^(?:https?:\/\/mail\.zoho\.[a-z.]+\/|\/?(?:api\/accounts\/|zm\/|mail\/))/i.test(decodedSrc) &&
          /(?:\/inline\b|ImageDisplay|ViewAttachment|mode=inline|contentId=|(?:\?|&)cid=|__inline__img__src)/i.test(decodedSrc);
        if (!looksLikeZohoInline) return full;
        const resolved = resolveInlineUrl({ zohoUrl: decodedSrc });
        return resolved ? `${prefix}${q}${resolved}${q}` : full;
      }
    );
  }

  safe = safe.replace(
    /<img\b([^>]*?)\bsrc\s*=\s*(["'])(https?:\/\/[^"']+)\2([^>]*)>/gi,
    (full, before, q, url, after) => {
      hasRemoteImages = true;
      if (allowRemoteImages) return full;
      hasBlockedRemoteImages = true;
      const stripAlt = (s: string) =>
        s.replace(/\s+alt\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      const cleanBefore = stripAlt(before).replace(/\s+$/, "");
      const cleanAfter = stripAlt(after);
      return `<img${cleanBefore} data-blocked-src=${q}${url}${q} alt="[Remote image blocked for privacy]"${cleanAfter}>`;
    }
  );

  return { html: safe, hasBlockedRemoteImages, hasRemoteImages };
}
