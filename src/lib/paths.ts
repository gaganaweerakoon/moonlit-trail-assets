import type { AssetFileKind, CharacterStage, ClassificationStatus } from '../types/studio';

export const CHARACTER_STAGES: CharacterStage[] = ['Approved', 'Prototype', 'Pending_QA'];

export const STATIC_CANONICAL_FOLDERS = [
  '00_Source_Archives',
  '02_Environments/Reusable_Kit',
  '02_Environments/Concept_Art',
  '02_Environments/Legacy_References',
  '02_Environments/Previews',
  '03_Props_and_VFX',
  '04_UI',
  '05_Audio/Music',
  '05_Audio/SFX',
  '06_QA_Manifests',
  '07_Season_Briefs',
  'Unclassified',
] as const;

export const RECLASSIFY_TARGET_FOLDERS = [
  'Unclassified',
  '02_Environments/Reusable_Kit',
  '02_Environments/Concept_Art',
  '02_Environments/Legacy_References',
  '02_Environments/Previews',
  '03_Props_and_VFX',
  '04_UI',
  '05_Audio/Music',
  '05_Audio/SFX',
  '06_QA_Manifests',
  '07_Season_Briefs',
] as const;

export interface SafePathResult {
  ok: boolean;
  safePath: string;
  filename: string;
  reason?: string;
}

/**
 * Validates and normalizes an archive or file relative path, rejecting zip-slip,
 * path traversal, absolute paths, Windows drive paths, and control characters.
 */
export function sanitizeRelativePath(rawPath: string): SafePathResult {
  if (!rawPath || typeof rawPath !== 'string') {
    return { ok: false, safePath: '', filename: '', reason: 'Empty path' };
  }

  // Reject null bytes or ASCII control characters
  for (let i = 0; i < rawPath.length; i += 1) {
    const code = rawPath.charCodeAt(i);
    if (code === 0 || (code < 32 && code !== 9)) {
      return {
        ok: false,
        safePath: '',
        filename: '',
        reason: 'Path contains invalid control or null characters',
      };
    }
  }

  // Reject leading slashes, UNC paths, or Windows drive letters
  if (rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    return {
      ok: false,
      safePath: '',
      filename: '',
      reason: 'Absolute path rejected (leading slash)',
    };
  }

  if (/^[a-zA-Z]:/.test(rawPath)) {
    return {
      ok: false,
      safePath: '',
      filename: '',
      reason: 'Absolute Windows drive path rejected',
    };
  }

  const normalized = rawPath.replace(/\\/g, '/');
  const rawSegments = normalized.split('/');
  const cleanSegments: string[] = [];

  for (const segment of rawSegments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..' || segment.includes('..')) {
      if (segment === '..') {
        return {
          ok: false,
          safePath: '',
          filename: '',
          reason: 'Path traversal segment ("..") rejected (zip-slip protection)',
        };
      }
    }
    if (segment.includes(':')) {
      return {
        ok: false,
        safePath: '',
        filename: '',
        reason: 'Drive or stream colon in path segment rejected',
      };
    }
    cleanSegments.push(segment);
  }

  if (cleanSegments.length === 0) {
    return { ok: false, safePath: '', filename: '', reason: 'Path resolves to empty' };
  }

  const safePath = cleanSegments.join('/');
  const filename = cleanSegments[cleanSegments.length - 1];

  return { ok: true, safePath, filename };
}

export interface ClassificationResult {
  folderPath: string;
  classificationStatus: ClassificationStatus;
  characterName?: string;
  characterStage?: CharacterStage;
}

function normalizeStage(segment: string): CharacterStage | null {
  const lower = segment.toLowerCase().replace(/[\s-]+/g, '_');
  if (lower === 'approved') return 'Approved';
  if (lower === 'prototype' || lower === 'prototypes') return 'Prototype';
  if (lower === 'pending_qa' || lower === 'pendingqa') return 'Pending_QA';
  return null;
}

function cleanCharacterName(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/\s+/g, '_');
}

/**
 * Conservatively maps a safe relative path to a canonical studio folder ONLY when
 * directory segments explicitly match the Moonlit Trail taxonomy. Unknown originals
 * strictly stay "Unclassified".
 */
export function classifyAssetPath(safePath: string): ClassificationResult {
  const segments = safePath.split('/');
  const dirSegments = segments.slice(0, -1);
  const lowerDirs = dirSegments.map((s) => s.toLowerCase().replace(/[\s-]+/g, '_'));

  // 1. 01_Characters/<character>/Approved|Prototype|Pending_QA
  for (let i = 0; i < lowerDirs.length; i += 1) {
    const seg = lowerDirs[i];
    if (seg === '01_characters' || seg === 'characters') {
      const charRaw = dirSegments[i + 1];
      const stageRaw = dirSegments[i + 2];
      if (charRaw && stageRaw) {
        const stage = normalizeStage(stageRaw);
        const charName = cleanCharacterName(charRaw);
        if (stage && charName) {
          return {
            folderPath: `01_Characters/${charName}/${stage}`,
            classificationStatus: 'classified',
            characterName: charName,
            characterStage: stage,
          };
        }
      }
      // Do not invent a character or stage if missing
      return { folderPath: 'Unclassified', classificationStatus: 'unclassified' };
    }
  }

  // 2. 02_Environments/Reusable_Kit|Concept_Art|Legacy_References|Previews
  for (let i = 0; i < lowerDirs.length; i += 1) {
    const seg = lowerDirs[i];
    if (seg === '02_environments' || seg === 'environments') {
      const sub = lowerDirs[i + 1];
      if (sub === 'reusable_kit') {
        return { folderPath: '02_Environments/Reusable_Kit', classificationStatus: 'classified' };
      }
      if (sub === 'concept_art') {
        return { folderPath: '02_Environments/Concept_Art', classificationStatus: 'classified' };
      }
      if (sub === 'legacy_references') {
        return {
          folderPath: '02_Environments/Legacy_References',
          classificationStatus: 'classified',
        };
      }
      if (sub === 'previews') {
        return { folderPath: '02_Environments/Previews', classificationStatus: 'classified' };
      }
      return { folderPath: 'Unclassified', classificationStatus: 'unclassified' };
    }
  }

  // 3. 03_Props_and_VFX
  if (lowerDirs.some((s) => s === '03_props_and_vfx' || s === 'props_and_vfx' || s === 'props' || s === 'vfx')) {
    return { folderPath: '03_Props_and_VFX', classificationStatus: 'classified' };
  }

  // 4. 04_UI
  if (lowerDirs.some((s) => s === '04_ui' || s === 'ui')) {
    return { folderPath: '04_UI', classificationStatus: 'classified' };
  }

  // 5. 05_Audio/Music | 05_Audio/SFX
  for (let i = 0; i < lowerDirs.length; i += 1) {
    const seg = lowerDirs[i];
    if (seg === '05_audio' || seg === 'audio') {
      const sub = lowerDirs[i + 1];
      if (sub === 'music' || sub === 'bgm' || sub === 'soundtrack') {
        return { folderPath: '05_Audio/Music', classificationStatus: 'classified' };
      }
      if (sub === 'sfx' || sub === 'sound_effects') {
        return { folderPath: '05_Audio/SFX', classificationStatus: 'classified' };
      }
      return { folderPath: 'Unclassified', classificationStatus: 'unclassified' };
    }
  }
  if (lowerDirs.includes('music')) {
    return { folderPath: '05_Audio/Music', classificationStatus: 'classified' };
  }
  if (lowerDirs.includes('sfx')) {
    return { folderPath: '05_Audio/SFX', classificationStatus: 'classified' };
  }

  // 6. 06_QA_Manifests
  if (lowerDirs.some((s) => s === '06_qa_manifests' || s === 'qa_manifests')) {
    return { folderPath: '06_QA_Manifests', classificationStatus: 'classified' };
  }

  // 7. 07_Season_Briefs
  if (lowerDirs.some((s) => s === '07_season_briefs' || s === 'season_briefs')) {
    return { folderPath: '07_Season_Briefs', classificationStatus: 'classified' };
  }

  // Unknown originals strictly remain Unclassified
  return { folderPath: 'Unclassified', classificationStatus: 'unclassified' };
}

export function detectMimeAndKind(
  filename: string,
  providedMime?: string
): { mimeType: string; kind: AssetFileKind } {
  const lower = filename.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';

  switch (ext) {
    case 'png':
      return { mimeType: 'image/png', kind: 'image' };
    case 'jpg':
    case 'jpeg':
      return { mimeType: 'image/jpeg', kind: 'image' };
    case 'gif':
      return { mimeType: 'image/gif', kind: 'image' };
    case 'webp':
      return { mimeType: 'image/webp', kind: 'image' };
    case 'svg':
      return { mimeType: 'image/svg+xml', kind: 'image' };
    case 'mp3':
      return { mimeType: 'audio/mpeg', kind: 'audio' };
    case 'wav':
      return { mimeType: 'audio/wav', kind: 'audio' };
    case 'ogg':
      return { mimeType: 'audio/ogg', kind: 'audio' };
    case 'flac':
      return { mimeType: 'audio/flac', kind: 'audio' };
    case 'm4a':
      return { mimeType: 'audio/mp4', kind: 'audio' };
    case 'aac':
      return { mimeType: 'audio/aac', kind: 'audio' };
    case 'csv':
      return { mimeType: 'text/csv', kind: 'csv' };
    case 'txt':
    case 'md':
    case 'markdown':
    case 'log':
    case 'ini':
    case 'cfg':
    case 'yml':
    case 'yaml':
      return { mimeType: 'text/plain', kind: 'text' };
    case 'json':
      return { mimeType: 'application/json', kind: 'text' };
    case 'xml':
      return { mimeType: 'application/xml', kind: 'text' };
    case 'zip':
      return { mimeType: 'application/zip', kind: 'zip' };
    default:
      if (providedMime?.startsWith('image/')) {
        return { mimeType: providedMime, kind: 'image' };
      }
      if (providedMime?.startsWith('audio/')) {
        return { mimeType: providedMime, kind: 'audio' };
      }
      if (providedMime === 'text/csv') {
        return { mimeType: 'text/csv', kind: 'csv' };
      }
      if (providedMime?.startsWith('text/')) {
        return { mimeType: providedMime, kind: 'text' };
      }
      return { mimeType: providedMime || 'application/octet-stream', kind: 'binary' };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

export function buildCharacterFolderPath(characterName: string, stage: CharacterStage): string {
  const cleaned = cleanCharacterName(characterName) || 'Unnamed_Character';
  return `01_Characters/${cleaned}/${stage}`;
}
