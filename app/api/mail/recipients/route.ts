import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { authorizeMailboxAction, getAuthorizedMailboxes } from "@/lib/mail-auth";
import { isZohoMockEnabled, zohoFetch } from "@/lib/zoho-mail";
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
  const requestedMailboxId = String(req.nextUrl.searchParams.get("mailboxId") || "").trim();
  const limit = Math.min(30, Math.max(5, Number(req.nextUrl.searchParams.get("limit") || 18)));
  const likeQ = `%${qRaw}%`;

  const mailboxes = await getAuthorizedMailboxes(auth.user).catch(() => []);
  let allowedMailboxIds = mailboxes.filter((m) => m.capabilities?.read !== false).map((m) => m.id);
  let activeLiveMailbox: (typeof mailboxes)[number] | null = null;

  if (requestedMailboxId) {
    const gate = await authorizeMailboxAction(auth.user, requestedMailboxId, "read");
    if (gate.authorized === false) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }
    allowedMailboxIds = [requestedMailboxId];
    activeLiveMailbox = mailboxes.find((m) => m.id === requestedMailboxId) || null;
  } else {
    activeLiveMailbox = mailboxes.find((m) => m.is_default && m.connection_status === "Connected")
      || mailboxes.find((m) => m.connection_status === "Connected")
      || null;
  }

  const canClients = isAdmin || hasPermission(auth.user, "clients.view") || hasPermission(auth.user, "quotations.view_all");
  const canVendors = isAdmin || hasPermission(auth.user, "vendors.view") || hasPermission(auth.user, "purchase_order.view_all");

  const zohoLivePromise: Promise<any[]> =
    qRaw.length >= 1 &&
    !isZohoMockEnabled() &&
    activeLiveMailbox &&
    activeLiveMailbox.connection_status === "Connected" &&
    activeLiveMailbox.is_enabled !== false
      ? Promise.race([
          (async () => {
            const out: any[] = [];
            const [searchRes, contactsRes] = await Promise.allSettled([
              zohoFetch(activeLiveMailbox!.id, `/messages/search?searchKey=${encodeURIComponent(qRaw)}&limit=15`),
              zohoFetch(activeLiveMailbox!.id, `/contacts?searchKey=${encodeURIComponent(qRaw)}&limit=15`),
            ]);
            if (searchRes.status === "fulfilled" && Array.isArray(searchRes.value?.data)) {
              out.push(...searchRes.value.data);
            }
            if (contactsRes.status === "fulfilled" && Array.isArray(contactsRes.value?.data)) {
              for (const c of contactsRes.value.data) {
                out.push({
                  __isZohoContact: true,
                  email: c.emailId || c.email || c.primaryEmail || "",
                  name: [c.firstName, c.lastName].filter(Boolean).join(" ") || c.displayName || "",
                });
              }
            }
            return out;
          })(),
          new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 1600)),
        ]).catch(() => [])
      : Promise.resolve([]);

  const prefixQ = `${qRaw}%`;
  const [userRes, clientRes, vendorRes, unifiedRes, cacheRes, histRes, zohoLiveRows] = await Promise.all([
    query(
      `SELECT name, email, role FROM users
       WHERE status = 'active' AND offboarded_at IS NULL
         AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
       ORDER BY CASE WHEN $1 <> '' AND (email ILIKE $3 OR name ILIKE $3) THEN 0 ELSE 1 END, name ASC LIMIT 25`,
      [qRaw, likeQ, prefixQ]
    ).catch(() => ({ rows: [] })),
    canClients
      ? query(
          `SELECT name, email FROM clients
           WHERE COALESCE(email, '') <> ''
             AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
           ORDER BY CASE WHEN $1 <> '' AND (email ILIKE $3 OR name ILIKE $3) THEN 0 ELSE 1 END, name ASC LIMIT 25`,
          [qRaw, likeQ, prefixQ]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    canVendors
      ? query(
          `SELECT name, email FROM vendors
           WHERE COALESCE(email, '') <> ''
             AND ($1 = '' OR email ILIKE $2 OR name ILIKE $2)
           ORDER BY CASE WHEN $1 <> '' AND (email ILIKE $3 OR name ILIKE $3) THEN 0 ELSE 1 END, name ASC LIMIT 25`,
          [qRaw, likeQ, prefixQ]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT display_name, organization, primary_email, emails FROM unified_contacts
       WHERE (COALESCE(primary_email, '') <> '' OR COALESCE(emails::text, '[]') <> '[]')
         AND COALESCE(is_deleted_remote, false) = false
         AND (COALESCE(is_private, false) = false OR owner_user_id = $1)
         AND ($2 = '' OR COALESCE(primary_email,'') ILIKE $3 OR display_name ILIKE $3 OR COALESCE(organization,'') ILIKE $3 OR COALESCE(emails::text,'') ILIKE $3)
       ORDER BY CASE WHEN $2 <> '' AND (COALESCE(primary_email,'') ILIKE $4 OR display_name ILIKE $4 OR COALESCE(organization,'') ILIKE $4) THEN 0 ELSE 1 END, display_name ASC LIMIT 30`,
      [auth.user.userId, qRaw, likeQ, prefixQ]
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
    // Privacy rule: query ONLY current user's sent history or selected authorized mailbox history, NEVER other users' private/BCC lists
    query(
      `SELECT to_emails, cc_emails FROM email_history
       WHERE (${requestedMailboxId ? "mailbox_id = $4 AND (user_id = $1 OR mailbox_id = $4)" : `user_id = $1 ${allowedMailboxIds.length > 0 ? "OR mailbox_id = ANY($4::text[])" : ""}`})
         AND ($2 = '' OR COALESCE(to_emails,'') ILIKE $3 OR COALESCE(cc_emails,'') ILIKE $3)
       ORDER BY sent_at DESC NULLS LAST LIMIT 25`,
      requestedMailboxId
        ? [auth.user.userId, qRaw, likeQ, requestedMailboxId]
        : allowedMailboxIds.length > 0
          ? [auth.user.userId, qRaw, likeQ, allowedMailboxIds]
          : [auth.user.userId, qRaw, likeQ]
    ).catch(() => ({ rows: [] })),
    zohoLivePromise,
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
  for (const z of zohoLiveRows || []) {
    if (z?.__isZohoContact) {
      if (z.email) add(z.email, z.name || "", "Zoho Contact", "zoho_live");
      continue;
    }
    if (z?.fromAddress) add(z.fromAddress, z.sender || "", "Zoho Mail", "zoho_live");
    for (const part of `${z?.toAddress || ""},${z?.ccAddress || ""}`.split(/[,;]/)) {
      if (part.trim()) add(part.trim(), "", "Zoho Mail", "zoho_live");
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
