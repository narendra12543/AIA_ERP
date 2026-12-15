/**
 * Pure IST (Asia/Kolkata, UTC+05:30) date/time helpers for consistent
 * Meet Now & Schedule Meeting defaults regardless of host OS timezone.
 */

const IST_OFFSET_MS = 330 * 60_000;

export function getNextValidIstSlot(durationMinutes = 45, roundMinutes = 15): {
  dateStr: string;
  startTime: string;
  endTime: string;
  endDateStr: string;
} {
  const safeDur = Math.max(15, Math.min(480, Number(durationMinutes) || 45));
  const nowUtcMs = Date.now();
  const istNowMs = nowUtcMs + IST_OFFSET_MS;
  const stepMs = roundMinutes * 60_000;
  // Advance to the next clean interval at least 5 minutes in the future in IST
  const roundedIstMs = Math.ceil((istNowMs + 5 * 60_000) / stepMs) * stepMs;
  const startIst = new Date(roundedIstMs);
  const endIst = new Date(roundedIstMs + safeDur * 60_000);

  const fmtDate = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const fmtTime = (d: Date) =>
    `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

  return {
    dateStr: fmtDate(startIst),
    startTime: fmtTime(startIst),
    endDateStr: fmtDate(endIst),
    endTime: fmtTime(endIst),
  };
}

export function addMinutesToIstTime(dateStr: string, startTime: string, durationMinutes: number): string {
  const safeDur = Math.max(15, Math.min(480, Number(durationMinutes) || 45));
  const parsed = new Date(`${dateStr}T${startTime}:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return startTime;
  const endIst = new Date(parsed.getTime() + safeDur * 60_000 + IST_OFFSET_MS);
  return `${String(endIst.getUTCHours()).padStart(2, "0")}:${String(endIst.getUTCMinutes()).padStart(2, "0")}`;
}

export function isPastIstDateTime(dateStr: string, startTime: string): boolean {
  const d = new Date(`${dateStr}T${startTime}:00+05:30`);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < Date.now() - 60_000;
}
