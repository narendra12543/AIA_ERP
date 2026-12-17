import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { logAudit } from "@/lib/auth";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { generateALeadsCsv, generateALeadsXlsxWorkbook } from "@/lib/aleads/export-xlsx";
import type { ALeadsBrand } from "@/lib/aleads/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const brandParam = String(sp.get("brand") || "").toUpperCase() as ALeadsBrand;
  if (brandParam !== "AVEN" && brandParam !== "EVORA") {
    return NextResponse.json(
      { error: "Specify brand=AVEN or brand=EVORA. Both-brand exports must download separate branded workbooks." },
      { status: 400 }
    );
  }

  const gate = await requireALeadsAuth(req, { permission: "aleads.export", brand: brandParam });
  if ("errorRes" in gate) return gate.errorRes;
  const { user } = gate;

  const format = String(sp.get("format") || "xlsx").toLowerCase();
  const leadIdsParam = String(sp.get("leadIds") || "").trim();
  const location = String(sp.get("location") || "").trim();
  const keyword = String(sp.get("keyword") || sp.get("q") || "").trim();
  const leadStage = String(sp.get("leadStage") || "").trim();

  const params: any[] = [brandParam];
  const where: string[] = [`al.brand = $1`];

  if (leadIdsParam) {
    const ids = leadIdsParam.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length > 0) {
      params.push(ids);
      where.push(`al.id = ANY($${params.length}::text[])`);
    }
  }
  if (location) {
    params.push(`%${location}%`);
    where.push(`(ab.industrial_area ILIKE $${params.length} OR ab.city ILIKE $${params.length} OR ab.state ILIKE $${params.length} OR ab.full_address ILIKE $${params.length})`);
  }
  if (keyword) {
    params.push(`%${keyword}%`);
    where.push(`(ac.canonical_name ILIKE $${params.length} OR ac.industry ILIKE $${params.length} OR ab.full_address ILIKE $${params.length})`);
  }
  if (leadStage && leadStage !== "ALL") {
    params.push(leadStage);
    where.push(`al.lead_stage = $${params.length}`);
  }

  const rowsRes = await query(
    `SELECT al.*,
            ab.branch_name, ab.full_address, ab.industrial_area, ab.city, ab.district, ab.state, ab.pincode,
            ac.canonical_name, ac.industry, ac.official_website,
            (SELECT ct.department FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_department,
            (SELECT ct.contact_person FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_contact_person,
            (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_phone,
            (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC OFFSET 1 LIMIT 1) AS alternate_phone,
            (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'phone' AND ct.whatsapp_capable = true AND ct.suppressed = false AND ct.is_restricted_source = false LIMIT 1) AS whatsapp_phone,
            (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS primary_email,
            (SELECT ct.contact_value FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.contact_type = 'email' AND ct.suppressed = false AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC OFFSET 1 LIMIT 1) AS alternate_email,
            (SELECT ct.verification_status FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.is_restricted_source = false ORDER BY ct.is_manual_override DESC, ct.created_at ASC LIMIT 1) AS verification_summary,
            (SELECT STRING_AGG(DISTINCT ev.provider_key, ', ') FROM aleads_source_evidence ev WHERE ev.branch_id = ab.id AND ev.can_export = true) AS sources_summary,
            (SELECT COUNT(*)::int FROM aleads_contacts ct WHERE ct.branch_id = ab.id AND ct.is_restricted_source = true) AS restricted_contact_count
     FROM aleads_leads al
     JOIN aleads_branches ab ON ab.id = al.branch_id
     JOIN aleads_companies ac ON ac.id = ab.company_id
     WHERE ${where.join(" AND ")}
     ORDER BY ac.canonical_name ASC
     LIMIT 3000`,
    params
  );
  const rows = rowsRes?.rows || [];
  const branchIds = Array.from(new Set(rows.map((r: any) => r.branch_id)));

  const [ctsRes, searchesRes, compRes] = await Promise.all([
    branchIds.length > 0
      ? query(
          `SELECT ct.*, ab.branch_name, ac.canonical_name
           FROM aleads_contacts ct
           JOIN aleads_branches ab ON ab.id = ct.branch_id
           JOIN aleads_companies ac ON ac.id = ab.company_id
           WHERE ct.branch_id = ANY($1::text[]) AND ct.is_restricted_source = false AND ct.suppressed = false
           ORDER BY ac.canonical_name ASC, ct.contact_type ASC`,
          [branchIds]
        )
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT created_at, locations, keywords, providers_requested, metrics, status
       FROM aleads_search_jobs WHERE brand_scope IN ($1, 'BOTH') ORDER BY created_at DESC LIMIT 25`,
      [brandParam]
    ),
    brandParam === "AVEN"
      ? query(`SELECT name FROM company_profiles WHERE id = 'primary' OR is_default = true ORDER BY is_default DESC LIMIT 1`, []).catch(() => null)
      : Promise.resolve(null),
  ]);

  const companyName =
    brandParam === "AVEN"
      ? String(compRes?.rows?.[0]?.name || "AVEN Industrial Automation")
      : "EVORA Industrial Solutions";

  const today = new Date().toISOString().slice(0, 10);
  const excludedRestrictedCount = rows.reduce((s: number, r: any) => s + Number(r.restricted_contact_count || 0), 0);

  await logAudit(
    user.userId,
    "ALEADS_EXPORT_GENERATED",
    { brand: brandParam, format, count: rows.length },
    { actorName: user.name, module: "aleads", recordRef: `${brandParam}_${today}`, outcome: "SUCCESS" }
  );

  if (format === "csv") {
    const csv = generateALeadsCsv(rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${brandParam}_Business_Leads_${today}.csv"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  }

  const xlsxBuf = await generateALeadsXlsxWorkbook({
    brand: brandParam,
    companyName,
    searchLocation: location,
    searchKeyword: keyword,
    rows,
    contacts: ctsRes?.rows || [],
    searches: searchesRes?.rows || [],
    excludedRestrictedCount,
  });

  return new NextResponse(new Uint8Array(xlsxBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${brandParam}_Business_Leads_${today}.xlsx"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
