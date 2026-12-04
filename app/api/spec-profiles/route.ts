import { NextRequest, NextResponse } from "next/server";
import { SpecProfile } from "../../../lib/types";
import { query, initDb, isDbConfigured } from "../../../lib/db";
import { authenticateRequest } from "../../../lib/auth";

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
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  if (!isDbConfigured()) {
    return dbUnavailableResponse();
  }

  try {
    await initDb();
    const res = await query("SELECT data FROM spec_profiles ORDER BY name ASC");
    if (!res) {
      return dbUnavailableResponse("Failed to read specification profiles.");
    }
    return NextResponse.json(res.rows.map((r: any) => r.data));
  } catch (err: any) {
    console.error("PostgreSQL spec_profiles read failed:", err);
    return dbUnavailableResponse(err.message);
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return dbUnavailableResponse();
    }

    const body = await req.json();
    await initDb();

    if (body.action === "create_profile") {
      const { name, product, specs } = body;
      const newProfile: SpecProfile = {
        name,
        product: product || name,
        specs: specs || {},
      };
      const id = name.toLowerCase().replace(/[^a-z0-9]/g, "_");

      const res = await query(
        `INSERT INTO spec_profiles (id, name, product, data)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           product = EXCLUDED.product,
           data = EXCLUDED.data,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [id, name, newProfile.product, JSON.stringify(newProfile)]
      );

      if (!res) {
        return dbUnavailableResponse("Failed to persist spec profile to database.");
      }

      return NextResponse.json({ success: true, profile: newProfile });
    }

    if (body.action === "add_spec") {
      const { profileName, specKey, specVal } = body;
      const id = profileName.toLowerCase().replace(/[^a-z0-9]/g, "_");
      const existing = await query("SELECT data FROM spec_profiles WHERE id = $1 LIMIT 1", [id]);
      if (!existing) {
        return dbUnavailableResponse("Failed to read specification profile from database.");
      }
      if (existing.rows.length === 0) {
        return NextResponse.json({ success: false, error: "Profile not found in database" }, { status: 404 });
      }
      const profile = existing.rows[0].data;
      if (!profile.specs) profile.specs = {};
      profile.specs[specKey] = specVal;

      const upd = await query(
        `UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [JSON.stringify(profile), id]
      );
      if (!upd) {
        return dbUnavailableResponse("Failed to update specification profile in database.");
      }

      return NextResponse.json({ success: true, profile });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return dbUnavailableResponse();
    }

    const body = await req.json();
    const { profileName, oldKey, newKey, newVal } = body;
    const id = profileName.toLowerCase().replace(/[^a-z0-9]/g, "_");

    await initDb();
    const existing = await query("SELECT data FROM spec_profiles WHERE id = $1 LIMIT 1", [id]);
    if (!existing) {
      return dbUnavailableResponse("Failed to read specification profile from database.");
    }
    if (existing.rows.length === 0) {
      return NextResponse.json({ success: false, error: "Profile not found in database" }, { status: 404 });
    }
    const profile = existing.rows[0].data;
    if (!profile.specs) profile.specs = {};

    if (oldKey !== newKey) {
      delete profile.specs[oldKey];
    }
    profile.specs[newKey] = newVal;

    const upd = await query(
      `UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [JSON.stringify(profile), id]
    );
    if (!upd) {
      return dbUnavailableResponse("Failed to update specification profile in database.");
    }

    return NextResponse.json({ success: true, profile });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    if (!isDbConfigured()) {
      return dbUnavailableResponse();
    }

    const { searchParams } = new URL(req.url);
    const profileName = searchParams.get("profileName");
    const specKey = searchParams.get("specKey");

    if (!profileName) {
      return NextResponse.json({ success: false, error: "Missing profileName" }, { status: 400 });
    }

    const id = profileName.toLowerCase().replace(/[^a-z0-9]/g, "_");

    await initDb();
    if (specKey) {
      const existing = await query("SELECT data FROM spec_profiles WHERE id = $1 LIMIT 1", [id]);
      if (!existing) {
        return dbUnavailableResponse("Failed to read specification profile from database.");
      }
      if (existing.rows.length > 0) {
        const profile = existing.rows[0].data;
        if (profile.specs) {
          delete profile.specs[specKey];
          const upd = await query("UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2", [JSON.stringify(profile), id]);
          if (!upd) {
            return dbUnavailableResponse("Failed to update specification profile in database.");
          }
        }
      }
    } else {
      const del = await query("DELETE FROM spec_profiles WHERE id = $1", [id]);
      if (!del) {
        return dbUnavailableResponse("Failed to delete specification profile from database.");
      }
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
