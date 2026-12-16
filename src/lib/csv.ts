import type { ChecklistItemRecord } from '../types/studio';

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

/**
 * RFC-4180 CSV parser supporting quoted commas, escaped quotes, and CRLF/LF newlines.
 */
export function parseCsvTable(rawText: string): ParsedCsvTable {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((row) => row.some((cell) => cell.length > 0));
  if (nonEmptyRows.length === 0) {
    return { headers: [], rows: [] };
  }

  return {
    headers: nonEmptyRows[0],
    rows: nonEmptyRows.slice(1),
  };
}

function pickField(record: Record<string, string>, candidates: string[]): string {
  const keys = Object.keys(record);
  for (const candidate of candidates) {
    const match = keys.find((k) => k.toLowerCase().replace(/[\s-]+/g, '_') === candidate);
    if (match && record[match]) {
      return record[match];
    }
  }
  return '';
}

export function parseChecklistCsv(
  rawText: string,
  sourceCsvFilename: string,
  importedAt: string
): ChecklistItemRecord[] {
  const { headers, rows } = parseCsvTable(rawText);
  if (headers.length === 0 || rows.length === 0) {
    return [];
  }

  return rows.map((row, idx) => {
    const rawRow: Record<string, string> = {};
    headers.forEach((header, colIdx) => {
      const key = header || `column_${colIdx + 1}`;
      rawRow[key] = row[colIdx] ?? '';
    });

    const assetIdOrName =
      pickField(rawRow, ['asset_name', 'asset_id', 'asset', 'filename', 'file_name', 'name', 'id', 'title']) ||
      row[0] ||
      `Row ${idx + 1}`;
    const expectedPath = pickField(rawRow, [
      'expected_path',
      'file_path',
      'relative_path',
      'path',
      'filename',
      'file_name',
      'file',
    ]);
    const targetFolder = pickField(rawRow, [
      'target_folder',
      'folder',
      'folder_path',
      'destination',
      'directory',
      'section',
    ]);
    const category = pickField(rawRow, ['category', 'type', 'asset_type', 'kind', 'group']);
    const notes = pickField(rawRow, ['notes', 'description', 'comments', 'brief', 'status_note']);

    return {
      id: `chk_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
      sourceCsvFilename,
      rowIndex: idx + 1,
      assetIdOrName,
      expectedPath,
      targetFolder,
      category,
      notes,
      rawRow,
      importedAt,
    };
  });
}
