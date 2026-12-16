import React, { useCallback, useEffect, useState } from 'react';
import { Download, Lock } from 'lucide-react';
import { ChecklistView } from './components/ChecklistView';
import { ImportView } from './components/ImportView';
import { LibraryView } from './components/LibraryView';
import { VerificationView } from './components/VerificationView';
import { buildExportProjectZip, triggerProjectZipDownload } from './lib/exporter';
import { importChecklistCsv, importLooseFiles, importZipBundle } from './lib/importer';
import { clearAllProjectData, loadProjectState, updateAssetFolder } from './lib/storage';
import type {
  CharacterStage,
  ClassificationStatus,
  ImportProgress,
  ProjectState,
  ZipImportReceipt,
} from './types/studio';

type StudioTab = 'import' | 'library' | 'verification' | 'checklist';

const EMPTY_STATE: ProjectState = {
  assets: [],
  sourceArchives: [],
  duplicates: [],
  checklistItems: [],
  importSessions: [],
};

export default function App() {
  // Always open on the Import screen
  const [activeTab, setActiveTab] = useState<StudioTab>('import');
  const [state, setState] = useState<ProjectState>(EMPTY_STATE);
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [zipReceipts, setZipReceipts] = useState<ZipImportReceipt[]>([]);

  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // Navigation targets when jumping from Verification / Checklist into Library
  const [libraryJump, setLibraryJump] = useState<{
    key: number;
    folder?: string;
    archiveId?: string | null;
    assetId?: string | null;
  }>({ key: 0 });

  useEffect(() => {
    let mounted = true;
    loadProjectState()
      .then((loaded) => {
        if (!mounted) return;
        setState(loaded);
        setIsLoadingInitial(false);
      })
      .catch((err) => {
        if (!mounted) return;
        setStorageError(
          err instanceof Error ? err.message : 'Unable to open browser IndexedDB storage.'
        );
        setIsLoadingInitial(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleImportZipBundles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setIsImporting(true);
    const batchReceipts: ZipImportReceipt[] = [];
    try {
      for (let idx = 0; idx < files.length; idx += 1) {
        const file = files[idx];
        const batchPrefix = files.length > 1 ? `[${idx + 1}/${files.length}] ` : '';
        setImportProgress({
          active: true,
          phase: `${batchPrefix}Preparing ZIP bundle`,
          currentFile: file.name,
          processedCount: 0,
          totalCount: 1,
          percent: 0,
          liveLog: [],
        });

        const result = await importZipBundle(file, (prog) =>
          setImportProgress({
            ...prog,
            phase: `${batchPrefix}${prog.phase}`,
          })
        );
        setState(result.state);

        const { session } = result;
        const status: ZipImportReceipt['status'] =
          session.errorCount > 0 && session.importedAssets === 0 && session.archivesRecorded === 0
            ? 'error'
            : session.sourceKind === 'project_restore'
              ? 'restored'
              : 'imported';

        const summary =
          status === 'error'
            ? session.entries[0]?.detail || 'Failed to import ZIP archive'
            : `${session.importedAssets} asset(s) imported · ${session.archivesRecorded} archive(s) · ${session.duplicateCount} duplicate(s) · ${session.rejectedCount} rejected`;

        const receipt: ZipImportReceipt = {
          id: session.id,
          filename: file.name,
          byteSize: file.size,
          status,
          importedAssets: session.importedAssets,
          archivesRecorded: session.archivesRecorded,
          duplicateCount: session.duplicateCount,
          rejectedCount: session.rejectedCount,
          errorCount: session.errorCount,
          completedAt: session.completedAt,
          summary,
        };
        batchReceipts.push(receipt);
        setZipReceipts((prev) => [receipt, ...prev]);
      }
      setImportProgress((prev) => (prev ? { ...prev, active: false, percent: 100 } : null));
    } finally {
      setIsImporting(false);
    }
  }, []);

  const handleImportFolderFiles = useCallback(async (files: File[]) => {
    setIsImporting(true);
    setImportProgress({
      active: true,
      phase: 'Scanning local folder',
      currentFile: `${files.length} file(s)`,
      processedCount: 0,
      totalCount: files.length,
      percent: 0,
      liveLog: [],
    });
    try {
      const result = await importLooseFiles(files, 'folder', (prog) => setImportProgress(prog));
      setState(result.state);
      setImportProgress((prev) => (prev ? { ...prev, active: false, percent: 100 } : null));
    } finally {
      setIsImporting(false);
    }
  }, []);

  const handleImportIndividualFiles = useCallback(async (files: File[]) => {
    setIsImporting(true);
    setImportProgress({
      active: true,
      phase: 'Importing individual files',
      currentFile: files[0]?.name ?? '',
      processedCount: 0,
      totalCount: files.length,
      percent: 0,
      liveLog: [],
    });
    try {
      const result = await importLooseFiles(files, 'files', (prog) => setImportProgress(prog));
      setState(result.state);
      setImportProgress((prev) => (prev ? { ...prev, active: false, percent: 100 } : null));
    } finally {
      setIsImporting(false);
    }
  }, []);

  const handleImportDroppedRaw = useCallback(
    async (
      rawFiles: Array<{ name: string; relativePath: string; bytes: Uint8Array; mimeType?: string }>,
      hasDirectory: boolean
    ) => {
      setIsImporting(true);
      setImportProgress({
        active: true,
        phase: hasDirectory ? 'Importing dropped folder' : 'Importing dropped files',
        currentFile: rawFiles[0]?.relativePath ?? '',
        processedCount: 0,
        totalCount: rawFiles.length,
        percent: 0,
        liveLog: [],
      });
      try {
        const result = await importLooseFiles(
          rawFiles,
          hasDirectory ? 'folder' : 'files',
          (prog) => setImportProgress(prog)
        );
        setState(result.state);
        setImportProgress((prev) => (prev ? { ...prev, active: false, percent: 100 } : null));
      } finally {
        setIsImporting(false);
      }
    },
    []
  );

  const handleImportChecklistCsv = useCallback(async (file: File) => {
    setIsImporting(true);
    setImportProgress({
      active: true,
      phase: 'Parsing asset checklist CSV',
      currentFile: file.name,
      processedCount: 0,
      totalCount: 1,
      percent: 25,
      liveLog: [],
    });
    try {
      const result = await importChecklistCsv(file, (prog) => setImportProgress(prog));
      setState(result.state);
      setImportProgress((prev) => (prev ? { ...prev, active: false, percent: 100 } : null));
    } finally {
      setIsImporting(false);
    }
  }, []);

  const handleReclassifyAsset = useCallback(
    async (
      assetId: string,
      folderPath: string,
      classificationStatus: ClassificationStatus,
      characterName?: string,
      characterStage?: CharacterStage
    ) => {
      await updateAssetFolder(
        assetId,
        folderPath,
        classificationStatus,
        characterName,
        characterStage
      );
      const updated = await loadProjectState();
      setState(updated);
    },
    []
  );

  const handleClearWorkspace = useCallback(async () => {
    await clearAllProjectData();
    setState(EMPTY_STATE);
    setImportProgress(null);
    setZipReceipts([]);
    setExportStatus(null);
  }, []);

  const handleExportProjectZip = useCallback(async () => {
    setIsExporting(true);
    setExportStatus('Preparing project ZIP...');
    try {
      const zipBytes = await buildExportProjectZip(state, (_pct, label) => {
        setExportStatus(label);
      });
      triggerProjectZipDownload(zipBytes);
      setExportStatus('Project ZIP downloaded');
      window.setTimeout(() => setExportStatus(null), 4000);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setIsExporting(false);
    }
  }, [state]);

  const canExport =
    state.assets.length > 0 ||
    state.sourceArchives.length > 0 ||
    state.checklistItems.length > 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#0E1218] text-[#EDF2F7]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-[#232C3B] bg-[#11161F]">
        <div className="mx-auto max-w-[1440px] px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className="text-base font-bold tracking-tight text-[#EDF2F7] whitespace-nowrap shrink-0 cursor-pointer"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Moonlit Trail Asset Studio
          </button>

          <nav aria-label="Primary studio navigation" className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                ['import', 'Import'],
                ['library', 'Library'],
                ['verification', 'Verification'],
                ['checklist', 'Checklist'],
              ] as const
            ).map(([tabKey, label]) => {
              const active = activeTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setActiveTab(tabKey)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#6E8BFF] text-[#EDF2F7]'
                      : 'border-transparent text-[#94A3B8] hover:text-[#EDF2F7]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={isExporting || isImporting || !canExport}
              onClick={handleExportProjectZip}
              title={
                canExport
                  ? 'Download a full restorable project ZIP including manifest, source archives, and organized assets'
                  : 'Import assets or source archives before exporting a project ZIP'
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1D2738] hover:bg-[#263349] border border-[#34435E] disabled:opacity-45 disabled:cursor-not-allowed text-[#EDF2F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isExporting ? 'Exporting ZIP...' : 'Export Project ZIP'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mandatory Generation-Lock Banner */}
      <div
        role="status"
        className="border-b border-[#232C3B] bg-[#141A23] px-6 py-2.5"
      >
        <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="inline-flex items-center gap-2 text-[#E2B76A]">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">Import and organize before generation</span>
            {exportStatus && (
              <>
                <span className="text-[#475569]" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#CBD5E1] font-mono">{exportStatus}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="px-2.5 py-1 text-[11px] font-medium border border-[#232C3B] bg-[#0F141C] text-[#5B677B] cursor-not-allowed whitespace-nowrap shrink-0"
            >
              Generate Images (Disabled)
            </button>
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="px-2.5 py-1 text-[11px] font-medium border border-[#232C3B] bg-[#0F141C] text-[#5B677B] cursor-not-allowed whitespace-nowrap shrink-0"
            >
              Generate Audio (Disabled)
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1">
        {storageError && (
          <div className="mx-auto max-w-[1360px] px-6 pt-6">
            <div className="p-4 border border-rose-800/60 bg-rose-950/30 text-xs text-rose-200">
              IndexedDB storage error: {storageError}
            </div>
          </div>
        )}

        {isLoadingInitial ? (
          <div className="mx-auto max-w-[1360px] px-6 py-16 text-xs text-[#94A3B8]">
            Opening local IndexedDB studio store...
          </div>
        ) : (
          <>
            {activeTab === 'import' && (
              <ImportView
                state={state}
                progress={importProgress}
                zipReceipts={zipReceipts}
                isImporting={isImporting}
                onImportZipBundles={handleImportZipBundles}
                onImportFolderFiles={handleImportFolderFiles}
                onImportIndividualFiles={handleImportIndividualFiles}
                onImportDroppedRaw={handleImportDroppedRaw}
                onImportChecklistCsv={handleImportChecklistCsv}
                onClearWorkspace={handleClearWorkspace}
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === 'library' && (
              <LibraryView
                key={libraryJump.key}
                state={state}
                initialFolder={libraryJump.folder}
                initialArchiveId={libraryJump.archiveId}
                initialAssetId={libraryJump.assetId}
                onReclassifyAsset={handleReclassifyAsset}
                onNavigateImport={() => setActiveTab('import')}
              />
            )}

            {activeTab === 'verification' && (
              <VerificationView
                state={state}
                onInspectArchive={(archiveId) => {
                  setLibraryJump({
                    key: Date.now(),
                    folder: '00_Source_Archives',
                    archiveId,
                    assetId: null,
                  });
                  setActiveTab('library');
                }}
                onInspectAsset={(assetId, folderPath) => {
                  setLibraryJump({
                    key: Date.now(),
                    folder: folderPath,
                    archiveId: null,
                    assetId,
                  });
                  setActiveTab('library');
                }}
              />
            )}

            {activeTab === 'checklist' && (
              <ChecklistView
                state={state}
                isImporting={isImporting}
                onImportChecklistCsv={handleImportChecklistCsv}
                onInspectAsset={(assetId, folderPath) => {
                  setLibraryJump({
                    key: Date.now(),
                    folder: folderPath,
                    archiveId: null,
                    assetId,
                  });
                  setActiveTab('library');
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
