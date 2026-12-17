import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { query } from "@/lib/db";
import { checkOriginCsrf, logAudit } from "@/lib/auth";
import { requireALeadsAuth } from "@/lib/aleads/server";
import { ingestDiscoveredCandidates } from "@/lib/aleads/ingestion";
import type { ALeadsBrand, DiscoveredBusinessCandidate, ExtractedContactCandidate } from "@/lib/aleads/types";
import { normalizeEmailLower, normalizePhoneE164 } from "@/lib/google-contacts";

export const dynamic = "force-dynamic";
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  return rows;
}

function stripFormulaPrefix(v: string): string {
  const s = v.trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1).trim() : s;
}

function hasDangerousFormula(v: string): boolean {
  return /^[=+\-@\t\r]/.test(v.trim());
}

async function parseUploadedSpreadsheet(file: File): Promise<{ headers: string[]; dataRows: Array<Record<string, string>>; formulaFlags: number }> {
  const name = file.name.toLowerCase();
  const buf = Buffer.from(await file.arrayBuffer());
  let rawRows: string[][] = [];

  if (name.endsWith(".csv")) {
    rawRows = parseCsvRows(buf.toString("utf8").replace(/^\uFEFF/, ""));
  } else if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const sheet = wb.worksheets[0];
    if (!sheet) throw new Error("Workbook has no worksheets.");
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colIdx) => {
        const raw =
          cell.value && typeof cell.value === "object" && "text" in (cell.value as any)
            ? String((cell.value as any).text || "")
            : cell.value && typeof cell.value === "object" && "result" in (cell.value as any)
            ? String((cell.value as any).result || "")
            : String(cell.value ?? "");
        vals[colIdx - 1] = raw;
      });
      rawRows.push(vals.map((v) => v ?? ""));
    });
  } else {
    throw new Error("Unsupported file format. Upload .xlsx or .csv only.");
  }

  if (rawRows.length < 2) throw new Error("Spreadsheet must contain a header row and at least one data row.");
  const headers = rawRows[0].map((h, i) => stripFormulaPrefix(String(h || `Col_${i + 1}`)));
  let formulaFlags = 0;
  const dataRows: Array<Record<string, string>> = [];
  for (const r of rawRows.slice(1, 2001)) {
    const obj: Record<string, string> = {};
    let nonEmpty = false;
    headers.forEach((h, i) => {
      const raw = String(r[i] ?? "");
      if (hasDangerousFormula(raw)) formulaFlags++;
      const clean = stripFormulaPrefix(raw);
      if (clean) nonEmpty = true;
      obj[h] = clean;
    });
    if (nonEmpty) dataRows.push(obj);
  }
  return { headers, dataRows, formulaFlags };
}

export async function GET(req: NextRequest) {
  const gate = await requireALeadsAuth(req, { permission: "aleads.import" });
  if ("errorRes" in gate) return gate.errorRes;
  const { authorizedBrands } = gate;
  const res = await query(
    `SELECT * FROM aleads_import_batches WHERE brand = ANY($1::text[]) ORDER BY created_at DESC LIMIT 20`,
    [authorizedBrands]
  );
  return NextResponse.json({ batches: res?.rows || [] });
}

export async function POST(req: NextRequest) {
  if (!checkOriginCsrf(req)) return NextResponse.json({ error: "Invalid origin (CSRF)." }, { status: 403 });
  const gate = await requireALeadsAuth(req, { permission: "aleads.import" });
  if ("errorRes" in gate) return gate.errorRes;
  const { user, authorizedBrands } = gate;

  try {
    const ct = req.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      const body = await req.json();
      if (body.action === "rollback" && body.batchId) {
        const bRes = await query(`SELECT * FROM aleads_import_batches WHERE id = $1 LIMIT 1`, [body.batchId]);
        const batch = bRes?.rows?.[0];
        if (!batch) return NextResponse.json({ error: "Import batch not found." }, { status: 404 });
        if (!authorizedBrands.includes(batch.brand as ALeadsBrand)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
        if (batch.status === "Rolled Back") return NextResponse.json({ error: "Already rolled back." }, { status: 400 });
        const leadIds: string[] = Array.isArray(batch.imported_lead_ids) ? batch.imported_lead_ids : [];
        if (leadIds.length > 0) {
          // Delete only unmodified 'New' leads belonging cleanly to that import batch
          await query(
            `DELETE FROM aleads_leads WHERE id = ANY($1::text[]) AND brand = $2 AND lead_stage = 'New' AND COALESCE(notes,'') = ''`,
            [leadIds, batch.brand]
          );
        }
        await query(`UPDATE aleads_import_batches SET status = 'Rolled Back', rolled_back_at = NOW() WHERE id = $1`, [batch.id]);
        return NextResponse.json({ success: true });
      }
      return NextResponse.json({ error: "Unsupported JSON action." }, { status: 400 });
    }

    const form = await req.formData();
    const action = String(form.get("action") || "preview");
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Upload a valid .xlsx or .csv file." }, { status: 400 });
    }
    if (file.size > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: "File exceeds maximum allowed size of 5 MB." }, { status: 400 });
    }

    const parsed = await parseUploadedSpreadsheet(file);
    if (action === "preview") {
      return NextResponse.json({
        fileName: file.name,
        headers: parsed.headers,
        rowCount: parsed.dataRows.length,
        formulaFlagsNeutralized: parsed.formulaFlags,
        previewRows: parsed.dataRows.slice(0, 10),
      });
    }

    if (action === "confirm") {
      const brand = String(form.get("brand") || "").toUpperCase() as ALeadsBrand;
      if (!authorizedBrands.includes(brand)) {
        return NextResponse.json({ error: `Forbidden: Cross-brand import for ${brand} denied.` }, { status: 403 });
      }
      const sourceName = String(form.get("sourceName") || "").trim();
      const authConfirmed = String(form.get("authorizationConfirmed") || "") === "true";
      if (!sourceName || !authConfirmed) {
        return NextResponse.json(
          { error: "Source attribution name and dataset authorization confirmation are required." },
          { status: 400 }
        );
      }

      const mapJson = JSON.parse(String(form.get("columnMap") || "{}"));
      const candidates: DiscoveredBusinessCandidate[] = [];
      for (let i = 0; i < parsed.dataRows.length; i++) {
        const row = parsed.dataRows[i];
        const compName = String(row[mapJson.companyName] || "").trim();
        if (!compName) continue;
        const contacts: ExtractedContactCandidate[] = [];
        const rawPhone = mapJson.phone ? String(row[mapJson.phone] || "").trim() : "";
        const phoneE164 = rawPhone ? normalizePhoneE164(rawPhone) : "";
        if (phoneE164) {
          contacts.push({
            contactType: "phone",
            department: "General Office",
            contactPerson: mapJson.contactPerson ? String(row[mapJson.contactPerson] || "").trim() : "",
            contactValue: phoneE164,
            normalizedValue: phoneE164,
            verificationStatus: "Listed by Source",
            sourceName: `Import: ${sourceName}`,
            whatsappCapable: null,
          });
        }
        const rawEmail = mapJson.email ? normalizeEmailLower(row[mapJson.email]) : "";
        if (rawEmail) {
          contacts.push({
            contactType: "email",
            department: "General Office",
            contactPerson: mapJson.contactPerson ? String(row[mapJson.contactPerson] || "").trim() : "",
            contactValue: rawEmail,
            normalizedValue: rawEmail,
            verificationStatus: "Listed by Source",
            sourceName: `Import: ${sourceName}`,
          });
        }

        candidates.push({
          providerKey: "authorized_import",
          externalId: `imp_${i}_${file.name.replace(/[^a-z0-9]/gi, "").slice(0, 12)}`,
          companyName: compName,
          branchName: mapJson.branchName ? String(row[mapJson.branchName] || "").trim() : undefined,
          industry: mapJson.industry ? String(row[mapJson.industry] || "").trim() : "",
          officialWebsite: mapJson.website ? String(row[mapJson.website] || "").trim() : "",
          fullAddress: mapJson.address ? String(row[mapJson.address] || "").trim() : "",
          industrialArea: mapJson.industrialArea ? String(row[mapJson.industrialArea] || "").trim() : "",
          city: mapJson.city ? String(row[mapJson.city] || "").trim() : "",
          state: mapJson.state ? String(row[mapJson.state] || "").trim() : "",
          pincode: mapJson.pincode ? String(row[mapJson.pincode] || "").trim() : "",
          licenseNote: `Authorized dataset import (${sourceName}) confirmed by ${user.email}`,
          canPersist: true,
          canExport: true,
          contacts,
        });
      }

      const ing = await ingestDiscoveredCandidates(candidates, {
        brandScope: brand,
        actorEmail: user.email,
        actorUserId: user.userId,
        sourceTag: `import:${sourceName}`,
      });

      const batchId = `aimp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
      await query(
        `INSERT INTO aleads_import_batches (
           id, brand, source_name, authorization_confirmed, file_name, row_count, imported_count, duplicate_count, imported_lead_ids, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
        [
          batchId,
          brand,
          sourceName,
          true,
          file.name,
          parsed.dataRows.length,
          ing.stats.newLeads,
          ing.stats.duplicateCandidates,
          JSON.stringify(ing.leadIds),
          user.email,
        ]
      );

      await logAudit(
        user.userId,
        "ALEADS_IMPORT_CONFIRMED",
        { batchId, brand, sourceName, fileName: file.name, newLeads: ing.stats.newLeads },
        { actorName: user.name, module: "aleads", recordRef: batchId, outcome: "SUCCESS" }
      );

      return NextResponse.json({
        batchId,
        rowCount: parsed.dataRows.length,
        ...ing.stats,
      });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Import processing failed." }, { status: 400 });
  }
}
