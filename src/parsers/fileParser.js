import { MARKETPLACES } from '../utils/constants.js';
import { parseShopeeBuffer } from './shopeeParser.js';
import { parseTikTokBuffer } from './tiktokParser.js';

export function getFileExtension(fileName = '') {
  const parts = String(fileName).toLowerCase().split('.');
  return parts.length > 1 ? `.${parts.pop()}` : '';
}

export function isSupportedExtension(fileName = '') {
  const ext = getFileExtension(fileName);
  return ext === '.xlsx' || ext === '.xls' || ext === '.csv';
}

/**
 * Suggest default marketplace based strictly on file extension.
 */
export function detectMarketplaceHint(fileName = '') {
  const ext = getFileExtension(fileName);
  if (ext === '.csv') return MARKETPLACES.TIKTOK;
  return MARKETPLACES.SHOPEE;
}

/**
 * Derive account name from filename by stripping only the final extension (.xlsx/.xls/.csv).
 */
export function extractAccountNameFromFileName(fileName = '') {
  const raw = String(fileName || '').trim();
  if (!raw) return '';
  const dotIdx = raw.lastIndexOf('.');
  const base = dotIdx > 0 ? raw.slice(0, dotIdx).trim() : raw;
  return base || raw;
}

export function parseMarketplaceBuffer(arrayBuffer, fileName, marketplace) {
  const ext = getFileExtension(fileName);
  if (!isSupportedExtension(fileName)) {
    throw new Error(`Format file "${ext || 'tidak dikenal'}" tidak didukung. Gunakan .xlsx, .xls, atau .csv.`);
  }

  if (marketplace === MARKETPLACES.SHOPEE) {
    if (ext === '.csv') {
      throw new Error('File Shopee harus berformat Excel (.xlsx atau .xls). Jika ini ekspor TikTok Shop, ubah pilihan marketplace.');
    }
    return parseShopeeBuffer(arrayBuffer);
  }

  if (marketplace === MARKETPLACES.TIKTOK) {
    if (ext !== '.csv') {
      throw new Error('File TikTok Shop harus berformat .csv. Jika ini ekspor Shopee, ubah pilihan marketplace.');
    }
    return parseTikTokBuffer(arrayBuffer);
  }

  throw new Error(`Marketplace "${marketplace}" tidak dikenal.`);
}
