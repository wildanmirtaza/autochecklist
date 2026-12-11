import * as XLSX from 'xlsx';

/**
 * Parse marketplace timestamps reliably in local time without browser locale ambiguity.
 * Supports:
 * - Shopee: "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss" (or Excel serial date numbers)
 * - TikTok: "DD/MM/YYYY HH:mm:ss" or "DD/MM/YYYY HH:mm"
 */
export function parseMarketplaceTimestamp(value, preferOrder = 'YMD') {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000) {
    const parsed = XLSX.SSF?.parse_date_code?.(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return new Date(
        parsed.y,
        parsed.m - 1,
        parsed.d,
        parsed.H || 0,
        parsed.M || 0,
        Math.floor(parsed.S || 0)
      );
    }
  }

  const text = String(value).replace(/[\t\r\n]/g, '').trim();
  if (!text) return null;

  // YYYY-MM-DD HH:mm(:ss)
  const ymdMatch = text.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (ymdMatch) {
    const [, y, m, d, hh = '0', mm = '0', ss = '0'] = ymdMatch;
    return new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss)
    );
  }

  // DD/MM/YYYY HH:mm(:ss) or DD-MM-YYYY HH:mm(:ss)
  const dmyMatch = text.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (dmyMatch) {
    const [, first, second, y, hh = '0', mm = '0', ss = '0'] = dmyMatch;
    const day = preferOrder === 'MDY' ? Number(second) : Number(first);
    const month = preferOrder === 'MDY' ? Number(first) : Number(second);
    return new Date(
      Number(y),
      month - 1,
      day,
      Number(hh),
      Number(mm),
      Number(ss)
    );
  }

  return null;
}

/**
 * Compute the daily 13:00-to-13:00 cutoff window for a target checklist date D:
 * - Start (inclusive): (D - 1) 13:00:00
 * - End (exclusive):   D 13:00:00 (i.e. max D 12:59:59)
 */
export function getChecklistCutoffWindow(checklistDate = new Date()) {
  const d = new Date(checklistDate);
  const startInclusive = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() - 1,
    13,
    0,
    0,
    0
  );
  const endExclusive = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    13,
    0,
    0,
    0
  );
  return { startInclusive, endExclusive };
}

/**
 * Determine whether an order's payment timestamp falls inside [(D-1) 13:00:00, D 13:00:00).
 * Returns { included: boolean, reason: 'ok' | 'before_cutoff' | 'after_cutoff' | 'no_date' }.
 */
export function checkPaymentCutoff(paymentTime, checklistDate) {
  if (!(paymentTime instanceof Date) || Number.isNaN(paymentTime.getTime())) {
    return { included: true, reason: 'no_date' };
  }

  const { startInclusive, endExclusive } = getChecklistCutoffWindow(checklistDate);
  const ts = paymentTime.getTime();

  if (ts < startInclusive.getTime()) {
    return { included: false, reason: 'before_cutoff' };
  }
  if (ts >= endExclusive.getTime()) {
    return { included: false, reason: 'after_cutoff' };
  }
  return { included: true, reason: 'ok' };
}

export function toDateInputValue(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromDateInputValue(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
}
