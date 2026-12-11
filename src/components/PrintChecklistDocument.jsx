import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MARKETPLACES, formatChecklistDate } from '../utils/constants.js';
import { countUniqueResi, getAccountResiBreakdown } from '../utils/processOrders.js';

function ChecklistColGroup() {
  return (
    <colgroup>
      <col style={{ width: '9mm' }} />
      <col style={{ width: '29mm' }} />
      <col style={{ width: '17mm' }} />
      <col style={{ width: '35mm' }} />
      <col style={{ width: '64mm' }} />
      <col style={{ width: '24mm' }} />
      <col style={{ width: '12mm' }} />
    </colgroup>
  );
}

function ChecklistTableHeader() {
  return (
    <thead>
      <tr>
        <th className="col-no">NO</th>
        <th className="col-account">NAMA AKUN</th>
        <th className="col-packing">PACKING</th>
        <th className="col-resi">NO RESI</th>
        <th className="col-product">NAMA BARANG</th>
        <th className="col-variation">VARIASI</th>
        <th className="col-qty">QTY</th>
      </tr>
    </thead>
  );
}

function computeOrderSpans(rows) {
  // Returns an array matching `rows`:
  // > 0 means start of a merged order block with that rowSpan;
  // 0 means continuation of the previous row's merged order block.
  const spans = new Array(rows.length).fill(1);
  let i = 0;
  while (i < rows.length) {
    const oid = rows[i].orderId;
    if (!oid) {
      spans[i] = 1;
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < rows.length && rows[j].orderId === oid) {
      spans[j] = 0;
      j += 1;
    }
    spans[i] = j - i;
    i = j;
  }
  return spans;
}

/**
 * Renders the A4 portrait checklist document with exact page pagination:
 * - Page 1 header: REKAP PENJUALAN ONLINE + Tanggal
 * - Yellow table header repeated on every page
 * - Account blocks merged vertically (rowspan) per page slice, centered
 * - When an account continues to the next page, both table header and account name repeat
 * - No row is ever split across pages
 */
export default function PrintChecklistDocument({
  selectedGroups,
  checklistDate,
  isPreviewVisible,
}) {
  const activeGroups = useMemo(
    () => (selectedGroups || []).filter((g) => g.items && g.items.length > 0),
    [selectedGroups]
  );

  const formattedDate = useMemo(
    () => formatChecklistDate(checklistDate || new Date()),
    [checklistDate]
  );

  const totalResiCount = useMemo(
    () => countUniqueResi(activeGroups),
    [activeGroups]
  );

  const accountBreakdown = useMemo(
    () => getAccountResiBreakdown(activeGroups),
    [activeGroups]
  );

  const measureRef = useRef(null);
  const [pages, setPages] = useState([]);

  useLayoutEffect(() => {
    if (activeGroups.length === 0) {
      setPages([]);
      return;
    }

    const container = measureRef.current;
    if (!container) return;

    const mmProbe = container.querySelector('[data-mm-probe]');
    const titleEl = container.querySelector('[data-title-probe]');
    const headerEl = container.querySelector('[data-header-probe]');
    const footerEl = container.querySelector('[data-footer-probe]');
    const summaryEl = container.querySelector('[data-summary-probe]');

    const probeHeight = mmProbe ? mmProbe.getBoundingClientRect().height : 378;
    const pxPerMm = probeHeight / 100;

    // Match .a4-page print box height (272mm) minus 4mm safety buffer so table + footer
    // use almost the full A4 height without creating blank overflow pages.
    const maxPageContentPx = (272 - 4) * pxPerMm;
    const titlePx = titleEl ? titleEl.getBoundingClientRect().height : 55;
    const headerPx = headerEl ? headerEl.getBoundingClientRect().height : 32;
    const footerPx = footerEl ? footerEl.getBoundingClientRect().height + 6 : 24;
    const summaryPx = summaryEl ? summaryEl.getBoundingClientRect().height + 8 : 28;

    const rowEls = container.querySelectorAll('tr[data-row-key]');
    const heightMap = new Map();
    rowEls.forEach((el) => {
      heightMap.set(el.getAttribute('data-row-key'), el.getBoundingClientRect().height);
    });

    const computedPages = [];
    let currentPage = {
      isFirst: true,
      slices: [],
      usedPx: titlePx + headerPx + footerPx,
    };

    for (let gIdx = 0; gIdx < activeGroups.length; gIdx++) {
      const group = activeGroups[gIdx];
      let currentSlice = null;
      let orderSeq = 0;
      let prevOrderKey = null;

      for (let rIdx = 0; rIdx < group.items.length; rIdx++) {
        const item = group.items[rIdx];
        const rowKey = `${gIdx}:${rIdx}`;
        const rowPx = heightMap.get(rowKey) || 28;
        const itemOrderKey = item.orderId ? `id:${item.orderId}` : `anon:${rIdx}`;

        if (itemOrderKey !== prevOrderKey) {
          orderSeq += 1;
          prevOrderKey = itemOrderKey;
        }

        if (currentPage.usedPx + rowPx > maxPageContentPx) {
          if (currentSlice && currentSlice.rows.length > 0) {
            currentPage.slices.push(currentSlice);
            currentSlice = null;
          }
          if (currentPage.slices.length > 0) {
            computedPages.push(currentPage);
          }
          currentPage = {
            isFirst: false,
            slices: [],
            usedPx: headerPx + footerPx,
          };
        }

        if (!currentSlice) {
          currentSlice = {
            groupKey: group.groupKey,
            marketplace: group.marketplace,
            accountName: group.accountName,
            rows: [],
            orderNumbers: [],
          };
        }

        currentSlice.rows.push(item);
        currentSlice.orderNumbers.push(orderSeq);
        currentPage.usedPx += rowPx;
      }

      if (currentSlice && currentSlice.rows.length > 0) {
        currentPage.slices.push(currentSlice);
      }
    }

    if (currentPage.slices.length > 0) {
      computedPages.push(currentPage);
    }

    // Ensure the "Total Resi" + account breakdown fits cleanly on the last page
    if (computedPages.length > 0) {
      const lastPage = computedPages[computedPages.length - 1];
      if (lastPage.usedPx + summaryPx > maxPageContentPx) {
        computedPages.push({
          isFirst: false,
          slices: [],
          usedPx: footerPx + summaryPx,
        });
      }
    }

    setPages(computedPages);
  }, [activeGroups, formattedDate, totalResiCount, accountBreakdown]);

  return (
    <>
      {/* Hidden measurement table at exact 190mm print width */}
      <div className="print-measure-stage" aria-hidden="true" ref={measureRef}>
        <div data-mm-probe style={{ height: '100mm', width: '1px' }} />
        <div className="checklist-doc-header" data-title-probe>
          <h1>REKAP PENJUALAN ONLINE</h1>
          <p>Tanggal: {formattedDate}</p>
        </div>
        <table className="checklist-table">
          <ChecklistColGroup />
          <thead data-header-probe>
            <tr>
              <th className="col-no">NO</th>
              <th className="col-account">NAMA AKUN</th>
              <th className="col-packing">PACKING</th>
              <th className="col-resi">NO RESI</th>
              <th className="col-product">NAMA BARANG</th>
              <th className="col-variation">VARIASI</th>
              <th className="col-qty">QTY</th>
            </tr>
          </thead>
          <tbody>
            {activeGroups.map((group, gIdx) =>
              group.items.map((item, rIdx) => (
                <tr key={`${gIdx}:${rIdx}`} data-row-key={`${gIdx}:${rIdx}`}>
                  <td className="col-no">{rIdx + 1}</td>
                  <td className="col-account">{group.accountName}</td>
                  <td className="col-packing" />
                  <td className="col-resi">{item.trackingNumber}</td>
                  <td className="col-product">
                    {item.isSpecialStatus && (
                      <div className="status-tag-print">[{item.status}]</div>
                    )}
                    {item.productName}
                  </td>
                  <td className="col-variation">{item.variation}</td>
                  <td className="col-qty">{item.qty}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <div className="checklist-summary-block" data-summary-probe>
          <div className="checklist-total-resi">
            Total Resi: <strong>{totalResiCount}</strong>
          </div>
          {accountBreakdown.length > 0 && (
            <ul className="checklist-resi-breakdown">
              {accountBreakdown.map((acc) => (
                <li key={acc.groupKey}>
                  {acc.accountName}: {acc.resiCount} resi
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="checklist-page-footer" data-footer-probe>
          Halaman 1 dari 1
        </div>
      </div>

      {/* Actual paginated A4 checklist sheets (visible in Print Preview tab and @media print) */}
      <div
        id="print-root"
        className={isPreviewVisible ? 'print-root print-root--visible' : 'print-root print-root--screen-hidden'}
      >
        {pages.length === 0 ? (
          <div className="a4-empty-notice">
            Tidak ada akun yang dipilih untuk dicetak.
          </div>
        ) : (
          pages.map((page, pageIdx) => (
            <div key={pageIdx} className="a4-page">
              <div className="a4-page-body">
                {page.isFirst && (
                  <div className="checklist-doc-header">
                    <h1>REKAP PENJUALAN ONLINE</h1>
                    <p>Tanggal: {formattedDate}</p>
                  </div>
                )}

                {page.slices.length > 0 && (
                  <table className="checklist-table">
                    <ChecklistColGroup />
                    <ChecklistTableHeader />
                    <tbody>
                      {page.slices.map((slice, sIdx) => {
                        const orderSpans = computeOrderSpans(slice.rows);
                        return slice.rows.map((item, rIdx) => {
                          const orderSpan = orderSpans[rIdx];
                          return (
                            <tr
                              key={`${pageIdx}-${sIdx}-${item.uid}`}
                              className={item.isSpecialStatus ? 'row-special-status' : undefined}
                            >
                              {orderSpan > 0 && (
                                <td className="col-no" rowSpan={orderSpan}>
                                  {slice.orderNumbers[rIdx]}
                                </td>
                              )}
                              {rIdx === 0 && (
                                <td
                                  className={`col-account ${
                                    slice.marketplace === MARKETPLACES.SHOPEE
                                      ? 'col-account--shopee'
                                      : slice.marketplace === MARKETPLACES.TIKTOK
                                        ? 'col-account--tiktok'
                                        : ''
                                  }`}
                                  rowSpan={slice.rows.length}
                                >
                                  {slice.accountName}
                                </td>
                              )}
                              {orderSpan > 0 && (
                                <td className="col-packing" rowSpan={orderSpan} />
                              )}
                              {orderSpan > 0 && (
                                <td className="col-resi" rowSpan={orderSpan}>
                                  {item.trackingNumber}
                                </td>
                              )}
                              <td className="col-product">
                                {item.isSpecialStatus && (
                                  <div className="status-tag-print">[{item.status}]</div>
                                )}
                                {item.productName}
                              </td>
                              <td className="col-variation">{item.variation}</td>
                              <td className="col-qty">{item.qty}</td>
                            </tr>
                          );
                        });
                      })}
                    </tbody>
                  </table>
                )}

                {pageIdx === pages.length - 1 && (
                  <div className="checklist-summary-block">
                    <div className="checklist-total-resi">
                      Total Resi: <strong>{totalResiCount}</strong>
                    </div>
                    {accountBreakdown.length > 0 && (
                      <ul className="checklist-resi-breakdown">
                        {accountBreakdown.map((acc) => (
                          <li key={acc.groupKey}>
                            {acc.accountName}: {acc.resiCount} resi
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="checklist-page-footer">
                Halaman {pageIdx + 1} dari {pages.length}
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
