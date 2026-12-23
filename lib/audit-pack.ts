import zlib from "zlib";
import { query } from "./db";
import { generateCaConsolidatedWorkbookBuffer } from "./ca-workbook";
import { generateReportsHubPayload, ReportsHubType } from "./reports-hub";
import { getFYDateRange, normalizeFYCode, toIsoDate } from "./financial-year";
import { sanitizeCsvExcelCell } from "./accounting-engine";

interface ZipEntry {
  name: string;
  data: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const compressed = zlib.deflateRawSync(raw);
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, payload);
    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function toCsv(columns: Array<{ key: string; label: string }>, rows: Record<string, any>[]): Buffer {
  const esc = (v: unknown) => {
    const safe = sanitizeCsvExcelCell(v ?? "");
    const s = String(safe).replace(/"/g, '""');
    return `"${s}"`;
  };
  const lines: string[] = [];
  lines.push(columns.map((c) => esc(c.label)).join(","));
  for (const r of rows) {
    lines.push(columns.map((c) => esc(r[c.key])).join(","));
  }
  return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
}

export async function generateAuditPackZipBuffer(params: {
  user: any;
  fy?: string;
  companyName: string;
  companyGstin: string;
}): Promise<{ buffer: Buffer; filename: string }> {
  const fyCode = normalizeFYCode(params.fy);
  const range = getFYDateRange(fyCode);

  const [{ buffer: caWorkbookBuf }, auditRes, periodRes, carryRes] = await Promise.all([
    generateCaConsolidatedWorkbookBuffer({
      fy: fyCode,
      companyName: params.companyName,
      companyGstin: params.companyGstin,
    }),
    query(
      `SELECT id, user_id, actor_name, action, module, record_ref, outcome, changed_fields, prev_hash, row_hash, created_at
       FROM audit_logs
       WHERE created_at::date >= $1::date AND created_at::date <= $2::date
       ORDER BY created_at DESC
       LIMIT 5000`,
      [range.startDate, range.endDate]
    ).catch(() =>
      query(
        `SELECT id, user_id, actor_name, action, module, record_ref, outcome, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 2000`,
        []
      ).catch(() => ({ rows: [] }))
    ),
    query(`SELECT * FROM finance_monthly_closes WHERE fy_code = $1 ORDER BY month_code ASC`, [fyCode]).catch(() => ({ rows: [] })),
    query(`SELECT * FROM finance_fy_carry_forwards ORDER BY from_fy DESC LIMIT 20`, []).catch(() => ({ rows: [] })),
  ]);

  const reportTypes: ReportsHubType[] = [
    "trial_balance",
    "profit_and_loss",
    "gst_summary",
    "day_book",
    "bank_cash_book",
    "ageing_summary",
    "reimbursement_register",
    "advance_ledger",
    "fixed_assets_register",
    "needs_attention",
    "opening_balance_statement",
  ];

  const entries: ZipEntry[] = [
    { name: `01_CA_Consolidated_Workbook_FY_${fyCode}.xlsx`, data: caWorkbookBuf },
  ];

  for (let i = 0; i < reportTypes.length; i++) {
    const rt = reportTypes[i];
    const payload = await generateReportsHubPayload(params.user, {
      reportType: rt,
      fy: fyCode,
      periodPreset: "full_fy",
      exportAll: true,
    });
    const idx = String(i + 2).padStart(2, "0");
    entries.push({
      name: `registers/${idx}_${rt}_FY_${fyCode}.csv`,
      data: toCsv(payload.columns, payload.rows),
    });
  }

  const auditRows = (auditRes?.rows || []).map((r: any) => ({
    id: r.id,
    created_at: toIsoDate(r.created_at) ? new Date(r.created_at).toISOString() : String(r.created_at || ""),
    actor_name: r.actor_name || r.user_id || "System",
    action: r.action,
    module: r.module || "-",
    record_ref: r.record_ref || "-",
    outcome: r.outcome || "SUCCESS",
    changed_fields: Array.isArray(r.changed_fields) ? r.changed_fields.join("; ") : "",
    prev_hash: r.prev_hash || "",
    row_hash: r.row_hash || "",
  }));

  entries.push({
    name: `audit/audit_trail_FY_${fyCode}.csv`,
    data: toCsv(
      [
        { key: "id", label: "Audit ID" },
        { key: "created_at", label: "Timestamp" },
        { key: "actor_name", label: "Actor" },
        { key: "action", label: "Action" },
        { key: "module", label: "Module" },
        { key: "record_ref", label: "Record Ref" },
        { key: "outcome", label: "Outcome" },
        { key: "changed_fields", label: "Changed Fields" },
        { key: "prev_hash", label: "Prev Hash" },
        { key: "row_hash", label: "Row Hash" },
      ],
      auditRows
    ),
  });

  entries.push({
    name: `audit/period_closes_and_carry_forward_FY_${fyCode}.json`,
    data: Buffer.from(
      JSON.stringify(
        {
          fy: fyCode,
          generatedAt: new Date().toISOString(),
          companyName: params.companyName,
          companyGstin: params.companyGstin,
          monthlyCloses: periodRes?.rows || [],
          fyCarryForwards: carryRes?.rows || [],
        },
        null,
        2
      ),
      "utf8"
    ),
  });

  return {
    buffer: buildZipBuffer(entries),
    filename: `AVEN360_Audit_Pack_FY_${fyCode}.zip`,
  };
}
