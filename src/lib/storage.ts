import type {
  AssetRecord,
  CharacterStage,
  ChecklistItemRecord,
  ClassificationStatus,
  DuplicateRecord,
  ImportSessionRecord,
  ProjectState,
  SourceArchiveRecord,
  StoredBlobRecord,
} from '../types/studio';

const DB_NAME = 'moonlit-trail-asset-studio-v1';
const DB_VERSION = 1;

const STORES = {
  blobs: 'blobs',
  assets: 'assets',
  sourceArchives: 'sourceArchives',
  duplicates: 'duplicates',
  checklistItems: 'checklistItems',
  importSessions: 'importSessions',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openStudioDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.blobs)) {
        db.createObjectStore(STORES.blobs, { keyPath: 'sha256' });
      }
      if (!db.objectStoreNames.contains(STORES.assets)) {
        db.createObjectStore(STORES.assets, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.sourceArchives)) {
        db.createObjectStore(STORES.sourceArchives, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.duplicates)) {
        db.createObjectStore(STORES.duplicates, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.checklistItems)) {
        db.createObjectStore(STORES.checklistItems, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.importSessions)) {
        db.createObjectStore(STORES.importSessions, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB database.'));
    };
  });

  return dbPromise;
}

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function closeStudioDb(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise;
  db.close();
  dbPromise = null;
}

export async function loadProjectState(): Promise<ProjectState> {
  const db = await openStudioDb();
  const tx = db.transaction(
    [
      STORES.assets,
      STORES.sourceArchives,
      STORES.duplicates,
      STORES.checklistItems,
      STORES.importSessions,
    ],
    'readonly'
  );

  const [assets, sourceArchives, duplicates, checklistItems, importSessions] = await Promise.all([
    promisifyRequest<AssetRecord[]>(tx.objectStore(STORES.assets).getAll()),
    promisifyRequest<SourceArchiveRecord[]>(tx.objectStore(STORES.sourceArchives).getAll()),
    promisifyRequest<DuplicateRecord[]>(tx.objectStore(STORES.duplicates).getAll()),
    promisifyRequest<ChecklistItemRecord[]>(tx.objectStore(STORES.checklistItems).getAll()),
    promisifyRequest<ImportSessionRecord[]>(tx.objectStore(STORES.importSessions).getAll()),
  ]);

  assets.sort((a, b) => a.originalPath.localeCompare(b.originalPath));
  sourceArchives.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  duplicates.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  importSessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return { assets, sourceArchives, duplicates, checklistItems, importSessions };
}

export async function putBlob(
  sha256: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.blobs, 'readwrite');
  const store = tx.objectStore(STORES.blobs);
  const existing = await promisifyRequest<StoredBlobRecord | undefined>(store.get(sha256));
  if (!existing) {
    // Store an owned copy of the raw bytes so originals are preserved unchanged
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const record: StoredBlobRecord = {
      sha256,
      bytes: copy,
      mimeType,
      byteSize: copy.byteLength,
    };
    store.put(record);
  }
  await waitForTransaction(tx);
}

export async function getBlob(sha256: string): Promise<StoredBlobRecord | null> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.blobs, 'readonly');
  const record = await promisifyRequest<StoredBlobRecord | undefined>(
    tx.objectStore(STORES.blobs).get(sha256)
  );
  if (!record) return null;
  const bytes =
    record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes as ArrayBuffer);
  return {
    sha256: record.sha256,
    bytes,
    mimeType: record.mimeType,
    byteSize: record.byteSize,
  };
}

export async function putAsset(record: AssetRecord): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.assets, 'readwrite');
  tx.objectStore(STORES.assets).put(record);
  await waitForTransaction(tx);
}

export async function updateAssetFolder(
  assetId: string,
  folderPath: string,
  classificationStatus: ClassificationStatus,
  characterName?: string,
  characterStage?: CharacterStage
): Promise<AssetRecord | null> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.assets, 'readwrite');
  const store = tx.objectStore(STORES.assets);
  const existing = await promisifyRequest<AssetRecord | undefined>(store.get(assetId));
  if (!existing) return null;
  const updated: AssetRecord = {
    ...existing,
    folderPath,
    classificationStatus,
    characterName,
    characterStage,
  };
  store.put(updated);
  await waitForTransaction(tx);
  return updated;
}

export async function putSourceArchive(record: SourceArchiveRecord): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.sourceArchives, 'readwrite');
  tx.objectStore(STORES.sourceArchives).put(record);
  await waitForTransaction(tx);
}

export async function putDuplicate(record: DuplicateRecord): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.duplicates, 'readwrite');
  tx.objectStore(STORES.duplicates).put(record);
  await waitForTransaction(tx);
}

export async function putChecklistItems(items: ChecklistItemRecord[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openStudioDb();
  const tx = db.transaction(STORES.checklistItems, 'readwrite');
  const store = tx.objectStore(STORES.checklistItems);
  for (const item of items) {
    store.put(item);
  }
  await waitForTransaction(tx);
}

export async function putImportSession(session: ImportSessionRecord): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(STORES.importSessions, 'readwrite');
  tx.objectStore(STORES.importSessions).put(session);
  await waitForTransaction(tx);
}

export async function clearAllProjectData(): Promise<void> {
  const db = await openStudioDb();
  const tx = db.transaction(
    [
      STORES.blobs,
      STORES.assets,
      STORES.sourceArchives,
      STORES.duplicates,
      STORES.checklistItems,
      STORES.importSessions,
    ],
    'readwrite'
  );
  tx.objectStore(STORES.blobs).clear();
  tx.objectStore(STORES.assets).clear();
  tx.objectStore(STORES.sourceArchives).clear();
  tx.objectStore(STORES.duplicates).clear();
  tx.objectStore(STORES.checklistItems).clear();
  tx.objectStore(STORES.importSessions).clear();
  await waitForTransaction(tx);
}
