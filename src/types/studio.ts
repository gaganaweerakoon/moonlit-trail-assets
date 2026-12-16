export type AssetFileKind = 'image' | 'audio' | 'csv' | 'text' | 'zip' | 'binary';

export type ClassificationStatus = 'classified' | 'unclassified';

export type CharacterStage = 'Approved' | 'Prototype' | 'Pending_QA';

export type ZipEntryStatus =
  | 'extracted'
  | 'duplicate'
  | 'rejected_traversal'
  | 'nested_archive'
  | 'nested_skipped_size'
  | 'skipped_directory'
  | 'error';

export interface ZipInventoryEntry {
  rawPath: string;
  safePath: string | null;
  isDir: boolean;
  uncompressedBytes: number;
  compressedBytes: number;
  status: ZipEntryStatus;
  reason?: string;
  sha256?: string;
  mappedFolder?: string;
}

export interface SourceArchiveRecord {
  id: string;
  originalFilename: string;
  relativePath: string;
  sha256: string;
  byteSize: number;
  importedAt: string;
  importSessionId: string;
  isNested: boolean;
  parentArchiveId: string | null;
  nestingDepth: number;
  extractedFileCount: number;
  duplicateCount: number;
  rejectedCount: number;
  errorCount: number;
  nestedArchiveCount: number;
  status: 'imported' | 'nested_ingested' | 'nested_not_expanded' | 'duplicate' | 'error';
  statusMessage?: string;
  inventory: ZipInventoryEntry[];
  folderPath: '00_Source_Archives';
}

export interface AssetRecord {
  id: string;
  originalFilename: string;
  originalPath: string;
  folderPath: string;
  sha256: string;
  byteSize: number;
  mimeType: string;
  kind: AssetFileKind;
  classificationStatus: ClassificationStatus;
  sourceType: 'zip' | 'nested_zip' | 'folder' | 'file' | 'project_restore';
  sourceArchiveId: string | null;
  sourceArchiveName: string | null;
  importedAt: string;
  importSessionId: string;
  characterName?: string;
  characterStage?: CharacterStage;
}

export interface DuplicateRecord {
  id: string;
  sha256: string;
  duplicateFilename: string;
  duplicatePath: string;
  byteSize: number;
  sourceArchiveId: string | null;
  sourceArchiveName: string | null;
  existingAssetId: string;
  existingFilename: string;
  existingFolderPath: string;
  detectedAt: string;
  importSessionId: string;
}

export type ImportLogStatus =
  | 'imported'
  | 'duplicate'
  | 'rejected_traversal'
  | 'nested_archive'
  | 'checklist_loaded'
  | 'error'
  | 'skipped';

export interface ImportFileLogEntry {
  id: string;
  path: string;
  filename: string;
  byteSize: number;
  status: ImportLogStatus;
  detail: string;
  sha256?: string;
  mappedFolder?: string;
  sourceArchiveName?: string;
}

export interface ImportSessionRecord {
  id: string;
  startedAt: string;
  completedAt: string;
  sourceKind: 'bundle_zip' | 'folder' | 'files' | 'checklist_csv' | 'project_restore';
  sourceLabel: string;
  totalProcessed: number;
  importedAssets: number;
  archivesRecorded: number;
  duplicateCount: number;
  rejectedCount: number;
  errorCount: number;
  checklistRowsAdded: number;
  entries: ImportFileLogEntry[];
}

export interface ChecklistItemRecord {
  id: string;
  sourceCsvFilename: string;
  rowIndex: number;
  assetIdOrName: string;
  expectedPath: string;
  targetFolder: string;
  category: string;
  notes: string;
  rawRow: Record<string, string>;
  importedAt: string;
}

export interface ProjectState {
  assets: AssetRecord[];
  sourceArchives: SourceArchiveRecord[];
  duplicates: DuplicateRecord[];
  checklistItems: ChecklistItemRecord[];
  importSessions: ImportSessionRecord[];
}

export interface ImportProgress {
  active: boolean;
  phase: string;
  currentFile: string;
  processedCount: number;
  totalCount: number;
  percent: number;
  liveLog: ImportFileLogEntry[];
}

export interface ZipImportReceipt {
  id: string;
  filename: string;
  byteSize: number;
  status: 'imported' | 'restored' | 'error';
  importedAssets: number;
  archivesRecorded: number;
  duplicateCount: number;
  rejectedCount: number;
  errorCount: number;
  completedAt: string;
  summary: string;
}

export interface StoredBlobRecord {
  sha256: string;
  bytes: Uint8Array;
  mimeType: string;
  byteSize: number;
}

export interface StudioExportManifest {
  format: 'moonlit-trail-asset-studio';
  version: 1;
  exportedAt: string;
  counts: {
    assets: number;
    sourceArchives: number;
    duplicates: number;
    checklistItems: number;
  };
  assets: AssetRecord[];
  sourceArchives: SourceArchiveRecord[];
  duplicates: DuplicateRecord[];
  checklistItems: ChecklistItemRecord[];
  importSessions: ImportSessionRecord[];
}
