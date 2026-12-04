import { NextResponse } from "next/server";
import { getDbPool, isDbConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isDbConfigured()) {
    return NextResponse.json(
      { ok: false, db: "not_configured", code: "DATABASE_UNAVAILABLE", timestamp: new Date().toISOString() },
      { status: 503 }
    );
  }

  try {
    const pool = getDbPool();
    if (!pool) {
      return NextResponse.json(
        { ok: false, db: "unavailable", timestamp: new Date().toISOString() },
        { status: 503 }
      );
    }
    await pool.query("SELECT 1");
    return NextResponse.json(
      { ok: true, db: "connected", timestamp: new Date().toISOString() },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { ok: false, db: "error", timestamp: new Date().toISOString() },
      { status: 503 }
    );
  }
}
