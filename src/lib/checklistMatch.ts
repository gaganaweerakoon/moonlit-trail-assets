import type { AssetRecord, ChecklistItemRecord } from '../types/studio';

export interface ReconciledChecklistItem {
  item: ChecklistItemRecord;
  matchedAsset: AssetRecord | null;
  status: 'matched' | 'placeholder_not_imported';
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\\/g, '/');
}

/**
 * Matches checklist placeholders against actually imported assets without ever
 * treating an unmatched checklist row as an imported file.
 */
export function reconcileChecklist(
  checklistItems: ChecklistItemRecord[],
  assets: AssetRecord[]
): ReconciledChecklistItem[] {
  return checklistItems.map((item) => {
    const expectedNorm = normalizeToken(item.expectedPath);
    const nameNorm = normalizeToken(item.assetIdOrName);

    const matchedAsset =
      assets.find((asset) => {
        const assetPathNorm = normalizeToken(asset.originalPath);
        const assetFileNorm = normalizeToken(asset.originalFilename);
        const assetMappedNorm = normalizeToken(`${asset.folderPath}/${asset.originalFilename}`);

        if (expectedNorm) {
          if (
            assetPathNorm === expectedNorm ||
            assetMappedNorm === expectedNorm ||
            assetFileNorm === expectedNorm ||
            assetPathNorm.endsWith(`/${expectedNorm}`)
          ) {
            return true;
          }
        }
        if (nameNorm) {
          if (assetFileNorm === nameNorm || assetPathNorm === nameNorm) {
            return true;
          }
        }
        return false;
      }) ?? null;

    return {
      item,
      matchedAsset,
      status: matchedAsset ? 'matched' : 'placeholder_not_imported',
    };
  });
}
