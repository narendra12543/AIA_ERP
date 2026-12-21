const IST_TIMEZONE = "Asia/Kolkata";

export const COMPANY_START_FY = "2026-27";
export const COMPANY_START_DATE = "2026-04-01";
const COMPANY_START_YEAR = 2026;

export interface FYMonthOption {
  monthNumber: number; // 1..12 calendar month
  calendarYear: number;
  monthKey: string; // YYYY-MM
  label: string; // e.g. "November 2026"
  shortLabel: string; // e.g. "Nov 2026"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isCurrentMonth: boolean;
  isFutureMonth: boolean;
  disabled: boolean;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function getCurrentBusinessDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value || String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

export function parseYmdParts(
  input?: string | Date | null
): { year: number; month: number; day: number } | null {
  if (!input) return null;
  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    const ist = getCurrentBusinessDate(input);
    const [y, m, d] = ist.split("-").map(Number);
    return { year: y, month: m, day: d };
  }
  const raw = String(input).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return {
      year: Number(isoMatch[1]),
      month: Number(isoMatch[2]),
      day: Number(isoMatch[3]),
    };
  }
  const dmyMatch = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmyMatch) {
    return {
      year: Number(dmyMatch[3]),
      month: Number(dmyMatch[2]),
      day: Number(dmyMatch[1]),
    };
  }
  const dt = new Date(raw);
  if (!isNaN(dt.getTime())) {
    const ist = getCurrentBusinessDate(dt);
    const [y, m, d] = ist.split("-").map(Number);
    return { year: y, month: m, day: d };
  }
  return null;
}

/**
 * Formats any date or ISO timestamp as Indian dd-mm-yyyy without UTC timezone shift.
 */
export function toIsoDate(input?: string | Date | null): string {
  const p = parseYmdParts(input);
  if (!p) return "";
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function formatIndianDate(input?: string | Date | null): string {
  const p = parseYmdParts(input);
  if (!p) return "";
  return `${String(p.day).padStart(2, "0")}-${String(p.month).padStart(2, "0")}-${p.year}`;
}

export function getFYFromDate(input?: string | Date | null): string {
  const parsed = parseYmdParts(input) || parseYmdParts(getCurrentBusinessDate())!;
  const startYear = parsed.month >= 4 ? parsed.year : parsed.year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

export function getCurrentFY(now: Date = new Date()): string {
  const computed = getFYFromDate(getCurrentBusinessDate(now));
  return computed < COMPANY_START_FY ? COMPANY_START_FY : computed;
}

export function normalizeFYCode(raw?: string | null, now: Date = new Date()): string {
  const val = (raw || "").trim().toUpperCase();
  if (!val) return getCurrentFY(now);
  if (val === "ALL") return "ALL";
  const full = val.match(/^(\d{4})-(\d{2})$/);
  if (full) {
    const code = `${full[1]}-${full[2]}`;
    return code < COMPANY_START_FY ? COMPANY_START_FY : code;
  }
  const short = val.match(/^(\d{2})-(\d{2})$/);
  if (short) {
    const code = `20${short[1]}-${short[2]}`;
    return code < COMPANY_START_FY ? COMPANY_START_FY : code;
  }
  return getCurrentFY(now);
}

export function getFYDateRange(
  fyCode: string,
  now: Date = new Date()
): {
  start: string;
  end: string;
  startDate: string;
  endDate: string;
  fy: string;
} {
  const normalized = normalizeFYCode(fyCode, now);
  const fy = normalized === "ALL" ? getCurrentFY(now) : normalized;
  const startYear = Number(fy.slice(0, 4));
  const start = `${startYear}-04-01`;
  const end = `${startYear + 1}-03-31`;
  return {
    fy,
    start,
    end,
    startDate: start,
    endDate: end,
  };
}

/**
 * Lists all valid Financial Years from COMPANY_START_FY (2026-27) through actual currentFY
 * in descending order. Never returns pre-2026-27 or future Financial Years.
 */
export function listAvailableFYs(
  _dates: string[] = [],
  currentFY: string = getCurrentFY()
): string[] {
  const curNorm = normalizeFYCode(currentFY);
  const curStartYear = Math.max(
    COMPANY_START_YEAR,
    Number(curNorm === "ALL" ? getCurrentFY().slice(0, 4) : curNorm.slice(0, 4))
  );
  const list: string[] = [];
  for (let y = curStartYear; y >= COMPANY_START_YEAR; y--) {
    const endShort = String((y + 1) % 100).padStart(2, "0");
    list.push(`${y}-${endShort}`);
  }
  return list;
}

/**
 * Returns the 12 Indian Financial Year months (April..March) for a given FY code.
 * For the current FY, past and current IST months are enabled and future months are disabled.
 * For completed historical FYs, all 12 months are enabled.
 */
export function getFYMonths(fyCode: string, now: Date = new Date()): FYMonthOption[] {
  const curFY = getCurrentFY(now);
  const norm = normalizeFYCode(fyCode, now);
  const targetFY = norm === "ALL" ? curFY : norm;
  const startYear = Number(targetFY.slice(0, 4));
  const todayIst = parseYmdParts(getCurrentBusinessDate(now))!;
  const curYm = todayIst.year * 100 + todayIst.month;
  const isCurrentFY = targetFY === curFY;
  const isFutureFY = targetFY > curFY;

  const fyOrderMonths = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
  return fyOrderMonths.map((m) => {
    const calYear = m >= 4 ? startYear : startYear + 1;
    const lastDay = new Date(Date.UTC(calYear, m, 0)).getUTCDate();
    const mm = String(m).padStart(2, "0");
    const monthKey = `${calYear}-${mm}`;
    const ym = calYear * 100 + m;
    const isCurrentMonth = ym === curYm;
    const isFutureMonth = isFutureFY || (isCurrentFY && ym > curYm);
    return {
      monthNumber: m,
      calendarYear: calYear,
      monthKey,
      label: `${MONTH_NAMES[m - 1]} ${calYear}`,
      shortLabel: `${SHORT_MONTH_NAMES[m - 1]} ${calYear}`,
      startDate: `${calYear}-${mm}-01`,
      endDate: `${calYear}-${mm}-${String(lastDay).padStart(2, "0")}`,
      isCurrentMonth,
      isFutureMonth,
      disabled: isFutureMonth,
    };
  });
}

export function getMonthDateRange(
  fyCode: string,
  monthKey?: string | null,
  now: Date = new Date()
): { startDate: string; endDate: string; label: string; monthKey: string } | null {
  if (!monthKey || monthKey === "ALL") return null;
  const months = getFYMonths(fyCode, now);
  const found = months.find((m) => m.monthKey === monthKey.trim());
  if (!found) return null;
  return {
    startDate: found.startDate,
    endDate: found.endDate,
    label: found.label,
    monthKey: found.monthKey,
  };
}

export function matchesReportingFY(
  dateStr?: string | null,
  docNo?: string | null,
  targetFY: string = getCurrentFY()
): boolean {
  const norm = normalizeFYCode(targetFY);
  if (norm === "ALL") return true;
  if (dateStr) {
    const parsed = parseYmdParts(dateStr);
    if (parsed) {
      return getFYFromDate(dateStr) === norm;
    }
  }
  if (docNo) {
    const shortFy = `${norm.slice(2, 4)}-${norm.slice(5, 7)}`;
    const compactFy = `${norm.slice(2, 4)}${norm.slice(5, 7)}`;
    if (docNo.includes(norm) || docNo.includes(shortFy) || docNo.includes(compactFy)) {
      return true;
    }
  }
  return false;
}

export function formatFYLabel(fyCode: string): string {
  const norm = normalizeFYCode(fyCode);
  if (norm === "ALL") return "All Financial Years";
  return `FY ${norm}`;
}

export function toShortFY(fyCode: string = getCurrentFY()): string {
  const norm = normalizeFYCode(fyCode);
  if (norm === "ALL") return toShortFY(getCurrentFY());
  return `${norm.slice(2, 4)}-${norm.slice(5, 7)}`;
}

export function nextFYQuotationNo(
  quotes: Array<{ quotation_no?: string }> = [],
  fyCode: string = getCurrentFY()
): string {
  const prefix = `${toShortFY(fyCode)}/AIA/`;
  let maxN = 100;
  for (const q of quotes) {
    const qno = q.quotation_no || "";
    if (qno.startsWith(prefix)) {
      let cleanPart = qno.substring(prefix.length);
      if (cleanPart.includes("-R")) {
        cleanPart = cleanPart.substring(0, cleanPart.indexOf("-R"));
      }
      const n = parseInt(cleanPart, 10);
      if (!isNaN(n) && n > maxN) maxN = n;
    }
  }
  return `${prefix}${String(maxN + 1).padStart(3, "0")}`;
}

export function nextFYPINumber(
  quotes: Array<{ pi_number?: string }> = [],
  fyCode: string = getCurrentFY()
): string {
  const fyClean = toShortFY(fyCode).replace("-", "");
  const prefix = `Sale_Order_${fyClean}-`;
  let maxN = 0;
  for (const q of quotes) {
    const piVal = q.pi_number || "";
    if (piVal.startsWith(prefix)) {
      const n = parseInt(piVal.substring(prefix.length), 10);
      if (!isNaN(n) && n > maxN) maxN = n;
    }
  }
  return `${prefix}${String(maxN + 1).padStart(2, "0")}`;
}

export function nextFYTaxInvoiceNumber(
  quotes: Array<{ tax_invoice_number?: string; tax_invoice_no?: string }> = [],
  fyCode: string = getCurrentFY()
): string {
  const fyFull = normalizeFYCode(fyCode) === "ALL" ? getCurrentFY() : normalizeFYCode(fyCode);
  const prefix = `${fyFull}-AIA-`;
  let maxN = 0;
  for (const q of quotes) {
    const tiVal = q.tax_invoice_number || q.tax_invoice_no || "";
    if (tiVal.startsWith(prefix)) {
      const n = parseInt(tiVal.substring(prefix.length), 10);
      if (!isNaN(n) && n > maxN) maxN = n;
    }
  }
  return `${prefix}${String(maxN + 1).padStart(3, "0")}`;
}
