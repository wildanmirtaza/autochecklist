import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKETPLACES } from '../utils/constants.js';
import {
  extractAccountNameFromFileName,
  parseMarketplaceBuffer,
} from '../parsers/fileParser.js';
import {
  countUniqueResi,
  getAccountResiBreakdown,
  processUploadedFiles,
} from '../utils/processOrders.js';
import { buildChecklistPdf } from '../utils/pdfGenerator.js';
import { checkPaymentCutoff, parseMarketplaceTimestamp } from '../utils/dateFilter.js';

const ROOT_DIR = path.resolve(process.cwd());

const SHOPEE_SAMPLES = [
  { file: 'Order.toship.20261110_20261210.xlsx', account: 'Shopee Akun Utama', expectedTotal: 3, expectedEligible: 3, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (1).xlsx', account: 'Shopee Akun 1', expectedTotal: 2, expectedEligible: 2, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (2).xlsx', account: 'Shopee Akun 2', expectedTotal: 1, expectedEligible: 1, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (3).xlsx', account: 'Shopee Akun 3', expectedTotal: 1, expectedEligible: 1, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (4).xlsx', account: 'Shopee Akun 4', expectedTotal: 2, expectedEligible: 2, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (5).xlsx', account: 'Shopee Akun 5', expectedTotal: 1, expectedEligible: 1, expectedOther: 0 },
  { file: 'Order.toship.20261110_20261210 (6).xlsx', account: 'Shopee Akun 6', expectedTotal: 5, expectedEligible: 4, expectedOther: 1 },
];

const TIKTOK_SAMPLES = [
  { file: 'Untuk Dikirim pesanan-2026-12-10-09_45.csv', account: 'TikTok Akun 1', expectedTotal: 6, expectedEligible: 6, expectedOther: 0 },
  { file: 'Untuk Dikirim pesanan-2026-12-10-09_50.csv', account: 'TikTok Akun 2', expectedTotal: 3, expectedEligible: 3, expectedOther: 0 },
  { file: 'Untuk Dikirim pesanan-2026-12-10-10_02.csv', account: 'TikTok Akun 3', expectedTotal: 1, expectedEligible: 1, expectedOther: 0 },
  { file: 'Untuk Dikirim pesanan-2026-12-10-10_07.csv', account: 'TikTok Akun 4', expectedTotal: 1, expectedEligible: 1, expectedOther: 0 },
];

function loadArrayBuffer(fileName) {
  const buf = fs.readFileSync(path.join(ROOT_DIR, fileName));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

const hasLocalSamples = [...SHOPEE_SAMPLES, ...TIKTOK_SAMPLES].every((s) =>
  fs.existsSync(path.join(ROOT_DIR, s.file))
);

describe.skipIf(!hasLocalSamples)('Shopee & TikTok Shop Sample Parsers', () => {
  it('parses all 7 Shopee .xlsx sample files and marks non-Perlu-Dikirim statuses', () => {
    for (const sample of SHOPEE_SAMPLES) {
      const ab = loadArrayBuffer(sample.file);
      const res = parseMarketplaceBuffer(ab, sample.file, MARKETPLACES.SHOPEE);

      expect(res.totalRows, sample.file).toBe(sample.expectedTotal);
      expect(res.eligibleCount, sample.file).toBe(sample.expectedEligible);
      expect(res.otherStatusCount, sample.file).toBe(sample.expectedOther);
      expect(res.items, sample.file).toHaveLength(sample.expectedTotal);
    }
  });

  it('parses empty No. Resi with hasTracking=false and empty Nama Variasi as "-"', () => {
    const ab1 = loadArrayBuffer('Order.toship.20261110_20261210 (1).xlsx');
    const res1 = parseMarketplaceBuffer(ab1, 'Order.toship.20261110_20261210 (1).xlsx', MARKETPLACES.SHOPEE);
    const missingResi = res1.items.find((i) => i.orderId === '261210GJGWQRVY');
    expect(missingResi).toBeDefined();
    expect(missingResi.trackingNumber).toBe('-');
    expect(missingResi.hasTracking).toBe(false);

    const abMain = loadArrayBuffer('Order.toship.20261110_20261210.xlsx');
    const resMain = parseMarketplaceBuffer(abMain, 'Order.toship.20261110_20261210.xlsx', MARKETPLACES.SHOPEE);
    const emptyVar = resMain.items.find((i) => i.orderId === '261209EJ959AH4');
    expect(emptyVar).toBeDefined();
    expect(emptyVar.variation).toBe('-');
    expect(emptyVar.hasTracking).toBe(true);
  });

  it('keeps Pembatalan diajukan order in sample (6).xlsx and flags isSpecialStatus', () => {
    const ab6 = loadArrayBuffer('Order.toship.20261110_20261210 (6).xlsx');
    const res6 = parseMarketplaceBuffer(ab6, 'Order.toship.20261110_20261210 (6).xlsx', MARKETPLACES.SHOPEE);
    const specialOrder = res6.items.find((i) => i.orderId === '261209F09R1N0E');
    expect(specialOrder).toBeDefined();
    expect(specialOrder.status).toBe('Pembatalan diajukan');
    expect(specialOrder.isSpecialStatus).toBe(true);
    expect(res6.items).toHaveLength(5);
  });

  it('parses all 4 TikTok Shop .csv sample files with UTF-8 BOM and trims tab chars on Order ID', () => {
    for (const sample of TIKTOK_SAMPLES) {
      const ab = loadArrayBuffer(sample.file);
      const res = parseMarketplaceBuffer(ab, sample.file, MARKETPLACES.TIKTOK);

      expect(res.totalRows, sample.file).toBe(sample.expectedTotal);
      expect(res.eligibleCount, sample.file).toBe(sample.expectedEligible);
      expect(res.otherStatusCount, sample.file).toBe(sample.expectedOther);
      for (const item of res.items) {
        expect(item.orderId).not.toMatch(/[\t\r\n]/);
        expect(item.orderId.length).toBeGreaterThan(10);
      }
    }

    // Verify qty=2 preserved in TikTok file 1
    const abTt1 = loadArrayBuffer('Untuk Dikirim pesanan-2026-12-10-09_45.csv');
    const resTt1 = parseMarketplaceBuffer(abTt1, 'Untuk Dikirim pesanan-2026-12-10-09_45.csv', MARKETPLACES.TIKTOK);
    const qty2Item = resTt1.items.find((i) => i.orderId === '587689313040697019');
    expect(qty2Item).toBeDefined();
    expect(qty2Item.qty).toBe(2);
    expect(qty2Item.variation).toBe('Merah');
  });
});

describe('Normalization, Deduplication, Grouping & PDF Generation', () => {
  const SAMPLE_CHECKLIST_DATE = new Date(2026, 11, 10, 12, 0, 0); // 10 Dec 2026

  it.skipIf(!hasLocalSamples)('filters out empty tracking numbers and yesterday <= 12:00 orders across all 11 sample files', () => {
    const entries = [
      ...SHOPEE_SAMPLES.map((s, idx) => ({
        id: `s-${idx}`,
        fileName: s.file,
        marketplace: MARKETPLACES.SHOPEE,
        accountName: s.account,
        parseResult: parseMarketplaceBuffer(loadArrayBuffer(s.file), s.file, MARKETPLACES.SHOPEE),
        error: null,
      })),
      ...TIKTOK_SAMPLES.map((t, idx) => ({
        id: `t-${idx}`,
        fileName: t.file,
        marketplace: MARKETPLACES.TIKTOK,
        accountName: t.account,
        parseResult: parseMarketplaceBuffer(loadArrayBuffer(t.file), t.file, MARKETPLACES.TIKTOK),
        error: null,
      })),
    ];

    const result = processUploadedFiles(entries, {
      checklistDate: SAMPLE_CHECKLIST_DATE,
      enableCutoffFilter: true,
    });

    expect(result.summary.totalFiles).toBe(11);
    expect(result.summary.shopeeOrders).toBe(12);
    expect(result.summary.tiktokOrders).toBe(8);
    expect(result.summary.totalOrders).toBe(20);
    expect(result.summary.skippedNoTrackingTotal).toBe(2);
    expect(result.summary.skippedCutoffTotal).toBe(4);
    expect(result.summary.otherStatusTotal).toBe(1);
    expect(result.summary.duplicateCount).toBe(0);
    // Shopee Akun 2 (1 empty resi), TikTok Akun 3 (09/12 12:07 < 13:00), TikTok Akun 4 (08/12) -> 8 active groups
    expect(result.groups).toHaveLength(8);
    expect(countUniqueResi(result.groups)).toBe(20);

    const pdf = buildChecklistPdf(result.groups, SAMPLE_CHECKLIST_DATE);
    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    const rawPdf = pdf.doc.output('arraybuffer');
    expect(rawPdf.byteLength).toBeGreaterThan(2000);
    const headerStr = Buffer.from(rawPdf.slice(0, 8)).toString('ascii');
    expect(headerStr.startsWith('%PDF-1.')).toBe(true);

    // Regression guard: ensure no black fill color (0 0 0 rg / 0 g) leaks into filled table cells
    const page1Ops = pdf.doc.internal.pages[1].join('\n');
    expect(page1Ops).not.toMatch(/(?:0 0 0 rg|0 g)\n[^\n]*\n[^\n]*re\nB/);

    // Verify embedded Arimo TrueType font (metric-compatible Arial) is present in PDF
    const rawPdfStr = Buffer.from(rawPdf).toString('latin1');
    expect(rawPdfStr).toMatch(/\/BaseFont[^\n]*Arimo/);
  });

  it('enforces exact 12:59:59 / 13:00:00 boundaries for yesterday and today', () => {
    const checklistDate = new Date(2026, 11, 10, 14, 0, 0); // Dec 10, 2026

    // Yesterday 12:59:59 -> excluded (covered yesterday)
    expect(checkPaymentCutoff(parseMarketplaceTimestamp('09/12/2026 12:59:59', 'DMY'), checklistDate)).toEqual({
      included: false,
      reason: 'before_cutoff',
    });

    // Yesterday 13:00:00 exact -> included
    expect(checkPaymentCutoff(parseMarketplaceTimestamp('2026-12-09 13:00', 'YMD'), checklistDate)).toEqual({
      included: true,
      reason: 'ok',
    });

    // Today 12:59:59 exact -> included (max 12:59:59 today)
    expect(checkPaymentCutoff(parseMarketplaceTimestamp('10/12/2026 12:59:59', 'DMY'), checklistDate)).toEqual({
      included: true,
      reason: 'ok',
    });

    // Today 13:00:00 exact -> excluded (belongs to tomorrow's checklist)
    expect(checkPaymentCutoff(parseMarketplaceTimestamp('2026-12-10 13:00', 'YMD'), checklistDate)).toEqual({
      included: false,
      reason: 'after_cutoff',
    });
  });

  it('counts unique tracking numbers and per-account breakdown across multi-item orders', () => {
    const groups = [
      {
        groupKey: 'Shopee::toko a',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'Toko A',
        items: [
          { trackingNumber: 'SPX001' },
          { trackingNumber: 'SPX001' },
          { trackingNumber: 'SPX002' },
        ],
      },
      {
        groupKey: 'TikTok Shop::toko b',
        marketplace: MARKETPLACES.TIKTOK,
        accountName: 'Toko B',
        items: [{ trackingNumber: 'JY001' }],
      },
    ];
    expect(countUniqueResi(groups)).toBe(3);
    expect(getAccountResiBreakdown(groups)).toEqual([
      { groupKey: 'Shopee::toko a', marketplace: MARKETPLACES.SHOPEE, accountName: 'Toko A', resiCount: 2 },
      { groupKey: 'TikTok Shop::toko b', marketplace: MARKETPLACES.TIKTOK, accountName: 'Toko B', resiCount: 1 },
    ]);
  });

  it.skipIf(!hasLocalSamples)('deduplicates strictly by (Marketplace, Nama Akun, ID Pesanan) and keeps distinct order IDs with identical products', () => {
    const sample6 = parseMarketplaceBuffer(
      loadArrayBuffer('Order.toship.20261110_20261210 (6).xlsx'),
      'Order.toship.20261110_20261210 (6).xlsx',
      MARKETPLACES.SHOPEE
    );

    // Note: sample (6) has 3 items with the SAME product & variation ('Tameng/Panel Cover Body Depan...', 'Hitam')
    // but DIFFERENT order IDs (261209EN9U1DM7, 261209ET823MWV, 261209F430FEXN). None should be deduped!
    // Uploading it twice under the SAME account name should dedupe all 4 rows from the second copy.
    // Uploading it under a DIFFERENT account name should keep all 4 rows.
    const entries = [
      {
        id: '1',
        fileName: 'a.xlsx',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'Toko A',
        parseResult: sample6,
        error: null,
      },
      {
        id: '2',
        fileName: 'a-copy.xlsx',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'toko a ',
        parseResult: sample6,
        error: null,
      },
      {
        id: '3',
        fileName: 'b.xlsx',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'Toko B',
        parseResult: sample6,
        error: null,
      },
    ];

    const result = processUploadedFiles(entries, {
      checklistDate: SAMPLE_CHECKLIST_DATE,
      enableCutoffFilter: true,
    });
    expect(result.summary.totalOrders).toBe(10);
    expect(result.summary.duplicateCount).toBe(5);
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0].items).toHaveLength(5);
    expect(result.groups[1].items).toHaveLength(5);
  });

  it('preserves multiple different products or variations sharing the same Order ID', () => {
    const multiItemEntries = [
      {
        id: 'multi-1',
        fileName: 'multi.xlsx',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'muriamotorparts',
        parseResult: {
          marketplace: MARKETPLACES.SHOPEE,
          totalRows: 2,
          eligibleCount: 2,
          skippedStatusCount: 0,
          items: [
            {
              marketplace: MARKETPLACES.SHOPEE,
              orderId: '261210G9329D0V',
              status: 'Perlu Dikirim',
              trackingNumber: 'SPXID06000000001C',
              productName: 'TAMENG DEPAN BEAT NEW LED DELUXE K1A',
              variation: 'HITAM DOFF',
              qty: 1,
            },
            {
              marketplace: MARKETPLACES.SHOPEE,
              orderId: '261210G9329D0V',
              status: 'Perlu Dikirim',
              trackingNumber: 'SPXID06000000001C',
              productName: 'COVER BODY BELAKANG KANAN KIRI BEAT NEW LED DELUXE K1A 2020 2021 2022 2023 HITAM PUTIH HITAM DOFF BIRU DOFF HIJAU DOFF TENSAI',
              variation: 'HITAM DOFF',
              qty: 1,
            },
          ],
        },
        error: null,
      },
    ];

    const result = processUploadedFiles(multiItemEntries);
    expect(result.summary.totalOrders).toBe(2);
    expect(result.summary.duplicateCount).toBe(0);
    expect(result.groups[0].items).toHaveLength(2);

    const pdf = buildChecklistPdf(result.groups, new Date('2026-12-10T10:00:00+07:00'));
    expect(pdf.pageCount).toBe(1);
    const rawPdf = pdf.doc.output('arraybuffer');
    expect(rawPdf.byteLength).toBeGreaterThan(1500);
  });

  it('keeps non-adjacent items of the same Order ID contiguous for merged packing/resi cells', () => {
    const entries = [
      {
        id: 'non-adj',
        fileName: 'non-adj.xlsx',
        marketplace: MARKETPLACES.SHOPEE,
        accountName: 'Toko Rapi',
        parseResult: {
          marketplace: MARKETPLACES.SHOPEE,
          totalRows: 3,
          eligibleCount: 3,
          skippedStatusCount: 0,
          items: [
            {
              marketplace: MARKETPLACES.SHOPEE,
              orderId: 'ORDER-A',
              status: 'Perlu Dikirim',
              trackingNumber: 'SPX-A',
              productName: 'Produk A1',
              variation: 'Hitam',
              qty: 1,
            },
            {
              marketplace: MARKETPLACES.SHOPEE,
              orderId: 'ORDER-B',
              status: 'Perlu Dikirim',
              trackingNumber: 'SPX-B',
              productName: 'Produk B1',
              variation: 'Merah',
              qty: 1,
            },
            {
              marketplace: MARKETPLACES.SHOPEE,
              orderId: 'ORDER-A',
              status: 'Perlu Dikirim',
              trackingNumber: 'SPX-A',
              productName: 'Produk A2',
              variation: 'Putih',
              qty: 2,
            },
          ],
        },
        error: null,
      },
    ];

    const result = processUploadedFiles(entries);
    expect(result.groups[0].items.map((i) => i.orderId)).toEqual([
      'ORDER-A',
      'ORDER-A',
      'ORDER-B',
    ]);
  });

  it('handles multi-page PDF pagination cleanly when a single account spans multiple pages', () => {
    const manyItems = Array.from({ length: 45 }, (_, idx) => ({
      uid: `row-${idx}`,
      marketplace: MARKETPLACES.SHOPEE,
      accountName: 'Toko Besar Multi Halaman',
      orderId: `261210TEST${String(idx + 1).padStart(4, '0')}`,
      trackingNumber: `SPXID06473713${String(idx + 1).padStart(4, '0')}C`,
      productName:
        'Panel Tameng Dada Depan Honda Beat FI ESP Eco Beat Street K81 Hitam Doff Kualitas Tinggi',
      variation: 'Hitam Doff, Plus Striping',
      qty: 1,
    }));

    const pdf = buildChecklistPdf(
      [
        {
          groupKey: 'Shopee::toko besar multi halaman',
          marketplace: MARKETPLACES.SHOPEE,
          accountName: 'Toko Besar Multi Halaman',
          items: manyItems,
        },
      ],
      new Date('2026-12-10T10:00:00+07:00')
    );

    expect(pdf.pageCount).toBeGreaterThanOrEqual(2);
  });

  it('extracts account name from filename by stripping only the final extension', () => {
    expect(extractAccountNameFromFileName('muriamotorparts.xlsx')).toBe('muriamotorparts');
    expect(extractAccountNameFromFileName('plasmaparts.motor.xlsx')).toBe('plasmaparts.motor');
    expect(extractAccountNameFromFileName('ADM Body Parts.csv')).toBe('ADM Body Parts');
  });

  it('rejects malformed CSV or missing Shopee sheet gracefully', () => {
    const badCsv = new TextEncoder().encode('col1,col2\n1,2').buffer;
    expect(() =>
      parseMarketplaceBuffer(badCsv, 'bad.csv', MARKETPLACES.TIKTOK)
    ).toThrow(/Kolom wajib TikTok Shop tidak lengkap/);

    const badExt = new TextEncoder().encode('hello').buffer;
    expect(() =>
      parseMarketplaceBuffer(badExt, 'notes.txt', MARKETPLACES.SHOPEE)
    ).toThrow(/tidak didukung/);
  });
});
