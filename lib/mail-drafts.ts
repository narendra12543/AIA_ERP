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
