export const MARKETPLACES = {
  SHOPEE: 'Shopee',
  TIKTOK: 'TikTok Shop',
};

export const SHOPEE_REQUIRED_COLUMNS = [
  'No. Pesanan',
  'Status Pesanan',
  'No. Resi',
  'Nama Produk',
  'Nama Variasi',
  'Jumlah',
];

export const TIKTOK_REQUIRED_COLUMNS = [
  'Order ID',
  'Order Status',
  'Tracking ID',
  'Product Name',
  'Variation',
  'Quantity',
];

const BULAN_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function formatChecklistDate(date = new Date()) {
  const day = date.getDate();
  const month = BULAN_ID[date.getMonth()];
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatDateForFilename(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
