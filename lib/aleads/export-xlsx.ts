import ExcelJS from "exceljs";
import type { ALeadsBrand } from "./types";

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function sanitizeSpreadsheetCell(value: unknown, allowE164Phone = false): string {
  const s = String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  if (!s) return "";
  if (allowE164Phone && /^\+\d{6,16}$/.test(s)) {
    return s;
  }
  if (FORMULA_PREFIX.test(s)) {
    return `'${s}`;
  }
  return s;
}

export interface ALeadsExportInput {
  brand: ALeadsBrand;
  companyName: string;
  searchLocation?: string;
  searchKeyword?: string;
  rows: any[];
  contacts?: any[];
  searches?: any[];
  excludedRestrictedCount?: number;
}

function buildContactPersonDept(r: any): string {
  const person = sanitizeSpreadsheetCell(r.primary_contact_person || "");
  const dept = sanitizeSpreadsheetCell(r.primary_department || "");
  if (person && dept && person.toLowerCase() !== dept.toLowerCase()) return `${person} (${dept})`;
  return person || dept || "";
}

function buildAlternateContact(r: any): string {
  const altPhone = sanitizeSpreadsheetCell(r.alternate_phone || "", true);
  const altEmail = sanitizeSpreadsheetCell(r.alternate_email || "");
  return [altPhone, altEmail].filter(Boolean).join(" | ");
}

function buildSourceLabel(r: any): string {
  const raw = sanitizeSpreadsheetCell(r.primary_source_name || "");
  if (raw) return raw;
  if (r.osm_id) return "OpenStreetMap";
  if (r.google_place_id) return "Google Places";
  return "Internal Directory";
}

function buildFollowupStatus(r: any): string {
  const stage = sanitizeSpreadsheetCell(r.lead_stage || "New");
  const dt = r.next_followup_at ? String(r.next_followup_at).slice(0, 10) : "";
  return dt ? `${stage} (Next: ${dt})` : stage;
}

function buildRemarks(r: any): string {
  const parts: string[] = [];
  if (!r.primary_phone) {
    if (Number(r.restricted_contact_count || 0) > 0) {
      parts.push("Phone in app only (Google attribution); run Website Enrich for exportable contact");
    } else if (!r.primary_email) {
      parts.push("No public phone/email listed by source");
    }
  }
  const notes = sanitizeSpreadsheetCell(r.notes || "");
  if (notes) parts.push(notes);
  return parts.join(" | ");
}

export async function generateALeadsXlsxWorkbook(input: ALeadsExportInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AVEN360 aLeads";
  wb.created = new Date();

  // Strictly ONE default worksheet named "Business Leads"
  const ws = wb.addWorksheet("Business Leads", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const today = new Date().toISOString().slice(0, 10);
  const titleText = sanitizeSpreadsheetCell(
    `${input.companyName || (input.brand === "AVEN" ? "AVEN INDUSTRIAL AUTOMATION" : "EVORA INDUSTRIAL SOLUTIONS")} - Business Leads (${input.brand})`
  );
  const filterParts = [
    `Export Date: ${today}`,
    input.searchLocation ? `Location: ${sanitizeSpreadsheetCell(input.searchLocation)}` : "Location: All",
    input.searchKeyword ? `Keyword: ${sanitizeSpreadsheetCell(input.searchKeyword)}` : "",
    `Total Businesses: ${input.rows.length}`,
    input.excludedRestrictedCount && input.excludedRestrictedCount > 0
      ? `Restricted Phone Contacts (App-Only): ${input.excludedRestrictedCount}`
      : "",
  ].filter(Boolean);

  ws.mergeCells("A1:L1");
  ws.getCell("A1").value = titleText;
  ws.getCell("A1").font = { name: "Calibri", size: 13, bold: true, color: { argb: "FF09090B" } };
  ws.getCell("A1").alignment = { horizontal: "left", vertical: "middle" };
  ws.getRow(1).height = 24;

  ws.mergeCells("A2:L2");
  ws.getCell("A2").value = sanitizeSpreadsheetCell(filterParts.join(" | "));
  ws.getCell("A2").font = { name: "Calibri", size: 9.5, italic: true, color: { argb: "FF52525B" } };
  ws.getCell("A2").alignment = { horizontal: "left", vertical: "middle" };
  ws.getRow(2).height = 18;

  ws.getRow(3).height = 6;

  const headers = [
    "Sr. No.",
    "Company Name",
    "Industry",
    "Contact Person / Department",
    "Mobile / Phone Number",
    "Alternate Contact",
    "Email ID",
    "Website",
    "Full Address",
    "Source",
    "Follow-up Status",
    "Remarks",
  ];

  const colWidths = [8, 30, 20, 26, 19, 22, 26, 26, 38, 18, 22, 34];
  colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  const headerRow = ws.getRow(4);
  headerRow.height = 24;
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF18181B" } };
    cell.alignment = { horizontal: i === 0 ? "center" : "left", vertical: "middle", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FF18181B" } },
      bottom: { style: "thin", color: { argb: "FF18181B" } },
      left: { style: "thin", color: { argb: "FF27272A" } },
      right: { style: "thin", color: { argb: "FF27272A" } },
    };
  });

  const thinBorder = {
    top: { style: "thin" as const, color: { argb: "FFE4E4E7" } },
    bottom: { style: "thin" as const, color: { argb: "FFE4E4E7" } },
    left: { style: "thin" as const, color: { argb: "FFE4E4E7" } },
    right: { style: "thin" as const, color: { argb: "FFE4E4E7" } },
  };

  input.rows.forEach((r, idx) => {
    const rowIdx = 5 + idx;
    const row = ws.getRow(rowIdx);
    const phone = sanitizeSpreadsheetCell(r.primary_phone || "", true);
    const email = sanitizeSpreadsheetCell(r.primary_email || "");
    const rawSite = String(r.official_website || "").trim();
    const safeSiteUrl = /^https?:\/\//i.test(rawSite) ? rawSite : rawSite ? `https://${rawSite}` : "";
    const addressLine = sanitizeSpreadsheetCell(
      r.full_address || [r.industrial_area, r.city, r.state, r.pincode].filter(Boolean).join(", ")
    );

    const vals = [
      idx + 1,
      sanitizeSpreadsheetCell(r.canonical_name || ""),
      sanitizeSpreadsheetCell(r.industry || r.business_category || ""),
      buildContactPersonDept(r),
      phone,
      buildAlternateContact(r),
      email,
      sanitizeSpreadsheetCell(rawSite),
      addressLine,
      buildSourceLabel(r),
      buildFollowupStatus(r),
      buildRemarks(r),
    ];

    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = { name: "Calibri", size: 10, color: { argb: "FF18181B" } };
      cell.border = thinBorder;
      cell.alignment = {
        horizontal: cIdx === 0 ? "center" : "left",
        vertical: "top",
        wrapText: cIdx === 8 || cIdx === 11 || cIdx === 1,
      };
      if (idx % 2 === 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFB" } };
      }
      if (cIdx === 4 || cIdx === 5) {
        cell.numFmt = "@";
      }
      if (cIdx === 6 && email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        cell.value = { text: email, hyperlink: `mailto:${email}` };
        cell.font = { name: "Calibri", size: 10, underline: true, color: { argb: "FF0F172A" } };
      }
      if (cIdx === 7 && safeSiteUrl && /^https?:\/\//i.test(safeSiteUrl)) {
        cell.value = { text: sanitizeSpreadsheetCell(rawSite), hyperlink: safeSiteUrl };
        cell.font = { name: "Calibri", size: 10, underline: true, color: { argb: "FF0F172A" } };
      }
    });
    row.height = addressLine.length > 48 ? 28 : 20;
  });

  ws.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: Math.max(4, 4 + input.rows.length), column: 12 },
  };

  const out = await wb.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

export function generateALeadsCsv(rows: any[]): string {
  const headers = [
    "Sr. No.",
    "Company Name",
    "Industry",
    "Contact Person / Department",
    "Mobile / Phone Number",
    "Alternate Contact",
    "Email ID",
    "Website",
    "Full Address",
    "Source",
    "Follow-up Status",
    "Remarks",
  ];
  const esc = (v: unknown, phone = false) =>
    `"${sanitizeSpreadsheetCell(v, phone).replace(/"/g, '""')}"`;

  const lines = [headers.map((h) => esc(h)).join(",")];
  rows.forEach((r, idx) => {
    const addressLine =
      r.full_address || [r.industrial_area, r.city, r.state, r.pincode].filter(Boolean).join(", ");
    lines.push(
      [
        esc(idx + 1),
        esc(r.canonical_name || ""),
        esc(r.industry || r.business_category || ""),
        esc(buildContactPersonDept(r)),
        esc(r.primary_phone || "", true),
        esc(buildAlternateContact(r), true),
        esc(r.primary_email || ""),
        esc(r.official_website || ""),
        esc(addressLine),
        esc(buildSourceLabel(r)),
        esc(buildFollowupStatus(r)),
        esc(buildRemarks(r)),
      ].join(",")
    );
  });
  return "\uFEFF" + lines.join("\r\n");
}
