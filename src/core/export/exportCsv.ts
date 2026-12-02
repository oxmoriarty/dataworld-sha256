/**
 * CSV export of a World as the same pair of tables the importer reads in Mode A (R-2.8). Pure:
 * no DOM and no CSV library. The input World is never modified.
 *
 * Entities: `id,type,name,description` then one column per attribute key.
 * Relationships: `source id,destination id,relationship type,relationship id` then one column per
 * attribute key. The sample's `data_label` is an ordinary attribute column here.
 *
 * Determinism: rows keep the World's own order (the importer's input order), attribute columns
 * are the union of keys in UTF-16 code-unit order, rows end in CRLF (RFC 4180) and the output has
 * no timestamp. Equal Worlds give identical text.
 *
 * Round trip: importing the pair with the header suggestions (attribute columns kept) rebuilds the
 * same entities, relationships, keys, types, labels, names, descriptions and attributes. Only
 * import-time metadata (world id, name, source label, creation time, revision) is not in the files.
 * Limits: a row that lacks an attribute key other rows have is written with an empty value and
 * re-imports as the empty string (importer-built Worlds always have uniform keys). An attribute
 * key equal to a core header (for example `id`) or empty is renamed or flagged by the CSV reader
 * and so cannot round-trip.
 */
import type { Attributes, World } from '../model/types';
import { guardCell } from './formulaGuard';

export interface WorldCsv {
  readonly entitiesCsv: string;
  readonly relationshipsCsv: string;
}

export const ENTITY_HEADERS = ['id', 'type', 'name', 'description'] as const;
export const RELATIONSHIP_HEADERS = [
  'source id',
  'destination id',
  'relationship type',
  'relationship id',
] as const;

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** RFC 4180: quote a cell that has a comma, a double quote, CR or LF; double inner quotes. */
export function quoteCsvCell(cell: string): string {
  return /[",\r\n]/u.test(cell) ? `"${cell.replace(/"/gu, '""')}"` : cell;
}

const line = (cells: readonly string[]): string => cells.map(guardCsv).join(',') + '\r\n';
const guardCsv = (cell: string): string => quoteCsvCell(guardCell(cell));

function attributeKeys(items: readonly { readonly attributes: Attributes }[]): string[] {
  const keys = new Set<string>();
  for (const item of items) for (const k of Object.keys(item.attributes)) keys.add(k);
  return [...keys].sort(byCodeUnit);
}

const attributeValue = (attributes: Attributes, key: string): string =>
  Object.prototype.hasOwnProperty.call(attributes, key) ? (attributes[key] ?? '') : '';

export function exportWorldCsv(world: World): WorldCsv {
  const entityKeys = attributeKeys(world.entities);
  const entityRows = world.entities.map((e) =>
    line([
      e.key,
      e.typeLabel,
      e.name,
      e.description ?? '',
      ...entityKeys.map((k) => attributeValue(e.attributes, k)),
    ]),
  );
  const relationshipKeys = attributeKeys(world.relationships);
  const relationshipRows = world.relationships.map((r) =>
    line([
      r.source,
      r.destination,
      r.typeLabel,
      r.key,
      ...relationshipKeys.map((k) => attributeValue(r.attributes, k)),
    ]),
  );
  return {
    entitiesCsv: line([...ENTITY_HEADERS, ...entityKeys]) + entityRows.join(''),
    relationshipsCsv:
      line([...RELATIONSHIP_HEADERS, ...relationshipKeys]) + relationshipRows.join(''),
  };
}
