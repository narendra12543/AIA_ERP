import type { CompanyInfo } from "./types";
import { formatIsoToDdMmYyyy, inr } from "./vba-engine";
import { formatLegalBranding } from "./branding";

export interface DeliveryChallanLineItem {
  order_item_id?: string;
  description: string;
  hsn?: string;
  ordered_qty?: number;
  prev_dispatched_qty?: number;
  qty: number;
  remaining_qty?: number;
  unit?: string;
  rate?: number;
  approx_value?: number;
}

export interface DeliveryChallanRecord {
  id?: string;
  company_id?: string;
  challan_no?: string;
  challan_type?: string;
  finance_order_id?: string | null;
  order_no?: string | null;
  project_name?: string | null;
  invoice_no?: string | null;
  fy_code?: string | null;
  challan_date?: string | null;
  client_name?: string;
  consignee_name?: string;
  consignee_gstin?: string;
  delivery_address?: string;
  place_of_supply?: string;
  purpose?: string;
  consignor_snapshot?: any;
  transporter?: string;
  vehicle_no?: string;
  lr_no?: string;
  eway_bill_no?: string;
  taxable_value?: number;
  tax_amount?: number;
  items?: DeliveryChallanLineItem[];
  remarks?: string;
  authorized_signatory?: string;
  acknowledgment_name?: string;
  acknowledgment_date?: string | null;
  acknowledgment_attachments?: any[];
  status?: string;
  created_at?: string;
}

export function escapeChallanHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveChallanConsignor(
  challan: DeliveryChallanRecord,
  company: Partial<CompanyInfo>
) {
  const snap =
    challan.consignor_snapshot && typeof challan.consignor_snapshot === "object"
      ? challan.consignor_snapshot
      : {};
  return {
    name: String(snap.name || company.name || "AVEN INDUSTRIAL AUTOMATION"),
    legal_name: String(
      snap.legal_name || company.legal_name || snap.name || company.name || "AVEN INDUSTRIAL AUTOMATION"
    ),
    tagline: String(snap.tagline || company.tagline || ""),
    address: String(snap.address || company.address || ""),
    phone: String(snap.phone || company.phone || ""),
    email: String(snap.email || company.email || ""),
    gstin: String(snap.gstin || company.gstin || ""),
    pan: String(snap.pan || company.pan || ""),
    state: String(snap.state || company.state || ""),
    logoUrl: String(
      snap.logo_url ||
        snap.logoUrl ||
        company.logo_url ||
        (!challan.company_id || challan.company_id === "primary" ? "/assets/logo.png" : "")
    ),
  };
}

export function normalizeChallanItems(
  challan: DeliveryChallanRecord
): DeliveryChallanLineItem[] {
  const raw = Array.isArray(challan.items) ? challan.items : [];
  if (raw.length === 0) {
    return [
      {
        description: challan.purpose || "Industrial Automation Material",
        hsn: "-",
        ordered_qty: 1,
        prev_dispatched_qty: 0,
        qty: 1,
        remaining_qty: 0,
        unit: "Set",
        approx_value: Number(challan.taxable_value || 0),
      },
    ];
  }
  return raw.map((it: any) => {
    const qty = Math.max(0, Number(it.qty ?? it.dispatch_qty ?? 0));
    const ordered =
      it.ordered_qty !== undefined && it.ordered_qty !== null ? Number(it.ordered_qty) : undefined;
    const prev =
      it.prev_dispatched_qty !== undefined && it.prev_dispatched_qty !== null
        ? Number(it.prev_dispatched_qty)
        : 0;
    const remaining =
      it.remaining_qty !== undefined && it.remaining_qty !== null
        ? Number(it.remaining_qty)
        : ordered !== undefined
        ? Math.max(0, ordered - prev - qty)
        : undefined;
    const rate = Number(it.rate || 0);
    const approx =
      it.approx_value !== undefined && it.approx_value !== null
        ? Number(it.approx_value)
        : it.amount !== undefined && it.amount !== null
        ? Number(it.amount)
        : rate > 0
        ? Math.round(rate * qty * 100) / 100
        : 0;
    return {
      order_item_id: it.order_item_id || undefined,
      description: String(it.description || it.name || it.product_name || "Material Item"),
      hsn: String(it.hsn || "-"),
      ordered_qty: ordered,
      prev_dispatched_qty: prev,
      qty,
      remaining_qty: remaining,
      unit: String(it.unit || "Nos"),
      rate,
      approx_value: approx,
    };
  });
}

/**
 * Pure HTML string generator matching the approved PurchaseOrder visual template
 * for server-side Chromium binary PDF rendering (/api/challans?action=pdf).
 */
export function renderDeliveryChallanA4Html(
  challan: DeliveryChallanRecord,
  company: Partial<CompanyInfo>
): string {
  const consignor = resolveChallanConsignor(challan, company);
  const items = normalizeChallanItems(challan);
  const itemsApproxSum = items.reduce((acc, it) => acc + Number(it.approx_value || 0), 0);
  const taxableValue =
    Number(challan.taxable_value || 0) > 0 ? Number(challan.taxable_value) : itemsApproxSum;
  const taxRefAmount = Number(challan.tax_amount || 0);
  const totalConsignmentValue = taxableValue + taxRefAmount;
  const rawDate =
    String(challan.challan_date || challan.created_at || "").slice(0, 10) ||
    new Date().toISOString().slice(0, 10);
  const formattedDate = formatIsoToDdMmYyyy(rawDate);
  const brandingTag = formatLegalBranding(consignor.tagline);
  const totalDispatchQty = items.reduce((s, it) => s + Number(it.qty || 0), 0);

  const itemRowsHtml = items
    .map(
      (it, idx) => `
      <tr style="page-break-inside:avoid;break-inside:avoid;">
        <td style="text-align:center;font-weight:bold;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${idx + 1}</td>
        <td style="text-align:left;padding:4px 8px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;font-weight:bold;font-size:8.8px;line-height:1.3;">${escapeChallanHtml(it.description)}</td>
        <td style="text-align:center;font-family:monospace;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${escapeChallanHtml(it.hsn || "-")}</td>
        <td style="text-align:center;font-family:monospace;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${it.ordered_qty !== undefined ? escapeChallanHtml(it.ordered_qty) : "-"}</td>
        <td style="text-align:center;font-family:monospace;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${it.ordered_qty !== undefined ? escapeChallanHtml(Number(it.prev_dispatched_qty || 0)) : "-"}</td>
        <td style="text-align:center;font-weight:bold;font-family:monospace;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${escapeChallanHtml(it.qty)}</td>
        <td style="text-align:center;font-family:monospace;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${it.remaining_qty !== undefined ? escapeChallanHtml(it.remaining_qty) : "-"}</td>
        <td style="text-align:center;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;vertical-align:middle;">${escapeChallanHtml(it.unit || "Nos")}</td>
        <td style="text-align:right;font-family:monospace;font-weight:bold;padding:4px 6px;border-bottom:1px solid #000000;vertical-align:middle;">${it.approx_value ? escapeChallanHtml(inr.format(it.approx_value)) : "-"}</td>
      </tr>`
    )
    .join("");

  const logoHtml = consignor.logoUrl
    ? `<img src="${escapeChallanHtml(consignor.logoUrl)}" alt="${escapeChallanHtml(consignor.name)}" style="width:48px;height:auto;max-height:48px;object-fit:contain;display:block;flex-shrink:0;" />`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Delivery Challan - ${escapeChallanHtml(challan.challan_no || "DC")}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; background: #ffffff; color: #000000; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    table { border-collapse: collapse; }
  </style>
</head>
<body>
  <div style="width:100%;background:#ffffff;color:#000000;">
    <div style="text-align:center;font-weight:900;font-size:14px;letter-spacing:1px;color:#000000;text-transform:uppercase;margin-bottom:6px;">DELIVERY CHALLAN</div>

    <div style="border:1px solid #000000;width:100%;background:#ffffff;">
      <div style="display:flex;flex-direction:row;border-bottom:1px solid #000000;">
        <div style="flex:1;padding:7px 10px;border-right:1px solid #000000;font-size:8.5px;line-height:1.35;display:flex;gap:10px;align-items:flex-start;">
          ${logoHtml}
          <div style="min-width:0;flex:1;">
            <span style="font-size:7.5px;font-weight:bold;text-transform:uppercase;color:#444;display:block;">CONSIGNOR (ISSUED BY):</span>
            <div style="font-weight:900;font-size:11px;text-transform:uppercase;">${escapeChallanHtml(consignor.name)}</div>
            ${brandingTag ? `<div style="font-weight:700;font-size:8.5px;color:#222;">${escapeChallanHtml(brandingTag)}</div>` : ""}
            ${consignor.address ? `<div>${escapeChallanHtml(consignor.address)}</div>` : ""}
            <div>${[consignor.phone ? `Phone: ${escapeChallanHtml(consignor.phone)}` : "", consignor.email ? `Email: ${escapeChallanHtml(consignor.email)}` : ""].filter(Boolean).join(" | ")}</div>
            <div>${[consignor.gstin ? `GSTIN: <span style="font-family:monospace;">${escapeChallanHtml(consignor.gstin)}</span>` : "", consignor.pan ? `PAN: <span style="font-family:monospace;">${escapeChallanHtml(consignor.pan)}</span>` : "", consignor.state ? `State: ${escapeChallanHtml(consignor.state)}` : ""].filter(Boolean).join(" | ")}</div>
          </div>
        </div>
        <div style="width:215px;flex-shrink:0;font-size:8.5px;font-weight:600;display:flex;flex-direction:column;">
          <div style="padding:5px 8px;border-bottom:1px solid #000000;">
            <span style="font-size:7.5px;display:block;color:#444;">CHALLAN NUMBER</span>
            <strong style="font-size:10px;font-family:monospace;">${escapeChallanHtml(challan.challan_no || "DC-DRAFT")}</strong>
          </div>
          <div style="padding:5px 8px;border-bottom:1px solid #000000;">
            <span style="font-size:7.5px;display:block;color:#444;">CHALLAN DATE &amp; STATUS</span>
            <strong style="font-size:9.5px;font-family:monospace;">${escapeChallanHtml(formattedDate)} (${escapeChallanHtml(challan.status || "Issued")})</strong>
          </div>
          <div style="padding:5px 8px;flex:1;">
            <span style="font-size:7.5px;display:block;color:#444;">ORDER / INVOICE REF</span>
            <strong style="font-size:9px;font-family:monospace;">${escapeChallanHtml(challan.order_no || challan.invoice_no || "Independent Movement")}</strong>
          </div>
        </div>
      </div>

      <div style="display:flex;flex-direction:row;border-bottom:1px solid #000000;background:#ffffff;">
        <div style="flex:1;padding:7px 10px;border-right:1px solid #000000;font-size:8.8px;line-height:1.4;">
          <span style="font-size:8px;font-weight:bold;text-transform:uppercase;color:#111111;letter-spacing:0.2px;display:block;">CONSIGNEE (DELIVER TO):</span>
          <div style="font-weight:800;font-size:10px;margin-top:2px;color:#000000;">${escapeChallanHtml(challan.consignee_name || challan.client_name || "Consignee Name")}</div>
          <div style="color:#111111;margin-top:1.5px;">Address: ${escapeChallanHtml(challan.delivery_address || "-")}</div>
          <div style="color:#111111;margin-top:1.5px;">GSTIN: <span style="font-family:monospace;">${escapeChallanHtml(challan.consignee_gstin || "Unregistered / B2C")}</span> | Place of Supply: ${escapeChallanHtml(challan.place_of_supply || "-")}</div>
        </div>
        <div style="width:215px;flex-shrink:0;padding:7px 10px;font-size:8.5px;line-height:1.45;">
          <span style="font-size:8px;font-weight:bold;text-transform:uppercase;color:#111111;display:block;">DISPATCH &amp; TRANSPORT:</span>
          <div><strong>Purpose:</strong> ${escapeChallanHtml(challan.purpose || "Material movement for installation")}</div>
          <div><strong>Transporter:</strong> ${escapeChallanHtml(challan.transporter || "Direct / Self")}</div>
          <div><strong>Vehicle No:</strong> <span style="font-family:monospace;">${escapeChallanHtml(challan.vehicle_no || "-")}</span></div>
          <div><strong>LR / E-Way Ref:</strong> <span style="font-family:monospace;">${escapeChallanHtml([challan.lr_no, challan.eway_bill_no].filter(Boolean).join(" / ") || "-")}</span></div>
        </div>
      </div>

      <table style="font-size:8.5px;border-collapse:collapse;width:100%;border:none;">
        <thead>
          <tr style="background:#000000;color:#ffffff;font-weight:bold;text-align:center;font-size:7.8px;height:22px;">
            <th style="width:26px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">#</th>
            <th style="text-align:left;padding:4px 8px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Item Description</th>
            <th style="width:62px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">HSN/SAC</th>
            <th style="width:52px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Ordered</th>
            <th style="width:58px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Prev Disp.</th>
            <th style="width:56px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Dispatch</th>
            <th style="width:52px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Balance</th>
            <th style="width:38px;padding:4px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Unit</th>
            <th style="width:78px;text-align:right;padding:4px 6px;border-bottom:1px solid #000000;">Approx Value</th>
          </tr>
        </thead>
        <tbody>
          ${itemRowsHtml}
          <tr style="font-weight:bold;background:#ffffff;page-break-inside:avoid;break-inside:avoid;">
            <td colspan="5" style="text-align:left;padding:4.5px 8px;border-right:1px solid #000000;border-bottom:1px solid #000000;">Total Dispatch Quantity / Consignment Subtotal</td>
            <td style="text-align:center;font-family:monospace;padding:4.5px 2px;border-right:1px solid #000000;border-bottom:1px solid #000000;">${escapeChallanHtml(totalDispatchQty)}</td>
            <td colspan="2" style="border-right:1px solid #000000;border-bottom:1px solid #000000;"></td>
            <td style="text-align:right;font-family:monospace;padding:4.5px 6px;border-bottom:1px solid #000000;">${escapeChallanHtml(inr.format(taxableValue))}</td>
          </tr>
        </tbody>
      </table>

      <div style="display:flex;flex-direction:row;border-bottom:1px solid #000000;page-break-inside:avoid;break-inside:avoid;">
        <div style="flex:1;padding:6px 10px;border-right:1px solid #000000;font-size:8px;line-height:1.4;">
          <strong style="font-size:8px;text-transform:uppercase;color:#222;display:block;margin-bottom:2px;">STATUTORY DECLARATION &amp; REMARKS:</strong>
          <div>1. Movement is not by way of sale unless covered under a linked Tax Invoice.</div>
          <div>2. Not a Tax Invoice; no Input Tax Credit can be claimed on this Delivery Challan.</div>
          ${challan.remarks ? `<div style="margin-top:3px;"><strong>Remarks:</strong> ${escapeChallanHtml(challan.remarks)}</div>` : ""}
        </div>
        <div style="width:215px;flex-shrink:0;font-size:8.5px;">
          <table style="width:100%;height:100%;font-size:8.3px;border-collapse:collapse;">
            <tbody>
              <tr>
                <td style="padding:4px 8px;border-bottom:1px solid #000000;">Taxable Value</td>
                <td style="text-align:right;font-family:monospace;padding:4px 8px;border-bottom:1px solid #000000;">${escapeChallanHtml(inr.format(taxableValue))}</td>
              </tr>
              <tr>
                <td style="padding:4px 8px;border-bottom:1px solid #000000;">GST Reference (DC)</td>
                <td style="text-align:right;font-family:monospace;padding:4px 8px;border-bottom:1px solid #000000;">${escapeChallanHtml(inr.format(taxRefAmount))}</td>
              </tr>
              <tr style="font-weight:bold;">
                <td style="padding:4px 8px;font-size:9px;">Total Value</td>
                <td style="text-align:right;font-family:monospace;padding:4px 8px;font-size:9px;">${escapeChallanHtml(inr.format(totalConsignmentValue))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div style="display:flex;flex-direction:row;font-size:8.5px;page-break-inside:avoid;break-inside:avoid;">
        <div style="flex:1;padding:6px 10px;border-right:1px solid #000000;line-height:1.45;display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="font-weight:900;font-size:8.5px;">RECEIVER ACKNOWLEDGMENT (SITE / CONSIGNEE)</div>
            <div style="font-size:7.8px;color:#333;margin-top:2px;">Received goods in good condition &amp; correct quantity as listed above.</div>
          </div>
          <div style="margin-top:20px;display:flex;justify-content:space-between;font-size:8px;gap:12px;">
            <span>Name: ${escapeChallanHtml(challan.acknowledgment_name || "______________________")}</span>
            <span>Date &amp; Stamp: ${escapeChallanHtml(challan.acknowledgment_date ? formatIsoToDdMmYyyy(String(challan.acknowledgment_date).slice(0, 10)) : "________________")}</span>
          </div>
        </div>
        <div style="width:215px;flex-shrink:0;padding:6px 10px;display:flex;flex-direction:column;justify-content:space-between;align-items:center;text-align:center;">
          <div style="font-weight:900;font-size:8.8px;">For ${escapeChallanHtml(consignor.legal_name)}</div>
          <div style="height:36px;"></div>
          <div style="font-weight:bold;font-size:8.2px;">Authorized Signatory</div>
        </div>
      </div>
    </div>

    <div style="margin-top:3mm;text-align:center;font-size:8pt;color:#555555;">
      This is a system-generated delivery challan.
    </div>
  </div>
</body>
</html>`;
}
