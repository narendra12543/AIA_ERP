import zlib from "zlib";
import ExcelJS from "exceljs";
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { query } from "@/lib/db";
import { resolveAuthorizedWorkspace } from "@/lib/workspace";
import { readPrivateFileBuffer, deletePrivateFileBlobIfUnreferenced, type StoredPrivateFileRecord } from "@/lib/private-files";
import { canUserAccessReportModule, type ReportModuleId } from "@/lib/management-reports";
import { hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function extractDocxParagraphsSafe(zipBuf: Buffer): string[] {
  // Locate End of Central Directory (PK\x05\x06) from the tail
  let eocdOffset = -1;
  for (let i = Math.max(0, zipBuf.length - 65558); i <= zipBuf.length - 22; i++) {
    if (zipBuf[i] === 0x50 && zipBuf[i + 1] === 0x4b && zipBuf[i + 2] === 0x05 && zipBuf[i + 3] === 0x06) {
      eocdOffset = i;
    }
  }
  if (eocdOffset < 0) return [];
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;
  let docXmlBuf: Buffer | null = null;

  for (let idx = 0; idx < totalEntries && pos + 46 <= zipBuf.length; idx++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const compMethod = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const entryName = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (entryName === "word/document.xml" && localHeaderOffset + 30 <= zipBuf.length) {
      if (zipBuf.readUInt32LE(localHeaderOffset) === 0x04034b50) {
        const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
        const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        const slice = zipBuf.subarray(dataStart, dataStart + compSize);
        if (compMethod === 0) docXmlBuf = slice;
        else if (compMethod === 8) docXmlBuf = zlib.inflateRawSync(slice);
      }
      break;
    }
  }
  if (!docXmlBuf) return [];
  const xml = docXmlBuf.toString("utf8");
  const paras: string[] = [];
  const pMatches = xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
  for (const p of pMatches.slice(0, 120)) {
    const texts = Array.from(p.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
      m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    );
    const line = texts.join("").trim();
    if (line) paras.push(line);
  }
  return paras;
}

async function authorizePrivateFileRead(auth: { user: any }, file: StoredPrivateFileRecord): Promise<boolean> {
  if (file.owner_user_id === auth.user.userId) return true;

  // Restricted files never allow implicit conversation-member access without confidential permission or Admin
  if (
    String(file.data_classification || "") === "Restricted" &&
    !isCanonicalAdminSubject(auth.user) &&
    !hasPermission(auth.user, "reports.confidential")
  ) {
    return false;
  }

  const convRes = await query(
    `SELECT 1
     FROM connect_messages m
     JOIN connect_conversations c ON c.id = m.conversation_id
     LEFT JOIN connect_participants p ON p.conversation_id = c.id AND p.user_id = $1 AND p.is_active = true
     WHERE m.workspace_id = $2
       AND m.deleted_at IS NULL
       AND m.attachments @> $3::jsonb
       AND (c.conv_type = 'announcement' OR p.user_id IS NOT NULL)
     LIMIT 1`,
    [auth.user.userId, file.workspace_id, JSON.stringify([{ fileId: file.id }])]
  ).catch(() => null);
  if (convRes && convRes.rows.length > 0) return true;

  if (file.source_module === "report") {
    const repRes = await query(
      `SELECT module, confidentiality_level FROM management_reports WHERE file_id = $1 AND workspace_id = $2 LIMIT 1`,
      [file.id, file.workspace_id]
    ).catch(() => null);
    const rep = repRes?.rows[0];
    if (
      rep &&
      canUserAccessReportModule(
        auth.user,
        rep.module as ReportModuleId,
        rep.confidentiality_level === "Confidential" || rep.confidentiality_level === "Restricted"
      )
    ) {
      return true;
    }
  }
  return false;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.user.onboardingRequired || auth.user.mustChangePassword) {
    return NextResponse.json({ error: "Restricted session." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const fileRes = await query(`SELECT * FROM connect_files WHERE id = $1 LIMIT 1`, [id]);
    const file = fileRes?.rows[0] as StoredPrivateFileRecord | undefined;
    if (!file) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }

    // Block management report private files when only communication window is active
    if (file.source_module === "report" && (auth.user as any).coreExpired) {
      return NextResponse.json(
        { error: "Core ERP session locked. Unlock with Passkey or sign in again.", code: "CORE_SESSION_EXPIRED" },
        { status: 401 }
      );
    }

    // Enforce workspace membership + ownership/conversation/report authorization BEFORE any byte read
    const ws = await resolveAuthorizedWorkspace(auth.user, file.workspace_id);
    if (!ws) {
      return NextResponse.json({ error: "Forbidden workspace access." }, { status: 403 });
    }

    const authorized = await authorizePrivateFileRead(auth, file);

    if (!authorized) {
      await logAudit(
        auth.user.userId,
        "PRIVATE_FILE_ACCESS_DENIED",
        { fileId: file.id },
        { actorName: auth.user.name, module: "connect_files", recordRef: file.id, outcome: "BLOCKED" }
      );
      return NextResponse.json({ error: "Forbidden: You are not authorized to access this file." }, { status: 403 });
    }

    const buffer = await readPrivateFileBuffer(file);
    const previewMode = req.nextUrl.searchParams.get("mode");

    if (previewMode === "preview_json") {
      await logAudit(
        auth.user.userId,
        "PRIVATE_FILE_ACCESSED",
        { fileId: file.id, disposition: "preview_json" },
        { actorName: auth.user.name, module: "connect_files", recordRef: file.id, outcome: "SUCCESS" }
      );
      const ext = (file.file_ext || "").toLowerCase();
      if (ext === ".csv") {
        const lines = buffer.toString("utf8").split(/\r?\n/).filter((l) => l.trim()).slice(0, 60);
        const rows = lines.map((line) => line.split(",").slice(0, 15).map((c) => c.trim().replace(/^"|"$/g, "")));
        return NextResponse.json({ kind: "table", sheetName: file.safe_name, rows });
      }
      if (ext === ".xlsx") {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buffer as any);
        const ws = wb.worksheets[0];
        const rows: string[][] = [];
        if (ws) {
          ws.eachRow((r) => {
            if (rows.length < 60) {
              rows.push((r.values as any[]).slice(1, 16).map((v) => String(v ?? "")));
            }
          });
        }
        return NextResponse.json({ kind: "table", sheetName: ws?.name || file.safe_name, rows });
      }
      if (ext === ".docx") {
        const paragraphs = extractDocxParagraphsSafe(buffer);
        return NextResponse.json({ kind: "document", title: file.safe_name, paragraphs });
      }
      return NextResponse.json({ kind: "binary", mimeType: file.mime_type });
    }

    const inlineRequested = req.nextUrl.searchParams.get("disposition") === "inline";
    const safeInlineTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
    const disposition = inlineRequested && safeInlineTypes.has(file.mime_type) ? "inline" : "attachment";

    await logAudit(
      auth.user.userId,
      "PRIVATE_FILE_ACCESSED",
      { fileId: file.id, disposition },
      { actorName: auth.user.name, module: "connect_files", recordRef: file.id, outcome: "SUCCESS" }
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": file.mime_type,
        "Content-Length": String(buffer.length),
        "Content-Disposition": `${disposition}; filename="${file.safe_name}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err: any) {
    console.error("Private file download error:", err?.message || err);
    return NextResponse.json({ error: "Failed to retrieve file." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { id } = await context.params;
  const fileRes = await query(`SELECT * FROM connect_files WHERE id = $1 LIMIT 1`, [id]);
  const file = fileRes?.rows[0];
  if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });

  const ws = await resolveAuthorizedWorkspace(auth.user, file.workspace_id);
  if (!ws || file.owner_user_id !== auth.user.userId) {
    return NextResponse.json({ error: "Forbidden: Only the file owner can remove an unshared file." }, { status: 403 });
  }

  const refMsg = await query(
    `SELECT 1 FROM connect_messages WHERE workspace_id = $1 AND deleted_at IS NULL AND attachments @> $2::jsonb LIMIT 1`,
    [file.workspace_id, JSON.stringify([{ fileId: file.id }])]
  ).catch(() => null);
  if (refMsg && refMsg.rows.length > 0) {
    return NextResponse.json({ error: "Cannot delete file referenced by an active message." }, { status: 409 });
  }

  await query(`DELETE FROM connect_files WHERE id = $1 AND owner_user_id = $2`, [file.id, auth.user.userId]);
  await deletePrivateFileBlobIfUnreferenced({
    id: file.id,
    storage_provider: file.storage_provider,
    storage_key: file.storage_key,
  });
  await logAudit(auth.user.userId, "PRIVATE_FILE_REMOVED", { fileId: file.id }, { actorName: auth.user.name, module: "connect_files", recordRef: file.id, outcome: "SUCCESS" });
  return NextResponse.json({ success: true });
}
