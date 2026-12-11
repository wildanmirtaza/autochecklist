import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  GripVertical,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { MARKETPLACES, formatChecklistDate } from './utils/constants.js';
import {
  detectMarketplaceHint,
  extractAccountNameFromFileName,
  isSupportedExtension,
  parseMarketplaceBuffer,
} from './parsers/fileParser.js';
import {
  evaluateFileItems,
  processUploadedFiles,
  suggestChecklistDateFromFiles,
} from './utils/processOrders.js';
import {
  fromDateInputValue,
  getChecklistCutoffWindow,
  toDateInputValue,
} from './utils/dateFilter.js';
import { downloadChecklistPdf } from './utils/pdfGenerator.js';
import PrintChecklistDocument from './components/PrintChecklistDocument.jsx';

let nextFileId = 1;

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function AccountNameEditor({ value, onCommit }) {
  const [draft, setDraft] = useState(value);

  React.useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(value);
      return;
    }
    if (trimmed !== value) {
      onCommit(trimmed);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1 }}>
      <input
        type="text"
        className="input"
        style={{ minWidth: '170px', maxWidth: '260px', width: '100%' }}
        value={draft}
        aria-label="Ubah nama akun"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
      />
      {draft.trim() && draft.trim() !== value && (
        <button
          type="button"
          className="btn"
          style={{ padding: '5px 10px', fontSize: '12px' }}
          onMouseDown={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          Simpan
        </button>
      )}
    </div>
  );
}

export default function App() {
  const fileInputRef = useRef(null);

  const [files, setFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState('');

  // Processed checklist state
  const [processed, setProcessed] = useState(null);
  const [groupOrderKeys, setGroupOrderKeys] = useState([]);
  const [selectedGroupKeys, setSelectedGroupKeys] = useState(new Set());
  const [checklistDate, setChecklistDate] = useState(() => new Date());
  const [enableCutoffFilter, setEnableCutoffFilter] = useState(true);

  // Preview filters & active view tab (persisted across tab switch)
  const [activeTab, setActiveTab] = useState('preview'); // 'preview' | 'print'
  const [searchQuery, setSearchQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [showDuplicatesDetail, setShowDuplicatesDetail] = useState(false);

  // Drag-and-drop reorder state (files & account groups)
  const dragFileAllowedIdRef = useRef(null);
  const [dragFileIdx, setDragFileIdx] = useState(null);
  const [dragOverFileIdx, setDragOverFileIdx] = useState(null);

  const dragGroupAllowedKeyRef = useRef(null);
  const [dragGroupIdx, setDragGroupIdx] = useState(null);
  const [dragOverGroupIdx, setDragOverGroupIdx] = useState(null);

  const handleFilesAdded = useCallback(async (fileList) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setValidationError('');

    const newEntries = await Promise.all(
      incoming.map(async (file) => {
        const id = `file-${nextFileId++}`;
        const marketplace = detectMarketplaceHint(file.name);
        const accountName = extractAccountNameFromFileName(file.name);

        if (!isSupportedExtension(file.name)) {
          return {
            id,
            fileName: file.name,
            fileSize: file.size,
            marketplace,
            accountName,
            buffer: null,
            parseResult: null,
            error: 'Format file tidak didukung. Gunakan .xlsx, .xls, atau .csv.',
          };
        }

        try {
          const buffer = await file.arrayBuffer();
          const parseResult = parseMarketplaceBuffer(buffer, file.name, marketplace);
          return {
            id,
            fileName: file.name,
            fileSize: file.size,
            marketplace,
            accountName,
            buffer,
            parseResult,
            error: null,
          };
        } catch (err) {
          return {
            id,
            fileName: file.name,
            fileSize: file.size,
            marketplace,
            accountName,
            buffer: null,
            parseResult: null,
            error: err?.message || 'Gagal membaca file.',
          };
        }
      })
    );

    setFiles((prev) => [...prev, ...newEntries]);
    // Require explicit re-process when file list changes
    setProcessed(null);
  }, []);

  const handleFileInputChange = (e) => {
    handleFilesAdded(e.target.files);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    handleFilesAdded(e.dataTransfer.files);
  };

  const handleRemoveFile = (id) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
    setProcessed(null);
    setValidationError('');
  };

  const handleMoveFile = (index, direction) => {
    setFiles((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setProcessed(null);
  };

  const handleReorderFile = (fromIndex, toIndex) => {
    if (
      fromIndex === null ||
      toIndex === null ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0
    ) {
      return;
    }
    setFiles((prev) => {
      if (fromIndex >= prev.length || toIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setProcessed(null);
  };

  const runProcessing = useCallback(
    (
      fileListToProcess,
      preserveOrderAndSelection = false,
      targetDate = checklistDate,
      useCutoff = enableCutoffFilter
    ) => {
      const result = processUploadedFiles(fileListToProcess, {
        checklistDate: targetDate,
        enableCutoffFilter: useCutoff,
      });
      const nextOrder = result.groups.map((g) => g.groupKey);

      setProcessed(result);

      if (preserveOrderAndSelection) {
        setGroupOrderKeys((prevOrder) => {
          const kept = prevOrder.filter((k) => nextOrder.includes(k));
          const added = nextOrder.filter((k) => !kept.includes(k));
          return [...kept, ...added];
        });
        setSelectedGroupKeys((prevSelected) => {
          const nextSet = new Set();
          for (const key of nextOrder) {
            if (prevSelected.has(key) || !groupOrderKeys.includes(key)) {
              nextSet.add(key);
            }
          }
          return nextSet;
        });
      } else {
        setGroupOrderKeys(nextOrder);
        setSelectedGroupKeys(new Set(nextOrder));
      }

      setAccountFilter('ALL');
    },
    [groupOrderKeys, checklistDate, enableCutoffFilter]
  );

  const handleChangeChecklistDate = (nextDate) => {
    setChecklistDate(nextDate);
    if (processed) {
      runProcessing(files, true, nextDate, enableCutoffFilter);
    }
  };

  const handleToggleCutoffFilter = (nextEnabled) => {
    setEnableCutoffFilter(nextEnabled);
    if (processed) {
      runProcessing(files, true, checklistDate, nextEnabled);
    }
  };

  const handleProcessData = () => {
    if (files.length === 0) {
      setValidationError('Silakan unggah minimal satu file ekspor terlebih dahulu.');
      return;
    }

    const validFiles = files.filter((f) => !f.error && f.parseResult);
    if (validFiles.length === 0) {
      setValidationError(
        'Semua file yang diunggah bermasalah. Periksa pesan error pada daftar file.'
      );
      return;
    }

    setValidationError('');
    runProcessing(files, false);
  };

  const handleReset = () => {
    setFiles([]);
    setProcessed(null);
    setGroupOrderKeys([]);
    setSelectedGroupKeys(new Set());
    setChecklistDate(new Date());
    setEnableCutoffFilter(true);
    setSearchQuery('');
    setAccountFilter('ALL');
    setActiveTab('preview');
    setValidationError('');
    setShowDuplicatesDetail(false);
  };

  // Ordered account groups after processing
  const orderedGroups = useMemo(() => {
    if (!processed) return [];
    const map = new Map(processed.groups.map((g) => [g.groupKey, g]));
    const result = [];
    for (const key of groupOrderKeys) {
      if (map.has(key)) {
        result.push(map.get(key));
        map.delete(key);
      }
    }
    for (const leftover of map.values()) {
      result.push(leftover);
    }
    return result;
  }, [processed, groupOrderKeys]);

  const selectedGroupsForOutput = useMemo(
    () => orderedGroups.filter((g) => selectedGroupKeys.has(g.groupKey)),
    [orderedGroups, selectedGroupKeys]
  );

  const selectedOrdersCount = useMemo(
    () => selectedGroupsForOutput.reduce((sum, g) => sum + g.items.length, 0),
    [selectedGroupsForOutput]
  );

  const canOutputDocument =
    Boolean(processed) &&
    selectedGroupsForOutput.length > 0 &&
    selectedOrdersCount > 0;

  const handleToggleGroupSelected = (groupKey) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const handleSelectAllGroups = () => {
    setSelectedGroupKeys(new Set(orderedGroups.map((g) => g.groupKey)));
  };

  const handleDeselectAllGroups = () => {
    setSelectedGroupKeys(new Set());
  };

  const handleMoveGroupOrder = (index, direction) => {
    const keys = orderedGroups.map((g) => g.groupKey);
    const target = index + direction;
    if (target < 0 || target >= keys.length) return;
    const next = [...keys];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setGroupOrderKeys(next);
  };

  const handleReorderGroupOrder = (fromIndex, toIndex) => {
    if (
      fromIndex === null ||
      toIndex === null ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0
    ) {
      return;
    }
    const keys = orderedGroups.map((g) => g.groupKey);
    if (fromIndex >= keys.length || toIndex >= keys.length) return;
    const next = [...keys];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setGroupOrderKeys(next);
  };

  const handleRenameGroupBeforePrint = (oldGroupKey, marketplace, newName) => {
    const trimmedNew = newName;
    const updatedFiles = files.map((f) => {
      const fKey = `${f.marketplace}::${String(f.accountName).trim().toLowerCase()}`;
      if (fKey === oldGroupKey && f.marketplace === marketplace) {
        return { ...f, accountName: trimmedNew };
      }
      return f;
    });
    setFiles(updatedFiles);

    if (trimmedNew.trim()) {
      const newKey = `${marketplace}::${trimmedNew.trim().toLowerCase()}`;
      const nextOrder = groupOrderKeys.map((k) => (k === oldGroupKey ? newKey : k));
      const dedupedOrder = [...new Set(nextOrder)];
      const nextSelected = new Set(
        Array.from(selectedGroupKeys).map((k) => (k === oldGroupKey ? newKey : k))
      );

      const result = processUploadedFiles(updatedFiles, {
        checklistDate,
        enableCutoffFilter,
      });
      setProcessed(result);
      setGroupOrderKeys(dedupedOrder);
      setSelectedGroupKeys(nextSelected);
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!processed) return [];
    const q = searchQuery.trim().toLowerCase();

    // Follow orderedGroups order in preview table as well
    const rowsInGroupOrder = orderedGroups.flatMap((g) => g.items);

    return rowsInGroupOrder.filter((row) => {
      if (accountFilter !== 'ALL' && row.groupKey !== accountFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.trackingNumber.toLowerCase().includes(q) ||
        row.productName.toLowerCase().includes(q) ||
        row.orderId.toLowerCase().includes(q) ||
        row.variation.toLowerCase().includes(q) ||
        row.accountName.toLowerCase().includes(q)
      );
    });
  }, [processed, orderedGroups, accountFilter, searchQuery]);

  const handlePrint = () => {
    if (!canOutputDocument) return;
    window.print();
  };

  const handleDownloadPdf = () => {
    if (!canOutputDocument) return;
    downloadChecklistPdf(selectedGroupsForOutput, checklistDate);
  };

  const cutoffWindow = useMemo(
    () => getChecklistCutoffWindow(checklistDate),
    [checklistDate]
  );

  const suggestedChecklistDate = useMemo(
    () => suggestChecklistDateFromFiles(files),
    [files]
  );

  return (
    <>
      <div className="app-shell no-print">
        {/* A. HEADER */}
        <header className="app-header">
          <div>
            <h1 className="app-title">Checklist Pesanan Online</h1>
            <p className="app-subtitle">
              Otomatisasi rekap pesanan dari berbagai marketplace.
            </p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
            <div className="header-date" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Tanggal Checklist:</span>
              <input
                type="date"
                className="input"
                style={{ padding: '3px 8px', fontSize: '13px' }}
                value={toDateInputValue(checklistDate)}
                onChange={(e) =>
                  handleChangeChecklistDate(fromDateInputValue(e.target.value))
                }
                aria-label="Tanggal Checklist"
              />
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={enableCutoffFilter}
                onChange={(e) => handleToggleCutoffFilter(e.target.checked)}
              />
              <span>
                Filter waktu bayar (&ge; {formatChecklistDate(cutoffWindow.startInclusive)} 13:00 s/d &lt;{' '}
                {formatChecklistDate(cutoffWindow.endExclusive)} 13:00 / maks. 12:59:59)
              </span>
            </label>
          </div>
        </header>

        {/* B. AREA UPLOAD */}
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Upload size={17} />
              Upload File Ekspor Seller Center
            </h2>
            {files.length > 0 && (
              <span className="badge badge-neutral">
                {files.length} file diunggah
              </span>
            )}
          </div>
          <div className="panel-body">
            <div
              className={`dropzone ${isDragging ? 'dropzone--active' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv"
                onChange={handleFileInputChange}
                style={{ display: 'none' }}
              />
              <div className="dropzone-icon">
                <FileSpreadsheet size={20} />
              </div>
              <p className="dropzone-title">
                Tarik dan lepaskan file Shopee (.xlsx/.xls) atau TikTok Shop (.csv) di sini
              </p>
              <p className="dropzone-hint">
                Mendukung upload banyak file sekaligus. Nama akun otomatis mengikuti nama file (tanpa ekstensi).
              </p>
              <button
                type="button"
                className="btn"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={15} />
                Pilih File
              </button>
            </div>

            {files.length > 0 && (
              <div className="file-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '112px' }}>Urutan</th>
                      <th>File &amp; Jumlah Data</th>
                      <th style={{ width: '64px', textAlign: 'center' }}>Hapus</th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((file, idx) => {
                      const fileEval =
                        !file.error && file.parseResult
                          ? evaluateFileItems(file.parseResult.items, {
                              checklistDate,
                              enableCutoffFilter,
                            })
                          : null;

                      const rowClasses = [
                        dragFileIdx === idx ? 'drag-row-dragging' : '',
                        dragOverFileIdx === idx && dragFileIdx !== idx ? 'drag-row-over' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');

                      return (
                        <tr
                          key={file.id}
                          draggable
                          className={rowClasses || undefined}
                          onDragStart={(e) => {
                            if (dragFileAllowedIdRef.current !== file.id) {
                              e.preventDefault();
                              return;
                            }
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', file.id);
                            setDragFileIdx(idx);
                          }}
                          onDragOver={(e) => {
                            if (dragFileIdx === null) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverFileIdx !== idx) {
                              setDragOverFileIdx(idx);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleReorderFile(dragFileIdx, idx);
                            dragFileAllowedIdRef.current = null;
                            setDragFileIdx(null);
                            setDragOverFileIdx(null);
                          }}
                          onDragEnd={() => {
                            dragFileAllowedIdRef.current = null;
                            setDragFileIdx(null);
                            setDragOverFileIdx(null);
                          }}
                        >
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <button
                                type="button"
                                className="drag-handle"
                                title="Seret untuk ubah urutan"
                                aria-label={`Seret file ${file.fileName}`}
                                onPointerDown={() => {
                                  dragFileAllowedIdRef.current = file.id;
                                }}
                                onPointerUp={() => {
                                  dragFileAllowedIdRef.current = null;
                                }}
                              >
                                <GripVertical size={14} />
                              </button>
                              <span
                                style={{
                                  minWidth: '18px',
                                  fontWeight: 600,
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                {idx + 1}.
                              </span>
                              <button
                                type="button"
                                className="btn btn-icon"
                                title="Geser naik"
                                disabled={idx === 0}
                                onClick={() => handleMoveFile(idx, -1)}
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-icon"
                                title="Geser turun"
                                disabled={idx === files.length - 1}
                                onClick={() => handleMoveFile(idx, 1)}
                              >
                                <ArrowDown size={13} />
                              </button>
                            </div>
                          </td>
                          <td>
                            <div
                              className="file-name-cell"
                              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}
                            >
                              <span>{file.fileName}</span>
                              <span
                                className={`badge ${
                                  file.marketplace === MARKETPLACES.SHOPEE
                                    ? 'badge-shopee'
                                    : 'badge-tiktok'
                                }`}
                              >
                                {file.marketplace}
                              </span>
                              <span
                                style={{
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  color:
                                    file.marketplace === MARKETPLACES.SHOPEE
                                      ? '#dc2626'
                                      : '#15803d',
                                }}
                              >
                                Akun: {file.accountName}
                              </span>
                            </div>
                            {file.error ? (
                              <div className="file-error-text">{file.error}</div>
                            ) : (
                              <div className="file-meta-sub">
                                {formatBytes(file.fileSize)} &middot;{' '}
                                <strong>{file.parseResult?.totalRows ?? 0}</strong> baris total &middot;{' '}
                                <span style={{ color: 'var(--success-text)', fontWeight: 600 }}>
                                  {fileEval?.eligibleItems.length ?? 0} siap checklist
                                </span>
                                {fileEval?.skippedNoTrackingCount > 0 && (
                                  <span style={{ color: 'var(--text-muted)' }}>
                                    {' '}
                                    &middot; {fileEval.skippedNoTrackingCount} resi kosong (besok)
                                  </span>
                                )}
                                {fileEval?.skippedCutoffCount > 0 && (
                                  <span style={{ color: 'var(--text-muted)' }}>
                                    {' '}
                                    &middot; {fileEval.skippedCutoffCount} di luar batas jam 13:00
                                  </span>
                                )}
                                {file.parseResult?.otherStatusCount > 0 && (
                                  <span style={{ color: 'var(--warn-text)', fontWeight: 600 }}>
                                    {' '}
                                    &middot; {file.parseResult.otherStatusCount} status lain (ditandai)
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn btn-danger-ghost"
                              title="Hapus file"
                              onClick={() => handleRemoveFile(file.id)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {validationError && (
          <div className="alert alert-danger" role="alert">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
            <div>{validationError}</div>
          </div>
        )}

        {/* E. AKSI */}
        <div className="action-bar">
          <div className="action-group">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleProcessData}
              disabled={files.length === 0}
            >
              <CheckCircle2 size={16} />
              Proses Data
            </button>
            <button
              type="button"
              className="btn"
              onClick={handleReset}
              disabled={files.length === 0 && !processed}
            >
              <RotateCcw size={15} />
              Reset
            </button>
          </div>

          <div className="action-group">
            <button
              type="button"
              className="btn"
              onClick={handlePrint}
              disabled={!canOutputDocument}
            >
              <Printer size={15} />
              Cetak Checklist
            </button>
            <button
              type="button"
              className="btn btn-blue"
              onClick={handleDownloadPdf}
              disabled={!canOutputDocument}
            >
              <Download size={15} />
              Download PDF
            </button>
          </div>
        </div>

        {/* C. RINGKASAN IMPOR */}
        {processed && (
          <>
            <section className="summary-strip" aria-label="Ringkasan Impor">
              <div className="summary-cell">
                <div className="summary-label">Total File Diunggah</div>
                <div className="summary-value">{processed.summary.totalFiles}</div>
              </div>
              <div className="summary-cell">
                <div className="summary-label">Total Pesanan Ditemukan</div>
                <div className="summary-value">{processed.summary.totalOrders}</div>
              </div>
              <div className="summary-cell">
                <div className="summary-label">Total Pesanan Shopee</div>
                <div className="summary-value">{processed.summary.shopeeOrders}</div>
              </div>
              <div className="summary-cell">
                <div className="summary-label">Total Pesanan TikTok Shop</div>
                <div className="summary-value">{processed.summary.tiktokOrders}</div>
              </div>
              <div className="summary-cell">
                <div className="summary-label">Duplikat Diabaikan</div>
                <div
                  className={`summary-value ${
                    processed.summary.duplicateCount > 0 ? 'summary-value--warn' : ''
                  }`}
                >
                  {processed.summary.duplicateCount}
                </div>
              </div>
            </section>

            {processed.fileErrors.length > 0 && (
              <div className="alert alert-danger">
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <div>
                  <strong>{processed.fileErrors.length} file dilewati karena error:</strong>{' '}
                  {processed.fileErrors
                    .map((fe) => `${fe.fileName} (${fe.error})`)
                    .join('; ')}
                </div>
              </div>
            )}

            {(processed.summary.skippedNoTrackingTotal > 0 ||
              processed.summary.skippedCutoffTotal > 0) && (
              <div className="alert alert-info">
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                  }}
                >
                  <div>
                    <strong>Pesanan disaring otomatis:</strong>{' '}
                    {processed.summary.skippedNoTrackingTotal > 0 && (
                      <span>
                        {processed.summary.skippedNoTrackingTotal} belum ada nomor resi
                        (diproses besok)
                      </span>
                    )}
                    {processed.summary.skippedNoTrackingTotal > 0 &&
                      processed.summary.skippedCutoffTotal > 0 && <span> &middot; </span>}
                    {processed.summary.skippedCutoffTotal > 0 && (
                      <span>
                        {processed.summary.skippedCutoffTotal} pembayaran di luar rentang
                        checklist (&ge; kemarin 13:00 s/d &lt; hari ini 13:00 / maks. 12:59:59)
                      </span>
                    )}
                  </div>
                  {processed.summary.totalOrders === 0 &&
                    suggestedChecklistDate &&
                    toDateInputValue(suggestedChecklistDate) !==
                      toDateInputValue(checklistDate) && (
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: '12px' }}
                        onClick={() => handleChangeChecklistDate(suggestedChecklistDate)}
                      >
                        Gunakan Tanggal {formatChecklistDate(suggestedChecklistDate)}
                      </button>
                    )}
                </div>
              </div>
            )}

            {processed.summary.otherStatusTotal > 0 && (
              <div className="alert alert-warn">
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <div>
                  <strong>Perhatian status pesanan:</strong> Terdapat{' '}
                  {processed.summary.otherStatusTotal} baris pesanan dengan status
                  selain Perlu Dikirim. Pesanan tetap dicantumkan dan diberi tanda
                  khusus pada tabel.
                </div>
              </div>
            )}

            {processed.summary.duplicateCount > 0 && (
              <div className="alert alert-warn">
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <span>
                      <strong>Data duplikat ditemukan:</strong>{' '}
                      {processed.summary.duplicateCount} baris item pesanan dengan
                      kombinasi Marketplace, Nama Akun, ID Pesanan, Nama Barang, dan
                      Variasi yang sama telah diabaikan.
                    </span>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: '12px' }}
                      onClick={() => setShowDuplicatesDetail((v) => !v)}
                    >
                      {showDuplicatesDetail ? 'Sembunyikan Detail' : 'Lihat Detail'}
                    </button>
                  </div>
                  {showDuplicatesDetail && (
                    <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontSize: '12.5px' }}>
                      {processed.duplicates.map((dup, idx) => (
                        <li key={idx}>
                          [{dup.marketplace}] <strong>{dup.accountName}</strong> &mdash; ID{' '}
                          <span className="mono">{dup.orderId}</span> ({dup.productName}) dari{' '}
                          {dup.fileName}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* KELOMPOK AKUN & URUTAN CETAK */}
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  Pengaturan Kelompok Akun &amp; Urutan Cetak
                </h2>
                <div className="action-group">
                  <span style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                    Terpilih: <strong>{selectedGroupsForOutput.length}</strong> akun (
                    <strong>{selectedOrdersCount}</strong> pesanan)
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 10px', fontSize: '12px' }}
                    onClick={handleSelectAllGroups}
                  >
                    Pilih Semua
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 10px', fontSize: '12px' }}
                    onClick={handleDeselectAllGroups}
                  >
                    Kosongkan
                  </button>
                </div>
              </div>
              <div className="panel-body">
                <div className="account-grid">
                  {orderedGroups.map((group, idx) => {
                    const isChecked = selectedGroupKeys.has(group.groupKey);
                    const groupRowClasses = [
                      'account-row',
                      dragGroupIdx === idx ? 'drag-row-dragging' : '',
                      dragOverGroupIdx === idx && dragGroupIdx !== idx ? 'drag-row-over' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <div
                        key={group.groupKey}
                        draggable
                        className={groupRowClasses}
                        onDragStart={(e) => {
                          if (dragGroupAllowedKeyRef.current !== group.groupKey) {
                            e.preventDefault();
                            return;
                          }
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', group.groupKey);
                          setDragGroupIdx(idx);
                        }}
                        onDragOver={(e) => {
                          if (dragGroupIdx === null) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverGroupIdx !== idx) {
                            setDragOverGroupIdx(idx);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleReorderGroupOrder(dragGroupIdx, idx);
                          dragGroupAllowedKeyRef.current = null;
                          setDragGroupIdx(null);
                          setDragOverGroupIdx(null);
                        }}
                        onDragEnd={() => {
                          dragGroupAllowedKeyRef.current = null;
                          setDragGroupIdx(null);
                          setDragOverGroupIdx(null);
                        }}
                      >
                        <div className="account-row-left">
                          <button
                            type="button"
                            className="drag-handle"
                            title="Seret untuk ubah urutan kelompok"
                            aria-label={`Seret urutan akun ${group.accountName}`}
                            onPointerDown={() => {
                              dragGroupAllowedKeyRef.current = group.groupKey;
                            }}
                            onPointerUp={() => {
                              dragGroupAllowedKeyRef.current = null;
                            }}
                          >
                            <GripVertical size={15} />
                          </button>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleGroupSelected(group.groupKey)}
                            aria-label={`Pilih akun ${group.accountName}`}
                            style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                          />
                          <span
                            className={`badge ${
                              group.marketplace === MARKETPLACES.SHOPEE
                                ? 'badge-shopee'
                                : 'badge-tiktok'
                            }`}
                          >
                            {group.marketplace}
                          </span>
                          <AccountNameEditor
                            value={group.accountName}
                            onCommit={(newName) =>
                              handleRenameGroupBeforePrint(
                                group.groupKey,
                                group.marketplace,
                                newName
                              )
                            }
                          />
                        </div>
                        <div className="account-row-right">
                          <span className="badge badge-neutral">
                            {group.items.length} pesanan
                          </span>
                          <button
                            type="button"
                            className="btn btn-icon"
                            title="Naikkan urutan kelompok"
                            disabled={idx === 0}
                            onClick={() => handleMoveGroupOrder(idx, -1)}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-icon"
                            title="Turunkan urutan kelompok"
                            disabled={idx === orderedGroups.length - 1}
                            onClick={() => handleMoveGroupOrder(idx, 1)}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* D. PREVIEW DATA & PRATINJAU CETAK */}
            <section className="panel">
              <div className="panel-header">
                <div className="tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'preview'}
                    className={`tab-btn ${activeTab === 'preview' ? 'tab-btn--active' : ''}`}
                    onClick={() => setActiveTab('preview')}
                  >
                    <FileText size={15} />
                    Preview Data ({processed.summary.totalOrders})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'print'}
                    className={`tab-btn ${activeTab === 'print' ? 'tab-btn--active' : ''}`}
                    onClick={() => setActiveTab('print')}
                  >
                    <Printer size={15} />
                    Pratinjau Dokumen Cetak (A4)
                  </button>
                </div>

                {activeTab === 'preview' && (
                  <span style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                    Menampilkan <strong>{filteredPreviewRows.length}</strong> dari{' '}
                    {processed.summary.totalOrders} pesanan
                  </span>
                )}
              </div>

              {activeTab === 'preview' && (
                <div className="panel-body">
                  <div className="filter-bar">
                    <div className="search-box">
                      <Search size={15} />
                      <input
                        type="text"
                        className="input"
                        placeholder="Cari No. Resi, Nama Barang, Variasi, atau ID Pesanan..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <select
                      className="select"
                      value={accountFilter}
                      onChange={(e) => setAccountFilter(e.target.value)}
                    >
                      <option value="ALL">Semua Akun ({orderedGroups.length})</option>
                      {orderedGroups.map((g) => (
                        <option key={g.groupKey} value={g.groupKey}>
                          {g.marketplace} &mdash; {g.accountName} ({g.items.length})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="file-table-wrap" style={{ marginTop: 0 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Marketplace</th>
                          <th>Nama Akun</th>
                          <th>ID Pesanan</th>
                          <th>No. Resi</th>
                          <th>Nama Barang</th>
                          <th>Variasi</th>
                          <th style={{ textAlign: 'center' }}>QTY</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredPreviewRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              style={{
                                textAlign: 'center',
                                padding: '28px',
                                color: 'var(--text-muted)',
                              }}
                            >
                              Tidak ada data pesanan yang sesuai dengan pencarian/filter.
                            </td>
                          </tr>
                        ) : (
                          filteredPreviewRows.map((row) => (
                            <tr
                              key={row.uid}
                              className={row.isSpecialStatus ? 'row-preview-special' : undefined}
                            >
                              <td>
                                <span
                                  className={`badge ${
                                    row.marketplace === MARKETPLACES.SHOPEE
                                      ? 'badge-shopee'
                                      : 'badge-tiktok'
                                  }`}
                                >
                                  {row.marketplace}
                                </span>
                              </td>
                              <td
                                style={{
                                  fontWeight: 700,
                                  color:
                                    row.marketplace === MARKETPLACES.SHOPEE
                                      ? '#dc2626'
                                      : row.marketplace === MARKETPLACES.TIKTOK
                                        ? '#15803d'
                                        : 'inherit',
                                }}
                              >
                                {row.accountName}
                              </td>
                              <td className="mono">
                                <div>{row.orderId}</div>
                                {row.isSpecialStatus && (
                                  <span
                                    className="badge badge-warn"
                                    style={{ marginTop: '4px' }}
                                  >
                                    {row.status}
                                  </span>
                                )}
                              </td>
                              <td className="mono">{row.trackingNumber}</td>
                              <td style={{ minWidth: '240px' }}>{row.productName}</td>
                              <td>{row.variation}</td>
                              <td style={{ textAlign: 'center', fontWeight: 600 }}>
                                {row.qty}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Print Checklist Document (mounted whenever processed so Cetak Checklist works from any tab) */}
      {processed && (
        <div
          className={
            activeTab === 'print' ? 'app-shell' : ''
          }
          style={activeTab === 'print' ? { paddingTop: 0 } : undefined}
        >
          <PrintChecklistDocument
            selectedGroups={selectedGroupsForOutput}
            checklistDate={checklistDate}
            isPreviewVisible={activeTab === 'print'}
          />
        </div>
      )}
    </>
  );
}
