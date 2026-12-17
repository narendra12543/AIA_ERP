import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkOriginCsrf } from "@/lib/auth";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { INDUSTRIAL_DIRECTORY_RESOURCES } from "@/lib/aleads/providers/industrial-sources";
import type { ALeadsBrand } from "@/lib/aleads/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { authorizedBrands } = gate;

  const allowedScopes = authorizedBrands.length === 2 ? ["AVEN", "EVORA", "BOTH"] : authorizedBrands;
  const res = await query(
    `SELECT * FROM aleads_opportunities WHERE brand = ANY($1::text[]) ORDER BY closing_date ASC NULLS LAST, created_at DESC LIMIT 80`,
    [allowedScopes]
  );
  return NextResponse.json({
    items: res?.rows || [],
    publicSources: INDUSTRIAL_DIRECTORY_RESOURCES,
  });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const gate = await requireALeadsAuth(req);
  if ("errorRes" in gate) return gate.errorRes;
  const { user, authorizedBrands } = gate;

  try {
    const body = await req.json();
    const action = String(body.action || "create");

    if (action === "update_status") {
      const id = String(body.id || "").trim();
      const reviewStatus = String(body.reviewStatus || "Reviewed").trim();
      const upd = await query(
        `UPDATE aleads_opportunities SET review_status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [reviewStatus, id]
      );
      return NextResponse.json({ item: upd?.rows?.[0] });
    }

    const brand = String(body.brand || authorizedBrands[0]).toUpperCase() as ALeadsBrand | "BOTH";
    if (
      (brand === "AVEN" && !authorizedBrands.includes("AVEN")) ||
      (brand === "EVORA" && !authorizedBrands.includes("EVORA")) ||
      (brand === "BOTH" && authorizedBrands.length < 2)
    ) {
      return NextResponse.json({ error: "Forbidden for requested brand." }, { status: 403 });
    }

    const title = String(body.title || "").trim();
    const authority = String(body.authorityOrCompany || "").trim();
    if (!title || !authority) {
      return NextResponse.json({ error: "Opportunity title and authority/company name are required." }, { status: 400 });
    }

    const id = `aopp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
    const res = await query(
      `INSERT INTO aleads_opportunities (
         id, brand, opportunity_type, title, authority_or_company, location,
         publication_date, closing_date, source_url, product_category, evidence, assigned_to_user_id, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        id,
        brand,
        String(body.opportunityType || "Industrial Project"),
        title,
        authority,
        String(body.location || ""),
        body.publicationDate || null,
        body.closingDate || null,
        String(body.sourceUrl || ""),
        String(body.productCategory || ""),
        String(body.evidence || ""),
        body.assignedToUserId || null,
        user.email,
      ]
    );
    return NextResponse.json({ item: res?.rows?.[0] });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Opportunity action failed." }, { status: 500 });
  }
}
