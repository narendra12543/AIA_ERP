import { NextRequest, NextResponse, after } from "next/server";
import { query, initDb } from "@/lib/db";
import { authenticateRequest, logAudit } from "@/lib/auth";
import { touchCommunicationActivity } from "@/lib/adaptive-session";
import { hasPermission, normalizeRole } from "@/lib/permissions";
import {
  authorizeMailboxAction,
  normalizeEmailCid,
  sanitizeIncomingEmailHtml,
} from "@/lib/mail-auth";
import { isZohoMockEnabled, ZohoApiError, zohoFetch } from "@/lib/zoho-mail";
import { parseEmailList, sanitizeEmailHtml, stripHtmlToText } from "@/lib/email-sanitizer";
import { decodeEmailMetadataText, normalizeSender, parseEmailParticipants } from "@/lib/email-metadata";
import {
  SAFE_IMAGE_MIME_BY_EXT,
  sniffImageMagicMime,
  buildMockPngBuffer,
  fetchZohoInlineBinary,
  prepareOutgoingInlineImages,
} from "@/lib/mail-inline-images";
import {
  addTrustedSenderForUserMailbox,
  isSenderTrustedForUserMailbox,
  normalizeTrustedSenderEmail,
  removeTrustedSenderForUserMailbox,
} from "@/lib/mail-trusted-senders";
import { ensureV32EnterpriseSchema } from "@/lib/db-v32";
import {
  cleanupUnusedMailTempAttachments,
  MAIL_MAX_FILE_BYTES,
  MAIL_MAX_TOTAL_BYTES,
  type MailTempAttachmentRow,
  readMailTempAttachmentBuffer,
  validateMailAttachmentBufferSignature,
} from "@/lib/mail-attachments";

export const dynamic = "force-dynamic";

const inFlightMsgListSync = new Map<string, Promise<any[]>>();

const SAFE_INLINE_DOC_MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
};

const OFFICE_MIME_BY_EXT: Record<string, string> = {
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

function getFileExt(name: string): string {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

function inferSafeAttachmentMeta(
  filename: string,
  upstreamContentType?: string | null,
  buf?: Buffer
): { contentType: string; safeInlineImage: boolean; safeInlineDoc: boolean } {
  const ext = getFileExt(filename);
  const rawUp = String(upstreamContentType || "").split(";")[0].trim().toLowerCase();

  // Never allow active content (HTML, SVG, XML, JS) to execute inline
  if (
    ["html", "htm", "svg", "xml", "xhtml", "js", "mjs"].includes(ext) ||
    /html|svg|javascript|ecmascript/.test(rawUp)
  ) {
    return { contentType: "application/octet-stream", safeInlineImage: false, safeInlineDoc: false };
  }

  const magicImg = buf ? sniffImageMagicMime(buf) : null;
  if (magicImg) {
    return { contentType: magicImg, safeInlineImage: true, safeInlineDoc: false };
  }
  if (SAFE_IMAGE_MIME_BY_EXT[ext]) {
    return { contentType: SAFE_IMAGE_MIME_BY_EXT[ext], safeInlineImage: true, safeInlineDoc: false };
  }
  if (Object.values(SAFE_IMAGE_MIME_BY_EXT).includes(rawUp)) {
    return { contentType: rawUp, safeInlineImage: true, safeInlineDoc: false };
  }

  if (buf && buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { contentType: "application/pdf", safeInlineImage: false, safeInlineDoc: true };
  }
  if (SAFE_INLINE_DOC_MIME_BY_EXT[ext]) {
    return { contentType: SAFE_INLINE_DOC_MIME_BY_EXT[ext], safeInlineImage: false, safeInlineDoc: true };
  }
  if (rawUp === "application/pdf" || rawUp === "text/plain" || rawUp === "text/csv") {
    return {
      contentType: rawUp === "application/pdf" ? rawUp : `${rawUp}; charset=utf-8`,
      safeInlineImage: false,
      safeInlineDoc: true,
    };
  }
  if (OFFICE_MIME_BY_EXT[ext]) {
    return { contentType: OFFICE_MIME_BY_EXT[ext], safeInlineImage: false, safeInlineDoc: false };
  }

  return {
    contentType: rawUp && rawUp !== "application/octet-stream" ? rawUp : "application/octet-stream",
    safeInlineImage: false,
    safeInlineDoc: false,
  };
}

function buildInlineProxyUrl(params: {
  mailboxId: string;
  folderId: string;
  messageId: string;
  cid?: string;
  attachmentId?: string;
  name?: string;
}): string {
  const qs = new URLSearchParams({
    mailboxId: params.mailboxId,
    folderId: params.folderId,
    messageId: params.messageId,
  });
  if (params.cid) qs.set("inlineContentId", params.cid);
  if (params.attachmentId) qs.set("attachmentId", params.attachmentId);
  if (params.name) qs.set("name", params.name);
  return `/api/mail/messages?${qs.toString()}`;
}

function normalizeAttachmentsPayload(attachData: any): Array<{
  attachmentId: string;
  attachmentName: string;
  attachmentSize: number;
  contentType: string;
  contentId: string;
  isInline: boolean;
}> {
  const combined: any[] = [];
  if (Array.isArray(attachData?.attachments)) {
    for (const a of attachData.attachments) combined.push({ ...a, _fromInlineList: false });
  }
  if (Array.isArray(attachData?.inline)) {
    for (const a of attachData.inline) combined.push({ ...a, _fromInlineList: true });
  }
  if (Array.isArray(attachData?.inlineAttachments)) {
    for (const a of attachData.inlineAttachments) combined.push({ ...a, _fromInlineList: true });
  }

  const seen = new Set<string>();
  const out: Array<{
    attachmentId: string;
    attachmentName: string;
    attachmentSize: number;
    contentType: string;
    contentId: string;
    isInline: boolean;
  }> = [];

  for (const a of combined) {
    const attachmentId = String(a.attachmentId || a.attachId || "").trim();
    const contentId = normalizeEmailCid(a.contentId || a.cid || a.content_id || "");
    const dedupeKey = attachmentId || `cid:${contentId}` || `${a.attachmentName}_${a.attachmentSize}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const attachmentName =
      decodeEmailMetadataText(a.attachmentName || a.fileName || a.name) ||
      (contentId ? `inline_${contentId.replace(/[^\w.-]/g, "_").slice(0, 24)}` : "file");
    const inferred = inferSafeAttachmentMeta(attachmentName, a.contentType || a.mimeType);
    const isInline = Boolean(
      a._fromInlineList ||
        a.isInline === true ||
        a.isInline === "true" ||
        a.isInline === 1 ||
        String(a.disposition || a.attachmentType || "").toLowerCase() === "inline" ||
        Boolean(contentId)
    );
    out.push({
      attachmentId,
      attachmentName,
      attachmentSize: Number(a.attachmentSize || a.size || 0),
      contentType: inferred.contentType,
      contentId,
      isInline,
    });
  }

  return out;
}

function buildMockPdfBuffer(titleText: string): Buffer {
  const safeText = String(titleText || "AVEN360 Document").replace(/[()\\]/g, "");
  const stream = `BT /F1 14 Tf 40 760 Td (${safeText}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${Buffer.byteLength(stream, "ascii")} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, "ascii");
}

async function buildMockXlsxBuffer(): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Dispatch Schedule");
  ws.addRow(["Item Code", "Description", "Qty", "Status"]);
  ws.addRow(["CONV-101", "Inclined Belt Conveyor", 2, "Ready for Dispatch"]);
  ws.addRow(["CTRL-204", "VFD Control Panel", 2, "QC Approved"]);
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

function mockMessagesForMailbox(mailboxId: string, email: string, folderId: string) {
  return [
    {
      messageId: `${mailboxId}_msg_1001`,
      folderId,
      threadId: `${mailboxId}_thr_1`,
      subject: `[Test Mock] Inquiry for Belt Conveyor (${email})`,
      fromAddress: "client@example.com",
      fromName: "Test Client",
      toAddress: email,
      summary: "Please share commercial offer and delivery timeline for inclined conveyor.",
      receivedTime: Date.now() - 3600_000,
      isRead: false,
      hasAttachment: false,
      isStarred: true,
      labels: [],
    },
    {
      messageId: `${mailboxId}_msg_1002`,
      folderId,
      threadId: `${mailboxId}_thr_2`,
      subject: `[Test Mock] Purchase Confirmation (${email})`,
      fromAddress: "vendor@example.com",
      fromName: "Test Vendor",
      toAddress: email,
      summary: "Material dispatch scheduled for tomorrow with GA drawing and schedule.",
      receivedTime: Date.now() - 7200_000,
      isRead: true,
      hasAttachment: true,
      isStarred: false,
      labels: [],
    },
  ];
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  const sp = req.nextUrl.searchParams;
  const mailboxId = String(sp.get("mailboxId") || "").trim();
  const folderId = String(sp.get("folderId") || "").trim();
  const messageId = String(sp.get("messageId") || "").trim();
  const attachmentId = String(sp.get("attachmentId") || "").trim();
  const inlineContentId = normalizeEmailCid(sp.get("inlineContentId") || "");
  const preview = sp.get("preview") === "1";
  const previewMode = String(sp.get("previewMode") || "").trim();
  const search = String(sp.get("search") || "").trim();
  const allowRemoteImages = sp.get("allowRemoteImages") === "1";
  const start = Math.max(0, Number(sp.get("start") || 0) || 0);
  const limit = Math.min(50, Math.max(1, Number(sp.get("limit") || 25) || 25));

  // Inline body images require mailbox "read" capability; standalone attachment downloads/previews require "download_attachments"
  const requiredCap = inlineContentId ? "read" : attachmentId ? "download_attachments" : "read";
  const gate = await authorizeMailboxAction(auth.user, mailboxId, requiredCap);
  if (gate.authorized === false) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    await initDb();

    // 0. Embedded inline image proxy (cid: or Zoho inline endpoint)
    if (inlineContentId && messageId && folderId) {
      const rawName = String(sp.get("name") || `inline_${inlineContentId.replace(/[^\w.-]/g, "_").slice(0, 24)}.png`).replace(/[^\w.\- ()]/g, "_");
      const bin = await fetchZohoInlineBinary({
        mailboxId,
        folderId,
        messageId,
        inlineContentId,
        attachmentId: attachmentId || undefined,
        name: rawName,
        mockMode: isZohoMockEnabled(),
      });

      if (!bin || !bin.buffer?.length) {
        return NextResponse.json(
          { error: bin?.lastErr?.message || "Inline email image could not be retrieved." },
          { status: 404 }
        );
      }

      const meta = inferSafeAttachmentMeta(rawName, bin.contentType, bin.buffer);
      if (!meta.safeInlineImage) {
        return NextResponse.json(
          { error: "Blocked non-image inline media type." },
          { status: 415 }
        );
      }

      return new NextResponse(new Uint8Array(bin.buffer), {
        status: 200,
        headers: {
          "Content-Type": meta.contentType,
          "Content-Disposition": `inline; filename="${rawName}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }

    // 1. Attachment download / secure preview
    if (attachmentId && messageId && folderId) {
      const rawName = String(sp.get("name") || "attachment.bin").replace(/[^\w.\- ()]/g, "_");
      let fileBuf: Buffer;
      let upstreamType = "application/octet-stream";

      if (isZohoMockEnabled()) {
        const ext = getFileExt(rawName);
        if (ext === "pdf") {
          fileBuf = buildMockPdfBuffer(`Dispatch Note - ${rawName}`);
          upstreamType = "application/pdf";
        } else if (SAFE_IMAGE_MIME_BY_EXT[ext]) {
          fileBuf = buildMockPngBuffer(200, 120);
          upstreamType = SAFE_IMAGE_MIME_BY_EXT[ext];
        } else if (ext === "xlsx") {
          fileBuf = await buildMockXlsxBuffer();
          upstreamType = OFFICE_MIME_BY_EXT.xlsx;
        } else {
          fileBuf = Buffer.from(`Mock content for ${rawName}`, "utf8");
          upstreamType = OFFICE_MIME_BY_EXT[ext] || "application/octet-stream";
        }
      } else {
        const bin = await zohoFetch(
          mailboxId,
          `/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
          { isBinary: true }
        );
        fileBuf = bin.buffer;
        upstreamType = bin.contentType || "application/octet-stream";
      }

      // Spreadsheet table preview mode (.xlsx / .csv parsed cleanly on server using exceljs)
      if (previewMode === "spreadsheet") {
        const ext = getFileExt(rawName);
        if (ext === "csv") {
          const lines = fileBuf.toString("utf8").split(/\r?\n/).slice(0, 100);
          const rows = lines.map((line) => line.split(",").slice(0, 20));
          return NextResponse.json(
            { filename: rawName, sheets: [{ name: "CSV", rows }] },
            { headers: { "Cache-Control": "private, no-store" } }
          );
        }
        if (ext === "xlsx") {
          const ExcelJS = (await import("exceljs")).default;
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(fileBuf as any);
          const sheets = wb.worksheets.slice(0, 3).map((ws) => {
            const rows: string[][] = [];
            ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
              if (rowNumber > 100) return;
              const vals = Array.isArray(row.values) ? row.values.slice(1, 21) : [];
              rows.push(
                vals.map((v: any) => {
                  if (v === null || v === undefined) return "";
                  if (typeof v === "object" && v.result !== undefined) return String(v.result);
                  if (typeof v === "object" && v.text !== undefined) return String(v.text);
                  return String(v);
                })
              );
            });
            return { name: ws.name, rows };
          });
          return NextResponse.json(
            { filename: rawName, sheets },
            { headers: { "Cache-Control": "private, no-store" } }
          );
        }
        return NextResponse.json(
          { error: "Spreadsheet preview is supported for XLSX and CSV files. Please download this file." },
          { status: 415 }
        );
      }

      const meta = inferSafeAttachmentMeta(rawName, upstreamType, fileBuf);
      const allowInline = preview && (meta.safeInlineImage || meta.safeInlineDoc);
      const disposition = allowInline ? "inline" : "attachment";
      const responseType = allowInline
        ? meta.contentType
        : meta.safeInlineImage || meta.safeInlineDoc || OFFICE_MIME_BY_EXT[getFileExt(rawName)]
        ? meta.contentType
        : "application/octet-stream";

      return new NextResponse(new Uint8Array(fileBuf), {
        status: 200,
        headers: {
          "Content-Type": responseType,
          "Content-Disposition": `${disposition}; filename="${rawName}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }

    // 2. Single message body + inline CID mapping + attachments
    if (messageId && folderId) {
      if (isZohoMockEnabled()) {
        const mockList = mockMessagesForMailbox(mailboxId, gate.mailbox.email_address, folderId);
        const found = mockList.find((m) => m.messageId === messageId) || mockList[0];
        const mockAttachments = found.hasAttachment
          ? [
              {
                attachmentId: "att_mock_inline_1",
                attachmentName: "conveyor_layout_inline.png",
                attachmentSize: 2048,
                contentType: "image/png",
                contentId: "aven_inline_diagram_1@mock",
                isInline: true,
              },
              {
                attachmentId: "att_mock_sig_logo",
                attachmentName: "aven-sig-logo.png",
                attachmentSize: 12000,
                contentType: "image/png",
                contentId: "aven_sig_logo@mock",
                isInline: true,
              },
              {
                attachmentId: "att_mock_1",
                attachmentName: "dispatch_note.pdf",
                attachmentSize: 1024,
                contentType: "application/pdf",
                contentId: "",
                isInline: false,
              },
              {
                attachmentId: "att_mock_img_1",
                attachmentName: "site_photo.png",
                attachmentSize: 4096,
                contentType: "image/png",
                contentId: "",
                isInline: false,
              },
              {
                attachmentId: "att_mock_xlsx_1",
                attachmentName: "dispatch_schedule.xlsx",
                attachmentSize: 5120,
                contentType: OFFICE_MIME_BY_EXT.xlsx,
                contentId: "",
                isInline: false,
              },
              {
                attachmentId: "att_mock_docx_1",
                attachmentName: "vendor_specs.docx",
                attachmentSize: 3072,
                contentType: OFFICE_MIME_BY_EXT.docx,
                contentId: "",
                isInline: false,
              },
            ]
          : [];
        const rawMockHtml = found.hasAttachment
          ? `<p>Hello,</p><p>${found.summary}</p><p>Embedded Drawing Preview:</p><p><img src="cid:aven_inline_diagram_1@mock" alt="Conveyor GA Diagram" style="max-width:100%;" /></p><div data-aven-signature="1"><img src="cid:aven_sig_logo@mock" alt="Aven Industrial Automation" width="120" style="width:120px;height:auto;" /><p>Mailbox: <strong>${gate.mailbox.email_address}</strong></p></div>`
          : `<p>Hello,</p><p>${found.summary}</p><p><img src="https://external-client.example/banner.png" alt="Client Banner" style="max-width:260px;" /></p><p>Mailbox: <strong>${gate.mailbox.email_address}</strong></p>`;
        const mockSenderNorm = normalizeSender(found.fromName, found.fromAddress);
        const mockSenderEmail = normalizeTrustedSenderEmail(mockSenderNorm.email || found.fromAddress) || "";
        const mockSenderTrusted = mockSenderEmail
          ? await isSenderTrustedForUserMailbox(auth.user.userId, mailboxId, mockSenderEmail)
          : false;
        const safe = sanitizeIncomingEmailHtml(rawMockHtml, allowRemoteImages || mockSenderTrusted, ({ cid }) => {
          if (!cid) return null;
          const match = mockAttachments.find((a) => normalizeEmailCid(a.contentId) === normalizeEmailCid(cid));
          return buildInlineProxyUrl({
            mailboxId,
            folderId,
            messageId: found.messageId,
            cid,
            attachmentId: match?.attachmentId,
            name: match?.attachmentName,
          });
        });
        return NextResponse.json({
          message: {
            ...found,
            htmlContent: safe.html,
            hasBlockedRemoteImages: safe.hasBlockedRemoteImages,
            hasRemoteImages: safe.hasRemoteImages,
            senderTrusted: mockSenderTrusted,
            senderEmail: mockSenderEmail,
            attachments: mockAttachments,
          },
        }, { headers: { "Cache-Control": "private, no-store" } });
      }

      const [detailsRes, contentRes, attachRes] = await Promise.all([
        zohoFetch(mailboxId, `/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/details`),
        zohoFetch(mailboxId, `/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/content`),
        zohoFetch(mailboxId, `/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/attachmentinfo?includeInline=true`).catch(() => ({ data: { attachments: [] } })),
      ]);
      const d = detailsRes.data || {};
      const resolvedFolderId = String(d.folderId || folderId);
      const resolvedMessageId = String(d.messageId || messageId);
      const attachmentsList = normalizeAttachmentsPayload(attachRes.data);

      // Build multi-key lookup map for matching Content-ID references in email HTML
      const cidLookup = new Map<string, (typeof attachmentsList)[number]>();
      for (const att of attachmentsList) {
        if (att.contentId) {
          const k = att.contentId.toLowerCase();
          cidLookup.set(k, att);
          const beforeAt = k.split("@")[0];
          if (beforeAt && !cidLookup.has(beforeAt)) cidLookup.set(beforeAt, att);
        }
        if (att.attachmentName && !cidLookup.has(att.attachmentName.toLowerCase())) {
          cidLookup.set(att.attachmentName.toLowerCase(), att);
        }
      }

      const senderNorm = normalizeSender(d.sender || d.fromName, d.fromAddress);
      const senderEmail =
        normalizeTrustedSenderEmail(senderNorm.email || decodeEmailMetadataText(d.fromAddress)) || "";
      const senderTrusted = senderEmail
        ? await isSenderTrustedForUserMailbox(auth.user.userId, mailboxId, senderEmail)
        : false;
      const rawHtml = String(contentRes.data?.content || d.content || "");
      const safe = sanitizeIncomingEmailHtml(
        rawHtml,
        allowRemoteImages || senderTrusted,
        ({ cid, zohoUrl }) => {
          if (cid) {
            const norm = normalizeEmailCid(cid).toLowerCase();
            const match = cidLookup.get(norm) || cidLookup.get(norm.split("@")[0]);
            return buildInlineProxyUrl({
              mailboxId,
              folderId: resolvedFolderId,
              messageId: resolvedMessageId,
              cid: match?.contentId || normalizeEmailCid(cid),
              attachmentId: match?.attachmentId,
              name: match?.attachmentName,
            });
          }
          if (zohoUrl) {
            try {
              const u = new URL(zohoUrl.replace(/&amp;/gi, "&"), "https://mail.zoho.in");
              const zCid = normalizeEmailCid(u.searchParams.get("contentId") || u.searchParams.get("cid") || "");
              const zAttId = String(u.searchParams.get("attachmentId") || u.searchParams.get("attachId") || "").trim();
              const zName = String(u.searchParams.get("fileName") || u.searchParams.get("name") || u.searchParams.get("f") || "").trim();
              if (zCid || zAttId) {
                const cidKey = zCid.toLowerCase();
                const match =
                  (cidKey ? cidLookup.get(cidKey) || cidLookup.get(cidKey.split("@")[0]) : undefined) ||
                  (zName ? cidLookup.get(zName.toLowerCase()) : undefined);
                return buildInlineProxyUrl({
                  mailboxId,
                  folderId: resolvedFolderId,
                  messageId: resolvedMessageId,
                  cid: match?.contentId || zCid || zAttId,
                  attachmentId: match?.attachmentId || zAttId || undefined,
                  name: match?.attachmentName || zName || undefined,
                });
              }
            } catch {
              // Fall through if Zoho URL is unparseable
            }
          }
          return null;
        }
      );
      const toNorm = parseEmailParticipants(d.toAddress).map((p) => p.display).join(", ");
      const ccNorm = parseEmailParticipants(d.ccAddress).map((p) => p.display).join(", ");
      const bccNorm = d.bccAddress ? parseEmailParticipants(d.bccAddress).map((p) => p.display).join(", ") : "";
      const replyToNorm = d.replyTo ? parseEmailParticipants(d.replyTo).map((p) => p.display).join(", ") : "";
      return NextResponse.json({
        message: {
          messageId: resolvedMessageId,
          folderId: resolvedFolderId,
          threadId: d.threadId ? String(d.threadId) : undefined,
          subject: decodeEmailMetadataText(d.subject) || "(No Subject)",
          fromAddress: senderNorm.email || decodeEmailMetadataText(d.fromAddress),
          fromName: senderNorm.name,
          toAddress: toNorm,
          ccAddress: ccNorm,
          bccAddress: bccNorm,
          replyTo: replyToNorm,
          receivedTime: Number(d.receivedTime || Date.now()),
          isRead: String(d.status || "") === "1",
          htmlContent: safe.html,
          hasBlockedRemoteImages: safe.hasBlockedRemoteImages,
          hasRemoteImages: safe.hasRemoteImages,
          senderTrusted,
          senderEmail,
          attachments: attachmentsList,
        },
      }, { headers: { "Cache-Control": "private, no-store" } });
    }

    // 3. Message list / search (supports ?cached=1 instant read + non-blocking bulk after() cache upsert + graceful cache fallback)
    const cachedOnly = sp.get("cached") === "1";

    async function readCachedMessages() {
      if (!folderId && !search) return [];
      const params: any[] = [mailboxId];
      let where = `WHERE mailbox_id = $1`;
      if (folderId && !search) {
        params.push(folderId);
        where += ` AND folder_id = $${params.length}`;
      }
      if (search) {
        params.push(`%${search}%`);
        const p = `$${params.length}`;
        where += ` AND (subject ILIKE ${p} OR from_address ILIKE ${p} OR from_name ILIKE ${p} OR summary ILIKE ${p})`;
      }
      params.push(limit, start);
      const qRes = await query(
        `SELECT message_id AS "messageId", folder_id AS "folderId", thread_id AS "threadId",
                subject, from_address AS "fromAddress", from_name AS "fromName", to_addresses AS "toAddress",
                summary, received_time AS "receivedTime", is_read AS "isRead",
                has_attachment AS "hasAttachment", is_starred AS "isStarred"
         FROM mail_messages_cache
         ${where}
         ORDER BY received_time DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      ).catch(() => ({ rows: [] }));
      return (qRes?.rows || []).map((r: any) => ({
        ...r,
        receivedTime: Number(r.receivedTime || 0),
        labels: [],
      }));
    }

    if (cachedOnly) {
      const cachedRows = await readCachedMessages();
      return NextResponse.json(
        {
          mailboxId,
          folderId,
          messages: cachedRows,
          fromCache: true,
          connectionStatus: gate.mailbox.connection_status,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (gate.mailbox.connection_status !== "Connected" && !isZohoMockEnabled()) {
      const cachedRows = await readCachedMessages();
      return NextResponse.json(
        {
          mailboxId,
          folderId,
          connectionStatus: gate.mailbox.connection_status,
          messages: cachedRows,
          fromCache: cachedRows.length > 0,
          notConnected: true,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    let messages: any[] = [];
    try {
      if (isZohoMockEnabled()) {
        const all = mockMessagesForMailbox(mailboxId, gate.mailbox.email_address, folderId || `${mailboxId}_inbox`);
        messages = search
          ? all.filter((m) => `${m.subject} ${m.fromAddress} ${m.summary}`.toLowerCase().includes(search.toLowerCase()))
          : all;
      } else {
        const endpoint = search
          ? `/messages/search?searchKey=${encodeURIComponent(search)}&start=${start}&limit=${limit}`
          : `/messages/view?folderId=${encodeURIComponent(folderId)}&start=${start}&limit=${limit}`;
        const listDedupeKey = `${mailboxId}:${folderId}:${start}:${limit}:${search}`;
        let pending = inFlightMsgListSync.get(listDedupeKey);
        if (!pending) {
          pending = (async () => {
            const zRes = await zohoFetch(mailboxId, endpoint);
            const raw = Array.isArray(zRes.data) ? zRes.data : [];
            return raw.map((m: any) => {
              const senderNorm = normalizeSender(m.sender || m.fromName, m.fromAddress);
              return {
                messageId: String(m.messageId),
                folderId: String(m.folderId || folderId),
                threadId: m.threadId ? String(m.threadId) : undefined,
                subject: decodeEmailMetadataText(m.subject) || "(No Subject)",
                fromAddress: senderNorm.email || decodeEmailMetadataText(m.fromAddress),
                fromName: senderNorm.name,
                toAddress: parseEmailParticipants(m.toAddress).map((p) => p.display).join(", "),
                summary: decodeEmailMetadataText(m.summary),
                receivedTime: Number(m.receivedTime || 0),
                isRead: String(m.status || "") === "1",
                hasAttachment: String(m.hasAttachment || "0") === "1" || Boolean(m.hasAttachment === true),
                isStarred: String(m.flagid || "") !== "" && String(m.flagid || "0") !== "0",
                labels: Array.isArray(m.tags) ? m.tags : [],
              };
            });
          })().finally(() => {
            inFlightMsgListSync.delete(listDedupeKey);
          });
          inFlightMsgListSync.set(listDedupeKey, pending);
        }
        messages = await pending;
      }
    } catch (syncErr: any) {
      // Preserve cached emails during temporary upstream failures
      const fallbackRows = await readCachedMessages();
      if (fallbackRows.length > 0) {
        return NextResponse.json(
          {
            mailboxId,
            folderId,
            messages: fallbackRows,
            fromCache: true,
            stale: true,
            syncError: syncErr?.message || "Temporary Zoho sync delay.",
            connectionStatus: gate.mailbox.connection_status,
          },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }
      throw syncErr;
    }

    // Non-blocking single bulk upsert of lightweight metadata cache (no bodies) via after()
    const slice = messages.slice(0, 30);
    const persistListCache = () => {
      if (slice.length === 0) return Promise.resolve();
      const ids = slice.map((m) => `${mailboxId}_${m.folderId}_${m.messageId}`);
      const mbxs = slice.map(() => mailboxId);
      const fids = slice.map((m) => m.folderId);
      const mids = slice.map((m) => m.messageId);
      const tids = slice.map((m) => m.threadId || null);
      const subjs = slice.map((m) => m.subject);
      const fromAddrs = slice.map((m) => m.fromAddress);
      const fromNames = slice.map((m) => m.fromName);
      const toAddrs = slice.map((m) => m.toAddress);
      const sums = slice.map((m) => m.summary);
      const times = slice.map((m) => Number(m.receivedTime || 0));
      const reads = slice.map((m) => Boolean(m.isRead));
      const atts = slice.map((m) => Boolean(m.hasAttachment));
      const stars = slice.map((m) => Boolean(m.isStarred));
      return query(
        `INSERT INTO mail_messages_cache (id, mailbox_id, folder_id, message_id, thread_id, subject, from_address, from_name, to_addresses, summary, received_time, is_read, has_attachment, is_starred, cached_at)
         SELECT u.id, u.mailbox_id, u.folder_id, u.message_id, u.thread_id, u.subject, u.from_address, u.from_name, u.to_addresses, u.summary, u.received_time, u.is_read, u.has_attachment, u.is_starred, NOW()
         FROM UNNEST(
           $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::text[], $9::text[], $10::text[],
           $11::bigint[], $12::boolean[], $13::boolean[], $14::boolean[]
         ) AS u(id, mailbox_id, folder_id, message_id, thread_id, subject, from_address, from_name, to_addresses, summary, received_time, is_read, has_attachment, is_starred)
         ON CONFLICT (mailbox_id, folder_id, message_id) DO UPDATE SET
           subject = EXCLUDED.subject,
           is_read = EXCLUDED.is_read,
           is_starred = EXCLUDED.is_starred,
           has_attachment = EXCLUDED.has_attachment,
           cached_at = NOW()`,
        [ids, mbxs, fids, mids, tids, subjs, fromAddrs, fromNames, toAddrs, sums, times, reads, atts, stars]
      ).catch(() => {});
    };
    try {
      after(persistListCache);
    } catch {
      void persistListCache();
    }

    return NextResponse.json({
      mailboxId,
      folderId,
      messages,
      fromCache: false,
      connectionStatus: gate.mailbox.connection_status,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err: any) {
    console.error("Failed to fetch messages:", err);
    return NextResponse.json({ error: err?.message || "Failed to fetch messages." }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  let zohoStage: "request_parse" | "inline_upload" | "attachment_upload" | "message_submit" | null = "request_parse";
  let zohoMode = "new";

  try {
    const body = await req.json();
    const mailboxId = String(body.mailboxId || "").trim();
    const mode = String(body.mode || "new").toLowerCase(); // 'new' | 'reply' | 'replyAll' | 'forward' | 'draft'
    zohoMode = mode;
    const isDraft = mode === "draft";
    const requiredCap = isDraft
      ? "compose"
      : mode === "reply" || mode === "replyall" || mode === "forward"
      ? "reply_forward"
      : "send";

    const gate = await authorizeMailboxAction(auth.user, mailboxId, requiredCap);
    if (gate.authorized === false) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }
    if (!isDraft && !gate.mailbox.capabilities.send) {
      return NextResponse.json({ error: "Forbidden: Sending disabled for your account on this mailbox." }, { status: 403 });
    }

    // Reject client-supplied From-address manipulation / impersonation attempts
    const suppliedFromRaw = String(body.from || body.fromAddress || body.from_email || "").trim();
    if (suppliedFromRaw) {
      const normalizedFromMatch = suppliedFromRaw.match(/<([^>]+)>/)?.[1] || suppliedFromRaw;
      if (normalizedFromMatch.trim().toLowerCase() !== String(gate.mailbox.email_address || "").trim().toLowerCase()) {
        await logAudit(
          auth.user.userId,
          "MAIL_SPOOF_ATTEMPT_BLOCKED",
          { mailboxId, authorizedFrom: gate.mailbox.email_address, suppliedFrom: normalizedFromMatch },
          { actorName: auth.user.name, module: "mail", recordRef: mailboxId, outcome: "DENIED" }
        );
        return NextResponse.json(
          { error: "Forbidden: Unauthorized From address. You may only send from your authorized mailbox." },
          { status: 403 }
        );
      }
    }

    const toList = parseEmailList(body.to);
    const ccList = parseEmailList(body.cc);
    const bccList = parseEmailList(body.bcc);
    const subject = String(body.subject || "").trim().slice(0, 300);
    const safeHtml = sanitizeEmailHtml(String(body.body_html || ""));
    const plainText = stripHtmlToText(safeHtml);

    if (!isDraft && toList.length === 0) {
      return NextResponse.json({ error: "At least one valid 'To' email address is required." }, { status: 400 });
    }
    if (!isDraft && !subject) {
      return NextResponse.json({ error: "Email subject is required." }, { status: 400 });
    }

    // Revalidate ERP PO attachment authorization, Base64 Vercel payload cap (3 MB raw), and direct temp attachment refs (up to 10 MB/file, 15 MB total)
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
    const MAX_RAW_BASE64_BYTES = 3 * 1024 * 1024;
    let totalRawBase64Bytes = 0;
    let totalAllAttachmentBytes = 0;
    const resolvedTempAttachments: Array<{
      storageRefId: string;
      filename: string;
      contentType: string;
      buffer: Buffer;
      row: MailTempAttachmentRow;
    }> = [];
    const inlineBase64Attachments: Array<{ filename: string; contentType: string; buffer: Buffer }> = [];

    if (rawAttachments.some((a: any) => a?.storageRefId)) {
      await ensureV32EnterpriseSchema();
    }

    for (const att of rawAttachments) {
      if (att?.storageRefId) {
        const refId = String(att.storageRefId).trim();
        const rRes = await query(`SELECT * FROM mail_temp_attachments WHERE id = $1 LIMIT 1`, [refId]);
        const row = rRes?.rows?.[0] as MailTempAttachmentRow | undefined;
        if (!row || row.status === "Deleted") {
          return NextResponse.json({ error: `Attachment "${String(att?.filename || refId)}" is missing or deleted.` }, { status: 404 });
        }
        if (row.owner_user_id !== auth.user.userId) {
          return NextResponse.json({ error: "Forbidden: Cross-user attachment reference rejected." }, { status: 403 });
        }
        if (row.status !== "Uploaded" && row.status !== "Sent") {
          return NextResponse.json({ error: `Attachment "${row.original_filename}" has not finished uploading.` }, { status: 409 });
        }
        if (row.mailbox_id && row.mailbox_id !== mailboxId) {
          return NextResponse.json({ error: `Attachment "${row.original_filename}" is bound to a different mailbox.` }, { status: 403 });
        }
        const buf = await readMailTempAttachmentBuffer(row);
        const sigCheck = validateMailAttachmentBufferSignature(row.file_ext, buf);
        if (sigCheck.ok === false) {
          return NextResponse.json({ error: sigCheck.error }, { status: 400 });
        }
        if (buf.length > MAIL_MAX_FILE_BYTES) {
          return NextResponse.json({ error: `"${row.original_filename}" exceeds ${(MAIL_MAX_FILE_BYTES / 1024 / 1024).toFixed(0)} MB limit.`, code: "ATTACHMENT_TOO_LARGE" }, { status: 413 });
        }
        totalAllAttachmentBytes += buf.length;
        if (totalAllAttachmentBytes > MAIL_MAX_TOTAL_BYTES) {
          return NextResponse.json(
            { error: `Total attachment size exceeds ${(MAIL_MAX_TOTAL_BYTES / 1024 / 1024).toFixed(0)} MB email limit.`, code: "ATTACHMENT_TOO_LARGE" },
            { status: 413 }
          );
        }
        resolvedTempAttachments.push({
          storageRefId: row.id,
          filename: row.original_filename,
          contentType: row.mime_type,
          buffer: buf,
          row,
        });
        continue;
      }

      if (!att?.base64) continue;
      const rawBase64 = String(att.base64).replace(/^data:[^;]+;base64,/, "").trim();
      const buf = Buffer.from(rawBase64, "base64");
      totalRawBase64Bytes += buf.length;
      totalAllAttachmentBytes += buf.length;
      if (buf.length > MAX_RAW_BASE64_BYTES || totalRawBase64Bytes > MAX_RAW_BASE64_BYTES) {
        return NextResponse.json(
          {
            error: "Inline attachment size exceeds the 3 MB JSON limit. Use direct attachment upload for larger files up to 10 MB.",
            code: "ATTACHMENT_TOO_LARGE",
          },
          { status: 413 }
        );
      }
      if (totalAllAttachmentBytes > MAIL_MAX_TOTAL_BYTES) {
        return NextResponse.json(
          { error: `Total attachment size exceeds ${(MAIL_MAX_TOTAL_BYTES / 1024 / 1024).toFixed(0)} MB limit.`, code: "ATTACHMENT_TOO_LARGE" },
          { status: 413 }
        );
      }
      const filename = String(att.filename || "attachment.pdf").replace(/[^\w.\- ()]/g, "_");
      if (buf.length === 0) {
        return NextResponse.json({ error: `Attachment "${filename}" is empty and cannot be sent.` }, { status: 400 });
      }
      inlineBase64Attachments.push({
        filename,
        contentType: String(att.contentType || "application/octet-stream"),
        buffer: buf,
      });
    }
    const isAdmin = normalizeRole(auth.user.role) === "Admin";
    const docTypeLower = String(body.document_type || "").toLowerCase();
    const isErpDocSend = ["quotation", "pi", "ti", "po"].includes(docTypeLower) || Boolean(body.quotation_no);
    const hasPoAtt =
      docTypeLower === "po" ||
      rawAttachments.some((a: any) => String(a?.docType || "").toLowerCase() === "po" || /^PO[-_]/i.test(String(a?.filename || "")));
    if ((hasPoAtt || isErpDocSend) && (auth.user as any).coreExpired) {
      return NextResponse.json(
        { error: "Core ERP session locked. Unlock with Passkey or sign in again to send ERP documents.", code: "CORE_SESSION_EXPIRED" },
        { status: 401 }
      );
    }
    if (hasPoAtt) {
      if (!isAdmin && !hasPermission(auth.user, "purchase_order.create") && !hasPermission(auth.user, "purchase_order.view_own")) {
        return NextResponse.json({ error: "Forbidden: Not authorized to attach Purchase Orders." }, { status: 403 });
      }
      const poRef = String(body.quotation_no || rawAttachments.find((a: any) => a?.quoteRef)?.quoteRef || "").trim();
      const poRes = poRef
        ? await query(`SELECT id, approval_status, data FROM purchase_orders WHERE po_number = $1 OR id = $1 LIMIT 1`, [poRef])
        : null;
      const poRow = poRes?.rows[0];
      if (!poRow || String(poRow.approval_status || poRow.data?.approval_status || "Draft") !== "Approved") {
        return NextResponse.json({ error: "Admin approval required. Unapproved Purchase Orders cannot be sent." }, { status: 403 });
      }
    }

    // Prevent duplicate send within 15 seconds
    if (!isDraft) {
      const dupCheck = await query(
        `SELECT id FROM email_history
         WHERE user_id = $1 AND mailbox_id = $2 AND subject = $3 AND to_emails = $4
           AND status = 'sent' AND sent_at > NOW() - INTERVAL '15 seconds'
         LIMIT 1`,
        [auth.user.userId, mailboxId, subject, toList.join(", ")]
      ).catch(() => ({ rows: [] }));
      if (dupCheck && dupCheck.rows.length > 0) {
        return NextResponse.json({ error: "Duplicate send prevented." }, { status: 409 });
      }
    }

    zohoStage = "inline_upload";
    const inlineResult = await prepareOutgoingInlineImages({
      html: safeHtml,
      mailboxId,
      user: auth.user,
      mockMode: isZohoMockEnabled(),
    });
    const finalOutgoingHtml = inlineResult.html || safeHtml;

    const regularBuffersToSend: Array<{ filename: string; contentType: string; buffer: Buffer }> = [
      ...resolvedTempAttachments.map((t) => ({ filename: t.filename, contentType: t.contentType, buffer: t.buffer })),
      ...inlineBase64Attachments,
    ];

    let providerMessageId: string | null = null;
    if (isZohoMockEnabled()) {
      providerMessageId = `zoho_mock_${Date.now()}`;
    } else {
      // Zoho Mail API /messages accepts ONLY { storeName, attachmentName, attachmentPath } per item in
      // payload.attachments; inline CID linkage relies on ?isInline=true during upload + cid:<name> in HTML.
      const uploadedAttachments: Array<{
        storeName: string;
        attachmentName: string;
        attachmentPath: string;
      }> = [];
      for (const inlineAtt of inlineResult.inlineAttachments) {
        if (inlineAtt?.storeName && inlineAtt?.attachmentPath) {
          uploadedAttachments.push({
            storeName: String(inlineAtt.storeName),
            attachmentName: String(inlineAtt.attachmentName || "inline.png"),
            attachmentPath: String(inlineAtt.attachmentPath),
          });
        }
      }

      zohoStage = "attachment_upload";
      for (const att of regularBuffersToSend) {
        // Zoho Mail API requires raw binary uploads on /messages/attachments?fileName=... to use
        // Content-Type: application/octet-stream (otherwise Zoho rejects with HTTP 415) and returns JSON metadata.
        const upRes = await zohoFetch(mailboxId, `/messages/attachments?fileName=${encodeURIComponent(att.filename)}`, {
          method: "POST",
          body: att.buffer,
          headers: {
            "Content-Type": "application/octet-stream",
            Accept: "application/json",
          },
        });
        const upStatusCode = Number(upRes?.status?.code);
        if ((Number.isFinite(upStatusCode) && upStatusCode >= 400) || (upRes?.data?.errorCode && !upRes?.data?.storeName)) {
          throw new ZohoApiError(
            String(upRes?.data?.moreInfo || upRes?.status?.description || "Zoho attachment upload failed."),
            {
              httpStatus: Number.isFinite(upStatusCode) && upStatusCode >= 400 ? upStatusCode : 400,
              providerStatusCode: Number.isFinite(upStatusCode) ? upStatusCode : null,
              providerErrorCode: upRes?.data?.errorCode ? String(upRes.data.errorCode) : null,
              providerDescription: String(upRes?.data?.moreInfo || upRes?.status?.description || "").trim() || null,
              stage: "attachment_upload",
            }
          );
        }
        const uploadedItem = Array.isArray(upRes.data) ? upRes.data[0] : upRes.data;
        if (!uploadedItem?.storeName || !uploadedItem?.attachmentPath) {
          throw new ZohoApiError("Zoho attachment upload did not return required storage metadata.", {
            httpStatus: 502,
            stage: "attachment_upload",
          });
        }
        uploadedAttachments.push({
          storeName: String(uploadedItem.storeName),
          attachmentName: String(uploadedItem.attachmentName || att.filename),
          attachmentPath: String(uploadedItem.attachmentPath),
        });
      }

      zohoStage = "message_submit";
      const sendPath =
        (mode === "reply" || mode === "replyall" || mode === "forward") && body.originalMessageId
          ? `/messages/${encodeURIComponent(String(body.originalMessageId))}`
          : "/messages";

      const payload: Record<string, any> = {
        fromAddress: gate.mailbox.email_address,
        toAddress: toList.join(","),
        subject,
        content: finalOutgoingHtml || plainText || "<p></p>",
        mailFormat: "html",
        askReceipt: "no",
      };
      if (ccList.length > 0) payload.ccAddress = ccList.join(",");
      if (bccList.length > 0) payload.bccAddress = bccList.join(",");
      if (isDraft) payload.mode = "draft";
      if (body.inReplyTo && String(body.inReplyTo).trim()) payload.inReplyTo = String(body.inReplyTo).trim();
      if (uploadedAttachments.length > 0) {
        payload.attachments = uploadedAttachments.map((a) => ({
          storeName: a.storeName,
          attachmentName: a.attachmentName,
          attachmentPath: a.attachmentPath,
        }));
      }
      if (sendPath !== "/messages") {
        if (mode === "reply") payload.action = "reply";
        else if (mode === "replyall") payload.action = "replyall";
        else if (mode === "forward") payload.action = "forward";
      }

      const zRes = await zohoFetch(mailboxId, sendPath, { method: "POST", body: payload });
      const zStatusCode = Number(zRes?.status?.code);
      if ((Number.isFinite(zStatusCode) && zStatusCode >= 400) || (zRes?.data?.errorCode && !zRes?.data?.messageId)) {
        throw new ZohoApiError(
          String(zRes?.data?.moreInfo || zRes?.status?.description || "Zoho Mail rejected message submission."),
          {
            httpStatus: Number.isFinite(zStatusCode) && zStatusCode >= 400 ? zStatusCode : 400,
            providerStatusCode: Number.isFinite(zStatusCode) ? zStatusCode : null,
            providerErrorCode: zRes?.data?.errorCode ? String(zRes.data.errorCode) : null,
            providerDescription: String(zRes?.data?.moreInfo || zRes?.status?.description || "").trim() || null,
            stage: "message_submit",
          }
        );
      }
      providerMessageId = zRes.data?.messageId ? String(zRes.data.messageId) : `zoho_${Date.now()}`;
    }

    if (!isDraft) {
      await query(
        `INSERT INTO email_history (id, user_id, mailbox_id, quote_ref, from_email, to_emails, cc_emails, subject, body_html, attachments, status, provider, message_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'sent','zoho_api',$11)`,
        [
          `mail_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          auth.user.userId,
          mailboxId,
          body.quotation_no ? String(body.quotation_no) : null,
          gate.mailbox.email_address,
          toList.join(", "),
          ccList.join(", "),
          subject,
          finalOutgoingHtml,
          JSON.stringify(regularBuffersToSend.map((a) => ({ filename: a.filename, contentType: a.contentType, sizeBytes: a.buffer.length }))),
          providerMessageId,
        ]
      ).catch(() => {});

      // Mark sent temporary attachments & schedule orphan cleanup for any not still referenced in a saved draft
      const sentTempIds = resolvedTempAttachments.map((t) => t.storageRefId);
      if (sentTempIds.length > 0) {
        await query(
          `UPDATE mail_temp_attachments SET status = 'Sent', updated_at = CURRENT_TIMESTAMP WHERE id = ANY($1::text[])`,
          [sentTempIds]
        ).catch(() => {});
        after(() => {
          void cleanupUnusedMailTempAttachments(sentTempIds).catch(() => {});
        });
      }
    }

    await touchCommunicationActivity(auth.user.id).catch(() => false);

    await logAudit(
      auth.user.userId,
      isDraft ? "MAIL_DRAFT_SYNCED" : "MAIL_SENT_ZOHO_API",
      {
        mailboxId,
        from: gate.mailbox.email_address,
        toCount: toList.length,
        mode,
        providerMessageId,
        inlineCidCount: inlineResult.cidMappings.length,
        regularAttachmentCount: regularBuffersToSend.length,
      },
      { actorName: auth.user.name, module: "mail", recordRef: providerMessageId || mailboxId, outcome: "SUCCESS" }
    );

    return NextResponse.json({
      success: true,
      providerMessageId,
      from: gate.mailbox.email_address,
      inlineAttachmentCount: inlineResult.cidMappings.length,
      regularAttachmentCount: regularBuffersToSend.length,
      verifiedAttachmentSizes: regularBuffersToSend.map((a) => ({ filename: a.filename, bytes: a.buffer.length })),
    });
  } catch (err: any) {
    if (zohoStage === "request_parse") {
      return NextResponse.json({ error: "Invalid email request payload.", code: "INVALID_REQUEST", stage: zohoStage }, { status: 400 });
    }
    const stage = err instanceof ZohoApiError && err.stage ? err.stage : zohoStage;
    const providerErrorCode = err instanceof ZohoApiError ? err.providerErrorCode : null;
    const providerStatusCode = err instanceof ZohoApiError ? err.providerStatusCode : null;
    const providerHttpStatus = err instanceof ZohoApiError ? err.httpStatus : null;
    // Log strictly non-PII diagnostic fields (never addresses, subjects, bodies, filenames, or tokens)
    console.error("Zoho Mail send/draft failed", {
      stage,
      mode: zohoMode,
      providerHttpStatus,
      providerStatusCode,
      providerErrorCode,
    });
    const code =
      stage === "inline_upload" || stage === "attachment_upload"
        ? "ZOHO_UPLOAD_REJECTED"
        : "ZOHO_MESSAGE_REJECTED";
    return NextResponse.json(
      {
        error: err?.message || "Failed to send via Zoho Mail API.",
        code,
        stage,
        providerErrorCode,
        providerStatusCode,
      },
      { status: 502 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await authenticateRequest(req, { requiredPermission: "mail.view" });
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }

  try {
    const body = await req.json();
    const mailboxId = String(body.mailboxId || "").trim();
    const folderId = String(body.folderId || "").trim();
    const messageIds: string[] = Array.isArray(body.messageIds)
      ? body.messageIds.map(String)
      : body.messageId
      ? [String(body.messageId)]
      : [];
    const op = String(body.operation || "").trim();

    if (op === "trustSender" || op === "untrustSender") {
      if (!mailboxId) {
        return NextResponse.json({ error: "mailboxId is required." }, { status: 400 });
      }
      const gate = await authorizeMailboxAction(auth.user, mailboxId, "read");
      if (gate.authorized === false) {
        return NextResponse.json({ error: gate.error }, { status: gate.status });
      }
      const senderEmail = normalizeTrustedSenderEmail(body.senderEmail);
      if (!senderEmail) {
        return NextResponse.json({ error: "A valid senderEmail is required." }, { status: 400 });
      }
      await initDb();
      if (op === "trustSender") {
        await addTrustedSenderForUserMailbox(auth.user.userId, mailboxId, senderEmail);
      } else {
        await removeTrustedSenderForUserMailbox(auth.user.userId, mailboxId, senderEmail);
      }
      await logAudit(
        auth.user.userId,
        op === "trustSender" ? "MAIL_SENDER_TRUSTED" : "MAIL_SENDER_UNTRUSTED",
        { mailboxId, senderEmail },
        { actorName: auth.user.name, module: "mail", recordRef: mailboxId, outcome: "SUCCESS" }
      );
      return NextResponse.json({
        success: true,
        operation: op,
        mailboxId,
        senderEmail,
        senderTrusted: op === "trustSender",
      });
    }

    if (!mailboxId || messageIds.length === 0 || !op) {
      return NextResponse.json({ error: "mailboxId, messageIds, and operation are required." }, { status: 400 });
    }

    const capMap: Record<string, any> = {
      markRead: "read",
      markUnread: "read",
      flag: "read",
      unflag: "read",
      archive: "archive",
      move: "manage_folders",
      trash: "trash",
      restore: "trash",
      spam: "trash",
      notSpam: "trash",
      applyLabel: "manage_labels",
      removeLabel: "manage_labels",
    };
    const gate = await authorizeMailboxAction(auth.user, mailboxId, capMap[op] || "read");
    if (gate.authorized === false) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    if (!isZohoMockEnabled()) {
      const zBody: Record<string, any> = { messageId: messageIds };
      if (op === "markRead") zBody.mode = "markAsRead";
      else if (op === "markUnread") zBody.mode = "markAsUnread";
      else if (op === "flag") { zBody.mode = "setFlag"; zBody.flagid = "1"; }
      else if (op === "unflag") zBody.mode = "removeFlag";
      else if (op === "move" || op === "archive" || op === "trash" || op === "restore" || op === "spam" || op === "notSpam") {
        zBody.mode = op === "spam" ? "markAsSpam" : op === "notSpam" ? "notSpam" : "moveMessage";
        if (body.destFolderId) zBody.destfolderId = String(body.destFolderId);
      } else if (op === "applyLabel" || op === "removeLabel") {
        zBody.mode = op === "applyLabel" ? "applyLabel" : "removeLabel";
        zBody.labelId = [String(body.labelId || "")];
      }

      await zohoFetch(mailboxId, "/updatemessage", { method: "PUT", body: zBody });
    }

    // Update cache only after provider confirms
    if (op === "markRead" || op === "markUnread") {
      await query(
        `UPDATE mail_messages_cache SET is_read = $1 WHERE mailbox_id = $2 AND message_id = ANY($3::text[])`,
        [op === "markRead", mailboxId, messageIds]
      ).catch(() => {});
    } else if (op === "flag" || op === "unflag") {
      await query(
        `UPDATE mail_messages_cache SET is_starred = $1 WHERE mailbox_id = $2 AND message_id = ANY($3::text[])`,
        [op === "flag", mailboxId, messageIds]
      ).catch(() => {});
    } else if (op === "trash" || op === "archive" || op === "move") {
      await query(
        `DELETE FROM mail_messages_cache WHERE mailbox_id = $1 AND folder_id = $2 AND message_id = ANY($3::text[])`,
        [mailboxId, folderId, messageIds]
      ).catch(() => {});
    }

    if (["trash", "spam"].includes(op)) {
      await touchCommunicationActivity(auth.user.id).catch(() => false);
      await logAudit(
        auth.user.userId,
        `MAIL_${op.toUpperCase()}`,
        { mailboxId, count: messageIds.length },
        { actorName: auth.user.name, module: "mail", recordRef: mailboxId, outcome: "SUCCESS" }
      );
    }

    return NextResponse.json({ success: true, operation: op, count: messageIds.length });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to execute mailbox operation." }, { status: 502 });
  }
}
