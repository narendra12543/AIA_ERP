import { NextRequest, NextResponse } from "next/server";
import { query, initDb, isDbConfigured } from "../../../lib/db";
import { authenticateRequest, logAudit } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function dbUnavailableResponse(details?: string) {
  return NextResponse.json(
    {
      error: "DATABASE_UNAVAILABLE: Persistent PostgreSQL database is not configured or unreachable.",
      code: "DATABASE_UNAVAILABLE",
      ...(details ? { details } : {}),
    },
    { status: 503 }
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!isDbConfigured()) {
    return dbUnavailableResponse();
  }

  try {
    await initDb();
    const res = await query("SELECT data FROM company_info WHERE id = 'primary' LIMIT 1");
    if (!res) {
      return dbUnavailableResponse("Failed to read company profile.");
    }
    if (res.rows.length > 0) {
      return NextResponse.json(res.rows[0].data);
    }
    return NextResponse.json(
      { error: "Company profile record not found in database.", code: "NOT_FOUND" },
      { status: 404 }
    );
  } catch (err: any) {
    console.error("PostgreSQL company read failed:", err);
    return dbUnavailableResponse(err.message);
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "company.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return dbUnavailableResponse();
    }

    const body = await req.json();

    await initDb();
    const res = await query(
      `INSERT INTO company_info (id, name, gstin, pan, data)
       VALUES ('primary', $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         gstin = EXCLUDED.gstin,
         pan = EXCLUDED.pan,
         data = EXCLUDED.data,
         updated_at = CURRENT_TIMESTAMP
       RETURNING id`,
      [body.name, body.gstin, body.pan, JSON.stringify(body)]
    );

    if (!res) {
      return dbUnavailableResponse("Failed to update company profile in database.");
    }

    await logAudit(auth.user.userId, "COMPANY_PROFILE_UPDATED", { branch: body.branch || "" }, { actorName: auth.user.name, module: "company", outcome: "SUCCESS" });
    return NextResponse.json({ success: true, company: body });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
