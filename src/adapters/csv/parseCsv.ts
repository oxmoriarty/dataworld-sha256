/**
 * Pure CSV text parser (design 5.10, 6). Papa Parse tokenizes (explicit delimiter, no type
 * guessing, no header mode); header handling, row numbering and limits are done here so the
 * output is directly an `ImportTable` for the validation engine.
 */
import Papa from 'papaparse';
import { MAX_COLUMNS, MAX_ROWS } from '../../core/ingest/limits';
import { unguardCell } from '../../core/export/formulaGuard';
import type { ImportRow, ImportTable } from '../../core/ingest/mapping';

export type Delimiter = ',' | ';' | '\t' | '|';

export interface ParseOptions {
  readonly delimiter?: Delimiter;
  /** True when the first record is the header row. */
  readonly header: boolean;
}

export type HeaderNoteKind = 'blank' | 'duplicate';

/** A header that was renamed so every column has a unique, non-blank name. */
export interface HeaderNote {
  readonly column: number;
  readonly kind: HeaderNoteKind;
  readonly original: string;
  readonly name: string;
}

export type ParseErrorCode = 'missing_quotes' | 'invalid_quotes' | 'parser_error';

/** A recoverable tokenizer problem. `row` is the 1-based CSV record number. */
export interface CsvParseError {
  readonly code: ParseErrorCode;
  readonly row: number;
  readonly message: string;
}

export type ParseFailureCode =
  'empty' | 'too_many_rows' | 'too_many_columns' | 'parse_failed' | 'not_text';

export type ParseResult =
  | {
      readonly ok: true;
      readonly table: ImportTable;
      readonly headerNotes: readonly HeaderNote[];
      readonly errors: readonly CsvParseError[];
    }
  | { readonly ok: false; readonly code: ParseFailureCode; readonly message: string };

const fail = (code: ParseFailureCode, message: string): ParseResult => ({
  ok: false,
  code,
  message,
});

/** Display name used for blank headers; matches `columnName` in core/ingest/mapping. */
const blankName = (index: number): string => `column_${String(index + 1)}`;

/** Makes headers unique and non-blank without dropping any column. */
export function normalizeHeaders(raw: readonly string[]): {
  headers: string[];
  notes: HeaderNote[];
} {
  const used = new Set<string>();
  const notes: HeaderNote[] = [];
  const headers: string[] = [];
  const claim = (base: string, column: number, original: string, kind: HeaderNoteKind): string => {
    let name = base;
    for (let n = 2; used.has(name) || (kind === 'blank' && reserved.has(name)); n++)
      name = `${base} (${String(n)})`;
    used.add(name);
    if (kind === 'blank' || name !== original) {
      notes.push({ column, kind, original, name });
    }
    return name;
  };
  // Real header names win over generated ones, so only later copies and blanks are renamed.
  const reserved = new Set(raw.filter((h) => h.trim() !== ''));
  raw.forEach((h, i) => {
    if (h.trim() === '') {
      headers.push(claim(blankName(i), i, h, 'blank'));
    } else if (used.has(h)) {
      headers.push(claim(h, i, h, 'duplicate'));
    } else {
      used.add(h);
      headers.push(h);
    }
  });
  return { headers, notes };
}

function toParseError(e: Papa.ParseError, row: number): CsvParseError {
  if (e.code === 'MissingQuotes') {
    return {
      code: 'missing_quotes',
      row,
      message: `Record ${String(row)} has a quoted field that is never closed. Everything after the opening quote was read as one cell.`,
    };
  }
  if (e.code === 'InvalidQuotes') {
    return {
      code: 'invalid_quotes',
      row,
      message: `Record ${String(row)} has a closing quote that is followed by other text before the delimiter.`,
    };
  }
  return {
    code: 'parser_error',
    row,
    message: `Record ${String(row)} could not be read cleanly by the CSV parser.`,
  };
}

const isBlankRecord = (cells: readonly string[]): boolean => cells.every((c) => c.trim() === '');

type LineEnding = '\r\n' | '\n' | '\r';

/**
 * Walks the text and calls `onBreak` for every line ending that is outside a quoted field. A
 * quote opens a field only at the start of a field (as in Papa Parse); `""` inside quotes is an
 * escaped quote. Line endings inside quoted fields are cell content and are never reported.
 */
function scanLineBreaks(
  text: string,
  delimiter: string,
  onBreak: (start: number, kind: LineEnding) => void,
): void {
  const delim = delimiter.charCodeAt(0);
  let inQuotes = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inQuotes) {
      if (c === 34) {
        if (text.charCodeAt(i + 1) === 34) i++;
        else inQuotes = false;
      }
    } else if (c === 34 && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (c === delim) {
      fieldStart = true;
    } else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        onBreak(i, '\r\n');
        i++;
      } else {
        onBreak(i, '\r');
      }
      fieldStart = true;
    } else if (c === 10) {
      onBreak(i, '\n');
      fieldStart = true;
    } else {
      fieldStart = false;
    }
  }
}

/**
 * Papa Parse uses one line ending for the whole file and, when left to guess, can be fooled by a
 * quoted CRLF. So the record separator is decided here, from line endings outside quotes only.
 * A file that mixes styles (CRLF, LF, CR in any combination) is rewritten so every record
 * separator is LF. Line endings inside quoted cells are never changed, so a cell has the same
 * content whatever the rest of the file looks like.
 */
export function prepareLineEndings(
  text: string,
  delimiter: string,
): { text: string; newline: LineEnding } {
  if (!text.includes('\r')) return { text, newline: '\n' };
  const seen = new Set<LineEnding>();
  scanLineBreaks(text, delimiter, (_, kind) => seen.add(kind));
  if (seen.size <= 1) return { text, newline: [...seen][0] ?? '\n' };
  const parts: string[] = [];
  let from = 0;
  scanLineBreaks(text, delimiter, (start, kind) => {
    if (kind === '\n') return;
    parts.push(text.slice(from, start), '\n');
    from = start + kind.length;
  });
  parts.push(text.slice(from));
  return { text: parts.join(''), newline: '\n' };
}

export function parseCsvText(input: string, options: ParseOptions): ParseResult {
  const stripped = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const { text, newline } = prepareLineEndings(stripped, options.delimiter ?? ',');
  const delimiter = options.delimiter ?? ',';
  const errors: CsvParseError[] = [];
  const rows: ImportRow[] = [];
  const state: { rawHeaders: string[] | null; failure: ParseResult | null } = {
    rawHeaders: null,
    failure: null,
  };
  let record = 0;
  let maxColumns = 0;

  try {
    Papa.parse<string[]>(text, {
      delimiter,
      newline,
      header: false,
      dynamicTyping: false,
      skipEmptyLines: false,
      step: (result, parser) => {
        record++;
        // Undo the export formula guard (R-2.8 AC2). Cells of any other shape are unchanged.
        const cells = result.data.map(unguardCell);
        for (const e of result.errors) {
          // Papa reports a per-row delimiter hint here; the delimiter is explicit, so skip it.
          if (e.type === 'Delimiter') continue;
          errors.push(toParseError(e, record));
        }
        if (isBlankRecord(cells)) return;
        if (cells.length > MAX_COLUMNS) {
          state.failure = fail(
            'too_many_columns',
            `Record ${String(record)} has ${String(cells.length)} columns, more than the ${String(MAX_COLUMNS)} the importer accepts.`,
          );
          parser.abort();
          return;
        }
        if (options.header && state.rawHeaders === null) {
          state.rawHeaders = cells;
          return;
        }
        if (rows.length >= MAX_ROWS) {
          state.failure = fail(
            'too_many_rows',
            `This file has more than ${MAX_ROWS.toLocaleString('en-US')} data rows, the most the importer accepts.`,
          );
          parser.abort();
          return;
        }
        maxColumns = Math.max(maxColumns, cells.length);
        rows.push({ row: record, cells });
      },
    });
  } catch {
    return fail('parse_failed', 'The CSV parser stopped on this file and could not read it.');
  }
  if (state.failure !== null) return state.failure;

  if (options.header) {
    const rawHeaders = state.rawHeaders;
    if (rawHeaders === null) {
      return fail(
        'empty',
        'This file has no header row and no data, so there is nothing to import.',
      );
    }
    const { headers, notes } = normalizeHeaders(rawHeaders);
    return { ok: true, table: { headers, rows }, headerNotes: notes, errors };
  }
  if (rows.length === 0) {
    return fail('empty', 'This file has no data rows, so there is nothing to import.');
  }
  const headers = Array.from({ length: maxColumns }, (_, i) => blankName(i));
  return { ok: true, table: { headers, rows }, headerNotes: [], errors };
}
