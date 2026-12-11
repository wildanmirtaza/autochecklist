import { jsPDF } from 'jspdf';
import {
  MARKETPLACES,
  formatChecklistDate,
  formatDateForFilename,
} from './constants.js';
import {
  ARIMO_BOLD_BASE64,
  ARIMO_REGULAR_BASE64,
} from '../assets/fonts/arimoBase64.js';
import { countUniqueResi, getAccountResiBreakdown } from './processOrders.js';

const PDF_FONT = 'Arimo';

function registerPdfFonts(doc) {
  doc.addFileToVFS('Arimo-Regular.ttf', ARIMO_REGULAR_BASE64);
  doc.addFont('Arimo-Regular.ttf', PDF_FONT, 'normal');
  doc.addFileToVFS('Arimo-Bold.ttf', ARIMO_BOLD_BASE64);
  doc.addFont('Arimo-Bold.ttf', PDF_FONT, 'bold');
}

// A4 Portrait dimensions in millimeters (aligned with Cetak Checklist print CSS)
const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN_X = 10;
const MARGIN_TOP = 10;
const USABLE_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 190mm
// Match Cetak Checklist printable box (272mm) minus 4mm safety buffer & ~6mm footer = 262mm content area -> Y=272mm
const PAGE_BOTTOM_Y = MARGIN_TOP + 262;
const FOOTER_Y = MARGIN_TOP + 271;

// Column widths summing strictly to 190mm
const COL = {
  NO: 9,
  NAMA_AKUN: 29,
  PACKING: 17,
  NO_RESI: 35,
  NAMA_BARANG: 64, // Widest column
  VARIASI: 24,
  QTY: 12,
};

const HEADER_HEIGHT = 8.2;
const CELL_PAD_X = 1.5;
const CELL_PAD_Y = 1.6;
const BODY_FONT_SIZE = 8.2;
const RESI_FONT_SIZE = 8;
const ACCOUNT_FONT_SIZE = 8.2;
const STATUS_TAG_FONT_SIZE = 7.4;
const LINE_HEIGHT = 3.82; // 8.2pt * 1.32
const MIN_ROW_HEIGHT = 7.2;

const FILL_WHITE = [255, 255, 255];
const FILL_YELLOW = [255, 230, 0];
const FILL_SPECIAL = [254, 243, 199];

function drawCellRect(doc, x, y, w, h, fillRgb = FILL_WHITE, lineWidth = 0.3) {
  doc.setFillColor(fillRgb[0], fillRgb[1], fillRgb[2]);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(lineWidth);
  doc.rect(x, y, w, h, 'FD');
}

/**
 * Sanitize rare non-WinAnsi characters so jsPDF built-in Helvetica never renders mojibake.
 */
function toPdfSafeText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '');
}

function drawTableHeader(doc, startY) {
  const headers = [
    { label: 'NO', width: COL.NO },
    { label: 'NAMA AKUN', width: COL.NAMA_AKUN },
    { label: 'PACKING', width: COL.PACKING },
    { label: 'NO RESI', width: COL.NO_RESI },
    { label: 'NAMA BARANG', width: COL.NAMA_BARANG },
    { label: 'VARIASI', width: COL.VARIASI },
    { label: 'QTY', width: COL.QTY },
  ];

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(8.2);

  let x = MARGIN_X;
  for (const h of headers) {
    drawCellRect(doc, x, startY, h.width, HEADER_HEIGHT, FILL_YELLOW, 0.35);
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(0, 0, 0);
    doc.text(h.label, x + h.width / 2, startY + HEADER_HEIGHT / 2 + 1.1, {
      align: 'center',
    });
    x += h.width;
  }

  return startY + HEADER_HEIGHT;
}

function drawAccountBlock(doc, accountName, marketplace, startY, height) {
  if (height <= 0) return;
  const x = MARGIN_X + COL.NO;
  drawCellRect(doc, x, startY, COL.NAMA_AKUN, height, FILL_WHITE, 0.3);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(ACCOUNT_FONT_SIZE);
  if (marketplace === MARKETPLACES.SHOPEE) {
    doc.setTextColor(220, 38, 38); // Red for Shopee
  } else if (marketplace === MARKETPLACES.TIKTOK) {
    doc.setTextColor(21, 128, 61); // Green for TikTok Shop
  } else {
    doc.setTextColor(0, 0, 0);
  }

  const safeName = toPdfSafeText(accountName);
  const lines = doc.splitTextToSize(safeName, COL.NAMA_AKUN - CELL_PAD_X * 2);
  const textBlockH = lines.length * LINE_HEIGHT;
  let textY = startY + (height - textBlockH) / 2 + 2.7;

  for (const line of lines) {
    doc.text(line, x + COL.NAMA_AKUN / 2, textY, { align: 'center' });
    textY += LINE_HEIGHT;
  }
}

function drawOrderMergedBlocks(
  doc,
  orderNo,
  trackingNumber,
  startY,
  height,
  isSpecialStatus = false
) {
  if (height <= 0) return;
  const noX = MARGIN_X;
  const packingX = MARGIN_X + COL.NO + COL.NAMA_AKUN;
  const resiX = packingX + COL.PACKING;
  const fillRgb = isSpecialStatus ? FILL_SPECIAL : FILL_WHITE;

  // Merged NO cell
  drawCellRect(doc, noX, startY, COL.NO, height, fillRgb, 0.3);
  drawCenteredLines(doc, [String(orderNo)], noX, startY, COL.NO, height, false);

  // Merged PACKING cell (always re-set fill color because setTextColor mutates PDF rg)
  drawCellRect(doc, packingX, startY, COL.PACKING, height, fillRgb, 0.3);

  // Merged NO RESI cell
  drawCellRect(doc, resiX, startY, COL.NO_RESI, height, fillRgb, 0.3);

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(RESI_FONT_SIZE);
  const resiLines = doc.splitTextToSize(
    toPdfSafeText(trackingNumber),
    COL.NO_RESI - CELL_PAD_X * 2
  );
  drawProductCellLines(doc, [], resiLines, resiX, startY, height, RESI_FONT_SIZE);
}

function drawCenteredLines(doc, lines, x, y, width, height, bold = false) {
  doc.setFont(PDF_FONT, bold ? 'bold' : 'normal');
  doc.setFontSize(BODY_FONT_SIZE);
  doc.setTextColor(0, 0, 0);

  const totalTextH = lines.length * LINE_HEIGHT;
  let textY = y + (height - totalTextH) / 2 + 2.7;
  for (const line of lines) {
    doc.text(line, x + width / 2, textY, { align: 'center' });
    textY += LINE_HEIGHT;
  }
}

function drawProductCellLines(
  doc,
  statusTagLines,
  productLines,
  x,
  y,
  height,
  fontSize = BODY_FONT_SIZE
) {
  const tagGap = statusTagLines.length > 0 ? 1.2 : 0;
  const allCount = statusTagLines.length + productLines.length;
  const totalTextH = allCount * LINE_HEIGHT + tagGap;
  let textY = y + (height - totalTextH) / 2 + 2.7;

  if (statusTagLines.length > 0) {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(STATUS_TAG_FONT_SIZE);
    const maxTagW = Math.max(...statusTagLines.map((l) => doc.getTextWidth(l)));
    const boxW = Math.min(maxTagW + 2.4, COL.NAMA_BARANG - CELL_PAD_X * 2);
    const boxH = statusTagLines.length * LINE_HEIGHT + 0.4;
    doc.setDrawColor(146, 64, 14);
    doc.setLineWidth(0.25);
    doc.rect(x + CELL_PAD_X, textY - 2.9, boxW, boxH, 'S');
    doc.setTextColor(146, 64, 14);
    for (const line of statusTagLines) {
      doc.text(line, x + CELL_PAD_X + 1.2, textY - 0.1);
      textY += LINE_HEIGHT;
    }
    textY += tagGap;
  }

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(fontSize);
  doc.setTextColor(0, 0, 0);
  for (const line of productLines) {
    doc.text(line, x + CELL_PAD_X, textY);
    textY += LINE_HEIGHT;
  }
}

function drawPageFooter(doc, pageNum, totalPages) {
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Halaman ${pageNum} dari ${totalPages}`,
    PAGE_WIDTH - MARGIN_X,
    FOOTER_Y,
    { align: 'right' }
  );
}

/**
 * Build a jsPDF document for the selected account groups.
 * Returns { doc, filename, pageCount }.
 */
export function buildChecklistPdf(selectedGroups, checklistDate = new Date()) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  registerPdfFonts(doc);

  const formattedDate = formatChecklistDate(checklistDate);

  // Page 1 Document Header (matching .checklist-doc-header)
  doc.setTextColor(0, 0, 0);
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(14);
  doc.text('REKAP PENJUALAN ONLINE', PAGE_WIDTH / 2, MARGIN_TOP + 4.5, {
    align: 'center',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(9.5);
  doc.text(`Tanggal: ${formattedDate}`, PAGE_WIDTH / 2, MARGIN_TOP + 10, {
    align: 'center',
  });

  let currentY = drawTableHeader(doc, MARGIN_TOP + 15);

  const activeGroups = selectedGroups.filter((g) => g.items && g.items.length > 0);

  for (const group of activeGroups) {
    let blockStartY = currentY;
    let blockHeight = 0;

    let orderStartY = currentY;
    let orderHeight = 0;
    let orderSeq = 0;
    let currentOrderKey = null;
    let currentTracking = '-';
    let currentOrderSpecial = false;

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(ACCOUNT_FONT_SIZE);
    const accountLines = doc.splitTextToSize(
      toPdfSafeText(group.accountName),
      COL.NAMA_AKUN - CELL_PAD_X * 2
    );
    const minAccountBlockH = accountLines.length * LINE_HEIGHT + CELL_PAD_Y * 2;

    for (let i = 0; i < group.items.length; i++) {
      const item = group.items[i];
      const itemOrderKey = item.orderId ? `id:${item.orderId}` : `anon:${i}`;
      const isSpecial = Boolean(item.isSpecialStatus);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(RESI_FONT_SIZE);
      const resiLines = doc.splitTextToSize(
        toPdfSafeText(item.trackingNumber),
        COL.NO_RESI - CELL_PAD_X * 2
      );

      let statusTagLines = [];
      if (isSpecial) {
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(STATUS_TAG_FONT_SIZE);
        statusTagLines = doc.splitTextToSize(
          toPdfSafeText(`[${String(item.status || 'STATUS LAIN').toUpperCase()}]`),
          COL.NAMA_BARANG - CELL_PAD_X * 2 - 2.4
        );
      }

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(BODY_FONT_SIZE);
      const productLines = doc.splitTextToSize(
        toPdfSafeText(item.productName),
        COL.NAMA_BARANG - CELL_PAD_X * 2
      );
      const variationLines = doc.splitTextToSize(
        toPdfSafeText(item.variation),
        COL.VARIASI - CELL_PAD_X * 2
      );

      const maxLines = Math.max(
        resiLines.length,
        statusTagLines.length + productLines.length,
        variationLines.length,
        1
      );
      const extraTagH = statusTagLines.length > 0 ? 1.2 : 0;
      let rowH = Math.max(
        MIN_ROW_HEIGHT,
        maxLines * LINE_HEIGHT + CELL_PAD_Y * 2 + extraTagH
      );

      // Ensure a 1-row account block still has enough vertical room for wrapped account name
      const isSingleRowGroup = group.items.length === 1;
      const isLastRow = i === group.items.length - 1;
      if (isSingleRowGroup || (isLastRow && blockHeight === 0)) {
        rowH = Math.max(rowH, minAccountBlockH);
      }

      // If switching to a different order before a potential page break, flush previous order block
      if (currentOrderKey !== null && itemOrderKey !== currentOrderKey && orderHeight > 0) {
        drawOrderMergedBlocks(
          doc,
          orderSeq,
          currentTracking,
          orderStartY,
          orderHeight,
          currentOrderSpecial
        );
        orderStartY = currentY;
        orderHeight = 0;
      }

      // Page break check BEFORE drawing row -> never split one row across pages
      if (currentY + rowH > PAGE_BOTTOM_Y) {
        if (orderHeight > 0) {
          drawOrderMergedBlocks(
            doc,
            orderSeq,
            currentTracking,
            orderStartY,
            orderHeight,
            currentOrderSpecial
          );
        }
        if (blockHeight > 0) {
          drawAccountBlock(doc, group.accountName, group.marketplace, blockStartY, blockHeight);
        }
        doc.addPage();
        currentY = drawTableHeader(doc, MARGIN_TOP);
        blockStartY = currentY;
        blockHeight = 0;
        orderStartY = currentY;
        orderHeight = 0;
        if (isLastRow) {
          rowH = Math.max(rowH, minAccountBlockH);
        }
      }

      if (currentOrderKey !== itemOrderKey) {
        orderSeq += 1;
        currentOrderKey = itemOrderKey;
        currentTracking = item.trackingNumber;
        currentOrderSpecial = isSpecial;
        orderStartY = currentY;
        orderHeight = 0;
      } else if (orderHeight === 0) {
        orderStartY = currentY;
      } else if (isSpecial) {
        currentOrderSpecial = true;
      }

      // Draw row cells (NO, NAMA AKUN, PACKING, NO RESI are drawn as merged vertical blocks)
      const rowFill = isSpecial ? FILL_SPECIAL : FILL_WHITE;
      let x = MARGIN_X + COL.NO + COL.NAMA_AKUN + COL.PACKING + COL.NO_RESI;

      // NAMA BARANG
      drawCellRect(doc, x, currentY, COL.NAMA_BARANG, rowH, rowFill, 0.3);
      drawProductCellLines(doc, statusTagLines, productLines, x, currentY, rowH);
      x += COL.NAMA_BARANG;

      // VARIASI
      drawCellRect(doc, x, currentY, COL.VARIASI, rowH, rowFill, 0.3);
      drawProductCellLines(doc, [], variationLines, x, currentY, rowH);
      x += COL.VARIASI;

      // QTY
      drawCellRect(doc, x, currentY, COL.QTY, rowH, rowFill, 0.3);
      drawCenteredLines(
        doc,
        [toPdfSafeText(String(item.qty))],
        x,
        currentY,
        COL.QTY,
        rowH,
        true
      );

      currentY += rowH;
      blockHeight += rowH;
      orderHeight += rowH;
    }

    // Close final merged order block & account block for this group
    if (orderHeight > 0) {
      drawOrderMergedBlocks(
        doc,
        orderSeq,
        currentTracking,
        orderStartY,
        orderHeight,
        currentOrderSpecial
      );
    }
    if (blockHeight > 0) {
      drawAccountBlock(doc, group.accountName, group.marketplace, blockStartY, blockHeight);
    }
  }

  // Draw total tracking number count and non-bold per-account breakdown below the final table
  // (matching .checklist-summary-block in Cetak Checklist)
  const totalResiCount = countUniqueResi(activeGroups);
  const accountBreakdown = getAccountResiBreakdown(activeGroups);
  const summaryHeaderH = 7;
  const breakdownLineH = 5.63; // 11pt * 1.45
  const totalSummaryH = 4 + summaryHeaderH + 1.5 + accountBreakdown.length * breakdownLineH;

  if (currentY + totalSummaryH > PAGE_BOTTOM_Y) {
    doc.addPage();
    currentY = MARGIN_TOP;
  } else {
    currentY += 4;
  }

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(0, 0, 0);
  doc.text(`Total Resi: ${totalResiCount}`, MARGIN_X, currentY + 4.5);
  currentY += summaryHeaderH + 1.5;

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 0);
  doc.setFillColor(0, 0, 0);
  for (const acc of accountBreakdown) {
    if (currentY + breakdownLineH > PAGE_BOTTOM_Y) {
      doc.addPage();
      currentY = MARGIN_TOP + 2;
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(11);
      doc.setTextColor(0, 0, 0);
      doc.setFillColor(0, 0, 0);
    }
    doc.circle(MARGIN_X + 2.2, currentY + 2.6, 0.65, 'F');
    doc.text(
      toPdfSafeText(`${acc.accountName}: ${acc.resiCount} resi`),
      MARGIN_X + 4.5,
      currentY + 3.9
    );
    currentY += breakdownLineH;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    drawPageFooter(doc, p, totalPages);
  }

  const filename = `Checklist-Pesanan-${formatDateForFilename(checklistDate)}.pdf`;
  return { doc, filename, pageCount: totalPages };
}

export function downloadChecklistPdf(selectedGroups, checklistDate = new Date()) {
  const { doc, filename } = buildChecklistPdf(selectedGroups, checklistDate);
  doc.save(filename);
  return filename;
}
