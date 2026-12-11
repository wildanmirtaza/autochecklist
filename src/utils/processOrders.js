import { MARKETPLACES } from './constants.js';
import { checkPaymentCutoff } from './dateFilter.js';

/**
 * Evaluate a single file's parsed items against:
 * 1) non-empty tracking number
 * 2) payment cutoff window ((D-1) 12:00:00, D 12:00:00]
 */
export function evaluateFileItems(items, options = {}) {
  const { checklistDate = new Date(), enableCutoffFilter = true } = options;
  let eligibleItems = [];
  let skippedNoTrackingCount = 0;
  let skippedBeforeCutoffCount = 0;
  let skippedAfterCutoffCount = 0;

  for (const item of items || []) {
    const hasTracking =
      item.hasTracking !== undefined
        ? item.hasTracking
        : Boolean(item.trackingNumber && item.trackingNumber !== '-');

    if (!hasTracking) {
      skippedNoTrackingCount += 1;
      continue;
    }

    if (enableCutoffFilter) {
      const cutoff = checkPaymentCutoff(item.paymentTime, checklistDate);
      if (!cutoff.included) {
        if (cutoff.reason === 'before_cutoff') skippedBeforeCutoffCount += 1;
        else skippedAfterCutoffCount += 1;
        continue;
      }
    }

    eligibleItems.push(item);
  }

  return {
    eligibleItems,
    skippedNoTrackingCount,
    skippedBeforeCutoffCount,
    skippedAfterCutoffCount,
    skippedCutoffCount: skippedBeforeCutoffCount + skippedAfterCutoffCount,
  };
}

/**
 * Suggest a checklist date when uploaded files have valid tracked items that fall
 * outside the currently selected date (e.g. testing yesterday's export today).
 */
export function suggestChecklistDateFromFiles(files) {
  let latestTs = null;
  for (const fileEntry of files || []) {
    for (const item of fileEntry.parseResult?.items || []) {
      const hasTracking =
        item.hasTracking !== undefined
          ? item.hasTracking
          : Boolean(item.trackingNumber && item.trackingNumber !== '-');
      if (!hasTracking) continue;
      if (item.paymentTime instanceof Date && !Number.isNaN(item.paymentTime.getTime())) {
        const t = item.paymentTime.getTime();
        if (latestTs === null || t > latestTs) {
          latestTs = t;
        }
      }
    }
  }
  if (latestTs === null) return null;
  const d = new Date(latestTs);
  // If latest payment happened at or after 13:00:00, its checklist day is the next day;
  // otherwise (<= 12:59:59) its checklist day is that same day.
  if (d.getHours() >= 13) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12, 0, 0);
  }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
}

/**
 * Count unique non-empty tracking numbers across selected account groups.
 */
export function countUniqueResi(groups) {
  const unique = new Set();
  for (const group of groups || []) {
    for (const item of group.items || []) {
      const tr = String(item.trackingNumber ?? '').trim();
      if (tr && tr !== '-') {
        unique.add(tr);
      }
    }
  }
  return unique.size;
}

/**
 * Compute per-account tracking number counts in group display order.
 */
export function getAccountResiBreakdown(groups) {
  return (groups || [])
    .filter((g) => g.items && g.items.length > 0)
    .map((group) => ({
      groupKey: group.groupKey,
      marketplace: group.marketplace,
      accountName: group.accountName,
      resiCount: countUniqueResi([group]),
    }));
}

/**
 * Normalize and deduplicate orders across uploaded files.
 * Applies:
 * - Tracking number presence filter (empty resi -> skipped for next day)
 * - Payment cutoff window filter ((D-1) 12:00:00, D 12:00:00]
 * - Deduplication by (Marketplace, normalized Account Name, Order ID, Product Name, Variation)
 */
export function processUploadedFiles(files, options = {}) {
  const { checklistDate = new Date(), enableCutoffFilter = true } = options;

  const seenKeys = new Set();
  const normalizedRows = [];
  const duplicates = [];

  let shopeeCount = 0;
  let tiktokCount = 0;
  let otherStatusTotal = 0;
  let skippedNoTrackingTotal = 0;
  let skippedBeforeCutoffTotal = 0;
  let skippedAfterCutoffTotal = 0;
  let validFileCount = 0;
  const fileErrors = [];

  const groupMap = new Map();
  const groups = [];

  for (const fileEntry of files) {
    if (fileEntry.error || !fileEntry.parseResult) {
      fileErrors.push({
        fileName: fileEntry.fileName,
        error: fileEntry.error || 'File gagal diparse.',
      });
      continue;
    }

    const accountName = String(fileEntry.accountName ?? '').trim();
    if (!accountName) {
      fileErrors.push({
        fileName: fileEntry.fileName,
        error: 'Nama akun belum diisi.',
      });
      continue;
    }

    validFileCount += 1;

    const evaluated = evaluateFileItems(fileEntry.parseResult.items, {
      checklistDate,
      enableCutoffFilter,
    });
    skippedNoTrackingTotal += evaluated.skippedNoTrackingCount;
    skippedBeforeCutoffTotal += evaluated.skippedBeforeCutoffCount;
    skippedAfterCutoffTotal += evaluated.skippedAfterCutoffCount;

    const groupKey = `${fileEntry.marketplace}::${accountName.toLowerCase()}`;
    if (!groupMap.has(groupKey)) {
      const groupObj = {
        groupKey,
        marketplace: fileEntry.marketplace,
        accountName,
        selected: true,
        items: [],
      };
      groupMap.set(groupKey, groupObj);
      groups.push(groupObj);
    }
    const targetGroup = groupMap.get(groupKey);

    for (const item of evaluated.eligibleItems) {
      const itemProductKey = String(item.productName ?? '').trim().toLowerCase();
      const itemVariationKey = String(item.variation ?? '').trim().toLowerCase();
      const dedupKey = `${fileEntry.marketplace}::${accountName.toLowerCase()}::${item.orderId}::${itemProductKey}::${itemVariationKey}`;
      if (seenKeys.has(dedupKey)) {
        duplicates.push({
          marketplace: fileEntry.marketplace,
          accountName,
          orderId: item.orderId,
          productName: item.productName,
          variation: item.variation,
          fileName: fileEntry.fileName,
        });
        continue;
      }

      seenKeys.add(dedupKey);

      const record = {
        uid: `${fileEntry.marketplace}::${accountName.toLowerCase()}::${item.orderId}::${normalizedRows.length}`,
        groupKey,
        marketplace: fileEntry.marketplace,
        accountName,
        orderId: item.orderId,
        status: item.status || 'Perlu Dikirim',
        isSpecialStatus: Boolean(item.isSpecialStatus),
        trackingNumber: item.trackingNumber,
        productName: item.productName,
        variation: item.variation,
        qty: item.qty,
        paymentTimeText: item.paymentTimeText || '-',
      };

      if (record.isSpecialStatus) {
        otherStatusTotal += 1;
      }

      normalizedRows.push(record);
      targetGroup.items.push(record);

      if (fileEntry.marketplace === MARKETPLACES.SHOPEE) {
        shopeeCount += 1;
      } else if (fileEntry.marketplace === MARKETPLACES.TIKTOK) {
        tiktokCount += 1;
      }
    }
  }

  for (const group of groups) {
    const orderBuckets = new Map();
    const reorderedItems = [];
    for (let idx = 0; idx < group.items.length; idx++) {
      const item = group.items[idx];
      const bucketKey = item.orderId ? `id:${item.orderId}` : `anon:${idx}`;
      if (!orderBuckets.has(bucketKey)) {
        const list = [];
        orderBuckets.set(bucketKey, list);
        reorderedItems.push(list);
      }
      orderBuckets.get(bucketKey).push(item);
    }
    group.items = reorderedItems.flat();
  }

  // Only include account groups that still have >= 1 eligible item after filtering
  const nonEmptyGroups = groups.filter((g) => g.items.length > 0);

  return {
    rows: normalizedRows,
    groups: nonEmptyGroups,
    duplicates,
    fileErrors,
    summary: {
      totalFiles: files.length,
      validFiles: validFileCount,
      totalOrders: normalizedRows.length,
      shopeeOrders: shopeeCount,
      tiktokOrders: tiktokCount,
      duplicateCount: duplicates.length,
      otherStatusTotal,
      skippedNoTrackingTotal,
      skippedBeforeCutoffTotal,
      skippedAfterCutoffTotal,
      skippedCutoffTotal: skippedBeforeCutoffTotal + skippedAfterCutoffTotal,
    },
  };
}
