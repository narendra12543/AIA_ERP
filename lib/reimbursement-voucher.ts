import { renderHtmlToPdfBuffer } from "./vector-pdf";
import type { CompanyInfo } from "./types";

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtInr(n: unknown): string {
  return `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function numToWordsUnder100(n: number): string {
  if (n < 20) return ONES[n] || "";
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`.trim();
}

function numToWordsIndian(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return "Zero";
  let n = Math.floor(num);
  const parts: string[] = [];
  if (n >= 10000000) {
    parts.push(`${numToWordsIndian(Math.floor(n / 10000000))} Crore`);
    n %= 10000000;
  }
  if (n >= 100000) {
    parts.push(`${numToWordsUnder100(Math.floor(n / 100000))} Lakh`);
    n %= 100000;
  }
  if (n >= 1000) {
    parts.push(`${numToWordsUnder100(Math.floor(n / 1000))} Thousand`);
    n %= 1000;
  }
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n > 0) parts.push(numToWordsUnder100(n));
  return parts.join(" ").trim();
}

export function amountInWordsInr(amount: number): string {
  const rounded = Math.round((Number(amount) || 0) * 100);
  const rupees = Math.floor(rounded / 100);
  const paise = rounded % 100;
  const rText = `Rupees ${numToWordsIndian(rupees)}`;
  return paise > 0 ? `${rText} and ${numToWordsUnder100(paise)} Paise Only` : `${rText} Only`;
}

export interface ReimbursementVoucherItem {
  claimNo: string;
  expenseDate: string;
  category: string;
  description: string;
  approvedAmount: number;
  allocatedAmount: number;
}

export interface ReimbursementVoucherPdfInput {
  company: Partial<CompanyInfo>;
  voucherNo: string;
  paymentDate: string;
  fyCode: string;
  employeeName: string;
  employeeCode: string;
  department?: string;
  payingAccountName: string;
  paymentMode: string;
  referenceNo?: string | null;
  settlementStatus: string;
  voucherStatus: string;
  recordedBy: string;
  acknowledgedByEmployee: boolean;
  acknowledgedAt?: string | null;
  acknowledgmentNote?: string | null;
  notes?: string | null;
  items: ReimbursementVoucherItem[];
  totalAmount: number;
}

export async function generateReimbursementVoucherPdf(input: ReimbursementVoucherPdfInput): Promise<Buffer> {
  const c = input.company || {};
  const logoHtml = c.logo_url
    ? `<img src="${escHtml(c.logo_url)}" alt="${escHtml(c.name || "AVEN")}" style="height:44px;width:auto;object-fit:contain;" />`
    : `<div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;">${escHtml(c.name || "AVEN360")}</div>`;

  const rowsHtml = input.items
    .map(
      (it, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td style="font-family:monospace;font-size:10px;">${escHtml(it.claimNo)}</td>
        <td>${escHtml(it.expenseDate)}</td>
        <td>${escHtml(it.category)}</td>
        <td>${escHtml(it.description || "Business expense reimbursement")}</td>
        <td style="text-align:right;">${fmtInr(it.approvedAmount)}</td>
        <td style="text-align:right;font-weight:700;">${fmtInr(it.allocatedAmount)}</td>
      </tr>`
    )
    .join("");

  const ackLine = input.acknowledgedByEmployee
    ? `Acknowledged by ${escHtml(input.employeeName)} on ${escHtml(String(input.acknowledgedAt || "").slice(0, 19).replace("T", " "))}${input.acknowledgmentNote ? ` (${escHtml(input.acknowledgmentNote)})` : ""}`
    : "Pending employee receipt acknowledgment";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4 portrait; margin: 14mm 12mm 16mm 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111827; font-size: 11px; line-height: 1.45; margin: 0; }
  .box { border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111827; padding-bottom: 10px; margin-bottom: 12px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  th, td { border: 1px solid #d1d5db; padding: 6px 7px; font-size: 10.5px; vertical-align: top; }
  th { background: #f3f4f6; font-weight: 700; text-align: left; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 9.5px; font-weight: 700; border: 1px solid #111827; }
  .sigs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; margin-top: 26px; page-break-inside: avoid; }
  .sig-box { border-top: 1px solid #6b7280; padding-top: 5px; font-size: 10px; text-align: center; }
</style>
</head>
<body>
  <div class="hdr">
    <div style="display:flex;gap:12px;align-items:center;">
      ${logoHtml}
      <div>
        <div style="font-size:15px;font-weight:800;">${escHtml(c.name || "AVEN INDUSTRIAL AUTOMATION")}</div>
        ${c.tagline ? `<div style="font-size:10px;color:#4b5563;">${escHtml(c.tagline)}</div>` : ""}
        <div style="font-size:9.5px;color:#4b5563;">${escHtml(c.address || "")}</div>
        <div style="font-size:9.5px;color:#374151;">GSTIN: ${escHtml(c.gstin || "N/A")} | Phone: ${escHtml(c.phone || "")} | Email: ${escHtml(c.email || "")}</div>
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:14px;font-weight:800;letter-spacing:0.03em;">REIMBURSEMENT VOUCHER</div>
      <div style="font-family:monospace;font-size:12px;font-weight:700;margin-top:2px;">${escHtml(input.voucherNo)}</div>
      <div style="font-size:10px;color:#4b5563;">FY: ${escHtml(input.fyCode)} | Date: ${escHtml(input.paymentDate)}</div>
      <div style="margin-top:4px;"><span class="badge">${escHtml(input.voucherStatus)} / ${escHtml(input.settlementStatus)}</span></div>
    </div>
  </div>

  <div class="meta-grid">
    <div class="box" style="margin-bottom:0;">
      <div style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:#6b7280;margin-bottom:4px;">Employee Details</div>
      <div><strong>Name:</strong> ${escHtml(input.employeeName)}</div>
      <div><strong>Employee ID:</strong> ${escHtml(input.employeeCode || "N/A")}</div>
      ${input.department ? `<div><strong>Department:</strong> ${escHtml(input.department)}</div>` : ""}
      <div><strong>Employee Acknowledgment:</strong> ${ackLine}</div>
    </div>
    <div class="box" style="margin-bottom:0;">
      <div style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:#6b7280;margin-bottom:4px;">Payment Details</div>
      <div><strong>Paying Account:</strong> ${escHtml(input.payingAccountName)}</div>
      <div><strong>Payment Mode:</strong> ${escHtml(input.paymentMode)}</div>
      <div><strong>UTR / Reference:</strong> ${escHtml(input.referenceNo || "—")}</div>
      <div><strong>Authorized By:</strong> ${escHtml(input.recordedBy)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th style="width:110px;">Claim Ref</th>
        <th style="width:78px;">Expense Date</th>
        <th style="width:95px;">Category</th>
        <th>Particulars / Business Purpose</th>
        <th style="width:88px;text-align:right;">Approved</th>
        <th style="width:92px;text-align:right;">Paid Here</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr>
        <td colspan="6" style="text-align:right;font-weight:800;background:#f9fafb;">TOTAL REIMBURSEMENT PAID</td>
        <td style="text-align:right;font-weight:800;font-size:12px;background:#f9fafb;">${fmtInr(input.totalAmount)}</td>
      </tr>
    </tbody>
  </table>

  <div class="box" style="margin-top:10px;">
    <div><strong>Amount in Words:</strong> ${escHtml(amountInWordsInr(input.totalAmount))}</div>
    ${input.notes ? `<div style="margin-top:4px;"><strong>Remarks:</strong> ${escHtml(input.notes)}</div>` : ""}
  </div>

  <div class="sigs">
    <div class="sig-box">Prepared & Paid By<br/><strong>${escHtml(input.recordedBy)}</strong></div>
    <div class="sig-box">Accounts Verification<br/><strong>Authorized Signatory</strong></div>
    <div class="sig-box">Employee Receipt<br/><strong>${escHtml(input.employeeName)}</strong> (${input.acknowledgedByEmployee ? "Acknowledged" : "Pending"})</div>
  </div>
</body>
</html>`;

  return renderHtmlToPdfBuffer(html, {
    landscape: false,
    displayHeaderFooter: true,
    marginMm: { top: "10mm", right: "10mm", bottom: "14mm", left: "10mm" },
  });
}
