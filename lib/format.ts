const MONTHS_SHORT = [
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
] as const;

const IST_DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

const IST_DATETIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kolkata",
});

/**
 * Formats a numeric value in Indian Rupee notation: ₹1,25,000.00
 */
export function formatINR(
  value: number | string | null | undefined,
  options?: { decimals?: number; includeSymbol?: boolean }
): string {
  const decimals = options?.decimals ?? 2;
  const includeSymbol = options?.includeSymbol ?? true;
  const num = typeof value === "number" ? value : Number(value ?? 0);
  const safeNum = Number.isFinite(num) ? num : 0;
  const formatted = safeNum.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return includeSymbol ? `₹${formatted}` : formatted;
}

/**
 * Formats a date-only string (YYYY-MM-DD) or ISO timestamp into `02 Dec 2026`
 * without introducing timezone shifts on date-only strings.
 */
export function formatDisplayDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "—";
    return IST_DATE_FORMATTER.format(value);
  }
  const raw = String(value).trim();
  if (!raw) return "—";

  // Preserve date-only YYYY-MM-DD values without timezone shift
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnlyMatch) {
    const year = dateOnlyMatch[1];
    const monthIdx = Number(dateOnlyMatch[2]) - 1;
    const day = dateOnlyMatch[3];
    const monthName = MONTHS_SHORT[monthIdx];
    if (monthName) return `${day} ${monthName} ${year}`;
  }

  // Handle DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(raw);
  if (dmyMatch) {
    const day = dmyMatch[1];
    const monthIdx = Number(dmyMatch[2]) - 1;
    const year = dmyMatch[3];
    const monthName = MONTHS_SHORT[monthIdx];
    if (monthName) return `${day} ${monthName} ${year}`;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return IST_DATE_FORMATTER.format(parsed);
}

/**
 * Formats an ISO timestamp into `02 Dec 2026, 05:30 PM` in Asia/Kolkata timezone.
 */
export function formatDisplayTimestamp(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const parsed = value instanceof Date ? value : new Date(String(value).trim());
  if (Number.isNaN(parsed.getTime())) {
    return typeof value === "string" && value.trim() ? value : "—";
  }
  const parts = IST_DATETIME_FORMATTER.formatToParts(parsed);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = get("day");
  const month = get("month");
  const year = get("year");
  const hour = get("hour");
  const minute = get("minute");
  const dayPeriod = get("dayPeriod").toUpperCase();
  if (day && month && year && hour && minute) {
    return `${day} ${month} ${year}, ${hour}:${minute}${dayPeriod ? ` ${dayPeriod}` : ""}`;
  }
  return IST_DATETIME_FORMATTER.format(parsed);
}

/**
 * Formats a financial year code (e.g. `2026-27` or `FY 2026-27`) into `FY 2026–27`.
 */
export function formatFinancialYearLabel(fy: string | null | undefined): string {
  if (!fy) return "—";
  const cleaned = String(fy).trim().replace(/^FY\s*/i, "").replace(/-/g, "–");
  return `FY ${cleaned}`;
}

/**
 * Formats a status string into clean Title Case (e.g. `PENDING_APPROVAL` -> `Pending Approval`).
 */
export function formatStatusLabel(status: string | null | undefined): string {
  if (!status) return "Unknown";
  return String(status)
    .trim()
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
