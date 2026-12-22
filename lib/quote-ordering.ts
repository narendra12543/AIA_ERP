export const RECOGNIZED_CONFIRMED_ORDER_STATUSES_SQL =
  "LOWER(TRIM(COALESCE(order_status, ''))) IN ('confirmed', 'in progress', 'completed', 'financially closed', 'approved', 'dispatched', 'delivered')";

export interface ParsedQuotationKey {
  baseKey: string;
  fyNum: number;
  serialNum: number;
  revNum: number;
}

export function parseQuotationHierarchy(quotationNo: unknown, fallbackDate?: unknown): ParsedQuotationKey {
  const raw = String(quotationNo || "").trim();
  const revMatch = raw.match(/^(.*?)-R(\d+)$/i);
  const baseKey = revMatch ? revMatch[1].trim() : raw;
  const revNum = revMatch ? Number(revMatch[2] || 0) : 0;

  let fyNum = 0;
  let serialNum = 0;
  const codeMatch = baseKey.match(/^(\d{2})-(\d{2})\/[^/]+\/(\d+)$/i);
  if (codeMatch) {
    fyNum = Number(`${codeMatch[1]}${codeMatch[2]}`);
    serialNum = Number(codeMatch[3] || 0);
  } else {
    const numTail = baseKey.match(/(\d+)\s*$/);
    if (numTail) serialNum = Number(numTail[1] || 0);
    const dStr = String(fallbackDate || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dStr)) {
      const y = Number(dStr.slice(0, 4));
      const m = Number(dStr.slice(5, 7));
      const fyStart = m >= 4 ? y % 100 : (y - 1) % 100;
      fyNum = fyStart * 100 + ((fyStart + 1) % 100);
    }
  }

  return { baseKey, fyNum, serialNum, revNum };
}

export function compareQuotationsDesc(
  a: { quotation_no?: unknown; date?: unknown; updated_at?: unknown },
  b: { quotation_no?: unknown; date?: unknown; updated_at?: unknown }
): number {
  const pa = parseQuotationHierarchy(a.quotation_no, a.date);
  const pb = parseQuotationHierarchy(b.quotation_no, b.date);
  if (pb.fyNum !== pa.fyNum) return pb.fyNum - pa.fyNum;
  if (pb.serialNum !== pa.serialNum) return pb.serialNum - pa.serialNum;
  if (pb.revNum !== pa.revNum) return pb.revNum - pa.revNum;
  const da = String(a.date || "").slice(0, 10);
  const db = String(b.date || "").slice(0, 10);
  if (db !== da) return db.localeCompare(da);
  const ua = a.updated_at ? new Date(String(a.updated_at)).getTime() : 0;
  const ub = b.updated_at ? new Date(String(b.updated_at)).getTime() : 0;
  return ub - ua;
}

export function resolveDynamicQuotationStatus(input: {
  rawStatus?: unknown;
  quotationNo?: unknown;
  piNumber?: unknown;
  taxInvoiceNumber?: unknown;
  clientPoNo?: unknown;
  validUntil?: unknown;
  sentAt?: unknown;
  hasLinkedOrder?: boolean;
  hasNewerRevision?: boolean;
  todayIso?: string;
}): string {
  const raw = String(input.rawStatus || "").trim();
  const low = raw.toLowerCase();

  if (low === "rejected" || low === "cancelled" || low === "lost") {
    return raw;
  }

  // Strict rule: Display "Order Confirmed" ONLY when a valid, non-cancelled confirmed
  // order exists in finance_orders explicitly linked to this quotation or its canonical revision.
  // Never infer Order Confirmed from tax_invoice_number, client_po_no, raw status, PI, or revision.
  if (input.hasLinkedOrder === true) {
    return "Order Confirmed";
  }

  if (input.hasNewerRevision || low === "revised" || low === "superseded") {
    return "Revised";
  }

  if (low === "under review") {
    return "Under Review";
  }

  // Only preserve explicit user/workflow Approval; never infer Order Confirmed from Approval or PDF export
  if (low === "approved") {
    return "Approved";
  }

  const hasPi = Boolean(String(input.piNumber || "").trim());
  if (low === "sent" || Boolean(input.sentAt) || hasPi) {
    return "Sent";
  }

  const validIso = String(input.validUntil || "").slice(0, 10);
  const today = input.todayIso || new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(validIso) && validIso < today) {
    return "Expired";
  }

  return "Draft";
}
