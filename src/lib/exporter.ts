import JSZip from 'jszip';
import type { ProjectState, StudioExportManifest } from '../types/studio';
import { getBlob } from './storage';

function uniqueZipPath(basePath: string, usedPaths: Set<string>, sha256: string): string {
  if (!usedPaths.has(basePath)) {
    usedPaths.add(basePath);
    return basePath;
  }
  const slashIdx = basePath.lastIndexOf('/');
  const dir = slashIdx >= 0 ? basePath.slice(0, slashIdx + 1) : '';
  const file = slashIdx >= 0 ? basePath.slice(slashIdx + 1) : basePath;
  const dotIdx = file.lastIndexOf('.');
  const shortHash = sha256.slice(0, 8);
  const candidate =
    dotIdx > 0
      ? `${dir}${file.slice(0, dotIdx)}_${shortHash}${file.slice(dotIdx)}`
      : `${dir}${file}_${shortHash}`;
  usedPaths.add(candidate);
  return candidate;
}

/**
 * Generates an explicit downloadable project ZIP containing the studio manifest,
 * preserved original source ZIP archives, and every organized asset binary unchanged.
 */
export async function buildExportProjectZip(
  state: ProjectState,
  onProgress?: (percent: number, label: string) => void
): Promise<Uint8Array> {
  const zip = new JSZip();
  const usedPaths = new Set<string>();

  const manifest: StudioExportManifest = {
    format: 'moonlit-trail-asset-studio',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      assets: state.assets.length,
      sourceArchives: state.sourceArchives.length,
      duplicates: state.duplicates.length,
      checklistItems: state.checklistItems.length,
    },
    assets: state.assets,
    sourceArchives: state.sourceArchives,
    duplicates: state.duplicates,
    checklistItems: state.checklistItems,
    importSessions: state.importSessions,
  };

  zip.file('moonlit-trail-manifest.json', JSON.stringify(manifest, null, 2));
  usedPaths.add('moonlit-trail-manifest.json');

  const totalItems = state.sourceArchives.length + state.assets.length;
  let completed = 0;

  // Include preserved original ZIP archives under 00_Source_Archives/
  for (const archive of state.sourceArchives) {
    const blobRecord = await getBlob(archive.sha256);
    if (blobRecord) {
      const targetPath = uniqueZipPath(
        `00_Source_Archives/${archive.originalFilename}`,
        usedPaths,
        archive.sha256
      );
      zip.file(targetPath, blobRecord.bytes, { binary: true, compression: 'STORE' });
    }
    completed += 1;
    onProgress?.(
      Math.round((completed / Math.max(totalItems, 1)) * 70),
      `Packing source archive ${archive.originalFilename}`
    );
  }

  // Include every organized asset binary verbatim under its mapped studio folder
  for (const asset of state.assets) {
    const blobRecord = await getBlob(asset.sha256);
    if (blobRecord) {
      const targetPath = uniqueZipPath(
        `${asset.folderPath}/${asset.originalFilename}`,
        usedPaths,
        asset.sha256
      );
      zip.file(targetPath, blobRecord.bytes, { binary: true });
    }
    completed += 1;
    onProgress?.(
      Math.round((completed / Math.max(totalItems, 1)) * 70),
      `Packing asset ${asset.originalFilename}`
    );
  }

  onProgress?.(80, 'Finalizing downloadable project ZIP');
  const output = await zip.generateAsync(
    { type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (meta) => {
      onProgress?.(70 + Math.round(meta.percent * 0.3), 'Compressing project ZIP');
    }
  );
  onProgress?.(100, 'Project ZIP ready');
  return output;
}

export function triggerProjectZipDownload(bytes: Uint8Array, filename?: string): void {
  const dateTag = new Date().toISOString().slice(0, 10);
  const safeName = filename ?? `moonlit-trail-project-${dateTag}.zip`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
