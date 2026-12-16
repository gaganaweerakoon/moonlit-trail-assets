import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock, FileSpreadsheet } from 'lucide-react';
import { reconcileChecklist } from '../lib/checklistMatch';
import type { ProjectState } from '../types/studio';

interface ChecklistViewProps {
  state: ProjectState;
  isImporting: boolean;
  onImportChecklistCsv: (file: File) => Promise<void>;
  onInspectAsset: (assetId: string, folderPath: string) => void;
}

export function ChecklistView({
  state,
  isImporting,
  onImportChecklistCsv,
  onInspectAsset,
}: ChecklistViewProps) {
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<'all' | 'placeholder_not_imported' | 'matched'>('all');

  const reconciled = useMemo(
    () => reconcileChecklist(state.checklistItems, state.assets),
    [state.checklistItems, state.assets]
  );

  const matchedCount = reconciled.filter((r) => r.status === 'matched').length;
  const placeholderCount = reconciled.length - matchedCount;

  const visibleRows = reconciled.filter((r) => {
    if (filter === 'all') return true;
    return r.status === filter;
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onImportChecklistCsv(file);
  };

  return (
    <div className="mx-auto max-w-[1360px] px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#EDF2F7]">Asset Checklist</h1>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Checklist CSV rows are tracked strictly as planning placeholders and are never counted
            as imported assets until matching binary files are imported.
          </p>
        </div>

        <div>
          <button
            type="button"
            disabled={isImporting}
            onClick={() => csvInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border border-[#2D384B] bg-[#1A2230] hover:bg-[#222C3D] text-[#EDF2F7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#8DA6FF]" aria-hidden="true" />
            <span>Import Checklist CSV</span>
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 border border-[#232C3B] bg-[#131922] text-xs">
        <div className="p-4 border-b sm:border-b-0 sm:border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">Total Checklist Rows</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#EDF2F7]">
            {reconciled.length}
          </p>
        </div>
        <div className="p-4 border-b sm:border-b-0 sm:border-r border-[#232C3B]">
          <p className="text-[#94A3B8]">Placeholders (Not Imported)</p>
          <p
            data-testid="checklist-unmatched-count"
            className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-amber-300"
          >
            {placeholderCount}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#94A3B8]">Matched to Real Imported Files</p>
          <p
            data-testid="checklist-matched-count"
            className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-emerald-400"
          >
            {matchedCount}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 bg-[#131922] p-1 border border-[#232C3B] w-fit">
        {(
          [
            ['all', `All (${reconciled.length})`],
            ['placeholder_not_imported', `Not Imported (${placeholderCount})`],
            ['matched', `Matched (${matchedCount})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
              filter === key
                ? 'bg-[#232C3B] text-[#EDF2F7]'
                : 'text-[#94A3B8] hover:text-[#EDF2F7]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="border border-[#232C3B] bg-[#131922] overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-[#151B24] border-b border-[#232C3B] text-[#94A3B8]">
            <tr>
              <th className="py-3 px-4 font-medium">Status</th>
              <th className="py-3 px-4 font-medium">Asset / Identifier</th>
              <th className="py-3 px-4 font-medium">Expected Path</th>
              <th className="py-3 px-4 font-medium">Target Folder</th>
              <th className="py-3 px-4 font-medium">Source CSV</th>
              <th className="py-3 px-4 font-medium">Matched Real File</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E2634]">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 px-4 text-center text-[#8C9AB0]">
                  {reconciled.length === 0
                    ? 'No asset checklist CSV loaded. Import a CSV to track planned assets without inventing imported files.'
                    : 'No checklist rows match this filter.'}
                </td>
              </tr>
            ) : (
              visibleRows.map(({ item, matchedAsset, status }) => (
                <tr key={item.id} className="hover:bg-[#171F2B]">
                  <td className="py-2.5 px-4 whitespace-nowrap font-medium">
                    {status === 'matched' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Matched Imported File</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-amber-300">
                        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Placeholder (Not Imported)</span>
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[#EDF2F7]">{item.assetIdOrName}</td>
                  <td className="py-2.5 px-4 font-mono text-[#94A3B8]">
                    {item.expectedPath || '—'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[#A8B5C8]">
                    {item.targetFolder || '—'}
                  </td>
                  <td className="py-2.5 px-4 text-[#8C9AB0]">
                    {item.sourceCsvFilename} · row {item.rowIndex}
                  </td>
                  <td className="py-2.5 px-4">
                    {matchedAsset ? (
                      <button
                        type="button"
                        onClick={() => onInspectAsset(matchedAsset.id, matchedAsset.folderPath)}
                        className="font-mono text-[#8DA6FF] hover:text-white cursor-pointer"
                      >
                        {matchedAsset.folderPath}/{matchedAsset.originalFilename}
                      </button>
                    ) : (
                      <span className="text-[#64748B]">Not yet imported</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
