/**
 * The import in progress, as stored in the user's database (R-2.6, design 5.1 `importDraft`). It
 * holds the parsed tables (not the original files), the mapping and the choices made so far, so a
 * reload during mapping restores them. Whatever comes back from storage is untrusted: `readImportDraft`
 * rebuilds a value of the expected shape or returns null.
 */
import {
  EMPTY_EDGE_MAPPING,
  EMPTY_ENTITY_MAPPING,
  EMPTY_RELATIONSHIP_MAPPING,
  MAX_FILE_BYTES,
  MAX_ROWS,
  type EdgeMapping,
  type EntityMapping,
  type ImportTable,
  type RelationshipMapping,
} from '../../../core/ingest';
import type { Delimiter } from '../../../adapters/csv/parseCsv';
import type { SlotId } from './fields';

export const IMPORT_DRAFT_VERSION = 1;

export interface DraftSlot {
  readonly fileName: string;
  readonly header: boolean;
  readonly delimiter: Delimiter;
  readonly notes: readonly string[];
  readonly table: ImportTable;
}

export interface ImportDraftData {
  readonly version: typeof IMPORT_DRAFT_VERSION;
  readonly mode: 'A' | 'B';
  readonly slots: Partial<Record<SlotId, DraftSlot>>;
  readonly mappings: {
    readonly entities: EntityMapping;
    readonly relationships: RelationshipMapping;
    readonly edges: EdgeMapping;
  };
  readonly skipInvalid: boolean;
  readonly name: string;
  readonly description: string;
  readonly deselectedTypes: readonly string[];
}

const DELIMITERS: readonly string[] = [',', ';', '\t', '|'];
const SLOT_IDS: readonly SlotId[] = ['entities', 'relationships', 'edges'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

function readTable(value: unknown): ImportTable | null {
  if (!isObject(value) || !isStringArray(value.headers) || !Array.isArray(value.rows)) return null;
  if (value.rows.length > MAX_ROWS) return null;
  const rows: { row: number; cells: string[] }[] = [];
  for (const raw of value.rows as unknown[]) {
    if (!isObject(raw) || typeof raw.row !== 'number' || !isStringArray(raw.cells)) return null;
    rows.push({ row: raw.row, cells: raw.cells });
  }
  return { headers: value.headers, rows };
}

function readSlot(value: unknown): DraftSlot | null {
  if (!isObject(value)) return null;
  const table = readTable(value.table);
  if (
    table === null ||
    typeof value.fileName !== 'string' ||
    typeof value.header !== 'boolean' ||
    typeof value.delimiter !== 'string' ||
    !DELIMITERS.includes(value.delimiter) ||
    !isStringArray(value.notes)
  ) {
    return null;
  }
  return {
    fileName: value.fileName,
    header: value.header,
    delimiter: value.delimiter as Delimiter,
    notes: value.notes,
    table,
  };
}

/** A mapping with the keys of `empty`: a column index or null, and `attributes` as indexes. */
function readMapping<T extends { readonly attributes: readonly number[] }>(
  value: unknown,
  empty: T,
): T | null {
  if (!isObject(value)) return null;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(empty)) {
    const v = value[key];
    if (key === 'attributes') {
      if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n) && (n as number) >= 0)) {
        return null;
      }
      out[key] = [...(v as number[])];
    } else {
      if (v !== null && !(Number.isInteger(v) && (v as number) >= 0)) return null;
      out[key] = v;
    }
  }
  return out as unknown as T;
}

/** Rebuilds a draft from stored data, or null when it is not a draft this version understands. */
export function readImportDraft(value: unknown): ImportDraftData | null {
  if (!isObject(value) || value.version !== IMPORT_DRAFT_VERSION) return null;
  if (value.mode !== 'A' && value.mode !== 'B') return null;
  if (!isObject(value.slots) || !isObject(value.mappings)) return null;
  const slots: Partial<Record<SlotId, DraftSlot>> = {};
  for (const id of SLOT_IDS) {
    const raw = value.slots[id];
    if (raw === undefined) continue;
    const slot = readSlot(raw);
    if (slot === null) return null;
    slots[id] = slot;
  }
  const entities = readMapping(value.mappings.entities, EMPTY_ENTITY_MAPPING);
  const relationships = readMapping(value.mappings.relationships, EMPTY_RELATIONSHIP_MAPPING);
  const edges = readMapping(value.mappings.edges, EMPTY_EDGE_MAPPING);
  if (
    entities === null ||
    relationships === null ||
    edges === null ||
    typeof value.skipInvalid !== 'boolean' ||
    typeof value.name !== 'string' ||
    typeof value.description !== 'string' ||
    !isStringArray(value.deselectedTypes)
  ) {
    return null;
  }
  return {
    version: IMPORT_DRAFT_VERSION,
    mode: value.mode,
    slots,
    mappings: { entities, relationships, edges },
    skipInvalid: value.skipInvalid,
    name: value.name,
    description: value.description,
    deselectedTypes: value.deselectedTypes,
  };
}

/** UTF-8 bytes of a string, without allocating a copy. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4; // a surrogate pair is one 4 byte character
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** UTF-8 bytes held by the headers and cells of one parsed file. */
export function slotBytes(slot: { readonly table: ImportDraftSlotTable } | undefined): number {
  if (!slot) return 0;
  let total = 0;
  for (const h of slot.table.headers) total += utf8Length(h);
  for (const row of slot.table.rows) for (const cell of row.cells) total += utf8Length(cell);
  return total;
}

interface ImportDraftSlotTable {
  readonly headers: readonly string[];
  readonly rows: readonly { readonly cells: readonly string[] }[];
}

/** True when one parsed file is within the importer's per-file limit (10 MB), in bytes. */
export function isTableStorable(table: ImportDraftSlotTable): boolean {
  return slotBytes({ table }) <= MAX_FILE_BYTES;
}

/**
 * A draft is stored when each file is within the importer's own per-file limit, measured in bytes.
 * The limit applies per file, as it does for the importer, not to the sum of the files. Larger
 * input stays in memory only.
 */
export function isStorable(draft: ImportDraftData): boolean {
  return Object.values(draft.slots).every((slot) => isTableStorable(slot.table));
}

/** Where the import in progress is kept for the signed-in user. Failures never reach the caller. */
export interface ImportDraftStore {
  load: () => Promise<unknown>;
  save: (draft: ImportDraftData) => Promise<boolean>;
  clear: () => Promise<void>;
  /** True when what is saved survives a reload (false for the memory-only fallback). */
  isPersistent: () => Promise<boolean>;
}
