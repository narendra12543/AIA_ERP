import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import fs from "fs";
import path from "path";
import { initialSpecProfiles } from "../../../lib/sample-data";
import { SpecProfile } from "../../../lib/types";
import { getDbPool, initDb, isProduction, query } from "../../../lib/db";
import { authenticateRequest, logAudit } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const dataFilePath = path.join(process.cwd(), "data", "spec_profiles.json");

function normalizeProfileName(val: string): string {
  return String(val || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeSpecKey(val: string): string {
  return String(val || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/:+$/, "")
    .trim()
    .toLowerCase();
}

function generateStableProfileId(name: string): string {
  const slug =
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "profile";
  return `sp_${slug}_${crypto.randomBytes(4).toString("hex")}`;
}

function mapDbRowToProfile(row: any): SpecProfile {
  const data = row?.data && typeof row.data === "object" ? row.data : {};
  return {
    ...data,
    id: row.id,
    name: row.name || data.name,
    product: row.product || data.product || row.name || data.name,
    specs: data.specs && typeof data.specs === "object" ? data.specs : {},
  };
}

async function withDbTransaction<T>(fn: (client: any) => Promise<T>): Promise<T> {
  const pool = getDbPool();
  if (!pool) {
    throw new Error("DATABASE_UNAVAILABLE");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function fetchAllDbProfiles(executor: { query: (sql: string, params?: any[]) => Promise<any> }): Promise<SpecProfile[]> {
  const res = await executor.query("SELECT id, name, product, data FROM spec_profiles ORDER BY name ASC");
  return (res?.rows || []).map(mapDbRowToProfile);
}

async function findTargetDbProfile(
  client: any,
  profileId?: string | null,
  profileName?: string | null
): Promise<{ id: string; name: string; product: string; data: SpecProfile } | null> {
  if (profileId) {
    const byId = await client.query(
      "SELECT id, name, product, data FROM spec_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [String(profileId)]
    );
    if (byId.rows.length > 0) return byId.rows[0];
  }
  if (profileName) {
    const byExact = await client.query(
      "SELECT id, name, product, data FROM spec_profiles WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1 FOR UPDATE",
      [String(profileName)]
    );
    if (byExact.rows.length > 0) return byExact.rows[0];

    const legacySlug = String(profileName).toLowerCase().replace(/[^a-z0-9]/g, "_");
    const bySlug = await client.query(
      "SELECT id, name, product, data FROM spec_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [legacySlug]
    );
    if (bySlug.rows.length > 0) return bySlug.rows[0];
  }
  return null;
}

function getStoredProfiles(): SpecProfile[] {
  try {
    if (fs.existsSync(dataFilePath)) {
      const raw = fs.readFileSync(dataFilePath, "utf-8");
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error("Error reading spec_profiles.json:", err);
  }
  return initialSpecProfiles;
}

function saveStoredProfiles(profiles: SpecProfile[]): void {
  try {
    const dir = path.dirname(dataFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(dataFilePath, JSON.stringify(profiles, null, 2), "utf-8");
  } catch (err) {
    console.error("Error saving spec_profiles.json:", err);
  }
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  if (isProduction) {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json(
        { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required in production.", code: "DATABASE_UNAVAILABLE" },
        { status: 503 }
      );
    }

    try {
      await initDb();
      const res = await query("SELECT id, name, product, data FROM spec_profiles ORDER BY name ASC");
      return NextResponse.json((res?.rows || []).map(mapDbRowToProfile));
    } catch (err: any) {
      console.error("PostgreSQL spec_profiles read failed in production:", err);
      return NextResponse.json(
        { error: "DATABASE_UNAVAILABLE: Failed to read specification profiles.", details: err.message },
        { status: 503 }
      );
    }
  }

  if (process.env.DATABASE_URL) {
    try {
      await initDb();
      const res = await query("SELECT id, name, product, data FROM spec_profiles ORDER BY name ASC");
      if (res) {
        return NextResponse.json(res.rows.map(mapDbRowToProfile));
      }
    } catch (err) {
      console.warn("Dev mode PostgreSQL spec_profiles read failed:", err);
    }
  }

  return NextResponse.json(getStoredProfiles());
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "spec_profiles.manage" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    if (Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: "Bulk array replacement is disabled. Use record-level operations." },
        { status: 400 }
      );
    }

    const useDb = isProduction || Boolean(process.env.DATABASE_URL);
    if (useDb) {
      if (!process.env.DATABASE_URL) {
        return NextResponse.json(
          { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required.", code: "DATABASE_UNAVAILABLE" },
          { status: 503 }
        );
      }
      await initDb();

      if (body.action === "create_profile") {
        const cleanName = String(body.name || "").trim();
        const cleanProduct = String(body.product || cleanName).trim() || cleanName;
        if (!cleanName) {
          return NextResponse.json({ success: false, error: "Profile name is required." }, { status: 400 });
        }

        const out = await withDbTransaction(async (client) => {
          const allExisting = await fetchAllDbProfiles(client);
          const normNew = normalizeProfileName(cleanName);
          if (allExisting.some((p) => normalizeProfileName(p.name || "") === normNew)) {
            return { conflict: `A specification profile named "${cleanName}" already exists.` as const };
          }

          const id = generateStableProfileId(cleanName);
          const newProfile: SpecProfile = {
            id,
            name: cleanName,
            product: cleanProduct,
            specs: body.specs && typeof body.specs === "object" ? body.specs : {},
          };

          await client.query(
            `INSERT INTO spec_profiles (id, name, product, data)
             VALUES ($1, $2, $3, $4)`,
            [id, cleanName, cleanProduct, JSON.stringify(newProfile)]
          );

          const profiles = await fetchAllDbProfiles(client);
          return { conflict: null, profile: newProfile, profiles };
        });

        if (out.conflict) {
          return NextResponse.json({ success: false, error: out.conflict, code: "DUPLICATE_PROFILE" }, { status: 409 });
        }

        await logAudit("SPEC_PROFILE_CREATED", auth.user.email, `Created spec profile "${cleanName}"`, {
          actorName: auth.user.name,
          module: "spec_profiles",
          recordRef: out.profile!.id,
          outcome: "success",
        });

        return NextResponse.json({ success: true, profile: out.profile, profiles: out.profiles });
      }

      if (body.action === "add_spec") {
        const profileId = body.profileId ? String(body.profileId) : null;
        const profileName = body.profileName ? String(body.profileName) : null;
        const cleanKey = String(body.specKey || "").trim();
        const cleanVal = String(body.specVal ?? "").trim();

        if (!cleanKey || (!profileId && !profileName)) {
          return NextResponse.json({ success: false, error: "Missing profile identifier or specification key." }, { status: 400 });
        }

        const out = await withDbTransaction(async (client) => {
          const row = await findTargetDbProfile(client, profileId, profileName);
          if (!row) {
            return { notFound: true as const };
          }
          const profile = mapDbRowToProfile(row);
          const specs = { ...(profile.specs || {}) };
          const normTarget = normalizeSpecKey(cleanKey);

          const dupKey = Object.keys(specs).find((k) => normalizeSpecKey(k) === normTarget);
          if (dupKey) {
            return {
              duplicate: `Specification "${cleanKey}" conflicts with existing parameter "${dupKey}" in this profile.` as const,
            };
          }

          specs[cleanKey] = cleanVal;
          const updatedData: SpecProfile = { ...profile, specs };

          await client.query(
            `UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [JSON.stringify(updatedData), row.id]
          );

          const profiles = await fetchAllDbProfiles(client);
          return { notFound: false, duplicate: null, profile: updatedData, profiles };
        });

        if ("notFound" in out && out.notFound) {
          return NextResponse.json({ success: false, error: "Profile not found in database." }, { status: 404 });
        }
        if ("duplicate" in out && out.duplicate) {
          return NextResponse.json({ success: false, error: out.duplicate, code: "DUPLICATE_SPEC" }, { status: 409 });
        }

        await logAudit("SPEC_KEY_ADDED", auth.user.email, `Added spec "${cleanKey}" to profile "${out.profile!.name}"`, {
          actorName: auth.user.name,
          module: "spec_profiles",
          recordRef: out.profile!.id,
          outcome: "success",
        });

        return NextResponse.json({ success: true, profile: out.profile, profiles: out.profiles });
      }

      return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
    }

    // Local JSON fallback (only when DATABASE_URL is not configured in dev)
    const profiles = getStoredProfiles();
    if (body.action === "add_spec") {
      const { profileName, specKey, specVal } = body;
      const cleanKey = String(specKey || "").trim();
      const profile = profiles.find((p) => p.name === profileName);
      if (!profile) {
        return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
      }
      if (!profile.specs) profile.specs = {};
      const dupKey = Object.keys(profile.specs).find((k) => normalizeSpecKey(k) === normalizeSpecKey(cleanKey));
      if (dupKey) {
        return NextResponse.json(
          { success: false, error: `Specification "${cleanKey}" conflicts with "${dupKey}".` },
          { status: 409 }
        );
      }
      profile.specs[cleanKey] = String(specVal ?? "").trim();
      saveStoredProfiles(profiles);
      return NextResponse.json({ success: true, profile, profiles });
    }

    if (body.action === "create_profile") {
      const cleanName = String(body.name || "").trim();
      if (!cleanName) {
        return NextResponse.json({ success: false, error: "Profile name is required." }, { status: 400 });
      }
      if (profiles.some((p) => normalizeProfileName(p.name || "") === normalizeProfileName(cleanName))) {
        return NextResponse.json({ success: false, error: `Profile "${cleanName}" already exists.` }, { status: 409 });
      }
      const newProfile: SpecProfile = {
        id: generateStableProfileId(cleanName),
        name: cleanName,
        product: String(body.product || cleanName).trim() || cleanName,
        specs: body.specs || {},
      };
      profiles.push(newProfile);
      saveStoredProfiles(profiles);
      return NextResponse.json({ success: true, profile: newProfile, profiles });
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
    const body = await req.json();
    const useDb = isProduction || Boolean(process.env.DATABASE_URL);

    if (useDb) {
      if (!process.env.DATABASE_URL) {
        return NextResponse.json(
          { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required.", code: "DATABASE_UNAVAILABLE" },
          { status: 503 }
        );
      }
      await initDb();

      if (body.action === "edit_profile") {
        const profileId = body.profileId ? String(body.profileId) : null;
        const oldName = body.oldName ? String(body.oldName) : null;
        const newName = String(body.newName || "").trim();
        const newProduct = String(body.newProduct || newName).trim() || newName;

        if (!newName || (!profileId && !oldName)) {
          return NextResponse.json({ success: false, error: "Missing profile identifier or new name." }, { status: 400 });
        }

        const out = await withDbTransaction(async (client) => {
          const row = await findTargetDbProfile(client, profileId, oldName);
          if (!row) return { notFound: true as const };

          const all = await fetchAllDbProfiles(client);
          const normNew = normalizeProfileName(newName);
          if (all.some((p) => p.id !== row.id && normalizeProfileName(p.name || "") === normNew)) {
            return { conflict: `Another specification profile named "${newName}" already exists.` as const };
          }

          const profile = mapDbRowToProfile(row);
          const specs = { ...(profile.specs || {}) };
          if ("Profile Name" in specs) specs["Profile Name"] = newName;
          if ("Product Type" in specs) specs["Product Type"] = newProduct;

          const updatedData: SpecProfile = {
            ...profile,
            id: row.id,
            name: newName,
            product: newProduct,
            specs,
          };

          await client.query(
            `UPDATE spec_profiles SET name = $1, product = $2, data = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
            [newName, newProduct, JSON.stringify(updatedData), row.id]
          );

          const profiles = await fetchAllDbProfiles(client);
          return { notFound: false, conflict: null, profile: updatedData, profiles };
        });

        if ("notFound" in out && out.notFound) {
          return NextResponse.json({ success: false, error: "Profile not found in database." }, { status: 404 });
        }
        if ("conflict" in out && out.conflict) {
          return NextResponse.json({ success: false, error: out.conflict, code: "DUPLICATE_PROFILE" }, { status: 409 });
        }

        await logAudit("SPEC_PROFILE_UPDATED", auth.user.email, `Updated spec profile "${newName}"`, {
          actorName: auth.user.name,
          module: "spec_profiles",
          recordRef: out.profile!.id,
          outcome: "success",
        });

        return NextResponse.json({ success: true, profile: out.profile, profiles: out.profiles });
      }

      // Edit a single specification within a profile
      const profileId = body.profileId ? String(body.profileId) : null;
      const profileName = body.profileName ? String(body.profileName) : null;
      const oldKey = String(body.oldKey || "");
      const newKey = String(body.newKey || "").trim();
      const newVal = String(body.newVal ?? "").trim();

      if (!newKey || (!profileId && !profileName)) {
        return NextResponse.json({ success: false, error: "Missing profile or specification key." }, { status: 400 });
      }

      const out = await withDbTransaction(async (client) => {
        const row = await findTargetDbProfile(client, profileId, profileName);
        if (!row) return { notFound: true as const };

        const profile = mapDbRowToProfile(row);
        const specs = { ...(profile.specs || {}) };
        const normNewKey = normalizeSpecKey(newKey);

        const conflictKey = Object.keys(specs).find(
          (k) => k !== oldKey && normalizeSpecKey(k) === normNewKey
        );
        if (conflictKey) {
          return {
            duplicate: `Specification "${newKey}" conflicts with existing parameter "${conflictKey}" in this profile.` as const,
          };
        }

        if (oldKey && oldKey !== newKey) {
          delete specs[oldKey];
        }
        specs[newKey] = newVal;

        const updatedData: SpecProfile = { ...profile, specs };
        await client.query(
          `UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [JSON.stringify(updatedData), row.id]
        );

        const profiles = await fetchAllDbProfiles(client);
        return { notFound: false, duplicate: null, profile: updatedData, profiles };
      });

      if ("notFound" in out && out.notFound) {
        return NextResponse.json({ success: false, error: "Profile not found in database." }, { status: 404 });
      }
      if ("duplicate" in out && out.duplicate) {
        return NextResponse.json({ success: false, error: out.duplicate, code: "DUPLICATE_SPEC" }, { status: 409 });
      }

      await logAudit("SPEC_KEY_UPDATED", auth.user.email, `Updated spec "${newKey}" on "${out.profile!.name}"`, {
        actorName: auth.user.name,
        module: "spec_profiles",
        recordRef: out.profile!.id,
        outcome: "success",
      });

      return NextResponse.json({ success: true, profile: out.profile, profiles: out.profiles });
    }

    // Local JSON fallback
    const profiles = getStoredProfiles();
    if (body.action === "edit_profile") {
      const profile = profiles.find((p) => p.name === body.oldName);
      if (!profile) return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
      profile.name = String(body.newName || "").trim();
      profile.product = String(body.newProduct || profile.name).trim();
      saveStoredProfiles(profiles);
      return NextResponse.json({ success: true, profile, profiles });
    }

    const { profileName, oldKey, newKey, newVal } = body;
    const profile = profiles.find((p) => p.name === profileName);
    if (!profile || !profile.specs) {
      return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
    }
    if (oldKey !== newKey) delete profile.specs[oldKey];
    profile.specs[String(newKey).trim()] = String(newVal ?? "").trim();
    saveStoredProfiles(profiles);
    return NextResponse.json({ success: true, profile, profiles });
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
    const { searchParams } = new URL(req.url);
    const profileId = searchParams.get("profileId");
    const profileName = searchParams.get("profileName");
    const specKey = searchParams.get("specKey");

    if (!profileId && !profileName) {
      return NextResponse.json({ success: false, error: "Missing profileId or profileName" }, { status: 400 });
    }

    const useDb = isProduction || Boolean(process.env.DATABASE_URL);
    if (useDb) {
      if (!process.env.DATABASE_URL) {
        return NextResponse.json(
          { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required.", code: "DATABASE_UNAVAILABLE" },
          { status: 503 }
        );
      }
      await initDb();

      const out = await withDbTransaction(async (client) => {
        const row = await findTargetDbProfile(client, profileId, profileName);
        if (!row) return { notFound: true as const };

        if (specKey) {
          const profile = mapDbRowToProfile(row);
          const specs = { ...(profile.specs || {}) };
          delete specs[specKey];
          const updatedData: SpecProfile = { ...profile, specs };
          await client.query(
            `UPDATE spec_profiles SET data = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [JSON.stringify(updatedData), row.id]
          );
          const profiles = await fetchAllDbProfiles(client);
          return { notFound: false, deletedType: "spec" as const, targetName: row.name, id: row.id, profiles };
        } else {
          await client.query("DELETE FROM spec_profiles WHERE id = $1", [row.id]);
          const profiles = await fetchAllDbProfiles(client);
          return { notFound: false, deletedType: "profile" as const, targetName: row.name, id: row.id, profiles };
        }
      });

      if ("notFound" in out && out.notFound) {
        return NextResponse.json({ success: false, error: "Profile not found in database." }, { status: 404 });
      }

      await logAudit(
        out.deletedType === "profile" ? "SPEC_PROFILE_DELETED" : "SPEC_KEY_DELETED",
        auth.user.email,
        out.deletedType === "profile"
          ? `Deleted spec profile "${out.targetName}"`
          : `Deleted spec "${specKey}" from "${out.targetName}"`,
        {
          actorName: auth.user.name,
          module: "spec_profiles",
          recordRef: out.id,
          outcome: "success",
        }
      );

      return NextResponse.json({ success: true, profiles: out.profiles });
    }

    // Local JSON fallback
    let profiles = getStoredProfiles();
    const profile = profiles.find((p) => p.name === profileName);
    if (!profile) {
      return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
    }
    if (specKey) {
      if (profile.specs) delete profile.specs[specKey];
    } else {
      profiles = profiles.filter((p) => p.name !== profileName);
    }
    saveStoredProfiles(profiles);
    return NextResponse.json({ success: true, profiles });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
