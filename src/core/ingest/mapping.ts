/**
 * Column mapping for the importer (R-2.3). A mapping refers to columns by index into the
 * table headers, so duplicate or blank header names cannot make a mapping ambiguous.
 */
import { normalizeId } from './normalize';

/** One data row. `row` is the 1-based CSV row number (first data row is 2 with a header, 1 without). */
export interface ImportRow {
  readonly row: number;
  readonly cells: readonly string[];
}

export interface ImportTable {
  readonly headers: readonly string[];
  readonly rows: readonly ImportRow[];
}

/** A column index, or null when the field is not mapped. */
export type ColumnIndex = number | null;

export interface EntityMapping {
  readonly id: ColumnIndex;
  readonly type: ColumnIndex;
  readonly name: ColumnIndex;
  readonly description: ColumnIndex;
  readonly attributes: readonly number[];
}

export interface RelationshipMapping {
  readonly source: ColumnIndex;
  readonly destination: ColumnIndex;
  readonly type: ColumnIndex;
  readonly id: ColumnIndex;
  readonly attributes: readonly number[];
}

export interface EdgeMapping {
  readonly source: ColumnIndex;
  readonly destination: ColumnIndex;
  readonly sourceType: ColumnIndex;
  readonly destinationType: ColumnIndex;
  readonly sourceName: ColumnIndex;
  readonly destinationName: ColumnIndex;
  readonly type: ColumnIndex;
  readonly id: ColumnIndex;
  readonly attributes: readonly number[];
}

export type MappingIssueCode =
  'missing_required_field' | 'column_shared_by_required_fields' | 'column_out_of_range';

export interface MappingIssue {
  readonly code: MappingIssueCode;
  /** Field names (fixed vocabulary, never user text). */
  readonly fields: readonly string[];
  readonly message: string;
}

/** Display name of a column: the header, or `column_<n>` when the header is blank or absent. */
export function columnName(headers: readonly string[], index: number): string {
  const header = headers[index];
  return header !== undefined && normalizeId(header) !== ''
    ? header
    : `column_${String(index + 1)}`;
}

type Field = readonly [name: string, index: ColumnIndex];

function check(
  required: readonly Field[],
  optional: readonly Field[],
  attributes: readonly number[],
  columnCount: number,
): MappingIssue[] {
  const issues: MappingIssue[] = [];
  const missing = required.filter(([, i]) => i === null).map(([n]) => n);
  if (missing.length > 0) {
    issues.push({
      code: 'missing_required_field',
      fields: missing,
      message: `Map every required field before importing. Not mapped: ${missing.join(', ')}.`,
    });
  }
  const byColumn = new Map<number, string[]>();
  for (const [name, index] of required) {
    if (index === null) continue;
    byColumn.set(index, [...(byColumn.get(index) ?? []), name]);
  }
  for (const [, names] of [...byColumn].sort((a, b) => a[0] - b[0])) {
    if (names.length > 1) {
      issues.push({
        code: 'column_shared_by_required_fields',
        fields: names,
        message: `One column cannot be mapped to more than one required field: ${names.join(', ')}.`,
      });
    }
  }
  const bad = [...required, ...optional]
    .filter(([, i]) => i !== null && !(Number.isInteger(i) && i >= 0 && i < columnCount))
    .map(([n]) => n);
  if (attributes.some((i) => !(Number.isInteger(i) && i >= 0 && i < columnCount))) {
    bad.push('attributes');
  }
  if (bad.length > 0) {
    issues.push({
      code: 'column_out_of_range',
      fields: bad,
      message: `A mapped column does not exist in the file: ${bad.join(', ')}.`,
    });
  }
  return issues;
}

export function validateEntityMapping(
  mapping: EntityMapping,
  headers: readonly string[],
): MappingIssue[] {
  return check(
    [
      ['id', mapping.id],
      ['type', mapping.type],
    ],
    [
      ['name', mapping.name],
      ['description', mapping.description],
    ],
    mapping.attributes,
    headers.length,
  );
}

export function validateRelationshipMapping(
  mapping: RelationshipMapping,
  headers: readonly string[],
): MappingIssue[] {
  return check(
    [
      ['source id', mapping.source],
      ['destination id', mapping.destination],
    ],
    [
      ['relationship type', mapping.type],
      ['relationship id', mapping.id],
    ],
    mapping.attributes,
    headers.length,
  );
}

export function validateEdgeMapping(
  mapping: EdgeMapping,
  headers: readonly string[],
): MappingIssue[] {
  return check(
    [
      ['source id', mapping.source],
      ['destination id', mapping.destination],
    ],
    [
      ['source type', mapping.sourceType],
      ['destination type', mapping.destinationType],
      ['source name', mapping.sourceName],
      ['destination name', mapping.destinationName],
      ['relationship type', mapping.type],
      ['relationship id', mapping.id],
    ],
    mapping.attributes,
    headers.length,
  );
}
