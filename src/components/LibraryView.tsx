import React, { useMemo, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  File,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Search,
} from 'lucide-react';
import { CHARACTER_STAGES, formatBytes } from '../lib/paths';
import type {
  AssetFileKind,
  AssetRecord,
  CharacterStage,
  ClassificationStatus,
  ProjectState,
  SourceArchiveRecord,
} from '../types/studio';
import { FilePreviewPane } from './FilePreviewPane';

interface LibraryViewProps {
  state: ProjectState;
  initialFolder?: string;
  initialArchiveId?: string | null;
  initialAssetId?: string | null;
  onReclassifyAsset: (
    assetId: string,
    folderPath: string,
    classificationStatus: ClassificationStatus,
    characterName?: string,
    characterStage?: CharacterStage
  ) => Promise<void>;
  onNavigateImport: () => void;
}

const ALL_FOLDER_KEY = '__ALL__';

function AssetKindIcon({ kind }: { kind: AssetFileKind }) {
  switch (kind) {
    case 'image':
      return <FileImage className="w-3.5 h-3.5 text-[#8DA6FF] shrink-0" aria-hidden="true" />;
    case 'audio':
      return <FileAudio className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />;
    case 'csv':
      return <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />;
    case 'text':
      return <FileText className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" aria-hidden="true" />;
    case 'zip':
      return <Archive className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />;
    default:
      return <File className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" aria-hidden="true" />;
  }
}

export function LibraryView({
  state,
  initialFolder,
  initialArchiveId,
  initialAssetId,
  onReclassifyAsset,
  onNavigateImport,
}: LibraryViewProps) {
  const [selectedFolder, setSelectedFolder] = useState<string>(initialFolder || ALL_FOLDER_KEY);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(initialAssetId ?? null);
  const [selectedArchiveId, setSelectedArchiveId] = useState<string | null>(
    initialArchiveId ?? null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'audio' | 'csv_text' | 'other'>(
    'all'
  );
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    '01_Characters': true,
    '02_Environments': true,
    '05_Audio': true,
  });

  // Compute exact counts per canonical folder path
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of state.assets) {
      counts.set(asset.folderPath, (counts.get(asset.folderPath) ?? 0) + 1);
    }
    return counts;
  }, [state.assets]);

  // Discover real characters present in imported assets (never invent characters!)
  const characterNames = useMemo(() => {
    const set = new Set<string>();
    for (const asset of state.assets) {
      if (asset.folderPath.startsWith('01_Characters/')) {
        const parts = asset.folderPath.split('/');
        if (parts[1]) set.add(parts[1]);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [state.assets]);

  const countPrefix = (prefix: string) =>
    state.assets.filter((a) => a.folderPath === prefix || a.folderPath.startsWith(`${prefix}/`))
      .length;

  const isSourceArchivesSelected = selectedFolder === '00_Source_Archives';

  const visibleArchives = useMemo(() => {
    if (!isSourceArchivesSelected) return [];
    const q = searchQuery.trim().toLowerCase();
    return state.sourceArchives.filter((arch) => {
      if (!q) return true;
      return (
        arch.originalFilename.toLowerCase().includes(q) ||
        arch.relativePath.toLowerCase().includes(q) ||
        arch.sha256.toLowerCase().includes(q)
      );
    });
  }, [isSourceArchivesSelected, searchQuery, state.sourceArchives]);

  const visibleAssets = useMemo(() => {
    if (isSourceArchivesSelected) return [];
    const q = searchQuery.trim().toLowerCase();
    return state.assets.filter((asset) => {
      if (selectedFolder !== ALL_FOLDER_KEY) {
        const matchesFolder =
          asset.folderPath === selectedFolder ||
          asset.folderPath.startsWith(`${selectedFolder}/`);
        if (!matchesFolder) return false;
      }
      if (kindFilter === 'image' && asset.kind !== 'image') return false;
      if (kindFilter === 'audio' && asset.kind !== 'audio') return false;
      if (kindFilter === 'csv_text' && asset.kind !== 'csv' && asset.kind !== 'text') return false;
      if (
        kindFilter === 'other' &&
        (asset.kind === 'image' ||
          asset.kind === 'audio' ||
          asset.kind === 'csv' ||
          asset.kind === 'text')
      ) {
        return false;
      }
      if (!q) return true;
      return (
        asset.originalFilename.toLowerCase().includes(q) ||
        asset.originalPath.toLowerCase().includes(q) ||
        asset.folderPath.toLowerCase().includes(q) ||
        asset.sha256.toLowerCase().includes(q)
      );
    });
  }, [isSourceArchivesSelected, kindFilter, searchQuery, selectedFolder, state.assets]);

  const selectedAsset: AssetRecord | null = useMemo(
    () => state.assets.find((a) => a.id === selectedAssetId) ?? null,
    [selectedAssetId, state.assets]
  );

  const selectedArchive: SourceArchiveRecord | null = useMemo(
    () => state.sourceArchives.find((a) => a.id === selectedArchiveId) ?? null,
    [selectedArchiveId, state.sourceArchives]
  );

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectFolder = (folder: string) => {
    setSelectedFolder(folder);
    if (folder === '00_Source_Archives') {
      setSelectedAssetId(null);
    } else {
      setSelectedArchiveId(null);
    }
  };

  const renderFolderButton = (folderPath: string, label: string, count: number, indent = 0) => {
    const active = selectedFolder === folderPath;
    return (
      <button
        key={folderPath}
        type="button"
        onClick={() => selectFolder(folderPath)}
        style={{ paddingLeft: `${12 + indent * 14}px` }}
        className={`w-full pr-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
          active
            ? 'bg-[#1D2738] text-[#EDF2F7] font-medium'
            : 'text-[#A8B5C8] hover:bg-[#161D28] hover:text-[#EDF2F7]'
        }`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {active ? (
            <FolderOpen className="w-3.5 h-3.5 text-[#8DA6FF] shrink-0" aria-hidden="true" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
          )}
          <span className="truncate font-mono">{label}</span>
        </span>
        <span className="font-mono tabular-nums text-[11px] text-[#8C9AB0] shrink-0">{count}</span>
      </button>
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] h-[calc(100vh-106px)] min-h-[580px] grid grid-cols-1 lg:grid-cols-12 border-t border-[#232C3B]">
      {/* Left Pane: Canonical Folder Tree */}
      <aside
        aria-label="Canonical studio folder tree"
        className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#232C3B] bg-[#11161F] overflow-y-auto py-3"
      >
        <div className="px-3 pb-2 mb-2 border-b border-[#1E2634] flex items-center justify-between">
          <span className="text-xs font-semibold text-[#EDF2F7]">Studio Tree</span>
          <span className="text-[11px] font-mono tabular-nums text-[#8C9AB0]">
            {state.assets.length} assets
          </span>
        </div>

        <nav className="space-y-0.5">
          {renderFolderButton(ALL_FOLDER_KEY, 'All Imported Assets', state.assets.length, 0)}
          {renderFolderButton('00_Source_Archives', '00_Source_Archives', state.sourceArchives.length, 0)}

          {/* 01_Characters */}
          <div>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => toggleGroup('01_Characters')}
                aria-label="Toggle 01_Characters"
                className="pl-2 pr-1 py-1.5 text-[#64748B] hover:text-[#EDF2F7] cursor-pointer"
              >
                {expandedGroups['01_Characters'] ? (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => selectFolder('01_Characters')}
                className={`flex-1 pr-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                  selectedFolder === '01_Characters'
                    ? 'bg-[#1D2738] text-[#EDF2F7] font-medium'
                    : 'text-[#A8B5C8] hover:bg-[#161D28] hover:text-[#EDF2F7]'
                }`}
              >
                <span className="font-mono truncate">01_Characters</span>
                <span className="font-mono tabular-nums text-[11px] text-[#8C9AB0]">
                  {countPrefix('01_Characters')}
                </span>
              </button>
            </div>
            {expandedGroups['01_Characters'] && (
              <div className="space-y-0.5">
                {characterNames.length === 0 ? (
                  <p className="pl-9 pr-3 py-1 text-[11px] font-mono text-[#64748B]">
                    &lt;character&gt;/Approved|Prototype|Pending_QA
                  </p>
                ) : (
                  characterNames.map((charName) => (
                    <div key={charName} className="space-y-0.5">
                      {renderFolderButton(
                        `01_Characters/${charName}`,
                        charName,
                        countPrefix(`01_Characters/${charName}`),
                        1
                      )}
                      {CHARACTER_STAGES.map((stage) =>
                        renderFolderButton(
                          `01_Characters/${charName}/${stage}`,
                          stage,
                          folderCounts.get(`01_Characters/${charName}/${stage}`) ?? 0,
                          2
                        )
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 02_Environments */}
          <div>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => toggleGroup('02_Environments')}
                aria-label="Toggle 02_Environments"
                className="pl-2 pr-1 py-1.5 text-[#64748B] hover:text-[#EDF2F7] cursor-pointer"
              >
                {expandedGroups['02_Environments'] ? (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => selectFolder('02_Environments')}
                className={`flex-1 pr-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                  selectedFolder === '02_Environments'
                    ? 'bg-[#1D2738] text-[#EDF2F7] font-medium'
                    : 'text-[#A8B5C8] hover:bg-[#161D28] hover:text-[#EDF2F7]'
                }`}
              >
                <span className="font-mono truncate">02_Environments</span>
                <span className="font-mono tabular-nums text-[11px] text-[#8C9AB0]">
                  {countPrefix('02_Environments')}
                </span>
              </button>
            </div>
            {expandedGroups['02_Environments'] && (
              <div className="space-y-0.5">
                {renderFolderButton(
                  '02_Environments/Reusable_Kit',
                  'Reusable_Kit',
                  folderCounts.get('02_Environments/Reusable_Kit') ?? 0,
                  1
                )}
                {renderFolderButton(
                  '02_Environments/Concept_Art',
                  'Concept_Art',
                  folderCounts.get('02_Environments/Concept_Art') ?? 0,
                  1
                )}
                {renderFolderButton(
                  '02_Environments/Legacy_References',
                  'Legacy_References',
                  folderCounts.get('02_Environments/Legacy_References') ?? 0,
                  1
                )}
                {renderFolderButton(
                  '02_Environments/Previews',
                  'Previews',
                  folderCounts.get('02_Environments/Previews') ?? 0,
                  1
                )}
              </div>
            )}
          </div>

          {renderFolderButton(
            '03_Props_and_VFX',
            '03_Props_and_VFX',
            folderCounts.get('03_Props_and_VFX') ?? 0,
            0
          )}
          {renderFolderButton('04_UI', '04_UI', folderCounts.get('04_UI') ?? 0, 0)}

          {/* 05_Audio */}
          <div>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => toggleGroup('05_Audio')}
                aria-label="Toggle 05_Audio"
                className="pl-2 pr-1 py-1.5 text-[#64748B] hover:text-[#EDF2F7] cursor-pointer"
              >
                {expandedGroups['05_Audio'] ? (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => selectFolder('05_Audio')}
                className={`flex-1 pr-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                  selectedFolder === '05_Audio'
                    ? 'bg-[#1D2738] text-[#EDF2F7] font-medium'
                    : 'text-[#A8B5C8] hover:bg-[#161D28] hover:text-[#EDF2F7]'
                }`}
              >
                <span className="font-mono truncate">05_Audio</span>
                <span className="font-mono tabular-nums text-[11px] text-[#8C9AB0]">
                  {countPrefix('05_Audio')}
                </span>
              </button>
            </div>
            {expandedGroups['05_Audio'] && (
              <div className="space-y-0.5">
                {renderFolderButton(
                  '05_Audio/Music',
                  'Music',
                  folderCounts.get('05_Audio/Music') ?? 0,
                  1
                )}
                {renderFolderButton(
                  '05_Audio/SFX',
                  'SFX',
                  folderCounts.get('05_Audio/SFX') ?? 0,
                  1
                )}
              </div>
            )}
          </div>

          {renderFolderButton(
            '06_QA_Manifests',
            '06_QA_Manifests',
            folderCounts.get('06_QA_Manifests') ?? 0,
            0
          )}
          {renderFolderButton(
            '07_Season_Briefs',
            '07_Season_Briefs',
            folderCounts.get('07_Season_Briefs') ?? 0,
            0
          )}

          <div className="pt-2 mt-2 border-t border-[#1E2634]">
            {renderFolderButton(
              'Unclassified',
              'Unclassified',
              folderCounts.get('Unclassified') ?? 0,
              0
            )}
          </div>
        </nav>
      </aside>

      {/* Center Pane: File / Archive List */}
      <section
        aria-label="Folder contents"
        className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#232C3B] bg-[#0E1218] flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#232C3B] space-y-2.5 bg-[#131922]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold font-mono text-[#EDF2F7] truncate">
              {selectedFolder === ALL_FOLDER_KEY ? 'All Imported Assets' : selectedFolder}
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#94A3B8] shrink-0">
              {isSourceArchivesSelected
                ? `${visibleArchives.length} archive(s)`
                : `${visibleAssets.length} file(s)`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by filename, path, or SHA-256..."
                aria-label="Filter files"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0E1218] border border-[#232C3B] text-[#EDF2F7] placeholder:text-[#64748B] focus:outline-none focus:border-[#6E8BFF]"
              />
            </div>

            {!isSourceArchivesSelected && (
              <div className="flex items-center gap-0.5 bg-[#0E1218] p-0.5 border border-[#232C3B]">
                {(
                  [
                    ['all', 'All'],
                    ['image', 'Img'],
                    ['audio', 'Audio'],
                    ['csv_text', 'Text'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setKindFilter(key)}
                    className={`px-2 py-1 text-[11px] font-medium cursor-pointer ${
                      kindFilter === key
                        ? 'bg-[#232C3B] text-[#EDF2F7]'
                        : 'text-[#94A3B8] hover:text-[#EDF2F7]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {isSourceArchivesSelected ? (
            visibleArchives.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-[#CBD5E1]">No source archives imported</p>
                <p className="text-xs text-[#8C9AB0]">
                  Imported ZIP bundles and nested ZIP sources are preserved here verbatim.
                </p>
                <button
                  type="button"
                  onClick={onNavigateImport}
                  className="px-3.5 py-2 text-xs font-medium bg-[#5875F5] hover:bg-[#4966E8] text-white cursor-pointer"
                >
                  Go to Import
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#1A2230]">
                {visibleArchives.map((arch) => {
                  const active = selectedArchiveId === arch.id;
                  return (
                    <button
                      key={arch.id}
                      type="button"
                      onClick={() => {
                        setSelectedArchiveId(arch.id);
                        setSelectedAssetId(null);
                      }}
                      className={`w-full px-4 py-3 text-left flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#1B2435]' : 'hover:bg-[#131A24]'
                      }`}
                    >
                      <div className="min-w-0 flex items-start gap-2.5">
                        <Archive
                          className="w-4 h-4 text-[#8DA6FF] mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#EDF2F7] truncate">
                            {arch.originalFilename}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#94A3B8] font-mono truncate">
                            {arch.isNested ? `Nested (depth ${arch.nestingDepth}) · ` : 'Root ZIP · '}
                            {arch.extractedFileCount} extracted · {arch.duplicateCount} dup ·{' '}
                            {arch.rejectedCount} rejected
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#A8B5C8] shrink-0">
                        {formatBytes(arch.byteSize)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          ) : visibleAssets.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-[#CBD5E1]">
                {state.assets.length === 0
                  ? 'Project has 0 imported assets'
                  : 'No files in this folder match your filter'}
              </p>
              <p className="text-xs text-[#8C9AB0]">
                {state.assets.length === 0
                  ? 'Import a local ZIP bundle, folder, or individual asset files to populate the library.'
                  : 'Select another folder from the studio tree or clear the search filter.'}
              </p>
              {state.assets.length === 0 && (
                <button
                  type="button"
                  onClick={onNavigateImport}
                  className="px-3.5 py-2 text-xs font-medium bg-[#5875F5] hover:bg-[#4966E8] text-white cursor-pointer"
                >
                  Open Import Screen
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#1A2230]">
              {visibleAssets.map((asset) => {
                const active = selectedAssetId === asset.id;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      setSelectedAssetId(asset.id);
                      setSelectedArchiveId(null);
                    }}
                    className={`w-full px-4 py-2.5 text-left flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                      active ? 'bg-[#1B2435]' : 'hover:bg-[#131A24]'
                    }`}
                  >
                    <div className="min-w-0 flex items-start gap-2.5">
                      <div className="mt-0.5">
                        <AssetKindIcon kind={asset.kind} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#EDF2F7] truncate">
                          {asset.originalFilename}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#94A3B8] font-mono truncate">
                          {asset.folderPath} · {asset.sha256.slice(0, 10)}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#A8B5C8] shrink-0">
                      {formatBytes(asset.byteSize)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Right Pane: Real Binary Preview & Inspector */}
      <section
        aria-label="Asset preview and metadata"
        className="lg:col-span-4 bg-[#11161F] overflow-hidden"
      >
        <FilePreviewPane
          selectedAsset={selectedAsset}
          selectedArchive={selectedArchive}
          onReclassifyAsset={onReclassifyAsset}
        />
      </section>
    </div>
  );
}
