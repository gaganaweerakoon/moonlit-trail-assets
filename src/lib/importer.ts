import JSZip from 'jszip';
import type {
  AssetRecord,
  DuplicateRecord,
  ImportFileLogEntry,
  ImportProgress,
  ImportSessionRecord,
  ProjectState,
  SourceArchiveRecord,
  StudioExportManifest,
  ZipInventoryEntry,
} from '../types/studio';
import { parseChecklistCsv } from './csv';
import { computeSha256 } from './hash';
import { classifyAssetPath, detectMimeAndKind, formatBytes, sanitizeRelativePath } from './paths';
import {
  loadProjectState,
  putAsset,
  putBlob,
  putChecklistItems,
  putDuplicate,
  putImportSession,
  putSourceArchive,
} from './storage';
import { readRawZipCentralDirectory, simulateJsZipNormalizedPath } from './zipInspect';

export const MAX_BUNDLE_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_NESTED_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_NESTED_ZIP_DEPTH = 3;
export const MAX_TOTAL_EXTRACTED_BYTES = 512 * 1024 * 1024; // 512 MB guard

export interface RawInputFile {
  name: string;
  relativePath: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export interface ImportRunResult {
  session: ImportSessionRecord;
  state: ProjectState;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isRawBytesInput(
  input: File | { name: string; bytes: Uint8Array }
): input is { name: string; bytes: Uint8Array } {
  return (
    typeof input === 'object' &&
    input !== null &&
    'bytes' in input &&
    (input as { bytes: unknown }).bytes instanceof Uint8Array
  );
}

async function readFileAsBytes(input: File | { name: string; bytes: Uint8Array }): Promise<{
  name: string;
  bytes: Uint8Array;
}> {
  if (isRawBytesInput(input)) {
    return { name: input.name, bytes: input.bytes };
  }
  const buffer = await input.arrayBuffer();
  return { name: input.name, bytes: new Uint8Array(buffer) };
}

function getZipInternalSizes(entry: JSZip.JSZipObject): {
  compressedBytes: number;
  uncompressedBytes: number;
} {
  const internal = entry as unknown as {
    _data?: { compressedSize?: unknown; uncompressedSize?: unknown };
  };
  const comp = Number(internal._data?.compressedSize);
  const uncomp = Number(internal._data?.uncompressedSize);
  return {
    compressedBytes: Number.isFinite(comp) && comp >= 0 ? comp : 0,
    uncompressedBytes: Number.isFinite(uncomp) && uncomp >= 0 ? uncomp : 0,
  };
}

function isZipFilename(filename: string): boolean {
  return filename.toLowerCase().endsWith('.zip');
}

interface MutableImportContext {
  sessionId: string;
  startedAt: string;
  assetByHash: Map<string, AssetRecord>;
  archiveByHash: Map<string, SourceArchiveRecord>;
  entries: ImportFileLogEntry[];
  importedAssets: number;
  archivesRecorded: number;
  duplicateCount: number;
  rejectedCount: number;
  errorCount: number;
  totalProcessed: number;
  totalExtractedBytes: number;
  totalPlanned: number;
  onProgress?: (progress: ImportProgress) => void;
}

function emitProgress(ctx: MutableImportContext, phase: string, currentFile: string) {
  if (!ctx.onProgress) return;
  const total = Math.max(ctx.totalPlanned, ctx.totalProcessed, 1);
  const percent = Math.min(100, Math.round((ctx.totalProcessed / total) * 100));
  ctx.onProgress({
    active: true,
    phase,
    currentFile,
    processedCount: ctx.totalProcessed,
    totalCount: total,
    percent,
    liveLog: [...ctx.entries],
  });
}

async function tryRestoreProjectBackup(
  zip: JSZip,
  archiveName: string,
  archiveSha256: string,
  archiveBytes: Uint8Array,
  ctx: MutableImportContext
): Promise<boolean> {
  const manifestEntry = zip.file('moonlit-trail-manifest.json');
  if (!manifestEntry) return false;

  let manifest: StudioExportManifest;
  try {
    const raw = await manifestEntry.async('string');
    const parsed = JSON.parse(raw) as StudioExportManifest;
    if (parsed?.format !== 'moonlit-trail-asset-studio' || parsed.version !== 1) {
      return false;
    }
    manifest = parsed;
  } catch {
    return false;
  }

  emitProgress(ctx, 'Restoring exported Moonlit Trail project backup', archiveName);

  // Build lookup of files inside the backup ZIP by safe relative path
  const fileEntries = Object.values(zip.files).filter((f) => !f.dir);
  ctx.totalPlanned = fileEntries.length;

  // Map every safe entry in backup zip by sha256 so we verify and restore exact original bytes
  const bytesByHash = new Map<string, { bytes: Uint8Array; path: string }>();
  for (const entry of fileEntries) {
    if (entry.name === 'moonlit-trail-manifest.json') {
      ctx.totalProcessed += 1;
      continue;
    }
    const check = sanitizeRelativePath(entry.name);
    if (!check.ok) {
      ctx.rejectedCount += 1;
      ctx.totalProcessed += 1;
      ctx.entries.push({
        id: makeId('log'),
        path: entry.name,
        filename: entry.name,
        byteSize: 0,
        status: 'rejected_traversal',
        detail: check.reason ?? 'Unsafe path rejected during restore',
        sourceArchiveName: archiveName,
      });
      continue;
    }
    const entryBytes = await entry.async('uint8array');
    const sha256 = await computeSha256(entryBytes);
    bytesByHash.set(sha256, { bytes: entryBytes, path: check.safePath });
    ctx.totalProcessed += 1;
    emitProgress(ctx, 'Verifying backup file hashes', check.safePath);
  }

  // Restore source archives from manifest (preserving original ZIP bytes)
  for (const arch of manifest.sourceArchives ?? []) {
    const found = bytesByHash.get(arch.sha256);
    if (found) {
      await putBlob(arch.sha256, found.bytes, 'application/zip');
    }
    if (!ctx.archiveByHash.has(arch.sha256)) {
      await putSourceArchive(arch);
      ctx.archiveByHash.set(arch.sha256, arch);
      ctx.archivesRecorded += 1;
    }
  }

  // Also record the restore bundle itself if not already present
  if (!ctx.archiveByHash.has(archiveSha256)) {
    await putBlob(archiveSha256, archiveBytes, 'application/zip');
  }

  // Restore assets with verified original bytes
  for (const asset of manifest.assets ?? []) {
    const found = bytesByHash.get(asset.sha256);
    if (!found) {
      ctx.errorCount += 1;
      ctx.entries.push({
        id: makeId('log'),
        path: asset.originalPath,
        filename: asset.originalFilename,
        byteSize: asset.byteSize,
        status: 'error',
        detail: 'Manifest asset bytes missing from backup ZIP',
        sourceArchiveName: archiveName,
      });
      continue;
    }

    const existing = ctx.assetByHash.get(asset.sha256);
    if (existing) {
      const dup: DuplicateRecord = {
        id: makeId('dup'),
        sha256: asset.sha256,
        duplicateFilename: asset.originalFilename,
        duplicatePath: asset.originalPath,
        byteSize: found.bytes.byteLength,
        sourceArchiveId: asset.sourceArchiveId,
        sourceArchiveName: archiveName,
        existingAssetId: existing.id,
        existingFilename: existing.originalFilename,
        existingFolderPath: existing.folderPath,
        detectedAt: new Date().toISOString(),
        importSessionId: ctx.sessionId,
      };
      await putDuplicate(dup);
      ctx.duplicateCount += 1;
      ctx.entries.push({
        id: makeId('log'),
        path: asset.originalPath,
        filename: asset.originalFilename,
        byteSize: found.bytes.byteLength,
        status: 'duplicate',
        detail: `Matched existing asset ${existing.originalFilename} (${existing.folderPath})`,
        sha256: asset.sha256,
        mappedFolder: existing.folderPath,
        sourceArchiveName: archiveName,
      });
      continue;
    }

    await putBlob(asset.sha256, found.bytes, asset.mimeType);
    const restored: AssetRecord = {
      ...asset,
      byteSize: found.bytes.byteLength,
      sourceType: 'project_restore',
    };
    await putAsset(restored);
    ctx.assetByHash.set(restored.sha256, restored);
    ctx.importedAssets += 1;
    ctx.entries.push({
      id: makeId('log'),
      path: restored.originalPath,
      filename: restored.originalFilename,
      byteSize: restored.byteSize,
      status: 'imported',
      detail: `Restored to ${restored.folderPath}`,
      sha256: restored.sha256,
      mappedFolder: restored.folderPath,
      sourceArchiveName: archiveName,
    });
  }

  // Restore checklist placeholders (kept separate from imported assets)
  if (manifest.checklistItems && manifest.checklistItems.length > 0) {
    await putChecklistItems(manifest.checklistItems);
  }

  return true;
}

async function processZipArchiveBytes(
  archiveFilename: string,
  relativePath: string,
  archiveBytes: Uint8Array,
  parentArchiveId: string | null,
  nestingDepth: number,
  ctx: MutableImportContext
): Promise<SourceArchiveRecord> {
  const archiveId = makeId('arch');
  const importedAt = new Date().toISOString();
  const archiveSha256 = await computeSha256(archiveBytes);

  // Preserve original ZIP bytes verbatim in IndexedDB
  await putBlob(archiveSha256, archiveBytes, 'application/zip');

  const alreadyImportedArchive = ctx.archiveByHash.get(archiveSha256);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(archiveBytes);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to parse ZIP archive';
    ctx.errorCount += 1;
    ctx.entries.push({
      id: makeId('log'),
      path: relativePath,
      filename: archiveFilename,
      byteSize: archiveBytes.byteLength,
      status: 'error',
      detail: `Invalid ZIP archive: ${message}`,
      sha256: archiveSha256,
      sourceArchiveName: archiveFilename,
    });

    const failedArchive: SourceArchiveRecord = {
      id: archiveId,
      originalFilename: archiveFilename,
      relativePath,
      sha256: archiveSha256,
      byteSize: archiveBytes.byteLength,
      importedAt,
      importSessionId: ctx.sessionId,
      isNested: nestingDepth > 0,
      parentArchiveId,
      nestingDepth,
      extractedFileCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errorCount: 1,
      nestedArchiveCount: 0,
      status: 'error',
      statusMessage: message,
      inventory: [],
      folderPath: '00_Source_Archives',
    };
    await putSourceArchive(failedArchive);
    ctx.archivesRecorded += 1;
    return failedArchive;
  }

  // Check for Moonlit Trail backup manifest on root archive
  if (nestingDepth === 0) {
    const restored = await tryRestoreProjectBackup(
      zip,
      archiveFilename,
      archiveSha256,
      archiveBytes,
      ctx
    );
    if (restored) {
      const restoreArchive: SourceArchiveRecord = {
        id: archiveId,
        originalFilename: archiveFilename,
        relativePath,
        sha256: archiveSha256,
        byteSize: archiveBytes.byteLength,
        importedAt,
        importSessionId: ctx.sessionId,
        isNested: false,
        parentArchiveId: null,
        nestingDepth: 0,
        extractedFileCount: ctx.importedAssets,
        duplicateCount: ctx.duplicateCount,
        rejectedCount: ctx.rejectedCount,
        errorCount: ctx.errorCount,
        nestedArchiveCount: 0,
        status: 'imported',
        statusMessage: 'Restored Moonlit Trail project backup',
        inventory: [],
        folderPath: '00_Source_Archives',
      };
      return restoreArchive;
    }
  }

  // Inspect raw ZIP Central Directory verbatim BEFORE JSZip can normalize `..` or leading `/`
  const rawCentralEntries = readRawZipCentralDirectory(archiveBytes);
  const safeNormalizedKeys = new Set<string>();
  const unsafeNormalizedKeys = new Set<string>();
  const rawSizeByNormalizedKey = new Map<
    string,
    { compressedBytes: number; uncompressedBytes: number }
  >();

  const inventory: ZipInventoryEntry[] = [];
  let extractedFileCount = 0;
  let duplicateCount = 0;
  let rejectedCount = 0;
  let errorCount = 0;
  let nestedArchiveCount = 0;

  for (const rawEntry of rawCentralEntries) {
    const rawCheck = sanitizeRelativePath(rawEntry.rawPath);
    const jsZipKey = simulateJsZipNormalizedPath(rawEntry.rawPath);
    if (!rawCheck.ok) {
      unsafeNormalizedKeys.add(jsZipKey);
      if (!rawEntry.isDir) {
        rejectedCount += 1;
        ctx.rejectedCount += 1;
        ctx.totalProcessed += 1;
        const reason = rawCheck.reason ?? 'Unsafe archive path rejected (zip-slip protection)';
        inventory.push({
          rawPath: rawEntry.rawPath,
          safePath: null,
          isDir: false,
          uncompressedBytes: rawEntry.uncompressedBytes,
          compressedBytes: rawEntry.compressedBytes,
          status: 'rejected_traversal',
          reason,
        });
        ctx.entries.push({
          id: makeId('log'),
          path: rawEntry.rawPath,
          filename: rawEntry.rawPath,
          byteSize: rawEntry.uncompressedBytes,
          status: 'rejected_traversal',
          detail: reason,
          sourceArchiveName: archiveFilename,
        });
        emitProgress(ctx, `Blocked unsafe path in ${archiveFilename}`, rawEntry.rawPath);
      }
    } else {
      safeNormalizedKeys.add(jsZipKey);
      rawSizeByNormalizedKey.set(jsZipKey, {
        compressedBytes: rawEntry.compressedBytes,
        uncompressedBytes: rawEntry.uncompressedBytes,
      });
    }
  }

  const allEntries = Object.values(zip.files);
  ctx.totalPlanned += allEntries.filter((e) => !e.dir).length;

  for (const entry of allEntries) {
    const rawPath = entry.name;
    // Skip any JSZip entry that originated exclusively from an unsafe raw central directory path
    if (unsafeNormalizedKeys.has(rawPath) && !safeNormalizedKeys.has(rawPath)) {
      continue;
    }
    // Also skip JSZip synthetic root `/` created when a traversal entry resolved to root
    if (rawPath === '/' || rawPath === '') {
      continue;
    }

    const rawSizes = rawSizeByNormalizedKey.get(rawPath);
    const fallbackSizes = getZipInternalSizes(entry);
    const compressedBytes = rawSizes?.compressedBytes ?? fallbackSizes.compressedBytes;
    const uncompressedBytes = rawSizes?.uncompressedBytes ?? fallbackSizes.uncompressedBytes;

    // 1. Strict zip-slip / traversal validation BEFORE reading bytes
    const pathCheck = sanitizeRelativePath(rawPath);
    if (!pathCheck.ok) {
      rejectedCount += 1;
      ctx.rejectedCount += 1;
      ctx.totalProcessed += 1;
      const reason = pathCheck.reason ?? 'Unsafe archive path rejected';
      inventory.push({
        rawPath,
        safePath: null,
        isDir: entry.dir,
        uncompressedBytes,
        compressedBytes,
        status: 'rejected_traversal',
        reason,
      });
      ctx.entries.push({
        id: makeId('log'),
        path: rawPath,
        filename: rawPath,
        byteSize: uncompressedBytes,
        status: 'rejected_traversal',
        detail: reason,
        sourceArchiveName: archiveFilename,
      });
      emitProgress(ctx, `Inspecting ${archiveFilename}`, rawPath);
      continue;
    }

    // 2. Skip pure directory entries without counting them as assets
    if (entry.dir) {
      inventory.push({
        rawPath,
        safePath: pathCheck.safePath,
        isDir: true,
        uncompressedBytes: 0,
        compressedBytes: 0,
        status: 'skipped_directory',
      });
      continue;
    }

    emitProgress(
      ctx,
      nestingDepth > 0 ? `Unpacking nested archive ${archiveFilename}` : `Unpacking ${archiveFilename}`,
      pathCheck.safePath
    );

    let entryBytes: Uint8Array;
    try {
      entryBytes = await entry.async('uint8array');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to decompress entry';
      errorCount += 1;
      ctx.errorCount += 1;
      ctx.totalProcessed += 1;
      inventory.push({
        rawPath,
        safePath: pathCheck.safePath,
        isDir: false,
        uncompressedBytes,
        compressedBytes,
        status: 'error',
        reason: msg,
      });
      ctx.entries.push({
        id: makeId('log'),
        path: pathCheck.safePath,
        filename: pathCheck.filename,
        byteSize: uncompressedBytes,
        status: 'error',
        detail: msg,
        sourceArchiveName: archiveFilename,
      });
      continue;
    }

    ctx.totalExtractedBytes += entryBytes.byteLength;
    if (ctx.totalExtractedBytes > MAX_TOTAL_EXTRACTED_BYTES) {
      errorCount += 1;
      ctx.errorCount += 1;
      ctx.totalProcessed += 1;
      const reason = `Exceeded maximum extracted volume safety cap (${formatBytes(MAX_TOTAL_EXTRACTED_BYTES)})`;
      inventory.push({
        rawPath,
        safePath: pathCheck.safePath,
        isDir: false,
        uncompressedBytes: entryBytes.byteLength,
        compressedBytes,
        status: 'error',
        reason,
      });
      ctx.entries.push({
        id: makeId('log'),
        path: pathCheck.safePath,
        filename: pathCheck.filename,
        byteSize: entryBytes.byteLength,
        status: 'error',
        detail: reason,
        sourceArchiveName: archiveFilename,
      });
      continue;
    }

    const entrySha256 = await computeSha256(entryBytes);

    // 3. Handle nested ZIP archives
    if (isZipFilename(pathCheck.filename)) {
      nestedArchiveCount += 1;
      const canExpand =
        entryBytes.byteLength <= MAX_NESTED_ZIP_BYTES && nestingDepth < MAX_NESTED_ZIP_DEPTH;

      if (canExpand) {
        inventory.push({
          rawPath,
          safePath: pathCheck.safePath,
          isDir: false,
          uncompressedBytes: entryBytes.byteLength,
          compressedBytes,
          status: 'nested_archive',
          sha256: entrySha256,
          mappedFolder: '00_Source_Archives',
          reason: 'Ingested as browsable nested source archive',
        });
        ctx.entries.push({
          id: makeId('log'),
          path: pathCheck.safePath,
          filename: pathCheck.filename,
          byteSize: entryBytes.byteLength,
          status: 'nested_archive',
          detail: `Ingesting nested ZIP archive (${formatBytes(entryBytes.byteLength)})`,
          sha256: entrySha256,
          mappedFolder: '00_Source_Archives',
          sourceArchiveName: archiveFilename,
        });
        ctx.totalProcessed += 1;

        await processZipArchiveBytes(
          pathCheck.filename,
          pathCheck.safePath,
          entryBytes,
          archiveId,
          nestingDepth + 1,
          ctx
        );
      } else {
        // Keep original nested ZIP bytes safely without expanding
        await putBlob(entrySha256, entryBytes, 'application/zip');
        const reason =
          entryBytes.byteLength > MAX_NESTED_ZIP_BYTES
            ? `Stored unexpanded: exceeds ${formatBytes(MAX_NESTED_ZIP_BYTES)} nested archive threshold`
            : `Stored unexpanded: exceeds max nesting depth (${MAX_NESTED_ZIP_DEPTH})`;

        const storedNested: SourceArchiveRecord = {
          id: makeId('arch'),
          originalFilename: pathCheck.filename,
          relativePath: pathCheck.safePath,
          sha256: entrySha256,
          byteSize: entryBytes.byteLength,
          importedAt: new Date().toISOString(),
          importSessionId: ctx.sessionId,
          isNested: true,
          parentArchiveId: archiveId,
          nestingDepth: nestingDepth + 1,
          extractedFileCount: 0,
          duplicateCount: 0,
          rejectedCount: 0,
          errorCount: 0,
          nestedArchiveCount: 0,
          status: 'nested_not_expanded',
          statusMessage: reason,
          inventory: [],
          folderPath: '00_Source_Archives',
        };
        await putSourceArchive(storedNested);
        ctx.archiveByHash.set(entrySha256, storedNested);
        ctx.archivesRecorded += 1;
        ctx.totalProcessed += 1;

        inventory.push({
          rawPath,
          safePath: pathCheck.safePath,
          isDir: false,
          uncompressedBytes: entryBytes.byteLength,
          compressedBytes,
          status: 'nested_skipped_size',
          sha256: entrySha256,
          mappedFolder: '00_Source_Archives',
          reason,
        });
        ctx.entries.push({
          id: makeId('log'),
          path: pathCheck.safePath,
          filename: pathCheck.filename,
          byteSize: entryBytes.byteLength,
          status: 'nested_archive',
          detail: reason,
          sha256: entrySha256,
          mappedFolder: '00_Source_Archives',
          sourceArchiveName: archiveFilename,
        });
      }
      continue;
    }

    // 4. SHA-256 deduplication for regular asset files
    const existingAsset = ctx.assetByHash.get(entrySha256);
    if (existingAsset) {
      duplicateCount += 1;
      ctx.duplicateCount += 1;
      ctx.totalProcessed += 1;

      const dup: DuplicateRecord = {
        id: makeId('dup'),
        sha256: entrySha256,
        duplicateFilename: pathCheck.filename,
        duplicatePath: pathCheck.safePath,
        byteSize: entryBytes.byteLength,
        sourceArchiveId: archiveId,
        sourceArchiveName: archiveFilename,
        existingAssetId: existingAsset.id,
        existingFilename: existingAsset.originalFilename,
        existingFolderPath: existingAsset.folderPath,
        detectedAt: new Date().toISOString(),
        importSessionId: ctx.sessionId,
      };
      await putDuplicate(dup);

      inventory.push({
        rawPath,
        safePath: pathCheck.safePath,
        isDir: false,
        uncompressedBytes: entryBytes.byteLength,
        compressedBytes,
        status: 'duplicate',
        sha256: entrySha256,
        mappedFolder: existingAsset.folderPath,
        reason: `SHA-256 matches ${existingAsset.originalFilename}`,
      });
      ctx.entries.push({
        id: makeId('log'),
        path: pathCheck.safePath,
        filename: pathCheck.filename,
        byteSize: entryBytes.byteLength,
        status: 'duplicate',
        detail: `Duplicate of ${existingAsset.originalFilename} (${existingAsset.folderPath})`,
        sha256: entrySha256,
        mappedFolder: existingAsset.folderPath,
        sourceArchiveName: archiveFilename,
      });
      continue;
    }

    // 5. Persist original bytes verbatim & classify conservatively
    const { mimeType, kind } = detectMimeAndKind(pathCheck.filename);
    const classification = classifyAssetPath(pathCheck.safePath);

    await putBlob(entrySha256, entryBytes, mimeType);

    const assetRecord: AssetRecord = {
      id: makeId('ast'),
      originalFilename: pathCheck.filename,
      originalPath: pathCheck.safePath,
      folderPath: classification.folderPath,
      sha256: entrySha256,
      byteSize: entryBytes.byteLength,
      mimeType,
      kind,
      classificationStatus: classification.classificationStatus,
      sourceType: nestingDepth > 0 ? 'nested_zip' : 'zip',
      sourceArchiveId: archiveId,
      sourceArchiveName: archiveFilename,
      importedAt: new Date().toISOString(),
      importSessionId: ctx.sessionId,
      characterName: classification.characterName,
      characterStage: classification.characterStage,
    };

    await putAsset(assetRecord);
    ctx.assetByHash.set(entrySha256, assetRecord);
    extractedFileCount += 1;
    ctx.importedAssets += 1;
    ctx.totalProcessed += 1;

    inventory.push({
      rawPath,
      safePath: pathCheck.safePath,
      isDir: false,
      uncompressedBytes: entryBytes.byteLength,
      compressedBytes,
      status: 'extracted',
      sha256: entrySha256,
      mappedFolder: classification.folderPath,
    });

    ctx.entries.push({
      id: makeId('log'),
      path: pathCheck.safePath,
      filename: pathCheck.filename,
      byteSize: entryBytes.byteLength,
      status: 'imported',
      detail:
        classification.classificationStatus === 'classified'
          ? `Mapped to ${classification.folderPath}`
          : 'Preserved in Unclassified (unknown original)',
      sha256: entrySha256,
      mappedFolder: classification.folderPath,
      sourceArchiveName: archiveFilename,
    });
  }

  const archiveRecord: SourceArchiveRecord = {
    id: archiveId,
    originalFilename: archiveFilename,
    relativePath,
    sha256: archiveSha256,
    byteSize: archiveBytes.byteLength,
    importedAt,
    importSessionId: ctx.sessionId,
    isNested: nestingDepth > 0,
    parentArchiveId,
    nestingDepth,
    extractedFileCount,
    duplicateCount,
    rejectedCount,
    errorCount,
    nestedArchiveCount,
    status: alreadyImportedArchive
      ? 'duplicate'
      : nestingDepth > 0
        ? 'nested_ingested'
        : 'imported',
    statusMessage: alreadyImportedArchive
      ? `Archive binary matches previously imported ${alreadyImportedArchive.originalFilename}`
      : undefined,
    inventory,
    folderPath: '00_Source_Archives',
  };

  await putSourceArchive(archiveRecord);
  ctx.archiveByHash.set(archiveSha256, archiveRecord);
  ctx.archivesRecorded += 1;

  return archiveRecord;
}

export async function importZipBundle(
  input: File | { name: string; bytes: Uint8Array },
  onProgress?: (progress: ImportProgress) => void
): Promise<ImportRunResult> {
  const startedAt = new Date().toISOString();
  const sessionId = makeId('sess');
  const existingState = await loadProjectState();

  const ctx: MutableImportContext = {
    sessionId,
    startedAt,
    assetByHash: new Map(existingState.assets.map((a) => [a.sha256, a])),
    archiveByHash: new Map(existingState.sourceArchives.map((a) => [a.sha256, a])),
    entries: [],
    importedAssets: 0,
    archivesRecorded: 0,
    duplicateCount: 0,
    rejectedCount: 0,
    errorCount: 0,
    totalProcessed: 0,
    totalExtractedBytes: 0,
    totalPlanned: 1,
    onProgress,
  };

  const fileSize = isRawBytesInput(input) ? input.bytes.byteLength : input.size;
  if (fileSize > MAX_BUNDLE_ZIP_BYTES) {
    const detail = `Archive "${input.name}" is ${formatBytes(fileSize)}, exceeding the ${formatBytes(MAX_BUNDLE_ZIP_BYTES)} limit.`;
    ctx.errorCount = 1;
    ctx.totalProcessed = 1;
    ctx.entries.push({
      id: makeId('log'),
      path: input.name,
      filename: input.name,
      byteSize: fileSize,
      status: 'error',
      detail,
      sourceArchiveName: input.name,
    });

    const session: ImportSessionRecord = {
      id: sessionId,
      startedAt,
      completedAt: new Date().toISOString(),
      sourceKind: 'bundle_zip',
      sourceLabel: input.name,
      totalProcessed: 1,
      importedAssets: 0,
      archivesRecorded: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errorCount: 1,
      checklistRowsAdded: 0,
      entries: ctx.entries,
    };
    await putImportSession(session);
    emitProgress(ctx, 'Import rejected', input.name);
    return { session, state: await loadProjectState() };
  }

  emitProgress(ctx, 'Reading ZIP bundle bytes', input.name);
  const { name, bytes } = await readFileAsBytes(input);

  const rootArchive = await processZipArchiveBytes(name, name, bytes, null, 0, ctx);

  const session: ImportSessionRecord = {
    id: sessionId,
    startedAt,
    completedAt: new Date().toISOString(),
    sourceKind:
      rootArchive.statusMessage === 'Restored Moonlit Trail project backup'
        ? 'project_restore'
        : 'bundle_zip',
    sourceLabel: name,
    totalProcessed: ctx.totalProcessed,
    importedAssets: ctx.importedAssets,
    archivesRecorded: ctx.archivesRecorded,
    duplicateCount: ctx.duplicateCount,
    rejectedCount: ctx.rejectedCount,
    errorCount: ctx.errorCount,
    checklistRowsAdded: 0,
    entries: ctx.entries,
  };

  await putImportSession(session);
  emitProgress(ctx, 'Import complete', name);
  const state = await loadProjectState();
  return { session, state };
}

export async function importLooseFiles(
  inputs: Array<File | RawInputFile>,
  sourceKind: 'folder' | 'files',
  onProgress?: (progress: ImportProgress) => void
): Promise<ImportRunResult> {
  const startedAt = new Date().toISOString();
  const sessionId = makeId('sess');
  const existingState = await loadProjectState();

  const ctx: MutableImportContext = {
    sessionId,
    startedAt,
    assetByHash: new Map(existingState.assets.map((a) => [a.sha256, a])),
    archiveByHash: new Map(existingState.sourceArchives.map((a) => [a.sha256, a])),
    entries: [],
    importedAssets: 0,
    archivesRecorded: 0,
    duplicateCount: 0,
    rejectedCount: 0,
    errorCount: 0,
    totalProcessed: 0,
    totalExtractedBytes: 0,
    totalPlanned: inputs.length,
    onProgress,
  };

  for (const item of inputs) {
    let name: string;
    let rawRelPath: string;
    let bytes: Uint8Array;
    let providedMime: string | undefined;

    if (isRawBytesInput(item)) {
      name = item.name;
      rawRelPath = (item as RawInputFile).relativePath || item.name;
      bytes = item.bytes;
      providedMime = (item as RawInputFile).mimeType;
    } else {
      name = item.name;
      const webkitPath = (item as File & { webkitRelativePath?: string }).webkitRelativePath;
      rawRelPath = webkitPath && webkitPath.length > 0 ? webkitPath : item.name;
      providedMime = item.type || undefined;
      emitProgress(ctx, 'Reading local file', rawRelPath);
      const buf = await item.arrayBuffer();
      bytes = new Uint8Array(buf);
    }

    const pathCheck = sanitizeRelativePath(rawRelPath);
    if (!pathCheck.ok) {
      ctx.rejectedCount += 1;
      ctx.totalProcessed += 1;
      ctx.entries.push({
        id: makeId('log'),
        path: rawRelPath,
        filename: name,
        byteSize: bytes.byteLength,
        status: 'rejected_traversal',
        detail: pathCheck.reason ?? 'Unsafe path rejected',
      });
      continue;
    }

    if (isZipFilename(pathCheck.filename)) {
      if (bytes.byteLength > MAX_BUNDLE_ZIP_BYTES) {
        ctx.errorCount += 1;
        ctx.totalProcessed += 1;
        ctx.entries.push({
          id: makeId('log'),
          path: pathCheck.safePath,
          filename: pathCheck.filename,
          byteSize: bytes.byteLength,
          status: 'error',
          detail: `ZIP exceeds ${formatBytes(MAX_BUNDLE_ZIP_BYTES)} limit`,
        });
        continue;
      }
      await processZipArchiveBytes(pathCheck.filename, pathCheck.safePath, bytes, null, 0, ctx);
      continue;
    }

    const sha256 = await computeSha256(bytes);
    const existing = ctx.assetByHash.get(sha256);
    if (existing) {
      ctx.duplicateCount += 1;
      ctx.totalProcessed += 1;
      const dup: DuplicateRecord = {
        id: makeId('dup'),
        sha256,
        duplicateFilename: pathCheck.filename,
        duplicatePath: pathCheck.safePath,
        byteSize: bytes.byteLength,
        sourceArchiveId: null,
        sourceArchiveName: null,
        existingAssetId: existing.id,
        existingFilename: existing.originalFilename,
        existingFolderPath: existing.folderPath,
        detectedAt: new Date().toISOString(),
        importSessionId: sessionId,
      };
      await putDuplicate(dup);
      ctx.entries.push({
        id: makeId('log'),
        path: pathCheck.safePath,
        filename: pathCheck.filename,
        byteSize: bytes.byteLength,
        status: 'duplicate',
        detail: `Duplicate of ${existing.originalFilename} (${existing.folderPath})`,
        sha256,
        mappedFolder: existing.folderPath,
      });
      emitProgress(ctx, 'Checking SHA-256 deduplication', pathCheck.safePath);
      continue;
    }

    const { mimeType, kind } = detectMimeAndKind(pathCheck.filename, providedMime);
    const classification = classifyAssetPath(pathCheck.safePath);

    await putBlob(sha256, bytes, mimeType);
    const record: AssetRecord = {
      id: makeId('ast'),
      originalFilename: pathCheck.filename,
      originalPath: pathCheck.safePath,
      folderPath: classification.folderPath,
      sha256,
      byteSize: bytes.byteLength,
      mimeType,
      kind,
      classificationStatus: classification.classificationStatus,
      sourceType: sourceKind === 'folder' ? 'folder' : 'file',
      sourceArchiveId: null,
      sourceArchiveName: null,
      importedAt: new Date().toISOString(),
      importSessionId: sessionId,
      characterName: classification.characterName,
      characterStage: classification.characterStage,
    };
    await putAsset(record);
    ctx.assetByHash.set(sha256, record);
    ctx.importedAssets += 1;
    ctx.totalProcessed += 1;

    ctx.entries.push({
      id: makeId('log'),
      path: pathCheck.safePath,
      filename: pathCheck.filename,
      byteSize: bytes.byteLength,
      status: 'imported',
      detail:
        classification.classificationStatus === 'classified'
          ? `Mapped to ${classification.folderPath}`
          : 'Preserved in Unclassified (unknown original)',
      sha256,
      mappedFolder: classification.folderPath,
    });
    emitProgress(ctx, 'Importing local files', pathCheck.safePath);
  }

  const label =
    sourceKind === 'folder'
      ? `Folder (${inputs.length} file${inputs.length === 1 ? '' : 's'})`
      : inputs.length === 1
        ? inputs[0].name
        : `${inputs.length} individual files`;

  const session: ImportSessionRecord = {
    id: sessionId,
    startedAt,
    completedAt: new Date().toISOString(),
    sourceKind,
    sourceLabel: label,
    totalProcessed: ctx.totalProcessed,
    importedAssets: ctx.importedAssets,
    archivesRecorded: ctx.archivesRecorded,
    duplicateCount: ctx.duplicateCount,
    rejectedCount: ctx.rejectedCount,
    errorCount: ctx.errorCount,
    checklistRowsAdded: 0,
    entries: ctx.entries,
  };

  await putImportSession(session);
  emitProgress(ctx, 'Import complete', label);
  return { session, state: await loadProjectState() };
}

export async function importChecklistCsv(
  input: File | { name: string; text: string },
  onProgress?: (progress: ImportProgress) => void
): Promise<ImportRunResult> {
  const startedAt = new Date().toISOString();
  const sessionId = makeId('sess');

  const name = input.name;
  const text = 'text' in input && typeof input.text === 'string' ? input.text : await (input as File).text();
  const byteSize = new TextEncoder().encode(text).byteLength;

  const items = parseChecklistCsv(text, name, startedAt);
  const entries: ImportFileLogEntry[] = [];

  if (items.length === 0) {
    entries.push({
      id: makeId('log'),
      path: name,
      filename: name,
      byteSize,
      status: 'error',
      detail: 'Checklist CSV contained no data rows.',
    });
  } else {
    await putChecklistItems(items);
    entries.push({
      id: makeId('log'),
      path: name,
      filename: name,
      byteSize,
      status: 'checklist_loaded',
      detail: `Loaded ${items.length} checklist placeholder${items.length === 1 ? '' : 's'} (not counted as imported assets)`,
    });
  }

  onProgress?.({
    active: true,
    phase: 'Checklist parsed',
    currentFile: name,
    processedCount: 1,
    totalCount: 1,
    percent: 100,
    liveLog: entries,
  });

  const session: ImportSessionRecord = {
    id: sessionId,
    startedAt,
    completedAt: new Date().toISOString(),
    sourceKind: 'checklist_csv',
    sourceLabel: name,
    totalProcessed: 1,
    importedAssets: 0,
    archivesRecorded: 0,
    duplicateCount: 0,
    rejectedCount: 0,
    errorCount: items.length === 0 ? 1 : 0,
    checklistRowsAdded: items.length,
    entries,
  };

  await putImportSession(session);
  return { session, state: await loadProjectState() };
}
