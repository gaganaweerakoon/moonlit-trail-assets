import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileSpreadsheet,
  FileUp,
  FolderUp,
  Lock,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { collectDroppedInputs } from '../lib/dropFiles';
import { MAX_BUNDLE_ZIP_BYTES } from '../lib/importer';
import { formatBytes } from '../lib/paths';
import type {
  ImportFileLogEntry,
  ImportProgress,
  ProjectState,
  ZipImportReceipt,
} from '../types/studio';

interface ImportViewProps {
  state: ProjectState;
  progress: ImportProgress | null;
  zipReceipts: ZipImportReceipt[];
  isImporting: boolean;
  onImportZipBundles: (files: File[]) => Promise<void>;
  onImportFolderFiles: (files: File[]) => Promise<void>;
  onImportIndividualFiles: (files: File[]) => Promise<void>;
  onImportDroppedRaw: (
    files: Array<{ name: string; relativePath: string; bytes: Uint8Array; mimeType?: string }>,
    hasDirectory: boolean
  ) => Promise<void>;
  onImportChecklistCsv: (file: File) => Promise<void>;
  onClearWorkspace: () => Promise<void>;
  onNavigate: (tab: 'import' | 'library' | 'verification' | 'checklist') => void;
}

const STATUS_LABELS: Record<ImportFileLogEntry['status'], { label: string; className: string }> = {
  imported: { label: 'Imported', className: 'text-emerald-400' },
  duplicate: { label: 'Duplicate (SHA-256)', className: 'text-amber-400' },
  rejected_traversal: { label: 'Rejected (Zip-Slip)', className: 'text-rose-400' },
  nested_archive: { label: 'Nested Archive', className: 'text-[#8DA6FF]' },
  checklist_loaded: { label: 'Checklist Placeholder', className: 'text-sky-400' },
  error: { label: 'Error', className: 'text-rose-400' },
  skipped: { label: 'Skipped', className: 'text-slate-400' },
};

export function ImportView({
  state,
  progress,
  zipReceipts,
  isImporting,
  onImportZipBundles,
  onImportFolderFiles,
  onImportIndividualFiles,
  onImportDroppedRaw,
  onImportChecklistCsv,
  onClearWorkspace,
  onNavigate,
}: ImportViewProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'imported' | 'duplicate' | 'errors'>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const latestSession = state.importSessions[0] ?? null;
  const activeEntries = progress?.active
    ? progress.liveLog
    : latestSession?.entries ?? [];

  const filteredEntries = activeEntries.filter((entry) => {
    if (logFilter === 'all') return true;
    if (logFilter === 'imported') {
      return entry.status === 'imported' || entry.status === 'nested_archive';
    }
    if (logFilter === 'duplicate') return entry.status === 'duplicate';
    return entry.status === 'rejected_traversal' || entry.status === 'error';
  });

  const totalAssetBytes = state.assets.reduce((acc, a) => acc + a.byteSize, 0);
  const totalArchiveBytes = state.sourceArchives.reduce((acc, a) => acc + a.byteSize, 0);
  const unclassifiedCount = state.assets.filter(
    (a) => a.classificationStatus === 'unclassified'
  ).length;

  const handleZipChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await onImportZipBundles(files);
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await onImportFolderFiles(files);
  };

  const handleFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await onImportIndividualFiles(files);
  };

  const handleCsvChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onImportChecklistCsv(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isImporting) return;

    const { rawFiles, hasDirectory } = await collectDroppedInputs(e.dataTransfer);
    if (rawFiles.length === 0) return;

    if (!hasDirectory && rawFiles.every((f) => f.name.toLowerCase().endsWith('.zip'))) {
      const zipFiles = rawFiles.map((item) => {
        const copy = new Uint8Array(item.bytes.byteLength);
        copy.set(item.bytes);
        return new File([copy.buffer], item.name, { type: 'application/zip' });
      });
      await onImportZipBundles(zipFiles);
      return;
    }

    await onImportDroppedRaw(rawFiles, hasDirectory);
  };

  const hasAnyLocalData =
    state.assets.length > 0 ||
    state.sourceArchives.length > 0 ||
    state.checklistItems.length > 0 ||
    state.importSessions.length > 0;

  return (
    <div className="mx-auto max-w-[1360px] px-6 py-8 space-y-8">
      {/* Studio Inventory Truth Summary */}
      <section aria-label="Project asset counts" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#232C3B] bg-[#131922]">
        <div className="p-5 border-b sm:border-b-0 sm:border-r border-[#232C3B]">
          <p className="text-xs text-[#94A3B8]">Imported Assets</p>
          <p
            data-testid="metric-imported-assets"
            className="mt-2 text-3xl font-semibold tracking-tight text-[#EDF2F7] font-mono tabular-nums"
          >
            {state.assets.length}
          </p>
          <p className="mt-1.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            {formatBytes(totalAssetBytes)} · {unclassifiedCount} unclassified
          </p>
        </div>

        <div className="p-5 border-b lg:border-b-0 lg:border-r border-[#232C3B]">
          <p className="text-xs text-[#94A3B8]">Source Archives (00_Source_Archives)</p>
          <p
            data-testid="metric-source-archives"
            className="mt-2 text-3xl font-semibold tracking-tight text-[#EDF2F7] font-mono tabular-nums"
          >
            {state.sourceArchives.length}
          </p>
          <p className="mt-1.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            {formatBytes(totalArchiveBytes)} preserved verbatim
          </p>
        </div>

        <div className="p-5 border-b sm:border-b-0 sm:border-r border-[#232C3B]">
          <p className="text-xs text-[#94A3B8]">SHA-256 Duplicates Skipped</p>
          <p
            data-testid="metric-duplicates"
            className="mt-2 text-3xl font-semibold tracking-tight text-[#EDF2F7] font-mono tabular-nums"
          >
            {state.duplicates.length}
          </p>
          <p className="mt-1.5 text-xs text-[#94A3B8]">
            Exact content hash deduplication
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#94A3B8]">Checklist Placeholders</p>
          <p
            data-testid="metric-checklist-rows"
            className="mt-2 text-3xl font-semibold tracking-tight text-[#EDF2F7] font-mono tabular-nums"
          >
            {state.checklistItems.length}
          </p>
          <p className="mt-1.5 text-xs text-[#94A3B8]">
            Not counted as imported assets
          </p>
        </div>
      </section>

      {/* Primary Focal Anchor: Local Import Project Bundle */}
      <section
        aria-label="Import local assets"
        className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      >
        <div className="lg:col-span-8 space-y-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isImporting) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border p-8 transition-colors duration-150 ${
              isDragging
                ? 'border-[#6E8BFF] bg-[#182234]'
                : 'border-[#232C3B] bg-[#151B24]'
            }`}
          >
            <div className="max-w-2xl">
              <p className="text-xs text-[#94A3B8]">
                Local Browser Storage (IndexedDB) · Zero External Uploads · No API Key Required
              </p>
              <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-[#EDF2F7]">
                Import Project Bundle
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[#A8B5C8]">
                Bring in an existing project ZIP bundle (up to {formatBytes(MAX_BUNDLE_ZIP_BYTES)}),
                a local folder, individual art or audio files, or an asset checklist CSV. Original
                ZIP bytes and binary files are stored untouched in your browser, validated against
                zip-slip path traversal, deduplicated by SHA-256, and organized into the Moonlit
                Trail directory tree.
              </p>
            </div>

            {state.assets.length === 0 && state.sourceArchives.length === 0 && (
              <div className="mt-5 py-3 px-4 border border-[#2A3548] bg-[#10151D] text-xs text-[#B8C4D6]">
                This project currently has <strong className="font-mono text-[#EDF2F7]">0</strong>{' '}
                imported assets and <strong className="font-mono text-[#EDF2F7]">0</strong> source
                archives. No sample assets or synthetic data are preloaded.
              </div>
            )}

            {/* Visible, Native, Keyboard-Focusable Project ZIP Control */}
            <div className="mt-6 border border-[#2D384B] bg-[#10151D] p-4 space-y-2.5">
              <label
                htmlFor="choose-project-zip-input"
                className="flex items-center gap-2 text-xs font-semibold text-[#EDF2F7]"
              >
                <Archive className="w-4 h-4 text-[#8DA6FF] shrink-0" aria-hidden="true" />
                <span>
                  Choose project ZIP (.zip, up to {formatBytes(MAX_BUNDLE_ZIP_BYTES)} per bundle)
                </span>
              </label>
              <input
                id="choose-project-zip-input"
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                multiple
                disabled={isImporting}
                onChange={handleZipChange}
                aria-label="Choose project ZIP"
                data-testid="input-import-zip"
                className="block w-full text-xs text-[#CBD5E1] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6E8BFF] file:mr-4 file:py-2.5 file:px-4 file:border-0 file:text-xs file:font-medium file:bg-[#5875F5] file:text-white hover:file:bg-[#4966E8] file:cursor-pointer file:transition-colors"
              />
              <p className="text-[11px] text-[#8C9AB0]">
                Native browser file chooser — select one or multiple{' '}
                <code className="font-mono text-[#CBD5E1]">.zip</code> bundles to import serially
                with per-file receipts.
              </p>
            </div>

            {/* Secondary Local Import Controls */}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isImporting}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-[#2D384B] bg-[#1A2230] hover:bg-[#222C3D] disabled:opacity-50 text-[#EDF2F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6E8BFF]"
              >
                <FolderUp className="w-4 h-4 text-[#94A3B8]" aria-hidden="true" />
                <span>Import Folder</span>
              </button>

              <button
                type="button"
                disabled={isImporting}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-[#2D384B] bg-[#1A2230] hover:bg-[#222C3D] disabled:opacity-50 text-[#EDF2F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6E8BFF]"
              >
                <FileUp className="w-4 h-4 text-[#94A3B8]" aria-hidden="true" />
                <span>Individual Files</span>
              </button>

              <button
                type="button"
                disabled={isImporting}
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-[#2D384B] bg-[#1A2230] hover:bg-[#222C3D] disabled:opacity-50 text-[#EDF2F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6E8BFF]"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#94A3B8]" aria-hidden="true" />
                <span>Asset Checklist (.csv)</span>
              </button>
            </div>

            <div className="mt-5 flex items-center gap-2 text-xs text-[#8C9AB0]">
              <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Or drag and drop ZIP bundle(s), a folder, or individual asset files anywhere onto
                this panel. Nested ZIPs up to 50 MB are ingested as browsable sources.
              </span>
            </div>

            {zipReceipts.length > 0 && (
              <div
                aria-label="ZIP import receipts"
                data-testid="zip-import-receipts"
                className="mt-5 border border-[#232C3B] bg-[#10151D]"
              >
                <div className="px-4 py-2.5 border-b border-[#232C3B] flex items-center justify-between text-xs">
                  <span className="font-medium text-[#EDF2F7]">ZIP Bundle Receipts</span>
                  <span className="font-mono tabular-nums text-[#94A3B8]">
                    {zipReceipts.length} processed
                  </span>
                </div>
                <div className="divide-y divide-[#1E2634]">
                  {zipReceipts.map((receipt) => (
                    <div
                      key={receipt.id}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[#EDF2F7]">{receipt.filename}</span>
                        <span className="mx-2 text-[#475569]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#94A3B8]">
                          {receipt.byteSize.toLocaleString()} B
                        </span>
                        <p className="mt-0.5 text-[11px] text-[#A8B5C8]">{receipt.summary}</p>
                      </div>
                      <span
                        className={`font-medium whitespace-nowrap ${
                          receipt.status === 'error' ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {receipt.status === 'error'
                          ? 'Error'
                          : receipt.status === 'restored'
                            ? 'Restored'
                            : 'Imported'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Secondary Native File Inputs */}
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
              onChange={handleFolderChange}
              aria-label="Import Local Folder"
              data-testid="input-import-folder"
              className="hidden"
            />
            <input
              ref={filesInputRef}
              type="file"
              multiple
              onChange={handleFilesChange}
              aria-label="Import Individual Files"
              data-testid="input-import-files"
              className="hidden"
            />
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvChange}
              aria-label="Import Asset Checklist CSV"
              data-testid="input-import-checklist"
              className="hidden"
            />
          </div>

          {/* Visible Import Progress & Per-File Status Log */}
          {(progress || latestSession) && (
            <section
              aria-label="Import progress and status"
              className="border border-[#232C3B] bg-[#131922]"
            >
              <div className="px-6 py-4 border-b border-[#232C3B] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-[#EDF2F7]">
                    {progress?.active ? progress.phase : `Latest Import: ${latestSession?.sourceLabel}`}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#94A3B8] font-mono truncate max-w-xl">
                    {progress?.active
                      ? progress.currentFile
                      : latestSession
                        ? `${latestSession.importedAssets} imported · ${latestSession.archivesRecorded} archive(s) · ${latestSession.duplicateCount} duplicate(s) · ${latestSession.rejectedCount} rejected · ${latestSession.errorCount} error(s)`
                        : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1 bg-[#0E1218] p-1 border border-[#232C3B]">
                  {(
                    [
                      ['all', 'All'],
                      ['imported', 'Imported'],
                      ['duplicate', 'Duplicates'],
                      ['errors', 'Rejected / Errors'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLogFilter(key)}
                      className={`px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        logFilter === key
                          ? 'bg-[#232C3B] text-[#EDF2F7]'
                          : 'text-[#94A3B8] hover:text-[#EDF2F7]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {progress && (
                <div className="px-6 py-3 border-b border-[#232C3B] bg-[#10151D]">
                  <div className="flex items-center justify-between text-xs text-[#A8B5C8] font-mono tabular-nums mb-2">
                    <span>{progress.phase}</span>
                    <span>
                      {progress.processedCount} / {progress.totalCount} ({progress.percent}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#1E2736] overflow-hidden">
                    <div
                      className="h-full bg-[#6E8BFF] transition-transform duration-150 origin-left"
                      style={{ transform: `scaleX(${Math.max(0.02, progress.percent / 100)})` }}
                    />
                  </div>
                </div>
              )}

              <div className="max-h-[340px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium">Original Path</th>
                      <th className="py-2.5 px-4 font-medium text-right">Bytes</th>
                      <th className="py-2.5 px-4 font-medium">Destination / Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {filteredEntries.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 px-4 text-center text-[#8C9AB0]">
                          No entries match this status filter.
                        </td>
                      </tr>
                    ) : (
                      filteredEntries.map((entry) => {
                        const info = STATUS_LABELS[entry.status];
                        return (
                          <tr key={entry.id} className="hover:bg-[#171F2B]">
                            <td className={`py-2.5 px-4 font-medium whitespace-nowrap ${info.className}`}>
                              <span className="inline-flex items-center gap-1.5">
                                {entry.status === 'imported' && (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                )}
                                {(entry.status === 'rejected_traversal' ||
                                  entry.status === 'error') && (
                                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                )}
                                {entry.status === 'duplicate' && (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                )}
                                <span>{info.label}</span>
                              </span>
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[#EDF2F7] break-all">
                              {entry.path}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#A8B5C8] whitespace-nowrap">
                              {(entry.byteSize ?? 0).toLocaleString()} B
                            </td>
                            <td className="py-2.5 px-4 text-[#A8B5C8]">{entry.detail}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {latestSession && !progress?.active && (
                <div className="px-6 py-3 border-t border-[#232C3B] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#94A3B8]">
                    Inspect extracted files in Library or review full byte-level audit in
                    Verification.
                  </span>
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => onNavigate('library')}
                      className="text-[#8DA6FF] hover:text-white font-medium cursor-pointer"
                    >
                      Open Library
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('verification')}
                      className="text-[#8DA6FF] hover:text-white font-medium cursor-pointer"
                    >
                      Open Verification
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Column: Safety Rules, Generation Lock, & Workspace Actions */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="border border-[#232C3B] bg-[#131922] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-[#EDF2F7]">Import Safeguards</h2>
            <ul className="space-y-3 text-xs text-[#A8B5C8] leading-relaxed">
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-[#6E8BFF]">01</span>
                <span>
                  <strong className="text-[#EDF2F7] font-medium">Originals preserved unchanged:</strong>{' '}
                  Original ZIP bytes are archived in <code className="font-mono text-[#CBD5E1]">00_Source_Archives</code> and individual files remain byte-identical.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-[#6E8BFF]">02</span>
                <span>
                  <strong className="text-[#EDF2F7] font-medium">Zip-slip & traversal blocked:</strong>{' '}
                  Entries containing <code className="font-mono text-[#CBD5E1]">..</code>, drive paths, or leading slashes are rejected before extraction.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-[#6E8BFF]">03</span>
                <span>
                  <strong className="text-[#EDF2F7] font-medium">Conservative classification:</strong>{' '}
                  Files without explicit canonical folder paths stay in <code className="font-mono text-[#CBD5E1]">Unclassified</code> until you organize them.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-[#6E8BFF]">04</span>
                <span>
                  <strong className="text-[#EDF2F7] font-medium">Device restore ZIP:</strong> Use{' '}
                  <strong className="text-[#EDF2F7] font-medium">Export Project ZIP</strong> in the top bar to download a restorable backup with manifest and binaries.
                </span>
              </li>
            </ul>
          </div>

          {/* Explicitly Disabled Generation Controls */}
          <div className="border border-[#232C3B] bg-[#131922] p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#E2B76A]">
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold">Import and organize before generation</h2>
            </div>
            <p className="text-xs text-[#94A3B8] leading-relaxed">
              Asset synthesis and generative workflows are intentionally locked in this import and
              organization scaffold. No external AI service or billing is connected.
            </p>
            <div className="grid grid-cols-1 gap-2 pt-1">
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium border border-[#232C3B] bg-[#0F141C] text-[#5B677B] cursor-not-allowed flex items-center justify-between"
              >
                <span>Generate Character Art</span>
                <span className="font-mono text-[11px]">Disabled</span>
              </button>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium border border-[#232C3B] bg-[#0F141C] text-[#5B677B] cursor-not-allowed flex items-center justify-between"
              >
                <span>Synthesize Audio &amp; SFX</span>
                <span className="font-mono text-[11px]">Disabled</span>
              </button>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium border border-[#232C3B] bg-[#0F141C] text-[#5B677B] cursor-not-allowed flex items-center justify-between"
              >
                <span>Build Sprite Sheets</span>
                <span className="font-mono text-[11px]">Disabled</span>
              </button>
            </div>
          </div>

          {hasAnyLocalData && (
            <div className="border border-[#232C3B] bg-[#131922] p-5">
              {!confirmClear ? (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-[#EDF2F7]">Local Browser Storage</p>
                    <p className="text-xs text-[#94A3B8] mt-0.5">
                      Reset IndexedDB workspace on this device
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#3C2630] text-rose-300 hover:bg-[#2A1920] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Clear Local Data</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-rose-200 leading-relaxed">
                    Remove all locally stored archives, assets, duplicates, and checklists from this
                    browser? Export a Project ZIP first if you want a backup.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmClear(false);
                        await onClearWorkspace();
                      }}
                      className="px-3 py-1.5 text-xs font-medium bg-rose-700 hover:bg-rose-600 text-white cursor-pointer"
                    >
                      Confirm Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-3 py-1.5 text-xs font-medium border border-[#2D384B] text-[#CBD5E1] hover:bg-[#1E2736] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </section>
    </div>
  );
}
