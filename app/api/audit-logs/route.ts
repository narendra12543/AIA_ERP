import { NextRequest, NextResponse } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, computeAuditRowHash } from "@/lib/auth";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "audit_logs.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    await initDb();
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim().toLowerCase();
    const action = (searchParams.get("action") || "").trim();
    const page = Math.max(1, Number(searchParams.get("page") || 1));
    const limit = Math.min(100, Math.max(10, Number(searchParams.get("limit") || 25)));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (action) {
      conditions.push(`action = $${idx++}`);
      params.push(action);
    }
    if (q) {
      conditions.push(
        `(LOWER(COALESCE(actor_name, '')) LIKE $${idx} OR LOWER(COALESCE(action, '')) LIKE $${idx} OR LOWER(COALESCE(record_ref, '')) LIKE $${idx} OR LOWER(COALESCE(user_id, '')) LIKE $${idx})`
      );
      params.push(`%${q}%`);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRes = await query(`SELECT COUNT(*) AS cnt FROM audit_logs ${whereClause}`, params);
    const total = Number(countRes?.rows[0]?.cnt || 0);

    const format = String(req.nextUrl.searchParams.get("format") || "").toLowerCase();
    const actionMode = String(req.nextUrl.searchParams.get("mode") || "").toLowerCase();

    if (actionMode === "verify_integrity") {
      if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "audit_logs.verify_integrity")) {
        return NextResponse.json({ error: "Forbidden: audit_logs.verify_integrity permission required." }, { status: 403 });
      }
      const unhashedRes = await query(`SELECT COUNT(*)::int AS cnt FROM audit_logs WHERE row_hash IS NULL`, []).catch(
        () => ({ rows: [{ cnt: 0 }] })
      );
      const unhashedRowCount = Number(unhashedRes?.rows?.[0]?.cnt || 0);
      let prevExpected: string | null = null;
      const breaks: Array<{ id: string; reason: string }> = [];
      let checkedHashedRows = 0;
      let cursorCreatedAt: string | null = null;
      let cursorId: string | null = null;
      const BATCH_SIZE = 1000;

      while (true) {
        const batchRes = await query(
          cursorCreatedAt && cursorId
            ? `SELECT id, user_id, action, module, record_ref, outcome, details, before_data, after_data, prev_hash, row_hash, created_at::text AS created_at_exact
               FROM audit_logs
               WHERE row_hash IS NOT NULL AND (created_at, id) > ($1::timestamptz, $2)
               ORDER BY created_at ASC, id ASC
               LIMIT $3`
            : `SELECT id, user_id, action, module, record_ref, outcome, details, before_data, after_data, prev_hash, row_hash, created_at::text AS created_at_exact
               FROM audit_logs
               WHERE row_hash IS NOT NULL
               ORDER BY created_at ASC, id ASC
               LIMIT $1`,
          cursorCreatedAt && cursorId ? [cursorCreatedAt, cursorId, BATCH_SIZE] : [BATCH_SIZE]
        ).catch(() => ({ rows: [] }));
        const chunk = batchRes?.rows || [];
        if (chunk.length === 0) break;
        for (const r of chunk) {
          checkedHashedRows += 1;
          if (prevExpected && r.prev_hash && r.prev_hash !== prevExpected) {
            breaks.push({ id: String(r.id), reason: "prev_hash mismatch against predecessor row_hash" });
          }
          const expectedHash = computeAuditRowHash({
            id: String(r.id),
            userId: String(r.user_id || "system"),
            action: String(r.action || ""),
            module: r.module || null,
            recordRef: r.record_ref || null,
            outcome: String(r.outcome || "SUCCESS"),
            details: r.details ?? null,
            beforeData: r.before_data ?? null,
            afterData: r.after_data ?? null,
            prevHash: r.prev_hash || null,
          });
          if (r.row_hash !== expectedHash) {
            breaks.push({ id: String(r.id), reason: "row_hash does not match SHA-256 payload digest" });
          }
          prevExpected = r.row_hash;
          cursorCreatedAt = String(r.created_at_exact || "");
          cursorId = String(r.id);
        }
        if (chunk.length < BATCH_SIZE) break;
      }
      return NextResponse.json({
        verified: breaks.length === 0,
        checkedHashedRows,
        unhashedRowCount,
        breakCount: breaks.length,
        breaks: breaks.slice(0, 20),
      });
    }

    const exportAll = format === "csv" || format === "json";
    const queryLimit = exportAll && searchParams.get("all") === "1" ? 5000 : limit;
    const queryOffset = exportAll && searchParams.get("all") === "1" ? 0 : offset;

    let rowsRes: any = null;
    try {
      rowsRes = await query(
        `SELECT id, user_id, actor_name, action, module, record_ref, outcome, request_id, details,
                before_data, after_data, changed_fields, prev_hash, row_hash, created_at
         FROM audit_logs
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, queryLimit, queryOffset]
      );
    } catch {
      rowsRes = await query(
        `SELECT id, user_id, actor_name, action, module, record_ref, outcome, request_id, details, created_at
         FROM audit_logs
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT $${idx - 2} OFFSET $${idx - 1}`,
        [...params, queryLimit, queryOffset]
      );
    }

    if (format === "csv" || format === "json") {
      if (!isCanonicalAdminSubject(auth.user) && !hasPermission(auth.user, "audit_logs.export")) {
        return NextResponse.json({ error: "Forbidden: audit_logs.export permission required." }, { status: 403 });
      }
      const exportRows = rowsRes?.rows || [];
      if (format === "json") {
        return new NextResponse(JSON.stringify({ total, exportedAt: new Date().toISOString(), logs: exportRows }, null, 2), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="aven360_audit_logs.json"`,
            "Cache-Control": "no-store",
          },
        });
      }
      const escCsv = (v: unknown) => {
        const s = String(v ?? "");
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const csvLines = [
        ["ID", "Timestamp", "Actor", "Action", "Module", "Record Ref", "Outcome", "Changed Fields", "Row Hash"].map(escCsv).join(","),
        ...exportRows.map((r: any) =>
          [
            r.id,
            r.created_at,
            r.actor_name || r.user_id || "System",
            r.action,
            r.module || "",
            r.record_ref || "",
            r.outcome || "SUCCESS",
            Array.isArray(r.changed_fields) ? r.changed_fields.join("; ") : "",
            r.row_hash || "",
          ]
            .map(escCsv)
            .join(",")
        ),
      ];
      return new NextResponse("\uFEFF" + csvLines.join("\r\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="aven360_audit_logs.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({
      logs: rowsRes?.rows || [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err: any) {
    console.error("Audit logs fetch error:", err?.message || err);
    return NextResponse.json({ error: "Failed to retrieve audit logs" }, { status: 500 });
  }
}
