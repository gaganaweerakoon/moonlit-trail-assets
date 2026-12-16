export interface RawCentralDirEntry {
  rawPath: string;
  compressedBytes: number;
  uncompressedBytes: number;
  isDir: boolean;
}

/**
 * Replicates JSZip's internal path normalization so we can correlate raw central
 * directory entries (which preserve `..` and leading `/`) with JSZip's `zip.files` keys.
 */
export function simulateJsZipNormalizedPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  const trailingSlash = normalized.endsWith('/') ? '/' : '';
  return stack.join('/') + (stack.length > 0 ? trailingSlash : '');
}

/**
 * Parses the raw ZIP Central Directory directly from archive bytes so zip-slip
 * paths (`../`, leading `/`, Windows drive letters, null bytes) are detected
 * verbatim before JSZip can normalize or strip them.
 */
export function readRawZipCentralDirectory(bytes: Uint8Array): RawCentralDirEntry[] {
  if (bytes.byteLength < 22) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (cdOffset >= bytes.byteLength || cdOffset + cdSize > bytes.byteLength) {
    return [];
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: RawCentralDirEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.byteLength; i += 1) {
    const sig = view.getUint32(cursor, true);
    if (sig !== 0x02014b50) break;

    const compressedBytes = view.getUint32(cursor + 20, true);
    const uncompressedBytes = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) break;

    const rawPath = decoder.decode(bytes.subarray(nameStart, nameEnd));
    entries.push({
      rawPath,
      compressedBytes,
      uncompressedBytes,
      isDir: rawPath.endsWith('/') || rawPath.endsWith('\\'),
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}
