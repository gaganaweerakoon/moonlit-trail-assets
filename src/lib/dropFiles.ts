import type { RawInputFile } from './importer';

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

async function readEntryRecursively(
  entry: FileSystemEntryLike,
  parentPrefix: string
): Promise<RawInputFile[]> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    const buffer = await file.arrayBuffer();
    const rel = parentPrefix ? `${parentPrefix}/${file.name}` : file.name;
    return [
      {
        name: file.name,
        relativePath: rel,
        bytes: new Uint8Array(buffer),
        mimeType: file.type || undefined,
      },
    ];
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const allChildren: FileSystemEntryLike[] = [];

    while (true) {
      const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) break;
      allChildren.push(...batch);
    }

    const nextPrefix = parentPrefix ? `${parentPrefix}/${entry.name}` : entry.name;
    const nested: RawInputFile[] = [];
    for (const child of allChildren) {
      const childFiles = await readEntryRecursively(child, nextPrefix);
      nested.push(...childFiles);
    }
    return nested;
  }

  return [];
}

export async function collectDroppedInputs(dataTransfer: DataTransfer): Promise<{
  rawFiles: RawInputFile[];
  hasDirectory: boolean;
}> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntryLike[] = [];
  let hasDirectory = false;

  for (const item of items) {
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    if (typeof withEntry.webkitGetAsEntry === 'function') {
      const entry = withEntry.webkitGetAsEntry();
      if (entry) {
        if (entry.isDirectory) hasDirectory = true;
        entries.push(entry);
      }
    }
  }

  if (entries.length > 0) {
    const collected: RawInputFile[] = [];
    for (const entry of entries) {
      const files = await readEntryRecursively(entry, '');
      collected.push(...files);
    }
    return { rawFiles: collected, hasDirectory };
  }

  const fallbackFiles = Array.from(dataTransfer.files ?? []);
  const rawFiles: RawInputFile[] = [];
  for (const file of fallbackFiles) {
    const buf = await file.arrayBuffer();
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    rawFiles.push({
      name: file.name,
      relativePath: webkitRel || file.name,
      bytes: new Uint8Array(buf),
      mimeType: file.type || undefined,
    });
  }
  return { rawFiles, hasDirectory: false };
}
