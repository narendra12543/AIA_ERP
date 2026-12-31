import { NextRequest, NextResponse } from "next/server";
import puppeteer from "puppeteer-core";
import fs from "fs";
import { authenticateRequest } from "@/lib/auth";
import { canAccessFinance, hasPermission, isCanonicalAdminSubject } from "@/lib/permissions";
import { getPaymentReceiptData } from "@/lib/finance-insights";

export const dynamic = "force-dynamic";

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtINR(n: number): string {
  return Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function resolveChromePath(): string | null {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return null;
}

function buildReceiptHtml(data: Awaited<ReturnType<typeof getPaymentReceiptData>>): string {
  if (!data) return "";
  const statusBadge = data.isReversed
    ? `<span style="background:#FEE2E2;color:#991B1B;border:1px solid #FCA5A5;padding:3px 10px;border-radius:4px;font-size:10px;font-weight:700;letter-spacing:0.06em;">REVERSED</span>`
    : data.isFinalPosted
    ? `<span style="background:#ECFDF5;color:#065F46;border:1px solid #6EE7B7;padding:3px 10px;border-radius:4px;font-size:10px;font-weight:700;letter-spacing:0.06em;">POSTED</span>`
    : `<span style="background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;padding:3px 10px;border-radius:4px;font-size:10px;font-weight:700;letter-spacing:0.06em;">PREVIEW — NOT POSTED</span>`;

  const allocRows =
    data.allocations.length > 0
      ? data.allocations
          .map(
            (a) => `<tr>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6EC;">${escHtml(a.invoiceNo)}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6EC;text-align:right;font-variant-numeric:tabular-nums;">&#8377;${fmtINR(a.allocatedAmount)}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6EC;text-align:right;font-variant-numeric:tabular-nums;">&#8377;${fmtINR(a.tdsAmount)}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6EC;text-align:right;font-variant-numeric:tabular-nums;">&#8377;${fmtINR(a.remainingBalance)}</td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="4" style="padding:8px 10px;color:#62676D;font-style:italic;border-bottom:1px solid #E2E6EC;">No invoice-specific allocation recorded (on-account / advance against order ${escHtml(data.orderNo)}).</td></tr>`;

  const watermark = data.isReversed
    ? `<div style="position:fixed;top:40%;left:18%;transform:rotate(-28deg);font-size:64px;font-weight:800;color:rgba(185,28,28,0.10);letter-spacing:0.15em;pointer-events:none;z-index:0;">REVERSED</div>`
    : !data.isFinalPosted
    ? `<div style="position:fixed;top:40%;left:12%;transform:rotate(-28deg);font-size:52px;font-weight:800;color:rgba(146,64,14,0.10);letter-spacing:0.12em;pointer-events:none;z-index:0;">NOT POSTED</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Payment Receipt — ${escHtml(data.receiptNo)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #17191C; background: #FFFFFF; font-size: 12px; line-height: 1.45; }
  .sheet { position: relative; max-width: 760px; margin: 0 auto; border: 1px solid #AAB1BA; border-radius: 6px; overflow: hidden; background: #FFFFFF; }
  .hdr { background: linear-gradient(135deg, #17191C 0%, #262B31 100%); color: #FFFFFF; padding: 18px 22px; display: flex; justify-content: space-between; align-items: flex-start; }
  .band { background: #F4F6F8; border-bottom: 1px solid #D1D5DB; padding: 10px 22px; display: flex; justify-content: space-between; align-items: center; }
  .body { padding: 18px 22px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; margin-bottom: 14px; }
  .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #62676D; font-weight: 600; }
  .val { font-size: 12.5px; color: #17191C; font-weight: 600; margin-top: 2px; }
  .amt-box { background: linear-gradient(180deg, #F8FAFC 0%, #EEF1F5 100%); border: 1px solid #AAB1BA; border-radius: 5px; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
  .amt-num { font-size: 20px; font-weight: 800; color: #080808; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11.5px; }
  th { background: #F1F4F8; color: #374151; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; padding: 7px 10px; text-align: left; border-top: 1px solid #CBD5E1; border-bottom: 1px solid #CBD5E1; }
  .ftr { border-top: 1px solid #D1D5DB; padding: 14px 22px; display: flex; justify-content: space-between; align-items: flex-end; background: #FAFBFC; font-size: 10.5px; color: #62676D; }
</style>
</head>
<body>
${watermark}
<div class="sheet">
  <div class="hdr">
    <div>
      <div style="font-size:17px;font-weight:800;letter-spacing:0.03em;">${escHtml(data.company.name)}</div>
      ${data.company.legalName && data.company.legalName !== data.company.name ? `<div style="font-size:11px;opacity:0.85;margin-top:2px;">${escHtml(data.company.legalName)}</div>` : ""}
      ${data.company.address ? `<div style="font-size:10.5px;opacity:0.78;margin-top:4px;max-width:380px;">${escHtml(data.company.address)}</div>` : ""}
      <div style="font-size:10.5px;opacity:0.85;margin-top:4px;">
        ${data.company.gstin ? `GSTIN: ${escHtml(data.company.gstin)}` : ""}${data.company.pan ? ` &nbsp;|&nbsp; PAN: ${escHtml(data.company.pan)}` : ""}
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:11px;letter-spacing:0.12em;opacity:0.75;text-transform:uppercase;">Payment Receipt</div>
      <div style="font-size:15px;font-weight:700;margin-top:3px;">${escHtml(data.receiptNo)}</div>
      <div style="font-size:11px;opacity:0.85;margin-top:2px;">Date: ${escHtml(data.receiptDate)}</div>
    </div>
  </div>
  <div class="band">
    <div style="font-size:11px;color:#374151;font-weight:600;">Order Ref: ${escHtml(data.orderNo)}${data.projectName ? ` &middot; ${escHtml(data.projectName)}` : ""}</div>
    <div>${statusBadge}</div>
  </div>
  <div class="body">
    <div class="grid">
      <div><div class="lbl">Received From</div><div class="val">${escHtml(data.customerName)}</div></div>
      <div><div class="lbl">Payment Mode / Type</div><div class="val">${escHtml(data.paymentMode)} &middot; ${escHtml(data.paymentType)}</div></div>
      <div><div class="lbl">UTR / Cheque Reference</div><div class="val">${escHtml(data.referenceNo)}</div></div>
      <div><div class="lbl">Deposit Account</div><div class="val">${escHtml(data.accountName)}</div></div>
    </div>
    <div class="amt-box">
      <div>
        <div class="lbl">Amount Received</div>
        <div style="font-size:11px;color:#374151;margin-top:3px;">${escHtml(data.amountInWords)}</div>
      </div>
      <div class="amt-num">&#8377;${fmtINR(data.amountReceived)}</div>
    </div>
    ${(data.tdsAmount > 0 || data.retentionAmount > 0 || data.unallocatedBalance > 0) ? `
    <div class="grid" style="background:#F8FAFC;border:1px solid #E2E6EC;border-radius:4px;padding:8px 12px;">
      <div><div class="lbl">TDS Deducted</div><div class="val">&#8377;${fmtINR(data.tdsAmount)}</div></div>
      <div><div class="lbl">Retention</div><div class="val">&#8377;${fmtINR(data.retentionAmount)}</div></div>
      <div><div class="lbl">Unallocated Advance</div><div class="val">&#8377;${fmtINR(data.unallocatedBalance)}</div></div>
    </div>` : ""}
    <div style="margin-top:10px;">
      <div class="lbl" style="margin-bottom:4px;">Invoice-Wise Allocation</div>
      <table>
        <thead>
          <tr>
            <th>Invoice No</th>
            <th style="text-align:right;">Allocated</th>
            <th style="text-align:right;">TDS</th>
            <th style="text-align:right;">Remaining Balance</th>
          </tr>
        </thead>
        <tbody>${allocRows}</tbody>
      </table>
    </div>
    ${data.notes ? `<div style="margin-top:12px;"><div class="lbl">Remarks</div><div style="font-size:11.5px;color:#374151;margin-top:2px;">${escHtml(data.notes)}</div></div>` : ""}
  </div>
  <div class="ftr">
    <div>
      <div>This is a computer-generated payment receipt.</div>
      ${data.isReversed ? `<div style="color:#991B1B;font-weight:600;margin-top:2px;">Status: REVERSED${data.reversalOfId ? ` (Ref: ${escHtml(data.reversalOfId)})` : ""}</div>` : ""}
    </div>
    <div style="text-align:right;">
      <div style="height:28px;"></div>
      <div style="border-top:1px solid #AAB1BA;padding-top:4px;color:#17191C;font-weight:600;min-width:160px;">Authorised Signatory</div>
    </div>
  </div>
</div>
</body>
</html>`;
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (
    !isCanonicalAdminSubject(auth.user) &&
    !canAccessFinance(auth.user) &&
    !hasPermission(auth.user, "finance.payments") &&
    !hasPermission(auth.user, "finance.reports")
  ) {
    return NextResponse.json({ error: "Forbidden: Payment receipt access denied." }, { status: 403 });
  }

  const paymentId = String(req.nextUrl.searchParams.get("paymentId") || "").trim();
  const format = String(req.nextUrl.searchParams.get("format") || "pdf").toLowerCase();
  if (!paymentId) {
    return NextResponse.json({ error: "paymentId is required." }, { status: 400 });
  }

  const data = await getPaymentReceiptData(paymentId);
  if (!data) {
    return NextResponse.json({ error: "Payment not found." }, { status: 404 });
  }

  const html = buildReceiptHtml(data);
  if (format === "html") {
    return new NextResponse(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (!data.isFinalPosted && !data.isReversed) {
    return NextResponse.json(
      { error: "Only confirmed Posted or Reversed payments can generate a final receipt PDF." },
      { status: 409 }
    );
  }

  const execPath = resolveChromePath();
  if (!execPath) {
    return NextResponse.json({ error: "PDF renderer unavailable on this host. Use HTML Preview / Print." }, { status: 503 });
  }

  let browser: any = null;
  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: execPath,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0" });
    const pdfBuf: Buffer = await page.pdf({ format: "A4", printBackground: true });
    const safeName = data.receiptNo.replace(/[^A-Za-z0-9_-]/g, "_");
    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Receipt_${safeName}.pdf"`,
        "Cache-Control": "no-store",
        "X-Receipt-Status": data.status,
      },
    });
  } catch (err: any) {
    console.error("[GET /api/finance/receipt-pdf] error:", err?.message || err);
    return NextResponse.json({ error: "Failed to generate receipt PDF." }, { status: 500 });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
