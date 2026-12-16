import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Download,
  FileAudio,
  FileImage,
  FileText,
  FolderInput,
  Grid,
  ZoomIn,
} from 'lucide-react';
import { parseCsvTable } from '../lib/csv';
import {
  CHARACTER_STAGES,
  RECLASSIFY_TARGET_FOLDERS,
  buildCharacterFolderPath,
  formatBytes,
} from '../lib/paths';
import { getBlob } from '../lib/storage';
import type {
  AssetRecord,
  CharacterStage,
  ClassificationStatus,
  SourceArchiveRecord,
  ZipInventoryEntry,
} from '../types/studio';

interface FilePreviewPaneProps {
  selectedAsset: AssetRecord | null;
  selectedArchive: SourceArchiveRecord | null;
  onReclassifyAsset: (
    assetId: string,
    folderPath: string,
    classificationStatus: ClassificationStatus,
    characterName?: string,
    characterStage?: CharacterStage
  ) => Promise<void>;
}

const ZIP_STATUS_TEXT: Record<ZipInventoryEntry['status'], { label: string; color: string }> = {
  extracted: { label: 'Extracted', color: 'text-emerald-400' },
  duplicate: { label: 'Duplicate', color: 'text-amber-400' },
  rejected_traversal: { label: 'Rejected (Zip-Slip)', color: 'text-rose-400' },
  nested_archive: { label: 'Nested ZIP', color: 'text-[#8DA6FF]' },
  nested_skipped_size: { label: 'Nested (Unexpanded)', color: 'text-amber-300' },
  skipped_directory: { label: 'Directory', color: 'text-[#64748B]' },
  error: { label: 'Error', color: 'text-rose-400' },
};

export function FilePreviewPane({
  selectedAsset,
  selectedArchive,
  onReclassifyAsset,
}: FilePreviewPaneProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [rawZipInventory, setRawZipInventory] = useState<ZipInventoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [actualSize, setActualSize] = useState(false);
  const [csvRawMode, setCsvRawMode] = useState(false);

  // Reclassification controls state
  const [targetMode, setTargetMode] = useState<'static' | 'character'>('static');
  const [targetStaticFolder, setTargetStaticFolder] = useState<string>('Unclassified');
  const [characterName, setCharacterName] = useState('');
  const [characterStage, setCharacterStage] = useState<CharacterStage>('Pending_QA');
  const [savingFolder, setSavingFolder] = useState(false);

  useEffect(() => {
    if (!selectedAsset) return;
    if (selectedAsset.folderPath.startsWith('01_Characters/')) {
      setTargetMode('character');
      setCharacterName(selectedAsset.characterName ?? '');
      setCharacterStage(selectedAsset.characterStage ?? 'Pending_QA');
    } else {
      setTargetMode('static');
      setTargetStaticFolder(selectedAsset.folderPath);
      setCharacterName('');
      setCharacterStage('Pending_QA');
    }
  }, [selectedAsset]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    setObjectUrl(null);
    setTextContent(null);
    setRawZipInventory(null);
    setImgDims(null);
    setLoadError(null);

    const activeSha = selectedAsset?.sha256 ?? selectedArchive?.sha256 ?? null;
    if (!activeSha) {
      setLoading(false);
      return;
    }

    setLoading(true);
    getBlob(activeSha)
      .then(async (blobRec) => {
        if (!active) return;
        if (!blobRec) {
          setLoadError('Binary bytes not found in local IndexedDB storage.');
          setLoading(false);
          return;
        }

        if (selectedArchive) {
          if (selectedArchive.inventory.length > 0) {
            setRawZipInventory(selectedArchive.inventory);
          } else {
            try {
              const parsed = await JSZip.loadAsync(blobRec.bytes);
              const entries: ZipInventoryEntry[] = Object.values(parsed.files).map((entry) => {
                const internal = entry as unknown as {
                  _data?: { compressedSize?: number; uncompressedSize?: number };
                };
                return {
                  rawPath: entry.name,
                  safePath: entry.name,
                  isDir: entry.dir,
                  uncompressedBytes: internal._data?.uncompressedSize ?? 0,
                  compressedBytes: internal._data?.compressedSize ?? 0,
                  status: entry.dir ? 'skipped_directory' : 'extracted',
                };
              });
              if (active) setRawZipInventory(entries);
            } catch {
              if (active) setRawZipInventory([]);
            }
          }
          setLoading(false);
          return;
        }

        if (selectedAsset) {
          if (selectedAsset.kind === 'image' || selectedAsset.kind === 'audio') {
            const copy = new Uint8Array(blobRec.bytes.byteLength);
            copy.set(blobRec.bytes);
            const blob = new Blob([copy.buffer], { type: selectedAsset.mimeType });
            createdUrl = URL.createObjectURL(blob);
            setObjectUrl(createdUrl);
          } else if (selectedAsset.kind === 'csv' || selectedAsset.kind === 'text') {
            const decoder = new TextDecoder('utf-8', { fatal: false });
            setTextContent(decoder.decode(blobRec.bytes));
          }
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load binary preview.');
        setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [selectedAsset, selectedArchive]);

  const parsedCsv = useMemo(() => {
    if (selectedAsset?.kind !== 'csv' || textContent === null) return null;
    return parseCsvTable(textContent);
  }, [selectedAsset?.kind, textContent]);

  const handleDownloadOriginal = async () => {
    const sha = selectedAsset?.sha256 ?? selectedArchive?.sha256;
    const filename = selectedAsset?.originalFilename ?? selectedArchive?.originalFilename;
    const mimeType = selectedAsset?.mimeType ?? 'application/zip';
    if (!sha || !filename) return;
    const blobRec = await getBlob(sha);
    if (!blobRec) return;
    const copy = new Uint8Array(blobRec.bytes.byteLength);
    copy.set(blobRec.bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleApplyFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset) return;
    setSavingFolder(true);
    try {
      if (targetMode === 'character') {
        const cleanName = characterName.trim();
        if (!cleanName) return;
        const folderPath = buildCharacterFolderPath(cleanName, characterStage);
        await onReclassifyAsset(
          selectedAsset.id,
          folderPath,
          'classified',
          cleanName,
          characterStage
        );
      } else {
        const status: ClassificationStatus =
          targetStaticFolder === 'Unclassified' ? 'unclassified' : 'classified';
        await onReclassifyAsset(selectedAsset.id, targetStaticFolder, status, undefined, undefined);
      }
    } finally {
      setSavingFolder(false);
    }
  };

  if (!selectedAsset && !selectedArchive) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center text-[#8C9AB0]">
        <FileImage className="w-8 h-8 mb-3 text-[#3E4B61]" aria-hidden="true" />
        <p className="text-sm font-medium text-[#CBD5E1]">No file selected</p>
        <p className="mt-1 text-xs max-w-xs leading-relaxed">
          Select any imported asset or source archive from the list to inspect its original bytes,
          preview media, or assign a canonical studio folder.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#232C3B] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-[#94A3B8] font-mono truncate">
            {selectedArchive ? '00_Source_Archives' : selectedAsset?.folderPath}
          </p>
          <h3 className="mt-0.5 text-sm font-semibold text-[#EDF2F7] truncate">
            {selectedArchive ? selectedArchive.originalFilename : selectedAsset?.originalFilename}
          </h3>
        </div>
        <button
          type="button"
          onClick={handleDownloadOriginal}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#2D384B] bg-[#1A2230] hover:bg-[#232E40] text-[#EDF2F7] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Download Original</span>
        </button>
      </div>

      {/* Preview Surface */}
      <div className="flex-1 overflow-auto p-5 space-y-5">
        {loading && (
          <div className="py-12 text-center text-xs text-[#94A3B8]">
            Reading binary bytes from IndexedDB...
          </div>
        )}

        {loadError && (
          <div className="p-4 border border-rose-800/60 bg-rose-950/30 text-xs text-rose-200">
            {loadError}
          </div>
        )}

        {/* Image Preview (PNG / JPEG / GIF / WebP / SVG) */}
        {!loading && !loadError && selectedAsset?.kind === 'image' && objectUrl && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span className="font-mono tabular-nums">
                {selectedAsset.mimeType}
                {imgDims ? ` · ${imgDims.w} × ${imgDims.h} px` : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 border text-xs cursor-pointer ${
                    showGrid
                      ? 'border-[#3E4C66] text-[#EDF2F7] bg-[#1B2433]'
                      : 'border-[#232C3B] text-[#94A3B8]'
                  }`}
                >
                  <Grid className="w-3 h-3" aria-hidden="true" />
                  <span>Checkerboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActualSize((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 border text-xs cursor-pointer ${
                    actualSize
                      ? 'border-[#3E4C66] text-[#EDF2F7] bg-[#1B2433]'
                      : 'border-[#232C3B] text-[#94A3B8]'
                  }`}
                >
                  <ZoomIn className="w-3 h-3" aria-hidden="true" />
                  <span>{actualSize ? '1:1 Pixels' : 'Fit'}</span>
                </button>
              </div>
            </div>

            <div
              className={`border border-[#232C3B] min-h-[220px] max-h-[380px] overflow-auto flex items-center justify-center p-4 ${
                showGrid ? 'transparency-grid' : 'bg-[#0B0F15]'
              }`}
            >
              <img
                src={objectUrl}
                alt={selectedAsset.originalFilename}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
                }}
                className={actualSize ? 'max-w-none' : 'max-w-full max-h-[340px] object-contain'}
              />
            </div>
          </div>
        )}

        {/* Audio Preview */}
        {!loading && !loadError && selectedAsset?.kind === 'audio' && objectUrl && (
          <div className="border border-[#232C3B] bg-[#10151D] p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-xs text-[#CBD5E1]">
              <FileAudio className="w-4 h-4 text-[#8DA6FF]" aria-hidden="true" />
              <span className="font-mono">{selectedAsset.mimeType}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(selectedAsset.byteSize)}</span>
            </div>
            <audio controls src={objectUrl} className="w-full" />
          </div>
        )}

        {/* CSV Preview */}
        {!loading && !loadError && selectedAsset?.kind === 'csv' && textContent !== null && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span className="font-mono tabular-nums">
                CSV · {parsedCsv?.rows.length ?? 0} row(s) · {parsedCsv?.headers.length ?? 0}{' '}
                column(s)
              </span>
              <button
                type="button"
                onClick={() => setCsvRawMode((v) => !v)}
                className="px-2.5 py-1 border border-[#2D384B] text-[#CBD5E1] hover:bg-[#1E2736] cursor-pointer"
              >
                {csvRawMode ? 'Table View' : 'Raw Text'}
              </button>
            </div>

            {csvRawMode || !parsedCsv || parsedCsv.headers.length === 0 ? (
              <pre className="border border-[#232C3B] bg-[#0B0F15] p-4 text-xs font-mono text-[#CBD5E1] overflow-auto max-h-[340px] whitespace-pre-wrap">
                {textContent}
              </pre>
            ) : (
              <div className="border border-[#232C3B] max-h-[340px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
                    <tr>
                      {parsedCsv.headers.map((h, i) => (
                        <th key={`${h}_${i}`} className="py-2 px-3 font-medium whitespace-nowrap">
                          {h || `Col ${i + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {parsedCsv.rows.slice(0, 200).map((row, rowIdx) => (
                      <tr key={rowIdx} className="hover:bg-[#171F2B]">
                        {parsedCsv.headers.map((_, colIdx) => (
                          <td
                            key={colIdx}
                            className="py-2 px-3 font-mono text-[#EDF2F7] whitespace-nowrap"
                          >
                            {row[colIdx] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Text Preview */}
        {!loading && !loadError && selectedAsset?.kind === 'text' && textContent !== null && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-mono">{selectedAsset.mimeType}</span>
            </div>
            <pre className="border border-[#232C3B] bg-[#0B0F15] p-4 text-xs font-mono text-[#CBD5E1] overflow-auto max-h-[360px] whitespace-pre-wrap break-words">
              {textContent.slice(0, 120000)}
            </pre>
          </div>
        )}

        {/* Binary Fallback Preview */}
        {!loading && !loadError && selectedAsset?.kind === 'binary' && (
          <div className="border border-[#232C3B] bg-[#10151D] p-5 text-xs text-[#94A3B8] space-y-1.5">
            <p className="text-[#EDF2F7] font-medium">Binary file preserved verbatim</p>
            <p>
              Inline preview is not available for <code className="font-mono">{selectedAsset.mimeType}</code>.
              Exact original bytes ({selectedAsset.byteSize.toLocaleString()} B) are safely stored
              and available via Download Original.
            </p>
          </div>
        )}

        {/* ZIP Inventory Preview */}
        {!loading && !loadError && selectedArchive && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5 text-[#EDF2F7] font-medium">
                <Archive className="w-3.5 h-3.5 text-[#8DA6FF]" aria-hidden="true" />
                <span>ZIP Inventory ({rawZipInventory?.length ?? 0} entries)</span>
              </span>
              <span className="font-mono tabular-nums">
                {selectedArchive.extractedFileCount} extracted · {selectedArchive.duplicateCount}{' '}
                dup · {selectedArchive.rejectedCount} rejected
              </span>
            </div>

            <div className="border border-[#232C3B] max-h-[340px] overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
                  <tr>
                    <th className="py-2 px-3 font-medium">Entry Path</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium text-right">Bytes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2634]">
                  {(rawZipInventory ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-6 px-3 text-center text-[#8C9AB0]">
                        No archive entries recorded.
                      </td>
                    </tr>
                  ) : (
                    (rawZipInventory ?? []).map((item, idx) => {
                      const st = ZIP_STATUS_TEXT[item.status];
                      return (
                        <tr key={`${item.rawPath}_${idx}`} className="hover:bg-[#171F2B]">
                          <td className="py-2 px-3 font-mono text-[#EDF2F7] break-all">
                            <div>{item.rawPath}</div>
                            {item.reason && (
                              <div className="text-[11px] text-[#94A3B8] font-sans mt-0.5">
                                {item.reason}
                              </div>
                            )}
                          </td>
                          <td className={`py-2 px-3 whitespace-nowrap font-medium ${st.color}`}>
                            {st.label}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-right text-[#A8B5C8] whitespace-nowrap">
                            {item.uncompressedBytes.toLocaleString()} B
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Preserved Original Metadata */}
        <div className="border-t border-[#232C3B] pt-4 space-y-2.5 text-xs">
          <h4 className="text-xs font-semibold text-[#EDF2F7]">Original File Record</h4>
          <dl className="grid grid-cols-1 gap-2 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-[#94A3B8] shrink-0">Original Path</dt>
              <dd className="font-mono text-[#EDF2F7] text-right break-all">
                {selectedArchive ? selectedArchive.relativePath : selectedAsset?.originalPath}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#94A3B8] shrink-0">Exact Size</dt>
              <dd className="font-mono tabular-nums text-[#EDF2F7] text-right">
                {(selectedArchive?.byteSize ?? selectedAsset?.byteSize ?? 0).toLocaleString()} B (
                {formatBytes(selectedArchive?.byteSize ?? selectedAsset?.byteSize ?? 0)})
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[#94A3B8] shrink-0">SHA-256</dt>
              <dd className="font-mono text-[#A8B5C8] text-right break-all">
                {selectedArchive ? selectedArchive.sha256 : selectedAsset?.sha256}
              </dd>
            </div>
            {selectedAsset && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94A3B8] shrink-0">Source</dt>
                  <dd className="text-[#CBD5E1] text-right">
                    {selectedAsset.sourceArchiveName
                      ? `${selectedAsset.sourceArchiveName} (${selectedAsset.sourceType})`
                      : selectedAsset.sourceType}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#94A3B8] shrink-0">Classification</dt>
                  <dd
                    className={
                      selectedAsset.classificationStatus === 'classified'
                        ? 'text-emerald-400 text-right'
                        : 'text-amber-300 text-right'
                    }
                  >
                    {selectedAsset.classificationStatus === 'classified'
                      ? 'Classified'
                      : 'Unclassified (Original Preserved)'}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </div>

        {/* Folder Organization Assignment (Assets only) */}
        {selectedAsset && (
          <form
            onSubmit={handleApplyFolder}
            className="border-t border-[#232C3B] pt-4 space-y-3"
            aria-label="Organize asset folder"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#EDF2F7]">
              <FolderInput className="w-3.5 h-3.5 text-[#8DA6FF]" aria-hidden="true" />
              <span>Organize into Canonical Folder</span>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Re-assigns the studio folder mapping while keeping the original filename and bytes
              unchanged.
            </p>

            <div className="flex items-center gap-1 bg-[#0E1218] p-1 border border-[#232C3B]">
              <button
                type="button"
                onClick={() => setTargetMode('static')}
                className={`flex-1 py-1.5 text-xs font-medium cursor-pointer ${
                  targetMode === 'static'
                    ? 'bg-[#232C3B] text-[#EDF2F7]'
                    : 'text-[#94A3B8] hover:text-[#EDF2F7]'
                }`}
              >
                Studio Folder
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('character')}
                className={`flex-1 py-1.5 text-xs font-medium cursor-pointer ${
                  targetMode === 'character'
                    ? 'bg-[#232C3B] text-[#EDF2F7]'
                    : 'text-[#94A3B8] hover:text-[#EDF2F7]'
                }`}
              >
                01_Characters
              </button>
            </div>

            {targetMode === 'static' ? (
              <select
                value={targetStaticFolder}
                onChange={(e) => setTargetStaticFolder(e.target.value)}
                aria-label="Target studio folder"
                className="w-full px-3 py-2 text-xs font-mono bg-[#0E1218] border border-[#2D384B] text-[#EDF2F7] focus:outline-none focus:border-[#6E8BFF]"
              >
                {RECLASSIFY_TARGET_FOLDERS.map((folder) => (
                  <option key={folder} value={folder}>
                    {folder}
                  </option>
                ))}
              </select>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={characterName}
                  onChange={(e) => setCharacterName(e.target.value)}
                  placeholder="Character name (e.g. Lyra)"
                  aria-label="Character name"
                  className="px-3 py-2 text-xs bg-[#0E1218] border border-[#2D384B] text-[#EDF2F7] placeholder:text-[#64748B] focus:outline-none focus:border-[#6E8BFF]"
                />
                <select
                  value={characterStage}
                  onChange={(e) => setCharacterStage(e.target.value as CharacterStage)}
                  aria-label="Character stage"
                  className="px-3 py-2 text-xs font-mono bg-[#0E1218] border border-[#2D384B] text-[#EDF2F7] focus:outline-none focus:border-[#6E8BFF]"
                >
                  {CHARACTER_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {stage}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={savingFolder || (targetMode === 'character' && !characterName.trim())}
              className="w-full py-2 px-3 text-xs font-medium bg-[#222D40] hover:bg-[#2C3A52] border border-[#34435E] disabled:opacity-45 text-[#EDF2F7] cursor-pointer"
            >
              {savingFolder ? 'Saving Folder Mapping...' : 'Save Folder Mapping'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
