import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireALeadsAuth } from "@/lib/aleads/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { authorizedBrands } = gate;

  const brandParam = String(req.nextUrl.searchParams.get("brand") || "ALL").toUpperCase();
  const activeBrands =
    brandParam === "AVEN" || brandParam === "EVORA"
      ? authorizedBrands.filter((b) => b === brandParam)
      : authorizedBrands;

  if (activeBrands.length === 0) {
    return NextResponse.json({ error: "Forbidden for requested brand." }, { status: 403 });
  }

  try {
    const [kpiRes, contactRes, searchRes, actRes, provRes, usersRes, compRes] = await Promise.all([
      query(
        `SELECT
           COUNT(*)::int AS total_leads,
           COUNT(DISTINCT al.branch_id)::int AS unique_branches,
           COUNT(DISTINCT ab.company_id)::int AS unique_businesses,
           COUNT(*) FILTER (WHERE al.lead_stage = 'New')::int AS new_leads,
           COUNT(*) FILTER (WHERE al.lead_stage IN ('Qualified', 'Requirement Received'))::int AS qualified_leads,
           COUNT(*) FILTER (WHERE al.lead_stage IN ('Contacted', 'Interested', 'Follow-up Required'))::int AS contacted_businesses,
           COUNT(*) FILTER (WHERE al.next_followup_at IS NOT NULL AND al.next_followup_at <= NOW() + INTERVAL '1 day' AND al.lead_stage NOT IN ('Converted', 'Not Interested', 'Closed'))::int AS followups_due
         FROM aleads_leads al
         JOIN aleads_branches ab ON ab.id = al.branch_id
         WHERE al.brand = ANY($1::text[])`,
        [activeBrands]
      ),
      query(
        `SELECT
           COUNT(DISTINCT CASE WHEN ct.contact_type = 'phone' AND ct.suppressed = false THEN ct.branch_id END)::int AS branches_with_phone,
           COUNT(DISTINCT CASE WHEN ct.contact_type = 'email' AND ct.suppressed = false THEN ct.branch_id END)::int AS branches_with_email,
           COUNT(*) FILTER (WHERE ct.verification_status IN ('Independently Confirmed', 'Contact Confirmed'))::int AS confirmed_contacts,
           COUNT(*) FILTER (WHERE ct.verification_status = 'Listed by Source')::int AS source_listed_contacts,
           COUNT(*) FILTER (WHERE ct.verification_status IN ('Pending Verification', 'Conflicting', 'Outdated'))::int AS review_needed_contacts
         FROM aleads_contacts ct
         WHERE EXISTS (
           SELECT 1 FROM aleads_leads al WHERE al.branch_id = ct.branch_id AND al.brand = ANY($1::text[])
         )`,
        [activeBrands]
      ),
      query(
        `SELECT id, brand_scope, locations, keywords, status, progress_pct, metrics, created_by_email, created_at, completed_at
         FROM aleads_search_jobs
         WHERE brand_scope = ANY($1::text[]) OR brand_scope = 'BOTH'
         ORDER BY created_at DESC LIMIT 8`,
        [activeBrands]
      ),
      query(
        `SELECT act.id, act.brand, act.activity_type, act.summary, act.actor_name, act.created_at,
                ac.canonical_name
         FROM aleads_activities act
         JOIN aleads_leads al ON al.id = act.lead_id
         JOIN aleads_branches ab ON ab.id = al.branch_id
         JOIN aleads_companies ac ON ac.id = ab.company_id
         WHERE act.brand = ANY($1::text[])
         ORDER BY act.created_at DESC LIMIT 12`,
        [activeBrands]
      ),
      query(
        `SELECT provider_key, display_name, is_enabled, is_paid_provider, billing_approved, kill_switch_active, last_test_status, last_test_message, last_test_at
         FROM aleads_provider_configs ORDER BY is_paid_provider ASC, display_name ASC`,
        []
      ),
      query(`SELECT id, name, email, role FROM users WHERE COALESCE(status, 'Active') = 'Active' ORDER BY name ASC LIMIT 120`, []).catch(() => null),
      query(`SELECT id, name, logo_url, website FROM company_profiles WHERE is_active = true ORDER BY is_default DESC, name ASC LIMIT 5`, []).catch(() => null),
    ]);

    return NextResponse.json({
      authorizedBrands,
      overview: {
        ...(kpiRes?.rows?.[0] || {}),
        ...(contactRes?.rows?.[0] || {}),
      },
      recentSearches: searchRes?.rows || [],
      recentActivities: actRes?.rows || [],
      providers: provRes?.rows || [],
      assignableUsers: usersRes?.rows || [],
      avenCompany: compRes?.rows?.[0] || null,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load aLeads overview." }, { status: 500 });
  }
}
