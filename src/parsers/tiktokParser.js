import Papa from 'papaparse';
import { MARKETPLACES, TIKTOK_REQUIRED_COLUMNS } from '../utils/constants.js';
import { parseMarketplaceTimestamp } from '../utils/dateFilter.js';

function cleanControlChars(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\t\r\n]/g, '').trim();
}

function preserveText(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

function normalizeQty(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return 1;
  }
  const num = Number(String(value).trim());
  return Number.isFinite(num) ? num : String(value).trim();
}

/**
 * Decode UTF-8 CSV buffer (explicitly stripping UTF-8 BOM if present)
 * and parse TikTok Shop order rows.
 */
export function parseTikTokBuffer(arrayBuffer) {
  let text;
  try {
    const decoder = new TextDecoder('utf-8');
    text = decoder.decode(arrayBuffer).replace(/^\uFEFF/, '');
  } catch (err) {
    throw new Error(`File CSV tidak dapat didekode sebagai UTF-8: ${err?.message || 'gagal'}`);
  }

  if (!text.trim()) {
    throw new Error('File CSV kosong.');
  }

  const parsed = Papa.parse(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => String(h ?? '').replace(/^\uFEFF/, '').trim(),
  });

  if (parsed.errors && parsed.errors.length > 0 && (!parsed.data || parsed.data.length === 0)) {
    throw new Error(`Gagal membaca struktur CSV: ${parsed.errors[0].message}`);
  }

  const fields = parsed.meta?.fields || [];
  const missingCols = TIKTOK_REQUIRED_COLUMNS.filter((col) => !fields.includes(col));
  if (missingCols.length > 0) {
    throw new Error(`Kolom wajib TikTok Shop tidak lengkap: ${missingCols.join(', ')}`);
  }

  let totalRows = 0;
  let eligibleCount = 0;
  let otherStatusCount = 0;
  const items = [];

  for (const row of parsed.data) {
    if (!row || typeof row !== 'object') continue;

    const orderId = cleanControlChars(row['Order ID']);
    const status = cleanControlChars(row['Order Status']);
    const rawProduct = preserveText(row['Product Name']);

    if (!orderId && !status && !rawProduct.trim()) {
      continue;
    }

    totalRows += 1;

    const isSpecialStatus = status.toLowerCase() !== 'perlu dikirim';
    if (isSpecialStatus) {
      otherStatusCount += 1;
    } else {
      eligibleCount += 1;
    }

    const trackingRaw = cleanControlChars(row['Tracking ID']);
    const variationRaw = preserveText(row['Variation']);
    const paidRaw = cleanControlChars(row['Paid Time']);
    const createdRaw = cleanControlChars(row['Created Time']);
    const rawTimeStr = paidRaw || createdRaw;
    const paymentTime = parseMarketplaceTimestamp(rawTimeStr, 'DMY');

    items.push({
      marketplace: MARKETPLACES.TIKTOK,
      orderId,
      status: status || '-',
      isSpecialStatus,
      hasTracking: trackingRaw !== '' && trackingRaw !== '-',
      trackingNumber: trackingRaw === '' ? '-' : trackingRaw,
      productName: rawProduct.trim() === '' ? '-' : rawProduct,
      variation: variationRaw.trim() === '' ? '-' : variationRaw,
      qty: normalizeQty(row['Quantity']),
      paymentTime,
      paymentTimeText: rawTimeStr,
    });
  }

  return {
    marketplace: MARKETPLACES.TIKTOK,
    totalRows,
    eligibleCount,
    otherStatusCount,
    items,
  };
}
