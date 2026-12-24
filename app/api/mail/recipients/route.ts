import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { getAuthorizedMailboxes } from "@/lib/mail-auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

interface RecipientSuggestion {
  email: string;
  label: string;
  type: string;
  source: string;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const isAdmin = isCanonicalAdminSubject(auth.user);
  if (
    !isAdmin &&
    !hasPermission(auth.user, "mail.view") &&
    !hasPermission(auth.user, "mail.compose") &&
    !hasPermission(auth.user, "mail.send")
  ) {
    return NextResponse.json({ error: "Forbidden: Mail access required." }, { status: 403 });
  }

  const qRaw = String(req.nextUrl.searchParams.get("q") || "").trim();
  const limit = Math.min(30, Math.max(5, Number(req.nextUrl.searchParams.get("limit") || 18)));
  const likeQ = `%${qRaw}%`;

  const mailboxes = await getAuthorizedMailboxes(auth.user).catch(() => []);
  const allowedMailboxIds = mailboxes.filter((m) => m.can_read !== false).map((m) => m.id);

  const canClients = isAdmin || hasPermission(auth.user, "clients.view") || hasPermission(auth.user, "quotations.view_all");
  const canVendors = isAdmin || hasPermission(auth.user, "vendors.view") || hasPermission(auth.user, "purchase_order.view_all");

  const [userRes, clientRes, vendorRes, unifiedRes, cacheRes, histRes] = await Promise.all([
    query(
      `SELECT name, email, role FROM users
       WHERE status = 'active' AND offboarded_at IS NULL
         AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
       ORDER BY name ASC LIMIT 12`,
      [qRaw, likeQ]
    ).catch(() => ({ rows: [] })),
    canClients
      ? query(
          `SELECT name, email FROM clients
           WHERE COALESCE(email, '') <> ''
             AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
           ORDER BY name ASC LIMIT 12`,
          [qRaw, likeQ]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canVendors
      ? query(
          `SELECT name, email FROM vendors
           WHERE COALESCE(email, '') <> ''
             AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
           ORDER BY name ASC LIMIT 12`,
          [qRaw, likeQ]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT display_name, organization, primary_email, emails FROM unified_contacts
       WHERE COALESCE(primary_email, '') <> ''
         AND COALESCE(is_deleted_remote, false) = false
         AND (COALESCE(is_private, false) = false OR owner_user_id = $1)
         AND ($2 = '' OR primary_email ILIKE $3 OR display_name ILIKE $3 OR COALESCE(organization,'') ILIKE $3)
       ORDER BY display_name ASC LIMIT 15`,
      [auth.user.userId, qRaw, likeQ]
    ).catch(() => ({ rows: [] })),
    allowedMailboxIds.length > 0
      ? query(
          `SELECT from_address, from_name, to_addresses
           FROM mail_messages_cache
           WHERE mailbox_id = ANY($1::text[])
             AND ($2 = '' OR COALESCE(from_address,'') ILIKE $3 OR COALESCE(from_name,'') ILIKE $3 OR COALESCE(to_addresses,'') ILIKE $3)
           ORDER BY received_time DESC NULLS LAST
           LIMIT 30`,
          [allowedMailboxIds, qRaw, likeQ]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    // Privacy rule: query ONLY current user's sent history or authorized mailbox history, NEVER other users' private/BCC lists
    query(
      `SELECT to_emails, cc_emails FROM email_history
       WHERE (user_id = $1 ${allowedMailboxIds.length > 0 ? "OR mailbox_id = ANY($4::text[])" : ""})
         AND ($2 = '' OR COALESCE(to_emails,'') ILIKE $3 OR COALESCE(cc_emails,'') ILIKE $3)
       ORDER BY sent_at DESC NULLS LAST LIMIT 25`,
      allowedMailboxIds.length > 0
        ? [auth.user.userId, qRaw, likeQ, allowedMailboxIds]
        : [auth.user.userId, qRaw, likeQ]
    ).catch(() => ({ rows: [] })),
  ]);

  const seen = new Map<string, RecipientSuggestion>();
  const add = (emailRaw: string, labelRaw: string, type: string, source: string) => {
    const cleanEmail = String(emailRaw || "").trim().replace(/^.*<([^<>@]+@[^<>@]+)>.*$/, "$1").trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(cleanEmail)) return;
    const key = cleanEmail.toLowerCase();
    if (seen.has(key)) return;
    const lbl = labelRaw && labelRaw.toLowerCase() !== key ? `${labelRaw.trim()} <${cleanEmail}>` : cleanEmail;
    seen.set(key, { email: cleanEmail, label: lbl, type, source });
  };

  for (const r of userRes?.rows || []) add(r.email, r.name || "", `Staff (${r.role})`, "users");
  for (const r of clientRes?.rows || []) add(r.email, r.name || "", "Client", "clients");
  for (const r of vendorRes?.rows || []) add(r.email, r.name || "", "Vendor", "vendors");
  for (const r of unifiedRes?.rows || []) {
    if (r.primary_email) add(r.primary_email, r.display_name || r.organization || "", "Contact", "unified_contacts");
    if (Array.isArray(r.emails)) {
      for (const eObj of r.emails) {
        const val = typeof eObj === "string" ? eObj : eObj?.value || eObj?.email || "";
        if (val) add(val, r.display_name || "", "Contact", "unified_contacts");
      }
    }
  }
  for (const r of cacheRes?.rows || []) {
    if (r.from_address) add(r.from_address, r.from_name || "", "Mailbox History", "mail_cache");
    for (const part of String(r.to_addresses || "").split(/[,;]/)) {
      if (part.trim()) add(part.trim(), "", "Mailbox History", "mail_cache");
    }
  }
  for (const r of histRes?.rows || []) {
    for (const part of `${r.to_emails || ""},${r.cc_emails || ""}`.split(/[,;]/)) {
      if (part.trim()) add(part.trim(), "", "Sent History", "email_history");
    }
  }

  const ql = qRaw.toLowerCase();
  const list = Array.from(seen.values())
    .filter((item) => !ql || item.email.toLowerCase().includes(ql) || item.label.toLowerCase().includes(ql))
    .sort((a, b) => {
      if (!ql) return a.label.localeCompare(b.label);
      const aStarts = a.email.toLowerCase().startsWith(ql) || a.label.toLowerCase().startsWith(ql) ? 0 : 1;
      const bStarts = b.email.toLowerCase().startsWith(ql) || b.label.toLowerCase().startsWith(ql) ? 0 : 1;
      return aStarts - bStarts || a.label.localeCompare(b.label);
    })
    .slice(0, limit);

  return NextResponse.json({ recipients: list });
}
