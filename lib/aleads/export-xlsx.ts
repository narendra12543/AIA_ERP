import fs from "fs";
import path from "path";
import ExcelJS from "exceljs";
import type { ALeadsBrand } from "./types";

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) by prefixing single quote.
 */
export function sanitizeSpreadsheetCell(value: unknown, allowE164Phone = false): string {
  const s = String(value ?? "");
  if (!s) return "";
  if (allowE164Phone && /^\+[1-9]\d{7,15}$/.test(s.trim())) {
    return s.trim();
  }
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export interface ALeadsExportInput {
  brand: ALeadsBrand;
  companyName: string;
  searchLocation: string;
  searchKeyword: string;
  rows: any[];
  contacts: any[];
  searches: any[];
  excludedRestrictedCount: number;
}

export async function generateALeadsXlsxWorkbook(input: ALeadsExportInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AVEN360 ERP — aLeads";
  wb.created = new Date();
  const generatedIst = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  const headerDark = input.brand === "AVEN" ? "FF09090B" : "FF1F2937";
  const accentFill = input.brand === "AVEN" ? "FFF4F4F5" : "FFF3F4F6";

  // Embed verified logo on Summary sheet when available on disk (preserving original aspect ratio)
  let logoImgId: number | null = null;
  try {
    const logoPath = path.join(process.cwd(), "public", "assets", "logo.png");
    if (input.brand === "AVEN" && fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      logoImgId = wb.addImage({ buffer: buf as any, extension: "png" });
    }
  } catch {}

  // SHEET 1: Summary
  const s1 = wb.addWorksheet("Summary", {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  if (logoImgId !== null) {
    s1.addImage(logoImgId, { tl: { col: 0, row: 0 }, ext: { width: 110, height: 34 } });
    s1.getRow(1).height = 36;
  }
  s1.mergeCells("B1:E1");
  s1.getCell("B1").value = `${input.companyName} (${input.brand} Division) — Industrial Business Intelligence Report`;
  s1.getCell("B1").font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF09090B" } };
  s1.getCell("B1").alignment = { vertical: "middle" };

  const totalUnique = input.rows.length;
  const withPhone = input.rows.filter((r) => Boolean(r.primary_phone)).length;
  const withEmail = input.rows.filter((r) => Boolean(r.primary_email)).length;
  const confirmedCount = input.contacts.filter((c) => ["Independently Confirmed", "Contact Confirmed"].includes(c.verification_status)).length;
  const missingBoth = input.rows.filter((r) => !r.primary_phone && !r.primary_email).length;

  const summaryRows: Array<[string, string | number]> = [
    ["Report Title", `${input.brand} Industrial Lead Intelligence Register`],
    ["Brand Scope", input.brand === "AVEN" ? "AVEN Industrial Automation (Gates, Doors, Shutters, Barriers)" : "EVORA Industrial Solutions (Storage Racks, Conveyors, Material Handling)"],
    ["Filter / Search Location", sanitizeSpreadsheetCell(input.searchLocation || "All Locations")],
    ["Filter / Search Keyword", sanitizeSpreadsheetCell(input.searchKeyword || "All Keywords")],
    ["Generated At (IST)", `${generatedIst} IST`],
    ["Unique Businesses / Branches", totalUnique],
    ["Leads with Phone Available", withPhone],
    ["Leads with Email Available", withEmail],
    ["Independently / Contact Confirmed Records", confirmedCount],
    ["Leads Missing Phone & Email", missingBoth],
    ["Excluded Restricted Provider Fields", `${input.excludedRestrictedCount} Google Places restricted entries excluded by policy unless independently confirmed.`],
    ["Licensing & Attribution Notice", "© OpenStreetMap contributors (https://www.openstreetmap.org/copyright, ODbL); internal ERP & verified website citations."],
  ];
  s1.getColumn(1).width = 36;
  s1.getColumn(2).width = 78;
  summaryRows.forEach(([k, v], i) => {
    const r = s1.getRow(i + 3);
    const c1 = r.getCell(1);
    const c2 = r.getCell(2);
    c1.value = k;
    c1.font = { bold: true, size: 10, color: { argb: "FF18181B" } };
    c1.fill = { type: "pattern", pattern: "solid", fgColor: { argb: accentFill } };
    c2.value = typeof v === "number" ? v : sanitizeSpreadsheetCell(v);
    c2.font = { size: 10 };
    c2.alignment = { wrapText: true };
    [c1, c2].forEach((c) => {
      c.border = { top: { style: "thin", color: { argb: "FFD4D4D8" } }, bottom: { style: "thin", color: { argb: "FFD4D4D8" } }, left: { style: "thin", color: { argb: "FFD4D4D8" } }, right: { style: "thin", color: { argb: "FFD4D4D8" } } };
    });
  });

  // SHEET 2: Business Lead Register
  const s2 = wb.addWorksheet("Business Lead Register", {
    views: [{ state: "frozen", ySplit: 2 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:2" },
    headerFooter: { oddFooter: `&L${input.companyName} (${input.brand})&RPage &P of &N | Generated ${generatedIst} IST` },
  });
  const cols2 = [
    { header: "Sr No", width: 8 },
    { header: "Company Name", width: 28 },
    { header: "Branch / Plant", width: 22 },
    { header: "Industry", width: 20 },
    { header: "Department", width: 16 },
    { header: "Contact Person", width: 20 },
    { header: "Primary Phone", width: 18 },
    { header: "Alternate Phone", width: 18 },
    { header: "Confirmed WhatsApp", width: 18 },
    { header: "Business Email", width: 28 },
    { header: "Alternate Email", width: 24 },
    { header: "Website", width: 26 },
    { header: "Full Address", width: 38 },
    { header: "Industrial Area", width: 20 },
    { header: "City", width: 16 },
    { header: "District", width: 16 },
    { header: "State", width: 16 },
    { header: "PIN Code", width: 12 },
    { header: "Verification Status", width: 22 },
    { header: "Source", width: 22 },
    { header: "Assigned Employee", width: 20 },
    { header: "Lead Stage", width: 18 },
    { header: "Last Contact", width: 14 },
    { header: "Next Follow-up", width: 14 },
    { header: "Permitted Remarks", width: 30 },
  ];
  s2.mergeCells(1, 1, 1, cols2.length);
  s2.getCell(1, 1).value = `${input.companyName} — ${input.brand} Business Lead Register (${generatedIst} IST)`;
  s2.getCell(1, 1).font = { bold: true, size: 11 };

  const h2 = s2.getRow(2);
  h2.height = 24;
  cols2.forEach((c, idx) => {
    const cell = h2.getCell(idx + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: headerDark } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    s2.getColumn(idx + 1).width = c.width;
  });
  s2.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: cols2.length } };

  input.rows.forEach((r, idx) => {
    const row = s2.getRow(3 + idx);
    const vals = [
      idx + 1,
      sanitizeSpreadsheetCell(r.canonical_name || ""),
      sanitizeSpreadsheetCell(r.branch_name || ""),
      sanitizeSpreadsheetCell(r.industry || ""),
      sanitizeSpreadsheetCell(r.primary_department || "General Office"),
      sanitizeSpreadsheetCell(r.primary_contact_person || ""),
      sanitizeSpreadsheetCell(r.primary_phone || "", true),
      sanitizeSpreadsheetCell(r.alternate_phone || "", true),
      sanitizeSpreadsheetCell(r.whatsapp_phone || "", true),
      sanitizeSpreadsheetCell(r.primary_email || ""),
      sanitizeSpreadsheetCell(r.alternate_email || ""),
      sanitizeSpreadsheetCell(r.official_website || ""),
      sanitizeSpreadsheetCell(r.full_address || ""),
      sanitizeSpreadsheetCell(r.industrial_area || ""),
      sanitizeSpreadsheetCell(r.city || ""),
      sanitizeSpreadsheetCell(r.district || ""),
      sanitizeSpreadsheetCell(r.state || ""),
      sanitizeSpreadsheetCell(r.pincode || ""),
      sanitizeSpreadsheetCell(r.verification_summary || "Listed by Source"),
      sanitizeSpreadsheetCell(r.sources_summary || ""),
      sanitizeSpreadsheetCell(r.assigned_to_name || r.assigned_to_email || ""),
      sanitizeSpreadsheetCell(r.lead_stage || "New"),
      r.last_contact_at ? String(r.last_contact_at).slice(0, 10) : "",
      r.next_followup_at ? String(r.next_followup_at).slice(0, 10) : "",
      sanitizeSpreadsheetCell(r.notes || ""),
    ];
    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      // Force phone numbers and PIN code columns as plain text (@)
      if ([6, 7, 8, 17].includes(cIdx)) {
        cell.numFmt = "@";
        cell.value = String(v || "");
      } else if (cIdx === 11 && typeof v === "string" && /^https?:\/\//i.test(v)) {
        cell.value = { text: v, hyperlink: v };
        cell.font = { color: { argb: "FF1D4ED8" }, underline: true, size: 10 };
      } else {
        cell.value = v;
      }
      cell.alignment = { vertical: "top", wrapText: cIdx === 12 || cIdx === 24 };
      if (idx % 2 === 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAFAFA" } };
      }
      cell.border = { bottom: { style: "thin", color: { argb: "FFE4E4E7" } } };
    });
  });

  // SHEET 3: Business Contacts (multi-department normalized rows)
  const s3 = wb.addWorksheet("Business Contacts", {
    views: [{ state: "frozen", ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" },
  });
  const cols3 = [
    { header: "Company Name", width: 28 },
    { header: "Branch / Plant", width: 22 },
    { header: "Department", width: 18 },
    { header: "Contact Type", width: 14 },
    { header: "Contact Person", width: 20 },
    { header: "Contact Value", width: 28 },
    { header: "Verification Status", width: 22 },
    { header: "Source Name", width: 24 },
    { header: "Evidence URL", width: 32 },
  ];
  const h3 = s3.getRow(1);
  h3.height = 22;
  cols3.forEach((c, idx) => {
    const cell = h3.getCell(idx + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: headerDark } };
    s3.getColumn(idx + 1).width = c.width;
  });
  s3.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols3.length } };
  input.contacts.forEach((ct, idx) => {
    const r = s3.getRow(2 + idx);
    [
      sanitizeSpreadsheetCell(ct.canonical_name || ""),
      sanitizeSpreadsheetCell(ct.branch_name || ""),
      sanitizeSpreadsheetCell(ct.department || "General Office"),
      sanitizeSpreadsheetCell(ct.contact_type || ""),
      sanitizeSpreadsheetCell(ct.contact_person || ""),
      sanitizeSpreadsheetCell(ct.contact_value || "", ct.contact_type === "phone"),
      sanitizeSpreadsheetCell(ct.verification_status || ""),
      sanitizeSpreadsheetCell(ct.source_name || ""),
      sanitizeSpreadsheetCell(ct.source_url || ""),
    ].forEach((val, ci) => {
      const cell = r.getCell(ci + 1);
      if (ci === 5) cell.numFmt = "@";
      cell.value = val;
    });
  });

  // SHEET 4: Search Summary
  const s4 = wb.addWorksheet("Search Summary", {
    views: [{ state: "frozen", ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const cols4 = [
    { header: "Search Date (IST)", width: 22 },
    { header: "Locations", width: 28 },
    { header: "Keywords", width: 24 },
    { header: "Providers Used", width: 26 },
    { header: "Records Discovered", width: 18 },
    { header: "Unique Companies", width: 18 },
    { header: "Missing Contacts", width: 18 },
    { header: "Status / Limitations", width: 32 },
  ];
  const h4 = s4.getRow(1);
  h4.height = 22;
  cols4.forEach((c, idx) => {
    const cell = h4.getCell(idx + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: headerDark } };
    s4.getColumn(idx + 1).width = c.width;
  });
  input.searches.forEach((sj, idx) => {
    const r = s4.getRow(2 + idx);
    const dt = sj.created_at ? new Date(sj.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "";
    const m = sj.metrics || {};
    [
      dt,
      sanitizeSpreadsheetCell(Array.isArray(sj.locations) ? sj.locations.join(", ") : ""),
      sanitizeSpreadsheetCell(Array.isArray(sj.keywords) ? sj.keywords.join(", ") : ""),
      sanitizeSpreadsheetCell(Array.isArray(sj.providers_requested) ? sj.providers_requested.join(", ") : ""),
      Number(m.recordsDiscovered || 0),
      Number(m.uniqueCompanies || 0),
      Number(m.missingContacts || 0),
      sanitizeSpreadsheetCell(sj.status || ""),
    ].forEach((val, ci) => {
      r.getCell(ci + 1).value = val;
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

export function generateALeadsCsv(rows: any[]): string {
  const headers = [
    "Brand", "Company Name", "Branch", "Industry", "Phone", "Alternate Phone", "Email",
    "Website", "Address", "Industrial Area", "City", "State", "PIN Code", "Stage", "Verification", "Source",
  ];
  const esc = (v: unknown) => `"${sanitizeSpreadsheetCell(v).replace(/"/g, '""')}"`;
  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push([
      r.brand, r.canonical_name, r.branch_name, r.industry, r.primary_phone, r.alternate_phone,
      r.primary_email, r.official_website, r.full_address, r.industrial_area, r.city, r.state,
      r.pincode, r.lead_stage, r.verification_summary, r.sources_summary,
    ].map(esc).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}
