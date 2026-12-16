import React, { useMemo, useState } from 'react';
import { Archive, ExternalLink, ShieldAlert } from 'lucide-react';
import { formatBytes } from '../lib/paths';
import type { ProjectState } from '../types/studio';

interface VerificationViewProps {
  state: ProjectState;
  onInspectArchive: (archiveId: string) => void;
  onInspectAsset: (assetId: string, folderPath: string) => void;
}

export function VerificationView({
  state,
  onInspectArchive,
  onInspectAsset,
}: VerificationViewProps) {
  const [section, setSection] = useState<'archives' | 'mappings' | 'duplicates' | 'rejected'>(
    'archives'
  );
  const [search, setSearch] = useState('');

  const rejectedAndErrors = useMemo(() => {
    const items: Array<{
      id: string;
      source: string;
      path: string;
      status: string;
      detail: string;
      byteSize: number;
    }> = [];
    for (const session of state.importSessions) {
      for (const entry of session.entries) {
        if (entry.status === 'rejected_traversal' || entry.status === 'error') {
          items.push({
            id: entry.id,
            source: entry.sourceArchiveName || session.sourceLabel,
            path: entry.path,
            status:
              entry.status === 'rejected_traversal' ? 'Rejected (Zip-Slip / Traversal)' : 'Error',
            detail: entry.detail,
            byteSize: entry.byteSize,
          });
        }
      }
    }
    return items;
  }, [state.importSessions]);

  const totalExtractedAcrossArchives = state.sourceArchives.reduce(
    (sum, a) => sum + a.extractedFileCount,
    0
  );
  const totalArchiveBytes = state.sourceArchives.reduce((sum, a) => sum + a.byteSize, 0);
  const totalAssetBytes = state.assets.reduce((sum, a) => sum + a.byteSize, 0);

  const q = search.trim().toLowerCase();

  const filteredAssets = useMemo(() => {
    if (!q) return state.assets;
    return state.assets.filter(
      (a) =>
        a.originalFilename.toLowerCase().includes(q) ||
        a.originalPath.toLowerCase().includes(q) ||
        a.folderPath.toLowerCase().includes(q) ||
        a.sha256.toLowerCase().includes(q) ||
        (a.sourceArchiveName ?? '').toLowerCase().includes(q)
    );
  }, [q, state.assets]);

  const filteredDuplicates = useMemo(() => {
    if (!q) return state.duplicates;
    return state.duplicates.filter(
      (d) =>
        d.duplicateFilename.toLowerCase().includes(q) ||
        d.duplicatePath.toLowerCase().includes(q) ||
        d.existingFilename.toLowerCase().includes(q) ||
        d.sha256.toLowerCase().includes(q)
    );
  }, [q, state.duplicates]);

  return (
    <div className="mx-auto max-w-[1360px] px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#EDF2F7]">
            Import Verification
          </h1>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Exact audit of imported source archives, original filenames, byte counts, extracted file
            counts, canonical folder mappings, SHA-256 duplicates, and rejected entries.
          </p>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search filenames, paths, hashes..."
          aria-label="Search verification records"
          className="w-72 px-3 py-2 text-xs bg-[#131922] border border-[#232C3B] text-[#EDF2F7] placeholder:text-[#64748B] focus:outline-none focus:border-[#6E8BFF]"
        />
      </div>

      {/* Exact Audit Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-5 border border-[#232C3B] bg-[#131922] text-xs">
        <div className="p-4 border-b lg:border-b-0 border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">Source Archives</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {state.sourceArchives.length}
          </p>
          <p className="mt-0.5 font-mono tabular-nums text-[#8C9AB0]">
            {totalArchiveBytes.toLocaleString()} B
          </p>
        </div>
        <div className="p-4 border-b lg:border-b-0 lg:border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">Unique Imported Assets</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {state.assets.length}
          </p>
          <p className="mt-0.5 font-mono tabular-nums text-[#8C9AB0]">
            {totalAssetBytes.toLocaleString()} B
          </p>
        </div>
        <div className="p-4 border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">Extracted From Archives</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {totalExtractedAcrossArchives}
          </p>
          <p className="mt-0.5 text-[#8C9AB0]">Across root &amp; nested ZIPs</p>
        </div>
        <div className="p-4 border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">SHA-256 Duplicates</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {state.duplicates.length}
          </p>
          <p className="mt-0.5 text-[#8C9AB0]">Deduplicated before storage</p>
        </div>
        <div className="p-4 col-span-2 lg:col-span-1 border-t lg:border-t-0 border-[#232C3B]">
          <p className="text-[#94A3B8]">Rejected / Errors</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {rejectedAndErrors.length}
          </p>
          <p className="mt-0.5 text-[#8C9AB0]">Zip-slip &amp; parse errors</p>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#232C3B]">
        {(
          [
            ['archives', `Source Archives (${state.sourceArchives.length})`],
            ['mappings', `File Mappings (${state.assets.length})`],
            ['duplicates', `Duplicates (${state.duplicates.length})`],
            ['rejected', `Rejected & Errors (${rejectedAndErrors.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === key
                ? 'border-[#6E8BFF] text-[#EDF2F7]'
                : 'border-transparent text-[#94A3B8] hover:text-[#EDF2F7]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Table Views */}
      <div className="border border-[#232C3B] bg-[#131922] overflow-x-auto">
        {section === 'archives' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
              <tr>
                <th className="py-3 px-4 font-medium">Original Archive Filename</th>
                <th className="py-3 px-4 font-medium">Origin</th>
                <th className="py-3 px-4 font-medium text-right">Byte Count</th>
                <th className="py-3 px-4 font-medium text-right">Extracted</th>
                <th className="py-3 px-4 font-medium text-right">Duplicates</th>
                <th className="py-3 px-4 font-medium text-right">Rejected</th>
                <th className="py-3 px-4 font-medium">SHA-256</th>
                <th className="py-3 px-4 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]">
              {state.sourceArchives.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4 text-center text-[#8C9AB0]">
                    No source archives have been imported yet.
                  </td>
                </tr>
              ) : (
                state.sourceArchives.map((arch) => (
                  <tr key={arch.id} className="hover:bg-[#171F2B]">
                    <td className="py-3 px-4 font-mono text-[#EDF2F7]">
                      <div className="inline-flex items-center gap-2">
                        <Archive className="w-3.5 h-3.5 text-[#8DA6FF] shrink-0" aria-hidden="true" />
                        <span>{arch.originalFilename}</span>
                      </div>
                      {arch.statusMessage && (
                        <div className="text-[11px] text-[#94A3B8] font-sans mt-0.5">
                          {arch.statusMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#A8B5C8] whitespace-nowrap">
                      {arch.isNested ? `Nested ZIP (depth ${arch.nestingDepth})` : 'Root ZIP Bundle'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#EDF2F7] whitespace-nowrap">
                      {arch.byteSize.toLocaleString()} B ({formatBytes(arch.byteSize)})
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-emerald-400">
                      {arch.extractedFileCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-amber-400">
                      {arch.duplicateCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-rose-400">
                      {arch.rejectedCount}
                    </td>
                    <td className="py-3 px-4 font-mono text-[#8C9AB0]">
                      {arch.sha256.slice(0, 16)}...
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onInspectArchive(arch.id)}
                        className="inline-flex items-center gap-1 text-[#8DA6FF] hover:text-white cursor-pointer"
                      >
                        <span>Inventory</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {section === 'mappings' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
              <tr>
                <th className="py-3 px-4 font-medium">Original Filename</th>
                <th className="py-3 px-4 font-medium">Original Path</th>
                <th className="py-3 px-4 font-medium">Mapped Studio Folder</th>
                <th className="py-3 px-4 font-medium">Source Archive</th>
                <th className="py-3 px-4 font-medium text-right">Byte Count</th>
                <th className="py-3 px-4 font-medium">SHA-256</th>
                <th className="py-3 px-4 font-medium">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]">
              {filteredAssets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-[#8C9AB0]">
                    {state.assets.length === 0
                      ? 'No assets imported yet.'
                      : 'No asset mappings match your search.'}
                  </td>
                </tr>
              ) : (
                filteredAssets.map((asset) => (
                  <tr key={asset.id} className="hover:bg-[#171F2B]">
                    <td className="py-2.5 px-4 font-mono text-[#EDF2F7]">{asset.originalFilename}</td>
                    <td className="py-2.5 px-4 font-mono text-[#94A3B8] break-all">
                      {asset.originalPath}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono whitespace-nowrap ${
                        asset.classificationStatus === 'classified'
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {asset.folderPath}
                    </td>
                    <td className="py-2.5 px-4 text-[#A8B5C8] whitespace-nowrap">
                      {asset.sourceArchiveName ?? asset.sourceType}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#EDF2F7] whitespace-nowrap">
                      {asset.byteSize.toLocaleString()} B
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#8C9AB0]">
                      {asset.sha256.slice(0, 14)}...
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onInspectAsset(asset.id, asset.folderPath)}
                        className="text-[#8DA6FF] hover:text-white cursor-pointer"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {section === 'duplicates' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
              <tr>
                <th className="py-3 px-4 font-medium">Duplicate Filename</th>
                <th className="py-3 px-4 font-medium">Duplicate Path</th>
                <th className="py-3 px-4 font-medium">Matched Existing Asset</th>
                <th className="py-3 px-4 font-medium">Source Archive</th>
                <th className="py-3 px-4 font-medium text-right">Byte Count</th>
                <th className="py-3 px-4 font-medium">SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]">
              {filteredDuplicates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-[#8C9AB0]">
                    No SHA-256 duplicates detected.
                  </td>
                </tr>
              ) : (
                filteredDuplicates.map((dup) => (
                  <tr key={dup.id} className="hover:bg-[#171F2B]">
                    <td className="py-2.5 px-4 font-mono text-amber-300">{dup.duplicateFilename}</td>
                    <td className="py-2.5 px-4 font-mono text-[#94A3B8] break-all">
                      {dup.duplicatePath}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#EDF2F7]">
                      {dup.existingFolderPath}/{dup.existingFilename}
                    </td>
                    <td className="py-2.5 px-4 text-[#A8B5C8]">
                      {dup.sourceArchiveName ?? 'Local import'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#EDF2F7] whitespace-nowrap">
                      {dup.byteSize.toLocaleString()} B
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#8C9AB0]">
                      {dup.sha256.slice(0, 14)}...
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {section === 'rejected' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
              <tr>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Entry Path</th>
                <th className="py-3 px-4 font-medium">Source</th>
                <th className="py-3 px-4 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]">
              {rejectedAndErrors.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-4 text-center text-[#8C9AB0]">
                    No rejected paths or import errors recorded.
                  </td>
                </tr>
              ) : (
                rejectedAndErrors.map((item) => (
                  <tr key={item.id} className="hover:bg-[#171F2B]">
                    <td className="py-2.5 px-4 font-medium text-rose-400 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{item.status}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#EDF2F7] break-all">{item.path}</td>
                    <td className="py-2.5 px-4 text-[#A8B5C8]">{item.source}</td>
                    <td className="py-2.5 px-4 text-[#CBD5E1]">{item.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
