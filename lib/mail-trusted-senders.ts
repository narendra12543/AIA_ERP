import crypto from "crypto";
import { query } from "@/lib/db";

const MAX_TRUSTED_SENDERS_PER_SCOPE = 250;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeTrustedSenderEmail(raw: unknown): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const angled = s.match(/<([^<>]+)>/);
  const candidate = (angled ? angled[1] : s).trim().toLowerCase();
  if (!candidate || candidate.length > 254 || !SIMPLE_EMAIL_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

function makeTrustedSendersKey(userId: string, mailboxId: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${String(userId).trim()}::${String(mailboxId).trim()}`)
    .digest("hex")
    .slice(0, 48);
  // Fits well inside system_settings.key VARCHAR(100)
  return `mts_${digest}`;
}

export async function getTrustedSendersForUserMailbox(
  userId: string,
  mailboxId: string
): Promise<string[]> {
  if (!userId || !mailboxId) return [];
  const key = makeTrustedSendersKey(userId, mailboxId);
  const res = await query(
    `SELECT value FROM system_settings WHERE key = $1 LIMIT 1`,
    [key]
  ).catch(() => ({ rows: [] }));

  const row = res?.rows?.[0];
  if (!row?.value) return [];
  const val = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
  if (
    String(val?.userId || "") !== String(userId) ||
    String(val?.mailboxId || "") !== String(mailboxId)
  ) {
    return [];
  }
  const rawList = Array.isArray(val?.senders) ? val.senders : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const norm = normalizeTrustedSenderEmail(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export async function isSenderTrustedForUserMailbox(
  userId: string,
  mailboxId: string,
  senderEmail: unknown
): Promise<boolean> {
  const norm = normalizeTrustedSenderEmail(senderEmail);
  if (!norm) return false;
  const list = await getTrustedSendersForUserMailbox(userId, mailboxId);
  return list.includes(norm);
}

async function saveTrustedSendersForUserMailbox(
  userId: string,
  mailboxId: string,
  senders: string[]
): Promise<string[]> {
  const key = makeTrustedSendersKey(userId, mailboxId);
  const trimmed = senders.slice(-MAX_TRUSTED_SENDERS_PER_SCOPE);
  const payload = {
    userId: String(userId),
    mailboxId: String(mailboxId),
    senders: trimmed,
    updatedAt: new Date().toISOString(),
  };
  await query(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_at = NOW()`,
    [key, JSON.stringify(payload)]
  );
  return trimmed;
}

export async function addTrustedSenderForUserMailbox(
  userId: string,
  mailboxId: string,
  senderEmail: unknown
): Promise<{ senders: string[]; added: string }> {
  const norm = normalizeTrustedSenderEmail(senderEmail);
  if (!norm) {
    throw new Error("A valid sender email address is required.");
  }
  const existing = await getTrustedSendersForUserMailbox(userId, mailboxId);
  const next = existing.includes(norm) ? existing : [...existing, norm];
  const saved = await saveTrustedSendersForUserMailbox(userId, mailboxId, next);
  return { senders: saved, added: norm };
}

export async function removeTrustedSenderForUserMailbox(
  userId: string,
  mailboxId: string,
  senderEmail: unknown
): Promise<{ senders: string[]; removed: string }> {
  const norm = normalizeTrustedSenderEmail(senderEmail);
  if (!norm) {
    throw new Error("A valid sender email address is required.");
  }
  const existing = await getTrustedSendersForUserMailbox(userId, mailboxId);
  const next = existing.filter((s) => s !== norm);
  const saved = await saveTrustedSendersForUserMailbox(userId, mailboxId, next);
  return { senders: saved, removed: norm };
}
