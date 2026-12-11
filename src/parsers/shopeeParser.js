import * as XLSX from 'xlsx';
import { MARKETPLACES, SHOPEE_REQUIRED_COLUMNS } from '../utils/constants.js';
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
 * Parse a Shopee Seller Center export (.xlsx / .xls) from an ArrayBuffer.
 * Reads strictly the `orders` sheet and ignores `Advance Fulfilment`.
 */
export function parseShopeeBuffer(arrayBuffer) {
  let workbook;
  try {
    workbook = XLSX.read(arrayBuffer, { type: 'array' });
  } catch (err) {
    throw new Error(`File Excel tidak dapat dibaca: ${err?.message || 'format rusak'}`);
  }

  const ordersSheetName = workbook.SheetNames.find(
    (name) => name.trim().toLowerCase() === 'orders'
  );

  if (!ordersSheetName) {
    throw new Error(
      'Sheet "orders" tidak ditemukan. Pastikan file merupakan ekspor pesanan Shopee.'
    );
  }

  const sheet = workbook.Sheets[ordersSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  if (!rows || rows.length === 0) {
    throw new Error('Sheet "orders" kosong.');
  }

  // Locate header row (normally index 0, scan first 5 rows just in case)
  let headerRowIndex = -1;
  let headerMap = {};

  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const map = {};
    row.forEach((cell, colIdx) => {
      const key = String(cell ?? '').trim();
      if (key && !(key in map)) {
        map[key] = colIdx;
      }
    });
    const hasOrderCol = 'No. Pesanan' in map && 'Status Pesanan' in map;
    if (hasOrderCol) {
      headerRowIndex = i;
      headerMap = map;
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Kolom standar Shopee (No. Pesanan, Status Pesanan) tidak ditemukan pada sheet "orders".'
    );
  }

  const missingCols = SHOPEE_REQUIRED_COLUMNS.filter((col) => !(col in headerMap));
  if (missingCols.length > 0) {
    throw new Error(`Kolom wajib Shopee tidak lengkap: ${missingCols.join(', ')}`);
  }

  const idxOrderId = headerMap['No. Pesanan'];
  const idxStatus = headerMap['Status Pesanan'];
  const idxTracking = headerMap['No. Resi'];
  const idxProduct = headerMap['Nama Produk'];
  const idxVariation = headerMap['Nama Variasi'];
  const idxQty = headerMap['Jumlah'];
  const idxPaidTime = headerMap['Waktu Pembayaran Dilakukan'];
  const idxCreatedTime = headerMap['Waktu Pesanan Dibuat'];

  let totalRows = 0;
  let eligibleCount = 0;
  let otherStatusCount = 0;
  const items = [];

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    const orderId = cleanControlChars(row[idxOrderId]);
    const status = cleanControlChars(row[idxStatus]);
    const rawProduct = preserveText(row[idxProduct]);

    // Skip completely blank trailing rows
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

    const trackingRaw = cleanControlChars(row[idxTracking]);
    const variationRaw = preserveText(row[idxVariation]);
    const rawPaidVal =
      idxPaidTime !== undefined && row[idxPaidTime] !== '' && row[idxPaidTime] !== undefined
        ? row[idxPaidTime]
        : idxCreatedTime !== undefined
          ? row[idxCreatedTime]
          : '';
    const paymentTime = parseMarketplaceTimestamp(rawPaidVal, 'YMD');
    const paymentTimeText = cleanControlChars(rawPaidVal);

    items.push({
      marketplace: MARKETPLACES.SHOPEE,
      orderId,
      status: status || '-',
      isSpecialStatus,
      hasTracking: trackingRaw !== '' && trackingRaw !== '-',
      trackingNumber: trackingRaw === '' ? '-' : trackingRaw,
      productName: rawProduct.trim() === '' ? '-' : rawProduct,
      variation: variationRaw.trim() === '' ? '-' : variationRaw,
      qty: normalizeQty(row[idxQty]),
      paymentTime,
      paymentTimeText,
    });
  }

  return {
    marketplace: MARKETPLACES.SHOPEE,
    totalRows,
    eligibleCount,
    otherStatusCount,
    items,
  };
}
