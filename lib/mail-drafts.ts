import { query } from "@/lib/db";

let cachedDraftCols: Set<string> | null = null;

/**
 * Discovers actual columns on `email_drafts` in the active PostgreSQL database
 * so draft reads/writes work across both `002_enterprise_upgrade.sql` (`user_id`, `quote_ref`)
 * and extended schemas (`quotation_no`, `document_type`, `updated_by`, `mailbox_id`)
 * without requiring DDL migrations.
 */
export async function getEmailDraftsColumns(): Promise<Set<string>> {
  if (cachedDraftCols) return cachedDraftCols;
  try {
    const res = await query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_name = 'email_drafts'`,
      []
    );
    const cols = new Set<string>(
      (res?.rows || []).map((r: any) => String(r.column_name || "").toLowerCase()).filter(Boolean)
    );
    if (cols.size > 0) {
      cachedDraftCols = cols;
      return cols;
    }
  } catch {
    // fallback below
  }
  return new Set(["id", "user_id", "to_emails", "cc_emails", "bcc_emails", "subject", "body_html", "attachments", "quote_ref", "mailbox_id"]);
}

// Older ERP drafts may store a session ID. Resolve only sessions still linked to
// this user. New writes always store the stable users.id, across sign-ins.
export function draftOwnerPredicate(
  cols: Set<string>, user: { userId: string; email: string }, params: any[]
): string {
  const alternatives: string[] = [];
  if (cols.has("user_id")) {
    const uid = "$" + params.push(user.userId);
    alternatives.push(`email_drafts.user_id = ${uid}`,
      `EXISTS (SELECT 1 FROM sessions AS ds WHERE ds.id = email_drafts.user_id AND ds.user_id = ${uid})`);
  }
  if (user.email && (cols.has("user_id") || cols.has("updated_by"))) {
    const email = "$" + params.push(user.email);
    if (cols.has("user_id")) alternatives.push(`LOWER(email_drafts.user_id) = LOWER(${email})`);
    if (cols.has("updated_by")) alternatives.push(`LOWER(email_drafts.updated_by) = LOWER(${email})`);
  }
  return alternatives.length ? "(" + alternatives.join(" OR ") + ")" : "FALSE";
}
