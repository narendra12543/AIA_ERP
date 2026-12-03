import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Client } from "../../../lib/types";
import { query, initDb, isProduction } from "../../../lib/db";
import { authenticateRequest } from "../../../lib/auth";
import { ConcurrencyConflictError, withTransaction } from "../../../lib/db-integrity";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const dataFilePath = path.join(process.cwd(), "data", "clients.json");

function getStoredClients(): Client[] {
  try {
    if (fs.existsSync(dataFilePath)) {
      const raw = fs.readFileSync(dataFilePath, "utf-8");
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error("Error reading clients.json:", err);
  }
  return [];
}

function saveStoredClients(clients: Client[]): void {
  try {
    const dir = path.dirname(dataFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(dataFilePath, JSON.stringify(clients, null, 2), "utf-8");
  } catch (err) {
    console.error("Error saving clients.json:", err);
  }
}

// GET /api/clients
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "clients.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim().toLowerCase();

  // Production requirement: PostgreSQL is mandatory, no fallback to local JSON
  if (isProduction) {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json(
        { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required in production.", code: "DATABASE_UNAVAILABLE" },
        { status: 503 }
      );
    }

    try {
      await initDb();
      const res = await query("SELECT * FROM clients ORDER BY name ASC");
      if (!res) {
        return NextResponse.json(
          { error: "DATABASE_UNAVAILABLE: Failed to read clients from persistent database.", code: "QUERY_FAILED" },
          { status: 503 }
        );
      }

      let clients: Client[] = res.rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        header: r.header || "",
        contact: r.contact || "",
        email: r.email || "",
        gstin: r.gstin || "",
        address: r.address || "",
        place_of_supply: r.place_of_supply || "27-Maharashtra",
        updated_at: r.updated_at,
        ...(r.data || {}),
      }));

      if (q) {
        clients = clients.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.contact && c.contact.toLowerCase().includes(q)) ||
            (c.email && c.email.toLowerCase().includes(q)) ||
            (c.address && c.address.toLowerCase().includes(q))
        );
      }
      return NextResponse.json(clients);
    } catch (dbErr: any) {
      console.error("PostgreSQL client fetch failed in production:", dbErr.message);
      return NextResponse.json(
        { error: "DATABASE_UNAVAILABLE: Persistent database connection error.", details: dbErr.message },
        { status: 503 }
      );
    }
  }

  // Development Mode: Try PostgreSQL first if configured, else safe local JSON fallback
  if (process.env.DATABASE_URL) {
    try {
      await initDb();
      const res = await query("SELECT * FROM clients ORDER BY name ASC");
      if (res && res.rows.length > 0) {
        let clients: Client[] = res.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          header: r.header || "",
          contact: r.contact || "",
          email: r.email || "",
          gstin: r.gstin || "",
          address: r.address || "",
          place_of_supply: r.place_of_supply || "27-Maharashtra",
          updated_at: r.updated_at,
          ...(r.data || {}),
          version: Number(r.version ?? r.data?.version ?? 1),
        }));

        if (q) {
          clients = clients.filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              (c.contact && c.contact.toLowerCase().includes(q)) ||
              (c.email && c.email.toLowerCase().includes(q)) ||
              (c.address && c.address.toLowerCase().includes(q))
          );
        }
        return NextResponse.json(clients);
      }
    } catch (dbErr) {
      console.warn("Dev mode PostgreSQL client read failed, falling back to JSON:", dbErr);
    }
  }

  // Fallback: Local JSON database (Development only)
  let clients = getStoredClients();
  if (q) {
    clients = clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.contact && c.contact.toLowerCase().includes(q)) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.address && c.address.toLowerCase().includes(q))
    );
  }
  return NextResponse.json(clients);
}

// POST /api/clients
export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "clients.add" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const name = (body.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "Client company name is required" }, { status: 400 });
    }

    const clientData: Client = {
      id: body.id || `cli_${name.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
      name: name,
      header: body.header || `To, ${name}${body.address ? `, ${body.address}` : ""}`,
      contact: body.contact || "",
      email: body.email || "",
      gstin: body.gstin || "",
      address: body.address || "",
      place_of_supply: body.place_of_supply || "27-Maharashtra",
      updated_at: new Date().toISOString(),
    };

    // Persistent PostgreSQL transactional upsert with optimistic concurrency
    if (isProduction || process.env.DATABASE_URL) {
      if (!process.env.DATABASE_URL) {
        return NextResponse.json(
          { error: "DATABASE_UNAVAILABLE: DATABASE_URL is required in production.", code: "DATABASE_UNAVAILABLE" },
          { status: 503 }
        );
      }

      await initDb();
      const expectedVersion =
        body.expected_version !== undefined
          ? Number(body.expected_version)
          : body.version !== undefined
          ? Number(body.version)
          : undefined;

      const savedClient = await withTransaction(async (client) => {
        const existingRes = await client.query(
          `SELECT id, COALESCE(version, 1) AS version, data
           FROM clients
           WHERE id = $1 OR LOWER(name) = LOWER($2)
           LIMIT 1
           FOR UPDATE`,
          [clientData.id, clientData.name]
        );

        if (existingRes.rows.length > 0) {
          const row = existingRes.rows[0];
          const currentVer = Number(row.version || 1);
          if (expectedVersion !== undefined && Number.isFinite(expectedVersion) && currentVer !== expectedVersion) {
            throw new ConcurrencyConflictError(
              `Client "${clientData.name}" was modified by another user (v${currentVer}).`,
              currentVer,
              { ...(row.data || {}), version: currentVer }
            );
          }
          const nextVer = currentVer + 1;
          const nextClient = { ...clientData, id: row.id, version: nextVer };
          await client.query(
            `UPDATE clients
             SET name = $1, header = $2, contact = $3, email = $4, gstin = $5, address = $6, place_of_supply = $7, data = $8, version = $9, updated_at = CURRENT_TIMESTAMP
             WHERE id = $10`,
            [
              nextClient.name,
              nextClient.header,
              nextClient.contact,
              nextClient.email,
              nextClient.gstin,
              nextClient.address,
              nextClient.place_of_supply,
              JSON.stringify(nextClient),
              nextVer,
              row.id,
            ]
          );
          return nextClient;
        } else {
          const nextClient = { ...clientData, version: 1 };
          await client.query(
            `INSERT INTO clients (id, name, header, contact, email, gstin, address, place_of_supply, data, version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)`,
            [
              nextClient.id,
              nextClient.name,
              nextClient.header,
              nextClient.contact,
              nextClient.email,
              nextClient.gstin,
              nextClient.address,
              nextClient.place_of_supply,
              JSON.stringify(nextClient),
            ]
          );
          return nextClient;
        }
      });

      return NextResponse.json({ success: true, client: savedClient });
    }

    // Development Mode
    const clients = getStoredClients();
    const existingIdx = clients.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());

    if (existingIdx >= 0) {
      clients[existingIdx] = { ...clients[existingIdx], ...clientData, id: clients[existingIdx].id };
    } else {
      clients.push(clientData);
    }

    clients.sort((a, b) => a.name.localeCompare(b.name));
    saveStoredClients(clients);

    if (process.env.DATABASE_URL) {
      try {
        await initDb();
        await query(
          `INSERT INTO clients (id, name, header, contact, email, gstin, address, place_of_supply, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (name) DO UPDATE SET
             header = EXCLUDED.header,
             contact = EXCLUDED.contact,
             email = EXCLUDED.email,
             gstin = EXCLUDED.gstin,
             address = EXCLUDED.address,
             place_of_supply = EXCLUDED.place_of_supply,
             data = EXCLUDED.data,
             updated_at = CURRENT_TIMESTAMP`,
          [
            clientData.id,
            clientData.name,
            clientData.header,
            clientData.contact,
            clientData.email,
            clientData.gstin,
            clientData.address,
            clientData.place_of_supply,
            JSON.stringify(clientData),
          ]
        );
      } catch (dbErr) {
        console.warn("Dev mode PostgreSQL client save failed, stored in JSON:", dbErr);
      }
    }

    return NextResponse.json({ success: true, client: clientData });
  } catch (err: any) {
    if (err instanceof ConcurrencyConflictError) {
      return NextResponse.json(
        { error: err.message, code: "CONCURRENCY_CONFLICT", serverVersion: err.serverVersion, serverRecord: err.serverRecord },
        { status: 409 }
      );
    }
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
